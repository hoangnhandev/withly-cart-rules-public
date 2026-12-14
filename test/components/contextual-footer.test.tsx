import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { ContextualFooter } from "../../app/components/ContextualFooter";

describe("ContextualFooter", () => {
  it("links FAQ, privacy, and terms to embedded routes", () => {
    const html = renderToString(<ContextualFooter />);
    expect(html).toContain('href="/app/faq"');
    expect(html).toContain('href="/app/privacy"');
    expect(html).toContain('href="/app/terms"');
    expect(html).not.toContain('href="#"');
    expect(html).not.toContain("/app/settings");
  });
});
