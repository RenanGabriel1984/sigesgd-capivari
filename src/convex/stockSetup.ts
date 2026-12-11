import { requirePermission } from "./rbac";
import { buildReadonlyLotLocationPlan, isClosedUnusedReturnAtSource, type LotLocationReadinessReport } from "../lib/lot-location-readonly-plan";
import {
  resolveConsumedLotId,
  formatConsumedLots,
  type LotConsumption,
} from "../lib/stock-consumption";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getOptionalSingleValidGlobalStock, validateUniqueScopedStockRows } from "../lib/stock-read-integrity";
import {
  assertProductLedgerConsistent,
  assertProductReservationConsistent,
  resolveWithdrawalLocation,
  consumeLotLocationStock,
  recordLotMovementAllocations,
} from "./lotLocationLedger";
import { v } from "convex/values";
import {
  applyImplementationStockStamp,
  generateExitNumber,
  hasInitialInventoryLot,
  IMPLEMENTATION_STOCK_DATE,
  isImplementationStockStamped,
  tonerKitObservation,
} from "./stockHelpers";

async function requireUser(ctx: any) {
  // RBAC central: resumos de implantação/localização exigem visão de estoque.
  return requirePermission(ctx, "stock.view");
}

async function requireAdmin(ctx: any) {
  // RBAC central: carga inicial, importação de planilha e saída rápida.
  return requirePermission(ctx, "stock.mutate", { entity: "stockSetup" });
}

/**
 * Generate lot number: LOT-YYYY-NNNNNN
 */
async function generateLotNumber(ctx: any, productId: string): Promise<string> {
  const year = new Date().getFullYear();
  const existingLots = await ctx.db
    .query("lots")
    .withIndex("by_product", (q: any) => q.eq("productId", productId))
    .collect();
  const seq = existingLots.length + 1;
  return `LOT-${year}-${String(seq).padStart(6, "0")}`;
}

/**
 * Lista as entradas históricas de implantação inicial. A existência de uma
 * entrada desse tipo encerra definitivamente a rotina de carga inicial,
 * independentemente do status posterior: ajustes devem ocorrer pelos fluxos
 * normais de entrada, saída, transferência e inventário.
 */
async function listInitialLoadEntries(ctx: any) {
  const entries = await ctx.db.query("entries").collect();
  return entries
    .filter((entry: any) => entry.originType === "initial_inventory")
    .sort((a: any, b: any) => a.receivedAt - b.receivedAt);
}

/** Bloqueio global e autoritativo, compartilhado por todas as rotas de carga. */
async function assertInitialLoadNotStarted(ctx: any) {
  const existingEntries = await listInitialLoadEntries(ctx);
  const firstEntry = existingEntries[0];
  if (firstEntry) {
    throw new Error(
      `A implantação inicial já foi registrada pela entrada ${firstEntry.entryNumber}. ` +
        "A carga inicial é única. Registre materiais posteriores por Entrada de Material; " +
        "use inventário apenas para conferência e ajuste auditável."
    );
  }
}

/**
 * Initial stock loading (implantação inicial).
 *
 * For each product/location combination:
 *   - Creates a lot (initial_inventory) for FIFO traceability
 *   - Creates stockByLocation
 *   - Creates/updates stock (global)
 *   - Creates stockMovements
 *
 * BLOCKS if product already has an initial_inventory lot (prevents duplication).
 * All quantities from initial load are traceable via the created lot.
 */
/**
 * Núcleo compartilhado da implantação inicial (usado pela carga manual e pela
 * importação da planilha). Gera entrada, lote, saldo por local, saldo global,
 * movimentação e auditoria — sempre com a mesma lógica.
 */
async function performInitialLoad(
  ctx: any,
  userId: string,
  items: Array<{ productId: string; locationId: string; quantity: number; unitOfMeasure?: string }>,
  observation: string
) {
  await assertInitialLoadNotStarted(ctx);

  if (!items || items.length === 0) {
    throw new Error("Nenhum item informado para carga inicial");
  }

  // ── Defesa numérica (Int64 → number) ──
  // O validador v.number() do Convex aceita Int64 (bigint) quando a mutation
  // é chamada via CLI com literais JSON inteiros. Normaliza explicitamente
  // para number JS para que nenhuma aritmética misture bigint com number.
  items = items.map((i) => ({ ...i, quantity: Number(i.quantity) }));

  const now = Date.now();
  const year = new Date().getFullYear();

  // ── Pre-check: block if any product already has initial_inventory lots ──
  // A carga inicial é caracterizada por um lote ativo vinculado a uma entrada
  // com originType "initial_inventory" (não confundir com lotes de compras).
  for (const item of items) {
    if (item.quantity <= 0) continue;

    const existingLots = await ctx.db
      .query("lots")
      .withIndex("by_product", (q: any) => q.eq("productId", item.productId))
      .collect();
    const hasInitialLot = await hasInitialInventoryLot(
      existingLots,
      (entryId) => ctx.db.get(entryId as any)
    );

    if (hasInitialLot) {
      const product = await ctx.db.get(item.productId);
      throw new Error(
        `Produto "${product?.name ?? item.productId}" já possui carga inicial confirmada. ` +
          `Use saída, transferência ou inventário para ajustar.`
      );
    }
  }

  // ── Create entry header for the initial load ──
  const entrySeq = (await ctx.db.query("entries").collect()).length + 1;
  const entryNumber = `ENT-${year}-${String(entrySeq).padStart(6, "0")}`;
  const entryId = await ctx.db.insert("entries", {
    entryNumber,
    receivedAt: now,
    originType: "initial_inventory",
    responsibleUserId: userId,
    // Estoque de implantação: o carimbo é metadado (data de implantação) e
    // preserva integralmente a observação original.
    observation: applyImplementationStockStamp(observation),
    status: "confirmed",
    createdAt: now,
    updatedAt: now,
  });

  const summary: string[] = [];
  let totalProductsUpdated = 0;
  let totalQuantityLoaded = 0;

  for (const item of items) {
    if (item.quantity < 0) {
      throw new Error(
        `Quantidade negativa não permitida para produto ${item.productId}`
      );
    }
    if (item.quantity === 0) continue;

      // ── 1. Create lot for traceability ──
      const lotNumber = await generateLotNumber(ctx, item.productId);
      const lotId = await ctx.db.insert("lots", {
        lotNumber,
        productId: item.productId,
        entryId,
        quantityReceived: item.quantity,
        quantityAvailable: item.quantity,
        receivedAt: now,
        active: true,
        observation: `Carga inicial — ${item.quantity} unidades`,
      });

      // ── 2. Create entry item ──
      await ctx.db.insert("entryItems", {
        entryId,
        productId: item.productId,
        quantity: item.quantity,
        // Preserva a UOM original informada (un, pc, cx, m, rl, pct, po, kt,
        // outro). NUNCA converte: 13 caixas continuam 13 cx, não 650 un.
        unitOfMeasure: item.unitOfMeasure ?? (await ctx.db.get(item.productId))?.unitOfMeasure ?? "un",
        lotId,
        locationId: item.locationId,
      });

      // ── 3. stockByLocation ──
      const existingSbl = await ctx.db
        .query("stockByLocation")
        .withIndex("by_product", (q: any) => q.eq("productId", item.productId))
        .collect();
      const sblForLocation = existingSbl.find(
        (s: any) => s.locationId === item.locationId
      );

      if (sblForLocation) {
        await ctx.db.patch(sblForLocation._id, {
          quantity: sblForLocation.quantity + item.quantity,
        });
      } else {
        await ctx.db.insert("stockByLocation", {
          productId: item.productId,
          locationId: item.locationId,
          quantity: item.quantity,
        });
      }

      // ── 4. stock (global) ──
      const existingStock = await ctx.db
        .query("stock")
        .withIndex("by_product", (q: any) => q.eq("productId", item.productId))
        .first();

      const previousGlobal = existingStock?.physicalQuantity ?? 0;
      const totalForProduct = await ctx.db
        .query("stockByLocation")
        .withIndex("by_product", (q: any) => q.eq("productId", item.productId))
        .collect();
      const newGlobal = totalForProduct.reduce(
        (sum: number, s: any) => sum + s.quantity,
        0
      );

      if (existingStock) {
        await ctx.db.patch(existingStock._id, {
          physicalQuantity: newGlobal,
        });
      } else {
        await ctx.db.insert("stock", {
          productId: item.productId,
          physicalQuantity: newGlobal,
          reservedQuantity: 0,
        });
      }

      // ── 5. stockMovement (audit trail) ──
      await ctx.db.insert("stockMovements", {
        productId: item.productId,
        type: "adjustment",
        quantity: item.quantity,
        previousPhysical: previousGlobal,
        newPhysical: newGlobal,
        previousReserved: existingStock?.reservedQuantity ?? 0,
        newReserved: existingStock?.reservedQuantity ?? 0,
        userId,
        entryId,
        lotId: lotId as string,
        observation: `Carga inicial — lote ${lotNumber} — ${item.quantity} unidades`,
        timestamp: now,
      });

      const product = await ctx.db.get(item.productId);
      const location = await ctx.db.get(item.locationId);
      summary.push(
        `${product?.name ?? item.productId} → ${location?.name ?? item.locationId}: ${item.quantity} (lote ${lotNumber})`
      );
      totalQuantityLoaded += item.quantity;
      totalProductsUpdated++;
    }

    // ── Audit ──
    await ctx.db.insert("auditLogs", {
      userId,
      action: "create",
      entity: "stock",
      entityId: entryId,
      details: `Carga inicial: ${totalProductsUpdated} itens, ${totalQuantityLoaded} unidades total, entrada ${entryNumber}`,
      timestamp: now,
    });

    return {
      message: "Carga inicial concluída",
      entryNumber,
      productsUpdated: totalProductsUpdated,
      totalQuantity: totalQuantityLoaded,
      summary,
    };
}

