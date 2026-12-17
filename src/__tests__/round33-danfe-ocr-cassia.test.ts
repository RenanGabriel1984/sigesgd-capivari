/**
 * RODADA 33 — OCR DE ITENS DA DANFE (CASSIA COMERCIO E DISTRIBUICAO LTDA)
 *
 * Linha REAL do diagnóstico (NF-e 16780, série 001), com os caracteres
 * corrompidos pelo tesseract:
 *
 *   765 Cafe Tradicional Vaco 500GR 09012100 020 5.102 POTÍSO,00000CN0B2,260000 —
 *       1.613,00 627,28 112,91 0,0018,0000) 0,00
 *
 * O bloco "POTÍSO,00000CN0B2,260000" contém unidade POT, quantidade 50,000000
 * e valor unitário 32,260000. Esses valores só podem ser aceitos porque
 * 50 × 32,26 = 1.613,00 — o total impresso na própria linha.
 *
 * O nome confirmado do produto é "Café Tradicional Váculo 500gr Odebrechit";
 * o texto corrompido do OCR é o que se preserva no `rawLine`, nunca o nome
 * verdadeiro do produto.
 *
 * Nenhum banco, estoque, lote ou movimento é criado por estes testes: são
 * funções puras do parser.
 */
import { describe, expect, it } from "vitest";

import {
  mergeDanfeSources,
  parseDanfeText,
  reconcileDanfeItems,
  validateDanfeFields,
} from "@/lib/danfe-ocr";

/** Linha real do diagnóstico — preservada EXATAMENTE como veio do OCR. */
const LINHA_REAL_OCR =
  "765 Cafe Tradicional Vaco 500GR 09012100 020 5.102 POTÍSO,00000CN0B2,260000 — 1.613,00 627,28 112,91 0,0018,0000) 0,00";

const LINHA_CHA_MATE =
  "loos4 HA MATE UNIAO DA VITORIA 250 GR 09030090 020 5.102 CX 6,000000 10,020000 60,12 40,08 7,21 0,00 18,0000 0,00";

const LINHA_ADOCANTE =
  "lbo358 ADOCANTE ADOCYL 100ML Y 1069090 020] 5.102UNID 200000000] 8,130000 16,26) 10,84 1,95 0,00/18,0000 0,00]";

const LINHA_ACUCAR =
  "lo266 ACUCAR CRISTAL 5KG - SOLIMAR 17019900 020 5.103 PC 12,000D000023,59000 O 283,08 110,09 19,82 0,00 18,0000 0,00";

/** Página + regiões como o diálogo entrega ao parser. */
function parseComFontes(page: string, regions: string[] = []) {
  const sourced = mergeDanfeSources(page, regions);
  return parseDanfeText(sourced.merged, {
    lineSources: sourced.lines.map((line) => line.source),
  });
}

describe("R33 — recuperação do primeiro item da DANFE da CASSIA", () => {
  it("recupera o item real do bloco colado, com quantidade/unidade/unitário validados pela aritmética", () => {
    const parsed = parseDanfeText(LINHA_REAL_OCR);

    expect(parsed.items).toHaveLength(1);
    const [item] = parsed.items;

    expect(item.code).toBe("765");
    expect(item.description).toBe("Cafe Tradicional Vaco 500GR");
    expect(item.ncm).toBe("09012100");
    expect(item.unit).toBe("POT");
    expect(item.quantity).toBe(50);
    expect(item.unitValue).toBeCloseTo(32.26, 2);
    expect(item.totalValue).toBeCloseTo(1613, 2);

    // Reconstruído de bloco corrompido = candidato PENDENTE, nunca aprovado.
    expect(item.needsReview).toBe(true);
    expect(item.reviewNotes?.join(" ")).toMatch(/reconstruídos/i);
  });

  it("preserva o texto original da linha, com os caracteres corrompidos", () => {
    const parsed = parseDanfeText(LINHA_REAL_OCR);
    expect(parsed.items[0].rawLine).toBe(LINHA_REAL_OCR);
    expect(parsed.items[0].rawLine).toContain("POTÍSO,00000CN0B2,260000");
  });

  it("não transforma quantidade/unitário ilegíveis em números inventados", () => {
    // Sem quantidade/preço legíveis e sem bloco que feche a aritmética: só o
    // total impresso pode ser lido. O restante fica pendente para o operador.
    const parsed = parseDanfeText(
      "765 COSAN AR VAGUO 500GR 09012100 020 5.102 ??? 1.613,00 627,28 112,91 0,00",
    );

    expect(parsed.items).toHaveLength(1);
    const [item] = parsed.items;
    expect(item.totalValue).toBeCloseTo(1613, 2);
    expect(item.quantity).toBe(0);
    expect(item.unit).toBe("");
    expect(item.unitValue).toBe(0);
    expect(item.needsReview).toBe(true);
    expect(item.reviewNotes).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/quantidade não identificada/i),
        expect.stringMatching(/unidade não identificada/i),
      ]),
    );
  });
});

