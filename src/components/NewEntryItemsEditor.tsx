import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Check, ChevronsUpDown, Plus, Trash2 } from "lucide-react";
import { FileUpload } from "@/components/FileUpload";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { UNIT_LABELS } from "@/types/constants";
import { formatCurrency } from "@/lib/br-validators";
import { calculateManualEntryItemTotal } from "@/lib/manual-entry-totals";


interface ItemEditorProps {
  items: any[];
  products: any[];
  locations: any[];
  areas?: Array<{ _id: string; name: string }>;
  defaultAreaName?: string;
  disableAreaSelection?: boolean;
  requireUnitCost?: boolean;
  onUpdateItem: (index: number, field: any, value: string) => void;
  onAddItem: () => void;
  onRemoveItem: (index: number) => void;
  onNewProduct: (index?: number) => void;
}

export function NewEntryItemsEditor({
  items,
  products,
  locations,
  areas = [],
  defaultAreaName,
  disableAreaSelection = false,
  requireUnitCost = false,
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onNewProduct,
}: ItemEditorProps) {
  const [openProductIndex, setOpenProductIndex] = useState<number | null>(null);

  return (
    <div className="border-t pt-4">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-medium">Itens da Entrada *</Label>
        </div>

        {items.map((item, index) => (
          <div
            key={index}
            className="border rounded-lg p-3 mb-2 space-y-3 bg-muted/30"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Item {index + 1}
              </span>
              {items.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={() => onRemoveItem(index)}
                >
                  <Trash2 className="h-3 w-3 text-destructive" />
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <Label className="text-xs">Produto *</Label>
                {(() => {
                  const selectedProduct = products.find((product) => product._id === item.productId);
                  return (
                    <div className="mt-1 flex gap-2">
                    <Popover
                      open={openProductIndex === index}
                      onOpenChange={(open) => setOpenProductIndex(open ? index : null)}
                    >
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          role="combobox"
                          aria-expanded={openProductIndex === index}
                          className="h-9 w-full flex-1 justify-between font-normal"
                        >
                          <span className={cn("truncate text-left", !selectedProduct && "text-muted-foreground")}>
                            {selectedProduct
                              ? `${selectedProduct.name}${selectedProduct.internalCode ? ` · ${selectedProduct.internalCode}` : ""}`
                              : "Selecionar produto"}
                          </span>
                          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                        <Command>
                          <CommandInput placeholder="Buscar por nome, código, marca ou modelo..." />
                          <CommandList
                            className="overscroll-contain touch-pan-y"
                            onWheelCapture={(event) => event.stopPropagation()}
                          >
                            <CommandEmpty>Nenhum produto ativo encontrado.</CommandEmpty>
                            <CommandGroup>
                              {products.map((product) => (
                                <CommandItem
                                  key={product._id}
                                  value={`${product.name} ${product.internalCode ?? ""} ${product.brand ?? ""} ${product.model ?? ""}`}
                                  onSelect={() => {
                                    onUpdateItem(index, "productId", String(product._id));
                                    onUpdateItem(index, "unitOfMeasure", String(product.unitOfMeasure ?? ""));
                                    setOpenProductIndex(null);
                                  }}
                                >
                                  <Check
                                    className={cn(
                                      "mr-2 h-4 w-4",
                                      item.productId === product._id ? "opacity-100" : "opacity-0",
                                    )}
                                  />
                                  <span className="min-w-0 flex-1 truncate">{product.name}</span>
                                  {product.internalCode ? (
                                    <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                                      {product.internalCode}
                                    </span>
                                  ) : null}
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    {!selectedProduct ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 shrink-0"
                        onClick={() => onNewProduct(index)}
                      >
                        Cadastrar
                      </Button>
                    ) : null}
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3">
              <div>
                <Label className="text-xs">Natureza do item</Label>
                <Select
                  value={item.materialType || "default"}
                  onValueChange={(value) => onUpdateItem(index, "materialType", value === "default" ? "" : value)}
                >
                  <SelectTrigger className="mt-1 h-8"><SelectValue placeholder="Padrão da entrada" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Padrão da entrada</SelectItem>
                    <SelectItem value="consumption">Material de consumo</SelectItem>
                    <SelectItem value="permanent">Material permanente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Quantidade *</Label>
                <Input
                  type="number"
                  min="0.001"
                  step="any"
                  value={item.quantity}
                  onChange={(event) =>
                    onUpdateItem(index, 'quantity', event.target.value)
                  }
                  className="mt-1 h-8"
                />
              </div>
              <div>
                <Label className="text-xs">Unidade na entrada *</Label>
                <Input
                  value={item.unitOfMeasure}
                  onChange={(event) =>
                    onUpdateItem(index, "unitOfMeasure", event.target.value.toUpperCase())
                  }
                  placeholder="UN, PCT, CX, KG..."
                  aria-label={`Unidade do item ${index + 1}`}
                  className="mt-1 h-8"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Confira a unidade que consta na nota. Não há conversão automática de unidades.
                </p>
                {(() => {
                  const selectedProduct = products.find((product) => product._id === item.productId);
                  const catalogUnit = selectedProduct?.unitOfMeasure ?? "";
                  const differs = catalogUnit && item.unitOfMeasure.trim().toLowerCase() !== catalogUnit.trim().toLowerCase();
                  return differs ? (
                    <p className="mt-1 text-[10px] text-amber-700" role="alert">
                      Unidade diferente do cadastro do produto ({UNIT_LABELS[catalogUnit] ?? catalogUnit}). Confira se a quantidade está expressa na unidade correta do estoque.
                    </p>
                  ) : null;
                })()}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Marca</Label>
                <Input
                  value={item.brand}
                  onChange={(event) =>
                    onUpdateItem(index, 'brand', event.target.value)
                  }
                  className="mt-1 h-8"
                />
              </div>
              <div>
                <Label className="text-xs">Modelo</Label>
                <Input
                  value={item.model}
                  onChange={(event) =>
                    onUpdateItem(index, 'model', event.target.value)
                  }
                  className="mt-1 h-8"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs">Área / subestoque (padrão da entrada ou substituição)</Label>
              <Select
                value={item.areaId || "default"}
                disabled={disableAreaSelection}
                onValueChange={(value) =>
                  onUpdateItem(index, "areaId", value === "default" ? "" : String(value))
                }
              >
                <SelectTrigger className="mt-1 h-8">
                  <SelectValue placeholder="Área padrão da entrada" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">
                    {defaultAreaName ? `Padrão — ${defaultAreaName}` : "Escolha uma área neste item"}
                  </SelectItem>
                  {areas.map((area) => (
                    <SelectItem key={area._id} value={area._id}>
                      {area.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Custo unitário{requireUnitCost ? " *" : " (quando informado)"}</Label>
                <div className="relative mt-1">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">
                    R$
                  </span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    required={requireUnitCost}
                    value={item.unitCost}
                    onChange={(event) =>
                      onUpdateItem(index, 'unitCost', event.target.value)
                    }
                    placeholder="0,00"
                    aria-label={`Custo unitário do item ${index + 1}`}
                    className="h-8 pl-9"
                  />
                </div>
                {(() => {
                  const total = calculateManualEntryItemTotal(Number(item.quantity), item.unitCost);
                  return (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Total do item: <span className="font-medium text-foreground">{total === null ? "—" : formatCurrency(total)}</span>
                    </p>
                  );
                })()}
              </div>
              <div>
                <Label className="text-xs">Armário / local de destino *</Label>
                <Select
                  value={item.locationId}
                  onValueChange={(value) =>
                    onUpdateItem(index, 'locationId', String(value))
                  }
                >
                  <SelectTrigger className="mt-1 h-8">
                    <SelectValue placeholder="Selecione o armário" />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((location) => (
                      <SelectItem key={location._id} value={location._id}>
                        {location.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Lote do fornecedor</Label>
                <Input
                  value={item.supplierLotNumber}
                  onChange={(event) =>
                    onUpdateItem(
                      index,
                      'supplierLotNumber',
                      event.target.value,
                    )
                  }
                  className="mt-1 h-8"
                />
              </div>
              <div>
                <Label className="text-xs">Especificação</Label>
                <Input
                  value={item.specification}
                  onChange={(event) =>
                    onUpdateItem(index, 'specification', event.target.value)
                  }
                  className="mt-1 h-8"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs">Foto do item</Label>
              <FileUpload
                storageId={item.photoStorageId}
                onUpload={(id) =>
                  onUpdateItem(index, 'photoStorageId', String(id))
                }
                onRemove={() =>
                  onUpdateItem(index, 'photoStorageId', '')
                }
                size="sm"
                label="Foto do item recebido"
              />
            </div>
          </div>
        ))}

        <Button
          variant="outline"
          size="sm"
          className="gap-1 mt-2"
          onClick={onAddItem}
        >
          <Plus className="h-3 w-3" />
          Adicionar Item
        </Button>
      </div>
    </div>
  );
}
