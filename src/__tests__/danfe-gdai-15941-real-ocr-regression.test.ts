/**
 * Regressão com os trechos de OCR efetivamente capturados na importação real
 * da DANFE GDAI NF-e 15.941 (diagnóstico danfe-mxqhvqcm-yg6ls2).
 *
 * O fixture é uma reprodução textual de trechos selecionados do diagnóstico;
 * não é o PDF integral nem resultado de uma execução automatizada do OCR
 * sobre o PDF.
 */
import { describe, expect, it } from "vitest";
import { parseDanfeText } from "@/lib/danfe-ocr";

const SERIALS_5483: string[] = [];
for (let i = 0; i < 15; i++) {
  SERIALS_5483.push(String(1051265483086 + i));
}

const OCR_GDAI_15941 = [
  "DANFE N Fe00115941 NOTA FISCAL ELETRONICA SAO PAULO 1",
  "CHAVE DE ACESSO",
  "3526 1132 0846 1600 0184 5500 1000 0159 4114 8520 8061",
  "INSCRICAO ESTADUAL CNPJ / CPF",
  "32084616000184",
  "GDAI INDUSTRIA & COM. ELETRONICOS EIRELI.",
  "RUA EXEMPLO, 123 - CENTRO",
  "SAO PAULO/SP - CEP: 01000-000",
  "DESTINATARIO / REMETENTE",
  "NOME / RAZAO SOCIAL CNPJ / CPF DATA EMISSAO",
  "999 - MUNICIPIO DE CAPIVARI 44.723.674/0001-90 18/11/202",
  "TRANSPORTADOR / VOLUMES TRANSPORTADOS",
  "NOME / RAZAO SOCIAL FRETE POR CONTA CNPJ / CPF",
  "ALFA TRANSPORTES EIRELI. 0 - EMITENTE 19.559.985/0001-18",
  "DADOS DOS PRODUTOS / SERVICOS",
  "5483 UDP AMD R5 16GB 500GB 84715010 5102 UN 15 2.634,98 39.524,70",
  `SERIE(s): ${SERIALS_5483.slice(0, 5).join(" - ")} -`,
  `${SERIALS_5483.slice(5, 10).join(" - ")} -`,
  `${SERIALS_5483.slice(10, 15).join(" - ")}`,
  "476 MOUSE USB 84716053 5102 UN 15 0,01 0,15",
  "5649 TECLADO USB 84716052 5102 UN 15 0,01 0,15",
  "VALOR TOTAL DOS PRODUTOS: 39.525,00",
  "VALOR TOTAL DA NOTA: 39.525,00",
  "PROTOCOLO DE AUTORIZACAO DE USO: 35261132084616000184550010000159411485208061 18/11/2026 10:00:00",
].join("\n");

/**
 * Cenário SINTÉTICO (não é OCR real): lista fictícia de séries alfanuméricas
 * com ruído de especificação (1200DPI) e NCM (84716053).
 */
const OCR_SINTETICO_ALFANUMERICO = [
  "DANFE N Fe00199001 NOTA FISCAL ELETRONICA SAO PAULO 1",
  "DADOS DOS PRODUTOS / SERVICOS",
  "901 NOBREAK UPS 1200DPI 85044010 5102 UN 3 100,00 300,00",
  "SERIE(s): SNABC1234567 - 84716053 - CNB9876543210 -",
  "A1B2C3D4E5F6",
  "902 MOUSE USB 84716053 5102 UN 1 0,01 0,01",
  "VALOR TOTAL DOS PRODUTOS: 300,01",
  "VALOR TOTAL DA NOTA: 300,01",
].join("\n");

