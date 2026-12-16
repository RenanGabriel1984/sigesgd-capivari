import { query, mutation } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { resolveEntryItemMaterialType, validateEntryUnits } from "../lib/material-types";
import {
  duplicateInvoiceMessage,
  entryInvoiceFingerprint,
  findDuplicateInvoice,
  normalizeAccessKey,
  normalizeInvoiceNumber,
} from "../lib/entry-duplicates";
import { requirePermission } from "./rbac";
import { getOptionalSingleValidGlobalStock, validateUniqueScopedStockRows } from "../lib/stock-read-integrity";
import { assertProductLedgerConsistent, assertProductReservationConsistent, recordLotMovementAllocations } from "./lotLocationLedger";
import { resolveEntryItemAreaId } from "../lib/entry-area-classification";
import { compareNfeSupplierCnpj, nfeSupplierCnpjErrorMessage } from "../lib/nfe-supplier-cnpj";

type UserRole = "admin" | "stock_manager" | "director" | "secretary" | "technician" | "patrimony_manager";

async function requireUser(ctx: any) {
  // Consultar entradas é distinto de consultar o saldo do estoque.
  // Somente perfis com entries.view podem ler notas, fornecedores e itens recebidos.
  return requirePermission(ctx, "entries.view", { entity: "entries" });
}

async function requireStockManagerOrAdmin(ctx: any) {
  // RBAC central: operação de entradas (criar/confirmar/editar/estornar).
  return requirePermission(ctx, "entries.create", { entity: "entries" });
}

/**
 * Localiza uma entrada que já representa a MESMA nota (D5).
 *
 * A regra de comparação vive em `src/lib/entry-duplicates.ts` (testável); aqui
 * ficam apenas as consultas:
 *   • chave de acesso → índice exato `by_access_key`;
 *   • impressão digital fornecedor+número+série → `by_invoice_fingerprint`
 *     (entradas novas);
 *   • histórico anterior ao índice → janela recente por data, para que a
 *     proteção também valha contra notas registradas antes desta correção.
 *
 * Toda leitura abaixo entra no conjunto de leitura da mutation: duas criações
 * concorrentes da mesma nota disputam o mesmo range e o Convex serializa a
 * segunda (ela reavalia e enxerga a entrada recém-criada).
 */
async function findExistingInvoice(
  ctx: any,
  probe: {
    accessKey?: string | null;
    invoiceNumber?: string | null;
    series?: string | null;
    supplierId?: string | null;
  },
  options: { excludeId?: string } = {},
) {
  const accessKey = normalizeAccessKey(probe.accessKey);
  const fingerprint = entryInvoiceFingerprint(probe);
  const candidates: any[] = [];

  if (accessKey) {
    const byKey = await ctx.db
      .query("entries")
      .withIndex("by_access_key", (q: any) => q.eq("accessKey", accessKey))
      .collect();
    candidates.push(...byKey);
  }

  if (fingerprint) {
    const byFingerprint = await ctx.db
      .query("entries")
      .withIndex("by_invoice_fingerprint", (q: any) => q.eq("invoiceFingerprint", fingerprint))
      .collect();
    candidates.push(...byFingerprint);
  }

  if (normalizeInvoiceNumber(probe.invoiceNumber)) {
    const recent = await ctx.db
      .query("entries")
      .withIndex("by_date")
      .order("desc")
      .take(400);
    candidates.push(...recent);
  }

  return findDuplicateInvoice(
    candidates,
    {
      accessKey: accessKey || undefined,
      invoiceNumber: probe.invoiceNumber,
      series: probe.series,
      supplierId: probe.supplierId,
    },
    options,
  );
}

/** Generate sequential entry number: ENT-ANO-SEQUENCIAL */
async function generateEntryNumber(ctx: any): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `ENT-${year}-`;
  const existing = await ctx.db.query("entries").withIndex("by_number", (q: any) => q.gte("entryNumber", prefix)).collect();
  const maxNum = existing.reduce((max: number, e: any) => {
    const match = e.entryNumber.match(/^ENT-\d{4}-(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      return num > max ? num : max;
    }
    return max;
  }, 0);
  return `ENT-${year}-${String(maxNum + 1).padStart(6, "0")}`;
}

/** Generate sequential lot number: LOT-ANO-SEQUENCIAL */
async function generateLotNumber(ctx: any): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `LOT-${year}-`;
  const existing = await ctx.db.query("lots").withIndex("by_number", (q: any) => q.gte("lotNumber", prefix)).collect();
  const maxNum = existing.reduce((max: number, l: any) => {
    const match = l.lotNumber.match(/^LOT-\d{4}-(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      return num > max ? num : max;
    }
    return max;
  }, 0);
  return `LOT-${year}-${String(maxNum + 1).padStart(6, "0")}`;
}

// ─── Queries ─────────────────────────────────────────────────────────────────

export const list = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    const entries = await ctx.db.query("entries").withIndex("by_date").order("desc").take(100);
    return Promise.all(entries.map(async (e: any) => {
      const responsible = await ctx.db.get(e.responsibleUserId);
      const supplier = e.supplierId ? await ctx.db.get(e.supplierId) : null;
      const items = await ctx.db.query("entryItems").withIndex("by_entry", (q: any) => q.eq("entryId", e._id)).collect();
      const itemsWithProduct = await Promise.all(items.map(async (item: any) => {
        const product = await ctx.db.get(item.productId);
        const location = item.locationId ? await ctx.db.get(item.locationId) : null;
        const effectiveAreaId = resolveEntryItemAreaId<Id<"stockAreas">>(
          item.areaId as Id<"stockAreas"> | undefined,
          e.areaId as Id<"stockAreas"> | undefined,
        );
        const area = effectiveAreaId ? await ctx.db.get(effectiveAreaId as Id<"stockAreas">) : null;
        const units = await ctx.db.query("entryItemUnits").withIndex("by_entryItem", (q: any) => q.eq("entryItemId", item._id)).collect();
        return { ...item, product, location, area, effectiveAreaId, units };
      }));
      const area = e.areaId ? await ctx.db.get(e.areaId) : null;
      return { ...e, responsible, supplier, area, items: itemsWithProduct };
    }));
  },
});

/**
 * Prévia de duplicidade para os formulários de entrada.
 *
 * É somente leitura e reutiliza exatamente a mesma consulta/regra de
 * entries.create e entries.confirm. A interface usa o retorno para avisar e
 * abrir o registro existente; a garantia definitiva continua nas mutations.
 */
