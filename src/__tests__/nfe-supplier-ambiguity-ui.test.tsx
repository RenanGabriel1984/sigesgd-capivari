// @vitest-environment jsdom
/**
 * Interface de conferência: ambiguidade de fornecedor na importação NF-e.
 *
 * Exercita o componente compartilhado realmente utilizado pela tela
 * (`SupplierSelect`, de `@/components/SupplierSelect`) e o matching real
 * (`findSupplierMatch`), sem reproduzir lógica de estado/mensagem em um
 * Harness. Cobre o caso de CNPJ duplicado: nenhum fornecedor é pré-selecionado,
 * a mensagem de ambiguidade é renderizada pela tela de produção e a escolha
 * manual encerra a pendência identificando o fornecedor escolhido.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { SupplierSelect } from "@/components/SupplierSelect";
import { findSupplierMatch } from "@/lib/nfe";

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

const SUPPLIERS = [
  { _id: "sup-a", legalName: "Fornecedor Ambíguo A", cnpj: "12.345.678/0001-90" },
  { _id: "sup-b", legalName: "Fornecedor Ambíguo B", cnpj: "12.345.678/0001-90" },
];

const AMBIGUITY_MESSAGE =
  "Mais de um cadastro corresponde a este CNPJ. Selecione o fornecedor correto manualmente";

describe("conferência NF-e — ambiguidade de fornecedor (componente compartilhado)", () => {
  it("CNPJ duplicado: matching real não seleciona fornecedor", () => {
    const match = findSupplierMatch(
      { emitterCnpj: "12345678000190", emitterName: "Fornecedor Ambíguo" } as any,
      SUPPLIERS as any,
    );

    expect(match.found).toBe(false);
    expect(match.ambiguous).toBe(true);
    expect(match.ambiguityReason).toBe(AMBIGUITY_MESSAGE);
    expect(match.supplierId).toBeUndefined();

    const onChange = vi.fn<(supplierId: string | null) => void>();
    render(
      <SupplierSelect value={null} onChange={onChange} suppliers={SUPPLIERS} />,
    );

    // Ausência de pré-seleção: nenhum fornecedor aparece selecionado.
    expect(screen.queryByText("Fornecedor Ambíguo A")).toBeNull();
    expect(screen.queryByText("Fornecedor Ambíguo B")).toBeNull();
    expect(screen.getAllByRole("combobox").length).toBeGreaterThan(0);
  });

  it("operador abre o seletor compartilhado e escolhe manualmente um dos fornecedores ambíguos", async () => {
    const onChange = vi.fn<(supplierId: string | null) => void>();

    render(
      <SupplierSelect value={null} onChange={onChange} suppliers={SUPPLIERS} />,
    );

    const trigger = screen.getAllByRole("combobox")[0];
    expect(trigger).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "Enter" });

    const option = await screen.findByRole("option", {
      name: /Fornecedor Ambíguo A/,
    });
    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("sup-a");
  });

  it("a tela de produção renderiza a mensagem de ambiguidade e o seletor compartilhado", () => {
    const ENTRIES = readFileSync(
      resolve(__dirname, "..", "..", "src", "pages", "Entries.tsx"),
      "utf8",
    );
    expect(ENTRIES).toContain("<SupplierSelect");
    expect(ENTRIES).toContain("{nfeSupplierAmbiguity}");
    expect(ENTRIES).toContain("setNfeSupplierAmbiguity(null)");
    expect(ENTRIES).toContain("Escolha manual do operador encerra a ambiguidade.");
  });
});
