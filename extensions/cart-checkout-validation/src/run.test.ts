import { describe, it, expect } from "vitest";
import { run, type ValidationRunInput } from "./run";

describe("cart-checkout-validation function", () => {
  const sampleValidationConfig = JSON.stringify({
    version: 1,
    rules: [
      {
        id: "rule-prod-100",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      },
      {
        id: "rule-var-201",
        targetType: "variant",
        targetId: "gid://shopify/ProductVariant/201",
        moq: 10,
        casePackMultiple: 5,
      },
    ],
  });

  it("returns no operations for empty cart", () => {
    const input: ValidationRunInput = {
      cart: { lines: [] },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toEqual([]);
  });

  it("returns no operations when metafield is missing or empty", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 3,
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: null },
    };
    const result = run(input);
    expect(result.operations).toEqual([]);
  });

  it("returns no operations when metafield contains invalid JSON", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 3,
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: { value: "invalid-json{" } },
    };
    const result = run(input);
    expect(result.operations).toEqual([]);
  });

  it("safely handles unsupported version or malformed snapshot items (H3)", () => {
    // 1. Unsupported version
    const unsupportedVersion = JSON.stringify({
      version: 99,
      rules: [{ targetType: "product", targetId: "gid://shopify/Product/100", moq: 12, casePackMultiple: 6 }],
    });
    expect(
      run({
        cart: {
          lines: [
            {
              id: "gid://shopify/CartLine/1",
              quantity: 1,
              merchandise: {
                __typename: "ProductVariant",
                id: "gid://shopify/ProductVariant/1001",
                product: { id: "gid://shopify/Product/100" },
              },
            },
          ],
        },
        validation: { metafield: { value: unsupportedVersion } },
      }).operations,
    ).toEqual([]);

    // 2. Null or invalid rule objects
    const malformedRules = JSON.stringify({
      version: 1,
      rules: [
        null,
        {},
        { targetType: "invalid", targetId: "gid://shopify/Product/100", moq: 12, casePackMultiple: 6 },
        { targetType: "product", targetId: "gid://shopify/Product/100", moq: -5, casePackMultiple: 6 },
        { targetType: "product", targetId: "gid://shopify/Product/100", moq: 10, casePackMultiple: 6 }, // 10 % 6 !== 0
      ],
    });
    expect(
      run({
        cart: {
          lines: [
            {
              id: "gid://shopify/CartLine/1",
              quantity: 1,
              merchandise: {
                __typename: "ProductVariant",
                id: "gid://shopify/ProductVariant/1001",
                product: { id: "gid://shopify/Product/100" },
              },
            },
          ],
        },
        validation: { metafield: { value: malformedRules } },
      }).operations,
    ).toEqual([]);
  });

  it("returns no operations when no cart line matches any rule", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 1,
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/999",
              product: { id: "gid://shopify/Product/999" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toEqual([]);
  });

  it("blocks quantity below MOQ with target-identifying guidance (M2)", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 6, // Below MOQ 12
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors[0]).toEqual({
      target: "$.cart.lines[0]",
      message: "This item requires a minimum quantity of 12.",
    });
    expect(JSON.stringify(result)).not.toContain("gid://");
  });

  it("passes when quantity equals MOQ and is compatible with pack multiple", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 12, // Equal to MOQ 12, divisible by 6
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toEqual([]);
  });

  it("blocks quantity above MOQ but not divisible by pack multiple with target guidance", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 15, // Above MOQ 12, but 15 % 6 != 0
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors[0]).toEqual({
      target: "$.cart.lines[0]",
      message: "This item must be ordered in multiples of 6.",
    });
  });

  it("passes when quantity is above MOQ and a valid multiple", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 18, // 18 >= 12 and 18 % 6 === 0
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toEqual([]);
  });

  it("matches variant-targeted rules correctly", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 7, // Variant rule MOQ is 10, multiple is 5
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/201",
              product: { id: "gid://shopify/Product/200" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors[0]).toEqual({
      target: "$.cart.lines[0]",
      message: "This item requires a minimum quantity of 10.",
    });
  });

  it("emits independent target-specific errors for two eligible violating lines", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 4, // Below MOQ 12
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
          {
            id: "gid://shopify/CartLine/2",
            quantity: 13, // Above MOQ 10, but not divisible by 5
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/201",
              product: { id: "gid://shopify/Product/200" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0].validationAdd?.errors).toHaveLength(2);
    expect(result.operations[0].validationAdd?.errors[0]).toEqual({
      target: "$.cart.lines[0]",
      message: "This item requires a minimum quantity of 12.",
    });
    expect(result.operations[0].validationAdd?.errors[1]).toEqual({
      target: "$.cart.lines[1]",
      message: "This item must be ordered in multiples of 5.",
    });
  });

  it("does not include PII or customer data in errors or inputs", () => {
    const input: ValidationRunInput = {
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 2,
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/1001",
              product: { id: "gid://shopify/Product/100" },
            },
          },
        ],
      },
      validation: { metafield: { value: sampleValidationConfig } },
    };
    const result = run(input);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/@/); // No email
    expect(serialized).not.toMatch(/customer/i);
    expect(serialized).not.toContain("gid://");
  });

  it("allows a short quantity during cart interaction and blocks it at checkout with the product title once", () => {
    const line = {
      id: "gid://shopify/CartLine/1",
      quantity: 1,
      merchandise: {
        __typename: "ProductVariant" as const,
        id: "gid://shopify/ProductVariant/1001",
        title: "Default Title",
        product: { id: "gid://shopify/Product/100", title: "Wholesale Snowboard" },
      },
    };
    const cart = { lines: [line] };
    const validation = { metafield: { value: sampleValidationConfig } };

    expect(
      run({ buyerJourney: { step: "CART_INTERACTION" }, cart, validation }).operations,
    ).toEqual([]);

    const checkout = run({
      buyerJourney: { step: "CHECKOUT_INTERACTION" },
      cart,
      validation,
    });
    const errors = checkout.operations[0].validationAdd?.errors ?? [];
    expect(errors).toHaveLength(1);
    expect(errors[0]).toEqual({
      target: "$.cart.lines[0]",
      message: "Wholesale Snowboard requires a minimum quantity of 12.",
    });
    expect(errors[0].message.split("Wholesale Snowboard")).toHaveLength(2);
  });
});
