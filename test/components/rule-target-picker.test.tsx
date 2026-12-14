import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { RuleTargetPicker, targetSubtitle } from "../../app/components/RuleTargetPicker";
import type { RuleTargetDisplay } from "../../app/domain/catalog-types";

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({
    resourcePicker: vi.fn(),
  }),
}));

describe("RuleTargetPicker component", () => {
  it("renders empty picker state without inline styles", () => {
    const html = renderToString(
      <RuleTargetPicker
        targetType="product"
        onTargetTypeChange={() => {}}
        selectedTarget={null}
        onSelectTarget={() => {}}
      />,
    );

    expect(html).toContain("Target Type");
    expect(html).toContain("Entire Product");
    expect(html).toContain("Specific Variant");
    expect(html).toContain("Select a product from catalog");
    expect(html).not.toContain("style=");
  });

  it("renders selected product target correctly", () => {
    const mockTarget: RuleTargetDisplay = {
      targetId: "gid://shopify/Product/12345",
      targetType: "product",
      productId: "gid://shopify/Product/12345",
      productTitle: "Organic Cotton T-Shirt",
      image: {
        url: "https://cdn.shopify.com/test.jpg",
        altText: "T-Shirt",
      },
    };

    const html = renderToString(
      <RuleTargetPicker
        targetType="product"
        onTargetTypeChange={() => {}}
        selectedTarget={mockTarget}
        onSelectTarget={() => {}}
      />,
    );

    expect(html).toContain("Organic Cotton T-Shirt");
    expect(html).toContain("Change");
    expect(html).not.toContain("gid://shopify/Product/12345");
    expect(html).not.toContain("ID:");
    expect(html).not.toContain("style=");
  });

  it("shows a product SKU without the raw product GID", () => {
    const mockTarget: RuleTargetDisplay = {
      targetId: "gid://shopify/Product/12345",
      targetType: "product",
      productId: "gid://shopify/Product/12345",
      productTitle: "Organic Cotton T-Shirt",
      sku: "TSHIRT",
    };

    expect(targetSubtitle(mockTarget)).toBe("SKU: TSHIRT");
    const html = renderToString(
      <RuleTargetPicker
        targetType="product"
        onTargetTypeChange={() => {}}
        selectedTarget={mockTarget}
        onSelectTarget={() => {}}
      />,
    );
    expect(html).toContain("SKU: TSHIRT");
    expect(html).not.toContain("gid://shopify/Product/12345");
  });

  it("renders variant-specific target information", () => {
    const mockVariant: RuleTargetDisplay = {
      targetId: "gid://shopify/ProductVariant/67890",
      targetType: "variant",
      productId: "gid://shopify/Product/12345",
      productTitle: "Organic Cotton T-Shirt",
      variantTitle: "Large / Black",
      sku: "TSHIRT-L-BLK",
    };

    const html = renderToString(
      <RuleTargetPicker
        targetType="variant"
        onTargetTypeChange={() => {}}
        selectedTarget={mockVariant}
        onSelectTarget={() => {}}
      />,
    );
    expect(html).toContain("Organic Cotton T-Shirt");
    expect(html).toContain("Large / Black");
    expect(html).toContain("SKU: TSHIRT-L-BLK");
    expect(html).not.toContain("gid://shopify/ProductVariant/67890");
    expect(html).not.toContain("gid://shopify/Product/12345");
    expect(html).not.toContain("style=");
  });

  it("renders error banner when error prop is passed", () => {
    const html = renderToString(
      <RuleTargetPicker
        targetType="product"
        onTargetTypeChange={() => {}}
        selectedTarget={null}
        onSelectTarget={() => {}}
        error="Please select a target product."
      />,
    );

    expect(html).toContain("Please select a target product.");
    expect(html).toContain("s-banner");
  });
});
