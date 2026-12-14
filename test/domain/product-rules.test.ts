import { describe, it, expect } from "vitest";
import { parseQuickRuleInput, ruleSummary, rulesForProduct, toProductRuleViews } from "../../app/domain/product-rules";
import type { WholesaleRule } from "../../app/domain/types";

const P = "gid://shopify/Product/1";
const rules: WholesaleRule[] = [
  { id: "a", title: "B disabled", status: "disabled", targetType: "product", targetId: P, moq: 2, casePackMultiple: 1, discountTiers: [] },
  { id: "b", title: "A active", status: "active", targetType: "variant", targetId: "gid://shopify/ProductVariant/11", productId: P, moq: 6, casePackMultiple: 3, discountTiers: [{ minQuantity: 24, percentage: 15 }, { minQuantity: 12, percentage: 10 }] },
  { id: "c", title: "Elsewhere", status: "active", targetType: "product", targetId: "gid://shopify/Product/2", moq: 2, casePackMultiple: 1, discountTiers: [] },
];

describe("product-rules helpers", () => {
  it("selects product and variant rules for a product", () => {
    expect(rulesForProduct(rules, P).map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("summarises with sorted tiers and omits multiple of 1", () => {
    expect(ruleSummary(rules[1])).toBe("Min 6 · multiples of 3 · 10% at 12+, 15% at 24+");
    expect(ruleSummary(rules[0])).toBe("Min 2");
  });
  it("orders active rules first", () => {
    expect(toProductRuleViews(rules, P).map((r) => r.id)).toEqual(["b", "a"]);
  });
  it("parses a valid body", () => {
    const r = parseQuickRuleInput({ productId: P, title: " T ", status: "active", moq: "12", casePackMultiple: 6, discountTiers: [{ minQuantity: "24", percentage: 5 }] });
    expect(r).toEqual({ ok: true, input: { id: undefined, productId: P, title: "T", status: "active", moq: 12, casePackMultiple: 6, discountTiers: [{ minQuantity: 24, percentage: 5 }], expectedUpdatedAt: undefined } });
  });
  it("rejects bad bodies", () => {
    expect(parseQuickRuleInput(null)).toMatchObject({ ok: false });
    const r = parseQuickRuleInput({ productId: "gid://shopify/ProductVariant/1", status: "x", moq: "1.5", casePackMultiple: 1, discountTiers: "no" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.code)).toEqual(["INVALID_TARGET", "INVALID_STATUS", "INVALID_QUANTITY", "INVALID_TIER"]);
  });
});
