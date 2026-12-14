import { randomUUID } from "node:crypto";
import prisma from "../db.server";
import type {
  WholesaleRule,
  RuleStatus,
  RuleTargetType,
  DiscountTier,
  ValidationFunctionConfig,
  DiscountFunctionConfig,
} from "./types";
import {
  validateRule,
  validateRuleCollection,
  deriveValidationConfig,
  deriveDiscountConfig,
  validateSnapshotBudget,
  snapshotByteLength,
  snapshotTooLargeMessage,
  canonicalJson,
  FUNCTION_METAFIELD_MAX_BYTES,
  type RuleValidationError,
  RuleErrorCode,
  CURRENT_RULE_SCHEMA_VERSION,
} from "./rule-schema";
import { lockShop } from "./shop-lock.server";
import { syncCheckoutMirror, type MirrorSyncResult } from "./checkout-mirror.server";

const SHOP_MUTATION_TX = { maxWait: 10_000, timeout: 20_000 } as const;
const SHOP_PUBLISH_TX = { maxWait: 10_000, timeout: 25_000 } as const;

function oversizedSnapshotMessage(label: string, snapshot: unknown): string | null {
  const bytes = snapshotByteLength(snapshot);
  if (bytes <= FUNCTION_METAFIELD_MAX_BYTES) {
    return null;
  }
  return snapshotTooLargeMessage(label, bytes);
}

export interface SaveRuleInput {
  id?: string;
  title: string;
  status: RuleStatus;
  targetType: RuleTargetType;
  targetId: string;
  productId?: string;
  moq: number;
  casePackMultiple: number;
  discountTiers?: DiscountTier[];
}

interface PrismaWholesaleRuleRecord {
  id: string;
  shop: string;
  title: string;
  status: string;
  targetType: string;
  targetId: string;
  productId: string | null;
  moq: number;
  casePackMultiple: number;
  discountTiers: string;
  createdAt: Date;
  updatedAt: Date;
}

function toDomainRule(record: PrismaWholesaleRuleRecord): WholesaleRule {
  let discountTiers: DiscountTier[] = [];
  try {
    discountTiers = JSON.parse(record.discountTiers);
    if (!Array.isArray(discountTiers)) {
      discountTiers = [];
    }
  } catch {
    discountTiers = [];
  }

  const base = {
    id: record.id,
    title: record.title,
    status: record.status as RuleStatus,
    moq: record.moq,
    casePackMultiple: record.casePackMultiple,
    discountTiers,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };

  if (record.targetType === "variant") {
    return {
      ...base,
      targetType: "variant",
      targetId: record.targetId,
      productId: record.productId || "",
    };
  }

  return {
    ...base,
    targetType: "product",
    targetId: record.targetId,
  };
}

export async function listRules(shop: string): Promise<WholesaleRule[]> {
  const records = await prisma.wholesaleRule.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
  });
  return records.map(toDomainRule);
}

export async function getRule(shop: string, id: string): Promise<WholesaleRule | null> {
  const record = await prisma.wholesaleRule.findFirst({
    where: { shop, id },
  });
  return record ? toDomainRule(record) : null;
}

/**
 * Creates a new rule for the specified shop with strict transactional overlap enforcement.
 */
export async function createRule(
  shop: string,
  input: Omit<SaveRuleInput, "id">,
): Promise<
  | { success: true; rule: WholesaleRule }
  | { success: false; errors: RuleValidationError[] }
> {
  const id = randomUUID();
  const candidate: WholesaleRule =
    input.targetType === "variant"
      ? {
          id,
          title: input.title,
          status: input.status,
          targetType: "variant",
          targetId: input.targetId,
          productId: input.productId || "",
          moq: input.moq,
          casePackMultiple: input.casePackMultiple,
          discountTiers: input.discountTiers || [],
        }
      : {
          id,
          title: input.title,
          status: input.status,
          targetType: "product",
          targetId: input.targetId,
          moq: input.moq,
          casePackMultiple: input.casePackMultiple,
          discountTiers: input.discountTiers || [],
        };

  // 1. Single-rule domain invariant validation
  const singleValidation = validateRule(candidate);
  if (!singleValidation.isValid) {
    return { success: false, errors: singleValidation.errors };
  }

  // 2. Transactional guarded write: serialize per shop, then check overlap and size
  return await prisma.$transaction(async (tx) => {
    await lockShop(tx, shop);
    if (candidate.status === "active") {
      const existingActiveRecords = await tx.wholesaleRule.findMany({
        where: { shop, status: "active" },
      });
      const existingActiveRules = existingActiveRecords.map(toDomainRule);
      const prospectiveActiveRules = [...existingActiveRules, candidate];
      const collectionValidation = validateRuleCollection(prospectiveActiveRules);

      if (!collectionValidation.isValid) {
        return { success: false, errors: collectionValidation.errors };
      }

      const budget = validateSnapshotBudget(
        deriveValidationConfig({
          version: CURRENT_RULE_SCHEMA_VERSION,
          rules: prospectiveActiveRules,
        }),
        deriveDiscountConfig({
          version: CURRENT_RULE_SCHEMA_VERSION,
          rules: prospectiveActiveRules,
        }),
      );
      if (!budget.isValid) {
        return { success: false, errors: budget.errors };
      }
    }

    const createdRecord = await tx.wholesaleRule.create({
      data: {
        id,
        shop,
        title: candidate.title,
        status: candidate.status,
        targetType: candidate.targetType,
        targetId: candidate.targetId,
        productId: candidate.targetType === "variant" ? candidate.productId : null,
        moq: candidate.moq,
        casePackMultiple: candidate.casePackMultiple,
        discountTiers: JSON.stringify(candidate.discountTiers),
      },
    });

    return { success: true, rule: toDomainRule(createdRecord) };
  }, SHOP_MUTATION_TX);
}

/**
 * Updates an existing rule. Enforces strict shop ownership (C1) and preserves existing discount tiers (C4).
 */
export async function updateRule(
  shop: string,
  id: string,
  input: Partial<SaveRuleInput>,
  options?: { expectedUpdatedAt?: Date | string },
): Promise<
  | { success: true; rule: WholesaleRule }
  | { success: false; errors: RuleValidationError[] }
