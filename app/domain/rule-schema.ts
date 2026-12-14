import type {
  WholesaleRule,
  ProductWholesaleRule,
  VariantWholesaleRule,
  RuleConfig,
  ValidationFunctionConfig,
  DiscountFunctionConfig,
  ValidationRuleItem,
  DiscountRuleItem,
  RuleStatus,
  RuleTargetType,
} from "./types";

export const CURRENT_RULE_SCHEMA_VERSION = 1;

export const SHOPIFY_PRODUCT_GID_REGEX = /^gid:\/\/shopify\/Product\/\d+$/;
export const SHOPIFY_VARIANT_GID_REGEX = /^gid:\/\/shopify\/ProductVariant\/\d+$/;
export const MAX_SAFE_INT32 = 2_147_483_647;

export enum RuleErrorCode {
  INVALID_JSON = "INVALID_JSON",
  INVALID_VERSION = "INVALID_VERSION",
  INVALID_STATUS = "INVALID_STATUS",
  INVALID_TARGET = "INVALID_TARGET",
  INVALID_PARENT_PRODUCT = "INVALID_PARENT_PRODUCT",
  INVALID_QUANTITY = "INVALID_QUANTITY",
  MOQ_INCOMPATIBLE_WITH_CASE_PACK = "MOQ_INCOMPATIBLE_WITH_CASE_PACK",
  INVALID_TIER = "INVALID_TIER",
  TIER_BELOW_MOQ = "TIER_BELOW_MOQ",
  TIER_NOT_CASE_PACK_MULTIPLE = "TIER_NOT_CASE_PACK_MULTIPLE",
  INVALID_PERCENTAGE = "INVALID_PERCENTAGE",
  UNSORTED_OR_DUPLICATE_TIERS = "UNSORTED_OR_DUPLICATE_TIERS",
  UNSORTED_PERCENTAGES = "UNSORTED_PERCENTAGES",
  ACTIVE_TARGET_OVERLAP = "ACTIVE_TARGET_OVERLAP",
  DUPLICATE_ACTIVE_TARGET = "DUPLICATE_ACTIVE_TARGET",
  INVALID_TIMESTAMP = "INVALID_TIMESTAMP",
  RULE_NOT_FOUND = "RULE_NOT_FOUND",
  PUBLISH_FAILED = "PUBLISH_FAILED",
  /** Shopify did not confirm the checkout update; the rule change was kept. */
  PUBLISH_UNCONFIRMED = "PUBLISH_UNCONFIRMED",
  CONCURRENT_MODIFICATION = "CONCURRENT_MODIFICATION",
  SNAPSHOT_TOO_LARGE = "SNAPSHOT_TOO_LARGE",
}

export interface RuleValidationError {
  code: RuleErrorCode;
  message: string;
  field?: string;
}

export interface RuleValidationResult {
  isValid: boolean;
  errors: RuleValidationError[];
}

export type ParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: RuleValidationError };

const VALID_STATUSES: Record<RuleStatus, true> = {
  draft: true,
  active: true,
  disabled: true,
};

const VALID_TARGET_TYPES: Record<RuleTargetType, true> = {
  product: true,
  variant: true,
};

export interface ValidateRuleOptions {
  requireId?: boolean;
}

