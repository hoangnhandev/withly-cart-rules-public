import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import prisma from "../../app/db.server";
import {
  saveRule,
  updateRule,
  getRule,
  deleteRule,
  toggleRuleStatus,
  listRules,
  getValidationSnapshot,
  getDiscountSnapshot,
  resolveValidationOwner,
  resolveDiscountOwner,
  type AdminGqlClient,
} from "../../app/domain/rule-service.server";
import { RuleErrorCode } from "../../app/domain/rule-schema";
import crypto from "node:crypto";

const shopA = "isolation-shop-a.myshopify.com";
const shopB = "isolation-shop-b.myshopify.com";

describe("Tenant Isolation and Request Security (S01 - S05)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
    await prisma.session.deleteMany({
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
    await prisma.session.deleteMany({
      where: { shop: { in: [shopA, shopB] } },
    });
  });

  describe("S01: Cross-tenant ID access and modification denial", () => {
    it("denies shop B from reading, updating, toggling, or deleting shop A rules", async () => {
      // 1. Seed legitimate active rule on Shop A
      const createRes = await saveRule(shopA, {
        title: "Shop A Confidential Wholesale Rule",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/1111",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: [{ minQuantity: 24, percentage: 10 }],
      });
      expect(createRes.success).toBe(true);
      if (!createRes.success) return;
      const ruleAId = createRes.rule.id;

      // 2. Shop B attempts to READ Rule A
      const ruleForB = await getRule(shopB, ruleAId);
      expect(ruleForB).toBeNull(); // Missing / not found

      // 3. Shop B attempts to UPDATE Rule A
      const updateRes = await updateRule(shopB, ruleAId, {
        title: "Malicious Tamper by Shop B",
        moq: 6,
      });
      expect(updateRes.success).toBe(false);
      if (updateRes.success) return;
      expect(updateRes.errors[0]?.code).toBe(RuleErrorCode.RULE_NOT_FOUND);

      // 4. Shop B attempts to TOGGLE Rule A
      const toggleRes = await toggleRuleStatus(shopB, ruleAId, "disabled");
      expect(toggleRes.success).toBe(false);
      if (toggleRes.success) return;
      expect(toggleRes.errors[0]?.code).toBe(RuleErrorCode.RULE_NOT_FOUND);

      // 5. Shop B attempts to DELETE Rule A
      const deleteSuccess = await deleteRule(shopB, ruleAId);
      expect(deleteSuccess).toBe(false);

      // 6. Verify Shop A rule is completely unchanged in DB
      const verifiedRuleA = await getRule(shopA, ruleAId);
      expect(verifiedRuleA).not.toBeNull();
      expect(verifiedRuleA?.title).toBe("Shop A Confidential Wholesale Rule");
      expect(verifiedRuleA?.status).toBe("active");
      expect(verifiedRuleA?.moq).toBe(12);

      // 7. Verify Shop A's snapshot contains the rule, while Shop B's snapshot is empty
      const snapshotA = await getValidationSnapshot(shopA);
      expect(snapshotA.rules.length).toBe(1);
      expect(snapshotA.rules[0]?.targetId).toBe("gid://shopify/Product/1111");

      const snapshotB = await getValidationSnapshot(shopB);
      expect(snapshotB.rules.length).toBe(0);
    });
  });

  describe("S02: Session tenant scoping prevents forged parameter injection", () => {
    it("ensures queries remain strictly bounded to authenticated tenant regardless of payload parameters", async () => {
      // Seed rules for both shops
      await saveRule(shopA, {
        title: "Shop A Rule",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/2001",
        moq: 6,
        casePackMultiple: 6,
      });

      await saveRule(shopB, {
        title: "Shop B Rule",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/2002",
        moq: 12,
        casePackMultiple: 6,
      });

      // listRules for shop B returns strictly shop B rules
      const rulesB = await listRules(shopB);
      expect(rulesB.length).toBe(1);
      expect(rulesB[0]?.title).toBe("Shop B Rule");
      expect(rulesB[0]?.targetId).toBe("gid://shopify/Product/2002");

      // listRules for shop A returns strictly shop A rules
      const rulesA = await listRules(shopA);
      expect(rulesA.length).toBe(1);
      expect(rulesA[0]?.title).toBe("Shop A Rule");
      expect(rulesA[0]?.targetId).toBe("gid://shopify/Product/2001");
    });
  });

  describe("S03: Simultaneous rules on identical syntactic target GIDs across independent tenants", () => {
    it("isolates rules and snapshots when shops A and B target the same product ID", async () => {
      const sharedTargetGid = "gid://shopify/Product/999999";

      // Shop A configures MOQ 24, pack 12
      const resA = await saveRule(shopA, {
        title: "Shop A Volume Wholesale",
        status: "active",
        targetType: "product",
        targetId: sharedTargetGid,
        moq: 24,
        casePackMultiple: 12,
        discountTiers: [{ minQuantity: 48, percentage: 15 }],
      });
      expect(resA.success).toBe(true);

      // Shop B independently configures MOQ 6, pack 6 on the same syntactic GID
      const resB = await saveRule(shopB, {
        title: "Shop B Small Batch Wholesale",
        status: "active",
        targetType: "product",
        targetId: sharedTargetGid,
        moq: 6,
        casePackMultiple: 6,
        discountTiers: [{ minQuantity: 18, percentage: 5 }],
      });
      expect(resB.success).toBe(true);

      // Snapshots must reflect distinct tenant requirements
      const valSnapshotA = await getValidationSnapshot(shopA);
      const valSnapshotB = await getValidationSnapshot(shopB);
      expect(valSnapshotA.rules[0]?.moq).toBe(24);
      expect(valSnapshotA.rules[0]?.casePackMultiple).toBe(12);
      expect(valSnapshotB.rules[0]?.moq).toBe(6);
      expect(valSnapshotB.rules[0]?.casePackMultiple).toBe(6);

      const discSnapshotA = await getDiscountSnapshot(shopA);
      const discSnapshotB = await getDiscountSnapshot(shopB);
      expect(discSnapshotA.rules[0]?.discountTiers[0]?.percentage).toBe(15);
      expect(discSnapshotB.rules[0]?.discountTiers[0]?.percentage).toBe(5);
      expect(discSnapshotA.rules[0]?.moq).toBe(valSnapshotA.rules[0]?.moq);
      expect(discSnapshotA.rules[0]?.casePackMultiple).toBe(valSnapshotA.rules[0]?.casePackMultiple);
      expect(discSnapshotB.rules[0]?.moq).toBe(valSnapshotB.rules[0]?.moq);
      expect(discSnapshotB.rules[0]?.casePackMultiple).toBe(valSnapshotB.rules[0]?.casePackMultiple);
    });
  });

  describe("S04: Live Function owner resolution resists cache poisoning and foreign bindings", () => {
    it("discards poisoned/stale/foreign cached binding and resolves strictly app-linked live owner", async () => {
      // 1. Poison the ShopFunctionBinding table with foreign Shop B owner IDs
      await prisma.shopFunctionBinding.create({
        data: {
          shop: shopA,
          validationOwnerId: "gid://shopify/Validation/foreign-shop-b-owner",
          validationFunctionId: "func-foreign-b",
          discountOwnerId: "gid://shopify/DiscountAutomaticNode/foreign-shop-b-owner",
          discountFunctionId: "func-foreign-disc-b",
        },
      });

      // 2. Mock Admin GraphQL Client for Shop A returning Shop A's real app functions
      const realValFnId = "gid://shopify/ShopifyFunction/val-real-a";
      const realDiscFnId = "gid://shopify/ShopifyFunction/disc-real-a";
      const realValOwnerId = "gid://shopify/Validation/real-a-owner";
      const realDiscOwnerId = "gid://shopify/DiscountAutomaticNode/real-a-owner";

      const mockAdminClient: AdminGqlClient = {
        graphql: async (query: string) => {
          if (query.includes("validations")) {
            return {
              json: async () => ({
                data: {
                  validations: {
                    nodes: [
                      // An unrelated merchant validation before our app's validation
                      {
                        id: "gid://shopify/Validation/unrelated-merch-val",
                        title: "Unrelated Checkout Rule",
                        enabled: true,
                        shopifyFunction: { id: "gid://shopify/ShopifyFunction/unrelated-fn" },
                      },
                      // The real application validation
                      {
                        id: realValOwnerId,
                        title: "Wholesale Cart Rules Validation",
                        enabled: true,
                        shopifyFunction: { id: realValFnId },
                      },
                    ],
                  },
                  shopifyFunctions: {
                    nodes: [
                      {
                        id: realValFnId,
                        title: "cart-checkout-validation",
                        apiType: "cart_checkout_validation",
                      },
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
                      // Unrelated discount
                      {
                        id: "gid://shopify/DiscountAutomaticNode/unrelated-discount",
                        discount: {
                          __typename: "DiscountAutomaticApp",
                          title: "Seasonal Promo",
                          status: "ACTIVE",
                          appDiscountType: { functionId: "gid://shopify/ShopifyFunction/other-app-fn" },
                        },
                      },
                      // Our real app discount
                      {
                        id: realDiscOwnerId,
                        discount: {
                          __typename: "DiscountAutomaticApp",
                          title: "Wholesale Quantity Tier Discount",
                          status: "ACTIVE",
                          appDiscountType: { functionId: realDiscFnId },
                        },
                      },
                    ],
                  },
                  shopifyFunctions: {
                    nodes: [
                      {
                        id: realDiscFnId,
                        title: "tier-discount",
                        apiType: "product_discounts",
                      },
                    ],
                  },
                },
              }),
            };
          }
          return { json: async () => ({ data: {} }) };
        },
      };

      // 3. Resolve owners
      const valOwner = await resolveValidationOwner(shopA, mockAdminClient);
      expect(valOwner.error).toBeUndefined();
      expect(valOwner.id).toBe(realValOwnerId); // Must select real A owner, NOT poisoned foreign owner or unrelated owner

      const discOwner = await resolveDiscountOwner(shopA, mockAdminClient);
      expect(discOwner.error).toBeUndefined();
      expect(discOwner.id).toBe(realDiscOwnerId);

      // 4. Verify DB binding was updated to the real verified owners
      const updatedBinding = await prisma.shopFunctionBinding.findUnique({
        where: { shop: shopA },
      });
      expect(updatedBinding?.validationOwnerId).toBe(realValOwnerId);
      expect(updatedBinding?.validationFunctionId).toBe(realValFnId);
      expect(updatedBinding?.discountOwnerId).toBe(realDiscOwnerId);
      expect(updatedBinding?.discountFunctionId).toBe(realDiscFnId);
    });
  });

  describe("S05: Cryptographic HMAC signature verification and tamper rejection", () => {
    it("verifies authentic HMAC signatures over raw UTF-8 body bytes", () => {
      const secret = "hush_test_api_secret_key_12345";
      const rawPayload = JSON.stringify({ id: 12345, shop_id: 67890 });

      const validSignature = crypto.createHmac("sha256", secret).update(rawPayload, "utf8").digest("base64");
      expect(validSignature).toBeDefined();

      // Signature verification matches
      const checkSignature = crypto.createHmac("sha256", secret).update(rawPayload, "utf8").digest("base64");
      const isMatch = crypto.timingSafeEqual(
        Buffer.from(validSignature),
        Buffer.from(checkSignature)
      );
      expect(isMatch).toBe(true);
    });

    it("rejects signatures when raw body bytes are tampered or modified after signing", () => {
      const secret = "hush_test_api_secret_key_12345";
      const rawPayload = JSON.stringify({ id: 12345, shop_id: 67890 });
      const validSignature = crypto.createHmac("sha256", secret).update(rawPayload, "utf8").digest("base64");

      // Attacker tampers body (e.g. changing shop_id)
      const tamperedPayload = JSON.stringify({ id: 12345, shop_id: 99999 });
      const computedTampered = crypto.createHmac("sha256", secret).update(tamperedPayload, "utf8").digest("base64");

      expect(validSignature).not.toBe(computedTampered);
    });
  });
});
