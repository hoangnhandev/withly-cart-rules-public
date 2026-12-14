import {createHmac} from "node:crypto";
import {describe, expect, it} from "vitest";
import {
  buildFlowPayload,
  canonicalIngestString,
  dedupeKey,
  extractResourceIds,
  isAllowedAlertType,
  isShopDomain,
  isTimestampFresh,
  looksLikeCartRuleBlock,
  matchBlockedRule,
  matchLineToRule,
  parseCartLineTargetIndex,
  resolvePayloadIds,
  parseIngestBody,
  parseIngestLines,
  toResourceGid,
  parseQuantity,
  redactPii,
  sanitizeMessage,
  signIngestCanonical,
  signaturesMatch,
  TIMESTAMP_SKEW_MS,
  UNKNOWN,
  UNKNOWN_QUANTITY,
} from "../../app/domain/flow-trigger";

const rule = {
  id: "rule-1",
  title: "Case packs",
  status: "active",
  targetType: "product",
  targetId: "gid://shopify/Product/123",
  productId: "gid://shopify/Product/123",
  moq: 12,
  casePackMultiple: 6,
};

describe("ingest parsing and privacy", () => {
  it("accepts a well-formed rule-block payload and strips buyer PII from the message", () => {
    const result = parseIngestBody({
      shop: "withly-dev-store.myshopify.com",
      alertType: "MERCHANDISE_ERROR",
      message: "Wheat beer requires a minimum quantity of 12. Contact buyer@example.com or +1 415 555 0100.",
      target: "gid://shopify/Product/123",
      quantity: "5",
      timestamp: "1700000000000",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.parsed.message).toContain("minimum quantity of 12");
    expect(result.parsed.message).not.toContain("buyer@example.com");
    expect(result.parsed.message).not.toContain("415 555 0100");
    expect(result.parsed.message).toContain("[redacted]");
    expect(result.parsed.productId).toBe("gid://shopify/Product/123");
    expect(result.parsed.quantity).toBe(5);
  });

  it("rejects bad shops, alert types, and timestamps, and ignores non-rule alerts", () => {
    expect(parseIngestBody({shop: "evil.com", alertType: "MERCHANDISE_ERROR", message: "x", timestamp: "1"}).ok).toBe(false);
    expect(isShopDomain("withly-dev-store.myshopify.com")).toBe(true);
    expect(isShopDomain("not-a-shop")).toBe(false);
    expect(isAllowedAlertType("PAYMENT_ERROR")).toBe(false);
    expect(isAllowedAlertType("CHECKOUT_ERROR")).toBe(true);
    expect(looksLikeCartRuleBlock("Enter a valid email")).toBe(false);
    expect(looksLikeCartRuleBlock("Wheat beer must be ordered in multiples of 6.")).toBe(true);
    expect(parseQuantity("buyer@example.com")).toBe(0);
    expect(parseQuantity("24")).toBe(24);
  });

  it("builds a Flow payload under the size limit with no PII and required keys", () => {
    const payload = buildFlowPayload({
      ruleId: rule.id,
      ruleName: rule.title,
      productId: "gid://shopify/Product/123",
      quantity: 5,
      alertType: "MERCHANDISE_ERROR",
      message: "Wheat beer requires a minimum quantity of 12. Email secret@example.com",
    });
    expect(payload["Rule id"]).toBe("rule-1");
    expect(payload["Rule name"]).toBe("Case packs");
    expect(payload.Quantity).toBe(5);
    expect(payload.Message).not.toContain("secret@example.com");
    expect(Buffer.byteLength(JSON.stringify(payload), "utf8")).toBeLessThan(50_000);
    expect(redactPii("4111 1111 1111 1111")).toBe("[redacted]");
    expect(sanitizeMessage("")).toBe("");
  });
});

describe("rule matching", () => {
  it("matches an active rule by product id and minimum-quantity message", () => {
    const matched = matchBlockedRule(
      [rule, {...rule, id: "other", targetId: "gid://shopify/Product/999", productId: "gid://shopify/Product/999", moq: 12}],
      {message: "Wheat beer requires a minimum quantity of 12.", productId: "gid://shopify/Product/123"},
    );
    expect(matched).toEqual({id: "rule-1", title: "Case packs"});
  });

  it("matches a pack-multiple message and ignores draft rules", () => {
    const matched = matchBlockedRule(
      [{...rule, status: "draft"}, {...rule, id: "live", title: "Live pack", casePackMultiple: 6}],
      {message: "Wheat beer must be ordered in multiples of 6.", productId: "123"},
    );
    expect(matched).toEqual({id: "live", title: "Live pack"});
  });

  it("returns null for unrelated checkout alerts", () => {
    expect(
      matchBlockedRule([rule], {message: "Payment failed", productId: "gid://shopify/Product/123"}),
    ).toBeNull();
  });

  it("extracts product and variant gids from a checkout target", () => {
    expect(extractResourceIds("$.cart.lines[0] gid://shopify/ProductVariant/99")).toEqual({
      productId: UNKNOWN,
      variantId: "gid://shopify/ProductVariant/99",
    });
    expect(extractResourceIds("gid://shopify/Product/123")).toEqual({
      productId: "gid://shopify/Product/123",
      variantId: null,
    });
  });
});

describe("signature and freshness", () => {
  it("accepts a matching HMAC and rejects a tampered body", () => {
    const canonical = canonicalIngestString({
      timestamp: "1700000000000",
      shop: "withly-dev-store.myshopify.com",
      alertType: "MERCHANDISE_ERROR",
      message: "Wheat beer requires a minimum quantity of 12.",
      target: "gid://shopify/Product/123",
      quantity: "5",
    });
    const token = "a".repeat(64);
    const sig = signIngestCanonical(token, canonical);
    expect(signaturesMatch(sig, sig)).toBe(true);
    expect(signaturesMatch(sig, createHmac("sha256", token).update(canonical + "x").digest("hex"))).toBe(false);
    expect(signaturesMatch(sig, "00")).toBe(false);
  });

  it("rejects stale timestamps and keeps dedupe keys stable in a window", () => {
    const now = 1_700_000_000_000;
    expect(isTimestampFresh(now, now)).toBe(true);
    expect(isTimestampFresh(now - TIMESTAMP_SKEW_MS - 1, now)).toBe(false);
    expect(
      dedupeKey({shop: "a.myshopify.com", ruleId: "r", productId: "p", message: "m", windowStartMs: 1}),
    ).toContain("a.myshopify.com");
  });
});

describe("checkout line matching for the Flow payload", () => {
  const clay = {
    productId: "gid://shopify/Product/8294580486188",
    variantId: "gid://shopify/ProductVariant/44999001111",
    quantity: 1,
  };
  const other = {
    productId: "gid://shopify/Product/999",
    variantId: "gid://shopify/ProductVariant/888",
    quantity: 6,
  };
  const clayRule = {
    ...rule,
    id: "5685445a-ef82-4088-8bb3-2c1a76987fb5",
    title: "QA Flow block test",
    moq: 3,
    targetType: "product",
    targetId: clay.productId,
    productId: clay.productId,
  };

  it("parses compact pixel lines and checkout/cart shapes, and reads $.cart.lines[N]", () => {
    expect(
      parseIngestLines([
        {productId: clay.productId, variantId: clay.variantId, quantity: 1},
      ]),
    ).toEqual([clay]);
    expect(
      parseIngestLines({
        lineItems: [
          {
            quantity: 1,
            variant: {id: clay.variantId, product: {id: clay.productId}},
          },
        ],
      }),
    ).toEqual([clay]);
    expect(
      parseIngestLines({
        lines: [{quantity: 1, merchandise: {id: clay.variantId, product: {id: clay.productId}}}],
      }),
    ).toEqual([clay]);
    expect(parseCartLineTargetIndex("$.cart.lines[0]")).toBe(0);
    expect(parseCartLineTargetIndex("cart.lines[2]")).toBe(2);
    expect(parseCartLineTargetIndex("gid://shopify/Product/123")).toBeNull();
  });

  it("parses bare numeric product and variant ids from an older pixel and matches the rule line", () => {
    // 10:27 UTC real checkout: pixel sent one line with numeric ids; the old
    // parser joined them into one string and lost both, so Quantity fell back to 0.
    const lines = parseIngestLines([
      {productId: "8294556925996", variantId: "44999001111", quantity: 1},
    ]);
    expect(lines).toEqual([
      {
        productId: "gid://shopify/Product/8294556925996",
        variantId: "gid://shopify/ProductVariant/44999001111",
        quantity: 1,
      },
    ]);
    const rule = {targetType: "product", targetId: "gid://shopify/Product/8294556925996", productId: null};
    const line = matchLineToRule(lines, rule, "$.cart.lines[0]");
    expect(line?.quantity).toBe(1);
    const ids = resolvePayloadIds({line, rule});
    expect(ids).toEqual({
      productId: "gid://shopify/Product/8294556925996",
      variantId: "gid://shopify/ProductVariant/44999001111",
      quantity: 1,
    });
    expect(toResourceGid("8294556925996", "Product")).toBe("gid://shopify/Product/8294556925996");
    expect(toResourceGid("gid://shopify/ProductVariant/7", "Product")).toBeNull();
    expect(toResourceGid("abc", "Product")).toBeNull();
  });

  it("keeps lines out of the HMAC canonical so existing signatures still verify", () => {
    const body = {
      shop: "withly-production-test-store.myshopify.com",
      alertType: "CHECKOUT_ERROR",
      message: "Clay Purifying Mask requires a minimum quantity of 3.",
      target: "$.cart.lines[0]",
      quantity: "",
      timestamp: "1700000000000",
      lines: [{productId: clay.productId, variantId: clay.variantId, quantity: 1}],
    };
    const parsed = parseIngestBody(body);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.parsed.lines).toEqual([clay]);
    expect(parsed.canonical).toBe(
      canonicalIngestString({
        timestamp: "1700000000000",
        shop: body.shop,
        alertType: "CHECKOUT_ERROR",
        message: body.message,
        target: "$.cart.lines[0]",
        quantity: "",
      }),
    );
  });

  it("takes product id, variant id and quantity from the line that matches the rule", () => {
    const line = matchLineToRule([other, clay], clayRule, "$.cart.lines[1]");
    expect(line).toEqual(clay);
    const payload = buildFlowPayload({
      ruleId: clayRule.id,
      ruleName: clayRule.title,
      productId: line?.productId,
      variantId: line?.variantId,
      quantity: line?.quantity,
      alertType: "CHECKOUT_ERROR",
      message: "Clay Purifying Mask requires a minimum quantity of 3.",
    });
    expect(payload["Product id"]).toBe(clay.productId);
    expect(payload["Product id"]).not.toContain("[redacted]");
    expect(payload.Quantity).toBe(1);
    expect(payload["Rule name"]).toBe("QA Flow block test");
  });

  it("always sends every required Flow field, using unknown / 0 when no line matches", () => {
    expect(matchLineToRule([other], clayRule, "$.cart.lines[0]")).toBeNull();
    expect(matchLineToRule([], clayRule, "$.cart.lines[0]")).toBeNull();
    const payload = buildFlowPayload({
      ruleId: clayRule.id,
      ruleName: clayRule.title,
      productId: UNKNOWN,
      variantId: null,
      quantity: 0,
      alertType: "CHECKOUT_ERROR",
      message: "Clay Purifying Mask requires a minimum quantity of 3.",
    });
    expect(Object.keys(payload).sort()).toEqual(
      ["Alert type", "Message", "Product id", "Quantity", "Rule id", "Rule name"],
    );
    expect(payload["Product id"]).toBe(UNKNOWN);
    expect(payload.Quantity).toBe(UNKNOWN_QUANTITY);
  });

  it("uses the alert target index when the rule is not yet resolved but a line is present", () => {
    expect(matchLineToRule([clay, other], null, "$.cart.lines[0]")).toEqual(clay);
  });

  it("fills product id from the matched rule when no checkout line is present, and sends 0 for unknown quantity", () => {
    const ids = resolvePayloadIds({
      line: null,
      rule: clayRule,
      parsedProductId: UNKNOWN,
      parsedVariantId: null,
      parsedQuantity: 0,
    });
    expect(ids.productId).toBe(clay.productId);
    expect(ids.quantity).toBeNull();
    const payload = buildFlowPayload({
      ruleId: clayRule.id,
      ruleName: clayRule.title,
      productId: ids.productId,
      variantId: ids.variantId,
      quantity: ids.quantity,
      alertType: "CHECKOUT_ERROR",
      message: "Clay Purifying Mask requires a minimum quantity of 3.",
    });
    expect(payload["Product id"]).toBe(clay.productId);
    expect(payload.Quantity).toBe(UNKNOWN_QUANTITY);
  });

  it("uses a variant-targeted rule's target id when no line is present", () => {
    const ids = resolvePayloadIds({
      line: null,
      rule: {
        targetType: "variant",
        targetId: clay.variantId,
        productId: clay.productId,
      },
    });
    expect(ids.variantId).toBe(clay.variantId);
    expect(ids.productId).toBe(clay.productId);
  });
});
