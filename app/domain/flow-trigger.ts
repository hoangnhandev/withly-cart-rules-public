/**
 * Pure helpers for the checkout-blocked Shopify Flow trigger.
 * No I/O. The pixel ingest route and tests share this module.
 */
import {createHmac, randomBytes, timingSafeEqual} from "node:crypto";


export const FLOW_TRIGGER_HANDLE = "checkout-blocked-by-rule";

export const ALLOWED_ALERT_TYPES = ["CHECKOUT_ERROR", "MERCHANDISE_ERROR"] as const;
export type AllowedAlertType = (typeof ALLOWED_ALERT_TYPES)[number];

export const MAX_MESSAGE_CHARS = 500;
export const MAX_PAYLOAD_BYTES = 50_000;
export const TIMESTAMP_SKEW_MS = 5 * 60 * 1000;
export const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
export const RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const RATE_LIMIT_MAX_PER_SHOP = 30;

export const UNKNOWN = "unknown";
/** Sent as Flow "Quantity" when the blocked line quantity could not be read. */
export const UNKNOWN_QUANTITY = 0;

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(?<!\w)(?:\+?\d[\d\s().-]{7,}\d)/g;
const CARD_RE = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;

const MIN_QTY_RE = /requires a minimum quantity of (\d+)/i;
const PACK_QTY_RE = /must be ordered in multiples of (\d+)/i;
const PRODUCT_GID_RE = /gid:\/\/shopify\/Product\/(\d+)/i;
const VARIANT_GID_RE = /gid:\/\/shopify\/ProductVariant\/(\d+)/i;
const NUMERIC_ID_RE = /^(\d{5,})$/;
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

export type RuleMatchInput = {
  id: string;
  title: string;
  status: string;
  targetType: string;
  targetId: string;
  productId: string | null;
  moq: number;
  casePackMultiple: number;
};

export type IngestLine = {
  productId: string | null;
  variantId: string | null;
  quantity: number;
};

export type ParsedIngest = {
  shop: string;
  alertType: AllowedAlertType;
  message: string;
  target: string;
  quantity: number;
  productId: string;
  variantId: string | null;
  timestamp: number;
  lines: IngestLine[];
};

export const MAX_INGEST_LINES = 50;
export const CART_LINE_TARGET_RE = /(?:\$\.)?cart\.lines\[(\d+)\]/i;

export function isAllowedAlertType(value: unknown): value is AllowedAlertType {
  return typeof value === "string" && (ALLOWED_ALERT_TYPES as readonly string[]).includes(value);
}

export function isShopDomain(value: unknown): value is string {
  return typeof value === "string" && SHOP_RE.test(value.trim());
}

export function redactPii(value: string): string {
  return value
    .replace(EMAIL_RE, "[redacted]")
    .replace(PHONE_RE, "[redacted]")
    .replace(CARD_RE, "[redacted]");
}

export function sanitizeMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  const collapsed = value.replace(/\s+/g, " ").trim();
  const redacted = redactPii(collapsed);
  if (redacted.length <= MAX_MESSAGE_CHARS) return redacted;
  return `${redacted.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
}

export function parseQuantity(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1_000_000) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed.includes("@") || /[a-zA-Z]/.test(trimmed)) return 0;
    const n = Number(trimmed);
    if (Number.isFinite(n) && n >= 0 && n <= 1_000_000) return n;
  }
  return 0;
}

export function extractResourceIds(source: string | null | undefined): {
  productId: string;
  variantId: string | null;
} {
  const text = source ?? "";
  const product = text.match(PRODUCT_GID_RE);
  const variant = text.match(VARIANT_GID_RE);
  if (product) {
    return {
      productId: `gid://shopify/Product/${product[1]}`,
      variantId: variant ? `gid://shopify/ProductVariant/${variant[1]}` : null,
    };
  }
  if (variant) {
    return {productId: UNKNOWN, variantId: `gid://shopify/ProductVariant/${variant[1]}`};
  }
  const numeric = text.trim().match(NUMERIC_ID_RE);
  if (numeric) {
    return {productId: `gid://shopify/Product/${numeric[1]}`, variantId: null};
  }
  return {productId: UNKNOWN, variantId: null};
}

export function sameShopifyId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const na = numericId(a);
  const nb = numericId(b);
  if (na && nb) return na === nb;
  return a === b;
}

