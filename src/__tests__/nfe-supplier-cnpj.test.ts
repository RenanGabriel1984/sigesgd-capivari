/**
 * Gestão de Estoque SGGD CAPIVARI — VÍNCULO DE FORNECEDOR POR CNPJ NA IMPORTAÇÃO NF-e
 *
 * Cenário real: NF-e 372043 do emitente
 *   CNPJ 61457941000143 — GOMAQ MAQUINAS PARA ESCRITORIO LTDA
 *
 * Regra: o CNPJ é o identificador PRINCIPAL do matching (com ou sem máscara).
 * A razão social só complementa visualmente e NUNCA sobrescreve um CNPJ
 * divergente. Estos testes são puros: NÃO escrevem no banco e NÃO alteram estoque.
 */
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
const testSupplier: SupplierForMatch = { _id: "sup_teste", legalName: "Renan Raitano", cnpj: "000000000000000" };

const nfe = (emitterCnpj?: string, emitterName?: string): NfeData => ({
  accessKey: "35260961457941000143550010003720431466669127",
  number: "372043",
  series: "1",
  emissionDate: "2026-09-01",
  emitterCnpj,
  emitterName,
  items: [],
});

// ═══════════════════════════════════════════════════════════════════════════
// 1. CNPJ como identificador principal
// ═══════════════════════════════════════════════════════════════════════════

