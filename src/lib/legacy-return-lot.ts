/**
 * Resolve a legacy lot reference without guessing:
 * accept only an exact Convex lot ID or an exact lot number.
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
  return lots.find((lot) =>
    String(lot._id) === value || lot.lotNumber === value,
  ) ?? null;
}
