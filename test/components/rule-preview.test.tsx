import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { RulePreview } from "../../app/components/RulePreview";
import type { DiscountTier } from "../../app/domain/types";

describe("RulePreview component", () => {
  it("shows the tier when the simulated quantity is allowed", () => {
    const tiers: DiscountTier[] = [
      { minQuantity: 12, percentage: 5 },
      { minQuantity: 24, percentage: 10 },
    ];

    const html = renderToString(
      <RulePreview
        moq={12}
        casePackMultiple={6}
        discountTiers={tiers}
        isConfigValid={true}
        status="active"
        targetTitle="Test Widget"
      />,
    );

    expect(html).toContain("Checkout:");
    expect(html).toContain("Allowed");
    expect(html).toContain("5% OFF");
    expect(html).toContain("Test Widget");
  });

  it("shows no discount when quantity 5 is blocked by MOQ 2 and case pack 2", () => {
    const html = renderToString(
      <RulePreview
        moq={2}
        casePackMultiple={2}
        discountTiers={[{ minQuantity: 4, percentage: 10 }]}
        isConfigValid={true}
        status="active"
        initialTestQuantity={5}
      />,
    );

    expect(html).toContain("Blocked");
    expect(html).toContain("0% (No discount)");
    expect(html).toContain("No discount while this quantity is blocked at checkout.");
    expect(html).not.toContain("10% OFF");
  });

  it("handles empty tiers gracefully", () => {
    const html = renderToString(
      <RulePreview
        moq={10}
        casePackMultiple={5}
        discountTiers={[]}
        isConfigValid={true}
        status="active"
      />,
    );

    expect(html).toContain("Checkout:");
    expect(html).toContain("Allowed");
    expect(html).toContain("0% (No discount)");
    expect(html).toContain("No discount tiers configured");
  });

  it("asks to select a product and hides checkout results when no target is chosen", () => {
    const html = renderToString(
      <RulePreview
        moq={12}
        casePackMultiple={6}
        discountTiers={[{ minQuantity: 12, percentage: 10 }]}
        isConfigValid={false}
        status="active"
        hasTarget={false}
        initialTestQuantity={12}
      />,
    );

    expect(html).toContain("Select a product or variant to preview checkout outcomes.");
    expect(html).not.toContain("Selected Item");
    expect(html).not.toContain("preview-quantity-input");
    expect(html).not.toContain("Checkout:");
    expect(html).not.toContain("10% OFF");
  });

  it("pluralizes the simulated quantity and the applied tier threshold", () => {
    const one = renderToString(
      <RulePreview
        moq={1}
        casePackMultiple={1}
        discountTiers={[{ minQuantity: 1, percentage: 10 }]}
        isConfigValid={true}
        status="active"
        initialTestQuantity={1}
      />,
    );

    expect(one).toContain('suffix="unit"');
    expect(one).toContain("ordering ≥ 1 unit.");
    expect(one).not.toContain("1 units");

    const many = renderToString(
      <RulePreview
        moq={1}
        casePackMultiple={1}
        discountTiers={[{ minQuantity: 2, percentage: 10 }]}
        isConfigValid={true}
        status="active"
        initialTestQuantity={1}
      />,
    );

    expect(many).toContain('suffix="unit"');
    expect(many).toContain("threshold of 2 units.");
    expect(many).not.toContain("1 units");
  });

  it("shows invalid config banner when config is invalid", () => {
    const html = renderToString(
      <RulePreview
        moq={10}
        casePackMultiple={3}
        discountTiers={[]}
        isConfigValid={false}
        status="active"
      />,
    );

    expect(html).toContain("Fix order quantities or discount tiers");
  });
});