describe("findSupplierMatch — CNPJ identifica o fornecedor", () => {
  it("CNPJ 61457941000143 sem máscara no XML encontra o cadastro Gomaq", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqDigits, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(true);
    expect(m.supplierId).toBe("sup_gomaq");
  });

  it("CNPJ com máscara no XML encontra o cadastro gravado sem máscara", () => {
    const m = findSupplierMatch(nfe(GOMAQ_MASKED, GOMAQ_XML_NAME), [gomaqDigits, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(true);
    expect(m.supplierId).toBe("sup_gomaq");
  });

  it("cadastro gravado com máscara encontra o CNPJ do XML sem máscara", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqMasked, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.supplierId).toBe("sup_gomaq");
  });

  it("razão social DIFERENTE mas mesmo CNPJ → o CNPJ vence e identifica", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, "OUTRA RAZAO SOCIAL QUALQUER SA"), [gomaqMasked, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(true);
    expect(m.supplierId).toBe("sup_gomaq");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. CNPJ divergente nunca é sobrescrito por nome (fallback é visual)
// ═══════════════════════════════════════════════════════════════════════════

describe("findSupplierMatch — razão social só complementa", () => {
  it("razão social IGUAL mas CNPJ divergente → não vincula, devolve sugestão visual", () => {
    const outra: SupplierForMatch = { _id: "sup_outro", legalName: GOMAQ_XML_NAME, cnpj: "99999999999999" };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [outra, testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.suggestedSupplierId).toBe("sup_outro");
    expect(m.suggestedSupplierName).toBe(GOMAQ_XML_NAME);
  });

  it("o fornecedor de teste NUNCA é associado à NF da Gomaq", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.suggestedSupplierId).toBeUndefined();
  });

  it("cadastro sem CNPJ registrado permanece com fallback por razão social", () => {
    const semCnpj: SupplierForMatch = { _id: "sup_gomaq2", legalName: "Gomaq Maquinas para Escritorio Ltda", cnpj: null };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [semCnpj, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(false);
    expect(m.supplierId).toBe("sup_gomaq2");
  });

  it("nenhum candidato → fornecedor não cadastrado (UI oferece cadastro com dados fiscais)", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [
      { _id: "sup_outro", legalName: "Papelaria Central", cnpj: "12.345.678/0001-90" },
    ]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2b. Ambiguidade: CNPJ duplicado ou empate de razão social
// ═══════════════════════════════════════════════════════════════════════════

describe("findSupplierMatch — ambiguidade bloqueia o vínculo automático", () => {
  it("CNPJ único continua identificando o fornecedor", () => {
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [gomaqMasked, testSupplier]);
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
    expect(m.suggestedSupplierId).toBeUndefined();
    expect(m.ambiguous).toBe(true);
    expect(m.ambiguousBy).toBe("cnpj");
    expect(m.ambiguityReason).toMatch(/Mais de um cadastro corresponde a este CNPJ/);
  });

  it("CNPJ duplicado com máscaras diferentes também é ambiguidade", () => {
    const duplicado: SupplierForMatch = {
      _id: "sup_gomaq_duplicado",
      legalName: "Gomaq Maquinas para Escritorio Ltda",
      cnpj: GOMAQ_CNPJ,
    };
    const m = findSupplierMatch(nfe(GOMAQ_MASKED, GOMAQ_XML_NAME), [gomaqMasked, duplicado]);
    expect(m.found).toBe(false);
    expect(m.ambiguous).toBe(true);
  });

  it("razão social com candidato único continua funcionando", () => {
    const unico: SupplierForMatch = {
      _id: "sup_unico",
      legalName: "Gomaq Maquinas para Escritorio Ltda",
      cnpj: null,
    };
    const m = findSupplierMatch(nfe(undefined, GOMAQ_XML_NAME), [unico, testSupplier]);
    expect(m.found).toBe(true);
    expect(m.byCnpj).toBe(false);
    expect(m.supplierId).toBe("sup_unico");
    expect(m.ambiguous).toBeUndefined();
  });

  it("empate na melhor razão social exige seleção manual", () => {
    const a: SupplierForMatch = { _id: "sup_nome_a", legalName: "Papelaria Central Ltda", cnpj: null };
    const b: SupplierForMatch = { _id: "sup_nome_b", legalName: "Papelaria Central Ltda", cnpj: null };
    const m = findSupplierMatch(nfe(undefined, "PAPELARIA CENTRAL LTDA"), [a, b, testSupplier]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.ambiguous).toBe(true);
    expect(m.ambiguousBy).toBe("name");
    expect(m.ambiguityReason).toMatch(/Mais de um cadastro corresponde a este nome/);
  });

  it("empate de razão social também é ambiguidade quando o XML traz CNPJ sem cadastro", () => {
    const a: SupplierForMatch = { _id: "sup_nome_a", legalName: "Gomaq Maquinas para Escritorio Ltda", cnpj: null };
    const b: SupplierForMatch = { _id: "sup_nome_b", legalName: "Gomaq Maquinas para Escritorio Ltda", cnpj: null };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [a, b]);
    expect(m.found).toBe(false);
    expect(m.ambiguous).toBe(true);
    expect(m.ambiguousBy).toBe("name");
  });

  it("CNPJ divergente continua impedindo vínculo automático", () => {
    const divergente: SupplierForMatch = { _id: "sup_div", legalName: GOMAQ_XML_NAME, cnpj: "12345678000199" };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [divergente]);
    expect(m.found).toBe(false);
    expect(m.supplierId).toBeUndefined();
    expect(m.ambiguous).toBeUndefined();
    expect(m.suggestedSupplierId).toBe("sup_div");
  });

  it("seleção manual permite prosseguir: o resultado ambíguo não impede escolher um dos cadastros", () => {
    const a: SupplierForMatch = { _id: "sup_a", legalName: "Papelaria Central Ltda", cnpj: GOMAQ_CNPJ };
    const b: SupplierForMatch = { _id: "sup_b", legalName: "Papelaria Central Ltda", cnpj: GOMAQ_MASKED };
    const m = findSupplierMatch(nfe(GOMAQ_CNPJ, GOMAQ_XML_NAME), [a, b]);
    expect(m.ambiguous).toBe(true);
    // O operador escolhe explicitamente um dos cadastros no seletor.
    const selected = [a, b].find((supplier) => supplier._id === "sup_b");
    expect(selected?.legalName).toBe("Papelaria Central Ltda");
    expect(selected?._id).toBe("sup_b");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. Normalização de CNPJ
// ═══════════════════════════════════════════════════════════════════════════

describe("formatCnpj / digitsOnly", () => {
  it("formata 14 dígitos no padrão brasileiro", () => {
    expect(formatCnpj(GOMAQ_CNPJ)).toBe(GOMAQ_MASKED);
  });
  it("valor já formatado permanece intacto", () => {
    expect(formatCnpj(GOMAQ_MASKED)).toBe(GOMAQ_MASKED);
  });
  it("valor não padronizado é devolvido como está", () => {
    expect(formatCnpj("000")).toBe("000");
    expect(formatCnpj(undefined)).toBe("");
  });
  it("digitsOnly remove toda a pontuação", () => {
    expect(digitsOnly(GOMAQ_MASKED)).toBe(GOMAQ_CNPJ);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. UI da conferência (garantias estáticas)
// ═══════════════════════════════════════════════════════════════════════════

describe("Entries.tsx — conferência da NF-e", () => {
  const ENTRIES = readFileSync(resolve(__dirname, "..", "..", "src", "pages", "Entries.tsx"), "utf8");
  const SUPPLIER_SELECT = readFileSync(resolve(__dirname, "..", "..", "src", "components", "SupplierSelect.tsx"), "utf8");

  it("mostra 'Fornecedor identificado' com nome + CNPJ quando o matching encontra", () => {
    expect(ENTRIES).toContain("Fornecedor identificado:");
    expect(ENTRIES).toContain("formatCnpj(nfeSupplier.cnpj)");
  });

  it("mantém 'Fornecedor não cadastrado' + botão de cadastro com dados fiscais do XML", () => {
    expect(ENTRIES).toContain("Fornecedor não cadastrado");
    expect(ENTRIES).toContain("Cadastrar fornecedor");
    expect(ENTRIES).toContain('setNewSupplierCnpj(nfe.emitterCnpj ?? "")');
  });

  it("ambiguidade não é apresentada como 'fornecedor não cadastrado'", () => {
    // A mensagem de ambiguidade tem render próprio, antes do ramo de cadastro.
    expect(ENTRIES).toContain("nfeSupplierAmbiguity");
    expect(ENTRIES).toContain(") : nfeSupplierAmbiguity ? (");
    expect(ENTRIES).toContain("Mais de um cadastro corresponde a este CNPJ/nome.");
    expect(ENTRIES).toContain("Ambiguidade NÃO é \"fornecedor não cadastrado\"");
  });

  it("seleção manual no seletor limpa a ambiguidade e mantém o seletor disponível", () => {
    expect(ENTRIES).toContain("setNfeSupplierAmbiguity(null)");
    expect(ENTRIES).toContain("Escolha manual do operador encerra a ambiguidade.");
    expect(ENTRIES).toContain("<SupplierSelect");
  });

  it("nova importação recalcula a ambiguidade a partir do matching", () => {
    expect(ENTRIES).toContain("match.ambiguityReason ?? SUPPLIER_AMBIGUITY_FALLBACK");
    expect(ENTRIES).toContain("const SUPPLIER_AMBIGUITY_FALLBACK");
  });

  it("dropdown 'Selecionar fornecedor' exibe o CNPJ para desambiguar cadastros", () => {
    // Item do dropdown em duas linhas: razão social + CNPJ formatado.
    expect(SUPPLIER_SELECT).toContain("CNPJ: ${formatCnpj(s.cnpj)}");
    expect(SUPPLIER_SELECT).toContain("textValue={s.legalName}");
    // O valor selecionado também mostra razão social (com truncate) + CNPJ,
    // contido no próprio componente (não invade o campo Nº da NF).
    expect(SUPPLIER_SELECT).toContain("<SupplierSelectValue");
    expect(SUPPLIER_SELECT).toContain("min-w-0 truncate");
  });
});
