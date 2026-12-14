import { describe, it, expect } from "vitest";
import { cartLineMessage, entryForLine, parseMirror } from "../extensions/checkout-cart-line-rules/src/message";

const rules = parseMirror(JSON.stringify({ v: 1, r: { p1: { m: 12, x: 6, t: [[48, 15], [24, 10]] }, v22: { m: 3, x: 1 } } }));

describe("checkout cart-line message", () => {
  it("renders nothing when the mirror is missing or malformed", () => {
    expect(parseMirror(undefined)).toBeNull();
    expect(parseMirror("{not json")).toBeNull();
    expect(entryForLine(null, "gid://shopify/ProductVariant/1", "gid://shopify/Product/1")).toBeNull();
    expect(cartLineMessage(null, 5)).toBeNull();
    expect(entryForLine(parseMirror('{"v":1,"r":{"p1":{"m":"x"}}}'), null, "gid://shopify/Product/1")).toBeNull();
  });
  it("prefers the variant rule, else the product rule", () => {
    expect(entryForLine(rules, "gid://shopify/ProductVariant/22", "gid://shopify/Product/1")).toEqual({ m: 3, x: 1 });
    expect(entryForLine(rules, "gid://shopify/ProductVariant/99", "gid://shopify/Product/1")?.m).toBe(12);
    expect(entryForLine(rules, "gid://shopify/ProductVariant/99", "gid://shopify/Product/2")).toBeNull();
  });
  it("explains minimum, multiple, next tier and applied tier", () => {
    const e = entryForLine(rules, null, "gid://shopify/Product/1");
    expect(cartLineMessage(e, 5)).toEqual({ kind: "minimum", min: 12, more: 7 });
    expect(cartLineMessage(e, 14)).toEqual({ kind: "multiple", multiple: 6, lower: 12, higher: 18 });
    expect(cartLineMessage(e, 12)).toEqual({ kind: "nextTier", more: 12, percent: 10 });
    expect(cartLineMessage(e, 30)).toEqual({ kind: "nextTier", more: 18, percent: 15 });
    expect(cartLineMessage(e, 48)).toEqual({ kind: "tierApplied", percent: 15 });
    expect(cartLineMessage({ m: 3, x: 1 }, 3)).toBeNull();
  });
});
