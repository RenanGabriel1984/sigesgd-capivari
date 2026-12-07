// @vitest-environment jsdom
/**
 * Interface de conferência: motivos de ambiguidade do matching de NF-e.
 *
 * Estes testes RENDERIZAM o componente real (`NfeReviewTable`) e verificam que
 * o motivo da pendência aparece logo abaixo do status, que nenhum produto
 * fica pré-selecionado quando o identificador é duplicado e que a associação
 * manual limpa o motivo e é registrada como manual.
 *
 * A conferência de fornecedor (Entries.tsx) é verificada por asserções no
 * próprio componente, já que a página depende de queries Convex.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  NfeReviewTable,
  type NfeReviewRow,
} from "@/components/NfeReviewTable";
import { manualProductAssociationPatch } from "@/lib/nfe";

beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as any).ResizeObserver = ResizeObserverStub;
  (window as any).matchMedia =
    (window as any).matchMedia ??
    ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
  Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => {});
});

afterEach(() => cleanup());

const PRODUCT = {
  _id: "product-1",
  name: "Toner para Lexmark CX735 — Amarelo",
  brand: "Lexmark",
  category: { name: "Suprimentos" },
};

function row(overrides: Partial<NfeReviewRow> = {}): NfeReviewRow {
  return {
    item: {
      lineNumber: 1,
      code: "231071",
      description: "CART. TONER AMARELO 16.2K CX-735",
      unit: "UN",
      quantity: 1,
      unitValue: 100,
      totalValue: 100,
    },
    productId: "",
    matchStatus: "possible",
    matchScore: 0,
    matchReason: "GTIN/EAN duplicado no cadastro — selecione o produto correto",
    associationType: "automatic",
    ...overrides,
  };
}

function renderTable(rows: NfeReviewRow[]) {
  const onUpdate = vi.fn<(index: number, patch: any) => void>();
  render(
    <NfeReviewTable items={rows} products={[PRODUCT]} onUpdate={onUpdate} />,
  );
  return { onUpdate };
}

describe("conferência NF-e — motivo de ambiguidade de produto", () => {
  it("exibe o motivo logo abaixo do status do item", () => {
    renderTable([row()]);
    expect(screen.getByText("Confirme a associação")).toBeTruthy();
    expect(
      screen.getByText("GTIN/EAN duplicado no cadastro — selecione o produto correto"),
    ).toBeTruthy();
  });

  it("não deixa produto pré-selecionado quando a referência exata é ambígua", () => {
    renderTable([row()]);
    // Sem produto associado: nenhum selo de categoria nem nome do produto.
    expect(screen.queryByText("Sem categoria")).toBeNull();
    expect(screen.queryByText("Suprimentos")).toBeNull();
    expect(screen.queryByText(PRODUCT.name)).toBeNull();
  });

  it("motivos distintos (alias e código interno) são exibidos como pendência", () => {
    renderTable([
      row({
        item: { ...row().item, lineNumber: 1 },
        matchReason:
          "Aliases do fornecedor apontam para produtos diferentes — selecione o produto correto",
      }),
      row({
        item: { ...row().item, lineNumber: 2 },
        matchReason: "Código interno duplicado no cadastro — selecione o produto correto",
      }),
    ]);
    expect(
      screen.getByText(
        "Aliases do fornecedor apontam para produtos diferentes — selecione o produto correto",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Código interno duplicado no cadastro — selecione o produto correto"),
    ).toBeTruthy();
  });

  it("linha empatada não apresenta produto pré-selecionado", () => {
    const TIE =
      "Mais de um produto com a mesma pontuação — selecione o produto correto manualmente";
    renderTable([
      row({
        matchScore: 96,
        matchReason: TIE,
        associationType: "automatic",
      }),
    ]);
    expect(screen.getByText(TIE)).toBeTruthy();
    expect(screen.getByText("Confirme a associação")).toBeTruthy();
    // Nenhum produto associado: sem selo de categoria e sem "Sem categoria".
    expect(screen.queryByText("Sem categoria")).toBeNull();
    expect(screen.queryByText("Suprimentos")).toBeNull();
  });

  it("operador consegue associar manualmente o produto correto após um empate", () => {
    const TIE =
      "Mais de um produto com a mesma pontuação — selecione o produto correto manualmente";
    const patch = manualProductAssociationPatch(PRODUCT._id);
    expect(patch.matchReason).toBeUndefined();
    expect(patch.associationType).toBe("manual");

    renderTable([row({ ...patch })]);
    expect(screen.queryByText(TIE)).toBeNull();
    expect(screen.getByText("Encontrado")).toBeTruthy();
    expect(screen.getByText("Suprimentos")).toBeTruthy();
    expect(screen.getByText(/manual/)).toBeTruthy();
  });

  it("o seletor de produto aplica o patch manual (limpa a ambiguidade)", () => {
    const TABLE = readFileSync(
      resolve(__dirname, "..", "..", "src", "components", "NfeReviewTable.tsx"),
      "utf8",
    );
    expect(TABLE).toContain("manualProductAssociationPatch(value === \"none\" ? \"\" : value)");
  });

  it("associação manual limpa o motivo da pendência e marca a origem manual", () => {
    const patch = manualProductAssociationPatch(PRODUCT._id);
    expect(patch.matchReason).toBeUndefined();
    expect(patch.associationType).toBe("manual");
    expect(patch.matchStatus).toBe("found");

    // Linha já associada manualmente não volta a exibir o motivo de ambiguidade.
    renderTable([
      row({
        ...patch,
        matchStatus: "found",
        matchScore: 100,
      }),
    ]);
    expect(
      screen.queryByText("GTIN/EAN duplicado no cadastro — selecione o produto correto"),
    ).toBeNull();
    expect(screen.getByText("Encontrado")).toBeTruthy();
  });
});

describe("conferência NF-e — mensagem de ambiguidade de fornecedor (Entries.tsx)", () => {
  const ENTRIES = readFileSync(
    resolve(__dirname, "..", "..", "src", "pages", "Entries.tsx"),
    "utf8",
  );

  it("mostra a mensagem de mais de um cadastro para o mesmo CNPJ/nome", () => {
    expect(ENTRIES).toContain(
      "Mais de um cadastro corresponde a este CNPJ/nome. Selecione o fornecedor correto manualmente",
    );
    expect(ENTRIES).toContain("{nfeSupplierAmbiguity}");
  });

  it("não trata ambiguidade como simples fornecedor não cadastrado", () => {
    expect(ENTRIES).toContain(") : nfeSupplierAmbiguity ? (");
    expect(ENTRIES).toContain("Associação automática bloqueada");
  });

  it("mantém o seletor disponível e limpa a mensagem na escolha manual", () => {
    expect(ENTRIES).toContain("<SupplierSelect");
    expect(ENTRIES).toContain("Escolha manual do operador encerra a ambiguidade.");
    expect(ENTRIES).toContain("setNfeSupplierAmbiguity(null)");
  });
});
