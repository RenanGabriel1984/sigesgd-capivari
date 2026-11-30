import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { digitsOnly } from "@/lib/br-validators";
import {
  DANFE_REGIONS,
  danfeFieldSummary,
  parseAccessKey44,
  parseDanfeText,
  validateDanfeFields,
} from "@/lib/danfe-ocr";
import { buildDanfeDiagnostic } from "@/lib/danfe-diagnostics";

const ACCESS_KEY = "35261018151502000189550010000167801954995070";
const SOURCE = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

const OCR_HEADER = [
  "RECEBEMOS DE CASSIA COMERCIO E DISTRIBUICAO LTDA OS PRODUTOS CONSTANTES DA NOTA FISCAL INDICADA AO LADO",
  "DANFE CONTROLE DO FISCO",
  "Nota Fiscal Eletronica",
  "CHAVE DE ACESSO",
  "35 2610 1815 1502 0001 8955 0010 0001 6780 1954 9950 70",
  "DESTINATARIO/REMETENTE",
  "Nome / Razao Social CNPJ/CPF Inscricao Estadual Data emissao",
  "PREFEITURA MUNICIPAL DE CAPIVARI 44.723.674/0001-90 ISENTO 10/10/2026",
  "TRANSPORTADOR/VOLUMES TRANSPORTADOS",
  "STS COMERCIO E DISTRIBUICAO LTDA",
].join("\n");

describe("DANFE — identificação do emitente pela chave e pelo canhoto", () => {
  it("decompõe o CNPJ do emitente da chave de acesso válida", () => {
    const parts = parseAccessKey44(ACCESS_KEY);
    expect(parts?.emitterCnpjDigits).toBe("18151502000189");
  });

  it("usa o CNPJ da chave quando o OCR não leu o CNPJ do emitente", () => {
    const parsed = parseDanfeText(OCR_HEADER);
    expect(digitsOnly(parsed.emitterCnpj ?? "")).toBe("18151502000189");
    expect(parsed.notes?.emitterCnpj).toMatch(/extraído.*chave de acesso válida/i);
    expect(parsed.confidence?.emitterCnpj).toBe(95);
    expect(validateDanfeFields(parsed).find((field) => field.campo === "emitterCnpj")?.ok).toBe(true);
  });

  it("recupera a razão social do canhoto e não confunde o transportador", () => {
    const parsed = parseDanfeText(OCR_HEADER);
    expect(parsed.emitterName).toBe("CASSIA COMERCIO E DISTRIBUICAO LTDA");
    expect(parsed.emitterName).not.toContain("STS COMERCIO");
    expect(parsed.notes?.emitterName).toMatch(/canhoto da DANFE/i);
  });

  it("não infere razão social do canhoto sem chave válida e CNPJ validado", () => {
    const noKey = parseDanfeText(
      "RECEBEMOS DE CASSIA COMERCIO E DISTRIBUICAO LTDA OS PRODUTOS CONSTANTES DA NOTA FISCAL",
    );
    expect(noKey.emitterCnpj).toBeUndefined();
    expect(noKey.emitterName).toBeUndefined();
  });

  it("não sobrescreve CNPJ explícito que diverge da chave e sinaliza a divergência", () => {
    const parsed = parseDanfeText([
      "IDENTIFICACAO DO EMITENTE",
      "CNPJ: 44.723.674/0001-90",
      ...OCR_HEADER.split("\n"),
    ].join("\n"));
    expect(digitsOnly(parsed.emitterCnpj ?? "")).toBe("44723674000190");
    expect(parsed.notes?.emitterCnpj).toMatch(/diverge/i);
    expect(validateDanfeFields(parsed).find((field) => field.campo === "emitterCnpj")?.ok).toBe(false);
  });

  it("mantém o CNPJ da chave como fonte de evidência, não como preenchimento arbitrário", () => {
    const invalidKey = ACCESS_KEY.slice(0, -1) + (ACCESS_KEY.endsWith("0") ? "1" : "0");
    const parsed = parseDanfeText([
      "RECEBEMOS DE CASSIA COMERCIO E DISTRIBUICAO LTDA OS PRODUTOS CONSTANTES DA NOTA FISCAL",
      "CHAVE DE ACESSO",
      invalidKey,
    ].join("\n"));
    expect(parsed.accessKey).toBeUndefined();
    expect(parsed.emitterCnpj).toBeUndefined();
    expect(parsed.emitterName).toBeUndefined();
  });
});

