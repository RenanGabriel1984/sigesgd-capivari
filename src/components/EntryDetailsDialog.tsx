import { useQuery } from "convex/react";
import { Link } from "react-router";
import { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MATERIAL_TYPE_LABELS, PATRIMONY_STATUS_LABELS, resolveEntryItemMaterialType, type MaterialType, type PatrimonyStatus } from "@/lib/material-types";
import {
  digitsOnly,
  formatAccessKeyPrint,
  formatCnpj,
  formatCurrency,
  formatIsoDateBrazilian,
} from "@/lib/br-validators";

function originLabel(originType?: string): string {
  const labels: Record<string, string> = {
    purchase: "Compra",
    donation: "Doação",
    transfer: "Transferência",
    return: "Devolução",
    initial_inventory: "Inventário inicial",
    other: "Outra origem",
  };
  return originType ? labels[originType] ?? originType : "—";
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{value || "—"}</dd>
    </div>
  );
}

/**
 * Consulta somente leitura dos dados já registrados.
 * Os documentos são abertos pelos storageIds associados à entrada; nenhuma
 * cópia é enviada e nenhuma mutação de estoque é executada nesta tela.
 */
export function EntryDetailsDialog({ entryId, onClose }: {
  entryId: string | null;
  onClose: () => void;
}) {
  const entry = useQuery(
    api.entries.get,
    entryId ? { entryId: entryId as any } : "skip",
  );
  const danfeUrl = useQuery(
    api.storage.getUrl,
    entry?.documentStorageId ? { storageId: entry.documentStorageId } : "skip",
  );
  const xmlUrl = useQuery(
    api.storage.getUrl,
    entry?.xmlStorageId ? { storageId: entry.xmlStorageId } : "skip",
  );

  return (
    <Dialog
      open={Boolean(entryId)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-6xl">
        {entry === undefined ? (
          <div className="py-12 text-center text-sm text-muted-foreground">
            Carregando os detalhes da entrada…
          </div>
        ) : entry === null ? (
          <div className="space-y-3 py-8">
            <DialogHeader>
              <DialogTitle>Entrada não encontrada</DialogTitle>
              <DialogDescription>
                O registro não está disponível para consulta ou não existe mais.
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-end">
              <Button variant="outline" onClick={onClose}>Fechar</Button>
            </div>
          </div>
        ) : (
          <>
            <DialogHeader>
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>Detalhes da entrada — {entry.entryNumber}</DialogTitle>
                <Badge variant={entry.status === "confirmed" ? "default" : "secondary"}>
                  {entry.status === "confirmed" ? "Confirmada" : "Rascunho"}
                </Badge>
              </div>
              <DialogDescription>
                Consulta do registro, dos itens, dos lotes e dos documentos vinculados. Esta tela é somente leitura.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-5">
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Identificação da entrada
                </h3>
                <dl className="grid grid-cols-1 gap-3 rounded-lg border p-3 sm:grid-cols-3">
                  <DetailField label="Número da entrada" value={entry.entryNumber} />
                  <DetailField label="Tipo de entrada" value={originLabel(entry.originType)} />
                  <DetailField
                    label="Tipo de material padrão"
                    value={entry.materialType
                      ? MATERIAL_TYPE_LABELS[entry.materialType as MaterialType] ?? entry.materialType
                      : "Não informado"}
                  />
                  <DetailField label="Recebimento físico" value={new Date(entry.receivedAt).toLocaleDateString("pt-BR")} />
                  <DetailField label="Data de emissão da NF-e:" value={entry.invoiceDate ? formatIsoDateBrazilian(entry.invoiceDate) : "—"} />
                  <DetailField label="Área padrão da entrada" value={entry.area?.name ?? "Sem área padrão (área definida por item)"} />
                  <DetailField label="Registrada por" value={entry.responsible?.name ?? "—"} />
                  <DetailField label="Registrada no sistema em" value={entry.createdAt ? new Date(entry.createdAt).toLocaleString("pt-BR") : "—"} />
                  <DetailField label="Estoque atualizado em" value={entry.confirmedAt ? new Date(entry.confirmedAt).toLocaleString("pt-BR") : entry.status === "confirmed" ? "Horário não disponível neste registro histórico" : "Ainda não confirmado"} />
                  <DetailField label="Atualizada em" value={entry.updatedAt ? new Date(entry.updatedAt).toLocaleString("pt-BR") : "—"} />
                </dl>
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Nota fiscal e fornecedor
                </h3>
                <dl className="grid grid-cols-1 gap-3 rounded-lg border p-3 sm:grid-cols-3">
                  <DetailField label="NF-e" value={entry.invoiceNumber ?? "—"} />
                  <DetailField label="Série" value={entry.series ?? "—"} />
                  <DetailField label="Valor total" value={formatCurrency(entry.totalValue)} />
                  <DetailField label="Fornecedor" value={entry.supplier?.legalName ?? "—"} />
                  <DetailField label="CNPJ" value={entry.supplier?.cnpj ? formatCnpj(entry.supplier.cnpj) : "—"} />
                  <DetailField label="AF:" value={entry.purchaseAuthorizationNumber ?? "—"} />
                  <DetailField label="Processo Administrativo:" value={entry.processNumber ?? "—"} />
                  <DetailField label="Empenho:" value={entry.empenhoNumber ?? "—"} />
                  <DetailField label="Contrato" value={entry.contractNumber ?? "—"} />
                </dl>
                {entry.accessKey ? (
                  <div className="rounded-lg border p-3">
                    <p className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Chave de acesso</p>
                    <p className="break-all font-mono text-xs">
                      {formatAccessKeyPrint(digitsOnly(entry.accessKey))}
                    </p>
                  </div>
                ) : null}
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Itens, armazenamento e lotes ({entry.items.length})
                </h3>
                <div className="space-y-3">
                  {entry.items.map((item: any, index: number) => {
                    const lot = entry.lots?.find(
                      (candidate: any) => String(candidate._id) === String(item.lotId),
                    ) ?? entry.lots?.find(
                      (candidate: any) => String(candidate.productId) === String(item.productId),
                    );
                    return (
                      <article key={item._id} className="space-y-3 rounded-lg border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs text-muted-foreground">
                              Item {index + 1} · Código do fornecedor {item.supplierCode ?? "—"}
                            </p>
                            <h4 className="font-medium">{item.product?.name ?? "—"}</h4>
                          </div>
                          {lot?.lotNumber ? (
                            <Badge variant="outline" className="font-mono">{lot.lotNumber}</Badge>
                          ) : null}
                        </div>
                        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <DetailField label="Natureza do item" value={(() => { const type = resolveEntryItemMaterialType(item.materialType, entry.materialType); return type ? MATERIAL_TYPE_LABELS[type] : "Não classificada"; })()} />
                          <DetailField label="Quantidade recebida" value={`${item.quantity} ${item.unitOfMeasure}`} />
                          <DetailField label="Custo unitário" value={formatCurrency(item.unitCost)} />
                          <DetailField label="Custo total" value={formatCurrency(item.totalCost)} />
                          <DetailField label="NCM / CFOP" value={[item.ncm, item.cfop].filter(Boolean).join(" / ") || "—"} />
                          <DetailField label="Área / subestoque" value={item.area?.name ?? entry.area?.name ?? "Sem área"} />
                          <DetailField label="Armário / local" value={item.location?.name ?? "Sem local registrado"} />
                          <DetailField label="Lote do fornecedor" value={item.supplierLotNumber ?? "—"} />
                          <DetailField label="Saldo disponível no lote" value={lot ? String(lot.quantityAvailable) : "Lote não localizado"} />
                        </dl>
                        {lot ? (
                          <p className="text-xs text-muted-foreground">
                            Recebido no lote: {lot.quantityReceived} · Custo unitário: {formatCurrency(lot.unitCost)} · Situação: {lot.active ? "Ativo" : "Inativo"}
                          </p>
                        ) : (
                          <p className="text-xs text-amber-700">Lote não localizado para este item.</p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Associação do produto: {item.associationType === "manual"
                            ? "Manual"
                            : item.associationType === "created"
                              ? "Produto criado durante a conferência"
                              : item.matchSource ?? "Não informada"}
                        </p>
                      </article>
                    );
                  })}
                </div>
                {entry.lots?.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Total de lotes vinculados à entrada: {entry.lots.length}.
                  </p>
                ) : null}
              </section>

              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Documentos originais
                </h3>
                <div className="space-y-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-sm">DANFE / documento original</p>
                      <p className="text-xs text-muted-foreground">
                        {entry.documentStorageId
                          ? "Arquivo vinculado a esta entrada."
                          : "Nenhum arquivo DANFE foi vinculado a esta entrada."}
                      </p>
                    </div>
                    {typeof danfeUrl === "string" ? (
                      <a
                        href={danfeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-primary underline underline-offset-4"
                      >
                        Abrir documento em nova aba
                      </a>
                    ) : null}
                  </div>
                  {entry.documentStorageId ? (
                    typeof danfeUrl === "string" ? (
                      <iframe
                        title={`DANFE original da entrada ${entry.entryNumber}`}
                        src={danfeUrl}
                        loading="lazy"
                        className="h-[65vh] min-h-[360px] w-full rounded-md border bg-muted"
                      />
                    ) : (
                      <p className="py-8 text-center text-xs text-muted-foreground">
                        {danfeUrl === undefined
                          ? "Carregando o documento original…"
                          : "Não foi possível disponibilizar a visualização do documento."}
                      </p>
                    )
                  ) : (
                    <p className="rounded-md bg-muted/30 p-3 text-xs text-muted-foreground">
                      A conferência por OCR não garante, por si só, que o PDF/imagem tenha sido anexado. Se este aviso aparecer, o arquivo original não foi vinculado à entrada.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                  <div>
                    <p className="font-medium text-sm">XML da NF-e</p>
                    <p className="text-xs text-muted-foreground">
                      {entry.xmlStorageId ? "XML original vinculado." : "Nenhum XML vinculado — esta entrada pode ter sido conferida por DANFE/OCR."}
                    </p>
                  </div>
                  {typeof xmlUrl === "string" ? (
                    <a
                      href={xmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-primary underline underline-offset-4"
                    >
                      Abrir XML em nova aba
                    </a>
                  ) : null}
                </div>
              </section>

              {entry.observation ? (
                <section className="space-y-1 rounded-lg border p-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Observações</h3>
                  <p className="whitespace-pre-wrap text-sm">{entry.observation}</p>
                </section>
              ) : null}

              {entry.items?.some((item: any) => (item.units?.length ?? 0) > 0) ? (
                <section>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Unidades patrimoniais identificadas</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {entry.items.flatMap((item: any) => (item.units ?? []).map((unit: any) => (
                      <div key={unit._id} className="space-y-1 rounded-md border p-3 text-xs">
                        <p className="font-medium">{item.product?.name ?? "—"}</p>
                        <p className="font-mono">Patrimônio: {unit.patrimonyNumber ?? "—"} · Série: {unit.serialNumber ?? "—"}</p>
                        <p>{unit.manufacturer ?? "—"} {unit.model ?? ""}</p>
                        <p>Aquisição: {unit.acquisitionDate ?? "—"} · Data de incorporação: {unit.incorporationDate ?? "—"}</p>
                        <p>Valor aquisição: {unit.acquisitionValue ?? "—"} · Contábil: {unit.accountingValue ?? "—"} · Residual: {unit.residualValue ?? "—"}</p>
                        <p>Depreciação acumulada: {unit.accumulatedDepreciation ?? "—"} · Valor líquido: {unit.netBookValue ?? "—"}</p>
                        <p>Situação: {PATRIMONY_STATUS_LABELS[(unit.patrimonyStatus ?? "in_stock") as PatrimonyStatus]}</p>
                        {unit.asset?._id ? (
                          <Link className="text-primary underline" to={`/assets/${unit.asset._id}`}>
                            Abrir cadastro do equipamento
                          </Link>
                        ) : null}
                      </div>
                    )))}
                  </div>
                </section>
              ) : null}
            </div>

            <div className="flex justify-end">
              <Button variant="outline" onClick={onClose}>Fechar</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default EntryDetailsDialog;
