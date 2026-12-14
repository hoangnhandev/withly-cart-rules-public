/**
 * "Test a cart" simulation (Rules page).
 *
 * No re-implemented logic: the cart is fed to the same `run()` functions that
 * compile to the Shopify Function Wasm, with the same config payloads that
 * `publishAllSnapshots` writes to the `$app:wholesale_rules` metafields
 * (`deriveValidationConfig` / `deriveDiscountConfig`). Buyer messages therefore
 * match checkout word for word, and active-only filtering matches checkout too.
 *
 * Pure and client-safe: no DB, no network.
 */
import { run as runValidation } from "virtual:cart-ext/cart-checkout-validation/src/run";
import { run as runDiscount } from "virtual:cart-ext/tier-discount/src/run";
import type { DiscountRunInput } from "virtual:cart-ext/tier-discount/src/run";
import { deriveDiscountConfig, deriveValidationConfig } from "./rule-schema";
import type { RuleTargetDisplay } from "./catalog-types";
import type { WholesaleRule } from "./types";

/** Enforced buyer-journey step (CART_INTERACTION is intentionally not enforced by the Function). */
export const SIMULATED_JOURNEY_STEP = "CHECKOUT_COMPLETION";
export const MAX_SIMULATED_LINES = 10;

export interface SimulationTarget {
  /** Rule target id (product or variant GID). */
  targetId: string;
  targetType: "product" | "variant";
  /** Product GID the cart line belongs to. */
  productId: string;
  label: string;
  productTitle: string | null;
  variantTitle: string | null;
  ruleTitle: string;
}

export interface SimulatedLineInput {
  targetId: string;
  quantity: number;
}

export interface SimulatedLineResult {
  /** Position of this line in the `lines` argument of simulateCart. */
  inputIndex: number;
  targetId: string;
  label: string;
  quantity: number;
  blocked: boolean;
  /** Exact buyer-facing checkout error, when blocked. */
  message: string | null;
  discountPercent: number | null;
  discountMessage: string | null;
}

export interface CartSimulationResult {
  lines: SimulatedLineResult[];
  blockedCount: number;
  discountedCount: number;
  checkoutAllowed: boolean;
}

/** Targets of ACTIVE rules only: drafts and disabled rules are not in the published config. */
export function simulationTargets(
  rules: WholesaleRule[],
  catalog: Record<string, RuleTargetDisplay | undefined>,
): SimulationTarget[] {
  return rules
    .filter((r) => r.status === "active")
    .map((r) => {
      const c = catalog[r.targetId];
      const productId = r.targetType === "variant" ? (r.productId ?? c?.productId ?? "") : r.targetId;
      const productTitle = c?.productTitle ?? null;
      const variantTitle = r.targetType === "variant" ? (c?.variantTitle ?? null) : null;
      const base = productTitle ?? r.title;
      const label =
        r.targetType === "variant"
          ? `${base}${variantTitle ? ` · ${variantTitle}` : ""} (variant)`
          : `${base} (any variant)`;
      return {
        targetId: r.targetId,
        targetType: r.targetType,
        productId,
        label,
        productTitle,
        variantTitle,
        ruleTitle: r.title,
      };
    });
}

function lineGid(index: number): string {
  return `gid://shopify/CartLine/sim-${index}`;
}

/** Variant id used for a "product" target: any variant of that product. */
function simulatedVariantId(index: number): string {
  return `gid://shopify/ProductVariant/sim-${index}`;
}

export function simulateCart(
  rules: WholesaleRule[],
  targets: SimulationTarget[],
  lines: SimulatedLineInput[],
): CartSimulationResult {
  const byId = new Map(targets.map((t) => [t.targetId, t]));
  const usable = lines
    .slice(0, MAX_SIMULATED_LINES)
    .map((l, inputIndex) => ({ ...l, inputIndex, target: byId.get(l.targetId) }))
    .filter((l): l is SimulatedLineInput & { inputIndex: number; target: SimulationTarget } => !!l.target);

  const config = { version: 1, rules };
  const validationValue = JSON.stringify(deriveValidationConfig(config));
  const discountValue = JSON.stringify(deriveDiscountConfig(config));

  const cartLines = usable.map((l, i) => {
    const t = l.target;
    return {
      id: lineGid(i),
      quantity: l.quantity,
      merchandise: {
        __typename: "ProductVariant" as const,
        id: t.targetType === "variant" ? t.targetId : simulatedVariantId(i),
        title: t.variantTitle,
        product: { id: t.productId, title: t.productTitle },
      },
    };
  });

  const validation = runValidation({
    buyerJourney: { step: SIMULATED_JOURNEY_STEP },
    cart: { lines: cartLines },
    validation: { metafield: { value: validationValue } },
  });

  const discount = runDiscount({
    cart: {
      lines: cartLines.map((l) => ({
        id: l.id,
        quantity: l.quantity,
        cost: { amountPerQuantity: { amount: "0", currencyCode: "USD" } },
        merchandise: { __typename: "ProductVariant", id: l.merchandise.id, product: { id: l.merchandise.product.id } },
      })),
    },
    discount: { metafield: { value: discountValue } },
  } as unknown as DiscountRunInput);

  const errorsByIndex = new Map<number, string>();
  for (const op of validation.operations) {
    if (!("validationAdd" in op) || !op.validationAdd) continue;
    for (const e of op.validationAdd.errors) {
      const m = /^\$\.cart\.lines\[(\d+)\]$/.exec(e.target);
      if (m) errorsByIndex.set(Number(m[1]), e.message);
    }
  }

  const discountByLine = new Map<string, { percent: number; message: string | null }>();
  for (const op of discount.operations) {
    if (!("productDiscountsAdd" in op) || !op.productDiscountsAdd) continue;
    for (const c of op.productDiscountsAdd.candidates) {
      const pct = "percentage" in c.value && c.value.percentage ? Number(c.value.percentage.value) : NaN;
      for (const t of c.targets) {
        if ("cartLine" in t && t.cartLine) {
          discountByLine.set(t.cartLine.id, { percent: pct, message: c.message ?? null });
        }
      }
    }
  }

  const results: SimulatedLineResult[] = usable.map((l, i) => {
    const message = errorsByIndex.get(i) ?? null;
    const d = discountByLine.get(lineGid(i));
    return {
      inputIndex: l.inputIndex,
      targetId: l.targetId,
      label: l.target.label,
      quantity: l.quantity,
      blocked: message !== null,
      message,
      discountPercent: d && Number.isFinite(d.percent) ? d.percent : null,
      discountMessage: d?.message ?? null,
    };
  });

  const blockedCount = results.filter((r) => r.blocked).length;
  return {
    lines: results,
    blockedCount,
    discountedCount: results.filter((r) => r.discountPercent !== null).length,
    checkoutAllowed: blockedCount === 0,
  };
}