export function validateRule(
  rule: unknown,
  options: ValidateRuleOptions = { requireId: true },
): RuleValidationResult {
  const errors: RuleValidationError[] = [];

  if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
    return {
      isValid: false,
      errors: [
        {
          code: RuleErrorCode.INVALID_JSON,
          message: "Rule must be a non-null object",
        },
      ],
    };
  }

  const candidate = rule as Record<string, unknown>;

  const requireId = options.requireId ?? true;
  if (requireId) {
    if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) {
      errors.push({
        code: RuleErrorCode.INVALID_JSON,
        message: "Rule id must be a non-empty string",
        field: "id",
      });
    }
  } else if (candidate.id !== undefined && candidate.id !== null) {
    if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) {
      errors.push({
        code: RuleErrorCode.INVALID_JSON,
        message: "Rule id must be a non-empty string when provided",
        field: "id",
      });
    }
  }

  if (typeof candidate.title !== "string" || candidate.title.trim().length === 0) {
    errors.push({
      code: RuleErrorCode.INVALID_JSON,
      message: "Rule title must be a non-empty string",
      field: "title",
    });
  }

  const statusVal = candidate.status;
  if (typeof statusVal !== "string" || !Object.hasOwn(VALID_STATUSES, statusVal)) {
    errors.push({
      code: RuleErrorCode.INVALID_STATUS,
      message: "Status must be 'draft', 'active', or 'disabled'",
      field: "status",
    });
  }

  const targetTypeVal = candidate.targetType;
  if (typeof targetTypeVal !== "string" || !Object.hasOwn(VALID_TARGET_TYPES, targetTypeVal)) {
    errors.push({
      code: RuleErrorCode.INVALID_TARGET,
      message: "Target type must be 'product' or 'variant'",
      field: "targetType",
    });
  }

  const targetIdVal = candidate.targetId;
  const isTargetIdString = typeof targetIdVal === "string" && targetIdVal.trim().length > 0;

  if (!isTargetIdString) {
    errors.push({
      code: RuleErrorCode.INVALID_TARGET,
      message: "Target id must be a non-empty string GID",
      field: "targetId",
    });
  } else if (targetTypeVal === "product" && !SHOPIFY_PRODUCT_GID_REGEX.test(targetIdVal)) {
    errors.push({
      code: RuleErrorCode.INVALID_TARGET,
      message: "Product target id must match format gid://shopify/Product/{id}",
      field: "targetId",
    });
  } else if (targetTypeVal === "variant" && !SHOPIFY_VARIANT_GID_REGEX.test(targetIdVal)) {
    errors.push({
      code: RuleErrorCode.INVALID_TARGET,
      message: "Variant target id must match format gid://shopify/ProductVariant/{id}",
      field: "targetId",
    });
  }

  if (targetTypeVal === "variant") {
    const parentProductId = candidate.productId;
    if (
      typeof parentProductId !== "string" ||
      !SHOPIFY_PRODUCT_GID_REGEX.test(parentProductId)
    ) {
      errors.push({
        code: RuleErrorCode.INVALID_PARENT_PRODUCT,
        message: "Variant rule requires parent productId matching format gid://shopify/Product/{id}",
        field: "productId",
      });
    }
  }

  const moq = candidate.moq;
  const isMoqValidNumber =
    typeof moq === "number" &&
    !Number.isNaN(moq) &&
    Number.isSafeInteger(moq) &&
    moq > 0 &&
    moq <= MAX_SAFE_INT32;

  if (!isMoqValidNumber) {
    errors.push({
      code: RuleErrorCode.INVALID_QUANTITY,
      message: "MOQ must be a positive safe integer greater than 0",
      field: "moq",
    });
  }

  const casePackMultiple = candidate.casePackMultiple;
  const isCasePackValidNumber =
    typeof casePackMultiple === "number" &&
    !Number.isNaN(casePackMultiple) &&
    Number.isSafeInteger(casePackMultiple) &&
    casePackMultiple > 0 &&
    casePackMultiple <= MAX_SAFE_INT32;

  if (!isCasePackValidNumber) {
    errors.push({
      code: RuleErrorCode.INVALID_QUANTITY,
      message: "Case pack multiple must be a positive safe integer greater than 0",
      field: "casePackMultiple",
    });
  }

  if (isMoqValidNumber && isCasePackValidNumber) {
    if (moq < casePackMultiple || moq % casePackMultiple !== 0) {
      errors.push({
        code: RuleErrorCode.MOQ_INCOMPATIBLE_WITH_CASE_PACK,
        message: `MOQ (${moq}) must be greater than or equal to and a multiple of case pack multiple (${casePackMultiple})`,
        field: "moq",
      });
    }
  }

  if (!Array.isArray(candidate.discountTiers)) {
    errors.push({
      code: RuleErrorCode.INVALID_TIER,
      message: "Discount tiers must be an array",
      field: "discountTiers",
    });
  } else {
    const tiers = candidate.discountTiers as unknown[];
    let prevQuantity = 0;
    let prevPercentage = 0;

    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      if (!tier || typeof tier !== "object") {
        errors.push({
          code: RuleErrorCode.INVALID_TIER,
          message: `Tier at index ${i} must be an object`,
          field: `discountTiers[${i}]`,
        });
        continue;
      }

      const t = tier as Record<string, unknown>;
      const qty = t.minQuantity;
      const pct = t.percentage;

      const isQtyValidNumber =
        typeof qty === "number" &&
        !Number.isNaN(qty) &&
        Number.isSafeInteger(qty) &&
        qty > 0 &&
        qty <= MAX_SAFE_INT32;

      if (!isQtyValidNumber) {
        errors.push({
          code: RuleErrorCode.INVALID_TIER,
          message: `Tier at index ${i} minQuantity must be a positive safe integer`,
          field: `discountTiers[${i}].minQuantity`,
        });
      } else {
        if (isMoqValidNumber && qty < (moq as number)) {
          errors.push({
            code: RuleErrorCode.TIER_BELOW_MOQ,
            message: `Tier minQuantity (${qty}) cannot be less than MOQ (${moq})`,
            field: `discountTiers[${i}].minQuantity`,
          });
        }

        if (isCasePackValidNumber && qty % (casePackMultiple as number) !== 0) {
          errors.push({
            code: RuleErrorCode.TIER_NOT_CASE_PACK_MULTIPLE,
            message: `Tier minQuantity (${qty}) must be a multiple of case pack multiple (${casePackMultiple})`,
            field: `discountTiers[${i}].minQuantity`,
          });
        }

        if (qty <= prevQuantity) {
          errors.push({
            code: RuleErrorCode.UNSORTED_OR_DUPLICATE_TIERS,
            message: `Tier minQuantity (${qty}) must be strictly greater than previous tier (${prevQuantity})`,
            field: `discountTiers[${i}].minQuantity`,
          });
        }
        prevQuantity = qty;
      }

      const isPctValidNumber =
        typeof pct === "number" && !Number.isNaN(pct) && pct > 0 && pct <= 100;

      if (!isPctValidNumber) {
        errors.push({
          code: RuleErrorCode.INVALID_PERCENTAGE,
          message: `Tier at index ${i} percentage must be a number greater than 0 and less than or equal to 100`,
          field: `discountTiers[${i}].percentage`,
        });
      } else {
        if (pct <= prevPercentage) {
          errors.push({
            code: RuleErrorCode.UNSORTED_PERCENTAGES,
            message: `Tier percentage (${pct}%) must be strictly greater than previous tier (${prevPercentage}%)`,
            field: `discountTiers[${i}].percentage`,
          });
        }
        prevPercentage = pct;
      }
    }
  }

  if (candidate.createdAt !== undefined) {
    if (
      typeof candidate.createdAt !== "string" ||
      Number.isNaN(Date.parse(candidate.createdAt))
    ) {
      errors.push({
        code: RuleErrorCode.INVALID_TIMESTAMP,
        message: "createdAt must be a valid ISO date string",
        field: "createdAt",
      });
    }
  }

  if (candidate.updatedAt !== undefined) {
    if (
      typeof candidate.updatedAt !== "string" ||
      Number.isNaN(Date.parse(candidate.updatedAt))
    ) {
      errors.push({
        code: RuleErrorCode.INVALID_TIMESTAMP,
        message: "updatedAt must be a valid ISO date string",
        field: "updatedAt",
      });
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

export function validateRuleDraft(rule: unknown): RuleValidationResult {
  return validateRule(rule, { requireId: false });
}

export function validateRuleCollection(rules: WholesaleRule[]): RuleValidationResult {
  const errors: RuleValidationError[] = [];
  const activeRules = rules.filter((r) => r.status === "active");

  const seenActiveTargets = new Set<string>();
  const activeProductIds = new Set<string>();

  for (const rule of activeRules) {
    if (seenActiveTargets.has(rule.targetId)) {
      errors.push({
        code: RuleErrorCode.DUPLICATE_ACTIVE_TARGET,
        message: `Multiple active rules found targeting ${rule.targetId}`,
      });
    }
    seenActiveTargets.add(rule.targetId);

    if (rule.targetType === "product") {
      activeProductIds.add(rule.targetId);
    }
  }

  for (const rule of activeRules) {
    if (rule.targetType === "variant" && rule.productId) {
      if (activeProductIds.has(rule.productId)) {
        errors.push({
          code: RuleErrorCode.ACTIVE_TARGET_OVERLAP,
          message: `Active variant rule (${rule.id}) targets a variant of product (${rule.productId}) which already has an active product rule`,
        });
      }
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}

export function parseRule(raw: unknown): ParseResult<WholesaleRule> {
  let candidate = raw;

  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return {
        success: false,
        error: {
          code: RuleErrorCode.INVALID_JSON,
          message: "Failed to parse JSON string",
        },
      };
    }
  }

  const validation = validateRule(candidate);
  if (!validation.isValid) {
    return {
      success: false,
      error: validation.errors[0],
    };
  }

  const obj = candidate as Record<string, unknown>;
  const tiers = (obj.discountTiers as Array<{ minQuantity: number; percentage: number }>).map(
    (t) => ({
      minQuantity: t.minQuantity,
      percentage: t.percentage,
    })
  );

  if (obj.targetType === "product") {
    const normalizedProductRule: ProductWholesaleRule = {
      id: obj.id as string,
      title: obj.title as string,
      status: obj.status as RuleStatus,
      targetType: "product",
      targetId: obj.targetId as string,
      moq: obj.moq as number,
      casePackMultiple: obj.casePackMultiple as number,
      discountTiers: tiers,
      createdAt: typeof obj.createdAt === "string" ? obj.createdAt : undefined,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : undefined,
    };
    return {
      success: true,
      data: normalizedProductRule,
    };
  }

  const normalizedVariantRule: VariantWholesaleRule = {
    id: obj.id as string,
    title: obj.title as string,
    status: obj.status as RuleStatus,
    targetType: "variant",
    targetId: obj.targetId as string,
    productId: obj.productId as string,
    moq: obj.moq as number,
    casePackMultiple: obj.casePackMultiple as number,
    discountTiers: tiers,
    createdAt: typeof obj.createdAt === "string" ? obj.createdAt : undefined,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : undefined,
  };

  return {
    success: true,
    data: normalizedVariantRule,
  };
}

export function parseRuleConfig(raw: unknown): ParseResult<RuleConfig> {
  let candidate = raw;

  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return {
        success: false,
        error: {
          code: RuleErrorCode.INVALID_JSON,
          message: "Failed to parse JSON string",
        },
      };
    }
  }

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return {
      success: false,
      error: {
        code: RuleErrorCode.INVALID_JSON,
        message: "Rule configuration must be an object",
      },
    };
  }

  const obj = candidate as Record<string, unknown>;

  if (typeof obj.version !== "number" || obj.version !== CURRENT_RULE_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        code: RuleErrorCode.INVALID_VERSION,
        message: `Expected configuration version ${CURRENT_RULE_SCHEMA_VERSION}`,
      },
    };
  }

  if (!Array.isArray(obj.rules)) {
    return {
      success: false,
      error: {
        code: RuleErrorCode.INVALID_JSON,
        message: "Configuration rules property must be an array",
      },
    };
  }

  const parsedRules: WholesaleRule[] = [];
  for (let i = 0; i < obj.rules.length; i++) {
    const ruleRes = parseRule(obj.rules[i]);
    if (!ruleRes.success) {
      return ruleRes;
    }
    parsedRules.push(ruleRes.data);
  }

  const collectionValidation = validateRuleCollection(parsedRules);
  if (!collectionValidation.isValid) {
    return {
      success: false,
      error: collectionValidation.errors[0],
    };
  }

  return {
    success: true,
    data: {
      version: obj.version,
      rules: parsedRules,
    },
  };
}

