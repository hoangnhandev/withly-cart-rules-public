import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { login } from "../../shopify.server";
import { APP_NAME } from "../../content/public-policy";
import { loginErrorMessage } from "./error.server";

// Shopify starts OAuth with a `shop` query parameter (App Store install,
// Shopify admin, or the `/?shop=` redirect). `login` validates the domain and
// redirects to Shopify. There is no form: merchants never type a shop domain.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (!url.searchParams.get("shop")) {
    return { error: null };
  }

  const errors = loginErrorMessage(await login(request));
  return { error: errors.shop ? "That shop link is not valid." : null };
};

export default function Auth() {
  const { error } = useLoaderData<typeof loader>();

  return (
    <>
      <script src="https://cdn.shopify.com/shopifycloud/polaris.js" />
      <s-page>
        <s-section heading={`Open ${APP_NAME} from Shopify`}>
          {error ? <s-banner tone="critical">{error}</s-banner> : null}
          <s-paragraph>
            Install {APP_NAME} from the Shopify App Store, then open it from Apps in your Shopify admin. Shopify signs you in automatically.
          </s-paragraph>
        </s-section>
      </s-page>
    </>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
