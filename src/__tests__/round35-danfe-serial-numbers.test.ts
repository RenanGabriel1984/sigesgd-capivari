import { describe, expect, it } from "vitest";
import { parseDanfeText } from "@/lib/danfe-ocr";
import { prefillPatrimonyUnitsFromSerialNumbers, validateEntryUnits } from "@/lib/material-types";
import { buildEntryDraftFromNfe, type NfeData } from "@/lib/nfe";

const CPU_SERIALS = [
  "1051265483086",
  "1051265483087",
  "1051265483088",
  "1051265483089",
  "1051265483090",
];

describe("R35 — números de série da DANFE até as unidades patrimoniais", () => {
  it("associa o bloco SERIE(s) ao item imediatamente anterior e para no próximo produto", () => {
    const text = [
      "DADOS DO PRODUTO / SERVIÇO",
      "5483 UDP AMD R5 16GB 500GB 84715010 5102 UN 5 2634,98 13174,90",
      "SERIE(s): 1051265483086 - 1051265483087 - 1051265483088 -",
      "1051265483089 - 1051265483090",
      "5649 TECLADO USB 84716052 5102 UN 5 20,00 100,00",
    ].join("\n");

    const parsed = parseDanfeText(text);
    const cpu = parsed.items.find((item) => item.code === "5483");
    const keyboard = parsed.items.find((item) => item.code === "5649");

    expect(cpu, "linha dos computadores reconhecida").toBeDefined();
    expect(cpu?.serialNumbers).toEqual(CPU_SERIALS);
    expect(cpu?.serialNumbersSource).toBe("danfe_ocr");
    expect(keyboard?.serialNumbers).toBeUndefined();
  });

  it("mantém a lista disponível e sinaliza quando a quantidade não corresponde ao número de séries", () => {
    const parsed = parseDanfeText([
      "DADOS DO PRODUTO / SERVIÇO",
      "5483 UDP AMD R5 16GB 500GB 84715010 5102 UN 2 2634,98 5269,96",
      "SERIE(s): 1051265483086",
    ].join("\n"));

    const cpu = parsed.items.find((item) => item.code === "5483");
    expect(cpu?.serialNumbers).toEqual(["1051265483086"]);
    expect(cpu?.needsReview).toBe(true);
    expect(cpu?.reviewNotes?.join(" ")).toContain("2 unidade(s)");
  });

  it("não confunde a série fiscal da NF com números de série de equipamentos", () => {
    const parsed = parseDanfeText([
      "NF-e Nº 15941",
      "SÉRIE: 001",
      "DADOS DO PRODUTO / SERVIÇO",
      "5483 UDP AMD R5 16GB 500GB 84715010 5102 UN 1 2634,98 2634,98",
    ].join("\n"));

    expect(parsed.items.find((item) => item.code === "5483")?.serialNumbers).toBeUndefined();
  });

  it("pré-preenche uma unidade por série sem atribuir número patrimonial", () => {
    const units = prefillPatrimonyUnitsFromSerialNumbers(CPU_SERIALS);

    expect(units).toHaveLength(5);
    expect(units.map((unit) => unit.serialNumber)).toEqual(CPU_SERIALS);
    expect(units.every((unit) => unit.serialNumberSource === "danfe_ocr")).toBe(true);
    expect(units.every((unit) => unit.patrimonyNumber === undefined)).toBe(true);
    expect(units.every((unit) => unit.patrimonyStatus === "in_stock")).toBe(true);
  });

  it("prepara uma posição vazia por unidade quando o OCR encontra menos séries que a quantidade", () => {
    const units = prefillPatrimonyUnitsFromSerialNumbers(
      ["SERIAL-001", "SERIAL-002"],
      "danfe_ocr",
      4,
    );

    expect(units).toHaveLength(4);
    expect(units.map((unit) => unit.serialNumber)).toEqual([
      "SERIAL-001", "SERIAL-002", "", "",
    ]);
    expect(units[2].serialNumberSource).toBeUndefined();
    expect(units[3].serialNumberSource).toBeUndefined();
  });

  it("preserva as séries revisadas ao montar o rascunho da entrada", () => {
    const parsed: NfeData = {
      accessKey: "35261132084616000184550010000159411485208061",
      number: "15941",
      series: "001",
      emissionDate: "2026-11-18",
      items: [{
        lineNumber: 1,
        code: "5483",
        description: "UDP AMD R5 16GB 500GB",
        unit: "UN",
        quantity: 5,
        unitValue: 2634.98,
        totalValue: 13174.9,
        serialNumbers: CPU_SERIALS,
        serialNumbersSource: "manual",
      }],
    };

    const draft = buildEntryDraftFromNfe(parsed, [{ productId: "product-cpu" }]);
    expect(draft.items[0].documentSerialNumbers).toEqual(CPU_SERIALS);
    expect(draft.items[0].documentSerialNumbersSource).toBe("manual");
  });

  it("bloqueia duplicidade de serial na validação da unidade patrimonial", () => {
    const error = validateEntryUnits({
      materialType: "permanent",
      quantity: 2,
      units: [
        { serialNumber: "SERIAL-ABC", serialNumberSource: "manual" },
        { serialNumber: " serial-abc ", serialNumberSource: "scanner" },
      ],
      productName: "Computador",
    });

    expect(error).toContain("duplicado");
  });

  it("permite conferência assistida quando os seriais são distintos", () => {
    const error = validateEntryUnits({
      materialType: "permanent",
      quantity: 2,
      units: [
        { serialNumber: "SERIAL-ABC", serialNumberSource: "manual" },
        { serialNumber: "SERIAL-DEF", serialNumberSource: "spreadsheet" },
      ],
      productName: "Computador",
      requireSerial: true,
    });

    expect(error).toBeNull();
  });
});
