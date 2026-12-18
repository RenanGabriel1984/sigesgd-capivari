/**
 * Regressão real da DANFE GDAI NF-e 15.941 (diagnóstico danfe-mxrjoz12-nxxtxc).
 *
 * Fixture de regressão RECONSTRUÍDA a partir dos fragmentos reais
 * disponibilizados no diagnóstico. Não é o OCR integral nem uma reprodução
 * byte a byte do resultado do Tesseract. As duas fontes ficam separadas
 * (página e regiões) para exercitar `mergeDanfeSources` como no diálogo.
 *
 * Nenhum banco, estoque, lote ou movimento é criado: são funções puras.
 */
import { describe, expect, it } from "vitest";
import { danfeFieldSummary, isDanfeOrientationBetter, mergeDanfeSources, parseDanfeText, reconcileDanfeItems, scoreDanfeParseQuality } from "@/lib/danfe-ocr";

const SERIALS_5483: string[] = [];
for (let i = 0; i < 15; i++) {
  SERIALS_5483.push(String(1051265483086 + i));
}

/** Fragmentos atribuídos à página inteira; fixture reconstruída, não OCR integral. */
const PAGE_OCR_GDAI_15941 = [
  "DANFE N Fe00115941 NOTA FISCAL ELETRONICA SAO PAULO 1",
  "CHAVE DE ACESSO",
  "3526 1132 0846 1600 0184 5500 1000 0159 4114 8520 8061",
  "INSCRICAO ESTADUAL CNPJ / CPF",
  "32084616000184",
  "GDAI INDUSTRIA & COM. ELETRONICOS EIRELI.",
  "DESTINATARIO / REMETENTE",
  "NOME / RAZAO SOCIAL CNPJ / CPF DATA EMISSAO",
  "999 - MUNICIPIO DE CAPIVARI 44.723.674/0001-90 18/11/202",
  "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
  "NOME / RAZAO SOCIAL FRETE POR CONTA CNPJ / CPF",
  "ALFA TRANSPORTES EIRELI. 0 - EMITENTE 19.559.985/0001-18",
  "DADOS DOS PRODUTOS / SERVICOS",
  "5483 UDP AMD R5 16GB 500GB 84715010 5102 [UN | 15 2.634,98 39.524,70",
  `SERIE(s): ${SERIALS_5483.slice(0, 5).join(" - ")} -`,
  `${SERIALS_5483.slice(5, 10).join(" - ")} -`,
  `${SERIALS_5483.slice(10, 15).join(" - ")}`,
  "476 MOUSE USB 1200DPI 84716053 5102 UN 15 0,01 0,15",
  "5649 TECLADO USB 84716052 5102 UN 15 0,01 0,15",
  "VALOR TOTAL DOS PRODUTOS: 39.525,00",
  "VALOR TOTAL DA NOTA: 39.525,00",
  "INFORMACOES COMPLEMENTARES",
  "PROCESSO ADMINISTRATIVO Nº 439/2026 - NUMERO AF: 2470/2026 - EMPENHO 8501/2026",
  "VALOR APROXIMADO DOS TRIBUTOS: R$ 8.616,45",
].join("\n");

/**
 * Fragmentos atribuídos às regiões; não representam o OCR integral original.
 * O recorte de produtos traz a grafia divergente da descrição do 5483
 * ("CPU AMD R5/16GB/500GB/W11" × "UDP AMD R5 16GB 500GB" da página) e o
 * "[UN" sem barra; o recorte do destinatário/transportador repete os dados
 * das partes.
 */
