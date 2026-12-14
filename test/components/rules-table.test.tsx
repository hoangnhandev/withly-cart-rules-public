import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RulesTable } from "../../app/components/RulesTable";
import type { WholesaleRule } from "../../app/domain/types";

function rule(id: string, tiers: number): WholesaleRule {
  return {
    id,
    title: `Rule ${id}`,
    status: "active",
    targetType: "product",
    targetId: `gid://shopify/Product/${id}`,
    moq: 1,
    casePackMultiple: 1,
    discountTiers: Array.from({ length: tiers }, (_, index) => ({
      minQuantity: index + 1,
      percentage: (index + 1) * 5,
    })),
  };
}

function renderTable(rules: WholesaleRule[]) {
  return renderToStaticMarkup(
    <RulesTable
      rules={rules}
      catalogTargets={{}}
      onToggleStatus={() => {}}
      onDeleteRule={() => {}}
    />,
  );
}

describe("RulesTable count labels", () => {
  it("says 1 tier and 1 rule when a single tiered rule is listed", () => {
    const html = renderTable([rule("one", 1)]);

    expect(html).toMatch(/1<\/strong> tier(?!s)/);
    expect(html).not.toMatch(/1<\/strong> tiers/);
    expect(html).toMatch(/Showing 1 of 1 rule(?!s)/);
    expect(html).not.toContain("1 of 1 rules");
    expect(html).not.toContain("tier(s)");
  });

  it("keeps the plural when a rule has several tiers or the list has several rules", () => {
    const html = renderTable([rule("two", 2), rule("three", 3)]);

    expect(html).toContain("2</strong> tiers");
    expect(html).toContain("3</strong> tiers");
    expect(html).toMatch(/Showing 2 of 2 rules/);
    expect(html).not.toContain("tier(s)");
  });

  it("keeps the plural at zero", () => {
    const html = renderTable([]);

    expect(html).toMatch(/Showing 0 of 0 rules/);
    expect(html).not.toContain("0 rule<");
  });
});
