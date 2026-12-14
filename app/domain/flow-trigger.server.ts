import {createHash} from "node:crypto";
import prisma from "../db.server";
import {safeLogger} from "../logger.server";
import {unauthenticated} from "../shopify.server";
import {
  DEDUPE_WINDOW_MS,
  FLOW_TRIGGER_HANDLE,
  RATE_LIMIT_MAX_PER_SHOP,
  RATE_LIMIT_WINDOW_MS,
  UNKNOWN,
  UNKNOWN_QUANTITY,
  buildFlowPayload,
  dedupeKey,
  dedupeWindowStart,
  isTimestampFresh,
  looksLikeCartRuleBlock,
  matchBlockedRule,
  matchLineToRule,
  parseCartLineTargetIndex,
  resolvePayloadIds,
  parseIngestBody,
  signIngestCanonical,
  signaturesMatch,
  type FlowPayload,
  type ParsedIngest,
} from "./flow-trigger";

export {newIngestToken, signIngestCanonical, signaturesMatch} from "./flow-trigger";


export type IngestResult =
  | {status: 204; reason: "ignored"}
  | {status: 200; reason: "duplicate" | "forwarded" | "forward_failed"; payload?: FlowPayload}
  | {status: 400; reason: "invalid"}
  | {status: 401; reason: "unauthorized"}
  | {status: 429; reason: "rate_limited"};

const FLOW_TRIGGER_RECEIVE = `#graphql
  mutation flowTriggerReceive($handle: String, $payload: JSON) {
    flowTriggerReceive(handle: $handle, payload: $payload) {
      userErrors {
        field
        message
      }
    }
  }
`;

export async function ingestCheckoutBlocked(input: {
  body: unknown;
  signatureHex: string | null;
  nowMs?: number;
}): Promise<IngestResult> {
  const parsed = parseIngestBody(input.body);
  if (!parsed.ok) return {status: 400, reason: "invalid"};

  const pixel = await prisma.shopFlowPixel.findUnique({where: {shop: parsed.parsed.shop}});
  if (!pixel) return {status: 401, reason: "unauthorized"};
  if (!signaturesMatch(signIngestCanonical(pixel.ingestToken, parsed.canonical), input.signatureHex ?? "")) {
    return {status: 401, reason: "unauthorized"};
  }

  const nowMs = input.nowMs ?? Date.now();
  if (!isTimestampFresh(parsed.parsed.timestamp, nowMs)) {
    return {status: 400, reason: "invalid"};
  }

  if (!looksLikeCartRuleBlock(parsed.parsed.message)) {
    return {status: 204, reason: "ignored"};
  }

  const limited = await isRateLimited(parsed.parsed.shop, nowMs);
  if (limited) return {status: 429, reason: "rate_limited"};

  const rules = await prisma.wholesaleRule.findMany({
    where: {shop: parsed.parsed.shop, status: "active"},
    select: {
      id: true,
      title: true,
      status: true,
      targetType: true,
      targetId: true,
      productId: true,
      moq: true,
      casePackMultiple: true,
    },
  });
  const hint = lineHint(parsed.parsed);
  const matchedSummary = matchBlockedRule(rules, {
    message: parsed.parsed.message,
    productId: hint.productId ?? parsed.parsed.productId,
    variantId: hint.variantId ?? parsed.parsed.variantId,
  });
  const matched = matchedSummary
    ? (rules.find((rule) => rule.id === matchedSummary.id) ?? null)
    : null;

  const line = matchLineToRule(parsed.parsed.lines, matched, parsed.parsed.target);
  const ids = resolvePayloadIds({
    line,
    rule: matched,
    parsedProductId: parsed.parsed.productId,
    parsedVariantId: parsed.parsed.variantId,
    parsedQuantity: parsed.parsed.quantity,
  });
  const payload = buildFlowPayload({
    ruleId: matched?.id ?? UNKNOWN,
    ruleName: matched?.title ?? UNKNOWN,
    productId: ids.productId,
    variantId: ids.variantId,
    quantity: ids.quantity,
    alertType: parsed.parsed.alertType,
    message: parsed.parsed.message,
  });

  if (payload["Product id"] === UNKNOWN || payload.Quantity === UNKNOWN_QUANTITY) {
    safeLogger.warn("[Flow] checkout-blocked payload fallback", {
      shop: parsed.parsed.shop,
      lines: parsed.parsed.lines.length,
      lineMatched: Boolean(line),
      ruleMatched: Boolean(matched),
      productIdKnown: payload["Product id"] !== UNKNOWN,
      quantityKnown: payload.Quantity !== UNKNOWN_QUANTITY,
    });
  }

  const key = hashKey(
    dedupeKey({
      shop: parsed.parsed.shop,
      ruleId: payload["Rule id"],
      productId: payload["Product id"],
      message: payload.Message,
      windowStartMs: dedupeWindowStart(nowMs),
    }),
  );

  const recorded = await recordDedupe(parsed.parsed.shop, key, nowMs);
  if (!recorded) return {status: 200, reason: "duplicate", payload};

  const forwarded = await forwardToFlow(parsed.parsed.shop, payload);
  return {status: 200, reason: forwarded ? "forwarded" : "forward_failed", payload};
}

