import {
  type CartLinesDiscountsGenerateRunResult,
  type CartOperation,
  type ProductDiscountCandidate,
  type RunInput,
  ProductDiscountSelectionStrategy,
} from "../generated/api";

export type {
  RunInput as DiscountRunInput,
  CartLinesDiscountsGenerateRunResult as FunctionRunResult,
};

export const EMPTY_DISCOUNT: CartLinesDiscountsGenerateRunResult = {
  operations: [],
};

export interface DiscountTierConfigItem {
  minQuantity: number;
  percentage: number;
}

export interface DiscountRuleConfigItem {
  id: string;
  targetType: "product" | "variant";
  targetId: string;
  /**
   * Present on snapshots published with the order-constraint gate.
   * Omitted on older discount_config values; those keep the previous tier-only behavior.
   */
  moq?: number;
  casePackMultiple?: number;
  discountTiers: DiscountTierConfigItem[];
}

export interface DiscountConfigPayload {
  version: number;
  rules: DiscountRuleConfigItem[];
}

/**
 * Pure tier selection: evaluates candidate tiers for a given quantity.
 * Defensively filters invalid tiers and sorts so highest percentage/quantity tier wins.
 */
export function selectEligibleTier(
  tiers: DiscountTierConfigItem[],
  quantity: number,
): DiscountTierConfigItem | null {
  if (!tiers || tiers.length === 0 || quantity <= 0) {
    return null;
  }

  let bestTier: DiscountTierConfigItem | null = null;

  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i];
    if (!tier || typeof tier !== "object") continue;

    const minQty = tier.minQuantity;
    const pct = tier.percentage;

    // Defense: skip non-integers, non-positive minQty, and out-of-range percentages
    if (!Number.isSafeInteger(minQty) || minQty < 1) continue;
    if (typeof pct !== "number" || !Number.isFinite(pct) || pct <= 0 || pct > 100) continue;

    if (quantity >= minQty) {
      if (
        !bestTier ||
        pct > bestTier.percentage ||
        (pct === bestTier.percentage && minQty > bestTier.minQuantity)
      ) {
        bestTier = tier;
      }
    }
  }

  return bestTier;
}

/**
 * True when this line quantity would pass cart validation for the rule.
 * Snapshots published before moq/casePack were copied into discount_config omit both
 * fields; those keep applying tiers so a function deploy does not drop live discounts
 * before the shop republishes.
 */
export function orderQuantityIsAllowed(
  quantity: number,
  moq: number | undefined,
  casePackMultiple: number | undefined,
): boolean {
  const hasMoq = typeof moq === "number";
  const hasPack = typeof casePackMultiple === "number";
  if (!hasMoq && !hasPack) {
    return true;
  }
  if (!hasMoq || !hasPack) return false;
  if (!Number.isSafeInteger(quantity) || quantity < 1) return false;
  if (!Number.isSafeInteger(moq) || !Number.isSafeInteger(casePackMultiple)) return false;
  if (moq < 1 || casePackMultiple < 1) return false;
  if (moq < casePackMultiple || moq % casePackMultiple !== 0) return false;
  return quantity >= moq && quantity % casePackMultiple === 0;
}

export function run(input: RunInput): CartLinesDiscountsGenerateRunResult {
  const rawMetafield = input.discount?.metafield?.value;
  if (!rawMetafield || typeof rawMetafield !== "string") {
    return EMPTY_DISCOUNT;
  }

  let config: DiscountConfigPayload;
  try {
    const parsed = JSON.parse(rawMetafield);
    if (!parsed || typeof parsed !== "object") {
      return EMPTY_DISCOUNT;
    }
    if (parsed.version !== 1) {
      return EMPTY_DISCOUNT;
    }
    if (!Array.isArray(parsed.rules)) {
      return EMPTY_DISCOUNT;
    }
    config = parsed as DiscountConfigPayload;
  } catch {
    return EMPTY_DISCOUNT;
  }

  const { rules } = config;
  if (!rules || rules.length === 0) {
    return EMPTY_DISCOUNT;
  }

  const sanitizedRules: DiscountRuleConfigItem[] = [];
  for (const r of rules) {
    if (!r || typeof r !== "object") continue;
    if (r.targetType !== "product" && r.targetType !== "variant") continue;
    if (typeof r.targetId !== "string" || !r.targetId) continue;
    if (!Array.isArray(r.discountTiers)) continue;
    sanitizedRules.push(r);
  }

  if (sanitizedRules.length === 0) {
    return EMPTY_DISCOUNT;
  }

  const candidates: ProductDiscountCandidate[] = [];

  for (const line of input.cart.lines) {
    if (line.merchandise.__typename !== "ProductVariant") {
      continue;
    }

    const variantId: string = line.merchandise.id;
    const productId = line.merchandise.product?.id;

    // Strict rule matching (active overlap is rejected at admin save time)
    const matchingRule = sanitizedRules.find((rule) => {
      if (rule.targetType === "variant") {
        return rule.targetId === variantId;
      }
      if (rule.targetType === "product") {
        return Boolean(productId && rule.targetId === productId);
      }
      return false;
    });

    if (!matchingRule) {
      continue;
    }

    if (!orderQuantityIsAllowed(line.quantity, matchingRule.moq, matchingRule.casePackMultiple)) {
      continue;
    }

    const eligibleTier = selectEligibleTier(matchingRule.discountTiers, line.quantity);
    if (!eligibleTier) {
      continue;
    }

    candidates.push({
      message: `Wholesale ${eligibleTier.percentage}% Tier Discount`,
      targets: [
        {
          cartLine: {
            id: line.id,
          },
        },
      ],
      value: {
        percentage: {
          value: String(eligibleTier.percentage),
        },
      },
    });
  }

  if (candidates.length === 0) {
    return EMPTY_DISCOUNT;
  }

  const operations: CartOperation[] = [
    {
      productDiscountsAdd: {
        candidates,
        selectionStrategy: ProductDiscountSelectionStrategy.All,
      },
    },
  ];

  return { operations };
}
