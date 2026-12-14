import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useActionData, useNavigation, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  getRule,
  updateRule,
  publishAllSnapshots,
  shouldRollbackFailedPublish,
} from "../domain/rule-service.server";
import type { RuleStatus, RuleTargetType, DiscountTier } from "../domain/types";
import { RuleErrorCode } from "../domain/rule-schema";
import { loadRuleTargets, verifyRuleTarget } from "../domain/catalog-service.server";
import { missingTargetMessage, targetIdIsSelected } from "../domain/target-selection";
import { safeLogger } from "../logger.server";
import { withMerchantErrors } from "../domain/merchant-errors.server";
import type { RuleTargetDisplay } from "../domain/catalog-types";
import { RuleForm } from "../components/RuleForm";
import { ContextualFooter } from "../components/ContextualFooter";

const POSITIVE_INT_REGEX = /^[1-9]\d*$/;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const ruleId = params.id;

  if (!ruleId) {
    throw new Response("Missing rule ID", { status: 400 });
  }

  const rule = await getRule(session.shop, ruleId);
  if (!rule) {
    throw new Response("Rule not found", { status: 404 });
  }

  let targetDisplay: RuleTargetDisplay | null = null;
  try {
    const batchResult = await loadRuleTargets(admin, [rule.targetId]);
    const targetOutcome = batchResult.targets.get(rule.targetId);
    if (targetOutcome && targetOutcome.kind === "found") {
      targetDisplay = targetOutcome.target;
    }
  } catch (err) {
    safeLogger.error("Failed to load catalog metadata for rule target:", err);
  }

  return { rule, targetDisplay };
};

const ruleAction = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin, redirect } = await authenticate.admin(request);
  const ruleId = params.id;

  if (!ruleId) {
    return { success: false, errors: [{ code: RuleErrorCode.INVALID_TARGET, message: "Missing rule ID" }] };
  }

  // C1: Verify ownership before attempting update
  const existing = await getRule(session.shop, ruleId);
  if (!existing) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.RULE_NOT_FOUND,
          message: `Rule ${ruleId} not found for this store`,
          field: "id",
        },
      ],
    };
  }

  const formData = await request.formData();
  const title = (formData.get("title") || "").toString().trim();
  const rawStatus = (formData.get("status") || "draft").toString();
  const rawTargetType = (formData.get("targetType") || "product").toString();
  const targetId = (formData.get("targetId") || "").toString().trim();
  const productId = (formData.get("productId") || "").toString().trim() || undefined;
  const rawMoq = (formData.get("moq") || "").toString().trim();
  const rawMultiple = (formData.get("casePackMultiple") || "").toString().trim();
  const rawDiscountTiers = (formData.get("discountTiers") || "").toString().trim();

  let discountTiers: DiscountTier[] | undefined = undefined;
  if (rawDiscountTiers) {
    try {
      const parsedTiers = JSON.parse(rawDiscountTiers);
      if (!Array.isArray(parsedTiers)) {
        return {
          success: false,
          errors: [{ code: RuleErrorCode.INVALID_TIER, message: "Discount tiers must be an array" }],
        };
      }
      discountTiers = parsedTiers;
    } catch {
      return {
        success: false,
        errors: [{ code: RuleErrorCode.INVALID_TIER, message: "Discount tiers JSON is malformed" }],
      };
    }
  }
  // H5: Strict input validation on raw strings
  if (rawStatus !== "draft" && rawStatus !== "active" && rawStatus !== "disabled") {
    return {
      success: false,
      errors: [{ code: RuleErrorCode.INVALID_STATUS, message: "Invalid rule status" }],
    };
  }
  const status = rawStatus as RuleStatus;

  if (rawTargetType !== "product" && rawTargetType !== "variant") {
    return {
      success: false,
      errors: [{ code: RuleErrorCode.INVALID_TARGET, message: "Invalid target type" }],
    };
  }
  const targetType = rawTargetType as RuleTargetType;

  if (!targetIdIsSelected(targetId)) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.INVALID_TARGET,
          message: missingTargetMessage(targetType),
          field: "targetId",
        },
      ],
    };
  }

  // Server verification: Target exists in merchant catalog, matches targetType, and has valid parent
  const targetVerification = await verifyRuleTarget(
    admin,
    targetId,
    targetType,
    productId,
  );
  if (!targetVerification.valid) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.INVALID_TARGET,
          message: targetVerification.message || "Invalid target selected.",
          field: "targetId",
        },
      ],
    };
  }

  const resolvedProductId =
    targetType === "variant"
      ? targetVerification.target?.productId || productId
      : undefined;
  if (!POSITIVE_INT_REGEX.test(rawMoq) || !POSITIVE_INT_REGEX.test(rawMultiple)) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.INVALID_QUANTITY,
          message: "MOQ and Case-Pack Multiple must be positive integers without decimals or non-numeric characters",
        },
      ],
    };
  }

  const moq = parseInt(rawMoq, 10);
  const casePackMultiple = parseInt(rawMultiple, 10);

  // C4: updateRule preserves existing discount tiers when not provided (undefined)
  // Guard initial write with expectedUpdatedAt: existing.updatedAt to prevent lost updates if modified concurrently
  const result = await updateRule(
    session.shop,
    ruleId,
    {
      title,
      status,
      targetType,
      targetId,
      productId: resolvedProductId,
      moq,
      casePackMultiple,
      discountTiers,
    },
    { expectedUpdatedAt: existing.updatedAt },
  );

  if (!result.success) {
    return { success: false, errors: result.errors };
  }

  // H1: Always sync snapshot when updating rule; rollback if publish fails
  if (status === "active" || existing.status === "active") {
    const pubResult = await publishAllSnapshots(session.shop, admin);
    if (!pubResult.success) {
      if (!shouldRollbackFailedPublish(pubResult)) {
        return {
          success: false,
          errors: [
            {
              code: RuleErrorCode.PUBLISH_UNCONFIRMED,
              message: `Shopify did not confirm whether checkout configuration was updated: ${pubResult.error}. The saved rule was kept. Open Home and sync again.`,
            },
          ],
        };
      }
      // Roll back only when Shopify rejected the write. A concurrent edit keeps its newer version.
      const rollbackResult = await updateRule(
        session.shop,
        ruleId,
        existing,
        { expectedUpdatedAt: result.rule.updatedAt },
      );
      return {
        success: false,
        errors: [
          {
            code: rollbackResult.success ? RuleErrorCode.PUBLISH_FAILED : RuleErrorCode.PUBLISH_UNCONFIRMED,
            message: `Rule updated locally but failed to publish to Shopify Functions: ${pubResult.error}.${
              rollbackResult.success ? " Changes were rolled back." : " Rollback skipped due to concurrent modification."
            }`,
          },
        ],
      };
    }
  }

  return redirect("/app/rules");
};

export const action = async (args: ActionFunctionArgs) =>
  withMerchantErrors("rule edit", await ruleAction(args));

export default function EditRulePage() {
  const { rule, targetDisplay } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state !== "idle";

  return (
    <s-page heading={`Edit: ${rule.title}`}>
      <RuleForm
        initialRule={rule}
        initialTarget={targetDisplay}
        errors={actionData?.errors}
        isSubmitting={isSubmitting}
      />
      <ContextualFooter />
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