function numericId(value: string): string | null {
  const gid = value.match(/\/(\d+)\s*$/);
  if (gid) return gid[1];
  if (NUMERIC_ID_RE.test(value.trim())) return value.trim();
  return null;
}

export function looksLikeCartRuleBlock(message: string): boolean {
  return MIN_QTY_RE.test(message) || PACK_QTY_RE.test(message);
}

/** Index from a Shopify Functions target such as `$.cart.lines[0]`. */
export function parseCartLineTargetIndex(target: string): number | null {
  const match = target.match(CART_LINE_TARGET_RE);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) && index >= 0 ? index : null;
}

/** Normalize checkout lineItems / cart lines / compact pixel lines. No titles or buyer data. */
export function parseIngestLines(raw: unknown): IngestLine[] {
  const items = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? Array.isArray((raw as {lineItems?: unknown}).lineItems)
        ? (raw as {lineItems: unknown[]}).lineItems
        : Array.isArray((raw as {lines?: unknown}).lines)
          ? (raw as {lines: unknown[]}).lines
          : []
      : [];
  const lines: IngestLine[] = [];
  for (const item of items) {
    if (lines.length >= MAX_INGEST_LINES) break;
    const line = normalizeIngestLine(item);
    if (line) lines.push(line);
  }
  return lines;
}

function normalizeIngestLine(item: unknown): IngestLine | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  const variant = asRecord(record.variant) ?? asRecord(record.merchandise);
  const product = asRecord(variant?.product) ?? asRecord(record.product);
  const rawProduct = firstRawId(record.productId, record.product_id, product?.id);
  const rawVariant = firstRawId(record.variantId, record.variant_id, variant?.id);
  // Web pixel events carry plain numeric ids ("8294556925996"). Parse product
  // and variant separately so two numeric ids are never joined into one
  // unparseable string (that left lines without ids and Quantity at 0).
  let productId = toResourceGid(rawProduct, "Product");
  let variantId = toResourceGid(rawVariant, "ProductVariant");
  if (!productId && !variantId) {
    const ids = extractResourceIds([rawProduct, rawVariant].filter(Boolean).join(" "));
    productId = ids.productId !== UNKNOWN ? ids.productId : null;
    variantId = ids.variantId;
  }
  const quantity = parseQuantity(record.quantity);
  if (!productId && !variantId && quantity <= 0) return null;
  return {productId, variantId, quantity};
}

function firstRawId(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return String(Math.trunc(value));
    }
  }
  return "";
}

/** `gid://shopify/<type>/N` or a bare numeric id → `gid://shopify/<type>/N`. */
export function toResourceGid(
  value: string | null | undefined,
  type: "Product" | "ProductVariant",
): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const gid = text.match(new RegExp(`^gid://shopify/${type}/(\\d+)(?:\\?.*)?$`, "i"));
  if (gid) return `gid://shopify/${type}/${gid[1]}`;
  if (/^\d{1,20}$/.test(text)) return `gid://shopify/${type}/${text}`;
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export function lineMatchesRule(
  line: IngestLine,
  rule: Pick<RuleMatchInput, "targetType" | "targetId" | "productId">,
): boolean {
  if (rule.targetType === "variant") {
    return sameShopifyId(line.variantId, rule.targetId);
  }
  return (
    sameShopifyId(line.productId, rule.targetId) || sameShopifyId(line.productId, rule.productId)
  );
}

/**
 * Pick the checkout/cart line for the Flow payload. Prefer a line that
 * matches the already-resolved rule target; otherwise use `$.cart.lines[N]`
 * from the alert target. Return null when nothing matches — never invent
 * unknown / 0.
 */
export function matchLineToRule(
  lines: IngestLine[],
  rule: Pick<RuleMatchInput, "targetType" | "targetId" | "productId"> | null,
  target = "",
): IngestLine | null {
  if (!lines.length) return null;
  if (rule) {
    const matched = lines.filter((line) => lineMatchesRule(line, rule));
    if (matched.length === 1) return matched[0];
    if (matched.length > 1) {
      const index = parseCartLineTargetIndex(target);
      if (index != null && lines[index] && lineMatchesRule(lines[index], rule)) {
        return lines[index];
      }
      return matched[0];
    }
    return null;
  }
  const index = parseCartLineTargetIndex(target);
  if (index != null && lines[index]) return lines[index];
  return null;
}

