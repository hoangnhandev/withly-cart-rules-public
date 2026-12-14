import { useState, useEffect, useRef } from "react";
import { Form, useNavigate, useBlocker } from "react-router";
import { SaveBar } from "@shopify/app-bridge-react";
import type { WholesaleRule, RuleStatus, RuleTargetType, DiscountTier } from "../domain/types";
import { type RuleValidationError, validateRuleDraft } from "../domain/rule-schema";
import { pluralize } from "../domain/pluralize";
import { missingTargetMessage } from "../domain/target-selection";
import type { RuleTargetDisplay } from "../domain/catalog-types";
import { RuleTargetPicker } from "./RuleTargetPicker";
import { RulePreview } from "./RulePreview";
import styles from "./rule-form.module.css";

export interface RuleFormProps {
  initialRule?: WholesaleRule;
  initialTarget?: RuleTargetDisplay | null;
  errors?: RuleValidationError[];
  isSubmitting?: boolean;
}

export function RuleForm({
  initialRule,
  initialTarget = null,
  errors = [],
  isSubmitting = false,
}: RuleFormProps) {
  const navigate = useNavigate();
  const formRef = useRef<HTMLFormElement>(null);

  // Baseline submitted state for dirty tracking
  const [baseline] = useState({
    title: initialRule?.title || "",
    status: (initialRule?.status || "active") as RuleStatus,
    targetType: (initialRule?.targetType || "product") as RuleTargetType,
    targetId: initialRule?.targetId || "",
    productId: initialRule?.productId || "",
    moq: (initialRule?.moq || 12).toString(),
    casePackMultiple: (initialRule?.casePackMultiple || 6).toString(),
    discountTiers: JSON.stringify(initialRule?.discountTiers || []),
  });

  // Raw form fields
  const [title, setTitle] = useState(initialRule?.title || "");
  const [targetType, setTargetType] = useState<RuleTargetType>(
    initialRule?.targetType || "product",
  );
  const [targetDisplay, setTargetDisplay] = useState<RuleTargetDisplay | null>(
    initialTarget ||
      (initialRule?.targetId
        ? {
            targetId: initialRule.targetId,
            targetType: initialRule.targetType,
            productId: initialRule.productId || initialRule.targetId,
            productTitle: initialRule.title || "Selected Item",
          }
        : null),
  );
  const [targetId, setTargetId] = useState(initialRule?.targetId || "");
  const [productId, setProductId] = useState(initialRule?.productId || "");
  const [status, setStatus] = useState<RuleStatus>(
    initialRule?.status || "active",
  );

  // Starter quantities for a new rule: MOQ 12 and case pack 6.
  // They match the "Case of 12" preset and satisfy moq % casePack === 0.
  // The preview stays on a select-a-product message until a catalog target is chosen.
  const [rawMoq, setRawMoq] = useState<string>((initialRule?.moq || 12).toString());
  const [rawCasePack, setRawCasePack] = useState<string>(
    (initialRule?.casePackMultiple || 6).toString(),
  );

  // Discount tiers
  const [discountTiers, setDiscountTiers] = useState<DiscountTier[]>(
    initialRule?.discountTiers ? [...initialRule.discountTiers] : [],
  );
  const [newMinQty, setNewMinQty] = useState<string>("");
  const [newPct, setNewPct] = useState<string>("");
  const [editingTierIndex, setEditingTierIndex] = useState<number | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);

  // Strict positive integer regex matching server validation
  const POSITIVE_INT_REGEX = /^[1-9]\d*$/;
  const isRawMoqValid = POSITIVE_INT_REGEX.test(rawMoq.trim());
  const isRawCasePackValid = POSITIVE_INT_REGEX.test(rawCasePack.trim());

  // Parsed values for domain validation & preview
  const parsedMoq = isRawMoqValid ? parseInt(rawMoq.trim(), 10) : NaN;
  const parsedCasePack = isRawCasePackValid ? parseInt(rawCasePack.trim(), 10) : NaN;
  const isMoqInt = Number.isSafeInteger(parsedMoq) && parsedMoq >= 1;
  const isCasePackInt = Number.isSafeInteger(parsedCasePack) && parsedCasePack >= 1;
  // Domain rule validation
  // Domain rule validation for draft/in-progress rule
  const validationResult = validateRuleDraft({
    title,
    status,
    targetType,
    targetId: targetId || "gid://shopify/Product/1",
    productId: targetType === "variant" ? productId || "gid://shopify/Product/1" : undefined,
    moq: isMoqInt ? parsedMoq : 1,
    casePackMultiple: isCasePackInt ? parsedCasePack : 1,
    discountTiers,
  });

  const isConfigValid =
    isMoqInt &&
    isCasePackInt &&
    Boolean(targetId) &&
    Boolean(title.trim()) &&
    validationResult.isValid;

  // Dirty state calculation
  // Pending tier buffer change check
  const hasPendingTierChange =
    editingTierIndex !== null
      ? Boolean(
          discountTiers[editingTierIndex] &&
            (newMinQty !== discountTiers[editingTierIndex].minQuantity.toString() ||
              newPct !== discountTiers[editingTierIndex].percentage.toString()),
        )
      : Boolean(newMinQty.trim() || newPct.trim());

  // Dirty state calculation
  const isDirty =
    title !== baseline.title ||
    status !== baseline.status ||
    targetType !== baseline.targetType ||
    targetId !== baseline.targetId ||
    productId !== baseline.productId ||
    rawMoq !== baseline.moq ||
    rawCasePack !== baseline.casePackMultiple ||
    JSON.stringify(discountTiers) !== baseline.discountTiers ||
    hasPendingTierChange;
  // Navigation blocker: alert when unsaved changes exist
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty && !isSubmitting && currentLocation.pathname !== nextLocation.pathname,
  );
  // Submit lock
  const isFormLocked = useRef(false);
  useEffect(() => {
    if ((errors && errors.length > 0) || !isSubmitting) {
      isFormLocked.current = false;
    }
  }, [errors, isSubmitting]);

  // Handle Discard
  const handleDiscard = () => {
    setTitle(baseline.title);
    setStatus(baseline.status);
    setTargetType(baseline.targetType);
    setTargetId(baseline.targetId);
    setProductId(baseline.productId);
    setRawMoq(baseline.moq);
    setRawCasePack(baseline.casePackMultiple);
    setDiscountTiers(JSON.parse(baseline.discountTiers));
    setTierError(null);
    setEditingTierIndex(null);
    setNewMinQty("");
    setNewPct("");
  };

  const [localTargetError, setLocalTargetError] = useState<string | null>(null);
  const saveProgress = saveProgressMessage(isSubmitting, status === "active");

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    if (isFormLocked.current || isSubmitting) {
      e.preventDefault();
      return;
    }
    if (!targetId.trim()) {
      e.preventDefault();
      setLocalTargetError(missingTargetMessage(targetType));
      return;
    }
    setLocalTargetError(null);
    isFormLocked.current = true;
  };

  // Preset packs (only on untouched or empty)
  const applyPreset = (moqVal: number, packVal: number) => {
    setRawMoq(moqVal.toString());
    setRawCasePack(packVal.toString());
  };

  // Suggested tiers
  const handleLoadSuggestedTiers = () => {
    if (!isMoqInt || !isCasePackInt || parsedMoq % parsedCasePack !== 0) return;
    setTierError(null);
    setDiscountTiers([
      { minQuantity: parsedMoq, percentage: 5 },
      { minQuantity: parsedMoq + parsedCasePack * 2, percentage: 10 },
      { minQuantity: parsedMoq + parsedCasePack * 4, percentage: 15 },
    ]);
  };

  const handleStartEditTier = (index: number) => {
    const tier = discountTiers[index];
    if (!tier) return;
    setEditingTierIndex(index);
    setNewMinQty(tier.minQuantity.toString());
    setNewPct(tier.percentage.toString());
    setTierError(null);
  };

  const handleCancelEditTier = () => {
    setEditingTierIndex(null);
    setNewMinQty("");
    setNewPct("");
    setTierError(null);
  };

  const handleSaveTier = () => {
    setTierError(null);

    const minQ = Number(newMinQty);
    const pct = Number(newPct);

    if (!Number.isSafeInteger(minQ) || minQ < 1) {
      setTierError("Tier minimum quantity must be a valid positive integer.");
      return;
    }
    if (!isMoqInt || minQ < parsedMoq) {
      setTierError(`Tier minimum quantity (${minQ}) cannot be less than MOQ (${parsedMoq || 1}).`);
      return;
    }
    if (!isCasePackInt || minQ % parsedCasePack !== 0) {
      setTierError(
        `Tier minimum quantity (${minQ}) must be an exact multiple of case-pack multiple (${parsedCasePack || 1}).`,
      );
      return;
    }
    if (isNaN(pct) || pct <= 0 || pct > 100) {
      setTierError("Discount percentage must be greater than 0% and at most 100%.");
      return;
    }

    const filtered =
      editingTierIndex !== null
        ? discountTiers.filter((_, i) => i !== editingTierIndex)
        : [...discountTiers];

    const candidateTiers = [...filtered, { minQuantity: minQ, percentage: pct }];
    candidateTiers.sort((a, b) => a.minQuantity - b.minQuantity);

    for (let i = 0; i < candidateTiers.length; i++) {
      if (i > 0) {
        if (candidateTiers[i].minQuantity === candidateTiers[i - 1].minQuantity) {
          setTierError(`A tier for quantity ${candidateTiers[i].minQuantity} already exists.`);
          return;
        }
        if (candidateTiers[i].percentage <= candidateTiers[i - 1].percentage) {
          setTierError(
            `Discount percentage must strictly increase with quantity (Tier ${candidateTiers[i].minQuantity} has discount ${candidateTiers[i].percentage}% ≤ ${candidateTiers[i - 1].percentage}%).`,
          );
          return;
        }
      }
    }

    setDiscountTiers(candidateTiers);
    setNewMinQty("");
    setNewPct("");
    setEditingTierIndex(null);
  };

  const handleRemoveTier = (index: number) => {
    if (editingTierIndex === index) {
      handleCancelEditTier();
    } else if (editingTierIndex !== null && index < editingTierIndex) {
      // Decrement edit index when an earlier row is removed
      setEditingTierIndex(editingTierIndex - 1);
    }
    setDiscountTiers(discountTiers.filter((_, i) => i !== index));
  };

  const getFieldError = (field: string) => {
    return errors.find((e) => e.field === field)?.message;
  };

  const generalErrors = errors.filter((e) => !e.field);

  return (
    <>
      {/* App Bridge SaveBar */}
      {isDirty && (
        <SaveBar id="wholesale-rule-save-bar">
          <button
            variant="primary"
            onClick={() => formRef.current?.requestSubmit()}
            disabled={isSubmitting}
          >
            {saveProgress || "Save"}
          </button>
          <button
            onClick={handleDiscard}
            disabled={isSubmitting}
          >
            Discard
          </button>
        </SaveBar>
      )}

      <Form
        ref={formRef}
        method="post"
        onSubmit={handleSubmit}
        className={styles.ruleEditorContainer}
      >
        {/* Hidden inputs serialization */}
        <input type="hidden" name="title" value={title} />
        <input type="hidden" name="status" value={status} />
        <input type="hidden" name="targetType" value={targetType} />
        <input type="hidden" name="targetId" value={targetId} />
        {targetType === "variant" && (
          <input type="hidden" name="productId" value={productId} />
        )}
        <input type="hidden" name="moq" value={rawMoq} />
        <input type="hidden" name="casePackMultiple" value={rawCasePack} />
        <input type="hidden" name="discountTiers" value={JSON.stringify(discountTiers)} />

        {/* Main Column */}
        <div className={styles.mainColumn}>
          {generalErrors.length > 0 && (
            <s-banner tone="critical" heading="Please correct the following errors:">
              <s-unordered-list>
                {generalErrors.map((err, i) => (
                  <s-list-item key={i}>{err.message}</s-list-item>
                ))}
              </s-unordered-list>
            </s-banner>
          )}

          {/* Group 1: Rule Details & Target */}
          <s-section heading="Rule Details & Target">
            <div style={{ marginBottom: "16px" }}>
              <s-text-field
                id="rule-title-input"
                label="Rule Title"
                value={title}
                placeholder="e.g. Organic Coffee MOQ & Tier Discounts"
                disabled={isSubmitting}
                error={getFieldError("title")}
                onInput={(e) => setTitle(e.currentTarget.value || "")}
              />
            </div>
            <RuleTargetPicker
              targetType={targetType}
              onTargetTypeChange={(newType) => {
                setTargetType(newType);
                setTargetDisplay(null);
                setTargetId("");
                setProductId("");
              }}
              selectedTarget={targetDisplay}
              onSelectTarget={(target) => {
                setTargetDisplay(target);
                if (target) {
                  setTargetId(target.targetId);
                  setProductId(target.productId);
                  if (!title) {
                    setTitle(
                      target.targetType === "variant" && target.variantTitle
                        ? `${target.productTitle} - ${target.variantTitle} Wholesale`
                        : `${target.productTitle} Wholesale`,
                    );
                  }
                } else {
                  setTargetId("");
                  setProductId("");
                }
              }}
              error={localTargetError || getFieldError("targetId") || getFieldError("productId")}
              disabled={isSubmitting}
            />
          </s-section>

          {/* Group 2: Order Quantities */}
          <s-section
            heading="Order Quantities"
            subheading="Define the minimum order requirement and case-pack batch size enforced at checkout."
          >
            <div className={styles.gridTwoCols}>
              <div>
                <s-number-field
                  id="rule-moq-input"
                  label="Minimum Order Quantity (MOQ)"
                  value={rawMoq}
                  disabled={isSubmitting}
                  error={getFieldError("moq")}
                  min={1}
                  onInput={(e) => setRawMoq(e.currentTarget.value || "")}
                />
              </div>

              <div>
                <s-number-field
                  id="rule-case-pack-input"
                  label="Case-Pack Multiple"
                  value={rawCasePack}
                  disabled={isSubmitting}
                  error={getFieldError("casePackMultiple")}
                  min={1}
                  onInput={(e) => setRawCasePack(e.currentTarget.value || "")}
                />
              </div>
            </div>

            {/* Presets */}
            <div className={styles.presetPacks}>
              <span style={{ fontSize: "12px", color: "#6d7175", alignSelf: "center" }}>
                Quick Presets:
              </span>
              <s-button
                onClick={() => applyPreset(6, 6)}
              >
                Pack of 6 (6/6)
              </s-button>
              <s-button
                onClick={() => applyPreset(12, 6)}
              >
                Case of 12 (12/6)
              </s-button>
              <s-button
                onClick={() => applyPreset(24, 12)}
              >
                Master Pack 24 (24/12)
              </s-button>
            </div>
          </s-section>

          {/* Group 3: Optional Volume Discounts */}
          <s-section
            heading="Optional Volume Discounts"
            subheading="Percentage discounts applied to cart lines ordering in volume tiers."
          >
            {discountTiers.length === 0 && isConfigValid && (
              <div style={{ marginBottom: "12px" }}>
                <s-button
                  onClick={handleLoadSuggestedTiers}
                >
                  + Add Suggested Tiers (5/10/15%)
                </s-button>
              </div>
            )}

            {discountTiers.length === 0 ? (
              <div
                style={{
                  padding: "16px",
                  backgroundColor: "#fafbfb",
                  border: "1px dashed #c9cccf",
                  borderRadius: "8px",
                  fontSize: "13px",
                  color: "#6d7175",
                  textAlign: "center",
                }}
              >
                No discount tiers added. Buyers will only be subject to MOQ and case-pack constraints.
              </div>
            ) : (
              <div>
                {discountTiers.map((tier, idx) => (
                  <div
                    key={idx}
                    className={styles.tierRow}
                    style={
                      editingTierIndex === idx
                        ? { borderColor: "#005bd3", backgroundColor: "#f0f7ff" }
                        : undefined
                    }
                  >
                    <div>
                      <span style={{ fontSize: "12px", color: "#6d7175" }}>Min Quantity</span>
                      <div style={{ fontWeight: 600, fontSize: "14px" }}>{pluralize(tier.minQuantity, "unit")}</div>
                    </div>
                    <div>
                      <span style={{ fontSize: "12px", color: "#6d7175" }}>Discount</span>
                      <div style={{ fontWeight: 600, fontSize: "14px", color: "#0e621f" }}>
                        {tier.percentage}% OFF
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <s-button
                        onClick={() => handleStartEditTier(idx)}
                        disabled={isSubmitting}
                      >
                        Edit
                      </s-button>
                      <s-button
                        tone="critical"
                        onClick={() => handleRemoveTier(idx)}
                        disabled={isSubmitting}
                      >
                        Remove
                      </s-button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {/* Add Tier Form */}
            <div style={{ marginTop: "16px", padding: "12px", background: "#f6f6f7", borderRadius: "8px" }}>
              <span style={{ fontSize: "13px", fontWeight: 600, display: "block", marginBottom: "8px" }}>
                {editingTierIndex !== null ? `Edit Tier #${editingTierIndex + 1}` : "Add New Tier"}
              </span>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "10px", alignItems: "end" }}>
                <div>
                  <s-number-field
                    id="tier-min-qty-input"
                    label={`Min Quantity (≥ ${isMoqInt ? parsedMoq : 1})`}
                    min={parsedMoq || 1}
                    value={newMinQty}
                    placeholder={`e.g. ${(parsedMoq || 6) * 2}`}
                    onInput={(e) => setNewMinQty(e.currentTarget.value || "")}
                  />
                </div>
                <div>
                  <s-number-field
                    id="tier-pct-input"
                    label="Discount Percentage (%)"
                    min={0.1}
                    max={100}
                    step={0.1}
                    value={newPct}
                    placeholder="e.g. 10"
                    onInput={(e) => setNewPct(e.currentTarget.value || "")}
                  />
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <s-button
                    variant="primary"
                    onClick={handleSaveTier}
                    disabled={isSubmitting}
                  >
                    {editingTierIndex !== null ? "Update Tier" : "Add Tier"}
                  </s-button>
                  {editingTierIndex !== null && (
                    <s-button
                      onClick={handleCancelEditTier}
                      disabled={isSubmitting}
                    >
                      Cancel
                    </s-button>
                  )}
                </div>
              </div>
              {tierError && (
                <div role="alert" style={{ marginTop: "8px", fontSize: "12px", color: "#d82c0d" }}>
                  ⚠️ {tierError}
                </div>
              )}
            </div>
          </s-section>
        </div>

        {/* Secondary Column: Status & Preview */}
        <div className={styles.sidebarColumn}>
            {/* Status Card */}
            <s-section heading="Rule Status">
              <s-choice-list
                name="_status_select"
                values={[status]}
                disabled={isSubmitting}
                onInput={(e) => {
                  const val = e.currentTarget.values?.[0] as RuleStatus | undefined;
                  if (val) setStatus(val);
                }}
              >
                <s-choice value="active">Active (Applies after saving)</s-choice>
                <s-choice value="draft">Draft</s-choice>
                <s-choice value="disabled">Disabled</s-choice>
              </s-choice-list>
            </s-section>
            {/* Buyer Outcome Preview */}
            <RulePreview
              moq={isMoqInt ? parsedMoq : 12}
              casePackMultiple={isCasePackInt ? parsedCasePack : 6}
              discountTiers={discountTiers}
              isConfigValid={isConfigValid}
              status={status}
              targetTitle={targetDisplay?.productTitle || "this product"}
              hasTarget={Boolean(targetId)}
            />

            {/* Unsaved changes confirmation dialog if merchant tries to navigate away */}
            {blocker.state === "blocked" && (
              <div
                style={{
                  marginTop: "16px",
                  padding: "12px",
                  border: "1px solid #fecdd3",
                  borderRadius: "8px",
                  backgroundColor: "#fef1f2",
                }}
              >
                <div style={{ fontWeight: 600, fontSize: "14px", color: "#9f1239", marginBottom: "6px" }}>
                  You have unsaved changes
                </div>
                <div style={{ fontSize: "13px", color: "#4a4a4a", marginBottom: "10px" }}>
                  Leaving this page will discard all unsaved edits. Are you sure you want to leave?
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <s-button
                    tone="critical"
                    onClick={() => blocker.proceed?.()}
                  >
                    Leave
                  </s-button>
                  <s-button
                    variant="primary"
                    onClick={() => blocker.reset?.()}
                  >
                    Stay on page
                  </s-button>
                </div>
              </div>
            )}

            {/* Primary Submit and Navigation Buttons - ALWAYS visible */}
            {saveProgress ? (
              <s-banner tone="info" heading="Saving this rule">
                <s-paragraph>
                  {saveProgress} Stay on this page until Shopify confirms it.
                </s-paragraph>
              </s-banner>
            ) : null}
            <div style={{ display: "flex", gap: "10px" }}>
              <s-button
                variant="primary"
                type="submit"
                disabled={isSubmitting}
              >
                {saveProgress
                  ? "Saving…"
                  : initialRule
                  ? status === "active"
                    ? "Save & Activate"
                    : "Save Rule"
                  : status === "active"
                  ? "Save & Activate"
                  : "Save Draft"}
              </s-button>
              <s-button
                onClick={() => navigate("/app/rules")}
                disabled={isSubmitting}
              >
                Back
              </s-button>
            </div>
        </div>
      </Form>
    </>
  );
}

export function saveProgressMessage(active: boolean, publishes: boolean): string {
  if (!active) return "";
  if (publishes) {
    return "Checking the catalog, then publishing checkout validation and the volume discount…";
  }
  return "Checking the catalog, then saving this rule…";
}
