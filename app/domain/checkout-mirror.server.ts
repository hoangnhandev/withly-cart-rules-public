import { createHash } from "node:crypto";
import { safeLogger } from "../logger.server";
import { buildCheckoutMirror, CHECKOUT_MIRROR_KEY, CHECKOUT_MIRROR_NAMESPACE } from "./checkout-mirror";
import type { DiscountFunctionConfig, ValidationFunctionConfig } from "./types";

interface GqlClient {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<{ json: () => Promise<unknown> }>;
}

export type MirrorSyncStatus = "written" | "unchanged" | "failed";

export interface MirrorSyncResult {
  status: MirrorSyncStatus;
  bytes: number;
  entries: number;
  truncated: number;
  hash: string;
  /** Merchant-facing, non-blocking. Present on failure or truncation. */
  warning?: string;
}

export const MIRROR_FAILED_WARNING =
  "Checkout cart-line messages couldn't be updated. Your rules are still enforced at checkout. Open Home and sync again to retry.";
export const MIRROR_TRUNCATED_WARNING = (n: number) =>
  `Checkout cart-line messages cover only part of your rules (${n} omitted to stay within Shopify's size limit). Rules are still enforced at checkout.`;

const READ_QUERY = `#graphql
  query CheckoutRulesMirror {
    shop { id metafield(namespace: "${CHECKOUT_MIRROR_NAMESPACE}", key: "${CHECKOUT_MIRROR_KEY}") { value } }
  }`;

const WRITE_MUTATION = `#graphql
  mutation CheckoutRulesMirrorSet($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) { metafields { id } userErrors { field message code } }
  }`;

/**
 * Idempotent: reads the current shop metafield and writes only when it is
 * missing or its content differs. Never throws; callers must not roll back
 * Function config because of the result.
 */
export async function syncCheckoutMirror(
  shop: string,
  admin: GqlClient,
  validation: ValidationFunctionConfig,
  discount: DiscountFunctionConfig,
): Promise<MirrorSyncResult> {
  const built = buildCheckoutMirror(validation, discount);
  const base = {
    bytes: built.bytes,
    entries: Object.keys(built.mirror.r).length,
    truncated: built.truncated,
    hash: createHash("sha256").update(built.value).digest("hex").slice(0, 12),
  };
  const truncWarning = built.truncated > 0 ? MIRROR_TRUNCATED_WARNING(built.truncated) : undefined;
  if (built.truncated > 0) {
    safeLogger.warn(`checkout mirror truncated shop=${shop} omitted=${built.truncated} bytes=${built.bytes}`);
  }
  try {
    const read = (await (await admin.graphql(READ_QUERY)).json()) as {
      data?: { shop?: { id?: string; metafield?: { value?: string } | null } };
    };
    const shopId = read?.data?.shop?.id;
    if (!shopId) throw new Error("shop id unavailable");
    if (read.data?.shop?.metafield?.value === built.value) {
      return { status: "unchanged", ...base, warning: truncWarning };
    }
    const written = (await (
      await admin.graphql(WRITE_MUTATION, {
        variables: {
          metafields: [
            { ownerId: shopId, namespace: CHECKOUT_MIRROR_NAMESPACE, key: CHECKOUT_MIRROR_KEY, type: "json", value: built.value },
          ],
        },
      })
    ).json()) as { data?: { metafieldsSet?: { userErrors?: { message: string; code?: string }[] } } };
    const errors = written?.data?.metafieldsSet?.userErrors ?? [];
    if (!written?.data?.metafieldsSet || errors.length > 0) {
      throw new Error(`metafieldsSet rejected: ${errors.map((e) => e.code || e.message).join(", ") || "no data"}`);
    }
    safeLogger.info(`checkout mirror written shop=${shop} entries=${base.entries} bytes=${base.bytes} hash=${base.hash}`);
    return { status: "written", ...base, warning: truncWarning };
  } catch (err) {
    safeLogger.warn(`checkout mirror sync failed shop=${shop}: ${err instanceof Error ? err.message : String(err)}`);
    return { status: "failed", ...base, warning: MIRROR_FAILED_WARNING };
  }
}
