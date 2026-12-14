import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RuleTitleBadge } from "../../app/components/RuleTitleBadge";

describe("RuleTitleBadge", () => {
  it("keeps the full status label on its own line when the title wraps", () => {
    const html = renderToStaticMarkup(
      <RuleTitleBadge
        title="The Inventory Not Tracked Snowboard Wholesale Rule"
        status="active"
      />,
    );

    expect(html).toContain("The Inventory Not Tracked Snowboard Wholesale Rule");
    expect(html).toContain("ACTIVE");
    expect(html).not.toContain("ACTI…");
    expect(html).toContain('direction="block"');
    expect(html).toContain("overflow-wrap:anywhere");
    expect(html).toContain("flex-shrink:0");
    expect(html).toContain("align-self:flex-start");
  });

  it.each([
    ["draft", "DRAFT"],
    ["disabled", "DISABLED"],
  ] as const)("renders the full %s badge", (status, label) => {
    const html = renderToStaticMarkup(
      <RuleTitleBadge title="Short title" status={status} />,
    );
    expect(html).toContain(label);
  });
});
