import type { MetaFunction } from "react-router";
import {
  APP_NAME,
  POLICY_EFFECTIVE_DATE,
  PROVIDER_LINE,
  SUPPORT_EMAIL,
  FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE,
  TELEGRAM_SUBPROCESSOR_DISCLOSURE,
} from "../content/public-policy";

const pageStyle = {
  background: "#f7fafc",
  color: "#2d3748",
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  lineHeight: "1.6",
  minHeight: "100vh",
  padding: "48px 20px",
};

export const meta: MetaFunction = () => [
  { title: `Terms and Data Processing Agreement | ${APP_NAME}` },
  { name: "description", content: "Withly Cart Rules merchant terms and data processing agreement." },
];

export default function TermsAndDpa() {
  return (
    <main style={pageStyle}>
      <article style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, margin: "0 auto", maxWidth: 800, padding: "32px 40px" }}>
        <h1>Terms of Service and Data Processing Agreement</h1>
        <p>
          <small>
            Effective: {POLICY_EFFECTIVE_DATE} · Provider: {PROVIDER_LINE} · Contact:{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </small>
        </p>

        <h2>Acceptance and service</h2>
        <p>
          By installing or using {APP_NAME}, the merchant accepts these Terms and the Data Processing Agreement below. The app publishes minimum order quantities, case-pack multiples, and optional quantity-tier percentage discounts to Shopify checkout. The merchant is responsible for its Shopify account, the rules it activates, and lawful use of the service.
        </p>
        <p>
          The current version is free. There is no Shopify charge and no off-platform billing. If a paid plan is introduced later, charges will go through Shopify App Pricing or the Shopify Billing API, and these Terms will be updated first.
        </p>

        <h2>Data Processing Agreement</h2>
        <p>
          For personal data processed through {APP_NAME}, the merchant is the controller and Nguyễn Hoàng Nhân is the processor. Data is processed only to provide, secure, and support the app, to comply with law, and not for sale.
        </p>
        <p>
          Processing covers the shop domain, Shopify session credentials, optional staff fields included in the Shopify session, and the merchant rule configuration, for as long as the app is installed. Buyer names, emails, phone numbers, and addresses are not stored. Quantity rules apply per cart line to every buyer who purchases the targeted product or variant. The app does not replace Shopify B2B.
        </p>

        <h2>Confidentiality, security, and subprocessors</h2>
        <p>
          Access is limited to operating the app. Shopify is an authorized subprocessor for OAuth, the Admin API, checkout functions, the storefront web pixel, and Flow trigger delivery. {FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE} Crisp is an authorized subprocessor for support chat, when that chat is enabled. The data sent to Crisp is the shop domain, the app name, and whatever the merchant types in the chat. {TELEGRAM_SUBPROCESSOR_DISCLOSURE} The production database and host are subprocessors. The intended production host is Dokku, with Cloudflare for DNS and TLS, matching the other Withly apps. The operator remains responsible for that processing within its control.
        </p>

        <h2>Privacy requests and end of service</h2>
        <p>
          The app handles Shopify mandatory privacy webhooks. On uninstall, shop data and credentials are deleted. shop/redact repeats that deletion about 48 hours later unless the merchant has reinstalled. A delayed uninstall webhook does not remove a newer install. Contact{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> for help.
        </p>

        <h2>Limits and changes</h2>
        <p>
          Checkout behavior depends on Shopify Functions and on the rules the merchant activates. A configuration Shopify cannot pass to a function is rejected and the previous checkout configuration is left in place. These Terms may be revised for legal, security, or service changes. The effective date identifies the current version.
        </p>
      </article>
    </main>
  );
}
