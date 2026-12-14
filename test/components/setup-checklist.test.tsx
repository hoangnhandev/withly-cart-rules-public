import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SetupChecklist, formatCartQuantityLabel, getChecklistStep2Diagnosis } from "../../app/components/SetupChecklist";
import { generateRuleTestCases } from "../../app/domain/onboarding";
import type { OnboardingData } from "../../app/domain/onboarding-service.server";
import type { WholesaleRule } from "../../app/domain/types";
import type { CheckoutSyncState } from "../../app/domain/rule-service.server";
import type { FetcherWithComponents } from "react-router";

const createMockFetcher = (): FetcherWithComponents<unknown> => {
  return {
    state: "idle",
    data: undefined,
    Form: (({ children, ...props }: React.FormHTMLAttributes<HTMLFormElement>) => (
      <form {...props}>{children}</form>
    )) as unknown as FetcherWithComponents<unknown>["Form"],
    submit: () => {},
    load: () => {},
  } as unknown as FetcherWithComponents<unknown>;
};

const baseActiveRule: WholesaleRule = {
  id: "rule-1",
  title: "Test Wholesale Rule",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/123",
  moq: 12,
  casePackMultiple: 6,
  discountTiers: [{ minQuantity: 12, percentage: 5 }],
};

const createMockOnboardingData = (overrides?: Partial<OnboardingData>): OnboardingData => {
  return {
    shop: "test.myshopify.com",
    guideDismissed: false,
    selectedRule: null,
    targetDisplay: null,
    targetUnavailable: false,
    syncState: null,
    state: {
      rule: null,
      step1Completed: false,
      step2Completed: false,
      step3Completed: false,
      testCases: [],
      configFingerprint: null,
      confirmedFingerprint: null,
      confirmedAt: null,
      isStaleConfirmation: false,
    },
    ...overrides,
  };
};

describe("formatCartQuantityLabel", () => {
  it("pluralizes a single unit and keeps the plural for every other count", () => {
    expect(formatCartQuantityLabel(1)).toBe("1 unit");
    expect(formatCartQuantityLabel(2)).toBe("2 units");
    expect(formatCartQuantityLabel(0)).toBe("0 units");
  });
});

