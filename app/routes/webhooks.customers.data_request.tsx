import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { safeLogger } from "../logger.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  safeLogger.info(`Received ${topic} webhook for ${shop}`);

  if (topic !== "CUSTOMERS_DATA_REQUEST" && topic !== "customers/data_request") {
    return new Response("Invalid topic for customer data request webhook", { status: 400 });
  }

  // The application strictly processes cart line quantities and product/variant IDs in WebAssembly.
  // Zero buyer PII (names, emails, shipping addresses) is read, stored, or processed.
  return new Response(
    JSON.stringify({
      message: "No customer personal data is collected, processed, or retained by Withly Cart Rules.",
      customer_data: null,
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
};
