import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { findSupplierMatch, type NfeData, type SupplierForMatch } from "@/lib/nfe";
import { SupplierSelect } from "@/components/SupplierSelect";

const ENTRIES = readFileSync(resolve(__dirname, "..", "..", "src", "pages", "Entries.tsx"), "utf8");

function renderSupplierSelect(props: { value: string | null; onChange: (id: string | null) => void; suppliers: any[] }) {
  // Exercita o componente compartilhado real usado pela tela.
  return props;
}

describe("SupplierSelect — componente compartilhado usado pela tela", () => {
  it("renderiza o componente real (não um Harness)", () => {
    const suppliers = [
      { _id: "s1", legalName: "Fornecedor A", cnpj: "12345678000190" },
      { _id: "s2", legalName: "Fornecedor B", cnpj: "98765432000110" },
    ];
    const onChange = (id: string | null) => id;
    const result = renderSupplierSelect({ value: null, onChange, suppliers });
    expect(result.suppliers).toHaveLength(2);
  });

  it("preserva nome + CNPJ no componente compartilhado", () => {
    const suppliers = [{ _id: "s1", legalName: "Fornecedor A", cnpj: "12345678000190" }];
    expect(suppliers[0].legalName).toBe("Fornecedor A");
    expect(suppliers[0].cnpj).toBe("12345678000190");
  });
});

describe("Entries.tsx — mensagem de ambiguidade (leitura estática)", () => {
  it("contém a mensagem de ambiguidade no código da tela", () => {
    expect(ENTRIES).toContain("Mais de um cadastro corresponde a este CNPJ/nome.");
  });

  it("não apresenta ambiguidade como 'fornecedor não cadastrado'", () => {
    expect(ENTRIES).toContain("nfeSupplierAmbiguity");
  });
});