/**
 * Carga inicial manual (implantação inicial).
 */
export const initialStockLoad = mutation({
  args: {
    items: v.array(
      v.object({
        productId: v.id("products"),
        locationId: v.id("storageLocations"),
        quantity: v.number(),
        unitOfMeasure: v.optional(v.string()),
      })
    ),
    observation: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdmin(ctx);
    return performInitialLoad(
      ctx,
      userId,
      args.items,
      args.observation ?? "Carga inicial de estoque"
    );
  },
});

/**
 * Importação da planilha de inventário físico (implantação inicial em massa).
 *
 * Cada linha é associada a um produto existente pelo nome (sem duplicatas) ou
 * cria um produto novo (categoria padrão "Diversos" criada idempotentemente).
 * Depois reutiliza o MESMO núcleo da carga inicial: entrada, lote,
 * stockByLocation, stock, movimentação e auditoria.
 */
export const importInitialSheet = mutation({
  args: {
    rows: v.array(
      v.object({
        locationId: v.id("storageLocations"),
        productName: v.string(),
        brand: v.optional(v.string()),
        quantity: v.number(),
        unitOfMeasure: v.optional(v.string()),
        observation: v.optional(v.string()),
      })
    ),
    observation: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdmin(ctx);
    // Verifica antes de criar categoria, produto, observação ou auditoria.
    await assertInitialLoadNotStarted(ctx);

    if (!args.rows || args.rows.length === 0) {
      throw new Error("Nenhuma linha informada para importação");
    }

    // Categoria padrão para produtos novos (idempotente)
    const allCategories = await ctx.db.query("categories").collect();
    let fallbackCategory: any = allCategories.find(
      (c: any) => c.name.toLowerCase() === "diversos"
    );
    if (!fallbackCategory) {
      const catId = await ctx.db.insert("categories", {
        name: "Diversos",
        description: "Categoria padrão para itens importados da planilha inicial",
        active: true,
      });
      fallbackCategory = await ctx.db.get(catId);
    }

    const products = await ctx.db
      .query("products")
      .withIndex("by_active", (q: any) => q.eq("active", true))
      .collect();

    const items: Array<{
      productId: string;
      locationId: string;
      quantity: number;
      unitOfMeasure?: string;
    }> = [];
    let matched = 0;
    let created = 0;

    for (const row of args.rows) {
      const name = (row.productName ?? "").trim();
      if (!name || row.quantity <= 0) continue;

      const existing = products.find(
        (p: any) => p.name.trim().toLowerCase() === name.toLowerCase()
      );
      // Toner de kit original de 4 cores (VersaLink, AltaLink, Lexmark CX735,
      // Lexmark XM5365): a observação padrão é aplicada (informação
      // observacional — nunca altera quantidade física nem agrupa produtos).
      const kitObservation = tonerKitObservation({
        name,
        brand: row.brand,
      });
      let productId: string;
      if (existing) {
        productId = existing._id;
        matched++;
        if (kitObservation && !existing.observation) {
          await ctx.db.patch(existing._id, { observation: kitObservation });
          await ctx.db.insert("auditLogs", {
            userId,
            action: "update",
            entity: "products",
            entityId: existing._id,
            details: `Observação de kit aplicada pela importação: ${kitObservation}`,
            timestamp: Date.now(),
          });
        }
      } else {
        const id = await ctx.db.insert("products", {
          name,
          categoryId: fallbackCategory._id,
          unitOfMeasure: row.unitOfMeasure ?? "un",
          brand: row.brand || undefined,
          observation: row.observation || kitObservation || undefined,
          minimumStock: 0,
          idealStock: 0,
          maximumStock: 0,
          active: true,
        });
        await ctx.db.insert("auditLogs", {
          userId,
          action: "create",
          entity: "products",
          entityId: id,
          details: `Produto criado pela importação da planilha inicial: ${name}`,
          timestamp: Date.now(),
        });
        products.push({ _id: id } as any);
        productId = id;
        created++;
      }

      items.push({
        productId,
        locationId: row.locationId,
        quantity: row.quantity,
        // UOM original da planilha: a quantidade fica semanticamente na
        // unidade registrada (cx permanece cx, pct permanece pct).
        unitOfMeasure: row.unitOfMeasure || (existing?.unitOfMeasure ?? "un"),
      });
    }

    if (items.length === 0) {
      throw new Error("Nenhuma linha válida para importar (verifique nomes e quantidades)");
    }

    const result = await performInitialLoad(
      ctx,
      userId,
      items,
      args.observation ?? "Importação da planilha de inventário físico"
    );

    return {
      ...result,
      matched,
      created,
      totalRows: args.rows.length,
    };
  },
});

/**
 * Resumo de localizações por produto (usado no fluxo "Dar saída").
 */
export const productLocationSummary = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    const sbl = await ctx.db.query("stockByLocation").collect();
    const locIds = [...new Set(sbl.map((s) => s.locationId))];
    const locs = await Promise.all(locIds.map((id) => ctx.db.get(id)));
    const locName = new Map(
      locs
        .filter((l): l is NonNullable<typeof l> => !!l)
        .map((l) => [l._id, l.name])
    );
    const byProduct = new Map<
      string,
      Array<{ locationId: string; locationName: string; quantity: number }>
    >();
    for (const s of sbl) {
      const arr = byProduct.get(s.productId) ?? [];
      arr.push({
        locationId: s.locationId,
        locationName: locName.get(s.locationId) ?? "—",
        quantity: s.quantity,
      });
      byProduct.set(s.productId, arr);
    }
    return Array.from(byProduct.entries()).map(([productId, locations]) => ({
      productId,
      locations,
    }));
  },
});

/**
 * Quick stock exit (saída simples).
 * Simplified exit without the full request/approval flow.
 * Uses FIFO lot consumption. Reduces both global and location stock.
 */
