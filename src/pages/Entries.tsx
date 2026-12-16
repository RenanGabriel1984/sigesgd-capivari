import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { ArrowLeft, Copy, Plus } from "lucide-react";

import { api } from "@/convex/_generated/api";
import { AppShell } from "@/components/AppShell";
import { FileUpload } from "@/components/FileUpload";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import {
  DanfeImportDialog,
  type DanfeImportResult,
} from "@/components/DanfeImportDialog";
import { NewEntryItemsEditor } from "@/components/NewEntryItemsEditor";
import {
  NfeReviewTable,
  type NfeReviewProduct,
  type NfeReviewRow,
} from "@/components/NfeReviewTable";
import { NfeEntrySummary } from "@/components/NfeEntrySummary";
import { EntryDetailsDialog } from "@/components/EntryDetailsDialog";
import { QuickProductForm } from "@/components/QuickProductForm";
import { SupplierForm } from "@/components/SupplierForm";
import { SupplierSelect } from "@/components/SupplierSelect";
import { NfeDestinationDialog } from "@/components/NfeDestinationDialog";
import { EntryPatrimonyDialog } from "@/components/EntryPatrimonyDialog";

import {
  digitsOnly,
  formatAccessKeyPrint,
  formatCnpj,
  formatCurrency,
  formatIsoDateBrazilian,
} from "@/lib/br-validators";
import { validateAccessKey44 } from "@/lib/danfe-ocr";
import { compareNfeSupplierCnpj, nfeSupplierCnpjErrorMessage } from "@/lib/nfe-supplier-cnpj";
import {
  buildEntryDraftFromNfe,
  canContinueNfeReview,
  findSupplierMatch,
  parseNfeXml,
  reconcileNfeReviewMatches,
  type Category,
  type NfeData,
  type NfeItem,
  type ProductForMatch,
} from "@/lib/nfe";
import {
  associateManualQuickProduct,
  associateQuickProduct,
  emptyQuickProductForm,
  quickProductPrefill,
  shouldUpsertNfeAlias,
  snapshotReviewRows,
  validateQuickProductForm,
  type QuickProductFormState,
} from "@/lib/quickProduct";
import {
  buildNfeDestinationOverview,
  buildNfeEntrySummary,
  evaluateNfeAdvance,
  type NfeEntryStep,
} from "@/lib/nfe-summary";
import { entryRequiresPatrimonyUnits, MATERIAL_TYPE_LABELS, type MaterialType } from "@/lib/material-types";
import {
  NFE_DESTINATION_REQUIRED_MESSAGE,
  NfeDestinationError,
  type NfeDestination,
  type NfeDestinationState,
} from "@/lib/nfe-destination";
import {
  runEntryImport,
  type EntryImportDraftRef,
  type EntryImportStoredDocuments,
} from "@/lib/entry-import-flow";
import {
  nfeWithReviewedItems,
  originalValuesOf,
  validateNfeReviewItems,
  validateNfeReviewProductsTotal,
  parseMoneyInput,
} from "@/lib/nfe-item-edit";
import { useAuth } from "@/hooks/use-auth";
import { validateNfeAfReview } from "@/lib/nfe-purchase-validation";
import { validateManualEntryDraft } from "@/lib/manual-entry-validation";
import {
  compareManualEntryTotals,
  parseManualInvoiceTotal,
  summarizeManualEntryCosts,
} from "@/lib/manual-entry-totals";
import { isFutureLocalDateInput, isValidLocalDateInput, localDateInputToTimestamp, todayLocalDateInput } from "@/lib/entry-dates";

/** Origem DANFE/OCR registrada na entrada confirmada (§15). */
const DANFE_SOURCE_OBSERVATION =
  "Dados extraídos por OCR de DANFE/PDF/imagem — conferir antes de confirmar.";

/** Motivo genérico quando o vínculo automático de fornecedor é ambíguo. */
const SUPPLIER_AMBIGUITY_FALLBACK =
  "Mais de um cadastro corresponde a este CNPJ/nome. Selecione o fornecedor correto manualmente";

/** Data-limite da carga inicial de implantação (badge "Estoque de implantação"). */
const IMPLEMENTATION_STOCK_DATE = "2026-09-01";

const EMPTY_NFE: NfeData = {
  accessKey: "",
  number: "",
  series: "",
  emissionDate: "",
  items: [],
};

type ManualEntryOrigin = "purchase" | "donation" | "other";

type DuplicateEntryPreview = {
  _id: string;
  entryNumber: string;
  status: string;
  invoiceNumber?: string | null;
  series?: string | null;
  receivedAt: number;
  totalValue?: number | null;
  supplierName?: string | null;
};

function DuplicateInvoiceNotice({
  duplicate,
  onOpen,
}: {
  duplicate: DuplicateEntryPreview;
  onOpen: () => void;
}) {
  const statusLabel =
    duplicate.status === "draft"
      ? "Rascunho — ainda não alterou o estoque"
      : duplicate.status === "confirmed"
        ? "Confirmada — estoque já atualizado"
        : duplicate.status;

  return (
    <div
      role="alert"
      className="rounded-md border-2 border-red-500 border-l-4 border-l-red-700 bg-red-50 p-4 text-sm text-red-950 shadow-sm"
    >
      <div className="space-y-1">
        <p className="text-base font-extrabold uppercase tracking-wide text-red-800">
          ATENÇÃO
        </p>
        <p className="font-semibold">
          Esta nota fiscal já consta no SIGESGD.
        </p>
        <p>
          Registro encontrado:{" "}
          <span className="font-mono font-semibold">{duplicate.entryNumber}</span>
          {duplicate.invoiceNumber
            ? ` · NF ${duplicate.invoiceNumber}${duplicate.series ? ` / série ${duplicate.series}` : ""}`
            : ""}
        </p>
        <p className="text-xs font-semibold text-red-800">{statusLabel}</p>
        {duplicate.supplierName ? (
          <p className="text-xs">Fornecedor: {duplicate.supplierName}</p>
        ) : null}
        {duplicate.totalValue != null ? (
          <p className="text-xs">Valor registrado: {formatCurrency(duplicate.totalValue)}</p>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-red-800">
          Não crie outra entrada. Consulte o registro existente antes de continuar.
        </p>
        <Button type="button" size="sm" variant="outline" onClick={onOpen}>
          Abrir entrada existente
        </Button>
      </div>
    </div>
  );
}

type ManualEntryItem = {
  productId: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: string;
  brand: string;
  model: string;
  specification: string;
  areaId: string;
  locationId: string;
  photoStorageId: string;
  supplierLotNumber: string;
  materialType?: MaterialType | "";
};

const emptyEntryItem = (): ManualEntryItem => ({
  productId: "",
  quantity: 1,
  unitOfMeasure: "",
  unitCost: "",
  brand: "",
  model: "",
  specification: "",
  areaId: "",
  locationId: "",
  photoStorageId: "",
  supplierLotNumber: "",
  materialType: "",
});

/** Linhas pendentes de conferência — nenhuma associação inventada. */
const initialReviewRows = (items: NfeItem[]): NfeReviewRow[] =>
  items.map((item) => ({
    item,
    // D3: guarda o valor reconhecido para destacar o que o usuário corrigir.
    originalValues: originalValuesOf(item),
    productId: "",
    matchStatus: "not_found" as const,
    matchScore: 0,
    associationType: "automatic" as const,
  }));

function isImplementationStockDate(receivedAt: number): boolean {
  if (typeof receivedAt !== "number" || !isFinite(receivedAt)) return false;
  return (
    new Date(receivedAt).toISOString().slice(0, 10) <= IMPLEMENTATION_STOCK_DATE
  );
}

/** Upload do documento original pelo MESMO mecanismo do XML (storage). */
async function uploadFile(
  generateUploadUrl: () => Promise<string>,
  file: File,
  contentType?: string,
): Promise<string> {
  const url = await generateUploadUrl();
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": contentType ?? file.type ?? "application/octet-stream",
    },
    body: file,
  });
  if (!response.ok) throw new Error("Falha no upload");
  const payload = (await response.json()) as { storageId: string };
  return payload.storageId;
}