> {
  const expectedDate =
    typeof options?.expectedUpdatedAt === "string"
      ? new Date(options.expectedUpdatedAt)
      : options?.expectedUpdatedAt;

  // C1: Verify the rule exists and strictly belongs to this shop
  const existingRecord = await prisma.wholesaleRule.findFirst({
    where: { id, shop },
  });

  if (!existingRecord) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.RULE_NOT_FOUND,
          message: `Rule ${id} not found for shop ${shop}`,
          field: "id",
        },
      ],
    };
  }

  if (expectedDate && existingRecord.updatedAt.getTime() !== expectedDate.getTime()) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.CONCURRENT_MODIFICATION,
          message: `Rule ${id} was modified concurrently by another request`,
          field: "id",
        },
      ],
    };
  }

  const existing = toDomainRule(existingRecord);

  const title = input.title !== undefined ? input.title : existing.title;
  const status = input.status !== undefined ? input.status : existing.status;
  const targetType = input.targetType !== undefined ? input.targetType : existing.targetType;
  const targetId = input.targetId !== undefined ? input.targetId : existing.targetId;
  const productId =
    targetType === "variant"
      ? (input.productId !== undefined ? input.productId : (existing.targetType === "variant" ? existing.productId : ""))
      : undefined;
  const moq = input.moq !== undefined ? input.moq : existing.moq;
  const casePackMultiple =
    input.casePackMultiple !== undefined ? input.casePackMultiple : existing.casePackMultiple;

  // C4: Preserve existing discount tiers if not provided in the update
  const discountTiers =
    input.discountTiers !== undefined ? input.discountTiers : existing.discountTiers;

  const candidate: WholesaleRule =
    targetType === "variant"
      ? {
          id,
          title,
          status,
          targetType: "variant",
          targetId,
          productId: productId || "",
          moq,
          casePackMultiple,
          discountTiers,
        }
      : {
          id,
          title,
          status,
          targetType: "product",
          targetId,
          moq,
          casePackMultiple,
          discountTiers,
        };

  // 1. Single-rule domain invariant validation
  const singleValidation = validateRule(candidate);
  if (!singleValidation.isValid) {
    return { success: false, errors: singleValidation.errors };
  }

  // 2. Transactional guarded write: serialize per shop, then check overlap, size, and CAS
  return await prisma.$transaction(async (tx) => {
    await lockShop(tx, shop);
    if (candidate.status === "active") {
      const existingActiveRecords = await tx.wholesaleRule.findMany({
        where: {
          shop,
          status: "active",
          NOT: { id },
        },
      });
      const existingActiveRules = existingActiveRecords.map(toDomainRule);
      const prospectiveActiveRules = [...existingActiveRules, candidate];
      const collectionValidation = validateRuleCollection(prospectiveActiveRules);

      if (!collectionValidation.isValid) {
        return { success: false, errors: collectionValidation.errors };
      }

      const budget = validateSnapshotBudget(
        deriveValidationConfig({
          version: CURRENT_RULE_SCHEMA_VERSION,
          rules: prospectiveActiveRules,
        }),
        deriveDiscountConfig({
          version: CURRENT_RULE_SCHEMA_VERSION,
          rules: prospectiveActiveRules,
        }),
      );
      if (!budget.isValid) {
        return { success: false, errors: budget.errors };
      }
    }

    const guardDate = expectedDate ?? existingRecord.updatedAt;
    const whereClause: { id: string; shop: string; updatedAt: Date } = {
      id,
      shop,
      updatedAt: guardDate,
    };

    // Enforce strictly monotonic timestamp to guarantee distinct version tokens even under frozen/same-millisecond clocks
    const newUpdatedAt = new Date(Math.max(Date.now(), existingRecord.updatedAt.getTime() + 1));

    const updateResult = await tx.wholesaleRule.updateMany({
      where: whereClause,
      data: {
        title: candidate.title,
        status: candidate.status,
        targetType: candidate.targetType,
        targetId: candidate.targetId,
        productId: candidate.targetType === "variant" ? candidate.productId : null,
        moq: candidate.moq,
        casePackMultiple: candidate.casePackMultiple,
        discountTiers: JSON.stringify(candidate.discountTiers),
        updatedAt: newUpdatedAt,
      },
    });

    if (updateResult.count === 0) {
      const currentRecord = await tx.wholesaleRule.findFirst({
        where: { id, shop },
      });
      if (!currentRecord) {
        return {
          success: false,
          errors: [
            {
              code: RuleErrorCode.RULE_NOT_FOUND,
              message: `Rule ${id} not found for shop ${shop}`,
              field: "id",
            },
          ],
        };
      }
      return {
        success: false,
        errors: [
          {
            code: RuleErrorCode.CONCURRENT_MODIFICATION,
            message: `Rule ${id} was modified concurrently by another request`,
            field: "id",
          },
        ],
      };
    }

    const updatedRecord = await tx.wholesaleRule.findFirstOrThrow({
      where: { id, shop },
    });

    return { success: true, rule: toDomainRule(updatedRecord) };
  }, SHOP_MUTATION_TX);
}

/**
 * Common entry point for saving a rule: delegates to createRule or updateRule.
 */
export async function saveRule(
  shop: string,
  input: SaveRuleInput,
  options?: { expectedUpdatedAt?: Date | string },
): Promise<
  | { success: true; rule: WholesaleRule }
  | { success: false; errors: RuleValidationError[] }
> {
  if (input.id) {
    return updateRule(shop, input.id, input, options);
  }
  return createRule(shop, input);
}

export async function toggleRuleStatus(
  shop: string,
  id: string,
  newStatus: RuleStatus,
): Promise<
  | { success: true; rule: WholesaleRule }
  | { success: false; errors: RuleValidationError[] }
> {
  const existing = await getRule(shop, id);
  if (!existing) {
    return {
      success: false,
      errors: [
        {
          code: RuleErrorCode.RULE_NOT_FOUND,
          message: `Rule ${id} not found for shop ${shop}`,
          field: "id",
        },
      ],
    };
  }

  return updateRule(shop, id, { status: newStatus });
}

export async function deleteRule(shop: string, id: string): Promise<boolean> {
  try {
    const deleted = await prisma.$transaction(async (tx) => {
      await lockShop(tx, shop);
      return tx.wholesaleRule.deleteMany({
        where: { shop, id },
      });
    }, SHOP_MUTATION_TX);
    return deleted.count > 0;
  } catch {
    return false;
  }
}

export async function getValidationSnapshot(
  shop: string,
): Promise<ValidationFunctionConfig> {
  const activeRecords = await prisma.wholesaleRule.findMany({
    where: { shop, status: "active" },
  });
  const activeRules = activeRecords.map(toDomainRule);

  return deriveValidationConfig({
    version: CURRENT_RULE_SCHEMA_VERSION,
    rules: activeRules,
  });
}

export interface PublishResult {
  success: boolean;
  snapshot: ValidationFunctionConfig;
  error?: string;
}

export interface AdminGqlClient {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<{ json: () => Promise<unknown> }>;
}

export interface PublishDiscountResult {
  success: boolean;
  snapshot: DiscountFunctionConfig;
  error?: string;
}

export type PublishOutcome = "applied" | "rejected" | "unknown";

export interface PublishAllSnapshotsResult {
  success: boolean;
  validationSnapshot: ValidationFunctionConfig;
  discountSnapshot: DiscountFunctionConfig;
  error?: string;
  /**
   * rejected: Shopify did not apply the write, so the caller may roll the database back.
   * unknown: the network outcome is ambiguous, so the caller must keep the database row and retry.
   * applied: the metafields match the derived snapshot.
   * A missing outcome is treated as rejected.
   */
  outcome?: PublishOutcome;
  /**
   * Checkout UI mirror ($app:checkout_rules), written only after the Function
   * metafields were applied. Informational: never affects success/outcome.
   */
  checkoutMirror?: MirrorSyncResult;
}