export const checkDuplicate = query({
  args: {
    accessKey: v.optional(v.string()),
    invoiceNumber: v.optional(v.string()),
    series: v.optional(v.string()),
    supplierId: v.optional(v.id("suppliers")),
  },
  handler: async (ctx, args) => {
    await requireUser(ctx);

    const accessKey = normalizeAccessKey(args.accessKey);
    if (!accessKey && !normalizeInvoiceNumber(args.invoiceNumber)) return null;

    const existing = await findExistingInvoice(ctx, {
      accessKey: accessKey || undefined,
      invoiceNumber: args.invoiceNumber,
      series: args.series,
      supplierId: args.supplierId,
    });
    if (!existing) return null;

    const supplier: { legalName?: string } | null = existing.supplierId
      ? (await ctx.db.get(existing.supplierId)) as { legalName?: string }
      : null;

    return {
      _id: existing._id,
      entryNumber: existing.entryNumber,
      status: existing.status,
      invoiceNumber: existing.invoiceNumber ?? null,
      series: existing.series ?? null,
      receivedAt: existing.receivedAt,
      totalValue: existing.totalValue ?? null,
      supplierName: supplier?.legalName ?? null,
    };
  },
});

export const get = query({
  args: { entryId: v.id("entries") },
  handler: async (ctx, args) => {
    await requireUser(ctx);
    const entry = await ctx.db.get(args.entryId);
    if (!entry) return null;
    const responsible = await ctx.db.get(entry.responsibleUserId);
    const supplier = entry.supplierId ? await ctx.db.get(entry.supplierId) : null;
    const items = await ctx.db.query("entryItems").withIndex("by_entry", (q: any) => q.eq("entryId", entry._id)).collect();
    const itemsWithProduct = await Promise.all(items.map(async (item: any) => {
      const product = await ctx.db.get(item.productId);
      const location = item.locationId ? await ctx.db.get(item.locationId) : null;
      const effectiveAreaId = resolveEntryItemAreaId<Id<"stockAreas">>(
        item.areaId as Id<"stockAreas"> | undefined,
        entry.areaId,
      );
      const area = effectiveAreaId ? await ctx.db.get(effectiveAreaId as Id<"stockAreas">) : null;
      const units = await ctx.db.query("entryItemUnits").withIndex("by_entryItem", (q: any) => q.eq("entryItemId", item._id)).collect();
      const unitsWithAssets = await Promise.all(units.map(async (unit: any) => {
        const asset: any = unit.assetId ? await ctx.db.get(unit.assetId) : null;
        return {
          ...unit,
          asset: asset ? {
            _id: asset._id,
            assetType: asset.assetType,
            patrimonyNumber: asset.patrimonyNumber ?? null,
            serialNumber: asset.serialNumber ?? null,
            manufacturer: asset.manufacturer ?? null,
            model: asset.model ?? null,
          } : null,
        };
      }));
      return { ...item, product, location, area, effectiveAreaId, units: unitsWithAssets };
    }));
    const lots = await ctx.db.query("lots").withIndex("by_entry", (q: any) => q.eq("entryId", entry._id)).collect();
    const area = entry.areaId ? await ctx.db.get(entry.areaId) : null;
    return { ...entry, responsible, supplier, area, items: itemsWithProduct, lots };
  },
});

export const getByLot = query({
  args: { lotNumber: v.string() },
  handler: async (ctx, args) => {
    await requireUser(ctx);
    const lot = await ctx.db.query("lots").withIndex("by_number", (q) => q.eq("lotNumber", args.lotNumber)).first();
    if (!lot) return null;
    const product = await ctx.db.get(lot.productId);
    const entry = await ctx.db.get(lot.entryId);
    const supplier = lot.supplierId ? await ctx.db.get(lot.supplierId) : null;
    return { ...lot, product, entry, supplier };
  },
});

// ─── Mutations ───────────────────────────────────────────────────────────────