export const quickExit = mutation({
  args: {
    productId: v.id("products"),
    quantity: v.number(),
    locationId: v.optional(v.id("storageLocations")),
    areaId: v.optional(v.id("stockAreas")),
    areaIsUnclassified: v.optional(v.boolean()),
    secretariaId: v.optional(v.id("organizations")),
    departamentoId: v.optional(v.id("organizations")),
    unidadeId: v.optional(v.id("organizations")),
    destination: v.string(),
    receiverName: v.string(), // Alias legado; permanece para compatibilidade de versões anteriores.
    responsibleUserId: v.optional(v.id("users")),
    responsibleName: v.optional(v.string()),
    collectedByName: v.optional(v.string()),
    reason: v.optional(v.string()),
    osNumber: v.optional(v.string()),
    observation: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { userId } = await requirePermission(ctx, "exits.create", { entity: "stockMovements" });

    // Defesa numérica: normaliza Int64 → number (v.number() aceita Int64 via CLI)
    args = { ...args, quantity: Number(args.quantity) };

    if (!Number.isFinite(args.quantity) || args.quantity <= 0) {
      throw new Error("Quantidade deve ser um número finito maior que zero");
    }

    // ── Validate product ──
    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Produto não encontrado");
    if (!product.active) throw new Error("Produto está inativo");

    // Validar e preservar o destino organizacional estruturado da retirada.
    // Os campos são opcionais para manter compatibilidade com integrações antigas.
    if (args.secretariaId) {
      const destinationSecretaria = await ctx.db.get(args.secretariaId);
      if (!destinationSecretaria || destinationSecretaria.active === false || destinationSecretaria.type !== "secretaria") {
        throw new Error("A Secretaria selecionada não existe, está inativa ou não é uma Secretaria.");
      }
    }
    if ((args.departamentoId || args.unidadeId) && !args.secretariaId) {
      throw new Error("Selecione a Secretaria antes de informar Departamento ou Unidade.");
    }
    if (args.departamentoId) {
      const destinationDepartamento = await ctx.db.get(args.departamentoId);
      if (
        !destinationDepartamento ||
        destinationDepartamento.active === false ||
        destinationDepartamento.type !== "departamento" ||
        destinationDepartamento.parentId !== args.secretariaId
      ) {
        throw new Error("O Departamento selecionado não pertence à Secretaria informada ou está inativo.");
      }
    }
    if (args.unidadeId) {
      const destinationUnidade = await ctx.db.get(args.unidadeId);
      const expectedParentId = args.departamentoId ?? args.secretariaId;
      if (
        !destinationUnidade ||
        destinationUnidade.active === false ||
        destinationUnidade.type !== "unidade" ||
        destinationUnidade.parentId !== expectedParentId
      ) {
        throw new Error("A Unidade selecionada não pertence à hierarquia informada ou está inativa.");
      }
    }

    const responsibleName = (args.responsibleName ?? args.receiverName).trim();
    const collectedByName = args.collectedByName?.trim();
    if (!responsibleName) {
      throw new Error("Informe quem ficará responsável pelo material.");
    }
    // Novas telas devem informar os dois papéis; chamadas antigas continuam aceitas.
    if (args.responsibleName !== undefined && !collectedByName) {
      throw new Error("Informe quem está retirando fisicamente o material.");
    }
    if (args.responsibleUserId) {
      const responsibleUser = await ctx.db.get(args.responsibleUserId);
      if (!responsibleUser || responsibleUser.active === false) {
        throw new Error("O servidor responsável selecionado não existe ou está inativo.");
      }
      if (responsibleUser.name !== responsibleName) {
        throw new Error("O nome do responsável não corresponde ao usuário selecionado. Se necessário, informe outro servidor sem selecionar um usuário.");
      }
    }

    // ── Check stock: nunca selecionar arbitrariamente entre duplicidades ──
    const stockRows = await ctx.db
      .query("stock")
      .withIndex("by_product", (q) => q.eq("productId", args.productId))
      .collect();
    const stock = await assertProductLedgerConsistent(ctx, args.productId, product.name);
    await assertProductReservationConsistent(ctx, args.productId, product.name, stock);

    const available =
      (stock?.physicalQuantity ?? 0) - (stock?.reservedQuantity ?? 0);

    if (args.quantity > available) {
      throw new Error(
        `Estoque insuficiente. Disponível: ${available} ${product.unitOfMeasure}`
      );
    }

    const sourceLocationId = await resolveWithdrawalLocation(ctx, args.productId, args.locationId);
    const lotConsumption = await consumeLotLocationStock(ctx, {
      productId: args.productId,
      locationId: sourceLocationId,
      areaId: args.areaId,
      areaIsUnclassified: args.areaIsUnclassified,
      quantity: args.quantity,
    });
    const sourceLocation = await ctx.db.get(sourceLocationId as Id<"storageLocations">);

    const now = Date.now();
    const previousPhysical = stock?.physicalQuantity ?? 0;
    const previousReserved = stock?.reservedQuantity ?? 0;
    const newPhysical = previousPhysical - args.quantity;
    if (!stock) throw new Error("Registro global de estoque não encontrado.");

    await ctx.db.patch(stock._id, { physicalQuantity: newPhysical });

    const consumedLotId = lotConsumption.allocations[0]?.lotId;
    const lotInfo = lotConsumption.allocations
      .map((allocation) => `${allocation.lotNumber}(${allocation.quantity})`)
      .join(", ");

    // Número sequencial da saída (SAI-ANO-SEQ) — usado no vínculo de devoluções
    const exitNumber = await generateExitNumber(ctx);

    const movementId = await ctx.db.insert("stockMovements", {
      productId: args.productId,
      type: "exit",
      quantity: args.quantity,
      previousPhysical,
      newPhysical,
      previousReserved,
      newReserved: previousReserved,
      userId,
      responsibleUserId: args.responsibleUserId,
      responsibleName,
      collectedByName,
      exitNumber,
      areaId: lotConsumption.areaId ?? args.areaId,
      secretariaId: args.secretariaId,
      departamentoId: args.departamentoId,
      unidadeId: args.unidadeId,
      reason: args.reason?.trim() || undefined,
      osNumber: args.osNumber?.trim() || undefined,
      lotId: consumedLotId ?? undefined,
      locationId: sourceLocationId,
      observation: [
        `Responsável pelo material: ${responsibleName}`,
        collectedByName ? `Retirado fisicamente por: ${collectedByName}` : "",
        args.reason ? `Motivo: ${args.reason}` : "",
        args.osNumber ? `O.S.: ${args.osNumber}` : "",
        args.observation ?? "",
        `Destino: ${args.destination}`,
        `Armário: ${sourceLocation?.name ?? sourceLocationId}`,
        `Lotes: ${lotInfo}`,
      ]
        .filter(Boolean)
        .join(" | "),
      timestamp: now,
    });

    await recordLotMovementAllocations(ctx, {
      movementId, productId: args.productId, locationId: sourceLocationId,
      allocations: lotConsumption.allocations,
    });

    // ── 5. Audit ──
    await ctx.db.insert("auditLogs", {
      userId,
      action: "move_stock",
      entity: "stock",
      entityId: args.productId,
      details: `Saída rápida: ${args.quantity}x ${product.name} → ${args.destination}; responsável: ${responsibleName}; retirado por: ${collectedByName ?? "não informado"}`,
      timestamp: now,
    });

    return {
      message: "Saída registrada com sucesso",
      quantity: args.quantity,
      product: product.name,
      newAvailable: newPhysical - previousReserved,
      lotsConsumed: lotConsumption.allocations.length,
    };
  },
});

/**
 * Cleanup: remove test/homologation data.
 * Preserves users, passwords, auth, schema, audit logs.
 */
export const cleanupTestData = internalMutation({
  args: {
    confirm: v.literal(true),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdmin(ctx);
    const deleted: Record<string, number> = {};

    // Delete draft entries
    const drafts = await ctx.db
      .query("entries")
      .withIndex("by_status", (q) => q.eq("status", "draft"))
      .collect();
    for (const d of drafts) {
      const items = await ctx.db
        .query("entryItems")
        .withIndex("by_entry", (q) => q.eq("entryId", d._id))
        .collect();
      for (const item of items) await ctx.db.delete(item._id);
      await ctx.db.delete(d._id);
    }
    deleted.entries_drafts = drafts.length;

    // Delete pending requests
    const pendingRequests = await ctx.db
      .query("requests")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    for (const r of pendingRequests) {
      const items = await ctx.db
        .query("requestItems")
        .withIndex("by_request", (q) => q.eq("requestId", r._id))
        .collect();
      for (const item of items) await ctx.db.delete(item._id);
      await ctx.db.delete(r._id);
    }
    deleted.requests_pending = pendingRequests.length;

    // Reset stock to zero
    const stocks = await ctx.db.query("stock").collect();
    for (const s of stocks) {
      await ctx.db.patch(s._id, { physicalQuantity: 0, reservedQuantity: 0 });
    }
    deleted.stocks_reset = stocks.length;

    // Reset lot quantities
    const lots = await ctx.db.query("lots").collect();
    for (const l of lots) {
      await ctx.db.patch(l._id, { quantityAvailable: 0 });
    }
    deleted.lots_reset = lots.length;

    // Delete stockByLocation
    const sbl = await ctx.db.query("stockByLocation").collect();
    for (const s of sbl) {
      await ctx.db.delete(s._id);
    }
    deleted.stockByLocation_deleted = sbl.length;

    // Audit
    await ctx.db.insert("auditLogs", {
      userId,
      action: "update",
      entity: "seed",
      details: `Limpeza de dados de homologação: ${JSON.stringify(deleted)}`,
      timestamp: Date.now(),
    });

    return { message: "Dados de homologação limpos", deleted };
  },
});

