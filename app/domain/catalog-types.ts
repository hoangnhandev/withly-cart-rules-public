export interface RuleTargetDisplay {
  targetId: string;
  targetType: "product" | "variant";
  productId: string;
  productTitle: string;
  variantTitle?: string;
  sku?: string;
  image?: {
    url: string;
    altText?: string;
  };
}

export type CatalogTargetResult =
  | { kind: "found"; target: RuleTargetDisplay }
  | { kind: "unavailable"; targetId: string }
  | { kind: "error"; targetId: string; reason: "permission" | "request" };

export interface CatalogBatchResult {
  targets: Map<string, CatalogTargetResult>;
  hasPermissionError: boolean;
}
