import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useActionData, useNavigation, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { withMerchantErrors } from "../domain/merchant-errors.server";
import {
  createRule,
  deleteRule,
  publishAllSnapshots,
  shouldRollbackFailedPublish,
} from "../domain/rule-service.server";
import type { RuleStatus, RuleTargetType, DiscountTier } from "../domain/types";
import { RuleErrorCode } from "../domain/rule-schema";
import { verifyRuleTarget } from "../domain/catalog-service.server";
import { missingTargetMessage, targetIdIsSelected } from "../domain/target-selection";
import { RuleForm } from "../components/RuleForm";
import { ContextualFooter } from "../components/ContextualFooter";

const POSITIVE_INT_REGEX = /^[1-9]\d*$/;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

const ruleAction = async ({ request }: ActionFunctionArgs) => {
  const { session, admin, redirect } = await authenticate.admin(request);
  const formData = await request.formData();

  const title = (formData.get("title") || "").toString().trim();
  const rawStatus = (formData.get("status") || "draft").toString();
  const rawTargetType = (formData.get("targetType") || "product").toString();
  const targetId = (formData.get("targetId") || "").toString().trim();
  const productId = (formData.get("productId") || "").toString().trim() || undefined;
  const rawMoq = (formData.get("moq") || "").toString().trim();
  const rawMultiple = (formData.get("casePackMultiple") || "").toString().trim();
  const rawDiscountTiers = (formData.get("discountTiers") || "").toString().trim();

  let discountTiers: DiscountTier[] = [];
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
  // H5: Strict input validation on raw strings before conversion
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

  // If target is variant, ensure canonical productId from Shopify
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

  const result = await createRule(session.shop, {
    title,
    status,
    targetType,
    targetId,
    productId: resolvedProductId,
    moq,
    casePackMultiple,
    discountTiers,
  });

  if (!result.success) {
    return { success: false, errors: result.errors };
  }

  // H1: Publish active snapshot; if publication fails, rollback and report actionable error
  if (status === "active") {
    const pubResult = await publishAllSnapshots(session.shop, admin);
    if (!pubResult.success) {
      if (shouldRollbackFailedPublish(pubResult)) {
        await deleteRule(session.shop, result.rule.id);
        return {
          success: false,
          errors: [
            {
              code: RuleErrorCode.PUBLISH_FAILED,
              message: `Rule created locally but failed to publish to Shopify Functions: ${pubResult.error}. Changes were rolled back.`,
            },
          ],
        };
      }
      return {
        success: false,
        errors: [
          {
            code: RuleErrorCode.PUBLISH_UNCONFIRMED,
            message: `Shopify did not confirm whether checkout configuration was updated: ${pubResult.error}. The rule was kept. Open Home and sync again.`,
          },
        ],
      };
    }
  }

  return redirect(`/app/rules?justCreated=true&ruleId=${encodeURIComponent(result.rule.id)}&status=${encodeURIComponent(result.rule.status)}`);
};

export const action = async (args: ActionFunctionArgs) =>
  withMerchantErrors("rule create", await ruleAction(args));

export default function NewRulePage() {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state !== "idle";

  return (
    <s-page heading="Create Wholesale Rule">
        <RuleForm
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
