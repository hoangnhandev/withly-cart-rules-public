/**
 * Pure helpers shared by the product-page admin extensions (block + action) and
 * their backend route. No server imports: safe to bundle into an extension.
 */
import type { DiscountTier, RuleStatus, WholesaleRule } from "./types";

export const SHOPIFY_PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/;
const POSITIVE_INT = /^[1-9]\d*$/;

export interface ProductRuleView {
  id: string;
  title: string;
  status: RuleStatus;
  scope: "product" | "variant";
  targetId: string;
  moq: number;
  casePackMultiple: number;
  discountTiers: DiscountTier[];
  summary: string;
  updatedAt?: string;
}

/** Rules that apply to a product: product-level rules for it and rules on any of its variants. */
export function rulesForProduct(rules: WholesaleRule[], productId: string): WholesaleRule[] {
  return rules.filter((rule) =>
    rule.targetType === "product" ? rule.targetId === productId : rule.productId === productId,
  );
}

/** "Min 12 · multiples of 6 · 10% at 24+, 15% at 48+" */
export function ruleSummary(rule: Pick<WholesaleRule, "moq" | "casePackMultiple" | "discountTiers">): string {
  const parts = [`Min ${rule.moq}`];
  if (rule.casePackMultiple > 1) parts.push(`multiples of ${rule.casePackMultiple}`);
  const tiers = [...(rule.discountTiers ?? [])].sort((a, b) => a.minQuantity - b.minQuantity);
  if (tiers.length > 0) parts.push(tiers.map((t) => `${t.percentage}% at ${t.minQuantity}+`).join(", "));
  return parts.join(" · ");
}

const STATUS_ORDER: Record<RuleStatus, number> = { active: 0, draft: 1, disabled: 2 };

export function toProductRuleViews(rules: WholesaleRule[], productId: string): ProductRuleView[] {
  return rulesForProduct(rules, productId)
    .map((rule) => ({
      id: rule.id,
      title: rule.title,
      status: rule.status,
      scope: rule.targetType,
      targetId: rule.targetId,
      moq: rule.moq,
      casePackMultiple: rule.casePackMultiple,
      discountTiers: rule.discountTiers ?? [],
      summary: ruleSummary(rule),
      updatedAt: rule.updatedAt,
    }))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.title.localeCompare(b.title));
}

export interface QuickRuleInput {
  /** Existing rule to edit; omitted to create a product-level rule. */
  id?: string;
  productId: string;
  title: string;
  status: RuleStatus;
  moq: number;
  casePackMultiple: number;
  discountTiers?: DiscountTier[];
  /** Optimistic-lock token from the GET (updatedAt of the rule being edited). */
  expectedUpdatedAt?: string;
}

export interface QuickRuleError {
  code: string;
  message: string;
  field?: string;
}

/**
 * Validates the JSON body the action extension sends. Mirrors the checks of the
 * rule form routes (status enum, positive integers, tiers array); the rule
 * service then applies the full domain validation and overlap checks.
 */
export function parseQuickRuleInput(raw: unknown):
  | { ok: true; input: QuickRuleInput }
  | { ok: false; errors: QuickRuleError[] } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, errors: [{ code: "INVALID_JSON", message: "Request body must be a JSON object." }] };
  }
  const body = raw as Record<string, unknown>;
  const errors: QuickRuleError[] = [];

  const productId = typeof body.productId === "string" ? body.productId.trim() : "";
  if (!SHOPIFY_PRODUCT_GID.test(productId)) {
    errors.push({ code: "INVALID_TARGET", message: "A product ID is required.", field: "productId" });
  }
  const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const status = body.status;
  if (status !== "draft" && status !== "active" && status !== "disabled") {
    errors.push({ code: "INVALID_STATUS", message: "Invalid rule status.", field: "status" });
  }
  const moqRaw = String(body.moq ?? "").trim();
  const multipleRaw = String(body.casePackMultiple ?? "").trim();
  if (!POSITIVE_INT.test(moqRaw) || !POSITIVE_INT.test(multipleRaw)) {
    errors.push({
      code: "INVALID_QUANTITY",
      message: "Minimum quantity and case-pack multiple must be whole numbers of 1 or more.",
      field: "moq",
    });
  }
  let discountTiers: DiscountTier[] | undefined;
  if (body.discountTiers !== undefined) {
    if (!Array.isArray(body.discountTiers)) {
      errors.push({ code: "INVALID_TIER", message: "Discount tiers must be a list.", field: "discountTiers" });
    } else {
      discountTiers = body.discountTiers.map((t) => {
        const tier = (t ?? {}) as Record<string, unknown>;
        return { minQuantity: Number(tier.minQuantity), percentage: Number(tier.percentage) };
      });
    }
  }
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined;
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    input: {
      id,
      productId,
      title,
      status: status as RuleStatus,
      moq: parseInt(moqRaw, 10),
      casePackMultiple: parseInt(multipleRaw, 10),
      discountTiers,
      expectedUpdatedAt,
    },
  };
}
