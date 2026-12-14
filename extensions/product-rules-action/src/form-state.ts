/**
 * Pure form-state helpers for the "Edit Cart Rule" action. Kept out of the JSX so
 * the optimistic-lock handling can be unit tested.
 */
import { formatTiers, type Tier } from "./tiers";

export const NEW_RULE = "__new__";

export interface RuleView {
  id: string;
  title: string;
  status: string;
  scope: "product" | "variant";
  moq: number;
  casePackMultiple: number;
  discountTiers?: Tier[];
  updatedAt?: string;
}

export interface RuleForm {
  id: string;
  title: string;
  status: string;
  moq: string;
  casePackMultiple: string;
  tiers: string;
  /** Optimistic-lock token: the rule's updatedAt the edit is based on. */
  expectedUpdatedAt?: string;
  scope: "product" | "variant";
}

export interface SaveErrorBody {
  errors?: Array<{ code?: string; message?: string }>;
  /** Lock token after this same request changed the rule (own rollback / kept save). */
  currentUpdatedAt?: string;
}

export function formFor(rule: RuleView | null | undefined): RuleForm {
  return rule
    ? {
        id: rule.id,
        title: rule.title,
        status: rule.status,
        moq: String(rule.moq),
        casePackMultiple: String(rule.casePackMultiple),
        tiers: formatTiers(rule.discountTiers),
        expectedUpdatedAt: rule.updatedAt,
        scope: rule.scope,
      }
    : { id: NEW_RULE, title: "", status: "active", moq: "1", casePackMultiple: "1", tiers: "", scope: "product" };
}

export function isConflict(body: SaveErrorBody | null | undefined): boolean {
  return (body?.errors ?? []).some((e) => e.code === "CONCURRENT_MODIFICATION");
}

/**
 * Form after a failed save, given the rules refetched from the server.
 * - Real conflict (someone else changed the rule): load the server's current values
 *   and version so the merchant reviews them before saving again (`reloaded`).
 * - The rule's version changed only because of this request (publish failed and our own
 *   rollback restored it): keep the merchant's input, adopt the new version token.
 * - Anything else (validation errors): nothing was written, keep the form as is.
 */
export function formAfterSaveError(
  form: RuleForm,
  body: SaveErrorBody | null | undefined,
  freshRules: RuleView[] | null | undefined,
): { form: RuleForm; reloaded: boolean } {
  if (form.id === NEW_RULE) return { form, reloaded: false };
  if (isConflict(body)) {
    const fresh = (freshRules ?? []).find((r) => r.id === form.id);
    return fresh ? { form: formFor(fresh), reloaded: true } : { form, reloaded: false };
  }
  if (body?.currentUpdatedAt) {
    return { form: { ...form, expectedUpdatedAt: body.currentUpdatedAt }, reloaded: false };
  }
  return { form, reloaded: false };
}

/** One line of the red "not saved" alert: an i18n key, or a safe validation text from the server. */
export type ErrorLine = { key: string } | { text: string };

const CODE_KEYS: Record<string, string> = {
  RULE_NOT_FOUND: "errors.notFound",
  PUBLISH_FAILED: "errors.publishFailed",
  PUBLISH_UNCONFIRMED: "errors.publishUnconfirmed",
  ACTIVE_TARGET_OVERLAP: "errors.overlap",
  DUPLICATE_ACTIVE_TARGET: "errors.overlap",
  INVALID_TARGET: "errors.invalidTarget",
  INVALID_PARENT_PRODUCT: "errors.invalidTarget",
  INVALID_STATUS: "errors.invalidStatus",
  INVALID_QUANTITY: "errors.invalidQuantity",
  INVALID_TIER: "errors.invalidTier",
  INVALID_PERCENTAGE: "errors.invalidPercentage",
  SNAPSHOT_TOO_LARGE: "errors.tooLarge",
};

/** Field-level validation whose server text only restates the merchant's own numbers. */
const VALUE_CODES = new Set([
  "MOQ_INCOMPATIBLE_WITH_CASE_PACK",
  "TIER_BELOW_MOQ",
  "TIER_NOT_CASE_PACK_MULTIPLE",
  "UNSORTED_OR_DUPLICATE_TIERS",
  "UNSORTED_PERCENTAGES",
]);

const INTERNAL_DETAIL =
  /gid:\/\/|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|myshopify\.com|https?:\/\/|graphql|prisma|transaction|exception|stack/i;

/**
 * What the red alert shows after a failed save. Never echoes raw server text except
 * id-free validation messages. A concurrent modification shows NO red alert: the
 * info banner (latest values reloaded) is the whole message.
 */
export function saveErrorLines(body: SaveErrorBody | null | undefined): ErrorLine[] {
  if (isConflict(body)) return [];
  const lines: ErrorLine[] = [];
  const seen = new Set<string>();
  const push = (line: ErrorLine) => {
    const id = "key" in line ? `k:${line.key}` : `t:${line.text}`;
    if (!seen.has(id)) {
      seen.add(id);
      lines.push(line);
    }
  };
  for (const error of body?.errors ?? []) {
    const code = error.code ?? "";
    const text = (error.message ?? "").trim();
    if (VALUE_CODES.has(code) && text && !INTERNAL_DETAIL.test(text)) push({ text });
    else push({ key: CODE_KEYS[code] ?? "errors.generic" });
  }
  return lines.length > 0 ? lines : [{ key: "errors.generic" }];
}
