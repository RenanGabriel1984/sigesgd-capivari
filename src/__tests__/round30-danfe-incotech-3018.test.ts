/**
 * Rodada 30 — correção direcionada do OCR da DANFE (caso real Incotech NF-e 3018).
 *
 * ATENÇÃO — LIMITAÇÃO DESTE TESTE:
 *   O texto abaixo é a LEITURA DA IMAGEM da DANFE original (página de cabeça
 *   para baixo, 180°), feita à mão a partir do documento. Ele NÃO é a saída do
 *   Tesseract sobre o PDF. O teste cobre o parser (identificação das partes e
 *   do item), não a qualidade da leitura óptica automática.
 *
 * Cobre:
 *  - identificação das partes (emitente 22.816.315/0001-44, destinatário
 *    44.723.674/0001-90, transportador 38.306.164/0001-14 [COOPEX]);
 *  - razões sociais vinculadas ao bloco/CNPJ correto (INCOTECH COMPANY LTDA,
 *    MUNICIPIO DE CAPIVARI), rejeitando o título da DANFE;
 *  - não aceitar o mesmo CNPJ para emitente e destinatário quando o documento
 *    apresenta CNPJs distintos (campo pendente + motivo);
 *  - transportador não confundido com expedidor (expedidor sem CNPJ próprio);
 *  - preservação da chave real 42261022816315000144550010000030181342304513,
 *    número 3018, série 001, emissão 26/10/2026, item 231071, NCM 84716053,
 *    CSOSN 0102, CFOP 6102, quantidade 15, unidade PC, valores R$ 52,94 e
 *    R$ 794,10, AF 2471/2026.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseDanfeText, mergeDanfeTexts, validateAccessKey44 } from "@/lib/danfe-ocr";

const GRUPOS = "4226 1022 8163 1500 0144 5500 1000 0030 1813 4230 4513";
const CHAVE = "42261022816315000144550010000030181342304513";

describe("R30 — Incotech NF-e 3018: identificação das partes", () => {
  // Texto lido da imagem da DANFE original da NF-e 3018 (documento digitalizado
  // de cabeça para baixo; a leitura usa a orientação correta, 180°).
  const CANVAS = [
    "INCOTECH COMPANY LTDA",
    "CNPJ/CPF 22.816.315/0001-44",
    "RUA RUI BARBOSA, 263, SALA 01 - CENTRO",
    "Tubarão - SC - CEP: 88701-600",
    "DANFE",
    "DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRÔNICA",
    "Nº 000003018",
    "SÉRIE 001",
    "FOLHA 1/1",
    "CHAVE DE ACESSO",
    GRUPOS,
    "NATUREZA DA OPERAÇÃO",
    "Venda de mercadorias / Produtos",
    "PROTOCOLO DE AUTORIZAÇÃO DE USO",
    "24226051595868 26/10/2026 15:41:32",
    "INSCRIÇÃO ESTADUAL 257690609",
    "DESTINATÁRIO / REMETENTE",
    "NOME / RAZÃO SOCIAL",
    "MUNICIPIO DE CAPIVARI",
    "CNPJ/CPF 44.723.674/0001-90",
    "DATA DE EMISSÃO",
    "26/10/2026",
    "ENDEREÇO",
    "RUA",
    "BAIRRO / DISTRITO",
    "CENTRO",
    "CEP 13360-023",
    "DATA DA SAÍDA / ENTRADA",
    "26/10/2026",
    "MUNICÍPIO",
    "Capivari",
    "UF",
    "SP",
    "INSCRIÇÃO ESTADUAL 1934929279",
    "HORA DE SAÍDA / ENTRADA",
    "15:39:12",
    "FATURA / DUPLICATA",
    "01",
    "26/10/2026",
    "794,10",
    "CÁLCULO DO IMPOSTO",
    "VALOR TOTAL DOS PRODUTOS",
    "794,10",
    "VALOR TOTAL DA NOTA",
    "794,10",
    "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
    "NOME / RAZÃO SOCIAL",
    "COOPEX",
    "FRETE POR CONTA",
    "0-EMITENTE",
    "CNPJ/CPF 38.306.164/0001-14",
    "MUNICÍPIO",
    "Tubarão",
    "UF",
    "SC",
    "INSCRIÇÃO ESTADUAL 250662461",
    "PESO BRUTO 9,800",
    "PESO LÍQUIDO 0,000",
    "DADOS DOS PRODUTOS / SERVIÇOS",
    "CÓDIGO DESCRIÇÃO DOS PRODUTOS/SERVIÇOS NCM/SH CSOSN CFOP UNID QUANT VALOR UNITÁRIO VALOR TOTAL BASE CÁLC. ICMS VALOR ICMS VALOR IPI ALÍQUOTA ICMS VALOR APROX. TRIB",
    "231071 KIT TECLADO E MOUSE USB SLIM CHOCOLATE VINIK - SC100 84716053 0102 6102 PC 15 52,9400 794,10 0,00 0,00 0,00 0,00 0",
    "INFORMAÇÕES COMPLEMENTARES",
    "AF 2471/2026",
    "Valor Total: R$ 794,10 (Setecentos e noventa e quatro reais e dez centavos)",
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
    expect(parsed.emitterName).not.toMatch(/Nota Fiscal Eletr[oô]nica/i);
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
    expect(parsed.issuerName).toBeUndefined();
  });

  it("item: código, descrição, NCM, CSOSN, unidade, quantidade, valores", () => {
    const parsed = parseDanfeText(CANVAS);
    expect(parsed.items).toHaveLength(1);
    const item = parsed.items[0];
    expect(item.code).toBe("231071");
    expect(item.description).toBe("KIT TECLADO E MOUSE USB SLIM CHOCOLATE VINIK - SC100");
    expect(item.ncm).toBe("84716053");
    expect(item.cst).toBe("0102");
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

describe("R30 — vinculação de razão social ao bloco (OCR real de OUTRA DANFE)", () => {
  // ATENÇÃO: este é o OCR real da NF-e 2967 (mesmo emitente/destinatário), NÃO
  // da NF-e 3018. Serve para o vínculo nome↔bloco do parser, não como prova de
  // leitura óptica do PDF original da 3018.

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