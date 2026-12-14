import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import prisma from "../../app/db.server";
import { createRule, publishAllSnapshots, shouldRollbackFailedPublish } from "../../app/domain/rule-service.server";
import { RuleErrorCode, snapshotByteLength, deriveValidationConfig, CURRENT_RULE_SCHEMA_VERSION } from "../../app/domain/rule-schema";
import type { WholesaleRule } from "../../app/domain/types";

const shops = [
  "publish-safety-overlap.myshopify.com",
  "publish-safety-hierarchy.myshopify.com",
  "publish-safety-budget.myshopify.com",
  "publish-safety-lock.myshopify.com",
  "publish-safety-readback.myshopify.com",
];

afterEach(async () => {
  await prisma.wholesaleRule.deleteMany({ where: { shop: { in: shops } } });
  await prisma.shopFunctionBinding.deleteMany({ where: { shop: { in: shops } } });
  await prisma.shopLifecycle.deleteMany({ where: { shop: { in: shops } } });
});

function productRule(targetId: string) {
  return {
    title: `Rule ${targetId}`,
    status: "active" as const,
    targetType: "product" as const,
    targetId,
    moq: 12,
    casePackMultiple: 6,
  };
}

describe("active rule races", () => {
  it("allows only one of ten concurrent creates for the same target", async () => {
    const shop = shops[0];
    const results = await Promise.all(
      Array.from({ length: 10 }, () => createRule(shop, productRule("gid://shopify/Product/4242"))),
    );
    const successes = results.filter((result) => result.success);
    expect(successes).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toHaveLength(9);
    expect(await prisma.wholesaleRule.count({ where: { shop, status: "active" } })).toBe(1);
  });

  it("allows only one of a concurrent product rule and child variant rule", async () => {
    const shop = shops[1];
    const results = await Promise.all([
      createRule(shop, productRule("gid://shopify/Product/777")),
      createRule(shop, {
        title: "Variant",
        status: "active",
        targetType: "variant",
        targetId: "gid://shopify/ProductVariant/7771",
        productId: "gid://shopify/Product/777",
        moq: 6,
        casePackMultiple: 6,
      }),
    ]);
    const failures = results.filter((result) => !result.success);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.errors[0]?.code).toBe(RuleErrorCode.ACTIVE_TARGET_OVERLAP);
    expect(await prisma.wholesaleRule.count({ where: { shop, status: "active" } })).toBe(1);
  });
});

describe("function metafield budget", () => {
  it("rejects an active rule that would push either snapshot past 10,000 bytes and leaves the database unchanged", async () => {
    const shop = shops[2];
    const rules: WholesaleRule[] = [];
    let count = 0;
    while (count < 200) {
      count += 1;
      const candidate: WholesaleRule = {
        id: randomUUID(),
        title: `Sized ${count}`,
        status: "active",
        targetType: "product",
        targetId: `gid://shopify/Product/${10n ** 18n + BigInt(count)}`,
        moq: 12,
        casePackMultiple: 6,
        discountTiers: [
          { minQuantity: 12, percentage: 5 },
          { minQuantity: 24, percentage: 10 },
        ],
      };
      rules.push(candidate);
      const bytes = snapshotByteLength(
        deriveValidationConfig({ version: CURRENT_RULE_SCHEMA_VERSION, rules }),
      );
      if (bytes > 10_000) {
        break;
      }
    }
    expect(rules.length).toBeGreaterThan(1);
    const last = rules.pop();
    if (!last) throw new Error("expected a final rule");

    await prisma.wholesaleRule.createMany({
      data: rules.map((rule) => ({
        id: rule.id,
        shop,
        title: rule.title,
        status: "active",
        targetType: "product",
        targetId: rule.targetId,
        moq: rule.moq,
        casePackMultiple: rule.casePackMultiple,
        discountTiers: JSON.stringify(rule.discountTiers),
      })),
    });
    const before = await prisma.wholesaleRule.count({ where: { shop } });

    const created = await createRule(shop, {
      title: last.title,
      status: "active",
      targetType: "product",
      targetId: last.targetId,
      moq: last.moq,
      casePackMultiple: last.casePackMultiple,
      discountTiers: last.discountTiers,
    });
    expect(created.success).toBe(false);
    if (created.success) return;
    expect(created.errors.some((error) => error.code === RuleErrorCode.SNAPSHOT_TOO_LARGE)).toBe(true);
    expect(await prisma.wholesaleRule.count({ where: { shop } })).toBe(before);

    let graphqlCalls = 0;
    const published = await publishAllSnapshots(shop, {
      graphql: async () => {
        graphqlCalls += 1;
        return { json: async () => ({ data: null }) };
      },
    });
    expect(graphqlCalls).toBe(0);
    expect(published.success).toBe(false);
    expect(published.outcome).toBe("rejected");
  });
});

