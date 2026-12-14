/**
 * Telegram alerts for app install, reinstall and uninstall, matching the
 * Withly Inbox and Withly Profit setup (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID).
 *
 * Fire-and-forget: nothing here throws to callers. Missing env vars skip the
 * alert, and API or network errors are logged without the token. OAuth and the
 * uninstall cleanup never wait on or fail because of Telegram.
 */
import { safeLogger } from "../logger.server";

export const APP_LABEL = "Withly Cart Rules";
const TELEGRAM_TIMEOUT_MS = 5_000;

export type InstallKind = "install" | "reinstall";

export interface ShopDetails {
  name?: string | null;
  plan?: string | null;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Human-readable duration, e.g. "45m", "5h 12m", "3d 4h". */
export function formatLifetime(start: Date, end: Date): string {
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function detailLines(details: ShopDetails | null | undefined): string[] {
  const lines: string[] = [];
  if (details?.name) lines.push(`Name: ${escapeHtml(details.name)}`);
  if (details?.plan) lines.push(`Plan: ${escapeHtml(details.plan)}`);
  return lines;
}

export function buildInstallMessage(input: {
  shop: string;
  kind: InstallKind;
  details?: ShopDetails | null;
}): string {
  const heading =
    input.kind === "reinstall"
      ? `🔁 [${APP_LABEL}] App reinstalled`
      : `🎉 [${APP_LABEL}] App installed`;
  return [heading, `Shop: <b>${escapeHtml(input.shop)}</b>`, ...detailLines(input.details)].join("\n");
}

export function buildUninstallMessage(input: {
  shop: string;
  details?: ShopDetails | null;
  installedAt?: Date | null;
  uninstalledAt: Date;
}): string {
  const lines = [
    `⚠️ [${APP_LABEL}] App uninstalled`,
    `Shop: <b>${escapeHtml(input.shop)}</b>`,
    ...detailLines(input.details),
  ];
  if (input.installedAt) {
    lines.push(`Lifetime: ${formatLifetime(input.installedAt, input.uninstalledAt)}`);
  }
  return lines.join("\n");
}

/** Send one HTML message. Resolves true on ok:true, false otherwise. Never throws. */
export async function sendTelegramMessage(
  text: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<boolean> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) {
    safeLogger.info("[Telegram] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set; notification skipped");
    return false;
  }

  try {
    const doFetch = options.fetchImpl ?? fetch;
    const res = await doFetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
      signal: AbortSignal.timeout(options.timeoutMs ?? TELEGRAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      safeLogger.warn(`[Telegram] API error ${res.status}`);
      return false;
    }
    const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return body?.ok === true;
  } catch (error) {
    // Error messages from fetch do not include the URL, but keep it generic anyway.
    safeLogger.warn("[Telegram] Network error", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}

type GraphqlClient = {
  graphql: (query: string) => Promise<{ json: () => Promise<unknown> }>;
};

const SHOP_DETAILS_QUERY = `#graphql
  query TelegramShopDetails {
    shop {
      name
      plan { publicDisplayName }
    }
  }
`;

/** Shop name and plan. Needs no access scope. Returns null on any failure. */
export async function fetchShopDetails(admin: GraphqlClient): Promise<ShopDetails | null> {
  try {
    const response = await admin.graphql(SHOP_DETAILS_QUERY);
    const body = (await response.json()) as {
      data?: { shop?: { name?: string; plan?: { publicDisplayName?: string } } };
    };
    const shop = body?.data?.shop;
    if (!shop) return null;
    return { name: shop.name ?? null, plan: shop.plan?.publicDisplayName ?? null };
  } catch {
    return null;
  }
}

export async function notifyInstall(input: {
  shop: string;
  kind: InstallKind;
  admin?: GraphqlClient;
}): Promise<boolean> {
  try {
    const details = input.admin ? await fetchShopDetails(input.admin) : null;
    return await sendTelegramMessage(buildInstallMessage({ shop: input.shop, kind: input.kind, details }));
  } catch {
    return false;
  }
}

/** Read name and plan from the app/uninstalled payload (the shop resource). */
export function shopDetailsFromPayload(payload: unknown): ShopDetails | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : null;
  const plan = typeof record.plan_display_name === "string" ? record.plan_display_name : null;
  return name || plan ? { name, plan } : null;
}

export async function notifyUninstall(input: {
  shop: string;
  payload?: unknown;
  installedAt?: Date | null;
  uninstalledAt: Date;
}): Promise<boolean> {
  try {
    return await sendTelegramMessage(
      buildUninstallMessage({
        shop: input.shop,
        details: shopDetailsFromPayload(input.payload),
        installedAt: input.installedAt,
        uninstalledAt: input.uninstalledAt,
      }),
    );
  } catch {
    return false;
  }
}
