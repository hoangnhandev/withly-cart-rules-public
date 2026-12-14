import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { lockShop } from "./shop-lock.server";
import {
  parseTriggeredAt,
  shouldPurgeShop,
  type PurgeDecision,
} from "./shop-lifecycle";

export { parseTriggeredAt, shouldPurgeShop };
export type { PurgeDecision };

const SHOP_LIFECYCLE_TX = { maxWait: 10_000, timeout: 20_000 } as const;

async function purgeTenant(tx: Prisma.TransactionClient, shop: string): Promise<void> {
  await tx.session.deleteMany({ where: { shop } });
  await tx.wholesaleRule.deleteMany({ where: { shop } });
  await tx.shopFunctionBinding.deleteMany({ where: { shop } });
  await tx.shopOnboarding.deleteMany({ where: { shop } });
  await tx.shopFlowPixel.deleteMany({ where: { shop } });
  await tx.flowTriggerDedupe.deleteMany({ where: { shop } });
}

/**
 * What a completed OAuth means for this shop:
 * - "install": first time we see the shop.
 * - "reinstall": the shop had a recorded uninstall.
 * - "reauth": the shop is already installed (token refresh, new online session).
 */
export type InstallEventKind = "install" | "reinstall" | "reauth";

export interface UninstallOutcome extends PurgeDecision {
  /** Install time recorded before this uninstall, for the lifetime label. */
  installedAt: Date | null;
  /** False for duplicate deliveries of an uninstall that was already recorded. */
  firstDelivery: boolean;
}

/** Record a completed OAuth install and clear any previous uninstall marker. */
export async function markShopInstalled(
  shop: string,
  installedAt = new Date(),
): Promise<InstallEventKind> {
  return prisma.$transaction(async (tx) => {
    await lockShop(tx, shop);
    const previous = await tx.shopLifecycle.findUnique({ where: { shop } });
    await tx.shopLifecycle.upsert({
      where: { shop },
      create: { shop, installedAt, uninstalledAt: null },
      update: { installedAt, uninstalledAt: null },
    });
    if (!previous) return "install";
    return previous.uninstalledAt ? "reinstall" : "reauth";
  }, SHOP_LIFECYCLE_TX);
}

export async function applyAppUninstalled(shop: string, eventTime: Date): Promise<UninstallOutcome> {
  return prisma.$transaction(async (tx) => {
    await lockShop(tx, shop);
    const life = await tx.shopLifecycle.findUnique({ where: { shop } });
    const decision = shouldPurgeShop({
      lifecycle: life,
      event: "uninstall",
      eventTime,
    });
    const installedAt = life?.installedAt ?? null;
    const firstDelivery = !life?.uninstalledAt;
    if (!decision.purge) {
      return { ...decision, installedAt, firstDelivery: false };
    }

    await tx.shopLifecycle.upsert({
      where: { shop },
      create: {
        shop,
        installedAt: life?.installedAt ?? null,
        uninstalledAt: eventTime,
      },
      update: { uninstalledAt: eventTime },
    });
    await purgeTenant(tx, shop);
    return { ...decision, installedAt, firstDelivery };
  }, SHOP_LIFECYCLE_TX);
}

export async function applyShopRedact(shop: string, eventTime: Date): Promise<PurgeDecision> {
  return prisma.$transaction(async (tx) => {
    await lockShop(tx, shop);
    const life = await tx.shopLifecycle.findUnique({ where: { shop } });
    const decision = shouldPurgeShop({
      lifecycle: life,
      event: "redact",
      eventTime,
    });
    if (!decision.purge) {
      return decision;
    }

    await tx.shopLifecycle.upsert({
      where: { shop },
      create: { shop, uninstalledAt: eventTime },
      update: { uninstalledAt: life?.uninstalledAt ?? eventTime },
    });
    await purgeTenant(tx, shop);
    return decision;
  }, SHOP_LIFECYCLE_TX);
}