export function deriveValidationConfig(config: RuleConfig): ValidationFunctionConfig {
  const activeItems: ValidationRuleItem[] = config.rules
    .filter((r) => r.status === "active")
    .map((r) => ({
      id: r.id,
      targetType: r.targetType,
      targetId: r.targetId,
      productId: r.productId,
      moq: r.moq,
      casePackMultiple: r.casePackMultiple,
    }));

  return {
    version: config.version,
    rules: activeItems,
  };
}

export function deriveDiscountConfig(config: RuleConfig): DiscountFunctionConfig {
  const activeItems: DiscountRuleItem[] = config.rules
    .filter((r) => r.status === "active")
    .map((r) => ({
      id: r.id,
      targetType: r.targetType,
      targetId: r.targetId,
      // Copied so the discount function can refuse tiers the validation function would block.
      // These two integers are part of the same 10,000-byte metafield budget.
      moq: r.moq,
      casePackMultiple: r.casePackMultiple,
      discountTiers: r.discountTiers.map((t) => ({
        minQuantity: t.minQuantity,
        percentage: t.percentage,
      })),
    }));

  return {
    version: config.version,
    rules: activeItems,
  };
}

/**
 * Evaluates the highest eligible discount tier for a given ordered quantity.
 * Mirrors the pure logic in the tier-discount Function to guarantee identical preview calculation.
 */
