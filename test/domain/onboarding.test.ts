import { describe, it, expect } from "vitest";
import {
  computeRuleConfigFingerprint,
  formatTierDiscountExpectation,
  formatVolumeDiscountLadder,
  generateRuleTestCases,
  selectOnboardingRule,
} from "../../app/domain/onboarding";
import type { WholesaleRule } from "../../app/domain/types";

describe("Onboarding Domain Logic", () => {
  const baseRule: WholesaleRule = {
    id: "rule-1",
    title: "Test Rule",
    status: "active",
    targetType: "product",
    targetId: "gid://shopify/Product/123",
    moq: 12,
    casePackMultiple: 6,
    discountTiers: [
      { minQuantity: 12, percentage: 5 },
      { minQuantity: 24, percentage: 10 },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  describe("computeRuleConfigFingerprint", () => {
    it("computes deterministic SHA-256 fingerprint", () => {
      const fp1 = computeRuleConfigFingerprint(baseRule);
      const fp2 = computeRuleConfigFingerprint(baseRule);
      expect(fp1).toBe(fp2);
      expect(fp1).toMatch(/^[a-f0-9]{64}$/);
    });

    it("ignores title and status changes", () => {
      const fp1 = computeRuleConfigFingerprint(baseRule);
      const modifiedRule: WholesaleRule = {
        ...baseRule,
        title: "Completely Different Title",
        status: "draft",
        updatedAt: "2026-02-01T00:00:00.000Z",
      };
      const fp2 = computeRuleConfigFingerprint(modifiedRule);
      expect(fp1).toBe(fp2);
    });

    it("changes fingerprint when MOQ, pack, or tiers change", () => {
      const fp1 = computeRuleConfigFingerprint(baseRule);

      const modifiedMoq: WholesaleRule = { ...baseRule, moq: 24 };
      expect(computeRuleConfigFingerprint(modifiedMoq)).not.toBe(fp1);

      const modifiedPack: WholesaleRule = { ...baseRule, casePackMultiple: 12 };
      expect(computeRuleConfigFingerprint(modifiedPack)).not.toBe(fp1);

      const modifiedTiers: WholesaleRule = {
        ...baseRule,
        discountTiers: [{ minQuantity: 12, percentage: 8 }],
      };
      expect(computeRuleConfigFingerprint(modifiedTiers)).not.toBe(fp1);
    });

    it("produces identical fingerprint regardless of tier order input", () => {
      const ruleA: WholesaleRule = {
        ...baseRule,
        discountTiers: [
          { minQuantity: 12, percentage: 5 },
          { minQuantity: 24, percentage: 10 },
        ],
      };
      const ruleB: WholesaleRule = {
        ...baseRule,
        discountTiers: [
          { minQuantity: 24, percentage: 10 },
          { minQuantity: 12, percentage: 5 },
        ],
      };
      expect(computeRuleConfigFingerprint(ruleA)).toBe(computeRuleConfigFingerprint(ruleB));
    });
  });

  describe("generateRuleTestCases", () => {
    it("generates full test suite for standard rule with tiers", () => {
      const cases = generateRuleTestCases(baseRule);
      expect(cases).toHaveLength(4);
      expect(cases.map((c) => c.id)).toEqual([
        "below-moq",
        "invalid-pack",
        "valid-moq",
        "tier-discount",
      ]);
      expect(cases.find((c) => c.id === "below-moq")?.quantity).toBe(11);
      expect(cases.find((c) => c.id === "below-moq")?.expectedResult).toBe(
        "At checkout, Shopify shows: This item requires a minimum quantity of 12.",
      );
      expect(cases.find((c) => c.id === "invalid-pack")?.expectedResult).toBe(
        "At checkout, Shopify shows: This item must be ordered in multiples of 6.",
      );
      expect(cases.find((c) => c.id === "invalid-pack")?.quantity).toBe(13);
      expect(cases.find((c) => c.id === "valid-moq")?.quantity).toBe(12);
      expect(cases.find((c) => c.id === "tier-discount")?.quantity).toBe(12);
      expect(cases.find((c) => c.id === "tier-discount")?.expectedResult).toBe(
        "Checkout applies these volume discounts (12+ units: 5% off, 24+ units: 10% off).",
      );
    });

    it("describes every tier, including a single tier and a one-unit threshold", () => {
      expect(formatVolumeDiscountLadder([
        { minQuantity: 6, percentage: 15 },
        { minQuantity: 4, percentage: 10 },
      ])).toBe("4+ units: 10% off, 6+ units: 15% off");

      expect(formatTierDiscountExpectation([
        { minQuantity: 4, percentage: 10 },
      ])).toBe("Checkout applies this volume discount (4+ units: 10% off).");

      expect(formatTierDiscountExpectation([
        { minQuantity: 1, percentage: 10 },
        { minQuantity: 6, percentage: 15 },
      ])).toBe(
        "Checkout applies these volume discounts (1+ unit: 10% off, 6+ units: 15% off).",
      );

      const single = generateRuleTestCases({
        ...baseRule,
        moq: 4,
        casePackMultiple: 2,
        discountTiers: [
          { minQuantity: 6, percentage: 15 },
          { minQuantity: 4, percentage: 10 },
        ],
      });
      const tierCase = single.find((c) => c.id === "tier-discount");
      expect(tierCase?.quantity).toBe(4);
      expect(tierCase?.expectedResult).toContain("4+ units: 10% off, 6+ units: 15% off");
      expect(tierCase?.expectedResult).not.toBe("Checkout applies a 10% discount to this line.");
    });

    it("omits below-moq case when moq is 1", () => {
      const rule: WholesaleRule = {
        ...baseRule,
        moq: 1,
        casePackMultiple: 1,
        discountTiers: [],
      };
      const cases = generateRuleTestCases(rule);
      expect(cases.find((c) => c.id === "below-moq")).toBeUndefined();
      expect(cases.find((c) => c.id === "invalid-pack")).toBeUndefined();
      expect(cases.find((c) => c.id === "valid-moq")).toBeDefined();
      expect(cases.find((c) => c.id === "tier-discount")).toBeUndefined();
    });

    it("omits invalid-pack case when casePackMultiple is 1", () => {
      const rule: WholesaleRule = {
        ...baseRule,
        moq: 5,
        casePackMultiple: 1,
        discountTiers: [],
      };
      const cases = generateRuleTestCases(rule);
      expect(cases.find((c) => c.id === "below-moq")?.quantity).toBe(4);
      expect(cases.find((c) => c.id === "invalid-pack")).toBeUndefined();
      expect(cases.find((c) => c.id === "valid-moq")?.quantity).toBe(5);
    });

    it("omits tier-discount case when discountTiers is empty", () => {
      const rule: WholesaleRule = {
        ...baseRule,
        discountTiers: [],
      };
      const cases = generateRuleTestCases(rule);
      expect(cases.find((c) => c.id === "tier-discount")).toBeUndefined();
      expect(cases).toHaveLength(3);
    });
  });

  describe("selectOnboardingRule", () => {
    const draftRule: WholesaleRule = {
      ...baseRule,
      id: "draft-rule",
      status: "draft",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const activeRule1: WholesaleRule = {
      ...baseRule,
      id: "active-1",
      status: "active",
      createdAt: "2026-01-02T00:00:00.000Z",
    };
    const activeRule2: WholesaleRule = {
      ...baseRule,
      id: "active-2",
      status: "active",
      createdAt: "2026-01-03T00:00:00.000Z",
    };

    it("returns null when rules list is empty", () => {
      expect(selectOnboardingRule([])).toBeNull();
    });

    it("prioritizes explicitRuleId if present", () => {
      const selected = selectOnboardingRule([draftRule, activeRule1, activeRule2], {
        explicitRuleId: "draft-rule",
      });
      expect(selected?.id).toBe("draft-rule");
    });

    it("prioritizes confirmedRuleId if active", () => {
      const selected = selectOnboardingRule([draftRule, activeRule1, activeRule2], {
        confirmedRuleId: "active-2",
      });
      expect(selected?.id).toBe("active-2");
    });

    it("selects oldest active rule by default", () => {
      const selected = selectOnboardingRule([activeRule2, draftRule, activeRule1]);
      expect(selected?.id).toBe("active-1");
    });

    it("selects oldest draft rule when no active rules exist", () => {
      const draft2: WholesaleRule = {
        ...draftRule,
        id: "draft-2",
        createdAt: "2026-01-05T00:00:00.000Z",
      };
      const selected = selectOnboardingRule([draft2, draftRule]);
      expect(selected?.id).toBe("draft-rule");
    });
  });
});
