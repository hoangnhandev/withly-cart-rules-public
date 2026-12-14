/**
 * Pure logic for the cart-line message. Reads the $app:checkout_rules mirror
 * ({ v, r: { "p<id>"|"v<id>": { m, x, t? } } }). Anything missing or malformed
 * yields null so the extension renders nothing.
 */
export interface MirrorEntry {
  m: number;
  x: number;
  t?: [number, number][];
}

export type CartLineMessage =
  | { kind: "minimum"; min: number; more: number }
  | { kind: "multiple"; multiple: number; lower: number; higher: number }
  | { kind: "nextTier"; more: number; percent: number }
  | { kind: "tierApplied"; percent: number };

const GID = /^gid:\/\/shopify\/(Product|ProductVariant)\/(\d+)$/;

function key(gid: string | undefined | null): string | null {
  const match = gid ? GID.exec(gid) : null;
  return match ? `${match[1] === "Product" ? "p" : "v"}${match[2]}` : null;
}

function isEntry(value: unknown): value is MirrorEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  return Number.isInteger(e.m) && (e.m as number) >= 1 && Number.isInteger(e.x) && (e.x as number) >= 1;
}

export function parseMirror(raw: unknown): Record<string, MirrorEntry> | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const r = (value as { r?: unknown }).r;
  return r && typeof r === "object" ? (r as Record<string, MirrorEntry>) : null;
}

/** Same matching as the validation Function: a variant rule, else the product rule. */
export function entryForLine(
  rules: Record<string, MirrorEntry> | null,
  variantId: string | undefined | null,
  productId: string | undefined | null,
): MirrorEntry | null {
  if (!rules) return null;
  for (const k of [key(variantId), key(productId)]) {
    if (k && isEntry(rules[k])) return rules[k];
  }
  return null;
}

export function cartLineMessage(entry: MirrorEntry | null, quantity: number): CartLineMessage | null {
  if (!entry || !Number.isFinite(quantity) || quantity < 1) return null;
  if (quantity < entry.m) return { kind: "minimum", min: entry.m, more: entry.m - quantity };
  if (entry.x > 1 && quantity % entry.x !== 0) {
    const lower = Math.floor(quantity / entry.x) * entry.x;
    return { kind: "multiple", multiple: entry.x, lower: lower >= entry.m ? lower : 0, higher: lower + entry.x };
  }
  const tiers = Array.isArray(entry.t)
    ? entry.t.filter((t) => Array.isArray(t) && t[0] >= 1 && t[1] > 0).sort((a, b) => a[0] - b[0])
    : [];
  const next = tiers.find((t) => t[0] > quantity);
  const current = [...tiers].reverse().find((t) => t[0] <= quantity);
  if (next) return { kind: "nextTier", more: next[0] - quantity, percent: next[1] };
  if (current) return { kind: "tierApplied", percent: current[1] };
  return null;
}
