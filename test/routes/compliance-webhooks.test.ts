import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { ActionFunctionArgs } from "react-router";
import prisma from "../../app/db.server";
import { markShopInstalled } from "../../app/domain/shop-lifecycle.server";
import { action as customersDataRequestAction } from "../../app/routes/webhooks.customers.data_request";
import { action as customersRedactAction } from "../../app/routes/webhooks.customers.redact";
import { action as shopRedactAction } from "../../app/routes/webhooks.shop.redact";

const testShop = "shop-compliance-test.myshopify.com";
const otherShop = "shop-other-test.myshopify.com";

function makeActionArgs(request: Request): ActionFunctionArgs {
  return {
    request,
    params: {},
    context: {},
  } as unknown as ActionFunctionArgs;
}

const mockWebhook = vi.fn();

vi.mock("../../app/shopify.server", () => ({
  authenticate: {
    webhook: (req: Request) => mockWebhook(req),
  },
}));

describe("Mandatory GDPR Compliance Webhooks (REQ-PRV-01, REQ-PRV-02, REQ-PRV-03)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();

    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopOnboarding.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.session.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopLifecycle.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopOnboarding.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.session.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopLifecycle.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
  });

  async function seedShopData(shop: string) {
    await prisma.session.create({
      data: {
        id: `offline_${shop}`,
        shop,
        state: "state-123",
        isOnline: false,
        scope: "write_validations,write_discounts",
        accessToken: "shpat_test_token_sample",
      },
    });

    await prisma.wholesaleRule.create({
      data: {
        id: `rule-${shop}`,
        shop,
        title: `Rule for ${shop}`,
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/123456",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: JSON.stringify([{ minQuantity: 12, percentage: 10 }]),
      },
    });

    await prisma.shopFunctionBinding.create({
      data: {
        shop,
        validationFunctionId: "gid://shopify/ShopifyFunction/val-123",
        discountFunctionId: "gid://shopify/ShopifyFunction/disc-123",
      },
    });
  }

  describe("REQ-PRV-01: customers/data_request", () => {
    it("returns HTTP 200 confirming zero customer PII stored", async () => {
      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "CUSTOMERS_DATA_REQUEST",
        payload: {
          shop_domain: testShop,
          customer: { id: 987654, email: "buyer@example.com" },
        },
      });

      const response = await customersDataRequestAction(
        makeActionArgs(new Request("https://example.com/webhooks/customers/data_request", { method: "POST" })),
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.message).toContain("No customer personal data is collected");
      expect(json.customer_data).toBeNull();
      expect(JSON.stringify(json)).not.toContain("buyer@example.com");
    });

    it("rejects mismatched topic with 400 Bad Request", async () => {
      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "APP_UNINSTALLED",
        payload: {},
      });

      const response = await customersDataRequestAction(
        makeActionArgs(new Request("https://example.com/webhooks/customers/data_request", { method: "POST" })),
      );

      expect(response.status).toBe(400);
      const text = await response.text();
      expect(text).toContain("Invalid topic");
    });
  });

  describe("REQ-PRV-02: customers/redact", () => {
    it("returns HTTP 200 confirming zero customer PII to erase", async () => {
      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "CUSTOMERS_REDACT",
        payload: {
          shop_domain: testShop,
          customer: { id: 987654 },
        },
      });

      const response = await customersRedactAction(
        makeActionArgs(new Request("https://example.com/webhooks/customers/redact", { method: "POST" })),
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.redacted).toBe(true);
      expect(json.message).toContain("No customer personal data is retained");
    });

    it("rejects mismatched topic with 400 Bad Request", async () => {
      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "SHOP_REDACT",
        payload: {},
      });

      const response = await customersRedactAction(
        makeActionArgs(new Request("https://example.com/webhooks/customers/redact", { method: "POST" })),
      );

      expect(response.status).toBe(400);
    });
  });

  describe("REQ-PRV-03: shop/redact", () => {
    it("atomically purges all tenant records for the shop while preserving other tenants", async () => {
      await seedShopData(testShop);
      await seedShopData(otherShop);

      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "SHOP_REDACT",
        payload: {
          shop_domain: testShop,
          shop_id: 11223344,
        },
      });

      const response = await shopRedactAction(
        makeActionArgs(new Request("https://example.com/webhooks/shop/redact", { method: "POST" })),
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.success).toBe(true);

      // Verify testShop records purged completely
      const testSessions = await prisma.session.count({ where: { shop: testShop } });
      const testRules = await prisma.wholesaleRule.count({ where: { shop: testShop } });
      const testBindings = await prisma.shopFunctionBinding.count({ where: { shop: testShop } });
      expect(testSessions).toBe(0);
      expect(testRules).toBe(0);
      expect(testBindings).toBe(0);

      // Verify otherShop records preserved intact
      const otherSessions = await prisma.session.count({ where: { shop: otherShop } });
      const otherRules = await prisma.wholesaleRule.count({ where: { shop: otherShop } });
      const otherBindings = await prisma.shopFunctionBinding.count({ where: { shop: otherShop } });
      expect(otherSessions).toBe(1);
      expect(otherRules).toBe(1);
      expect(otherBindings).toBe(1);
    });

    it("rejects mismatched topic with 400 Bad Request and zero deletion", async () => {
      await seedShopData(testShop);

      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "CUSTOMERS_REDACT",
        payload: {},
      });

      const response = await shopRedactAction(
        makeActionArgs(new Request("https://example.com/webhooks/shop/redact", { method: "POST" })),
      );

      expect(response.status).toBe(400);

      const count = await prisma.wholesaleRule.count({ where: { shop: testShop } });
      expect(count).toBe(1);
    });

    it("keeps tenant data when the shop reinstalled inside the redact window", async () => {
      await seedShopData(testShop);
      await markShopInstalled(testShop, new Date("2026-10-15T12:00:00.000Z"));

      mockWebhook.mockResolvedValueOnce({
        shop: testShop,
        topic: "SHOP_REDACT",
        payload: { shop_domain: testShop },
      });

      const response = await shopRedactAction(
        makeActionArgs(
          new Request("https://example.com/webhooks/shop/redact", {
            method: "POST",
            headers: { "x-shopify-triggered-at": "2026-10-16T12:00:00.000Z" },
          }),
        ),
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.purged).toBe(false);
      expect(await prisma.wholesaleRule.count({ where: { shop: testShop } })).toBe(1);
      expect(await prisma.session.count({ where: { shop: testShop } })).toBe(1);
    });
  });
});