/** Create a draft entry (multiple items). Does NOT modify stock. */
export const create = mutation({
  args: {
    receivedAt: v.number(),
    originType: v.union(
      v.literal("purchase"), v.literal("donation"), v.literal("transfer"),
      v.literal("return"), v.literal("initial_inventory"), v.literal("other")
    ),
    supplierId: v.optional(v.id("suppliers")),
    invoiceNumber: v.optional(v.string()),
    invoiceDate: v.optional(v.string()),
    purchaseAuthorizationNumber: v.optional(v.string()),
    processNumber: v.optional(v.string()),
    empenhoNumber: v.optional(v.string()),
    contractNumber: v.optional(v.string()),
    observation: v.optional(v.string()),
    documentStorageId: v.optional(v.string()),
    // ── NF-e importada (XML/DANFE) ──
    accessKey: v.optional(v.string()),
    // Usado somente para validar a identidade fiscal do fornecedor no recebimento.
    emitterCnpj: v.optional(v.string()),
    series: v.optional(v.string()),
    totalValue: v.optional(v.number()),
    xmlStorageId: v.optional(v.string()),
    importedFromXml: v.optional(v.boolean()),
    // ── Classificação da entrada — OBRIGATÓRIA (D1) ──
    // Sem esta escolha a entrada não é criada: o sistema não presume que toda
    // entrada é material de consumo. Entradas históricas continuam com o campo
    // opcional no schema; a obrigatoriedade vale para novas criações.
    materialType: v.union(v.literal("consumption"), v.literal("permanent")),
    // ── Área/Subestoque de destino — ESCOLHA do usuário (nunca derivada
    // automaticamente do fornecedor nem da categoria) ──
    areaId: v.optional(v.id("stockAreas")),
    items: v.array(v.object({
      productId: v.id("products"),
      quantity: v.number(),
      unitOfMeasure: v.string(),
      unitCost: v.optional(v.number()),
      totalCost: v.optional(v.number()),
      brand: v.optional(v.string()),
      model: v.optional(v.string()),
      specification: v.optional(v.string()),
      areaId: v.optional(v.id("stockAreas")),
      locationId: v.optional(v.id("storageLocations")),
      photoStorageId: v.optional(v.string()),
      supplierLotNumber: v.optional(v.string()),
      observation: v.optional(v.string()),
      // ── Identificadores originais da NF-e ──
      supplierCode: v.optional(v.string()),
      documentSerialNumbers: v.optional(v.array(v.string())),
      documentSerialNumbersSource: v.optional(v.union(v.literal("danfe_ocr"), v.literal("manual"))),
      ncm: v.optional(v.string()),
      cfop: v.optional(v.string()),
      ean: v.optional(v.string()),
      matchSource: v.optional(v.string()),
      matchScore: v.optional(v.number()),
      associationType: v.optional(v.string()),
      materialType: v.optional(v.union(v.literal("consumption"), v.literal("permanent"))),
    })),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);

    if (args.items.length === 0) throw new Error("A entrada deve ter pelo menos um item");

    // Segunda barreira: nenhuma entrada nova pode registrar datas futuras.
    const todayInBrazil = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
    if (!Number.isFinite(args.receivedAt)) throw new Error("A data de recebimento é inválida.");
    const receivedDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date(args.receivedAt));
    if (receivedDay > todayInBrazil) throw new Error("A data de recebimento não pode ser futura.");
    if (args.invoiceDate && /^\d{4}-\d{2}-\d{2}$/.test(args.invoiceDate) && args.invoiceDate > todayInBrazil) throw new Error("A data de emissão da NF-e não pode ser futura.");

    // ── Anti-duplicidade (D5): chave de acesso OU fornecedor+número+série ──
    // Vale para importação XML/DANFE E para a entrada manual. Entrada estornada
    // não bloqueia (a nota pode ser registrada de novo, com histórico).
    const accessKey = normalizeAccessKey(args.accessKey) || undefined;
    const existingInvoice = await findExistingInvoice(ctx, {
      accessKey,
      invoiceNumber: args.invoiceNumber,
      series: args.series,
      supplierId: args.supplierId,
    });
    if (existingInvoice) {
      throw new Error(
        duplicateInvoiceMessage(existingInvoice, {
          accessKey,
          invoiceNumber: args.invoiceNumber,
          series: args.series,
          supplierId: args.supplierId,
        }),
      );
    }

    // O CNPJ do emitente na chave da NF-e deve corresponder ao fornecedor selecionado.
    // A conferência é feita antes da criação do rascunho; nenhuma entrada histórica é alterada.
    if (args.originType === "purchase" && args.supplierId && (args.accessKey || args.emitterCnpj)) {
      const supplier = await ctx.db.get(args.supplierId);
      const supplierCnpjCheck = compareNfeSupplierCnpj({
        supplierCnpj: supplier?.cnpj,
        accessKey: args.accessKey,
        emitterCnpj: args.emitterCnpj,
      });
      const supplierCnpjError = nfeSupplierCnpjErrorMessage(supplierCnpjCheck);
      if (supplierCnpjError) throw new Error(supplierCnpjError);
    }

    // Validate each item
    for (const item of args.items) {
      if (item.quantity <= 0) throw new Error(`Quantidade inválida para o item ${item.productId}`);
      if (!isFinite(item.quantity)) throw new Error(`Quantidade não finita para o item ${item.productId}`);
      const product = await ctx.db.get(item.productId);
      if (!product) throw new Error(`Produto não encontrado: ${item.productId}`);
      if (!product.active) throw new Error(`O produto "${product.name}" está inativo`);
      if (item.areaId) {
        const itemArea = await ctx.db.get(item.areaId);
        if (!itemArea || itemArea.active === false) {
          throw new Error(`A área selecionada para "${product.name}" não existe ou está inativa.`);
        }
      }
    }

    const now = Date.now();
    const entryNumber = await generateEntryNumber(ctx);
    // Impressão digital normalizada (fornecedor+número+série) — permite a
    // checagem exata de duplicidade das entradas criadas a partir daqui.
    const invoiceFingerprint = entryInvoiceFingerprint({
      supplierId: args.supplierId,
      invoiceNumber: args.invoiceNumber,
      series: args.series,
    });

    // Área/Subestoque precisa existir (cadastro independente)
    if (args.areaId) {
      const area = await ctx.db.get(args.areaId);
      if (!area || area.active === false) throw new Error("Área/Subestoque não encontrada ou inativa");
    }

    const entryId = await ctx.db.insert("entries", {
      entryNumber,
      receivedAt: args.receivedAt,
      originType: args.originType,
      supplierId: args.supplierId,
      invoiceNumber: args.invoiceNumber || undefined,
      invoiceDate: args.invoiceDate || undefined,
      purchaseAuthorizationNumber: args.purchaseAuthorizationNumber || undefined,
      processNumber: args.processNumber || undefined,
      empenhoNumber: args.empenhoNumber || undefined,
      contractNumber: args.contractNumber || undefined,
      responsibleUserId: userId,
      observation: args.observation || undefined,
      documentStorageId: args.documentStorageId || undefined,
      accessKey,
      invoiceFingerprint,
      series: args.series || undefined,
      totalValue: args.totalValue,
      xmlStorageId: args.xmlStorageId || undefined,
      importedFromXml: args.importedFromXml || undefined,
      status: "draft",
      // O tipo de material é ESCOLHA do usuário e chega por ARGUMENTO
      // (ver `resolveNfeDestination` em src/lib/nfe-destination.ts). Não existe
      // default: o valor é persistido exatamente como enviado — "permanent"
      // nunca é rebaixado para "consumption".
      materialType: args.materialType,
      areaId: args.areaId,
      createdAt: now,
      updatedAt: now,
    });

    for (const item of args.items) {
      await ctx.db.insert("entryItems", {
        entryId,
        productId: item.productId,
        quantity: item.quantity,
        unitOfMeasure: item.unitOfMeasure,
        unitCost: item.unitCost,
        totalCost: item.totalCost,
        brand: item.brand,
        model: item.model,
        specification: item.specification,
        areaId: item.areaId,
        locationId: item.locationId,
        photoStorageId: item.photoStorageId,
        supplierLotNumber: item.supplierLotNumber || undefined,
        observation: item.observation,
        supplierCode: item.supplierCode || undefined,
        documentSerialNumbers: item.documentSerialNumbers
          ?.map((serial) => serial.trim())
          .filter(Boolean),
        documentSerialNumbersSource: item.documentSerialNumbersSource,
        ncm: item.ncm || undefined,
        cfop: item.cfop || undefined,
        ean: item.ean || undefined,
        matchSource: item.matchSource,
        matchScore: item.matchScore,
        associationType: item.associationType,
        // Preserve only an explicit per-line override; otherwise inherit the entry default.
        materialType: item.materialType,
      });
    }

    await ctx.db.insert("auditLogs", {
      userId, action: "create", entity: "entries", entityId: entryId,
      details: `Entrada ${entryNumber} criada com ${args.items.length} item(ns) (rascunho)`,
      timestamp: now,
    });

    // O número volta junto com o id: a interface consegue mostrar o rascunho
    // pendente (D4) sem uma segunda consulta.
    return { entryId, entryNumber };
  },
});

/**
 * Confirm an entry: atomically creates lots, updates stock, creates movements.
 * This is an indivisible operation.
 */
