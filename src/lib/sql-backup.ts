export interface BackupDocument {
  _id: string;
  _creationTime: number;
  [key: string]: unknown;
}

export interface BackupTable {
  tableName: string;
  documents: BackupDocument[];
}

export interface BackupSnapshot {
  generatedAt: number;
  generatedBy: string;
  tables: BackupTable[];
}

export interface BackupBuildInfo {
  appVersion: string;
  appBuild: string;
  deployment: string;
}

function sqlText(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function sqlJson(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error("O backup contém um valor que não pôde ser serializado.");
  }
  return `${sqlText(serialized)}::jsonb`;
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function safeFilePart(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "indefinido";
}

/**
 * Gera um dump lógico PostgreSQL com os documentos Convex preservados em JSONB.
 * Valores BigInt são representados como objeto JSON com a chave
 * __sigesgd_backup_bigint__ e o valor decimal em texto, sem perda de precisão.
 * Não produz um backup importável por npx convex import e não inclui os bytes
 * de arquivos do Convex Storage; use o ZIP nativo do Convex para restauração.
 */
export function createSqlBackup(
  snapshot: BackupSnapshot,
  buildInfo: BackupBuildInfo,
): string {
  if (!snapshot || !Array.isArray(snapshot.tables) || snapshot.tables.length === 0) {
    throw new Error("O Convex não retornou as tabelas do backup.");
  }

  const tables = [...snapshot.tables].sort((a, b) =>
    a.tableName.localeCompare(b.tableName),
  );
  const tableCounts: Record<string, number> = {};
  let totalDocuments = 0;

  for (const table of tables) {
    if (!table.tableName || !Array.isArray(table.documents)) {
      throw new Error("O snapshot retornou uma tabela em formato inválido.");
    }
    tableCounts[table.tableName] = table.documents.length;
    totalDocuments += table.documents.length;
  }

  const generatedAt = new Date(snapshot.generatedAt);
  if (Number.isNaN(generatedAt.getTime())) {
    throw new Error("A data de geração do backup é inválida.");
  }

  const metadata = {
    application: "Gestão de Estoque SGGD — Capivari",
    exportFormat: "PostgreSQL SQL / JSONB logical snapshot",
    generatedAt: generatedAt.toISOString(),
    generatedBy: snapshot.generatedBy,
    appVersion: buildInfo.appVersion,
    appBuild: buildInfo.appBuild,
    convexDeployment: buildInfo.deployment,
    totalTables: tables.length,
    totalDocuments,
    tableCounts,
    limitations: [
      "Este arquivo é uma exportação lógica para PostgreSQL, não um backup restaurável no Convex.",
      "Os documentos e referências a arquivos são preservados; os bytes dos arquivos do Convex Storage não são incluídos.",
      "O código do aplicativo, configurações e variáveis de ambiente não fazem parte deste arquivo.",
    ],
  };

  const lines = [
    "-- SIGESGD — Gestão de Estoque da Secretaria de Gestão e Governo Digital de Capivari",
    "-- Exportação lógica de dados Convex em SQL PostgreSQL (JSONB).",
    "-- NÃO utilizar npx convex import com este arquivo.",
    "-- Para restauração integral do Convex, gere o backup ZIP nativo no Dashboard, incluindo File Storage.",
    `-- Versão do aplicativo: ${buildInfo.appVersion}`,
    `-- Build/commit: ${buildInfo.appBuild}`,
    `-- Deployment Convex: ${buildInfo.deployment}`,
    `-- Gerado em: ${generatedAt.toISOString()}`,
    "",
    "BEGIN;",
    'CREATE SCHEMA IF NOT EXISTS "sigesgd_backup";',
    "",
    'CREATE TABLE IF NOT EXISTS "sigesgd_backup"."metadata" (',
    '  "id" SMALLINT PRIMARY KEY CHECK ("id" = 1),',
    '  "metadata_json" JSONB NOT NULL',
    ");",
    "",
    'CREATE TABLE IF NOT EXISTS "sigesgd_backup"."documents" (',
    '  "table_name" TEXT NOT NULL,',
    '  "convex_id" TEXT NOT NULL,',
    '  "creation_time_ms" DOUBLE PRECISION NOT NULL,',
    '  "document_json" JSONB NOT NULL,',
    '  PRIMARY KEY ("table_name", "convex_id")',
    ");",
    "",
    'INSERT INTO "sigesgd_backup"."metadata" ("id", "metadata_json")',
    `VALUES (1, ${sqlJson(metadata)})`,
    'ON CONFLICT ("id") DO UPDATE SET "metadata_json" = EXCLUDED."metadata_json";',
    "",
  ];

  const batchSize = 200;
  for (const table of tables) {
    const tableName = sqlText(table.tableName);
    for (let offset = 0; offset < table.documents.length; offset += batchSize) {
      const batch = table.documents.slice(offset, offset + batchSize);
      const values = batch.map((document) => {
        if (typeof document._id !== "string" || !Number.isFinite(document._creationTime)) {
          throw new Error(`Um documento da tabela ${table.tableName} está sem identificadores válidos.`);
        }
        return `(${tableName}, ${sqlText(document._id)}, ${document._creationTime}, ${sqlJson(document)})`;
      });

      lines.push(
        'INSERT INTO "sigesgd_backup"."documents" ("table_name", "convex_id", "creation_time_ms", "document_json")',
        `VALUES\n  ${values.join(",\n  ")}`,
        'ON CONFLICT ("table_name", "convex_id") DO UPDATE SET',
        '  "creation_time_ms" = EXCLUDED."creation_time_ms",',
        '  "document_json" = EXCLUDED."document_json";',
        "",
      );
    }
  }

  lines.push("COMMIT;", "");
  return lines.join("\n");
}

export function createSqlBackupFileName(
  generatedAt: number,
  buildInfo: BackupBuildInfo,
): string {
  const date = new Date(generatedAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error("A data de geração do backup é inválida.");
  }

  const timestamp = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");

  return [
    "SIGESGD-backup-SQL",
    safeFilePart(buildInfo.deployment),
    `v${safeFilePart(buildInfo.appVersion)}`,
    `build-${safeFilePart(buildInfo.appBuild)}`,
    timestamp,
  ].join("_") + ".sql";
}