/**
 * Gestão de Estoque SGGD — ESTOQUE DE IMPLANTAÇÃO: validação de integridade (somente leitura).
 *
 * A carga inicial (originType "initial_inventory") representa o estoque físico
 * existente na data de implantação. Esta query NÃO altera nada: apenas confere
 *  - as entradas de implantação (itens, lotes, movimentações, unidades);
 *  - saldo global × saldo por localização, produto a produto;
 *  - ausência de duplicação (1 carga inicial por produto; sem nomes repetidos);
 *  - presença do carimbo de implantação na entrada.
 */
export const implementationStockStatus = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);

    const entries = await ctx.db.query("entries").collect();
    const initialEntries = entries.filter(
      (e) => e.originType === "initial_inventory"
    );
    const initialEntryIds = new Set<string>(initialEntries.map((e) => e._id as string));
    const allMovements = await ctx.db.query("stockMovements").collect();
    const allLots = await ctx.db.query("lots").collect();

    const productIds = new Set<string>();
    const entriesSummary: Array<{
      entryNumber: string;
      receivedAt: number;
      stamped: boolean;
      responsible: string | null;
      itemCount: number;
      lots: number;
      movements: number;
      units: number;
      observation: string | null;
    }> = [];
    let totalUnits = 0;
    let totalLots = 0;
    let totalMovements = 0;
    let totalItems = 0;

    for (const entry of initialEntries) {
      const items = await ctx.db
        .query("entryItems")
        .withIndex("by_entry", (q) => q.eq("entryId", entry._id))
        .collect();
      const entryLots = allLots.filter((l) => l.entryId === entry._id);
      const entryMovements = allMovements.filter((m) => m.entryId === entry._id);
      const responsible = await ctx.db.get(entry.responsibleUserId);
      const units = items.reduce((sum, i) => sum + i.quantity, 0);

      for (const lot of entryLots) productIds.add(lot.productId as string);
      totalUnits += units;
      totalLots += entryLots.length;
      totalMovements += entryMovements.length;
      totalItems += items.length;

      entriesSummary.push({
        entryNumber: entry.entryNumber,
        receivedAt: entry.receivedAt,
        stamped: isImplementationStockStamped(entry.observation),
        responsible: responsible?.name ?? responsible?.email ?? null,
        itemCount: items.length,
        lots: entryLots.length,
        movements: entryMovements.length,
        units,
        observation: entry.observation ?? null,
      });
    }

    // ── Saldo global × localização (produto a produto) ──
    const mismatches: Array<{
      productId: string;
      name: string;
      global: number;
      byLocation: number;
    }> = [];
    const initialLoadsPerProduct: Array<{
      productId: string;
      name: string;
      initialLots: number;
    }> = [];
    const locationTotals = new Map<string, { name: string; quantity: number }>();
    let globalTotal = 0;
    let byLocationTotal = 0;

    for (const productId of productIds) {
      const stock = await ctx.db
        .query("stock")
        .withIndex("by_product", (q) => q.eq("productId", productId as any))
        .first();
      const sblRows = await ctx.db
        .query("stockByLocation")
        .withIndex("by_product", (q) => q.eq("productId", productId as any))
        .collect();
      const product = (await ctx.db.get(productId as any)) as {
        name?: string;
      } | null;
      const physical = stock?.physicalQuantity ?? 0;
      const byLocation = sblRows.reduce((sum, row) => sum + row.quantity, 0);

      globalTotal += physical;
      byLocationTotal += byLocation;

      if (physical !== byLocation) {
        mismatches.push({
          productId,
          name: product?.name ?? productId,
          global: physical,
          byLocation,
        });
      }

      const initialLots = allLots.filter(
        (l) =>
          l.productId === productId &&
          !!l.entryId &&
          initialEntryIds.has(l.entryId) &&
          l.active
      ).length;
      if (initialLots > 1) {
        initialLoadsPerProduct.push({
          productId,
          name: product?.name ?? productId,
          initialLots,
        });
      }

      for (const row of sblRows) {
        const location = await ctx.db.get(row.locationId);
        const key = row.locationId as string;
        const current = locationTotals.get(key) ?? {
          name: location?.name ?? key,
          quantity: 0,
        };
        current.quantity += row.quantity;
        locationTotals.set(key, current);
      }
    }

    // ── Duplicação de cadastro (nomes repetidos entre produtos ativos) ──
    const activeProducts = await ctx.db
      .query("products")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    const nameCounts = new Map<string, number>();
    for (const product of activeProducts) {
      const key = product.name.trim().toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    const duplicateProductNames: string[] = [];
    nameCounts.forEach((count, name) => {
      if (count > 1) duplicateProductNames.push(name);
    });

    return {
      implementationDate: IMPLEMENTATION_STOCK_DATE,
      entries: entriesSummary,
      totals: {
        entries: initialEntries.length,
        items: totalItems,
        units: totalUnits,
        lots: totalLots,
        movements: totalMovements,
        products: productIds.size,
      },
      stock: {
        globalTotal,
        byLocationTotal,
        consistent: mismatches.length === 0,
        mismatches,
      },
      locations: Array.from(locationTotals.entries()).map(([locationId, v]) => ({
        locationId,
        name: v.name,
        quantity: v.quantity,
      })),
      duplicates: {
        initialLoadsPerProduct,
        duplicateProductNames,
      },
      integrityOk:
        mismatches.length === 0 &&
        initialLoadsPerProduct.length === 0 &&
        duplicateProductNames.length === 0,
    };
  },
});

/**
 * Check if initial stock has been loaded.
 */
export const hasInitialStock = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    const stocks = await ctx.db.query("stock").collect();
    const hasAny = stocks.some((s) => s.physicalQuantity > 0);
    return { hasInitialStock: hasAny, totalProducts: stocks.length };
  },
});

/**
 * Status GLOBAL da rotina de implantação inicial.
 * Não classifica o catálogo atual produto a produto: a implantação é única e
 * permanece encerrada após o primeiro registro histórico.
 */
export const getInitialLoadStatus = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const entries = await listInitialLoadEntries(ctx);
    return {
      locked: entries.length > 0,
      implementationDate: IMPLEMENTATION_STOCK_DATE,
      entries: entries.map((entry: any) => ({
        entryNumber: entry.entryNumber,
        status: entry.status,
      })),
    };
  },
});


/**
 * Diagnóstico de reconciliação produto × área × localização × lote.
 *
 * SOMENTE LEITURA: não cria alocações, não corrige saldos e não altera registros.
 * Classifica como evidência completa apenas o caso conservador em que há um
 * único lote ativo, a entrada informa seu local e não há operações posteriores
 * capazes de deslocar/consumir material sem dimensão de lote/local.
 */