export const confirm = mutation({
  args: { entryId: v.id("entries") },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);

    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "draft") throw new Error("Apenas entradas em rascunho podem ser confirmadas");
    // O cabeçalho é a área padrão; todos os itens podem sobrescrevê-la.
    const destinationArea = entry.areaId ? await ctx.db.get(entry.areaId) : null;
    if (entry.areaId && (!destinationArea || destinationArea.active === false)) {
      throw new Error("A área/subestoque padrão não existe ou está inativa. Escolha uma área ativa.");
    }

    const items = await ctx.db.query("entryItems").withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId)).collect();
    if (items.length === 0) throw new Error("Entrada não possui itens");

    // ── Segunda barreira de duplicidade (D5) ──
    // Dois rascunhos da mesma nota podem existir (criados antes desta correção
    // ou por um cliente que ignorou a interface). Confirmar os dois dobraria o
    // estoque — aqui a nota é recusada antes de qualquer escrita.
    const conflictingInvoice = await findExistingInvoice(
      ctx,
      {
        accessKey: entry.accessKey,
        invoiceNumber: entry.invoiceNumber,
        series: entry.series,
        supplierId: entry.supplierId,
      },
      { excludeId: args.entryId },
    );
    if (conflictingInvoice) {
      throw new Error(duplicateInvoiceMessage(conflictingInvoice, entry));
    }

    // ── Unidades patrimoniais por item ──
    // Itens antigos sem classificação própria herdam entries.materialType.
    const entryUnits = await ctx.db
      .query("entryItemUnits")
      .withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId))
      .collect();
    for (const item of items) {
      const product: any = await ctx.db.get(item.productId);
      const itemMaterialType = resolveEntryItemMaterialType(item.materialType, entry.materialType);
      const itemUnits = entryUnits
        .filter((unit: any) => unit.entryItemId === item._id)
        .map((unit: any) => ({ patrimonyNumber: unit.patrimonyNumber, serialNumber: unit.serialNumber }));
      if (itemMaterialType === "permanent") {
        const unitError = validateEntryUnits({
          materialType: "permanent",
          quantity: item.quantity,
          units: itemUnits,
          productName: product?.name,
          requireSerial: product?.hasSerial === true,
        });
        if (unitError) throw new Error(unitError);
      } else if (itemUnits.length > 0) {
        throw new Error(
          `O item "${product?.name ?? item.productId}" está classificado como material de consumo e não pode receber unidades patrimoniais.`
        );
      }
    }

    const now = Date.now();
    const confirmedItemDetails: string[] = [];

    for (const item of items) {
      // Validate product
      const product = await ctx.db.get(item.productId);
      if (!product) throw new Error(`Produto não encontrado para item da entrada`);
      if (!product.active) throw new Error(`O produto "${product.name}" está inativo — não é possível confirmar entrada`);
      if (!item.locationId) throw new Error(`Selecione o armário de destino da entrada de "${product.name}" antes de confirmar.`);
      const entryLocation = await ctx.db.get(item.locationId);
      if (!entryLocation || entryLocation.active === false) throw new Error(`O armário selecionado para "${product.name}" não existe ou está inativo.`);

      const effectiveAreaId = resolveEntryItemAreaId<Id<"stockAreas">>(item.areaId, entry.areaId);
      if (!effectiveAreaId) {
        throw new Error(`Selecione uma área para "${product.name}" no item ou no cabeçalho antes de confirmar.`);
      }
      const effectiveArea = effectiveAreaId === entry.areaId && destinationArea
        ? destinationArea
        : await ctx.db.get(effectiveAreaId as Id<"stockAreas">);
      if (!effectiveArea || effectiveArea.active === false) {
        throw new Error(`A área selecionada para "${product.name}" não existe ou está inativa.`);
      }

      // A entrada só pode aumentar um livro-razão que já esteja conciliado.
      // Isso impede que uma diferença antiga seja perpetuada por novas compras.
      const stockBefore = await assertProductLedgerConsistent(ctx, item.productId, product.name);
      await assertProductReservationConsistent(ctx, item.productId, product.name, stockBefore);

      // Generate lot
      const lotNumber = await generateLotNumber(ctx);
      const lotId = await ctx.db.insert("lots", {
        lotNumber,
        productId: item.productId,
        entryId: args.entryId,
        brand: item.brand,
        model: item.model,
        specification: item.specification,
        quantityReceived: item.quantity,
        quantityAvailable: item.quantity,
        unitCost: item.unitCost,
        receivedAt: entry.receivedAt,
        supplierId: entry.supplierId,
        invoiceNumber: entry.invoiceNumber,
        purchaseAuthorizationNumber: entry.purchaseAuthorizationNumber,
        photoStorageId: item.photoStorageId,
        supplierLotNumber: item.supplierLotNumber || undefined,
        active: true,
        observation: item.observation,
        materialType: resolveEntryItemMaterialType(item.materialType, entry.materialType) ?? undefined,
        areaId: effectiveAreaId,
      });

      // Rastreabilidade Entrada → EntryItem → Lote → Movimentação.
      // Sem este back-patch, `entryItems.lotId` ficava ausente (foi o caso dos
      // 8 itens da ENT-2026-000002) e o detalhe da entrada não conseguia ligar
      // o item ao lote que ele gerou.
      await ctx.db.patch(item._id, {
        lotId: lotId as string,
        areaId: effectiveAreaId,
      });

      // Saldo rastreável do lote no armário informado no recebimento.
      // Entradas legadas sem local continuam preservadas, mas não recebem
      // localização presumida.
      if (item.locationId) {
        const existingLotLocation = await ctx.db
          .query("lotLocationBalances")
          .withIndex("by_lot", (q: any) => q.eq("lotId", lotId))
          .collect();
        const duplicate = existingLotLocation.filter((row: any) => row.locationId === item.locationId);
        if (duplicate.length > 1) {
          throw new Error(`Saldo duplicado do lote ${lotNumber} no local informado.`);
        }
        if (duplicate.length === 1) {
          await ctx.db.patch(duplicate[0]._id, {
            quantityAvailable: duplicate[0].quantityAvailable + item.quantity,
            updatedAt: now,
          });
        } else {
          await ctx.db.insert("lotLocationBalances", {
            lotId,
            productId: item.productId,
            locationId: item.locationId,
            quantityAvailable: item.quantity,
            updatedAt: now,
          });
        }
      }

      // Update stock (increase physicalQuantity)
      const stock = stockBefore;
      const prevPhysical = stock?.physicalQuantity ?? 0;
      const prevReserved = stock?.reservedQuantity ?? 0;
      const newPhysical = prevPhysical + item.quantity;

      if (stock) {
        await ctx.db.patch(stock._id, { physicalQuantity: newPhysical });
      } else {
        await ctx.db.insert("stock", { productId: item.productId, physicalQuantity: item.quantity, reservedQuantity: 0 });
      }

      // Update stock by location (saldo por localização) — keeps global × location consistent
      if (item.locationId) {
        const sblList = await ctx.db.query("stockByLocation").withIndex("by_product", (q: any) => q.eq("productId", item.productId)).collect();
        validateUniqueScopedStockRows(sblList, product.name);
        const sbl = sblList.find((s: any) => s.locationId === item.locationId);
        if (sbl) {
          await ctx.db.patch(sbl._id, { quantity: sbl.quantity + item.quantity });
        } else {
          await ctx.db.insert("stockByLocation", { productId: item.productId, locationId: item.locationId, quantity: item.quantity });
        }
      }

      // Create movement record
      await ctx.db.insert("stockMovements", {
        productId: item.productId,
        type: "entry",
        quantity: item.quantity,
        previousPhysical: prevPhysical,
        newPhysical,
        previousReserved: prevReserved,
        newReserved: prevReserved,
        userId,
        entryId: args.entryId,
        areaId: effectiveAreaId,
        lotId: lotNumber,
        locationId: item.locationId,
        documentNumber: entry.invoiceNumber,
        observation: `Entrada ${entry.entryNumber} — Lote ${lotNumber}`,
        timestamp: now,
      });

      confirmedItemDetails.push(`${product.name}: +${item.quantity} (${lotNumber})`);
    }

    // Update entry status
    await ctx.db.patch(args.entryId, {
      status: "confirmed",
      confirmedAt: now,
      updatedAt: now,
    });

    // Audit log
    await ctx.db.insert("auditLogs", {
      userId, action: "confirm_entry", entity: "entries", entityId: args.entryId,
      details: `Entrada ${entry.entryNumber} confirmada. Itens: ${confirmedItemDetails.join("; ")}`,
      timestamp: now,
    });

    return args.entryId;
  },
});

