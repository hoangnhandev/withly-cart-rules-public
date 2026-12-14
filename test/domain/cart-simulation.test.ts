import { describe, expect, it } from "vitest";
import { simulateCart, simulationTargets, MAX_SIMULATED_LINES } from "../../app/domain/cart-simulation";
import { checkoutBlockMessage } from "../../extensions/cart-checkout-validation/src/buyer-message";
import type { RuleTargetDisplay } from "../../app/domain/catalog-types";
import type { WholesaleRule } from "../../app/domain/types";
import { validProductRule, validVariantRule } from "../fixtures/rule-fixtures";

const catalog: Record<string, RuleTargetDisplay> = {
  [validProductRule.targetId]: {
    targetId: validProductRule.targetId,
    targetType: "product",
    productId: validProductRule.targetId,
    productTitle: "Bulk Widget",
  },
  [validVariantRule.targetId]: {
    targetId: validVariantRule.targetId,
    targetType: "variant",
    productId: "gid://shopify/Product/1002",
    productTitle: "Gadget",
    variantTitle: "Blue",
  },
};

const draftRule: WholesaleRule = {
  ...validProductRule,
  id: "rule-draft",
  status: "draft",
  targetId: "gid://shopify/Product/1999",
};

const rules = [validProductRule, validVariantRule, draftRule];
const targets = simulationTargets(rules, catalog);

describe("simulationTargets", () => {
  it("lists only active rule targets, labelled from the catalog", () => {
    expect(targets.map((t) => t.targetId)).toEqual([validProductRule.targetId, validVariantRule.targetId]);
    expect(targets[0].label).toBe("Bulk Widget (any variant)");
    expect(targets[1].label).toBe("Gadget · Blue (variant)");
    expect(targets[1].productId).toBe("gid://shopify/Product/1002");
  });

  it("falls back to the rule title when the catalog has no entry", () => {
    const t = simulationTargets([validProductRule], {});
    expect(t[0].label).toBe(`${validProductRule.title} (any variant)`);
  });
});

describe("simulateCart (runs the real Function code)", () => {
  it("blocks below MOQ with the exact checkout message and gives no discount", () => {
    const r = simulateCart(rules, targets, [{ targetId: validProductRule.targetId, quantity: 6 }]);
    expect(r.checkoutAllowed).toBe(false);
    expect(r.lines[0].blocked).toBe(true);
    expect(r.lines[0].message).toBe(
      checkoutBlockMessage({ productTitle: "Bulk Widget", moq: 12, casePackMultiple: 6, reason: "below-moq" }),
    );
    expect(r.lines[0].discountPercent).toBeNull();
  });

  it("blocks a quantity that is not a case-pack multiple", () => {
    const r = simulateCart(rules, targets, [{ targetId: validProductRule.targetId, quantity: 13 }]);
    expect(r.lines[0].message).toBe("Bulk Widget must be ordered in multiples of 6.");
    expect(r.lines[0].discountPercent).toBeNull();
  });

  it("allows valid quantities and applies the highest eligible tier", () => {
    const r = simulateCart(rules, targets, [
      { targetId: validProductRule.targetId, quantity: 24 },
      { targetId: validVariantRule.targetId, quantity: 20 },
    ]);
    expect(r.checkoutAllowed).toBe(true);
    expect(r.lines.map((l) => l.discountPercent)).toEqual([10, 12]);
    expect(r.lines[0].discountMessage).toBe("Wholesale 10% Tier Discount");
    expect(r.discountedCount).toBe(2);
  });

  it("evaluates each line independently in a mixed cart", () => {
    const r = simulateCart(rules, targets, [
      { targetId: validProductRule.targetId, quantity: 48 },
      { targetId: validVariantRule.targetId, quantity: 7 },
    ]);
    expect(r.blockedCount).toBe(1);
    expect(r.lines[0]).toMatchObject({ blocked: false, discountPercent: 15, inputIndex: 0 });
    expect(r.lines[1]).toMatchObject({ blocked: true, discountPercent: null, inputIndex: 1 });
    expect(r.lines[1].message).toBe("Gadget (Blue) requires a minimum quantity of 10.");
  });

  it("ignores draft rules and unknown targets, like checkout", () => {
    const r = simulateCart(rules, targets, [
      { targetId: draftRule.targetId, quantity: 1 },
      { targetId: validProductRule.targetId, quantity: 12 },
    ]);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ inputIndex: 1, blocked: false, discountPercent: 5 });
  });

  it("caps the cart at MAX_SIMULATED_LINES", () => {
    const many = Array.from({ length: MAX_SIMULATED_LINES + 3 }, () => ({
      targetId: validProductRule.targetId,
      quantity: 12,
    }));
    expect(simulateCart(rules, targets, many).lines).toHaveLength(MAX_SIMULATED_LINES);
  });

  it("returns an allowed empty result when nothing is active", () => {
    const r = simulateCart([draftRule], simulationTargets([draftRule], {}), [{ targetId: draftRule.targetId, quantity: 1 }]);
    expect(r).toEqual({ lines: [], blockedCount: 0, discountedCount: 0, checkoutAllowed: true });
  });
});