function lineHint(parsed: ParsedIngest): {productId: string | null; variantId: string | null} {
  const index = parseCartLineTargetIndex(parsed.target);
  if (index != null && parsed.lines[index]) {
    return parsed.lines[index];
  }
  return {productId: null, variantId: null};
}

function hashKey(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function recordDedupe(shop: string, id: string, nowMs: number): Promise<boolean> {
  try {
    await prisma.flowTriggerDedupe.create({
      data: {
        id,
        shop,
        expiresAt: new Date(nowMs + DEDUPE_WINDOW_MS * 2),
      },
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

async function isRateLimited(shop: string, nowMs: number): Promise<boolean> {
  const since = new Date(nowMs - RATE_LIMIT_WINDOW_MS);
  const count = await prisma.flowTriggerDedupe.count({
    where: {shop, createdAt: {gte: since}},
  });
  return count >= RATE_LIMIT_MAX_PER_SHOP;
}

async function forwardToFlow(shop: string, payload: FlowPayload): Promise<boolean> {
  try {
    const {admin} = await unauthenticated.admin(shop);
    const response = await admin.graphql(FLOW_TRIGGER_RECEIVE, {
      variables: {handle: FLOW_TRIGGER_HANDLE, payload},
    });
    const json = (await response.json()) as {
      data?: {flowTriggerReceive?: {userErrors?: {field?: string | string[] | null; message?: string}[]}};
      errors?: {message?: string}[];
    };
    const errors = json.data?.flowTriggerReceive?.userErrors ?? [];
    if (Array.isArray(errors) && errors.length > 0) {
      safeLogger.warn("[Flow] flowTriggerReceive userErrors", {
        shop,
        count: errors.length,
        productIdKnown: payload["Product id"] !== UNKNOWN,
        quantityKnown: payload.Quantity !== UNKNOWN_QUANTITY,
        errors: errors.map((error) => ({field: error.field, message: error.message})),
      });
      return false;
    }
    if (json.errors?.length) {
      safeLogger.warn("[Flow] flowTriggerReceive GraphQL errors", {shop});
      return false;
    }
    return true;
  } catch (error) {
    safeLogger.warn("[Flow] flowTriggerReceive failed", {
      shop,
      name: error instanceof Error ? error.name : "error",
    });
    return false;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as {code?: string}).code === "P2002",
  );
}

/** Best-effort cleanup of expired dedupe rows. Never throws to the caller. */
export async function pruneExpiredDedupe(now = new Date()): Promise<void> {
  try {
    await prisma.flowTriggerDedupe.deleteMany({where: {expiresAt: {lt: now}}});
  } catch (error) {
    safeLogger.warn("[Flow] dedupe prune failed", {
      name: error instanceof Error ? error.name : "error",
    });
  }
}
