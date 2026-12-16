import { useState } from "react";
import * as XLSX from "xlsx";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Plus, Trash2, Upload, ScanBarcode } from "lucide-react";
import {
  PATRIMONY_STATUS_LABELS,
  PATRIMONY_STATUS_VALUES,
  validateEntryUnits,
  type PatrimonyUnitDraft,
  type SerialNumberSource,
} from "@/lib/material-types";
import { maskCurrency } from "@/lib/br-validators";

const UNIT_OPERATIONAL_STATUSES = PATRIMONY_STATUS_VALUES.filter(
  (status) => !["disposal_pending", "unserviceable", "disposed"].includes(status),
);

const SERIAL_SOURCE_LABELS: Record<SerialNumberSource, string> = {
  danfe_ocr: "DANFE/OCR",
  manual: "Digitação/lista",
  scanner: "Leitor",
  spreadsheet: "Planilha",
};

function emptyUnit(): PatrimonyUnitDraft {
  return {
    patrimonyNumber: "",
    serialNumber: "",
    manufacturer: "",
    model: "",
    acquisitionDate: "",
    incorporationDate: "",
    acquisitionValue: "",
    accountingValue: "",
    residualValue: "",
    accumulatedDepreciation: "",
    netBookValue: "",
    locationId: "",
    secretariaId: "",
    departamentoId: "",
    unidadeId: "",
    responsibleDestiny: "",
    patrimonyStatus: "in_stock",
    observation: "",
  };
}

function splitSerialList(raw: string): string[] {
  return raw
    .split(/[\r\n,;\t]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Gera um modelo Excel com uma linha para cada unidade esperada do item. */
function exportSerialTemplate(
  productName: string,
  quantity: number,
  units: PatrimonyUnitDraft[],
): void {
  const rows = Array.from({ length: quantity }, (_, index) => {
    const unit = units[index] ?? emptyUnit();
    return {
      Unidade: index + 1,
      Produto: productName,
      "Número patrimonial (opcional)": unit.patrimonyNumber ?? "",
      "Número de série": unit.serialNumber ?? "",
      Fabricante: unit.manufacturer ?? "",
      Modelo: unit.model ?? "",
      "Origem atual": unit.serialNumberSource
        ? SERIAL_SOURCE_LABELS[unit.serialNumberSource]
        : "",
      Observação: unit.observation ?? "",
    };
  });
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 10 }, { wch: 38 }, { wch: 28 }, { wch: 24 },
    { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 36 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Conferência");
  const safeName = productName
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase() || "produto";
  XLSX.writeFile(workbook, `conferencia-seriais-${safeName}.xlsx`);
}

/** Lê a primeira aba; aceita coluna identificada como série/serial ou planilha de uma coluna. */
async function readSerialsFromSpreadsheet(file: File): Promise<string[]> {
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) throw new Error("A planilha não contém abas.");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[firstSheetName], {
    header: 1,
    raw: false,
    blankrows: false,
  });
  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => /(?:n[uú]mero\s+de\s+)?s[ée]rie|serial/i.test(String(cell ?? ""))),
  );

  let values: string[];
  if (headerIndex >= 0) {
    const header = rows[headerIndex] ?? [];
    const columnIndex = header.findIndex((cell) =>
      /(?:n[uú]mero\s+de\s+)?s[ée]rie|serial/i.test(String(cell ?? "")),
    );
    values = rows.slice(headerIndex + 1)
      .map((row) => String(row[columnIndex] ?? "").trim())
      .filter(Boolean);
  } else {
    const nonEmptyRows = rows.filter((row) => row.some((cell) => String(cell ?? "").trim()));
    if (!nonEmptyRows.every((row) => row.filter((cell) => String(cell ?? "").trim()).length <= 1)) {
      throw new Error("A planilha precisa ter uma coluna chamada Série/Serial ou conter apenas uma coluna.");
    }
    values = nonEmptyRows.map((row) => String(row[0] ?? "").trim()).filter(Boolean);
  }

  const serials = values.flatMap(splitSerialList);
  if (serials.length === 0) throw new Error("Nenhum número de série foi encontrado na planilha.");
  return serials;
}

