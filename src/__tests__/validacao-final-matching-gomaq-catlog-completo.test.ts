import { describe, expect, it } from "vitest";
import { matchNfeProduct } from "@/lib/nfe";

function productsFromJsonl() {
  const lines = require("fs").readFileSync(
    require("path").resolve("backups/carga-inicial/products/documents.jsonl"),
    "utf8",
  ).split("\n").filter(Boolean);
  return lines.map((line: string) => {
    const p = JSON.parse(line);
    return {
      _id: p._id,
      name: p.name,
      brand: p.brand ?? null,
      model: p.model ?? null,
      specification: p.specification ?? null,
      internalCode: p.internalCode ?? null,
      ean: p.ean ?? null,
    };
  });
}

// Itens reais da NF-e Gomaq 372043 — identicos aos do fixture XML e da constante do teste de ciclo de vida.
const ITENS_372043 = [
  { lineNumber: 1, code: "0110000735", description: "CART. TONER PRETO 28K CX-735 (81C8XK0)", unit: "UN", quantity: 1, ncm: "84439959" },
  { lineNumber: 2, code: "0110001735", description: "CART. TONER AMARELO 16.2K CX-735 (81C8XY0)", unit: "UN", quantity: 1, ncm: "84439959" },
  { lineNumber: 3, code: "0110002735", description: "CART. TONER CIANO 16.2K CX-735 (81C8XC0)", unit: "UN", quantity: 1, ncm: "84439959" },
  { lineNumber: 4, code: "0110053004", description: "KIT RIBBON COLOR YMCKT P/SIGMA (525100-004)", unit: "UN", quantity: 1, ncm: "84439959" },
  { lineNumber: 5, code: "0131091359", description: "CART. TONER XEROX (006R01759) ALTALINK C8145 C8155 C8170/C8270 CIANOIMP", unit: "UN", quantity: 1, ncm: "84439959" },
  { lineNumber: 6, code: "1110000080", description: "CARTÃO PVC CR80 86x54x0,76mm BRANCO", unit: "PC", quantity: 400, ncm: "84439959" },
  { lineNumber: 7, code: "1110038040", description: "BOBINA TERMICA BRANCA 80x40 CAIXA C 30 UNID", unit: "UNI", quantity: 90, ncm: "84439959" },
  { lineNumber: 8, code: "4000003491", description: "CART. TONER PRETO P/MFC-L6902DW 20K (TN-34925BR)", unit: "UN", quantity: 40, ncm: "84439959" },
];

function gomaqItem(overrides: any) {
  return { lineNumber: 1, code: "0110000735", description: "CART. TONER PRETO 28K CX-735 (81C8XK0)", unit: "UN", quantity: 1, ncm: "84439959", ...overrides };
}

