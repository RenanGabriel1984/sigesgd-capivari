export interface StockAreaLotBalance {
  areaName?: string | null;
  quantityAvailable?: number | null;
}

export interface StockAreaSummary<T extends StockAreaLotBalance = StockAreaLotBalance> {
  hasLots: boolean;
  quantity: number;
  lots: T[];
}

/**
 * Resume os lotes de uma área sem descartar a associação quando o saldo chega
 * a zero. A associação de área vem do lote; não é inferida pelo produto.
 */
export function summarizeStockAreaLots<T extends StockAreaLotBalance>(
  lots: readonly T[] | null | undefined,
  areaName: string | null,
): StockAreaSummary<T> {
  if (!areaName) return { hasLots: false, quantity: 0, lots: [] };
  const matchingLots = (lots ?? []).filter((lot) => lot.areaName === areaName);
  const quantity = matchingLots.reduce((total, lot) => {
    const value = lot.quantityAvailable;
    return total + (typeof value === "number" && Number.isFinite(value) ? value : 0);
  }, 0);
  return { hasLots: matchingLots.length > 0, quantity, lots: matchingLots };
}
