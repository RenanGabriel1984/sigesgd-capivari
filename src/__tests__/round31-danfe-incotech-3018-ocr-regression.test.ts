/**
 * Rodada 31 — regressões com os trechos de OCR efetivamente reportados pelo
 * Tesseract na execução de produção da DANFE Incotech NF-e 3018
 * (diagnóstico danfe-mxj0fym1-6e9yww, 11/12/2026).
 *
 * O fixture é textual e contém somente as linhas relevantes do diagnóstico;
 * não contém o PDF, o binário da DANFE nem o conteúdo integral do OCR.
 */
import { describe, expect, it } from "vitest";
import { parseDanfeText } from "@/lib/danfe-ocr";

const OCR_PRODUCAO_3018 = [
  // OCR da página inteira: o nome veio colado ao título auxiliar.
  "i RR. INCOTECH COMPANY LTDA DOCUMENTO AUXILIAR",
  "Quo : | DE NOTA FISCAL",
  "0 - ENTRADA CHAVE DE ACESSO",
  "4226 1022 8163 1500 0144 5500 1000 0030 1813 4230 4513",
  // CNPJ do emitente junto à inscrição estadual (linha numérica longa).
  "INSCRIÇÃO ESTADUAL INSCRIÇÃO ESTADUAL DE SUBST. CNP) / CPF",
  "257696709 22.816.315/0001-44",
  "DESTINATÁRIO / REMETENTE",
  "NOME / RAZÃO SOCIAL CNP) / CPF DATA EMISSÃO",
  // O CNPJ correto está colado à data; os separadores do primeiro ponto
  // foram reconhecidos como vírgula pelo Tesseract.
  "MUNICIPIO DE CAPIVARI 44,723.674/0001-90 26/10/2026",
  "TRANSPORTADOR / VOLUMES TRANSPORTADOS :",
  "NOME /RAZÃO SOCIAL | FRETE POR CONTA CÓDIGO ANTT PLACA DO VEICULO UF CNP) / CPF '",
  "| COOPEX ; O-EMITENTE 38.306.164/0001-14",
  "DADOS DOS PRODUTOS / SERVIÇOS",
  // Linha do item exatamente como retornada pelo OCR da página inteira.
  "231071 KIT TECLADO E MOUSE USB SLIM CHOCOLATE VINIK - SC100 84716053 10102] 6102 PC 15 52,9400 794,10 0,00 0,00 0,00 [3 o",
  "INFORMAÇÕES COMPLEMENTARES",
  "AF 2471/2026",
  "VALOR TOTAL: R$ 794,10 (setecentos e noventa e quatro reais e dez centavos)",
  // OCR regional: este recorte foi rotulado como destinatário, mas repetiu
  // o CNPJ do emitente. Não deve sobrescrever a evidência válida da página.
  "DESTINATÁRIO / REMETENTE",
  "CNPJ / CPF",
  "22.816.315/0001-44",
].join("\n");

describe("R31 — Incotech 3018: regressões do OCR real de produção", () => {
  it("recupera a razão social do emitente a partir do cabeçalho com título colado", () => {
    const parsed = parseDanfeText(OCR_PRODUCAO_3018);
    expect(parsed.emitterCnpj).toBe("22.816.315/0001-44");
    expect(parsed.emitterName).toBe("INCOTECH COMPANY LTDA");
  });

  it("aceita o CNPJ válido do destinatário mesmo com a data colada na mesma linha", () => {
    const parsed = parseDanfeText(OCR_PRODUCAO_3018);
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.receiverName).toBe("MUNICIPIO DE CAPIVARI");
    expect(parsed.receiverCnpj).not.toBe(parsed.emitterCnpj);
    expect(parsed.notes?.receiverCnpj ?? "").not.toMatch(/ambíguo/i);
  });

  it("não deixa o CNPJ repetido de um recorte regional sobrescrever a página inteira", () => {
    const parsed = parseDanfeText(OCR_PRODUCAO_3018);
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.receiverName).toBe("MUNICIPIO DE CAPIVARI");
  });

  it("recupera CSOSN 0102 de '10102]' e não confunde CFOP 6102 com CST", () => {
    const parsed = parseDanfeText(OCR_PRODUCAO_3018);
    expect(parsed.items).toHaveLength(1);
    const item = parsed.items[0];
    expect(item.code).toBe("231071");
    expect(item.description).toBe("KIT TECLADO E MOUSE USB SLIM CHOCOLATE VINIK - SC100");
    expect(item.description).not.toMatch(/84716053|10102|6102/);
    expect(item.ncm).toBe("84716053");
    expect(item.cst).toBe("0102");
    expect(item.unit).toBe("PC");
    expect(item.quantity).toBe(15);
    expect(item.unitValue).toBeCloseTo(52.94, 2);
    expect(item.totalValue).toBeCloseTo(794.10, 2);
    expect(parsed.totalValue).toBeCloseTo(794.10, 2);
  });
});