export function shouldRollbackFailedPublish(result: {
  success: boolean;
  outcome?: PublishOutcome;
}): boolean {
  return !result.success && result.outcome !== "unknown";
}

export async function getDiscountSnapshot(
  shop: string,
): Promise<DiscountFunctionConfig> {
  const activeRecords = await prisma.wholesaleRule.findMany({
    where: { shop, status: "active" },
  });
  const activeRules = activeRecords.map(toDomainRule);

  return deriveDiscountConfig({
    version: CURRENT_RULE_SCHEMA_VERSION,
    rules: activeRules,
  });
}

/**
 * Strict identification of the application's Cart and Checkout Validation Function.
 */
export function findAppValidationFunction(
  functions: Array<{ id: string; title: string; apiType: string }>,
) {
  return functions.find(
    (fn) =>
      fn.apiType === "cart_checkout_validation" ||
      fn.apiType === "cart_validations" ||
      fn.title.toLowerCase() === "cart-checkout-validation" ||
      fn.title.toLowerCase().includes("cart-checkout-validation"),
  );
}

/**
 * Strict identification of the application's Tier Discount Function.
 */
export function findAppDiscountFunction(
  functions: Array<{ id: string; title: string; apiType: string }>,
) {
  return functions.find(
    (fn) =>
      fn.apiType === "product_discounts" ||
      fn.apiType === "discounts" ||
      fn.title.toLowerCase() === "tier-discount" ||
      fn.title.toLowerCase().includes("tier-discount"),
  );
}

/**
 * Resolves or creates the Validation resource owner ID, verified against the app's Function ID.
 * Caches and checks the verified owner in ShopFunctionBinding.
 */
