import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { isValidLocalDateInput } from "@/lib/entry-dates";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MATERIAL_TYPE_LABELS, type MaterialType } from "@/lib/material-types";
import { NO_AREA_LABEL } from "@/lib/stock-areas";
import { formatCnpj } from "@/lib/nfe";
import { formatIsoDateBrazilian } from "@/lib/br-validators";

interface AreaOption {
  id: string;
  name: string;
}

interface NfeDestinationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Áreas/subestoques ativos cadastrados (escolha do usuário) */
  areas: AreaOption[];
  /** Fornecedor identificado na NF-e (informativo — NÃO define a área) */
  supplierName?: string | null;
  supplierCnpj?: string | null;
  invoiceNumber?: string | null;
  /** Data de emissão da NF-e (informativa na conferência) */
  invoiceDate?: string | null;
  /** Documentos originais efetivamente fornecidos nesta importação. */
  hasImportedXml?: boolean;
  hasDanfePdf?: boolean;
  /** Quantidade de itens conferidos na NF-e */
  itemCount?: number;
  /** Data efetiva em que os materiais chegaram à Prefeitura. */
  receivedDate: string;
  onReceivedDateChange: (value: string) => void;
  /**
   * Classificação já confirmada em uma abertura anterior (reentrada).
   * `null` significa "ainda não escolhido" — a tela NUNCA pré-seleciona
   * "Material de consumo" por conta própria (D1).
   */
  initialMaterialType?: MaterialType | null;
  initialAreaId?: string;
  onConfirm: (materialType: MaterialType, areaId: string, receivedDate: string) => void;
}

/**
 * Etapa final da importação por XML: o usuário CONFERE o destino no estoque
 * antes de a entrada ser registrada.
 *
 * O fornecedor identificado nunca determina a área/subestoque — ele aparece
 * apenas como informação. Outro fornecedor pode entregar exatamente o mesmo
 * produto para a mesma área.
 */
export function NfeDestinationDialog({
  open,
  onOpenChange,
  areas,
  supplierName,
  supplierCnpj,
  invoiceNumber,
  invoiceDate,
  hasImportedXml = false,
  hasDanfePdf = false,
  itemCount,
  receivedDate,
  onReceivedDateChange,
  initialMaterialType = null,
  initialAreaId = "",
  onConfirm,
}: NfeDestinationDialogProps) {
  const [materialType, setMaterialType] = useState<MaterialType | null>(
    initialMaterialType,
  );
  const [areaId, setAreaId] = useState(initialAreaId ?? "");

  // Cada abertura da conferência começa do destino atual da importação
  useEffect(() => {
    if (open) {
      setMaterialType(initialMaterialType ?? null);
      setAreaId(initialAreaId ?? "");
    }
  }, [open, initialMaterialType, initialAreaId]);

  const areaName = areas.find((a) => a.id === areaId)?.name ?? NO_AREA_LABEL;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-words">Destino no estoque</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-sm text-muted-foreground whitespace-normal">
            Confira o destino antes de registrar a entrada. O estoque só é alterado depois desta confirmação.
          </p>

          <dl className="rounded-lg border bg-muted/30 p-3 space-y-1 text-sm">
            <div className="flex flex-wrap gap-x-2 text-sm break-words">
              <dt className="text-muted-foreground">Fornecedor</dt>
              <dd className="font-medium">{supplierName ?? 'Não informado'}</dd>
            </div>
            {supplierCnpj && (
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">CNPJ</dt>
                <dd className="font-mono text-xs sm:text-sm">{formatCnpj(supplierCnpj)}</dd>
              </div>
            )}
            {invoiceNumber && (
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">NF-e</dt>
                <dd className="font-mono">{invoiceNumber}</dd>
              </div>
            )}
            {invoiceDate && (
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">Data de emissão</dt>
                <dd className="font-mono">{formatIsoDateBrazilian(invoiceDate)}</dd>
              </div>
            )}
            {typeof itemCount === 'number' && (
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">Itens</dt>
                <dd className="font-medium">{itemCount}</dd>
              </div>
            )}
          </dl>

          <div className="space-y-1.5">
            <Label htmlFor="nfe-received-date">Data de recebimento físico *</Label>
            <Input
              id="nfe-received-date"
              type="date"
              required
              value={receivedDate}
              onChange={(event) => onReceivedDateChange(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Informe o dia em que os materiais chegaram à Prefeitura. Não use a data de emissão da NF-e nem a data de lançamento no sistema.
            </p>
          </div>

          <div>
            <Label className="text-xs">Tipo de material padrão *</Label>
            <p className="mb-2 text-xs text-muted-foreground">Este padrão vale para os itens sem classificação específica definida na conferência. Cada linha pode ser marcada individualmente como consumo ou permanente.</p>
            <Select
              value={materialType ?? ""}
              onValueChange={(v) => setMaterialType(v as MaterialType)}
            >
              <SelectTrigger className="mt-1">
                <SelectValue placeholder="Escolha: consumo ou permanente" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="consumption">{MATERIAL_TYPE_LABELS.consumption}</SelectItem>
                <SelectItem value="permanent">{MATERIAL_TYPE_LABELS.permanent}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs">Área/Subestoque</Label>
            <Select value={areaId} onValueChange={setAreaId}>
              <SelectTrigger className="mt-1"><SelectValue placeholder={NO_AREA_LABEL} /></SelectTrigger>
              <SelectContent>
                {areas.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[10px] text-muted-foreground mt-1">
              A área é uma escolha de destino do estoque. O fornecedor identificado não define a área —
              o mesmo produto pode vir de outro fornecedor para a mesma área.
            </p>
          </div>

          <div className="rounded-lg border p-3 space-y-1.5">
            <p className="text-xs font-medium">Documentos da NF-e</p>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">XML da NF-e (fonte estruturada dos itens)</span>
              <span className={hasImportedXml ? "font-medium text-primary" : "text-muted-foreground"}>
                {hasImportedXml ? "Importado" : "Não fornecido"}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">DANFE PDF (comprovação visual)</span>
              <span className={hasDanfePdf ? "font-medium text-primary" : "text-muted-foreground"}>
                {hasDanfePdf ? "Fornecido para anexação" : "Não fornecido"}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground">
              {hasImportedXml && hasDanfePdf
                ? "O XML e o PDF serão vinculados à MESMA entrada, sem duplicar arquivos nem criar uma segunda entrada."
                : hasImportedXml
                  ? "O XML foi importado como fonte estruturada. Nenhum PDF DANFE foi fornecido nesta operação."
                  : hasDanfePdf
                    ? "O PDF da DANFE foi fornecido e será vinculado à mesma entrada. Nenhum XML foi importado nesta operação."
                    : "Nenhum XML ou PDF original foi fornecido nesta operação."}
            </p>
          </div>

          <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
            Destino selecionado:{" "}
            <span className="font-medium text-foreground break-words">{areaName}</span>
            {" · "}
            {materialType ? MATERIAL_TYPE_LABELS[materialType] : "tipo de material não escolhido"}
          </div>

          {!materialType && (
            <p className="text-xs text-amber-700">
              Escolha o tipo padrão para as linhas que herdarem a classificação da entrada.
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button
            disabled={!materialType || !isValidLocalDateInput(receivedDate)}
            onClick={() => {
              if (!materialType) return;
              onConfirm(materialType, areaId, receivedDate);
            }}
          >
            Confirmar destino e registrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
