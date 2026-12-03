import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { roleHasPermission, type AppRole } from "@/lib/rbac";
import { useQuery, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { AppShell } from "@/components/AppShell";
import { SearchInput } from "@/components/SearchInput";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Monitor, Laptop, Server, Printer, Wifi, HardDrive, HelpCircle, Search, Phone, Warehouse } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { useNavigate, useSearchParams } from "react-router";
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_TYPE_LABELS,
  resolveEquipmentCategory,
  equipmentCategoryHref,
  matchesEquipmentCategory,
  ALL_EQUIPMENTS_TITLE,
  NO_ASSETS_TITLE,
  NO_ASSETS_DESCRIPTION,
  EMPTY_CATEGORY_TITLE,
  emptyCategoryDescription,
  relatedStockTitle,
  RELATED_STOCK_HINT,
  RELATED_STOCK_ACTION,
  stockHrefForEquipmentCategory,
  type EquipmentCategory,
} from "@/lib/equipment-categories";
import type { RelatedStockProduct } from "@/lib/equipment-categories";

const ASSET_TYPE_LABELS: Record<string, string> = EQUIPMENT_TYPE_LABELS;

const ASSET_STATUS_LABELS: Record<string, string> = {
  active: "Ativo", maintenance: "Manutenção", inactive: "Inativo",
  disposal_pending: "Solicitação enviada ao Patrimônio", disposal_authorized: "Baixa oficial confirmada", sent_to_warehouse: "Encaminhado ao barracão", disposed: "Baixado (legado)", lost: "Perdido",
};

const ASSET_STATUS_COLORS: Record<string, string> = {
  active: "badge-success", maintenance: "badge-warning",
  inactive: "badge-neutral", disposal_pending: "badge-warning", disposal_authorized: "badge-warning",
  sent_to_warehouse: "badge-danger", disposed: "badge-danger", lost: "badge-danger",
};

function getTypeIcon(type: string) {
  switch (type) {
    case "desktop": return Monitor;
    case "notebook": return Laptop;
    case "server": return Server;
    case "printer": return Printer;
    case "switch": case "router": case "access_point": return Wifi;
    case "storage": return HardDrive;
    case "phone": return Phone;
    default: return HelpCircle;
  }
}

function suggestedAssetType(productName: string): string {
  const name = productName.toLocaleLowerCase("pt-BR");
  if (name.includes("notebook") || name.includes("laptop")) return "notebook";
  if (name.includes("monitor")) return "monitor";
  if (name.includes("servidor")) return "server";
  if (name.includes("nobreak") || name.includes("ups")) return "ups";
  if (name.includes("switch")) return "switch";
  if (name.includes("roteador") || name.includes("router")) return "router";
  if (name.includes("access point")) return "access_point";
  if (name.includes("computador") || name.includes("desktop") || name.includes("microcomputador")) return "desktop";
  return "other";
}

/**
 * Estado vazio EXPLICATIVO de uma categoria de equipamento.
 *
 * Separa com clareza as duas dimensões que não se misturam:
 *   - EQUIPAMENTO (assets) — nenhum cadastro nesta categoria;
 *   - PRODUTO (stock)      — pode existir material relacionado, que NÃO é
 *                            equipamento e por isso não é listado aqui como
 *                            equipamento.
 */
/**
 * Bloco "Produtos relacionados no estoque" — PONTE entre as duas estruturas.
 *
 * Não cria asset, não move saldo, não duplica estoque: apenas lista os
 * produtos REAIS relacionados e oferece o atalho "Ver estoque".
 * Renderizado no estado vazio da categoria E abaixo da lista quando a
 * categoria já tem equipamentos.
 */