const REGION_OCR_GDAI_15941 = [
  // cabecalho
  "DANFE N Fe00115941 NOTA FISCAL ELETRONICA SAO PAULO 1",
  // chave
  "CHAVE DE ACESSO\n3526 1132 0846 1600 0184 5500 1000 0159 4114 8520 8061",
  // emitente
  "INSCRICAO ESTADUAL CNPJ / CPF\n32084616000184\nGDAI INDUSTRIA & COM. ELETRONICOS EIRELI.",
  // destinatario
  [
    "DESTINATARIO / REMETENTE",
    "NOME / RAZAO SOCIAL CNPJ / CPF DATA EMISSAO",
    "999 - MUNICIPIO DE CAPIVARI 44.723.674/0001-90 18/11/202",
    "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
    "ALFA TRANSPORTES EIRELI. 0 - EMITENTE 19.559.985/0001-18",
  ].join("\n"),
  // produtos
  [
    "DADOS DOS PRODUTOS / SERVICOS",
    "5483 CPU AMD R5/16GB/500GB/W11 84715010 5102 [UN 15 2.634,98 39.524,70",
    "476 MOUSE USB 1200DPI 84716053 5102 UN 15 0,01 0,15",
    "5649 TECLADO USB 84716052 5102 UN 15 0,01 0,15",
  ].join("\n"),
  // totais
  "VALOR TOTAL DOS PRODUTOS: 39.525,00\nVALOR TOTAL DA NOTA: 39.525,00",
  // dadosAdicionais
  "PROCESSO ADMINISTRATIVO Nº 439/2026 - NUMERO AF: 2470/2026 - EMPENHO 8501/2026\nVALOR APROXIMADO DOS TRIBUTOS: R$ 8.616,45",
];

/** Fixture reconstruída da segunda DANFE GDAI; não é OCR byte a byte. */
const PAGE_OCR_GDAI_15940 = [
  "DANFE NF-e 15940 SERIE 1",
  "CHAVE DE ACESSO",
  "3526 1132 0846 1600 0184 5500 1000 0159 4012 2649 3811",
  "INSCRICAO ESTADUAL CNPJ / CPF",
  "32084616000184",
  "GDAI INDUSTRIA & COM. ELETRONICOS EIRELI.",
  "DESTINATARIO / REMETENTE",
  "NOME / RAZAO SOCIAL CNPJ / CPF DATA EMISSAO",
  "999 - MUNICIPIO DE CAPIVARI 44.723.674/0001-90 18/11/202",
  "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
  "ALFA TRANSPORTES EIRELI. 0 - REMETENTE 19.559.985/0001-18",
  "DADOS DOS PRODUTOS / SERVICOS",
  "5483 UDP AMD R5 16GB 500GB 84715010 5102 [UN | 25 2.634,98 65.874,50",
  "476 MOUSE USB 1200DPI 84716053 200 5102 UN 25 0,01 0,25",
  "5649 TECLADO USB 84716052 000 5102 UN 25 0,01 0,25",
  "VALOR TOTAL DOS PRODUTOS: 65.875,00",
  "VALOR TOTAL DA NOTA: 65.875,00",
  "INFORMACOES COMPLEMENTARES",
  "PROCESSO ADMINISTRATIVO Nº 439/2026 - NUMERO AF: 2470/2026 - EMPENHO 8501/2026",
].join("\n");

function parseComFontes(page: string, regions: string[] = REGION_OCR_GDAI_15941) {
  const sourced = mergeDanfeSources(page, regions);
  return parseDanfeText(sourced.merged, {
    lineSources: sourced.lines.map((line) => line.source),
  });
}

describe("seleção de orientação DANFE", () => {
  it("prioriza mais campos fiscais validados quando a pontuação ponderada diverge", () => {
    // Reproduz o conflito visto em Production: uma orientação reconheceu
    // 7 campos (pontuação 62) e outra 6 campos (pontuação 67) porque esta
    // última capturou um item coerente. A página mais completa deve vencer.
    const orientation180 = {
      ok: true,
      items: [],
      nfeNumber: "15941",
      series: "001",
      accessKey: "35261132084616000184550010000159411485208061",
      emitterCnpj: "32.084.616/0001-84",
      emitterName: "GDAI INDUSTRIA E COMERCIO ELETRONICOS EIRELI",
      receiverCnpj: "44.723.674/0001-90",
      receiverName: "MUNICIPIO DE CAPIVARI",
      afNumber: "2470/2026",
      empenhoNumber: "8501/2026",
    };
    const orientation270 = {
      ok: true,
      items: [{
        code: "5483",
        description: "CPU AMD R5 16GB 500GB",
        quantity: 15,
        unit: "UN",
        unitValue: 2634.98,
        totalValue: 39524.7,
      }],
      nfeNumber: "15941",
      series: "001",
      accessKey: "35261132084616000184550010000159411485208061",
      emitterCnpj: "32.084.616/0001-84",
      emitterName: "GDAI INDUSTRIA E COMERCIO ELETRONICOS EIRELI",
      afNumber: "2470/2026",
      empenhoNumber: "8501/2026",
    };

    expect(danfeFieldSummary(orientation180).found).toBe(7);
    expect(danfeFieldSummary(orientation270).found).toBe(6);
    expect(scoreDanfeParseQuality(orientation180)).toBe(62);
    expect(scoreDanfeParseQuality(orientation270)).toBe(67);
    expect(isDanfeOrientationBetter(orientation180, orientation270)).toBe(true);
    expect(isDanfeOrientationBetter(orientation270, orientation180)).toBe(false);
  });
});

