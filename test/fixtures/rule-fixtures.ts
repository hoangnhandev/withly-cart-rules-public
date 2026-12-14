import type { WholesaleRule, RuleConfig } from "../../app/domain/types";

export const CURRENT_RULE_SCHEMA_VERSION = 1;

export const validProductRule: WholesaleRule = {
  id: "rule-prod-001",
  title: "Bulk Widget Product Rule",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/1001",
  moq: 12,
  casePackMultiple: 6,
  discountTiers: [
    { minQuantity: 12, percentage: 5 },
    { minQuantity: 24, percentage: 10 },
    { minQuantity: 48, percentage: 15 },
  ],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const validVariantRule: WholesaleRule = {
  id: "rule-var-001",
  title: "Bulk Gadget Blue Variant Rule",
  status: "active",
  targetType: "variant",
  targetId: "gid://shopify/ProductVariant/2001",
  productId: "gid://shopify/Product/1002",
  moq: 10,
  casePackMultiple: 5,
  discountTiers: [
    { minQuantity: 10, percentage: 5 },
    { minQuantity: 20, percentage: 12 },
  ],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const moqEqualsCasePackRule: WholesaleRule = {
  id: "rule-moq-eq-casepack",
  title: "MOQ equals Case Pack",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/1003",
  moq: 10,
  casePackMultiple: 10,
  discountTiers: [{ minQuantity: 10, percentage: 5 }],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const moqIncompatibleWithCasePackRule: WholesaleRule = {
  id: "rule-moq-incompatible",
  title: "Incompatible MOQ",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/1004",
  moq: 15,
  casePackMultiple: 6, // 15 is not divisible by 6
  discountTiers: [],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const moqLessThanCasePackRule: WholesaleRule = {
  id: "rule-moq-less-than-casepack",
  title: "MOQ Less than Case Pack",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/1005",
  moq: 3,
  casePackMultiple: 6, // MOQ cannot be less than a single case pack
  discountTiers: [],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const activeParentProductRule: WholesaleRule = {
  id: "rule-parent-prod",
  title: "Active Parent Product",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/5001",
  moq: 12,
  casePackMultiple: 6,
  discountTiers: [],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const activeChildVariantRule: WholesaleRule = {
  id: "rule-child-variant",
  title: "Active Child Variant",
  status: "active",
  targetType: "variant",
  targetId: "gid://shopify/ProductVariant/9001",
  productId: "gid://shopify/Product/5001", // Targets variant of Product/5001 -> Overlap!
  moq: 6,
  casePackMultiple: 6,
  discountTiers: [],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const draftChildVariantRule: WholesaleRule = {
  id: "rule-draft-child-variant",
  title: "Draft Child Variant",
  status: "draft", // Draft state does not conflict with active
  targetType: "variant",
  targetId: "gid://shopify/ProductVariant/9002",
  productId: "gid://shopify/Product/5001",
  moq: 6,
  casePackMultiple: 6,
  discountTiers: [],
  createdAt: "2026-10-07T10:00:00.000Z",
  updatedAt: "2026-10-07T10:00:00.000Z",
};

export const zeroQuantityRule = {
  ...validProductRule,
  id: "rule-zero-qty",
  moq: 0,
};

export const negativeQuantityRule = {
  ...validProductRule,
  id: "rule-neg-qty",
  casePackMultiple: -6,
};

export const fractionalQuantityRule = {
  ...validProductRule,
  id: "rule-frac-qty",
  moq: 12.5,
};

export const nonNumericQuantityRule = {
  ...validProductRule,
  id: "rule-non-numeric-qty",
  moq: "twelve" as unknown as number,
};

export const duplicateTiersRule = {
  ...validProductRule,
  id: "rule-dup-tiers",
  discountTiers: [
    { minQuantity: 12, percentage: 5 },
    { minQuantity: 12, percentage: 10 },
  ],
};

export const unsortedTierQuantitiesRule = {
  ...validProductRule,
  id: "rule-unsorted-tier-qty",
  discountTiers: [
    { minQuantity: 24, percentage: 10 },
    { minQuantity: 12, percentage: 5 },
  ],
};

export const unsortedTierPercentagesRule = {
  ...validProductRule,
  id: "rule-unsorted-tier-pct",
  discountTiers: [
    { minQuantity: 12, percentage: 15 },
    { minQuantity: 24, percentage: 10 }, // 24 has smaller discount than 12
  ],
};

export const percentageTooHighRule = {
  ...validProductRule,
  id: "rule-pct-high",
  discountTiers: [{ minQuantity: 12, percentage: 105 }],
};

export const percentageZeroOrNegativeRule = {
  ...validProductRule,
  id: "rule-pct-zero",
  discountTiers: [{ minQuantity: 12, percentage: 0 }],
};

export const tierNotCasePackMultipleRule = {
  ...validProductRule,
  id: "rule-tier-not-casepack",
  casePackMultiple: 6,
  discountTiers: [{ minQuantity: 15, percentage: 10 }], // 15 is not divisible by 6
};

export const tierQuantityBelowMoqRule = {
  ...validProductRule,
  id: "rule-tier-below-moq",
  moq: 24,
  casePackMultiple: 6,
  discountTiers: [{ minQuantity: 12, percentage: 5 }], // 12 is below moq 24
};

export const malformedVersionConfig = {
  version: "invalid-version",
  rules: [validProductRule],
};

export const staleVersionConfig = {
  version: 0,
  rules: [validProductRule],
};

export const validConfig: RuleConfig = {
  version: CURRENT_RULE_SCHEMA_VERSION,
  rules: [validProductRule, validVariantRule],
};