// ─── Draft Item Management ──────────────────────────────────────────────────

/** Add an item to a draft entry. Does NOT modify stock. */
export const addItem = mutation({
  args: {
    entryId: v.id("entries"),
    productId: v.id("products"),
    quantity: v.number(),
    unitOfMeasure: v.string(),
    unitCost: v.optional(v.number()),
    totalCost: v.optional(v.number()),
    brand: v.optional(v.string()),
    model: v.optional(v.string()),
    specification: v.optional(v.string()),
    areaId: v.optional(v.id("stockAreas")),
    locationId: v.optional(v.id("storageLocations")),
    photoStorageId: v.optional(v.string()),
    supplierLotNumber: v.optional(v.string()),
    observation: v.optional(v.string()),
    supplierCode: v.optional(v.string()),
    ncm: v.optional(v.string()),
    cfop: v.optional(v.string()),
    ean: v.optional(v.string()),
    matchSource: v.optional(v.string()),
    matchScore: v.optional(v.number()),
    associationType: v.optional(v.string()),
    materialType: v.optional(v.union(v.literal("consumption"), v.literal("permanent"))),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);
    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "draft") throw new Error("Apenas entradas em rascunho podem ter itens adicionados");
    if (args.quantity <= 0) throw new Error("A quantidade deve ser maior que zero");
    if (!isFinite(args.quantity)) throw new Error("Quantidade inválida");

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Produto não encontrado");
    if (!product.active) throw new Error(`O produto "${product.name}" está inativo`);
    if (args.areaId) {
      const itemArea = await ctx.db.get(args.areaId);
      if (!itemArea || itemArea.active === false) throw new Error("Área/Subestoque do item não encontrada ou inativa.");
    }

    const itemId = await ctx.db.insert("entryItems", {
      entryId: args.entryId,
      productId: args.productId,
      quantity: args.quantity,
      unitOfMeasure: args.unitOfMeasure,
      unitCost: args.unitCost,
      totalCost: args.totalCost,
      brand: args.brand,
      model: args.model,
      specification: args.specification,
      areaId: args.areaId,
      locationId: args.locationId,
      photoStorageId: args.photoStorageId,
      supplierLotNumber: args.supplierLotNumber || undefined,
      observation: args.observation,
      supplierCode: args.supplierCode || undefined,
      ncm: args.ncm || undefined,
      cfop: args.cfop || undefined,
      ean: args.ean || undefined,
      matchSource: args.matchSource,
      matchScore: args.matchScore,
      associationType: args.associationType,
      // Missing override intentionally inherits entries.materialType.
      materialType: args.materialType,
    });

    await ctx.db.patch(args.entryId, { updatedAt: Date.now() });
    await ctx.db.insert("auditLogs", {
      userId, action: "update", entity: "entryItems", entityId: itemId,
      details: `Item adicionado à entrada ${entry.entryNumber}: ${product.name} x${args.quantity}`,
      timestamp: Date.now(),
    });
    return itemId;
  },
});

/** Update an item in a draft entry. Does NOT modify stock. */
export const updateItem = mutation({
  args: {
    itemId: v.id("entryItems"),
    productId: v.optional(v.id("products")),
    quantity: v.optional(v.number()),
    unitOfMeasure: v.optional(v.string()),
    unitCost: v.optional(v.number()),
    totalCost: v.optional(v.number()),
    brand: v.optional(v.string()),
    model: v.optional(v.string()),
    specification: v.optional(v.string()),
    areaId: v.optional(v.id("stockAreas")),
    locationId: v.optional(v.id("storageLocations")),
    photoStorageId: v.optional(v.string()),
    supplierLotNumber: v.optional(v.string()),
    observation: v.optional(v.string()),
    matchSource: v.optional(v.string()),
    matchScore: v.optional(v.number()),
    associationType: v.optional(v.string()),
    materialType: v.optional(v.union(v.literal("consumption"), v.literal("permanent"))),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);
    const item = await ctx.db.get(args.itemId);
    if (!item) throw new Error("Item não encontrado");

    const entry = await ctx.db.get(item.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "draft") throw new Error("Apenas entradas em rascunho podem ter itens alterados");

    if (args.quantity !== undefined) {
      if (args.quantity <= 0) throw new Error("A quantidade deve ser maior que zero");
      if (!isFinite(args.quantity)) throw new Error("Quantidade inválida");
    }

    if (args.productId) {
      const product = await ctx.db.get(args.productId);
      if (!product) throw new Error("Produto não encontrado");
      if (!product.active) throw new Error(`O produto "${product.name}" está inativo`);
    }
    if (args.areaId) {
      const itemArea = await ctx.db.get(args.areaId);
      if (!itemArea || itemArea.active === false) throw new Error("Área/Subestoque do item não encontrada ou inativa.");
    }

    const updates: Record<string, any> = {};
    if (args.productId !== undefined) updates.productId = args.productId;
    if (args.quantity !== undefined) updates.quantity = args.quantity;
    if (args.unitOfMeasure !== undefined) updates.unitOfMeasure = args.unitOfMeasure;
    if (args.unitCost !== undefined) updates.unitCost = args.unitCost;
    if (args.totalCost !== undefined) updates.totalCost = args.totalCost;
    if (args.brand !== undefined) updates.brand = args.brand;
    if (args.model !== undefined) updates.model = args.model;
    if (args.specification !== undefined) updates.specification = args.specification;
    if (args.areaId !== undefined) updates.areaId = args.areaId;
    if (args.locationId !== undefined) updates.locationId = args.locationId;
    if (args.photoStorageId !== undefined) updates.photoStorageId = args.photoStorageId;
    if (args.supplierLotNumber !== undefined) updates.supplierLotNumber = args.supplierLotNumber;
    if (args.observation !== undefined) updates.observation = args.observation;
    if (args.matchSource !== undefined) updates.matchSource = args.matchSource;
    if (args.matchScore !== undefined) updates.matchScore = args.matchScore;
    if (args.associationType !== undefined) updates.associationType = args.associationType;
    if (args.materialType !== undefined) {
      updates.materialType = args.materialType;
      if (args.materialType !== "permanent") {
        const existingUnits = await ctx.db
          .query("entryItemUnits")
          .withIndex("by_entryItem", (q: any) => q.eq("entryItemId", args.itemId))
          .collect();
        for (const unit of existingUnits) await ctx.db.delete(unit._id);
      }
    }

    await ctx.db.patch(args.itemId, updates);
    await ctx.db.patch(item.entryId, { updatedAt: Date.now() });

    const product = args.productId ? await ctx.db.get(args.productId) : await ctx.db.get(item.productId);
    await ctx.db.insert("auditLogs", {
      userId, action: "update", entity: "entryItems", entityId: args.itemId,
      details: `Item atualizado na entrada ${entry.entryNumber}: ${product?.name ?? "—"} ${JSON.stringify(updates)}`,
      timestamp: Date.now(),
    });
  },
});