export const stockDimensionDiagnostics = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);

    const [products, stocks, locations, areas, lots, entryItems, transfers, movements, returns, inventories, inventoryCounts, locationBalances] =
      await Promise.all([
        ctx.db.query("products").collect(),
        ctx.db.query("stock").collect(),
        ctx.db.query("storageLocations").collect(),
        ctx.db.query("stockAreas").collect(),
        ctx.db.query("lots").collect(),
        ctx.db.query("entryItems").collect(),
        ctx.db.query("stockTransfers").collect(),
        ctx.db.query("stockMovements").collect(),
        ctx.db.query("returns").collect(),
        ctx.db.query("inventories").collect(),
        ctx.db.query("inventoryCounts").collect(),
        ctx.db.query("stockByLocation").collect(),
      ]);

    const locationById = new Map(locations.map((l: any) => [String(l._id), l]));
    const areaById = new Map(areas.map((a: any) => [String(a._id), a]));
    const lotById = new Map(lots.map((l: any) => [String(l._id), l]));
    const lotByNumber = new Map(lots.map((l: any) => [String(l.lotNumber), l]));
    const stockByProduct = new Map(stocks.map((s: any) => [String(s.productId), s]));
    const itemsByLot = new Map<string, any[]>();

    for (const item of entryItems as any[]) {
      if (!item.lotId) continue;
      const lot = lotById.get(String(item.lotId)) ?? lotByNumber.get(String(item.lotId));
      if (!lot) continue;
      const key = String(lot._id);
      const rows = itemsByLot.get(key) ?? [];
      rows.push(item);
      itemsByLot.set(key, rows);
    }

    const rows = products.map((product: any) => {
      const productId = String(product._id);
      const productLots = (lots as any[]).filter((lot) => String(lot.productId) === productId);
      const activeLots = productLots.filter((lot) => lot.active);
      const productStock = stockByProduct.get(productId) as any;
      const productTransfers = (transfers as any[]).filter((t) => String(t.productId) === productId);
      const productMovements = (movements as any[]).filter((m) => String(m.productId) === productId);
      const productReturns = (returns as any[]).filter((r) => String(r.productId) === productId);
      const productInventoryIds = new Set(
        (inventoryCounts as any[])
          .filter((c) => String(c.productId) === productId)
          .map((c) => String(c.inventoryId)),
      );
      const productInventoryCount = productInventoryIds.size;
      const lotRows = activeLots.map((lot: any) => {
        const itemRows = itemsByLot.get(String(lot._id)) ?? [];
        const itemLocationIds = [...new Set(itemRows.map((item) => item.locationId ? String(item.locationId) : null))];
        const movementsForLot = productMovements.filter((movement: any) => {
          const ref = movement.lotId == null ? null : String(movement.lotId);
          return ref === String(lot._id) || ref === String(lot.lotNumber);
        });
        return {
          lotId: String(lot._id),
          lotNumber: lot.lotNumber,
          areaId: lot.areaId ? String(lot.areaId) : null,
          areaName: lot.areaId ? ((areaById.get(String(lot.areaId)) as any)?.name ?? "Área não encontrada") : null,
          quantityReceived: lot.quantityReceived,
          quantityAvailable: lot.quantityAvailable,
          entryItemCount: itemRows.length,
          entryLocationIds: itemLocationIds,
          entryLocationNames: itemLocationIds.filter(Boolean).map((id) => (locationById.get(id as string) as any)?.name ?? "Local não encontrado"),
          movementReferences: movementsForLot.length,
          migrationEvidence: itemRows.length === 1 && itemRows[0].locationId && itemLocationIds.length === 1
            ? "entry_location_only"
            : "incomplete",
        };
      });
      const knownLocationLots = lotRows.filter((lot: any) => lot.migrationEvidence === "entry_location_only").length;
      const productLocationBalances = (locationBalances as any[])
        .filter((balance) => String(balance.productId) === productId)
        .map((balance) => ({
          locationId: String(balance.locationId),
          locationName: (locationById.get(String(balance.locationId)) as any)?.name ?? "Local não encontrado",
          quantity: balance.quantity,
        }));
      const areaTotals = new Map<string, { areaId: string; areaName: string; quantityAvailable: number }>();
      for (const lot of lotRows as any[]) {
        const key = lot.areaId ?? "unclassified";
        const current = areaTotals.get(key) ?? {
          areaId: lot.areaId ?? null,
          areaName: lot.areaName ?? "Sem área",
          quantityAvailable: 0,
        };
        current.quantityAvailable += lot.quantityAvailable;
        areaTotals.set(key, current);
      }
      const postEntryMovements = productMovements.filter((movement: any) => movement.type !== "entry");
      const hasUnscopedOperations = productTransfers.length > 0 || productReturns.length > 0 ||
        postEntryMovements.length > 0 || productInventoryCount > 0;
      return {
        productId,
        productName: product.name,
        globalPhysical: productStock?.physicalQuantity ?? 0,
        globalReserved: productStock?.reservedQuantity ?? 0,
        byLocationPhysical: productLocationBalances.reduce((sum, balance) => sum + balance.quantity, 0),
        globalVsLocationDifference: (productStock?.physicalQuantity ?? 0) - productLocationBalances.reduce((sum, balance) => sum + balance.quantity, 0),
        globalVsLotsDifference: (productStock?.physicalQuantity ?? 0) - activeLots.reduce((sum: number, lot: any) => sum + lot.quantityAvailable, 0),
        locationBalances: productLocationBalances,
        areaLotBalances: Array.from(areaTotals.values()),
        activeLotCount: activeLots.length,
        activeLotsAvailable: activeLots.reduce((sum: number, lot: any) => sum + lot.quantityAvailable, 0),
        activeLotsWithoutArea: activeLots.filter((lot: any) => !lot.areaId || !areaById.has(String(lot.areaId))).length,
        activeLotsWithoutEntryLocation: lotRows.filter((lot: any) => lot.entryLocationIds.length === 0 || lot.entryLocationIds[0] == null).length,
        entryItemsWithLocation: entryItems.filter((item: any) => String(item.productId) === productId && !!item.locationId).length,
        transferCount: productTransfers.length,
        transfersWithoutLot: productTransfers.filter((t: any) => !t.lotId).length,
        returnCount: productReturns.length,
        nonEntryMovementCount: postEntryMovements.length,
        inventoryCountCount: productInventoryCount,
        knownEntryLocationLotCount: knownLocationLots,
        migrationClassification: activeLots.length === 1 && knownLocationLots === 1 && !hasUnscopedOperations
          ? "evidence_complete_candidate"
          : activeLots.length === 0 ? "no_active_lot" : "ambiguous_requires_review",
        lots: lotRows,
      };
    }).filter((row: any) =>
      row.globalPhysical !== 0 || row.globalReserved !== 0 || row.activeLotCount > 0 ||
      row.transferCount > 0 || row.returnCount > 0 || row.nonEntryMovementCount > 0
    ).sort((a: any, b: any) => a.productName.localeCompare(b.productName, "pt-BR"));

    const byLocation = new Map<string, { locationId: string; locationName: string; quantity: number; productCount: number }>();
    for (const balance of locationBalances as any[]) {
      const key = String(balance.locationId);
      const current = byLocation.get(key) ?? {
        locationId: key,
        locationName: (locationById.get(key) as any)?.name ?? "Local não encontrado",
        quantity: 0,
        productCount: 0,
      };
      current.quantity += balance.quantity;
      current.productCount += 1;
      byLocation.set(key, current);
    }

    const globalTotal = (stocks as any[]).reduce((sum, row) => sum + row.physicalQuantity, 0);
    const locationTotal = (locationBalances as any[]).reduce((sum, row) => sum + row.quantity, 0);
    const activeLotTotal = (lots as any[]).filter((lot) => lot.active).reduce((sum, lot) => sum + lot.quantityAvailable, 0);
    const lotReferenceCounts = { byId: 0, byNumber: 0, unresolved: 0, empty: 0 };
    for (const movement of movements as any[]) {
      if (!movement.lotId) {
        lotReferenceCounts.empty++;
      } else if (lotById.has(String(movement.lotId))) {
        lotReferenceCounts.byId++;
      } else if (lotByNumber.has(String(movement.lotId))) {
        lotReferenceCounts.byNumber++;
      } else {
        lotReferenceCounts.unresolved++;
      }
    }

    const classificationCounts = rows.reduce((acc: Record<string, number>, row: any) => {
      acc[row.migrationClassification] = (acc[row.migrationClassification] ?? 0) + 1;
      return acc;
    }, {});

    return {
      generatedAt: Date.now(),
      readOnly: true,
      totals: {
        productsAnalyzed: rows.length,
        globalPhysical: globalTotal,
        byLocationPhysical: locationTotal,
        activeLotsAvailable: activeLotTotal,
        globalVsLocationDifference: globalTotal - locationTotal,
        globalVsLotsDifference: globalTotal - activeLotTotal,
        transfers: transfers.length,
        returns: returns.length,
        movements: movements.length,
        inventories: inventories.length,
      },
      locationBalances: Array.from(byLocation.values()).sort((a, b) => a.locationName.localeCompare(b.locationName, "pt-BR")),
      lotMovementReferenceCounts: lotReferenceCounts,
      migrationClassificationCounts: classificationCounts,
      products: rows,
      warnings: [
        "Diagnóstico somente leitura; nenhuma alocação foi criada ou corrigida.",
        "A classificação evidence_complete_candidate é conservadora e ainda exige conferência antes de qualquer migração.",
        "O histórico de movimentos não contém localização de origem/destino de forma estruturada em todas as operações.",
      ],
    };
  },
});


