import { describe, it, expect, beforeEach } from "vitest";
import db from "../../app/db.server";
import {
  getShopOnboarding,
  dismissOnboardingGuide,
  resumeOnboardingGuide,
  confirmRuleTest,
} from "../../app/domain/onboarding-service.server";
import { computeRuleConfigFingerprint } from "../../app/domain/onboarding";
import type { WholesaleRule } from "../../app/domain/types";
import type { AdminGqlClient } from "../../app/domain/rule-service.server";

describe("Onboarding Service Integration", () => {
  const shopA = "test-onboarding-a.myshopify.com";
  const shopB = "test-onboarding-b.myshopify.com";

  let currentMockRuleId = "";

  const stubAdminActive = {
    graphql: async (query: string) => {
      if (query.includes("ReadOwnerNodes")) {
        return {
          json: async () => ({
            data: {
              validationNode: {
                id: "gid://shopify/Validation/123",
                enabled: true,
                metafield: {
                  value: JSON.stringify({
                    version: 1,
                    rules: [
                      {
                        id: currentMockRuleId,
                        targetType: "product",
                        targetId: "gid://shopify/Product/123",
                        moq: 12,
                        casePackMultiple: 6,
                      },
                    ],
                  }),
                },
              },
              discountNode: {
                id: "gid://shopify/DiscountAutomaticNode/456",
                automaticDiscount: {
                  status: "ACTIVE",
                },
                metafield: {
                  value: JSON.stringify({
                    version: 1,
                    rules: [
                      {
                        id: currentMockRuleId,
                        targetType: "product",
                        targetId: "gid://shopify/Product/123",
                        moq: 12,
                        casePackMultiple: 6,
                        discountTiers: [{ minQuantity: 12, percentage: 5 }],
                      },
                    ],
                  }),
                },
              },
            },
          }),
        };
      }
      return { json: async () => ({ data: {} }) };
    },
  };

  beforeEach(async () => {
    await db.$transaction([
      db.shopOnboarding.deleteMany({ where: { shop: { in: [shopA, shopB] } } }),
      db.wholesaleRule.deleteMany({ where: { shop: { in: [shopA, shopB] } } }),
      db.shopFunctionBinding.deleteMany({ where: { shop: { in: [shopA, shopB] } } }),
    ]);
  });

  it("returns default state when no onboarding row exists", async () => {
    const data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.shop).toBe(shopA);
    expect(data.guideDismissed).toBe(false);
    expect(data.selectedRule).toBeNull();
    expect(data.state.step1Completed).toBe(false);
    expect(data.state.step2Completed).toBe(false);
    expect(data.state.step3Completed).toBe(false);
  });

  it("handles dismiss and resume guide", async () => {
    await dismissOnboardingGuide(shopA);
    let data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.guideDismissed).toBe(true);

    await resumeOnboardingGuide(shopA);
    data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.guideDismissed).toBe(false);
  });

  it("evaluates step 1, 2, and 3 with active rule and confirmation", async () => {
    // 1. Create active rule
    const ruleRow = await db.wholesaleRule.create({
      data: {
        shop: shopA,
        title: "Rule A",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: JSON.stringify([{ minQuantity: 12, percentage: 5 }]),
      },
    });

    // 2. Set function binding to match stubAdminActive
    await db.shopFunctionBinding.create({
      data: {
        shop: shopA,
        validationOwnerId: "gid://shopify/Validation/123",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/456",
      },
    });
    currentMockRuleId = ruleRow.id;
    let data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.state.step1Completed).toBe(true);
    expect(data.state.step2Completed).toBe(true);
    expect(data.state.step3Completed).toBe(false); // Not confirmed yet
    expect(data.state.configFingerprint).toBeDefined();

    const fingerprint = data.state.configFingerprint!;

    // 3. Confirm test
    const confirmResult = await confirmRuleTest(shopA, stubAdminActive, ruleRow.id, fingerprint);
    expect(confirmResult.success).toBe(true);

    data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.state.step3Completed).toBe(true);
    expect(data.state.isStaleConfirmation).toBe(false);

    // 4. Modify rule MOQ (invalidates confirmation)
    await db.wholesaleRule.update({
      where: { id: ruleRow.id },
      data: { moq: 24 },
    });

    data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.state.step3Completed).toBe(false);
    expect(data.state.isStaleConfirmation).toBe(true);
  });
  it("title-only update preserves confirmation while enforcement edit invalidates it", async () => {
    const ruleRow = await db.wholesaleRule.create({
      data: {
        shop: shopA,
        title: "Original Title",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: JSON.stringify([{ minQuantity: 12, percentage: 5 }]),
      },
    });

    await db.shopFunctionBinding.create({
      data: {
        shop: shopA,
        validationOwnerId: "gid://shopify/Validation/123",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/456",
      },
    });

    currentMockRuleId = ruleRow.id;
    let data = await getShopOnboarding(shopA, stubAdminActive);
    const fingerprint = data.state.configFingerprint!;

    // Confirm rule test
    const confirmResult = await confirmRuleTest(shopA, stubAdminActive, ruleRow.id, fingerprint);
    expect(confirmResult.success).toBe(true);

    data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.state.step3Completed).toBe(true);
    expect(data.state.isStaleConfirmation).toBe(false);

    // Title-only update: step3Completed should remain true, isStaleConfirmation false
    await db.wholesaleRule.update({
      where: { id: ruleRow.id },
      data: { title: "Updated Title Without Invariant Changes" },
    });

    data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.state.step3Completed).toBe(true);
    expect(data.state.isStaleConfirmation).toBe(false);

    // Enforcement update: casePackMultiple changes -> step3Completed false, isStaleConfirmation true
    await db.wholesaleRule.update({
      where: { id: ruleRow.id },
      data: { casePackMultiple: 12 },
    });

    data = await getShopOnboarding(shopA, stubAdminActive);
    expect(data.state.step3Completed).toBe(false);
    expect(data.state.isStaleConfirmation).toBe(true);
  });

  it("active rule without discount tiers does not require discount owner to be active", async () => {
    const ruleRow = await db.wholesaleRule.create({
      data: {
        shop: shopA,
        title: "Rule Without Tiers",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: "[]",
      },
    });

    await db.shopFunctionBinding.create({
      data: {
        shop: shopA,
        validationOwnerId: "gid://shopify/Validation/123",
        discountOwnerId: "gid://shopify/DiscountAutomaticNode/456",
      },
    });

    // Mock client where validation is active, but discount is NOT active
    const stubAdminValOnly: AdminGqlClient = {
      graphql: async (query: string) => {
        if (query.includes("ReadOwnerNodes")) {
          return {
            json: async () => ({
              data: {
                validationNode: {
                  id: "gid://shopify/Validation/123",
                  enabled: true,
                  metafield: {
                    value: JSON.stringify({
                      version: 1,
                      rules: [
                        {
                          id: currentMockRuleId,
                          targetType: "product",
                          targetId: "gid://shopify/Product/123",
                          moq: 12,
                          casePackMultiple: 6,
                        },
                      ],
                    }),
                  },
                },
                discountNode: null, // Discount not installed or disabled
              },
            }),
          };
        }
        return { json: async () => ({ data: {} }) };
      },
    };

    currentMockRuleId = ruleRow.id;
    const data = await getShopOnboarding(shopA, stubAdminValOnly);
    expect(data.state.step1Completed).toBe(true);
    expect(data.state.step2Completed).toBe(true); // Should still be true since no tiers are needed!
    expect(data.state.testCases.find((tc) => tc.id === "tier-discount")).toBeUndefined();

    const confirmResult = await confirmRuleTest(
      shopA,
      stubAdminValOnly,
      ruleRow.id,
      data.state.configFingerprint!
    );
    expect(confirmResult.success).toBe(true);
  });

  it("rejects confirmation with forged or stale fingerprint", async () => {
    const ruleRow = await db.wholesaleRule.create({
      data: {
        shop: shopA,
        title: "Rule A",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: "[]",
      },
    });

    const res = await confirmRuleTest(shopA, stubAdminActive, ruleRow.id, "invalid-fingerprint");
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error).toContain("Rule configuration changed");
    }
  });

  it("enforces tenant isolation: shop B cannot confirm shop A rule", async () => {
    const ruleRow = await db.wholesaleRule.create({
      data: {
        shop: shopA,
        title: "Rule A",
        status: "active",
        targetType: "product",
        targetId: "gid://shopify/Product/123",
        moq: 12,
        casePackMultiple: 6,
        discountTiers: "[]",
      },
    });

    const rule: WholesaleRule = {
      id: ruleRow.id,
      title: ruleRow.title,
      status: "active",
      targetType: "product",
      targetId: ruleRow.targetId,
      moq: ruleRow.moq,
      casePackMultiple: ruleRow.casePackMultiple,
      discountTiers: [],
    };
    const fingerprint = computeRuleConfigFingerprint(rule);

    const res = await confirmRuleTest(shopB, stubAdminActive, ruleRow.id, fingerprint);
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error).toContain("unauthorized");
    }
  });
});
