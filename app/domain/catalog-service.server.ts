import type { RuleTargetType } from "./types";
import type {
  CatalogBatchResult,
  CatalogTargetResult,
  RuleTargetDisplay,
} from "./catalog-types";
import { missingTargetMessage, targetIdIsSelected } from "./target-selection";

export { missingTargetMessage, targetIdIsSelected };

interface GraphQLClient {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
}

const NODES_QUERY = `#graphql
  query CatalogNodes($ids: [ID!]!) {
    nodes(ids: $ids) {
      id
      __typename
      ... on Product {
        title
        featuredImage {
          url
          altText
        }
      }
      ... on ProductVariant {
        title
        sku
        image {
          url
          altText
        }
        product {
          id
          title
          featuredImage {
            url
            altText
          }
        }
      }
    }
  }
`;

const BATCH_SIZE = 250;

/**
 * Loads metadata for target GIDs via Shopify Admin GraphQL nodes query.
 * Dedupes IDs, batches in chunks up to 250, and preserves per-ID outcomes.
 */
export async function loadRuleTargets(
  admin: GraphQLClient,
  targetIds: string[],
): Promise<CatalogBatchResult> {
  const resultMap = new Map<string, CatalogTargetResult>();
  const uniqueIds = Array.from(new Set(targetIds.filter(Boolean)));

  if (uniqueIds.length === 0) {
    return { targets: resultMap, hasPermissionError: false };
  }

  let hasPermissionError = false;

  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const chunk = uniqueIds.slice(i, i + BATCH_SIZE);
    try {
      const response = await admin.graphql(NODES_QUERY, {
        variables: { ids: chunk },
      });

      if (!response.ok) {
        const isPermission = response.status === 401 || response.status === 403;
        if (isPermission) hasPermissionError = true;
        for (const id of chunk) {
          resultMap.set(id, {
            kind: "error",
            targetId: id,
            reason: isPermission ? "permission" : "request",
          });
        }
        continue;
      }

      const json = await response.json();

      if (json.errors && json.errors.length > 0) {
        const errMessage = JSON.stringify(json.errors).toLowerCase();
        const isPermission =
          errMessage.includes("access denied") ||
          errMessage.includes("permission") ||
          errMessage.includes("unauthorized");
        if (isPermission) hasPermissionError = true;

        // If data is absent, mark all in chunk as error
        if (!json.data || !Array.isArray(json.data.nodes)) {
          for (const id of chunk) {
            resultMap.set(id, {
              kind: "error",
              targetId: id,
              reason: isPermission ? "permission" : "request",
            });
          }
          continue;
        }
      }
      interface ImageNode {
        url: string;
        altText?: string | null;
      }
      interface RawProductNode {
        id: string;
        __typename: "Product";
        title?: string | null;
        featuredImage?: ImageNode | null;
      }
      interface RawVariantNode {
        id: string;
        __typename: "ProductVariant";
        title?: string | null;
        sku?: string | null;
        image?: ImageNode | null;
        product?: {
          id: string;
          title?: string | null;
          featuredImage?: ImageNode | null;
        } | null;
      }
      type RawCatalogNode = RawProductNode | RawVariantNode | { __typename?: string };

      const rawNodes = json.data?.nodes;
      const nodes: Array<RawCatalogNode | null> = Array.isArray(rawNodes)
        ? (rawNodes as Array<RawCatalogNode | null>)
        : [];

      for (let j = 0; j < chunk.length; j++) {
        const requestedId = chunk[j];
        const node = nodes[j];

        if (!node) {
          resultMap.set(requestedId, {
            kind: "unavailable",
            targetId: requestedId,
          });
          continue;
        }

        if (node.__typename === "Product") {
          const prod = node as RawProductNode;
          const display: RuleTargetDisplay = {
            targetId: prod.id,
            targetType: "product",
            productId: prod.id,
            productTitle: prod.title || "Untitled Product",
            image: prod.featuredImage
              ? {
                  url: prod.featuredImage.url,
                  altText: prod.featuredImage.altText || undefined,
                }
              : undefined,
          };
          resultMap.set(requestedId, { kind: "found", target: display });
        } else if (node.__typename === "ProductVariant") {
          const variant = node as RawVariantNode;
          const parentProduct = variant.product;
          const display: RuleTargetDisplay = {
            targetId: variant.id,
            targetType: "variant",
            productId: parentProduct?.id || "",
            productTitle: parentProduct?.title || "Untitled Product",
            variantTitle: variant.title || undefined,
            sku: variant.sku || undefined,
            image: variant.image
              ? { url: variant.image.url, altText: variant.image.altText || undefined }
              : parentProduct?.featuredImage
                ? {
                    url: parentProduct.featuredImage.url,
                    altText: parentProduct.featuredImage.altText || undefined,
                  }
                : undefined,
          };
          resultMap.set(requestedId, { kind: "found", target: display });
        } else {
          resultMap.set(requestedId, {
            kind: "unavailable",
            targetId: requestedId,
          });
        }
      }
    } catch (err) {
      for (const id of chunk) {
        resultMap.set(id, {
          kind: "error",
          targetId: id,
          reason: "request",
        });
      }
    }
  }

  return {
    targets: resultMap,
    hasPermissionError,
  };
}

