import { safeLogger } from "../logger.server";
import { toMerchantErrors, type MerchantError } from "./merchant-errors";

/**
 * Logs the detailed errors server-side (safeLogger redacts tokens/secrets) and
 * returns merchant-safe copy. Use for every error that reaches the admin UI.
 */
export function merchantErrors(
  context: string,
  errors: ReadonlyArray<{ code?: string; message?: string; field?: string }> | undefined,
): MerchantError[] {
  safeLogger.warn(`${context} failed`, {
    errors: (errors ?? []).map((e) => ({ code: e.code, field: e.field, detail: e.message })),
  });
  return toMerchantErrors(errors);
}

/**
 * Route-action wrapper: maps `errors` on a returned `{ success: false, errors }`
 * object to merchant copy (logging the details). Responses/redirects pass through.
 */
export function withMerchantErrors<T>(context: string, result: T): T {
  if (
    result &&
    typeof result === "object" &&
    !(result instanceof Response) &&
    Array.isArray((result as { errors?: unknown }).errors)
  ) {
    const typed = result as unknown as { errors: Array<{ code?: string; message?: string; field?: string }> };
    return { ...result, errors: merchantErrors(context, typed.errors) } as T;
  }
  return result;
}
