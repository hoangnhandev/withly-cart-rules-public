import { describe, it, expect } from "vitest";
import { formatTiers, parseTiers } from "../extensions/product-rules-action/src/tiers";

describe("action extension tier text", () => {
  it("round-trips sorted tiers", () => {
    expect(formatTiers([{ minQuantity: 48, percentage: 15 }, { minQuantity: 24, percentage: 10 }])).toBe("24:10, 48:15");
    expect(parseTiers("24:10, 48 = 15%")).toEqual({ ok: true, tiers: [{ minQuantity: 24, percentage: 10 }, { minQuantity: 48, percentage: 15 }] });
  });
  it("treats blank as no tiers and rejects junk", () => {
    expect(parseTiers("  ")).toEqual({ ok: true, tiers: [] });
    expect(parseTiers("24-10")).toMatchObject({ ok: false });
  });
});
