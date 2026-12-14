import { useState } from "react";
import type { OnboardingData } from "../domain/onboarding-service.server";
import type { WholesaleRule } from "../domain/types";
import type { CheckoutSyncState } from "../domain/rule-service.server";
import type { FetcherWithComponents } from "react-router";
import { pluralize } from "../domain/pluralize";

/** Dashboard quantity copy: "1 unit" or "2 units". */
export function formatCartQuantityLabel(quantity: number): string {
  return pluralize(quantity, "unit");
}

export type Step2ActionKind =
  | "none"
  | "activate"
  | "enable"
  | "sync"
  | "settings-validation"
  | "settings-discount";

export interface Step2Diagnosis {
  summary: string;
  badgeText?: string;
  badgeTone?: "success" | "caution" | "critical" | "info";
  actionKind: Step2ActionKind;
  actionText?: string;
  guidance?: string;
}

export function getChecklistStep2Diagnosis(
  selectedRule: WholesaleRule | null,
  syncState: CheckoutSyncState | null,
  step1Completed: boolean,
  step2Completed: boolean
): Step2Diagnosis {
  // Case 1: No rule configured or step 1 not completed
  if (!step1Completed || !selectedRule) {
    return {
      summary: "Complete Step 1 to create a rule before activating checkout enforcement.",
      actionKind: "none",
    };
  }

  // Case 2: Rule exists and is completed (both rule is active and Functions are verified)
  if (step2Completed) {
    return {
      summary: "Your rule is active and Shopify Function extensions are live at checkout.",
      badgeText: "Active",
      badgeTone: "success",
      actionKind: "none",
      guidance: "Functions are synced and active. Ready for storefront testing.",
    };
  }

  // Case 3: Rule is Draft
  if (selectedRule.status === "draft") {
    return {
      summary: "Your rule is currently Draft. Activate it in the rule editor to enforce it at checkout.",
      badgeText: "Action Required",
      badgeTone: "caution",
      actionKind: "activate",
      actionText: "Activate rule in editor",
    };
  }

  // Case 4: Rule is Disabled
  if (selectedRule.status === "disabled") {
    return {
      summary: "Your rule is currently Disabled. Enable it in the rule editor to enforce it at checkout.",
      badgeText: "Action Required",
      badgeTone: "caution",
      actionKind: "enable",
      actionText: "Enable rule in editor",
    };
  }

  // Case 5: Rule is Active, but step2Completed is false -> Diagnosed from syncState
  const valOwner = syncState?.validationOwner;
  const discOwner = syncState?.discountOwner;
  const hasTiers = (selectedRule.discountTiers?.length ?? 0) > 0;

  // 5a. Validation Owner is disabled in checkout settings
  if (valOwner?.kind === "matched" && valOwner?.enabled === false) {
    return {
      summary: "Cart Validation is disabled in Shopify Settings.",
      badgeText: "Action Required",
      badgeTone: "caution",
      actionKind: "settings-validation",
      guidance: "Enable Withly Cart Rules in Shopify Settings > Checkout > Checkout rules.",
    };
  }

  // 5b. Discount Owner is disabled in Shopify Discounts (when rule has discount tiers)
  if (hasTiers && discOwner?.kind === "matched" && discOwner?.enabled === false) {
    return {
      summary: "Volume Discounts is disabled in Shopify Admin.",
      badgeText: "Action Required",
      badgeTone: "caution",
      actionKind: "settings-discount",
      guidance: "Activate Withly Cart Rules Volume Discounts in Shopify Admin > Discounts.",
    };
  }

  // 5c. Mismatch or Missing -> Requires synchronization
  const needsSync =
    valOwner?.kind === "mismatch" ||
    valOwner?.kind === "missing" ||
    (hasTiers && (discOwner?.kind === "mismatch" || discOwner?.kind === "missing"));

  if (needsSync) {
    return {
      summary: "Rule is active, but Shopify Function configurations need synchronization.",
      badgeText: "Action Required",
      badgeTone: "caution",
      actionKind: "sync",
      actionText: "Sync checkout rules",
    };
  }

  // 5d. Unknown or syncState is null (cannot verify)
  return {
    summary: "Unable to verify Shopify Function status. Check your connection or refresh the page.",
    badgeText: "Action Required",
    badgeTone: "info",
    actionKind: "none",
    guidance: "Shopify Function readiness could not be verified. Please reload the page to check again.",
  };
}

