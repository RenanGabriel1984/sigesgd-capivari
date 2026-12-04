import { describe, expect, it } from "vitest";
import { summarizeStockAreaLots } from "@/lib/stock-area-view";

describe("resumo de estoque por área", () => {
  it("soma somente os lotes da área selecionada", () => {
    const result = summarizeStockAreaLots([
      { areaName: "Limpeza", quantityAvailable: 8 },
      { areaName: "Copa e Cozinha", quantityAvailable: 5 },
      { areaName: "Limpeza", quantityAvailable: 2 },
    ], "Limpeza");

    expect(result.hasLots).toBe(true);
    expect(result.quantity).toBe(10);
    expect(result.lots).toHaveLength(2);
  });

  it("mantém o produto associado à área mesmo quando o saldo chega a zero", () => {
    const result = summarizeStockAreaLots([
      { areaName: "Limpeza", quantityAvailable: 0 },
      { areaName: "Copa e Cozinha", quantityAvailable: 4 },
    ], "Limpeza");

    expect(result.hasLots).toBe(true);
    expect(result.quantity).toBe(0);
    expect(result.lots).toHaveLength(1);
  });

  it("não cria associação nem saldo para uma área sem lote correspondente", () => {
    const result = summarizeStockAreaLots([
      { areaName: "Limpeza", quantityAvailable: 8 },
    ], "Água Mineral");

    expect(result).toEqual({ hasLots: false, quantity: 0, lots: [] });
  });
});
