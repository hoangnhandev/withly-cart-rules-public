import { describe, it, expect } from "vitest";
import {
  run,
  EMPTY_DISCOUNT,
  orderQuantityIsAllowed,
  selectEligibleTier,
  type DiscountRunInput,
} from "./run";
import { CurrencyCode, ProductDiscountSelectionStrategy } from "../generated/api";

type CartLine = DiscountRunInput["cart"]["lines"][number];

describe("tier-discount function", () => {
  const sampleProductTiers = [
    { minQuantity: 12, percentage: 5 },
    { minQuantity: 24, percentage: 10 },
    { minQuantity: 48, percentage: 15 },
  ];

  const standardDiscountConfig = {
    version: 1,
    rules: [
      {
        id: "rule-prod-1",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: sampleProductTiers,
      },
      {
        id: "rule-var-2",
        targetType: "variant",
        targetId: "gid://shopify/ProductVariant/201",
        moq: 10,
        casePackMultiple: 5,
        discountTiers: [
          { minQuantity: 10, percentage: 8 },
          { minQuantity: 20, percentage: 16 },
        ],
      },
    ],
  };

  const createInput = (
    lines: CartLine[],
    metafieldValue: string | null = JSON.stringify(standardDiscountConfig),
  ): DiscountRunInput => ({
    cart: { lines },
    discount: metafieldValue !== null ? { metafield: { value: metafieldValue } } : { metafield: null },
  });

  const createLine = (
    id: string,
    quantity: number,
    variantId = "gid://shopify/ProductVariant/101",
    productId = "gid://shopify/Product/100",
  ): CartLine => ({
    id,
    quantity,
    cost: { amountPerQuantity: { amount: "10.00", currencyCode: CurrencyCode.Usd } },
    merchandise: {
      __typename: "ProductVariant",
      id: variantId,
      product: { id: productId },
    },
  });

  describe("order quantity gate", () => {
    it("allows a multiple at or above MOQ and rejects blocked quantities", () => {
      expect(orderQuantityIsAllowed(4, 2, 2)).toBe(true);
      expect(orderQuantityIsAllowed(5, 2, 2)).toBe(false);
      expect(orderQuantityIsAllowed(1, 2, 2)).toBe(false);
      expect(orderQuantityIsAllowed(5, undefined, undefined)).toBe(true);
      expect(orderQuantityIsAllowed(4, 2, undefined)).toBe(false);
    });
  });

  describe("pure tier selection (selectEligibleTier)", () => {
    it("returns null when tiers array is empty", () => {
      expect(selectEligibleTier([], 50)).toBeNull();
    });

    it("returns null when quantity is below first tier", () => {
      expect(selectEligibleTier(sampleProductTiers, 11)).toBeNull();
    });

    it("selects first tier at exact boundary", () => {
      const selected = selectEligibleTier(sampleProductTiers, 12);
      expect(selected).toEqual({ minQuantity: 12, percentage: 5 });
    });

    it("selects first tier when quantity is between tier 1 and tier 2", () => {
      const selected = selectEligibleTier(sampleProductTiers, 23);
      expect(selected).toEqual({ minQuantity: 12, percentage: 5 });
    });

    it("selects second tier at boundary", () => {
      const selected = selectEligibleTier(sampleProductTiers, 24);
      expect(selected).toEqual({ minQuantity: 24, percentage: 10 });
    });

    it("selects highest tier at boundary and beyond", () => {
      const selected = selectEligibleTier(sampleProductTiers, 48);
      expect(selected).toEqual({ minQuantity: 48, percentage: 15 });

      const selectedExceeding = selectEligibleTier(sampleProductTiers, 100);
      expect(selectedExceeding).toEqual({ minQuantity: 48, percentage: 15 });
    });

    it("correctly handles unsorted input tiers (guarantees monotonic resolution)", () => {
      const unsortedTiers = [
        { minQuantity: 48, percentage: 15 },
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ];
      expect(selectEligibleTier(unsortedTiers, 12)).toEqual({ minQuantity: 12, percentage: 5 });
      expect(selectEligibleTier(unsortedTiers, 25)).toEqual({ minQuantity: 24, percentage: 10 });
      expect(selectEligibleTier(unsortedTiers, 50)).toEqual({ minQuantity: 48, percentage: 15 });
    });

    it("defensively ignores invalid or malformed tier entries", () => {
      const malformedTiers = [
        null as unknown as { minQuantity: number; percentage: number },
        {} as unknown as { minQuantity: number; percentage: number },
        { minQuantity: -5, percentage: 5 },
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 0 },
        { minQuantity: 36, percentage: 150 },
        { minQuantity: 48, percentage: 15 },
      ];
      expect(selectEligibleTier(malformedTiers, 15)).toEqual({ minQuantity: 12, percentage: 5 });
      expect(selectEligibleTier(malformedTiers, 50)).toEqual({ minQuantity: 48, percentage: 15 });
    });
  });

  describe("Function execution (run)", () => {
    it("returns empty discount for empty cart", () => {
      const input = createInput([]);
      expect(run(input)).toEqual(EMPTY_DISCOUNT);
    });

    it("returns empty discount when metafield is missing or null", () => {
      const line = createLine("line-1", 12);
      expect(run(createInput([line], null))).toEqual(EMPTY_DISCOUNT);
      expect(run({ cart: { lines: [line] }, discount: { metafield: { value: "" } } })).toEqual(EMPTY_DISCOUNT);
      expect(run({ cart: { lines: [line] }, discount: { metafield: null } })).toEqual(EMPTY_DISCOUNT);
    });

    it("returns empty discount when metafield contains invalid JSON", () => {
      const line = createLine("line-1", 12);
      expect(run(createInput([line], "{ invalid json"))).toEqual(EMPTY_DISCOUNT);
    });

    it("returns empty discount when snapshot version is not 1", () => {
      const line = createLine("line-1", 12);
      const staleConfig = JSON.stringify({ version: 2, rules: standardDiscountConfig.rules });
      expect(run(createInput([line], staleConfig))).toEqual(EMPTY_DISCOUNT);
    });

    it("returns empty discount when no rule matches the cart items", () => {
      const line = createLine("line-1", 24, "gid://shopify/ProductVariant/999", "gid://shopify/Product/999");
      expect(run(createInput([line]))).toEqual(EMPTY_DISCOUNT);
    });

    it("returns empty discount when cart item matches rule but quantity is below first tier", () => {
      const line = createLine("line-1", 7);
      expect(run(createInput([line]))).toEqual(EMPTY_DISCOUNT);
    });

    it("applies first tier discount at boundary quantity", () => {
      const line = createLine("line-1", 12);
      const result = run(createInput([line]));

      expect(result.operations).toHaveLength(1);
      const productDiscountsAdd = result.operations[0].productDiscountsAdd;
      expect(productDiscountsAdd?.selectionStrategy).toBe(ProductDiscountSelectionStrategy.All);
      expect(productDiscountsAdd?.candidates).toHaveLength(1);
      expect(productDiscountsAdd?.candidates[0]).toEqual({
        message: "Wholesale 5% Tier Discount",
        targets: [{ cartLine: { id: "line-1" } }],
        value: { percentage: { value: "5" } },
      });
    });

    it("applies first tier discount between tier 1 and tier 2", () => {
      const line = createLine("line-1", 18);
      const result = run(createInput([line]));

      expect(result.operations).toHaveLength(1);
      const candidates = result.operations[0].productDiscountsAdd?.candidates;
      expect(candidates).toHaveLength(1);
      expect(candidates?.[0]).toEqual({
        message: "Wholesale 5% Tier Discount",
        targets: [{ cartLine: { id: "line-1" } }],
        value: { percentage: { value: "5" } },
      });
    });

    it("applies second tier discount at boundary quantity", () => {
      const line = createLine("line-1", 24);
      const result = run(createInput([line]));

      expect(result.operations).toHaveLength(1);
      const candidates = result.operations[0].productDiscountsAdd?.candidates;
      expect(candidates).toHaveLength(1);
      expect(candidates?.[0]).toEqual({
        message: "Wholesale 10% Tier Discount",
        targets: [{ cartLine: { id: "line-1" } }],
        value: { percentage: { value: "10" } },
      });
    });

    it("applies highest tier discount at boundary and above", () => {
      const line = createLine("line-1", 48);
      const result = run(createInput([line]));

      expect(result.operations).toHaveLength(1);
      const candidates = result.operations[0].productDiscountsAdd?.candidates;
      expect(candidates).toHaveLength(1);
      expect(candidates?.[0]).toEqual({
        message: "Wholesale 15% Tier Discount",
        targets: [{ cartLine: { id: "line-1" } }],
        value: { percentage: { value: "15" } },
      });

      const lineExceeding = createLine("line-1", 96);
      const resultExceeding = run(createInput([lineExceeding]));
      const exceedingCandidates = resultExceeding.operations[0].productDiscountsAdd?.candidates;
      expect(exceedingCandidates).toHaveLength(1);
      expect(exceedingCandidates?.[0].value.percentage?.value).toBe("15");
    });

    it("applies variant rule discount when targeting specific variant", () => {
      const line = createLine("line-2", 20, "gid://shopify/ProductVariant/201", "gid://shopify/Product/200");
      const result = run(createInput([line]));

      expect(result.operations).toHaveLength(1);
      const candidates = result.operations[0].productDiscountsAdd?.candidates;
      expect(candidates).toHaveLength(1);
      expect(candidates?.[0]).toEqual({
        message: "Wholesale 16% Tier Discount",
        targets: [{ cartLine: { id: "line-2" } }],
        value: { percentage: { value: "16" } },
      });
    });

    it("evaluates multiple cart lines with independent rules", () => {
      // Line 1: Product 100 with qty 24 -> 10%
      const line1 = createLine("line-1", 24, "gid://shopify/ProductVariant/101", "gid://shopify/Product/100");
      // Line 2: Variant 201 with qty 10 -> 8%
      const line2 = createLine("line-2", 10, "gid://shopify/ProductVariant/201", "gid://shopify/Product/200");
      // Line 3: Product 999 with qty 50 -> no rule -> 0%
      const line3 = createLine("line-3", 50, "gid://shopify/ProductVariant/999", "gid://shopify/Product/999");

      const result = run(createInput([line1, line2, line3]));

      expect(result.operations).toHaveLength(1);
      const candidates = result.operations[0].productDiscountsAdd?.candidates;
      expect(candidates).toHaveLength(2);
      expect(candidates?.[0]).toEqual({
        message: "Wholesale 10% Tier Discount",
        targets: [{ cartLine: { id: "line-1" } }],
        value: { percentage: { value: "10" } },
      });
      expect(candidates?.[1]).toEqual({
        message: "Wholesale 8% Tier Discount",
        targets: [{ cartLine: { id: "line-2" } }],
        value: { percentage: { value: "8" } },
      });
    });

    it("safely ignores non-ProductVariant merchandise", () => {
      const customLine: CartLine = {
        id: "custom-1",
        quantity: 50,
        cost: { amountPerQuantity: { amount: "10.00", currencyCode: CurrencyCode.Usd } },
        merchandise: {
          __typename: "CustomProduct",
        },
      };

      const result = run(createInput([customLine]));
      expect(result).toEqual(EMPTY_DISCOUNT);
    });

    it("does not discount a case-pack violation that still meets a tier", () => {
      const config = {
        version: 1,
        rules: [
          {
            id: "rule-pack",
            targetType: "product",
            targetId: "gid://shopify/Product/100",
            moq: 2,
            casePackMultiple: 2,
            discountTiers: [{ minQuantity: 4, percentage: 10 }],
          },
        ],
      };
      const blocked = createLine("line-blocked", 5);
      expect(run(createInput([blocked], JSON.stringify(config)))).toEqual(EMPTY_DISCOUNT);

      const allowed = createLine("line-allowed", 4);
      const result = run(createInput([allowed], JSON.stringify(config)));
      expect(result.operations[0].productDiscountsAdd?.candidates?.[0]).toEqual({
        message: "Wholesale 10% Tier Discount",
        targets: [{ cartLine: { id: "line-allowed" } }],
        value: { percentage: { value: "10" } },
      });
    });

    it("does not discount a quantity below MOQ even when a tier minimum is lower", () => {
      const config = {
        version: 1,
        rules: [
          {
            id: "rule-moq",
            targetType: "product",
            targetId: "gid://shopify/Product/100",
            moq: 6,
            casePackMultiple: 2,
            discountTiers: [{ minQuantity: 4, percentage: 10 }],
          },
        ],
      };
      const line = createLine("line-1", 4);
      expect(run(createInput([line], JSON.stringify(config)))).toEqual(EMPTY_DISCOUNT);
    });

    it("keeps tier-only behavior for snapshots that omit moq and case pack", () => {
      const legacy = {
        version: 1,
        rules: [
          {
            id: "rule-legacy",
            targetType: "product",
            targetId: "gid://shopify/Product/100",
            discountTiers: [{ minQuantity: 4, percentage: 10 }],
          },
        ],
      };
      const line = createLine("line-1", 5);
      const result = run(createInput([line], JSON.stringify(legacy)));
      expect(result.operations[0].productDiscountsAdd?.candidates?.[0].value.percentage?.value).toBe("10");
    });

    it("skips a rule whose copied order constraints are invalid", () => {
      const config = {
        version: 1,
        rules: [
          {
            id: "rule-bad",
            targetType: "product",
            targetId: "gid://shopify/Product/100",
            moq: 5,
            casePackMultiple: 2,
            discountTiers: [{ minQuantity: 4, percentage: 10 }],
          },
        ],
      };
      const line = createLine("line-1", 6);
      expect(run(createInput([line], JSON.stringify(config)))).toEqual(EMPTY_DISCOUNT);
    });

    it("isolates same variant across distinct cart lines without leaking discounts", () => {
      // Line A: Variant 101 with qty 24 -> qualifies for 10%
      const lineA = createLine("line-A", 24, "gid://shopify/ProductVariant/101", "gid://shopify/Product/100");
      // Line B: Same Variant 101 with qty 6 -> below first tier (min 12) -> no discount
      const lineB = createLine("line-B", 6, "gid://shopify/ProductVariant/101", "gid://shopify/Product/100");

      const result = run(createInput([lineA, lineB]));
      expect(result.operations).toHaveLength(1);
      const candidates = result.operations[0].productDiscountsAdd?.candidates;
      expect(candidates).toHaveLength(1);
      expect(candidates?.[0]).toEqual({
        message: "Wholesale 10% Tier Discount",
        targets: [{ cartLine: { id: "line-A" } }],
        value: { percentage: { value: "10" } },
      });
    });
  });
});
