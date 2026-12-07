import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SELECT = readFileSync(
  resolve(__dirname, "..", "..", "src", "components", "SupplierSelect.tsx"),
  "utf8",
);

describe("SupplierSelect — contrato de integração (Entries)", () => {
  it("componente compartilhado define SupplierOption com _id/legalName/cnpj", () => {
    expect(SELECT).toContain("export type SupplierOption");
    expect(SELECT).toContain("_id: string");
    expect(SELECT).toContain("legalName: string");
    expect(SELECT).toContain("cnpj?: string | null");
  });

  it("componente compartilhado renderiza CNPJ formatado no value e na opção", () => {
    expect(SELECT).toContain("formatCnpj");
    expect(SELECT).toContain("CNPJ");
  });

  it("componente compartilhado exibe fallback quando CNPJ é nulo/pendente", () => {
    expect(SELECT).toContain("CNPJ pendente de conferência");
  });

  it("Entries importa o componente compartilhado em vez de duplicar", () => {
    const ENTRIES = readFileSync(
      resolve(__dirname, "..", "..", "src", "pages", "Entries.tsx"),
      "utf8",
    );
    expect(ENTRIES).toContain("import { SupplierSelect } from \"@/components/SupplierSelect\"");
    expect(ENTRIES).toContain("<SupplierSelect");
    // Não deve existir mais a definição local de SupplierOption em Entries.
    expect(ENTRIES).not.toContain("type SupplierOption = {");
  });
});