/**
 * Choose product/variant/quantity for the Flow payload.
 * Prefer the matching checkout line; if there is no line, use the already
 * resolved rule target for ids. Quantity is only taken from a real line
 * (or a positive parsed quantity). Never invent "unknown" or 0.
 *
 * Shopify requires every field declared on a flow_trigger in the payload.
 * Product id can be filled from the rule; Quantity still needs a line.
 */
export function resolvePayloadIds(input: {
  line: IngestLine | null;
  rule: Pick<RuleMatchInput, "targetType" | "targetId" | "productId"> | null;
  parsedProductId?: string | null;
  parsedVariantId?: string | null;
  parsedQuantity?: number | null;
}): {productId: string | null; variantId: string | null; quantity: number | null} {
  if (input.line) {
    return {
      productId: input.line.productId,
      variantId: input.line.variantId,
      quantity: flowQuantity(input.line.quantity) ?? null,
    };
  }
  const fromParsed = flowProductId({
    productId: input.parsedProductId,
    variantId: input.parsedVariantId,
  });
  let productId = fromParsed;
  let variantId = isKnownResourceId(input.parsedVariantId) ? input.parsedVariantId : null;
  if (input.rule) {
    if (input.rule.targetType === "variant") {
      variantId = input.rule.targetId;
      productId = input.rule.productId ?? productId;
    } else {
      productId = input.rule.targetId || input.rule.productId || productId;
    }
  }
  return {
    productId: productId ?? null,
    variantId,
    quantity: flowQuantity(input.parsedQuantity) ?? null,
  };
}

export function matchBlockedRule(
  rules: RuleMatchInput[],
  input: {message: string; productId?: string | null; variantId?: string | null},
): {id: string; title: string} | null {
  const active = rules.filter((rule) => rule.status === "active");
  const ids = [input.productId, input.variantId].filter((id): id is string => Boolean(id) && id !== UNKNOWN);

  const minMatch = input.message.match(MIN_QTY_RE);
  const packMatch = input.message.match(PACK_QTY_RE);

  const idMatches = (rule: RuleMatchInput) =>
    ids.some((id) => sameShopifyId(id, rule.targetId) || sameShopifyId(id, rule.productId));

  let candidates = active;
  if (minMatch) {
    candidates = candidates.filter((rule) => rule.moq === Number(minMatch[1]));
  } else if (packMatch) {
    candidates = candidates.filter((rule) => rule.casePackMultiple === Number(packMatch[1]));
  } else {
    return null;
  }

  if (ids.length > 0) {
    const tight = candidates.filter(idMatches);
    if (tight.length === 1) return {id: tight[0].id, title: tight[0].title};
    if (tight.length > 1) {
      const exactTarget = tight.filter((rule) => ids.some((id) => sameShopifyId(id, rule.targetId)));
      if (exactTarget.length === 1) return {id: exactTarget[0].id, title: exactTarget[0].title};
      return {id: tight[0].id, title: tight[0].title};
    }
  }

  if (candidates.length === 1) return {id: candidates[0].id, title: candidates[0].title};
  if (candidates.length > 1) return {id: candidates[0].id, title: candidates[0].title};
  return null;
}

export function canonicalIngestString(input: {
  timestamp: string;
  shop: string;
  alertType: string;
  message: string;
  target: string;
  quantity: string;
}): string {
  return [
    input.timestamp,
    input.shop,
    input.alertType,
    input.message,
    input.target,
    input.quantity,
  ].join(".");
}

export function isTimestampFresh(timestampMs: number, nowMs: number, skewMs = TIMESTAMP_SKEW_MS): boolean {
  return Number.isFinite(timestampMs) && Math.abs(nowMs - timestampMs) <= skewMs;
}

export function dedupeKey(input: {
  shop: string;
  ruleId: string;
  productId: string;
  message: string;
  windowStartMs: number;
}): string {
  return [input.shop, input.ruleId, input.productId, input.message, String(input.windowStartMs)].join("|");
}

export function dedupeWindowStart(nowMs: number, windowMs = DEDUPE_WINDOW_MS): number {
  return Math.floor(nowMs / windowMs) * windowMs;
}

export type FlowPayload = {
  "Rule id": string;
  "Rule name": string;
  "Product id": string;
  Quantity: number;
  "Alert type": string;
  Message: string;
};

export function isKnownResourceId(value: string | null | undefined): value is string {
  return Boolean(value && value !== UNKNOWN);
}

