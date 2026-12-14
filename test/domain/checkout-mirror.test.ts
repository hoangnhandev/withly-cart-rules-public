import { describe, it, expect } from "vitest";
import { buildCheckoutMirror, CHECKOUT_MIRROR_MAX_BYTES, mirrorKey } from "../../app/domain/checkout-mirror";
import type { DiscountFunctionConfig, ValidationFunctionConfig } from "../../app/domain/types";

const P = (n: number) => `gid://shopify/Product/${n}`;
const V = (n: number) => `gid://shopify/ProductVariant/${n}`;

function configs(count: number, tiers = 2): [ValidationFunctionConfig, DiscountFunctionConfig] {
  const v: ValidationFunctionConfig = { version: 1, rules: [] };
  const d: DiscountFunctionConfig = { version: 1, rules: [] };
  for (let i = 0; i < count; i++) {
    const id = `rule-${i}`;
    v.rules.push({ id, targetType: "product", targetId: P(9_000_000_000 + i), moq: 6, casePackMultiple: 3 });
    d.rules.push({
      id,
      targetType: "product",
      targetId: P(9_000_000_000 + i),
      moq: 6,
      casePackMultiple: 3,
      discountTiers: Array.from({ length: tiers }, (_, k) => ({ minQuantity: 12 * (k + 1), percentage: 5 * (k + 1) })),
    } as DiscountFunctionConfig["rules"][number]);
  }
  return [v, d];
}

describe("checkout mirror", () => {
  it("keys product and variant gids compactly", () => {
    expect(mirrorKey(P(12))).toBe("p12");
    expect(mirrorKey(V(34))).toBe("v34");
    expect(mirrorKey("gid://shopify/Collection/1")).toBeNull();
  });

  it("contains only min, multiple and sorted tiers per target (no ids or titles)", () => {
    const v: ValidationFunctionConfig = {
      version: 1,
      rules: [
        { id: "secret-rule-id", targetType: "product", targetId: P(1), moq: 12, casePackMultiple: 6 },
        { id: "r2", targetType: "variant", targetId: V(2), productId: P(9), moq: 2, casePackMultiple: 1 },
      ],
    };
    const d: DiscountFunctionConfig = {
      version: 1,
      rules: [
        {
          id: "secret-rule-id",
          targetType: "product",
          targetId: P(1),
          moq: 12,
          casePackMultiple: 6,
          discountTiers: [{ minQuantity: 48, percentage: 15 }, { minQuantity: 24, percentage: 10 }],
        } as DiscountFunctionConfig["rules"][number],
      ],
    };
    const built = buildCheckoutMirror(v, d);
    expect(built.mirror).toEqual({ v: 1, r: { p1: { m: 12, x: 6, t: [[24, 10], [48, 15]] }, v2: { m: 2, x: 1 } } });
    expect(built.value).not.toContain("secret-rule-id");
    expect(built.truncated).toBe(0);
  });

  it("is deterministic regardless of rule order", () => {
    const [v, d] = configs(20);
    const a = buildCheckoutMirror(v, d).value;
    const b = buildCheckoutMirror({ ...v, rules: [...v.rules].reverse() }, { ...d, rules: [...d.rules].reverse() }).value;
    expect(a).toBe(b);
  });

  it("truncates a large rule set by whole entries, stays under the limit and reports the count", () => {
    const [v, d] = configs(1500, 4);
    const built = buildCheckoutMirror(v, d);
    expect(built.bytes).toBeLessThanOrEqual(CHECKOUT_MIRROR_MAX_BYTES);
    expect(built.truncated).toBeGreaterThan(0);
    const kept = Object.keys(built.mirror.r);
    expect(kept.length + built.truncated).toBe(1500);
    expect(built.mirror.truncated).toBe(built.truncated);
    // Whole entries only, and the kept ones are the first keys in sorted order.
    const parsed = JSON.parse(built.value);
    for (const key of kept) expect(parsed.r[key]).toEqual({ m: 6, x: 3, t: [[12, 5], [24, 10], [36, 15], [48, 20]] });
    const allKeys = v.rules.map((r) => mirrorKey(r.targetId)!).sort();
    expect(kept).toEqual(allKeys.slice(0, kept.length));
    // Same input, same truncation.
    expect(buildCheckoutMirror(v, d).value).toBe(built.value);
  });

  it("fits exactly at the boundary without a truncated marker", () => {
    const [v, d] = configs(3);
    const full = buildCheckoutMirror(v, d);
    const exact = buildCheckoutMirror(v, d, full.bytes);
    expect(exact.truncated).toBe(0);
    expect(exact.value).toBe(full.value);
    const smaller = buildCheckoutMirror(v, d, full.bytes - 1);
    expect(smaller.truncated).toBeGreaterThan(0);
    expect(smaller.bytes).toBeLessThanOrEqual(full.bytes - 1);
  });
});
