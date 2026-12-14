import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildInstallMessage,
  buildUninstallMessage,
  escapeHtml,
  fetchShopDetails,
  formatLifetime,
  notifyInstall,
  notifyUninstall,
  sendTelegramMessage,
  shopDetailsFromPayload,
} from "../../app/utils/telegram.server";

const okResponse = () =>
  new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });

describe("telegram message format", () => {
  it("labels a fresh install with the app name, shop, name and plan", () => {
    expect(
      buildInstallMessage({
        shop: "demo.myshopify.com",
        kind: "install",
        details: { name: "Demo <Shop>", plan: "Basic" },
      }),
    ).toBe(
      "🎉 [Withly Cart Rules] App installed\nShop: <b>demo.myshopify.com</b>\nName: Demo &lt;Shop&gt;\nPlan: Basic",
    );
  });

  it("labels a reinstall and omits missing details", () => {
    expect(buildInstallMessage({ shop: "demo.myshopify.com", kind: "reinstall" })).toBe(
      "🔁 [Withly Cart Rules] App reinstalled\nShop: <b>demo.myshopify.com</b>",
    );
  });

  it("adds lifetime to the uninstall message", () => {
    expect(
      buildUninstallMessage({
        shop: "demo.myshopify.com",
        details: { name: "Demo", plan: "Development" },
        installedAt: new Date("2026-10-01T00:00:00Z"),
        uninstalledAt: new Date("2026-10-04T05:30:00Z"),
      }),
    ).toBe(
      "⚠️ [Withly Cart Rules] App uninstalled\nShop: <b>demo.myshopify.com</b>\nName: Demo\nPlan: Development\nLifetime: 3d 5h",
    );
  });

  it("formats lifetimes in minutes, hours and days", () => {
    const start = new Date("2026-10-01T00:00:00Z");
    expect(formatLifetime(start, new Date("2026-10-01T00:45:00Z"))).toBe("45m");
    expect(formatLifetime(start, new Date("2026-10-01T05:12:00Z"))).toBe("5h 12m");
    expect(formatLifetime(start, new Date("2026-10-03T04:00:00Z"))).toBe("2d 4h");
    expect(formatLifetime(start, new Date("2026-09-30T00:00:00Z"))).toBe("0m");
  });

  it("escapes HTML", () => {
    expect(escapeHtml("a & <b>")).toBe("a &amp; &lt;b&gt;");
  });

  it("reads name and plan from the app/uninstalled payload", () => {
    expect(shopDetailsFromPayload({ name: "Demo", plan_display_name: "Basic", email: "x@y.z" })).toEqual({
      name: "Demo",
      plan: "Basic",
    });
    expect(shopDetailsFromPayload({})).toBeNull();
    expect(shopDetailsFromPayload(null)).toBeNull();
  });
});

describe("sendTelegramMessage", () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = "test-bot-token";
    process.env.TELEGRAM_CHAT_ID = "12345";
  });

  afterEach(() => {
    process.env = { ...original };
    vi.restoreAllMocks();
  });

  it("skips without calling the API when env vars are missing", async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    const fetchImpl = vi.fn();
    expect(await sendTelegramMessage("hi", { fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts HTML to sendMessage and returns true on ok:true", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    expect(await sendTelegramMessage("hello", { fetchImpl })).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.telegram.org/bottest-bot-token/sendMessage");
    expect(JSON.parse(init.body)).toEqual({ chat_id: "12345", text: "hello", parse_mode: "HTML" });
  });

  it("returns false on an API error without logging the token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"ok":false}', { status: 401 }));
    expect(await sendTelegramMessage("hello", { fetchImpl })).toBe(false);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("test-bot-token");
  });

  it("returns false instead of throwing on network errors", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED"));
    await expect(sendTelegramMessage("hello", { fetchImpl })).resolves.toBe(false);
  });
});

describe("notifiers never throw", () => {
  afterEach(() => vi.restoreAllMocks());

  it("fetchShopDetails returns name and plan, or null on failure", async () => {
    const admin = {
      graphql: vi.fn().mockResolvedValue({
        json: async () => ({ data: { shop: { name: "Demo", plan: { publicDisplayName: "Basic" } } } }),
      }),
    };
    expect(await fetchShopDetails(admin)).toEqual({ name: "Demo", plan: "Basic" });
    expect(admin.graphql.mock.calls[0][0]).not.toMatch(/email/);

    const broken = { graphql: vi.fn().mockRejectedValue(new Error("401")) };
    expect(await fetchShopDetails(broken)).toBeNull();
  });

  it("notifyInstall resolves false when the shop query and Telegram both fail", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const broken = { graphql: vi.fn().mockRejectedValue(new Error("boom")) };
    await expect(
      notifyInstall({ shop: "demo.myshopify.com", kind: "install", admin: broken }),
    ).resolves.toBe(false);
  });

  it("notifyUninstall resolves without env vars", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const saved = process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_BOT_TOKEN;
    await expect(
      notifyUninstall({ shop: "demo.myshopify.com", uninstalledAt: new Date() }),
    ).resolves.toBe(false);
    if (saved !== undefined) process.env.TELEGRAM_BOT_TOKEN = saved;
  });
});
