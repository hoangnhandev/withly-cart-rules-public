import { safeLogger } from "../logger.server";
import { markShopInstalled, type InstallEventKind } from "./shop-lifecycle.server";
import { notifyInstall } from "../utils/telegram.server";
import { ensureShopWebPixel } from "./web-pixel.server";

type AdminClient = Parameters<typeof notifyInstall>[0]["admin"];

/**
 * Shopify afterAuth hook: record the install, then send the Telegram alert for
 * a fresh install or reinstall. The alert is not awaited and cannot throw here,
 * so OAuth never waits on or fails because of Telegram.
 */
export async function handleAfterAuth(
  input: { shop: string; admin?: AdminClient; appUrl?: string },
  deps: {
    notify?: typeof notifyInstall;
    activatePixel?: typeof ensureShopWebPixel;
  } = {},
): Promise<InstallEventKind> {
  const kind = await markShopInstalled(input.shop);
  if (kind !== "reauth") {
    const notify = deps.notify ?? notifyInstall;
    try {
      void Promise.resolve(notify({ shop: input.shop, kind, admin: input.admin })).catch(() => {});
    } catch {
      safeLogger.warn(`[Telegram] install alert could not start for ${input.shop}`);
    }
  }
  if (input.admin) {
    const activate = deps.activatePixel ?? ensureShopWebPixel;
    try {
      void Promise.resolve(
        activate({ shop: input.shop, admin: input.admin, appUrl: input.appUrl }),
      ).catch(() => {});
    } catch {
      safeLogger.warn(`[Flow] web pixel could not start for ${input.shop}`);
    }
  }
  return kind;
}
