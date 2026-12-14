import type { Prisma } from "@prisma/client";

/**
 * Namespace for shop-scoped transaction advisory locks.
 * Shared by rule mutations, snapshot publication, and privacy purge so those
 * operations cannot interleave for the same shop.
 */
export const SHOP_ADVISORY_LOCK_NAMESPACE = 714221;

export async function lockShop(tx: Prisma.TransactionClient, shop: string): Promise<void> {
  // Prisma binds the namespace as bigint. The two-key lock takes two int4 arguments.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(CAST(${SHOP_ADVISORY_LOCK_NAMESPACE} AS integer), hashtext(${shop}))`;
}
