/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { ActionFunctionArgs } from "react-router";
import prisma from "../../app/db.server";
import { action as newRuleAction } from "../../app/routes/app.rules.new";
import { action as editRuleAction } from "../../app/routes/app.rules.$id";
import { action as rulesIndexAction, loader as rulesIndexLoader } from "../../app/routes/app.rules._index";
import { action as homeAction, loader as homeLoader } from "../../app/routes/app._index";
import * as ruleService from "../../app/domain/rule-service.server";
import { saveRule } from "../../app/domain/rule-service.server";

const testShop = "test-store-routes.myshopify.com";
const otherShop = "other-store-routes.myshopify.com";

// Mock authenticate.admin from shopify.server
vi.mock("../../app/shopify.server", () => ({
  authenticate: {
    admin: async () => ({
      session: { shop: "test-store-routes.myshopify.com" },
      redirect: (url: string) => new Response(null, { status: 302, headers: { Location: url } }),
      admin: {
        graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
          if (query.includes("CheckoutRulesMirror {")) {
            return { json: async () => ({ data: { shop: { id: "gid://shopify/Shop/1", metafield: null } } }) };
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
                      {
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
                data: {
                  nodes: ids.map((id) => {
                    if (id.includes("ProductVariant")) {
                      // Extract parent product or default to parent
                      const parentId = id.includes("/1001")
                        ? "gid://shopify/Product/100"
                        : "gid://shopify/Product/123456789";
                      return {
                        id,
                        __typename: "ProductVariant",
                        title: `Variant ${id}`,
                        product: {
                          id: parentId,
                          title: `Product ${parentId}`,
                        },
                      };
                    }
                    return {
                      id,
                      __typename: "Product",
                      title: `Product ${id}`,
                    };
                  }),
                },
              }),
            };
          }
          if (query.includes("metafieldsSet")) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                data: {
                  metafieldsSet: {
                    metafields: [
                      { id: "gid://shopify/Metafield/val-1" },
                      { id: "gid://shopify/Metafield/disc-1" },
                    ],
                    userErrors: [],
                  },
                },
              }),
            };
          }
          return { ok: true, status: 200, json: async () => ({ data: null }) };
        },
      },
    }),
  },
}));

