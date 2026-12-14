import { describe, expect, it } from "vitest";
import {
  calculateManualEntryItemTotal,
  compareManualEntryTotals,
  parseManualInvoiceTotal,
  summarizeManualEntryCosts,
} from "@/lib/manual-entry-totals";

describe("totais da entrada manual", () => {
  it("calcula o total do item a partir da quantidade e do custo unitário", () => {
    expect(calculateManualEntryItemTotal(50, "7,80")).toBe(390);
  });

  it("interpreta o total da nota no formato brasileiro", () => {
    expect(parseManualInvoiceTotal("R$ 390,00")).toBe(390);
  });

  it("soma os itens e informa quando todos possuem custo", () => {
    expect(
      summarizeManualEntryCosts([
        { quantity: 50, unitCost: "7,80" },
        { quantity: 2, unitCost: "12,50" },
      ]),
    ).toEqual({
      lineTotals: [390, 25],
      subtotal: 415,
      allPriced: true,
    });
  });

  it("não declara a soma completa quando há item sem custo", () => {
    expect(
      summarizeManualEntryCosts([
        { quantity: 50, unitCost: "7,80" },
        { quantity: 2, unitCost: "" },
      ]),
    ).toEqual({
      lineTotals: [390, null],
      subtotal: 390,
      allPriced: false,
    });
  });

  it("compara itens e nota sem bloquear diferenças legítimas", () => {
    expect(compareManualEntryTotals(390, 390, true)).toBe(0);
    expect(compareManualEntryTotals(390, 395, true)).toBe(5);
    expect(compareManualEntryTotals(390, 390, false)).toBeNull();
    expect(compareManualEntryTotals(390, null, true)).toBeNull();
  });

  it("recusa valores monetários negativos ou inválidos", () => {
    expect(parseManualInvoiceTotal("-10,00")).toBeNull();
    expect(parseManualInvoiceTotal("texto")).toBeNull();
    expect(calculateManualEntryItemTotal(2, "-5,00")).toBeNull();
  });
});
