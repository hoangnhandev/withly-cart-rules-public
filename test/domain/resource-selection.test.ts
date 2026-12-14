import { describe, expect, it } from "vitest";
import { targetFromResourceSelection } from "../../app/domain/resource-selection";

describe("resource picker selection", () => {
  it("keeps a product selection on the product", () => {
    const result = targetFromResourceSelection("product", {
      id: "gid://shopify/Product/10",
      title: "Snowboard",
    });
    expect(result).toEqual({
      target: {
        targetId: "gid://shopify/Product/10",
        targetType: "product",
        productId: "gid://shopify/Product/10",
        productTitle: "Snowboard",
        image: undefined,
      },
    });
  });

  it("uses the single variant from a product picker result", () => {
    const result = targetFromResourceSelection("variant", {
      id: "gid://shopify/Product/10",
      title: "Snowboard",
      variants: [{ id: "gid://shopify/ProductVariant/55", title: "Large", sku: "SB-L" }],
    });
    expect(result).toEqual({
      target: {
        targetId: "gid://shopify/ProductVariant/55",
        targetType: "variant",
        productId: "gid://shopify/Product/10",
        productTitle: "Snowboard",
        variantTitle: "Large",
        sku: "SB-L",
        image: undefined,
      },
    });
  });

  it("rejects a product-only result when a variant was requested", () => {
    const result = targetFromResourceSelection("variant", {
      id: "gid://shopify/Product/10",
      title: "Snowboard",
    });
    expect(result).toEqual({
      message: "Select a variant. Choosing only the product does not set a variant rule.",
    });
  });
});