describe("Rule routes actions", () => {
  beforeEach(async () => {
    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
  });

  describe("app.rules.new action", () => {
    it("asks for a product when none is selected", async () => {
      const formData = new FormData();
      formData.set("title", "Missing product");
      formData.set("status", "active");
      formData.set("targetType", "product");
      formData.set("targetId", "");
      formData.set("moq", "2");
      formData.set("casePackMultiple", "2");

      const response = await newRuleAction({
        request: new Request("http://localhost/app/rules/new", { method: "POST", body: formData }),
        params: {},
      } as any);

      expect(response).toMatchObject({
        success: false,
        errors: [
          expect.objectContaining({
            field: "targetId",
            message: "Select a product before saving this rule.",
          }),
        ],
      });
    });

    it("rejects non-integer raw numbers with garbage or decimals (H5)", async () => {
      const formData = new FormData();
      formData.set("title", "Garbage Number Rule");
      formData.set("status", "active");
      formData.set("targetType", "product");
      formData.set("targetId", "gid://shopify/Product/12345");
      formData.set("moq", "12garbage");
      formData.set("casePackMultiple", "6.5");

      const request = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: formData,
      });

      const response = await newRuleAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ code: "INVALID_QUANTITY" }),
        ]),
      });
    });

    it("rejects incompatible MOQ and casePack multiple with domain errors", async () => {
      const formData = new FormData();
      formData.set("title", "Incompatible Rule");
      formData.set("status", "active");
      formData.set("targetType", "product");
      formData.set("targetId", "gid://shopify/Product/12345");
      formData.set("moq", "10");
      formData.set("casePackMultiple", "6"); // 10 % 6 !== 0

      const request = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: formData,
      });

      const response = await newRuleAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ code: "MOQ_INCOMPATIBLE_WITH_CASE_PACK" }),
        ]),
      });
    });

    it("rejects active target overlap when parent product is already active", async () => {
      // 1. Existing active product rule
      await saveRule(testShop, {
        title: "Active Parent",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      });

      // 2. Try creating active variant rule for child of Product/100
      const formData = new FormData();
      formData.set("title", "Active Variant Overlap");
      formData.set("status", "active");
      formData.set("targetType", "variant");
      formData.set("targetId", "gid://shopify/ProductVariant/1001");
      formData.set("productId", "gid://shopify/Product/100");
      formData.set("moq", "6");
      formData.set("casePackMultiple", "6");

      const request = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: formData,
      });

      const response = await newRuleAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ code: "ACTIVE_TARGET_OVERLAP" }),
        ]),
      });
    });
    it("rejects forged parent product on variant rule", async () => {
      const formData = new FormData();
      formData.set("title", "Forged Parent Variant");
      formData.set("status", "draft");
      formData.set("targetType", "variant");
      formData.set("targetId", "gid://shopify/ProductVariant/987654321");
      formData.set("productId", "gid://shopify/Product/FORGED_PARENT");
      formData.set("moq", "12");
      formData.set("casePackMultiple", "6");

      const request = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: formData,
      });

      const response = await newRuleAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_TARGET",
            field: "targetId",
            // The raw message names both GIDs; merchants get fixed copy.
            message: "Choose a product or variant from your store.",
          }),
        ]),
      });
    });

    it("rejects target when targetType does not match catalog resource type", async () => {
      const formData = new FormData();
      formData.set("title", "Mismatched Target");
      formData.set("status", "draft");
      formData.set("targetType", "variant");
      formData.set("targetId", "gid://shopify/Product/123456789"); // Product passed as variant
      formData.set("moq", "12");
      formData.set("casePackMultiple", "6");

      const request = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: formData,
      });

      const response = await newRuleAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_TARGET",
            field: "targetId",
            message: expect.stringContaining("Expected a variant but the target is a product"),
          }),
        ]),
      });
    });

    it("saves valid rule and redirects to /app", async () => {
      const formData = new FormData();
      formData.set("title", "Valid Product Rule");
      formData.set("status", "active");
      formData.set("targetType", "product");
      formData.set("targetId", "gid://shopify/Product/9999");
      formData.set("moq", "12");
      formData.set("casePackMultiple", "6");

      const request = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: formData,
      });

      const response = await newRuleAction({ request, params: {} } as any);
      expect(response).toBeInstanceOf(Response);
      expect((response as Response).status).toBe(302);
      const redirectLocation = (response as Response).headers.get("Location")!;
      expect(redirectLocation).toContain("/app/rules?justCreated=true");
      expect(redirectLocation).toContain("&ruleId=");
      expect(redirectLocation).toContain("&status=active");

      // Follow redirect into app.rules._index loader
      const rulesIndexReq = new Request(`http://localhost${redirectLocation}`);
      const rules = await prisma.wholesaleRule.findMany({ where: { shop: testShop } });
      expect(rules).toHaveLength(1);
      expect(rules[0]?.title).toBe("Valid Product Rule");

      const rulesIndexData = await rulesIndexLoader({ request: rulesIndexReq, params: {} } as any);
      expect(rulesIndexData.justCreated).toBe(true);
      expect(rulesIndexData.ruleIdParam).toBe(rules[0].id);
      expect(rulesIndexData.createdStatusParam).toBe("active");

      // Simulate clicking "View test instructions" leading to Home route
      const homeReq = new Request(`http://localhost/app?justCreated=true&ruleId=${encodeURIComponent(rulesIndexData.ruleIdParam!)}`);
      const homeData = await homeLoader({ request: homeReq, params: {} } as any);
      expect(homeData.onboarding).toBeDefined();
      expect(homeData.onboarding.selectedRule?.id).toBe(rules[0].id);
    });
  });

  describe("app.rules.$id action", () => {
    it("rejects editing a rule that belongs to a different shop (C1)", async () => {
      // Create rule for otherShop
      const otherRule = await saveRule(otherShop, {
        title: "Other Shop Rule",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/777",
        moq: 12,
        casePackMultiple: 6,
      });
      expect(otherRule.success).toBe(true);
      if (!otherRule.success) return;

      const formData = new FormData();
      formData.set("title", "Hijacked Title");
      formData.set("status", "active");
      formData.set("targetType", "product");
      formData.set("targetId", "gid://shopify/Product/777");
      formData.set("moq", "12");
      formData.set("casePackMultiple", "6");

      const request = new Request(`http://localhost/app/rules/${otherRule.rule.id}`, {
        method: "POST",
        body: formData,
      });

      // testShop tries to edit otherShop's rule
      const response = await editRuleAction({ request, params: { id: otherRule.rule.id } } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ code: "RULE_NOT_FOUND" }),
        ]),
      });
    });

    it("updates an existing rule and preserves its state", async () => {
      const myRule = await saveRule(testShop, {
        title: "Original Rule",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/888",
        moq: 12,
        casePackMultiple: 6,
      });
      expect(myRule.success).toBe(true);
      if (!myRule.success) return;

      const formData = new FormData();
      formData.set("title", "Updated Rule Title");
      formData.set("status", "active");
      formData.set("targetType", "product");
      formData.set("targetId", "gid://shopify/Product/888");
      formData.set("moq", "24");
      formData.set("casePackMultiple", "12");

      const request = new Request(`http://localhost/app/rules/${myRule.rule.id}`, {
        method: "POST",
        body: formData,
      });

      const response = await editRuleAction({ request, params: { id: myRule.rule.id } } as any);
      expect(response).toBeInstanceOf(Response);
      expect((response as Response).status).toBe(302);

      const updated = await prisma.wholesaleRule.findUnique({ where: { id: myRule.rule.id } });
      expect(updated?.title).toBe("Updated Rule Title");
      expect(updated?.moq).toBe(24);
      expect(updated?.casePackMultiple).toBe(12);
    });

    it("rejects edit when rule was updated concurrently by another request", async () => {
      const myRule = await saveRule(testShop, {
        title: "Rule Before Race",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
      });
      if (!myRule.success) throw new Error("Expected saveRule success");
      // Synchronization barrier ensuring BOTH requests read the same initial record before either proceeds to updateRule
      let readCount = 0;
      let resolveBarrier: () => void = () => {};
      const barrierPromise = new Promise<void>((resolve) => {
        resolveBarrier = resolve;
      });

      const origGetRule = ruleService.getRule;
      const getRuleSpy = vi.spyOn(ruleService, "getRule").mockImplementation(async (shop, id) => {
        const record = await origGetRule(shop, id);
        readCount++;
        if (readCount === 2) {
          resolveBarrier();
        } else {
          await barrierPromise;
        }
        return record;
      });

      try {
        const createReq = (title: string, moq: string) => {
          const formData = new FormData();
          formData.set("title", title);
          formData.set("status", "draft");
          formData.set("targetType", "product");
          formData.set("targetId", "gid://shopify/Product/123");
          formData.set("moq", moq);
          formData.set("casePackMultiple", "6");
          return new Request(`http://localhost/app/rules/${myRule.rule.id}`, {
            method: "POST",
            body: formData,
          });
        };

        // Dispatch two concurrent edit actions on the exact same rule
        const [res1, res2] = await Promise.all([
          editRuleAction({
            request: createReq("Concurrent Update 1", "18"),
            params: { id: myRule.rule.id },
          } as unknown as ActionFunctionArgs),
          editRuleAction({
            request: createReq("Concurrent Update 2", "24"),
            params: { id: myRule.rule.id },
          } as unknown as ActionFunctionArgs),
        ]);

        const responses = [res1, res2];
        const redirectCount = responses.filter((r) => r instanceof Response && r.status === 302 && r.headers.get("Location") === "/app/rules").length;
        const conflictCount = responses.filter(
          (r) =>
            !(r instanceof Response) &&
            Array.isArray(r?.errors) &&
            r.errors.some((e: { code: string }) => e.code === "CONCURRENT_MODIFICATION"),
        ).length;

        expect(redirectCount).toBe(1);
        expect(conflictCount).toBe(1);
      } finally {
        getRuleSpy.mockRestore();
      }
    });

    it("rejects edit when rule was updated concurrently by another request (deterministic injection)", async () => {
      const myRule = await saveRule(testShop, {
        title: "Rule Before Race",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
      });
      if (!myRule.success) throw new Error("Expected saveRule success");

      const origGetRule = ruleService.getRule;
      const getRuleSpy = vi.spyOn(ruleService, "getRule").mockImplementation(async (shop, id) => {
        const record = await origGetRule(shop, id);
        // Intervening Write B modifies DB before updateRule runs
        await ruleService.updateRule(testShop, id, {
          title: "Deterministic Intervening Update B",
          moq: 36,
        });
        return record;
      });

      try {
        const formData = new FormData();
        formData.set("title", "Stale Edit A");
        formData.set("status", "draft");
        formData.set("targetType", "product");
        formData.set("targetId", "gid://shopify/Product/123");
        formData.set("moq", "24");
        formData.set("casePackMultiple", "12");

        const request = new Request(`http://localhost/app/rules/${myRule.rule.id}`, {
          method: "POST",
          body: formData,
        });

        const response = await editRuleAction({
          request,
          params: { id: myRule.rule.id },
        } as unknown as ActionFunctionArgs);

        expect(response).toMatchObject({
          success: false,
          errors: expect.arrayContaining([
            expect.objectContaining({ code: "CONCURRENT_MODIFICATION" }),
          ]),
        });

        const current = await prisma.wholesaleRule.findUnique({ where: { id: myRule.rule.id } });
        expect(current?.title).toBe("Deterministic Intervening Update B");
        expect(current?.moq).toBe(36);
      } finally {
        getRuleSpy.mockRestore();
      }
    });
  });

  describe("app.rules._index action", () => {
    it("toggles rule status and handles overlap error on activation", async () => {
      // 1. Create active product rule
      await saveRule(testShop, {
        title: "Active Parent",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      });

      // 2. Create draft variant rule
      const draftResult = await saveRule(testShop, {
        title: "Draft Variant",
        status: "draft",
        targetType: "variant",
        targetId: "gid://shopify/ProductVariant/1001",
        productId: "gid://shopify/Product/100",
        moq: 6,
        casePackMultiple: 6,
      });
      expect(draftResult.success).toBe(true);
      if (!draftResult.success) return;

      // 3. Try activating draft variant rule via index action
      const formData = new FormData();
      formData.set("intent", "toggle-status");
      formData.set("id", draftResult.rule.id);
      formData.set("status", "active");

      const request = new Request("http://localhost/app/rules", {
        method: "POST",
        body: formData,
      });

      const response = await rulesIndexAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ code: "ACTIVE_TARGET_OVERLAP" }),
        ]),
      });
    });

    it("deletes a rule successfully", async () => {
      const created = await saveRule(testShop, {
        title: "Rule to delete",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/200",
        moq: 10,
        casePackMultiple: 5,
      });
      expect(created.success).toBe(true);
      if (!created.success) return;

      const formData = new FormData();
      formData.set("intent", "delete");
      formData.set("id", created.rule.id);

      const request = new Request("http://localhost/app/rules", {
        method: "POST",
        body: formData,
      });

      const response = await rulesIndexAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: true,
        message: "Rule deleted successfully",
      });

      const remaining = await prisma.wholesaleRule.findMany({ where: { shop: testShop } });
      expect(remaining).toHaveLength(0);
    });
  });

  describe("app._index (Home) action", () => {
    it("syncs metafield snapshot to Shopify Admin API", async () => {
      await saveRule(testShop, {
        title: "Active Rule to sync",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/300",
        moq: 12,
        casePackMultiple: 6,
      });

      const formData = new FormData();
      formData.set("intent", "sync-metafield");

      const request = new Request("http://localhost/app", {
        method: "POST",
        body: formData,
      });

      const response = await homeAction({ request, params: {} } as any);
      expect(response).toMatchObject({
        success: true,
        message: expect.stringContaining("Successfully published active rules to Cart Validation and Tier Discount Functions"),
      });
    });

    it("saves and updates rules with explicit discountTiers via form data", async () => {
      const newFormData = new FormData();
      newFormData.set("title", "Tiered Wholesale Rule");
      newFormData.set("status", "active");
      newFormData.set("targetType", "product");
      newFormData.set("targetId", "gid://shopify/Product/8888");
      newFormData.set("moq", "12");
      newFormData.set("casePackMultiple", "6");
      newFormData.set(
        "discountTiers",
        JSON.stringify([
          { minQuantity: 12, percentage: 5 },
          { minQuantity: 24, percentage: 10 },
        ]),
      );

      const newReq = new Request("http://localhost/app/rules/new", {
        method: "POST",
        body: newFormData,
      });

      const newResp = await newRuleAction({ request: newReq, params: {} } as any);
      expect(newResp).toBeInstanceOf(Response);
      expect((newResp as Response).status).toBe(302);

      const savedRules = await prisma.wholesaleRule.findMany({
        where: { shop: testShop, targetId: "gid://shopify/Product/8888" },
      });
      expect(savedRules).toHaveLength(1);
      const savedTiers = JSON.parse(savedRules[0].discountTiers);
      expect(savedTiers).toEqual([
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ]);
    });

    it("surfaces error banner on sync-metafield when publication fails", async () => {
      const spy = vi.spyOn(ruleService, "publishAllSnapshots").mockResolvedValueOnce({
        success: false,
        error: "GraphQL network timeout reaching Shopify Admin API",
        validationSnapshot: { version: 1, rules: [] },
        discountSnapshot: { version: 1, rules: [] },
      });

      try {
        const formData = new FormData();
        formData.set("intent", "sync-metafield");

        const request = new Request("http://localhost/app", {
          method: "POST",
          body: formData,
        });

        const response = await homeAction({ request, params: {} } as any);
        expect(response).toMatchObject({
          success: false,
          message: "Couldn't update checkout. Try Sync checkout rules again.",
        });
      } finally {
        spy.mockRestore();
      }
    });

    it("surfaces error banner and rolls back on new rule creation when publish fails", async () => {
      const spy = vi.spyOn(ruleService, "publishAllSnapshots").mockResolvedValueOnce({
        success: false,
        error: "Shopify Functions metafieldsSet quota exceeded",
        validationSnapshot: { version: 1, rules: [] },
        discountSnapshot: { version: 1, rules: [] },
      });

      try {
        const formData = new FormData();
        formData.set("title", "Active Rule with Publish Failure");
        formData.set("status", "active");
        formData.set("targetType", "product");
        formData.set("targetId", "gid://shopify/Product/99999");
        formData.set("moq", "12");
        formData.set("casePackMultiple", "6");

        const request = new Request("http://localhost/app/rules/new", {
          method: "POST",
          body: formData,
        });

        const response = await newRuleAction({ request, params: {} } as any);
        expect(response).toMatchObject({
          success: false,
          errors: expect.arrayContaining([
            expect.objectContaining({
              code: "PUBLISH_FAILED",
              message: "Couldn't update checkout. Your rule was not changed; try again.",
            }),
          ]),
        });

        // Verify clean compensation rollback in DB: no phantom active rule exists
        const created = await prisma.wholesaleRule.findFirst({
          where: { shop: testShop, targetId: "gid://shopify/Product/99999" },
        });
        expect(created).toBeNull();
      } finally {
        spy.mockRestore();
      }
    });
  });
});
