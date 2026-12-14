/**
 * Merchant-facing error copy. Server/domain messages can carry internal ids
 * (rule UUIDs, GIDs, shop domains) or raw Shopify API errors, so they are never
 * shown as is: every error is mapped by code to fixed copy. Only field-level
 * validation messages built from the merchant's own numbers are kept, and only
 * if they contain nothing that looks like an identifier.
 * Pure module: no server imports.
 */
import { RuleErrorCode } from "./rule-schema";

export interface MerchantError {
  code: string;
  message: string;
  field?: string;
}

export const MERCHANT_COPY = {
  generic: "Something went wrong and the rule wasn't saved. Try again.",
  conflict: "This rule was changed somewhere else. Reload to see the latest values, then save again.",
  notFound: "This rule no longer exists. Reload the page.",
  publishFailed: "Couldn't update checkout. Your rule was not changed; try again.",
  publishUnconfirmed:
    "Your change was saved, but Shopify didn't confirm the checkout update. Open Cart Rules Home and press Sync checkout rules.",
  overlap: "Another active rule already applies to this product or one of its variants. Disable or edit that rule first.",
  invalidTarget: "Choose a product or variant from your store.",
  invalidStatus: "Choose a valid status.",
  invalidQuantity: "Minimum quantity and case-pack multiple must be whole numbers of 1 or more.",
  invalidPercentage: "Discount percentages must be more than 0 and at most 100.",
  invalidTier: "Check the discount tiers: use quantity:percent pairs, for example 24:10, 48:15.",
  tooLarge: "There are too many active rules to fit in checkout. Disable some rules and try again.",
  invalidRequest: "The rule couldn't be read. Reload the page and try again.",
} as const;

/** Codes whose domain message only restates the merchant's own values (field-level validation). */
const VALUE_MESSAGE_CODES = new Set<string>([
  // Target-picker guidance ("Select a product.", "Expected a variant but…"); GID-bearing ones fall back.
  RuleErrorCode.INVALID_TARGET,
  RuleErrorCode.INVALID_PARENT_PRODUCT,
  RuleErrorCode.MOQ_INCOMPATIBLE_WITH_CASE_PACK,
  RuleErrorCode.TIER_BELOW_MOQ,
  RuleErrorCode.TIER_NOT_CASE_PACK_MULTIPLE,
  RuleErrorCode.UNSORTED_OR_DUPLICATE_TIERS,
  RuleErrorCode.UNSORTED_PERCENTAGES,
]);

const FIXED_COPY: Record<string, string> = {
  [RuleErrorCode.CONCURRENT_MODIFICATION]: MERCHANT_COPY.conflict,
  [RuleErrorCode.RULE_NOT_FOUND]: MERCHANT_COPY.notFound,
  [RuleErrorCode.PUBLISH_FAILED]: MERCHANT_COPY.publishFailed,
  [RuleErrorCode.PUBLISH_UNCONFIRMED]: MERCHANT_COPY.publishUnconfirmed,
  [RuleErrorCode.ACTIVE_TARGET_OVERLAP]: MERCHANT_COPY.overlap,
  [RuleErrorCode.DUPLICATE_ACTIVE_TARGET]: MERCHANT_COPY.overlap,
  [RuleErrorCode.INVALID_TARGET]: MERCHANT_COPY.invalidTarget,
  [RuleErrorCode.INVALID_PARENT_PRODUCT]: MERCHANT_COPY.invalidTarget,
  [RuleErrorCode.INVALID_STATUS]: MERCHANT_COPY.invalidStatus,
  [RuleErrorCode.INVALID_QUANTITY]: MERCHANT_COPY.invalidQuantity,
  [RuleErrorCode.INVALID_TIER]: MERCHANT_COPY.invalidTier,
  [RuleErrorCode.INVALID_PERCENTAGE]: MERCHANT_COPY.invalidPercentage,
  [RuleErrorCode.SNAPSHOT_TOO_LARGE]: MERCHANT_COPY.tooLarge,
  [RuleErrorCode.INVALID_JSON]: MERCHANT_COPY.invalidRequest,
  [RuleErrorCode.INVALID_VERSION]: MERCHANT_COPY.invalidRequest,
  [RuleErrorCode.INVALID_TIMESTAMP]: MERCHANT_COPY.invalidRequest,
};

/** Anything that looks like an internal identifier, a domain, or a raw API/stack message. */
const LEAK_PATTERN =
  /gid:\/\/|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|myshopify\.com|https?:\/\/|graphql|prisma|transaction|exception|stack/i;

export function containsInternalDetail(message: string): boolean {
  return LEAK_PATTERN.test(message);
}

export function toMerchantError(error: { code?: string; message?: string; field?: string }): MerchantError {
  const code = error.code ?? "UNKNOWN";
  const field = error.field && error.field !== "id" ? error.field : undefined;
  const raw = (error.message ?? "").trim();
  let message: string;
  if (VALUE_MESSAGE_CODES.has(code) && raw && !containsInternalDetail(raw)) {
    message = raw;
  } else {
    message = FIXED_COPY[code] ?? MERCHANT_COPY.generic;
  }
  return { code, message, ...(field ? { field } : {}) };
}

/** Maps a list and drops duplicate copy (e.g. two overlap errors for one save). */
export function toMerchantErrors(
  errors: ReadonlyArray<{ code?: string; message?: string; field?: string }> | undefined,
): MerchantError[] {
  const seen = new Set<string>();
  const out: MerchantError[] = [];
  for (const error of errors ?? []) {
    const mapped = toMerchantError(error);
    const key = `${mapped.field ?? ""}|${mapped.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(mapped);
  }
  return out.length > 0 ? out : [{ code: "UNKNOWN", message: MERCHANT_COPY.generic }];
}