export async function resolveValidationOwner(
  shop: string,
  adminClient: AdminGqlClient,
): Promise<{ id?: string; error?: string }> {
  // 1. Check local cached binding
  const storedBinding = await prisma.shopFunctionBinding.findUnique({
    where: { shop },
  });

  // 2. Query validations and shopifyFunctions
  const validationQuery = `#graphql
    query GetValidationsAndFunctions {
      validations(first: 20) {
        nodes {
          id
          title
          enabled
          shopifyFunction {
            id
          }
        }
      }
      shopifyFunctions(first: 25) {
        nodes {
          id
          title
          apiType
        }
      }
    }
  `;

  const validationResponse = await adminClient.graphql(validationQuery);
  const validationJson = (await validationResponse.json()) as {
    data?: {
      validations?: {
        nodes?: Array<{
          id: string;
          title: string;
          enabled: boolean;
          shopifyFunction?: { id: string };
        }>;
      };
      shopifyFunctions?: {
        nodes?: Array<{ id: string; title: string; apiType: string }>;
      };
    };
    errors?: Array<{ message: string }>;
  };

  if (validationJson.errors && validationJson.errors.length > 0) {
    return { error: validationJson.errors.map((e) => e.message).join(", ") };
  }

  const shopifyFunctions = validationJson.data?.shopifyFunctions?.nodes || [];
  const valFn = findAppValidationFunction(shopifyFunctions);
  if (!valFn?.id) {
    return { error: "No cart_checkout_validation Function found for this app" };
  }

  const validations = validationJson.data?.validations?.nodes || [];

  // Check if stored binding is verified against live Shopify resources
  if (storedBinding?.validationOwnerId && storedBinding?.validationFunctionId === valFn.id) {
    const verifiedExisting = validations.find(
      (v) => v.id === storedBinding.validationOwnerId && v.shopifyFunction?.id === valFn.id,
    );
    if (verifiedExisting) {
      return { id: verifiedExisting.id };
    }
  }

  // Strict match: find validation linked directly to our app's Function ID
  const matchingVal = validations.find((v) => v.shopifyFunction?.id === valFn.id);
  if (matchingVal) {
    await prisma.shopFunctionBinding.upsert({
      where: { shop },
      create: {
        shop,
        validationOwnerId: matchingVal.id,
        validationFunctionId: valFn.id,
      },
      update: {
        validationOwnerId: matchingVal.id,
        validationFunctionId: valFn.id,
      },
    });
    return { id: matchingVal.id };
  }

  // No validation resource exists for our function: create one
  const createValidationMutation = `#graphql
    mutation CreateWholesaleValidation($validation: ValidationCreateInput!) {
      validationCreate(validation: $validation) {
        validation {
          id
          enabled
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const createResponse = await adminClient.graphql(createValidationMutation, {
    variables: {
      validation: {
        functionId: valFn.id,
        title: "Withly Cart Rules Validation",
        enable: true,
      },
    },
  });

  const createJson = (await createResponse.json()) as {
    data?: {
      validationCreate?: {
        validation?: { id: string; enabled: boolean };
        userErrors?: Array<{ message: string }>;
      };
    };
    errors?: Array<{ message: string }>;
  };

  if (createJson.errors && createJson.errors.length > 0) {
    return { error: createJson.errors.map((e) => e.message).join(", ") };
  }

  const userErrors = createJson.data?.validationCreate?.userErrors;
  if (userErrors && userErrors.length > 0) {
    return { error: userErrors.map((e) => e.message).join(", ") };
  }

  const createdId = createJson.data?.validationCreate?.validation?.id;
  if (!createdId) {
    return { error: "Failed to create Validation resource" };
  }

  // Cache newly created binding
  await prisma.shopFunctionBinding.upsert({
    where: { shop },
    create: {
      shop,
      validationOwnerId: createdId,
      validationFunctionId: valFn.id,
    },
    update: {
      validationOwnerId: createdId,
      validationFunctionId: valFn.id,
    },
  });

  return { id: createdId };
}

export const DISCOUNT_OWNER_TITLE = "Withly Cart Rules Volume Discounts";
const DISCOUNT_TITLE_ATTEMPTS = 5;

/** "Withly Cart Rules Volume Discounts", then "... (2)", "... (3)" on title collisions. */
export function discountOwnerTitle(attempt: number): string {
  return attempt === 0 ? DISCOUNT_OWNER_TITLE : `${DISCOUNT_OWNER_TITLE} (${attempt + 1})`;
}

function isDuplicateTitleError(error: { field?: string[] | null; message: string }): boolean {
  const message = error.message.toLowerCase();
  return message.includes("title") && (message.includes("unique") || message.includes("already"));
}

/**
 * Resolves or creates the Discount resource owner ID, verified against the app's Function ID.
 * Caches and checks the verified owner in ShopFunctionBinding.
 */
export async function resolveDiscountOwner(
  shop: string,
  adminClient: AdminGqlClient,
): Promise<{ id?: string; error?: string }> {
  // 1. Check local cached binding
  const storedBinding = await prisma.shopFunctionBinding.findUnique({
    where: { shop },
  });

  // 2. Query discountNodes and shopifyFunctions
  const discountQuery = `#graphql
    query GetDiscountNodesAndFunctions {
      discountNodes(first: 20) {
        nodes {
          id
          discount {
            __typename
            ... on DiscountAutomaticApp {
              title
              status
              appDiscountType {
                functionId
              }
            }
          }
        }
      }
      shopifyFunctions(first: 25) {
        nodes {
          id
          title
          apiType
        }
      }
    }
  `;

  const discountResponse = await adminClient.graphql(discountQuery);
  const discountJson = (await discountResponse.json()) as {
    data?: {
      discountNodes?: {
        nodes?: Array<{
          id: string;
          discount?: {
            __typename?: string;
            title?: string;
            status?: string;
            appDiscountType?: {
              functionId?: string;
            };
          };
        }>;
      };
      shopifyFunctions?: {
        nodes?: Array<{ id: string; title: string; apiType: string }>;
      };
    };
    errors?: Array<{ message: string }>;
  };

  if (discountJson.errors && discountJson.errors.length > 0) {
    return { error: discountJson.errors.map((e) => e.message).join(", ") };
  }

  const shopifyFunctions = discountJson.data?.shopifyFunctions?.nodes || [];
  const discFn = findAppDiscountFunction(shopifyFunctions);
  if (!discFn?.id) {
    return { error: "No tier-discount Function found for this app" };
  }

  const discountNodes = discountJson.data?.discountNodes?.nodes || [];

  // Check if stored binding is verified against live Shopify resources
  if (storedBinding?.discountOwnerId && storedBinding?.discountFunctionId === discFn.id) {
    const verifiedExisting = discountNodes.find(
      (d) =>
        d.id === storedBinding.discountOwnerId &&
        d.discount?.__typename === "DiscountAutomaticApp" &&
        d.discount?.appDiscountType?.functionId === discFn.id,
    );
    if (verifiedExisting) {
      return { id: verifiedExisting.id };
    }
  }

  // Strict match: find automatic discount linked directly to our app's Function ID
  const matchingDisc = discountNodes.find(
    (d) =>
      d.discount?.__typename === "DiscountAutomaticApp" &&
      d.discount?.appDiscountType?.functionId === discFn.id,
  );

  if (matchingDisc) {
    await prisma.shopFunctionBinding.upsert({
      where: { shop },
      create: {
        shop,
        discountOwnerId: matchingDisc.id,
        discountFunctionId: discFn.id,
      },
      update: {
        discountOwnerId: matchingDisc.id,
        discountFunctionId: discFn.id,
      },
    });
    return { id: matchingDisc.id };
  }

  // No discount resource exists for our function: create one
  const createDiscountMutation = `#graphql
    mutation CreateWholesaleDiscount($automaticAppDiscount: DiscountAutomaticAppInput!) {
      discountAutomaticAppCreate(automaticAppDiscount: $automaticAppDiscount) {
        automaticAppDiscount {
          discountId
          title
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  // Shopify requires automatic discount titles to be unique per shop. Another app
  // (or another install of this app, e.g. prod vs dev on one store) or the merchant may
  // already own an automatic discount with our title. Retry with a numbered suffix so
  // owner provisioning (and therefore every publish) does not fail permanently.
  let createdId: string | undefined;
  let lastError = "Failed to create Discount resource";
  for (let attempt = 0; attempt < DISCOUNT_TITLE_ATTEMPTS && !createdId; attempt++) {
    const title = discountOwnerTitle(attempt);
    const createResponse = await adminClient.graphql(createDiscountMutation, {
      variables: {
        automaticAppDiscount: {
          title,
          functionId: discFn.id,
          discountClasses: ["PRODUCT"],
          combinesWith: {
            orderDiscounts: true,
            productDiscounts: true,
            shippingDiscounts: true,
          },
          startsAt: new Date().toISOString(),
        },
      },
    });

    const createJson = (await createResponse.json()) as {
      data?: {
        discountAutomaticAppCreate?: {
          automaticAppDiscount?: { discountId: string; title: string };
          userErrors?: Array<{ field?: string[] | null; message: string }>;
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (createJson.errors && createJson.errors.length > 0) {
      return { error: createJson.errors.map((e) => e.message).join(", ") };
    }

    const userErrors = createJson.data?.discountAutomaticAppCreate?.userErrors;
    if (userErrors && userErrors.length > 0) {
      lastError = userErrors.map((e) => e.message).join(", ");
      if (userErrors.every(isDuplicateTitleError)) continue;
      return { error: lastError };
    }

    createdId = createJson.data?.discountAutomaticAppCreate?.automaticAppDiscount?.discountId;
    if (!createdId) {
      return { error: "Failed to create Discount resource" };
    }
  }
  if (!createdId) {
    return { error: lastError };
  }

  // Cache newly created binding
  await prisma.shopFunctionBinding.upsert({
    where: { shop },
    create: {
      shop,
      discountOwnerId: createdId,
      discountFunctionId: discFn.id,
    },
    update: {
      discountOwnerId: createdId,
      discountFunctionId: discFn.id,
    },
  });

  return { id: createdId };
}

/**
 * Publishes derived validation snapshot to the Validation Function owner metafield.
 */
export async function publishValidationSnapshot(
  shop: string,
  adminClient?: AdminGqlClient,
): Promise<PublishResult> {
  const snapshot = await getValidationSnapshot(shop);
  const oversized = oversizedSnapshotMessage("Checkout validation", snapshot);
  if (oversized) {
    return { success: false, snapshot, error: oversized };
  }

  if (!adminClient) {
    return { success: true, snapshot };
  }

  try {
    const owner = await resolveValidationOwner(shop, adminClient);
    if (owner.error || !owner.id) {
      return {
        success: false,
        snapshot,
        error: owner.error || "Failed to resolve Validation owner ID",
      };
    }

    const setMetafieldMutation = `#graphql
      mutation SetValidationMetafield($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          metafields {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const setResponse = await adminClient.graphql(setMetafieldMutation, {
      variables: {
        metafields: [
          {
            ownerId: owner.id,
            namespace: "$app:wholesale_rules",
            key: "cart_validation",
            type: "json",
            value: JSON.stringify(snapshot),
          },
        ],
      },
    });

    const setJson = (await setResponse.json()) as {
      data?: {
        metafieldsSet?: {
          metafields?: Array<{ id: string }>;
          userErrors?: Array<{ message: string }>;
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (setJson.errors && setJson.errors.length > 0) {
      return {
        success: false,
        snapshot,
        error: setJson.errors.map((e) => e.message).join(", "),
      };
    }

    const userErrors = setJson.data?.metafieldsSet?.userErrors;
    if (userErrors && userErrors.length > 0) {
      return {
        success: false,
        snapshot,
        error: userErrors.map((e) => e.message).join(", "),
      };
    }

    return { success: true, snapshot };
  } catch (err) {
    return {
      success: false,
      snapshot,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Publishes derived discount snapshot to the Discount Function owner metafield.
 */
export async function publishDiscountSnapshot(
  shop: string,
  adminClient?: AdminGqlClient,
): Promise<PublishDiscountResult> {
  const snapshot = await getDiscountSnapshot(shop);
  const oversized = oversizedSnapshotMessage("Volume discount", snapshot);
  if (oversized) {
    return { success: false, snapshot, error: oversized };
  }

  if (!adminClient) {
    return { success: true, snapshot };
  }

  try {
    const owner = await resolveDiscountOwner(shop, adminClient);
    if (owner.error || !owner.id) {
      return {
        success: false,
        snapshot,
        error: owner.error || "Failed to resolve Discount owner ID",
      };
    }

    const setMetafieldMutation = `#graphql
      mutation SetDiscountMetafield($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          metafields {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const setResponse = await adminClient.graphql(setMetafieldMutation, {
      variables: {
        metafields: [
          {
            ownerId: owner.id,
            namespace: "$app:wholesale_rules",
            key: "discount_config",
            type: "json",
            value: JSON.stringify(snapshot),
          },
        ],
      },
    });

    const setJson = (await setResponse.json()) as {
      data?: {
        metafieldsSet?: {
          metafields?: Array<{ id: string }>;
          userErrors?: Array<{ message: string }>;
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (setJson.errors && setJson.errors.length > 0) {
      return {
        success: false,
        snapshot,
        error: setJson.errors.map((e) => e.message).join(", "),
      };
    }

    const userErrors = setJson.data?.metafieldsSet?.userErrors;
    if (userErrors && userErrors.length > 0) {
      return {
        success: false,
        snapshot,
        error: userErrors.map((e) => e.message).join(", "),
      };
    }

    return { success: true, snapshot };
  } catch (err) {
    return {
      success: false,
      snapshot,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const CONFIRM_METAFIELDS_QUERY = `#graphql
  query ConfirmWholesaleMetafields($validationId: ID!, $discountId: ID!) {
    validationOwner: node(id: $validationId) {
      ... on Validation {
        storedValidation: metafield(namespace: "$app:wholesale_rules", key: "cart_validation") {
          value
        }
      }
    }
    discountOwner: node(id: $discountId) {
      ... on DiscountAutomaticNode {
        storedDiscount: metafield(namespace: "$app:wholesale_rules", key: "discount_config") {
          value
        }
      }
    }
  }
`;

async function confirmPublishedMetafields(
  adminClient: AdminGqlClient,
  validationId: string,
  discountId: string,
  validationSnapshot: ValidationFunctionConfig,
  discountSnapshot: DiscountFunctionConfig,
): Promise<"match" | "mismatch" | "unavailable"> {
  try {
    const response = await adminClient.graphql(CONFIRM_METAFIELDS_QUERY, {
      variables: { validationId, discountId },
    });
    if ("ok" in response && !(response as { ok: boolean }).ok) {
      return "unavailable";
    }
    const json = (await response.json()) as {
      data?: {
        validationOwner?: { storedValidation?: { value?: string } | null } | null;
        discountOwner?: { storedDiscount?: { value?: string } | null } | null;
      };
      errors?: Array<{ message: string }>;
    };
    if (json.errors && json.errors.length > 0) {
      return "unavailable";
    }
    const validationValue = json.data?.validationOwner?.storedValidation?.value;
    const discountValue = json.data?.discountOwner?.storedDiscount?.value;
    if (typeof validationValue !== "string" || typeof discountValue !== "string") {
      return "mismatch";
    }
    const validationMatches =
      canonicalJson(JSON.parse(validationValue)) === canonicalJson(validationSnapshot);
    const discountMatches =
      canonicalJson(JSON.parse(discountValue)) === canonicalJson(discountSnapshot);
    return validationMatches && discountMatches ? "match" : "mismatch";
  } catch {
    return "unavailable";
  }
}

type MetafieldWriteResult =
  | { status: "applied" }
  | { status: "rejected"; error: string; staleOwner: boolean }
  | { status: "ambiguous"; error: string };

function ownerErrorLooksStale(message: string): boolean {
  const text = message.toLowerCase();
  return (
    text.includes("does not exist") ||
    text.includes("not found") ||
    text.includes("invalid id") ||
    text.includes("could not find") ||
    text.includes("owner")
  );
}

async function writeWholesaleMetafields(
  adminClient: AdminGqlClient,
  validationOwnerId: string,
  discountOwnerId: string,
  validationSnapshot: ValidationFunctionConfig,
  discountSnapshot: DiscountFunctionConfig,
): Promise<MetafieldWriteResult> {
  const setMetafieldsMutation = `#graphql
    mutation SetAllMetafields($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
        }
        userErrors {
          field
          message
        }
      }
    }
  `;
  const setResponse = await adminClient.graphql(setMetafieldsMutation, {
    variables: {
      metafields: [
        {
          ownerId: validationOwnerId,
          namespace: "$app:wholesale_rules",
          key: "cart_validation",
          type: "json",
          value: JSON.stringify(validationSnapshot),
        },
        {
          ownerId: discountOwnerId,
          namespace: "$app:wholesale_rules",
          key: "discount_config",
          type: "json",
          value: JSON.stringify(discountSnapshot),
        },
      ],
    },
  });
  const setJson = (await setResponse.json()) as {
    data?: {
      metafieldsSet?: {
        metafields?: Array<{ id: string }>;
        userErrors?: Array<{ message: string }>;
      };
    };
    errors?: Array<{ message: string }>;
  };

  if (setJson.errors && setJson.errors.length > 0) {
    return { status: "ambiguous", error: setJson.errors.map((error) => error.message).join(", ") };
  }
  const metafieldsSetData = setJson.data?.metafieldsSet;
  if (!metafieldsSetData) {
    return { status: "ambiguous", error: "Missing mutation payload in Shopify GraphQL response" };
  }
  const userErrors = metafieldsSetData.userErrors;
  if (userErrors && userErrors.length > 0) {
    const error = userErrors.map((item) => item.message).join(", ");
    return { status: "rejected", error, staleOwner: ownerErrorLooksStale(error) };
  }
  const returnedMetafields = metafieldsSetData.metafields || [];
  if (returnedMetafields.length < 2) {
    return {
      status: "ambiguous",
      error: `Incomplete metafield confirmation from Shopify (expected 2, received ${returnedMetafields.length})`,
    };
  }
  return { status: "applied" };
}

/**
 * Publishes both validation and discount snapshots in one metafieldsSet call.
 * The shop advisory lock is held from the rule read through the Shopify write so a
 * concurrent save cannot publish an older snapshot afterwards.
 * A lost response is reconciled by reading the metafields back. An unconfirmed
 * outcome is returned as `unknown` so callers do not roll back a write Shopify already stored.
 */
export async function publishAllSnapshots(
  shop: string,
  adminClient?: AdminGqlClient,
): Promise<PublishAllSnapshotsResult> {
  const result = await publishFunctionSnapshots(shop, adminClient);
  // Mirror for the Checkout UI extension only after the Function metafields are applied.
  // A mirror failure is logged and surfaced as a warning; it never rolls the Function config back.
  if (!result.success || result.outcome === "unknown" || result.outcome === "rejected" || !adminClient) {
    return result;
  }
  const checkoutMirror = await syncCheckoutMirror(
    shop,
    adminClient,
    result.validationSnapshot,
    result.discountSnapshot,
  );
  return { ...result, checkoutMirror };
}

/**
 * True only when both Function owners exist and hold the current snapshot, i.e. a
 * Function publish has succeeded for the current rules. The checkout mirror backfill
 * is gated on this so the mirror is never written ahead of the Function config.
 */
export function functionConfigInSync(state: CheckoutSyncState | null | undefined): boolean {
  return state?.validationOwner.kind === "matched" && state.discountOwner.kind === "matched";
}

/**
 * Idempotent backfill for shops whose rules were published before the mirror
 * existed. Writes only if the mirror is missing or differs from the active rules.
 * Callers must check functionConfigInSync() first (mirror only after the Function write).
 */
export async function backfillCheckoutMirror(
  shop: string,
  adminClient: AdminGqlClient,
): Promise<MirrorSyncResult> {
  const activeRecords = await prisma.wholesaleRule.findMany({ where: { shop, status: "active" } });
  const activeRules = activeRecords.map(toDomainRule);
  const config = { version: CURRENT_RULE_SCHEMA_VERSION, rules: activeRules };
  return syncCheckoutMirror(shop, adminClient, deriveValidationConfig(config), deriveDiscountConfig(config));
}

async function publishFunctionSnapshots(
  shop: string,
  adminClient?: AdminGqlClient,
): Promise<PublishAllSnapshotsResult> {
  const emptyValidation: ValidationFunctionConfig = {
    version: CURRENT_RULE_SCHEMA_VERSION,
    rules: [],
  };
  const emptyDiscount: DiscountFunctionConfig = {
    version: CURRENT_RULE_SCHEMA_VERSION,
    rules: [],
  };

  try {
    return await prisma.$transaction(async (tx) => {
      await lockShop(tx, shop);
      const activeRecords = await tx.wholesaleRule.findMany({
        where: { shop, status: "active" },
      });
      const activeRules = activeRecords.map(toDomainRule);
      const validationSnapshot = deriveValidationConfig({
        version: CURRENT_RULE_SCHEMA_VERSION,
        rules: activeRules,
      });
      const discountSnapshot = deriveDiscountConfig({
        version: CURRENT_RULE_SCHEMA_VERSION,
        rules: activeRules,
      });

      const budget = validateSnapshotBudget(validationSnapshot, discountSnapshot);
      if (!budget.isValid) {
        return {
          success: false,
          outcome: "rejected" as const,
          validationSnapshot,
          discountSnapshot,
          error: budget.errors.map((error) => error.message).join(" "),
        };
      }

      if (!adminClient) {
        return {
          success: true,
          outcome: "applied" as const,
          validationSnapshot,
          discountSnapshot,
        };
      }

      let valOwnerId: string | undefined;
      let discOwnerId: string | undefined;

      const settleAmbiguous = async (error: string): Promise<PublishAllSnapshotsResult> => {
        if (!valOwnerId || !discOwnerId) {
          return {
            success: false,
            outcome: "unknown",
            validationSnapshot,
            discountSnapshot,
            error,
          };
        }
        const confirmation = await confirmPublishedMetafields(
          adminClient,
          valOwnerId,
          discOwnerId,
          validationSnapshot,
          discountSnapshot,
        );
        if (confirmation === "match") {
          return {
            success: true,
            outcome: "applied",
            validationSnapshot,
            discountSnapshot,
          };
        }
        if (confirmation === "mismatch") {
          return {
            success: false,
            outcome: "rejected",
            validationSnapshot,
            discountSnapshot,
            error,
          };
        }
        return {
          success: false,
          outcome: "unknown",
          validationSnapshot,
          discountSnapshot,
          error,
        };
      };

      try {
        const cachedBinding = await tx.shopFunctionBinding.findUnique({ where: { shop } });
        if (cachedBinding?.validationOwnerId && cachedBinding.discountOwnerId) {
          valOwnerId = cachedBinding.validationOwnerId;
          discOwnerId = cachedBinding.discountOwnerId;
          const direct = await writeWholesaleMetafields(
            adminClient,
            cachedBinding.validationOwnerId,
            cachedBinding.discountOwnerId,
            validationSnapshot,
            discountSnapshot,
          );
          if (direct.status === "applied") {
            return {
              success: true,
              outcome: "applied",
              validationSnapshot,
              discountSnapshot,
            };
          }
          if (direct.status === "ambiguous") {
            return settleAmbiguous(direct.error);
          }
          if (!direct.staleOwner) {
            return {
              success: false,
              outcome: "rejected",
              validationSnapshot,
              discountSnapshot,
              error: direct.error,
            };
          }
          valOwnerId = undefined;
          discOwnerId = undefined;
        }

        const valOwner = await resolveValidationOwner(shop, adminClient);
        if (valOwner.error || !valOwner.id) {
          return {
            success: false,
            outcome: "rejected",
            validationSnapshot,
            discountSnapshot,
            error: `Validation resolution failed: ${valOwner.error}`,
          };
        }
        valOwnerId = valOwner.id;

        const discOwner = await resolveDiscountOwner(shop, adminClient);
        if (discOwner.error || !discOwner.id) {
          return {
            success: false,
            outcome: "rejected",
            validationSnapshot,
            discountSnapshot,
            error: `Discount resolution failed: ${discOwner.error}`,
          };
        }
        discOwnerId = discOwner.id;

        const written = await writeWholesaleMetafields(
          adminClient,
          valOwner.id,
          discOwner.id,
          validationSnapshot,
          discountSnapshot,
        );
        if (written.status === "applied") {
          return {
            success: true,
            outcome: "applied",
            validationSnapshot,
            discountSnapshot,
          };
        }
        if (written.status === "ambiguous") {
          return settleAmbiguous(written.error);
        }
        return {
          success: false,
          outcome: "rejected",
          validationSnapshot,
          discountSnapshot,
          error: written.error,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return settleAmbiguous(message);
      }
    }, SHOP_PUBLISH_TX);
  } catch (err) {
    return {
      success: false,
      outcome: "unknown",
      validationSnapshot: emptyValidation,
      discountSnapshot: emptyDiscount,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface OwnerSyncState {
  kind: "matched" | "mismatch" | "missing" | "unknown";
  enabled?: boolean;
  reason?: "request" | "identity" | "invalid-config";
  message?: string;
}

export interface CheckoutSyncState {
  validationOwner: OwnerSyncState;
  discountOwner: OwnerSyncState;
  observedAt: string;
}

const READ_OWNERS_QUERY = `#graphql
  query ReadOwnerNodes($validationId: ID!, $discountId: ID!) {
    validationNode: node(id: $validationId) {
      id
      __typename
      ... on Validation {
        enabled
        shopifyFunction {
          id
        }
        metafield(namespace: "$app:wholesale_rules", key: "cart_validation") {
          value
        }
      }
    }
    discountNode: node(id: $discountId) {
      id
      __typename
      ... on DiscountAutomaticNode {
        automaticDiscount {
          __typename
          ... on DiscountAutomaticApp {
            status
            appDiscountType {
              functionId
            }
          }
        }
        metafield(namespace: "$app:wholesale_rules", key: "discount_config") {
          value
        }
      }
    }
  }
`;

/**
 * Read-only health check that reads actual owner nodes and metafields from Shopify.
 * Never creates or enables owners. Compares semantic contents to derived desired state.
 */
export async function getCheckoutSyncState(
  shop: string,
  adminClient: AdminGqlClient,
): Promise<CheckoutSyncState> {
  const observedAt = new Date().toISOString();
  const binding = await prisma.shopFunctionBinding.findUnique({
    where: { shop },
  });
  if (!binding || (!binding.validationOwnerId && !binding.discountOwnerId)) {
    return {
      validationOwner: { kind: "missing", message: "Validation owner binding not configured" },
      discountOwner: { kind: "missing", message: "Discount owner binding not configured" },
      observedAt,
    };
  }

  // Get derived target configurations
  const [validationSnapshot, discountSnapshot] = await Promise.all([
    getValidationSnapshot(shop),
    getDiscountSnapshot(shop),
  ]);
  try {
    const validationIdToQuery = binding.validationOwnerId || "gid://shopify/Validation/0";
    const discountIdToQuery = binding.discountOwnerId || "gid://shopify/DiscountAutomaticNode/0";
    const response = await adminClient.graphql(READ_OWNERS_QUERY, {
      variables: {
        validationId: validationIdToQuery,
        discountId: discountIdToQuery,
      },
    });

    const hasOk = "ok" in response;
    if (hasOk && !(response as { ok: boolean }).ok) {
      return {
        validationOwner: { kind: "unknown", reason: "request", message: "Failed to query validation owner" },
        discountOwner: { kind: "unknown", reason: "request", message: "Failed to query discount owner" },
        observedAt,
      };
    }

    const json = (await response.json()) as {
      data?: {
        validationNode?: {
          id?: string;
          enabled?: boolean;
          metafield?: { value?: string };
        };
        discountNode?: {
          id?: string;
          automaticDiscount?: {
            status?: string;
          };
          metafield?: { value?: string };
        };
      };
    };
    const data = json.data;
    // 1. Evaluate Validation Owner
    let valState: OwnerSyncState;
    const valNode = data?.validationNode;
    if (!binding.validationOwnerId) {
      valState = { kind: "missing", message: "Validation owner binding not configured" };
    } else if (!valNode) {
      valState = { kind: "missing", message: "Validation owner node not found in Shopify" };
    } else {
      const isEnabled = Boolean(valNode.enabled);
      const rawMetafield = valNode.metafield?.value;
      if (!rawMetafield) {
        valState = validationSnapshot.rules.length === 0
          ? { kind: "matched", enabled: isEnabled }
          : { kind: "mismatch", enabled: isEnabled, message: "Missing cart_validation metafield on owner" };
      } else {
        try {
          const parsed = JSON.parse(rawMetafield);
          // Semantic comparison of rules
          const desiredJson = JSON.stringify(validationSnapshot.rules);
          const actualJson = JSON.stringify(parsed.rules || []);
          if (desiredJson === actualJson) {
            valState = { kind: "matched", enabled: isEnabled };
          } else {
            valState = { kind: "mismatch", enabled: isEnabled, message: "Cart validation configuration differs from local rules" };
          }
        } catch {
          valState = { kind: "unknown", reason: "invalid-config", enabled: isEnabled };
        }
      }
    }

    // 2. Evaluate Discount Owner
    let discState: OwnerSyncState;
    const discNode = data?.discountNode;
    if (!binding.discountOwnerId) {
      discState = { kind: "missing", message: "Discount owner binding not configured" };
    } else if (!discNode) {
      discState = { kind: "missing", message: "Discount owner node not found in Shopify" };
    } else {
      const autoDiscount = discNode.automaticDiscount;
      const isEnabled = autoDiscount?.status === "ACTIVE";
      const rawMetafield = discNode.metafield?.value;
      if (!rawMetafield) {
        discState = discountSnapshot.rules.length === 0
          ? { kind: "matched", enabled: isEnabled }
          : { kind: "mismatch", enabled: isEnabled, message: "Missing discount_config metafield on owner" };
      } else {
        try {
          const parsed = JSON.parse(rawMetafield);
          const desiredJson = JSON.stringify(discountSnapshot.rules);
          const actualJson = JSON.stringify(parsed.rules || []);
          if (desiredJson === actualJson) {
            discState = { kind: "matched", enabled: isEnabled };
          } else {
            discState = { kind: "mismatch", enabled: isEnabled, message: "Tier discount configuration differs from local rules" };
          }
        } catch {
          discState = { kind: "unknown", reason: "invalid-config", enabled: isEnabled };
        }
      }
    }

    return {
      validationOwner: valState,
      discountOwner: discState,
      observedAt,
    };
  } catch (err) {
    return {
      validationOwner: { kind: "unknown", reason: "request", message: String(err) },
      discountOwner: { kind: "unknown", reason: "request", message: String(err) },
      observedAt,
    };
  }
}

/**
 * Updates the titles of existing Shopify Function owner resources to the Withly Cart Rules brand.
 * Renames:
 * - Cart Validation owner -> "Withly Cart Rules Validation"
 * - Volume Discounts owner -> "Withly Cart Rules Volume Discounts"
 * Validates ownership using resolved function bindings.
 */
export async function updateFunctionOwnerTitles(
  shop: string,
  adminClient: AdminGqlClient,
): Promise<{ success: boolean; error?: string }> {
  const errors: string[] = [];

  // 1. Find existing Validation owner for our function without auto-creating
  try {
    const validationQuery = `#graphql
      query GetValidationsForRename {
        validations(first: 20) {
          nodes {
            id
            title
            enabled
            blockOnFailure
            shopifyFunction {
              id
            }
          }
        }
        shopifyFunctions(first: 25) {
          nodes {
            id
            title
            apiType
          }
        }
      }
    `;

    const valRes = await adminClient.graphql(validationQuery);
    const valJson = (await valRes.json()) as {
      data?: {
        validations?: {
          nodes?: Array<{
            id: string;
            title: string;
            enabled: boolean;
            blockOnFailure?: boolean;
            shopifyFunction?: { id: string };
          }>;
        };
        shopifyFunctions?: {
          nodes?: Array<{ id: string; title: string; apiType: string }>;
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (valJson.errors && valJson.errors.length > 0) {
      errors.push(`Validation query failed: ${valJson.errors.map((e) => e.message).join(", ")}`);
    } else {
      const valFunctions = valJson.data?.shopifyFunctions?.nodes || [];
      const valFn = findAppValidationFunction(valFunctions);
      if (valFn) {
        const existingVal = valJson.data?.validations?.nodes?.find(
          (v) => v.shopifyFunction?.id === valFn.id,
        );
        if (existingVal?.id) {
          const updateValidationMutation = `#graphql
            mutation UpdateValidationTitle($id: ID!, $validation: ValidationUpdateInput!) {
              validationUpdate(id: $id, validation: $validation) {
                validation {
                  id
                  title
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const updateRes = await adminClient.graphql(updateValidationMutation, {
            variables: {
              id: existingVal.id,
              validation: {
                title: "Withly Cart Rules Validation",
                enable: existingVal.enabled,
                ...(existingVal.blockOnFailure !== undefined
                  ? { blockOnFailure: existingVal.blockOnFailure }
                  : {}),
              },
            },
          });
          const updateJson = (await updateRes.json()) as {
            data?: {
              validationUpdate?: {
                validation?: { id: string; title: string };
                userErrors?: Array<{ message: string }>;
              };
            };
            errors?: Array<{ message: string }>;
          };

          if (updateJson.errors && updateJson.errors.length > 0) {
            errors.push(`Validation rename failed: ${updateJson.errors.map((e) => e.message).join(", ")}`);
          } else if (
            updateJson.data?.validationUpdate?.userErrors &&
            updateJson.data.validationUpdate.userErrors.length > 0
          ) {
            errors.push(
              `Validation rename user error: ${updateJson.data.validationUpdate.userErrors.map((e) => e.message).join(", ")}`,
            );
          } else if (!updateJson.data?.validationUpdate?.validation?.id) {
            errors.push("Validation rename failed: no updated resource returned");
          }
        }
      }
    }
  } catch (err) {
    errors.push(`Validation rename request error: ${String(err)}`);
  }

  // 2. Find existing Discount owner for our function without auto-creating
  try {
    const discountQuery = `#graphql
      query GetDiscountsForRename {
        discountNodes(first: 20) {
          nodes {
            id
            discount {
              __typename
              ... on DiscountAutomaticApp {
                title
                startsAt
                endsAt
                appliesOnOneTimePurchase
                appliesOnSubscription
                recurringCycleLimit
                combinesWith {
                  orderDiscounts
                  productDiscounts
                  shippingDiscounts
                }
                appDiscountType {
                  functionId
                }
              }
            }
          }
        }
        shopifyFunctions(first: 25) {
          nodes {
            id
            title
            apiType
          }
        }
      }
    `;

    const discRes = await adminClient.graphql(discountQuery);
    const discJson = (await discRes.json()) as {
      data?: {
        discountNodes?: {
          nodes?: Array<{
            id: string;
            discount?: {
              __typename?: string;
              title?: string;
              startsAt?: string;
              endsAt?: string | null;
              appliesOnOneTimePurchase?: boolean;
              appliesOnSubscription?: boolean;
              recurringCycleLimit?: number | null;
              combinesWith?: {
                orderDiscounts: boolean;
                productDiscounts: boolean;
                shippingDiscounts: boolean;
              };
              appDiscountType?: { functionId?: string };
            };
          }>;
        };
        shopifyFunctions?: {
          nodes?: Array<{ id: string; title: string; apiType: string }>;
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (discJson.errors && discJson.errors.length > 0) {
      errors.push(`Discount query failed: ${discJson.errors.map((e) => e.message).join(", ")}`);
    } else {
      const discFunctions = discJson.data?.shopifyFunctions?.nodes || [];
      const discFn = findAppDiscountFunction(discFunctions);
      if (discFn) {
        const existingDisc = discJson.data?.discountNodes?.nodes?.find(
          (d) =>
            d.discount?.__typename === "DiscountAutomaticApp" &&
            d.discount?.appDiscountType?.functionId === discFn.id,
        );
        const currentTitle = existingDisc?.discount?.title ?? "";
        // Already branded (possibly with a collision suffix such as "(2)"): renaming back to
        // the base title would fail on Shopify's unique-title rule, so leave it as is.
        if (existingDisc?.id && !currentTitle.startsWith(DISCOUNT_OWNER_TITLE)) {
          const updateDiscountMutation = `#graphql
            mutation UpdateDiscountTitle($id: ID!, $automaticAppDiscount: DiscountAutomaticAppInput!) {
              discountAutomaticAppUpdate(id: $id, automaticAppDiscount: $automaticAppDiscount) {
                automaticAppDiscount {
                  discountId
                  title
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const updateRes = await adminClient.graphql(updateDiscountMutation, {
            variables: {
              id: existingDisc.id,
              automaticAppDiscount: {
                title: DISCOUNT_OWNER_TITLE,
                ...(existingDisc.discount?.startsAt
                  ? { startsAt: existingDisc.discount.startsAt }
                  : {}),
                ...(existingDisc.discount?.endsAt !== undefined
                  ? { endsAt: existingDisc.discount.endsAt }
                  : {}),
                ...(existingDisc.discount?.appliesOnOneTimePurchase !== undefined
                  ? { appliesOnOneTimePurchase: existingDisc.discount.appliesOnOneTimePurchase }
                  : {}),
                ...(existingDisc.discount?.appliesOnSubscription !== undefined
                  ? { appliesOnSubscription: existingDisc.discount.appliesOnSubscription }
                  : {}),
                ...(existingDisc.discount?.recurringCycleLimit !== undefined
                  ? { recurringCycleLimit: existingDisc.discount.recurringCycleLimit }
                  : {}),
                ...(existingDisc.discount?.combinesWith
                  ? {
                      combinesWith: {
                        orderDiscounts: existingDisc.discount.combinesWith.orderDiscounts,
                        productDiscounts: existingDisc.discount.combinesWith.productDiscounts,
                        shippingDiscounts: existingDisc.discount.combinesWith.shippingDiscounts,
                      },
                    }
                  : {}),
              },
            },
          });
          const updateJson = (await updateRes.json()) as {
            data?: {
              discountAutomaticAppUpdate?: {
                automaticAppDiscount?: { discountId: string; title: string };
                userErrors?: Array<{ message: string }>;
              };
            };
            errors?: Array<{ message: string }>;
          };

          if (updateJson.errors && updateJson.errors.length > 0) {
            errors.push(`Discount rename failed: ${updateJson.errors.map((e) => e.message).join(", ")}`);
          } else if (
            updateJson.data?.discountAutomaticAppUpdate?.userErrors &&
            updateJson.data.discountAutomaticAppUpdate.userErrors.length > 0
          ) {
            errors.push(
              `Discount rename user error: ${updateJson.data.discountAutomaticAppUpdate.userErrors.map((e) => e.message).join(", ")}`,
            );
          } else if (!updateJson.data?.discountAutomaticAppUpdate?.automaticAppDiscount?.discountId) {
            errors.push("Discount rename failed: no updated resource returned");
          }
        }
      }
    }
  } catch (err) {
    errors.push(`Discount rename request error: ${String(err)}`);
  }

  if (errors.length > 0) {
    return { success: false, error: errors.join("; ") };
  }
  return { success: true };
}
