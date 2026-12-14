import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { useEffect } from "react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { authenticate } from "../shopify.server";
import { ensureShopWebPixel } from "../domain/web-pixel.server";
import { APP_NAME } from "../content/public-policy";
import { initCrisp } from "../utils/crisp";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);

  // eslint-disable-next-line no-undef
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  // Optional. Unset means the embedded admin does not load the chat bubble.
  // eslint-disable-next-line no-undef
  const crispWebsiteId = process.env.CRISP_WEBSITE_ID?.trim() || "";

  // Activate or refresh the checkout-blocked web pixel for existing installs.
  // Must not block or fail the admin shell.
  void ensureShopWebPixel({
    shop: session.shop,
    admin,
    // eslint-disable-next-line no-undef
    appUrl: process.env.SHOPIFY_APP_URL,
  }).catch(() => {});

  return {
    apiKey,
    crispWebsiteId,
    shopDomain: session.shop,
  };
};

export default function App() {
  const { apiKey, crispWebsiteId, shopDomain } = useLoaderData<typeof loader>();

  useEffect(() => {
    if (crispWebsiteId) {
      void initCrisp(crispWebsiteId, shopDomain, APP_NAME);
    }
  }, [crispWebsiteId, shopDomain]);

  return (
    <AppProvider apiKey={apiKey}>
      {/* Settings is a route for a direct visit. It is not a nav item. */}
      <s-app-nav>
        <s-link href="/app">Home</s-link>
        <s-link href="/app/rules">Rules</s-link>
      </s-app-nav>
      {/* Crisp's bubble stays at the default bottom-right. The extra space
          keeps footer links above it. The App Bridge save bar renders in the
          Shopify admin title bar, outside this frame. */}
      <div style={crispWebsiteId ? { paddingBottom: "96px" } : undefined}>
        <Outlet />
      </div>
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
