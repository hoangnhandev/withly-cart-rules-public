import type { CartValidationsGenerateRunResult, Operation, ValidationError } from "../generated/api";
import { checkoutBlockMessage } from "./buyer-message";

export type { CartValidationsGenerateRunResult as FunctionRunResult, ValidationError as FunctionError };

export interface ValidationRunInput {
  buyerJourney?: { step?: string | null } | null;
  cart: {
    lines: Array<{
      id: string;
      quantity: number;
      merchandise:
        | { __typename: "CustomProduct" }
        | {
            __typename: "ProductVariant";
            id: string;
            title?: string | null;
            product?: { id?: string | null; title?: string | null } | null;
          };
    }>;
  };
  validation?: { metafield?: { value?: string | null } | null } | null;
}

export const NO_CHANGES: CartValidationsGenerateRunResult = {
  operations: [],
};

interface ValidationRuleConfigItem {
  id: string;
  targetType: "product" | "variant";
  targetId: string;
  moq: number;
  casePackMultiple: number;
}

interface ValidationConfigPayload {
  version: number;
  rules: ValidationRuleConfigItem[];
}

/**
 * Cart edits and add-to-cart use CART_INTERACTION. Themes often hide the 422 from
 * that step, so the button looks dead. Shopify's buyer journey is the supported
 * way to let the cart be built and show the error in checkout.
 */
export function shouldEnforceQuantity(step: string | null | undefined): boolean {
  return step !== "CART_INTERACTION";
}

export function run(input: ValidationRunInput): CartValidationsGenerateRunResult {
  if (!shouldEnforceQuantity(input.buyerJourney?.step)) {
    return NO_CHANGES;
  }

  const rawMetafield = input.validation?.metafield?.value;
  if (!rawMetafield || typeof rawMetafield !== "string") {
    return NO_CHANGES;
  }

  let config: ValidationConfigPayload;
  try {
    const parsed = JSON.parse(rawMetafield);
    if (!parsed || typeof parsed !== "object") {
      return NO_CHANGES;
    }
    if (parsed.version !== 1) {
      return NO_CHANGES;
    }
    if (!Array.isArray(parsed.rules)) {
      return NO_CHANGES;
    }
    config = parsed as ValidationConfigPayload;
  } catch {
    return NO_CHANGES;
  }

  const { rules } = config;
  if (!rules || rules.length === 0) {
    return NO_CHANGES;
  }

  const sanitizedRules: ValidationRuleConfigItem[] = [];
  for (const r of rules) {
    if (!r || typeof r !== "object") continue;
    if (r.targetType !== "product" && r.targetType !== "variant") continue;
    if (typeof r.targetId !== "string" || !r.targetId) continue;
    if (!Number.isSafeInteger(r.moq) || r.moq < 1) continue;
    if (!Number.isSafeInteger(r.casePackMultiple) || r.casePackMultiple < 1) continue;
    if (r.moq < r.casePackMultiple || r.moq % r.casePackMultiple !== 0) continue;
    sanitizedRules.push(r);
  }

  if (sanitizedRules.length === 0) {
    return NO_CHANGES;
  }

  const errors: ValidationError[] = [];

  for (let index = 0; index < input.cart.lines.length; index++) {
    const line = input.cart.lines[index];
    if (line.merchandise.__typename !== "ProductVariant") {
      continue;
    }

    const variantId = line.merchandise.id;
    const productId = line.merchandise.product?.id;

    const matchingRule = sanitizedRules.find((rule) => {
      if (rule.targetType === "variant") {
        return rule.targetId === variantId;
      }
      if (rule.targetType === "product") {
        return productId && rule.targetId === productId;
      }
      return false;
    });

    if (!matchingRule) {
      continue;
    }

    const quantity = line.quantity;
    const moq = matchingRule.moq;
    const multiple = matchingRule.casePackMultiple;
    const productTitle = line.merchandise.product?.title;
    const variantTitle = line.merchandise.title;
    // Attach the error to the line. Targeting $.cart makes checkout render the
    // same sentence twice ("message: message").
    const target = `$.cart.lines[${index}]`;

    if (quantity < moq) {
      errors.push({
        target,
        message: checkoutBlockMessage({
          productTitle,
          variantTitle,
          moq,
          casePackMultiple: multiple,
          reason: "below-moq",
        }),
      });
    } else if (quantity % multiple !== 0) {
      errors.push({
        target,
        message: checkoutBlockMessage({
          productTitle,
          variantTitle,
          moq,
          casePackMultiple: multiple,
          reason: "invalid-pack",
        }),
      });
    }
  }

  if (errors.length === 0) {
    return NO_CHANGES;
  }

  const operations: Operation[] = [
    {
      validationAdd: {
        errors,
      },
    },
  ];

  return { operations };
}
