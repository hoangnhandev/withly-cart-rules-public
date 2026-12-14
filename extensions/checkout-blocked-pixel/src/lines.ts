/**
 * Collect product/variant ids and quantities from checkout or cart context.
 * Titles, emails, addresses and other buyer data are not included.
 */

export type PixelLine = {
  productId?: string;
  variantId?: string;
  quantity: number;
};

const MAX_LINES = 50;

export function collectCheckoutLines(sources: unknown[]): PixelLine[] {
  for (const source of sources) {
    const items = listLineItems(source);
    const lines: PixelLine[] = [];
    for (const item of items) {
      if (lines.length >= MAX_LINES) break;
      const line = normalizeLine(item);
      if (line) lines.push(line);
    }
    if (lines.length) return lines;
  }
  return [];
}

function listLineItems(source: unknown): unknown[] {
  if (Array.isArray(source)) return source;
  if (!source || typeof source !== "object") return [];
  const record = source as Record<string, unknown>;
  if (Array.isArray(record.lineItems)) return record.lineItems;
  if (Array.isArray(record.lines)) return record.lines;
  if (record.data && typeof record.data === "object") {
    return listLineItems(record.data);
  }
  if (record.checkout && typeof record.checkout === "object") {
    return listLineItems(record.checkout);
  }
  if (record.cart && typeof record.cart === "object") {
    return listLineItems(record.cart);
  }
  return [];
}

function normalizeLine(item: unknown): PixelLine | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  const variant = asRecord(record.variant) ?? asRecord(record.merchandise);
  const product = asRecord(variant?.product) ?? asRecord(record.product);
  const productId = toGid(firstId(record.productId, record.product_id, product?.id), "Product");
  const variantId = toGid(firstId(record.variantId, record.variant_id, variant?.id), "ProductVariant");
  const quantity = Number(record.quantity);
  if (!productId && !variantId) return null;
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const line: PixelLine = {quantity};
  if (productId) line.productId = productId;
  if (variantId) line.variantId = variantId;
  return line;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function firstId(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return String(Math.trunc(value));
    }
  }
  return undefined;
}

/** Pixel events carry bare numeric ids; send Admin-style GIDs so the server
 *  can match the line to the Cart Rule target. */
function toGid(value: string | undefined, type: "Product" | "ProductVariant"): string | undefined {
  if (!value) return undefined;
  return /^\d+$/.test(value) ? `gid://shopify/${type}/${value}` : value;
}
