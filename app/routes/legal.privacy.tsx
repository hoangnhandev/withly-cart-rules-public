import type { MetaFunction } from "react-router";
import {
  APP_NAME,
  POLICY_EFFECTIVE_DATE,
  PROVIDER_LINE,
  SUPPORT_EMAIL,
  FLOW_PIXEL_PRIVACY_DISCLOSURE,
  TELEGRAM_PRIVACY_DISCLOSURE,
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
  { title: `Privacy Policy | ${APP_NAME}` },
  { name: "description", content: "Withly Cart Rules privacy policy for Shopify merchant configuration." },
];

export default function PrivacyPolicy() {
  return (
    <main style={pageStyle}>
      <article style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, margin: "0 auto", maxWidth: 800, padding: "32px 40px" }}>
        <h1>Privacy Policy</h1>
        <p>
          <small>
            Effective: {POLICY_EFFECTIVE_DATE} · Provider: {PROVIDER_LINE} · Contact:{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </small>
        </p>

        <h2>Purpose and data we use</h2>
        <p>
          {APP_NAME} lets a merchant set a minimum order quantity, a case-pack multiple, and optional percentage discounts for a product or variant. Checkout enforcement runs inside Shopify. This app stores the merchant configuration and the Shopify session used to publish that configuration.
        </p>
        <p>
          The app does not store buyer names, email addresses, phone numbers, shipping or billing addresses, payment details, or order contents. It does not sell data or use it for advertising.
        </p>
        <p>Records stored for an installed shop:</p>
        <ul>
          <li>Shop domain, used to keep each merchant separate.</li>
          <li>Session credentials Shopify issues to the app, including the access token and any refresh token, plus optional staff fields Shopify includes in the session (staff id, name, email, locale, and account flags).</li>
          <li>Rules: title, status, product or variant id, parent product id for a variant rule, minimum quantity, case-pack multiple, and discount tiers.</li>
          <li>The Shopify Function owner ids for checkout validation and the automatic discount.</li>
          <li>Onboarding state, such as whether the setup guide was dismissed and which rule was marked as tested.</li>
          <li>Flow trigger settings: a shop-scoped ingest token, the Shopify web pixel id, and the ingest URL.</li>
          <li>Short-lived Flow dedupe records used only to ignore repeated alerts from the same checkout.</li>
        </ul>

        <h2>Checkout</h2>
        <p>
          Quantity is checked on each cart line. The app does not add quantities across lines and does not segment buyers. Enforcement runs in Shopify Functions and does not depend on the app server being reachable during checkout. The app server does not receive the cart.
        </p>
        <p>{FLOW_PIXEL_PRIVACY_DISCLOSURE}</p>

        <h2>Retention and deletion</h2>
        <p>
          Configuration and sessions are kept while the app is installed. The app/uninstalled webhook deletes that shop&apos;s sessions, rules, function bindings, onboarding state, Flow trigger settings, and Flow dedupe records. A delayed uninstall webhook does not delete a newer install. About 48 hours after uninstall, shop/redact deletes any remaining shop data unless the merchant has reinstalled.
        </p>
        <p>
          customers/data_request and customers/redact are acknowledged. There is no buyer profile to return or delete for those topics. Database backups, if the operator enables them, follow the retention period configured on the production database.
        </p>

        <h2>Service providers and security</h2>
        <p>
          Shopify provides OAuth, the Admin API, checkout function execution, the storefront web pixel, and Flow trigger delivery. The app database is PostgreSQL. Production hosting is planned on the same Dokku and Cloudflare setup used by the other Withly apps. Those providers process data only to run the service.
        </p>
        <p>
          Support chat, when enabled, is provided by Crisp. The data sent to Crisp is the shop domain, the app name, and whatever the merchant types in the chat.
        </p>
        <p>{TELEGRAM_PRIVACY_DISCLOSURE}</p>
        <p>
          Queries for merchant data include the shop domain from the authenticated session. Logs redact access tokens and secrets before they are written. No internet service can guarantee absolute security.
        </p>

        <h2>Your choices</h2>
        <p>
          Merchants may request access, correction, or deletion by contacting{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Shopify buyers should contact the merchant first.
        </p>

        <h2>Changes</h2>
        <p>The effective date above identifies the current version. The same text is what the operator publishes at the Withly website for this app.</p>
      </article>
    </main>
  );
}