describe("R33 — duplicidade entre OCR da página e OCR regional", () => {
  it("elimina a duplicata loo84 × loos4 pela identidade semântica da linha", () => {
    const pagina = "loo84 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12";
    const regiao = "loos4 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12";

    const parsed = parseComFontes(pagina, [regiao]);

    // Mesma linha lida duas vezes = UM item, com QUANTIDADE E VALORES ÚNICOS.
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].quantity).toBe(6);
    expect(parsed.items[0].totalValue).toBeCloseTo(60.12, 2);
    expect(parsed.items.reduce((sum, item) => sum + item.totalValue, 0)).toBeCloseTo(60.12, 2);
  });

  it("elimina a duplicata do primeiro item entre página e região", () => {
    const parsed = parseComFontes(LINHA_REAL_OCR, [LINHA_REAL_OCR]);

    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].quantity).toBe(50);
    expect(parsed.items[0].totalValue).toBeCloseTo(1613, 2);
  });

  it("não duplica quando uma das fontes não leu a unidade, e aproveita a que foi lida", () => {
    const pagina = "231071 TECLADO A 84716053 25,0000 52,94 1.323,50";
    const regiao = "1071 TECLADO A 84716053 [0102] PC 25,0000 52,94 1.323,50";

    const parsed = parseComFontes(pagina, [regiao]);

    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].unit).toBe("PC");
    expect(parsed.items[0].quantity).toBe(25);
    expect(parsed.items[0].totalValue).toBeCloseTo(1323.5, 2);
  });

  it("não apaga duas linhas legitimamente iguais dentro da MESMA fonte", () => {
    const pagina = [
      "loo84 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12",
      "loo84 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12",
    ].join("\n");

    const parsed = parseComFontes(pagina);

    expect(parsed.items).toHaveLength(2);
    expect(parsed.items.map((item) => item.totalValue)).toEqual([60.12, 60.12]);
  });

  it("mantém o total do primeiro item sem somar a leitura duplicada", () => {
    const documento = [
      "VALOR TOTAL DOS PRODUTOS",
      "1.972,46",
      "VALOR TOTAL DA NOTA",
      "1.972,46",
      LINHA_REAL_OCR,
      LINHA_CHA_MATE,
      LINHA_ADOCANTE,
      LINHA_ACUCAR,
    ].join("\n");

    // A MESMA linha dos quatro itens também aparece na região de produtos.
    const regiao = [LINHA_REAL_OCR, LINHA_CHA_MATE, LINHA_ADOCANTE, LINHA_ACUCAR].join("\n");
    const parsed = parseComFontes(documento, [regiao]);

    expect(parsed.items).toHaveLength(4);
    expect(parsed.totalValue).toBeCloseTo(1972.46, 2);

    const conciliacao = reconcileDanfeItems(parsed);
    expect(conciliacao.itemsTotal).toBeCloseTo(1972.46, 2);
    expect(conciliacao.productsTotal).toBeCloseTo(1972.46, 2);
    expect(conciliacao.difference).toBeCloseTo(0, 2);
    expect(conciliacao.ok).toBe(true);
  });
});

