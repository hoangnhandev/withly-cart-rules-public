import { describe, it, expect, vi } from "vitest";
import prisma from "../../app/db.server";
import { getCheckoutSyncState } from "../../app/domain/rule-service.server";

const syncTestShop = "sync-test-store.myshopify.com";

describe("getCheckoutSyncState", () => {
  it("returns missing status when bindings do not exist", async () => {
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: syncTestShop },
    });

    const mockAdmin = { graphql: vi.fn() };
    const res = await getCheckoutSyncState(syncTestShop, mockAdmin);

    expect(res.validationOwner.kind).toBe("missing");
    expect(res.discountOwner.kind).toBe("missing");
    expect(mockAdmin.graphql).not.toHaveBeenCalled();
  });

  it("returns matched status when actual owner metafields match derived rules", async () => {
    // 1. Create binding
    await prisma.shopFunctionBinding.upsert({
      where: { shop: syncTestShop },
      create: {
        shop: syncTestShop,
        validationOwnerId: "gid://shopify/Validation/val-100",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/disc-100",
      },
      update: {
        validationOwnerId: "gid://shopify/Validation/val-100",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/disc-100",
      },
    });

    // 2. Mock Admin client returning matching metafields (0 active rules)
    const mockAdmin = {
      graphql: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            validationNode: {
              id: "gid://shopify/Validation/val-100",
              enabled: true,
              metafield: { value: JSON.stringify({ version: 1, rules: [] }) },
            },
            discountNode: {
              id: "gid://shopify/DiscountAutomaticNode/disc-100",
              automaticDiscount: { status: "ACTIVE" },
              metafield: { value: JSON.stringify({ version: 1, rules: [] }) },
            },
          },
        }),
      }),
    };

    const res = await getCheckoutSyncState(syncTestShop, mockAdmin);

    expect(res.validationOwner.kind).toBe("matched");
    expect(res.validationOwner.enabled).toBe(true);
    expect(res.discountOwner.kind).toBe("matched");
    expect(res.discountOwner.enabled).toBe(true);
  });

  it("detects mismatch when owner metafield differs from local rules", async () => {
    await prisma.shopFunctionBinding.upsert({
      where: { shop: syncTestShop },
      create: {
        shop: syncTestShop,
        validationOwnerId: "gid://shopify/Validation/val-100",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/disc-100",
      },
      update: {
        validationOwnerId: "gid://shopify/Validation/val-100",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/disc-100",
      },
    });

    // Local DB has 0 rules, but Shopify has 1 stale rule
    const mockAdmin = {
      graphql: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            validationNode: {
              id: "gid://shopify/Validation/val-100",
              enabled: true,
              metafield: {
                value: JSON.stringify({
                  version: 1,
                  rules: [{ targetId: "gid://shopify/Product/999", moq: 10 }],
                }),
              },
            },
            discountNode: {
              id: "gid://shopify/DiscountAutomaticNode/disc-100",
              automaticDiscount: { status: "ACTIVE" },
              metafield: { value: JSON.stringify({ version: 1, rules: [] }) },
            },
          },
        }),
      }),
    };

    const res = await getCheckoutSyncState(syncTestShop, mockAdmin);
    expect(res.validationOwner.kind).toBe("mismatch");
    expect(res.discountOwner.kind).toBe("matched");
  });

  it("captures enabled: false correctly when validation or discount owner is disabled in Shopify", async () => {
    await prisma.shopFunctionBinding.upsert({
      where: { shop: syncTestShop },
      create: {
        shop: syncTestShop,
        validationOwnerId: "gid://shopify/Validation/val-100",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/disc-100",
      },
      update: {
        validationOwnerId: "gid://shopify/Validation/val-100",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/disc-100",
      },
    });

    const mockAdmin = {
      graphql: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            validationNode: {
              id: "gid://shopify/Validation/val-100",
              enabled: false,
              metafield: { value: JSON.stringify({ version: 1, rules: [] }) },
            },
            discountNode: {
              id: "gid://shopify/DiscountAutomaticNode/disc-100",
              automaticDiscount: { status: "EXPIRED" },
              metafield: { value: JSON.stringify({ version: 1, rules: [] }) },
            },
          },
        }),
      }),
    };

    const res = await getCheckoutSyncState(syncTestShop, mockAdmin);
    expect(res.validationOwner.kind).toBe("matched");
    expect(res.validationOwner.enabled).toBe(false);
    expect(res.discountOwner.kind).toBe("matched");
    expect(res.discountOwner.enabled).toBe(false);
  });
});
