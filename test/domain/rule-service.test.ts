/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, vi } from "vitest";
import prisma from "../../app/db.server";
import {
  saveRule,
  updateRule,
  listRules,
  getRule,
  toggleRuleStatus,
  deleteRule,
  getValidationSnapshot,
  publishValidationSnapshot,
  getDiscountSnapshot,
  publishDiscountSnapshot,
  publishAllSnapshots,
  updateFunctionOwnerTitles,
} from "../../app/domain/rule-service.server";
import { RuleErrorCode } from "../../app/domain/rule-schema";

describe("rule-service.server", () => {
  const testShop = "test-store-service.myshopify.com";
  const otherShop = "other-store-service.myshopify.com";

  beforeEach(async () => {
    await prisma.wholesaleRule.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
    await prisma.shopFunctionBinding.deleteMany({
      where: { shop: { in: [testShop, otherShop] } },
    });
  });

  it("saves a valid product rule successfully", async () => {
    const result = await saveRule(testShop, {
      title: "Bulk Widget",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.rule.id).toBeDefined();
    expect(result.rule.title).toBe("Bulk Widget");
    expect(result.rule.status).toBe("active");
    expect(result.rule.moq).toBe(12);
    expect(result.rule.casePackMultiple).toBe(6);

    const saved = await getRule(testShop, result.rule.id);
    expect(saved).not.toBeNull();
    expect(saved?.targetId).toBe("gid://shopify/Product/100");
  });

  it("rejects rule with invalid MOQ / multiple invariants", async () => {
    const result = await saveRule(testShop, {
      title: "Invalid Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 10,
      casePackMultiple: 6, // 10 % 6 !== 0
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors.some((e) => e.code === RuleErrorCode.MOQ_INCOMPATIBLE_WITH_CASE_PACK)).toBe(true);

    const list = await listRules(testShop);
    expect(list).toHaveLength(0);
  });

  it("rejects active target overlap when parent product rule is already active", async () => {
    // 1. Save active product rule
    const prodResult = await saveRule(testShop, {
      title: "Parent Product Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });
    expect(prodResult.success).toBe(true);

    // 2. Attempt to save active variant rule for child of Product/100
    const varResult = await saveRule(testShop, {
      title: "Variant Rule",
      status: "active",
      targetType: "variant",
      targetId: "gid://shopify/ProductVariant/1001",
      productId: "gid://shopify/Product/100",
      moq: 6,
      casePackMultiple: 6,
    });

    expect(varResult.success).toBe(false);
    if (varResult.success) return;
    expect(varResult.errors.some((e) => e.code === RuleErrorCode.ACTIVE_TARGET_OVERLAP)).toBe(true);
  });

  it("allows saving overlapping rule as draft or disabled", async () => {
    await saveRule(testShop, {
      title: "Parent Product Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    const draftResult = await saveRule(testShop, {
      title: "Variant Draft",
      status: "draft",
      targetType: "variant",
      targetId: "gid://shopify/ProductVariant/1001",
      productId: "gid://shopify/Product/100",
      moq: 6,
      casePackMultiple: 6,
    });

    expect(draftResult.success).toBe(true);
  });

  it("blocks activating a draft rule if it creates active target overlap", async () => {
    await saveRule(testShop, {
      title: "Parent Product Active",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    const draftResult = await saveRule(testShop, {
      title: "Variant Draft",
      status: "draft",
      targetType: "variant",
      targetId: "gid://shopify/ProductVariant/1001",
      productId: "gid://shopify/Product/100",
      moq: 6,
      casePackMultiple: 6,
    });
    expect(draftResult.success).toBe(true);
    if (!draftResult.success) return;

    const toggleResult = await toggleRuleStatus(testShop, draftResult.rule.id, "active");
    expect(toggleResult.success).toBe(false);
    if (toggleResult.success) return;
    expect(toggleResult.errors.some((e) => e.code === RuleErrorCode.ACTIVE_TARGET_OVERLAP)).toBe(true);
  });

  it("excludes draft and disabled rules from validation snapshot", async () => {
    await saveRule(testShop, {
      title: "Active Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    await saveRule(testShop, {
      title: "Draft Rule",
      status: "draft",
      targetType: "product",
      targetId: "gid://shopify/Product/200",
      moq: 10,
      casePackMultiple: 5,
    });

    await saveRule(testShop, {
      title: "Disabled Rule",
      status: "disabled",
      targetType: "product",
      targetId: "gid://shopify/Product/300",
      moq: 20,
      casePackMultiple: 10,
    });

    const snapshot = await getValidationSnapshot(testShop);
    expect(snapshot.rules).toHaveLength(1);
    expect(snapshot.rules[0]?.targetId).toBe("gid://shopify/Product/100");
  });

  it("enforces multi-tenant shop isolation", async () => {
    await saveRule(testShop, {
      title: "Shop 1 Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    await saveRule(otherShop, {
      title: "Shop 2 Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 24,
      casePackMultiple: 12,
    });

    const list1 = await listRules(testShop);
    const list2 = await listRules(otherShop);

    expect(list1).toHaveLength(1);
    expect(list1[0]?.moq).toBe(12);

    expect(list2).toHaveLength(1);
    expect(list2[0]?.moq).toBe(24);
  });

  it("prevents cross-shop rule modification (C1)", async () => {
    const shop1Rule = await saveRule(testShop, {
      title: "Shop 1 Private Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });
    expect(shop1Rule.success).toBe(true);
    if (!shop1Rule.success) return;

    // Shop 2 attempts to update Shop 1's rule
    const hijackResult = await updateRule(otherShop, shop1Rule.rule.id, {
      title: "Hijacked Rule",
      moq: 99,
    });

    expect(hijackResult.success).toBe(false);
    if (hijackResult.success) return;
    expect(hijackResult.errors.some((e) => e.code === RuleErrorCode.RULE_NOT_FOUND)).toBe(true);

    // Verify Shop 1 rule is unchanged
    const unchanged = await getRule(testShop, shop1Rule.rule.id);
    expect(unchanged?.title).toBe("Shop 1 Private Rule");
    expect(unchanged?.moq).toBe(12);
  });

  it("preserves existing discount tiers when updating rule (C4)", async () => {
    const original = await saveRule(testShop, {
      title: "Tiered Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/555",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ],
    });
    expect(original.success).toBe(true);
    if (!original.success) return;
    // Update only title without supplying discountTiers
    const updated = await updateRule(testShop, original.rule.id, {
      title: "Renamed Tiered Rule",
    });

    expect(updated.success).toBe(true);
    if (!updated.success) return;
    expect(updated.rule.title).toBe("Renamed Tiered Rule");
    expect(updated.rule.moq).toBe(12);
    // Discount tiers must be retained!
    expect(updated.rule.discountTiers).toHaveLength(2);
    expect(updated.rule.discountTiers[0]?.percentage).toBe(5);
    expect(updated.rule.discountTiers[1]?.percentage).toBe(10);
  });

  it("deletes rule cleanly", async () => {
    const created = await saveRule(testShop, {
      title: "To Be Deleted",
      status: "draft",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });
    expect(created.success).toBe(true);
    if (!created.success) return;

    const deleted = await deleteRule(testShop, created.rule.id);
    expect(deleted).toBe(true);

    const found = await getRule(testShop, created.rule.id);
    expect(found).toBeNull();
  });

  it("publishes validation snapshot to shopify admin graphql Validation owner (C2)", async () => {
    await saveRule(testShop, {
      title: "Active Rule to Publish",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const mockClient = {
      graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
        calls.push({ query, variables: options?.variables });
        if (query.includes("validations")) {
          return {
            json: async () => ({
              data: {
                validations: {
                  nodes: [
                    {
                      id: "gid://shopify/Validation/12345",
                      title: "Wholesale Cart Rules Validation",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/val-1" },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          return {
            json: async () => ({
              data: {
                metafieldsSet: {
                  metafields: [{ id: "gid://shopify/Metafield/999" }],
                  userErrors: [],
                },
              },
            }),
          };
        }
        return { json: async () => ({ data: null }) };
      },
    };

    const pubResult = await publishValidationSnapshot(testShop, mockClient);
    expect(pubResult.success).toBe(true);
    expect(calls).toHaveLength(2);
    const metafields = calls[1]?.variables?.metafields as any[];
    expect(metafields).toBeDefined();
    // C2: Must target the Validation owner ID
    expect(metafields[0].ownerId).toBe("gid://shopify/Validation/12345");
    expect(metafields[0].namespace).toBe("$app:wholesale_rules");
    expect(metafields[0].key).toBe("cart_validation");
    expect(metafields[0].type).toBe("json");

    const parsedValue = JSON.parse(metafields[0].value);
    expect(parsedValue.version).toBe(1);
    expect(parsedValue.rules).toHaveLength(1);
    expect(parsedValue.rules[0]).toMatchObject({
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });
  });

  it("handles shopify admin graphql errors gracefully during publish", async () => {
    const mockClient = {
      graphql: async (query: string) => {
        if (query.includes("validations")) {
          return {
            json: async () => ({
              data: {
                validations: {
                  nodes: [
                    {
                      id: "gid://shopify/Validation/12345",
                      title: "Wholesale Cart Rules Validation",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/val-1" },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                  ],
                },
              },
            }),
          };
        }
        return {
          json: async () => ({
            data: {
              metafieldsSet: {
                metafields: [],
                userErrors: [{ field: ["metafields"], message: "Access denied" }],
              },
            },
          }),
        };
      },
    };

    const pubResult = await publishValidationSnapshot(testShop, mockClient);
    expect(pubResult.success).toBe(false);
    expect(pubResult.error).toContain("Access denied");
  });

  it("derives discount snapshot containing only active rules with discount tiers (C3)", async () => {
    await saveRule(testShop, {
      title: "Active Tier Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/101",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ],
    });

    await saveRule(testShop, {
      title: "Draft Rule",
      status: "draft",
      targetType: "product",
      targetId: "gid://shopify/Product/102",
      moq: 10,
      casePackMultiple: 5,
      discountTiers: [{ minQuantity: 10, percentage: 8 }],
    });

    const discountSnapshot = await getDiscountSnapshot(testShop);
    expect(discountSnapshot.version).toBe(1);
    expect(discountSnapshot.rules).toHaveLength(1);
    expect(discountSnapshot.rules[0]).toEqual({
      id: expect.any(String),
      targetType: "product",
      targetId: "gid://shopify/Product/101",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ],
    });
  });

  it("publishes discount snapshot to shopify admin graphql discountNode owner (C3)", async () => {
    await saveRule(testShop, {
      title: "Tier Discount Active",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/101",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [{ minQuantity: 12, percentage: 5 }],
    });

    let capturedMetafields: any[] = [];
    const mockClient = {
      graphql: async (query: string, options?: any) => {
        if (query.includes("discountNodes")) {
          return {
            json: async () => ({
              data: {
                discountNodes: {
                  nodes: [
                    {
                      id: "gid://shopify/DiscountAutomaticNode/999",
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
                    { id: "gid://shopify/ShopifyFunction/disc-1", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          capturedMetafields = options?.variables?.metafields || [];
          return {
            json: async () => ({
              data: {
                metafieldsSet: {
                  metafields: [{ id: "gid://shopify/Metafield/disc-1" }],
                  userErrors: [],
                },
              },
            }),
          };
        }
        return { json: async () => ({ data: null }) };
      },
    };

    const result = await publishDiscountSnapshot(testShop, mockClient);
    expect(result.success).toBe(true);
    expect(capturedMetafields).toHaveLength(1);
    expect(capturedMetafields[0]).toMatchObject({
      ownerId: "gid://shopify/DiscountAutomaticNode/999",
      namespace: "$app:wholesale_rules",
      key: "discount_config",
      type: "json",
    });

    const parsed = JSON.parse(capturedMetafields[0].value);
    expect(parsed.version).toBe(1);
    expect(parsed.rules).toHaveLength(1);
    expect(parsed.rules[0].discountTiers).toEqual([{ minQuantity: 12, percentage: 5 }]);
  });

  it("publishes all snapshots atomically with cross-function version agreement", async () => {
    await saveRule(testShop, {
      title: "Dual Active Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/101",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [{ minQuantity: 12, percentage: 5 }],
    });

    let metafieldsSetCallCount = 0;
    let capturedMetafields: any[] = [];

    const mockClient = {
      graphql: async (query: string, options?: any) => {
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
        if (query.includes("metafieldsSet")) {
          metafieldsSetCallCount++;
          capturedMetafields = options?.variables?.metafields || [];
          return {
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
        return { json: async () => ({ data: null }) };
      },
    };

    const result = await publishAllSnapshots(testShop, mockClient);
    expect(result.success).toBe(true);
    expect(result.validationSnapshot.version).toBe(1);
    expect(result.discountSnapshot.version).toBe(1);
    expect(result.validationSnapshot.version).toBe(result.discountSnapshot.version);

    // C1: Verify atomic publication in exactly one single metafieldsSet call
    expect(metafieldsSetCallCount).toBe(1);
    expect(capturedMetafields).toHaveLength(2);
    expect(capturedMetafields[0]).toMatchObject({
      ownerId: "gid://shopify/Validation/123",
      namespace: "$app:wholesale_rules",
      key: "cart_validation",
    });
    expect(capturedMetafields[1]).toMatchObject({
      ownerId: "gid://shopify/DiscountAutomaticNode/456",
      namespace: "$app:wholesale_rules",
      key: "discount_config",
    });
  });

  it("strictly skips foreign unrelated validation resources positioned before the app's validation", async () => {
    await saveRule(testShop, {
      title: "Hardened Validation Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
    });

    let capturedMetafields: any[] = [];
    const mockClient = {
      graphql: async (query: string, options?: any) => {
        if (query.includes("validations")) {
          return {
            json: async () => ({
              data: {
                validations: {
                  nodes: [
                    // Foreign node 0: Unrelated Address Validator from another app
                    {
                      id: "gid://shopify/Validation/foreign-1",
                      title: "Shipping Address Validator",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/foreign-address-fn" },
                    },
                    // Foreign node 1: Unrelated Cart Validator from another app with "cart" in title
                    {
                      id: "gid://shopify/Validation/foreign-2",
                      title: "Cart Limits Pro",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/foreign-cart-fn" },
                    },
                    // Our app's actual validation node (position 2), with a merchant-customized title
                    {
                      id: "gid://shopify/Validation/our-app-val",
                      title: "Custom Store Order Requirements",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/our-val-fn" },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/our-val-fn", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          capturedMetafields = options?.variables?.metafields || [];
          return {
            json: async () => ({
              data: {
                metafieldsSet: {
                  metafields: [{ id: "gid://shopify/Metafield/ok" }],
                  userErrors: [],
                },
              },
            }),
          };
        }
        return { json: async () => ({ data: null }) };
      },
    };

    const pubResult = await publishValidationSnapshot(testShop, mockClient);
    expect(pubResult.success).toBe(true);
    expect(capturedMetafields).toHaveLength(1);
    // Must strictly bind to our app's validation, ignoring foreign-1 and foreign-2
    expect(capturedMetafields[0].ownerId).toBe("gid://shopify/Validation/our-app-val");

    // Verify binding was persisted in database
    const binding = await prisma.shopFunctionBinding.findUnique({ where: { shop: testShop } });
    expect(binding).toBeDefined();
    expect(binding?.validationOwnerId).toBe("gid://shopify/Validation/our-app-val");
    expect(binding?.validationFunctionId).toBe("gid://shopify/ShopifyFunction/our-val-fn");
  });

  it("strictly skips foreign unrelated discount nodes positioned before the app's discount", async () => {
    await saveRule(testShop, {
      title: "Hardened Discount Rule",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [{ minQuantity: 12, percentage: 5 }],
    });

    let capturedMetafields: any[] = [];
    const mockClient = {
      graphql: async (query: string, options?: any) => {
        if (query.includes("discountNodes")) {
          return {
            json: async () => ({
              data: {
                discountNodes: {
                  nodes: [
                    // Foreign discount 0: Has "wholesale" in title but belongs to foreign function
                    {
                      id: "gid://shopify/DiscountAutomaticNode/foreign-disc-1",
                      discount: {
                        __typename: "DiscountAutomaticApp",
                        title: "Wholesale Free Shipping Promotion",
                        status: "ACTIVE",
                        appDiscountType: { functionId: "gid://shopify/ShopifyFunction/foreign-ship-fn" },
                      },
                    },
                    // Foreign discount 1: Has "tier" in title but belongs to foreign function
                    {
                      id: "gid://shopify/DiscountAutomaticNode/foreign-disc-2",
                      discount: {
                        __typename: "DiscountAutomaticApp",
                        title: "Tier Loyalty Rewards",
                        status: "ACTIVE",
                        appDiscountType: { functionId: "gid://shopify/ShopifyFunction/foreign-loyalty-fn" },
                      },
                    },
                    // Our app's actual tier discount node (position 2)
                    {
                      id: "gid://shopify/DiscountAutomaticNode/our-app-disc",
                      discount: {
                        __typename: "DiscountAutomaticApp",
                        title: "Merchant Custom Title",
                        status: "ACTIVE",
                        appDiscountType: { functionId: "gid://shopify/ShopifyFunction/our-disc-fn" },
                      },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/our-disc-fn", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          capturedMetafields = options?.variables?.metafields || [];
          return {
            json: async () => ({
              data: {
                metafieldsSet: {
                  metafields: [{ id: "gid://shopify/Metafield/ok" }],
                  userErrors: [],
                },
              },
            }),
          };
        }
        return { json: async () => ({ data: null }) };
      },
    };

    const pubResult = await publishDiscountSnapshot(testShop, mockClient);
    expect(pubResult.success).toBe(true);
    expect(capturedMetafields).toHaveLength(1);
    // Must strictly bind to our app's discount, ignoring foreign-disc-1 and foreign-disc-2
    expect(capturedMetafields[0].ownerId).toBe("gid://shopify/DiscountAutomaticNode/our-app-disc");

    // Verify binding was persisted in database
    const binding = await prisma.shopFunctionBinding.findUnique({ where: { shop: testShop } });
    expect(binding).toBeDefined();
    expect(binding?.discountOwnerId).toBe("gid://shopify/DiscountAutomaticNode/our-app-disc");
    expect(binding?.discountFunctionId).toBe("gid://shopify/ShopifyFunction/our-disc-fn");
  });

  it("caches and reuses verified ShopFunctionBinding on subsequent publishes without re-creation", async () => {
    await saveRule(testShop, {
      title: "Binding Cache Test",
      status: "active",
      targetType: "product",
      targetId: "gid://shopify/Product/100",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: [{ minQuantity: 12, percentage: 5 }],
    });

    // Pre-seed verified binding in SQLite
    await prisma.shopFunctionBinding.create({
      data: {
        shop: testShop,
        validationOwnerId: "gid://shopify/Validation/cached-val",
        validationFunctionId: "gid://shopify/ShopifyFunction/our-val-fn",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/cached-disc",
        discountFunctionId: "gid://shopify/ShopifyFunction/our-disc-fn",
      },
    });

    let capturedMetafields: any[] = [];
    let validationLookups = 0;
    const mockClient = {
      graphql: async (query: string, options?: any) => {
        if (query.includes("validations")) {
          validationLookups += 1;
          return {
            json: async () => ({
              data: {
                validations: {
                  nodes: [
                    {
                      id: "gid://shopify/Validation/cached-val",
                      title: "Wholesale Cart Rules Validation",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/our-val-fn" },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/our-val-fn", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                    { id: "gid://shopify/ShopifyFunction/our-disc-fn", title: "tier-discount", apiType: "product_discounts" },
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
                      id: "gid://shopify/DiscountAutomaticNode/cached-disc",
                      discount: {
                        __typename: "DiscountAutomaticApp",
                        title: "Wholesale Quantity Tier Discount",
                        status: "ACTIVE",
                        appDiscountType: { functionId: "gid://shopify/ShopifyFunction/our-disc-fn" },
                      },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/our-val-fn", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                    { id: "gid://shopify/ShopifyFunction/our-disc-fn", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          capturedMetafields = options?.variables?.metafields || [];
          return {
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
        return { json: async () => ({ data: null }) };
      },
    };

    const result = await publishAllSnapshots(testShop, mockClient);
    expect(result.success).toBe(true);
    expect(validationLookups).toBe(0);
    expect(capturedMetafields).toHaveLength(2);
    expect(capturedMetafields[0].ownerId).toBe("gid://shopify/Validation/cached-val");
    expect(capturedMetafields[1].ownerId).toBe("gid://shopify/DiscountAutomaticNode/cached-disc");
  });

  it("creates Validation with enable: true and Discount with discountClasses: [PRODUCT] when no owners exist", async () => {
    const testShop = "test-unprovisioned-shop.myshopify.com";
    await prisma.shopFunctionBinding.deleteMany({ where: { shop: testShop } });
    await prisma.wholesaleRule.deleteMany({ where: { shop: testShop } });

    let validationCreateVars: any = null;
    let discountCreateVars: any = null;

    const mockClient = {
      graphql: async (query: string, options?: any) => {
        if (query.includes("validations")) {
          return {
            json: async () => ({
              data: {
                validations: { nodes: [] },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/val-unprov", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                    { id: "gid://shopify/ShopifyFunction/disc-unprov", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("validationCreate")) {
          validationCreateVars = options?.variables?.validation;
          return {
            json: async () => ({
              data: {
                validationCreate: {
                  validation: { id: "gid://shopify/Validation/newly-created", enabled: true },
                  userErrors: [],
                },
              },
            }),
          };
        }
        if (query.includes("discountNodes")) {
          return {
            json: async () => ({
              data: {
                discountNodes: { nodes: [] },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/val-unprov", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                    { id: "gid://shopify/ShopifyFunction/disc-unprov", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("discountAutomaticAppCreate")) {
          discountCreateVars = options?.variables?.automaticAppDiscount;
          return {
            json: async () => ({
              data: {
                discountAutomaticAppCreate: {
                  automaticAppDiscount: { discountId: "gid://shopify/DiscountAutomaticNode/newly-created", title: "Wholesale Quantity Tier Discount" },
                  userErrors: [],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          return {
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
        return { json: async () => ({ data: null }) };
      },
    };

    const result = await publishAllSnapshots(testShop, mockClient);
    expect(result.success).toBe(true);

    // Verify validationCreate uses correct Shopify Admin API field 'enable' and not 'enabled'
    expect(validationCreateVars).toBeDefined();
    expect(validationCreateVars.enable).toBe(true);
    expect(validationCreateVars.enabled).toBeUndefined();
    expect(validationCreateVars.functionId).toBe("gid://shopify/ShopifyFunction/val-unprov");

    // Verify discountAutomaticAppCreate specifies discountClasses: ["PRODUCT"] and combinesWith
    expect(discountCreateVars).toBeDefined();
    expect(discountCreateVars.discountClasses).toEqual(["PRODUCT"]);
    expect(discountCreateVars.combinesWith).toEqual({
      orderDiscounts: true,
      productDiscounts: true,
      shippingDiscounts: true,
    });
    expect(discountCreateVars.functionId).toBe("gid://shopify/ShopifyFunction/disc-unprov");


    expect(validationCreateVars.title).toBe("Withly Cart Rules Validation");
    expect(discountCreateVars.title).toBe("Withly Cart Rules Volume Discounts");
    await prisma.shopFunctionBinding.deleteMany({ where: { shop: testShop } });
  });

  it("updateFunctionOwnerTitles updates existing Validation and Discount resource titles", async () => {
    let validationUpdateCalled = false;
    let discountUpdateCalled = false;

    const mockClient = {
      graphql: async (query: string, options?: any) => {
        if (query.includes("validations")) {
          return {
            json: async () => ({
              data: {
                validations: {
                  nodes: [
                    {
                      id: "gid://shopify/Validation/val-exist",
                      title: "Old Validation Title",
                      enabled: true,
                      blockOnFailure: false,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/val-1" },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/val-1", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("validationUpdate")) {
          validationUpdateCalled = true;
          expect(options?.variables?.id).toBe("gid://shopify/Validation/val-exist");
          expect(options?.variables?.validation?.title).toBe("Withly Cart Rules Validation");
          expect(options?.variables?.validation?.enable).toBe(true);
          expect(options?.variables?.validation?.blockOnFailure).toBe(false);
          return {
            json: async () => ({
              data: {
                validationUpdate: {
                  validation: { id: "gid://shopify/Validation/val-exist", title: "Withly Cart Rules Validation" },
                  userErrors: [],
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
                      id: "gid://shopify/DiscountAutomaticNode/disc-exist",
                      discount: {
                        __typename: "DiscountAutomaticApp",
                        title: "Old Discount Title",
                        status: "ACTIVE",
                        startsAt: "2026-01-01T00:00:00Z",
                        endsAt: null,
                        appliesOnOneTimePurchase: true,
                        appliesOnSubscription: false,
                        recurringCycleLimit: 0,
                        combinesWith: {
                          orderDiscounts: true,
                          productDiscounts: true,
                          shippingDiscounts: true,
                        },
                        appDiscountType: { functionId: "gid://shopify/ShopifyFunction/disc-1" },
                      },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/disc-1", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("discountAutomaticAppUpdate")) {
          discountUpdateCalled = true;
          expect(options?.variables?.id).toBe("gid://shopify/DiscountAutomaticNode/disc-exist");
          expect(options?.variables?.automaticAppDiscount?.title).toBe("Withly Cart Rules Volume Discounts");
          expect(options?.variables?.automaticAppDiscount?.startsAt).toBe("2026-01-01T00:00:00Z");
          expect(options?.variables?.automaticAppDiscount?.endsAt).toBeNull();
          expect(options?.variables?.automaticAppDiscount?.appliesOnOneTimePurchase).toBe(true);
          expect(options?.variables?.automaticAppDiscount?.appliesOnSubscription).toBe(false);
          expect(options?.variables?.automaticAppDiscount?.recurringCycleLimit).toBe(0);
          expect(options?.variables?.automaticAppDiscount?.combinesWith).toEqual({
            orderDiscounts: true,
            productDiscounts: true,
            shippingDiscounts: true,
          });
          return {
            json: async () => ({
              data: {
                discountAutomaticAppUpdate: {
                  automaticAppDiscount: { discountId: "gid://shopify/DiscountAutomaticNode/disc-exist", title: "Withly Cart Rules Volume Discounts" },
                  userErrors: [],
                },
              },
            }),
          };
        }
        return { json: async () => ({ data: null }) };
      },
    };

    const updateResult = await updateFunctionOwnerTitles(testShop, mockClient);
    expect(updateResult.success).toBe(true);
    expect(validationUpdateCalled).toBe(true);
    expect(discountUpdateCalled).toBe(true);
  });

  describe("Optimistic Concurrency Control (OCC) and atomic CAS rollback", () => {
    it("rejects update when expectedUpdatedAt does not match current record version", async () => {
      const initial = await saveRule(testShop, {
        title: "Initial Title",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      });
      expect(initial.success).toBe(true);
      if (!initial.success) throw new Error("Expected initial success");
      const rule = initial.rule;

      const staleTimestamp = new Date("2020-01-01T00:00:00.000Z");
      const update = await updateRule(
        testShop,
        rule.id,
        { title: "Stale Attempt" },
        { expectedUpdatedAt: staleTimestamp },
      );

      expect(update.success).toBe(false);
      if (update.success) throw new Error("Expected update failure");
      expect(update.errors[0].code).toBe(RuleErrorCode.CONCURRENT_MODIFICATION);

      // DB retains initial title
      const fetched = await getRule(testShop, rule.id);
      expect(fetched?.title).toBe("Initial Title");
    });

    it("allows uncontested rollback guarded by version timestamp after write A", async () => {
      const initial = await saveRule(testShop, {
        title: "Original State",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      });
      if (!initial.success) throw new Error("Expected initial success");
      const originalRule = initial.rule;

      // Request A writes new state
      const writeA = await updateRule(testShop, originalRule.id, {
        title: "Write A State",
        moq: 24,
      });
      expect(writeA.success).toBe(true);
      if (!writeA.success) throw new Error("Expected writeA success");
      const ruleAfterA = writeA.rule;

      // Write A publish fails with NO concurrent write B: rollback guarded by ruleAfterA.updatedAt succeeds
      const rollback = await updateRule(
        testShop,
        originalRule.id,
        originalRule,
        { expectedUpdatedAt: ruleAfterA.updatedAt },
      );
      expect(rollback.success).toBe(true);

      const finalRecord = await getRule(testShop, originalRule.id);
      expect(finalRecord?.title).toBe("Original State");
      expect(finalRecord?.moq).toBe(12);
    });

    it("blocks contested rollback from overwriting concurrent Write B", async () => {
      const initial = await saveRule(testShop, {
        title: "Original State",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      });
      if (!initial.success) throw new Error("Expected initial success");
      const originalRule = initial.rule;

      // Request A writes state
      const writeA = await updateRule(testShop, originalRule.id, {
        title: "Write A Pending Publish",
      });
      expect(writeA.success).toBe(true);
      if (!writeA.success) throw new Error("Expected writeA success");
      const ruleAfterA = writeA.rule;

      // Intervening Request B modifies the rule while A is in-flight
      const writeB = await updateRule(testShop, originalRule.id, {
        title: "Write B Acknowledged Newer",
        moq: 48,
      });
      expect(writeB.success).toBe(true);

      // Request A's publish fails and attempts compensation rollback guarded by ruleAfterA.updatedAt
      const rollbackA = await updateRule(
        testShop,
        originalRule.id,
        originalRule,
        { expectedUpdatedAt: ruleAfterA.updatedAt },
      );

      // Rollback A must be blocked to prevent overwriting Write B
      expect(rollbackA.success).toBe(false);
      if (rollbackA.success) throw new Error("Expected rollbackA failure");
      expect(rollbackA.errors[0].code).toBe(RuleErrorCode.CONCURRENT_MODIFICATION);

      // DB must strictly retain Write B's state
      const current = await getRule(testShop, originalRule.id);
      expect(current?.title).toBe("Write B Acknowledged Newer");
      expect(current?.moq).toBe(48);
    });

    it("blocks rollback when Write A and Write B execute in the exact same millisecond (frozen clock)", async () => {
      vi.useFakeTimers();
      try {
        const frozenTime = new Date("2026-10-08T12:00:00.000Z");
        vi.setSystemTime(frozenTime);

        const initial = await saveRule(testShop, {
          title: "Initial Rule",
          status: "draft",
          targetType: "product",
          targetId: "gid://shopify/Product/100",
          moq: 12,
          casePackMultiple: 6,
        });
        if (!initial.success) throw new Error("Expected initial success");
        const originalRule = initial.rule;

        // Write A runs at frozen time
        const writeA = await updateRule(testShop, originalRule.id, {
          title: "Write A at 12:00:00.000",
        });
        expect(writeA.success).toBe(true);
        if (!writeA.success) throw new Error("Expected writeA success");
        const ruleAfterA = writeA.rule;

        // Clock remains strictly frozen at 12:00:00.000: Write B runs in the exact same millisecond
        const writeB = await updateRule(testShop, originalRule.id, {
          title: "Write B in Same Millisecond",
          moq: 36,
        });
        expect(writeB.success).toBe(true);
        if (!writeB.success) throw new Error("Expected writeB success");
        const ruleAfterB = writeB.rule;

        // Monotonic timestamp guarantees ruleAfterB.updatedAt is strictly greater than ruleAfterA.updatedAt
        expect(new Date(ruleAfterB.updatedAt ?? "").getTime()).toBeGreaterThan(
          new Date(ruleAfterA.updatedAt ?? "").getTime()
        );

        // Rollback guarded by ruleAfterA.updatedAt must be blocked
        const rollbackA = await updateRule(
          testShop,
          originalRule.id,
          originalRule,
          { expectedUpdatedAt: ruleAfterA.updatedAt },
        );
        expect(rollbackA.success).toBe(false);
        if (rollbackA.success) throw new Error("Expected rollbackA failure");
        expect(rollbackA.errors[0].code).toBe(RuleErrorCode.CONCURRENT_MODIFICATION);

        // Write B remains strictly intact
        const finalRule = await getRule(testShop, originalRule.id);
        expect(finalRule?.title).toBe("Write B in Same Millisecond");
        expect(finalRule?.moq).toBe(36);
      } finally {
        vi.useRealTimers();
      }
    });

    it("rejects concurrent write when two requests read the same initial record version concurrently (barrier test)", async () => {
      const initial = await saveRule(testShop, {
        title: "Barrier Base Rule",
        status: "draft",
        targetType: "product",
        targetId: "gid://shopify/Product/100",
        moq: 12,
        casePackMultiple: 6,
      });
      if (!initial.success) throw new Error("Expected initial success");
      const rule = initial.rule;

      const initialTimestamp = rule.updatedAt;

      const [resA, resB] = await Promise.all([
        updateRule(
          testShop,
          rule.id,
          { title: "Updated by Concurrent Request A" },
          { expectedUpdatedAt: initialTimestamp },
        ),
        updateRule(
          testShop,
          rule.id,
          { title: "Updated by Concurrent Request B" },
          { expectedUpdatedAt: initialTimestamp },
        ),
      ]);

      const successCount = (resA.success ? 1 : 0) + (resB.success ? 1 : 0);
      const conflictCount =
        (!resA.success && resA.errors[0].code === RuleErrorCode.CONCURRENT_MODIFICATION ? 1 : 0) +
        (!resB.success && resB.errors[0].code === RuleErrorCode.CONCURRENT_MODIFICATION ? 1 : 0);

      expect(successCount).toBe(1);
      expect(conflictCount).toBe(1);
    });
  });
});