/** Remove an item from a draft entry. Does NOT modify stock. */
export const removeItem = mutation({
  args: { itemId: v.id("entryItems") },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);
    const item = await ctx.db.get(args.itemId);
    if (!item) throw new Error("Item não encontrado");

    const entry = await ctx.db.get(item.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "draft") throw new Error("Apenas entradas em rascunho podem ter itens removidos");

    // Prevent removing last item
    const allItems = await ctx.db.query("entryItems").withIndex("by_entry", (q: any) => q.eq("entryId", item.entryId)).collect();
    if (allItems.length <= 1) throw new Error("A entrada deve ter pelo menos um item");

    const product = await ctx.db.get(item.productId);
    await ctx.db.delete(args.itemId);
    await ctx.db.patch(item.entryId, { updatedAt: Date.now() });

    await ctx.db.insert("auditLogs", {
      userId, action: "update", entity: "entryItems", entityId: args.itemId,
      details: `Item removido da entrada ${entry.entryNumber}: ${product?.name ?? "—"} x${item.quantity}`,
      timestamp: Date.now(),
    });
  },
});

/** Edit a draft entry (only draft entries can be edited). */
export const editDraft = mutation({
  args: {
    entryId: v.id("entries"),
    observation: v.optional(v.string()),
    invoiceNumber: v.optional(v.string()),
    invoiceDate: v.optional(v.string()),
    purchaseAuthorizationNumber: v.optional(v.string()),
    processNumber: v.optional(v.string()),
    empenhoNumber: v.optional(v.string()),
    contractNumber: v.optional(v.string()),
    documentStorageId: v.optional(v.string()),
    materialType: v.optional(v.union(v.literal("consumption"), v.literal("permanent"))),
    areaId: v.optional(v.id("stockAreas")),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);

    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "draft") throw new Error("Apenas entradas em rascunho podem ser editadas");

    const now = Date.now();
    const updates: Record<string, any> = { updatedAt: now };
    if (args.observation !== undefined) updates.observation = args.observation;
    if (args.invoiceNumber !== undefined) updates.invoiceNumber = args.invoiceNumber;
    if (args.invoiceDate !== undefined) updates.invoiceDate = args.invoiceDate;
    if (args.purchaseAuthorizationNumber !== undefined) updates.purchaseAuthorizationNumber = args.purchaseAuthorizationNumber;
    if (args.processNumber !== undefined) updates.processNumber = args.processNumber;
    if (args.empenhoNumber !== undefined) updates.empenhoNumber = args.empenhoNumber;
    if (args.contractNumber !== undefined) updates.contractNumber = args.contractNumber;
    if (args.documentStorageId !== undefined) updates.documentStorageId = args.documentStorageId;
    if (args.materialType !== undefined) {
      updates.materialType = args.materialType;
      const items = await ctx.db.query("entryItems")
        .withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId))
        .collect();
      const units = await ctx.db.query("entryItemUnits")
        .withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId))
        .collect();
      const permanentItemIds = new Set(items
        .filter((item: any) => resolveEntryItemMaterialType(item.materialType, args.materialType) === "permanent")
        .map((item: any) => item._id as string));
      for (const unit of units) {
        if (!permanentItemIds.has(unit.entryItemId as string)) await ctx.db.delete(unit._id);
      }
    }
    if (args.areaId !== undefined) {
      if (args.areaId) {
        const area = await ctx.db.get(args.areaId);
        if (!area) throw new Error("Área/Subestoque não encontrada");
      }
      updates.areaId = args.areaId;
    }

    await ctx.db.patch(args.entryId, updates);

    await ctx.db.insert("auditLogs", {
      userId, action: "update", entity: "entries", entityId: args.entryId,
      details: `Entrada ${entry.entryNumber} editada`,
      timestamp: now,
    });

    return args.entryId;
  },
});