describe("SetupChecklist Step 2 Diagnosis & Rendering", () => {
  describe("getChecklistStep2Diagnosis unit logic", () => {
    it("handles clean zero-rule state without claiming rule is Draft or offering actions", () => {
      const diag = getChecklistStep2Diagnosis(null, null, false, false);
      expect(diag.summary).toContain("Complete Step 1");
      expect(diag.summary).not.toContain("Draft");
      expect(diag.actionKind).toBe("none");
      expect(diag.badgeText).toBeUndefined();
    });

    it("handles draft rule with accurate Draft message and activate action, no sync", () => {
      const draftRule: WholesaleRule = { ...baseActiveRule, status: "draft" };
      const diag = getChecklistStep2Diagnosis(draftRule, null, true, false);
      expect(diag.summary).toContain("currently Draft");
      expect(diag.actionKind).toBe("activate");
      expect(diag.actionText).toBe("Activate rule in editor");
      expect(diag.badgeText).toBe("Action Required");
    });

    it("handles disabled rule with Disabled message and enable action, never claiming Draft", () => {
      const disabledRule: WholesaleRule = { ...baseActiveRule, status: "disabled" };
      const diag = getChecklistStep2Diagnosis(disabledRule, null, true, false);
      expect(diag.summary).toContain("currently Disabled");
      expect(diag.summary).not.toContain("Draft");
      expect(diag.actionKind).toBe("enable");
      expect(diag.actionText).toBe("Enable rule in editor");
    });

    it("diagnoses checkout-settings disabled validation owner without offering sync", () => {
      const syncState: CheckoutSyncState = {
        observedAt: new Date().toISOString(),
        validationOwner: { kind: "matched", enabled: false },
        discountOwner: { kind: "matched", enabled: true },
      };
      const diag = getChecklistStep2Diagnosis(baseActiveRule, syncState, true, false);
      expect(diag.summary).toContain("disabled in Shopify Settings");
      expect(diag.actionKind).toBe("settings-validation");
      expect(diag.guidance).toContain("Checkout rules");
    });

    it("diagnoses shopify-discounts disabled discount owner when rule has tiers without offering sync", () => {
      const syncState: CheckoutSyncState = {
        observedAt: new Date().toISOString(),
        validationOwner: { kind: "matched", enabled: true },
        discountOwner: { kind: "matched", enabled: false },
      };
      const diag = getChecklistStep2Diagnosis(baseActiveRule, syncState, true, false);
      expect(diag.summary).toContain("disabled in Shopify Admin");
      expect(diag.actionKind).toBe("settings-discount");
      expect(diag.guidance).toContain("Discounts");
    });

    it("diagnoses mismatch and missing configurations as requiring synchronization", () => {
      const syncStateMismatch: CheckoutSyncState = {
        observedAt: new Date().toISOString(),
        validationOwner: { kind: "mismatch" },
        discountOwner: { kind: "matched", enabled: true },
      };
      const diag = getChecklistStep2Diagnosis(baseActiveRule, syncStateMismatch, true, false);
      expect(diag.summary).toContain("synchronization");
      expect(diag.actionKind).toBe("sync");
      expect(diag.actionText).toBe("Sync checkout rules");
    });

    it("diagnoses unknown/null syncState as unable to verify without offering sync", () => {
      const syncStateUnknown: CheckoutSyncState = {
        observedAt: new Date().toISOString(),
        validationOwner: { kind: "unknown" },
        discountOwner: { kind: "unknown" },
      };
      const diag1 = getChecklistStep2Diagnosis(baseActiveRule, syncStateUnknown, true, false);
      expect(diag1.summary).toContain("Unable to verify");
      expect(diag1.actionKind).toBe("none");

      const diag2 = getChecklistStep2Diagnosis(baseActiveRule, null, true, false);
      expect(diag2.summary).toContain("Unable to verify");
      expect(diag2.actionKind).toBe("none");
    });

    it("diagnoses step2Completed as live active at checkout", () => {
      const diag = getChecklistStep2Diagnosis(baseActiveRule, null, true, true);
      expect(diag.summary).toContain("live at checkout");
      expect(diag.badgeText).toBe("Active");
      expect(diag.badgeTone).toBe("success");
      expect(diag.actionKind).toBe("none");
    });
  });

  describe("SetupChecklist component rendering", () => {
    it.each([false, true])("collapses completed setup without calling it paused (dismissed=%s)", (guideDismissed) => {
      const onboarding = createMockOnboardingData({
        guideDismissed,
        selectedRule: baseActiveRule,
        state: {
          ...createMockOnboardingData().state,
          rule: baseActiveRule,
          step1Completed: true,
          step2Completed: true,
          step3Completed: true,
          configFingerprint: "verified-config",
          confirmedFingerprint: "verified-config",
          confirmedAt: "2026-10-11T10:00:00Z",
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />
      );
      expect(html).toContain("Setup completed");
      expect(html).toContain("Review checklist");
      expect(html).not.toContain("Getting Started with Withly Cart Rules");
      expect(html).not.toContain("Paused");
    });

    it("keeps stale confirmation visible rather than claiming completed setup", () => {
      const onboarding = createMockOnboardingData({
        selectedRule: baseActiveRule,
        state: {
          ...createMockOnboardingData().state,
          rule: baseActiveRule,
          step1Completed: true,
          step2Completed: true,
          configFingerprint: "changed-config",
          confirmedFingerprint: "previous-config",
          isStaleConfirmation: true,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />
      );
      expect(html).toContain("Rule modified");
      expect(html).not.toContain("Setup completed");
    });

    it("renders zero-rule state without saying Draft", () => {
      const onboarding = createMockOnboardingData();
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />
      );
      expect(html).not.toContain("Your rule is currently Draft");
      expect(html).toContain("Complete Step 1 to create a rule");
      expect(html).not.toContain("Sync checkout rules");
      expect(html).not.toContain("Activate rule in editor");
    });

    it("renders disabled rule state with enable button and without Draft copy", () => {
      const disabledRule: WholesaleRule = { ...baseActiveRule, status: "disabled" };
      const onboarding = createMockOnboardingData({
        selectedRule: disabledRule,
        state: {
          rule: disabledRule,
          step1Completed: true,
          step2Completed: false,
          step3Completed: false,
          testCases: [],
          configFingerprint: "fp",
          confirmedFingerprint: null,
          confirmedAt: null,
          isStaleConfirmation: false,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />
      );
      expect(html).toContain("Your rule is currently Disabled");
      expect(html).not.toContain("Your rule is currently Draft");
      expect(html).toContain("Enable rule in editor");
      expect(html).not.toContain("Sync checkout rules");
    });

    it("renders owner-disabled state with guidance and no sync button", () => {
      const syncState: CheckoutSyncState = {
        observedAt: new Date().toISOString(),
        validationOwner: { kind: "matched", enabled: false },
        discountOwner: { kind: "matched", enabled: true },
      };
      const onboarding = createMockOnboardingData({
        selectedRule: baseActiveRule,
        syncState,
        state: {
          rule: baseActiveRule,
          step1Completed: true,
          step2Completed: false,
          step3Completed: false,
          testCases: [],
          configFingerprint: "fp",
          confirmedFingerprint: null,
          confirmedAt: null,
          isStaleConfirmation: false,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />
      );
      expect(html).toContain("disabled in Shopify Settings");
      expect(html).toContain("Settings &gt; Checkout");
      expect(html).not.toContain("Sync checkout rules");
    });

    it("describes every discount tier in step 3, not only the first", () => {
      const rule: WholesaleRule = {
        ...baseActiveRule,
        moq: 4,
        casePackMultiple: 2,
        discountTiers: [
          { minQuantity: 6, percentage: 15 },
          { minQuantity: 4, percentage: 10 },
        ],
      };
      const onboarding = createMockOnboardingData({
        selectedRule: rule,
        state: {
          rule,
          step1Completed: true,
          step2Completed: true,
          step3Completed: false,
          testCases: generateRuleTestCases(rule),
          configFingerprint: "fp",
          confirmedFingerprint: null,
          confirmedAt: null,
          isStaleConfirmation: false,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />,
      );
      expect(html).toContain("Add <strong>4 units</strong>");
      expect(html).toContain("these volume discounts");
      expect(html).toContain("4+ units: 10% off, 6+ units: 15% off");
      expect(html).not.toContain("applies a 10% discount");
    });

    it("uses singular discount wording when the selected rule has one tier", () => {
      const rule: WholesaleRule = {
        ...baseActiveRule,
        moq: 1,
        casePackMultiple: 1,
        discountTiers: [{ minQuantity: 1, percentage: 10 }],
      };
      const onboarding = createMockOnboardingData({
        selectedRule: rule,
        state: {
          rule,
          step1Completed: true,
          step2Completed: true,
          step3Completed: false,
          testCases: generateRuleTestCases(rule),
          configFingerprint: "fp",
          confirmedFingerprint: null,
          confirmedAt: null,
          isStaleConfirmation: false,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />,
      );
      expect(html).toContain("Add <strong>1 unit</strong>");
      expect(html).toContain("this volume discount");
      expect(html).toContain("1+ unit: 10% off");
      expect(html).not.toContain("1 units");
      expect(html).not.toContain("these volume discounts");
    });

    it("pluralizes the checkout test headline for one unit and for many", () => {
      const onboarding = createMockOnboardingData({
        selectedRule: baseActiveRule,
        state: {
          rule: baseActiveRule,
          step1Completed: true,
          step2Completed: true,
          step3Completed: false,
          testCases: [
            {
              id: "below-moq",
              title: "Test Below Minimum Order Quantity",
              quantity: 1,
              expectedResult: "Checkout blocks this quantity.",
              isNegative: true,
            },
            {
              id: "valid-moq",
              title: "Test Valid Order Quantity",
              quantity: 2,
              expectedResult: "Checkout continues.",
              isNegative: false,
            },
          ],
          configFingerprint: "fp",
          confirmedFingerprint: null,
          confirmedAt: null,
          isStaleConfirmation: false,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />,
      );
      expect(html).toContain("Add <strong>1 unit</strong>");
      expect(html).toContain("Add <strong>2 units</strong>");
      expect(html).not.toContain("1 units");
    });

    it("renders mismatch state with Sync checkout rules button", () => {
      const syncState: CheckoutSyncState = {
        observedAt: new Date().toISOString(),
        validationOwner: { kind: "mismatch" },
        discountOwner: { kind: "matched", enabled: true },
      };
      const onboarding = createMockOnboardingData({
        selectedRule: baseActiveRule,
        syncState,
        state: {
          rule: baseActiveRule,
          step1Completed: true,
          step2Completed: false,
          step3Completed: false,
          testCases: [],
          configFingerprint: "fp",
          confirmedFingerprint: null,
          confirmedAt: null,
          isStaleConfirmation: false,
        },
      });
      const html = renderToStaticMarkup(
        <SetupChecklist onboarding={onboarding} fetcher={createMockFetcher()} />
      );
      expect(html).toContain("configurations need synchronization");
      expect(html).toContain("Sync checkout rules");
    });
  });
});
