import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SettingsPage from "../../app/routes/app.settings";

describe("Settings page", () => {
  it("explains rule editing and checkout enforcement, with help and footer links", () => {
    const html = renderToStaticMarkup(<SettingsPage />);

    expect(html).not.toMatch(/no separate settings screen/i);
    expect(html).toContain("Open rules");
    expect(html).toContain('href="/app/rules"');
    expect(html).toContain("Checkout enforcement");
    expect(html).toContain("Shopify Settings &gt; Checkout &gt; Checkout rules");
    expect(html).toContain("Shopify Admin &gt; Discounts");
    expect(html).toContain('href="/app/faq"');
    expect(html).toContain('href="/app/privacy"');
    expect(html).toContain('href="/app/terms"');
  });
});