/** Reverse a confirmed entry. Cannot reverse if lots have been partially consumed. */
export const reverse = mutation({
  args: {
    entryId: v.id("entries"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);
    const reason = args.reason.trim();
    if (!reason) throw new Error("O motivo do estorno é obrigatório");

    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "confirmed") throw new Error("Apenas entradas confirmadas podem ser estornadas");

    const items = await ctx.db.query("entryItems")
      .withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId))
      .collect();
    if (items.length === 0) throw new Error("A entrada não possui itens para estornar.");

    const now = Date.now();
    const reversalDetails: string[] = [];

    for (const item of items as any[]) {
      const product: any = await ctx.db.get(item.productId);
      const productName = product?.name ?? String(item.productId);
      const stock = await assertProductLedgerConsistent(ctx, item.productId, productName);
      if (!stock) throw new Error(`Registro global de estoque não encontrado para "${productName}".`);
      await assertProductReservationConsistent(ctx, item.productId, productName, stock);
      if (stock.physicalQuantity + 1e-9 < item.quantity) {
        throw new Error(`Não é possível estornar "${productName}": parte do material já foi consumida.`);
      }
      if (stock.physicalQuantity - item.quantity + 1e-9 < stock.reservedQuantity) {
        throw new Error(`Não é possível estornar "${productName}": o saldo restante ficaria abaixo das reservas.`);
      }

      const productLots = await ctx.db.query("lots")
        .withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId))
        .collect();
      const productEntryLots = productLots.filter((candidate: any) =>
        String(candidate.productId) === String(item.productId),
      );
      const lotMatches = productEntryLots.filter((candidate: any) =>
        item.lotId && (String(candidate._id) === String(item.lotId) || candidate.lotNumber === String(item.lotId)),
      );
      if (lotMatches.length > 1 || (!item.lotId && productEntryLots.length > 1)) {
        throw new Error(`Não é seguro estornar "${productName}": há mais de um lote possível na entrada sem vínculo inequívoco.`);
      }
      const lot = lotMatches[0] ?? (!item.lotId && productEntryLots.length === 1 ? productEntryLots[0] : null);
      if (item.lotId && !lot) {
        throw new Error(`Não foi possível resolver o lote de origem de "${productName}" para estorno.`);
      }

      const locationRows = await ctx.db.query("stockByLocation")
        .withIndex("by_product", (q: any) => q.eq("productId", item.productId))
        .collect();
      validateUniqueScopedStockRows(locationRows, productName);

      let lotBalances: any[] = [];
      if (lot) {
        lotBalances = await ctx.db.query("lotLocationBalances")
          .withIndex("by_lot", (q: any) => q.eq("lotId", lot._id))
          .collect();
        const locatedQuantity = lotBalances.reduce((sum: number, row: any) => sum + row.quantityAvailable, 0);
        if (lotBalances.length === 0 || Math.abs(locatedQuantity - lot.quantityAvailable) > 1e-9 ||
            Math.abs(lot.quantityAvailable - item.quantity) > 1e-9) {
          throw new Error(`Não é seguro estornar "${productName}": o lote ${lot.lotNumber} não está integralmente disponível e conciliado por armário.`);
        }
      } else if (item.locationId) {
        const local = locationRows.find((row: any) => String(row.locationId) === String(item.locationId));
        if (!local || local.quantity + 1e-9 < item.quantity) {
          throw new Error(`Não há saldo suficiente de "${productName}" no armário original para estornar a entrada.`);
        }
      } else if (locationRows.some((row: any) => row.quantity > 1e-9)) {
        throw new Error(`Não é seguro estornar "${productName}" sem identificar o armário de origem.`);
      }

      const decrements = lot
        ? lotBalances.map((row: any) => ({ locationId: row.locationId, quantity: row.quantityAvailable }))
        : item.locationId ? [{ locationId: item.locationId, quantity: item.quantity }] : [];

      for (const decrement of decrements) {
        const local = locationRows.find((row: any) => String(row.locationId) === String(decrement.locationId));
        if (!local || local.quantity + 1e-9 < decrement.quantity) {
          throw new Error(`O armário não possui saldo suficiente de "${productName}" para estornar o lote.`);
        }
      }

      await ctx.db.patch(stock._id, { physicalQuantity: stock.physicalQuantity - item.quantity });
      for (const decrement of decrements) {
        const local = locationRows.find((row: any) => String(row.locationId) === String(decrement.locationId));
        if (!local) throw new Error("O saldo por armário desapareceu durante o estorno.");
        await ctx.db.patch(local._id, { quantity: local.quantity - decrement.quantity });
      }
      if (lot) {
        for (const balance of lotBalances) {
          await ctx.db.patch(balance._id, { quantityAvailable: 0, updatedAt: now });
        }
        await ctx.db.patch(lot._id, { active: false, quantityAvailable: 0 });
      }

      const locationNames = await Promise.all(decrements.map(async (decrement: any) => {
        const location: any = await ctx.db.get(decrement.locationId);
        return `${location?.name ?? decrement.locationId}: ${decrement.quantity}`;
      }));
      const movementId = await ctx.db.insert("stockMovements", {
        productId: item.productId,
        type: "adjustment",
        quantity: item.quantity,
        previousPhysical: stock.physicalQuantity,
        newPhysical: stock.physicalQuantity - item.quantity,
        previousReserved: stock.reservedQuantity,
        newReserved: stock.reservedQuantity,
        userId,
        entryId: args.entryId,
        lotId: lot ? String(lot._id) : undefined,
        locationId: decrements.length === 1 ? decrements[0].locationId : undefined,
        observation: `Estorno da entrada ${entry.entryNumber}. ${lot ? `Lote ${lot.lotNumber}. ` : ""}Locais: ${locationNames.join("; ") || "não identificados"}. Motivo: ${reason}`,
        timestamp: now,
      });
      if (lot) {
        await recordLotMovementAllocations(ctx, {
          movementId,
          productId: item.productId,
          allocations: decrements.map((decrement: any) => ({
            lotId: lot._id,
            locationId: decrement.locationId,
            quantity: decrement.quantity,
          })),
          allocationType: "reversal",
        });
      }
      reversalDetails.push(`${productName}: -${item.quantity}${lot ? ` (${lot.lotNumber})` : ""}`);
    }

    await ctx.db.patch(args.entryId, { status: "reversed", updatedAt: now });
    await ctx.db.insert("auditLogs", {
      userId,
      action: "reverse_entry",
      entity: "entries",
      entityId: args.entryId,
      details: `Entrada ${entry.entryNumber} estornada. Itens: ${reversalDetails.join("; ")}. Motivo: ${reason}`,
      timestamp: now,
    });
    return args.entryId;
  },
});

