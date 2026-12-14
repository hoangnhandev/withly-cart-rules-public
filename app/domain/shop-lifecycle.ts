/** Shopify sends shop/redact 48 hours after uninstall. */
export const SHOP_REDACT_WINDOW_MS = 48 * 60 * 60 * 1000;

export interface ShopLifecycleSnapshot {
  installedAt: Date | null;
  uninstalledAt: Date | null;
}

export type PurgeReason =
  | "uninstall"
  | "shop-redact"
  | "reinstalled-after-uninstall-event"
  | "reinstalled-after-recorded-uninstall"
  | "reinstalled-inside-redact-window";

export interface PurgeDecision {
  purge: boolean;
  reason: PurgeReason;
}

/**
 * Decide whether a privacy or uninstall webhook may delete the shop's data.
 * A reinstall that landed after the uninstall must keep the new install.
 */
export function shouldPurgeShop(input: {
  lifecycle: ShopLifecycleSnapshot | null;
  event: "uninstall" | "redact";
  eventTime: Date;
}): PurgeDecision {
  const installedAt = input.lifecycle?.installedAt ?? null;
  const uninstalledAt = input.lifecycle?.uninstalledAt ?? null;

  if (input.event === "uninstall") {
    if (installedAt && installedAt.getTime() > input.eventTime.getTime()) {
      return { purge: false, reason: "reinstalled-after-uninstall-event" };
    }
    return { purge: true, reason: "uninstall" };
  }

  if (installedAt && uninstalledAt && installedAt.getTime() > uninstalledAt.getTime()) {
    return { purge: false, reason: "reinstalled-after-recorded-uninstall" };
  }

  if (!uninstalledAt && installedAt) {
    const windowStart = input.eventTime.getTime() - SHOP_REDACT_WINDOW_MS;
    if (installedAt.getTime() > windowStart) {
      return { purge: false, reason: "reinstalled-inside-redact-window" };
    }
  }

  return { purge: true, reason: "shop-redact" };
}

export function parseTriggeredAt(request: Request, now = new Date()): Date {
  const raw = request.headers.get("x-shopify-triggered-at");
  if (!raw) {
    return now;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return now;
  }
  return parsed;
}
