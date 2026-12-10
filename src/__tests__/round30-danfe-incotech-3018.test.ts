/**
 * Rodada 30 — correção direcionada do OCR da DANFE (caso real Incotech NF-e 3018).
 *
 * Cobre:
 *  - identificação das partes (emitente 22.816.315/0001-44, destinatário
 *    44.723.674/0001-90, transportador 38.306.164/0001-14);
 *  - razões sociais vinculadas ao bloco/CNPJ correto (INCOTECH COMPANY LTDA,
 *    MUNICIPIO DE CAPIVARI), rejeitando o título da DANFE;
 *  - não aceitar o mesmo CNPJ para emitente e destinatário quando o documento
 *    apresenta CNPJs distintos (campo pendente + motivo);
 *  - transportador não confundido com expedidor;
 *  - preservação de número 3018, série 001, emissão 26/10/2026, item 231071,
 *    quantidade 15, unidade PC, valores R$ 52,94 e R$ 794,10, AF 2471/2026.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseDanfeText, mergeDanfeTexts, validateAccessKey44 } from "@/lib/danfe-ocr";

const GRUPOS = "4226 1022 8163 1500 0144 5500 1000 0030 1815 1544 0006";
const CHAVE = "42261022816315000144550010000030181515440006";

describe("R30 — Incotech NF-e 3018: identificação das partes", () => {
  const CANVAS = [
    "DANFE",
    "DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA",
    "Nº 000003018",
    "SÉRIE 001",
    "MODELO 55",
    "DATA DE EMISSÃO 26/10/2026",
    "CHAVE DE ACESSO",
    GRUPOS,
    "NOME / RAZÃO SOCIAL  da Nota Fiscal Eletronica SAIDA",
    "CNPJ/CPF  22.816.315/0001-44",
    "INCOTECH COMPANY LTDA",
    "RUA RUI BARBOSA, 263 - SALA 01 - CENTRO",
    "Tubarao - SC - CEP: 88701-600",
    "DESTINATARIO / REMETENTE",
    "NOME/RAZAO SOCIAL",
    "MUNICIPIO DE CAPIVARI",
    "CNPJ/CPF: 44,723.674/0001-90",
    "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
    "NOME / RAZÃO SOCIAL",
    "EXPRESSO EXATA TRANSPORTES LTDA",
    "CNPJ: 38.306.164/0001-14",
    "DADOS DOS PRODUTOS / SERVICOS",
    "CODIGO DESCRICAO NCM/SH CST CFOP UNID QUANT VU VT",
    "1 231071 KIT TECLADO E MOUSE USB SLIM CHOCO 84716053 000 5102 PC 15 52,94 794,10",
    "VALOR TOTAL DA NF-e",
    "794,10",
    "DADOS ADICIONAIS",
    "AF: 2471/2026",
  ].join("\n");

  it("valida a chave de acesso", () => {
    expect(validateAccessKey44(CHAVE)).toBe(true);
  });

  it("identifica número, série, data, chave", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.nfeNumber).toBe("3018");
    expect(parsed.series).toBe("001");
    expect(parsed.emissionDate).toBe("2026-10-26");
    expect(parsed.accessKey).toBe(CHAVE);
  });

  it("emitente: CNPJ confirmado pela chave + razão social correta (não o título da DANFE)", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.emitterCnpj).toBe("22.816.315/0001-44");
    expect(parsed.emitterName).toBe("INCOTECH COMPANY LTDA");
    expect(parsed.emitterName).not.toMatch(/Nota Fiscal Eletronica/i);
  });

  it("destinatário: CNPJ vinculado ao bloco MUNICIPIO DE CAPIVARI", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.receiverName).toBe("MUNICIPIO DE CAPIVARI");
    expect(parsed.receiverCnpj).not.toBe(parsed.emitterCnpj);
  });

  it("transportador: CNPJ distinto, não confundido com expedidor", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.transporterCnpj).toBe("38.306.164/0001-14");
    expect(parsed.issuerCnpj).toBeUndefined();
  });

  it("item: código, descrição, unidade, quantidade, valores", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.items).toHaveLength(1);
    const item = parsed.items[0];
    expect(item.code).toBe("231071");
    expect(item.description).toBe("KIT TECLADO E MOUSE USB SLIM CHOCO");
    expect(item.unit).toBe("PC");
    expect(item.quantity).toBe(15);
    expect(item.unitValue).toBeCloseTo(52.94, 2);
    expect(item.totalValue).toBeCloseTo(794.1, 2);
    expect(parsed.totalValue).toBeCloseTo(794.1, 2);
  });

  it("AF 2471/2026 preservada", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.afNumber).toBe("2471/2026");
  });
});

describe("R30 — ambiguidade: mesmo CNPJ para emitente e destinatário", () => {
  it("com CNPJs distintos no documento, o destinatário fica pendente", () => {
    const text = [
      "CHAVE DE ACESSO",
      CHAVE,
      "IDENTIFICACAO DO EMITENTE",
      "CNPJ: 22.816.315/0001-44",
      "DESTINATARIO / REMETENTE",
      "NOME/RAZAO SOCIAL",
      "MUNICIPIO DE CAPIVARI",
      "CNPJ/CPF: 22.816.315/0001-44",
      "TRANSPORTADOR",
      "CNPJ: 38.306.164/0001-14",
    ].join("\n");
    const parsed = parseDanfeText(text);
    expect(parsed.emitterCnpj).toBe("22.816.315/0001-44");
    expect(parsed.receiverCnpj).toBeUndefined();
    expect(parsed.notes?.receiverCnpj).toMatch(/ambíguo/i);
  });

  it("transportador e expedidor com mesmo CNPJ: expedidor fica pendente", () => {
    const text = [
      "CHAVE DE ACESSO",
      CHAVE,
      "TRANSPORTADOR",
      "CNPJ: 38.306.164/0001-14",
      "EXPEDICAO",
      "CNPJ: 38.306.164/0001-14",
    ].join("\n");
    const parsed = parseDanfeText(text);
    expect(parsed.transporterCnpj).toBe("38.306.164/0001-14");
    expect(parsed.issuerCnpj).toBeUndefined();
  });
});

describe("R30 — vinculação de razão social ao bloco (OCR real)", () => {
  it("OCR real (PNG): emitente INCOTECH e destinatário MUNICIPIO", () => {
    const report = JSON.parse(
      readFileSync(resolve(__dirname, "fixtures", "incotech-company-png.report.json"), "utf8"),
    );
    const payload = report.rastreio;
    const merged = mergeDanfeTexts(payload.pageOcrText ?? "", payload.regionTexts ?? []);
    const parsed = parseDanfeText(merged);
    expect(parsed.emitterName).toBe("INCOTECH COMPANY LTDA");
    expect(parsed.emitterCnpj).toBe("22.816.315/0001-44");
    expect(parsed.receiverName).toBe("MUNICIPIO DE CAPIVARI");
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
  });
});