describe("GDAI 15.941 — regressão do OCR real do diagnóstico", () => {
  it("1. identifica emitente, destinatário e transportadora com CNPJs separados", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);

    expect(parsed.emitterCnpj).toBe("32.084.616/0001-84");
    expect(parsed.emitterName).toBe("GDAI INDUSTRIA & COM. ELETRONICOS EIRELI.");
    expect(parsed.receiverName).toBe("MUNICIPIO DE CAPIVARI");
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.transporterCnpj).toBe("19.559.985/0001-18");
    expect(parsed.receiverCnpj).not.toBe(parsed.transporterCnpj);
    expect(parsed.receiverCnpj).not.toBe(parsed.emitterCnpj);
  });

  it("1d. reconhece transportadora por evidência forte mesmo após CNPJ do destinatário", () => {
    const lines = [
      "DESTINATARIO / REMETENTE",
      "MUNICIPIO DE CAPIVARI 44.723.674/0001-90",
      "ALFA TRANSPORTES EIRELI. 0 - EMITENTE 19.559.985/0001-18",
    ];
    const parsed = parseDanfeText(lines.join("\n"));

    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.transporterCnpj).toBe("19.559.985/0001-18");
  });

  it("1b. não transporta a seção destinatário para o CNPJ de outra fonte regional", () => {
    const sourced = mergeDanfeSources(
      [
        "DESTINATARIO / REMETENTE",
        "NOME / RAZAO SOCIAL CNPJ / CPF",
        "MUNICIPIO DE CAPIVARI",
      ].join("\n"),
      ["19.559.985/0001-18"],
    );
    const parsed = parseDanfeText(sourced.merged, {
      lineSources: sourced.lines.map((line) => line.source),
    });

    // O CNPJ da transportadora não herda a seção DESTINATÁRIO da página.
    expect(parsed.receiverCnpj).toBeUndefined();
    expect(parsed.receiverCnpj).not.toBe("19.559.985/0001-18");
  });

  it("1c. destinatário com o mesmo CNPJ da transportadora fica pendente, nunca confirmado", () => {
    const parsed = parseDanfeText(
      [
        "DESTINATARIO / REMETENTE",
        "MUNICIPIO DE CAPIVARI 19.559.985/0001-18",
        "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
        "ALFA TRANSPORTES EIRELI. 19.559.985/0001-18",
      ].join("\n"),
    );

    expect(parsed.transporterCnpj).toBe("19.559.985/0001-18");
    expect(parsed.receiverCnpj).toBeUndefined();
    expect(parsed.receiverPendingName).toBeTruthy();
    expect(parsed.notes?.receiverCnpj ?? "").toMatch(/transportador/i);
  });

  it("2. reconhece [UN como unidade UN sem alterar os valores", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);
    const item = parsed.items.find((candidate) => candidate.code === "5483");

    expect(item?.unit).toBe("UN");
    expect(item?.quantity).toBe(15);
    expect(item?.unitValue).toBeCloseTo(2634.98, 2);
    expect(item?.totalValue).toBeCloseTo(39524.7, 2);
  });

  it("3. mantém o produto 5483 com três itens e descrições divergentes sem apagar o código", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);

    expect(parsed.items).toHaveLength(3);
    const item5483 = parsed.items.find((item) => item.code === "5483");
    expect(item5483).toBeDefined();
    expect(item5483?.ocrDescriptionVariants).toEqual([
      "UDP AMD R5 16GB 500GB",
      "CPU AMD R5 16GB 500GB W11",
    ]);
    expect(item5483?.needsReview).toBe(true);
    expect(item5483?.reviewNotes?.join(" ")).toMatch(/descrição divergente/i);
    expect(item5483?.rawLine).toContain("UDP AMD R5 16GB 500GB");
    expect(item5483?.rawLine).toContain("CPU AMD R5/16GB/500GB/W11");
  });

  it("4. rejeita 2470/2026 EMPENHO 8501/2026 como item de estoque", () => {
    const parsed = parseDanfeText(
      ["2470/2026 EMPENHO 8501/2026", "2470/2026 EMPENHO 8501/2026 8.616,45"].join("\n"),
    );

    expect(parsed.items).toHaveLength(0);
    expect(parsed.items.some((item) => /2470/.test(item.code))).toBe(false);
    const completo = parseComFontes(PAGE_OCR_GDAI_15941);
    expect(completo.items.some((item) => /2470|8501|439/.test(item.code))).toBe(false);
    expect(completo.afNumber).toBe("2470/2026");
    expect(completo.processNumber).toBe("439/2026");
    expect(completo.empenhoNumber).toBe("8501/2026");
  });

  it("5. rejeita o valor tributário R$ 8.616,45 como item ou total", () => {
    const parsed = parseDanfeText(
      [
        "VALOR APROXIMADO DOS TRIBUTOS: R$ 8.616,45",
        "VALOR TOTAL APROXIMADO DOS TRIBUTOS: R$ 8.616,45",
        "BASE DE CÁLCULO DO PIS/COFINS: R$ 8.616,45",
      ].join("\n"),
    );

    expect(parsed.items).toHaveLength(0);
    expect(parsed.totalValue).toBeUndefined();
    expect(parsed.productsTotal).toBeUndefined();
  });

  it("5b. não bloqueia códigos AF-150 nem descrições com siglas fiscais isoladas", () => {
    const parsed = parseDanfeText(
      [
        "DADOS DOS PRODUTOS / SERVICOS",
        "AF-150 CABO USB COM PROTECAO ICMS IPI 85444200 5102 UN 1 10,00 10,00",
      ].join("\n"),
    );

    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].code).toBe("AF-150");
    expect(parsed.items[0].description).toContain("CABO USB");
  });

  it("5c. continua rejeitando autorização de fornecimento em contexto administrativo", () => {
    const parsed = parseDanfeText(
      "AUTORIZACAO DE FORNECIMENTO AF-150 10,00",
    );
    expect(parsed.items).toHaveLength(0);
  });

  it("5d. parser recupera o mouse quando a linha OCR é alinhada pelas colunas reais", () => {
    // A leitura do recorte compacto fornece as palavras e suas caixas X; o
    // alinhamento por coluna reconstrói a linha sem confundir a borda com um
    // dígito inicial (1476) nem deslocar unidade, quantidade ou valores.
    const rowOcr = "476 MOUSE USB 1200DPI 84716053 200 5102 UN 15 0,01 0,15";
    const parsed = parseDanfeText(
      ["DADOS DOS PRODUTOS / SERVICOS", rowOcr].join("\n"),
    );
    const mouse = parsed.items.find((item) => item.code === "476");

    expect(mouse).toBeDefined();
    expect(mouse?.description).toContain("MOUSE USB");
    expect(mouse?.unit).toBe("UN");
    expect(mouse?.quantity).toBe(15);
    expect(mouse?.unitValue).toBeCloseTo(0.01, 2);
    expect(mouse?.totalValue).toBeCloseTo(0.15, 2);
  });

  it("6. identifica os três produtos; item sem valores legíveis fica pendente com código/descrição", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);
    const byCode = new Map(parsed.items.map((item) => [item.code, item]));

    expect(parsed.items.map((item) => item.code).sort()).toEqual(["476", "5483", "5649"]);

    const mouse = byCode.get("476");
    expect(mouse?.description).toContain("MOUSE USB 1200DPI");
    expect(mouse?.quantity).toBe(15);
    expect(mouse?.unit).toBe("UN");
    expect(mouse?.unitValue).toBeCloseTo(0.01, 2);
    expect(mouse?.totalValue).toBeCloseTo(0.15, 2);

    const teclado = byCode.get("5649");
    expect(teclado?.description).toBe("TECLADO USB");
    expect(teclado?.quantity).toBe(15);
    expect(teclado?.unit).toBe("UN");
    expect(teclado?.unitValue).toBeCloseTo(0.01, 2);
    expect(teclado?.totalValue).toBeCloseTo(0.15, 2);

    // Sem quantidade/unidade/valores legíveis: preserva código e descrição,
    // deixa os demais campos pendentes (zero/vazio) — nunca inventa valores.
    const parcial = parseDanfeText(
      ["DADOS DOS PRODUTOS / SERVICOS", "476 MOUSE USB 1200DPI 84716053"].join("\n"),
    );
    expect(parcial.items).toHaveLength(1);
    const pendente = parcial.items[0];
    expect(pendente.code).toBe("476");
    expect(pendente.description).toBe("MOUSE USB 1200DPI");
    expect(pendente.quantity).toBe(0);
    expect(pendente.unit).toBe("");
    expect(pendente.unitValue).toBe(0);
    expect(pendente.totalValue).toBe(0);
    expect(pendente.ocrPending).toBe(true);
    expect(pendente.needsReview).toBe(true);
  });

  it("7. preserva exatamente os 15 números de série do produto 5483", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);
    const item5483 = parsed.items.find((item) => item.code === "5483");

    expect(item5483?.serialNumbers).toBeDefined();
    expect(item5483?.serialNumbers).toHaveLength(15);
    expect(new Set(item5483?.serialNumbers ?? []).size).toBe(15);
    expect(item5483?.serialNumbers).toEqual(SERIALS_5483);
    expect(item5483?.serialNumbersSource).toBe("danfe_ocr");
    for (const item of parsed.items.filter((candidate) => candidate.code !== "5483")) {
      expect(item.serialNumbers ?? []).toHaveLength(0);
    }
  });

  it("8. soma dos itens fecha em R$ 39.525,00 e concilia com o subtotal dos produtos", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);
    const soma = parsed.items.reduce((total, item) => total + item.totalValue, 0);

    expect(soma).toBeCloseTo(39525.0, 2);
    expect(parsed.productsTotal).toBeCloseTo(39525.0, 2);
    const conciliacao = reconcileDanfeItems(parsed);
    expect(conciliacao.itemsTotal).toBeCloseTo(39525.0, 2);
    expect(conciliacao.productsTotal).toBeCloseTo(39525.0, 2);
    expect(conciliacao.difference).toBeCloseTo(0, 2);
    expect(conciliacao.ok).toBe(true);
  });

  it("9. sem total fiscal legível não promove a soma dos itens a total oficial da NF", () => {
    const semTotais = PAGE_OCR_GDAI_15941.split("\n")
      .filter((line) => !/VALOR TOTAL DOS PRODUTOS|VALOR TOTAL DA NOTA/.test(line))
      .join("\n");
    const parsed = parseComFontes(semTotais, []);

    expect(parsed.items.reduce((total, item) => total + item.totalValue, 0)).toBeCloseTo(
      39525.0,
      2,
    );
    expect(parsed.totalValue).toBeUndefined();
    expect(parsed.productsTotal).toBeUndefined();
    expect(parsed.totalValue).not.toBeCloseTo(8616.45, 2);
  });

  it("10. recupera 18/11 junto ao rótulo Data de Emissão e completa somente o ano pela chave", () => {
    const parsed = parseComFontes(PAGE_OCR_GDAI_15941);

    expect(parsed.emissionDate).toBe("2026-11-18");
    expect(parsed.notes?.emissionDate ?? "").toMatch(/ano completado pela chave/i);
    expect(parsed.accessKey).toBe("35261132084616000184550010000159411485208061");
    expect(parsed.items.find((item) => item.code === "5483")?.serialNumbersSource).toBe("danfe_ocr");
  });

  it("11. recupera a linha compacta do mouse quando o OCR insere um glifo entre unitário e total", () => {
    const raw = "476 MOUSE USB 1200DPIL* 84716053 . 200 5102 , UN 15 0,01 5 “0,15 015 AROS";
    const parsed = parseDanfeText(["DADOS DOS PRODUTOS / SERVICOS", raw].join("\n"));
    const mouse = parsed.items.find((item) => item.code === "476");

    expect(mouse).toBeDefined();
    expect(mouse?.unit).toBe("UN");
    expect(mouse?.quantity).toBe(15);
    expect(mouse?.unitValue).toBeCloseTo(0.01, 2);
    expect(mouse?.totalValue).toBeCloseTo(0.15, 2);
  });

  it("12. diferencia as quantidades do mesmo produto nas duas notas GDAI", () => {
    const nota15941 = parseComFontes(PAGE_OCR_GDAI_15941, []);
    const nota15940 = parseDanfeText(PAGE_OCR_GDAI_15940);
    const byCode15941 = new Map(nota15941.items.map((item) => [item.code, item]));
    const byCode15940 = new Map(nota15940.items.map((item) => [item.code, item]));

    expect(nota15941.nfeNumber).toBe("15941");
    expect(nota15940.nfeNumber).toBe("15940");
    for (const code of ["5483", "476", "5649"]) {
      expect(byCode15941.get(code)?.quantity).toBe(15);
      expect(byCode15940.get(code)?.quantity).toBe(25);
    }
    expect(byCode15941.get("5483")?.totalValue).toBeCloseTo(39524.7, 2);
    expect(byCode15940.get("5483")?.totalValue).toBeCloseTo(65874.5, 2);
    expect(nota15941.productsTotal).toBeCloseTo(39525, 2);
    expect(nota15940.productsTotal).toBeCloseTo(65875, 2);
    expect(nota15941.totalValue).toBeCloseTo(39525, 2);
    expect(nota15940.totalValue).toBeCloseTo(65875, 2);
  });

  it("13. nunca atribui o CNPJ da Alfa Transportes ao Município de Capivari", () => {
    const parsed = parseDanfeText([
      "DESTINATARIO / REMETENTE",
      "NOME / RAZAO SOCIAL CNPJ / CPF DATA EMISSAO",
      "999 - MUNICIPIO DE CAPIVARI 44723674000190 18/11/202",
      "ALFA TRANSPORTES EIRELI. 0 - REMETENTE 19.559.985/0001-18",
    ].join("\n"));

    expect(parsed.receiverName).toMatch(/MUNICIPIO DE CAPIVARI/i);
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.transporterCnpj).toBe("19.559.985/0001-18");
    expect(parsed.receiverCnpj).not.toBe(parsed.transporterCnpj);
  });
});

