import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { CartSimulator } from "../../app/components/CartSimulator";
import type { WholesaleRule } from "../../app/domain/types";
import { validProductRule } from "../fixtures/rule-fixtures";

describe("CartSimulator", () => {
  it("starts with one line at the first active rule's MOQ and shows the allowed result", () => {
    const html = renderToString(
      <CartSimulator
        rules={[validProductRule]}
        catalogTargets={{
          [validProductRule.targetId]: {
            targetId: validProductRule.targetId,
            targetType: "product",
            productId: validProductRule.targetId,
            productTitle: "Bulk Widget",
          },
        }}
      />,
    );
    expect(html).toContain("Test a cart");
    expect(html).toContain("Bulk Widget (any variant)");
    expect(html).toContain("Min 12 · multiples of 6");
    expect(html).toContain("Allowed");
    expect(html).toContain("5% discount");
    expect(html).toContain("Checkout allowed");
  });

  it("explains that only active rules are simulated", () => {
    const draft: WholesaleRule = { ...validProductRule, status: "draft" };
    const html = renderToString(<CartSimulator rules={[draft]} catalogTargets={{}} />);
    expect(html).toContain("Activate a rule to test a cart");
    expect(html).not.toContain("Checkout allowed");
  });
});
