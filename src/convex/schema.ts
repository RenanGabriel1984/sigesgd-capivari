import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// ─── Role Validators ─────────────────────────────────────────────────────────
export const ROLES = {
  ADMIN: "admin",
  STOCK_MANAGER: "stock_manager",
  DIRECTOR: "director",
  SECRETARY: "secretary",
  TECHNICIAN: "technician",
  PATRIMONY_MANAGER: "patrimony_manager",
} as const;

export const roleValidator = v.union(
  v.literal(ROLES.ADMIN),
  v.literal(ROLES.STOCK_MANAGER),
  v.literal(ROLES.DIRECTOR),
  v.literal(ROLES.SECRETARY),
  v.literal(ROLES.TECHNICIAN),
  v.literal(ROLES.PATRIMONY_MANAGER),
);

// ─── Organization Types ──────────────────────────────────────────────────────
export const ORG_TYPES = {
  PREFEITURA: "prefeitura",
  PACO_MUNICIPAL: "paco_municipal",
  GABINETE: "gabinete",
  SECRETARIA: "secretaria",
  DEPARTAMENTO: "departamento",
  UNIDADE: "unidade",
} as const;

export const orgTypeValidator = v.union(
  v.literal(ORG_TYPES.PREFEITURA),
  v.literal(ORG_TYPES.PACO_MUNICIPAL),
  v.literal(ORG_TYPES.GABINETE),
  v.literal(ORG_TYPES.SECRETARIA),
  v.literal(ORG_TYPES.DEPARTAMENTO),
  v.literal(ORG_TYPES.UNIDADE),
);

// ─── Stock Movement Types ────────────────────────────────────────────────────
export const MOVEMENT_TYPES = {
  ENTRY: "entry",
  EXIT: "exit",
  TRANSFER: "transfer",
  ADJUSTMENT: "adjustment",
  RETURN: "return",
} as const;

export const movementTypeValidator = v.union(
  v.literal(MOVEMENT_TYPES.ENTRY),
  v.literal(MOVEMENT_TYPES.EXIT),
  v.literal(MOVEMENT_TYPES.TRANSFER),
  v.literal(MOVEMENT_TYPES.ADJUSTMENT),
  v.literal(MOVEMENT_TYPES.RETURN),
);

// ─── Request Status ──────────────────────────────────────────────────────────
export const REQUEST_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
} as const;

export const requestStatusValidator = v.union(
  v.literal(REQUEST_STATUS.PENDING),
  v.literal(REQUEST_STATUS.APPROVED),
  v.literal(REQUEST_STATUS.REJECTED),
  v.literal(REQUEST_STATUS.DELIVERED),
  v.literal(REQUEST_STATUS.CANCELLED),
);

// ─── Audit Action Types ──────────────────────────────────────────────────────
export const AUDIT_ACTIONS = {
  CREATE: "create",
  UPDATE: "update",
  ACTIVATE: "activate",
  DEACTIVATE: "deactivate",
  APPROVE: "approve",
  REJECT: "reject",
  CANCEL: "cancel",
  MOVE_STOCK: "move_stock",
  LOGIN: "login",
  LOGOUT: "logout",
  DELIVER: "deliver",
  PASSWORD_CHANGE: "password_change",
  PASSWORD_RESET: "password_reset",
  RESERVE: "reserve",
  TONER_UPDATE: "toner_update",
  CONFIRM_ENTRY: "confirm_entry",
  REVERSE_ENTRY: "reverse_entry",
  OPEN_INVENTORY: "open_inventory",
  COUNT_INVENTORY: "count_inventory",
  CLOSE_INVENTORY: "close_inventory",
  RETURN_STOCK: "return_stock",
  REVERSE_EXIT: "reverse_exit",
  TRANSFER_STOCK: "transfer_stock",
  GOMAQ_EXCHANGE: "gomaq_exchange",
  GOMAQ_COLLECTION: "gomaq_collection",
  GOMAQ_ORDER: "gomaq_order",
  ASSET_CREATE: "asset_create",
  ASSET_UPDATE: "asset_update",
  ASSET_ASSIGN: "asset_assign",
  ASSET_TRANSFER: "asset_transfer",
  ASSET_MAINTENANCE: "asset_maintenance",
  ASSET_DISPOSAL: "asset_disposal",
  ASSET_PART_INSTALL: "asset_part_install",
  ASSET_PART_REMOVE: "asset_part_remove",
  LICENSE_CREATE: "license_create",
  LICENSE_ASSIGN: "license_assign",
  /**
   * Alteração de PARÂMETROS de reposição (mínimo/ideal/consumo mensal).
   * NÃO é movimentação de estoque: vai para `auditLogs`, nunca para
   * `stockMovements`, e jamais altera quantidade física ou lote.
   */
  STOCK_PARAMETER_UPDATE: "stock_parameter_update",
  /**
   * Alteração da EMBALAGEM (unidade base / unidade de embalagem / fator).
   * Também NÃO é movimentação de estoque: vai para `auditLogs`, nunca para
   * `stockMovements`, e jamais altera quantidade, lote ou NF-e.
   */
  PRODUCT_PACKAGING_UPDATE: "product_packaging_update",
  PERMISSION_DENIED: "permission_denied",
} as const;

