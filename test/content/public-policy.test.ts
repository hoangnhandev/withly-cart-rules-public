import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import {
  privacySections,
  PUBLIC_ROUTES,
  supportSections,
  FLOW_PIXEL_PRIVACY_DISCLOSURE,
  FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE,
  TELEGRAM_PRIVACY_DISCLOSURE,
  TELEGRAM_SUBPROCESSOR_DISCLOSURE,
  WITHLY_SITE_ROUTES,
} from "../../app/content/public-policy";
import { loader as healthLoader } from "../../app/routes/api.healthcheck";
import PrivacyPolicy from "../../app/routes/legal.privacy";
import TermsAndDpa from "../../app/routes/legal.terms";
import EmbeddedTerms from "../../app/routes/app.terms";

const CRISP_DISCLOSURE =
  "The data sent to Crisp is the shop domain, the app name, and whatever the merchant types in the chat.";

describe("public policy copy", () => {
  it("describes stored staff session data and does not make blanket legal claims", () => {
    const text = JSON.stringify(privacySections("privacy@example.com"));
    expect(text).toContain("privacy@example.com");
    expect(text).toContain("access token");
    expect(text).toContain("shop/redact");
    expect(text).toContain("per cart line");
    expect(text.toLowerCase()).not.toContain("zero pii");
    expect(text.toLowerCase()).not.toContain("fully comply");
    expect(text.toLowerCase()).not.toContain("cryptographically");
    expect(text.toLowerCase()).not.toContain("unbypassable");
  });

  it("states per-line quantity and that the app is not Shopify B2B", () => {
    const text = JSON.stringify(supportSections(null));
    expect(text).toContain("cart line");
    expect(text).toContain("does not replace Shopify B2B");
  });

  it("discloses Crisp as the support chat provider and the data sent to it", () => {
    const text = JSON.stringify(privacySections("privacy@example.com"));
    expect(text).toContain("Support chat, when enabled, is provided by Crisp.");
    expect(text).toContain(CRISP_DISCLOSURE);

    const privacyHtml = renderToString(createElement(PrivacyPolicy));
    expect(privacyHtml).toContain("Support chat, when enabled, is provided by Crisp.");
    expect(privacyHtml).toContain(CRISP_DISCLOSURE);

    const termsHtml = renderToString(createElement(TermsAndDpa));
    expect(termsHtml).toContain(
      "Crisp is an authorized subprocessor for support chat, when that chat is enabled.",
    );
    expect(termsHtml).toContain(CRISP_DISCLOSURE);

    const embeddedTermsHtml = renderToString(createElement(EmbeddedTerms));
    expect(embeddedTermsHtml).toContain(
      "Crisp is an authorized subprocessor for support chat, when that chat is enabled.",
    );
    expect(embeddedTermsHtml).toContain(CRISP_DISCLOSURE);
  });

  it("discloses Telegram for internal install/uninstall notifications on every policy page", () => {
    expect(TELEGRAM_PRIVACY_DISCLOSURE).toContain("the shop domain, the shop name, and the Shopify plan");
    expect(TELEGRAM_PRIVACY_DISCLOSURE).toContain("No buyer data is ever sent to Telegram.");
    expect(TELEGRAM_SUBPROCESSOR_DISCLOSURE).toContain("Telegram is an authorized subprocessor");

    expect(JSON.stringify(privacySections("privacy@example.com"))).toContain(TELEGRAM_PRIVACY_DISCLOSURE);
    expect(renderToString(createElement(PrivacyPolicy))).toContain(TELEGRAM_PRIVACY_DISCLOSURE);
    expect(renderToString(createElement(TermsAndDpa))).toContain(TELEGRAM_SUBPROCESSOR_DISCLOSURE);
    expect(renderToString(createElement(EmbeddedTerms))).toContain(TELEGRAM_SUBPROCESSOR_DISCLOSURE);
  });

  it("keeps in-app legal paths and the withly.org listing paths", () => {
    expect(PUBLIC_ROUTES.privacy).toBe("/legal/privacy");
    expect(PUBLIC_ROUTES.terms).toBe("/legal/terms");
    expect(PUBLIC_ROUTES.faq).toBe("/legal/faq");
    expect(WITHLY_SITE_ROUTES.privacy).toBe("https://withly.org/en/apps/withly-cart-rules/privacy");
  });
});

describe("healthcheck", () => {
  it("reports database connectivity without secrets", async () => {
    const response = await healthLoader();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.checks.database).toBe("ok");
    expect(JSON.stringify(body)).not.toMatch(/shpat_|secret|postgres:\/\//);
  });
});

describe("Flow trigger privacy disclosure", () => {
  it("describes the checkout-blocked pixel and no longer claims the app server is unused at checkout", () => {
    const text = JSON.stringify(privacySections("privacy@example.com"));
    expect(text).toContain(FLOW_PIXEL_PRIVACY_DISCLOSURE);
    expect(text).toContain("Flow trigger settings");
    expect(text.toLowerCase()).not.toContain("the app server is not called during checkout");
    expect(JSON.stringify(supportSections(null))).toContain("Checkout blocked by cart rule");

    const privacyHtml = renderToString(createElement(PrivacyPolicy));
    expect(privacyHtml).toContain("storefront web pixel");
    expect(privacyHtml.toLowerCase()).not.toContain("the app server is not called during checkout");

    expect(renderToString(createElement(TermsAndDpa))).toContain(FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE);
    expect(renderToString(createElement(EmbeddedTerms))).toContain(FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE);
  });
});