describe("parsePendingItemTokens — total lido/divergente/ausente", () => {
  it("A. total efetivamente lido e coerente é preservado", () => {
    const parsed = parseDanfeText(
      ["DADOS DOS PRODUTOS / SERVICOS", "476 MOUSE USB 1200DPI 84716053 15 0,01 0,15"].join("\n"),
    );
    const item = parsed.items.find((candidate) => candidate.code === "476");
    expect(item).toBeDefined();
    expect(item?.totalValue).toBeCloseTo(0.15, 2);
    expect(item?.quantity).toBe(15);
    expect(item?.unitValue).toBeCloseTo(0.01, 2);
  });

  it("B. total lido divergente não é substituído por valor calculado", () => {
    const parsed = parseDanfeText(
      ["DADOS DOS PRODUTOS / SERVICOS", "476 MOUSE USB 1200DPI 84716053 15 0,01 0,99"].join("\n"),
    );
    const item = parsed.items.find((candidate) => candidate.code === "476");
    expect(item).toBeDefined();
    // Total lido (0,99) preservado, não sobrescrito pelo calculado (0,15).
    expect(item?.totalValue).toBeCloseTo(0.99, 2);
    expect(item?.totalValue).not.toBeCloseTo(0.15, 2);
    expect(item?.reviewNotes?.join(" ")).toMatch(/não confere/i);
  });

  it("C. total ausente é reconstruído a partir de leitura alternativa e marcado para revisão", () => {
    const page = "DADOS DOS PRODUTOS / SERVICOS\n5649 TECLADO USB 84716052";
    const region = "DADOS DOS PRODUTOS / SERVICOS\n5649 TECLADO USB 84716052 5102 UN 15 0,01 0,15";
    const sourced = mergeDanfeSources(page, [region]);
    const parsed = parseDanfeText(sourced.merged, {
      lineSources: sourced.lines.map((line) => line.source),
    });
    const item = parsed.items.find((candidate) => candidate.code === "5649");
    expect(item).toBeDefined();
    expect(item?.totalValue).toBeCloseTo(0.15, 2);
    expect(item?.quantity).toBe(15);
    expect(item?.unit).toBe("UN");
    expect(item?.unitValue).toBeCloseTo(0.01, 2);
    expect(item?.needsReview).toBe(true);
    expect(item?.reviewNotes?.join(" ")).toMatch(/reconstru/i);
  });
});

