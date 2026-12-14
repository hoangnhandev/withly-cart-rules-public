const MAX_LABEL_CHARS = 80;

export function buyerItemLabel(productTitle?: string | null, variantTitle?: string | null): string {
  const product = sanitizeLabel(productTitle);
  const variant = sanitizeLabel(variantTitle);
  if (product && variant && variant !== "Default Title" && variant !== product) {
    return clip(`${product} (${variant})`);
  }
  if (product) return clip(product);
  if (variant && variant !== "Default Title") return clip(variant);
  return "This item";
}

export function checkoutBlockMessage(input: {
  productTitle?: string | null;
  variantTitle?: string | null;
  moq: number;
  casePackMultiple: number;
  reason: "below-moq" | "invalid-pack";
}): string {
  const label = buyerItemLabel(input.productTitle, input.variantTitle);
  if (input.reason === "below-moq") {
    return `${label} requires a minimum quantity of ${input.moq}.`;
  }
  return `${label} must be ordered in multiples of ${input.casePackMultiple}.`;
}

function sanitizeLabel(value?: string | null): string {
  const trimmed = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!trimmed || trimmed.startsWith("gid://")) return "";
  return trimmed;
}

function clip(value: string): string {
  if (value.length <= MAX_LABEL_CHARS) return value;
  return `${value.slice(0, MAX_LABEL_CHARS - 1)}…`;
}
