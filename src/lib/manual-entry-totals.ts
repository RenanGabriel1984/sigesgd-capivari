import { parseMoneyInput } from "@/lib/nfe-item-edit";

export interface ManualEntryCostLine {
  quantity: number;
  unitCost: string;
}

export interface ManualEntryCostSummary {
  lineTotals: Array<number | null>;
  subtotal: number;
  allPriced: boolean;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Retorna o total do item sem arredondar a quantidade nem inventar custo. */
export function calculateManualEntryItemTotal(
  quantity: number,
  unitCostText: string,
): number | null {
  if (!unitCostText.trim()) return null;
  const unitCost = parseMoneyInput(unitCostText);
  if (
    unitCost === null ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    return null;
  }
  return roundMoney(quantity * unitCost);
}

/** Soma os totais conhecidos e informa se todos os itens têm custo conferível. */
export function summarizeManualEntryCosts(
  items: readonly ManualEntryCostLine[],
): ManualEntryCostSummary {
  const lineTotals = items.map((item) =>
    calculateManualEntryItemTotal(item.quantity, item.unitCost),
  );
  return {
    lineTotals,
    subtotal: roundMoney(
      lineTotals.reduce<number>((sum, total) => sum + (total ?? 0), 0),
    ),
    allPriced: lineTotals.length > 0 && lineTotals.every((total) => total !== null),
  };
}

/** Diferença positiva significa que o total da nota é maior que os itens. */
export function compareManualEntryTotals(
  itemsSubtotal: number,
  invoiceTotal: number | null,
  allItemsPriced: boolean,
): number | null {
  if (
    !allItemsPriced ||
    invoiceTotal === null ||
    !Number.isFinite(itemsSubtotal) ||
    !Number.isFinite(invoiceTotal)
  ) {
    return null;
  }
  return roundMoney(invoiceTotal - itemsSubtotal);
}

/** Lê o valor total digitado em pt-BR; vazio ou inválido fica pendente. */
export function parseManualInvoiceTotal(value: string): number | null {
  return value.trim() ? parseMoneyInput(value) : null;
}