// Resumo somente de leitura para selecionar área e armário na saída rápida.
// A área é derivada de lots.areaId; o saldo físico continua em stockByLocation.
export const productDimensionSummary = query({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    await requireUser(ctx);
    const [product, lots, balances, areas, locations, stockRows, locationRows] = await Promise.all([
      ctx.db.get(args.productId),
      ctx.db.query("lots").withIndex("by_product", (q: any) => q.eq("productId", args.productId)).collect(),
      ctx.db.query("lotLocationBalances").withIndex("by_product", (q: any) => q.eq("productId", args.productId)).collect(),
      ctx.db.query("stockAreas").collect(),
      ctx.db.query("storageLocations").collect(),
      ctx.db.query("stock").withIndex("by_product", (q: any) => q.eq("productId", args.productId)).collect(),
      ctx.db.query("stockByLocation").withIndex("by_product", (q: any) => q.eq("productId", args.productId)).collect(),
    ]);
    if (!product) throw new Error("Produto não encontrado.");
    const global = getOptionalSingleValidGlobalStock(stockRows, product.name);
    validateUniqueScopedStockRows(locationRows, product.name);
    const areaById = new Map(areas.map((area: any) => [String(area._id), area]));
    const locationById = new Map(locations.map((location: any) => [String(location._id), location]));
    const lotById = new Map(lots.map((lot: any) => [String(lot._id), lot]));
    const grouped = new Map<string, { areaId: string | null; areaName: string; quantityAvailable: number; locations: Map<string, number> }>();
    const seen = new Set<string>();
    const lotLocated = new Map<string, number>();
    const invalidBalances: string[] = [];

    for (const balance of balances as any[]) {
      const lot = lotById.get(String(balance.lotId));
      const location = locationById.get(String(balance.locationId));
      if (!lot) {
        invalidBalances.push("Existe saldo lote/armário vinculado a lote inexistente.");
        continue;
      }
      const key = String(balance.lotId) + "::" + String(balance.locationId);
      if (seen.has(key)) {
        invalidBalances.push("Existe saldo duplicado do mesmo lote no mesmo armário.");
        continue;
      }
      seen.add(key);
      if (!Number.isFinite(balance.quantityAvailable) || balance.quantityAvailable < 0) {
        invalidBalances.push("Existe quantidade inválida em saldo lote/armário.");
        continue;
      }
      if (!location || location.active === false) invalidBalances.push("Existe saldo vinculado a armário inexistente ou inativo.");
      lotLocated.set(String(balance.lotId), (lotLocated.get(String(balance.lotId)) ?? 0) + balance.quantityAvailable);
      const areaId = lot.areaId ? String(lot.areaId) : null;
      const area = areaId ? areaById.get(areaId) as any : null;
      if (areaId && (!area || area.active === false)) invalidBalances.push("Existe lote vinculado a área inexistente ou inativa.");
      const areaKey = areaId ?? "unclassified";
      const group = grouped.get(areaKey) ?? {
        areaId,
        areaName: areaId ? (area?.name ?? "Área não encontrada") : "Sem área",
        quantityAvailable: 0,
        locations: new Map<string, number>(),
      };
      group.quantityAvailable += balance.quantityAvailable;
      group.locations.set(String(balance.locationId), (group.locations.get(String(balance.locationId)) ?? 0) + balance.quantityAvailable);
      grouped.set(areaKey, group);
    }

    let unmappedLotQuantity = 0;
    for (const lot of lots as any[]) {
      const located = lotLocated.get(String(lot._id)) ?? 0;
      if (!Number.isFinite(lot.quantityAvailable) || lot.quantityAvailable < 0) {
        invalidBalances.push("Existe lote com quantidade disponível inválida.");
        continue;
      }
      if (Math.abs(lot.quantityAvailable - located) > 1e-9) unmappedLotQuantity += Math.abs(lot.quantityAvailable - located);
      if (lot.active === false && lot.quantityAvailable > 1e-9) invalidBalances.push("Existe lote inativo com saldo positivo.");
    }

    const areaRows = Array.from(grouped.values()).map((group) => ({
      areaId: group.areaId,
      areaName: group.areaName,
      quantityAvailable: group.quantityAvailable,
      locations: Array.from(group.locations.entries()).map(([locationId, quantityAvailable]) => ({
        locationId,
        locationName: (locationById.get(locationId) as any)?.name ?? "Armário não encontrado",
        quantityAvailable,
      })).sort((a, b) => a.locationName.localeCompare(b.locationName, "pt-BR")),
    })).sort((a, b) => a.areaName.localeCompare(b.areaName, "pt-BR"));

    const totalByLocation = (locationRows as any[]).reduce((sum, row) => sum + row.quantity, 0);
    const totalLots = (lots as any[]).reduce((sum, lot) => sum + (Number.isFinite(lot.quantityAvailable) ? lot.quantityAvailable : 0), 0);
    return {
      productId: args.productId,
      productName: product.name,
      globalPhysical: global?.physicalQuantity ?? 0,
      globalReserved: global?.reservedQuantity ?? 0,
      totalByLocation,
      totalLotsAvailable: totalLots,
      globalVsLocationDifference: (global?.physicalQuantity ?? 0) - totalByLocation,
      globalVsLotsDifference: lots.length > 0 ? (global?.physicalQuantity ?? 0) - totalLots : 0,
      unmappedLotQuantity,
      invalidBalances,
      areas: areaRows,
      readOnly: true,
    };
  },
});


/**
 * Diagnóstico conservador de rastreabilidade histórica lote × armário.
 * Apenas consulta; candidatos são sugestões de evidência e nunca gravados.
 */