describe("publish confirmation", () => {
  it("treats a missing outcome as safe to roll back and an unknown outcome as not safe", () => {
    expect(shouldRollbackFailedPublish({ success: false })).toBe(true);
    expect(shouldRollbackFailedPublish({ success: false, outcome: "rejected" })).toBe(true);
    expect(shouldRollbackFailedPublish({ success: false, outcome: "unknown" })).toBe(false);
    expect(shouldRollbackFailedPublish({ success: true, outcome: "applied" })).toBe(false);
  });

  it("keeps the shop lock until Shopify responds, then accepts a lost response that readback confirms", async () => {
    const shop = shops[3];
    await createRule(shop, productRule("gid://shopify/Product/900"));

    let releaseGraphql: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGraphql = resolve;
    });
    let reachedWrite = false;
    let writtenValidation = "";
    let writtenDiscount = "";

    const publishPromise = publishAllSnapshots(shop, {
      graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
        if (query.includes("validations")) {
          return {
            json: async () => ({
              data: {
                validations: {
                  nodes: [
                    {
                      id: "gid://shopify/Validation/lock",
                      title: "Validation",
                      enabled: true,
                      shopifyFunction: { id: "gid://shopify/ShopifyFunction/val" },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/val", title: "cart-checkout-validation", apiType: "cart_checkout_validation" },
                    { id: "gid://shopify/ShopifyFunction/disc", title: "tier-discount", apiType: "product_discounts" },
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
                      id: "gid://shopify/DiscountAutomaticNode/lock",
                      discount: {
                        __typename: "DiscountAutomaticApp",
                        status: "ACTIVE",
                        appDiscountType: { functionId: "gid://shopify/ShopifyFunction/disc" },
                      },
                    },
                  ],
                },
                shopifyFunctions: {
                  nodes: [
                    { id: "gid://shopify/ShopifyFunction/disc", title: "tier-discount", apiType: "product_discounts" },
                  ],
                },
              },
            }),
          };
        }
        if (query.includes("metafieldsSet")) {
          reachedWrite = true;
          const metafields = options?.variables?.metafields as Array<{ key: string; value: string }> | undefined;
          writtenValidation = metafields?.find((field) => field.key === "cart_validation")?.value ?? "";
          writtenDiscount = metafields?.find((field) => field.key === "discount_config")?.value ?? "";
          await gate;
          throw new Error("response lost after commit");
        }
        if (query.includes("ConfirmWholesaleMetafields")) {
          return {
            json: async () => ({
              data: {
                validationOwner: { storedValidation: { value: writtenValidation } },
                discountOwner: { storedDiscount: { value: writtenDiscount } },
              },
            }),
          };
        }
        return { json: async () => ({ data: null }) };
      },
    });

    const started = Date.now();
    while (!reachedWrite && Date.now() - started < 5000) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    expect(reachedWrite).toBe(true);

    let created = false;
    const createPromise = createRule(shop, productRule("gid://shopify/Product/901")).then((result) => {
      created = true;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(created).toBe(false);
    releaseGraphql();

    const published = await publishPromise;
    const createdResult = await createPromise;
    expect(published.success).toBe(true);
    expect(published.outcome).toBe("applied");
    expect(createdResult.success).toBe(true);
  });
});
