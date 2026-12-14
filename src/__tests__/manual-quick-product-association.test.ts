import { describe, expect, it } from "vitest";
import { associateManualQuickProduct } from "@/lib/quickProduct";

describe("associateManualQuickProduct", () => {
  const form = {
    unitOfMeasure: "pct",
    brand: "Delicate",
    model: "Folha dupla",
    specification: "Pacote com 4 rolos",
  };

  it("associa o produto somente à linha selecionada e preserva dados da entrada", () => {
    const items = [
      { productId: "", quantity: 50, unitCost: "7.80", unitOfMeasure: "", brand: "", model: "", specification: "", areaId: "area-1", locationId: "cabinet-1", supplierLotNumber: "L1", photoStorageId: "photo-1" },
      { productId: "", quantity: 2, unitCost: "3.00", unitOfMeasure: "", brand: "", model: "", specification: "", areaId: "area-2", locationId: "cabinet-2", supplierLotNumber: "", photoStorageId: "" },
    ];

    const result = associateManualQuickProduct(items, 0, "product-new", form);

    expect(result[0]).toEqual({
      ...items[0],
      productId: "product-new",
      unitOfMeasure: "pct",
      brand: "Delicate",
      model: "Folha dupla",
      specification: "Pacote com 4 rolos",
    });
    expect(result[1]).toEqual(items[1]);
  });

  it("não altera os itens quando o índice é inválido", () => {
    const items = [{ productId: "", quantity: 1, unitOfMeasure: "", brand: "", model: "", specification: "" }];
    expect(associateManualQuickProduct(items, 4, "product-new", form)).toBe(items);
  });
});
