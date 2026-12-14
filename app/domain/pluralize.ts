/**
 * Count copy for the admin UI.
 * A count of exactly 1 uses the singular noun. Zero and every other count use the plural.
 * `plural` defaults to `${singular}s`; pass it for irregular nouns.
 */
export function pluralNoun(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

/** Full label, for example `pluralize(1, "tier")` is `"1 tier"`. */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${pluralNoun(count, singular, plural)}`;
}

/** Parenthetical status counts on Home Checkout Health, e.g. "2 drafts, 1 disabled rule". */
export function ruleStatusCountsLabel(
  draftCount: number,
  disabledCount: number,
  total?: number,
): string {
  const base = `${pluralize(draftCount, "draft")}, ${pluralize(disabledCount, "disabled rule")}`;
  return total === undefined ? base : `${base}, ${total} total`;
}
