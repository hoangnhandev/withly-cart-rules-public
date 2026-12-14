import { describe, it, expect } from "vitest";
import type { WholesaleRule, RuleConfig } from "../../app/domain/types";
import { selectEligibleTier } from "../../extensions/tier-discount/src/run";
import {
  parseRule,
  parseRuleConfig,
  validateRule,
  validateRuleDraft,
  validateRuleCollection,
  deriveValidationConfig,
  deriveDiscountConfig,
  calculateEligibleDiscountTier,
  RuleErrorCode,
  MAX_SAFE_INT32,
} from "../../app/domain/rule-schema";
import {
  CURRENT_RULE_SCHEMA_VERSION,
  validProductRule,
  validVariantRule,
  moqEqualsCasePackRule,
  moqIncompatibleWithCasePackRule,
  moqLessThanCasePackRule,
  activeParentProductRule,
  activeChildVariantRule,
  draftChildVariantRule,
  zeroQuantityRule,
  negativeQuantityRule,
  fractionalQuantityRule,
  nonNumericQuantityRule,
  duplicateTiersRule,
  unsortedTierQuantitiesRule,
  unsortedTierPercentagesRule,
  percentageTooHighRule,
  percentageZeroOrNegativeRule,
  tierNotCasePackMultipleRule,
  tierQuantityBelowMoqRule,
  malformedVersionConfig,
  staleVersionConfig,
  validConfig,
} from "../fixtures/rule-fixtures";

