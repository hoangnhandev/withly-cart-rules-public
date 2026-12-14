import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { safeLogger } from "../logger.server";
import { applyAppUninstalled, parseTriggeredAt } from "../domain/shop-lifecycle.server";
import { notifyUninstall } from "../utils/telegram.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  safeLogger.info(`Received ${topic} webhook for ${shop}`);

  if (topic !== "APP_UNINSTALLED" && topic !== "app/uninstalled") {
    return new Response("Invalid topic for uninstall webhook", { status: 400 });
  }

  // Duplicate and delayed deliveries are idempotent. A reinstall that completed
  // after this event is left in place.
  const uninstalledAt = parseTriggeredAt(request);
  const decision = await applyAppUninstalled(shop, uninstalledAt);
  safeLogger.info(`Uninstall handling for ${shop}`, {
    purge: decision.purge,
    reason: decision.reason,
  });

  if (decision.purge && decision.firstDelivery) {
    // Fire-and-forget, after cleanup: a Telegram failure never fails the webhook.
    void notifyUninstall({
      shop,
      payload,
      installedAt: decision.installedAt,
      uninstalledAt,
    }).catch(() => {});
  }

  return new Response();
};
