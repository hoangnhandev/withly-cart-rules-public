import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { safeLogger } from "../logger.server";
import { applyShopRedact, parseTriggeredAt } from "../domain/shop-lifecycle.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  safeLogger.info(`Received ${topic} webhook for ${shop}`);

  if (topic !== "SHOP_REDACT" && topic !== "shop/redact") {
    return new Response("Invalid topic for shop redact webhook", { status: 400 });
  }

  // shop/redact arrives about 48 hours after uninstall. Skip the purge when the
  // merchant reinstalled during that window.
  const decision = await applyShopRedact(shop, parseTriggeredAt(request));
  safeLogger.info(`Shop redact handling for ${shop}`, {
    purge: decision.purge,
    reason: decision.reason,
  });

  return new Response(
    JSON.stringify({
      message: decision.purge
        ? `Shop data completely purged for ${shop}`
        : `Shop redact skipped for ${shop} because the app is installed again`,
      success: true,
      purged: decision.purge,
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
};
