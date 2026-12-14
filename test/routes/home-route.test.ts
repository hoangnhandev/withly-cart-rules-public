import { describe, it, expect, vi, beforeEach } from "vitest";
import { loader, action, getOwnerDisplayStatus } from "../../app/routes/app._index";
import type { OwnerSyncState } from "../../app/domain/rule-service.server";
import db from "../../app/db.server";

const { mockShop } = vi.hoisted(() => ({
  mockShop: "test-home-route.myshopify.com",
}));

vi.mock("../../app/shopify.server", () => ({
  authenticate: {
    admin: vi.fn().mockImplementation(async () => ({
      session: { shop: mockShop },
      admin: {
        graphql: async (query: string) => {
          if (query.includes("cartCheckoutValidations")) {
            return {
              json: async () => ({
                data: {
                  cartCheckoutValidations: {
                    nodes: [
                      {
                        id: "gid://shopify/Validation/123",
                        title: "Withly Cart Rules Validation",
                        app: { id: "gid://shopify/App/1" },
                        settings: { validation: { enable: true } },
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
                      {
                        id: "gid://shopify/DiscountAutomaticNode/456",
                        discount: {
                          title: "Withly Cart Rules Volume Discounts",
                          status: "ACTIVE",
                          discountClass: "ORDER",
                          appDiscountType: {
                            functionId: "tier-discount-func-id",
                          },
                        },
                      },
                    ],
                  },
                },
              }),
            };
          }
          return { json: async () => ({ data: {} }) };
        },
      },
    })),
  },
}));

describe("app._index route loader and action", () => {
  beforeEach(async () => {
    await db.$transaction([
      db.shopOnboarding.deleteMany({ where: { shop: mockShop } }),
      db.wholesaleRule.deleteMany({ where: { shop: mockShop } }),
      db.shopFunctionBinding.deleteMany({ where: { shop: mockShop } }),
    ]);
  });

  it("loader returns onboarding data and sync state", async () => {
    const request = new Request(`https://${mockShop}/app`);
    const data = await loader({
      request,
      params: {},
      context: {},
    } as unknown as Parameters<typeof loader>[0]);

    expect(data.shop).toBe(mockShop);
    expect(data.onboarding).toBeDefined();
    expect(data.onboarding.guideDismissed).toBe(false);
    expect(data.onboarding.state.step1Completed).toBe(false);
  });
  it("loader computes truthful counts for active, draft, and disabled rules", async () => {
    await db.wholesaleRule.createMany({
      data: [
        {
          id: "rule-active-1",
          shop: mockShop,
          title: "Active Rule 1",
          status: "active",
          targetType: "product",
          targetId: "gid://shopify/Product/1",
          moq: 10,
          casePackMultiple: 5,
          discountTiers: "[]",
        },
        {
          id: "rule-draft-1",
          shop: mockShop,
          title: "Draft Rule 1",
          status: "draft",
          targetType: "product",
          targetId: "gid://shopify/Product/2",
          moq: 12,
          casePackMultiple: 6,
          discountTiers: "[]",
        },
        {
          id: "rule-draft-2",
          shop: mockShop,
          title: "Draft Rule 2",
          status: "draft",
          targetType: "product",
          targetId: "gid://shopify/Product/3",
          moq: 20,
          casePackMultiple: 10,
          discountTiers: "[]",
        },
        {
          id: "rule-disabled-1",
          shop: mockShop,
          title: "Disabled Rule 1",
          status: "disabled",
          targetType: "product",
          targetId: "gid://shopify/Product/4",
          moq: 24,
          casePackMultiple: 12,
          discountTiers: "[]",
        },
      ],
    });

    const request = new Request(`https://${mockShop}/app`);
    const data = await loader({
      request,
      params: {},
      context: {},
    } as unknown as Parameters<typeof loader>[0]);

    expect(data.rulesCount).toBe(4);
    expect(data.activeCount).toBe(1);
    expect(data.draftCount).toBe(2);
    expect(data.disabledCount).toBe(1);
  });

  it("limits the review queue to five non-active rules scoped to the authenticated shop", async () => {
    const otherShop = "test-home-other-tenant.myshopify.com";
    const makeRule = (id: string, shop: string, status: string) => ({
      id,
      shop,
      title: id,
      status,
      targetType: "product",
      targetId: "gid://shopify/Product/123",
      moq: 12,
      casePackMultiple: 6,
      discountTiers: "[]",
    });
    try {
      await db.wholesaleRule.createMany({
        data: [
          makeRule("home-queue-active", mockShop, "active"),
          ...Array.from({ length: 7 }, (_, index) =>
            makeRule(`home-queue-${index}`, mockShop, index % 2 ? "disabled" : "draft")
          ),
          makeRule("home-queue-other", otherShop, "draft"),
        ],
      });
      const data = await loader({
        request: new Request(`https://${mockShop}/app`),
        params: {},
        context: {},
      } as unknown as Parameters<typeof loader>[0]);
      expect(data.rulesCount).toBe(8);
      expect(data.draftCount + data.disabledCount).toBe(7);
      expect(data.attentionRules).toHaveLength(5);
      expect(data.attentionRules.every((rule) => rule.status !== "active")).toBe(true);
      expect(data.attentionRules.map((rule) => rule.id)).not.toContain("home-queue-other");
    } finally {
      await db.wholesaleRule.deleteMany({ where: { shop: otherShop } });
    }
  });

  it("getOwnerDisplayStatus distinguishes unknown/null from missing setup", () => {
    // 1. null / undefined syncState owner -> Could not verify (info)
    const nullStatus = getOwnerDisplayStatus(undefined, "validation");
    expect(nullStatus.label).toBe("Could not verify");
    expect(nullStatus.tone).toBe("info");
    expect(nullStatus.label).not.toBe("Setup Needed");

    // 2. kind === "unknown" -> Could not verify (info)
    const unknownOwner: OwnerSyncState = { kind: "unknown", message: "API timeout" };
    const unknownStatus = getOwnerDisplayStatus(unknownOwner, "discount");
    expect(unknownStatus.label).toBe("Could not verify");
    expect(unknownStatus.tone).toBe("info");
    expect(unknownStatus.label).not.toBe("Setup Needed");

    // 3. kind === "missing" -> Setup Needed (caution)
    const missingOwner: OwnerSyncState = { kind: "missing" };
    const missingStatus = getOwnerDisplayStatus(missingOwner, "validation");
    expect(missingStatus.label).toBe("Setup Needed");
    expect(missingStatus.tone).toBe("caution");

    // 4. kind === "matched" & enabled === false -> Disabled (caution)
    const disabledValOwner: OwnerSyncState = { kind: "matched", enabled: false };
    const disabledValStatus = getOwnerDisplayStatus(disabledValOwner, "validation");
    expect(disabledValStatus.label).toBe("Disabled in Checkout Settings");
    expect(disabledValStatus.tone).toBe("caution");

    const disabledDiscOwner: OwnerSyncState = { kind: "matched", enabled: false };
    const disabledDiscStatus = getOwnerDisplayStatus(disabledDiscOwner, "discount");
    expect(disabledDiscStatus.label).toBe("Disabled in Shopify Discounts");
    expect(disabledDiscStatus.tone).toBe("caution");

    // 5. kind === "mismatch" -> Needs Sync (critical)
    const mismatchOwner: OwnerSyncState = { kind: "mismatch" };
    const mismatchStatus = getOwnerDisplayStatus(mismatchOwner, "validation");
    expect(mismatchStatus.label).toBe("Needs Sync");
    expect(mismatchStatus.tone).toBe("critical");

    // 6. kind === "matched" & enabled === true -> Active (success)
    const activeOwner: OwnerSyncState = { kind: "matched", enabled: true };
    const activeStatus = getOwnerDisplayStatus(activeOwner, "validation");
    expect(activeStatus.label).toBe("Active");
    expect(activeStatus.tone).toBe("success");
  });


  it("action handles dismiss-guide and resume-guide intents", async () => {
    // 1. Dismiss
    const dismissFormData = new FormData();
    dismissFormData.append("intent", "dismiss-guide");
    const dismissReq = new Request(`https://${mockShop}/app`, {
      method: "POST",
      body: dismissFormData,
    });
    const dismissRes = await action({
      request: dismissReq,
      params: {},
      context: {},
    } as unknown as Parameters<typeof action>[0]);
    expect(dismissRes).toEqual({ success: true, message: "Onboarding checklist paused" });

    const row = await db.shopOnboarding.findUnique({ where: { shop: mockShop } });
    expect(row?.guideDismissed).toBe(true);

    // 2. Resume
    const resumeFormData = new FormData();
    resumeFormData.append("intent", "resume-guide");
    const resumeReq = new Request(`https://${mockShop}/app`, {
      method: "POST",
      body: resumeFormData,
    });
    const resumeRes = await action({
      request: resumeReq,
      params: {},
      context: {},
    } as unknown as Parameters<typeof action>[0]);
    expect(resumeRes).toEqual({ success: true, message: "Onboarding checklist resumed" });

    const updatedRow = await db.shopOnboarding.findUnique({ where: { shop: mockShop } });
    expect(updatedRow?.guideDismissed).toBe(false);
  });
});
