import { useEffect, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { useSearchParams } from "react-router";
import { api } from "@/convex/_generated/api";
import { AppShell } from "@/components/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RotateCcw, PackageCheck, ArrowRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import {
  RETURN_CONDITION_VALUES,
  RETURN_CONDITION_LABELS,
  validateReturnQuantity,
  returnableQuantity,
  formatExitLabel,
  type ReturnCondition,
} from "@/lib/returns-rules";

function LoadingSkeleton() {
  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        <div><Skeleton className="h-8 w-32 mb-2" /><Skeleton className="h-4 w-48" /></div>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    </AppShell>
  );
}

type ExitRow = {
  _id: string;
  quantity: number;
  timestamp: number;
  exitNumber?: string | null;
  product?: { name?: string } | null;
  requesterName?: string | null;
  osNumber?: string | null;
  requestReason?: string | null;
  returned: number;
  available: number;
  lotAllocations?: Array<{ lotId: string; lotNumber: string; sourceLocationId?: string; sourceLocationName: string; allocatedQuantity: number; alreadyReturned: number; remaining: number }>;
};

export default function ReturnsPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const exits = useQuery(api.returns.returnable);
  const returns = useQuery(api.returns.list);
  const locations = useQuery(api.storageLocations.listActive);
  const createReturn = useMutation(api.returns.create);
  const resolveQuarantine = useMutation(api.returns.resolveQuarantine);

  const [selectedExitId, setSelectedExitId] = useState<string>("");
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState("");
  const [condition, setCondition] = useState<ReturnCondition>("unused");
  const [locationId, setLocationId] = useState("");
  const [lotReturnQuantities, setLotReturnQuantities] = useState<Record<string, string>>({});
  const [observation, setObservation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [inspectionReturn, setInspectionReturn] = useState<any>(null);
  const [inspectionDisposition, setInspectionDisposition] = useState<"available" | "disposed">("available");
  const [inspectionReason, setInspectionReason] = useState("");
  const [inspectionSubmitting, setInspectionSubmitting] = useState(false);

  // Ação "Devolver" vinda da tela de Histórico/Relatório de saídas
  const exitParam = searchParams.get("exit") ?? "";
  useEffect(() => {
    if (exitParam && exits !== undefined) {
      const exists = exits.some((e: ExitRow) => e._id === exitParam);
      if (exists) setSelectedExitId(exitParam);
    }
  }, [exitParam, exits]);

  const selectedExit: ExitRow | undefined = (exits ?? []).find(
    (e: ExitRow) => e._id === selectedExitId
  );

  const alreadyReturned = selectedExit?.returned ?? 0;
  const exitQty = selectedExit?.quantity ?? 0;
  const maxReturnable = returnableQuantity(exitQty, alreadyReturned);
  const hasTrackedLots = (selectedExit?.lotAllocations?.length ?? 0) > 0;
  const lotReturnTotal = Object.values(lotReturnQuantities).reduce((sum, value) => sum + (Number(value) || 0), 0);

  const handleSubmit = async () => {
    if (!selectedExit) {
      toast.error("Selecione a saída da qual o material será devolvido");
      return;
    }
    const selectedLotAllocations = (selectedExit.lotAllocations ?? []).map((allocation) => ({
      lotId: allocation.lotId,
      sourceLocationId: allocation.sourceLocationId,
      quantity: Number(lotReturnQuantities[`${allocation.lotId}::${allocation.sourceLocationId ?? ""}`] ?? 0),
    })).filter((allocation) => allocation.quantity > 0);
    const returnQuantity = hasTrackedLots ? selectedLotAllocations.reduce((sum, allocation) => sum + allocation.quantity, 0) : quantity;
    if (!locationId) {
      toast.error("Selecione o armário onde o material está sendo recebido ou ficará em quarentena");
      return;
    }
    const validationError = validateReturnQuantity({
      exitQuantity: exitQty,
      alreadyReturned,
      requested: returnQuantity,
    });
    if (validationError) {
      toast.error(validationError);
      return;
    }
    if (!reason.trim()) {
      toast.error("Informe o motivo da devolução");
      return;
    }

    setSubmitting(true);
    try {
      await createReturn({
        exitMovementId: selectedExit._id as any,
        quantity: returnQuantity,
        reason: reason.trim(),
        condition: condition as any,
        locationId: locationId ? (locationId as any) : undefined,
        lotAllocations: hasTrackedLots ? selectedLotAllocations as any : undefined,
        observation: observation || undefined,
      });
      toast.success(
        condition === "unused"
          ? `Devolução de ${returnQuantity} unidade(s) registrada — estoque recomposto`
          : `Devolução registrada em quarentena — não adicionada ao saldo disponível`
      );
      setSelectedExitId("");
      setSearchParams({}, { replace: true });
      resetForm();
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao registrar devolução");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolveQuarantine = async () => {
    if (!inspectionReturn) return;
    if (!inspectionReason.trim()) {
      toast.error("Informe a justificativa da inspeção");
      return;
    }
    setInspectionSubmitting(true);
    try {
      await resolveQuarantine({
        returnId: inspectionReturn._id as any,
        disposition: inspectionDisposition,
        reason: inspectionReason.trim(),
      });
      toast.success(inspectionDisposition === "available"
        ? "Material aprovado e reincorporado ao estoque"
        : "Material descartado e mantido fora do estoque disponível");
      setInspectionReturn(null);
      setInspectionReason("");
      setInspectionDisposition("available");
    } catch (e: any) {
      toast.error(e.message ?? "Não foi possível concluir a inspeção");
    } finally {
      setInspectionSubmitting(false);
    }
  };

  const resetForm = () => {
    setQuantity(1);
    setReason("");
    setCondition("unused");
    setLocationId("");
    setLotReturnQuantities({});
    setObservation("");
  };

  const openReturn = (row: ExitRow) => {
    setSelectedExitId(row._id);
    setQuantity((row.lotAllocations?.length ?? 0) > 0 ? 0 : (row.available >= 1 ? 1 : row.available));
    setReason("");
    setCondition("unused");
    setLocationId("");
    setLotReturnQuantities({});
    setObservation("");
  };

  const canProcess = user?.role === "admin" || user?.role === "stock_manager";

  if (exits === undefined || returns === undefined) return <LoadingSkeleton />;

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl tracking-tight font-bold">Devoluções</h1>
          <p className="text-sm text-muted-foreground">
            Devolução de material sempre vinculada a uma saída real já registrada
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">
              Materiais disponíveis para devolução
            </CardTitle>
          </CardHeader>
          <CardContent>
            {exits.length === 0 ? (
              <p className="text-muted-foreground">
                Nenhuma saída com saldo disponível para devolução
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Saída</TableHead>
                      <TableHead>Produto</TableHead>
                      <TableHead className="text-center">Retirado</TableHead>
                      <TableHead className="text-center">Devolvido</TableHead>
                      <TableHead className="text-center">Disponível</TableHead>
                      <TableHead>Solicitante</TableHead>
                      <TableHead>Data</TableHead>
                      <TableHead className="text-right">Ação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {exits.map((row: ExitRow) => (
                      <TableRow key={row._id}>
                        <TableCell className="text-xs font-mono whitespace-nowrap">
                          {formatExitLabel(row)}
                          {row.osNumber && (
                            <span className="block text-[10px] text-muted-foreground font-sans">
                              O.S. {row.osNumber}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm font-medium">
                          {row.product?.name ?? "—"}
                        </TableCell>
                        <TableCell className="text-center font-mono">
                          {row.quantity}
                        </TableCell>
                        <TableCell className="text-center font-mono">
                          {row.returned}
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge variant="outline" className="font-mono">
                            {row.available}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">
                          {row.requesterName ?? "—"}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {new Date(row.timestamp).toLocaleDateString("pt-BR")}
                        </TableCell>
                        <TableCell className="text-right">
                          {canProcess ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1"
                              onClick={() => openReturn(row)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Devolver
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Histórico de Devoluções</CardTitle>
          </CardHeader>
          <CardContent>
            {returns.length === 0 ? (
              <p className="text-muted-foreground">Nenhuma devolução registrada</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Data</TableHead>
                      <TableHead>Saída</TableHead>
                      <TableHead>Produto</TableHead>
                      <TableHead>Área</TableHead>
                      <TableHead className="text-center">Qtd</TableHead>
                      <TableHead>Lotes × armários</TableHead>
                      <TableHead>Condição</TableHead>
                      <TableHead>Situação do estoque</TableHead>
                      <TableHead>Motivo</TableHead>
                      <TableHead>Devolvido por</TableHead>
                      <TableHead>Recebido por</TableHead>
                      <TableHead>Inspeção</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {returns.map((r: any) => (
                      <TableRow key={r._id}>
                        <TableCell className="text-sm">
                          {new Date(r.createdAt).toLocaleDateString("pt-BR")}
                        </TableCell>
                        <TableCell className="text-xs font-mono">
                          {r.exit ? formatExitLabel(r.exit) : "—"}
                        </TableCell>
                        <TableCell className="text-sm font-medium">
                          {r.product?.name ?? "—"}
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.area?.name ?? "Sem área registrada"}
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge variant="outline">{r.quantity}</Badge>
                        </TableCell>
                        <TableCell className="text-xs min-w-52">
                          {(r.lotAllocations ?? []).length > 0
                            ? r.lotAllocations.map((allocation: any, index: number) => (
                                <div key={index}>{allocation.lotNumber} · {allocation.sourceLocationName} → {allocation.destinationLocationName}: <span className="font-mono">{allocation.quantity}</span></div>
                              ))
                            : r.lot?.lotNumber
                              ? <>{r.lot.lotNumber}{r.lotReferenceSource === "linked_exit" ? <span className="text-muted-foreground"> · saída original</span> : null}</>
                              : "—"}
                        </TableCell>
                        <TableCell className="text-xs">
                          {r.condition
                            ? RETURN_CONDITION_LABELS[r.condition as ReturnCondition]
                            : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant={r.stockDisposition === "quarantine" ? "destructive" : "secondary"}>
                            {r.stockDisposition === "quarantine" ? "Quarentena" : r.stockDisposition === "available" ? "Disponível" : "Disponível (legado)"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm max-w-[200px] truncate">
                          {r.reason}
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.returnedBy?.name ?? "—"}
                        </TableCell>
                        <TableCell className="text-sm">
                          {r.receivedBy?.name ?? r.returnedBy?.name ?? "—"}
                        </TableCell>
                        <TableCell>
                          {r.stockDisposition === "quarantine" && canProcess ? (
                            <Button size="sm" variant="outline" onClick={() => {
                              setInspectionReturn(r);
                              setInspectionDisposition("available");
                              setInspectionReason("");
                            }}>Inspecionar</Button>
                          ) : r.stockDisposition === "disposed" ? (
                            <Badge variant="destructive">Descartado</Badge>
                          ) : r.stockDisposition === "available" ? (
                            <Badge variant="secondary">Liberado</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">Legado</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ═══ Diálogo de devolução vinculado à saída original ═══ */}
        <Dialog
          open={!!selectedExitId}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedExitId("");
              setSearchParams({}, { replace: true });
            }
          }}
        >
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <RotateCcw className="h-5 w-5" /> Devolver material
              </DialogTitle>
            </DialogHeader>

            {selectedExit && (
              <div className="space-y-4">
                {/* Dados da saída original */}
                <div className="border rounded-lg divide-y text-sm bg-muted/30">
                  {[
                    ["Produto", selectedExit.product?.name ?? "—"],
                    ["Saída original", formatExitLabel(selectedExit)],
                    ["Solicitante", selectedExit.requesterName ?? "—"],
                    [
                      "Data da saída",
                      new Date(selectedExit.timestamp).toLocaleString("pt-BR"),
                    ],
                    ...(selectedExit.osNumber
                      ? [["O.S.", selectedExit.osNumber]]
                      : []),
                    ...(selectedExit.requestReason
                      ? [["Origem", selectedExit.requestReason]]
                      : []),
                    ["Quantidade retirada", String(selectedExit.quantity)],
                    ["Quantidade já devolvida", String(alreadyReturned)],
                    ["Disponível para devolver", String(maxReturnable)],
                  ].map(([k, v]) => (
                    <div
                      key={k as string}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <span className="text-muted-foreground">{k}</span>
                      <span className="font-medium text-right">{v}</span>
                    </div>
                  ))}
                </div>

                {hasTrackedLots ? (
                  <div className="space-y-3 rounded-lg border p-3">
                    <div><Label>Distribuição da devolução por lote</Label><p className="mt-1 text-xs text-muted-foreground">Informe quanto está retornando de cada lote retirado. O sistema não distribui a quantidade automaticamente.</p></div>
                    {(selectedExit?.lotAllocations ?? []).map((allocation) => {
                      const key = `${allocation.lotId}::${allocation.sourceLocationId ?? ""}`;
                      return <div key={key} className="grid grid-cols-[1fr_96px] gap-3 items-center"><div className="min-w-0"><p className="text-sm font-medium">{allocation.lotNumber}</p><p className="text-xs text-muted-foreground">Origem: {allocation.sourceLocationName} · Restante: {allocation.remaining}</p></div><Input type="number" min={0} max={allocation.remaining} step="any" value={lotReturnQuantities[key] ?? ""} onChange={(e) => setLotReturnQuantities((current) => ({ ...current, [key]: e.target.value }))} placeholder="0" /></div>;
                    })}
                    <div className="flex justify-between border-t pt-2 text-sm"><span className="text-muted-foreground">Total a devolver</span><span className="font-semibold tabular-nums">{lotReturnTotal}</span></div>
                    <p className="text-xs text-muted-foreground">Limite total da saída: {maxReturnable}</p>
                  </div>
                ) : (
                  <div>
                  <Label>Quantidade a devolver (parcial permitida)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={maxReturnable}
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="mt-1"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Disponível para devolver: {maxReturnable}
                  </p>
                  </div>
                )}

                <div>
                  <Label>Condição do material</Label>
                  <p className="text-xs text-muted-foreground">Somente material não utilizado retorna ao saldo disponível. Material parcialmente utilizado, defeituoso ou não classificado fica em quarentena até inspeção.</p>
                  <select
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as ReturnCondition)}
                  >
                    {RETURN_CONDITION_VALUES.map((c) => (
                      <option key={c} value={c}>
                        {RETURN_CONDITION_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label>Motivo da Devolução</Label>
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex: material não utilizado, defeito, quantidade excedente..."
                    className="mt-1"
                  />
                </div>

                <div>
                  <Label>Armário de destino *</Label>
                  <select
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}
                  >
                    <option value="">Selecione o armário de destino...</option>
                    {(locations ?? []).map((l: any) => (
                      <option key={l._id} value={l._id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label>Observação</Label>
                  <Textarea
                    value={observation}
                    onChange={(e) => setObservation(e.target.value)}
                    placeholder="Observações adicionais..."
                    className="mt-1"
                  />
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <PackageCheck className="h-4 w-4 shrink-0" />
                  Ao confirmar: o estoque físico é recomposto, uma movimentação
                  de DEVOLUÇÃO é vinculada a esta saída e a auditoria registra
                  usuário, data/hora, motivo e condição. A baixa original não é
                  alterada.
                </div>
              </div>
            )}

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setSelectedExitId("");
                  setSearchParams({}, { replace: true });
                }}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={submitting}
                className="gap-2"
              >
                {submitting ? (
                  "Registrando..."
                ) : (
                  <>
                    Confirmar Devolução <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!inspectionReturn} onOpenChange={(open) => {
          if (!open && !inspectionSubmitting) {
            setInspectionReturn(null);
            setInspectionReason("");
          }
        }}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Inspecionar material em quarentena</DialogTitle>
            </DialogHeader>
            {inspectionReturn && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {inspectionReturn.product?.name ?? "Produto"} · {inspectionReturn.quantity} unidade(s)
                </p>
                <div>
                  <Label>Resultado da inspeção</Label>
                  <select
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={inspectionDisposition}
                    onChange={(e) => setInspectionDisposition(e.target.value as "available" | "disposed")}
                  >
                    <option value="available">Aprovado — liberar para o estoque</option>
                    <option value="disposed">Reprovado — descartar</option>
                  </select>
                </div>
                <div>
                  <Label>Justificativa obrigatória</Label>
                  <Textarea
                    value={inspectionReason}
                    onChange={(e) => setInspectionReason(e.target.value)}
                    placeholder="Descreva a inspeção e o motivo da decisão..."
                    className="mt-1"
                  />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={inspectionSubmitting} onClick={() => setInspectionReturn(null)}>Cancelar</Button>
              <Button onClick={handleResolveQuarantine} disabled={inspectionSubmitting}>
                {inspectionSubmitting ? "Registrando..." : "Confirmar inspeção"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
