import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  CircleDollarSign,
  Download,
  FileSpreadsheet,
  Package,
  Printer,
  Share2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import * as XLSX from "xlsx";
import { toast } from "sonner";

type Period = "15d" | "30d" | "90d" | "6m" | "12m";
type Dimension = "secretaria" | "departamento" | "unidade" | "produto" | "categoria";
type Payload = NonNullable<ReturnType<typeof useConsumptionQuery>>;
type HierarchyRow = Payload["current"]["hierarchy"][number];

function useConsumptionQuery() {
  return useQuery(api.stockIntelligence.consumptionByOrganization, { period: "12m" });
}

function organizationSourceLabel(source: "request" | "movement" | "unlinked" | undefined): string {
  if (source === "request") return "Solicitação formal";
  if (source === "movement") return "Movimentação";
  return "Sem vínculo registrado";
}

function currency(value: number | null): string {
  return value === null
    ? "Custo não informado"
    : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function number(value: number): string {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value);
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCSV(filename: string, rows: unknown[][]) {
  const csv = rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function filterKey(value: string | null): string {
  return value ?? "__none__";
}

function groupDetails(rows: HierarchyRow[], dimension: Dimension) {
  type Group = {
    key: string;
    label: string;
    quantity: number;
    exits: number;
    cost: number | null;
    costKnown: boolean;
  };
  const groups = new Map<string, Group>();
  for (const row of rows) {
    let key = "";
    let label = "";
    if (dimension === "secretaria") {
      key = filterKey(row.secretariaId) + "|" + row.secretariaName;
      label = row.secretariaName ?? "Sem vínculo organizacional";
    } else if (dimension === "departamento") {
      key = filterKey(row.departamentoId) + "|" + row.departamentoName;
      label = row.departamentoName ?? "Sem departamento vinculado";
    } else if (dimension === "unidade") {
      key = filterKey(row.unidadeId) + "|" + row.unidadeName;
      label = row.unidadeName ?? "Sem unidade vinculada";
    } else if (dimension === "produto") {
      key = row.productId;
      label = row.productName;
    } else {
      key = filterKey(row.categoryName);
      label = row.categoryName ?? "Sem categoria";
    }
    const group = groups.get(key) ?? {
      key,
      label,
      quantity: 0,
      exits: 0,
      cost: 0,
      costKnown: true,
    };
    group.quantity += row.quantity;
    group.exits += row.exitCount;
    if (row.cost === null) group.costKnown = false;
    else group.cost = (group.cost ?? 0) + row.cost;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, cost: group.costKnown ? group.cost : null }))
    .sort((a, b) => (dimension === "produto" ? b.quantity - a.quantity : b.exits - a.exits) || a.label.localeCompare(b.label, "pt-BR"));
}

