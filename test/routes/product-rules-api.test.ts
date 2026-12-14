/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, vi } from "vitest";
import prisma from "../../app/db.server";
import { loader, action } from "../../app/routes/api.product-rules";
import { createRule, getRule } from "../../app/domain/rule-service.server";

const shop = "test-store-product-api.myshopify.com";
const otherShop = "other-store-product-api.myshopify.com";
const PRODUCT = "gid://shopify/Product/777";
const OTHER_PRODUCT = "gid://shopify/Product/888";
const VARIANT = "gid://shopify/ProductVariant/7771";

const state = vi.hoisted(() => ({
  authorized: true,
  shop: "test-store-product-api.myshopify.com",
  failMetafieldsSet: false,
  /** Shop has no discount for our Function, and another app owns one with our title. */
  discountTitleTaken: false,
  discountCreateTitles: [] as string[],
  graphqlCalls: [] as string[],
}));

vi.mock("../../app/shopify.server", () => ({
  authenticate: {
    admin: async () => {
      if (!state.authorized) {
        // What @shopify/shopify-app-react-router throws for a missing/invalid ID token.
        throw new Response(undefined, { status: 401, statusText: "Unauthorized" });
      }
      return {
        session: { shop: state.shop },
        cors: (response: Response) => {
          response.headers.set("Access-Control-Allow-Origin", "*");
          return response;
        },
        admin: {
          graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
            state.graphqlCalls.push(query);
            if (query.includes("discountAutomaticAppCreate")) {
              const title = String((options?.variables?.automaticAppDiscount as any)?.title);
              state.discountCreateTitles.push(title);
              const taken = title === "Withly Cart Rules Volume Discounts";
              return {
                json: async () => ({
                  data: {
                    discountAutomaticAppCreate: taken
                      ? {
                          automaticAppDiscount: null,
                          userErrors: [{ field: ["automaticAppDiscount", "title"], message: "Title must be unique for automatic discount." }],
                        }
                      : { automaticAppDiscount: { discountId: "gid://shopify/DiscountAutomaticNode/789", title }, userErrors: [] },
                  },
                }),
              };
            }
            if (query.includes("validations")) {
              return {
                json: async () => ({
                  data: {
                    validations: {
                      nodes: [
                        {
                          id: "gid://shopify/Validation/123",
                          title: "Wholesale Cart Rules Validation",
                          enabled: true,
                          shopifyFunction: { id: "gid://shopify/ShopifyFunction/val-1" },
                        },
                      ],
                    },
                    shopifyFunctions: {
                      nodes: [
                        { id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                        { id: "gid://shopify/ShopifyFunction/disc-1", title: "tier-discount", apiType: "product_discounts" },
                      ],
                    },
                  },
                }),
              };
            }
            if (query.includes("discountNodes")) {
              return {
                json: async () => ({
                  data: {
                    discountNodes: {
                      nodes: [
                        state.discountTitleTaken
                          ? {
                              // Another app's discount (e.g. the prod app on the same dev store).
                              id: "gid://shopify/DiscountAutomaticNode/999",
                              discount: {
                                __typename: "DiscountAutomaticApp",
                                title: "Withly Cart Rules Volume Discounts",
                                status: "ACTIVE",
                                appDiscountType: { functionId: "gid://shopify/ShopifyFunction/other-app" },
                              },
                            }
                          : {
                              id: "gid://shopify/DiscountAutomaticNode/456",
                              discount: {
                                __typename: "DiscountAutomaticApp",
                                title: "Wholesale Quantity Tier Discount",
                                status: "ACTIVE",
                                appDiscountType: { functionId: "gid://shopify/ShopifyFunction/disc-1" },
                              },
                            },
                      ],
                    },
                    shopifyFunctions: {
                      nodes: [
                        { id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                        { id: "gid://shopify/ShopifyFunction/disc-1", title: "tier-discount", apiType: "product_discounts" },
                      ],
                    },
                  },
                }),
              };
            }
            if (query.includes("CatalogNodes") || query.includes("nodes(ids:")) {
              const ids = (options?.variables?.ids as string[]) || [];
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  data: { nodes: ids.map((id) => ({ id, __typename: "Product", title: `Product ${id}` })) },
                }),
              };
            }
            if (query.includes("metafieldsSet")) {
              return {
                ok: true,
                status: 200,
                json: async () => ({
                  data: {
                    metafieldsSet: state.failMetafieldsSet
                      ? { metafields: [], userErrors: [{ field: ["value"], message: "Value is invalid" }] }
                      : {
                          metafields: [{ id: "gid://shopify/Metafield/val-1" }, { id: "gid://shopify/Metafield/disc-1" }],
                          userErrors: [],
                        },
                  },
                }),
              };
            }
            return { ok: true, status: 200, json: async () => ({ data: null }) };
          },
        },
      };
    },
  },
}));