async function readLotLocationMigrationReadiness(ctx: any) {
    const [
      products, lots, lotBalances, locations, stocks, locationRows,
      entryItems, entries, movements, transfers, returns,
    ] = await Promise.all([
      ctx.db.query("products").collect(),
      ctx.db.query("lots").collect(),
      ctx.db.query("lotLocationBalances").collect(),
      ctx.db.query("storageLocations").collect(),
      ctx.db.query("stock").collect(),
      ctx.db.query("stockByLocation").collect(),
      ctx.db.query("entryItems").collect(),
      ctx.db.query("entries").collect(),
      ctx.db.query("stockMovements").collect(),
      ctx.db.query("stockTransfers").collect(),
      ctx.db.query("returns").collect(),
    ]);
    const locationNames = new Map(locations.map((location: any) => [String(location._id), location.name]));
    const entryItemsByLot = new Map<string, any[]>();
    for (const item of entryItems as any[]) {
      if (!item.lotId) continue;
      const key = String(item.lotId);
      entryItemsByLot.set(key, [...(entryItemsByLot.get(key) ?? []), item]);
    }
    const entryById = new Map(entries.map((entry: any) => [String(entry._id), entry]));
    const readinessProducts: LotLocationReadinessReport["products"] = [];
    for (const product of products as any[]) {
      const productLots = (lots as any[]).filter((lot) => String(lot.productId) === String(product._id));
      // Produtos sem lote histórico também entram no relatório: saldo positivo sem lote deve ser bloqueado.
      const productBalances = (lotBalances as any[]).filter((row) => String(row.productId) === String(product._id));
      const productLocalRows = (locationRows as any[]).filter((row) => String(row.productId) === String(product._id));
      const globalRows = (stocks as any[]).filter((row) => String(row.productId) === String(product._id));
      const global = globalRows.length === 1 ? globalRows[0] : null;
      let globalError: string | null = null;
      if (globalRows.length > 1) {
        globalError = `Há ${globalRows.length} registros globais duplicados.`;
      } else if (globalRows.length === 0 && (
        productLocalRows.some((row: any) => Number.isFinite(row.quantity) && row.quantity > 1e-9) ||
        productLots.some((lot: any) => Number.isFinite(lot.quantityAvailable) && lot.quantityAvailable > 1e-9)
      )) {
        globalError = "Há saldo físico ou lote disponível sem registro global de estoque.";
      } else if (globalRows.length === 1) {
        const currentGlobal = globalRows[0];
        if (!Number.isFinite(currentGlobal.physicalQuantity) || !Number.isFinite(currentGlobal.reservedQuantity) ||
          currentGlobal.physicalQuantity < 0 || currentGlobal.reservedQuantity < 0 ||
          currentGlobal.reservedQuantity > currentGlobal.physicalQuantity) {
          globalError = "Registro global com quantidades inválidas.";
        }
      }
      const balanceScopeKeys = productBalances.map((row: any) => `${String(row.lotId)}::${String(row.locationId)}`);
      const duplicateBalanceScopeCount = balanceScopeKeys.length - new Set(balanceScopeKeys).size;
      const invalidBalanceCount = productBalances.filter((row: any) =>
        !Number.isFinite(row.quantityAvailable) || row.quantityAvailable < 0,
      ).length;
      const orphanBalanceCount = productBalances.filter((row: any) =>
        !productLots.some((lot: any) => String(lot._id) === String(row.lotId)),
      ).length;
      const invalidLotCount = productLots.filter((lot: any) =>
        !Number.isFinite(lot.quantityAvailable) || lot.quantityAvailable < 0 ||
        !Number.isFinite(lot.quantityReceived) || lot.quantityReceived < 0 ||
        (lot.active === false && lot.quantityAvailable > 1e-9) ||
        lot.quantityAvailable > lot.quantityReceived + 1e-9,
      ).length;
      const lotDetails = productLots.map((lot: any) => {
        const balancesForLot = productBalances.filter((row: any) => String(row.lotId) === String(lot._id));
        const mappedQuantity = balancesForLot.reduce((sum: number, row: any) =>
          sum + (Number.isFinite(row.quantityAvailable) ? row.quantityAvailable : 0), 0);
        const mappedLocations = balancesForLot.map((row: any) => ({
          locationId: String(row.locationId),
          quantity: row.quantityAvailable,
        }));
        const duplicateLocations = balancesForLot.length !== new Set(balancesForLot.map((row: any) => String(row.locationId))).size;
        const entryItemsForLot = entryItemsByLot.get(String(lot._id)) ?? [];
        const candidateIds = [...new Set(entryItemsForLot.map((item: any) => item.locationId ? String(item.locationId) : "").filter(Boolean))];
        const originalEntryId = String(lot.entryId ?? "");
        const originalEntry = entryById.get(originalEntryId);
        const candidateEvidence = entryItemsForLot.length === 1 &&
          entryItemsForLot[0].productId === lot.productId &&
          String(entryItemsForLot[0].entryId) === originalEntryId &&
          Number.isFinite(entryItemsForLot[0].quantity) &&
          Math.abs(entryItemsForLot[0].quantity - lot.quantityReceived) <= 1e-9 &&
          candidateIds.length === 1 &&
          Math.abs(lot.quantityAvailable - lot.quantityReceived) <= 1e-9 &&
          Boolean(originalEntry) &&
          candidateIds[0] !== "";
        const laterMovements = (movements as any[]).filter((movement) =>
          String(movement.productId) === String(product._id) &&
          movement.timestamp >= lot.receivedAt &&
          String(movement.entryId ?? "") !== originalEntryId,
        );
        const laterTransfers = (transfers as any[]).filter((transfer) =>
          String(transfer.productId) === String(product._id) && transfer.createdAt >= lot.receivedAt,
        );
        const laterReturns = (returns as any[]).filter((returned) =>
          String(returned.productId) === String(product._id) && returned.createdAt >= lot.receivedAt,
        );
        const closedUnusedReturnAtSource = isClosedUnusedReturnAtSource({
          lotId: String(lot._id),
          sourceLocationId: candidateIds[0] ?? "",
          movements: laterMovements.map((movement: any) => ({
            id: String(movement._id),
            type: movement.type,
            lotId: movement.lotId ? String(movement.lotId) : null,
            quantity: movement.quantity,
            exitMovementId: movement.exitMovementId ? String(movement.exitMovementId) : null,
            locationId: movement.locationId ? String(movement.locationId) : null,
            canceled: movement.canceled === true,
          })),
          returns: laterReturns.map((returned: any) => ({
            lotId: returned.lotId ? String(returned.lotId) : null,
            exitMovementId: returned.exitMovementId ? String(returned.exitMovementId) : null,
            quantity: returned.quantity,
            locationId: returned.locationId ? String(returned.locationId) : null,
            condition: returned.condition ?? null,
          })),
        });
        const noPostReceiptMovements = laterMovements.length === 0 && laterReturns.length === 0;
        const locationHistoryIsSafe = noPostReceiptMovements || closedUnusedReturnAtSource;

        let status: "mapped" | "candidate" | "divergent" | "ambiguous" | "unmapped";
        let candidateLocationId: string | null = null;
        if (balancesForLot.length > 0) {
          status = duplicateLocations || invalidBalanceCount > 0 ||
            Math.abs(mappedQuantity - lot.quantityAvailable) > 1e-9 ||
            mappedLocations.some((row) => !locationNames.has(row.locationId))
            ? "divergent"
            : "mapped";
        } else if (candidateEvidence && locationHistoryIsSafe && laterTransfers.length === 0) {
          status = "candidate";
          candidateLocationId = candidateIds[0];
        } else if (candidateIds.length > 0 || laterMovements.length > 0 || laterTransfers.length > 0 || laterReturns.length > 0) {
          status = "ambiguous";
        } else {
          status = "unmapped";
        }
        return {
          lotId: String(lot._id),
          lotNumber: lot.lotNumber,
          quantityAvailable: lot.quantityAvailable,
          status,
          candidateLocationId,
          mappedLocations,
        };
      });
      const localByLocation = new Map<string, number>();
      const localDuplicateCounts = new Map<string, number>();
      for (const row of productLocalRows) {
        const key = String(row.locationId);
        localByLocation.set(key, (localByLocation.get(key) ?? 0) + row.quantity);
        localDuplicateCounts.set(key, (localDuplicateCounts.get(key) ?? 0) + 1);
      }
      const mappedByLocation = new Map<string, number>();
      for (const row of productBalances) {
        const key = String(row.locationId);
        mappedByLocation.set(key, (mappedByLocation.get(key) ?? 0) + row.quantityAvailable);
      }
      const candidateByLocation = new Map<string, number>();
      for (const lot of lotDetails) {
        if (lot.status === "candidate" && lot.candidateLocationId) {
          const key = lot.candidateLocationId;
          candidateByLocation.set(key, (candidateByLocation.get(key) ?? 0) + lot.quantityAvailable);
        }
      }
      const localComparison = [...new Set([
        ...localByLocation.keys(), ...mappedByLocation.keys(), ...candidateByLocation.keys(),
      ])].map((locationId) => ({
        locationId,
        physicalQuantity: localByLocation.get(locationId) ?? 0,
        mappedLotQuantity: mappedByLocation.get(locationId) ?? 0,
        candidateLotQuantity: candidateByLocation.get(locationId) ?? 0,
        duplicatePhysicalRows: Math.max(0, (localDuplicateCounts.get(locationId) ?? 0) - 1),
      }));
      const globalPhysical = global?.physicalQuantity ?? 0;
      const localPhysicalTotal = productLocalRows.reduce((sum: number, row: any) => sum + row.quantity, 0);
      const lotsAvailableTotal = productLots.reduce((sum: number, lot: any) =>
        sum + (Number.isFinite(lot.quantityAvailable) ? lot.quantityAvailable : 0), 0);
      const mappedLotTotal = productBalances.reduce((sum: number, row: any) =>
        sum + (Number.isFinite(row.quantityAvailable) ? row.quantityAvailable : 0), 0);
      const candidateLotTotal = lotDetails.filter((lot) => lot.status === "candidate")
        .reduce((sum: number, lot) => sum + lot.quantityAvailable, 0);
      readinessProducts.push({
        productId: String(product._id),
        productName: product.name,
        globalPhysical,
        globalReserved: global?.reservedQuantity ?? 0,
        globalError,
        localPhysicalTotal,
        lotsAvailableTotal,
        candidateTotalsAlign: localComparison.every((row) =>
          Math.abs(row.physicalQuantity - row.mappedLotQuantity - row.candidateLotQuantity) <= 1e-9,
        ) && Math.abs(globalPhysical - mappedLotTotal - candidateLotTotal) <= 1e-9,
        invalidLotCount,
        invalidBalanceCount,
        duplicateBalanceScopeCount,
        orphanBalanceCount,
        localComparison,
        lots: lotDetails,
      });
    }
    const report = {
      readOnly: true as const,
      migrationApplied: false as const,
      locations: locations.map((location: any) => ({
        locationId: String(location._id),
        name: location.name,
        active: location.active !== false,
      })),
      products: readinessProducts,
    };
    const plan = buildReadonlyLotLocationPlan(report);
    return {
      generatedAt: Date.now(),
      readOnly: true,
      migrationApplied: false,
      report,
      plan,
      warning: "Candidatos são inferências documentais; não executam migração. Produtos divergentes, ambíguos ou sem evidência suficiente permanecem bloqueados.",
    };
}

