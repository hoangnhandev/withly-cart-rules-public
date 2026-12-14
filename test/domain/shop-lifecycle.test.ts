import { describe, expect, it } from "vitest";
import { SHOP_REDACT_WINDOW_MS, parseTriggeredAt, shouldPurgeShop } from "../../app/domain/shop-lifecycle";

describe("shouldPurgeShop", () => {
  const uninstallAt = new Date("2026-10-15T10:00:00.000Z");

  it("purges on uninstall when no newer install is recorded", () => {
    expect(
      shouldPurgeShop({
        lifecycle: { installedAt: new Date("2026-10-01T00:00:00.000Z"), uninstalledAt: null },
        event: "uninstall",
        eventTime: uninstallAt,
      }),
    ).toEqual({ purge: true, reason: "uninstall" });
  });

  it("keeps data when the install is newer than the uninstall event", () => {
    expect(
      shouldPurgeShop({
        lifecycle: { installedAt: new Date("2026-10-15T11:00:00.000Z"), uninstalledAt: null },
        event: "uninstall",
        eventTime: uninstallAt,
      }),
    ).toEqual({ purge: false, reason: "reinstalled-after-uninstall-event" });
  });

  it("purges on shop/redact after a recorded uninstall with no reinstall", () => {
    expect(
      shouldPurgeShop({
        lifecycle: {
          installedAt: new Date("2026-10-01T00:00:00.000Z"),
          uninstalledAt: uninstallAt,
        },
        event: "redact",
        eventTime: new Date(uninstallAt.getTime() + SHOP_REDACT_WINDOW_MS),
      }),
    ).toEqual({ purge: true, reason: "shop-redact" });
  });

  it("keeps data on shop/redact when installedAt is after the recorded uninstall", () => {
    expect(
      shouldPurgeShop({
        lifecycle: {
          installedAt: new Date("2026-10-15T12:00:00.000Z"),
          uninstalledAt: uninstallAt,
        },
        event: "redact",
        eventTime: new Date("2026-10-17T10:00:00.000Z"),
      }),
    ).toEqual({ purge: false, reason: "reinstalled-after-recorded-uninstall" });
  });

  it("keeps a reinstall inside the redact window when the uninstall webhook was missed", () => {
    const redactAt = new Date("2026-10-17T10:00:00.000Z");
    expect(
      shouldPurgeShop({
        lifecycle: {
          installedAt: new Date(redactAt.getTime() - 60 * 60 * 1000),
          uninstalledAt: null,
        },
        event: "redact",
        eventTime: redactAt,
      }),
    ).toEqual({ purge: false, reason: "reinstalled-inside-redact-window" });
  });

  it("purges when the only install record is older than the redact window", () => {
    const redactAt = new Date("2026-10-17T10:00:00.000Z");
    expect(
      shouldPurgeShop({
        lifecycle: {
          installedAt: new Date(redactAt.getTime() - SHOP_REDACT_WINDOW_MS - 1000),
          uninstalledAt: null,
        },
        event: "redact",
        eventTime: redactAt,
      }),
    ).toEqual({ purge: true, reason: "shop-redact" });
  });
});

describe("parseTriggeredAt", () => {
  it("uses the Shopify header when it is a valid date", () => {
    const request = new Request("https://example.com/webhooks/app/uninstalled", {
      headers: { "x-shopify-triggered-at": "2026-10-15T10:00:00.000Z" },
    });
    expect(parseTriggeredAt(request).toISOString()).toBe("2026-10-15T10:00:00.000Z");
  });

  it("falls back when the header is missing or invalid", () => {
    const now = new Date("2026-10-15T12:00:00.000Z");
    expect(parseTriggeredAt(new Request("https://example.com"), now)).toEqual(now);
    const request = new Request("https://example.com", {
      headers: { "x-shopify-triggered-at": "not-a-date" },
    });
    expect(parseTriggeredAt(request, now)).toEqual(now);
  });
});
