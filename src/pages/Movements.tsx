import { useQuery } from "convex/react";
import { useNavigate } from "react-router";
import { api } from "@/convex/_generated/api";
import { AppShell } from "@/components/AppShell";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeftRight, RotateCcw } from "lucide-react";
import { MOVEMENT_TYPE_LABELS, MOVEMENT_TYPE_COLORS, type MovementType } from "@/types/constants";

function LoadingSkeleton() {
  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        <div><Skeleton className="h-8 w-40 mb-2" /><Skeleton className="h-4 w-48" /></div>
        <Card className="border-border/50"><CardContent className="p-0">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4 border-b border-border/30 last:border-b-0">
              <Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-32" /><Skeleton className="h-5 w-16" /><Skeleton className="h-4 w-10" />
            </div>
          ))}
        </CardContent></Card>
      </div>
    </AppShell>
  );
}

export default function Movements() {
  const movements = useQuery(api.stockMovements.list);
  const navigate = useNavigate();

  // Ação "Devolver" — abre o MESMO fluxo de devolução vinculado à saída original
  const goReturn = (movementId: string) => navigate(`/returns?exit=${movementId}`);

  if (movements === undefined) return <LoadingSkeleton />;

  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Movimentações</h1>
          <p className="text-sm text-muted-foreground">Histórico de movimentações de estoque — {movements.length} registro(s)</p>
        </div>

        {/* Desktop Table */}
        <Card className="border-border/50 hidden sm:block"><CardContent className="p-0"><div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>Data/Hora</TableHead><TableHead>Produto</TableHead><TableHead>Tipo</TableHead><TableHead>Área / Armário</TableHead><TableHead className="text-center">Qtd</TableHead><TableHead className="text-center">Est. Anterior</TableHead><TableHead className="text-center">Est. Novo</TableHead><TableHead>Registrado por</TableHead><TableHead>Responsável / Retirada / Observação</TableHead></TableRow></TableHeader>
          <TableBody>
            {movements.map((m) => (<TableRow key={m._id} className={m.canceled ? "opacity-50" : ""}>
              <TableCell className="text-xs whitespace-nowrap">{new Date(m.timestamp).toLocaleString("pt-BR")}</TableCell>
              <TableCell className="font-medium text-sm">{m.product?.name ?? "—"}</TableCell>
              <TableCell><Badge variant="secondary" className={`text-[10px] ${MOVEMENT_TYPE_COLORS[m.type as MovementType]}`}>{MOVEMENT_TYPE_LABELS[m.type as MovementType]}</Badge></TableCell>
              <TableCell>
                <div className="text-xs">
                  <p className="font-medium">{m.area?.name ?? "Sem área registrada"}</p>
                  <p className="text-muted-foreground">{m.location?.name ?? "Sem armário registrado"}</p>
                </div>
              </TableCell>
              <TableCell className="text-center font-mono font-semibold">{m.type === "entry" || m.type === "return" ? "+" : m.type === "exit" ? "-" : ""}{m.quantity}</TableCell>
              <TableCell className="text-center font-mono text-xs text-muted-foreground">{m.previousPhysical}</TableCell>
              <TableCell className="text-center font-mono text-xs">{m.newPhysical}</TableCell>
              <TableCell className="text-sm">{m.user?.name ?? "—"}</TableCell>
              <TableCell>
                <div className="space-y-1 min-w-[210px]">
                  {m.type === "exit" && m.responsibleName && (
                    <p className="text-xs"><span className="font-medium">Responsável:</span> {m.responsibleName}</p>
                  )}
                  {m.type === "exit" && m.collectedByName && (
                    <p className="text-xs"><span className="font-medium">Retirado por:</span> {m.collectedByName}</p>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground max-w-[220px] truncate">{m.observation ?? "—"}</span>
                    {m.type === "exit" && !m.canceled && (
                      <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] gap-1 shrink-0" onClick={() => goReturn(m._id as string)}>
                        <RotateCcw className="h-3 w-3" /> Devolver
                      </Button>
                    )}
                  </div>
                </div>
              </TableCell>
            </TableRow>))}
            {movements.length === 0 && (<TableRow><TableCell colSpan={9}><div className="empty-state py-12"><ArrowLeftRight className="empty-state-icon" /><p className="empty-state-title">Nenhuma movimentação registrada</p><p className="empty-state-desc">As movimentações aparecerão aqui após entradas, saídas e transferências</p></div></TableCell></TableRow>)}
          </TableBody>
        </Table></div></CardContent></Card>

        {/* Mobile Cards */}
        <div className="sm:hidden space-y-3">
          {movements.slice(0, 100).map((m) => (
            <Card key={m._id} className={`border-border/50 ${m.canceled ? "opacity-50" : ""}`}>
              <CardContent className="p-3">
                <div className="flex items-start justify-between mb-2">
                  <p className="font-medium text-sm">{m.product?.name ?? "—"}</p>
                  <Badge variant="secondary" className={`text-[10px] ${MOVEMENT_TYPE_COLORS[m.type as MovementType]}`}>
                    {MOVEMENT_TYPE_LABELS[m.type as MovementType]}
                  </Badge>
                </div>
                <div className="mb-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs">
                  <p className="font-medium">{m.area?.name ?? "Sem área registrada"}</p>
                  <p className="text-muted-foreground">{m.location?.name ?? "Sem armário registrado"}</p>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div>
                    <p className={`font-mono font-bold ${m.type === "entry" || m.type === "return" ? "text-emerald-600" : m.type === "exit" ? "text-rose-600" : ""}`}>
                      {m.type === "entry" || m.type === "return" ? "+" : m.type === "exit" ? "-" : ""}{m.quantity}
                    </p>
                    <p className="text-muted-foreground">Qtd</p>
                  </div>
                  <div>
                    <p className="font-mono text-muted-foreground">{m.previousPhysical}</p>
                    <p className="text-muted-foreground">Antes</p>
                  </div>
                  <div>
                    <p className="font-mono font-semibold">{m.newPhysical}</p>
                    <p className="text-muted-foreground">Depois</p>
                  </div>
                </div>
                {m.type === "exit" && (m.responsibleName || m.collectedByName) && (
                  <div className="mt-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs space-y-1">
                    {m.responsibleName && <p><span className="font-medium">Responsável:</span> {m.responsibleName}</p>}
                    {m.collectedByName && <p><span className="font-medium">Retirado por:</span> {m.collectedByName}</p>}
                  </div>
                )}
                <div className="flex items-center justify-between mt-2 gap-2">
                  <p className="text-[10px] text-muted-foreground">
                    {new Date(m.timestamp).toLocaleString("pt-BR")} • Registrado por: {m.user?.name ?? "—"}
                  </p>
                  {m.type === "exit" && !m.canceled && (
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] gap-1 shrink-0" onClick={() => goReturn(m._id as string)}>
                      <RotateCcw className="h-3 w-3" /> Devolver
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
          {movements.length === 0 && (
            <div className="empty-state py-12">
              <ArrowLeftRight className="empty-state-icon" />
              <p className="empty-state-title">Nenhuma movimentação registrada</p>
              <p className="empty-state-desc">As movimentações aparecerão aqui após entradas, saídas e transferências</p>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
