import type { DiscountTier, WholesaleRule } from "./types";
import { pluralNoun } from "./pluralize";
import { createHash } from "node:crypto";
import { buyerItemLabel, checkoutBlockMessage } from "virtual:cart-ext/cart-checkout-validation/src/buyer-message";

export interface OnboardingTestCase {
  id: "below-moq" | "invalid-pack" | "valid-moq" | "tier-discount";
  title: string;
  quantity: number;
  expectedResult: string;
  isNegative: boolean;
}

export interface RuleOnboardingState {
  rule: WholesaleRule | null;
  step1Completed: boolean; // At least one rule exists
  step2Completed: boolean; // Selected rule is active and Shopify Functions are active
  step3Completed: boolean; // Step 2 is complete AND manual confirmation matches current fingerprint
  testCases: OnboardingTestCase[];
  configFingerprint: string | null;
  confirmedFingerprint: string | null;
  confirmedAt: string | null;
  isStaleConfirmation: boolean;
}

/**
 * Computes a deterministic SHA-256 fingerprint for a rule's enforcement configuration.
 * Canonical tuple v1: ID, targetType, targetId, productId, moq, casePackMultiple, sorted discountTiers.
 * Intentionally EXCLUDES title, status, timestamps. Changing title does not invalidate test confirmation.
 */
export function computeRuleConfigFingerprint(rule: WholesaleRule): string {
  // Sort tiers strictly by minQuantity ascending
  const sortedTiers = [...rule.discountTiers].sort((a, b) => a.minQuantity - b.minQuantity);
  
  const payload = {
    v: 1,
    id: rule.id,
    targetType: rule.targetType,
    targetId: rule.targetId,
    productId: rule.productId ?? null,
    moq: rule.moq,
    casePackMultiple: rule.casePackMultiple,
    discountTiers: sortedTiers.map((t) => ({
      minQuantity: t.minQuantity,
      percentage: t.percentage,
    })),
  };

  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/**
 * Lists every tier from the selected rule, lowest quantity first.
 * Example: "4+ units: 10% off, 6+ units: 15% off".
 * A threshold of 1 uses "unit"; every larger threshold uses "units".
 */
export function formatVolumeDiscountLadder(tiers: DiscountTier[]): string {
  return [...tiers]
    .sort((a, b) => a.minQuantity - b.minQuantity || a.percentage - b.percentage)
    .map(
      (tier) =>
        `${tier.minQuantity}+ ${pluralNoun(tier.minQuantity, "unit")}: ${tier.percentage}% off`,
    )
    .join(", ");
}

/**
 * Checkout guidance for the selected rule's discount tiers.
 * One tier: "Checkout applies this volume discount (4+ units: 10% off)."
 * Several: "Checkout applies these volume discounts (4+ units: 10% off, 6+ units: 15% off)."
 */
export function formatTierDiscountExpectation(tiers: DiscountTier[]): string {
  const ladder = formatVolumeDiscountLadder(tiers);
  const discount = pluralNoun(tiers.length, "discount");
  if (tiers.length === 1) {
    return `Checkout applies this volume ${discount} (${ladder}).`;
  }
  return `Checkout applies these volume ${discount} (${ladder}).`;
}

/**
 * Generates applicable storefront checkout test cases based on rule invariants.
 * Prevents impossible tests:
 * - If moq <= 1, no "below-moq" test case.
 * - If casePackMultiple <= 1, no "invalid-pack" test case.
 * - If discountTiers is empty, no "tier-discount" test case.
 */
export function generateRuleTestCases(
  rule: WholesaleRule,
  label?: { productTitle?: string | null; variantTitle?: string | null },
): OnboardingTestCase[] {
  const cases: OnboardingTestCase[] = [];
  const names = {
    productTitle: label?.productTitle,
    variantTitle: label?.variantTitle,
  };

  // 1. Below MOQ (Only if MOQ > 1)
  if (rule.moq > 1) {
    cases.push({
      id: "below-moq",
      title: "Test Below Minimum Order Quantity",
      quantity: rule.moq - 1,
      expectedResult: `At checkout, Shopify shows: ${checkoutBlockMessage({
        ...names,
        moq: rule.moq,
        casePackMultiple: rule.casePackMultiple,
        reason: "below-moq",
      })}`,
      isNegative: true,
    });
  }

  // 2. Invalid Case-Pack Multiple (Only if Pack > 1)
  if (rule.casePackMultiple > 1) {
    // Pick an integer >= moq that is NOT a multiple of casePackMultiple
    // Since moq % casePackMultiple === 0, moq + 1 is guaranteed not to be a multiple (pack > 1)
    const invalidQty = rule.moq + 1;
    cases.push({
      id: "invalid-pack",
      title: "Test Invalid Packaging Multiple",
      quantity: invalidQty,
      expectedResult: `At checkout, Shopify shows: ${checkoutBlockMessage({
        ...names,
        moq: rule.moq,
        casePackMultiple: rule.casePackMultiple,
        reason: "invalid-pack",
      })}`,
      isNegative: true,
    });
  }

  // 3. Valid MOQ Order
  cases.push({
    id: "valid-moq",
    title: "Test Valid Order Quantity",
    quantity: rule.moq,
    expectedResult: `Checkout continues. Add to cart is allowed, and checkout does not show a quantity error for ${buyerItemLabel(names.productTitle, names.variantTitle)}.`,
    isNegative: false,
  });

  // 4. Eligible tier discounts. The suggested quantity is the lowest tier;
  // the expected result names every tier on the selected rule.
  if (rule.discountTiers.length > 0) {
    const sortedTiers = [...rule.discountTiers].sort((a, b) => a.minQuantity - b.minQuantity);
    const firstTier = sortedTiers[0];
    cases.push({
      id: "tier-discount",
      title: "Test Tiered Volume Discount",
      quantity: firstTier.minQuantity,
      expectedResult: formatTierDiscountExpectation(sortedTiers),
      isNegative: false,
    });
  }

  return cases;
}

/**
 * Selects the most relevant rule to guide the merchant through onboarding.
 * Priority:
 * 1. Explicitly requested rule (if valid and owned)
 * 2. Confirmed active rule that is still valid
 * 3. Oldest active rule
 * 4. Oldest draft rule
 * 5. Oldest saved rule
 */
export function selectOnboardingRule(
  rules: WholesaleRule[],
  options?: {
    explicitRuleId?: string | null;
    confirmedRuleId?: string | null;
  }
): WholesaleRule | null {
  if (rules.length === 0) return null;

  if (options?.explicitRuleId) {
    const matched = rules.find((r) => r.id === options.explicitRuleId);
    if (matched) return matched;
  }

  if (options?.confirmedRuleId) {
    const matched = rules.find((r) => r.id === options.confirmedRuleId && r.status === "active");
    if (matched) return matched;
  }

  // Sort rules deterministically by createdAt asc, then id asc
  const sorted = [...rules].sort((a, b) => {
    const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (tA !== tB) return tA - tB;
    return a.id.localeCompare(b.id);
  });

  const activeRules = sorted.filter((r) => r.status === "active");
  if (activeRules.length > 0) {
    return activeRules[0];
  }

  return sorted[0];
}
