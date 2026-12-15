import { describe, expect, it } from "vitest";
import {
  entryRequiresPatrimonyUnits,
  resolveEntryItemMaterialType,
  validateEntryUnits,
} from "@/lib/material-types";

describe("Classificação mista por item da entrada", () => {
  it("prioriza a natureza individual e usa o cabeçalho somente como padrão", () => {
    expect(resolveEntryItemMaterialType("permanent", "consumption")).toBe("permanent");
    expect(resolveEntryItemMaterialType("consumption", "permanent")).toBe("consumption");
    expect(resolveEntryItemMaterialType(undefined, "permanent")).toBe("permanent");
  });

  it("abre a identificação patrimonial somente quando existe item permanente", () => {
    const mixedItems = [
      { materialType: "permanent" as const, quantity: 15 },
      { materialType: "consumption" as const, quantity: 15 },
      { materialType: "consumption" as const, quantity: 15 },
    ];
    expect(entryRequiresPatrimonyUnits(mixedItems, "consumption")).toBe(true);
    expect(entryRequiresPatrimonyUnits(mixedItems.slice(1), "consumption")).toBe(false);
  });

  it("exige uma identificação por CPU permanente, sem exigir unidades para periféricos de consumo", () => {
    expect(validateEntryUnits({
      materialType: "permanent",
      quantity: 2,
      units: [{ serialNumber: "CPU-SN-01" }, { serialNumber: "CPU-SN-02" }],
      productName: "Computador desktop",
      requireSerial: true,
    })).toBeNull();
    expect(validateEntryUnits({
      materialType: "permanent",
      quantity: 2,
      units: [{ serialNumber: "CPU-SN-01" }],
      productName: "Computador desktop",
      requireSerial: true,
    })).toContain("identificação provisória por unidade");
    expect(validateEntryUnits({
      materialType: "consumption",
      quantity: 2,
      units: [],
      productName: "Mouse USB",
    })).toBeNull();
  });
});