/**
 * LEITURAS REAIS do produto 5649 no diagnóstico `danfe-mxrwuxnb-nbry51`,
 * ambas dentro da MESMA região `produtos` (`regionOcr[4]`): a primeira veio da
 * leitura principal por colunas e a segunda da leitura suplementar por faixa.
 */
const LEITURA_5649_PRINCIPAL =
  "5649 TECLADO USB * g4716052 jooo |[sio2 Jun 15 0.01 015 09,15 0,03 0,00f 18,00";
const LEITURA_5649_SUPLEMENTAR =
  "5649 | TECLADO USB * | 84716052 | 000 | s102 | UN | ' oo | \" “ 6374 ça] sã A";

function parseComRegiaoProdutos(lines: Array<{ text: string; origin: string }>) {
  // Índice 4 = `produtos` em DANFE_REGIONS; as demais regiões ficam vazias.
  const regionReading = {
    text: ["DADOS DOS PRODUTOS / SERVICOS", ...lines.map((line) => line.text)].join("\n"),
    lineOrigins: ["principal", ...lines.map((line) => line.origin)],
  };
  const sourced = mergeDanfeSources("", ["", "", "", "", regionReading]);
  const parsed = parseDanfeText(sourced.merged, {
    lineSources: sourced.lines.map((line) => line.source),
  });
  return { sourced, parsed };
}