describe("Rule Domain Schema & Validation", () => {
  describe("Individual Rule Validation", () => {
    it("validates a valid product rule with tiers", () => {
      const result = validateRule(validProductRule);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("validates a valid variant rule with parent product reference", () => {
      const result = validateRule(validVariantRule);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("validateRuleDraft validates candidate without an id field", () => {
      const draftCandidate = { ...validProductRule };
      delete (draftCandidate as Record<string, unknown>).id;
      const result = validateRuleDraft(draftCandidate);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("validateRule fails if id is missing by default", () => {
      const draftCandidate = { ...validProductRule };
      delete (draftCandidate as Record<string, unknown>).id;
      const result = validateRule(draftCandidate);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_JSON,
          field: "id",
        })
      );
    });

    it("accepts MOQ strictly equal to case-pack multiple", () => {
      const result = validateRule(moqEqualsCasePackRule);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("rejects MOQ when not divisible by case-pack multiple", () => {
      const result = validateRule(moqIncompatibleWithCasePackRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.MOQ_INCOMPATIBLE_WITH_CASE_PACK,
        })
      );
    });

    it("rejects MOQ when smaller than case-pack multiple", () => {
      const result = validateRule(moqLessThanCasePackRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.MOQ_INCOMPATIBLE_WITH_CASE_PACK,
        })
      );
    });

    it("rejects zero quantity for MOQ or casePackMultiple", () => {
      const result = validateRule(zeroQuantityRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
        })
      );
    });

    it("rejects negative quantity", () => {
      const result = validateRule(negativeQuantityRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
        })
      );
    });

    it("rejects fractional quantity", () => {
      const result = validateRule(fractionalQuantityRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
        })
      );
    });

    it("rejects non-numeric quantity", () => {
      const result = validateRule(nonNumericQuantityRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
        })
      );
    });

    it("rejects duplicate tier minimum quantities", () => {
      const result = validateRule(duplicateTiersRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.UNSORTED_OR_DUPLICATE_TIERS,
        })
      );
    });

    it("rejects unsorted tier quantities", () => {
      const result = validateRule(unsortedTierQuantitiesRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.UNSORTED_OR_DUPLICATE_TIERS,
        })
      );
    });

    it("rejects unsorted tier percentages", () => {
      const result = validateRule(unsortedTierPercentagesRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.UNSORTED_PERCENTAGES,
        })
      );
    });

    it("rejects discount percentage above 100", () => {
      const result = validateRule(percentageTooHighRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_PERCENTAGE,
        })
      );
    });

    it("rejects discount percentage <= 0", () => {
      const result = validateRule(percentageZeroOrNegativeRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_PERCENTAGE,
        })
      );
    });

    it("rejects tier quantity that is not a multiple of case-pack", () => {
      const result = validateRule(tierNotCasePackMultipleRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.TIER_NOT_CASE_PACK_MULTIPLE,
        })
      );
    });

    it("rejects tier quantity lower than MOQ", () => {
      const result = validateRule(tierQuantityBelowMoqRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.TIER_BELOW_MOQ,
        })
      );
    });
    it("rejects product target with invalid GID format", () => {
      const invalidGidRule = {
        ...validProductRule,
        targetId: "not-a-valid-gid",
      };
      const result = validateRule(invalidGidRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_TARGET,
        })
      );
    });

    it("rejects variant rule missing parent productId", () => {
      const missingParentRule = {
        ...validVariantRule,
        productId: undefined,
      };
      const result = validateRule(missingParentRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_PARENT_PRODUCT,
        })
      );
    });

    it("rejects variant rule with malformed parent productId GID", () => {
      const malformedParentRule = {
        ...validVariantRule,
        productId: "gid://shopify/ProductVariant/9999",
      };
      const result = validateRule(malformedParentRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_PARENT_PRODUCT,
        })
      );
    });

    it("rejects prototype names used as status (F2)", () => {
      const protoStatusRule = {
        ...validProductRule,
        status: "toString",
      };
      const result = validateRule(protoStatusRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_STATUS,
        })
      );
    });

    it("rejects prototype names used as targetType (F2)", () => {
      const protoTargetRule = {
        ...validProductRule,
        targetType: "constructor",
      };
      const result = validateRule(protoTargetRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_TARGET,
        })
      );
    });

    it("rejects unsafe integer outside Number.isSafeInteger (F9)", () => {
      const unsafeIntRule = {
        ...validProductRule,
        moq: Number.MAX_SAFE_INTEGER + 10,
      };
      const result = validateRule(unsafeIntRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
        })
      );
    });

    it("rejects invalid timestamp format (F8)", () => {
      const invalidTimestampRule = {
        ...validProductRule,
        createdAt: "not-a-date",
      };
      const result = validateRule(invalidTimestampRule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_TIMESTAMP,
        })
      );
    });
  });

  describe("Rule Collection & Overlap Validation", () => {
    it("rejects active product and active child-variant rule overlap", () => {
      const result = validateRuleCollection([
        activeParentProductRule,
        activeChildVariantRule,
      ]);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.ACTIVE_TARGET_OVERLAP,
        })
      );
    });

    it("allows active product rule alongside draft child-variant rule", () => {
      const result = validateRuleCollection([
        activeParentProductRule,
        draftChildVariantRule,
      ]);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("rejects duplicate active rules on identical target", () => {
      const duplicateProductRule: WholesaleRule = {
        ...validProductRule,
        id: "rule-prod-dup",
      };
      const result = validateRuleCollection([
        validProductRule,
        duplicateProductRule,
      ]);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.DUPLICATE_ACTIVE_TARGET,
        })
      );
    });
  });

  describe("Rule JSON Parsing & Deserialization", () => {
    it("parses valid rule JSON string safely", () => {
      const json = JSON.stringify(validProductRule);
      const parsed = parseRule(json);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.id).toBe(validProductRule.id);
        expect(parsed.data.moq).toBe(12);
      }
    });

    it("safely rejects malformed JSON string without throw", () => {
      const parsed = parseRule("{ invalid json string ");
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.code).toBe(RuleErrorCode.INVALID_JSON);
      }
    });

    it("safely rejects non-object primitives", () => {
      const parsed = parseRule("null");
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.code).toBe(RuleErrorCode.INVALID_JSON);
      }
    });

    it("parses valid configuration object", () => {
      const parsed = parseRuleConfig(validConfig);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.version).toBe(CURRENT_RULE_SCHEMA_VERSION);
        expect(parsed.data.rules).toHaveLength(2);
      }
    });

    it("rejects configuration with invalid version", () => {
      const parsed = parseRuleConfig(malformedVersionConfig);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.code).toBe(RuleErrorCode.INVALID_VERSION);
      }
    });

    it("rejects configuration with stale version", () => {
      const parsed = parseRuleConfig(staleVersionConfig);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.code).toBe(RuleErrorCode.INVALID_VERSION);
      }
    });
    it("safely rejects malformed version without throwing TypeError (F3)", () => {
      const malformedObjVersion = JSON.stringify({
        version: { toString: null },
        rules: [],
      });
      const parsed = parseRuleConfig(malformedObjVersion);
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.code).toBe(RuleErrorCode.INVALID_VERSION);
      }
    });

    it("normalizes output and strips unexpected extraneous fields on parse (F8)", () => {
      const rawWithExcess = JSON.stringify({
        ...validProductRule,
        extraField: "should-be-stripped",
        maliciousPayload: { hacker: true },
      });
      const parsed = parseRule(rawWithExcess);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect("extraField" in parsed.data).toBe(false);
        expect("maliciousPayload" in parsed.data).toBe(false);
        expect(parsed.data.id).toBe(validProductRule.id);
      }
    });
  });

  describe("Snapshot Derivation for Functions", () => {
    it("derives validation snapshot excluding draft and disabled rules", () => {
      const configWithMixedStatuses: RuleConfig = {
        version: CURRENT_RULE_SCHEMA_VERSION,
        rules: [
          validProductRule,
          draftChildVariantRule,
          { ...validVariantRule, id: "disabled-rule", status: "disabled" as const },
        ],
      };

      const validationConfig = deriveValidationConfig(configWithMixedStatuses);
      expect(validationConfig.version).toBe(CURRENT_RULE_SCHEMA_VERSION);
      expect(validationConfig.rules).toHaveLength(1);
      expect(validationConfig.rules[0]).toEqual({
        id: validProductRule.id,
        targetType: validProductRule.targetType,
        targetId: validProductRule.targetId,
        productId: undefined,
        moq: 12,
        casePackMultiple: 6,
      });
    });

    it("derives discount snapshot with only active rules and tier details", () => {
      const configWithMixedStatuses: RuleConfig = {
        version: CURRENT_RULE_SCHEMA_VERSION,
        rules: [
          validProductRule,
          draftChildVariantRule,
        ],
      };

      const discountConfig = deriveDiscountConfig(configWithMixedStatuses);
      expect(discountConfig.version).toBe(CURRENT_RULE_SCHEMA_VERSION);
      expect(discountConfig.rules).toHaveLength(1);
      expect(discountConfig.rules[0]).toEqual({
        id: validProductRule.id,
        targetType: validProductRule.targetType,
        targetId: validProductRule.targetId,
        moq: validProductRule.moq,
        casePackMultiple: validProductRule.casePackMultiple,
        discountTiers: validProductRule.discountTiers,
      });
    });

    it("guarantees both derived snapshots share identical version", () => {
      const val = deriveValidationConfig(validConfig);
      const disc = deriveDiscountConfig(validConfig);
      expect(val.version).toBe(disc.version);
    });
    it("ensures derived discount snapshot tiers are deeply cloned and isolated (F10)", () => {
      const config: RuleConfig = {
        version: CURRENT_RULE_SCHEMA_VERSION,
        rules: [validProductRule],
      };
      const derived = deriveDiscountConfig(config);
      expect(derived.rules[0].discountTiers).toHaveLength(3);
      derived.rules[0].discountTiers[0].percentage = 99;
      expect(config.rules[0].discountTiers[0].percentage).toBe(5);
    });
  });

  describe("calculateEligibleDiscountTier", () => {
    const sampleTiers = [
      { minQuantity: 12, percentage: 5 },
      { minQuantity: 24, percentage: 10 },
      { minQuantity: 48, percentage: 15 },
    ];

    it("returns null for empty tiers or invalid quantities", () => {
      expect(calculateEligibleDiscountTier([], 20)).toBeNull();
      expect(calculateEligibleDiscountTier(sampleTiers, 0)).toBeNull();
      expect(calculateEligibleDiscountTier(sampleTiers, -5)).toBeNull();
      expect(calculateEligibleDiscountTier(sampleTiers, 1.5)).toBeNull();
    });

    it("returns null when quantity is below first tier", () => {
      expect(calculateEligibleDiscountTier(sampleTiers, 6)).toBeNull();
      expect(calculateEligibleDiscountTier(sampleTiers, 11)).toBeNull();
    });

    it("evaluates correct tier across boundaries and ranges", () => {
      expect(calculateEligibleDiscountTier(sampleTiers, 12)).toEqual({ minQuantity: 12, percentage: 5 });
      expect(calculateEligibleDiscountTier(sampleTiers, 18)).toEqual({ minQuantity: 12, percentage: 5 });
      expect(calculateEligibleDiscountTier(sampleTiers, 24)).toEqual({ minQuantity: 24, percentage: 10 });
      expect(calculateEligibleDiscountTier(sampleTiers, 36)).toEqual({ minQuantity: 24, percentage: 10 });
      expect(calculateEligibleDiscountTier(sampleTiers, 48)).toEqual({ minQuantity: 48, percentage: 15 });
      expect(calculateEligibleDiscountTier(sampleTiers, 96)).toEqual({ minQuantity: 48, percentage: 15 });
    });

    it("selects highest percentage tier if unsorted tiers are provided", () => {
      const unsorted = [
        { minQuantity: 48, percentage: 15 },
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ];
      expect(calculateEligibleDiscountTier(unsorted, 30)).toEqual({ minQuantity: 24, percentage: 10 });
    });

    it("strictly agrees with Function selectEligibleTier across all quantities", () => {
      const testQuantities = [0, 5, 11, 12, 13, 18, 23, 24, 25, 47, 48, 49, 100, 250];
      for (const q of testQuantities) {
        const domainResult = calculateEligibleDiscountTier(sampleTiers, q);
        const functionResult = selectEligibleTier(sampleTiers, q);
        expect(domainResult).toEqual(functionResult);
      }
    });
  });

  describe("32-bit Integer Boundary Limits (B03 / Defect 4)", () => {
    it("accepts MAX_SAFE_INT32 (2,147,483,647) for moq and casePackMultiple", () => {
      const rule: WholesaleRule = {
        id: "int32-max-rule",
        title: "Int32 Max Rule",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: MAX_SAFE_INT32,
        casePackMultiple: MAX_SAFE_INT32,
        discountTiers: [],
      };
      const result = validateRule(rule);
      expect(result.isValid).toBe(true);
    });

    it("rejects moq exceeding MAX_SAFE_INT32 (2,147,483,648)", () => {
      const rule: WholesaleRule = {
        id: "int32-overflow-rule",
        title: "Int32 Overflow Rule",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: MAX_SAFE_INT32 + 1,
        casePackMultiple: 1,
        discountTiers: [],
      };
      const result = validateRule(rule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
          field: "moq",
        })
      );
    });

    it("rejects casePackMultiple exceeding MAX_SAFE_INT32", () => {
      const rule: WholesaleRule = {
        id: "int32-case-overflow-rule",
        title: "Int32 Case Overflow Rule",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 10,
        casePackMultiple: MAX_SAFE_INT32 + 1,
        discountTiers: [],
      };
      const result = validateRule(rule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_QUANTITY,
          field: "casePackMultiple",
        })
      );
    });

    it("rejects tier minQuantity exceeding MAX_SAFE_INT32", () => {
      const rule: WholesaleRule = {
        id: "int32-tier-overflow-rule",
        title: "Int32 Tier Overflow Rule",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 6,
        casePackMultiple: 6,
        discountTiers: [
          { minQuantity: MAX_SAFE_INT32 + 1, percentage: 10 },
        ],
      };
      const result = validateRule(rule);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          code: RuleErrorCode.INVALID_TIER,
          field: "discountTiers[0].minQuantity",
        })
      );
    });
  });
});