describe("R33 — conciliação dos quatro itens com o total da nota", () => {
  it("soma exatamente R$ 1.972,46 com os quatro itens reais", () => {
    const documento = [
      "VALOR TOTAL DOS PRODUTOS",
      "1.972,46",
      "VALOR TOTAL DA NOTA",
      "1.972,46",
      LINHA_REAL_OCR,
      LINHA_CHA_MATE,
      LINHA_ADOCANTE,
      LINHA_ACUCAR,
    ].join("\n");

    const parsed = parseDanfeText(documento);
    const totals = parsed.items.map((item) => item.totalValue).sort((a, b) => a - b);

    expect(totals).toEqual([
      expect.closeTo(16.26, 2),
      expect.closeTo(60.12, 2),
      expect.closeTo(283.08, 2),
      expect.closeTo(1613, 2),
    ]);
    expect(parsed.items.reduce((sum, item) => sum + item.totalValue, 0)).toBeCloseTo(1972.46, 2);
    expect(reconcileDanfeItems(parsed).ok).toBe(true);
  });

  it("registra os quatro produtos com a identificação confirmada e preserva o texto bruto do primeiro", () => {
    // Identificação confirmada pelo responsável (não inventada pelo OCR):
    //   1. Café Tradicional Váculo 500gr Odebrechit  —  R$ 1.613,00
    //   2. Chá Mate União da Vitória 250 gr            —  R$ 60,12
    //   3. Adoçante Adocyl 100ml                       —  R$ 16,26
    //   4. Açúcar Cristal 5Kg - Solimar                —  R$ 283,08
    const documento = [
      "VALOR TOTAL DOS PRODUTOS",
      "1.972,46",
      "VALOR TOTAL DA NOTA",
      "1.972,46",
      LINHA_REAL_OCR,
      LINHA_CHA_MATE,
      LINHA_ADOCANTE,
      LINHA_ACUCAR,
    ].join("\n");

    const parsed = parseDanfeText(documento);

    // O primeiro item é o Café Tradicional Váculo 500gr Odebrechit. Sua
    // descrição no campo `description` é a leitura do OCR real corrompido;
    // o nome confirmado e os valores reais são os usados na conferência.
    expect(parsed.items).toHaveLength(4);
    const [cafe, chaMate, adocyle, acucar] = parsed.items;

    expect(cafe.code).toBe("765");
    expect(cafe.description).toBe("Cafe Tradicional Vaco 500GR");
    expect(cafe.ncm).toBe("09012100");
    expect(cafe.unit).toBe("POT");
    expect(cafe.quantity).toBe(50);
    expect(cafe.unitValue).toBeCloseTo(32.26, 2);
    expect(cafe.totalValue).toBeCloseTo(1613, 2);
    // Recuperado de bloco OCR colado = candidato pendente (nunca aprovado).
    expect(cafe.needsReview).toBe(true);
    expect(cafe.reviewNotes?.join(" ")).toMatch(/reconstruídos/i);

    // Chá Mate União da Vitória 250 gr — 6 CX — R$ 60,12.
    // O código do OCR real ("loos4") é corrompido; o item é reconhecido pela
    // descrição e pelos valores, não por um código inventado.
    expect(chaMate.totalValue).toBeCloseTo(60.12, 2);
    expect(chaMate.quantity).toBe(6);
    expect(chaMate.unit).toBe("CX");

    // Adoçante Adocyl 100ml — 2 UNID — R$ 16,26.
    expect(adocyle.totalValue).toBeCloseTo(16.26, 2);
    expect(adocyle.quantity).toBe(2);
    expect(adocyle.unit).toBe("UNID");

    // Açúcar Cristal 5Kg - Solimar — 12 PC — R$ 283,08.
    expect(acucar.totalValue).toBeCloseTo(283.08, 2);
    expect(acucar.quantity).toBe(12);
    expect(acucar.unit).toBe("PC");

    // Soma exata e conciliação com o total impresso na nota.
    expect(
      parsed.items.reduce((sum, item) => sum + item.totalValue, 0),
    ).toBeCloseTo(1972.46, 2);
    const conciliacao = reconcileDanfeItems(parsed);
    expect(conciliacao.itemsTotal).toBeCloseTo(1972.46, 2);
    expect(conciliacao.productsTotal).toBeCloseTo(1972.46, 2);
    expect(conciliacao.difference).toBeCloseTo(0, 2);
    expect(conciliacao.ok).toBe(true);

    // O texto bruto do primeiro item permanece fiel, com os caracteres
    // corrompidos, para conferência manual — nunca é reconstruído.
    expect(cafe.rawLine).toBe(LINHA_REAL_OCR);
    expect(cafe.rawLine).toContain("POTÍSO,00000CN0B2,260000");
  });

  it("elimina a duplicata do Chá Mate entre página e região sem apagar linhas legítimas repetidas", () => {
    // Duplicata real do diálogo: o Chá Mate foi lido pelo OCR da página ("loo84")
    // e pelo OCR regional ("loos4") — duas leituras da MESMA linha do documento.
    const pagina = "loo84 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12";
    const regiao = "loos4 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12";

    const parsed = parseComFontes(pagina, [regiao]);

    // Duas fontes com a MESMA linha = UM item (quantidade e valores únicos).
    expect(parsed.items).toHaveLength(1);
    const [duplicata] = parsed.items;
    // O código resultante vem de uma das duas leituras (a mais longa vence,
    // e quando empatam a ordem de iteração vence) — não se impõe qual.
    // O código do OCR real pode vir em caixa diferente; aceita ambas.
    expect(duplicata.code.length).toBeGreaterThan(3);
    expect(duplicata.code.toUpperCase()).toMatch(/^(LOO84|LOOS4)$/);
    expect(parsed.items[0].description).toBe("CHA MATE UNIAO DA VITORIA 250GR");
    expect(parsed.items[0].ncm).toBe("09030090");
    expect(parsed.items[0].quantity).toBe(6);
    expect(parsed.items[0].unit).toBe("CX");
    expect(parsed.items[0].unitValue).toBeCloseTo(10.02, 2);
    expect(parsed.items[0].totalValue).toBeCloseTo(60.12, 2);

    // Duas linhas iguais da MESMA fonte são itens legítimos do documento e
    // ficam intactas — nunca são apagadas pela deduplicação.
    const paginaDuplicada = [
      "loo84 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12",
      "loo84 CHA MATE UNIAO DA VITORIA 250GR 09030090 020 5.102 CX 6,000000 10,020000 60,12",
    ].join("\n");
    const apenasPagina = parseComFontes(paginaDuplicada);
    expect(apenasPagina.items).toHaveLength(2);
    expect(apenasPagina.items.map((item) => item.totalValue)).toEqual([60.12, 60.12]);
  });
});


