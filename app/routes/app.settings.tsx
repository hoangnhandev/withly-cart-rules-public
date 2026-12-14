import type { HeadersFunction } from "react-router";
import { useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { APP_NAME } from "../content/public-policy";
import { ContextualFooter } from "../components/ContextualFooter";

export default function SettingsPage() {
  return (
    <s-page heading={`${APP_NAME} settings`}>
      <s-section heading="Rules">
        <s-paragraph>
          Minimum quantities, case packs, and volume discounts are edited on each rule.
        </s-paragraph>
        <s-link href="/app/rules">Open rules</s-link>
      </s-section>

      <s-section heading="Checkout enforcement">
        <s-paragraph>
          Cart validation and volume discounts run as Shopify Functions. If checkout is not
          enforcing a rule:
        </s-paragraph>
        <s-unordered-list>
          <s-list-item>
            The rule must be Active. Open it from Rules and save it as Active.
          </s-list-item>
          <s-list-item>
            Enable Withly Cart Rules in Shopify Settings &gt; Checkout &gt; Checkout rules.
          </s-list-item>
          <s-list-item>
            Activate Withly Cart Rules Volume Discounts in Shopify Admin &gt; Discounts.
          </s-list-item>
        </s-unordered-list>
        <s-paragraph>
          If Function configuration looks out of date, open Home and use Sync checkout rules.
        </s-paragraph>
      </s-section>

      <s-section heading="Help">
        <s-paragraph>
          <s-link href="/app/faq">FAQ</s-link>
          {" · "}
          <s-link href="/app/privacy">Privacy Policy</s-link>
          {" · "}
          <s-link href="/app/terms">Terms of Service</s-link>
        </s-paragraph>
      </s-section>

      <ContextualFooter />
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
