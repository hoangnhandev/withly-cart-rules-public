import type { MetaFunction } from "react-router";
import { APP_NAME, PUBLIC_ROUTES, SUPPORT_EMAIL } from "../content/public-policy";

const pageStyle = {
  background: "#f7fafc",
  color: "#2d3748",
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  lineHeight: "1.6",
  minHeight: "100vh",
  padding: "48px 20px",
};

export const meta: MetaFunction = () => [
  { title: `FAQ | ${APP_NAME}` },
  { name: "description", content: "How Withly Cart Rules applies minimum quantities, case packs, and tier discounts." },
];

export default function Faq() {
  return (
    <main style={pageStyle}>
      <article style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, margin: "0 auto", maxWidth: 800, padding: "32px 40px" }}>
        <h1>FAQ</h1>
        <h2>What does the app change at checkout?</h2>
        <p>
          Adding a product to the cart is allowed, including a quantity that does not meet the rule. Checkout then blocks a line whose quantity is below the minimum or is not a multiple of the case pack, and the message names the product. If discount tiers are configured, a line that qualifies receives the highest percentage for its quantity. The app does not add its own checkout page.
        </p>
        <h2>How is quantity counted?</h2>
        <p>
          Each cart line is checked on its own. Two lines for the same variant are not added together. A product rule and a variant rule for the same product cannot both be active.
        </p>
        <h2>Does this replace Shopify B2B?</h2>
        <p>
          No. Rules apply to every buyer who has the targeted product or variant in the cart. There is no customer, company, or tag segmentation.
        </p>
        <h2>What if Home says the checkout configuration needs a sync?</h2>
        <p>
          Open Home and use Sync. If a save would make the checkout configuration larger than Shopify Functions can read, the save is rejected and the previous checkout configuration stays in place.
        </p>
        <h2>What happens after uninstall?</h2>
        <p>
          The app deletes that shop&apos;s sessions, rules, and function bindings. About 48 hours later, Shopify sends shop/redact and any remaining shop data is deleted unless the app was installed again.
        </p>
        <p>
          Contact <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.{" "}
          <a href={PUBLIC_ROUTES.privacy}>Privacy policy</a>
          {" · "}
          <a href={PUBLIC_ROUTES.terms}>Terms</a>
        </p>
      </article>
    </main>
  );
}
