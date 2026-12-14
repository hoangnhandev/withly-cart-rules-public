/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach } from "vitest";
import prisma from "../../app/db.server";
import { syncCheckoutMirror, MIRROR_FAILED_WARNING } from "../../app/domain/checkout-mirror.server";
import { backfillCheckoutMirror, createRule, publishAllSnapshots } from "../../app/domain/rule-service.server";

const shop = "test-store-checkout-mirror.myshopify.com";
const PRODUCT = "gid://shopify/Product/4242";

interface MockOptions {
  failFunctionWrite?: boolean;
  failMirrorWrite?: boolean;
  mirrorThrows?: boolean;
  existingMirror?: string | null;
}

function mockAdmin(opts: MockOptions = {}) {
  const calls: { query: string; variables?: any }[] = [];
  let stored: string | null = opts.existingMirror ?? null;
  const admin = {
    calls,
    get stored() {
      return stored;
    },
    graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
      calls.push({ query, variables: options?.variables });
      if (query.includes("CheckoutRulesMirror {")) {
        return { json: async () => ({ data: { shop: { id: "gid://shopify/Shop/1", metafield: stored === null ? null : { value: stored } } } }) };
      }
      if (query.includes("CheckoutRulesMirrorSet")) {
        if (opts.mirrorThrows) throw new Error("network down");
        if (opts.failMirrorWrite) {
          return { json: async () => ({ data: { metafieldsSet: { metafields: [], userErrors: [{ message: "nope", code: "INVALID" }] } } }) };
        }
        stored = (options?.variables as any).metafields[0].value;
        return { json: async () => ({ data: { metafieldsSet: { metafields: [{ id: "m" }], userErrors: [] } } }) };
      }
      if (query.includes("validations")) {
        return {
          json: async () => ({
            data: {
              validations: { nodes: [{ id: "gid://shopify/Validation/1", title: "Wholesale Cart Rules Validation", enabled: true, shopifyFunction: { id: "gid://shopify/ShopifyFunction/val-1" } }] },
              shopifyFunctions: { nodes: [{ id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" }, { id: "gid://shopify/ShopifyFunction/disc-1", title: "tier-discount", apiType: "product_discounts" }] },
            },
          }),
        };
      }
      if (query.includes("discountNodes")) {
        return {
          json: async () => ({
            data: {
              discountNodes: { nodes: [{ id: "gid://shopify/DiscountAutomaticNode/2", discount: { __typename: "DiscountAutomaticApp", title: "Wholesale Quantity Tier Discount", status: "ACTIVE", appDiscountType: { functionId: "gid://shopify/ShopifyFunction/disc-1" } } }] },
              shopifyFunctions: { nodes: [{ id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" }, { id: "gid://shopify/ShopifyFunction/disc-1", title: "tier-discount", apiType: "product_discounts" }] },
            },
          }),
        };
      }
      if (query.includes("metafieldsSet")) {
        return {
          json: async () => ({
            data: {
              metafieldsSet: opts.failFunctionWrite
                ? { metafields: [], userErrors: [{ field: ["value"], message: "Value is invalid" }] }
                : { metafields: [{ id: "gid://shopify/Metafield/val-1" }, { id: "gid://shopify/Metafield/disc-1" }], userErrors: [] },
            },
          }),
        };
      }
      return { json: async () => ({ data: null }) };
    },
  };
  return admin;
}

const mirrorWrites = (admin: ReturnType<typeof mockAdmin>) => admin.calls.filter((c) => c.query.includes("CheckoutRulesMirrorSet"));
const functionWrites = (admin: ReturnType<typeof mockAdmin>) =>
  admin.calls.filter((c) => c.query.includes("metafieldsSet") && !c.query.includes("CheckoutRulesMirrorSet"));

describe("checkout mirror sync", () => {
  beforeEach(async () => {
    await prisma.wholesaleRule.deleteMany({ where: { shop } });
    await prisma.shopFunctionBinding.deleteMany({ where: { shop } });
  });

  it("writes the $app:checkout_rules shop metafield as json, then is idempotent", async () => {
    const admin = mockAdmin();
    const v = { version: 1, rules: [{ id: "r", targetType: "product" as const, targetId: PRODUCT, moq: 6, casePackMultiple: 3 }] };
    const d = { version: 1, rules: [] };
    const first = await syncCheckoutMirror(shop, admin, v, d);
    expect(first.status).toBe("written");
    const input = mirrorWrites(admin)[0].variables.metafields[0];
    expect(input).toMatchObject({ ownerId: "gid://shopify/Shop/1", namespace: "$app", key: "checkout_rules", type: "json" });
    expect(JSON.parse(input.value)).toEqual({ v: 1, r: { p4242: { m: 6, x: 3 } } });
    const second = await syncCheckoutMirror(shop, admin, v, d);
    expect(second.status).toBe("unchanged");
    expect(mirrorWrites(admin)).toHaveLength(1);
  });

  it("never throws and returns a warning on a rejected or failed write", async () => {
    for (const opts of [{ failMirrorWrite: true }, { mirrorThrows: true }]) {
      const result = await syncCheckoutMirror(shop, mockAdmin(opts), { version: 1, rules: [] }, { version: 1, rules: [] });
      expect(result).toMatchObject({ status: "failed", warning: MIRROR_FAILED_WARNING });
    }
  });

  it("publishAllSnapshots writes the mirror only after the Function metafields", async () => {
    await createRule(shop, { title: "Case", status: "active", targetType: "product", targetId: PRODUCT, moq: 12, casePackMultiple: 6, discountTiers: [{ minQuantity: 24, percentage: 10 }] });
    const admin = mockAdmin();
    const result = await publishAllSnapshots(shop, admin);
    expect(result.success).toBe(true);
    expect(result.checkoutMirror?.status).toBe("written");
    const fnIndex = admin.calls.findIndex((c) => c.query.includes("metafieldsSet") && !c.query.includes("CheckoutRulesMirrorSet"));
    const mirrorIndex = admin.calls.findIndex((c) => c.query.includes("CheckoutRulesMirrorSet"));
    expect(fnIndex).toBeGreaterThanOrEqual(0);
    expect(mirrorIndex).toBeGreaterThan(fnIndex);
    expect(JSON.parse(admin.stored!)).toEqual({ v: 1, r: { p4242: { m: 12, x: 6, t: [[24, 10]] } } });
  });

  it("keeps the Function publish when the mirror write fails (no rollback, warning only)", async () => {
    await createRule(shop, { title: "Case", status: "active", targetType: "product", targetId: PRODUCT, moq: 12, casePackMultiple: 6 });
    const admin = mockAdmin({ failMirrorWrite: true });
    const result = await publishAllSnapshots(shop, admin);
    expect(result.success).toBe(true);
    expect(result.outcome).toBe("applied");
    expect(result.checkoutMirror).toMatchObject({ status: "failed", warning: MIRROR_FAILED_WARNING });
    expect(functionWrites(admin)).toHaveLength(1);
    expect(await prisma.wholesaleRule.count({ where: { shop, status: "active" } })).toBe(1);
  });

  it("does not touch the mirror when the Function publish is rejected", async () => {
    await createRule(shop, { title: "Case", status: "active", targetType: "product", targetId: PRODUCT, moq: 12, casePackMultiple: 6 });
    const admin = mockAdmin({ failFunctionWrite: true });
    const result = await publishAllSnapshots(shop, admin);
    expect(result.success).toBe(false);
    expect(result.checkoutMirror).toBeUndefined();
    expect(admin.calls.some((c) => c.query.includes("CheckoutRulesMirror"))).toBe(false);
  });

  it("backfill writes only when missing or different", async () => {
    await createRule(shop, { title: "Case", status: "active", targetType: "product", targetId: PRODUCT, moq: 12, casePackMultiple: 6 });
    await createRule(shop, { title: "Draft ignored", status: "draft", targetType: "product", targetId: "gid://shopify/Product/5", moq: 2, casePackMultiple: 1 });
    const admin = mockAdmin({ existingMirror: null });
    expect((await backfillCheckoutMirror(shop, admin)).status).toBe("written");
    expect(JSON.parse(admin.stored!)).toEqual({ v: 1, r: { p4242: { m: 12, x: 6 } } });
    expect((await backfillCheckoutMirror(shop, admin)).status).toBe("unchanged");
    expect(mirrorWrites(admin)).toHaveLength(1);

    const stale = mockAdmin({ existingMirror: '{"v":1,"r":{}}' });
    expect((await backfillCheckoutMirror(shop, stale)).status).toBe("written");
  });
});