describe("mesma região de produtos — leituras principal × suplementar", () => {
  it("14. combina as duas leituras reais do 5649 na MESMA origem regiao:4", () => {
    const { sourced, parsed } = parseComRegiaoProdutos([
      { text: LEITURA_5649_PRINCIPAL, origin: "principal" },
      { text: LEITURA_5649_SUPLEMENTAR, origin: "suplementar:0" },
    ]);

    // As duas linhas pertencem à mesma região `regiao:4`, em passagens distintas.
    const lines5649 = sourced.lines.filter((line) => /^5649\b/.test(line.text));
    expect(lines5649).toHaveLength(2);
    expect(lines5649.map((line) => line.source)).toEqual([
      "regiao:4#principal",
      "regiao:4#suplementar:0",
    ]);

    const items5649 = parsed.items.filter((item) => item.code === "5649");
    expect(items5649).toHaveLength(1);
    const item = items5649[0];
    expect(item.quantity).toBe(15);
    expect(item.unit).toBe("UN");
    expect(item.unitValue).toBeCloseTo(0.01, 2);
    // Evidência OCR do total: token "015" (0,15 sem vírgula) coerente com 15 × 0,01.
    expect(item.totalValue).toBeCloseTo(0.15, 2);
    expect(item.needsReview).toBe(true);
    expect(item.reviewNotes?.join(" ")).toMatch(/reconstru/i);
    // Preserva as duas leituras originais.
    expect(item.rawLine).toContain(LEITURA_5649_PRINCIPAL);
    expect(item.rawLine).toContain(LEITURA_5649_SUPLEMENTAR);
  });

  it("15. não colapsa duas linhas legítimas repetidas do mesmo produto", () => {
    const linha = "476 MOUSE USB 1200DPI 84716053 5102 UN 15 0,01 0,15";
    const { parsed } = parseComRegiaoProdutos([
      { text: linha, origin: "principal" },
      { text: linha, origin: "principal" },
      { text: linha, origin: "suplementar:0" },
      { text: linha, origin: "suplementar:1" },
    ]);

    // Mesmo texto em passagens suplementares distintas permanece preservado
    // até o pareamento 1:1 com as duas linhas legítimas da leitura principal.
    const items476 = parsed.items.filter((item) => item.code === "476");
    expect(items476).toHaveLength(2);
    for (const item of items476) {
      expect(item.quantity).toBe(15);
      expect(item.unit).toBe("UN");
      expect(item.unitValue).toBeCloseTo(0.01, 2);
      expect(item.totalValue).toBeCloseTo(0.15, 2);
    }
  });

  it("16. ambiguidade (contagens diferentes) não funde leituras e preserva a pendência", () => {
    const parcial = "476 MOUSE USB 1200DPI 84716053";
    const completa = "476 MOUSE USB 1200DPI 84716053 5102 UN 15 0,01 0,15";
    const { parsed } = parseComRegiaoProdutos([
      { text: parcial, origin: "principal" },
      { text: parcial, origin: "principal" },
      { text: completa, origin: "suplementar:0" },
    ]);

    const items476 = parsed.items.filter((item) => item.code === "476");
    expect(items476).toHaveLength(3);
    const pendentes = items476.filter((item) => item.ocrPending);
    expect(pendentes).toHaveLength(2);
    for (const item of pendentes) {
      expect(item.needsReview).toBe(true);
      expect(item.quantity).toBe(0);
      expect(item.unit).toBe("");
    }
  });
});
