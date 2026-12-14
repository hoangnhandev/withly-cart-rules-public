import { describe, it, expect } from "vitest";
import { MERCHANT_COPY, containsInternalDetail, toMerchantError, toMerchantErrors } from "../../app/domain/merchant-errors";

const RULE_ID = "81b10a9c-05bb-4799-93ec-d5c5db752afa";

describe("merchant error mapping", () => {
  it("hides the rule id on a concurrent modification", () => {
    const mapped = toMerchantError({ code: "CONCURRENT_MODIFICATION", message: `Rule ${RULE_ID} was modified concurrently by another request`, field: "id" });
    expect(mapped).toEqual({ code: "CONCURRENT_MODIFICATION", message: MERCHANT_COPY.conflict });
    expect(mapped.message).not.toContain(RULE_ID);
  });

  it("uses fixed copy for publish failures, never the raw Shopify/Prisma error", () => {
    const failed = toMerchantError({ code: "PUBLISH_FAILED", message: "Rule updated but failed to publish to checkout: Discount resolution failed: Title must be unique. Changes were rolled back." });
    expect(failed.message).toBe("Couldn't update checkout. Your rule was not changed; try again.");
    const unconfirmed = toMerchantError({ code: "PUBLISH_UNCONFIRMED", message: "Transaction API error: Transaction already closed" });
    expect(unconfirmed.message).toBe(MERCHANT_COPY.publishUnconfirmed);
  });

  it("keeps field-specific validation that only restates the merchant's numbers", () => {
    const msg = "MOQ (10) must be greater than or equal to and a multiple of case pack multiple (6)";
    expect(toMerchantError({ code: "MOQ_INCOMPATIBLE_WITH_CASE_PACK", message: msg, field: "moq" })).toEqual({
      code: "MOQ_INCOMPATIBLE_WITH_CASE_PACK",
      message: msg,
      field: "moq",
    });
  });

  it("falls back when a validation message carries an identifier", () => {
    const mapped = toMerchantError({ code: "TIER_BELOW_MOQ", message: "Tier for gid://shopify/Product/1 is below MOQ" });
    expect(mapped.message).toBe(MERCHANT_COPY.generic);
  });

  it("maps overlap errors (which name GIDs and rule ids) to fixed copy, de-duplicated", () => {
    const out = toMerchantErrors([
      { code: "ACTIVE_TARGET_OVERLAP", message: `Active variant rule (${RULE_ID}) targets a variant of product (gid://shopify/Product/1)` },
      { code: "DUPLICATE_ACTIVE_TARGET", message: "Multiple active rules found targeting gid://shopify/Product/1" },
    ]);
    expect(out).toEqual([{ code: "ACTIVE_TARGET_OVERLAP", message: MERCHANT_COPY.overlap }]);
  });

  it("uses generic copy for unknown codes and empty lists", () => {
    expect(toMerchantError({ code: "SOMETHING_NEW", message: "boom at Object.<anonymous>" }).message).toBe(MERCHANT_COPY.generic);
    expect(toMerchantErrors([])).toEqual([{ code: "UNKNOWN", message: MERCHANT_COPY.generic }]);
  });

  it("detects internal details", () => {
    expect(containsInternalDetail(`Rule ${RULE_ID}`)).toBe(true);
    expect(containsInternalDetail("shop withly-dev-store.myshopify.com")).toBe(true);
    expect(containsInternalDetail("Tier minQuantity (6) cannot be less than MOQ (12)")).toBe(false);
  });

  it("no mapped copy ever contains an internal detail", () => {
    for (const text of Object.values(MERCHANT_COPY)) expect(containsInternalDetail(text)).toBe(false);
  });
});
