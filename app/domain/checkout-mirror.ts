/**
 * Buyer-facing mirror of the active Function config for the Checkout UI
 * extension. Checkout UI extensions cannot read the validation/discount owner
 * metafields the Functions use, so the same derived snapshots are copied into
 * an app-owned shop metafield ($app:checkout_rules).
 *
 * Contents are limited to what the cart-line message needs: per product or
 * variant id the minimum quantity, the multiple and the discount tiers.
 * No rule ids, titles, notes, status or other merchant-internal fields.
 */
import type { DiscountFunctionConfig, ValidationFunctionConfig } from "./types";

export const CHECKOUT_MIRROR_NAMESPACE = "$app";
export const CHECKOUT_MIRROR_KEY = "checkout_rules";
export const CHECKOUT_MIRROR_VERSION = 1;
/** Same conservative budget as the Function metafields. */
export const CHECKOUT_MIRROR_MAX_BYTES = 10_000;

/** m = minimum quantity, x = multiple, t = [[minQuantity, percentage], ...] ascending. */
export interface CheckoutMirrorEntry {
  m: number;
  x: number;
  t?: [number, number][];
}

export interface CheckoutMirror {
  v: number;
  /** Keys: "p<productNumericId>" or "v<variantNumericId>". */
  r: Record<string, CheckoutMirrorEntry>;
  /** Present only when entries were dropped to fit the size budget. */
  truncated?: number;
}

const GID = /^gid:\/\/shopify\/(Product|ProductVariant)\/(\d+)$/;

export function mirrorKey(gid: string): string | null {
  const match = GID.exec(gid);
  if (!match) return null;
  return `${match[1] === "Product" ? "p" : "v"}${match[2]}`;
}

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export interface BuiltMirror {
  mirror: CheckoutMirror;
  value: string;
  bytes: number;
  truncated: number;
}

export function buildCheckoutMirror(
  validation: ValidationFunctionConfig,
  discount: DiscountFunctionConfig,
  maxBytes: number = CHECKOUT_MIRROR_MAX_BYTES,
): BuiltMirror {
  const entries = new Map<string, CheckoutMirrorEntry>();
  for (const rule of validation.rules) {
    const key = mirrorKey(rule.targetId);
    if (!key) continue;
    entries.set(key, { m: rule.moq, x: rule.casePackMultiple });
  }
  for (const rule of discount.rules) {
    const key = mirrorKey(rule.targetId);
    if (!key) continue;
    const tiers = [...(rule.discountTiers ?? [])]
      .sort((a, b) => a.minQuantity - b.minQuantity)
      .map((t) => [t.minQuantity, t.percentage] as [number, number]);
    const base = entries.get(key) ?? { m: rule.moq, x: rule.casePackMultiple };
    entries.set(key, tiers.length > 0 ? { ...base, t: tiers } : base);
  }

  // Deterministic order: sorted keys. Truncation drops whole entries from the end.
  const keys = [...entries.keys()].sort();
  const kept: Record<string, CheckoutMirrorEntry> = {};
  let truncated = 0;
  const envelope = (r: Record<string, CheckoutMirrorEntry>, t: number): CheckoutMirror =>
    t > 0 ? { v: CHECKOUT_MIRROR_VERSION, r, truncated: t } : { v: CHECKOUT_MIRROR_VERSION, r };
  // Reserve room for the "truncated" marker so the final value always fits.
  const reserve = byteLength(`,"truncated":${keys.length}`);
  let size = byteLength(JSON.stringify(envelope({}, 0)));
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const piece = `${Object.keys(kept).length > 0 ? "," : ""}${JSON.stringify(key)}:${JSON.stringify(entries.get(key))}`;
    const pieceBytes = byteLength(piece);
    const remaining = keys.length - i - 1;
    const budget = remaining > 0 ? maxBytes - reserve : maxBytes;
    if (size + pieceBytes > budget) {
      truncated = keys.length - i;
      break;
    }
    kept[key] = entries.get(key)!;
    size += pieceBytes;
  }
  const mirror = envelope(kept, truncated);
  const value = JSON.stringify(mirror);
  return { mirror, value, bytes: byteLength(value), truncated };
}
