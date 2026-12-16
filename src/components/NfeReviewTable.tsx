/**
 * Tabela de conferência da NF-e (XML ou DANFE/OCR).
 *
 * REGRAS DESTA TELA:
 *  • `canContinueNfeReview(items)` é uma das regras de avanço — nenhum item
 *    avança sem produto associado e "found".
 *  • Um item que o OCR NÃO conseguiu identificar vira uma linha PENDENTE:
 *    campos editáveis/vazios, nunca um produto inventado. O usuário associa
 *    manualmente (ou cria o produto) antes de finalizar.
 *  • A categoria do material fica visível ao lado do produto associado.
 *  • D3: quantidade, unidade, valor unitário e total são SEMPRE editáveis —
 *    mesmo quando o OCR trouxe valores aparentemente válidos. Alterações são
 *    destacadas, o valor reconhecido fica visível, o total é recalculado e uma
 *    divergência matemática bloqueia o avanço (nunca é confirmada em silêncio).
 */
import { useState } from "react";
import type { ChangeEvent } from "react";
import { Trash2 } from "lucide-react";
import { formatCurrency } from "@/lib/br-validators";
import { MATERIAL_TYPE_LABELS, type MaterialType } from "@/lib/material-types";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatDecimalInput,
  nfeItemRevision,
  nfeItemTotalMismatch,
  nfeReviewTotals,
  parseMoneyInput,
  parseQuantityInput,
  reconcileItemTotal,
  type NfeItemOriginalValues,
} from "@/lib/nfe-item-edit";
import {
  manualProductAssociationPatch,
  mapNfeUnit,
  type NfeItem,
  type ProductAssociationType,
  type ProductForMatch,
  type ProductMatchSource,
  type ProductMatchStatus,
} from "@/lib/nfe";

export type NfeReviewProduct = ProductForMatch & {
  category?: { name: string } | null;
};

export type NfeReviewRow = {
  item: NfeItem;
  productId: string;
  matchStatus: ProductMatchStatus;
  matchScore: number;
  matchSource?: ProductMatchSource;
  matchReason?: string;
  associationType: ProductAssociationType;
  locationId?: string;
  /** Área específica; ausente significa herdar a área do cabeçalho. */
  areaId?: string;
  supplierLot?: string;
  /** Natureza específica; ausente herda a classificação padrão da entrada. */
  materialType?: MaterialType;
  /** Valores reconhecidos no documento (comparação/destaque de alteração). */
  originalValues?: NfeItemOriginalValues;
};

export interface NfeReviewTableProps {
  items: NfeReviewRow[];
  products: NfeReviewProduct[];
  locations?: Array<{ _id: string; name: string }>;
  areas?: Array<{ _id: string; name: string }>;
  defaultAreaName?: string;
  disableAreaSelection?: boolean;
  /** Atualiza UMA linha (associação manual, lote, local, quantidade, valores). */
  onUpdate: (index: number, patch: Partial<NfeReviewRow>) => void;
  /** Abre o cadastro de produto para a LINHA indicada (índice do item). */
  onNewProduct?: (index: number) => void;
  /** Origem dos dados lidos (XML ou DANFE/OCR) — apenas informativo. */
  sourceLabel?: string;
  /** Total dos produtos (vProd), referência correta para conciliar as linhas. */
  productsTotal?: number;
  /** Total geral da NF (vNF), pode incluir frete, IPI, descontos e outras parcelas. */
  documentTotal?: number;
  /** Remove uma linha indevida da conferência, sem alterar o documento original. */
  onRemove?: (index: number) => void;
}

const STATUS_LABEL: Record<ProductMatchStatus, { label: string; className: string }> = {
  found: { label: "Encontrado", className: "bg-emerald-100 text-emerald-800" },
  possible: { label: "Confirme a associação", className: "bg-amber-100 text-amber-800" },
  not_found: { label: "Pendente", className: "bg-amber-100 text-amber-800" },
};

function formatMoney(value: number | undefined | null): string {
  if (value == null || !isFinite(value)) return "—";
  return formatCurrency(value);
}

function formatMoneyInput(value: number | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  return formatCurrency(value);
}

/**
 * Estado de associação dos itens — regra pura testável.
 * `allAssociated` é verdadeiro SOMENTE quando existe pelo menos UM item e
 * todos estão associados: lista vazia NUNCA pode exibir
 * "Todos os itens associados" (zero itens ≠ tudo associado).
 */