export function calculateEligibleDiscountTier(
  tiers: Array<{ minQuantity: number; percentage: number }>,
  quantity: number,
): { minQuantity: number; percentage: number } | null {
  if (!Array.isArray(tiers) || tiers.length === 0 || !Number.isSafeInteger(quantity) || quantity < 1) {
    return null;
  }

  let bestTier: { minQuantity: number; percentage: number } | null = null;

  for (const tier of tiers) {
    if (!tier || typeof tier !== "object") continue;
    const { minQuantity, percentage } = tier;
    if (
      !Number.isSafeInteger(minQuantity) ||
      minQuantity < 1 ||
      typeof percentage !== "number" ||
      Number.isNaN(percentage) ||
      percentage <= 0 ||
      percentage > 100
    ) {
      continue;
    }

    if (quantity >= minQuantity) {
      if (!bestTier) {
        bestTier = tier;
      } else if (percentage > bestTier.percentage) {
        bestTier = tier;
      } else if (percentage === bestTier.percentage && minQuantity > bestTier.minQuantity) {
        bestTier = tier;
      }
    }
  }

  return bestTier;
}

/**
 * Shopify Functions input queries omit a metafield value larger than 10,000 bytes.
 * The value can still be stored, but the function receives null and enforcement stops.
 * https://shopify.dev/docs/apps/build/metafields/metafield-limits
 */