export const setUnits = mutation({
  args: {
    entryId: v.id("entries"),
    units: v.array(v.object({
      entryItemId: v.id("entryItems"),
      patrimonyNumber: v.optional(v.string()),
      serialNumber: v.optional(v.string()),
      serialNumberSource: v.optional(v.union(v.literal("danfe_ocr"), v.literal("manual"), v.literal("scanner"), v.literal("spreadsheet"))),
      manufacturer: v.optional(v.string()),
      model: v.optional(v.string()),
      acquisitionDate: v.optional(v.string()),
      incorporationDate: v.optional(v.string()),
      acquisitionValue: v.optional(v.number()),
      accountingValue: v.optional(v.number()),
      residualValue: v.optional(v.number()),
      accumulatedDepreciation: v.optional(v.number()),
      netBookValue: v.optional(v.number()),
      locationId: v.optional(v.id("storageLocations")),
      secretariaId: v.optional(v.id("organizations")),
      departamentoId: v.optional(v.id("organizations")),
      unidadeId: v.optional(v.id("organizations")),
      responsibleDestiny: v.optional(v.string()),
      patrimonyStatus: v.optional(v.union(
        v.literal("in_stock"), v.literal("in_use"), v.literal("maintenance"), v.literal("idle"),
        v.literal("transferred")
      )),
      observation: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireStockManagerOrAdmin(ctx);
    const entry = await ctx.db.get(args.entryId);
    if (!entry) throw new Error("Entrada não encontrada");
    if (entry.status !== "draft") throw new Error("Apenas entradas em rascunho podem registrar unidades patrimoniais");

    // Unidades só podem apontar para linhas permanentes. A classificação da
    // própria linha prevalece; registros antigos herdam o tipo do cabeçalho.
    const items = await ctx.db.query("entryItems").withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId)).collect();
    const itemById = new Map(items.map((item: any) => [item._id as string, item]));
    for (const unit of args.units) {
      const item: any = itemById.get(unit.entryItemId as string);
      if (!item) throw new Error("Item informado não pertence a esta entrada");
      if (resolveEntryItemMaterialType(item.materialType, entry.materialType) !== "permanent") {
        throw new Error("Unidades patrimoniais só podem ser vinculadas a itens classificados como Material permanente.");
      }
    }

    // Cada linha permanente precisa ter uma unidade identificada por quantidade.
    // A validação no backend impede que clientes alternativos contornem a tela.
    for (const item of items) {
      const materialType = resolveEntryItemMaterialType(item.materialType, entry.materialType);
      const itemUnits = args.units.filter((unit) => unit.entryItemId === item._id);
      if (materialType === "permanent") {
        if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0 || itemUnits.length !== item.quantity) {
          throw new Error(`Item permanente ${item._id}: registre exatamente uma unidade por item recebido (quantidade ${item.quantity}, unidades ${itemUnits.length}).`);
        }
        const product: any = await ctx.db.get(item.productId);
        if (product?.hasSerial && itemUnits.some((unit) => !unit.serialNumber?.trim())) {
          throw new Error(`O produto "${product.name}" exige número de série em todas as unidades.`);
        }
      } else if (itemUnits.length > 0) {
        throw new Error("Unidades patrimoniais não podem ser vinculadas a item classificado como material de consumo.");
      }
    }

    // Números de série identificam unidades físicas e não podem se repetir
    // dentro da mesma entrada, ainda que o tombamento oficial esteja pendente.
    const seenSerials = new Set<string>();
    for (const unit of args.units) {
      const serial = (unit.serialNumber ?? "").trim().toLocaleUpperCase("pt-BR");
      if (!serial) continue;
      if (seenSerials.has(serial)) throw new Error(`Número de série duplicado na entrada: ${unit.serialNumber}`);
      seenSerials.add(serial);
    }

    // O número patrimonial é apenas um identificador opcional informado
    // quando já consta no documento/equipamento. A TI não atribui tombamento.
    const seen = new Set<string>();
    for (const u of args.units) {
      const number = (u.patrimonyNumber ?? "").trim().toLocaleUpperCase("pt-BR");
      if (!number) continue;
      if (seen.has(number)) throw new Error(`Número patrimonial duplicado na entrada: ${u.patrimonyNumber}`);
      seen.add(number);
    }

    // Evita cadastrar um identificador já associado a outro bem. Unidades da
    // própria entrada são excluídas porque setUnits substitui esse conjunto.
    const [knownUnits, knownAssets] = await Promise.all([
      ctx.db.query("entryItemUnits").collect(),
      ctx.db.query("assets").collect(),
    ]);
    for (const serial of seenSerials) {
      const unitOwner = knownUnits.find((row: any) =>
        row.entryId !== args.entryId &&
        row.serialNumber?.trim().toLocaleUpperCase("pt-BR") === serial
      );
      if (unitOwner) throw new Error(`O número de série ${serial} já está associado a outra unidade recebida.`);
      const assetOwner = knownAssets.find((row: any) =>
        row.serialNumber?.trim().toLocaleUpperCase("pt-BR") === serial
      );
      if (assetOwner) throw new Error(`O número de série ${serial} já consta no cadastro de equipamentos.`);
    }

    for (const number of seen) {
      const unitOwner = knownUnits.find((row: any) =>
        row.entryId !== args.entryId &&
        row.patrimonyNumber?.trim().toLocaleUpperCase("pt-BR") === number
      );
      if (unitOwner) throw new Error(`O número patrimonial ${number} já está associado a outra unidade recebida.`);
      const assetOwner = knownAssets.find((row: any) =>
        row.patrimonyNumber?.trim().toLocaleUpperCase("pt-BR") === number
      );
      if (assetOwner) throw new Error(`O número patrimonial ${number} já consta no cadastro de equipamentos.`);
    }

    // Substitui as unidades da entrada (rascunho)
    const existing = await ctx.db
      .query("entryItemUnits")
      .withIndex("by_entry", (q: any) => q.eq("entryId", args.entryId))
      .collect();
    for (const u of existing) await ctx.db.delete(u._id);

    const now = Date.now();
    for (const u of args.units) {
      const item: any = itemById.get(u.entryItemId as string);
      await ctx.db.insert("entryItemUnits", {
        entryId: args.entryId,
        entryItemId: u.entryItemId,
        productId: item.productId,
        patrimonyNumber: u.patrimonyNumber?.trim() || undefined,
        serialNumber: u.serialNumber?.trim() || undefined,
        serialNumberSource: u.serialNumber?.trim() ? u.serialNumberSource ?? "manual" : undefined,
        manufacturer: u.manufacturer?.trim() || undefined,
        model: u.model?.trim() || undefined,
        acquisitionDate: u.acquisitionDate?.trim() || undefined,
        incorporationDate: u.incorporationDate?.trim() || undefined,
        acquisitionValue: u.acquisitionValue,
        accountingValue: u.accountingValue,
        residualValue: u.residualValue,
        accumulatedDepreciation: u.accumulatedDepreciation,
        netBookValue: u.netBookValue,
        locationId: u.locationId,
        secretariaId: u.secretariaId,
        departamentoId: u.departamentoId,
        unidadeId: u.unidadeId,
        responsibleDestiny: u.responsibleDestiny?.trim() || undefined,
        patrimonyStatus: u.patrimonyStatus,
        observation: u.observation?.trim() || undefined,
        createdAt: now,
      });
    }

    await ctx.db.patch(args.entryId, { updatedAt: now });
    const sourceCounts = args.units.reduce((counts: Record<string, number>, unit) => {
      if (!unit.serialNumber?.trim()) return counts;
      const source = unit.serialNumberSource ?? "manual";
      counts[source] = (counts[source] ?? 0) + 1;
      return counts;
    }, {});
    const sourceSummary = Object.entries(sourceCounts).map(([source, count]) => `${source}: ${count}`).join(", ");
    // A trilha registra o serial individual, a linha da NF-e e a origem da
    // informação; isso permite reconstruir a conferência sem depender da tela.
    const serialTrace = args.units
      .filter((unit) => unit.serialNumber?.trim())
      .map((unit) => {
        const source = unit.serialNumberSource ?? "manual";
        return `item ${unit.entryItemId}: ${unit.serialNumber!.trim()} (origem: ${source})`;
      });
    await ctx.db.insert("auditLogs", {
      userId, action: "update", entity: "entryItemUnits", entityId: args.entryId,
      details: `Entrada ${entry.entryNumber}: ${args.units.length} unidade(s) patrimonial(is) registrada(s). Origem dos seriais: ${sourceSummary || "não informada"}. Seriais conferidos: ${serialTrace.join("; ") || "nenhum"}.`,
      timestamp: now,
    });
    return args.entryId;
  },
});