export function nfeItemsAssociationState(
  items: ReadonlyArray<{ matchStatus: ProductMatchStatus }>,
): { total: number; pendingCount: number; allAssociated: boolean } {
  const total = items.length;
  const pendingCount = items.filter((row) => row.matchStatus !== "found").length;
  return { total, pendingCount, allAssociated: total > 0 && pendingCount === 0 };
}

export function NfeReviewTable({
  items,
  products,
  locations,
  areas = [],
  defaultAreaName,
  disableAreaSelection = false,
  onUpdate,
  onNewProduct,
  sourceLabel,
  productsTotal,
  documentTotal,
  onRemove,
}: NfeReviewTableProps) {
  const { pendingCount, allAssociated } = nfeItemsAssociationState(items);
  const hasInvalidQuantity = items.some((row) => !(Number(row.item.quantity) > 0));
  // Texto em edição por campo — preserva "1," e valores parciais enquanto o
  // usuário digita sem sobrescrever o estado da linha a cada tecla.
  const [editing, setEditing] = useState<Record<string, string>>({});
  // Só compara as linhas com o subtotal explícito dos produtos (vProd).
  // O total geral da NF pode incluir frete, IPI, seguro e outras parcelas.
  const totals = nfeReviewTotals(items, productsTotal);

  const fieldKey = (index: number, field: string) => `${index}:${field}`;

  const textProps = (
    index: number,
    field: string,
    current: number | undefined,
    apply: (raw: string) => void,
    formatValue: (value: number | undefined) => string = formatDecimalInput,
  ) => {
    const key = fieldKey(index, field);
    return {
      value: editing[key] ?? formatValue(current),
      onFocus: () =>
        setEditing((previous) => ({
          ...previous,
          [key]: formatDecimalInput(current),
        })),
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        const raw = event.target.value;
        setEditing((previous) => ({ ...previous, [key]: raw }));
        apply(raw);
      },
      onBlur: () =>
        setEditing((previous) => {
          const next = { ...previous };
          delete next[key];
          return next;
        }),
    };
  };

  const changedClass = (changed: boolean) =>
    changed ? "mt-1 h-8 border-amber-400 bg-amber-50" : "mt-1 h-8";

  return (
    <div className="min-w-0 max-w-full overflow-x-hidden space-y-3">
      {/* Hierarquia: primeiro o estado geral, depois o que falta conferir. */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge className="bg-muted text-foreground">{items.length} item(ns) da NF-e</Badge>
        {/* Separadores TEXTOS entre os selos: contador, fonte e status nunca
            ficam colados no texto copiado (R31.8 §2). */}
        {sourceLabel && (
          <>
            <span aria-hidden="true">·</span>
            <Badge variant="outline">Fonte: {sourceLabel}</Badge>
          </>
        )}
        {allAssociated && (
          <>
            <span aria-hidden="true">·</span>
            <Badge className="bg-emerald-100 text-emerald-800">Todos os itens associados</Badge>
          </>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Quantidade, unidade e valores podem ser corrigidos aqui: um erro de leitura não pode
        chegar ao estoque. Campos alterados ficam destacados e mostram o valor reconhecido.
      </p>

      {items.length === 0 && (
        <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Nenhum item identificado na NF-e — a lista está vazia, nenhum item foi associado.
          Informe os itens na conferência antes de continuar.
        </div>
      )}

      {pendingCount > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Produto não identificado automaticamente. Faça a associação manual na conferência.
        </div>
      )}

      <div className="border rounded-lg overflow-x-hidden">
        <div className="min-w-0 max-w-full overflow-x-hidden">
          {items.map((review, index) => {
            const status = STATUS_LABEL[review.matchStatus] ?? STATUS_LABEL.not_found;
            const revision = nfeItemRevision(review.item, review.originalValues);
            const original = review.originalValues;
            const mismatch = nfeItemTotalMismatch(review.item);
            const serialNumbers = review.item.serialNumbers ?? [];
            const duplicateSerialCount =
              serialNumbers.length - new Set(serialNumbers.map((serial) => serial.trim().toLocaleUpperCase("pt-BR"))).size;
            return (
              <div
                key={`${review.item.lineNumber}-${index}`}
                id={`nfe-item-${index}`}
                className="min-w-0 max-w-full overflow-hidden border-b last:border-b-0 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-mono text-muted-foreground">
                    Item {review.item.lineNumber ?? index + 1}
                  </span>
                  {review.item.code && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-xs font-mono text-muted-foreground">
                        cód. {review.item.code}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <Badge className={`${status.className} text-[10px]`}>{status.label}</Badge>
                  {revision.anyChanged && (
                    <>
                      <span aria-hidden="true">·</span>
                      <Badge className="bg-amber-100 text-amber-800 text-[10px]">
                        alterado na conferência
                      </Badge>
                    </>
                  )}
                  {review.matchStatus === "found" && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[10px] text-muted-foreground">
                        {review.matchScore}% · {review.associationType === "manual" ? "manual" : "automática"}
                      </span>
                    </>
                  )}
                  {onRemove && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="ml-auto h-7"
                      aria-label={`Remover item ${review.item.lineNumber ?? index + 1}`}
                      onClick={() => {
                        setEditing({});
                        onRemove(index);
                      }}
                    >
                      <Trash2 className="mr-1 h-3 w-3" />
                      Remover item
                    </Button>
                  )}
                </div>

                {/* Motivo objetivo da pendência — logo abaixo do status.
                    Ambiguidade de GTIN/alias/código interno aparece aqui, para
                    o operador saber que a associação é manual (e não que o
                    produto simplesmente não existe). */}
                {review.matchStatus !== "found" && review.matchReason && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900 break-words">
                    {review.matchReason}
                  </div>
                )}

                {/* Código do fornecedor e descrição podem ser corrigidos quando o OCR
                    confunde caracteres. A versão original permanece visível. */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Código do fornecedor
                    </span>
                    <Input
                      type="text"
                      maxLength={40}
                      aria-label={`Código do fornecedor do item ${review.item.lineNumber ?? index + 1}`}
                      className={changedClass(revision.codeChanged)}
                      value={review.item.code ?? ""}
                      onChange={(event) =>
                        onUpdate(index, { item: { ...review.item, code: event.target.value } })
                      }
                    />
                    {original && revision.codeChanged && (
                      <p className="mt-1 text-[10px] text-amber-700 break-words">
                        reconhecido: {original.code || "—"}
                      </p>
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Descrição do item
                    </span>
                    <Input
                      type="text"
                      maxLength={240}
                      aria-label={`Descrição do item ${review.item.lineNumber ?? index + 1}`}
                      className={changedClass(revision.descriptionChanged)}
                      placeholder="Corrija a descrição conforme a DANFE"
                      value={review.item.description ?? ""}
                      onChange={(event) =>
                        onUpdate(index, { item: { ...review.item, description: event.target.value } })
                      }
                    />
                    {original && revision.descriptionChanged && (
                      <p className="mt-1 text-[10px] text-amber-700 break-words">
                        reconhecido: {original.description || "—"}
                      </p>
                    )}
                  </div>
                </div>

                {/* Item recuperado de OCR corrompido continua PENDENTE: o
                    operador vê o motivo e o texto exato que o documento
                    produziu antes de confirmar. */}
                {review.item.needsReview && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
                    <p className="font-semibold uppercase">Campos a conferir</p>
                    {(review.item.reviewNotes ?? []).length > 0 && (
                      <ul className="mt-1 list-disc pl-4">
                        {(review.item.reviewNotes ?? []).map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    )}
                    {review.item.rawLine && (
                      <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[10px] text-amber-800">
                        {review.item.rawLine}
                      </pre>
                    )}
                  </div>
                )}

                {/* NCM e CST: colunas fiscais separadas da descrição (R30 §4). */}
                {(review.item.ncm || review.item.cst) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    {review.item.ncm ? (
                      <span className="font-mono">NCM {review.item.ncm}</span>
                    ) : null}
                    {/* Separador texto: NCM e CST nunca ficam colados no cópia. */}
                    {review.item.ncm && review.item.cst ? (
                      <span aria-hidden="true">·</span>
                    ) : null}
                    {review.item.cst ? (
                      <span className="font-mono">CST {review.item.cst}</span>
                    ) : null}
                  </div>
                )}

                {(sourceLabel === "DANFE/OCR" || serialNumbers.length > 0) && (
                  <div className="space-y-1 rounded-md border border-blue-200 bg-blue-50/50 p-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[11px] font-semibold text-blue-950">
                        Números de série ({serialNumbers.length}) — um por linha
                      </label>
                      {serialNumbers.length > 0 && (
                        <Badge variant="outline" className="text-[10px]">{review.item.serialNumbersSource === "manual" ? "Lista revisada manualmente" : "Sugestão do OCR · conferir"}</Badge>
                      )}
                    </div>
                    <Textarea
                      rows={Math.min(6, Math.max(2, serialNumbers.length))}
                      aria-label={"Números de série do item " + (review.item.lineNumber ?? index + 1)}
                      className="min-h-[64px] bg-background font-mono text-xs"
                      placeholder="Informe um número de série por linha"
                      value={serialNumbers.join("\n")}
                      onChange={(event) => onUpdate(index, {
                        item: {
                          ...review.item,
                          serialNumbers: event.target.value.split(/\r?\n/).map((serial) => serial.trim()).filter(Boolean),
                          serialNumbersSource: "manual",
                        },
                      })}
                    />
                    {serialNumbers.length > 0 && serialNumbers.length !== Math.round(Number(review.item.quantity) || 0) && (
                      <p className="text-[10px] text-amber-800">
                        A quantidade atual é {review.item.quantity}, mas há {serialNumbers.length} série(s). Corrija a lista ou a quantidade antes de avançar.
                      </p>
                    )}
                    {duplicateSerialCount > 0 && (
                      <p className="text-[10px] text-red-800">
                        Há {duplicateSerialCount} número(s) de série repetido(s). Corrija a duplicidade antes de continuar.
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {/* Quantidade — sempre editável (D3). */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Quantidade
                    </span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Quantidade do item ${review.item.lineNumber ?? index + 1}`}
                      className={changedClass(revision.quantityChanged)}
                      placeholder="Informe a quantidade"
                      {...textProps(index, "quantity", review.item.quantity, (raw) =>
                        onUpdate(index, {
                          item: reconcileItemTotal(review.item, {
                            quantity: parseQuantityInput(raw) ?? 0,
                          }),
                        }),
                      )}
                    />
                    {original && revision.quantityChanged && (
                      <p className="text-[10px] text-amber-700">
                        reconhecido: {original.quantity}
                      </p>
                    )}
                  </div>

                  {/* Unidade fiscal da linha — diferente da unidade padrão do catálogo. */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Unidade na NF-e *
                    </span>
                    <Input
                      type="text"
                      maxLength={12}
                      aria-label={`Unidade da NF-e do item ${review.item.lineNumber ?? index + 1}`}
                      className={changedClass(revision.unitChanged)}
                      placeholder="UN, PC, CX…"
                      value={review.item.unit ?? ""}
                      onChange={(event) =>
                        onUpdate(index, {
                          item: { ...review.item, unit: event.target.value.toUpperCase() },
                        })
                      }
                    />
                    {original && revision.unitChanged && (
                      <p className="text-[10px] text-amber-700">
                        reconhecido: {original.unit || "—"}
                      </p>
                    )}
                    {(!review.item.unit?.trim() || mapNfeUnit(review.item.unit) === "outro") && (
                      <p className="mt-1 text-[10px] text-amber-700">
                        Unidade não identificada. Confira a DANFE e informe a sigla antes de avançar.
                      </p>
                    )}
                  </div>

                  {/* Valor unitário — sempre editável (D3). */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Valor unitário
                    </span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Valor unitário do item ${review.item.lineNumber ?? index + 1}`}
                      className={changedClass(revision.unitValueChanged)}
                      placeholder="R$ 0,00"
                      {...textProps(index, "unitValue", review.item.unitValue, (raw) =>
                        onUpdate(index, {
                          item: reconcileItemTotal(review.item, {
                            unitValue: parseMoneyInput(raw),
                          }),
                        }),
                        formatMoneyInput,
                      )}
                    />
                    {original && revision.unitValueChanged && (
                      <p className="text-[10px] text-amber-700">
                        reconhecido: {formatMoney(original.unitValue)}
                      </p>
                    )}
                  </div>

                  {/* Valor total — sempre editável; recalculado por qtd × unitário. */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Valor total
                    </span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Valor total do item ${review.item.lineNumber ?? index + 1}`}
                      className={changedClass(revision.totalValueChanged)}
                      placeholder="R$ 0,00"
                      {...textProps(index, "totalValue", review.item.totalValue, (raw) =>
                        onUpdate(index, {
                          item: reconcileItemTotal(review.item, {
                            totalValue: parseMoneyInput(raw),
                          }),
                        }),
                        formatMoneyInput,
                      )}
                    />
                    {original && revision.totalValueChanged && (
                      <p className="text-[10px] text-amber-700">
                        reconhecido: {formatMoney(original.totalValue)}
                      </p>
                    )}
                  </div>
                </div>

                {mismatch && (
                  <p className="text-[11px] text-amber-700">
                    Total não confere: {review.item.quantity} × {formatMoney(review.item.unitValue)} ={" "}
                    {formatMoney(mismatch.expected)} — informado {formatMoney(review.item.totalValue)}.
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  {/* Natureza do item — pode divergir do padrão definido para a entrada. */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">Natureza do item</span>
                    <Select
                      value={review.materialType ?? "default"}
                      onValueChange={(value) => onUpdate(index, { materialType: value === "default" ? undefined : value as MaterialType })}
                    >
                      <SelectTrigger className="mt-1 h-8 w-full min-w-0">
                        <SelectValue placeholder="Padrão da entrada" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="default">Padrão da entrada</SelectItem>
                        <SelectItem value="consumption">{MATERIAL_TYPE_LABELS.consumption}</SelectItem>
                        <SelectItem value="permanent">{MATERIAL_TYPE_LABELS.permanent}</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-[10px] text-muted-foreground">Use uma classificação específica quando o item tiver natureza diferente dos demais.</p>
                  </div>
                  {/* Local */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Local
                    </span>
                    <Select
                      value={review.locationId || "none"}
                      onValueChange={(value) =>
                        onUpdate(index, { locationId: value === "none" ? "" : value })
                      }
                    >
                      <SelectTrigger className="mt-1 h-8 w-full min-w-0">
                        <SelectValue placeholder="Opcional" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Sem local específico</SelectItem>
                        {(locations ?? []).map((location) => (
                          <SelectItem key={location._id} value={location._id}>
                            {location.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Área do subestoque — independente do armário físico */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Área / subestoque
                    </span>
                    <Select
                      value={review.areaId || "default"}
                      disabled={disableAreaSelection}
                      onValueChange={(value) =>
                        onUpdate(index, { areaId: value === "default" ? "" : value })
                      }
                    >
                      <SelectTrigger className="mt-1 h-8 w-full min-w-0">
                        <SelectValue placeholder="Herdar área da entrada" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="default">
                          {defaultAreaName
                            ? `Padrão — ${defaultAreaName}`
                            : "Padrão da entrada (definida na próxima etapa)"}
                        </SelectItem>
                        {(areas ?? []).map((area) => (
                          <SelectItem key={area._id} value={area._id}>
                            {area.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Lote do fornecedor */}
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Lote do fornecedor
                    </span>
                    <Input
                      className="mt-1 h-8"
                      value={review.supplierLot ?? ""}
                      placeholder="Opcional"
                      onChange={(event) => onUpdate(index, { supplierLot: event.target.value })}
                    />
                  </div>
                </div>

                {/* Associação de produto + categoria ao lado */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0 max-w-full overflow-hidden">
                    <span className="block text-[10px] uppercase text-muted-foreground">
                      Produto associado:
                    </span>
                    <Select
                      value={review.productId || "none"}
                      onValueChange={(value) =>
                        onUpdate(
                          index,
                          manualProductAssociationPatch(value === "none" ? "" : value),
                        )
                      }
                    >
                      <SelectTrigger className="mt-1 h-8 w-full min-w-0">
                        <SelectValue placeholder="Associar produto…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">— Associar manualmente —</SelectItem>
                        {products.map((product) => (
                          <SelectItem key={product._id} value={product._id}>
                            {product.name}
                            {product.brand ? ` (${product.brand})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {review.productId && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <Badge variant="outline" className="text-[10px]">
                          {products.find((product) => product._id === review.productId)?.category?.name ?? "Sem categoria"}
                        </Badge>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 max-w-full overflow-hidden flex items-end gap-2">
                    {onNewProduct && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8"
                        onClick={() => onNewProduct(index)}
                      >
                        Cadastrar novo produto
                      </Button>
                    )}
                    {review.matchStatus === "found" && review.matchReason && (
                      <span className="text-[10px] text-muted-foreground pb-1.5">
                        {review.matchReason}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {items.length > 0 && (
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
          <p className="font-medium">
            Soma dos itens: {formatMoney(totals.itemsTotal)}
            {productsTotal != null
              ? ` · Total dos produtos: ${formatMoney(productsTotal)}`
              : ""}
          </p>
          {documentTotal != null && (
            <p className="mt-1 text-muted-foreground">
              Valor total da NF-e: {formatMoney(documentTotal)}
            </p>
          )}
          {productsTotal == null && documentTotal != null && (
            <p className="mt-1 text-amber-700">
              O subtotal dos produtos não foi identificado. O total geral da NF-e não substitui esse valor; confira manualmente as linhas.
            </p>
          )}
          {totals.diverges && (
            <p className="mt-1 text-amber-700">
              A soma dos itens difere do subtotal dos produtos em{" "}
              {formatMoney(Math.abs(totals.difference ?? 0))}. Corrija os itens antes de avançar.
            </p>
          )}
        </div>
      )}

      {hasInvalidQuantity && (
        <p className="text-xs text-amber-700">
          Preencha a quantidade real de todos os itens — quantidades não são inventadas.
        </p>
      )}

    </div>
  );
}
