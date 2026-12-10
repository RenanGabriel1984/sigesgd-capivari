// @vitest-environment jsdom
/**
 * R32 — D3: conferência da NF-e EDITÁVEL.
 *
 * Este teste RENDERIZA o componente real (`NfeReviewTable`) em jsdom e digita
 * nos campos — não é leitura de texto-fonte nem réplica da regra:
 *   • quantidade, unidade, unitário e total são editáveis mesmo com valores
 *     aparentemente válidos vindos do OCR;
 *   • alterar quantidade/unitário recalcula o total do item;
 *   • valor alterado é destacado e o valor reconhecido fica visível;
 *   • divergência matemática e quantidade inválida são exibidas/bloqueadas;
 *   • a soma dos itens é comparada com o total do documento.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  NfeReviewTable,
  type NfeReviewRow,
} from "@/components/NfeReviewTable";
import {
  nfeItemTotalMismatch,
  validateNfeReviewProductsTotal,
  parseDecimalInput,
  parseMoneyInput,
  parseQuantityInput,
  validateNfeReviewItems,
} from "@/lib/nfe-item-edit";

beforeAll(() => {
  // Radix UI mede elementos com ResizeObserver e matchMedia, ausentes no jsdom.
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
  name: "KIT TECLADO E MOUSE USB SLIM CHOCO",
  brand: "Incotech",
  category: { name: "Periféricos" },
};

function row(overrides: Partial<NfeReviewRow> = {}): NfeReviewRow {
  return {
    item: {
      lineNumber: 1,
      code: "231071",
      description: "KIT TECLADO E MOUSE USB SLIM CHOCO",
      unit: "PC",
      quantity: 25,
      unitValue: 52.94,
      totalValue: 1323.5,
    },
    originalValues: {
      code: "231071",
      description: "KIT TECLADO E MOUSE USB SLIM CHOCO",
      quantity: 25,
      unit: "PC",
      unitValue: 52.94,
      totalValue: 1323.5,
    },
    productId: "product-1",
    matchStatus: "found",
    matchScore: 96,
    associationType: "automatic",
    ...overrides,
  };
}

function renderTable(
  rows: NfeReviewRow[],
  extra: {
    documentTotal?: number;
    productsTotal?: number;
    onRemove?: (index: number) => void;
  } = {},
) {
  const onUpdate = vi.fn<(index: number, patch: any) => void>();
  const lastPatch = () =>
    onUpdate.mock.calls[onUpdate.mock.calls.length - 1][1] as NfeReviewRow;
  const utils = render(
    <NfeReviewTable
      items={rows}
      products={[PRODUCT]}
      onUpdate={onUpdate}
      documentTotal={extra.documentTotal}
      productsTotal={extra.productsTotal}
      onRemove={extra.onRemove}
    />,
  );
  return { ...utils, onUpdate, lastPatch };
}

describe("R32/D3 — campos editáveis mesmo com valores válidos do OCR", () => {
  it("quantidade, unidade, unitário e total são editáveis (não somente leitura)", () => {
    renderTable([row()]);

    for (const label of [
      /Código do fornecedor do item 1/,
      /Descrição do item 1/,
      /Quantidade do item 1/,
      /Unidade da NF-e do item 1/,
      /Valor unitário do item 1/,
      /Valor total do item 1/,
    ]) {
      const input = screen.getByLabelText(label) as HTMLInputElement;
      expect(input.disabled).toBe(false);
      expect(input.readOnly).toBe(false);
    }
  });


  it("exibe valor unitário e total com símbolo, separador de milhar e duas casas decimais", () => {
    renderTable([row()]);

    expect((screen.getByLabelText(/Valor unitário do item 1/) as HTMLInputElement).value).toBe("R$ 52,94");
    expect((screen.getByLabelText(/Valor total do item 1/) as HTMLInputElement).value).toBe("R$ 1.323,50");
  });


  it("simplifica o valor durante a edição e restaura a moeda ao sair do campo", () => {
    renderTable([row()]);
    const unitValue = screen.getByLabelText(/Valor unitário do item 1/) as HTMLInputElement;

    fireEvent.focus(unitValue);
    expect(unitValue.value).toBe("52,94");

    fireEvent.blur(unitValue);
    expect(unitValue.value).toBe("R$ 52,94");
  });

  it("aceita moeda brasileira com prefixo R$ ao corrigir o total", () => {
    const { lastPatch } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText(/Valor total do item 1/), {
      target: { value: "R$ 1.300,00" },
    });

    expect(lastPatch().item.totalValue).toBe(1300);
  });

  it("corrigir a quantidade recalcula o total do item (25 → 10)", () => {
    const { onUpdate, lastPatch } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText(/Quantidade do item 1/), {
      target: { value: "10" },
    });

    expect(onUpdate).toHaveBeenCalled();
    const patch = lastPatch();
    expect(patch.item.quantity).toBe(10);
    expect(patch.item.totalValue).toBe(529.4); // 10 × 52,94
  });

  it("corrigir o valor unitário recalcula o total (52,94 → 50,00)", () => {
    const { lastPatch } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText(/Valor unitário do item 1/), {
      target: { value: "50,00" },
    });

    const patch = lastPatch();
    expect(patch.item.unitValue).toBe(50);
    expect(patch.item.totalValue).toBe(1250);
  });

  it("editar o total manualmente prevalece sobre o recálculo", () => {
    const { lastPatch } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText(/Valor total do item 1/), {
      target: { value: "1.300,00" },
    });

    const patch = lastPatch();
    expect(patch.item.totalValue).toBe(1300);
    expect(patch.item.quantity).toBe(25);
  });

  it("corrigir a unidade de medida é permitido", () => {
    const { lastPatch } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText(/Unidade da NF-e do item 1/), {
      target: { value: "cx" },
    });

    const patch = lastPatch();
    expect(patch.item.unit).toBe("CX");
  });
});

describe("R32/D3 — correção dos campos textuais e remoção de linha", () => {
  it("permite corrigir código e descrição sem perder os valores reconhecidos", () => {
    const { onUpdate, lastPatch } = renderTable([row()]);

    fireEvent.change(screen.getByLabelText(/Código do fornecedor do item 1/), {
      target: { value: "2769" },
    });
    expect(lastPatch().item.code).toBe("2769");

    fireEvent.change(screen.getByLabelText(/Descrição do item 1/), {
      target: { value: "Café Tradicional Vácuo 500gr Odebrechit" },
    });
    expect(lastPatch().item.description).toBe("Café Tradicional Vácuo 500gr Odebrechit");
    expect(onUpdate).toHaveBeenCalledTimes(2);
  });

  it("não marca como alterada uma linha que já chegou com campos OCR ambíguos em branco", () => {
    const ambiguous = row({
      item: { ...row().item, code: "", description: "" },
      originalValues: {
        code: "",
        description: "",
        quantity: 25,
        unit: "PC",
        unitValue: 52.94,
        totalValue: 1323.5,
      },
    });
    renderTable([ambiguous]);
    expect(screen.queryByText("alterado na conferência")).toBeNull();
  });

  it("permite remover uma linha identificada como indevida", () => {
    const onRemove = vi.fn();
    renderTable([row()], { onRemove });

    fireEvent.click(screen.getByRole("button", { name: /Remover item 1/ }));
    expect(onRemove).toHaveBeenCalledWith(0);
  });
});

describe("R32/D3 — destaque do que foi alterado", () => {
  it("mostra o selo de alteração e o valor reconhecido", () => {
    renderTable([
      row({
        item: {
          lineNumber: 1,
          code: "231071",
          description: "KIT TECLADO E MOUSE USB SLIM CHOCO",
          unit: "PC",
          quantity: 10,
          unitValue: 52.94,
          totalValue: 529.4,
        },
      }),
    ]);

    expect(screen.getByText("alterado na conferência")).toBeTruthy();
    expect(screen.getByText("reconhecido: 25")).toBeTruthy();
    expect(screen.getByText("reconhecido: R$ 1.323,50")).toBeTruthy();
  });

  it("não destaca nada quando os valores são os do documento", () => {
    renderTable([row()]);
    expect(screen.queryByText("alterado na conferência")).toBeNull();
  });
});

describe("R32/D3 — divergências explícitas", () => {
  it("total que não fecha com quantidade × unitário é exibido no item", () => {
    renderTable([
      row({
        item: {
          lineNumber: 1,
          code: "231071",
          description: "KIT",
          unit: "PC",
          quantity: 25,
          unitValue: 52.94,
          totalValue: 500,
        },
      }),
    ]);

    expect(screen.getByText(/Total não confere/)).toBeTruthy();

    const result = validateNfeReviewItems([
      {
        item: {
          lineNumber: 1,
          code: "231071",
          description: "KIT",
          unit: "PC",
          quantity: 25,
          unitValue: 52.94,
          totalValue: 500,
        },
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/não confere/);
  });

  it("descrição em branco depois de divergência OCR bloqueia o avanço", () => {
    const result = validateNfeReviewItems([
      { item: { ...row().item, description: "" } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/descrição do produto/i);
  });

  it("unidade da NF-e vazia bloqueia o avanço em vez de virar 'outro'", () => {
    const result = validateNfeReviewItems([
      { item: { ...row().item, unit: "" } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/unidade da NF-e/i);
  });

  it("unidade não mapeada bloqueia o avanço até ser corrigida", () => {
    const result = validateNfeReviewItems([
      { item: { ...row().item, unit: "OUTRO" } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/não pode ser gravada como "outro"/i);
  });

  it("unidade UN confirmada é aceita na conferência", () => {
    expect(
      validateNfeReviewItems([{ item: { ...row().item, unit: "UN" } }]).ok,
    ).toBe(true);
  });

  it("quantidade zerada/negativa é bloqueada e sinalizada", () => {
    renderTable([
      row({
        item: {
          lineNumber: 1,
          code: "231071",
          description: "KIT",
          unit: "PC",
          quantity: 0,
          unitValue: 52.94,
          totalValue: 0,
        },
      }),
    ]);

    expect(screen.getByText(/Preencha a quantidade real/)).toBeTruthy();
    expect(
      validateNfeReviewItems([{ item: { ...row().item, quantity: -1 } }]).ok,
    ).toBe(false);
  });

  it("não compara a soma dos itens com o total geral quando o subtotal não foi identificado", () => {
    renderTable([row()], { documentTotal: 1500 });
    expect(screen.getByText("Valor total da NF-e: R$ 1.500,00")).toBeTruthy();
    expect(screen.getByText(/subtotal dos produtos não foi identificado/i)).toBeTruthy();
    expect(screen.queryByText(/difere do subtotal dos produtos/)).toBeNull();
  });

  it("subtotal de produtos igual à soma não gera aviso mesmo com total geral diferente", () => {
    renderTable([row()], { productsTotal: 1323.5, documentTotal: 1500 });
    expect(screen.queryByText(/difere do subtotal dos produtos/)).toBeNull();
  });

  it("tolerância monetária evita falso positivo de arredondamento", () => {
    expect(
      nfeItemTotalMismatch({ ...row().item, totalValue: 1323.51 }),
    ).toBeNull();
  });
});

describe("R32/D3 — conferência com o subtotal dos produtos", () => {
  it("bloqueia uma soma divergente do subtotal explícito dos produtos", () => {
    const result = validateNfeReviewProductsTotal([row()], 1613);
    expect(result.checked).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.itemsTotal).toBe(1323.5);
    expect(result.expectedTotal).toBe(1613);
    expect(result.message).toMatch(/subtotal de produtos/i);
  });

  it("aceita soma igual ao subtotal com tolerância de arredondamento", () => {
    expect(validateNfeReviewProductsTotal([row()], 1323.54).ok).toBe(true);
  });

  it("não compara contra o total da NF quando o subtotal dos produtos não foi identificado", () => {
    expect(validateNfeReviewProductsTotal([row()], undefined)).toMatchObject({
      ok: true,
      checked: false,
      itemsTotal: 1323.5,
    });
  });

  it("a tabela identifica que a comparação é com o subtotal dos produtos", () => {
    renderTable([row()], { productsTotal: 1500, documentTotal: 1600 });
    expect(screen.getByText(/Total dos produtos: R\$ 1\.500,00/)).toBeTruthy();
    expect(screen.getByText(/Valor total da NF-e: R\$ 1\.600,00/)).toBeTruthy();
    expect(screen.getByText(/subtotal dos produtos/)).toBeTruthy();
  });
});

describe("R32/D3 — leitura dos valores digitados", () => {
  it("aceita formato brasileiro, ponto decimal e milhar sem centavos", () => {
    expect(parseDecimalInput("1.323,50")).toBe(1323.5);
    expect(parseDecimalInput("R$ 52,94")).toBe(52.94);
    expect(parseDecimalInput("1323.50")).toBe(1323.5);
    expect(parseDecimalInput("1.323")).toBe(1323); // não 1,323
    expect(parseDecimalInput("25")).toBe(25);
  });

  it("rejeita texto sem número, quantidade zero/negativa e valor negativo", () => {
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput("abc")).toBeNull();
    expect(parseQuantityInput("0")).toBeNull();
    expect(parseQuantityInput("-3")).toBeNull();
    expect(parseMoneyInput("-1,00")).toBeNull();
    expect(parseQuantityInput("2,5")).toBe(2.5);
  });
});
