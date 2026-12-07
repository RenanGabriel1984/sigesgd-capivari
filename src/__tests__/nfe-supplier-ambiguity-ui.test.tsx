// @vitest-environment jsdom
/**
 * Interface de conferência: ambiguidade de fornecedor na importação NF-e.
 *
 * Renderiza o seletor real (`SupplierSelect`, Radix Select) e exercita o
 * matching real (`findSupplierMatch`). Cobre o caso de CNPJ duplicado: nenhum
 * fornecedor é pré-selecionado, a mensagem de ambiguidade aparece e a escolha
 * manual encerra a pendência identificando o fornecedor escolhido.
 */
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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

describe("conferência NF-e — ambiguidade de fornecedor (interface real)", () => {
  it("CNPJ duplicado: matching real não seleciona fornecedor e exibe a mensagem", () => {
    const match = findSupplierMatch(
      { emitterCnpj: "12345678000190", emitterName: "Fornecedor Ambíguo" } as any,
      SUPPLIERS as any,
    );

    expect(match.found).toBe(false);
    expect(match.ambiguous).toBe(true);
    expect(match.ambiguityReason).toBe(AMBIGUITY_MESSAGE);
    expect(match.supplierId).toBeUndefined();

    function Harness() {
      const [supplierId, setSupplierId] = useState<string | null>(
        match.found && match.supplierId ? match.supplierId : null,
      );
      const [ambiguity, setAmbiguity] = useState<string | null>(
        match.ambiguous ? (match.ambiguityReason ?? null) : null,
      );
      return (
        <div>
          <SupplierSelect
            value={supplierId}
            onChange={(id) => {
              setSupplierId(id);
              setAmbiguity(null);
            }}
            suppliers={SUPPLIERS}
          />
          {ambiguity ? <p>{ambiguity}</p> : null}
          {supplierId ? (
            <p>Fornecedor identificado: {SUPPLIERS.find((s) => s._id === supplierId)?.legalName}</p>
          ) : null}
        </div>
      );
    }

    render(<Harness />);

    expect(screen.getByText(AMBIGUITY_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(/Fornecedor identificado:/)).toBeNull();
    expect(screen.queryByText("Fornecedor Ambíguo A")).toBeNull();
    expect(screen.queryByText("Fornecedor Ambíguo B")).toBeNull();
  });

  it("operador abre o seletor real e escolhe manualmente um dos fornecedores ambíguos", async () => {
    const match = findSupplierMatch(
      { emitterCnpj: "12345678000190", emitterName: "Fornecedor Ambíguo" } as any,
      SUPPLIERS as any,
    );
    const onChange = vi.fn<(supplierId: string | null) => void>();

    function Harness() {
      const [supplierId, setSupplierId] = useState<string | null>(null);
      const [ambiguity, setAmbiguity] = useState<string | null>(
        match.ambiguous ? (match.ambiguityReason ?? null) : null,
      );
      return (
        <div>
          <SupplierSelect
            value={supplierId}
            onChange={(id) => {
              onChange(id);
              setSupplierId(id);
              setAmbiguity(null);
            }}
            suppliers={SUPPLIERS}
          />
          {ambiguity ? <p>{ambiguity}</p> : null}
          {supplierId ? (
            <p>Fornecedor identificado: {SUPPLIERS.find((s) => s._id === supplierId)?.legalName}</p>
          ) : null}
        </div>
      );
    }

    render(<Harness />);
    expect(screen.getByText(AMBIGUITY_MESSAGE)).toBeTruthy();

    const trigger = screen.getAllByRole("combobox")[0];
    expect(trigger).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "Enter" });

    const option = await screen.findByRole("option", {
      name: /Fornecedor Ambíguo A/,
    });
    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("sup-a");

    expect(screen.queryByText(AMBIGUITY_MESSAGE)).toBeNull();
    expect(await screen.findByText("Fornecedor identificado: Fornecedor Ambíguo A")).toBeTruthy();
  });
});
