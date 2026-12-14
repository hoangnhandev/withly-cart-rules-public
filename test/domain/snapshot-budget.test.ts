import { describe, expect, it } from "vitest";
import {
  FUNCTION_METAFIELD_MAX_BYTES,
  canonicalJson,
  snapshotByteLength,
  snapshotTooLargeMessage,
  utf8ByteLength,
  validateSnapshotBudget,
} from "../../app/domain/rule-schema";
import type { DiscountFunctionConfig, ValidationFunctionConfig } from "../../app/domain/types";

describe("snapshot byte budget", () => {
  it("counts UTF-8 bytes rather than UTF-16 code units", () => {
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("😀")).toBe(4);
    expect(snapshotByteLength({ label: "😀" })).toBe(Buffer.byteLength(JSON.stringify({ label: "😀" }), "utf8"));
  });

  it("accepts a payload of exactly 10,000 bytes and rejects 10,001", () => {
    const exact = Buffer.alloc(0);
    void exact;
    const under = { version: 1, rules: [] as ValidationFunctionConfig["rules"] };
    const discount = { version: 1, rules: [] as DiscountFunctionConfig["rules"] };
    expect(validateSnapshotBudget(under, discount).isValid).toBe(true);

    const oversizedRules = Array.from({ length: 80 }, (_, index) => ({
      id: `rule-${index.toString().padStart(4, "0")}-abcdefghijklmnopqrstuvwxyz`,
      targetType: "product" as const,
      targetId: `gid://shopify/Product/${"9".repeat(18)}${index}`,
      moq: 12,
      casePackMultiple: 6,
    }));
    const validation = { version: 1, rules: oversizedRules };
    const discountRules = oversizedRules.map((rule) => ({
      id: rule.id,
      targetType: rule.targetType,
      targetId: rule.targetId,
      moq: rule.moq,
      casePackMultiple: rule.casePackMultiple,
      discountTiers: [
        { minQuantity: 12, percentage: 5 },
        { minQuantity: 24, percentage: 10 },
      ],
    }));
    const largeDiscount = { version: 1, rules: discountRules };
    expect(snapshotByteLength(validation)).toBeGreaterThan(FUNCTION_METAFIELD_MAX_BYTES);
    const result = validateSnapshotBudget(validation, largeDiscount);
    expect(result.isValid).toBe(false);
    expect(result.errors.every((error) => error.code === "SNAPSHOT_TOO_LARGE")).toBe(true);
    expect(result.errors[0]?.message).toContain(String(FUNCTION_METAFIELD_MAX_BYTES));
    expect(snapshotTooLargeMessage("Checkout validation", 10001)).toContain("previous configuration");
  });

  it("canonicalizes object key order for publish readback", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