export const FUNCTION_METAFIELD_MAX_BYTES = 10_000;

export function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

export function snapshotByteLength(snapshot: unknown): number {
  return utf8ByteLength(JSON.stringify(snapshot));
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeJson(value));
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalizeJson(record[key]);
    }
    return sorted;
  }
  return value;
}

export function validateSnapshotBudget(
  validation: ValidationFunctionConfig,
  discount: DiscountFunctionConfig,
): RuleValidationResult {
  const errors: RuleValidationError[] = [];
  const validationBytes = snapshotByteLength(validation);
  const discountBytes = snapshotByteLength(discount);

  if (validationBytes > FUNCTION_METAFIELD_MAX_BYTES) {
    errors.push({
      code: RuleErrorCode.SNAPSHOT_TOO_LARGE,
      field: "cart_validation",
      message: snapshotTooLargeMessage("Checkout validation", validationBytes),
    });
  }

  if (discountBytes > FUNCTION_METAFIELD_MAX_BYTES) {
    errors.push({
      code: RuleErrorCode.SNAPSHOT_TOO_LARGE,
      field: "discount_config",
      message: snapshotTooLargeMessage("Volume discount", discountBytes),
    });
  }

  return { isValid: errors.length === 0, errors };
}

export function snapshotTooLargeMessage(label: string, bytes: number): string {
  return `${label} configuration is ${bytes} UTF-8 bytes. Shopify Functions ignore metafield values larger than ${FUNCTION_METAFIELD_MAX_BYTES} bytes, so this change was not published and checkout still uses the previous configuration. Disable or shorten other active rules, then try again.`;
}
