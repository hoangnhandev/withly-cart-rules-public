/**
 * Crisp SDK wrapper — browser-only, dynamic import to prevent SSR errors.
 * autoload: true → Crisp renders its own chat bubble automatically.
 *
 * Mirrored from Withly Profit (app/utils/crisp.ts).
 *
 * NOTE: This Crisp Website ID is shared across multiple Shopify apps
 * (shopify-withly-inbox, shp-withly-clear-profit, ...), all messages land in
 * the same inbox. `appName` tags the session (segment + nickname prefix +
 * session data) so you can tell which app a conversation came from.
 */

export async function initCrisp(
  websiteId: string,
  shopDomain: string,
  appName: string,
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!websiteId) return false;

  try {
    const { Crisp } = await import("crisp-sdk-web");
    Crisp.configure(websiteId, { autoload: true });

    // Identify which shop + which app is chatting for support
    Crisp.user.setNickname(`${shopDomain} (${appName})`);
    Crisp.session.setData({ shopDomain, appName });
    Crisp.session.setSegments([appName], true);

    return true;
  } catch (error) {
    console.error("Crisp init failed:", error);
    return false;
  }
}
