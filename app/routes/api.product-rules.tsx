import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getProductRules, saveProductRule } from "../domain/product-rules-api.server";
import { parseQuickRuleInput, SHOPIFY_PRODUCT_GID } from "../domain/product-rules";
import { safeLogger } from "../logger.server";
import { merchantErrors } from "../domain/merchant-errors.server";
import { MERCHANT_COPY } from "../domain/merchant-errors";

/**
 * Backend for the product-details admin block and action extensions.
 * Auth: Shopify ID token sent automatically by the extension's fetch()
 * (authenticate.admin rejects anything else). Responses are wrapped in cors()
 * because extensions run on extensions.shopifycdn.com.
 *
 * GET  /api/product-rules?productId=gid://shopify/Product/1 -> { rules }
 * POST /api/product-rules  JSON QuickRuleInput               -> { rule } | { errors }
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, cors } = await authenticate.admin(request);
  const productId = new URL(request.url).searchParams.get("productId") ?? "";
  if (!SHOPIFY_PRODUCT_GID.test(productId)) {
    return cors(Response.json({ errors: [{ code: "INVALID_TARGET", message: "A product ID is required." }] }, { status: 400 }));
  }
  try {
    const rules = await getProductRules(session.shop, productId);
    return cors(Response.json({ productId, rules }));
  } catch (err) {
    safeLogger.error("product-rules GET failed", err);
    return cors(Response.json({ errors: [{ code: "SERVER_ERROR", message: "Couldn't load rules. Try again." }] }, { status: 500 }));
  }
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin, cors } = await authenticate.admin(request);
  if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
  if (request.method !== "POST") {
    return cors(Response.json({ errors: [{ code: "METHOD_NOT_ALLOWED", message: "Use POST." }] }, { status: 405 }));
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return cors(Response.json({ errors: [{ code: "INVALID_JSON", message: "Request body must be JSON." }] }, { status: 400 }));
  }
  const parsed = parseQuickRuleInput(body);
  if (!parsed.ok) {
    return cors(Response.json({ errors: merchantErrors("product-rules POST input", parsed.errors) }, { status: 422 }));
  }

  try {
    const result = await saveProductRule(session.shop, admin, parsed.input);
    if (!result.success) {
      const body = {
        errors: merchantErrors("product-rules POST", result.errors),
        ...(result.currentUpdatedAt ? { currentUpdatedAt: result.currentUpdatedAt } : {}),
      };
      return cors(Response.json(body, { status: result.status }));
    }
    return cors(Response.json({ rule: result.rule, ...(result.warning ? { warning: result.warning } : {}) }));
  } catch (err) {
    safeLogger.error("product-rules POST failed", err);
    return cors(Response.json({ errors: [{ code: "SERVER_ERROR", message: MERCHANT_COPY.generic }] }, { status: 500 }));
  }
};
