/**
 * Resolve a legacy lot reference without guessing:
 * accept only an exact Convex lot ID or an exact lot number, and only when
 * the reference matches exactly one lot. Ambiguous matches return null.
 */
export type LegacyLotCandidate = {
  _id: string;
  lotNumber?: string | null;
};

export function resolveLegacyLotReference<T extends LegacyLotCandidate>(
  lots: readonly T[],
  reference: unknown,
): T | null {
  if (typeof reference !== "string" || reference.trim().length === 0) return null;
  const value = reference.trim();
  const matches = lots.filter((lot) =>
    String(lot._id) === value || lot.lotNumber === value,
  );
  return matches.length === 1 ? matches[0] : null;
}
