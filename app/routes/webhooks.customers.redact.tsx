import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { safeLogger } from "../logger.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  safeLogger.info(`Received ${topic} webhook for ${shop}`);

  if (topic !== "CUSTOMERS_REDACT" && topic !== "customers/redact") {
    return new Response("Invalid topic for customer redact webhook", { status: 400 });
  }

  // The application operates strictly on cart line quantities and product/variant IDs in WebAssembly.
  // Zero buyer PII is retained in database storage, so no customer redaction mutation is required.
  return new Response(
    JSON.stringify({
      message: "Customer redact acknowledged. No customer personal data is retained by Withly Cart Rules.",
      redacted: true,
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
};