function get(productId: string) {
  return loader({
    request: new Request(`http://localhost/api/product-rules?productId=${encodeURIComponent(productId)}`),
    params: {},
  } as any) as Promise<Response>;
}

function post(body: unknown, method = "POST") {
  return action({
    request: new Request("http://localhost/api/product-rules", {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    }),
    params: {},
  } as any) as Promise<Response>;
}

describe("/api/product-rules (admin product extensions backend)", () => {
  beforeEach(async () => {
    state.authorized = true;
    state.shop = shop;
    state.failMetafieldsSet = false;
    state.discountTitleTaken = false;
    state.discountCreateTitles = [];
    state.graphqlCalls = [];
    await prisma.wholesaleRule.deleteMany({ where: { shop: { in: [shop, otherShop] } } });
    await prisma.shopFunctionBinding.deleteMany({ where: { shop: { in: [shop, otherShop] } } });
  });

  describe("GET", () => {
    it("lists product and variant rules for the product, with CORS and summaries", async () => {
      await createRule(shop, { title: "Case of 6", status: "active", targetType: "product", targetId: PRODUCT, moq: 12, casePackMultiple: 6, discountTiers: [{ minQuantity: 24, percentage: 10 }] });
      await createRule(shop, { title: "Variant draft", status: "draft", targetType: "variant", targetId: VARIANT, productId: PRODUCT, moq: 3, casePackMultiple: 1 });
      await createRule(shop, { title: "Other product", status: "active", targetType: "product", targetId: OTHER_PRODUCT, moq: 2, casePackMultiple: 1 });
      await createRule(otherShop, { title: "Other shop", status: "active", targetType: "product", targetId: PRODUCT, moq: 5, casePackMultiple: 1 });

      const res = await get(PRODUCT);
      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      const json = await res.json();
      expect(json.rules.map((r: any) => r.title)).toEqual(["Case of 6", "Variant draft"]);
      expect(json.rules[0]).toMatchObject({ status: "active", scope: "product", moq: 12, casePackMultiple: 6, summary: "Min 12 · multiples of 6 · 10% at 24+" });
      expect(json.rules[1]).toMatchObject({ status: "draft", scope: "variant", targetId: VARIANT });
    });

    it("rejects a missing or malformed productId", async () => {
      const res = await get("not-a-gid");
      expect(res.status).toBe(400);
      expect((await res.json()).errors[0].code).toBe("INVALID_TARGET");
    });

    it("propagates the auth failure (no/invalid session token) without touching data", async () => {
      state.authorized = false;
      await expect(get(PRODUCT)).rejects.toMatchObject({ status: 401 });
    });
  });

  describe("POST", () => {
    it("creates an active product rule and publishes the Function config", async () => {
      const res = await post({ productId: PRODUCT, title: "Quick rule", status: "active", moq: "12", casePackMultiple: "6", discountTiers: [{ minQuantity: 24, percentage: 5 }] });
      expect(res.status).toBe(200);
      const { rule } = await res.json();
      expect(rule).toMatchObject({ title: "Quick rule", status: "active", scope: "product", targetId: PRODUCT, moq: 12, casePackMultiple: 6 });
      expect(await getRule(shop, rule.id)).toMatchObject({ targetType: "product", targetId: PRODUCT });
      expect(state.graphqlCalls.some((q) => q.includes("metafieldsSet"))).toBe(true);
    });

    it("updates an existing rule for the product (optimistic lock from GET)", async () => {
      const created = await createRule(shop, { title: "Edit me", status: "draft", targetType: "product", targetId: PRODUCT, moq: 4, casePackMultiple: 2 });
      if (!created.success) throw new Error("setup failed");
      const res = await post({ id: created.rule.id, productId: PRODUCT, title: "Edited", status: "draft", moq: 6, casePackMultiple: 3, expectedUpdatedAt: created.rule.updatedAt });
      expect(res.status).toBe(200);
      expect((await res.json()).rule).toMatchObject({ title: "Edited", moq: 6, casePackMultiple: 3 });
      // Draft -> draft never publishes.
      expect(state.graphqlCalls.some((q) => q.includes("metafieldsSet"))).toBe(false);
    });

    it("answers the CORS preflight", async () => {
      const res = await post(undefined, "OPTIONS");
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    });

    it("rejects unauthenticated writes and creates nothing", async () => {
      state.authorized = false;
      await expect(post({ productId: PRODUCT, title: "x", status: "active", moq: 2, casePackMultiple: 1 })).rejects.toMatchObject({ status: 401 });
      expect(await prisma.wholesaleRule.count({ where: { shop } })).toBe(0);
    });

    it("rejects malformed input before the rule service", async () => {
      const res = await post({ productId: PRODUCT, title: "Bad", status: "live", moq: "12abc", casePackMultiple: 0 });
      expect(res.status).toBe(422);
      const codes = (await res.json()).errors.map((e: any) => e.code);
      expect(codes).toEqual(expect.arrayContaining(["INVALID_STATUS", "INVALID_QUANTITY"]));
      expect(await prisma.wholesaleRule.count({ where: { shop } })).toBe(0);
    });

    it("rejects invalid JSON", async () => {
      const res = await post("{not json");
      expect(res.status).toBe(400);
    });

    it("applies domain validation (MOQ not a multiple of the case pack)", async () => {
      const res = await post({ productId: PRODUCT, title: "Incompatible", status: "active", moq: 10, casePackMultiple: 6 });
      expect(res.status).toBe(422);
      expect((await res.json()).errors.map((e: any) => e.code)).toContain("MOQ_INCOMPATIBLE_WITH_CASE_PACK");
      expect(await prisma.wholesaleRule.count({ where: { shop } })).toBe(0);
    });

    it("applies the existing active-overlap check", async () => {
      await createRule(shop, { title: "Existing", status: "active", targetType: "product", targetId: PRODUCT, moq: 2, casePackMultiple: 1 });
      const res = await post({ productId: PRODUCT, title: "Duplicate", status: "active", moq: 4, casePackMultiple: 1 });
      expect(res.status).toBe(422);
      const codes = (await res.json()).errors.map((e: any) => e.code);
      expect(codes.some((c: string) => c === "DUPLICATE_ACTIVE_TARGET" || c === "ACTIVE_TARGET_OVERLAP")).toBe(true);
      expect(await prisma.wholesaleRule.count({ where: { shop } })).toBe(1);
    });

    it("refuses to edit a rule from another product or shop", async () => {
      const foreign = await createRule(otherShop, { title: "Foreign", status: "draft", targetType: "product", targetId: PRODUCT, moq: 2, casePackMultiple: 1 });
      const otherProduct = await createRule(shop, { title: "Other product", status: "draft", targetType: "product", targetId: OTHER_PRODUCT, moq: 2, casePackMultiple: 1 });
      if (!foreign.success || !otherProduct.success) throw new Error("setup failed");
      for (const id of [foreign.rule.id, otherProduct.rule.id]) {
        const res = await post({ id, productId: PRODUCT, title: "Hijack", status: "draft", moq: 9, casePackMultiple: 1 });
        expect(res.status).toBe(404);
      }
      expect(await getRule(otherShop, foreign.rule.id)).toMatchObject({ title: "Foreign", moq: 2 });
    });

    it("rejects a stale edit (concurrent modification)", async () => {
      const created = await createRule(shop, { title: "Stale", status: "draft", targetType: "product", targetId: PRODUCT, moq: 2, casePackMultiple: 1 });
      if (!created.success) throw new Error("setup failed");
      const res = await post({ id: created.rule.id, productId: PRODUCT, title: "Stale", status: "draft", moq: 4, casePackMultiple: 1, expectedUpdatedAt: "2000-01-01T00:00:00.000Z" });
      expect(res.status).toBe(409);
      expect((await res.json()).errors.map((e: any) => e.code)).toContain("CONCURRENT_MODIFICATION");
    });

    describe("edit modal regressions (withly-dev-store, 10 Nov)", () => {
      const fields = { title: "Case of 6", status: "active", moq: 12, casePackMultiple: 6, discountTiers: [{ minQuantity: 24, percentage: 10 }] };

      async function activeRule() {
        const created = await createRule(shop, { ...fields, status: "active", targetType: "product", targetId: PRODUCT });
        if (!created.success) throw new Error("setup failed");
        const listed = (await (await get(PRODUCT)).json()).rules[0];
        return { id: created.rule.id as string, token: listed.updatedAt as string };
      }

      it("saves unchanged values (12/6) with the GET token, publishes, and returns the new token", async () => {
        const { id, token } = await activeRule();
        const res = await post({ id, productId: PRODUCT, ...fields, expectedUpdatedAt: token });
        expect(res.status).toBe(200);
        const { rule } = await res.json();
        expect(rule).toMatchObject({ moq: 12, casePackMultiple: 6 });
        expect(rule.updatedAt).not.toBe(token);
        expect(state.graphqlCalls.some((q) => q.includes("metafieldsSet"))).toBe(true);
      });

      it("an invalid attempt (10/6) does not bump the version, so the next valid save (12/6) succeeds", async () => {
        const { id, token } = await activeRule();
        const bad = await post({ id, productId: PRODUCT, ...fields, moq: 10, expectedUpdatedAt: token });
        expect(bad.status).toBe(422);
        expect((await bad.json()).currentUpdatedAt).toBeUndefined();
        expect((await getRule(shop, id))?.updatedAt).toBe(token);

        const good = await post({ id, productId: PRODUCT, ...fields, expectedUpdatedAt: token });
        expect(good.status).toBe(200);
      });

      it("provisions the discount owner with a suffixed title when another app already uses ours, then saves", async () => {
        state.discountTitleTaken = true;
        const { id, token } = await activeRule();
        const res = await post({ id, productId: PRODUCT, ...fields, expectedUpdatedAt: token });
        expect(res.status).toBe(200);
        expect(state.discountCreateTitles).toEqual([
          "Withly Cart Rules Volume Discounts",
          "Withly Cart Rules Volume Discounts (2)",
        ]);
        const binding = await prisma.shopFunctionBinding.findUnique({ where: { shop } });
        expect(binding?.discountOwnerId).toBe("gid://shopify/DiscountAutomaticNode/789");
      });

      it("after a rejected publish + own rollback, returns the new token so a retry is not a false conflict", async () => {
        const { id, token } = await activeRule();
        state.failMetafieldsSet = true;
        const failed = await post({ id, productId: PRODUCT, ...fields, moq: 18, expectedUpdatedAt: token });
        expect(failed.status).toBe(502);
        const body = await failed.json();
        expect(body.errors[0].code).toBe("PUBLISH_FAILED");
        expect(body.errors[0].message).toBe("Couldn't update checkout. Your rule was not changed; try again.");
        expect(JSON.stringify(body.errors)).not.toMatch(/Value is invalid|gid:\/\/|[0-9a-f]{8}-[0-9a-f]{4}-/);
        const afterRollback = await getRule(shop, id);
        expect(afterRollback).toMatchObject({ moq: 12 });
        expect(body.currentUpdatedAt).toBe(afterRollback?.updatedAt);

        // Old behaviour: retrying with the GET token was reported as a concurrent modification.
        const stale = await post({ id, productId: PRODUCT, ...fields, moq: 18, expectedUpdatedAt: token });
        expect(stale.status).toBe(409);

        state.failMetafieldsSet = false;
        const retry = await post({ id, productId: PRODUCT, ...fields, moq: 18, expectedUpdatedAt: body.currentUpdatedAt });
        expect(retry.status).toBe(200);
        expect((await getRule(shop, id))?.moq).toBe(18);
      });

      it("still rejects a real concurrent edit made between the GET and the save", async () => {
        const { id, token } = await activeRule();
        const other = await post({ id, productId: PRODUCT, ...fields, title: "Edited elsewhere", expectedUpdatedAt: token });
        expect(other.status).toBe(200);
        const mine = await post({ id, productId: PRODUCT, ...fields, moq: 18, expectedUpdatedAt: token });
        expect(mine.status).toBe(409);
        const json = await mine.json();
        expect(json.errors.map((e: any) => e.code)).toContain("CONCURRENT_MODIFICATION");
        expect(json.currentUpdatedAt).toBeUndefined();
        // Merchant-safe copy only: no rule id or other internal detail in the response.
        expect(JSON.stringify(json.errors)).not.toContain(id);
        expect(json.errors[0].message).toBe("This rule was changed somewhere else. Reload to see the latest values, then save again.");
        expect(await getRule(shop, id)).toMatchObject({ title: "Edited elsewhere", moq: 12 });
      });
    });

    it("rolls back a new active rule when Shopify rejects the publish", async () => {
      state.failMetafieldsSet = true;
      const res = await post({ productId: PRODUCT, title: "Rejected", status: "active", moq: 2, casePackMultiple: 1 });
      expect(res.status).toBe(502);
      expect((await res.json()).errors[0].code).toBe("PUBLISH_FAILED");
      expect(await prisma.wholesaleRule.count({ where: { shop } })).toBe(0);
    });
  });
});