export const auditActionValidator = v.union(
  v.literal(AUDIT_ACTIONS.CREATE),
  v.literal(AUDIT_ACTIONS.UPDATE),
  v.literal(AUDIT_ACTIONS.ACTIVATE),
  v.literal(AUDIT_ACTIONS.DEACTIVATE),
  v.literal(AUDIT_ACTIONS.APPROVE),
  v.literal(AUDIT_ACTIONS.REJECT),
  v.literal(AUDIT_ACTIONS.CANCEL),
  v.literal(AUDIT_ACTIONS.MOVE_STOCK),
  v.literal(AUDIT_ACTIONS.LOGIN),
  v.literal(AUDIT_ACTIONS.LOGOUT),
  v.literal(AUDIT_ACTIONS.DELIVER),
  v.literal(AUDIT_ACTIONS.PASSWORD_CHANGE),
  v.literal(AUDIT_ACTIONS.PASSWORD_RESET),
  v.literal(AUDIT_ACTIONS.RESERVE),
  v.literal(AUDIT_ACTIONS.TONER_UPDATE),
  v.literal(AUDIT_ACTIONS.CONFIRM_ENTRY),
  v.literal(AUDIT_ACTIONS.REVERSE_ENTRY),
  v.literal(AUDIT_ACTIONS.OPEN_INVENTORY),
  v.literal(AUDIT_ACTIONS.COUNT_INVENTORY),
  v.literal(AUDIT_ACTIONS.CLOSE_INVENTORY),
  v.literal(AUDIT_ACTIONS.RETURN_STOCK),
  v.literal(AUDIT_ACTIONS.REVERSE_EXIT),
  v.literal(AUDIT_ACTIONS.TRANSFER_STOCK),
  v.literal(AUDIT_ACTIONS.GOMAQ_EXCHANGE),
  v.literal(AUDIT_ACTIONS.GOMAQ_COLLECTION),
  v.literal(AUDIT_ACTIONS.GOMAQ_ORDER),
  v.literal(AUDIT_ACTIONS.ASSET_CREATE),
  v.literal(AUDIT_ACTIONS.ASSET_UPDATE),
  v.literal(AUDIT_ACTIONS.ASSET_ASSIGN),
  v.literal(AUDIT_ACTIONS.ASSET_TRANSFER),
  v.literal(AUDIT_ACTIONS.ASSET_MAINTENANCE),
  v.literal(AUDIT_ACTIONS.ASSET_DISPOSAL),
  v.literal(AUDIT_ACTIONS.ASSET_PART_INSTALL),
  v.literal(AUDIT_ACTIONS.ASSET_PART_REMOVE),
  v.literal(AUDIT_ACTIONS.LICENSE_CREATE),
  v.literal(AUDIT_ACTIONS.LICENSE_ASSIGN),
  v.literal(AUDIT_ACTIONS.STOCK_PARAMETER_UPDATE),
  v.literal(AUDIT_ACTIONS.PRODUCT_PACKAGING_UPDATE),
  v.literal(AUDIT_ACTIONS.PERMISSION_DENIED),
);

// ─── Material Type (entrada/lote) ────────────────────────────────────────────
// Material de CONSUMO: toner, ribbon, cabo, conector, fita, pasta térmica...
// Material PERMANENTE: bens duráveis patrimoniais (computador, monitor, switch...)
export const MATERIAL_TYPES = {
  CONSUMPTION: "consumption",
  PERMANENT: "permanent",
} as const;

export const materialTypeValidator = v.union(
  v.literal(MATERIAL_TYPES.CONSUMPTION),
  v.literal(MATERIAL_TYPES.PERMANENT),
);

// Situações patrimoniais preparadas para fluxo administrativo posterior.
// A remoção/alienação permanece com o setor responsável.
export const PATRIMONY_STATUSES = {
  IN_STOCK: "in_stock",
  IN_USE: "in_use",
  MAINTENANCE: "maintenance",
  IDLE: "idle",
  TRANSFERRED: "transferred",
  DISPOSAL_PENDING: "disposal_pending",
  UNSERVICEABLE: "unserviceable",
  DISPOSED: "disposed",
} as const;

export const patrimonyStatusValidator = v.union(
  v.literal(PATRIMONY_STATUSES.IN_STOCK),
  v.literal(PATRIMONY_STATUSES.IN_USE),
  v.literal(PATRIMONY_STATUSES.MAINTENANCE),
  v.literal(PATRIMONY_STATUSES.IDLE),
  v.literal(PATRIMONY_STATUSES.TRANSFERRED),
  v.literal(PATRIMONY_STATUSES.DISPOSAL_PENDING),
  v.literal(PATRIMONY_STATUSES.UNSERVICEABLE),
  v.literal(PATRIMONY_STATUSES.DISPOSED),
);

// ─── Return Condition (condição do material devolvido) ───────────────────────
export const RETURN_CONDITIONS = {
  UNUSED: "unused",
  PARTIALLY_USED: "partially_used",
  DEFECTIVE: "defective",
  OTHER: "other",
} as const;

export const returnConditionValidator = v.union(
  v.literal(RETURN_CONDITIONS.UNUSED),
  v.literal(RETURN_CONDITIONS.PARTIALLY_USED),
  v.literal(RETURN_CONDITIONS.DEFECTIVE),
  v.literal(RETURN_CONDITIONS.OTHER),
);

// ─── Units of Measure ────────────────────────────────────────────────────────
export const UNIT_OF_MEASURE_VALUES = [
  "un", "pc", "cx", "m", "rl", "pct", "po", "kt", "outro",
] as const;

