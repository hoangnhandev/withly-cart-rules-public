import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { OnboardingData } from "../../app/domain/onboarding-service.server";
import type { WholesaleRule } from "../../app/domain/types";

const loaderState = vi.hoisted(() => ({
  data: {} as {
    rulesCount: number;
    activeCount: number;
    draftCount: number;
    disabledCount: number;
    attentionRules: WholesaleRule[];
    syncState: null;
    onboarding: OnboardingData;
  },
}));

vi.mock("react-router", () => ({
  useLoaderData: () => loaderState.data,
  useFetcher: () => ({
    state: "idle",
    data: undefined,
    Form: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement("form", props, children),
    submit: () => {},
    load: () => {},
  }),
  useRouteError: () => null,
}));

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({ toast: { show: () => {} } }),
}));

vi.mock("../../app/shopify.server", () => ({
  authenticate: { admin: vi.fn() },
}));

import HomePage from "../../app/routes/app._index";

function rule(tiers: Array<{ minQuantity: number; percentage: number }>, status: WholesaleRule["status"]): WholesaleRule {
  return {
    id: `rule-${status}-${tiers.length}`,
    title: `${status} rule`,
    status,
    targetType: "product",
    targetId: "gid://shopify/Product/1",
    moq: 1,
    casePackMultiple: 1,
    discountTiers: tiers,
  };
}

function onboarding(selectedRule: WholesaleRule | null): OnboardingData {
  return {
    shop: "test.myshopify.com",
    guideDismissed: true,
    selectedRule,
    targetDisplay: null,
    targetUnavailable: false,
    syncState: null,
    state: {
      rule: selectedRule,
      step1Completed: selectedRule !== null,
      step2Completed: false,
      step3Completed: false,
      testCases: [],
      configFingerprint: null,
      confirmedFingerprint: null,
      confirmedAt: null,
      isStaleConfirmation: false,
    },
  };
}

describe("dashboard count labels", () => {
  it("uses the singular for one tier and one active rule", () => {
    const tier = [{ minQuantity: 1, percentage: 5 }];
    loaderState.data = {
      rulesCount: 2,
      activeCount: 1,
      draftCount: 1,
      disabledCount: 0,
      attentionRules: [rule(tier, "draft")],
      syncState: null,
      onboarding: onboarding(rule(tier, "active")),
    };

    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain("• 1 tier");
    expect(html).toContain("1 tier (up to 5% off)");
    expect(html).toContain("1</strong> active rule configured");
    expect(html).toContain("1 draft, 0 disabled rules, 2 total");
    expect(html).not.toContain("tier(s)");
    expect(html).not.toContain("rule(s)");
    expect(html).not.toMatch(/1 tiers/);
    expect(html).not.toContain("active rules configured");
  });

  it("uses the plural for several tiers and several active rules", () => {
    const tiers = [
      { minQuantity: 2, percentage: 5 },
      { minQuantity: 4, percentage: 10 },
    ];
    loaderState.data = {
      rulesCount: 3,
      activeCount: 2,
      draftCount: 1,
      disabledCount: 0,
      attentionRules: [rule(tiers, "draft")],
      syncState: null,
      onboarding: onboarding(rule(tiers, "active")),
    };

    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain("• 2 tiers");
    expect(html).toContain("2 tiers (up to 10% off)");
    expect(html).toContain("2</strong> active rules configured");
    expect(html).toContain("1 draft, 0 disabled rules, 3 total");
    expect(html).not.toContain("tier(s)");
    expect(html).not.toContain("rule(s)");
  });

  it("pluralizes draft and disabled counts in Checkout Health", () => {
    loaderState.data = {
      rulesCount: 4,
      activeCount: 0,
      draftCount: 2,
      disabledCount: 2,
      attentionRules: [rule([], "draft"), rule([], "disabled")],
      syncState: null,
      onboarding: onboarding(null),
    };

    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain("No active rules configured");
    expect(html).toContain("2 drafts, 2 disabled rules");
    expect(html).not.toContain("2 draft,");
    expect(html).not.toContain("disableds");
  });
});
