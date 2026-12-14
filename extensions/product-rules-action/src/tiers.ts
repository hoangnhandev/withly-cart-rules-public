/** "24:10, 48:15" <-> [{minQuantity:24, percentage:10}, ...]. Server validation stays authoritative. */
export interface Tier {
  minQuantity: number;
  percentage: number;
}

export function formatTiers(tiers: Tier[] | undefined): string {
  return [...(tiers ?? [])]
    .sort((a, b) => a.minQuantity - b.minQuantity)
    .map((t) => `${t.minQuantity}:${t.percentage}`)
    .join(", ");
}

export function parseTiers(text: string): { ok: true; tiers: Tier[] } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, tiers: [] };
  const tiers: Tier[] = [];
  for (const part of trimmed.split(/[,;\n]+/)) {
    const piece = part.trim();
    if (!piece) continue;
    const match = /^(\d+)\s*[:=]\s*(\d+(?:\.\d+)?)\s*%?$/.exec(piece);
    if (!match) return { ok: false, error: `"${piece}" isn't quantity:percent, for example 24:10.` };
    tiers.push({ minQuantity: Number(match[1]), percentage: Number(match[2]) });
  }
  return { ok: true, tiers };
}