// ─── Schema ──────────────────────────────────────────────────────────────────
const schema = defineSchema(
  {
    // ── Auth tables (managed by @convex-dev/auth) ──
    ...authTables,

    // ── Users ──
    users: defineTable({
      name: v.optional(v.string()),
      image: v.optional(v.string()),
      email: v.optional(v.string()),
      emailVerificationTime: v.optional(v.number()),
      isAnonymous: v.optional(v.boolean()),
      role: v.optional(roleValidator),
      active: v.optional(v.boolean()),
      organizationId: v.optional(v.id("organizations")),
      lastLoginAt: v.optional(v.number()),
      requiresPasswordReset: v.optional(v.boolean()),
      createdAt: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
    }).index("email", ["email"])
      .index("by_role", ["role"])
      .index("by_active", ["active"]),

    // ── Passwords (custom email + password auth) ──
    passwords: defineTable({
      userId: v.id("users"),
      passwordHash: v.string(),
      salt: v.string(),
      requiresReset: v.boolean(),
    }).index("by_user", ["userId"]),

    // ── Organizations (hierarchical) ──
    organizations: defineTable({
      name: v.string(),
      type: orgTypeValidator,
      parentId: v.optional(v.id("organizations")),
      active: v.boolean(),
      startDate: v.optional(v.string()),
      endDate: v.optional(v.string()),
      observation: v.optional(v.string()),
    }).index("by_parent", ["parentId"])
      .index("by_type", ["type"])
      .index("by_active", ["active"]),

    // ── Categories ──
    categories: defineTable({
      name: v.string(),
      description: v.optional(v.string()),
      active: v.boolean(),
    }).index("by_active", ["active"]),

    // ── Products (Itens do Estoque) ──
    products: defineTable({
      name: v.string(),
      description: v.optional(v.string()),
      categoryId: v.id("categories"),
      unitOfMeasure: v.string(),
      internalCode: v.optional(v.string()),
      // GTIN/EAN do cadastro; código interno e EAN são camadas independentes.
      ean: v.optional(v.string()),
      manufacturer: v.optional(v.string()),
      model: v.optional(v.string()),
      brand: v.optional(v.string()),
      specification: v.optional(v.string()),
      active: v.boolean(),
      // ── Parametrização de reposição (INDEPENDENTE do estoque físico) ──
      // minimumStock/idealStock: ANULÁVEIS de propósito. `null` = "ainda não
      // parametrizado"; `0` = "zero é um valor real configurado". Os dois
      // estados NÃO são sinônimos e o sistema nunca os confunde.
      minimumStock: v.optional(v.number()),
      idealStock: v.optional(v.number()),
      // Referência OPERACIONAL de planejamento (unidades consumidas por mês).
      // NUNCA é calculada automaticamente: quem define é o operador.
      monthlyConsumptionTarget: v.optional(v.number()),
      // Opt-in do produto na fila de reposição da tela de parametrização.
      replenishmentEnabled: v.optional(v.boolean()),
      // Observação livre do gestor sobre a reposição do item.
      replenishmentNote: v.optional(v.string()),
      maximumStock: v.number(),
      observation: v.optional(v.string()),
      photo: v.optional(v.string()),
      // Prepared for future lot/serial tracking
      hasSerial: v.optional(v.boolean()),
      standardOrderQuantity: v.optional(v.number()),
      // ── Conversão de embalagem (configurável; NUNCA inferida automaticamente) ──
      // baseUnit: unidade da visão operacional (ex.: "un").
      // packagingUnit: unidade de apresentação/embalagem (ex.: "caixa").
      // conversionFactor: 1 embalagem = N unidades-base (ex.: 50).
      // Ausentes → o produto NÃO tem conversão (unidade de estoque = unitOfMeasure).
      baseUnit: v.optional(v.string()),
      packagingUnit: v.optional(v.string()),
      conversionFactor: v.optional(v.number()),
    }).index("by_category", ["categoryId"])
      .index("by_active", ["active"])
      .index("by_code", ["internalCode"])
      .index("by_ean", ["ean"])
      .index("by_name", ["name"]),

    // ── Stock (per product) ──
    stock: defineTable({
      productId: v.id("products"),
      physicalQuantity: v.number(),
      reservedQuantity: v.number(),
    }).index("by_product", ["productId"]),

    // ── Suppliers ──
    suppliers: defineTable({
      legalName: v.string(),
      tradeName: v.optional(v.string()),
      // CNPJ normalizado (apenas dígitos; vícios de digitação são rejeitados por
      // `assertValidCnpj`). A busca por CNPJ ignora pontuação/máscara.
      cnpj: v.optional(v.string()),
      // Pessoa física/jurídica para contato: pode ser o próprio representante,
      // um setor ou um contato genérico.
      contactPerson: v.optional(v.string()),
      contact: v.optional(v.string()),
      // Máscaras visuais nas telas; valores normalizados no backend.
      phone: v.optional(v.string()),
      email: v.optional(v.string()),
      // Endereço estruturado (Campos Complementares). Campos ausentes significam
      // "ainda não informados" — NÃO significam que o campo textual legado seja
      // vazio ou contrario ao novo. O campo `addressLegacy` é a referência do
      // antigo campo livre até o fornecedor ser revisitado.
      addressType: v.optional(v.union(
        v.literal("rua"), v.literal("avenida"), v.literal("travessa"),
        v.literal("alameda"), v.literal("rodovia"), v.literal("estrada"),
        v.literal("outro"),
      )),
      streetName: v.optional(v.string()),
      number: v.optional(v.string()),
      complement: v.optional(v.string()),
      district: v.optional(v.string()),
      postalCode: v.optional(v.string()),
      city: v.optional(v.string()),
      state: v.optional(v.string()),
      // Legado do antigo campo livre de endereço. Mantido como referência e
      // preservado até o fornecedor ser revisitado manualmente.
      addressLegacy: v.optional(v.string()),
      active: v.boolean(),
      observation: v.optional(v.string()),
    }).index("by_active", ["active"])
      .index("by_cnpj", ["cnpj"]),

    // ── NFe Product Aliases (memória de correspondência) ──
    // Aprendida somente após associação explícita do usuário; não altera estoque.
    nfeProductAliases: defineTable({
      supplierId: v.optional(v.id("suppliers")),
      supplierCode: v.optional(v.string()),
      normalizedDescription: v.string(),
      productId: v.id("products"),
      createdBy: v.id("users"),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_supplier", ["supplierId"])
      .index("by_supplier_code", ["supplierId", "supplierCode"])
      .index("by_product", ["productId"]),

    // ══════════════════════════════════════════════════════════════════════
    // SOLICITAÇÃO MENSAL DE SUPRIMENTOS (documento — NÃO movimenta estoque)
    // ══════════════════════════════════════════════════════════════════════
    // Um documento de PLANEJAMENTO: oficializa o que será solicitado ao
    // fornecedor. Criar/editar/gerar uma solicitação NUNCA cria entrada, saída,
    // movimentação, reserva ou alteração de saldo — é papel, não estoque.
    supplyRequests: defineTable({
      // Mês (1..12) e ano do período de referência da solicitação.
      periodMonth: v.number(),
      periodYear: v.number(),
      // Solicitante (usuário logado) e fornecedor pretendido.
      requesterUserId: v.optional(v.id("users")),
      supplierId: v.optional(v.id("suppliers")),
      // Instante de geração do documento (preenchido ao virar "generated").
      generatedAt: v.optional(v.number()),
      observation: v.optional(v.string()),
      status: v.union(
        v.literal("draft"),
        v.literal("ready_for_review"),
        v.literal("generated")
      ),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_period", ["periodYear", "periodMonth"])
      .index("by_status", ["status"])
      .index("by_supplier", ["supplierId"]),

    supplyRequestItems: defineTable({
      supplyRequestId: v.id("supplyRequests"),
      // Produto/suprimento de estoque (fonte: `products`, sem cópia).
      productId: v.optional(v.id("products")),
      // Equipamento ao qual o suprimento se destina (opcional — agrupa por
      // modelo do parque quando informado).
      equipmentAssetId: v.optional(v.id("assets")),
      equipmentModel: v.optional(v.string()),
      // Fotografia do MOMENTO da solicitação (nunca recalculada depois).
      currentStock: v.number(),
      emptyStock: v.number(),
      // Sugestão do sistema (informativa) e a quantidade REALMENTE solicitada,
      // que o operador pode alterar — nunca é imposta pela sugestão.
      suggestedQuantity: v.number(),
      requestedQuantity: v.number(),
      observation: v.optional(v.string()),
    }).index("by_request", ["supplyRequestId"])
      .index("by_product", ["productId"]),

    // ── Stock Movements ──
    stockMovements: defineTable({
      productId: v.id("products"),
      type: movementTypeValidator,
      quantity: v.number(),
      previousPhysical: v.number(),
      newPhysical: v.number(),
      previousReserved: v.number(),
      newReserved: v.number(),
      userId: v.id("users"),
      // Identificação de quem responde pelo material e de quem faz a retirada física.
      // Campos opcionais para preservar integralmente os movimentos antigos.
      responsibleUserId: v.optional(v.id("users")),
      responsibleName: v.optional(v.string()),
      collectedByName: v.optional(v.string()),
      supplierId: v.optional(v.id("suppliers")),
      requestId: v.optional(v.id("requests")),
      // Destino organizacional direto para saídas rápidas sem solicitação formal.
      // Opcional para preservar todos os movimentos históricos.
      secretariaId: v.optional(v.id("organizations")),
      departamentoId: v.optional(v.id("organizations")),
      unidadeId: v.optional(v.id("organizations")),
      // Motivo e O.S. estruturados para relatórios; compatíveis com históricos antigos.
      reason: v.optional(v.string()),
      osNumber: v.optional(v.string()),
      entryId: v.optional(v.id("entries")),
      // Classificação efetiva do movimento; a localização física é independente.
      areaId: v.optional(v.id("stockAreas")),
      lotId: v.optional(v.string()),
      locationId: v.optional(v.id("storageLocations")),
      documentNumber: v.optional(v.string()),
      observation: v.optional(v.string()),
      // ── Número sequencial da saída (SAI-ANO-SEQ) — novas saídas ──
      exitNumber: v.optional(v.string()),
      // ── Vínculo reverso: movimentação de DEVOLUÇÃO → saída original ──
      exitMovementId: v.optional(v.id("stockMovements")),
      // Vínculo estruturado da movimentação de transferência.
      transferId: v.optional(v.id("stockTransfers")),
      toLocationId: v.optional(v.id("storageLocations")),
      timestamp: v.number(),
      canceled: v.optional(v.boolean()),
      canceledAt: v.optional(v.number()),
    }).index("by_product", ["productId"])
      .index("by_type", ["type"])
      .index("by_user", ["userId"])
      .index("by_timestamp", ["timestamp"])
      .index("by_request", ["requestId"])
      .index("by_transfer", ["transferId"]),

    // Cada saída registra todas as parcelas FIFO consumidas por lote/local.
    // stockMovements.lotId permanece apenas por compatibilidade histórica.
    stockMovementLotAllocations: defineTable({
      movementId: v.id("stockMovements"),
      productId: v.id("products"),
      lotId: v.id("lots"),
      locationId: v.id("storageLocations"),
      quantity: v.number(),
      allocationType: v.union(v.literal("withdrawal"), v.literal("reclassification"), v.literal("reversal")),
      createdAt: v.number(),
    }).index("by_movement", ["movementId"])
      .index("by_lot", ["lotId"])
      .index("by_created_at", ["createdAt"])
      .index("by_product_location", ["productId", "locationId"]),

    // ── Requests (Solicitações) ──
    requests: defineTable({
      requesterId: v.id("users"),
      status: requestStatusValidator,
      approverId: v.optional(v.id("users")),
      // Destination hierarchy
      secretariaId: v.id("organizations"),
      departamentoId: v.optional(v.id("organizations")),
      unidadeId: v.optional(v.id("organizations")),
      // Reason and O.S.
      reason: v.string(),
      osNumber: v.optional(v.string()),
      // Equipment patrimony (optional, prepared for future)
      patrimony: v.optional(v.string()),
      // Existing
      observation: v.optional(v.string()),
      approvalObservation: v.optional(v.string()),
      // Electronic signature (text stamp)
      deliveredBySignature: v.optional(v.string()),
      deliveredAt: v.optional(v.number()),
      receivedByUserId: v.optional(v.id("users")),
      reverseLogisticsConfirmed: v.optional(v.boolean()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_requester", ["requesterId"])
      .index("by_status", ["status"])
      .index("by_approver", ["approverId"])
      .index("by_created", ["createdAt"])
      .index("by_secretaria", ["secretariaId"]),

    // ── Printers (Impressoras) ──
    printers: defineTable({
      name: v.string(),
      brand: v.string(),
      model: v.string(),
      organizationId: v.optional(v.id("organizations")),
      patrimony: v.optional(v.string()),
      serialNumber: v.optional(v.string()),
      ipAddress: v.optional(v.string()),
      macAddress: v.optional(v.string()),
      observation: v.optional(v.string()),
      active: v.boolean(),
    }).index("by_organization", ["organizationId"])
      .index("by_active", ["active"]),

    // ── Printer Compatibility (Matriz de Compatibilidade Toners ↔ Impressoras) ──
    printerCompatibility: defineTable({
      productId: v.id("products"),
      printerModel: v.string(),
      estimatedYield: v.number(),
    }).index("by_product", ["productId"])
      .index("by_printer_model", ["printerModel"]),

    // ── Request Items ──
    requestItems: defineTable({
      requestId: v.id("requests"),
      productId: v.id("products"),
      quantityRequested: v.number(),
      quantityApproved: v.number(),
      quantityDelivered: v.number(),
      deliveredSerialNumbers: v.optional(v.array(v.string())),
      targetPrinterId: v.optional(v.id("printers")),
    }).index("by_request", ["requestId"])
      .index("by_product", ["productId"]),

    // ── Entries (Entradas de Estoque) ──
    entries: defineTable({
      entryNumber: v.string(),
      receivedAt: v.number(),
      originType: v.union(
        v.literal("purchase"), v.literal("donation"), v.literal("transfer"),
        v.literal("return"), v.literal("initial_inventory"), v.literal("gomaq"), v.literal("other")
      ),
      supplierId: v.optional(v.id("suppliers")),
      invoiceNumber: v.optional(v.string()),
      invoiceDate: v.optional(v.string()),
      purchaseAuthorizationNumber: v.optional(v.string()),
      processNumber: v.optional(v.string()),
      // Número do empenho — distinto da AF (purchaseAuthorizationNumber) e do
      // processo administrativo (processNumber); opcional em toda entrada.
      empenhoNumber: v.optional(v.string()),
      contractNumber: v.optional(v.string()),
      responsibleUserId: v.id("users"),
      observation: v.optional(v.string()),
      documentStorageId: v.optional(v.string()),
      // ── NF-e importada (XML) ──
      accessKey: v.optional(v.string()),
      // Impressão digital normalizada fornecedor+número+série — usada para
      // impedir a duplicidade da mesma nota (D5). Entradas anteriores a esta
      // correção não têm o campo e continuam cobertas pela varredura por data.
      invoiceFingerprint: v.optional(v.string()),
      series: v.optional(v.string()),
      totalValue: v.optional(v.number()),
      xmlStorageId: v.optional(v.string()),
      importedFromXml: v.optional(v.boolean()),
      status: v.union(
        v.literal("draft"), v.literal("confirmed"), v.literal("reversed")
      ),
      // Instante em que a entrada efetivamente passou a compor o estoque.
      // Ausente nos registros históricos anteriores a esta rastreabilidade.
      confirmedAt: v.optional(v.number()),
      // ── Classificação da entrada (histórica, preservada) ──
      materialType: v.optional(materialTypeValidator),
      // ── Área/Subestoque de destino (ESCOLHA do usuário; o fornecedor e a
      // categoria NUNCA determinam a área automaticamente) ──
      areaId: v.optional(v.id("stockAreas")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_status", ["status"])
      .index("by_number", ["entryNumber"])
      .index("by_date", ["receivedAt"])
      .index("by_access_key", ["accessKey"])
      .index("by_invoice_fingerprint", ["invoiceFingerprint"]),

    // ── Entry Items (Itens da Entrada) ──
    entryItems: defineTable({
      entryId: v.id("entries"),
      productId: v.id("products"),
      quantity: v.number(),
      unitOfMeasure: v.string(),
      unitCost: v.optional(v.number()),
      totalCost: v.optional(v.number()),
      brand: v.optional(v.string()),
      model: v.optional(v.string()),
      specification: v.optional(v.string()),
      lotId: v.optional(v.string()),
      // Área do item sobrescreve a área padrão do cabeçalho quando informada.
      areaId: v.optional(v.id("stockAreas")),
      locationId: v.optional(v.id("storageLocations")),
      photoStorageId: v.optional(v.string()),
      supplierLotNumber: v.optional(v.string()),
      observation: v.optional(v.string()),
      // ── Identificadores originais da NF-e ──
      supplierCode: v.optional(v.string()),
      // Números de série lidos da DANFE, preservados no rascunho até a conferência patrimonial.
      documentSerialNumbers: v.optional(v.array(v.string())),
      documentSerialNumbersSource: v.optional(v.union(v.literal("danfe_ocr"), v.literal("manual"))),
      ncm: v.optional(v.string()),
      cfop: v.optional(v.string()),
      ean: v.optional(v.string()),
      // Rastreabilidade da associação feita na conferência da NF-e.
      matchSource: v.optional(v.string()),
      matchScore: v.optional(v.number()),
      associationType: v.optional(v.string()),
      // A natureza do item pode divergir da classificação padrão da entrada.
      // Ausente em dados antigos: nesses casos vale entries.materialType.
      materialType: v.optional(materialTypeValidator),
    }).index("by_entry", ["entryId"])
      .index("by_product", ["productId"]),

    // ── Lots (Lotes de Entrada) ──
    lots: defineTable({
      lotNumber: v.string(),
      productId: v.id("products"),
      entryId: v.id("entries"),
      brand: v.optional(v.string()),
      model: v.optional(v.string()),
      specification: v.optional(v.string()),
      quantityReceived: v.number(),
      quantityAvailable: v.number(),
      unitCost: v.optional(v.number()),
      receivedAt: v.number(),
      supplierId: v.optional(v.id("suppliers")),
      invoiceNumber: v.optional(v.string()),
      purchaseAuthorizationNumber: v.optional(v.string()),
      photoStorageId: v.optional(v.string()),
      supplierLotNumber: v.optional(v.string()),
      active: v.boolean(),
      observation: v.optional(v.string()),
      // ── Classificação preservada historicamente no lote ──
      materialType: v.optional(materialTypeValidator),
      areaId: v.optional(v.id("stockAreas")),
      originLotId: v.optional(v.id("lots")),
    }).index("by_product", ["productId"])
      .index("by_entry", ["entryId"])
      .index("by_number", ["lotNumber"])
      .index("by_active", ["active"]),

    // Saldo físico disponível por lote × localização atual. A área é herdada
    // de lots.areaId para impedir classificações duplicadas.
    lotLocationBalances: defineTable({
      lotId: v.id("lots"),
      productId: v.id("products"),
      locationId: v.id("storageLocations"),
      quantityAvailable: v.number(),
      updatedAt: v.number(),
    }).index("by_lot", ["lotId"])
      .index("by_product_location", ["productId", "locationId"])
      .index("by_product", ["productId"]),

    // ── Storage Locations (Locais de Armazenamento) ──
    storageLocations: defineTable({
      name: v.string(),
      description: v.optional(v.string()),
      active: v.boolean(),
    }).index("by_active", ["active"]),

    // ── Inventories (Inventários) ──
    inventories: defineTable({
      inventoryNumber: v.string(),
      date: v.number(),
      responsibleUserId: v.id("users"),
      status: v.union(
        v.literal("draft"), v.literal("counting"), v.literal("review"),
        v.literal("closed"), v.literal("cancelled")
      ),
      observation: v.optional(v.string()),
      // ── Escopo do inventário (opcional; vazio = todos os locais/produtos) ──
      locationId: v.optional(v.id("storageLocations")),
      categoryId: v.optional(v.id("categories")),
      productIds: v.optional(v.array(v.id("products"))),
      closedAt: v.optional(v.number()),
      closedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_status", ["status"])
      .index("by_date", ["date"]),

    // ── Inventory Counts (Contagens do Inventário) ──
    inventoryCounts: defineTable({
      inventoryId: v.id("inventories"),
      productId: v.id("products"),
      lotId: v.optional(v.string()),
      locationId: v.optional(v.id("storageLocations")),
      systemQuantity: v.number(),
      countedQuantity: v.optional(v.number()),
      difference: v.optional(v.number()),
      observation: v.optional(v.string()),
    }).index("by_inventory", ["inventoryId"])
      .index("by_product", ["productId"]),

    // ── Request Item Lots (Rastreabilidade de Lotes por Item de Solicitação) ──
    requestItemLots: defineTable({
      requestItemId: v.id("requestItems"),
      lotId: v.id("lots"),
      quantity: v.number(),
      locationId: v.optional(v.id("storageLocations")),
    }).index("by_requestItem", ["requestItemId"])
      .index("by_lot", ["lotId"]),

    // ── Returns (Devoluções) — SEMPRE vinculada a uma SAÍDA real ──
    returns: defineTable({
      // Saída real que está sendo revertida (movimentação type "exit")
      exitMovementId: v.optional(v.id("stockMovements")),
      // Vínculos opcionais quando a saída veio de uma solicitação entregue
      requestId: v.optional(v.id("requests")),
      requestItemId: v.optional(v.id("requestItems")),
      productId: v.id("products"),
      lotId: v.optional(v.id("lots")),
      quantity: v.number(),
      reason: v.string(),
      // Condição do material devolvido
      condition: v.optional(returnConditionValidator),
      // Resultado da devolução no saldo utilizável; ausente em registros legados.
      stockDisposition: v.optional(v.union(v.literal("available"), v.literal("quarantine"), v.literal("disposed"))),
      inspectedAt: v.optional(v.number()),
      inspectedByUserId: v.optional(v.id("users")),
      inspectionReason: v.optional(v.string()),
      // Local físico de destino da devolução (opcional)
      locationId: v.optional(v.id("storageLocations")),
      // Área efetiva herdada da saída e dos lotes devolvidos.
      areaId: v.optional(v.id("stockAreas")),
      returnedByUserId: v.id("users"),
      receivedByUserId: v.optional(v.id("users")),
      observation: v.optional(v.string()),
      createdAt: v.number(),
    }).index("by_request", ["requestId"])
      .index("by_product", ["productId"])
      .index("by_exitMovement", ["exitMovementId"]),

    // Devoluções de saídas multi-lote: identifica a parcela devolvida e o
    // armário de destino, preservando a localização original da retirada.
    returnLotAllocations: defineTable({
      returnId: v.id("returns"),
      exitMovementId: v.id("stockMovements"),
      productId: v.id("products"),
      lotId: v.id("lots"),
      sourceLocationId: v.optional(v.id("storageLocations")),
      destinationLocationId: v.id("storageLocations"),
      quantity: v.number(),
      createdAt: v.number(),
    }).index("by_exitMovement", ["exitMovementId"])
      .index("by_return", ["returnId"])
      .index("by_lot", ["lotId"]),

    // ── Stock Areas (Áreas/Subestoques) ──
    // Conceito INDEPENDENTE de produto, categoria, fornecedor e local físico.
    // Ex.: "Impressoras / Gomaq" — o fornecedor não define a área.
    stockAreas: defineTable({
      name: v.string(),
      description: v.optional(v.string()),
      active: v.boolean(),
    }).index("by_active", ["active"])
      .index("by_name", ["name"]),

    // ── Entry Item Units (Identificação individual por item de entrada) ──
    // Produto → Unidade de equipamento → identificadores conhecidos (patrimônio/série).
    // Só existe para entrada classificada como Material PERMANENTE; não atribui tombamento.
    entryItemUnits: defineTable({
      entryId: v.id("entries"),
      entryItemId: v.id("entryItems"),
      productId: v.id("products"),
      patrimonyNumber: v.optional(v.string()),
      patrimonyRegistrationStatus: v.optional(v.union(v.literal("pending"), v.literal("registered"))),
      patrimonyAssignedAt: v.optional(v.number()),
      patrimonyAssignedByUserId: v.optional(v.id("users")),
      assetId: v.optional(v.id("assets")),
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
      patrimonyStatus: v.optional(patrimonyStatusValidator),
      observation: v.optional(v.string()),
      createdAt: v.number(),
    }).index("by_entry", ["entryId"])
      .index("by_entryItem", ["entryItemId"])
      .index("by_product", ["productId"])
      .index("by_serial", ["serialNumber"])
      .index("by_asset", ["assetId"])
      .index("by_registration_status", ["patrimonyRegistrationStatus"]),

    // ── Stock by Location (Estoque por Local de Armazenamento) ──
    stockByLocation: defineTable({
      productId: v.id("products"),
      locationId: v.id("storageLocations"),
      quantity: v.number(),
    }).index("by_product", ["productId"])
      .index("by_location", ["locationId"]),

    // ── Stock Transfers (Transferências entre Locais) ──
    stockTransfers: defineTable({
      productId: v.id("products"),
      lotId: v.optional(v.id("lots")),
      fromLocationId: v.id("storageLocations"),
      toLocationId: v.id("storageLocations"),
      quantity: v.number(),
      responsibleUserId: v.id("users"),
      observation: v.optional(v.string()),
      // Vínculo com a movimentação correspondente no livro-razão.
      movementId: v.optional(v.id("stockMovements")),
      createdAt: v.number(),
    }).index("by_product", ["productId"])
      .index("by_from", ["fromLocationId"])
      .index("by_to", ["toLocationId"]),

    // ── GOMAQ Exchanges (Trocas de Suprimento) ──
    gomaQExchanges: defineTable({
      exchangeNumber: v.string(),
      productId: v.id("products"),
      lotId: v.optional(v.id("lots")),
      locationId: v.optional(v.id("storageLocations")),
      printerId: v.id("printers"),
      quantityDelivered: v.number(),
      quantityEmptyReceived: v.number(),
      deliveredByUserId: v.id("users"),
      receivedByUserId: v.optional(v.id("users")),
      receivedByName: v.optional(v.string()),
      requestId: v.optional(v.id("requests")),
      organizationId: v.optional(v.id("organizations")),
      exchangedAt: v.number(),
      observation: v.optional(v.string()),
    }).index("by_product", ["productId"])
      .index("by_printer", ["printerId"])
      .index("by_date", ["exchangedAt"])
      .index("by_number", ["exchangeNumber"]),

    // ── GOMAQ Empty Cartridges (Carcaças Vazias) ──
    gomaQEmptyCartridges: defineTable({
      productId: v.id("products"),
      printerId: v.optional(v.id("printers")),
      quantity: v.number(),
      generatedAt: v.number(),
      sourceExchangeId: v.id("gomaQExchanges"),
      storageLocationId: v.optional(v.id("storageLocations")),
      status: v.union(
        v.literal("awaiting_collection"), v.literal("collected")
      ),
      collectedAt: v.optional(v.number()),
      collectionId: v.optional(v.id("gomaQCollections")),
      createdByUserId: v.id("users"),
      observation: v.optional(v.string()),
    }).index("by_status", ["status"])
      .index("by_product", ["productId"])
      .index("by_printer", ["printerId"]),

    // ── GOMAQ Collections (Coletas) ──
    gomaQCollections: defineTable({
      collectionNumber: v.string(),
      collectedAt: v.number(),
      responsibleUserId: v.id("users"),
      observation: v.optional(v.string()),
      documentStorageId: v.optional(v.string()),
      totalCartridges: v.number(),
    }).index("by_date", ["collectedAt"]),

    // ── Assets (Equipamentos Patrimoniais) ──
    assets: defineTable({
      patrimonyNumber: v.optional(v.string()),
      serialNumber: v.optional(v.string()),
      // Origem patrimonial rastreável até a unidade e documento de recebimento.
      entryId: v.optional(v.id("entries")),
      entryItemId: v.optional(v.id("entryItems")),
      entryItemUnitId: v.optional(v.id("entryItemUnits")),
      // Inclui "phone" (categoria Telefonia). Ampliação ADITIVA: registros
      // existentes continuam válidos; nenhuma migração de dados é necessária.
      assetType: v.union(
        v.literal("desktop"), v.literal("notebook"), v.literal("monitor"),
        v.literal("server"), v.literal("printer"), v.literal("switch"),
        v.literal("router"), v.literal("access_point"), v.literal("ups"),
        v.literal("storage"), v.literal("phone"), v.literal("other")
      ),
      manufacturer: v.optional(v.string()),
      model: v.optional(v.string()),
      hostname: v.optional(v.string()),
      macAddress: v.optional(v.string()),
      organizationId: v.optional(v.id("organizations")),
      responsibleUserId: v.optional(v.id("users")),
      storageLocationId: v.optional(v.id("storageLocations")),
      status: v.union(
        v.literal("active"), v.literal("maintenance"), v.literal("inactive"),
        v.literal("disposal_pending"), v.literal("disposal_authorized"),
        v.literal("sent_to_warehouse"), v.literal("disposed"), v.literal("lost")
      ),
      acquisitionDate: v.optional(v.string()),
      observation: v.optional(v.string()),
      active: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_status", ["status"])
      .index("by_type", ["assetType"])
      .index("by_organization", ["organizationId"])
      .index("by_responsible", ["responsibleUserId"])
      .index("by_patrimony", ["patrimonyNumber"])
      .index("by_serial", ["serialNumber"]),

    // ── Solicitações de baixa operacional de equipamentos ──
    // A TI solicita a baixa; o Departamento de Patrimônio confirma a baixa
    // oficial; somente depois a TI registra o encaminhamento ao barracão.
    disposalRequests: defineTable({
      assetId: v.id("assets"),
      requestedByUserId: v.id("users"),
      reason: v.string(),
      status: v.union(
        v.literal("sent_to_patrimony"),
        v.literal("confirmed_by_patrimony"),
        v.literal("sent_to_warehouse")
      ),
      patrimonyNumberSnapshot: v.optional(v.string()),
      serialNumberSnapshot: v.optional(v.string()),
      equipmentDescription: v.string(),
      confirmationReference: v.optional(v.string()),
      confirmationDate: v.optional(v.string()),
      confirmationRecordedByUserId: v.optional(v.id("users")),
      confirmedAt: v.optional(v.number()),
      warehouseSentDate: v.optional(v.string()),
      warehouseRecordedByUserId: v.optional(v.id("users")),
      observation: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_asset", ["assetId"])
      .index("by_status", ["status"])
      .index("by_created", ["createdAt"]),

    // ── Asset History (Histórico de Equipamentos) ──
    assetHistory: defineTable({
      assetId: v.id("assets"),
      eventType: v.union(
        v.literal("created"), v.literal("assigned"), v.literal("relocated"),
        v.literal("maintenance"), v.literal("returned"), v.literal("status_changed"),
        v.literal("part_installed"), v.literal("part_removed"), v.literal("disposed"),
        v.literal("disposal_requested"), v.literal("disposal_confirmed"),
        v.literal("sent_to_warehouse"), v.literal("linked_from_entry")
      ),
      userId: v.id("users"),
      previousOrganizationId: v.optional(v.id("organizations")),
      newOrganizationId: v.optional(v.id("organizations")),
      previousResponsibleUserId: v.optional(v.id("users")),
      newResponsibleUserId: v.optional(v.id("users")),
      previousStorageLocationId: v.optional(v.id("storageLocations")),
      newStorageLocationId: v.optional(v.id("storageLocations")),
      previousStatus: v.optional(v.string()),
      newStatus: v.optional(v.string()),
      observation: v.optional(v.string()),
      timestamp: v.number(),
    }).index("by_asset", ["assetId"])
      .index("by_timestamp", ["timestamp"]),

    // ── Asset Parts (Peças instaladas em equipamentos) ──
    assetParts: defineTable({
      assetId: v.id("assets"),
      productId: v.id("products"),
      lotId: v.optional(v.string()),
      movementId: v.optional(v.id("stockMovements")),
      locationId: v.optional(v.id("storageLocations")),
      quantity: v.number(),
      installedAt: v.number(),
      removedAt: v.optional(v.number()),
      installedByUserId: v.id("users"),
      observation: v.optional(v.string()),
    }).index("by_asset", ["assetId"])
      .index("by_product", ["productId"]),

    // ── Asset Maintenances (Manutenções) ──
    assetMaintenances: defineTable({
      assetId: v.id("assets"),
      date: v.number(),
      technicianUserId: v.id("users"),
      reason: v.string(),
      serviceDescription: v.string(),
      osNumber: v.optional(v.string()),
      status: v.union(
        v.literal("scheduled"), v.literal("in_progress"), v.literal("completed"), v.literal("cancelled")
      ),
      observation: v.optional(v.string()),
      partsUsed: v.optional(v.string()),
      createdAt: v.number(),
    }).index("by_asset", ["assetId"])
      .index("by_date", ["date"]),

    // ── Licenses (Licenças de Software) ──
    licenses: defineTable({
      productName: v.string(),
      edition: v.optional(v.string()),
      licenseType: v.union(
        v.literal("oem"), v.literal("volume"), v.literal("retail"),
        v.literal("subscription"), v.literal("trial"), v.literal("other")
      ),
      key: v.optional(v.string()),
      quantity: v.number(),
      expirationDate: v.optional(v.string()),
      supplier: v.optional(v.string()),
      invoiceNumber: v.optional(v.string()),
      observation: v.optional(v.string()),
      active: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_product", ["productName"])
      .index("by_active", ["active"]),

    // ── License Assignments (Vinculação licença ↔ equipamento) ──
    licenseAssignments: defineTable({
      licenseId: v.id("licenses"),
      assetId: v.id("assets"),
      assignedAt: v.number(),
      removedAt: v.optional(v.number()),
      assignedByUserId: v.id("users"),
    }).index("by_license", ["licenseId"])
      .index("by_asset", ["assetId"]),

    // ── Password Reset Tokens ──
    passwordResets: defineTable({
      userId: v.id("users"),
      token: v.string(),
      expiresAt: v.number(),
      usedAt: v.optional(v.number()),
      // Tentativas de confirmação do código. Ao atingir o limite o token é
      // invalidado (usedAt), encerrando o brute force do OTP de 6 dígitos.
      attempts: v.optional(v.number()),
      createdAt: v.number(),
    }).index("by_user", ["userId"])
      .index("by_token", ["token"]),

    // ── Failed Login Attempts (brute force protection) ──
    failedLoginAttempts: defineTable({
      email: v.string(),
      attempts: v.number(),
      lastAttemptAt: v.number(),
      // Até cinco horários individuais permitem calcular uma janela móvel exata.
      // Opcional para leitura compatível dos registros anteriores à correção.
      attemptTimestamps: v.optional(v.array(v.number())),
      lockedUntil: v.optional(v.number()),
    }).index("by_email", ["email"]),

    waterParticipants: defineTable({
      name: v.string(),
      department: v.optional(v.string()),
      active: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_active", ["active"])
      .index("by_name", ["name"]),

    waterMovements: defineTable({
      movementType: v.union(
        v.literal("opening_balance"),
        v.literal("supplier_delivery"),
        v.literal("consumption"),
        v.literal("supplier_exchange"),
        v.literal("adjustment")
      ),
      fullDelta: v.number(),
      emptyDelta: v.number(),
      supplierName: v.optional(v.string()),
      costAmount: v.optional(v.number()),
      observation: v.optional(v.string()),
      userId: v.id("users"),
      createdAt: v.number(),
    }).index("by_created", ["createdAt"])
      .index("by_type", ["movementType"]),

    waterPeriods: defineTable({
      label: v.string(),
      startDate: v.string(),
      endDate: v.string(),
      gallonsConsumed: v.number(),
      totalCost: v.number(),
      observation: v.optional(v.string()),
      createdByUserId: v.id("users"),
      createdAt: v.number(),
    }).index("by_start", ["startDate"])
      .index("by_label", ["label"]),

    waterPeriodCharges: defineTable({
      periodId: v.id("waterPeriods"),
      participantId: v.id("waterParticipants"),
      participantNameSnapshot: v.string(),
      shareAmount: v.number(),
      createdAt: v.number(),
    }).index("by_period", ["periodId"])
      .index("by_participant", ["participantId"]),

    waterPayments: defineTable({
      periodId: v.id("waterPeriods"),
      participantId: v.id("waterParticipants"),
      amount: v.number(),
      paidAt: v.number(),
      method: v.optional(v.string()),
      observation: v.optional(v.string()),
      receivedByUserId: v.id("users"),
      reversedAt: v.optional(v.number()),
      reversedByUserId: v.optional(v.id("users")),
      reversalReason: v.optional(v.string()),
      createdAt: v.number(),
    }).index("by_period", ["periodId"])
      .index("by_participant", ["participantId"])
      .index("by_paid_at", ["paidAt"]),

    // ── Audit Log ──
    auditLogs: defineTable({
      userId: v.optional(v.id("users")),
      action: auditActionValidator,
      entity: v.string(),
      entityId: v.optional(v.string()),
      details: v.optional(v.string()),
      timestamp: v.number(),
    }).index("by_user", ["userId"])
      .index("by_entity", ["entity"])
      .index("by_action", ["action"])
      .index("by_timestamp", ["timestamp"]),
  },
  {
    schemaValidation: false,
  },
);

export default schema;
