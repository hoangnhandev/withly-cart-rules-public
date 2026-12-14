import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useFetcher, useRouteError } from "react-router";
import { useEffect } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  listRules,
  publishAllSnapshots,
  getCheckoutSyncState,
  updateFunctionOwnerTitles,
  backfillCheckoutMirror,
  functionConfigInSync,
  type OwnerSyncState,
} from "../domain/rule-service.server";
import { safeLogger } from "../logger.server";
import {
  getShopOnboarding,
  dismissOnboardingGuide,
  resumeOnboardingGuide,
  confirmRuleTest,
} from "../domain/onboarding-service.server";
import { SetupChecklist } from "../components/SetupChecklist";
import { ContextualFooter } from "../components/ContextualFooter";
import { RuleTitleBadge } from "../components/RuleTitleBadge";
import type { WholesaleRule } from "../domain/types";
import { pluralNoun, pluralize, ruleStatusCountsLabel } from "../domain/pluralize";

export type OwnerStatusTone = "success" | "caution" | "critical" | "info";

export interface OwnerDisplayStatus {
  label: string;
  tone: OwnerStatusTone;
  guidance?: string;
}

export function getOwnerDisplayStatus(
  owner: OwnerSyncState | undefined,
  type: "validation" | "discount"
): OwnerDisplayStatus {
  if (!owner || owner.kind === "unknown") {
    return {
      label: "Could not verify",
      tone: "info",
      guidance: "Unable to check Shopify Function status. Verify your connection or try again.",
    };
  }
  if (owner.kind === "matched" && owner.enabled === true) {
    return {
      label: "Active",
      tone: "success",
    };
  }
  if (owner.kind === "matched" && owner.enabled === false) {
    return {
      label:
        type === "validation"
          ? "Disabled in Checkout Settings"
          : "Disabled in Shopify Discounts",
      tone: "caution",
      guidance:
        type === "validation"
          ? "Enable Withly Cart Rules in Shopify Settings > Checkout > Checkout rules."
          : "Activate Withly Cart Rules Volume Discounts in Shopify Admin > Discounts.",
    };
  }
  if (owner.kind === "mismatch") {
    return {
      label: "Needs Sync",
      tone: "critical",
      guidance: "Shopify Function configuration does not match current settings.",
    };
  }
  return {
    label: "Setup Needed",
    tone: "caution",
    guidance: "Function resources not found in your Shopify store.",
  };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const rules = await listRules(session.shop);
  let activeCount = 0;
  let draftCount = 0;
  let disabledCount = 0;
  const attentionRules: WholesaleRule[] = [];

  for (const rule of rules) {
    if (rule.status === "active") {
      activeCount++;
    } else if (rule.status === "draft") {
      draftCount++;
      if (attentionRules.length < 5) {
        attentionRules.push(rule);
      }
    } else if (rule.status === "disabled") {
      disabledCount++;
      if (attentionRules.length < 5) {
        attentionRules.push(rule);
      }
    }
  }

  const url = new URL(request.url);
  const explicitRuleId = url.searchParams.get("ruleId");

  const [onboarding, syncState] = await Promise.all([
    getShopOnboarding(session.shop, admin, explicitRuleId),
    getCheckoutSyncState(session.shop, admin).catch((err) => {
      safeLogger.error("Failed to query checkout sync state:", err);
      return null;
    }),
  ]);

  // Idempotent backfill of the Checkout UI mirror (one read, a write only if missing or
  // different), and only once the Function config is confirmed published for the current
  // rules: the mirror must never run ahead of the Function metafields. Until then the
  // checklist asks for "Sync checkout rules", which publishes Functions and then the mirror.
  const checkoutMirror = functionConfigInSync(syncState)
    ? await backfillCheckoutMirror(session.shop, admin).catch((err) => {
        safeLogger.warn("Checkout mirror backfill failed:", err);
        return null;
      })
    : null;

  return {
    shop: session.shop,
    rulesCount: rules.length,
    activeCount,
    draftCount,
    disabledCount,
    attentionRules,
    syncState,
    onboarding,
    checkoutMirrorWarning: checkoutMirror?.warning ?? null,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent")?.toString();

  if (intent === "dismiss-guide") {
    await dismissOnboardingGuide(session.shop);
    return { success: true, message: "Onboarding checklist paused" };
  }

  if (intent === "resume-guide") {
    await resumeOnboardingGuide(session.shop);
    return { success: true, message: "Onboarding checklist resumed" };
  }

  if (intent === "confirm-test") {
    const ruleId = formData.get("ruleId")?.toString();
    const fingerprint = formData.get("fingerprint")?.toString();

    if (!ruleId || !fingerprint) {
      return { success: false, message: "Missing rule ID or fingerprint" };
    }

    const result = await confirmRuleTest(session.shop, admin, ruleId, fingerprint);
    if (!result.success) {
      return { success: false, message: result.error };
    }

    return { success: true, message: "Storefront checkout test successfully confirmed!" };
  }

  if (intent === "sync-metafield") {
    const pubResult = await publishAllSnapshots(session.shop, admin);
    if (!pubResult.success) {
      safeLogger.warn("checkout sync failed", { outcome: pubResult.outcome, detail: pubResult.error });
      return {
        success: false,
        message:
          pubResult.outcome === "unknown"
            ? "Shopify didn't confirm the checkout update. Try Sync checkout rules again."
            : "Couldn't update checkout. Try Sync checkout rules again.",
      };
    }
    const mirrorWarning = pubResult.checkoutMirror?.warning;
    return {
      success: true,
      message: mirrorWarning
        ? `Published active rules to Cart Validation and Tier Discount Functions. ${mirrorWarning}`
        : "Successfully published active rules to Cart Validation and Tier Discount Functions",
    };
  }

  if (intent === "update-owner-titles") {
    const updateResult = await updateFunctionOwnerTitles(session.shop, admin);
    if (!updateResult.success) {
      safeLogger.warn("function owner rename failed", { detail: updateResult.error });
      return {
        success: false,
        message: "Couldn't update the checkout rule names in Shopify. Try again.",
      };
    }
    return {
      success: true,
      message: "Successfully updated Shopify Function titles to Withly Cart Rules",
    };
  }

  return { success: false, message: "Unknown action" };
};

export default function HomePage() {
  const {
    rulesCount,
    activeCount,
    draftCount,
    disabledCount,
    attentionRules,
    syncState,
    onboarding,
    checkoutMirrorWarning,
  } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  useEffect(() => {
    if (fetcher.data?.message) {
      shopify.toast.show(fetcher.data.message, {
        isError: !fetcher.data.success,
      });
    }
  }, [fetcher.data, shopify]);

  const validationStatus = getOwnerDisplayStatus(syncState?.validationOwner, "validation");
  const discountStatus = getOwnerDisplayStatus(syncState?.discountOwner, "discount");

  return (
    <s-page heading="Withly Cart Rules">
      <s-button slot="primary-action" href="/app/rules/new">
        Create rule
      </s-button>

      <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
        {checkoutMirrorWarning && (
          <s-banner tone="warning" heading="Checkout messages need a sync">
            {checkoutMirrorWarning}
          </s-banner>
        )}
        {/* Operational Overview Metrics */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
            gap: "12px",
          }}
        >
          <div
            style={{
              padding: "14px 16px",
              borderRadius: "8px",
              backgroundColor: "#ffffff",
              border: "1px solid #e1e3e5",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              Total Rules
            </div>
            <div style={{ fontSize: "22px", fontWeight: 700, color: "#202223", marginTop: "4px" }}>
              {rulesCount}
            </div>
          </div>

          <div
            style={{
              padding: "14px 16px",
              borderRadius: "8px",
              backgroundColor: "#ffffff",
              border: "1px solid #e1e3e5",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              Active Rules
            </div>
            <div style={{ fontSize: "22px", fontWeight: 700, color: "#108043", marginTop: "4px" }}>
              {activeCount}
            </div>
          </div>

          <div
            style={{
              padding: "14px 16px",
              borderRadius: "8px",
              backgroundColor: "#ffffff",
              border: "1px solid #e1e3e5",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              Draft Rules
            </div>
            <div style={{ fontSize: "22px", fontWeight: 700, color: "#202223", marginTop: "4px" }}>
              {draftCount}
            </div>
          </div>

          <div
            style={{
              padding: "14px 16px",
              borderRadius: "8px",
              backgroundColor: "#ffffff",
              border: "1px solid #e1e3e5",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              Disabled Rules
            </div>
            <div style={{ fontSize: "22px", fontWeight: 700, color: "#6d7175", marginTop: "4px" }}>
              {disabledCount}
            </div>
          </div>
        </div>

        {/* Two-Column Responsive Workspace */}
        <div style={{ display: "flex", gap: "20px", flexWrap: "wrap", alignItems: "flex-start" }}>
          {/* Main Column */}
          <div style={{ flex: "1 1 540px", minWidth: "300px", display: "flex", flexDirection: "column", gap: "16px" }}>
            <SetupChecklist onboarding={onboarding} fetcher={fetcher} />

            {/* Rules Needing Review / Attention */}
            <s-section heading="Rules Needing Review">
              {attentionRules.length === 0 ? (
                rulesCount === 0 ? (
                  <s-paragraph>
                    No rules configured yet. Create a wholesale rule to define minimum order quantities, case packs, or volume discounts.
                  </s-paragraph>
                ) : (
                  <div
                    style={{
                      padding: "12px 14px",
                      backgroundColor: "#f6fbf7",
                      borderRadius: "8px",
                      border: "1px solid #bbf7d0",
                      fontSize: "13px",
                      color: "#166534",
                    }}
                  >
                    All wholesale rules are currently <strong>Active</strong>. No drafts or disabled rules require review.
                  </div>
                )
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <s-paragraph>
                    Review non-enforced rules. Drafts require activation before checkout enforcement, and disabled rules can be re-enabled anytime.
                  </s-paragraph>

                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                      border: "1px solid #e1e3e5",
                      borderRadius: "8px",
                      padding: "8px 12px",
                      backgroundColor: "#ffffff",
                    }}
                  >
                    {attentionRules.map((rule) => (
                       <div
                        key={rule.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "8px 0",
                          borderBottom: "1px solid #f1f2f3",
                          gap: "12px",
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: "1 1 auto" }}>
                          <RuleTitleBadge title={rule.title} status={rule.status} titleSize="13px" />
                          <span style={{ fontSize: "12px", color: "#6d7175" }}>
                            MOQ {rule.moq} • Pack {rule.casePackMultiple}
                            {rule.discountTiers.length > 0 ? ` • ${pluralize(rule.discountTiers.length, "tier")}` : ""}
                          </span>
                        </div>

                        <s-button href={`/app/rules/${rule.id}`} variant="tertiary">
                          Edit
                        </s-button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ marginTop: "12px" }}>
                <s-button href="/app/rules" variant="secondary">
                  View all rules ({rulesCount})
                </s-button>
              </div>
            </s-section>
          </div>

        {/* Secondary Column: Selected Rule Overview & Checkout Health */}
        <div style={{ flex: "1 1 320px", minWidth: "280px", display: "flex", flexDirection: "column", gap: "16px" }}>
          {/* Selected Rule Summary Card */}
          <s-section heading="Selected Rule Overview">
            {onboarding.selectedRule ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px", fontSize: "13px" }}>
                <RuleTitleBadge
                  title={onboarding.selectedRule.title}
                  status={onboarding.selectedRule.status}
                />

                <div style={{ color: "#6d7175" }}>
                  <span>Target: </span>
                  {onboarding.targetDisplay?.productTitle ? (
                    <strong style={{ color: "#202223" }}>
                      {onboarding.targetDisplay.productTitle}
                      {onboarding.targetDisplay.variantTitle ? ` (${onboarding.targetDisplay.variantTitle})` : ""}
                    </strong>
                  ) : onboarding.targetUnavailable ? (
                    <s-badge tone="critical">Unavailable in catalog</s-badge>
                  ) : (
                    <span style={{ color: "#202223" }}>{onboarding.selectedRule.targetType}</span>
                  )}
                </div>

                <div style={{ display: "flex", gap: "16px", color: "#6d7175" }}>
                  <div>
                    MOQ: <strong style={{ color: "#202223" }}>{onboarding.selectedRule.moq}</strong>
                  </div>
                  <div>
                    Pack: <strong style={{ color: "#202223" }}>{onboarding.selectedRule.casePackMultiple}</strong>
                  </div>
                </div>

                <div style={{ color: "#6d7175" }}>
                  Discounts:{" "}
                  <strong style={{ color: "#202223" }}>
                    {onboarding.selectedRule.discountTiers.length > 0
                      ? `${pluralize(onboarding.selectedRule.discountTiers.length, "tier")} (up to ${Math.max(...onboarding.selectedRule.discountTiers.map((t) => t.percentage))}% off)`
                      : "No tiers configured"}
                  </strong>
                </div>

                <div style={{ marginTop: "6px" }}>
                  <s-button href={`/app/rules/${onboarding.selectedRule.id}`} variant="tertiary">
                    Edit rule
                  </s-button>
                </div>
              </div>
            ) : (
              <s-paragraph>
                No rule selected yet. Click <strong>Create rule</strong> to set up your first wholesale constraint.
              </s-paragraph>
            )}
          </s-section>

          {/* Checkout Health Card */}
          <s-section heading="Checkout Health">
            {activeCount === 0 ? (
              <s-paragraph>
                <strong>No active rules configured</strong> ({ruleStatusCountsLabel(draftCount, disabledCount)}). Rules must be Active to enforce constraints at checkout.
              </s-paragraph>
            ) : (
              <s-paragraph>
                <strong>{activeCount}</strong> active {pluralNoun(activeCount, "rule")} configured ({ruleStatusCountsLabel(draftCount, disabledCount, rulesCount)}).
              </s-paragraph>
            )}

            <div
              style={{
                marginTop: "12px",
                padding: "10px 12px",
                backgroundColor: "#f7f8f9",
                borderRadius: "8px",
                border: "1px solid #e1e3e5",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
                fontSize: "13px",
              }}
            >
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ color: "#6d7175" }}>Cart Validation:</span>
                  <s-badge tone={validationStatus.tone}>{validationStatus.label}</s-badge>
                </div>
                {validationStatus.guidance && validationStatus.tone !== "success" && (
                  <div style={{ marginTop: "4px", fontSize: "12px", color: "#6d7175" }}>
                    {validationStatus.guidance}
                  </div>
                )}
              </div>

              <div style={{ paddingTop: "8px", borderTop: "1px solid #e1e3e5" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ color: "#6d7175" }}>Volume Discounts:</span>
                  <s-badge tone={discountStatus.tone}>{discountStatus.label}</s-badge>
                </div>
                {discountStatus.guidance && discountStatus.tone !== "success" && (
                  <div style={{ marginTop: "4px", fontSize: "12px", color: "#6d7175" }}>
                    {discountStatus.guidance}
                  </div>
                )}
              </div>

              {(validationStatus.tone === "critical" || discountStatus.tone === "critical") && (
                <div style={{ marginTop: "10px", paddingTop: "8px", borderTop: "1px solid #e1e3e5" }}>
                  <fetcher.Form method="post" action="?index">
                    <input type="hidden" name="intent" value="sync-metafield" />
                    <s-button type="submit" variant="primary" disabled={fetcher.state !== "idle"}>
                      Sync checkout rules
                    </s-button>
                  </fetcher.Form>
                </div>
              )}
            </div>
          </s-section>
        </div>
        </div>
      </div>

      <ContextualFooter />
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