describe("DANFE — diagnóstico das regiões OCR", () => {
  it("mantém slots por região e inclui texto da região de produtos no diagnóstico", () => {
    const productIndex = DANFE_REGIONS.findIndex((region) => region.key === "produtos");
    const productOcr = "001 7781 DETERGENTE LIQUIDO 5L CX 12,00 22,50 270,00";
    const regionTexts = DANFE_REGIONS.map((region) =>
      region.key === "produtos" ? productOcr : "",
    );
    const parsed = parseDanfeText(OCR_HEADER);
    const diagnostic = buildDanfeDiagnostic({
      identificacao: {
        diagnosticoId: "test-danfe-region",
        geradoEm: "2026-11-30T00:00:00.000Z",
        versaoApp: "test",
        modo: "desenvolvimento",
        bundleEntrada: null,
        buildId: null,
        ambiente: "desenvolvimento",
        backendHost: null,
        userAgent: null,
      },
      arquivo: { nome: "danfe.pdf", tipo: "application/pdf", tamanhoBytes: 1000, formato: "pdf" },
      decisaoOcr: { executado: true, motivo: "Camada de texto ausente." },
      fontesTexto: [],
      fontesTextoCompletas: { regionOcr: regionTexts },
      textoUtilizadoPor: "ocr",
      parses: { ocr: parsed, escolhido: "ocr" },
      final: parsed,
      estadoInterface: { transformacoes: [] },
      erros: [],
    });

    const productRegion = diagnostic.etapas.fontesDetalhadas.regionOcr[productIndex];
    expect(productRegion.regiao).toBe("produtos");
    expect(productRegion.trecho).toContain("DETERGENTE LIQUIDO");
    expect(productRegion.caracteres).toBe(productOcr.length);
  });

  it("recupera o nome do canhoto mesmo quando o OCR da página vem antes das regiões", () => {
    const scrambledOcr = [
      "Data de recebimento Identificação e assinatura do recebedor Dória!",
      ...OCR_HEADER.split("\n"),
    ].join("\n");
    const parsed = parseDanfeText(scrambledOcr);
    expect(parsed.emitterName).toBe("CASSIA COMERCIO E DISTRIBUICAO LTDA");
    expect(parsed.notes?.emitterName).toMatch(/canhoto da DANFE/i);
  });

  it("remove ISENTO do final do nome do destinatário", () => {
    const parsed = parseDanfeText(OCR_HEADER);
    expect(parsed.receiverName).toBe("PREFEITURA MUNICIPAL DE CAPIVARI");
  });

  it("reconhece itens com colunas OCR coladas e escolhe o total da nota, não a base do ICMS", () => {
    const document = [
      ...OCR_HEADER.split("\n"),
      "Cálculo do imposto",
      "Base de cálculo do ICMS Valor do ICMS Base de cálculo do ICMS Subst. Valor do ICMS Subst. Valor do FCP ST Valor total dos produtos",
      "788,29 141,89 0,00 0,00 0,00 — [1.972,46",
      "Valor do frete Valor do seguro Desconto Outras despesas acessórias Valor do IPI Valor total da nota",
      "0,00 0,00 0,00 0,00 0,00 * [1.972,46",
      "Itens da nota fiscal",
      // O código e a coluna de quantidade/valores deste item ficaram ilegíveis.
      // O parser não deve inventar o código ou reconstruir sua unidade.
      // O nome confirmado do produto é "Café Tradicional Váculo 500gr Odebrechit".
      "765 Cafe Tradicional Vaco 500GR 09012100 020 5.102 POT 50,000000 32,260000 1.613,00",
      "loos4 HA MATE UNIAO DA VITORIA 250 GR 09030090 020 5.102 CX 6,00000000|10,020000 60,12] 40,08 7,21/ 0,00/18,0000| 0,00)",
      "lbo358 ADOCANTE ADOCYL 100ML Y 1069090 020] 5.102UNID 200000000] 8,130000 16,26) 10,84 1,95 0,00/18,0000 0,00]",
      "lo266 ACUCAR CRISTAL 5KG - SOLIMAR 17019900 020 5.103 PC 12,000D000023,59000 O 283,08 110,09 19,82 0,00 18,0000 0,00",
    ].join("\n");

    const parsed = parseDanfeText(document);
    // As QUATRO linhas reais são reconhecidas. O primeiro item (código "765",
    // sem número de item) passa a ser lido com a unidade/quantidade/valores
    // impressos e continua candidato para conferência.
    expect(parsed.items).toHaveLength(4);
    expect(parsed.items.map((item) => item.totalValue).sort((a, b) => a - b)).toEqual([
      16.26, 60.12, 283.08, 1613,
    ]);
    expect(parsed.items.reduce((sum, item) => sum + item.totalValue, 0)).toBeCloseTo(1972.46, 2);
    expect(parsed.totalValue).toBeCloseTo(1972.46, 2);
    expect(danfeFieldSummary(parsed).missing).not.toContain("Itens da NF-e");
  });

  it("o OCR regional preserva posição mesmo quando uma região retorna texto vazio", () => {
    const component = SOURCE("components/DanfeImportDialog.tsx");
    expect(component).toContain("texts.push(text.trim())");
    expect(component).not.toContain("if (text.trim()) texts.push(text.trim())");
  });
});
