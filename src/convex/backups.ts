import { query } from "./_generated/server";
import type { TableNames } from "./_generated/dataModel";
import { requirePermission } from "./rbac";
import { normalizeBackupValue } from "../lib/backup-serialization";

/**
 * Snapshot lógico somente leitura para exportação SQL.
 *
 * IMPORTANTE:
 * - O acesso é restrito a usuários com settings.manage (admin/secretary).
 * - Todas as tabelas são lidas dentro de uma única query do Convex, para que
 *   os documentos retornados representem o mesmo snapshot lógico.
 * - Valores BigInt são convertidos em objetos JSON identificáveis antes da
 *   resposta, evitando falha de serialização na comunicação com o navegador.
 * - O arquivo SQL é destinado a preservação/migração relacional; não é um
 *   arquivo de restauração do Convex. O backup ZIP nativo deve ser usado para
 *   restauração integral e para incluir os binários do Convex Storage.
 *
 * Ao criar novas tabelas no schema, atualize esta lista. O tipo TableNames
 * faz o TypeScript rejeitar nomes inexistentes.
 */
const BACKUP_TABLES = [
  "authAccounts",
  "authSessions",
  "authRefreshTokens",
  "authVerificationCodes",
  "authVerifiers",
  "authRateLimits",
  "users",
  "passwords",
  "organizations",
  "categories",
  "products",
  "stock",
  "suppliers",
  "nfeProductAliases",
  "supplyRequests",
  "supplyRequestItems",
  "stockMovements",
  "stockMovementLotAllocations",
  "requests",
  "printers",
  "printerCompatibility",
  "requestItems",
  "entries",
  "entryItems",
  "lots",
  "lotLocationBalances",
  "storageLocations",
  "inventories",
  "inventoryCounts",
  "requestItemLots",
  "returns",
  "returnLotAllocations",
  "stockAreas",
  "entryItemUnits",
  "stockByLocation",
  "stockTransfers",
  "gomaQExchanges",
  "gomaQEmptyCartridges",
  "gomaQCollections",
  "assets",
  "disposalRequests",
  "assetHistory",
  "assetParts",
  "assetMaintenances",
  "licenses",
  "licenseAssignments",
  "passwordResets",
  "failedLoginAttempts",
  "waterParticipants",
  "waterMovements",
  "waterPeriods",
  "waterPeriodCharges",
  "waterPayments",
  "auditLogs",
] as const satisfies readonly TableNames[];

export const exportSnapshot = query({
  args: {},
  handler: async (ctx) => {
    const { user } = await requirePermission(ctx, "settings.manage", {
      entity: "database_backup",
    });

    // Uma única query mantém a leitura das tabelas no mesmo snapshot lógico.
    const tables = await Promise.all(
      BACKUP_TABLES.map(async (tableName) => {
        const documents = await ctx.db.query(tableName).collect();
        return {
          tableName,
          // A conversão precisa ocorrer no servidor, antes do Convex serializar
          // a resposta da query para o cliente.
          documents: documents.map(
            (document) => normalizeBackupValue(document) as typeof document,
          ),
        };
      }),
    );

    return {
      generatedAt: Date.now(),
      generatedBy: String(user.name ?? user.email ?? "Administrador"),
      tables,
    };
  },
});
