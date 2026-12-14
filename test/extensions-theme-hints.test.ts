import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { cartLineMessage, type MirrorEntry } from "../extensions/checkout-cart-line-rules/src/message";

const root = resolve(__dirname, "../extensions");
const asset = readFileSync(resolve(root, "cart-theme-hints/assets/cart-hints.js"), "utf8");

interface Hints {
  entryFor: (rules: unknown, variantId: unknown, productId: unknown) => MirrorEntry | null;
  message: (e: MirrorEntry | null, q: number) => { kind: string; tone: string; vars: Record<string, number> } | null;
  format: (tpl: string, vars: Record<string, number>) => string;
}

/** The storefront asset is a plain script; without a document it only exposes its pure helpers. */
function loadAsset(): Hints {
  const window: { WithlyCartHints?: Hints } = {};
  runInNewContext(asset, { window });
  return window.WithlyCartHints!;
}

const kindMap: Record<string, string> = {
  minimum: "minimum",
  multiple: "multiple",
  nextTier: "next_tier",
  tierApplied: "tier_applied",
};

describe("theme cart hints asset", () => {
  const hints = loadAsset();

  it("stays small (Built for Shopify storefront budget)", () => {
    expect(Buffer.byteLength(asset)).toBeLessThan(10_000);
  });

  it("matches the variant rule first, else the product rule, and ignores malformed entries", () => {
    const rules = { p1: { m: 12, x: 6 }, v22: { m: 3, x: 1 }, p9: { m: "x", x: 1 } };
    expect(hints.entryFor(rules, 22, 1)).toEqual({ m: 3, x: 1 });
    expect(hints.entryFor(rules, 99, 1)?.m).toBe(12);
    expect(hints.entryFor(rules, 99, 2)).toBeNull();
    expect(hints.entryFor(rules, 99, 9)).toBeNull();
    expect(hints.entryFor(null, 1, 1)).toBeNull();
    expect(hints.message(null, 5)).toBeNull();
    expect(hints.message({ m: 2, x: 1 }, 0)).toBeNull();
  });

  it("gives the same message as the checkout extension for every quantity", () => {
    const entries: MirrorEntry[] = [
      { m: 12, x: 6, t: [[24, 10]] },
      { m: 12, x: 6, t: [[48, 15], [24, 10]] },
      { m: 1, x: 1, t: [[10, 5], [25, 10], [50, 15]] },
      { m: 6, x: 6, t: [[12, 5], [24, 10]] },
      { m: 5, x: 4 },
      { m: 3, x: 1 },
    ];
    for (const e of entries) {
      for (let q = 1; q <= 60; q++) {
        const want = cartLineMessage(e, q);
        const got = hints.message(e, q);
        if (!want) {
          expect(got, `${JSON.stringify(e)} q=${q}`).toBeNull();
          continue;
        }
        const kind = want.kind === "multiple" && !want.lower ? "multiple_no_lower" : kindMap[want.kind];
        expect(got?.kind, `${JSON.stringify(e)} q=${q}`).toBe(kind);
        const vars: Record<string, unknown> = { ...want };
        delete vars.kind;
        if (kind === "multiple_no_lower") delete vars.lower;
        if (kind === "minimum") expect(got?.vars).toEqual({ min: vars.min, more: vars.more });
        else expect(got?.vars).toEqual(vars);
      }
    }
  });

  it("reproduces the Cart P2 checkout copy for the 12/6/24→10% rule", () => {
    const copy = JSON.parse(readFileSync(resolve(root, "cart-theme-hints/locales/en.default.json"), "utf8")).cart_hints;
    const tpl = (k: string) => String(copy[k]).replace(/\{\{\s*(\w+)\s*\}\}/g, "%$1%");
    const e = { m: 12, x: 6, t: [[24, 10]] as [number, number][] };
    const say = (q: number) => {
      const m = hints.message(e, q)!;
      return hints.format(tpl(m.kind), m.vars);
    };
    expect(say(5)).toBe("Minimum order is 12. Add 7 more.");
    expect(say(14)).toBe("Sold in multiples of 6. Change the quantity to 12 or 18.");
    expect(say(12)).toBe("Add 12 more to get 10% off.");
    expect(say(24)).toBe("10% wholesale discount applied.");
    expect(hints.format(tpl("multiple_no_lower"), { multiple: 4, higher: 8 })).toBe(
      "Sold in multiples of 4. Change the quantity to 8.",
    );
  });

  it("uses the same copy as the checkout cart-line extension", () => {
    const theme = JSON.parse(readFileSync(resolve(root, "cart-theme-hints/locales/en.default.json"), "utf8")).cart_hints;
    const checkout = JSON.parse(readFileSync(resolve(root, "checkout-cart-line-rules/locales/en.default.json"), "utf8"));
    const norm = (s: string) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, "{$1}");
    expect(norm(theme.minimum)).toBe(norm(checkout.minimum));
    expect(norm(theme.multiple)).toBe(norm(checkout.multiple));
    expect(norm(theme.multiple_no_lower)).toBe(norm(checkout.multipleNoLower));
    expect(norm(theme.next_tier)).toBe(norm(checkout.nextTier));
    expect(norm(theme.tier_applied)).toBe(norm(checkout.tierApplied));
  });
});