function RelatedStockSection({
  category,
  relatedStock,
}: {
  category: EquipmentCategory;
  relatedStock: RelatedStockProduct[] | undefined;
}) {
  const navigate = useNavigate();
  if (!relatedStock || relatedStock.length === 0) return null;
  return (
    <div className="rounded-lg border border-dashed p-4">
      <div className="flex items-start gap-2">
        <Warehouse className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{relatedStockTitle(category.label)}</p>
          <p className="text-xs text-muted-foreground">{RELATED_STOCK_HINT}</p>

          <ul className="mt-3 divide-y">
            {relatedStock.map((p) => (
              <li key={p.productId} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate text-sm">{p.productName}</span>
                <span className="shrink-0 tabular-nums text-sm text-muted-foreground">
                  {p.availableQuantity} {p.unitOfMeasure}
                </span>
              </li>
            ))}
          </ul>

          <Button
            variant="outline"
            size="sm"
            className="mt-3 gap-1.5"
            onClick={() => navigate(stockHrefForEquipmentCategory(category))}
          >
            <Warehouse className="size-3.5" />
            {RELATED_STOCK_ACTION}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Estado vazio EXPLICATIVO de uma categoria de equipamento.
 *
 * A categoria selecionada PERMANECE na tela: não há redirecionamento para
 * "Todos os equipamentos" nem preenchimento do grid com produtos de estoque.
 */
function EmptyCategoryCard({
  category,
  relatedStock,
}: {
  category: EquipmentCategory | null;
  relatedStock: RelatedStockProduct[] | undefined;
}) {
  return (
    <Card className="border-border/50">
      <CardContent className="py-10">
        <div className="empty-state">
          <Monitor className="empty-state-icon" />
          <p className="empty-state-title">
            {category ? EMPTY_CATEGORY_TITLE : NO_ASSETS_TITLE}
          </p>
          <p className="empty-state-desc">
            {category ? emptyCategoryDescription(category) : NO_ASSETS_DESCRIPTION}
          </p>
        </div>

        {category && (
          <div className="mt-6">
            <RelatedStockSection category={category} relatedStock={relatedStock} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AssetsSkeleton() {
  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        <div>
          <Skeleton className="h-8 w-32 mb-2" />
          <Skeleton className="h-4 w-48" />
        </div>
        <Skeleton className="h-10 max-w-md" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-32 rounded-lg" />
          ))}
        </div>
      </div>
    </AppShell>
  );
}

export default function AssetsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // A categoria vive NA URL: cada uma tem o próprio recorte e permanece na tela
  // mesmo quando não existe nenhum asset cadastrado.
  const category = resolveEquipmentCategory(searchParams);
  const [tab, setTab] = useState("list");
  const [assetTypeByEntryItem, setAssetTypeByEntryItem] = useState<Record<string, string>>({});
  const [batchingEntryItemId, setBatchingEntryItemId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [filters, setFilters] = useState({ status: "", assetType: "", search: "" });
  const [form, setForm] = useState({
    patrimonyNumber: "", serialNumber: "", assetType: "desktop",
    manufacturer: "", model: "", hostname: "", macAddress: "",
    organizationId: "", responsibleUserId: "", observation: "",
  });

  const { user } = useAuth();
  const canManageEquipment = roleHasPermission(user?.role as AppRole | undefined, "equipment.manage");
  const canAssignPatrimony = roleHasPermission(user?.role as AppRole | undefined, "patrimony.assign");
  const pendingEntryUnits = useQuery(api.assets.listUnlinkedEntryUnits, {}) as any[] | undefined;
  const createFromEntryUnitsBatch = useMutation(api.assets.createFromEntryUnitsBatch);

  const assets = useQuery(api.assets.list, {
    status: filters.status || undefined,
    assetType: filters.assetType || undefined,
    search: filters.search || undefined,
  });
  const organizations = useQuery(api.organizations.list);
  const createAsset = useMutation(api.assets.create);
  const navigate = useNavigate();

  // Produtos de estoque relacionados à categoria — somente leitura e somente
  // quando HÁ categoria selecionada (evita carregar dados sem uso).
  const relatedStock = useQuery(
    api.assets.relatedStockByCategory,
    category ? { category: category.slug } : "skip"
  ) as RelatedStockProduct[] | undefined;

  /**
   * Seleciona uma categoria SEM descartar a outras parâmetros da URL e sem
   * limpar a categoria atual quando a mesma opção é escolhida de novo — é o
   * que mantinha a tela "caindo" para Todos.
   */
  const selectCategory = (slug: string | null) => {
    const next = new URLSearchParams(searchParams);
    const href = equipmentCategoryHref(slug, next);
    setSearchParams(new URLSearchParams(href.split("?")[1] ?? ""));
    // Filtro de tipo incompatível com a nova categoria é zerado: sem isso a
    // lista pareceria vazia por um filtro herdado de outra categoria.
    if (slug) {
      const types = EQUIPMENT_CATEGORIES.find((c) => c.slug === slug)?.types ?? [];
      if (filters.assetType && !types.includes(filters.assetType)) {
        setFilters((f) => ({ ...f, assetType: "" }));
      }
    }
  };

  if (assets === undefined) return <AssetsSkeleton />;

  const pendingEntryGroups = (pendingEntryUnits ?? []).reduce((groups: any[], unit: any) => {
    const key = String(unit.entryItemId ?? unit._id);
    let group = groups.find((candidate) => candidate.key === key);
    if (!group) {
      group = {
        key,
        entryItemId: unit.entryItemId,
        entryId: unit.entryId,
        entryNumber: unit.entryNumber,
        invoiceNumber: unit.invoiceNumber,
        invoiceDate: unit.invoiceDate,
        supplierName: unit.supplierName,
        productName: unit.productName,
        manufacturer: unit.manufacturer || unit.productManufacturer,
        model: unit.model || unit.productModel,
        locationName: unit.locationName,
        units: [],
      };
      groups.push(group);
    }
    group.units.push(unit);
    return groups;
  }, []);

  // A categoria de equipamento (Impressoras/Computadores/Redes/Telefonia) é
  // apenas um recorte da lista — nenhuma regra de fornecedor ou de destino de
  // estoque é derivada dela.
  const byCategory = category
    ? (assets ?? []).filter((a) => matchesEquipmentCategory(a.assetType, category))
    : (assets ?? []);

  const searchTokens = filters.search.toLocaleLowerCase("pt-BR").split(/\s+/).filter(Boolean);
  const filteredAssets = byCategory.filter((a) => {
    if (searchTokens.length === 0) return true;
    const searchable = [
      a.patrimonyNumber, a.serialNumber, a.manufacturer, a.model, a.hostname,
      a.sourceEntry?.invoiceNumber, a.sourceEntry?.entryNumber, a.sourceEntry?.supplierName,
      a.sourceEntry?.invoiceDate, a.sourceEntry?.invoiceMonth,
    ].filter(Boolean).join(" ").toLocaleLowerCase("pt-BR");
    return searchTokens.every((token) => searchable.includes(token));
  });

  const handleRegisterEntryItemBatch = async (group: any) => {
    const groupId = String(group.entryItemId ?? group.key);
    setBatchingEntryItemId(groupId);
    try {
      const assetType = (assetTypeByEntryItem[groupId] ?? suggestedAssetType(group.productName)) as any;
      const result = await createFromEntryUnitsBatch({
        units: group.units.map((unit: any) => ({ entryItemUnitId: unit._id, assetType })),
      });
      toast.success(`${result.processed} equipamento(s) cadastrado(s)/associado(s). O saldo de estoque não foi alterado.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível concluir o cadastro em lote.");
    } finally {
      setBatchingEntryItemId(null);
    }
  };

  const orgsList = organizations?.orgs ?? [];

  const handleCreate = async () => {
    if (!form.assetType) { toast.error("Selecione o tipo de equipamento"); return; }
    try {
      await createAsset({
        assetType: form.assetType as any,
        patrimonyNumber: form.patrimonyNumber || undefined,
        serialNumber: form.serialNumber || undefined,
        manufacturer: form.manufacturer || undefined,
        model: form.model || undefined,
        hostname: form.hostname || undefined,
        macAddress: form.macAddress || undefined,
        organizationId: form.organizationId as any || undefined,
        responsibleUserId: form.responsibleUserId as any || undefined,
        observation: form.observation || undefined,
      });
      toast.success("Equipamento cadastrado com sucesso");
      setShowNew(false);
      setForm({ patrimonyNumber: "", serialNumber: "", assetType: "desktop", manufacturer: "", model: "", hostname: "", macAddress: "", organizationId: "", responsibleUserId: "", observation: "" });
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao cadastrar equipamento");
    }
  };

  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              {category ? category.label : ALL_EQUIPMENTS_TITLE}
            </h1>
            <p className="text-sm text-muted-foreground">
              {category ? `${category.description} — ` : "Controle patrimonial e manutenção — "}
              {filteredAssets.length} equipamento(s)
            </p>
          </div>
          {canManageEquipment && (
            <Button onClick={() => setShowNew(true)} className="gap-2">
              <Plus className="h-4 w-4" /> Novo Equipamento
            </Button>
          )}
        </div>

        {pendingEntryGroups.length > 0 && (
          <Card className="border-border/50">
            <CardContent className="p-4 space-y-3">
              <div>
                <h2 className="font-semibold text-sm">Recebimentos de equipamentos pendentes</h2>
                <p className="text-xs text-muted-foreground">
                  Agrupados por item da nota fiscal. Escolha o tipo uma vez e cadastre/associe todas as unidades do mesmo produto em uma única operação.
                </p>
              </div>
              <div className="space-y-3">
                {pendingEntryGroups.map((group: any) => {
                  const groupId = String(group.entryItemId ?? group.key);
                  const selectedType = assetTypeByEntryItem[groupId] ?? suggestedAssetType(group.productName);
                  return (
                    <div key={group.key} className="rounded-lg border p-3 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-sm">{group.productName}</p>
                          <p className="text-xs text-muted-foreground">
                            Entrada {group.entryNumber}
                            {group.invoiceNumber ? ` · NF ${group.invoiceNumber}` : ""}
                            {group.invoiceDate ? ` · ${group.invoiceDate}` : ""}
                            {group.supplierName ? ` · ${group.supplierName}` : ""}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {[group.manufacturer, group.model, group.locationName].filter(Boolean).join(" · ") || "Dados complementares pendentes"}
                          </p>
                        </div>
                        <Badge variant="outline">{group.units.length} unidade(s)</Badge>
                      </div>
                      <details className="text-xs">
                        <summary className="cursor-pointer text-muted-foreground">Conferir identificadores das unidades</summary>
                        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1">
                          {group.units.map((unit: any, index: number) => (
                            <div key={unit._id} className="rounded bg-muted/40 px-2 py-1">
                              <span className="font-medium">Unidade {index + 1}:</span>{" "}
                              {unit.serialNumber ? `Série ${unit.serialNumber}` : "Série pendente"}
                              {unit.patrimonyNumber ? ` · Patrimônio ${unit.patrimonyNumber}` : ""}
                            </div>
                          ))}
                        </div>
                      </details>
                      {canManageEquipment && (
                        <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                          <div className="w-full sm:max-w-xs">
                            <Label className="text-xs">Tipo de equipamento para este item</Label>
                            <select
                              className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-xs"
                              value={selectedType}
                              onChange={(event) => setAssetTypeByEntryItem((current) => ({ ...current, [groupId]: event.target.value }))}
                              aria-label={`Tipo de equipamento para ${group.productName}`}
                            >
                              {Object.entries(ASSET_TYPE_LABELS).map(([key, label]) => (
                                <option key={key} value={key}>{label}</option>
                              ))}
                            </select>
                          </div>
                          <Button size="sm" onClick={() => void handleRegisterEntryItemBatch(group)} disabled={batchingEntryItemId === groupId}>
                            {batchingEntryItemId === groupId ? "Cadastrando..." : `Cadastrar / associar ${group.units.length} equipamento(s)`}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Categorias de equipamento — recorte da mesma lista, sem duplicar telas.
            Cada categoria tem o próprio estado na URL (?categoria=<slug>). */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => selectCategory(null)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
              !category
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            {ALL_EQUIPMENTS_TITLE}
          </button>
          {EQUIPMENT_CATEGORIES.map((c) => (
            <button
              key={c.slug}
              type="button"
              onClick={() => selectCategory(c.slug)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                category?.slug === c.slug
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <SearchInput
              placeholder="Buscar por patrimônio, série, marca, NF, fornecedor ou mês da compra..."
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            />
          </div>
          <select
            className="border rounded-md p-2 text-sm bg-background"
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="">Todos os status</option>
            {Object.entries(ASSET_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <select
            className="border rounded-md p-2 text-sm bg-background"
            value={filters.assetType}
            onChange={(e) => setFilters({ ...filters, assetType: e.target.value })}
          >
            <option value="">Todos os tipos</option>
            {Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>

        {/* Empty State */}
        {filteredAssets.length === 0 ? (
          // Filtros ativos ≠ categoria vazia: aqui a busca é que não encontrou
          // nada, então não se fala em "nenhum equipamento cadastrado".
          filters.search || filters.status || filters.assetType ? (
            <Card className="border-border/50">
              <CardContent className="py-16">
                <div className="empty-state">
                  <Monitor className="empty-state-icon" />
                  <p className="empty-state-title">Nenhum equipamento encontrado</p>
                  <p className="empty-state-desc">
                    {filters.search
                      ? `Nenhum resultado para "${filters.search}"${category ? ` em ${category.label}` : ""}. Tente outro termo ou limpe a busca.`
                      : category
                        ? `Nenhum equipamento em ${category.label} com os filtros atuais.`
                        : "Tente alterar os filtros aplicados."}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <EmptyCategoryCard category={category} relatedStock={category ? relatedStock : undefined} />
          )
        ) : (
          <>
            {/* Desktop Table */}
            <Card className="border-border/50 hidden sm:block">
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">Tipo</TableHead>
                        <TableHead className="text-xs">Equipamento</TableHead>
                        <TableHead className="text-xs">Patrimônio / Série</TableHead>
                        <TableHead className="text-xs">Compra / NF</TableHead>
                        <TableHead className="text-xs">Usuário</TableHead>
                        <TableHead className="text-xs">Secretaria</TableHead>
                        <TableHead className="text-xs">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredAssets.map((a) => {
                        const TypeIcon = getTypeIcon(a.assetType);
                        return (
                          <TableRow
                            key={a._id}
                            className="cursor-pointer hover:bg-muted/30"
                            onClick={() => navigate(`/assets/${a._id}`)}
                          >
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <TypeIcon className="h-4 w-4 text-muted-foreground" />
                                <span className="text-xs">{ASSET_TYPE_LABELS[a.assetType] ?? a.assetType}</span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <p className="font-medium text-sm">{a.manufacturer} {a.model}</p>
                              <p className="text-[10px] text-muted-foreground">{a.hostname ?? "—"}</p>
                            </TableCell>
                            <TableCell className="text-xs">
                              {a.patrimonyNumber ?? "—"} / {a.serialNumber ?? "—"}
                            </TableCell>
                            <TableCell className="text-xs">
                              {a.sourceEntry?.invoiceNumber ? `NF ${a.sourceEntry.invoiceNumber}` : a.sourceEntry?.entryNumber ?? "—"}
                              <p className="text-[10px] text-muted-foreground">{a.sourceEntry?.supplierName ?? ""}</p>
                            </TableCell>
                            <TableCell className="text-xs">{a.responsible?.name ?? "—"}</TableCell>
                            <TableCell className="text-xs">{a.organization?.name ?? "—"}</TableCell>
                            <TableCell>
                              <Badge className={`text-[10px] ${ASSET_STATUS_COLORS[a.status] ?? "badge-neutral"}`}>
                                {ASSET_STATUS_LABELS[a.status] ?? a.status}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            {/* Mobile Cards */}
            <div className="sm:hidden space-y-3">
              {filteredAssets.map((a) => {
                const TypeIcon = getTypeIcon(a.assetType);
                return (
                  <Card
                    key={a._id}
                    className="border-border/50 card-hover cursor-pointer"
                    onClick={() => navigate(`/assets/${a._id}`)}
                  >
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <TypeIcon className="h-4 w-4 text-muted-foreground" />
                          <p className="font-medium text-sm">{a.manufacturer} {a.model}</p>
                        </div>
                        <Badge className={`text-[10px] ${ASSET_STATUS_COLORS[a.status] ?? "badge-neutral"}`}>
                          {ASSET_STATUS_LABELS[a.status] ?? a.status}
                        </Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                        <span>Patrimônio: {a.patrimonyNumber ?? "—"}</span>
                        <span>Série: {a.serialNumber ?? "—"}</span>
                        <span>Usuário: {a.responsible?.name ?? "—"}</span>
                        <span>Local: {a.organization?.name ?? "—"}</span>
                        <span>NF: {a.sourceEntry?.invoiceNumber ?? "—"}</span>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            {/* Ponte para o estoque: os produtos relacionados NUNCA entram no
                grid de equipamentos, nem quando a categoria já tem assets. */}
            {category && <RelatedStockSection category={category} relatedStock={relatedStock} />}
          </>
        )}

        {/* New Asset Dialog */}
        <Dialog open={showNew} onOpenChange={setShowNew}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Novo Equipamento</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label>Tipo de Equipamento *</Label>
                <select className="w-full border rounded-md p-2 text-sm" value={form.assetType} onChange={(e) => setForm({ ...form, assetType: e.target.value })}>
                  {Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {canAssignPatrimony && <div>
                  <Label>Nº Patrimônio</Label>
                  <Input value={form.patrimonyNumber} onChange={(e) => setForm({ ...form, patrimonyNumber: e.target.value })} />
                </div>}
                <div>
                  <Label>Nº Série</Label>
                  <Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Fabricante</Label>
                  <Input value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} />
                </div>
                <div>
                  <Label>Modelo</Label>
                  <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Hostname</Label>
                  <Input value={form.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} />
                </div>
                <div>
                  <Label>MAC</Label>
                  <Input value={form.macAddress} onChange={(e) => setForm({ ...form, macAddress: e.target.value })} />
                </div>
              </div>
              <div>
                <Label>Secretaria</Label>
                <select className="w-full border rounded-md p-2 text-sm" value={form.organizationId} onChange={(e) => setForm({ ...form, organizationId: e.target.value })}>
                  <option value="">Selecione...</option>
                  {orgsList.map((o) => <option key={o._id} value={o._id}>{o.name}</option>)}
                </select>
              </div>
              <div>
                <Label>Observação</Label>
                <Textarea value={form.observation} onChange={(e) => setForm({ ...form, observation: e.target.value })} rows={2} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowNew(false)}>Cancelar</Button>
              <Button onClick={handleCreate}>Cadastrar</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
