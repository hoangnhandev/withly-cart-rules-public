import type { RuleTargetType } from "./types";

const PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/;
const VARIANT_GID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

export function missingTargetMessage(targetType: RuleTargetType): string {
  return targetType === "variant"
    ? "Select a variant before saving this rule."
    : "Select a product before saving this rule.";
}

/**
 * True when the merchant submitted a real product or variant GID.
 * A GID of the other type is still "selected" so catalog verification can
 * report a type mismatch. Empty and non-GID values are not a selection.
 */
export function targetIdIsSelected(targetId: string): boolean {
  return PRODUCT_GID.test(targetId) || VARIANT_GID.test(targetId);
}