export const lotLocationMigrationReadiness = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    return readLotLocationMigrationReadiness(ctx);
  },
});

export const lotLocationMigrationReadinessInternal = internalQuery({
  args: {},
  handler: async (ctx) => readLotLocationMigrationReadiness(ctx),
});


export const stockDimensionOverview = query({
  args: {},
  handler: async (ctx) => {
    await requireUser(ctx);
    const [products, lots, balances, areas, locations, stocks, locationRows] = await Promise.all([
      ctx.db.query("products").collect(),
      ctx.db.query("lots").collect(),
      ctx.db.query("lotLocationBalances").collect(),
      ctx.db.query("stockAreas").collect(),
      ctx.db.query("storageLocations").collect(),
      ctx.db.query("stock").collect(),
      ctx.db.query("stockByLocation").collect(),
    ]);
    const areaById = new Map(areas.map((area: any) => [String(area._id), area]));
    const locationById = new Map(locations.map((location: any) => [String(location._id), location]));
    const result = products.map((product: any) => {
      const productLots = (lots as any[]).filter((lot) => String(lot.productId) === String(product._id));
      const productBalances = (balances as any[]).filter((balance) => String(balance.productId) === String(product._id));
      const productLocations = (locationRows as any[]).filter((row) => String(row.productId) === String(product._id));
      const global = (stocks as any[]).filter((row) => String(row.productId) === String(product._id));
      const globalPhysical = global.length === 1 ? global[0].physicalQuantity : 0;
      const areasMap = new Map<string, { areaId: string | null; areaName: string; quantityAvailable: number; locations: Map<string, number> }>();
      const keys = new Set<string>();
      let invalidBalanceCount =
        global.length > 1 || (global.length === 0 && (productLots.length > 0 || productLocations.length > 0))
          ? 1
          : 0;
      if (global.length === 1) {
        const row = global[0];
        if (!Number.isFinite(row.physicalQuantity) || row.physicalQuantity < 0 ||
            !Number.isFinite(row.reservedQuantity) || row.reservedQuantity < 0 ||
            row.reservedQuantity > row.physicalQuantity) {
          invalidBalanceCount++;
        }
      }
      const locationKeys = new Set<string>();
      for (const row of productLocations) {
        const key = String(row.locationId);
        if (locationKeys.has(key)) invalidBalanceCount++;
        locationKeys.add(key);
        const location = locationById.get(key) as any;
        if (!location || location.active === false ||
            !Number.isFinite(row.quantity) || row.quantity < 0) {
          invalidBalanceCount++;
        }
      }
      for (const lot of productLots) {
        if (!Number.isFinite(lot.quantityAvailable) || lot.quantityAvailable < 0) {
          invalidBalanceCount++;
        }
        if (lot.areaId) {
          const area = areaById.get(String(lot.areaId)) as any;
          if (!area || area.active === false) invalidBalanceCount++;
        }
      }
      for (const balance of productBalances) {
        const lot = productLots.find((candidate) => String(candidate._id) === String(balance.lotId));
        if (!lot || !Number.isFinite(balance.quantityAvailable) || balance.quantityAvailable < 0) {
          invalidBalanceCount++;
          continue;
        }
        const key = `${String(balance.lotId)}::${String(balance.locationId)}`;
        if (keys.has(key)) {
          invalidBalanceCount++;
          continue;
        }
        keys.add(key);
        const areaId = lot.areaId ? String(lot.areaId) : null;
        const area = areaId ? areaById.get(areaId) as any : null;
        if (areaId && (!area || area.active === false)) invalidBalanceCount++;
        const areaName = areaId ? (area?.name ?? "Área não encontrada") : "Sem área";
        const areaKey = areaId ?? "unclassified";
        const locationId = String(balance.locationId);
        const location = locationById.get(locationId) as any;
        if (!location || location.active === false) invalidBalanceCount++;
        const group = areasMap.get(areaKey) ?? { areaId, areaName, quantityAvailable: 0, locations: new Map<string, number>() };
        group.quantityAvailable += balance.quantityAvailable;
        group.locations.set(locationId, (group.locations.get(locationId) ?? 0) + balance.quantityAvailable);
        areasMap.set(areaKey, group);
      }
      const areaRows = Array.from(areasMap.values()).map((group) => ({
        areaId: group.areaId,
        areaName: group.areaName,
        quantityAvailable: group.quantityAvailable,
        locations: Array.from(group.locations.entries()).map(([locationId, quantityAvailable]) => ({
          locationId,
          locationName: (locationById.get(locationId) as any)?.name ?? "Armário não encontrado",
          quantityAvailable,
        })).sort((a, b) => a.locationName.localeCompare(b.locationName, "pt-BR")),
      })).sort((a, b) => a.areaName.localeCompare(b.areaName, "pt-BR"));
      // Soma diferenças por lote; diferenças opostas entre lotes não podem se anular.
      const unmappedLotQuantity = productLots.reduce((sum, lot) => {
        const lotQuantity = Number.isFinite(lot.quantityAvailable) ? lot.quantityAvailable : 0;
        const locatedQuantity = productBalances
          .filter((balance) => String(balance.lotId) === String(lot._id))
          .reduce((total, balance) => total + (Number.isFinite(balance.quantityAvailable) ? balance.quantityAvailable : 0), 0);
        return sum + Math.abs(lotQuantity - locatedQuantity);
      }, 0) + productBalances
        .filter((balance) => !productLots.some((lot) => String(lot._id) === String(balance.lotId)))
        .reduce((sum, balance) => sum + Math.abs(Number.isFinite(balance.quantityAvailable) ? balance.quantityAvailable : 0), 0);
      const lotTotal = productLots.reduce((sum, lot) => sum + (Number.isFinite(lot.quantityAvailable) ? lot.quantityAvailable : 0), 0);
      const lotRows = productLots.map((lot: any) => ({
        lotId: String(lot._id),
        lotNumber: lot.lotNumber,
        areaName: lot.areaId ? ((areaById.get(String(lot.areaId)) as any)?.name ?? "Área não encontrada") : "Sem área",
        quantityAvailable: lot.quantityAvailable,
        locations: productBalances.filter((balance) => String(balance.lotId) === String(lot._id)).map((balance) => ({
          locationId: String(balance.locationId),
          locationName: (locationById.get(String(balance.locationId)) as any)?.name ?? "Armário não encontrado",
          quantityAvailable: balance.quantityAvailable,
        })),
      })).filter((lot: any) => lot.quantityAvailable > 0 || lot.locations.length > 0);
      const locationTotal = productLocations.reduce((sum, row) => sum + row.quantity, 0);
      const physical = productLocations.reduce((sum, row) => sum + row.quantity, 0);
      return {
        productId: String(product._id),
        productName: product.name,
        globalPhysical,
        globalStockRowCount: global.length,
        globalVsLocationDifference: global.length === 1 ? globalPhysical - locationTotal : null,
        globalVsLotsDifference: productLots.length > 0 ? globalPhysical - lotTotal : null,
        unmappedLotQuantity,
        invalidBalanceCount,
        areas: areaRows,
        lots: lotRows,
        // Produtos legados sem lotes continuam visíveis por armário, sem inventar área/lote.
        untrackedLocations: productLots.length === 0 ? productLocations.map((row: any) => ({
          locationId: String(row.locationId),
          locationName: (locationById.get(String(row.locationId)) as any)?.name ?? "Armário não encontrado",
          quantityAvailable: row.quantity,
        })) : [],
        locationPhysical: physical,
      };
    }).filter((row: any) =>
      row.globalPhysical !== 0 || row.locationPhysical !== 0 || row.areas.length > 0 ||
      row.unmappedLotQuantity > 0 || row.invalidBalanceCount > 0 || row.untrackedLocations.length > 0
    ).sort((a: any, b: any) => a.productName.localeCompare(b.productName, "pt-BR"));
    return { generatedAt: Date.now(), readOnly: true, products: result };
  },
});