interface SetupChecklistProps {
  onboarding: OnboardingData;
  fetcher: FetcherWithComponents<unknown>;
}

export function SetupChecklist({ onboarding, fetcher }: SetupChecklistProps) {
  const { guideDismissed, selectedRule, targetDisplay, targetUnavailable, state, shop, syncState } = onboarding;
  const { step1Completed, step2Completed, step3Completed, testCases, configFingerprint, isStaleConfirmation } = state;

  const completedCount = (step1Completed ? 1 : 0) + (step2Completed ? 1 : 0) + (step3Completed ? 1 : 0);
  const allCompleted = completedCount === 3;
  const isSubmitting = fetcher.state !== "idle";

  // Default open step: earliest incomplete step, or step 3 if all completed
  const defaultOpenStep = !step1Completed ? 1 : !step2Completed ? 2 : 3;
  const [openStep, setOpenStep] = useState<number | null>(defaultOpenStep);
  const [reviewExpanded, setReviewExpanded] = useState<boolean>(false);
  const step2Diag = getChecklistStep2Diagnosis(selectedRule, syncState, step1Completed, step2Completed);
  const toggleStep = (stepNumber: number) => {
    setOpenStep((prev) => (prev === stepNumber ? null : stepNumber));
  };

  if (allCompleted && !reviewExpanded) {
    return (
      <div
        style={{
          padding: "12px 16px",
          backgroundColor: "#f6fbf7",
          borderRadius: "8px",
          border: "1px solid #bbf7d0",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ color: "#108043", fontWeight: 700, fontSize: "14px" }}>✓</span>
          <span style={{ fontSize: "13px", color: "#166534" }}>
            <strong>Setup completed</strong> • Wholesale cart rules are active and verified at checkout.
          </span>
        </div>
        <s-button onClick={() => setReviewExpanded(true)} variant="tertiary">
          Review checklist
        </s-button>
      </div>
    );
  }

  if (guideDismissed) {
    return (
      <s-banner tone="info" heading="Setup Checklist Paused">
        <s-paragraph>
          The setup checklist is paused. Resume it anytime to test and verify checkout rules.
        </s-paragraph>
        <div style={{ marginTop: "10px" }}>
          <fetcher.Form method="post" action="?index">
            <input type="hidden" name="intent" value="resume-guide" />
            <s-button type="submit" disabled={isSubmitting}>
              Resume setup checklist
            </s-button>
          </fetcher.Form>
        </div>
      </s-banner>
    );
  }
  return (
    <s-section heading="Getting Started with Withly Cart Rules">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "16px",
          flexWrap: "wrap",
          gap: "8px",
        }}
      >
        <s-paragraph>
          Progress: <strong>{completedCount} of 3</strong> steps completed.
        </s-paragraph>
        {allCompleted ? (
          <s-button onClick={() => setReviewExpanded(false)} variant="tertiary">
            Hide checklist
          </s-button>
        ) : (
          <fetcher.Form method="post" action="?index">
            <input type="hidden" name="intent" value="dismiss-guide" />
            <s-button type="submit" variant="tertiary" disabled={isSubmitting}>
              Do this later
            </s-button>
          </fetcher.Form>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {/* Step 1: Create your first rule */}
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "8px",
            backgroundColor: step1Completed ? "#f6fbf7" : "#f7f8f9",
            border: `1px solid ${step1Completed ? "#bbf7d0" : "#e1e3e5"}`,
          }}
        >
          <div
            onClick={() => toggleStep(1)}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              cursor: "pointer",
              userSelect: "none",
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleStep(1);
              }
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600, fontSize: "14px" }}>
              <span>{step1Completed ? "✓" : "1."}</span>
              <span>Create your first rule</span>
              {step1Completed && <s-badge tone="success">Completed</s-badge>}
            </div>
            <span style={{ fontSize: "12px", color: "#6d7175" }}>{openStep === 1 ? "▲" : "▼"}</span>
          </div>

          <div style={{ marginTop: "6px", color: "#6d7175", fontSize: "13px" }}>
            {step1Completed ? (
              <div>
                Rule: &quot;{selectedRule?.title || "Rule"}&quot; &bull; Target:{" "}
                {targetDisplay?.productTitle ? (
                  <strong>
                    {targetDisplay.productTitle}
                    {targetDisplay.variantTitle ? ` (${targetDisplay.variantTitle})` : ""}
                  </strong>
                ) : targetUnavailable ? (
                  <s-badge tone="critical">Target product unavailable in catalog</s-badge>
                ) : (
                  selectedRule?.targetType || "product"
                )}
              </div>
            ) : (
              "Define Minimum Order Quantities (MOQ), case-pack multiples, and volume discounts."
            )}
          </div>

          {openStep === 1 && (
            <div style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid #e1e3e5" }}>
              {!step1Completed ? (
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                  <s-paragraph>
                    Click the primary <strong>Create rule</strong> button above to configure constraints.
                  </s-paragraph>
                  <s-button href="/app/rules/new" variant="tertiary">
                    Go to Rule Builder
                  </s-button>
                </div>
              ) : (
                <s-button href={selectedRule ? `/app/rules/${selectedRule.id}` : "/app/rules"} variant="tertiary">
                  View in Rule Editor
                </s-button>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Activate and verify checkout enforcement */}
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "8px",
            backgroundColor: !step1Completed ? "#fbfcfd" : step2Completed ? "#f6fbf7" : "#fffbeb",
            border: `1px solid ${!step1Completed ? "#e1e3e5" : step2Completed ? "#bbf7d0" : "#fef3c7"}`,
            opacity: !step1Completed ? 0.7 : 1,
          }}
        >
          <div
            onClick={() => step1Completed && toggleStep(2)}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              cursor: step1Completed ? "pointer" : "default",
              userSelect: "none",
            }}
            role="button"
            tabIndex={step1Completed ? 0 : -1}
            onKeyDown={(e) => {
              if (step1Completed && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                toggleStep(2);
              }
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600, fontSize: "14px" }}>
              <span>{step2Completed ? "✓" : "2."}</span>
              <span>Activate and verify checkout enforcement</span>
              {step2Diag.badgeText && (
                <s-badge tone={step2Diag.badgeTone || "caution"}>{step2Diag.badgeText}</s-badge>
              )}
            </div>
            {step1Completed && <span style={{ fontSize: "12px", color: "#6d7175" }}>{openStep === 2 ? "▲" : "▼"}</span>}
          </div>

          <div style={{ marginTop: "6px", color: "#6d7175", fontSize: "13px" }}>
            {step2Diag.summary}
          </div>

          {openStep === 2 && step1Completed && (
            <div style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid #e1e3e5" }}>
              {step2Diag.actionKind === "activate" && (
                <s-button href={`/app/rules/${selectedRule?.id}`} variant="primary">
                  Activate rule in editor
                </s-button>
              )}
              {step2Diag.actionKind === "enable" && (
                <s-button href={`/app/rules/${selectedRule?.id}`} variant="primary">
                  Enable rule in editor
                </s-button>
              )}
              {step2Diag.actionKind === "sync" && (
                <fetcher.Form method="post" action="?index">
                  <input type="hidden" name="intent" value="sync-metafield" />
                  <s-button type="submit" variant="primary" disabled={isSubmitting}>
                    Sync checkout rules
                  </s-button>
                </fetcher.Form>
              )}
              {step2Diag.guidance && (
                <s-paragraph>
                  {step2Diag.guidance}
                </s-paragraph>
              )}
            </div>
          )}
        </div>

        {/* Step 3: Test rule at storefront checkout */}
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "8px",
            backgroundColor: !step2Completed ? "#fbfcfd" : step3Completed ? "#f6fbf7" : "#ffffff",
            border: `1px solid ${!step2Completed ? "#e1e3e5" : step3Completed ? "#bbf7d0" : "#d2d5d8"}`,
            opacity: !step2Completed ? 0.7 : 1,
          }}
        >
          <div
            onClick={() => step2Completed && toggleStep(3)}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              cursor: step2Completed ? "pointer" : "default",
              userSelect: "none",
            }}
            role="button"
            tabIndex={step2Completed ? 0 : -1}
            onKeyDown={(e) => {
              if (step2Completed && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                toggleStep(3);
              }
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600, fontSize: "14px" }}>
              <span>{step3Completed ? "✓" : "3."}</span>
              <span>Test rule at storefront checkout</span>
              {step3Completed ? (
                <s-badge tone="success">Verified</s-badge>
              ) : isStaleConfirmation ? (
                <s-badge tone="caution">Rule modified • Test again</s-badge>
              ) : step2Completed ? (
                <s-badge tone="info">Ready to Test</s-badge>
              ) : null}
            </div>
            {step2Completed && <span style={{ fontSize: "12px", color: "#6d7175" }}>{openStep === 3 ? "▲" : "▼"}</span>}
          </div>

          <div style={{ marginTop: "6px", color: "#6d7175", fontSize: "13px" }}>
            {step3Completed
              ? `Successfully tested and confirmed on ${new Date(state.confirmedAt || "").toLocaleDateString()}.`
              : isStaleConfirmation
                ? "Configuration was modified after test. Please retest at checkout."
                : step2Completed
                  ? "Perform storefront test cases on your Online Store to confirm enforcement."
                  : "Available after completing Steps 1 and 2."}
          </div>

          {openStep === 3 && step2Completed && (
            <div style={{ marginTop: "12px", paddingTop: "12px", borderTop: "1px solid #e1e3e5" }}>
              {!targetUnavailable && (
                <div style={{ marginBottom: "12px" }}>
                  <s-button onClick={() => window.open(`https://${shop || ""}`, "_blank")} variant="secondary">
                    Open Online Store
                  </s-button>
                </div>
              )}
              {targetUnavailable && (
                <div style={{ marginBottom: "12px" }}>
                  <s-badge tone="critical">Product unavailable in store catalog</s-badge>
                </div>
              )}

              {testCases.length > 0 && (
                <div>
                  <s-unordered-list>
                    {testCases.map((tc) => (
                      <s-list-item key={tc.id}>
                        <strong>{tc.title}:</strong> Add <strong>{formatCartQuantityLabel(tc.quantity)}</strong> to the cart (add to cart is allowed), then open checkout. {tc.expectedResult}
                      </s-list-item>
                    ))}
                  </s-unordered-list>

                  {!step3Completed && (
                    <div style={{ marginTop: "14px" }}>
                      <fetcher.Form method="post" action="?index">
                        <input type="hidden" name="intent" value="confirm-test" />
                        <input type="hidden" name="ruleId" value={selectedRule?.id || ""} />
                        <input type="hidden" name="fingerprint" value={configFingerprint || ""} />
                        <s-button type="submit" variant="primary" disabled={isSubmitting}>
                          {isStaleConfirmation ? "Confirm updated configuration tested" : "I have tested this rule at checkout"}
                        </s-button>
                      </fetcher.Form>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {allCompleted && (
        <div style={{ marginTop: "14px" }}>
          <s-banner tone="success" heading="All onboarding steps completed!">
            <s-paragraph>
              Your wholesale cart rules are fully configured, active, and verified at checkout.
            </s-paragraph>
          </s-banner>
        </div>
      )}
    </s-section>
  );
}