describe("VALIDAÇÃO FINAL — matching Gomaq 372043 × catálogo completo (53 produtos)", () => {
  const CATALOGO_COMPLETO = productsFromJsonl();

  it("catálogo completo tem 53 produtos, 0 com EAN, 0 com internalCode, 0 com model", () => {
    expect(CATALOGO_COMPLETO).toHaveLength(53);
    expect(CATALOGO_COMPLETO.filter((p: any) => p.ean)).toHaveLength(0);
    expect(CATALOGO_COMPLETO.filter((p: any) => p.internalCode)).toHaveLength(0);
    expect(CATALOGO_COMPLETO.filter((p: any) => p.model)).toHaveLength(0);
  });

  it("itens 1..8 da Gomaq 372043 são avaliados contra o catálogo completo", () => {
    const resultados = ITENS_372043.map((item: any) =>
      matchNfeProduct(item as any, CATALOGO_COMPLETO, { supplierId: "sup_gomaq", aliases: [] }),
    );

    expect(resultados).toHaveLength(8);

    // Helpers de relatório
    const statusCount = (s: string) => resultados.filter((r: any) => r.status === s).length;

    console.log("=== RELAÇÃO DOS 8 ITENS × CATÁLOGO COMPLETO ===");
    for (let i = 0; i < 8; i++) {
      const item = ITENS_372043[i];
      const r = resultados[i];
      console.log(`ITEM ${item.lineNumber} | código=${item.code} | NCM=${item.ncm}`);
      console.log(`  descrição NF-e: ${item.description}`);
      console.log(`  status=${r.status} | score=${r.score} | source=${r.source}`);
      console.log(`  productId=${r.productId ?? "—"} | reason=${r.reason}`);
      if (r.productId) {
        const p = CATALOGO_COMPLETO.find((x: any) => x._id === r.productId);
        console.log(`  produto cadastrado: ${p ? p.name : "—"} | brand=${p ? p.brand : "—"} | _id=${p ? p._id : "—"}`);
      }
      console.log("");
    }

    console.log("=== RESUMO ===");
    console.log(`  found=${statusCount("found")}  possible=${statusCount("possible")}  not_found=${statusCount("not_found")}`);

    // COMPORTAMENTO REAL COM O CATÁLOGO COMPLETO (53 produtos):
    // found=3, possible=1, not_found=4.
    // Diferente do cenário de 4 produtos usado no teste de ciclo de vida (onde AltoLink sai found),
    // aqui o item 5 (AltaLink Ciano) sai "possible" porque há dois toners AltaLink com a mesma
    // pontuação (Preto e Ciano) no catálogo completo — o algoritmo não escolhe automaticamente e
    // pede confirmação.
    expect(statusCount("found")).toBe(3);
    expect(statusCount("possible")).toBe(1);
    expect(statusCount("not_found")).toBe(4);

    const encontrados = resultados.filter((r: any) => r.status === "found").map((r: any) => r.productId);

    const cx735AmareloId = CATALOGO_COMPLETO.find((p: any) => p.name === "Toner CX735 — Amarelo")._id;
    const pvcId = CATALOGO_COMPLETO.find((p: any) => p.name === "Cartão PVC para crachá")._id;
    const pecaTermicaId = CATALOGO_COMPLETO.find((p: any) => p.name === "Papel para impressora térmica")._id;

    // Os 3 encontrados com o catálogo completo são: Amarelo CX735, Cartão PVC, Papel térmico.
    expect(encontrados).toEqual([cx735AmareloId, pvcId, pecaTermicaId]);

    // Item 5 (AltaLink Ciano) é o "possible" — conflito com Toner AltaLink — Preto.
    const [item5] = resultados;
    const it5 = resultados[4];
    const altaLinkPossible = CATALOGO_COMPLETO.find((p: any) => p.name === "Toner AltaLink — Preto")._id;
    expect(it5.status).toBe("possible");
    expect(it5.productId).toBe(altaLinkPossible);
    expect(it5.source).toBe("approximate");
    expect(it5.reason).toMatch(/Mais de um produto/i);
  });

  it("os 4 não encontrados não são consequência de produto existir com nome próximo sem ser compatível", () => {
    const CATALOGO_COMPLETO = productsFromJsonl();

    const it1 = gomaqItem({ code: "0110000735", description: "CART. TONER PRETO 28K CX-735 (81C8XK0)" });
    const it3 = gomaqItem({ code: "0110002735", description: "CART. TONER CIANO 16.2K CX-735 (81C8XC0)" });
    const it4 = gomaqItem({ code: "0110053004", description: "KIT RIBBON COLOR YMCKT P/SIGMA (525100-004)" });
    const it8 = gomaqItem({ code: "4000003491", description: "CART. TONER PRETO P/MFC-L6902DW 20K (TN-34925BR)" });

    expect(matchNfeProduct(it1, CATALOGO_COMPLETO, { supplierId: "sup_gomaq", aliases: [] }).status).toBe("not_found");
    expect(matchNfeProduct(it3, CATALOGO_COMPLETO, { supplierId: "sup_gomaq", aliases: [] }).status).toBe("not_found");
    expect(matchNfeProduct(it4, CATALOGO_COMPLETO, { supplierId: "sup_gomaq", aliases: [] }).status).toBe("not_found");
    expect(matchNfeProduct(it8, CATALOGO_COMPLETO, { supplierId: "sup_gomaq", aliases: [] }).status).toBe("not_found");
  });
});