/** Prefer a product GID; fall back to a variant GID. Never return "unknown". */
export function flowProductId(input: {
  productId?: string | null;
  variantId?: string | null;
}): string | null {
  if (isKnownResourceId(input.productId)) return input.productId;
  if (isKnownResourceId(input.variantId)) return input.variantId;
  return null;
}

export function flowQuantity(value: number | null | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  if (value > 1_000_000) return undefined;
  return value;
}

export function buildFlowPayload(input: {
  ruleId: string | null;
  ruleName: string | null;
  productId?: string | null;
  variantId?: string | null;
  quantity?: number | null;
  alertType: string;
  message: string;
}): FlowPayload {
  // Shopify Flow rejects a flowTriggerReceive payload that is missing any
  // field declared on the flow_trigger extension, so every key is always
  // present. When the blocked line could not be read, Product id is
  // "unknown" and Quantity is 0 (documented on the trigger fields).
  const productId = flowProductId(input);
  const quantity = flowQuantity(input.quantity);
  const payload: FlowPayload = {
    "Rule id": clipField(input.ruleId ?? UNKNOWN),
    "Rule name": clipField(input.ruleName ?? UNKNOWN),
    "Product id": productId ? clipResourceId(productId) : UNKNOWN,
    Quantity: quantity ?? UNKNOWN_QUANTITY,
    "Alert type": clipField(input.alertType),
    Message: sanitizeMessage(input.message),
  };
  const size = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (size > MAX_PAYLOAD_BYTES) {
    payload.Message = sanitizeMessage(payload.Message.slice(0, 200));
  }
  return payload;
}

function clipField(value: string): string {
  const redacted = redactPii(value).slice(0, 200);
  return redacted.trim() || UNKNOWN;
}

/** Resource GIDs are not buyer PII. Do not run the card-number redactor on them
 *  (Shopify product ids are often 13+ digits and would become "[redacted]"). */
function clipResourceId(value: string): string {
  const trimmed = value.trim().slice(0, 200);
  return trimmed;
}

export type IngestParseResult =
  | {ok: true; parsed: ParsedIngest; canonical: string}
  | {ok: false; error: "invalid"};

export function parseIngestBody(body: unknown): IngestParseResult {
  if (!body || typeof body !== "object") return {ok: false, error: "invalid"};
  const record = body as Record<string, unknown>;
  const shop = typeof record.shop === "string" ? record.shop.trim() : "";
  if (!isShopDomain(shop)) return {ok: false, error: "invalid"};
  if (!isAllowedAlertType(record.alertType)) return {ok: false, error: "invalid"};
  const message = typeof record.message === "string" ? record.message : "";
  const target = typeof record.target === "string" ? record.target : "";
  const quantityRaw = record.quantity == null ? "" : String(record.quantity);
  const timestampRaw = typeof record.timestamp === "string" ? record.timestamp : "";
  const timestamp = Number(timestampRaw);
  if (!Number.isFinite(timestamp)) return {ok: false, error: "invalid"};

  const fromTarget = extractResourceIds(target);
  const fromExplicit = extractResourceIds(typeof record.productId === "string" ? record.productId : "");
  const productId = fromTarget.productId !== UNKNOWN ? fromTarget.productId : fromExplicit.productId;
  const variantId = fromTarget.variantId ?? fromExplicit.variantId;
  const lines = parseIngestLines(record.lines ?? record.lineItems);

  return {
    ok: true,
    parsed: {
      shop,
      alertType: record.alertType,
      message: sanitizeMessage(message),
      target: redactPii(target).slice(0, 300),
      quantity: parseQuantity(record.quantity),
      productId,
      variantId,
      timestamp,
      lines,
    },
    canonical: canonicalIngestString({
      timestamp: timestampRaw,
      shop,
      alertType: record.alertType,
      message,
      target,
      quantity: quantityRaw,
    }),
  };
}

export function signIngestCanonical(token: string, canonical: string): string {
  return createHmac("sha256", token).update(canonical).digest("hex");
}

export function signaturesMatch(expectedHex: string, providedHex: string): boolean {
  if (!expectedHex || !providedHex) return false;
  try {
    const a = Buffer.from(expectedHex, "hex");
    const b = Buffer.from(providedHex, "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function newIngestToken(): string {
  return randomBytes(32).toString("hex");
}