export interface VerifyTargetResult {
  valid: boolean;
  target?: RuleTargetDisplay;
  errorCode?: "TARGET_NOT_FOUND" | "TYPE_MISMATCH" | "PARENT_MISMATCH" | "CATALOG_ERROR" | "PERMISSION_DENIED";
  message?: string;
}

/**
 * Verifies a single target GID and its parent product GID against Shopify Admin GraphQL.
 * Enforces:
 * 1. Target exists in merchant's catalog.
 * 2. Type matches expected targetType ('product' or 'variant').
 * 3. If variant, parent productId matches the actual parent from Shopify.
 */
export async function verifyRuleTarget(
  admin: GraphQLClient,
  targetId: string,
  targetType: RuleTargetType,
  claimedProductId?: string,
): Promise<VerifyTargetResult> {
  if (!targetIdIsSelected(targetId)) {
    return {
      valid: false,
      errorCode: "TARGET_NOT_FOUND",
      message: missingTargetMessage(targetType),
    };
  }

  const batchResult = await loadRuleTargets(admin, [targetId]);
  if (batchResult.hasPermissionError) {
    return {
      valid: false,
      errorCode: "PERMISSION_DENIED",
      message: "App lacks read_products permission to access Shopify catalog.",
    };
  }

  const outcome = batchResult.targets.get(targetId);
  if (!outcome || outcome.kind === "unavailable") {
    return {
      valid: false,
      errorCode: "TARGET_NOT_FOUND",
      message: `The selected ${targetType} does not exist in your store catalog.`,
    };
  }

  if (outcome.kind === "error") {
    return {
      valid: false,
      errorCode: outcome.reason === "permission" ? "PERMISSION_DENIED" : "CATALOG_ERROR",
      message:
        outcome.reason === "permission"
          ? "App lacks permission to access products in this store."
          : "Failed to connect to Shopify catalog to verify target.",
    };
  }

  const { target } = outcome;
  if (target.targetType !== targetType) {
    return {
      valid: false,
      errorCode: "TYPE_MISMATCH",
      message: `Expected a ${targetType} but the target is a ${target.targetType}.`,
    };
  }

  if (targetType === "variant") {
    if (!target.productId) {
      return {
        valid: false,
        errorCode: "PARENT_MISMATCH",
        message: "Variant does not have an associated parent product.",
      };
    }
    if (claimedProductId && claimedProductId !== target.productId) {
      return {
        valid: false,
        errorCode: "PARENT_MISMATCH",
        message: `Claimed parent product (${claimedProductId}) does not match Shopify parent product (${target.productId}).`,
      };
    }
  }

  return {
    valid: true,
    target,
  };
}
