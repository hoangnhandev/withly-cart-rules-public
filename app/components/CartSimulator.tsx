import { useMemo, useState } from "react";
import type { WholesaleRule } from "../domain/types";
import type { RuleTargetDisplay } from "../domain/catalog-types";
import {
  MAX_SIMULATED_LINES,
  simulateCart,
  simulationTargets,
  type SimulatedLineInput,
} from "../domain/cart-simulation";
import { pluralize } from "../domain/pluralize";

export interface CartSimulatorProps {
  rules: WholesaleRule[];
  catalogTargets: Record<string, RuleTargetDisplay>;
}

interface DraftLine {
  key: number;
  targetId: string;
  quantity: string;
}

function ruleSummary(rule: WholesaleRule | undefined): string {
  if (!rule) return "";
  const parts = [`Min ${rule.moq}`, `multiples of ${rule.casePackMultiple}`];
  if (rule.discountTiers.length > 0) {
    parts.push(
      rule.discountTiers.map((t) => `${t.percentage}% off at ${t.minQuantity}+`).join(", "),
    );
  }
  return parts.join(" · ");
}

/**
 * "Test a cart": runs the real Shopify Function logic (see domain/cart-simulation)
 * against the saved ACTIVE rules. Read-only, nothing is saved or published.
 */
export function CartSimulator({ rules, catalogTargets }: CartSimulatorProps) {
  const targets = useMemo(() => simulationTargets(rules, catalogTargets), [rules, catalogTargets]);
  const ruleByTarget = useMemo(
    () => new Map(rules.filter((r) => r.status === "active").map((r) => [r.targetId, r])),
    [rules],
  );
  const inactiveCount = rules.filter((r) => r.status !== "active").length;

  const [nextKey, setNextKey] = useState(1);
  const [lines, setLines] = useState<DraftLine[]>(() =>
    targets[0]
      ? [{ key: 0, targetId: targets[0].targetId, quantity: String(ruleByTarget.get(targets[0].targetId)?.moq ?? 1) }]
      : [],
  );

  // Only lines with a valid quantity are simulated; `simulatedFrom[k]` is the
  // position in `lines` of simulated line k.
  const parsed: SimulatedLineInput[] = [];
  const simulatedFrom: number[] = [];
  let invalidQty = false;
  lines.forEach((l, i) => {
    const q = Number(l.quantity);
    if (!Number.isSafeInteger(q) || q < 1) {
      invalidQty = true;
      return;
    }
    parsed.push({ targetId: l.targetId, quantity: q });
    simulatedFrom.push(i);
  });
  const result = simulateCart(rules, targets, parsed);

  const update = (key: number, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => {
    if (lines.length >= MAX_SIMULATED_LINES || targets.length === 0) return;
    const used = new Set(lines.map((l) => l.targetId));
    const t = targets.find((x) => !used.has(x.targetId)) ?? targets[0];
    setLines((prev) => [...prev, { key: nextKey, targetId: t.targetId, quantity: "1" }]);
    setNextKey((k) => k + 1);
  };
  const removeLine = (key: number) => setLines((prev) => prev.filter((l) => l.key !== key));

  return (
    <s-section heading="Test a cart">
      <s-paragraph>
        Enter quantities a buyer might order to see what checkout does with your saved active rules. This runs the same
        logic as your checkout Functions. Nothing is saved or published.
      </s-paragraph>

      {targets.length === 0 ? (
        <div style={{ marginTop: "12px" }}>
          <s-banner tone="info">
            Activate a rule to test a cart. Draft and disabled rules are not enforced at checkout.
          </s-banner>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
          {inactiveCount > 0 && (
            <s-text color="subdued">
              {pluralize(inactiveCount, "draft or disabled rule")} {inactiveCount === 1 ? "is" : "are"} ignored, as at
              checkout.
            </s-text>
          )}

          {lines.map((l, i) => {
            const res = result.lines.find((r) => simulatedFrom[r.inputIndex] === i);
            const rule = ruleByTarget.get(l.targetId);
            const qtyInvalid = !Number.isSafeInteger(Number(l.quantity)) || Number(l.quantity) < 1;
            return (
              <div
                key={l.key}
                data-sim-line={i}
                style={{ border: "1px solid #e1e3e5", borderRadius: "8px", padding: "12px" }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "flex-end" }}>
                  <div style={{ flex: "2 1 220px", minWidth: 0 }}>
                    <s-select
                      label={`Item ${i + 1}`}
                      value={l.targetId}
                      onInput={(e) => update(l.key, { targetId: e.currentTarget.value || l.targetId })}
                    >
                      {targets.map((t) => (
                        <s-option key={t.targetId} value={t.targetId} selected={t.targetId === l.targetId || undefined}>
                          {t.label}
                        </s-option>
                      ))}
                    </s-select>
                  </div>
                  <div style={{ flex: "1 1 110px", minWidth: "110px" }}>
                    <s-number-field
                      label="Quantity"
                      min={1}
                      value={l.quantity}
                      error={qtyInvalid ? "Enter a whole number of 1 or more" : undefined}
                      onInput={(e) => update(l.key, { quantity: e.currentTarget.value || "" })}
                    />
                  </div>
                  {lines.length > 1 && (
                    <s-button
                      variant="tertiary"
                      icon="delete"
                      accessibilityLabel={`Remove item ${i + 1}`}
                      onClick={() => removeLine(l.key)}
                    />
                  )}
                </div>
                {rule && (
                  <div style={{ marginTop: "6px" }}>
                    <s-text color="subdued">{ruleSummary(rule)}</s-text>
                  </div>
                )}
                {res && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", marginTop: "8px" }}>
                    <s-badge tone={res.blocked ? "critical" : "success"}>
                      {res.blocked ? "Blocked at checkout" : "Allowed"}
                    </s-badge>
                    <s-badge tone={res.discountPercent !== null ? "success" : "neutral"}>
                      {res.discountPercent !== null ? `${res.discountPercent}% discount` : "No discount"}
                    </s-badge>
                    {res.message && (
                      <span style={{ fontSize: "13px", color: "#9f1239" }}>Buyer sees: &quot;{res.message}&quot;</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", justifyContent: "space-between" }}>
            <s-button icon="plus" onClick={addLine} disabled={lines.length >= MAX_SIMULATED_LINES || undefined}>
              Add item
            </s-button>
            {lines.length >= MAX_SIMULATED_LINES && (
              <s-text color="subdued">Up to {MAX_SIMULATED_LINES} items.</s-text>
            )}
          </div>

          {result.lines.length > 0 && !invalidQty && (
            <s-banner
              tone={result.checkoutAllowed ? "success" : "critical"}
              heading={
                result.checkoutAllowed
                  ? "Checkout allowed"
                  : `Checkout blocked: ${pluralize(result.blockedCount, "item")} ${result.blockedCount === 1 ? "breaks" : "break"} a rule`
              }
            >
              {result.checkoutAllowed
                ? result.discountedCount > 0
                  ? `${pluralize(result.discountedCount, "item")} ${result.discountedCount === 1 ? "gets" : "get"} a wholesale tier discount.`
                  : "No wholesale tier discount applies at these quantities."
                : "The buyer must fix the quantities above before they can pay. Blocked items get no tier discount."}
            </s-banner>
          )}
        </div>
      )}
    </s-section>
  );
}
