import { describe, expect, it } from "vitest";
import { validateManualEntryDraft } from "@/lib/manual-entry-validation";

const validItem = {
  productId: "product-1",
  quantity: 2,
  unitOfMeasure: "un",
  areaId: "",
  locationId: "location-1",
};

describe("validateManualEntryDraft", () => {
  it("exige ao menos um item", () => {
    expect(validateManualEntryDraft([], "area-1")).toMatch(/pelo menos um item/i);
  });

  it("exige produto no item", () => {
    expect(validateManualEntryDraft([{ ...validItem, productId: "" }], "area-1")).toMatch(/produto no item 1/i);
  });

  it("rejeita quantidade zero, negativa ou não finita", () => {
    for (const quantity of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(validateManualEntryDraft([{ ...validItem, quantity }], "area-1")).toMatch(/quantidade maior que zero/i);
    }
  });

  it("exige unidade carregada do cadastro", () => {
    expect(validateManualEntryDraft([{ ...validItem, unitOfMeasure: "" }], "area-1")).toMatch(/unidade do item 1/i);
  });

  it("aceita a área padrão do cabeçalho", () => {
    expect(validateManualEntryDraft([{ ...validItem, areaId: "" }], "area-1")).toBeNull();
  });

  it("aceita área por item quando não há área padrão", () => {
    expect(validateManualEntryDraft([{ ...validItem, areaId: "area-2" }])).toBeNull();
  });

  it("exige área em todos os itens quando não há padrão no cabeçalho", () => {
    expect(validateManualEntryDraft([
      { ...validItem, areaId: "area-1" },
      { ...validItem, areaId: "" },
    ])).toMatch(/área\/subestoque.*item 2/i);
  });

  it("exige armário/local em cada item", () => {
    expect(validateManualEntryDraft([{ ...validItem, locationId: "" }], "area-1")).toMatch(/armário\/local.*item 1/i);
  });
});
