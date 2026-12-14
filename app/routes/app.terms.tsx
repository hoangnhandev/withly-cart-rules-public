import type { HeadersFunction } from "react-router";
import { useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  APP_NAME,
  POLICY_EFFECTIVE_DATE,
  PROVIDER_LINE,
  SUPPORT_EMAIL,
  FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE,
  TELEGRAM_SUBPROCESSOR_DISCLOSURE,
} from "../content/public-policy";

export default function TermsPage() {
  return (
    <s-page heading={`${APP_NAME} terms`}>
      <s-section heading="Acceptance and service">
        <s-paragraph>
          Effective {POLICY_EFFECTIVE_DATE}. Provider: {PROVIDER_LINE}. Contact: {SUPPORT_EMAIL}.
        </s-paragraph>
        <s-paragraph>
          By installing or using {APP_NAME}, the merchant accepts these terms. The app publishes minimum order quantities, case-pack multiples, and optional quantity-tier percentage discounts to Shopify checkout. Adding a quantity to the cart is allowed. Checkout blocks a line that is below the minimum or is not a case-pack multiple.
        </s-paragraph>
        <s-paragraph>
          The current version does not charge merchants. If a charge is introduced later, it will use Shopify App Pricing or the Shopify Billing API, and these terms will be updated first.
        </s-paragraph>
      </s-section>
      <s-section heading="Data processing">
        <s-paragraph>
          The merchant is the controller and {PROVIDER_LINE} is the processor. Processing covers the shop domain, Shopify session credentials, optional staff fields on that session, and the merchant rule configuration while the app is installed. Buyer names, emails, phone numbers, and addresses are not stored.
        </s-paragraph>
        <s-paragraph>
          Shopify is an authorized subprocessor for OAuth, the Admin API, checkout functions, the storefront web pixel, and Flow trigger delivery. {FLOW_PIXEL_SUBPROCESSOR_DISCLOSURE} Crisp is an authorized subprocessor for support chat, when that chat is enabled. The data sent to Crisp is the shop domain, the app name, and whatever the merchant types in the chat.
        </s-paragraph>
        <s-paragraph>{TELEGRAM_SUBPROCESSOR_DISCLOSURE}</s-paragraph>
        <s-paragraph>
          On uninstall, shop data and credentials are deleted. shop/redact repeats that deletion about 48 hours later unless the merchant has reinstalled. A delayed uninstall webhook does not remove a newer install.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