describe("R GDAI 15941 — regressão do OCR real", () => {
  it("cabeçalho: NF-e, série, chave, emitente", () => {
    const parsed = parseDanfeText(OCR_GDAI_15941);
    expect(parsed.nfeNumber).toBe("15941");
    expect(parsed.series).toBe("001");
    expect(parsed.accessKey).toBe("35261132084616000184550010000159411485208061");
    expect(parsed.emitterCnpj).toBe("32.084.616/0001-84");
    expect(parsed.emitterName).toBe("GDAI INDUSTRIA & COM. ELETRONICOS EIRELI.");
  });

  it("destinatário: MUNICIPIO DE CAPIVARI com CNPJ próprio, distinto do transportador", () => {
    const parsed = parseDanfeText(OCR_GDAI_15941);
    expect(parsed.receiverName).toBe("MUNICIPIO DE CAPIVARI");
    expect(parsed.receiverCnpj).toBe("44.723.674/0001-90");
    expect(parsed.transporterCnpj).toBe("19.559.985/0001-18");
    expect(parsed.receiverCnpj).not.toBe(parsed.transporterCnpj);
    expect(parsed.receiverCnpj).not.toBe(parsed.emitterCnpj);
  });

  it("data de emissão parcial não é promovida; protocolo não substitui", () => {
    const parsed = parseDanfeText(OCR_GDAI_15941);
    expect(parsed.emissionDate).toBeUndefined();
    expect(parsed.notes?.emissionDate ?? "").toMatch(/Somente o mês\/ano|pendente/i);
  });

  it("produtos: códigos, unidades, quantidades e valores", () => {
    const parsed = parseDanfeText(OCR_GDAI_15941);
    expect(parsed.items).toHaveLength(3);
    const byCode = new Map(parsed.items.map((item) => [item.code, item]));
    const item5483 = byCode.get("5483");
    const item476 = byCode.get("476");
    const item5649 = byCode.get("5649");
    expect(item5483?.unit).toBe("UN");
    expect(item5483?.quantity).toBe(15);
    expect(item5483?.unitValue).toBeCloseTo(2634.98, 2);
    expect(item5483?.totalValue).toBeCloseTo(39524.7, 2);
    expect(item476?.unit).toBe("UN");
    expect(item476?.quantity).toBe(15);
    expect(item476?.unitValue).toBeCloseTo(0.01, 2);
    expect(item476?.totalValue).toBeCloseTo(0.15, 2);
    expect(item5649?.unit).toBe("UN");
    expect(item5649?.quantity).toBe(15);
    expect(item5649?.unitValue).toBeCloseTo(0.01, 2);
    expect(item5649?.totalValue).toBeCloseTo(0.15, 2);
  });

  it("totais dos produtos e da NF", () => {
    const parsed = parseDanfeText(OCR_GDAI_15941);
    expect(parsed.productsTotal).toBeCloseTo(39525.0, 2);
    expect(parsed.totalValue).toBeCloseTo(39525.0, 2);
  });

  it("item 5483 possui exatamente 15 séries, sem duplicidades nem falsos positivos", () => {
    const parsed = parseDanfeText(OCR_GDAI_15941);
    const item5483 = parsed.items.find((item) => item.code === "5483");
    expect(item5483?.serialNumbers).toBeDefined();
    expect(item5483?.serialNumbers).toHaveLength(15);
    expect(new Set(item5483?.serialNumbers ?? []).size).toBe(15);
    expect(item5483?.serialNumbers).toEqual(SERIALS_5483);
    for (const serial of item5483?.serialNumbers ?? []) {
      expect(serial).not.toBe("1200DPI");
      expect(serial).not.toBe("84716053");
    }
    const otherItems = parsed.items.filter((item) => item.code !== "5483");
    for (const item of otherItems) {
      expect(item.serialNumbers ?? []).toHaveLength(0);
    }
  });

  it("cenário sintético: extrai séries alfanuméricas e ignora 1200DPI e 84716053", () => {
    const parsed = parseDanfeText(OCR_SINTETICO_ALFANUMERICO);
    const item901 = parsed.items.find((item) => item.code === "901");
    const item902 = parsed.items.find((item) => item.code === "902");
    expect(item901?.serialNumbers).toEqual([
      "SNABC1234567",
      "CNB9876543210",
      "A1B2C3D4E5F6",
    ]);
    expect(item901?.serialNumbers).not.toContain("1200DPI");
    expect(item901?.serialNumbers).not.toContain("84716053");
    expect(item902?.serialNumbers ?? []).toHaveLength(0);
  });

  it("cenário sintético: continuação em outra linha preserva todas as séries sem duplicar", () => {
    const parsed = parseDanfeText(OCR_SINTETICO_ALFANUMERICO);
    const serials = parsed.items.find((item) => item.code === "901")?.serialNumbers ?? [];
    expect(serials).toHaveLength(3);
    expect(new Set(serials).size).toBe(3);
    expect(serials[2]).toBe("A1B2C3D4E5F6");
  });

  it("cenário sintético: não divide série com hífen interno", () => {
    const parsed = parseDanfeText(
      [
        "DADOS DOS PRODUTOS / SERVICOS",
        "901 NOBREAK UPS 85044010 5102 UN 1 100,00 100,00",
        "SERIE(s): AB-12345678",
        "902 MOUSE USB 84716053 5102 UN 1 0,01 0,01",
      ].join("\n"),
    );
    const item901 = parsed.items.find((item) => item.code === "901");
    const item902 = parsed.items.find((item) => item.code === "902");
    expect(item901?.serialNumbers).toEqual(["AB-12345678"]);
    expect(item902?.serialNumbers ?? []).toHaveLength(0);
  });

  it("cenário sintético: preserva hífen entre dois segmentos alfanuméricos", () => {
    const parsed = parseDanfeText(
      [
        "DADOS DOS PRODUTOS / SERVICOS",
        "901 NOBREAK UPS 85044010 5102 UN 1 100,00 100,00",
        "SERIE(s): ABC12345-DEF67890",
        "902 MOUSE USB 84716053 5102 UN 1 0,01 0,01",
      ].join("\n"),
    );
    expect(parsed.items.find((item) => item.code === "901")?.serialNumbers).toEqual([
      "ABC12345-DEF67890",
    ]);
  });

  it("cenário sintético: separa séries alfanuméricas por espaço e preserva coladas por hífen numérico", () => {
    const parsed = parseDanfeText(
      [
        "DADOS DOS PRODUTOS / SERVICOS",
        "901 NOBREAK UPS 85044010 5102 UN 2 100,00 200,00",
        "SERIE(s): SNABC1234567 - CNB9876543210",
        "902 SERVIDOR RACK 84715010 5102 UN 3 100,00 300,00",
        "SERIE(s): 1051265483086-1051265483087 - 1051265483088",
      ].join("\n"),
    );
    expect(parsed.items.find((item) => item.code === "901")?.serialNumbers).toEqual([
      "SNABC1234567",
      "CNB9876543210",
    ]);
    expect(parsed.items.find((item) => item.code === "902")?.serialNumbers).toEqual([
      "1051265483086",
      "1051265483087",
      "1051265483088",
    ]);
  });

  it("cenário sintético: preserva séries numéricas legítimas de 8, 11 e 14 dígitos", () => {
    const parsed = parseDanfeText(
      [
        "DADOS DOS PRODUTOS / SERVICOS",
        "901 SERVIDOR RACK 84715010 5102 UN 5 100,00 500,00",
        "SERIE(s): 12345678 - 12345678901 - 12345678901234 - 98765432 - 12345098765",
      ].join("\n"),
    );
    expect(parsed.items.find((item) => item.code === "901")?.serialNumbers).toEqual([
      "12345678",
      "12345678901",
      "12345678901234",
      "98765432",
      "12345098765",
    ]);
  });

  it("cenário sintético: rejeita CPF, CNPJ e NCM reconhecidos no documento", () => {
    const parsed = parseDanfeText(
      [
        "DANFE N Fe00199003 NOTA FISCAL ELETRONICA SAO PAULO 1",
        "INSCRICAO ESTADUAL CNPJ / CPF",
        "32084616000184",
        "EMPRESA TESTE LTDA.",
        "DADOS DOS PRODUTOS / SERVICOS",
        "901 SERVIDOR RACK 84715010 5102 UN 1 100,00 100,00",
        "SERIE(s): 84715010 - 32084616000184 - 52998224725 - 1051265483086",
      ].join("\n"),
    );
    expect(parsed.items.find((item) => item.code === "901")?.serialNumbers).toEqual([
      "1051265483086",
    ]);
  });
});