export function PatrimonyUnitsEditor({
  items,
  itemIds,
  unitsByItem,
  products,
  locations,
  organizations,
  saving,
  onChange,
  onSave,
}: {
  items: Array<{ productId: string; quantity: string }>;
  itemIds: string[];
  unitsByItem: Record<string, PatrimonyUnitDraft[]>;
  products: any[];
  locations: any[];
  organizations: any[];
  saving: boolean;
  onChange: (itemId: string, units: PatrimonyUnitDraft[]) => void;
  onSave: () => void;
}) {
  const [scannerValue, setScannerValue] = useState<Record<string, string>>({});
  const [bulkValue, setBulkValue] = useState<Record<string, string>>({});
  const [bulkSource, setBulkSource] = useState<Record<string, SerialNumberSource>>({});
  const [serialFeedback, setSerialFeedback] = useState<Record<string, string>>({});

  const setFeedback = (itemId: string, message: string) =>
    setSerialFeedback((previous) => ({ ...previous, [itemId]: message }));

  const addScannedSerial = (itemId: string, quantity: number) => {
    const serial = (scannerValue[itemId] ?? "").trim();
    if (!serial) return;

    const current = unitsByItem[itemId] ?? [];
    const normalized = serial.toLocaleUpperCase("pt-BR");
    if (current.some((unit) => unit.serialNumber?.trim().toLocaleUpperCase("pt-BR") === normalized)) {
      setFeedback(itemId, `O número de série ${serial} já está nesta entrada.`);
      return;
    }

    const emptyIndex = current.findIndex((unit) => !unit.serialNumber?.trim());
    const targetIndex = emptyIndex >= 0 ? emptyIndex : current.length;
    if (targetIndex >= quantity) {
      setFeedback(itemId, "Todas as posições desta quantidade já têm série. Confira antes de substituir.");
      return;
    }

    const next = [...current];
    next[targetIndex] = {
      ...(next[targetIndex] ?? emptyUnit()),
      serialNumber: serial,
      serialNumberSource: "scanner",
    };
    onChange(itemId, next);
    setScannerValue((previous) => ({ ...previous, [itemId]: "" }));
    setFeedback(itemId, `Série adicionada à unidade ${targetIndex + 1} pelo leitor.`);
  };

  const applySerialList = (itemId: string, quantity: number) => {
    const serials = splitSerialList(bulkValue[itemId] ?? "");
    if (serials.length === 0) {
      setFeedback(itemId, "Informe ou importe uma lista de números de série.");
      return;
    }
    const normalized = serials.map((serial) => serial.toLocaleUpperCase("pt-BR"));
    if (new Set(normalized).size !== normalized.length) {
      setFeedback(itemId, "A lista contém números de série duplicados. Corrija antes de aplicar.");
      return;
    }
    if (serials.length > quantity) {
      setFeedback(itemId, `A lista contém ${serials.length} séries, mas o item tem ${quantity} unidades.`);
      return;
    }

    const current = unitsByItem[itemId] ?? [];
    const source = bulkSource[itemId] ?? "manual";
    const length = Math.max(quantity, current.length);
    const next = Array.from({ length }, (_, index) => {
      const previous = current[index] ?? emptyUnit();
      const serial = serials[index];
      return serial
        ? { ...previous, serialNumber: serial, serialNumberSource: source }
        : { ...previous, serialNumber: "", serialNumberSource: undefined };
    });
    onChange(itemId, next);
    setFeedback(itemId, `${serials.length} série(s) aplicada(s). Confira as ${quantity} unidades antes de salvar.`);
  };

  const importSpreadsheet = async (itemId: string, quantity: number, file?: File) => {
    if (!file) return;
    try {
      const serials = await readSerialsFromSpreadsheet(file);
      if (serials.length > quantity) {
        setFeedback(itemId, `A planilha contém ${serials.length} séries, mas o item tem ${quantity} unidades. Nenhuma série foi aplicada.`);
        return;
      }
      const normalized = serials.map((serial) => serial.toLocaleUpperCase("pt-BR"));
      if (new Set(normalized).size !== normalized.length) {
        setFeedback(itemId, "A planilha contém números de série duplicados. Nenhuma série foi aplicada.");
        return;
      }
      setBulkValue((previous) => ({ ...previous, [itemId]: serials.join("\n") }));
      setBulkSource((previous) => ({ ...previous, [itemId]: "spreadsheet" }));
      const current = unitsByItem[itemId] ?? [];
      const length = Math.max(quantity, current.length);
      const next = Array.from({ length }, (_, index) => {
        const previousUnit = current[index] ?? emptyUnit();
        const serial = serials[index];
        return serial
          ? { ...previousUnit, serialNumber: serial, serialNumberSource: "spreadsheet" as const }
          : { ...previousUnit, serialNumber: "", serialNumberSource: undefined };
      });
      onChange(itemId, next);
      setFeedback(itemId, `Planilha importada: ${serials.length} série(s) preenchida(s). Confira as unidades restantes.`);
    } catch (error) {
      setFeedback(itemId, error instanceof Error ? error.message : "Não foi possível ler a planilha.");
    }
  };

  return (
    <div className="border-t pt-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm font-medium">Identificação dos equipamentos</Label>
        <Button size="sm" variant="outline" onClick={onSave} disabled={saving}>
          {saving ? "Salvando..." : "Salvar Unidades"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Registre uma identificação por equipamento. Digite, use um leitor de código de barras, cole uma lista ou importe Excel/CSV.
        Informe o número patrimonial somente quando já conhecido; a TI não realiza tombamento oficial. O tombamento oficial é responsabilidade do Departamento de Patrimônio.
      </p>

      {items.map((item, idx) => {
        const itemId = itemIds[idx];
        if (!itemId || itemId.startsWith("temp_")) return null;

        const units = unitsByItem[itemId] ?? [];
        const qty = Number(item.quantity) || 0;
        const product = products.find((candidate) => candidate._id === item.productId);
        const unitError = units.length > 0 || qty > 0
          ? validateEntryUnits({
              materialType: "permanent",
              quantity: qty,
              units,
              productName: product?.name,
              requireSerial: product?.hasSerial === true,
            })
          : null;
        const update = (unitIndex: number, patch: Partial<PatrimonyUnitDraft>) =>
          onChange(itemId, units.map((unit, index) =>
            index === unitIndex ? { ...unit, ...patch } : unit,
          ));
        const orgsOfType = (type: string) =>
          organizations.filter((org) => org.type === type && org.active !== false);

        return (
          <div key={itemId} className="border rounded-lg p-3 bg-background space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium">
                {product?.name ?? "Produto"} — quantidade: {qty} · unidades: {units.length}
              </p>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => onChange(itemId, [...units, emptyUnit()])}
                disabled={units.length >= qty}
              >
                <Plus className="h-3 w-3 mr-1" /> Unidade
              </Button>
            </div>

            {unitError && <p className="text-[11px] text-amber-700">{unitError}</p>}

            {qty > 0 && (
              <div className="rounded-md border bg-muted/20 p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <ScanBarcode className="h-4 w-4" />
                  <p className="text-xs font-medium">Conferência rápida de números de série</p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    value={scannerValue[itemId] ?? ""}
                    onChange={(event) => setScannerValue((previous) => ({ ...previous, [itemId]: event.target.value }))}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addScannedSerial(itemId, qty);
                      }
                    }}
                    placeholder="Bipe o serial e pressione Enter"
                    aria-label={`Leitor de número de série de ${product?.name ?? "produto"}`}
                    className="h-8 text-xs font-mono"
                  />
                  <Button size="sm" variant="outline" onClick={() => addScannedSerial(itemId, qty)}>
                    Adicionar série
                  </Button>
                </div>

                <Textarea
                  rows={3}
                  value={bulkValue[itemId] ?? ""}
                  onChange={(event) => {
                    setBulkValue((previous) => ({ ...previous, [itemId]: event.target.value }));
                    setBulkSource((previous) => ({ ...previous, [itemId]: "manual" }));
                  }}
                  placeholder="Cole uma série por linha; aceita também listas separadas por ponto e vírgula ou vírgula."
                  className="font-mono text-xs"
                  aria-label={`Lista de números de série de ${product?.name ?? "produto"}`}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                    value={bulkSource[itemId] ?? "manual"}
                    onChange={(event) => setBulkSource((previous) => ({
                      ...previous,
                      [itemId]: event.target.value as SerialNumberSource,
                    }))}
                    aria-label="Origem da lista de séries"
                  >
                    <option value="manual">Lista digitada/colada</option>
                    <option value="scanner">Leitor (lista)</option>
                    <option value="spreadsheet">Planilha</option>
                  </select>
                  <Button size="sm" variant="outline" onClick={() => applySerialList(itemId, qty)}>
                    Aplicar lista
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => exportSerialTemplate(product?.name ?? "Produto", qty, units)}
                  >
                    Baixar modelo Excel
                  </Button>
                  <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs hover:bg-muted">
                    <Upload className="h-3.5 w-3.5" />
                    Importar Excel/CSV
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="sr-only"
                      onChange={(event) => {
                        void importSpreadsheet(itemId, qty, event.target.files?.[0]);
                        event.currentTarget.value = "";
                      }}
                    />
                  </label>
                </div>
                {serialFeedback[itemId] && (
                  <p className="text-[11px] text-muted-foreground">{serialFeedback[itemId]}</p>
                )}
              </div>
            )}

            {units.map((unit, unitIndex) => (
              <div key={unitIndex} className="rounded-md border p-2 space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                  <div>
                    <Label className="text-[10px]">Patrimônio (se conhecido)</Label>
                    <Input
                      value={unit.patrimonyNumber ?? ""}
                      onChange={(event) => update(unitIndex, { patrimonyNumber: event.target.value })}
                      placeholder="Opcional"
                      className="h-7 text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[10px]">Série</Label>
                    <Input
                      value={unit.serialNumber ?? ""}
                      onChange={(event) => update(unitIndex, {
                        serialNumber: event.target.value,
                        serialNumberSource: event.target.value.trim() ? "manual" : undefined,
                      })}
                      className="h-7 text-xs font-mono"
                    />
                    {unit.serialNumberSource && (
                      <Badge variant="outline" className="mt-1 text-[9px]">
                        {SERIAL_SOURCE_LABELS[unit.serialNumberSource]}
                      </Badge>
                    )}
                  </div>
                  <div>
                    <Label className="text-[10px]">Fabricante</Label>
                    <Input value={unit.manufacturer ?? ""} onChange={(event) => update(unitIndex, { manufacturer: event.target.value })} className="h-7 text-xs" />
                  </div>
                  <div>
                    <Label className="text-[10px]">Modelo</Label>
                    <Input value={unit.model ?? ""} onChange={(event) => update(unitIndex, { model: event.target.value })} className="h-7 text-xs" />
                  </div>
                  <div>
                    <Label className="text-[10px]">Aquisição</Label>
                    <Input type="date" value={unit.acquisitionDate ?? ""} onChange={(event) => update(unitIndex, { acquisitionDate: event.target.value })} className="h-7 text-xs" />
                  </div>
                  <div>
                    <Label className="text-[10px]">Data de incorporação</Label>
                    <Input type="date" value={unit.incorporationDate ?? ""} onChange={(event) => update(unitIndex, { incorporationDate: event.target.value })} className="h-7 text-xs" />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {([
                    ["acquisitionValue", "Valor aquisição"],
                    ["accountingValue", "Valor contábil"],
                    ["residualValue", "Valor residual"],
                    ["accumulatedDepreciation", "Depreciação acumulada"],
                    ["netBookValue", "Valor líquido"],
                  ] as const).map(([field, label]) => (
                    <div key={field}>
                      <Label className="text-[10px]">{label}</Label>
                      <Input
                        inputMode="decimal"
                        value={maskCurrency(unit[field] ?? "")}
                        onChange={(event) => update(unitIndex, { [field]: event.target.value })}
                        placeholder="R$ 0,00"
                        className="h-7 text-xs"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <Label className="text-[10px]">Secretaria</Label>
                    <Select value={unit.secretariaId ?? ""} onValueChange={(value) => update(unitIndex, { secretariaId: value })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Opcional" /></SelectTrigger>
                      <SelectContent>{orgsOfType("secretaria").map((org) => <SelectItem key={org._id} value={org._id}>{org.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[10px]">Departamento</Label>
                    <Select value={unit.departamentoId ?? ""} onValueChange={(value) => update(unitIndex, { departamentoId: value })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Opcional" /></SelectTrigger>
                      <SelectContent>{orgsOfType("departamento").map((org) => <SelectItem key={org._id} value={org._id}>{org.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[10px]">Unidade</Label>
                    <Select value={unit.unidadeId ?? ""} onValueChange={(value) => update(unitIndex, { unidadeId: value })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Opcional" /></SelectTrigger>
                      <SelectContent>{orgsOfType("unidade").map((org) => <SelectItem key={org._id} value={org._id}>{org.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[10px]">Situação</Label>
                    <Select value={unit.patrimonyStatus ?? "in_stock"} onValueChange={(value) => update(unitIndex, { patrimonyStatus: value as PatrimonyUnitDraft["patrimonyStatus"] })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{UNIT_OPERATIONAL_STATUSES.map((status) => <SelectItem key={status} value={status}>{PATRIMONY_STATUS_LABELS[status]}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                  <div>
                    <Label className="text-[10px]">Localização</Label>
                    <Select value={unit.locationId ?? ""} onValueChange={(value) => update(unitIndex, { locationId: value })}>
                      <SelectTrigger className="h-7 text-xs"><SelectValue placeholder="Opcional" /></SelectTrigger>
                      <SelectContent>{locations.map((location) => <SelectItem key={location._id} value={location._id}>{location.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-2">
                    <Label className="text-[10px]">Responsável/destino</Label>
                    <Input value={unit.responsibleDestiny ?? ""} onChange={(event) => update(unitIndex, { responsibleDestiny: event.target.value })} className="h-7 text-xs" />
                  </div>
                  <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={() => onChange(itemId, units.filter((_, index) => index !== unitIndex))}>
                    <Trash2 className="h-3 w-3 text-destructive" />
                  </Button>
                </div>
                <Input value={unit.observation ?? ""} onChange={(event) => update(unitIndex, { observation: event.target.value })} className="h-7 text-xs" placeholder="Observação (opcional)" />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