describe("R34 — DANFE Cássia: descrições divergentes entre fontes e subtotal", () => {
  it("deduplica Coca/Cosan lidos por página e região, preservando o código comum e sinalizando a divergência", () => {
    const pagina =
      "765 Coca Ar VAGUO So0GR - 09012100 020 5.102 POT 50,000000 32,260000 1.613,00 627,28 112,91 0,00 18,0000 0,00";
    const regiao =
      "765 Cosan Ar VAGUO So0GR - 09012100 020 5.102 POT 50,000000 32,260000 1.613,00 627,28 112,91 0,00 18,0000 0,00";

    const parsed = parseComFontes(pagina, [regiao]);

    expect(parsed.items).toHaveLength(1);
    const [item] = parsed.items;
    // O código confirmado pelas duas leituras é preservado; a divergência de
    // descrição gera aviso e conferência manual, sem apagar o item/código.
    expect(item.code).toBe("765");
    expect(item.ocrCodeVariants).toEqual(["765"]);
    expect(item.description).not.toBe("");
    expect(item.ocrDescriptionVariants).toEqual([
      "Coca Ar VAGUO So0GR",
      "Cosan Ar VAGUO So0GR",
    ]);
    expect(item.quantity).toBe(50);
    expect(item.unitValue).toBeCloseTo(32.26, 2);
    expect(item.totalValue).toBeCloseTo(1613, 2);
    expect(item.needsReview).toBe(true);
    expect(item.reviewNotes?.join(" ")).toMatch(/descrição divergente/i);
    // A conta é matematicamente coerente mesmo sem identidade resolvida.
    // A pendência de descrição/associação continua obrigatória na conferência.
    const itemValidation = validateDanfeFields(parsed).find((field) => field.campo === "items");
    expect(itemValidation?.ok).toBe(true);
    expect(item.rawLine).toContain("Coca Ar VAGUO So0GR");
    expect(item.rawLine).toContain("Cosan Ar VAGUO So0GR");
    // A duplicata não soma o valor do café duas vezes.
    expect(parsed.items.reduce((sum, candidate) => sum + candidate.totalValue, 0)).toBeCloseTo(1613, 2);
  });

  it("não une descrições realmente diferentes só porque os valores coincidem", () => {
    const pagina = [
      "1 2769 CAFE TRADICIONAL 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
      "2 2770 CAFE EXTRA FORTE 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
    ].join("\n");
    const regiao = [
      "1 2769 CAFE TRADICIONAI 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
      "2 2770 CAFE EXTRA F0RTE 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
    ].join("\n");

    const parsed = parseComFontes(pagina, [regiao]);
    expect(parsed.items).toHaveLength(2);
  });

  it("não declara conciliação quando só o total geral da NF foi reconhecido", () => {
    const parsed = parseDanfeText([
      "VALOR TOTAL DA NOTA",
      "1.972,46",
      LINHA_REAL_OCR,
      LINHA_CHA_MATE,
      LINHA_ADOCANTE,
      LINHA_ACUCAR,
    ].join("\n"));

    expect(parsed.totalValue).toBeCloseTo(1972.46, 2);
    expect(parsed.productsTotal).toBeUndefined();
    expect(reconcileDanfeItems(parsed).ok).toBe(false);
  });

  it("mantém duas linhas diferentes mesmo quando todos os valores e códigos coincidem", () => {
    const pagina = [
      "1 2769 CAFE TRADICIONAL 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
      "2 2769 CAFE TRADICIONAL 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
    ].join("\n");
    const regiao = [
      "1 2769 CAFE TRADICIONAL 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
      "2 2769 CAFE TRADICIONAL 500GR 09012100 020 5.102 PCT 50,000000 32,260000 1.613,00",
    ].join("\n");

    const parsed = parseComFontes(pagina, [regiao]);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items.map((item) => item.index)).toEqual([1, 2]);
  });

  it("reprova a validação dos itens quando qualquer linha tem divergência matemática", () => {
    const parsed = {
      ok: true,
      items: [
        {
          code: "",
          description: "",
          quantity: 50,
          unit: "POT",
          unitValue: 32.26,
          totalValue: 1600,
        },
      ],
    };
    const itemValidation = validateDanfeFields(parsed).find((field) => field.campo === "items");
    expect(itemValidation?.ok).toBe(false);
    expect(itemValidation?.note).toMatch(/1 item\(ns\).*sem coerência matemática/i);
  });

  it("extrai total dos produtos separadamente do total geral da NF e concilia com as linhas", () => {
    const documento = [
      "VALOR TOTAL DOS PRODUTOS",
      "1.972,46",
      "VALOR TOTAL DA NOTA",
      "2.000,00",
      LINHA_REAL_OCR,
      LINHA_CHA_MATE,
      LINHA_ADOCANTE,
      LINHA_ACUCAR,
    ].join("\n");

    const parsed = parseDanfeText(documento);
    expect(parsed.productsTotal).toBeCloseTo(1972.46, 2);
    expect(parsed.totalValue).toBeCloseTo(2000, 2);
    expect(reconcileDanfeItems(parsed).ok).toBe(true);
  });
});
