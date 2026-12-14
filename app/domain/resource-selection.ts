import type { RuleTargetType } from "./types";
import type { RuleTargetDisplay } from "./catalog-types";

export interface PickedImage {
  originalSrc?: string;
  src?: string;
  url?: string;
  altText?: string;
}

export interface PickedResource {
  id?: string;
  title?: string;
  sku?: string;
  images?: PickedImage[];
  image?: PickedImage;
  product?: {
    id?: string;
    title?: string;
    images?: PickedImage[];
  };
  variants?: Array<{
    id?: string;
    title?: string;
    sku?: string;
    image?: PickedImage;
  }>;
}

export function targetFromResourceSelection(
  targetType: RuleTargetType,
  selected: PickedResource,
): { target: RuleTargetDisplay } | { message: string } {
  if (targetType === "product") {
    const id = selected.id ?? "";
    if (!id.startsWith("gid://shopify/Product/")) {
      return { message: "Select a product before saving this rule." };
    }
    const image = imageFrom(selected.images?.[0] ?? selected.image);
    return {
      target: {
        targetId: id,
        targetType: "product",
        productId: id,
        productTitle: selected.title || "Untitled Product",
        image,
      },
    };
  }

  const nested = (selected.variants ?? []).filter((variant) =>
    Boolean(variant.id?.includes("/ProductVariant/")),
  );
  if (nested.length > 1) {
    return { message: "Select a single variant." };
  }

  const directVariant = selected.id?.includes("/ProductVariant/") ? selected : null;
  const variant = nested[0] ?? directVariant;
  const variantId = variant?.id ?? "";
  if (!variantId.includes("/ProductVariant/")) {
    return { message: "Select a variant. Choosing only the product does not set a variant rule." };
  }

  const productId =
    selected.product?.id ||
    (selected.id?.startsWith("gid://shopify/Product/") ? selected.id : "") ||
    "";
  const productTitle = selected.product?.title || (nested.length === 1 ? selected.title : "") || "Untitled Product";
  const variantTitle = "title" in (variant ?? {}) ? variant?.title : undefined;
  const sku = "sku" in (variant ?? {}) ? variant?.sku : undefined;
  const image = imageFrom(
    (variant && "image" in variant ? variant.image : undefined) ||
      selected.image ||
      selected.product?.images?.[0] ||
      selected.images?.[0],
  );

  return {
    target: {
      targetId: variantId,
      targetType: "variant",
      productId,
      productTitle,
      variantTitle: variantTitle || undefined,
      sku: sku || undefined,
      image,
    },
  };
}

function imageFrom(image: PickedImage | undefined): RuleTargetDisplay["image"] {
  const url = image?.url || image?.originalSrc || image?.src || "";
  if (!url) return undefined;
  return { url, altText: image?.altText };
}