function optionsFor(rows: HierarchyRow[], field: "secretaria" | "departamento" | "unidade" | "produto") {
  const map = new Map<string, string>();
  for (const row of rows) {
    const id = field === "secretaria" ? row.secretariaId
      : field === "departamento" ? row.departamentoId
      : field === "unidade" ? row.unidadeId
      : row.productId;
    const label = field === "secretaria" ? row.secretariaName
      : field === "departamento" ? row.departamentoName
      : field === "unidade" ? row.unidadeName
      : row.productName;
    map.set(filterKey(id), label);
  }
  return [...map.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}

function matchesFilters(
  row: HierarchyRow,
  filters: { secretaria: string; departamento: string; unidade: string; produto: string },
) {
  return (filters.secretaria === "all" || filterKey(row.secretariaId) === filters.secretaria) &&
    (filters.departamento === "all" || filterKey(row.departamentoId) === filters.departamento) &&
    (filters.unidade === "all" || filterKey(row.unidadeId) === filters.unidade) &&
    (filters.produto === "all" || filterKey(row.productId) === filters.produto);
}

function summarize(rows: HierarchyRow[]) {
  return {
    products: new Set(rows.map((row) => row.productId)).size,
    exits: rows.reduce((sum, row) => sum + row.exitCount, 0),
    cost: rows.length > 0 && rows.every((row) => row.cost !== null)
      ? rows.reduce((sum, row) => sum + (row.cost ?? 0), 0)
      : null,
    unknownCosts: rows.filter((row) => row.cost === null).length,
  };
}

function percentChange(current: number, previous: number): string {
  if (previous === 0) return current > 0 ? "Novo no período" : "Sem base comparativa";
  const delta = ((current - previous) / previous) * 100;
  const formatted = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(Math.abs(delta));
  return delta > 0 ? `+${formatted}%` : delta < 0 ? `-${formatted}%` : "0%";
}

export function ConsumptionManagement() {
  const [period, setPeriod] = useState<Period>("12m");
  const data = useQuery(api.stockIntelligence.consumptionByOrganization, { period });
  const [dimension, setDimension] = useState<Dimension>("secretaria");
  const [secretaria, setSecretaria] = useState("all");
  const [departamento, setDepartamento] = useState("all");
  const [unidade, setUnidade] = useState("all");
  const [produto, setProduto] = useState("all");

  const allRows = useMemo(
    () => data ? [...data.current.hierarchy, ...data.previous.hierarchy] : [],
    [data],
  );
  const secretariaOptions = useMemo(() => optionsFor(allRows, "secretaria"), [allRows]);
  const departmentSource = useMemo(
    () => allRows.filter((row) => secretaria === "all" || filterKey(row.secretariaId) === secretaria),
    [allRows, secretaria],
  );
  const departamentoOptions = useMemo(() => optionsFor(departmentSource, "departamento"), [departmentSource]);
  const unitSource = useMemo(
    () => departmentSource.filter((row) => departamento === "all" || filterKey(row.departamentoId) === departamento),
    [departmentSource, departamento],
  );
  const unidadeOptions = useMemo(() => optionsFor(unitSource, "unidade"), [unitSource]);
  const productSource = useMemo(
    () => unitSource.filter((row) => unidade === "all" || filterKey(row.unidadeId) === unidade),
    [unitSource, unidade],
  );
  const productOptions = useMemo(() => optionsFor(productSource, "produto"), [productSource]);

  const currentRows = useMemo(
    () => (data?.current.hierarchy ?? []).filter((row) => matchesFilters(row, { secretaria, departamento, unidade, produto })),
    [data, secretaria, departamento, unidade, produto],
  );
  const previousRows = useMemo(
    () => (data?.previous.hierarchy ?? []).filter((row) => matchesFilters(row, { secretaria, departamento, unidade, produto })),
    [data, secretaria, departamento, unidade, produto],
  );
  const currentSummary = useMemo(() => summarize(currentRows), [currentRows]);
  const previousSummary = useMemo(() => summarize(previousRows), [previousRows]);
  const secretariasAtendidas = useMemo(
    () => new Set(currentRows.flatMap((row) => row.secretariaId ? [String(row.secretariaId)] : [])).size,
    [currentRows],
  );
  const saidasSemSecretaria = useMemo(
    () => currentRows.reduce((sum, row) => sum + (row.secretariaId ? 0 : row.exitCount), 0),
    [currentRows],
  );
  const organizationSourceCounts = useMemo(
    () => currentRows.reduce(
      (counts, row) => {
        const source = row.organizationSource ?? (row.secretariaId || row.departamentoId || row.unidadeId ? "movement" : "unlinked");
        counts[source] += row.exitCount;
        return counts;
      },
      { request: 0, movement: 0, unlinked: 0 },
    ),
    [currentRows],
  );

  const currentGroups = useMemo(() => groupDetails(currentRows, dimension), [currentRows, dimension]);
  const previousGroups = useMemo(() => groupDetails(previousRows, dimension), [previousRows, dimension]);
  const comparisonRows = useMemo(() => {
    const previousByKey = new Map(previousGroups.map((row) => [row.key, row]));
    const currentByKey = new Map(currentGroups.map((row) => [row.key, row]));
    const keys = new Set([...currentByKey.keys(), ...previousByKey.keys()]);
    return [...keys].map((key) => {
      const current = currentByKey.get(key);
      const previous = previousByKey.get(key);
      return {
        key,
        label: current?.label ?? previous?.label ?? "—",
        quantity: current?.quantity ?? 0,
        exits: current?.exits ?? 0,
        cost: current?.cost ?? null,
        previousQuantity: previous?.quantity ?? 0,
        previousExits: previous?.exits ?? 0,
        change: percentChange(
          dimension === "produto"
            ? current?.quantity ?? 0
            : current?.exits ?? 0,
          dimension === "produto"
            ? previous?.quantity ?? 0
            : previous?.exits ?? 0,
        ),
        currentCost: current?.cost ?? null,
        previousCost: previous?.cost ?? null,
        costChange: current?.cost == null || previous?.cost == null
          ? "Não comparável"
          : percentChange(current.cost, previous.cost),
      };
    }).sort((a, b) => (dimension === "produto" ? b.quantity - a.quantity : b.exits - a.exits) || a.label.localeCompare(b.label, "pt-BR"));
  }, [currentGroups, previousGroups]);

  // O ranking compara frequência de saídas, nunca soma unidades de medida diferentes.
  const rankingData = useMemo(
    () => [...currentGroups]
      .sort((a, b) => b.exits - a.exits || a.label.localeCompare(b.label, "pt-BR"))
      .slice(0, 7)
      .map((group) => ({
        label: group.label || "Sem identificação",
        exits: group.exits,
        filterValue: dimension === "produto" ? group.key : group.key.split("|", 1)[0],
      })),
    [currentGroups, dimension],
  );

  function handleRankingClick(entry: any) {
    if (dimension === "categoria") return;
    const value = entry?.payload?.filterValue;
    if (typeof value !== "string" || !value) return;
    if (dimension === "secretaria") {
      setSecretaria(value);
      setDepartamento("all");
      setUnidade("all");
      setProduto("all");
    } else if (dimension === "departamento") {
      setDepartamento(value);
      setUnidade("all");
      setProduto("all");
    } else if (dimension === "unidade") {
      setUnidade(value);
      setProduto("all");
    } else if (dimension === "produto") {
      setProduto(value);
    }
  }

  const periodLabel = data?.periodLabel ?? "Período selecionado";
  const generatedAt = data?.generatedAt ? new Date(data.generatedAt).toLocaleString("pt-BR") : "";

  function exportRows() {
    return currentRows.map((row) => [
      row.secretariaName,
      row.departamentoName,
      row.unidadeName,
      row.productName,
      row.categoryName,
      row.unitOfMeasure,
      organizationSourceLabel(row.organizationSource),
      row.reason,
      row.quantity,
      row.exitCount,
      row.cost ?? "Custo não informado",
    ]);
  }

  function exportExcel() {
    if (!data || currentRows.length === 0) {
      toast.error("Não há dados para exportar com os filtros atuais.");
      return;
    }
    const summarySheet = XLSX.utils.aoa_to_sheet([
      ["RELATÓRIO GERENCIAL DE CONSUMO — SIGESGD CAPIVARI"],
      ["Período", periodLabel],
      ["Gerado em", generatedAt],
      ["Secretaria", secretariaOptions.find((item) => item.value === secretaria)?.label ?? "Todas"],
      ["Departamento", departamentoOptions.find((item) => item.value === departamento)?.label ?? "Todos"],
      ["Unidade", unidadeOptions.find((item) => item.value === unidade)?.label ?? "Todas"],
      ["Produto", productOptions.find((item) => item.value === produto)?.label ?? "Todos"],
      [],
      ["Indicador", "Período atual", "Período anterior"],
      ["Produtos distintos com saída", currentSummary.products, previousSummary.products],
      ["Saídas registradas", currentSummary.exits, previousSummary.exits],
      ["Custo identificado", currentSummary.cost ?? "Custo não informado", previousSummary.cost ?? "Custo não informado"],
      ["Combinações sem custo", currentSummary.unknownCosts, previousSummary.unknownCosts],
      [],
      ["Nota", data.current.note],
    ]);
    const detailSheet = XLSX.utils.aoa_to_sheet([
      ["Secretaria", "Departamento", "Unidade", "Produto", "Categoria", "Unidade de medida", "Origem do vínculo", "Motivo/observação registrada", "Quantidade", "Saídas", "Custo"],
      ...exportRows(),
    ]);
    const workbook = XLSX.utils.book_new();
    const comparisonSheet = XLSX.utils.aoa_to_sheet([
      ["Grupo", dimension === "produto" ? "Quantidade atual" : "Saídas atuais", dimension === "produto" ? "Quantidade anterior" : "Saídas anteriores", dimension === "produto" ? "Variação da quantidade" : "Variação das saídas", "Custo atual", "Custo anterior", "Variação do custo"],
      ...comparisonRows.map((row) => [row.label, dimension === "produto" ? row.quantity : row.exits, dimension === "produto" ? row.previousQuantity : row.previousExits, row.change, row.currentCost ?? "Custo não informado", row.previousCost ?? "Custo não informado", row.costChange]),
    ]);
    XLSX.utils.book_append_sheet(workbook, summarySheet, "Resumo executivo");
    XLSX.utils.book_append_sheet(workbook, comparisonSheet, "Comparativo");
    XLSX.utils.book_append_sheet(workbook, detailSheet, "Detalhamento");
    XLSX.writeFile(workbook, "relatorio-gerencial-consumo-sigesgd.xlsx");
    toast.success("Planilha Excel exportada.");
  }

  function exportCsv() {
    if (currentRows.length === 0) {
      toast.error("Não há dados para exportar com os filtros atuais.");
      return;
    }
    downloadCSV("detalhamento-gerencial-consumo.csv", [
      ["Secretaria", "Departamento", "Unidade", "Produto", "Categoria", "Unidade de medida", "Origem do vínculo", "Justificativa registrada", "Quantidade", "Saídas", "Custo"],
      ...exportRows(),
    ]);
    toast.success("CSV exportado.");
  }

  async function shareSummary() {
    const summary = [
      "RELATÓRIO GERENCIAL DE CONSUMO — SIGESGD CAPIVARI",
      `Período: ${periodLabel}`,
      `Gerado em: ${generatedAt}`,
      `Produtos distintos com saída: ${number(currentSummary.products)}`,
      `Saídas registradas: ${number(currentSummary.exits)}`,
      `Custo identificado no período atual: ${currency(currentSummary.cost)}`,
      `Custo identificado no período anterior: ${currency(previousSummary.cost)}`,
      `Produtos distintos com saída: ${number(currentSummary.products)} (período anterior: ${number(previousSummary.products)})`,
      `Variação na frequência de saídas: ${percentChange(currentSummary.exits, previousSummary.exits)}`,
      "A frequência de saídas permite comparar órgãos sem misturar unidades de medida. Quantidades devem ser analisadas por produto/categoria. Os custos só aparecem quando há informação confiável para todas as movimentações do agrupamento.",
    ].join("\n");
    try {
      if (navigator.share) {
        await navigator.share({ title: "Relatório gerencial de consumo — SIGESGD", text: summary });
      } else {
        await navigator.clipboard.writeText(summary);
        toast.success("Resumo copiado. Anexe a planilha ou o PDF ao encaminhar.");
      }
    } catch (error) {
      if (error instanceof Error && error.name !== "AbortError") {
        toast.error("Não foi possível compartilhar. Use a opção Copiar pelo navegador.");
      }
    }
  }

  return (
    <div className="space-y-5" id="consumption-management-report">
      {data ? (
        <section className="print-executive-summary hidden space-y-5">
          <header className="border-b-2 border-primary pb-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Prefeitura Municipal de Capivari</p>
            <p className="text-xs font-medium text-muted-foreground">Secretaria de Gestão e Governo Digital · SIGESGD</p>
            <h1 className="mt-3 text-2xl font-bold">Relatório Executivo de Consumo</h1>
            <p className="mt-1 text-sm text-muted-foreground">{periodLabel} · Comparação com a janela imediatamente anterior</p>
            <p className="mt-1 text-xs text-muted-foreground">Gerado em {generatedAt}</p>
          </header>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Secretarias atendidas</p>
              <p className="mt-1 text-2xl font-bold">{number(secretariasAtendidas)}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Produtos distintos</p>
              <p className="mt-1 text-2xl font-bold">{number(currentSummary.products)}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Saídas registradas</p>
              <p className="mt-1 text-2xl font-bold">{number(currentSummary.exits)}</p>
              <p className="text-xs text-muted-foreground">Período anterior: {number(previousSummary.exits)}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Custo identificado</p>
              <p className="mt-1 text-lg font-bold">{currency(currentSummary.cost)}</p>
              <p className="text-xs text-muted-foreground">Anterior: {currency(previousSummary.cost)}</p>
            </div>
          </div>

          <section>
            <h2 className="text-base font-semibold">Concentração das saídas</h2>
            <p className="mb-2 text-xs text-muted-foreground">Por {dimension === "produto" ? "produto" : dimension === "categoria" ? "categoria" : dimension}. Comparação por frequência, sem somar unidades de medida diferentes.</p>
            <table className="w-full border-collapse text-xs">
              <thead><tr className="border-b text-left"><th className="py-2">Grupo</th><th className="py-2 text-right">Saídas</th></tr></thead>
              <tbody>
                {rankingData.slice(0, 5).map((row) => (
                  <tr key={row.label} className="border-b">
                    <td className="py-2">{row.label}</td>
                    <td className="py-2 text-right tabular-nums">{number(row.exits)}</td>
                  </tr>
                ))}
                {rankingData.length === 0 ? <tr><td colSpan={2} className="py-3">Sem saídas reais no período.</td></tr> : null}
              </tbody>
            </table>
          </section>

          <section className="rounded-lg border p-3">
            <h2 className="text-sm font-semibold">Qualidade e limites dos dados</h2>
            <p className="mt-1 text-xs">Saídas sem Secretaria vinculada: {number(saidasSemSecretaria)}.</p>
            <p className="mt-1 text-xs">Origem dos vínculos: {number(organizationSourceCounts.request)} por solicitação formal, {number(organizationSourceCounts.movement)} pela movimentação e {number(organizationSourceCounts.unlinked)} sem vínculo registrado.</p>
            <p className="mt-1 text-xs">Combinações sem custo confiável: {number(currentSummary.unknownCosts)}. Valores não informados não são tratados como zero nem estimados.</p>
            <p className="mt-2 text-xs text-muted-foreground">{data.current.note}</p>
          </section>

          <footer className="border-t pt-3 text-[10px] text-muted-foreground">
            Relatório baseado exclusivamente em saídas reais, não canceladas e não vinculadas a devoluções. Documento gerado pelo SIGESGD Capivari.
          </footer>
        </section>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <Badge variant="secondary" className="w-fit">Painel gerencial</Badge>
          <h2 className="text-xl font-semibold tracking-tight">Panorama do consumo</h2>
          <p className="text-sm text-muted-foreground">
            Uma leitura rápida das saídas, dos órgãos atendidos e dos custos identificados.
          </p>
        </div>
        {data?.generatedAt ? (
          <p className="text-xs text-muted-foreground">
            Atualizado em {new Date(data.generatedAt).toLocaleString("pt-BR")}
          </p>
        ) : null}
      </div>

      <Card className="border-border/50 print:hidden">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col gap-1">
            <p className="font-semibold text-sm">Filtros do relatório</p>
            <p className="text-xs text-muted-foreground">Altere o período e refine a análise por estrutura administrativa ou produto.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Período</Label>
              <Select value={period} onValueChange={(value) => setPeriod(value as Period)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="15d">Quinzenal · 15 dias</SelectItem>
                  <SelectItem value="30d">Mensal · 30 dias</SelectItem>
                  <SelectItem value="90d">Trimestral · 90 dias</SelectItem>
                  <SelectItem value="6m">Semestral · 6 meses</SelectItem>
                  <SelectItem value="12m">Anual · últimos 12 meses</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Secretaria</Label>
              <Select value={secretaria} onValueChange={(value) => { setSecretaria(value); setDepartamento("all"); setUnidade("all"); setProduto("all"); }}>
                <SelectTrigger><SelectValue placeholder="Todas as Secretarias" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as Secretarias</SelectItem>
                  {secretariaOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Departamento</Label>
              <Select value={departamento} onValueChange={(value) => { setDepartamento(value); setUnidade("all"); setProduto("all"); }}>
                <SelectTrigger><SelectValue placeholder="Todos os Departamentos" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os Departamentos</SelectItem>
                  {departamentoOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Unidade</Label>
              <Select value={unidade} onValueChange={(value) => { setUnidade(value); setProduto("all"); }}>
                <SelectTrigger><SelectValue placeholder="Todas as Unidades" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as Unidades</SelectItem>
                  {unidadeOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Produto</Label>
              <Select value={produto} onValueChange={setProduto}>
                <SelectTrigger><SelectValue placeholder="Todos os Produtos" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os Produtos</SelectItem>
                  {productOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => { setSecretaria("all"); setDepartamento("all"); setUnidade("all"); setProduto("all"); setDimension("secretaria"); }}
            >
              Limpar filtros
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={exportExcel} disabled={!data}>
                <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Excel
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={exportCsv} disabled={!data}>
                <Download className="h-4 w-4 mr-1.5" /> CSV
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => window.print()} disabled={!data}>
                <Printer className="h-4 w-4 mr-1.5" /> Imprimir / PDF
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void shareSummary()} disabled={!data}>
                <Share2 className="h-4 w-4 mr-1.5" /> Compartilhar resumo
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {!data ? (
        <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">Carregando inteligência de consumo…</CardContent></Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">Resumo do período</h3>
              <p className="text-xs text-muted-foreground">{periodLabel} · comparação com a janela imediatamente anterior</p>
            </div>
            <Badge variant={data.current.withoutHistory ? "secondary" : "outline"}>
              {data.current.withoutHistory ? "Sem saídas reais no período" : "Baseado em saídas reais"}
            </Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Card className="border-border/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Building2 className="h-4 w-4" /> Secretarias atendidas
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tabular-nums">{number(secretariasAtendidas)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Com saídas vinculadas no período</p>
              </CardContent>
            </Card>
            <Card className="border-border/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Package className="h-4 w-4" /> Produtos movimentados
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tabular-nums">{number(currentSummary.products)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Tipos distintos com saída registrada</p>
              </CardContent>
            </Card>
            <Card className="border-border/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <TrendingDown className="h-4 w-4" /> Saídas registradas
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-semibold tabular-nums">{number(currentSummary.exits)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Anterior: {number(previousSummary.exits)}</p>
              </CardContent>
            </Card>
            <Card className="border-border/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <CircleDollarSign className="h-4 w-4" /> Custo do consumo
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-lg font-semibold tabular-nums">
                  {currentSummary.cost === null ? "Não consolidado" : currency(currentSummary.cost)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {currentSummary.unknownCosts > 0
                    ? `${currentSummary.unknownCosts} combinação(ões) sem custo confiável`
                    : currentRows.length > 0 ? "Custos identificados nas combinações do filtro" : "Sem saídas para apurar"}
                </p>
              </CardContent>
            </Card>
          </div>

          {currentRows.length === 0 ? (
            <Card><CardContent className="py-10 text-center">
              <Building2 className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
              <p className="text-sm font-medium">Nenhuma saída real corresponde aos filtros.</p>
              <p className="text-xs text-muted-foreground mt-1">Isso não significa necessariamente consumo zero: verifique o período e os vínculos das solicitações.</p>
            </CardContent></Card>
          ) : (
            <>
              <div className="grid grid-cols-1 xl:grid-cols-[1.3fr_1fr] gap-4">
                <Card className="border-border/50">
                  <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <CardTitle className="text-base">Onde estão concentradas as saídas?</CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Ranking por frequência de retiradas, sem somar unidades de medida diferentes. Selecione uma barra para abrir o detalhamento correspondente.
                      </p>
                    </div>
                    <Select value={dimension} onValueChange={(value) => setDimension(value as Dimension)}>
                      <SelectTrigger className="w-full sm:w-[180px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="secretaria">Por Secretaria</SelectItem>
                        <SelectItem value="departamento">Por Departamento</SelectItem>
                        <SelectItem value="unidade">Por Unidade</SelectItem>
                        <SelectItem value="produto">Por Produto</SelectItem>
                        <SelectItem value="categoria">Por Categoria</SelectItem>
                      </SelectContent>
                    </Select>
                  </CardHeader>
                  <CardContent>
                    {rankingData.length === 0 ? (
                      <p className="py-10 text-center text-sm text-muted-foreground">Não há grupos para apresentar neste recorte.</p>
                    ) : (
                      <div className="h-[280px] w-full min-w-0" role="img" aria-label="Gráfico de ranking das saídas por grupo">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={rankingData} layout="vertical" margin={{ top: 6, right: 20, bottom: 6, left: 8 }}>
                            <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                            <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
                            <YAxis dataKey="label" type="category" width={150} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                            <Tooltip formatter={(value) => [number(Number(value)), "Saídas"]} />
                            <Bar
                              dataKey="exits"
                              name="Saídas"
                              fill="var(--primary)"
                              radius={[0, 6, 6, 0]}
                              maxBarSize={24}
                              onClick={handleRankingClick}
                              cursor={dimension === "categoria" ? "default" : "pointer"}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-border/50">
                  <CardHeader>
                    <CardTitle className="text-base">Pontos de atenção</CardTitle>
                    <p className="text-xs text-muted-foreground">Informações que ajudam a interpretar o resumo.</p>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex items-start gap-3">
                      {currentSummary.exits > previousSummary.exits
                        ? <TrendingUp className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                        : currentSummary.exits < previousSummary.exits
                          ? <TrendingDown className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                          : <ArrowUpRight className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
                      <div className="min-w-0">
                        <p className="text-sm font-medium">Variação das saídas: {percentChange(currentSummary.exits, previousSummary.exits)}</p>
                        <p className="text-xs text-muted-foreground">
                          Comparação com a janela anterior. Aumento ou redução indica mudança na frequência, não necessariamente desperdício ou economia.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      {currentSummary.unknownCosts > 0
                        ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                        : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />}
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {currentSummary.unknownCosts > 0 ? "Custos precisam de conferência" : "Custos identificados"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {currentSummary.unknownCosts > 0
                            ? `${currentSummary.unknownCosts} combinação(ões) sem custo confiável. O painel não trata valores desconhecidos como zero.`
                            : "Os custos das combinações deste recorte estão disponíveis para consolidação."}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      {saidasSemSecretaria > 0
                        ? <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                        : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />}
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {saidasSemSecretaria > 0 ? `${number(saidasSemSecretaria)} saída(s) sem secretaria vinculada` : "Saídas vinculadas a secretarias"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Registros sem vínculo permanecem sem atribuição; o sistema não presume qual órgão realizou o consumo.
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Origem identificada: {number(organizationSourceCounts.request)} por solicitação formal · {number(organizationSourceCounts.movement)} pela movimentação · {number(organizationSourceCounts.unlinked)} sem vínculo.
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <details className="group rounded-xl border border-border/60 bg-card">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium">
                  Comparar com o período anterior
                  <span className="text-xs text-muted-foreground group-open:hidden">Abrir comparação detalhada</span>
                  <span className="hidden text-xs text-muted-foreground group-open:inline">Recolher</span>
                </summary>
                <div className="border-t border-border/60 p-4">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Grupo</TableHead>
                        <TableHead className="text-right">{dimension === "produto" ? "Qtd. atual" : "Saídas atuais"}</TableHead>
                        <TableHead className="text-right">{dimension === "produto" ? "Qtd. anterior" : "Saídas anteriores"}</TableHead>
                        <TableHead className="text-right">Variação</TableHead>
                        <TableHead className="text-right">Custo atual</TableHead>
                        <TableHead className="text-right">Custo anterior</TableHead>
                        <TableHead className="text-right">Var. custo</TableHead>
                      </TableRow></TableHeader>
                      <TableBody>
                        {comparisonRows.slice(0, 8).map((row) => (
                          <TableRow key={row.key}>
                            <TableCell className="max-w-[160px] truncate text-xs font-medium">{row.label}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{number(dimension === "produto" ? row.quantity : row.exits)}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{number(dimension === "produto" ? row.previousQuantity : row.previousExits)}</TableCell>
                            <TableCell className="text-right text-xs">
                              <span className={(dimension === "produto" ? row.quantity > row.previousQuantity : row.exits > row.previousExits) ? "text-amber-700" : (dimension === "produto" ? row.quantity < row.previousQuantity : row.exits < row.previousExits) ? "text-emerald-700" : "text-muted-foreground"}>
                                {row.change}
                              </span>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right text-xs">{currency(row.currentCost)}</TableCell>
                            <TableCell className="whitespace-nowrap text-right text-xs">{currency(row.previousCost)}</TableCell>
                            <TableCell className="whitespace-nowrap text-right text-xs">{row.costChange}</TableCell>
                          </TableRow>
                        ))}
                        {comparisonRows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground">Sem dados comparáveis.</TableCell></TableRow>}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </details>

              <details className="group rounded-xl border border-border/60 bg-card">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium">
                  Detalhamento por secretaria, unidade e produto
                  <span className="text-xs text-muted-foreground group-open:hidden">Abrir tabela completa</span>
                  <span className="hidden text-xs text-muted-foreground group-open:inline">Recolher</span>
                </summary>
                <div className="border-t border-border/60 p-4">
                  <p className="mb-3 text-xs text-muted-foreground">
                    Detalhes dos registros de saída usados no resumo, incluindo unidade de medida, justificativa registrada e custo quando disponível.
                  </p>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Secretaria</TableHead>
                        <TableHead>Departamento</TableHead>
                        <TableHead>Unidade</TableHead>
                        <TableHead>Origem do vínculo</TableHead>
                        <TableHead>Produto</TableHead>
                        <TableHead>Unidade de medida</TableHead>
                        <TableHead>Justificativa registrada</TableHead>
                        <TableHead className="text-right">Qtd.</TableHead>
                        <TableHead className="text-right">Saídas</TableHead>
                        <TableHead className="text-right">Custo</TableHead>
                      </TableRow></TableHeader>
                      <TableBody>
                        {currentRows.slice(0, 100).map((row, index) => (
                          <TableRow key={String(row.secretariaId ?? "") + "|" + String(row.departamentoId ?? "") + "|" + String(row.unidadeId ?? "") + "|" + row.productId + "|" + index}>
                            <TableCell className="text-xs">{row.secretariaName ?? "Sem vínculo"}</TableCell>
                            <TableCell className="text-xs">{row.departamentoName ?? "—"}</TableCell>
                            <TableCell className="text-xs">{row.unidadeName ?? "—"}</TableCell>
                            <TableCell className="text-xs">{organizationSourceLabel(row.organizationSource)}</TableCell>
                            <TableCell className="text-xs font-medium">{row.productName}<span className="block text-[10px] text-muted-foreground">{row.categoryName}</span></TableCell>
                            <TableCell className="text-xs">{row.unitOfMeasure ?? "—"}</TableCell>
                            <TableCell className="min-w-[180px] text-xs">{row.reason ?? "—"}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{number(row.quantity)}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">{number(row.exitCount)}</TableCell>
                            <TableCell className="whitespace-nowrap text-right text-xs">{currency(row.cost)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {currentRows.length > 100 && <p className="pt-3 text-xs text-muted-foreground">Exibindo as primeiras 100 combinações. A exportação contém todas as linhas filtradas.</p>}
                </div>
              </details>
            </>
          )}

          <div className="flex flex-wrap items-start justify-between gap-3 text-xs text-muted-foreground">
            <p>{data.current.note} Motivos e observações refletem o que foi registrado na solicitação/saída; o sistema não presume a causa de uma variação. Custos não identificados não são tratados como zero nem substituídos por estimativas.</p>
            <p>O relatório contém somente movimentações do tipo saída, não canceladas e não vinculadas a devoluções.</p>
          </div>
        </>
      )}
    </div>
  );
}

export default ConsumptionManagement;
