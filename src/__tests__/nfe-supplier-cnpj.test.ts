import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  findSupplierMatch,
  formatCnpj,
  digitsOnly,
  type NfeData,
  type SupplierForMatch,
} from "@/lib/nfe";

const GOMAQ_CNPJ = "61457941000143";
const GOMAQ_MASKED = "61.457.941/0001-43";
const GOMAQ_XML_NAME = "GOMAQ MAQUINAS PARA ESCRITORIO LTDA";

const gomaqDigits: SupplierForMatch = { _id: "sup_gomaq", legalName: GOMAQ_XML_NAME, cnpj: GOMAQ_CNPJ };
const gomaqMasked: SupplierForMatch = { _id: "sup_gomaq", legalName: "Gomaq Maquinas para Escritorio Ltda", cnpj: GOMAQ_MASKED };
const testSupplier: SupplierForMatch = { _id: "sup_teste", legalName: "Renan Raitano", cnpj: "00000000000000" };

const nfe = (emitterCnpj?: string, emitterName?: string): NfeData => ({
  accessKey: "35260961457941000143550010003720431466669127",
  number: "372043",
  series: "1",
  emissionDate: "2026-09-01",
  emitterCnpj,
  emitterName,
  items: [],
});

// ──────────────────────────────────────────────────────────────────────────────────────
// 1. CNPJ divergente nunca sobrescreve um CNPJ (fallback e visual)
// ──────────────────────────────────────────────────────────────────────────────────────

describe("findSupplierMatch — CNPJ e o identificador PRINCIPAL do matching", () => {
  it("CNPJ igual (com ou sem máscara) → found=true, byCnpj=true, supplierId", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqMasked, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(true);
    expect(m.supplierId).toBe("sup_gomaq");
  });

  it("razão social DIFERENTE mas mesmo CNPJ → o CNPJ vence e identifica", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, "OUTRA RAZAO SOCIAL QUALQUER SA"), [gomaqMasked, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(true);
    expect(m.supplierId).toBe("sup_gomaq");
  });
});

// ──────────────────────────────────────────────────────────────────────────────────────
// 2. CNPJ divergente nunca sobrescreve um CNPJ (fallback e visual)
// ──────────────────────────────────────────────────────────────────────────────────────

describe("findSupplierMatch — razão social só complementa", () => {
  it("razão social IGUAL mas CNPJ divergente → não vincula, desenvolve sugestão visual", () => {
    const outra: SupplierForMatch = { _id: "sup_outro", legalName: GOMAQ_XML_NAME, cnpj: "99999999999999" };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [outra, testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.suggestedSupplierId).toBe("sup_outro");
    expect(m.suggestedSupplierName).toBe(GOMAQ_XML_NAME);
  });

  it("o fornecedor de razão social duplicada ou empatada de razão social", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqMasked, testSupplier]);
    expect(m).toMatchObject({ found: true, byCnpj: true, supplierId: "sup_gomaq" });
    expect(m.ambiguous).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────────────────────────
// 3. Ambiguidade bloqueia o vínculo automático
// ──────────────────────────────────────────────────────────────────────────────────────

describe("findSupplierMatch — ambiguidade bloqueia o vínculo automático", () => {
  it("CNPJ único continua identificando o fornecedor", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqDigits, testSupplier]);
    expect(m).toMatchObject({ found: true, byCnpj: true, supplierId: "sup_gomaq" });
    expect(m.ambiguous).toBeUndefined();
  });

  it("CNPJ duplicado não escolhe nenhum cadastro pela ordem da lista", () => {
    const duplicado: SupplierForMatch = {
      _id: "sup_gomaq_duplicado",
      legalName: "GOMAQ MAQUINAS PARA ESCRITORIO LTDA",
      cnpj: GOMAQ_MASKED,
    };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqDigits, duplicado, testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.ambiguous).toBe(true);
    expect(m.ambiguityBy).toBe("cnpj");
    expect(m.ambiguityReason).toMatch(/Mais de um cadastro corresponde a este CNPJ/);
  });

  it("CNPJ duplicado com máscaras diferentes também é ambiguidade", () => {
    const duplicado: SupplierForMatch = {
      _id: "sup_gomaq_duplicado",
      legalName: "Gomaq Maquinas para Escritorio Ltda",
      cnpj: GOMAQ_CNPJ,
    };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqDigits, duplicado, testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.ambiguous).toBe(true);
    expect(m.ambiguityBy).toBe("cnpj");
  });

  it("ambiguidade de CNPJ bloqueia vinculação mesmo com razão social idêntica", () => {
    const duplicado: SupplierForMatch = {
      _id: "sup_gomaq_duplicado",
      legalName: GOMAQ_XML_NAME,
      cnpj: GOMAQ_MASKED,
    };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqDigits, duplicado, testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.ambiguous).toBe(true);
    expect(m.ambiguityBy).toBe("cnpj");
  });
});

// ──────────────────────────────────────────────────────────────────────────────────────
// 4. UI da conferência (garantias estáticas)
// ──────────────────────────────────────────────────────────────────────────────────────

describe("Entries.tsx — conferência da NF-e", () => {
  const ENTRIES = readFileSync(
    resolve(__dirname, "..", "..", "src", "pages", "Entries.tsx"),
    "utf8",
  );
  const SUPPLIER_SELECT = readFileSync(
    resolve(__dirname, "..", "..", "src", "components", "SupplierSelect.tsx"),
    "utf8",
  );

  it("mostra 'Fornecedor identificado' com nome + CNPJ quando o matching encontra", () => {
    expect(ENTRIES).toContain("Fornecedor identificado:");
    expect(ENTRIES).toContain("formatCnpj(nfeSupplier.cnpj)");
  });

  it("mantém 'Fornecedor não cadastrado' + botão de cadastro com dados fictícios do XML", () => {
    expect(ENTRIES).toContain("Fornecedor não cadastrado");
    expect(ENTRIES).toContain("Cadastrar fornecedor");
    expect(ENTRIES).toContain('setNewSupplierCnpj(nfe.emitterCnpj ?? "")');
  });

  it("ambiguidade não é apresentada como 'fornecedor não cadastrado'", () => {
    // A mensagem de ambiguidade tem render próprio, antes do ramo de cadastro.
    expect(ENTRIES).toContain("nfeSupplierAmbiguity");
    expect(ENTRIES).toContain(") : nfeSupplierAmbiguity ? (");
    expect(ENTRIES).toContain("Escolha manual do operador encerra a ambiguidade.");
  });

  it("o seletor compartilhado é utilizado pela tela (import de SupplierSelect)", () => {
    expect(ENTRIES).toContain("<SupplierSelect");
    expect(ENTRIES).toContain("SupplierSelect");
  });

  it("SupplierSelect.tsx possui o trigger e opções com nome + CNPJ", () => {
    expect(SUPPLIER_SELECT).toContain("combobox");
    expect(SUPPLIER_SELECT).toContain("formatCnpj");
  });
});
