import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { WholesaleRule } from "../../app/domain/types";

vi.mock("react-router", () => ({
  Form: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
    React.createElement("form", props, children),
  useNavigate: () => () => {},
  useBlocker: () => ({ state: "unblocked", proceed: () => {}, reset: () => {} }),
}));

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({ resourcePicker: vi.fn() }),
  SaveBar: () => null,
}));

import { RuleForm } from "../../app/components/RuleForm";

function rule(minQuantity: number): WholesaleRule {
  return {
    id: "rule-form-1",
    title: "Case rule",
    status: "active",
    targetType: "product",
    targetId: "gid://shopify/Product/1",
    moq: minQuantity,
    casePackMultiple: 1,
    discountTiers: [{ minQuantity, percentage: 5 }],
  };
}

describe("RuleForm tier quantity labels", () => {
  it("says 1 unit for a single-unit tier", () => {
    const html = renderToStaticMarkup(<RuleForm initialRule={rule(1)} />);

    expect(html).toContain("1 unit");
    expect(html).not.toContain("1 units");
  });

  it("says 12 units for a larger tier", () => {
    const html = renderToStaticMarkup(<RuleForm initialRule={rule(12)} />);

    expect(html).toContain("12 units");
    expect(html).not.toContain("1 unit");
  });
});
