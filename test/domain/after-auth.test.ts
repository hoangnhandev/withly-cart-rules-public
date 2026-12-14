import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import prisma from "../../app/db.server";
import { handleAfterAuth } from "../../app/domain/after-auth.server";

const shop = "after-auth-test.myshopify.com";

describe("handleAfterAuth Telegram alert", () => {
  beforeEach(async () => {
    await prisma.shopLifecycle.deleteMany({ where: { shop } });
  });
  afterEach(async () => {
    await prisma.shopLifecycle.deleteMany({ where: { shop } });
  });

  it("alerts on a fresh install and not on a re-auth", async () => {
    const notify = vi.fn().mockResolvedValue(true);
    expect(await handleAfterAuth({ shop }, { notify })).toBe("install");
    expect(await handleAfterAuth({ shop }, { notify })).toBe("reauth");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith({ shop, kind: "install", admin: undefined });
  });

  it("alerts as reinstall after a recorded uninstall", async () => {
    await prisma.shopLifecycle.create({
      data: { shop, installedAt: new Date("2026-10-01T00:00:00Z"), uninstalledAt: new Date("2026-10-02T00:00:00Z") },
    });
    const notify = vi.fn().mockResolvedValue(true);
    expect(await handleAfterAuth({ shop }, { notify })).toBe("reinstall");
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: "reinstall" }));
  });

  it("completes the install when the alert rejects, throws, or hangs", async () => {
    await expect(
      handleAfterAuth({ shop }, { notify: vi.fn().mockRejectedValue(new Error("down")) }),
    ).resolves.toBe("install");

    await prisma.shopLifecycle.deleteMany({ where: { shop } });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      handleAfterAuth({ shop }, { notify: vi.fn(() => { throw new Error("sync throw"); }) }),
    ).resolves.toBe("install");

    await prisma.shopLifecycle.deleteMany({ where: { shop } });
    await expect(
      handleAfterAuth({ shop }, { notify: vi.fn(() => new Promise<boolean>(() => {})) }),
    ).resolves.toBe("install");

    const row = await prisma.shopLifecycle.findUnique({ where: { shop } });
    expect(row?.uninstalledAt).toBeNull();
    vi.restoreAllMocks();
  });

  it("starts pixel activation when admin is present and never waits on it", async () => {
    const notify = vi.fn().mockResolvedValue(true);
    const activatePixel = vi.fn(() => new Promise<"created">(() => {}));
    const admin = {graphql: vi.fn()};
    await expect(
      handleAfterAuth({shop, admin: admin as never, appUrl: "https://example.com"}, {notify, activatePixel}),
    ).resolves.toBe("install");
    expect(activatePixel).toHaveBeenCalledWith({
      shop,
      admin,
      appUrl: "https://example.com",
    });
  });

  it("does not activate the pixel when admin is missing", async () => {
    const notify = vi.fn().mockResolvedValue(true);
    const activatePixel = vi.fn();
    await handleAfterAuth({shop}, {notify, activatePixel});
    expect(activatePixel).not.toHaveBeenCalled();
  });
});