function FieldRow({
  label,
  tooltip,
  children,
}: {
  label: string;
  tooltip?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
      <Label className="text-muted-foreground flex items-center gap-1">
        {label}
        {tooltip ? (
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  tabIndex={0}
                  className="cursor-help rounded-full px-1 text-[10px] text-muted-foreground"
                  aria-label={tooltip}
                >
                  ?
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : null}
      </Label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function EntriesPageSkeleton() {
  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-8 w-36 mb-2" />
            <Skeleton className="h-4 w-56" />
          </div>
          <Skeleton className="h-9 w-64" />
        </div>
        <Skeleton className="h-10 max-w-md" />
        <Skeleton className="h-64 w-full" />
      </div>
    </AppShell>
  );
}

function EntriesPage() {
  useAuth();

  const entries = useQuery(api.entries.list);
  const suppliers = useQuery(api.suppliers.list);
  const locations = useQuery(api.storageLocations.listActive);
  const areas = useQuery(api.stockAreas.listActive);
  const nfeAliases = useQuery(api.nfeProductAliases.list);
  const products = useQuery(api.products.listActive) as
    | ProductForMatch[]
    | undefined;
  const categories = useQuery(api.categories.listActive);

  const createProduct = useMutation(api.products.create);
  const createCategory = useMutation(api.categories.create);
  const upsertNfeProductAlias = useMutation(api.nfeProductAliases.upsert);
  const generateUploadUrl = useMutation(api.storage.generateUploadUrl);
  const createEntry = useMutation(api.entries.create);
  const confirmEntry = useMutation(api.entries.confirm);

  // ── Cadastro rápido de produto (R31 §1) ──
  const [quickProductOpen, setQuickProductOpen] = useState(false);
  const [quickProductMode, setQuickProductMode] = useState<"nfe" | "manual">("nfe");
  const [quickProductItemIndex, setQuickProductItemIndex] = useState<
    number | null
  >(null);
  const [quickProductForm, setQuickProductForm] =
    useState<QuickProductFormState>(emptyQuickProductForm());
  const [quickProductLoading, setQuickProductLoading] = useState(false);
  const [quickProductSnapshot, setQuickProductSnapshot] = useState<
    NfeReviewRow[]
  >([]);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");

  // ── Listagem / diálogos ──
  const [search, setSearch] = useState("");
  const [detailsEntryId, setDetailsEntryId] = useState<string | null>(null);
  const [newEntryOpen, setNewEntryOpen] = useState(false);
  const [xmlOpen, setXmlOpen] = useState(false);
  const [danfeOpen, setDanfeOpen] = useState(false);
  // Retorno DANFE ↔ conferência: mantém OCR, fornecedor e PDF original em memória.
  const [danfeResumeMode, setDanfeResumeMode] = useState(false);
  const [nfeOpen, setNfeOpen] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierTarget, setSupplierTarget] = useState<"nfe" | "manual">("nfe");
  const xmlInputRef = useRef<HTMLInputElement>(null);

  // ── Entrada manual ──
  const [nfNumber, setNfNumber] = useState("");
  const [series, setSeries] = useState("001");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [manualAccessKey, setManualAccessKey] = useState("");
  const [manualInvoiceTotal, setManualInvoiceTotal] = useState("");
  const [cContractNumber, setCContractNumber] = useState("");
  const [receivedDate, setReceivedDate] = useState("");
  const [manualOriginType, setManualOriginType] = useState<ManualEntryOrigin | "">("");
  const [manualOriginDescription, setManualOriginDescription] = useState("");
  const [manualDocumentStorageId, setManualDocumentStorageId] = useState("");
  const [cSupplierId, setcSupplierId] = useState<string | null>(null);
  const [areaId, setAreaId] = useState("");
  const [observation, setObservation] = useState("");
  const [cAfNumber, setCAfNumber] = useState("");
  const [cProcessNumber, setCProcessNumber] = useState("");
  const [cEmpenhoNumber, setCEmpenhoNumber] = useState("");
  const [items, setItems] = useState<ManualEntryItem[]>([emptyEntryItem()]);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualDraft, setManualDraft] = useState<EntryImportDraftRef | null>(null);

  // ── Cadastro inline de fornecedor ──
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierCnpj, setNewSupplierCnpj] = useState("");

  // ── Conferência da NF-e ──
  const [nfe, setNfe] = useState<NfeData>(EMPTY_NFE);
  const [sourceLabel, setSourceLabel] = useState("NF-e");
  const [nfeSupplierId, setNfeSupplierId] = useState<string | null>(null);
  /** Motivo da pendência quando o matching de fornecedor é ambíguo. */
  const [nfeSupplierAmbiguity, setNfeSupplierAmbiguity] = useState<
    string | null
  >(null);
  const [nfeAccessKey, setNfeAccessKey] = useState("");
  const [nfeAfNumber, setNfeAfNumber] = useState("");
  const [nfeAfNotApplicable, setNfeAfNotApplicable] = useState(false);
  const [nfeProcessNumber, setNfeProcessNumber] = useState("");
  const [nfeEmpenhoNumber, setNfeEmpenhoNumber] = useState("");
  // Data física do recebimento (não confundir com emissão ou registro no sistema).
  // Vazia por padrão: o operador precisa informar a data real.
  const [nfeReceivedDate, setNfeReceivedDate] = useState("");
  const [nfeObservation, setNfeObservation] = useState("");
  const [nfeItems, setNfeItems] = useState<NfeReviewRow[]>([]);
  const [danfeFile, setDanfeFile] = useState<File | null>(null);
  const [nfeXmlFile, setNfeXmlFile] = useState<File | null>(null);
  // ── Etapa da conferência (R31.9): produtos → resumo ──
  const [nfeStep, setNfeStep] = useState<NfeEntryStep>("products");
  const [nfeConfirming, setNfeConfirming] = useState(false);
  // ── D1: destino escolhido (tipo de material + área) — nunca presumido ──
  const [nfeDestination, setNfeDestination] = useState<NfeDestinationState>({
    materialType: null,
    areaId: null,
  });
  const [destinationOpen, setDestinationOpen] = useState(false);
  // ── D4: rascunho já criado e documentos já armazenados (recuperação) ──
  const [nfeDraft, setNfeDraft] = useState<EntryImportDraftRef | null>(null);
  const [nfeStoredDocuments, setNfeStoredDocuments] =
    useState<EntryImportStoredDocuments>({});
  // ── D1: entrada permanente aguardando unidades patrimoniais ──
  const [pendingPatrimony, setPendingPatrimony] =
    useState<EntryImportDraftRef | null>(null);
  const [manualMaterialType, setManualMaterialType] = useState<
    MaterialType | ""
  >("");
  const organizations = useQuery(api.organizations.listActive);

  const supplierList = suppliers ?? [];
  const locationList = locations ?? [];
  const nfeAccessKeyDigits = digitsOnly(nfeAccessKey);
  const nfeAccessKeyValid = validateAccessKey44(nfeAccessKey);
  const manualAccessKeyDigits = digitsOnly(manualAccessKey);
  const manualAccessKeyValid =
    manualAccessKeyDigits.length === 44 && validateAccessKey44(manualAccessKeyDigits);
  const manualInvoiceTotalNumber = parseManualInvoiceTotal(manualInvoiceTotal);
  const manualItemCostSummary = useMemo(
    () => summarizeManualEntryCosts(items),
    [items],
  );
  const manualInvoiceDifference = compareManualEntryTotals(
    manualItemCostSummary.subtotal,
    manualInvoiceTotalNumber,
    manualItemCostSummary.allPriced,
  );
  const nfeSupplier =
    supplierList.find((supplier) => supplier._id === nfeSupplierId) ?? null;
  const nfeSupplierCnpjCheck = compareNfeSupplierCnpj({
    supplierCnpj: nfeSupplier?.cnpj,
    accessKey: nfeAccessKeyDigits,
    emitterCnpj: nfe.emitterCnpj,
  });

  // A mesma consulta fiscal do backend atende OCR/XML e entrada manual.
  // "skip" evita consultas enquanto o formulário correspondente está fechado
  // ou enquanto ainda não existe um identificador de nota a comparar.
  const nfeDuplicateCheckEnabled =
    nfeOpen &&
    !nfeDraft &&
    (nfeAccessKeyDigits.length === 44 || Boolean(nfe.number.trim()));
  const nfeDuplicate = useQuery(
    api.entries.checkDuplicate,
    nfeDuplicateCheckEnabled
      ? {
          ...(nfeAccessKeyDigits.length === 44
            ? { accessKey: nfeAccessKeyDigits }
            : {}),
          ...(nfe.number.trim() ? { invoiceNumber: nfe.number.trim() } : {}),
          ...(nfe.series.trim() ? { series: nfe.series.trim() } : {}),
          ...(nfeSupplierId ? { supplierId: nfeSupplierId as any } : {}),
        }
      : "skip",
  ) as DuplicateEntryPreview | null | undefined;

  const manualDuplicateCheckEnabled =
    newEntryOpen &&
    !manualDraft &&
    manualOriginType === "purchase" &&
    (Boolean(nfNumber.trim()) || manualAccessKeyDigits.length === 44);
  const manualDuplicate = useQuery(
    api.entries.checkDuplicate,
    manualDuplicateCheckEnabled
      ? {
          ...(manualAccessKeyDigits.length === 44
            ? { accessKey: manualAccessKeyDigits }
            : {}),
          ...(nfNumber.trim() ? { invoiceNumber: nfNumber.trim() } : {}),
          ...(series.trim() ? { series: series.trim() } : {}),
          ...(cSupplierId ? { supplierId: cSupplierId as any } : {}),
        }
      : "skip",
  ) as DuplicateEntryPreview | null | undefined;

  const productOptions = useMemo(
    () => (products ?? []) as NfeReviewProduct[],
    [products],
  );

  // Rematch reage a DADOS (catálogo/aliases/fornecedor), nunca a renders.
  useEffect(() => {
    if (!nfe || !products) return;
    setNfeItems((current) =>
      reconcileNfeReviewMatches(current, productOptions, {
        supplierId: nfeSupplierId,
        aliases: nfeAliases ?? [],
      }),
    );
  }, [nfe, products, nfeAliases, nfeSupplierId, productOptions]);

  // Resumo da entrada montado com os MESMOS dados da conferência (R31.9 B).
  const nfeSummary = buildNfeEntrySummary({
    nfe: {
      number: nfe.number,
      series: nfe.series,
      emissionDate: nfe.emissionDate,
      accessKey: nfeAccessKeyDigits,
      totalValue: nfe.totalValue,
    },
    rows: nfeItems,
    products: productOptions,
    locations: locationList,
    areas: (areas ?? []).map((area) => ({ _id: area._id, name: area.name })),
    defaultAreaId: nfeDestination.areaId ?? undefined,
    defaultMaterialType: nfeDestination.materialType ?? undefined,
    supplier: nfeSupplier,
    afNumber:
      nfeAfNumber.trim() ||
      (nfeAfNotApplicable ? "Não se aplica (declarado pelo operador)" : ""),
    processNumber: nfeProcessNumber,
    empenhoNumber: nfeEmpenhoNumber,
  });

  // O resumo distingue a área padrão ainda pendente dos destinos já definidos
  // individualmente nas linhas da NF-e. O cabeçalho não mascara esses destinos.
  const nfeDestinationOverview = buildNfeDestinationOverview({
    materialType: nfeDestination.materialType
      ? MATERIAL_TYPE_LABELS[nfeDestination.materialType]
      : null,
    defaultAreaId: nfeDestination.areaId,
    areas: (areas ?? []).map((area) => ({ _id: area._id, name: area.name })),
    items: nfeSummary.items,
  });

  const resetCreateForm = useCallback(() => {
    setNfNumber("");
    setSeries("001");
    setInvoiceDate("");
    setManualAccessKey("");
    setManualInvoiceTotal("");
    setCContractNumber("");
    setReceivedDate("");
    setManualOriginType("");
    setManualOriginDescription("");
    setManualDocumentStorageId("");
    setcSupplierId(null);
    setAreaId("");
    setManualMaterialType("");
    setObservation("");
    setCAfNumber("");
    setCProcessNumber("");
    setCEmpenhoNumber("");
    setItems([emptyEntryItem()]);
  }, []);

  const handleSupplierCreated = useCallback((newId: string) => {
    if (supplierTarget === "manual") {
      setcSupplierId(newId);
    } else {
      setNfeSupplierId(newId);
      setNfeSupplierAmbiguity(null);
    }
    setSupplierOpen(false);
    setNewSupplierName("");
    setNewSupplierCnpj("");
    toast.success("Fornecedor criado e selecionado");
  }, [supplierTarget]);

  const handleStartSupplierCreate = () => {
    setSupplierTarget("nfe");
    setNewSupplierName(nfe.emitterName ?? "");
    setNewSupplierCnpj(nfe.emitterCnpj ?? "");
    setSupplierOpen(true);
  };

  const interpretNfeXml = async (file: File) => {
    try {
      const parsed = parseNfeXml(await file.text());
      setNfe(parsed);
      setNfeReceivedDate("");
      setSourceLabel("XML");
      setNfeAccessKey(digitsOnly(parsed.accessKey ?? ""));
      setNfeAfNumber(parsed.afNumber ?? "");
      setNfeAfNotApplicable(false);
      setNfeProcessNumber(parsed.processNumber ?? "");
      setNfeEmpenhoNumber(parsed.empenhoNumber ?? "");
      setNfeObservation("");
      setNfeItems(initialReviewRows(parsed.items));
      setNfeXmlFile(file);
      setDanfeFile(null);
      // NF-e nova: destino e rascunho anteriores não valem para esta nota.
      setNfeDestination({ materialType: null, areaId: null });
      setNfeDraft(null);
      setNfeStoredDocuments({});
      const match = findSupplierMatch(parsed, supplierList);
      setNfeSupplierId(match.found && match.supplierId ? match.supplierId : null);
      setNfeSupplierAmbiguity(
        match.ambiguous
          ? (match.ambiguityReason ?? SUPPLIER_AMBIGUITY_FALLBACK)
          : null,
      );
      setNfeStep("products");
      setXmlOpen(false);
      setNfeOpen(true);
    } catch {
      toast.error("Não foi possível interpretar o XML da NF-e.");
    }
  };

  const handleNfeFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void interpretNfeXml(file);
  };

  const handleDanfeImport = (result: DanfeImportResult) => {
    setDanfeResumeMode(false);
    const parsedNfe: NfeData = {
      accessKey: digitsOnly(result.accessKey ?? ""),
      number: result.nfeNumber ?? "",
      series: result.series ?? "",
      emissionDate: result.emissionDate ?? "",
      emitterCnpj: result.emitterCnpj,
      emitterName: result.emitterName,
      totalValue: result.totalValue,
      productsTotal: result.productsTotal,
      afNumber: result.afNumber,
      processNumber: result.processNumber,
      empenhoNumber: result.empenhoNumber,
      items: (result.items ?? []).map((item, index) => ({
        lineNumber: item.index ?? index + 1,
        code: item.code,
        description: item.description,
        ncm: item.ncm,
        cst: item.cst,
        unit: item.unit,
        quantity: item.quantity,
        unitValue: item.unitValue,
        totalValue: item.totalValue,
        serialNumbers: item.serialNumbers,
        rawLine: item.rawLine,
        needsReview: item.needsReview,
        reviewNotes: item.reviewNotes,
      })),
    };
    setNfe(parsedNfe);
    setNfeReceivedDate("");
    setSourceLabel("DANFE/OCR");
    setNfeAccessKey(parsedNfe.accessKey);
    setNfeAfNumber(parsedNfe.afNumber ?? "");
    setNfeAfNotApplicable(false);
    setNfeProcessNumber(parsedNfe.processNumber ?? "");
    setNfeEmpenhoNumber(parsedNfe.empenhoNumber ?? "");
    setNfeObservation(DANFE_SOURCE_OBSERVATION);
    setNfeItems(initialReviewRows(parsedNfe.items));
    setNfeXmlFile(null);
    setNfeDestination({ materialType: null, areaId: null });
    setNfeDraft(null);
    setNfeStoredDocuments({});
    const match = findSupplierMatch(parsedNfe, supplierList);
    setNfeSupplierId(
      result.supplierId
        ? result.supplierId
        : match.found && match.supplierId
          ? match.supplierId
          : null,
    );
    // Seleção explícita da leitura da DANFE não é ambiguidade; o aviso só
    // aparece quando o vínculo automático foi bloqueado.
    setNfeSupplierAmbiguity(
      result.supplierId
        ? null
        : match.ambiguous
          ? (match.ambiguityReason ?? SUPPLIER_AMBIGUITY_FALLBACK)
          : null,
    );
    setNfeStep("products");
    setDanfeOpen(false);
    setNfeOpen(true);
  };

  const handleCopyAccessKey = async () => {
    if (!nfeAccessKeyDigits) {
      toast.error(
        "Não há chave de acesso para copiar — informe os 44 dígitos lidos na DANFE.",
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(nfeAccessKeyDigits);
      toast.success(
        `Chave de acesso copiada (${nfeAccessKeyDigits.length} dígitos, sem formatação).`,
      );
    } catch {
      toast.error("Não foi possível copiar. Selecione o valor manualmente.");
    }
  };

  /**
   * ÚNICO comando de avanço da conferência (R31.9 Parte A).
   *
   * Não fecha o diálogo, não navega e não cria nada: valida as associações e
   * as quantidades; se algo falta, informa a linha exata e rola até ela; se
   * tudo está associado, abre a etapa de resumo (mesmos dados, sem recriar
   * estado). Nenhuma mutação de produto, categoria, entrada ou estoque.
   */
  const handleAdvanceToSummary = () => {
    const supplierCnpjError = nfeSupplierCnpjErrorMessage(nfeSupplierCnpjCheck);
    if (supplierCnpjError) {
      toast.error(supplierCnpjError);
      return;
    }
    // A conferência não pode avançar enquanto a consulta de duplicidade está
    // pendente, nem quando já foi encontrada uma entrada para esta NF-e.
    if (nfeDuplicateCheckEnabled) {
      if (nfeDuplicate === undefined) {
        toast.info("Aguarde a verificação de duplicidade desta nota fiscal.");
        return;
      }
      if (nfeDuplicate) {
        toast.error(
          `Esta nota já consta no SIGESGD na entrada ${nfeDuplicate.entryNumber}. Consulte o aviso antes de continuar.`,
        );
        return;
      }
    }

    const afReview = validateNfeAfReview(nfeAfNumber, nfeAfNotApplicable);
    if (!afReview.ok) {
      toast.error(afReview.message ?? "Confira a Autorização de Fornecimento.");
      document.getElementById("nfe-af-field")?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      return;
    }

    const outcome = evaluateNfeAdvance(nfeItems);
    if (!outcome.ok) {
      toast.error(outcome.message);
      const target =
        document.getElementById(
          outcome.firstPendingIndex >= 0
            ? `nfe-item-${outcome.firstPendingIndex}`
            : "nfe-review-items",
        ) ?? document.getElementById("nfe-review-items");
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    // D3: quantidade/valores corrigidos também precisam fechar a matemática.
    const itemValidation = validateNfeReviewItems(nfeItems);
    if (!itemValidation.ok) {
      toast.error(itemValidation.message);
      document
        .getElementById(`nfe-item-${itemValidation.index}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const productsTotalValidation = validateNfeReviewProductsTotal(nfeItems, nfe.productsTotal);
    if (!productsTotalValidation.ok) {
      toast.error(productsTotalValidation.message ?? "A soma dos itens não confere com o subtotal dos produtos.");
      document.getElementById("nfe-review-items")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setNfeStep("summary");
  };

  /**
   * D1: o diálogo de destino entrega a escolha por ARGUMENTO no mesmo tick —
   * nada é lido de estado que ainda não foi aplicado.
   */
  const handleDestinationConfirm = (
    materialType: MaterialType,
    areaId: string,
    receivedDate: string,
  ) => {
    if (!isValidLocalDateInput(receivedDate)) {
      toast.error("Informe uma data válida de recebimento físico.");
      return;
    }
    setNfeReceivedDate(receivedDate);
    setNfeDestination({ materialType, areaId });
    setDestinationOpen(false);
    void handleConfirmImport({ materialType, areaId }, receivedDate);
  };

  /** Volta do resumo para a conferência — estado preservado integralmente. */
  const handleBackToProducts = () => setNfeStep("products");

  /** Retorna à leitura OCR anterior sem descartar a conferência atual. */
  const handleBackToDanfeReview = () => {
    if (sourceLabel !== "DANFE/OCR" || nfeDraft) return;
    setDanfeResumeMode(true);
    setNfeOpen(false);
    setDanfeOpen(true);
  };

  /** Retoma a conferência existente sem reaplicar o OCR ou perder associações. */
  const handleResumeNfeConference = (selectedSupplierId?: string) => {
    // A seleção opcional feita na leitura retomada acompanha a conferência.
    // Sem seleção explícita, restaura o vínculo automático original do OCR.
    const match = findSupplierMatch(nfe, supplierList);
    setNfeSupplierId(
      selectedSupplierId || (match.found && match.supplierId ? match.supplierId : null),
    );
    setNfeSupplierAmbiguity(
      selectedSupplierId
        ? null
        : match.ambiguous
          ? (match.ambiguityReason ?? SUPPLIER_AMBIGUITY_FALLBACK)
          : null,
    );
    setDanfeResumeMode(false);
    setDanfeOpen(false);
    setNfeOpen(true);
  };

  /** Saída intencional da operação (única ação que fecha a conferência). */
  const cancelNfeConference = () => {
    setNfeOpen(false);
    setNfeStep("products");
  };

  const openQuickProductForRow = (index: number) => {
    const row = nfeItems[index];
    if (!row) return;
    setQuickProductSnapshot(snapshotReviewRows(nfeItems));
    setQuickProductItemIndex(index);
    setQuickProductForm(quickProductPrefill(row.item));
    setQuickProductOpen(true);
  };

  const openQuickProductForManualItem = (index: number) => {
    const item = items[index];
    if (!item) return;
    setQuickProductMode("manual");
    setQuickProductItemIndex(index);
    setQuickProductForm({ name: "", description: "", categoryId: "", unitOfMeasure: "un", brand: item.brand || "", model: item.model || "", specification: item.specification || "", hasSerial: false });
    setQuickProductOpen(true);
  };

  const cancelQuickProduct = () => {
    setQuickProductOpen(false);
    setQuickProductItemIndex(null);
    setQuickProductForm(emptyQuickProductForm());
    if (quickProductMode === "nfe" && quickProductSnapshot) setNfeItems(quickProductSnapshot);
    setQuickProductSnapshot([]);
    setQuickProductMode("nfe");
  };

  /**
   * Salva o cadastro rápido: cria SOMENTE o registro de catálogo (estoque
   * inicial zero) e associa o id retornado à linha que originou o formulário.
   * Nenhuma entrada, movimentação ou saldo é alterado aqui.
   */
  const handleQuickProductSave = async () => {
    const itemIndex = quickProductItemIndex;
    if (itemIndex == null) {
      toast.error("Sem linha de produto selecionada para salvar.");
      return;
    }
    const validation = validateQuickProductForm(quickProductForm);
    if (!validation.ok) {
      toast.error(validation.error);
      return;
    }
    setQuickProductLoading(true);
    try {
      const productId = await createProduct({
        name: validation.name,
        description: validation.description || undefined,
        categoryId: validation.categoryId as any,
        unitOfMeasure: quickProductForm.unitOfMeasure,
        brand: quickProductForm.brand || undefined,
        model: quickProductForm.model || undefined,
        specification: quickProductForm.specification || undefined,
        hasSerial: quickProductForm.hasSerial || undefined,
        minimumStock: 0,
        idealStock: 0,
        maximumStock: 0,
      });

      if (quickProductMode === "manual") {
        setItems((current) => associateManualQuickProduct(current, itemIndex, String(productId), quickProductForm));
      } else {
        setNfeItems((current) => associateQuickProduct(current, itemIndex, productId));
      }

      const createdRow = nfeItems[itemIndex];
      if (quickProductMode === "nfe" && shouldUpsertNfeAlias(createdRow, nfeSupplierId)) {
        try {
          await upsertNfeProductAlias({
            supplierId: nfeSupplierId as any,
            supplierCode: createdRow?.item.code || undefined,
            description: createdRow?.item.description.trim() ?? "",
            productId: productId as any,
          });
        } catch {
          // Alias é opcional: a falha não desfaz o produto nem a associação.
        }
      }

      toast.success(quickProductMode === "manual" ? "Produto cadastrado e associado ao item da entrada." : "Produto cadastrado e associado à linha desta NF-e.");
      setQuickProductOpen(false);
      setQuickProductItemIndex(null);
      setQuickProductForm(emptyQuickProductForm());
      setQuickProductSnapshot([]);
      setQuickProductMode("nfe");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível cadastrar o produto.",
      );
    } finally {
      setQuickProductLoading(false);
    }
  };

  /** Cria a categoria sem fechar a conferência nem perder o formulário. */
  const handleQuickProductCategorySave = async () => {
    const name = newCategoryName.trim();
    if (!name) {
      toast.error("Informe o nome da categoria.");
      return;
    }
    setQuickProductLoading(true);
    try {
      const categoryId = await createCategory({ name });
      setQuickProductForm((previous) => ({
        ...previous,
        categoryId: categoryId as string,
      }));
      setCategoryOpen(false);
      setNewCategoryName("");
      toast.success(
        "Categoria criada. Use-a para finalizar o cadastro do produto.",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível criar a categoria.",
      );
    } finally {
      setQuickProductLoading(false);
    }
  };

  /** Exibe os avisos de upload separados dos erros de criação/confirmação. */
  const showImportWarnings = (warnings: { message: string }[]) => {
    for (const warning of warnings) toast.warning(warning.message);
  };

  /**
   * D1 + D4 — única porta de confirmação da importação XML/DANFE.
   *
   * • O destino chega por ARGUMENTO (o diálogo passa a escolha no mesmo tick),
   *   com o estado persistido apenas como fallback de reentrada. Sem escolha a
   *   operação para ANTES de qualquer upload/escrita.
   * • O rascunho é criado UMA vez: se a confirmação falhar, a retentativa usa o
   *   mesmo `entryId` e os documentos já armazenados (sem novo rascunho e sem
   *   novo upload).
   * • Material permanente: cria o rascunho e abre as unidades patrimoniais —
   *   o estoque só muda em `entries.confirm`.
   */
  const handleConfirmImport = async (
    destination?: NfeDestination,
    receivedDateOverride?: string,
  ) => {
    if (nfeConfirming) return;
    const supplierCnpjError = nfeSupplierCnpjErrorMessage(nfeSupplierCnpjCheck);
    if (supplierCnpjError) {
      toast.error(supplierCnpjError);
      setNfeStep("products");
      return;
    }
    const afReview = validateNfeAfReview(nfeAfNumber, nfeAfNotApplicable);
    if (!afReview.ok) {
      toast.error(afReview.message ?? "Confira a Autorização de Fornecimento.");
      setNfeStep("products");
      document.getElementById("nfe-af-field")?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      return;
    }
    if (!nfeDraft && nfeDuplicateCheckEnabled) {
      if (nfeDuplicate === undefined) {
        toast.info("Aguarde a verificação de duplicidade desta nota.");
        return;
      }
      if (nfeDuplicate) {
        toast.error(
          `Esta nota já consta no SIGESGD na entrada ${nfeDuplicate.entryNumber}. Não será criada outra entrada.`,
        );
        setDetailsEntryId(String(nfeDuplicate._id));
        return;
      }
    }
    if (nfe.items.length === 0) {
      toast.error("A entrada precisa de pelo menos um item identificado.");
      return;
    }
    if (!canContinueNfeReview(nfeItems)) {
      toast.error(
        "Itens sem produto associado ficam pendentes — associe todos os itens.",
      );
      return;
    }
    const itemValidation = validateNfeReviewItems(nfeItems);
    if (!itemValidation.ok) {
      toast.error(itemValidation.message);
      return;
    }
    const productsTotalValidation = validateNfeReviewProductsTotal(nfeItems, nfe.productsTotal);
    if (!productsTotalValidation.ok) {
      toast.error(productsTotalValidation.message ?? "A soma dos itens não confere com o subtotal dos produtos.");
      return;
    }

    const destinationOverride =
      destination ??
      (nfeDestination.materialType
        ? {
            materialType: nfeDestination.materialType,
            areaId: nfeDestination.areaId ?? "",
          }
        : null);
    // A classificação do cabeçalho é o padrão; cada item pode sobrescrevê-la.
    const effectiveMaterialType =
      destinationOverride?.materialType ?? nfeDestination.materialType ?? nfeDraft?.materialType ?? "consumption";
    const receivedAtTimestamp = localDateInputToTimestamp(
      receivedDateOverride ?? nfeReceivedDate,
    );
    if (!nfeDraft && destinationOverride && receivedAtTimestamp === null) {
      setDestinationOpen(true);
      toast.error("Informe a data real do recebimento físico antes de registrar a entrada.");
      return;
    }

    // D3: o rascunho nasce dos itens REVISADOS na conferência.
    const reviewedNfe = nfeWithReviewedItems(nfe, nfeItems);

    let draft: ReturnType<typeof buildEntryDraftFromNfe>;
    try {
      draft = buildEntryDraftFromNfe(
        reviewedNfe,
        nfeItems.map((row) => ({
          productId: row.productId,
          locationId: row.locationId,
          areaId: row.areaId,
          supplierLotNumber: row.supplierLot,
          matchSource: row.matchSource,
          matchScore: row.matchScore,
          associationType: row.associationType,
          materialType: row.materialType,
        })),
        {
          supplierId: nfeSupplierId ?? undefined,
          observation: [
            nfeObservation,
            nfeAfNotApplicable ? "AF não aplicável — declarado pelo operador na conferência." : "",
          ].filter(Boolean).join(" ") || undefined,
        },
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Itens incompletos para a entrada.",
      );
      return;
    }

    setNfeConfirming(true);
    try {
      const result = await runEntryImport({
        destination: destinationOverride,
        destinationState: nfeDestination,
        existingDraft: nfeDraft,
        storedDocuments: nfeStoredDocuments,
        uploadDocument: danfeFile
          ? () =>
              uploadFile(
                generateUploadUrl,
                danfeFile,
                danfeFile.type || "application/pdf",
              )
          : undefined,
        uploadXml: nfeXmlFile
          ? () =>
              uploadFile(
                generateUploadUrl,
                nfeXmlFile,
                nfeXmlFile.type || "application/xml",
              )
          : undefined,
        createEntry: async (payload) => {
          const created = await createEntry(payload as any);
          return {
            entryId: created.entryId as string,
            entryNumber: created.entryNumber as string,
            materialType: payload.materialType,
          };
        },
        confirmEntry: async (entryId: string) => {
          await confirmEntry({ entryId: entryId as any });
        },
        payload: {
          // A data física vem do operador; o horário de criação é gravado
          // separadamente pelo backend em createdAt.
          receivedAt: receivedAtTimestamp ?? Date.now(),
          originType: "purchase",
          supplierId: (nfeSupplierId || undefined) as any,
          invoiceNumber: draft.invoiceNumber || undefined,
          invoiceDate: draft.invoiceDate,
          purchaseAuthorizationNumber: nfeAfNumber.trim() || undefined,
          processNumber: nfeProcessNumber || undefined,
          empenhoNumber: nfeEmpenhoNumber || undefined,
          accessKey: draft.accessKey,
          emitterCnpj: nfe.emitterCnpj || undefined,
          series: draft.series,
          totalValue: draft.totalValue,
          importedFromXml: sourceLabel === "XML",
          observation: draft.observation,
          items: draft.items.map((item) => ({
            ...item,
            productId: item.productId as any,
            locationId: item.locationId as any,
            materialType: item.materialType,
          })),
        },
        requiresPatrimonyUnits: entryRequiresPatrimonyUnits(
          nfeItems.map((row) => ({ materialType: row.materialType, quantity: Number(row.item.quantity) })),
          effectiveMaterialType,
        ),
      });

      showImportWarnings(result.warnings);

      if (result.status === "create-failed") {
        setNfeStoredDocuments(result.storedDocuments);
        toast.error(`Falha ao criar a entrada: ${result.createError}`);
        return;
      }

      // O rascunho existe a partir daqui: guardar id/número e documentos.
      setNfeDraft(result.draft);
      setNfeStoredDocuments(result.storedDocuments);
      setNfeDestination({
        materialType: result.draft.materialType,
        areaId: destinationOverride?.areaId ?? "",
      });

      if (result.status === "awaiting-patrimony-units") {
        setNfeOpen(false);
        setPendingPatrimony(result.draft);
        toast.info(
          `Rascunho ${result.draft.entryNumber} criado. Informe as unidades patrimoniais para confirmar a entrada.`,
        );
        return;
      }

      if (result.status === "draft-pending") {
        toast.error(
          `Rascunho ${result.draft.entryNumber} criado, mas a confirmação falhou: ${result.confirmError}. ` +
            "Use \"Confirmar rascunho existente\" — não é necessário cadastrar a nota de novo.",
        );
        return;
      }

      toast.success("Entrada confirmada: estoque e lotes atualizados.");
      setNfeOpen(false);
      setNfeStep("products");
      setNfe(EMPTY_NFE);
      setNfeReceivedDate("");
      setNfeItems([]);
      setDanfeFile(null);
      setNfeXmlFile(null);
      setNfeDraft(null);
      setNfeStoredDocuments({});
      setNfeDestination({ materialType: null, areaId: null });
    } catch (error) {
      if (error instanceof NfeDestinationError) {
        setDestinationOpen(true);
        toast.error(NFE_DESTINATION_REQUIRED_MESSAGE);
        return;
      }
      toast.error(
        error instanceof Error ? error.message : "Falha ao registrar a entrada.",
      );
    } finally {
      setNfeConfirming(false);
    }
  };

  /**
   * Entrada manual — mesmo fluxo de criação/confirmação (D1/D4): o tipo de
   * material é escolhido explicitamente e, se a confirmação falhar, o rascunho
   * fica identificado para retomada sem recriar a entrada.
   */
  const handleCreateDraft = async () => {
    const validationError = validateManualEntryDraft(items, areaId);
    if (validationError) {
      toast.error(validationError);
      return;
    }
    if (!manualOriginType) {
      toast.error("Escolha o tipo de entrada (compra, doação ou outra origem).");
      return;
    }
    if (!manualMaterialType) {
      toast.error(
        "Escolha o tipo de material (consumo ou permanente) antes de criar a entrada.",
      );
      return;
    }
    if (manualOriginType === "purchase") {
      if (!nfNumber.trim()) {
        toast.error("Informe o número da nota fiscal.");
        return;
      }
      if (!series.trim()) {
        toast.error("Informe a série da nota fiscal.");
        return;
      }
      if (!invoiceDate || !isValidLocalDateInput(invoiceDate)) {
        toast.error("Informe uma data válida de emissão da nota fiscal.");
        return;
      }
      if (manualInvoiceTotalNumber === null || manualInvoiceTotalNumber < 0) {
        toast.error("Informe o valor total válido da nota fiscal.");
        return;
      }
      if (manualAccessKey.trim() && !manualAccessKeyValid) {
        toast.error("A chave de acesso informada precisa conter 44 dígitos e um dígito verificador válido.");
        return;
      }
    }
    for (const [index, item] of items.entries()) {
      if (item.unitCost.trim() && parseMoneyInput(item.unitCost) === null) {
        toast.error(`Informe um custo unitário válido no item ${index + 1}.`);
        return;
      }
      if (manualOriginType === "purchase" && !item.unitCost.trim()) {
        toast.error(`Informe o custo unitário do item ${index + 1}, conforme a nota fiscal.`);
        return;
      }
      const selectedProduct = productOptions.find(
        (product) => product._id === item.productId,
      );
      const catalogUnit = String(selectedProduct?.unitOfMeasure ?? "").trim().toLowerCase();
      const entryUnit = item.unitOfMeasure.trim().toLowerCase();
      if (catalogUnit && entryUnit !== catalogUnit) {
        toast.error(
          `A unidade do item ${index + 1} difere do cadastro do produto (${catalogUnit.toUpperCase()}). Corrija a unidade do produto ou selecione o produto correspondente. O SIGESGD não converte unidades automaticamente.`,
        );
        return;
      }
    }
    const today = todayLocalDateInput();
    if (isFutureLocalDateInput(receivedDate, today)) { toast.error("A data de recebimento não pode ser futura."); return; }
    if (manualOriginType === "purchase" && isFutureLocalDateInput(invoiceDate, today)) { toast.error("A data de emissão da NF-e não pode ser futura."); return; }
    const manualReceivedAt = localDateInputToTimestamp(receivedDate);
    if (manualReceivedAt === null) {
      toast.error("Informe uma data válida de recebimento.");
      return;
    }

    const selectedSupplier =
      manualOriginType === "purchase"
        ? supplierList.find((supplier) => supplier._id === cSupplierId)
        : null;
    if (manualOriginType === "purchase" && !cSupplierId) {
      toast.error("Selecione um fornecedor cadastrado ou use Cadastrar fornecedor nesta tela.");
      return;
    }
    if (manualOriginType === "purchase") {
      const supplierCnpjCheck = compareNfeSupplierCnpj({
        supplierCnpj: selectedSupplier?.cnpj,
        accessKey: manualAccessKeyDigits,
      });
      const supplierCnpjError = nfeSupplierCnpjErrorMessage(supplierCnpjCheck);
      if (supplierCnpjError) {
        toast.error(supplierCnpjError);
        return;
      }
    }
    const originDescription =
      selectedSupplier?.legalName || manualOriginDescription.trim();
    if (!originDescription) {
      toast.error("Informe o fornecedor, doador ou outra origem da entrada.");
      return;
    }
    if (manualDuplicateCheckEnabled) {
      if (manualDuplicate === undefined) {
        toast.info("Aguarde a verificação de duplicidade desta nota.");
        return;
      }
      if (manualDuplicate) {
        toast.error(
          `Esta nota já consta no SIGESGD na entrada ${manualDuplicate.entryNumber}. Não será criada outra entrada.`,
        );
        setDetailsEntryId(String(manualDuplicate._id));
        return;
      }
    }

    setManualSaving(true);
    try {
      const result = await runEntryImport({
        destination: { materialType: manualMaterialType, areaId },
        existingDraft: manualDraft,
        createEntry: async (payload) => {
          const created = await createEntry(payload as any);
          return {
            entryId: created.entryId as string,
            entryNumber: created.entryNumber as string,
            materialType: payload.materialType,
          };
        },
        confirmEntry: async (entryId: string) => {
          await confirmEntry({ entryId: entryId as any });
        },
        payload: {
          receivedAt: manualReceivedAt,
          originType: manualOriginType,
          supplierId: (selectedSupplier?._id || undefined) as any,
          invoiceNumber:
            manualOriginType === "purchase" ? nfNumber.trim() || undefined : undefined,
          invoiceDate:
            manualOriginType === "purchase" ? invoiceDate || undefined : undefined,
          series: manualOriginType === "purchase" ? series.trim() || undefined : undefined,
          accessKey:
            manualOriginType === "purchase" && manualAccessKeyDigits.length === 44
              ? manualAccessKeyDigits
              : undefined,
          totalValue:
            manualOriginType === "purchase" ? manualInvoiceTotalNumber ?? undefined : undefined,
          contractNumber:
            manualOriginType === "purchase" ? cContractNumber.trim() || undefined : undefined,
          documentStorageId: manualDocumentStorageId || undefined,
          purchaseAuthorizationNumber:
            manualOriginType === "purchase" ? cAfNumber || undefined : undefined,
          processNumber:
            manualOriginType === "purchase" ? cProcessNumber || undefined : undefined,
          empenhoNumber:
            manualOriginType === "purchase" ? cEmpenhoNumber || undefined : undefined,
          observation:
            [
              `Origem declarada: ${originDescription}`,
              observation.trim(),
            ]
              .filter(Boolean)
              .join("\n") || undefined,
          items: items.map((item) => ({
            productId: item.productId as any,
            quantity: Number(item.quantity),
            unitOfMeasure: item.unitOfMeasure.trim().toLowerCase(),
            unitCost: item.unitCost.trim()
              ? parseMoneyInput(item.unitCost) ?? undefined
              : undefined,
            totalCost: item.unitCost.trim()
              ? Math.round(Number(item.quantity) * (parseMoneyInput(item.unitCost) ?? 0) * 100) / 100
              : undefined,
            brand: item.brand || undefined,
            model: item.model || undefined,
            specification: item.specification || undefined,
            areaId: (item.areaId || undefined) as any,
            locationId: item.locationId as any,
            photoStorageId: item.photoStorageId || undefined,
            supplierLotNumber: item.supplierLotNumber || undefined,
            materialType: item.materialType || undefined,
          })),
        },
        requiresPatrimonyUnits: entryRequiresPatrimonyUnits(
          items.map((item) => ({ materialType: item.materialType || undefined, quantity: Number(item.quantity) })),
          manualMaterialType || undefined,
        ),
      });

      showImportWarnings(result.warnings);

      if (result.status === "create-failed") {
        toast.error(`Falha ao criar a entrada: ${result.createError}`);
        return;
      }

      setManualDraft(result.draft);

      if (result.status === "awaiting-patrimony-units") {
        setNewEntryOpen(false);
        resetCreateForm();
        setManualDraft(null);
        setPendingPatrimony(result.draft);
        toast.info(
          `Rascunho ${result.draft.entryNumber} criado. Informe as unidades patrimoniais para confirmar a entrada.`,
        );
        return;
      }

      if (result.status === "draft-pending") {
        toast.error(
          `Rascunho ${result.draft.entryNumber} criado, mas a confirmação falhou: ${result.confirmError}. ` +
            "Tente novamente — a entrada já existe e não será duplicada.",
        );
        return;
      }

      toast.success("Entrada registrada e estoque atualizado.");
      setManualDraft(null);
      resetCreateForm();
      setNewEntryOpen(false);
    } catch (error) {
      if (error instanceof NfeDestinationError) {
        toast.error(NFE_DESTINATION_REQUIRED_MESSAGE);
        return;
      }
      toast.error(
        error instanceof Error ? error.message : "Falha ao registrar a entrada.",
      );
    } finally {
      setManualSaving(false);
    }
  };

  const handleConfirmEntry = async (entryId: string) => {
    try {
      await confirmEntry({ entryId: entryId as any });
      toast.success("Entrada confirmada: estoque e lotes atualizados.");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Falha ao confirmar a entrada.",
      );
    }
  };

  const handleManualItemUpdate = (
    index: number,
    field: string,
    value: string,
  ) => {
    setItems((current) =>
      current.map((item, position) =>
        position === index
          ? {
              ...item,
              [field]: field === "quantity" ? Number(value) || 0 : value,
            }
          : item,
      ),
    );
  };

  if (entries === undefined) return <EntriesPageSkeleton />;

  const searchTerm = search.trim().toLowerCase();
  const filteredEntries = (entries ?? []).filter((entry) => {
    if (!searchTerm) return true;
    const supplierName = entry.supplier?.legalName?.toLowerCase() ?? "";
    return (
      entry.entryNumber.toLowerCase().includes(searchTerm) ||
      supplierName.includes(searchTerm) ||
      (entry.invoiceNumber ?? "").toLowerCase().includes(searchTerm) ||
      (entry.accessKey ?? "").includes(searchTerm)
    );
  });

  return (
    <AppShell>
      <div className="space-y-6 max-w-7xl mx-auto">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Entradas</h1>
            <p className="text-sm text-muted-foreground">
              {entries.length} entrada(s) — XML, DANFE/OCR ou manual, sempre com
              conferência antes de afetar o estoque
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setXmlOpen(true)}>
              Importar NF-e XML
            </Button>
            <Button variant="outline" onClick={() => setDanfeOpen(true)}>
              Importar DANFE / PDF / Imagem
            </Button>
            <Button onClick={() => setNewEntryOpen(true)}>Nova Entrada</Button>
          </div>
        </header>

        <div className="relative">
          <Input
            placeholder="Buscar por entrada, fornecedor, NF-e ou chave de acesso..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="max-w-md"
          />
        </div>

        <Table className="border-border/50">
          <TableHeader>
            <TableRow>
              <TableHead>Entrada</TableHead>
              <TableHead>Fornecedor</TableHead>
              <TableHead>NF-e / Série</TableHead>
              <TableHead>Recebida em</TableHead>
              <TableHead className="text-right">Itens</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredEntries.map((entry) => (
              <TableRow key={entry._id}>
                <TableCell className="font-medium">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0 font-medium"
                    aria-label={`Abrir detalhes da entrada ${entry.entryNumber}`}
                    onClick={() => setDetailsEntryId(String(entry._id))}
                  >
                    {entry.entryNumber}
                  </Button>
                </TableCell>
                <TableCell className="min-w-0 max-w-full overflow-hidden">
                  <span className="block min-w-0 truncate">
                    {entry.supplier?.legalName ?? "—"}
                  </span>
                  {entry.supplier?.cnpj ? (
                    <span className="text-xs text-muted-foreground">
                      {`CNPJ: ${formatCnpj(entry.supplier.cnpj)}`}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  {entry.invoiceNumber ?? "—"}
                  {entry.series ? ` / ${entry.series}` : ""}
                </TableCell>
                <TableCell>
                  {new Date(entry.receivedAt).toLocaleDateString("pt-BR")}
                </TableCell>
                <TableCell className="text-right">
                  {entry.items?.length ?? 0}
                </TableCell>
                <TableCell className="text-right">
                  {entry.totalValue ? formatCurrency(entry.totalValue) : "—"}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge
                      variant={entry.status === "confirmed" ? "default" : "secondary"}
                      className="text-[10px]"
                    >
                      {entry.status === "confirmed" ? "Confirmada" : "Rascunho"}
                    </Badge>
                    {isImplementationStockDate(entry.receivedAt) ? (
                      <Badge variant="outline" className="text-[10px]">
                        Estoque de implantação
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  {entry.status === "draft" ? (
                    entry.materialType === "permanent" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          setPendingPatrimony({
                            entryId: entry._id as string,
                            entryNumber: entry.entryNumber,
                            materialType: "permanent",
                          })
                        }
                      >
                        Identificar unidades
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => void handleConfirmEntry(entry._id as any)}
                      >
                        Confirmar
                      </Button>
                    )
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
            {filteredEntries.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8}>
                  <div className="py-10 text-center text-sm text-muted-foreground">
                    Nenhuma entrada encontrada.
                  </div>
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      {/* ── Entrada manual ── */}
      <Dialog
        open={newEntryOpen}
        onOpenChange={(value) => {
          setNewEntryOpen(value);
          if (!value) resetCreateForm();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Nova Entrada</DialogTitle>
            <DialogDescription>
              Registro manual com conferência dos itens antes de afetar o estoque.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <FieldRow label="Tipo de entrada *">
              <Select
                value={manualOriginType || "none"}
                onValueChange={(value) =>
                  setManualOriginType(value === "none" ? "" : (value as ManualEntryOrigin))
                }
              >
                <SelectTrigger className="mt-1 h-10 w-full min-w-0 max-w-full">
                  <SelectValue placeholder="Escolha a origem da entrada" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Escolha a origem da entrada</SelectItem>
                  <SelectItem value="purchase">Compra</SelectItem>
                  <SelectItem value="donation">Doação</SelectItem>
                  <SelectItem value="other">Outra origem (com justificativa)</SelectItem>
                </SelectContent>
              </Select>
            </FieldRow>
            <p className="text-xs text-muted-foreground">
              Devoluções e transferências devem ser registradas nos respectivos fluxos.
              Inventário inicial e ajustes de saldo devem usar os fluxos próprios de inventário e ajuste.
            </p>

            <FieldRow label="Data de recebimento *">
              <Input
                type="date"
                max={todayLocalDateInput()}
                required
                className="min-w-0 flex-1"
                value={receivedDate}
                onChange={(event) => setReceivedDate(event.target.value)}
                aria-invalid={isFutureLocalDateInput(receivedDate)}
              />
              {isFutureLocalDateInput(receivedDate) ? <p className="mt-1 text-xs text-destructive" role="alert">A data de recebimento não pode ser futura.</p> : null}
            </FieldRow>

            <FieldRow
              label={
                manualOriginType === "donation"
                  ? "Doador / origem declarada *"
                  : manualOriginType === "other"
                    ? "Origem / justificativa *"
                    : "Fornecedor / origem declarada *"
              }
            >
              <Input
                className="min-w-0 flex-1"
                value={manualOriginDescription}
                onChange={(event) => setManualOriginDescription(event.target.value)}
                placeholder={
                  manualOriginType === "donation"
                    ? "Nome do doador ou instituição"
                    : manualOriginType === "other"
                      ? "Descreva a origem e a justificativa"
                      : "Nome do fornecedor (ou selecione o cadastro abaixo)"
                }
              />
            </FieldRow>

            {manualOriginType === "purchase" ? (
              <>
                <FieldRow label="Fornecedor cadastrado *">
                  <div className="flex flex-wrap gap-2"><div className="min-w-0 flex-1"><SupplierSelect value={cSupplierId} onChange={setcSupplierId} suppliers={supplierList} /></div>
                    <Button type="button" variant="outline" size="sm" onClick={() => { setSupplierTarget("manual"); setNewSupplierName(manualOriginDescription.trim()); setNewSupplierCnpj(""); setSupplierOpen(true); }}>Cadastrar fornecedor</Button>
                  </div>
                </FieldRow>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FieldRow label="Nº Nota Fiscal *">
                    <Input
                      required
                      className="min-w-0 flex-1"
                      value={nfNumber}
                      onChange={(event) => setNfNumber(event.target.value)}
                      placeholder="000002967"
                    />
                  </FieldRow>
                  <FieldRow label="Série *">
                    <Input
                      required
                      className="min-w-0 flex-1"
                      value={series}
                      onChange={(event) => setSeries(event.target.value)}
                      placeholder="001"
                    />
                  </FieldRow>
                </div>
                <FieldRow
                  label="Data de emissão da NF-e *"
                  tooltip="Data em que a NF-e foi emitida pelo fornecedor."
                >
                  <Input
                    type="date"
                    max={todayLocalDateInput()}
                    required
                    className="min-w-0 flex-1"
                    value={invoiceDate}
                    onChange={(event) => setInvoiceDate(event.target.value)}
                    aria-invalid={isFutureLocalDateInput(invoiceDate)}
                  />
                  {isFutureLocalDateInput(invoiceDate) ? <p className="mt-1 text-xs text-destructive" role="alert">A data de emissão da NF-e não pode ser futura.</p> : null}
                </FieldRow>
                <FieldRow label="Valor total da NF-e *" tooltip="Valor total do documento fiscal. Pode ser diferente da soma dos itens quando há frete, seguro, impostos, descontos ou outras parcelas.">
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">R$</span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      required
                      value={manualInvoiceTotal}
                      onChange={(event) => setManualInvoiceTotal(event.target.value)}
                      placeholder="0,00"
                      className="pl-9"
                      aria-label="Valor total da nota fiscal"
                      aria-invalid={Boolean(manualInvoiceTotal.trim()) && manualInvoiceTotalNumber === null}
                    />
                    {manualInvoiceTotal.trim() && manualInvoiceTotalNumber === null ? (
                      <p className="mt-1 text-xs text-destructive" role="alert">Informe um valor monetário válido, por exemplo 390,00.</p>
                    ) : null}
                  </div>
                </FieldRow>
                <FieldRow label="Chave de acesso da NF-e" tooltip="Campo opcional. Quando disponível, informe os 44 dígitos para reforçar a identificação e a prevenção de duplicidade.">
                  <div>
                    <Input
                      value={manualAccessKey}
                      onChange={(event) => setManualAccessKey(digitsOnly(event.target.value).slice(0, 44))}
                      inputMode="numeric"
                      maxLength={44}
                      placeholder="44 dígitos (opcional)"
                      aria-invalid={Boolean(manualAccessKey) && !manualAccessKeyValid}
                    />
                    {manualAccessKey ? (
                      <p className={`mt-1 text-xs ${manualAccessKeyValid ? "text-emerald-700" : "text-amber-700"}`} role="status">
                        {manualAccessKeyDigits.length} de 44 dígitos
                        {manualAccessKeyDigits.length === 44
                          ? manualAccessKeyValid ? " — chave válida" : " — confira os dígitos"
                          : ""}
                      </p>
                    ) : null}
                  </div>
                </FieldRow>
                {manualDuplicateCheckEnabled && manualDuplicate ? (
                  <DuplicateInvoiceNotice
                    duplicate={manualDuplicate}
                    onOpen={() => setDetailsEntryId(String(manualDuplicate._id))}
                  />
                ) : manualDuplicateCheckEnabled && manualDuplicate === undefined ? (
                  <p className="text-xs text-muted-foreground" role="status">
                    Verificando se esta nota já existe no SIGESGD…
                  </p>
                ) : null}
              </>
            ) : null}

            <FieldRow label="Tipo de material *">
              <Select
                value={manualMaterialType || "none"}
                onValueChange={(value) =>
                  setManualMaterialType(value === "none" ? "" : (value as MaterialType))
                }
              >
                <SelectTrigger className="mt-1 h-10 w-full min-w-0 max-w-full">
                  <SelectValue placeholder="Escolha: consumo ou permanente" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Escolha o tipo de material</SelectItem>
                  <SelectItem value="consumption">
                    {MATERIAL_TYPE_LABELS.consumption}
                  </SelectItem>
                  <SelectItem value="permanent">
                    {MATERIAL_TYPE_LABELS.permanent}
                  </SelectItem>
                </SelectContent>
              </Select>
            </FieldRow>

            <FieldRow label="Área / subestoque padrão">
              <Select
                value={areaId || "none"}
                onValueChange={(value) => setAreaId(value === "none" ? "" : value)}
              >
                <SelectTrigger className="mt-1 h-10 w-full min-w-0 max-w-full">
                  <SelectValue placeholder="Selecionar área padrão" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Definir a área em cada item</SelectItem>
                  {(areas ?? []).map((area) => (
                    <SelectItem key={area._id} value={area._id}>
                      {area.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldRow>

            {manualOriginType === "purchase" ? (
              <>
                <FieldRow label="Número da AF">
                  <Input
                    className="min-w-0 flex-1"
                    value={cAfNumber}
                    onChange={(event) => setCAfNumber(event.target.value)}
                    placeholder="2386/2026"
                  />
                </FieldRow>
                <FieldRow label="Número do Processo Administrativo">
                  <Input
                    className="min-w-0 flex-1"
                    value={cProcessNumber}
                    onChange={(event) => setCProcessNumber(event.target.value)}
                  />
                </FieldRow>
                <FieldRow label="Número do Empenho">
                  <Input
                    className="min-w-0 flex-1"
                    value={cEmpenhoNumber}
                    onChange={(event) => setCEmpenhoNumber(event.target.value)}
                    placeholder="8380/2026"
                  />
                </FieldRow>
                <FieldRow label="Número do Contrato">
                  <Input
                    className="min-w-0 flex-1"
                    value={cContractNumber}
                    onChange={(event) => setCContractNumber(event.target.value)}
                    placeholder="Número/ano do contrato (quando houver)"
                  />
                </FieldRow>
              </>
            ) : null}

            <FieldRow label="Documento comprobatório">
              <FileUpload
                storageId={manualDocumentStorageId}
                onUpload={setManualDocumentStorageId}
                onRemove={() => setManualDocumentStorageId("")}
                accept=".pdf,application/pdf,image/*"
                label="Anexe a nota, recibo, termo de doação ou outro comprovante"
              />
            </FieldRow>

            <FieldRow label="Observação">
              <Input
                className="min-w-0 flex-1"
                value={observation}
                onChange={(event) => setObservation(event.target.value)}
                placeholder="Informações complementares"
              />
            </FieldRow>

            <NewEntryItemsEditor
              items={items}
              products={productOptions}
              locations={locationList}
              areas={(areas ?? []).map((area) => ({ _id: area._id, name: area.name }))}
              defaultAreaName={(areas ?? []).find((area) => area._id === areaId)?.name}
              disableAreaSelection={Boolean(manualDraft)}
              requireUnitCost={manualOriginType === "purchase"}
              onUpdateItem={handleManualItemUpdate}
              onAddItem={() => setItems((current) => [...current, emptyEntryItem()])}
              onRemoveItem={(index) =>
                setItems((current) => current.filter((_, position) => position !== index))
              }
              onNewProduct={(index) => openQuickProductForManualItem(index ?? 0)}
            />
            {manualOriginType === "purchase" ? (
              <div className="rounded-lg border p-3 space-y-1 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">{manualItemCostSummary.allPriced ? "Soma dos itens (quantidade × custo unitário)" : "Subtotal parcial dos itens"}</span>
                  <strong>{formatCurrency(manualItemCostSummary.subtotal)}</strong>
                </div>
                {manualInvoiceTotalNumber !== null && manualItemCostSummary.allPriced ? (
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground">Valor total da NF-e</span>
                      <strong>{formatCurrency(manualInvoiceTotalNumber)}</strong>
                    </div>
                    {manualInvoiceDifference !== null && Math.abs(manualInvoiceDifference) > 0.009 ? (
                      <p className="text-xs text-amber-700" role="status">
                        {manualInvoiceDifference > 0
                          ? `O total da nota está ${formatCurrency(Math.abs(manualInvoiceDifference))} acima da soma dos itens.`
                          : `A soma dos itens está ${formatCurrency(Math.abs(manualInvoiceDifference))} acima do total da nota.`}
                        {" "}A diferença pode decorrer de frete, seguro, impostos, descontos ou outras parcelas. Confira os valores no documento antes de registrar.
                      </p>
                    ) : (
                      <p className="text-xs text-emerald-700" role="status">
                        A soma dos itens confere com o valor total informado da nota.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Preencha o custo unitário de todos os itens e o valor total da nota para concluir a conferência.
                  </p>
                )}
              </div>
            ) : null}
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setNewEntryOpen(false);
                resetCreateForm();
              }}
            >
              Cancelar
            </Button>
            <Button
              onClick={() => void handleCreateDraft()}
              disabled={
                manualSaving ||
                (manualDuplicateCheckEnabled &&
                  (manualDuplicate === undefined || manualDuplicate !== null))
              }
            >
              {manualSaving
                ? "Registrando…"
                : manualDuplicateCheckEnabled && manualDuplicate === undefined
                  ? "Verificando nota…"
                  : manualDuplicate
                    ? "Nota já cadastrada"
                    : "Confirmar e registrar entrada"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Importação de XML ── */}
      <Dialog open={xmlOpen} onOpenChange={setXmlOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Importar NF-e XML</DialogTitle>
            <DialogDescription>
              O XML é o caminho preferencial: campos e itens vêm estruturados no
              arquivo.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input
              ref={xmlInputRef}
              type="file"
              accept="application/xml,.xml"
              className="hidden"
              onChange={handleNfeFile}
            />
            <Button variant="outline" onClick={() => xmlInputRef.current?.click()}>
              Selecionar XML da NF-e
            </Button>
            <p className="text-xs text-muted-foreground">
              O arquivo é interpretado localmente e os dados entram na conferência —
              nada é criado sem a sua confirmação.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setXmlOpen(false)}>
              Cancelar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Leitura de DANFE/PDF/imagem ── */}
      <DanfeImportDialog
        open={danfeOpen}
        onClose={() => {
          setDanfeResumeMode(false);
          setDanfeOpen(false);
        }}
        preserveStateOnOpen={danfeResumeMode}
        onResumeConference={danfeResumeMode ? handleResumeNfeConference : undefined}
        suppliers={supplierList}
        onImport={handleDanfeImport}
        onFile={setDanfeFile}
      />

      {/* ── Conferência da NF-e ── */}
      {nfeOpen ? (
        <Dialog
          open={nfeOpen}
          onOpenChange={(value) => {
            if (value) setNfeOpen(true);
            else cancelNfeConference();
          }}
        >
          <DialogContent
            className="max-h-[90vh] overflow-y-auto sm:max-w-5xl"
            /* R31.9: o fechamento é só EXPLÍCITO (Cancelar, X, Esc). Um
               pointer-down fora do diálogo — inclusive sobre o toast que o
               próprio clique dispara, renderizado em portal próprio fora da
               camada do Radix — não pode encerrar a conferência. */
            onPointerDownOutside={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
          >
            {nfeDuplicateCheckEnabled && nfeDuplicate ? (
              <DuplicateInvoiceNotice
                duplicate={nfeDuplicate}
                onOpen={() => setDetailsEntryId(String(nfeDuplicate._id))}
              />
            ) : nfeDuplicateCheckEnabled && nfeDuplicate === undefined ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-md border-2 border-red-500 border-l-4 border-l-red-700 bg-red-50 p-3 text-sm text-red-950"
              >
                <p className="font-bold uppercase tracking-wide text-red-800">
                  Verificação de duplicidade em andamento
                </p>
                <p className="mt-1 text-xs font-medium text-red-800">
                  Aguarde a conferência desta nota fiscal. O sistema verificará se ela já está
                  registrada antes de liberar o avanço.
                </p>
              </div>
            ) : null}
            {nfeStep === "summary" ? (
              <>
                {nfeDraft ? (
                  <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs text-amber-900">
                    <p>
                      Rascunho <span className="font-mono font-medium">{nfeDraft.entryNumber}</span>{" "}
                      criado e ainda NÃO confirmado — nada foi somado ao estoque.
                    </p>
                    <p className="text-[11px]">
                      Os itens já foram gravados neste rascunho: qualquer correção feita agora na
                      conferência não altera o rascunho existente.
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      disabled={nfeConfirming}
                      onClick={() => void handleConfirmImport()}
                    >
                      Confirmar rascunho existente
                    </Button>
                  </div>
                ) : null}
                <div
                  className="mb-3 rounded-md border bg-muted/30 px-3 py-3 text-xs text-muted-foreground space-y-2"
                  aria-label="Distribuição e destino da entrada"
                >
                  <div>
                    <span className="font-medium text-foreground">Tipo de material: </span>
                    {nfeDestinationOverview.materialTypeLabel}
                  </div>
                  <div>
                    <span className="font-medium text-foreground">
                      Área padrão para itens sem área específica:{" "}
                    </span>
                    {nfeDestinationOverview.defaultAreaLabel}
                  </div>
                  <div className="space-y-1">
                    <p className="font-medium text-foreground">
                      Destinos já informados nos itens:
                    </p>
                    {nfeDestinationOverview.itemDestinations.length > 0 ? (
                      <ul className="list-disc pl-5 space-y-1">
                        {nfeDestinationOverview.itemDestinations.map((destination) => (
                          <li key={`${destination.areaName}|${destination.locationName}`}>
                            Item(ns) {destination.itemNumbers.join(", ")}:{" "}
                            <span className="font-medium text-foreground">
                              {destination.areaName} · {destination.locationName}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>Nenhum destino individual informado nos itens.</p>
                    )}
                  </div>
                  <p className="text-[11px]">
                    A área padrão só será aplicada aos itens que não tiverem uma área própria.
                    Os destinos individuais acima serão preservados.
                  </p>
                </div>
                <NfeEntrySummary
                  summary={nfeSummary}
                  onBack={handleBackToProducts}
                  onConfirm={() => void handleConfirmImport()}
                  confirming={nfeConfirming}
                />
              </>
            ) : (
              <>
            <DialogHeader>
              <DialogTitle>
                Conferir NF-e{nfe.number ? ` ${nfe.number}` : ""}
              </DialogTitle>
              <DialogDescription>
                {nfeObservation ||
                  "Revise os dados e associe os itens a produtos antes de confirmar."}
              </DialogDescription>
            </DialogHeader>

            {nfe.items.length > 0 &&
            (nfe.items[0].ncm !== undefined || nfe.items[0].cst != null) ? (
              <div className="flex flex-wrap items-center gap-2">
                {nfe.items[0].ncm !== undefined ? (
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    NCM {nfe.items[0].ncm}
                  </Badge>
                ) : null}
                {/* Separador texto: NCM e CST nunca ficam colados no cópia. */}
                {nfe.items[0].ncm !== undefined && nfe.items[0].cst != null ? (
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·
                  </span>
                ) : null}
                {nfe.items[0].cst != null ? (
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    CST {nfe.items[0].cst}
                  </Badge>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-4">
              <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                Origem: {sourceLabel}. Nada é criado sem a sua confirmação.
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">Número da NF-e</Label>
                  <p className="mt-1 text-sm min-w-0 max-w-full overflow-hidden break-words">
                    {nfe.number || "—"}
                  </p>
                </div>
                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">Série</Label>
                  <p className="mt-1 text-sm min-w-0 max-w-full overflow-hidden break-words">
                    {nfe.series || "—"}
                  </p>
                </div>
                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">
                    Data de emissão da NF-e
                  </Label>
                  <p className="mt-1 text-sm min-w-0 max-w-full overflow-hidden break-words">
                    {formatIsoDateBrazilian(nfe.emissionDate)}
                  </p>
                </div>

                <div className="col-span-1 sm:col-span-3">
                  <Label className="text-muted-foreground">
                    Identificadores fiscais
                  </Label>
                  <div className="mt-1 space-y-2">
                    <div className="min-w-0 max-w-full overflow-hidden">
                      <span className="block text-xs text-muted-foreground">
                        Itens da nota:
                      </span>
                      <p className="font-mono font-medium">{nfe.items.length}</p>
                    </div>
                    <div className="min-w-0 max-w-full overflow-hidden">
                      <span className="block text-xs text-muted-foreground">
                        Código do item (fornecedor):
                      </span>
                      <p className="font-mono font-medium break-all">
                        {nfe.items[0]?.code || "—"}
                      </p>
                    </div>
                  </div>
                </div>

                <div
                  id="nfe-af-field"
                  className="min-w-0 max-w-full overflow-hidden space-y-2"
                >
                  <Label className="text-muted-foreground">
                    Autorização de Fornecimento (AF) *
                  </Label>
                  <Input
                    className="mt-1 h-10 w-full min-w-0 max-w-full"
                    value={nfeAfNumber}
                    disabled={nfeAfNotApplicable}
                    placeholder="Ex.: 2224/2026"
                    onChange={(event) => {
                      setNfeAfNumber(event.target.value);
                      if (event.target.value.trim()) setNfeAfNotApplicable(false);
                    }}
                  />
                  <label className="flex items-start gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={nfeAfNotApplicable}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setNfeAfNotApplicable(checked);
                        if (checked) setNfeAfNumber("");
                      }}
                    />
                    <span>Esta compra não possui AF (declaração do operador).</span>
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    Confira este número no documento da compra. A leitura OCR pode não identificar a AF.
                  </p>
                </div>
                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">
                    Número do Processo Administrativo
                  </Label>
                  <Input
                    className="mt-1 h-10 w-full min-w-0 max-w-full"
                    value={nfeProcessNumber}
                    onChange={(event) => setNfeProcessNumber(event.target.value)}
                  />
                </div>
                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">Número do Empenho</Label>
                  <Input
                    className="mt-1 h-10 w-full min-w-0 max-w-full"
                    value={nfeEmpenhoNumber}
                    onChange={(event) => setNfeEmpenhoNumber(event.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-muted-foreground">Fornecedor</Label>
                  <SupplierSelect
                    value={nfeSupplierId}
                    onChange={(supplierId) => {
                      // Escolha manual do operador encerra a ambiguidade.
                      setNfeSupplierId(supplierId);
                      setNfeSupplierAmbiguity(null);
                    }}
                    suppliers={supplierList}
                  />
                  {nfeSupplier ? (
                    <div className="min-w-0 space-y-0.5">
                      {/* Razão social e CNPJ em linhas de bloco distintas —
                          nunca compartilham um flex (R31.8 §2). */}
                      <p className="text-sm min-w-0 max-w-full break-words">
                        Fornecedor identificado: {nfeSupplier.legalName}
                      </p>
                      {nfeSupplier.cnpj ? (
                        <p className="font-mono text-xs text-muted-foreground">
                          CNPJ {formatCnpj(nfeSupplier.cnpj)}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          CNPJ pendente de conferência
                        </p>
                      )}
                    </div>
                  ) : nfeSupplierAmbiguity ? (
                    <div className="min-w-0 space-y-0.5">
                      {/* Ambiguidade NÃO é "fornecedor não cadastrado": o
                          cadastro existe, mas o vínculo automático foi
                          bloqueado. O seletor acima continua disponível. */}
                      <p className="text-sm text-amber-700 min-w-0 max-w-full break-words">
                        {nfeSupplierAmbiguity}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Associação automática bloqueada — confira os cadastros no
                        seletor acima.
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-amber-700">
                        Fornecedor não cadastrado
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleStartSupplierCreate}
                      >
                        Cadastrar fornecedor
                      </Button>
                    </div>
                  )}
                </div>

                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">Chave de acesso</Label>
                  <Input
                    className="mt-1 h-10 w-full min-w-0 max-w-full font-mono"
                    value={nfeAccessKey}
                    onChange={(event) =>
                      setNfeAccessKey(digitsOnly(event.target.value).slice(0, 44))
                    }
                    inputMode="numeric"
                    placeholder="Chave pendente de conferência"
                  />
                  {nfeAccessKeyDigits ? (
                    <p
                      className="mt-1 font-mono text-xs break-all text-muted-foreground"
                      aria-label="Chave de acesso no formato impresso na DANFE"
                    >
                      {nfeAccessKeyDigits.length === 44
                        ? formatAccessKeyPrint(nfeAccessKeyDigits)
                        : nfeAccessKeyDigits}
                    </p>
                  ) : null}
                  <p
                    className={`mt-1 text-xs break-words ${
                      nfeAccessKeyValid
                        ? "text-emerald-700"
                        : nfeAccessKeyDigits
                          ? "text-amber-700"
                          : "text-muted-foreground"
                    }`}
                  >
                    {nfeAccessKeyDigits
                      ? nfeAccessKeyDigits.length !== 44
                        ? `${nfeAccessKeyDigits.length} de 44 dígitos — informe a chave completa lida na DANFE.`
                        : nfeAccessKeyValid
                          ? "44 dígitos e dígito verificador VÁLIDOS — confira o valor impresso na DANFE antes de confirmar."
                          : "44 dígitos informados, mas o dígito verificador NÃO confere — confira a chave impressa na DANFE."
                      : "Chave pendente de conferência — informe os 44 dígitos lidos na DANFE."}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleCopyAccessKey()}
                    >
                      <Copy className="h-3 w-3" /> Copiar chave (44 dígitos)
                    </Button>
                    <span className="text-xs text-muted-foreground">
                      {nfeAccessKeyDigits.length} de 44 dígitos
                      {nfeAccessKeyDigits.length === 44
                        ? nfeAccessKeyValid
                          ? " · DV válido"
                          : " · DV inválido"
                        : ""}
                    </span>
                  </div>
                </div>

                <div className="min-w-0 max-w-full overflow-hidden">
                  <Label className="text-muted-foreground">Observação</Label>
                  <Input
                    className="mt-1 h-10 w-full min-w-0 max-w-full"
                    value={nfeObservation}
                    onChange={(event) => setNfeObservation(event.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2" id="nfe-review-items">
                <h4 className="text-sm font-medium">
                  Itens da NF-e ({nfeItems.length})
                </h4>
                <NfeReviewTable
                  items={nfeItems}
                  products={productOptions}
                  locations={locationList}
                  areas={(areas ?? []).map((area) => ({ _id: area._id, name: area.name }))}
                  defaultAreaName={(areas ?? []).find((area) => area._id === nfeDestination.areaId)?.name}
                  disableAreaSelection={Boolean(nfeDraft)}
                  documentTotal={nfe.totalValue}
                  productsTotal={nfe.productsTotal}
                  onRemove={(index) =>
                    setNfeItems((current) => current.filter((_, position) => position !== index))
                  }
                  onUpdate={(index, patch) =>
                    setNfeItems((current) =>
                      current.map((row, position) =>
                        position === index ? { ...row, ...patch } : row,
                      ),
                    )
                  }
                  onNewProduct={openQuickProductForRow}
                  sourceLabel={sourceLabel}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 h-8"
                  onClick={() => {
                    const firstPending = nfeItems.findIndex(
                      (row) => row.matchStatus !== "found",
                    );
                    openQuickProductForRow(firstPending >= 0 ? firstPending : 0);
                  }}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Cadastrar novo produto
                </Button>

                {quickProductOpen && quickProductItemIndex != null ? (
                  <QuickProductForm
                    open={quickProductOpen}
                    onClose={cancelQuickProduct}
                    onOpenChange={(value) => {
                      if (value) {
                        setQuickProductOpen(true);
                      } else cancelQuickProduct();
                    }}
                    targetIndex={quickProductItemIndex}
                    form={quickProductForm}
                    onFormChange={(patch) =>
                      setQuickProductForm((previous) => ({ ...previous, ...patch }))
                    }
                    loading={quickProductLoading}
                    categories={categories ?? []}
                    onSave={handleQuickProductSave}
                    onCancel={cancelQuickProduct}
                    onCreateCategory={handleQuickProductCategorySave}
                    newCategoryName={newCategoryName}
                    onNewCategoryNameChange={setNewCategoryName}
                    categoryOpen={categoryOpen}
                    onCategoryOpenChange={(value) => {
                      setCategoryOpen(value);
                      if (!value) setNewCategoryName("");
                    }}
                  />
                ) : null}
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-3">
              {sourceLabel === "DANFE/OCR" && !nfeDraft ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBackToDanfeReview}
                >
                  <ArrowLeft className="mr-1 h-4 w-4" />
                  Voltar à leitura da DANFE
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                onClick={cancelNfeConference}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={handleAdvanceToSummary}
                disabled={
                  nfeDuplicateCheckEnabled &&
                  (nfeDuplicate === undefined || nfeDuplicate !== null)
                }
              >
                {nfeDuplicateCheckEnabled && nfeDuplicate === undefined
                  ? "Verificando nota…"
                  : nfeDuplicate
                    ? "Nota já cadastrada"
                    : "Avançar para resumo"}
              </Button>
            </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      ) : null}

      <EntryDetailsDialog
        entryId={detailsEntryId}
        onClose={() => setDetailsEntryId(null)}
      />

      {quickProductMode === "manual" ? (
        <QuickProductForm open={quickProductOpen} onClose={cancelQuickProduct} onOpenChange={(value) => value ? setQuickProductOpen(true) : cancelQuickProduct()} targetIndex={quickProductItemIndex ?? 0} form={quickProductForm} onFormChange={(patch) => setQuickProductForm((previous) => ({ ...previous, ...patch }))} loading={quickProductLoading} categories={categories ?? []} onSave={handleQuickProductSave} onCancel={cancelQuickProduct} onCreateCategory={handleQuickProductCategorySave} newCategoryName={newCategoryName} onNewCategoryNameChange={setNewCategoryName} categoryOpen={categoryOpen} onCategoryOpenChange={setCategoryOpen} />
      ) : null}

      {/* ── Cadastro inline de fornecedor (mesmo formulário completo) ── */}
      <SupplierForm
        open={supplierOpen}
        onOpenChange={setSupplierOpen}
        mode="create"
        supplierId={null}
        preFilled={
          newSupplierName || newSupplierCnpj
            ? { legalName: newSupplierName, cnpj: newSupplierCnpj }
            : null
        }
        onCreated={handleSupplierCreated}
      />

      {/* ── D1: destino da entrada (tipo de material + área/subestoque) ── */}
      <NfeDestinationDialog
        open={destinationOpen}
        onOpenChange={setDestinationOpen}
        areas={(areas ?? []).map((area) => ({ id: area._id, name: area.name }))}
        supplierName={nfeSupplier?.legalName ?? nfe.emitterName}
        supplierCnpj={nfeSupplier?.cnpj ?? nfe.emitterCnpj}
        invoiceNumber={nfe.number}
        invoiceDate={nfe.emissionDate}
        hasImportedXml={Boolean(nfeXmlFile || nfeStoredDocuments.xmlStorageId)}
        hasDanfePdf={Boolean(danfeFile || nfeStoredDocuments.documentStorageId)}
        itemCount={nfeItems.length}
        receivedDate={nfeReceivedDate}
        onReceivedDateChange={setNfeReceivedDate}
        initialMaterialType={nfeDestination.materialType}
        initialAreaId={nfeDestination.areaId ?? ""}
        onConfirm={handleDestinationConfirm}
      />

      {/* ── D1: identificação patrimonial da entrada permanente ── */}
      <EntryPatrimonyDialog
        open={pendingPatrimony !== null}
        entryId={pendingPatrimony?.entryId ?? null}
        entryNumber={pendingPatrimony?.entryNumber}
        products={productOptions.map((product) => ({
          _id: product._id,
          name: product.name,
          hasSerial: product.hasSerial,
        }))}
        locations={locationList.map((location) => ({
          _id: location._id,
          name: location.name,
        }))}
        organizations={(organizations ?? []) as any}
        onClose={() => setPendingPatrimony(null)}
        onConfirmed={() => {
          setPendingPatrimony(null);
          setNfe(EMPTY_NFE);
          setNfeReceivedDate("");
          setNfeItems([]);
          setNfeDraft(null);
          setNfeStoredDocuments({});
          setNfeDestination({ materialType: null, areaId: null });
          setNfeStep("products");
          setManualDraft(null);
        }}
      />
    </AppShell>
  );
}

export default EntriesPage;
