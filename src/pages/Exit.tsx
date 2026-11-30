import { useMemo, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { AppShell } from "@/components/AppShell";
import { SearchInput } from "@/components/SearchInput";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Search, Minus, Plus, MapPin, User, ChevronLeft, ChevronRight,
  CheckCircle2, PackageSearch, Building2, PackageCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { UNIT_LABELS } from "@/types/constants";
import { cn } from "@/lib/utils";

const REASONS = [
  "Atendimento de chamado",
  "Manutenção",
  "Instalação",
  "Substituição",
  "Consumo",
  "Outro",
] as const;

const STEPS = [
  "Material",
  "Quantidade",
  "Destino",
  "Motivo",
  "Confirmação",
];

type ProductRow = NonNullable<ReturnType<typeof useQuery<typeof api.products.listActive>>>[number];

export default function Exit() {
  const { user } = useAuth();
  const products = useQuery(api.products.listActive);
  const locSummary = useQuery(api.stockSetup.productLocationSummary);
  const users = useQuery(api.users.listUserOptions);
  const organizations = useQuery(api.organizations.list);
  const quickExit = useMutation(api.stockSetup.quickExit);

  const [step, setStep] = useState(0);
  const [search, setSearch] = useState("");
  const [productId, setProductId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [responsibleUserId, setResponsibleUserId] = useState("");
  const [responsibleName, setResponsibleName] = useState("");
  const [collectedByName, setCollectedByName] = useState("");
  const [secretariaId, setSecretariaId] = useState("");
  const [departamentoId, setDepartamentoId] = useState("");
  const [unidadeId, setUnidadeId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [reason, setReason] = useState<string>(REASONS[0]);
  const [osNumber, setOsNumber] = useState("");
  const [observation, setObservation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ product: string; quantity: number; newAvailable: number } | null>(null);

  const locationsByProduct = useMemo(() => {
    const map = new Map<string, Array<{ locationId: string; locationName: string; quantity: number }>>();
    for (const entry of locSummary ?? []) {
      map.set(entry.productId, entry.locations);
    }
    return map;
  }, [locSummary]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (products ?? []).filter((p) => {
      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        (p.brand ?? "").toLowerCase().includes(term) ||
        (p.internalCode ?? "").toLowerCase().includes(term) ||
        (p.category?.name ?? "").toLowerCase().includes(term)
      );
    });
  }, [products, search]);

  const selectedProduct: ProductRow | undefined =
    products?.find((p) => p._id === productId) ?? undefined;
  const productDimensions = useQuery(api.stockSetup.productDimensionSummary, productId ? { productId: productId as any } : "skip");
  const selectedArea = productDimensions?.areas.find((area: any) => String(area.areaId ?? "unclassified") === areaId);
  const locationOptions = productDimensions?.areas.length === 1
    ? productDimensions.areas[0].locations
    : selectedArea?.locations ?? (productDimensions?.areas.length === 0 ? (locationsByProduct.get(productId ?? "") ?? []) : []);
  const selectedLocation = locationOptions.find((location: any) => String(location.locationId) === locationId);

  const available = selectedProduct
    ? Math.max(0, (selectedLocation as any)?.quantityAvailable ?? (selectedLocation as any)?.quantity ?? 0)
    : 0;
  const qty = Math.max(0, Number(quantity) || 0);
  const afterExit = Math.max(0, available - qty);

  const activeUsers = (users ?? []).filter((u: any) => u.active !== false);
  const orgList = organizations?.orgs ?? [];
  const secretarias = useMemo(
    () => orgList.filter((org: any) => org.type === "secretaria" && org.active),
    [orgList],
  );
  const departamentos = useMemo(
    () => orgList.filter((org: any) =>
      org.type === "departamento" && org.active && org.parentId === secretariaId
    ),
    [orgList, secretariaId],
  );
  const unidades = useMemo(() => {
    const parentId = departamentoId || secretariaId;
    return orgList.filter((org: any) =>
      org.type === "unidade" && org.active && org.parentId === parentId
    );
  }, [orgList, secretariaId, departamentoId]);
  const destination = [
    secretarias.find((org: any) => String(org._id) === secretariaId)?.name,
    departamentos.find((org: any) => String(org._id) === departamentoId)?.name,
    unidades.find((org: any) => String(org._id) === unidadeId)?.name,
  ].filter(Boolean).join(" → ");

  if (products === undefined) {
    return (
      <AppShell>
        <div className="space-y-6 max-w-3xl mx-auto">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-12 w-full" />
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      </AppShell>
    );
  }

  const pickProduct = (id: string) => {
    setProductId(id);
    setAreaId("");
    setLocationId("");
    setStep(1);
  };

  const confirm = async () => {
    if (!selectedProduct) return;
    if (qty <= 0) { toast.error("Informe uma quantidade maior que zero"); return; }
    if (!locationId) { toast.error("Selecione o armário de origem."); return; }
    if ((productDimensions?.areas.length ?? 0) > 1 && !areaId) { toast.error("Selecione a área de estoque."); return; }
    if (Math.abs(productDimensions?.globalVsLocationDifference ?? 0) > 1e-9 || Math.abs(productDimensions?.globalVsLotsDifference ?? 0) > 1e-9 || (productDimensions?.unmappedLotQuantity ?? 0) > 1e-9 || (productDimensions?.invalidBalances.length ?? 0) > 0) { toast.error("O produto possui lotes sem alocação conciliada. Regularize o inventário antes da saída."); return; }
    if (qty > available) { toast.error(`Disponível no armário/área selecionados: ${available} ${UNIT_LABELS[selectedProduct.unitOfMeasure] ?? selectedProduct.unitOfMeasure}`); return; }
    setSubmitting(true);
    try {
      const res = await quickExit({
        productId: selectedProduct._id as any,
        quantity: qty,
        locationId: locationId as any,
        areaId: areaId && areaId !== "unclassified" ? (areaId as any) : undefined,
        areaIsUnclassified: areaId === "unclassified" ? true : undefined,
        secretariaId: secretariaId ? secretariaId as any : undefined,
        departamentoId: departamentoId ? departamentoId as any : undefined,
        unidadeId: unidadeId ? unidadeId as any : undefined,
        destination: destination || "Não informado",
        // receiverName remains as a compatibility alias for older deployments.
        receiverName: responsibleName.trim(),
        responsibleUserId: responsibleUserId ? responsibleUserId as any : undefined,
        responsibleName: responsibleName.trim(),
        collectedByName: collectedByName.trim(),
        reason,
        osNumber: osNumber.trim() || undefined,
        observation: observation.trim() || undefined,
      });
      setResult({ product: selectedProduct.name, quantity: qty, newAvailable: res.newAvailable });
      setStep(4);
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao registrar saída");
    }
    setSubmitting(false);
  };

  const reset = () => {
    setStep(0); setSearch(""); setProductId(null); setQuantity("1");
    setResponsibleUserId(""); setResponsibleName(""); setCollectedByName("");
    setSecretariaId(""); setDepartamentoId(""); setUnidadeId(""); setLocationId(""); setAreaId("");
    setReason(REASONS[0]); setOsNumber(""); setObservation(""); setResult(null);
  };

  const next = () => {
    if (step === 2) {
      if (!responsibleName.trim()) {
        toast.error("Informe quem ficará responsável pelo material.");
        return;
      }
      if (!collectedByName.trim()) {
        toast.error("Informe quem está retirando fisicamente o material.");
        return;
      }
    }
    setStep((s) => Math.min(s + 1, 4));
  };
  const back = () => setStep((s) => Math.max(s - 1, 0));

  return (
    <AppShell>
      <div className="space-y-6 max-w-3xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dar saída</h1>
          <p className="text-sm text-muted-foreground">
            Registre a retirada de um material do estoque
          </p>
        </div>

        {/* Step indicator */}
        <div className="flex items-center gap-1.5">
          {STEPS.map((label, i) => (
            <div key={label} className="flex-1">
              <div className={cn("h-1.5 rounded-full transition-colors", i <= step ? "bg-[var(--capivari-green)]" : "bg-muted")} />
              <p className={cn("text-[10px] mt-1 truncate", i === step ? "font-semibold text-[var(--capivari-green)]" : "text-muted-foreground")}>
                {label}
              </p>
            </div>
          ))}
        </div>

        {result ? (
          /* ─── Sucesso ─── */
          <Card className="border-emerald-200">
            <CardContent className="py-12 text-center space-y-3">
              <CheckCircle2 className="h-12 w-12 mx-auto text-emerald-600" />
              <h2 className="text-xl font-bold">Saída registrada</h2>
              <p className="text-sm text-muted-foreground">
                {result.quantity} unidade(s) de <strong>{result.product}</strong>
              </p>
              <p className="text-sm">
                Saldo atual: <strong className="text-[var(--capivari-green)]">{result.newAvailable} unidade(s)</strong>
              </p>
              <Button className="mt-4 gap-2" onClick={reset}>
                <PackageCheck className="h-4 w-4" /> Fazer outra saída
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card className="border-border/50">
            <CardContent className="p-4 sm:p-6">
              {/* PASSO 1 — material */}
              {step === 0 && (
                <div className="space-y-4">
                  <div>
                    <Label className="text-base font-semibold">Qual material será retirado?</Label>
                    <div className="relative mt-2">
                      <SearchInput
                        autoFocus
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Digite o nome do material..."
                        className="h-12 text-base"
                        iconClassName="left-3 top-1/2 h-5 w-5 -translate-y-1/2"
                      />
                    </div>
                  </div>
                  <div className="space-y-2 max-h-[420px] overflow-y-auto">
                    {filtered.length === 0 && (
                      <div className="text-center py-10 text-sm text-muted-foreground">
                        <PackageSearch className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                        Nenhum material encontrado
                      </div>
                    )}
                    {filtered.map((p) => {
                      const av = Math.max(0, (p.stock?.physicalQuantity ?? 0) - (p.stock?.reservedQuantity ?? 0));
                      const locs = locationsByProduct.get(p._id as string) ?? [];
                      return (
                        <button
                          key={p._id}
                          type="button"
                          onClick={() => pickProduct(p._id as string)}
                          className="w-full text-left border rounded-lg p-3 hover:border-[var(--capivari-green)] hover:bg-[var(--capivari-green)]/5 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-medium text-sm app-break">{p.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {p.brand ?? p.category?.name ?? "—"}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className={cn("text-sm font-semibold", av === 0 ? "text-rose-600" : "text-[var(--capivari-green)]")}>
                                {av} {UNIT_LABELS[p.unitOfMeasure] ?? p.unitOfMeasure}
                              </p>
                              <p className="text-[10px] text-muted-foreground">Disponível</p>
                            </div>
                          </div>
                          {locs.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-2">
                              {locs.map((l) => (
                                <Badge key={l.locationId} variant="outline" className="text-[10px] gap-1">
                                  <MapPin className="h-2.5 w-2.5" /> {l.locationName} · {l.quantity}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* PASSO 2 — quantidade */}
              {step === 1 && selectedProduct && (
                <div className="space-y-5">
                  <div>
                    <Label className="text-base font-semibold">Quanto será retirado?</Label>
                    <p className="text-sm text-muted-foreground mt-1">{selectedProduct.name}{selectedProduct.brand ? ` — ${selectedProduct.brand}` : ""}</p>
                  </div>
                  <div className="flex items-center gap-3 justify-center py-4">
                    <Button variant="outline" size="icon" className="h-14 w-14 rounded-full" onClick={() => setQuantity(String(Math.max(0, qty - 1)))} disabled={qty <= 0}>
                      <Minus className="h-6 w-6" />
                    </Button>
                    <Input
                      type="number"
                      min="0"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="h-14 w-24 text-center text-2xl font-bold"
                    />
                    <Button variant="outline" size="icon" className="h-14 w-14 rounded-full" onClick={() => setQuantity(String(qty + 1))}>
                      <Plus className="h-6 w-6" />
                    </Button>
                  </div>
                  {selectedProduct && (
                    <div className="space-y-3">
                      {(productDimensions?.areas.length ?? 0) > 1 && (
                        <div>
                          <Label className="text-sm font-medium">Área de estoque</Label>
                          <Select value={areaId} onValueChange={(value) => { setAreaId(value); setLocationId(""); }}>
                            <SelectTrigger className="mt-1"><SelectValue placeholder="Selecione a área de origem" /></SelectTrigger>
                            <SelectContent>
                              {(productDimensions?.areas ?? []).filter((area: any) => area.areaId).map((area: any) => (
                                <SelectItem key={area.areaId} value={String(area.areaId)}>{area.areaName} ({area.quantityAvailable})</SelectItem>
                              ))}
                              {(productDimensions?.areas ?? []).some((area: any) => !area.areaId) && (
                                <SelectItem value="unclassified">
                                  Sem área classificada ({productDimensions?.areas.find((area: any) => !area.areaId)?.quantityAvailable ?? 0})
                                </SelectItem>
                              )}
                            </SelectContent>
                          </Select>
                          {(productDimensions?.areas ?? []).some((area: any) => !area.areaId) && (
                            <p className="mt-1 text-xs text-amber-700">Há saldo legado sem área classificada; ele não será misturado a outra área.</p>
                          )}
                        </div>
                      )}
                      <div>
                        <Label className="text-sm font-medium">Armário de origem</Label>
                        <Select value={locationId} onValueChange={setLocationId}>
                          <SelectTrigger className="mt-1"><SelectValue placeholder="Selecione o armário de origem" /></SelectTrigger>
                          <SelectContent>
                            {locationOptions.map((location: any) => (
                              <SelectItem key={location.locationId} value={String(location.locationId)}>
                                {location.locationName} · {location.quantityAvailable ?? location.quantity} disponível
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {(Math.abs(productDimensions?.globalVsLocationDifference ?? 0) > 1e-9 ||
                        Math.abs(productDimensions?.globalVsLotsDifference ?? 0) > 1e-9 ||
                        (productDimensions?.unmappedLotQuantity ?? 0) > 1e-9) && (
                        <p className="text-xs text-destructive">
                          Há divergência entre saldo global, armários e/ou lotes
                          ({productDimensions?.globalVsLocationDifference} global × armários;
                          {productDimensions?.globalVsLotsDifference} global × lotes;
                          {productDimensions?.unmappedLotQuantity} sem alocação).
                          A retirada ficará bloqueada até a conciliação.
                        </p>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="border rounded-lg p-3">
                      <p className="text-lg font-bold">{available}</p>
                      <p className="text-[10px] text-muted-foreground">Disponível</p>
                    </div>
                    <div className="border rounded-lg p-3">
                      <p className="text-lg font-bold text-blue-600">{qty}</p>
                      <p className="text-[10px] text-muted-foreground">Retirada</p>
                    </div>
                    <div className="border rounded-lg p-3">
                      <p className={cn("text-lg font-bold", afterExit === 0 ? "text-rose-600" : "text-[var(--capivari-green)]")}>{afterExit}</p>
                      <p className="text-[10px] text-muted-foreground">Saldo após saída</p>
                    </div>
                  </div>
                  {qty > available && (
                    <p className="text-sm text-rose-600 text-center">Quantidade maior que o disponível ({available})</p>
                  )}
                </div>
              )}

              {/* PASSO 3 — quem / para onde */}
              {step === 2 && (
                <div className="space-y-4">
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div>
                        <Label className="text-base font-semibold flex items-center gap-2">
                          <User className="h-4 w-4" /> Quem ficará responsável pelo material?
                        </Label>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Servidor a quem o material será destinado. Pode ser diferente da pessoa que vem retirar.
                        </p>
                      </div>
                      <Select
                        value={responsibleUserId || undefined}
                        onValueChange={(value) => {
                          const selected = activeUsers.find((u: any) => u._id === value);
                          setResponsibleUserId(value);
                          if (selected) setResponsibleName(selected.name ?? "");
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Selecionar servidor cadastrado (opcional)" />
                        </SelectTrigger>
                        <SelectContent>
                          {activeUsers.map((u: any) => (
                            <SelectItem key={u._id} value={u._id}>{u.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        value={responsibleName}
                        onChange={(e) => {
                          const value = e.target.value;
                          setResponsibleName(value);
                          const selected = activeUsers.find((u: any) => u._id === responsibleUserId);
                          if (selected && selected.name !== value.trim()) setResponsibleUserId("");
                        }}
                        placeholder="Nome completo do servidor responsável"
                        aria-label="Nome completo do servidor responsável pelo material"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-base font-semibold flex items-center gap-2">
                        <User className="h-4 w-4" /> Quem está retirando fisicamente?
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Informe a pessoa que compareceu ao estoque para buscar ou transportar o material.
                      </p>
                      <Input
                        value={collectedByName}
                        onChange={(e) => setCollectedByName(e.target.value)}
                        placeholder="Nome completo de quem está retirando"
                        aria-label="Nome completo de quem está retirando fisicamente o material"
                      />
                    </div>
                    <div className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">Registrado por:</span>{" "}
                      {user?.name ?? "Usuário autenticado"} — identificação automática da pessoa conectada ao sistema.
                    </div>
                  </div>
                  <div>
                    <Label className="text-base font-semibold flex items-center gap-2"><Building2 className="h-4 w-4" /> Para onde vai?</Label>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Selecione a estrutura cadastrada para que o consumo seja corretamente atribuído nos relatórios gerenciais. O destino é opcional para retiradas sem vínculo organizacional.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                      <div className="min-w-0 space-y-1 sm:col-span-2">
                        <Label className="text-xs font-medium text-muted-foreground">Secretaria</Label>
                        <Select
                          value={secretariaId || "none"}
                          onValueChange={(value) => {
                            setSecretariaId(value === "none" ? "" : value);
                            setDepartamentoId("");
                            setUnidadeId("");
                          }}
                        >
                          <SelectTrigger className="w-full min-w-0">
                            <SelectValue placeholder="Selecione uma Secretaria" className="min-w-0 flex-1 truncate text-left" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Sem Secretaria</SelectItem>
                            {secretarias.map((org: any) => (
                              <SelectItem key={org._id} value={String(org._id)}>{org.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label className="text-xs font-medium text-muted-foreground">Departamento (opcional)</Label>
                        <Select
                          value={departamentoId || "none"}
                          disabled={!secretariaId}
                          onValueChange={(value) => {
                            setDepartamentoId(value === "none" ? "" : value);
                            setUnidadeId("");
                          }}
                        >
                          <SelectTrigger className="w-full min-w-0">
                            <SelectValue placeholder="Selecione um Departamento" className="min-w-0 flex-1 truncate text-left" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Sem Departamento</SelectItem>
                            {departamentos.map((org: any) => (
                              <SelectItem key={org._id} value={String(org._id)}>{org.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label className="text-xs font-medium text-muted-foreground">Unidade (opcional)</Label>
                        <Select
                          value={unidadeId || "none"}
                          disabled={!secretariaId}
                          onValueChange={(value) => setUnidadeId(value === "none" ? "" : value)}
                        >
                          <SelectTrigger className="w-full min-w-0">
                            <SelectValue placeholder="Selecione uma Unidade" className="min-w-0 flex-1 truncate text-left" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Sem Unidade</SelectItem>
                            {unidades.map((org: any) => (
                              <SelectItem key={org._id} value={String(org._id)}>{org.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>

                </div>
              )}

              {/* PASSO 4 — motivo */}
              {step === 3 && (
                <div className="space-y-4">
                  <Label className="text-base font-semibold">Por que está retirando?</Label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {REASONS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setReason(r)}
                        className={cn(
                          "border rounded-lg p-3 text-sm font-medium transition-colors",
                          reason === r
                            ? "border-[var(--capivari-green)] bg-[var(--capivari-green)]/5 text-[var(--capivari-green)]"
                            : "hover:border-border"
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  {reason === "Atendimento de chamado" && (
                    <div>
                      <Label className="text-sm font-medium">Nº da O.S. (opcional)</Label>
                      <Input value={osNumber} onChange={(e) => setOsNumber(e.target.value)} placeholder="Ex: 12345" className="mt-1" />
                    </div>
                  )}
                  <div>
                    <Label className="text-sm font-medium">Observação (opcional)</Label>
                    <Input value={observation} onChange={(e) => setObservation(e.target.value)} placeholder="Detalhes adicionais" className="mt-1" />
                  </div>
                </div>
              )}

              {/* PASSO 5 — resumo */}
              {step === 4 && selectedProduct && (
                <div className="space-y-4">
                  <Label className="text-base font-semibold">Confira antes de confirmar</Label>
                  <div className="border rounded-lg divide-y">
                    {[
                      ["Material", selectedProduct.name],
                      ["Quantidade", `${qty} ${UNIT_LABELS[selectedProduct.unitOfMeasure] ?? selectedProduct.unitOfMeasure}`],
                      ["Destino", destination || "Não informado"],
                      ["Responsável pelo material", responsibleName.trim() || "—"],
                      ["Retirado fisicamente por", collectedByName.trim() || "—"],
                      ["Registrado por", user?.name ?? "Usuário autenticado"],
                      ["Motivo", reason],
                      ...(osNumber ? [["O.S.", osNumber]] : []),
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between px-4 py-2.5 text-sm">
                        <span className="text-muted-foreground">{k}</span>
                        <span className="font-medium text-right">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Nav buttons */}
              {!result && (
                <div className="flex items-center justify-between mt-6 pt-4 border-t">
                  <Button variant="ghost" onClick={back} disabled={step === 0} className="gap-1">
                    <ChevronLeft className="h-4 w-4" /> Voltar
                  </Button>
                  {step < 3 && (
                    <Button onClick={next} disabled={step === 0 ? !selectedProduct : step === 1 ? qty <= 0 || qty > available : false} className="gap-1 bg-[var(--capivari-green)] hover:bg-[var(--capivari-green-dark)]">
                      Continuar <ChevronRight className="h-4 w-4" />
                    </Button>
                  )}
                  {step === 3 && (
                    <Button onClick={next} className="gap-1 bg-[var(--capivari-green)] hover:bg-[var(--capivari-green-dark)]">
                      Ver resumo <ChevronRight className="h-4 w-4" />
                    </Button>
                  )}
                  {step === 4 && (
                    <Button onClick={confirm} disabled={submitting || qty <= 0 || qty > available} className="gap-2 bg-[var(--capivari-green)] hover:bg-[var(--capivari-green-dark)]">
                      <PackageCheck className="h-4 w-4" />
                      {submitting ? "Confirmando..." : "Confirmar saída"}
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}