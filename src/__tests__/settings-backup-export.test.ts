import { describe, expect, it } from "vitest";
import {
  BACKUP_BIGINT_MARKER,
  normalizeBackupValue,
} from "@/lib/backup-serialization";
import {
  createSqlBackup,
  createSqlBackupFileName,
  type BackupSnapshot,
} from "@/lib/sql-backup";

const snapshot: BackupSnapshot = {
  generatedAt: Date.UTC(2026, 11, 3, 12, 30, 0),
  generatedBy: "Administrador",
  tables: [
    {
      tableName: "products",
      documents: [
        {
          _id: "products:1",
          _creationTime: 1234,
          name: "Água mineral D'Água",
          details: { active: true, tags: ["copa", "cozinha"] },
        },
      ],
    },
    {
      tableName: "entries",
      documents: [],
    },
  ],
};

describe("exportação SQL do SIGESGD", () => {
  it("normaliza BigInt aninhado sem perder a representação decimal", () => {
    const normalized = normalizeBackupValue({
      counter: 9223372036854775807n,
      nested: [{ amount: -12345678901234567890n }],
      ordinaryNumber: 123,
    });

    expect(normalized).toEqual({
      counter: { [BACKUP_BIGINT_MARKER]: "9223372036854775807" },
      nested: [{ amount: { [BACKUP_BIGINT_MARKER]: "-12345678901234567890" } }],
      ordinaryNumber: 123,
    });
    expect(() => JSON.stringify(normalized)).not.toThrow();
  });

  it("gera SQL com BigInt convertido em marcador JSON sem perder precisão", () => {
    const safeSnapshot: BackupSnapshot = {
      ...snapshot,
      tables: [
        {
          tableName: "products",
          documents: [
            {
              _id: "products:bigint",
              _creationTime: 1234,
              counter: normalizeBackupValue(9223372036854775807n),
            },
          ],
        },
      ],
    };

    const sql = createSqlBackup(safeSnapshot, {
      appVersion: "0.7.0",
      appBuild: "d34e5eed",
      deployment: "savory-sockeye-292",
    });

    expect(sql).toContain('"__sigesgd_backup_bigint__":"9223372036854775807"');
  });

  it("preserva os documentos completos como JSONB e inclui os metadados de versão", () => {
    const sql = createSqlBackup(snapshot, {
      appVersion: "0.7.0",
      appBuild: "d34e5eed",
      deployment: "savory-sockeye-292",
    });

    expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS "sigesgd_backup"');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "sigesgd_backup"."documents"');
    expect(sql).toContain('"appVersion":"0.7.0"');
    expect(sql).toContain('"appBuild":"d34e5eed"');
    expect(sql).toContain('"convexDeployment":"savory-sockeye-292"');
    expect(sql).toContain('"totalDocuments":1');
    expect(sql).toContain('"name":"Água mineral D');
    expect(sql).toContain("D''Água");
    expect(sql).toContain('"details":{"active":true,"tags":["copa","cozinha"]}');
    expect(sql).toContain('ON CONFLICT ("table_name", "convex_id") DO UPDATE SET');
    expect(sql).toContain("COMMIT;");
  });

  it("deixa explícito que SQL não é restauração nativa Convex nem inclui binários", () => {
    const sql = createSqlBackup(snapshot, {
      appVersion: "0.7.0",
      appBuild: "local",
      deployment: "first-herring-264",
    });

    expect(sql).toContain("NÃO utilizar npx convex import");
    expect(sql).toContain("bytes dos arquivos do Convex Storage não são incluídos");
    expect(sql).toContain("__sigesgd_backup_bigint__");
  });

  it("gera nome de arquivo com deployment, versão, build e timestamp", () => {
    const filename = createSqlBackupFileName(snapshot.generatedAt, {
      appVersion: "0.7.0",
      appBuild: "d34e5eed",
      deployment: "savory-sockeye-292",
    });

    expect(filename).toMatch(/^SIGESGD-backup-SQL_savory-sockeye-292_v0\.7\.0_build-d34e5eed_.*\.sql$/);
  });

  it("rejeita snapshot vazio ou documento sem identificadores", () => {
    expect(() =>
      createSqlBackup({ ...snapshot, tables: [] }, {
        appVersion: "0.7.0",
        appBuild: "local",
        deployment: "local",
      }),
    ).toThrow("O Convex não retornou as tabelas do backup.");

    expect(() =>
      createSqlBackup(
        {
          ...snapshot,
          tables: [{ tableName: "products", documents: [{ _id: "", _creationTime: Number.NaN }] }],
        },
        {
          appVersion: "0.7.0",
          appBuild: "local",
          deployment: "local",
        },
      ),
    ).toThrow("está sem identificadores válidos");
  });
});
