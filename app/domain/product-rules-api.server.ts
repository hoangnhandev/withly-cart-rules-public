/**
 * Backend for the product-page admin extensions. Every write goes through the
 * existing rule service (domain validation, overlap checks, optimistic lock)
 * and the existing publish path (publishAllSnapshots + rollback policy), the
 * same sequence the rule form routes use.
 */
import {
  createRule,
  deleteRule,
  getRule,
  listRules,
  publishAllSnapshots,
  shouldRollbackFailedPublish,
  updateRule,
  type AdminGqlClient,
} from "./rule-service.server";
import { verifyRuleTarget } from "./catalog-service.server";
import { RuleErrorCode } from "./rule-schema";
import { toProductRuleViews, type ProductRuleView, type QuickRuleError, type QuickRuleInput } from "./product-rules";

type CatalogClient = Parameters<typeof verifyRuleTarget>[0];
type AdminClient = AdminGqlClient & CatalogClient;

export async function getProductRules(shop: string, productId: string): Promise<ProductRuleView[]> {
  return toProductRuleViews(await listRules(shop), productId);
}

export type SaveProductRuleResult =
  | { success: true; rule: ProductRuleView; warning?: string }
  | {
      success: false;
      status: number;
      errors: QuickRuleError[];
      /**
       * Lock token of the rule after THIS request changed it (kept after an unconfirmed
       * publish, or restored by our own rollback). Lets the client retry without a false
       * concurrent-modification error. Never set when another request changed the rule.
       */
      currentUpdatedAt?: string;
    };

function failure(
  status: number,
  code: string,
  message: string,
  extra: { field?: string; currentUpdatedAt?: string } = {},
): SaveProductRuleResult {
  const { field, currentUpdatedAt } = extra;
  return {
    success: false,
    status,
    errors: [{ code, message, ...(field ? { field } : {}) }],
    ...(currentUpdatedAt ? { currentUpdatedAt } : {}),
  };
}

function viewOf(rule: Parameters<typeof toProductRuleViews>[0][number], productId: string): ProductRuleView {
  return toProductRuleViews([rule], productId)[0];
}

export async function saveProductRule(
  shop: string,
  admin: AdminClient,
  input: QuickRuleInput,
): Promise<SaveProductRuleResult> {
  let warning: string | undefined;
  if (input.id) {
    const existing = await getRule(shop, input.id);
    const belongs =
      existing &&
      (existing.targetType === "product" ? existing.targetId === input.productId : existing.productId === input.productId);
    if (!existing || !belongs) {
      return failure(404, RuleErrorCode.RULE_NOT_FOUND, "This rule doesn't exist for this product in your store.", {
        field: "id",
      });
    }

    // Target stays as it is; only the rule settings change from the product page.
    const result = await updateRule(
      shop,
      existing.id,
      {
        title: input.title || existing.title,
        status: input.status,
        moq: input.moq,
        casePackMultiple: input.casePackMultiple,
        discountTiers: input.discountTiers,
      },
      { expectedUpdatedAt: input.expectedUpdatedAt ?? existing.updatedAt },
    );
    if (!result.success) {
      const conflict = result.errors.some((e) => e.code === RuleErrorCode.CONCURRENT_MODIFICATION);
      return { success: false, status: conflict ? 409 : 422, errors: result.errors };
    }

    if (input.status === "active" || existing.status === "active") {
      const pub = await publishAllSnapshots(shop, admin);
      warning = pub.checkoutMirror?.warning;
      if (!pub.success) {
        if (!shouldRollbackFailedPublish(pub)) {
          return failure(
            502,
            RuleErrorCode.PUBLISH_UNCONFIRMED,
            `Shopify did not confirm whether checkout configuration was updated: ${pub.error}. The saved rule was kept. Open Cart Rules Home and sync again.`,
            { currentUpdatedAt: result.rule.updatedAt },
          );
        }
        const rollback = await updateRule(shop, existing.id, existing, { expectedUpdatedAt: result.rule.updatedAt });
        return failure(
          502,
          // Rolled back: the rule is unchanged. Rollback skipped (edited elsewhere meanwhile): the save was kept.
          rollback.success ? RuleErrorCode.PUBLISH_FAILED : RuleErrorCode.PUBLISH_UNCONFIRMED,
          `Rule updated but failed to publish to checkout: ${pub.error}.${
            rollback.success ? " Changes were rolled back." : " Rollback skipped due to concurrent modification."
          }`,
          rollback.success ? { currentUpdatedAt: rollback.rule.updatedAt } : {},
        );
      }
    }
    return { success: true, rule: viewOf(result.rule, input.productId), ...(warning ? { warning } : {}) };
  }

  const target = await verifyRuleTarget(admin, input.productId, "product");
  if (!target.valid) {
    return failure(422, RuleErrorCode.INVALID_TARGET, target.message || "Invalid product.", { field: "productId" });
  }

  const created = await createRule(shop, {
    title: input.title,
    status: input.status,
    targetType: "product",
    targetId: input.productId,
    moq: input.moq,
    casePackMultiple: input.casePackMultiple,
    discountTiers: input.discountTiers,
  });
  if (!created.success) return { success: false, status: 422, errors: created.errors };

  if (input.status === "active") {
    const pub = await publishAllSnapshots(shop, admin);
    warning = pub.checkoutMirror?.warning;
    if (!pub.success) {
      if (shouldRollbackFailedPublish(pub)) {
        await deleteRule(shop, created.rule.id);
        return failure(
          502,
          RuleErrorCode.PUBLISH_FAILED,
          `Rule created but failed to publish to checkout: ${pub.error}. Changes were rolled back.`,
        );
      }
      return failure(
        502,
        RuleErrorCode.PUBLISH_UNCONFIRMED,
        `Shopify did not confirm whether checkout configuration was updated: ${pub.error}. The rule was kept. Open Cart Rules Home and sync again.`,
      );
    }
  }
  return { success: true, rule: viewOf(created.rule, input.productId), ...(warning ? { warning } : {}) };
}
