import { useState } from "react";
import type { DiscountTier, WholesaleRule } from "../domain/types";
import { calculateEligibleDiscountTier } from "../domain/rule-schema";
import { pluralNoun, pluralize } from "../domain/pluralize";
import { checkoutBlockMessage } from "virtual:cart-ext/cart-checkout-validation/src/buyer-message";

export interface RulePreviewProps {
  moq: number;
  casePackMultiple: number;
  discountTiers: DiscountTier[];
  isConfigValid: boolean;
  status: WholesaleRule["status"];
  targetTitle?: string;
  hasTarget?: boolean;
  /** Starting simulation quantity. Defaults to the rule MOQ. */
  initialTestQuantity?: number;
}

export function RulePreview({
  moq,
  casePackMultiple,
  discountTiers,
  isConfigValid,
  status,
  targetTitle = "Selected Item",
  hasTarget = true,
  initialTestQuantity,
}: RulePreviewProps) {
  const [testQtyStr, setTestQtyStr] = useState<string>(
    initialTestQuantity && initialTestQuantity > 0
      ? String(initialTestQuantity)
      : moq > 0
        ? moq.toString()
        : "12",
  );

  const testQty = parseInt(testQtyStr, 10);
  const isTestQtyValid = Number.isSafeInteger(testQty) && testQty >= 1;

  // Checkout eligibility check (Cart checkout validation Function)
  // Buyer is allowed only if testQty >= moq AND testQty % casePackMultiple === 0
  const isMoqMet = isTestQtyValid && testQty >= moq;
  const isMultipleMet = isTestQtyValid && testQty % casePackMultiple === 0;
  const isCheckoutAllowed = isConfigValid && isMoqMet && isMultipleMet;

  // Tier discount matches the discount function: no tier on a quantity validation would block.
  const eligibleTier =
    isCheckoutAllowed
      ? calculateEligibleDiscountTier(discountTiers, testQty)
      : null;

  return (
    <s-section heading="Buyer Outcome Preview">
      <div>
        <s-text>Simulate how buyer cart lines will be evaluated at checkout.</s-text>
      </div>
      <div style={{ marginTop: "8px" }}>
        <s-badge tone={status === "active" ? "success" : "info"}>
          {status === "active" ? "Active (After Save)" : "Draft/Disabled"}
        </s-badge>
      </div>

      {!hasTarget ? (
        <div style={{ marginTop: "8px" }}>
          <s-banner tone="info">
            Select a product or variant to preview checkout outcomes.
          </s-banner>
        </div>
      ) : (
        <>
          <div style={{ marginBottom: "8px", marginTop: "8px" }}>
            <s-number-field
              id="preview-quantity-input"
              label={`Test Quantity for "${targetTitle}"`}
              min={1}
              value={testQtyStr}
              onInput={(e) => setTestQtyStr(e.currentTarget.value || "")}
              suffix={pluralNoun(isTestQtyValid ? testQty : 0, "unit")}
            />
          </div>

          {!isConfigValid ? (
            <s-banner tone="warning">
              Fix order quantities or discount tiers above to see accurate simulation results.
            </s-banner>
          ) : !isTestQtyValid ? (
            <s-banner tone="info">
              Enter a valid positive integer quantity to test.
            </s-banner>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div
                style={{
                  padding: "12px",
                  borderRadius: "8px",
                  border: isCheckoutAllowed ? "1px solid #cbf4c9" : "1px solid #fecdd3",
                  backgroundColor: isCheckoutAllowed ? "#f4fcf4" : "#fef1f2",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600, fontSize: "14px" }}>
                  <s-badge tone={isCheckoutAllowed ? "success" : "critical"}>
                    {isCheckoutAllowed ? "Checkout: Allowed" : "Checkout: Blocked"}
                  </s-badge>
                </div>
                {!isCheckoutAllowed && (
                  <div style={{ marginTop: "6px", fontSize: "12px", color: "#9f1239" }}>
                    Buyer error at checkout: &quot;
                    {checkoutBlockMessage({
                      productTitle: targetTitle,
                      moq,
                      casePackMultiple,
                      reason: !isMoqMet ? "below-moq" : "invalid-pack",
                    })}
                    &quot;
                  </div>
                )}
              </div>

              <div
                style={{
                  padding: "12px",
                  borderRadius: "8px",
                  border: "1px solid #e1e3e5",
                  backgroundColor: "#fafbfb",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600, fontSize: "14px" }}>
                  <s-badge tone={eligibleTier ? "success" : "info"}>
                    {eligibleTier ? `Discount: ${eligibleTier.percentage}% OFF` : "Discount: 0% (No discount)"}
                  </s-badge>
                </div>
                <div style={{ marginTop: "4px", fontSize: "12px", color: "#6d7175" }}>
                  {discountTiers.length === 0 ? (
                    "No discount tiers configured for this rule."
                  ) : !isCheckoutAllowed ? (
                    "No discount while this quantity is blocked at checkout."
                  ) : eligibleTier ? (
                    `Applied tier: ${eligibleTier.percentage}% off for ordering ≥ ${pluralize(eligibleTier.minQuantity, "unit")}.`
                  ) : (
                    `Below first discount tier threshold of ${pluralize(discountTiers[0]?.minQuantity || moq, "unit")}.`
                  )}
                </div>
              </div>

              <div style={{ fontSize: "11px", color: "#8c9196", fontStyle: "italic", marginTop: "4px" }}>
                * Volume discounts apply only when the quantity also meets the minimum order and case-pack multiple.
              </div>
            </div>
          )}
        </>
      )}
    </s-section>
  );
}
