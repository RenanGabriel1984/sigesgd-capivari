import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { formatCnpj } from "@/lib/br-validators";

export type SupplierOption = {
  _id: string;
  legalName: string;
  cnpj?: string | null;
};

function SupplierSelectValue({ supplier }: { supplier: SupplierOption }) {
  return (
    <span className="block min-w-0 leading-tight">
      <span className="block min-w-0 truncate">{supplier.legalName}</span>
      {supplier.cnpj ? (
        <span className="block text-xs text-muted-foreground">
          CNPJ {formatCnpj(supplier.cnpj)}
        </span>
      ) : (
        <span className="block text-xs text-muted-foreground">
          CNPJ pendente de conferência
        </span>
      )}
    </span>
  );
}

export function SupplierSelect({
  value,
  onChange,
  suppliers,
}: {
  value: string | null;
  onChange: (supplierId: string | null) => void;
  suppliers: SupplierOption[];
}) {
  const selected = suppliers.find((supplier) => supplier._id === value) ?? null;
  return (
    <Select
      value={value ?? "none"}
      onValueChange={(next) => onChange(next === "none" ? null : next)}
    >
      <SelectTrigger className="mt-1 h-10 w-full min-w-0 max-w-full">
        <SelectValue placeholder="Selecionar fornecedor">
          {selected ? <SupplierSelectValue supplier={selected} /> : null}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">Selecionar fornecedor</SelectItem>
        {suppliers.map((s) => (
          <SelectItem key={s._id} value={s._id} textValue={s.legalName}>
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{s.legalName}</span>
              <span className="text-xs text-muted-foreground">
                {`CNPJ: ${formatCnpj(s.cnpj)}`}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
