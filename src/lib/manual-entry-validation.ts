export interface ManualEntryValidationItem {
  productId: string;
  quantity: number;
  unitOfMeasure: string;
  areaId?: string;
  locationId?: string;
}

/**
 * Valida a conferência local antes de criar um rascunho de entrada.
 * As mesmas condições são exigidas pelo backend na confirmação:
 * produto, quantidade, unidade, área/subestoque e armário/local.
 */
export function validateManualEntryDraft(
  items: readonly ManualEntryValidationItem[],
  defaultAreaId?: string,
): string | null {
  if (items.length === 0) return "Adicione pelo menos um item à entrada.";

  for (const [index, item] of items.entries()) {
    const itemNumber = index + 1;
    if (!item.productId.trim()) {
      return `Selecione um produto no item ${itemNumber}.`;
    }
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      return `Informe uma quantidade maior que zero no item ${itemNumber}.`;
    }
    if (!item.unitOfMeasure.trim()) {
      return `A unidade do item ${itemNumber} não foi carregada do cadastro do produto.`;
    }
    if (!(item.areaId?.trim() || defaultAreaId?.trim())) {
      return `Defina a área/subestoque no cabeçalho ou no item ${itemNumber}.`;
    }
    if (!item.locationId?.trim()) {
      return `Selecione o armário/local de destino no item ${itemNumber}.`;
    }
  }

  return null;
}
