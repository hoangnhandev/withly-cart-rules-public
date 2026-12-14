import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { ActionFunctionArgs } from "react-router";
import prisma from "../../app/db.server";
import { markShopInstalled } from "../../app/domain/shop-lifecycle.server";
import { action as uninstalledAction } from "../../app/routes/webhooks.app.uninstalled";
import { action as scopesUpdateAction } from "../../app/routes/webhooks.app.scopes_update";

const shopA = "shop-a-test.myshopify.com";
const shopB = "shop-b-test.myshopify.com";

function makeActionArgs(request: Request): ActionFunctionArgs {
  return {
    request,
    params: {},
    context: {},
  } as unknown as ActionFunctionArgs;
}

// Mock authenticate.webhook
const mockWebhook = vi.fn();
const { mockNotifyUninstall } = vi.hoisted(() => ({
  mockNotifyUninstall: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../app/utils/telegram.server", () => ({
  notifyUninstall: (input: unknown) => mockNotifyUninstall(input),
}));

vi.mock("../../app/shopify.server", () => ({
  authenticate: {
    webhook: (req: Request) => mockWebhook(req),
  },
}));

describe("Lifecycle Webhooks Integration (L01 - L06)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockNotifyUninstall.mockResolvedValue(true);

    // Clean up test shop rows
    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopOnboarding.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.session.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopLifecycle.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
  });

  afterEach(async () => {
    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopOnboarding.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.session.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopLifecycle.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
  });

  // Helper to seed fixtures for shop A and shop B
  async function seedShopData(shop: string) {
    // 1. Session
    await prisma.session.create({
      data: {
        id: `offline_${shop}`,
        shop,
        state: "state-123",
        isOnline: false,
        scope: "write_products,write_discounts",
        accessToken: "shpat_test_token_redacted",
      },
    });

    // 2. Wholesale Rule
    await prisma.wholesaleRule.create({
      data: {
        id: `rule-${shop}`,
        shop,
        title: `Rule for ${shop}`,
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: JSON.stringify([{ minQuantity: 24, percentage: 10 }]),
      },
    });

    // 3. Shop Function Binding
    await prisma.shopFunctionBinding.create({
      data: {
        shop,
        validationOwnerId: `gid://shopify/Validation/${shop}`,
        discountOwnerId: `gid://shopify/DiscountAutomaticNode/${shop}`,
        validationFunctionId: "func-val-1",
        discountFunctionId: "func-disc-1",
      },
    });
  }

  describe("L01: Valid signed uninstall with session present", () => {
    it("deletes all models for shop A and leaves shop B completely unaffected", async () => {
      await seedShopData(shopA);
      await seedShopData(shopB);

      // Verify preconditions
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(1);

      expect(await prisma.session.count({ where: { shop: shopB } })).toBe(1);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopB } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopB } })).toBe(1);

      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: { id: `offline_${shopA}`, shop: shopA },
        topic: "APP_UNINSTALLED",
        payload: {},
      });

      const startTime = Date.now();
      const request = new Request("https://example.com/webhooks/app/uninstalled", {
        method: "POST",
      });
      const response = await uninstalledAction(makeActionArgs(request));
      const latencyMs = Date.now() - startTime;

      expect(response.status).toBe(200);
      expect(latencyMs).toBeLessThan(2000); // Latency target <= 2s

      // Shop A rows must all be zero
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(0);

      // Shop B rows must be completely untouched
      expect(await prisma.session.count({ where: { shop: shopB } })).toBe(1);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopB } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopB } })).toBe(1);
    });
  });

  describe("L02: Duplicate delivery & uninstall without session", () => {
    it("safely cleans all models to zero even when session is undefined/absent", async () => {
      // Seed rules and bindings for shop A, but NO session
      await prisma.wholesaleRule.create({
        data: {
          id: `rule-${shopA}`,
          shop: shopA,
          title: `Orphan Rule for ${shopA}`,
          status: "active",
          targetType: "product",
          targetId: "gid://shopify/Product/200",
          moq: 12,
          casePackMultiple: 6,
          discountTiers: "[]",
        },
      });
      await prisma.shopFunctionBinding.create({
        data: {
          shop: shopA,
          validationOwnerId: "gid://shopify/Validation/orphan",
          discountOwnerId: "gid://shopify/DiscountAutomaticNode/orphan",
        },
      });

      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(0);

      // Simulate webhook delivery where session is null/undefined (e.g. repeated or out-of-order)
      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: undefined,
        topic: "APP_UNINSTALLED",
        payload: {},
      });

      const request = new Request("https://example.com/webhooks/app/uninstalled", {
        method: "POST",
      });
      const response = await uninstalledAction(makeActionArgs(request));

      expect(response.status).toBe(200);

      // Even without session, all shop A rows must be cleaned up to zero
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(0);
    });

    it("is idempotent when delivered repeatedly (duplicate delivery IDs)", async () => {
      await seedShopData(shopA);

      mockWebhook.mockResolvedValue({
        shop: shopA,
        session: { id: `offline_${shopA}`, shop: shopA },
        topic: "APP_UNINSTALLED",
        payload: {},
      });

      // 1st delivery
      const res1 = await uninstalledAction(
        makeActionArgs(new Request("https://example.com/webhooks/app/uninstalled", { method: "POST" }))
      );
      expect(res1.status).toBe(200);

      // 2nd duplicate delivery
      const res2 = await uninstalledAction(
        makeActionArgs(new Request("https://example.com/webhooks/app/uninstalled", { method: "POST" }))
      );
      expect(res2.status).toBe(200);

      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(0);
    });
  });

  describe("L03: Database failure handling during uninstall", () => {
    it("does not acknowledge success (200) if database cleanup fails", async () => {
      await seedShopData(shopA);

      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: { id: `offline_${shopA}`, shop: shopA },
        topic: "APP_UNINSTALLED",
        payload: {},
      });

      // Inject one database failure. Restoring this spy can drop Prisma's
      // $transaction, so put the original method back before later tests run.
      const originalTransaction = prisma.$transaction.bind(prisma);
      const transactionSpy = vi
        .spyOn(prisma, "$transaction")
        .mockRejectedValueOnce(new Error("DB Connection Failed"));

      const request = new Request("https://example.com/webhooks/app/uninstalled", {
        method: "POST",
      });

      try {
        await expect(
          uninstalledAction(makeActionArgs(request))
        ).rejects.toThrow("DB Connection Failed");
      } finally {
        transactionSpy.mockRestore();
        if (typeof prisma.$transaction !== "function") {
          Object.assign(prisma, { $transaction: originalTransaction });
        }
      }
    });
  });
  describe("L04: Scope update with multiple sessions and valid grant array", () => {
    it("updates scope across all sessions for the shop without deleting rules or bindings", async () => {
      // Create offline session and online session for shop A
      await prisma.session.create({
        data: {
          id: `offline_${shopA}`,
          shop: shopA,
          state: "state-offline",
          isOnline: false,
          scope: "write_products",
          accessToken: "shpat_test_token_offline",
        },
      });
      await prisma.session.create({
        data: {
          id: `online_${shopA}`,
          shop: shopA,
          state: "state-online",
          isOnline: true,
          scope: "write_products",
          accessToken: "shpat_test_token_online",
        },
      });

      // Also seed a rule and a binding to ensure they are untouched
      await prisma.wholesaleRule.create({
        data: {
          id: `rule-${shopA}`,
          shop: shopA,
          title: "Keep this rule",
          status: "active",
          targetType: "product",
          targetId: "gid://shopify/Product/300",
          moq: 6,
          casePackMultiple: 6,
          discountTiers: "[]",
        },
      });
      await prisma.shopFunctionBinding.create({
        data: {
          shop: shopA,
          validationOwnerId: "gid://shopify/Validation/keep",
        },
      });

      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: { id: `offline_${shopA}`, shop: shopA },
        topic: "APP_SCOPES_UPDATE",
        payload: {
          current: ["write_products", "write_discounts", "write_validations"],
        },
      });

      const request = new Request("https://example.com/webhooks/app/scopes_update", {
        method: "POST",
      });
      const response = await scopesUpdateAction(makeActionArgs(request));
      expect(response.status).toBe(200);

      // Verify sessions have updated scope
      const sessions = await prisma.session.findMany({ where: { shop: shopA } });
      expect(sessions.length).toBe(2);
      for (const s of sessions) {
        expect(s.scope).toContain("write_discounts");
        expect(s.scope).toContain("write_validations");
      }

      // Rules and bindings must not be touched
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(1);
    });
  });

  describe("L05: Duplicate scope update, no-session, and post-uninstall", () => {
    it("handles no-session gracefully without 500 error or resurrecting records", async () => {
      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: undefined,
        topic: "APP_SCOPES_UPDATE",
        payload: {
          current: ["write_products"],
        },
      });

      const request = new Request("https://example.com/webhooks/app/scopes_update", {
        method: "POST",
      });
      const response = await scopesUpdateAction(makeActionArgs(request));
      expect(response.status).toBe(200);

      // Verify 0 rows exist and nothing resurrected
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(0);
    });
  });

  describe("L06: Malformed payload handling in scopes_update", () => {
    it("rejects absent/null/non-array/non-string current with 400 Bad Request and zero mutation", async () => {
      await prisma.session.create({
        data: {
          id: `offline_${shopA}`,
          shop: shopA,
          state: "state-1",
          isOnline: false,
          scope: "original_scope",
          accessToken: "shpat_test_token_original",
        },
      });

      const malformedPayloads = [
        {}, // current absent
        { current: null },
        { current: "write_products" }, // string instead of array
        { current: { scope: "write_products" } }, // object instead of array
        { current: [123, null] }, // array with non-strings
      ];

      for (const payload of malformedPayloads) {
        mockWebhook.mockResolvedValueOnce({
          shop: shopA,
          session: { id: `offline_${shopA}`, shop: shopA },
          topic: "APP_SCOPES_UPDATE",
          payload,
        });

        const request = new Request("https://example.com/webhooks/app/scopes_update", {
          method: "POST",
        });
        const response = await scopesUpdateAction(makeActionArgs(request));

        expect(response.status).toBe(400);

        // Verify session was NOT mutated
        const sess = await prisma.session.findUnique({ where: { id: `offline_${shopA}` } });
        expect(sess?.scope).toBe("original_scope");
      }
    });

    it("rejects unexpected topic delivered to scopes_update with 400 and zero mutation", async () => {
      await prisma.session.create({
        data: {
          id: `offline_${shopA}`,
          shop: shopA,
          state: "state-1",
          isOnline: false,
          scope: "original_scope",
          accessToken: "shpat_test_token_original",
        },
      });

      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: { id: `offline_${shopA}`, shop: shopA },
        topic: "CUSTOMERS_DATA_REQUEST",
        payload: { current: ["write_products"] },
      });

      const response = await scopesUpdateAction(
        makeActionArgs(new Request("https://example.com/webhooks/app/scopes_update", { method: "POST" }))
      );
      expect(response.status).toBe(400);

      const sess = await prisma.session.findUnique({ where: { id: `offline_${shopA}` } });
      expect(sess?.scope).toBe("original_scope");
    });
  });

  describe("L07: Stale uninstall after reinstall", () => {
    it("does not delete sessions or rules when a newer install is recorded", async () => {
      await seedShopData(shopA);
      await markShopInstalled(shopA, new Date("2026-10-15T12:00:00.000Z"));

      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        topic: "APP_UNINSTALLED",
        payload: {},
      });

      const response = await uninstalledAction(
        makeActionArgs(
          new Request("https://example.com/webhooks/app/uninstalled", {
            method: "POST",
            headers: { "x-shopify-triggered-at": "2026-10-15T11:00:00.000Z" },
          }),
        ),
      );

      expect(response.status).toBe(200);
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(1);
    });
  });

  describe("S05: Unexpected topic rejection on uninstall webhook", () => {
    it("rejects signed unexpected topic delivered to uninstalled route with 400 and zero data deletion", async () => {
      await seedShopData(shopA);

      mockWebhook.mockResolvedValueOnce({
        shop: shopA,
        session: { id: `offline_${shopA}`, shop: shopA },
        topic: "APP_SCOPES_UPDATE", // wrong topic sent to uninstalled endpoint
        payload: {},
      });

      const response = await uninstalledAction(
        makeActionArgs(new Request("https://example.com/webhooks/app/uninstalled", { method: "POST" }))
      );
      expect(response.status).toBe(400);

      // Verify no records deleted
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(1);
      expect(await prisma.shopFunctionBinding.count({ where: { shop: shopA } })).toBe(1);
    });
  });
  describe("T01: Telegram uninstall alert", () => {
    const uninstallRequest = (triggeredAt: string) =>
      new Request("https://example.com/webhooks/app/uninstalled", {
        method: "POST",
        headers: { "x-shopify-triggered-at": triggeredAt },
      });

    it("sends one alert with payload and lifetime, and skips duplicate deliveries", async () => {
      await seedShopData(shopA);
      await markShopInstalled(shopA, new Date("2026-10-10T00:00:00.000Z"));
      mockWebhook.mockResolvedValue({
        shop: shopA,
        topic: "APP_UNINSTALLED",
        payload: { name: "Shop A", plan_display_name: "Basic" },
      });

      await uninstalledAction(makeActionArgs(uninstallRequest("2026-10-12T03:00:00.000Z")));
      await uninstalledAction(makeActionArgs(uninstallRequest("2026-10-12T03:00:00.000Z")));

      expect(mockNotifyUninstall).toHaveBeenCalledTimes(1);
      expect(mockNotifyUninstall).toHaveBeenCalledWith({
        shop: shopA,
        payload: { name: "Shop A", plan_display_name: "Basic" },
        installedAt: new Date("2026-10-10T00:00:00.000Z"),
        uninstalledAt: new Date("2026-10-12T03:00:00.000Z"),
      });
    });

    it("does not alert on a stale uninstall after a reinstall", async () => {
      await markShopInstalled(shopA, new Date("2026-10-15T12:00:00.000Z"));
      mockWebhook.mockResolvedValueOnce({ shop: shopA, topic: "APP_UNINSTALLED", payload: {} });

      await uninstalledAction(makeActionArgs(uninstallRequest("2026-10-15T11:00:00.000Z")));

      expect(mockNotifyUninstall).not.toHaveBeenCalled();
    });

    it("still cleans up and returns 200 when the alert rejects", async () => {
      await seedShopData(shopA);
      mockNotifyUninstall.mockRejectedValueOnce(new Error("telegram down"));
      mockWebhook.mockResolvedValueOnce({ shop: shopA, topic: "APP_UNINSTALLED", payload: {} });

      const response = await uninstalledAction(makeActionArgs(uninstallRequest("2026-10-15T11:00:00.000Z")));

      expect(response.status).toBe(200);
      expect(await prisma.wholesaleRule.count({ where: { shop: shopA } })).toBe(0);
      expect(await prisma.session.count({ where: { shop: shopA } })).toBe(0);
    });
  });

  describe("T02: markShopInstalled install kind", () => {
    it("reports install, then reauth, then reinstall after an uninstall", async () => {
      expect(await markShopInstalled(shopA, new Date("2026-10-01T00:00:00.000Z"))).toBe("install");
      expect(await markShopInstalled(shopA, new Date("2026-10-02T00:00:00.000Z"))).toBe("reauth");

      mockWebhook.mockResolvedValueOnce({ shop: shopA, topic: "APP_UNINSTALLED", payload: {} });
      await uninstalledAction(
        makeActionArgs(
          new Request("https://example.com/webhooks/app/uninstalled", {
            method: "POST",
            headers: { "x-shopify-triggered-at": "2026-10-03T00:00:00.000Z" },
          }),
        ),
      );

      expect(await markShopInstalled(shopA, new Date("2026-10-04T00:00:00.000Z"))).toBe("reinstall");
      expect(await markShopInstalled(shopA, new Date("2026-10-05T00:00:00.000Z"))).toBe("reauth");
    });
  });
});
