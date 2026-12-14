import { useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import type { RuleTargetType } from "../domain/types";
import type { RuleTargetDisplay } from "../domain/catalog-types";
import { targetFromResourceSelection, type PickedResource } from "../domain/resource-selection";
import styles from "./rule-target-picker.module.css";

/** Merchant-facing subtitle. Product and variant GIDs stay in hidden form fields. */
export function targetSubtitle(target: RuleTargetDisplay): string | null {
  if (target.targetType === "variant") {
    const title = target.variantTitle || "Default";
    return target.sku ? `Variant: ${title} · SKU: ${target.sku}` : `Variant: ${title}`;
  }
  return target.sku ? `SKU: ${target.sku}` : null;
}
export interface RuleTargetPickerProps {
  targetType: RuleTargetType;
  onTargetTypeChange: (type: RuleTargetType) => void;
  selectedTarget: RuleTargetDisplay | null;
  onSelectTarget: (target: RuleTargetDisplay | null) => void;
  error?: string;
  disabled?: boolean;
}

export function RuleTargetPicker({
  targetType,
  onTargetTypeChange,
  selectedTarget,
  onSelectTarget,
  error,
  disabled = false,
}: RuleTargetPickerProps) {
  const shopify = useAppBridge();
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);

  const handleOpenPicker = async () => {
    if (disabled || isPickerOpen) return;
    setIsPickerOpen(true);

    try {
      const isProductMode = targetType === "product";
      // App Bridge's variant picker returns a product unless variants are requested
      // on the product picker. One selected variant becomes the rule target.
      const selection = await shopify.resourcePicker({
        type: "product",
        multiple: false,
        action: "select",
        filter: { variants: !isProductMode },
        selectionIds: selectedTarget
          ? selectedTarget.targetType === "variant"
            ? [{ id: selectedTarget.productId, variants: [{ id: selectedTarget.targetId }] }]
            : [{ id: selectedTarget.targetId }]
          : [],
      });

      if (!selection || selection.length === 0) {
        setIsPickerOpen(false);
        return;
      }

      const [selected] = selection;
      if (!selected) {
        setIsPickerOpen(false);
        return;
      }

      const parsed = targetFromResourceSelection(targetType, selected as unknown as PickedResource);
      if ("message" in parsed) {
        setPickerError(parsed.message);
        return;
      }
      setPickerError(null);
      onSelectTarget(parsed.target);
    } finally {
      setIsPickerOpen(false);
    }
  };

  const handleModeChange = (newType: RuleTargetType) => {
    if (newType === targetType || disabled) return;
    onTargetTypeChange(newType);
    onSelectTarget(null); // Mode change clears current target selection
  };

  const subtitle = selectedTarget ? targetSubtitle(selectedTarget) : null;

  return (
    <div className={styles.container}>
      <div className={styles.fieldBlock}>
        <s-text>
          Target Type
        </s-text>
        <s-button-group accessibilityLabel="Target Type Selection">
          <s-button
            slot="secondary-actions"
            variant={targetType === "product" ? "primary" : "secondary"}
            disabled={disabled}
            onClick={() => handleModeChange("product")}
          >
            Entire Product
          </s-button>
          <s-button
            slot="secondary-actions"
            variant={targetType === "variant" ? "primary" : "secondary"}
            disabled={disabled}
            onClick={() => handleModeChange("variant")}
          >
            Specific Variant
          </s-button>
        </s-button-group>
      </div>

      <div className={styles.fieldBlock}>
        <s-text>
          {targetType === "product" ? "Select Product" : "Select Variant"}
        </s-text>

        {selectedTarget ? (
          <div
            className={`${styles.targetCard} ${error ? styles.targetCardError : ""}`}
          >
            <div className={styles.targetInfo}>
              {selectedTarget.image?.url ? (
                <img
                  src={selectedTarget.image.url}
                  alt={selectedTarget.image.altText || selectedTarget.productTitle}
                  className={styles.thumbnail}
                />
              ) : (
                <div className={styles.thumbnailPlaceholder}>
                  📦
                </div>
              )}
              <div className={styles.targetDetails}>
                <div className={styles.productTitle}>
                  {selectedTarget.productTitle}
                </div>
                {subtitle ? (
                  <div className={styles.variantSubtitle}>{subtitle}</div>
                ) : null}
              </div>
            </div>

            <div className={styles.targetActions}>
              <s-button
                disabled={disabled}
                loading={isPickerOpen}
                icon="search"
                onClick={handleOpenPicker}
              >
                Change
              </s-button>
            </div>
          </div>
        ) : (
          <div className={styles.emptyPickerWrapper}>
            <s-button
              inlineSize="fill"
              icon="search"
              disabled={disabled}
              loading={isPickerOpen}
              onClick={handleOpenPicker}
            >
              {targetType === "product"
                ? "Select a product from catalog"
                : "Select a variant from catalog"}
            </s-button>
            <div className={styles.pickerHelperText}>
              Choose which item this wholesale rule will apply to
            </div>
          </div>
        )}

        {(pickerError || error) && (
          <div className={styles.errorBannerWrapper}>
            <s-banner tone="critical">
              {pickerError || error}
            </s-banner>
          </div>
        )}
      </div>
    </div>
  );
}
