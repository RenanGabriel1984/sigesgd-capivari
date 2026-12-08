// @vitest-environment jsdom
/**
 * Interface de conferência: ambiguidade de fornecedor na importação NF-e.
 *
 * Este teste NÃO replica a lógica da tela em um Harness: ele renderiza a tela
 * real de produção (`src/pages/Entries.tsx`) com as consultas ao backend
 * isoladas por mock. O fluxo exercitado é o mesmo do operador:
 *
 *   importar XML  →  matching real (`findSupplierMatch`)  →  conferência
 *   renderizada  →  seletor real (`SupplierSelect`)  →  escolha manual
 *
 * Cobre o caso de CNPJ duplicado: nenhum fornecedor é pré-selecionado, a
 * mensagem de ambiguidade é EXIBIDA na interface renderizada e a escolha
 * manual encerra a pendência identificando o fornecedor escolhido.
 *
 * Nada aqui toca banco, Convex, estoque ou dados de produção: todas as
 * mutations são no-op e as queries devolvem dados sintéticos.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";

// ── Dados sintéticos (nenhum fornecedor/NF real) ──────────────────────────
const state = vi.hoisted(() => {
  const suppliers = [
    {
      _id: "sup_alfa",
      legalName: "Fornecedor Sintético Alfa",
      cnpj: "11.222.333/0001-81",
    },
    {
      _id: "sup_beta",
      legalName: "Fornecedor Sintético Beta",
      cnpj: "11222333000181",
    },
  ];

  // `api` é um proxy que devolve o caminho da função (ex.: "suppliers.list").
  const cache = new Map<string, unknown>();
  const node = (path: string): any => {
    if (cache.has(path)) return cache.get(path);
    const proxy: any = new Proxy(function () {} as any, {
      get(_target, prop) {
        if (prop === "__path") return path;
        if (prop === "toString") return () => path;
        if (typeof prop !== "string") return undefined;
        return node(path ? `${path}.${prop}` : prop);
      },
      apply() {
        return undefined;
      },
    });
    cache.set(path, proxy);
    return proxy;
  };

  // Referências ESTÁVEIS: o Convex devolve o mesmo valor entre renders, então
  // o mock também devolve. Um array novo a cada render reiniciaria o efeito
  // de rematch da tela e criaria um loop de renderização.
  const EMPTY: unknown[] = [];
  const resolveQuery = (path: string): unknown => {
    if (path.endsWith("suppliers.list")) return suppliers;
    if (path.endsWith("requests.pendingCount")) return 0;
    // Demais consultas da tela: coleções vazias (nenhum dado real).
    return EMPTY;
  };

  return { suppliers, api: node(""), resolveQuery };
});

vi.mock("@/convex/_generated/api", () => ({ api: state.api, internal: {} }));

vi.mock("convex/react", () => ({
  useQuery: (ref: any, args?: unknown) => {
    if (args === "skip") return undefined;
    return state.resolveQuery(String(ref?.__path ?? ref));
  },
  useMutation: () => vi.fn(async () => ({ entryId: "entry-1", entryNumber: "E-0001" })),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => ({}),
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    isLoading: false,
    isAuthenticated: true,
    user: { _id: "user-1", name: "Operador de Teste", email: "operador@example.test", role: "admin" },
    signIn: vi.fn(),
    signOut: vi.fn(async () => {}),
  }),
}));

vi.mock("@/components/AppVersion", () => ({ AppVersion: () => null }));

// A moldura da aplicação (menu, cabeçalho, PWA) não faz parte deste fluxo.
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children?: unknown }) => <div>{children as any}</div>,
}));

// O diálogo de DANFE/OCR (pdf.js + tesseract) não participa deste fluxo:
// a NF-e entra por XML. Isolá-lo mantém o teste leve sem tocar a tela real.
vi.mock("@/components/DanfeImportDialog", () => ({
  DanfeImportDialog: () => null,
}));

import EntriesPage from "@/pages/Entries";
import { findSupplierMatch } from "@/lib/nfe";

const AMBIGUITY_MESSAGE =
  "Mais de um cadastro corresponde a este CNPJ. Selecione o fornecedor correto manualmente";

// Chave de acesso sintética, coerente com o XML abaixo:
// cUF 42 · AAMM 2609 (09/2026) · CNPJ 11222333000181 · modelo 55 · série 001
// · nNF 000000123 · tpEmis 1 · cNF 51544006 · DV 9.
const ACCESS_KEY = "42260911222333000181550010000001231515440069";

/** XML sintético cujo emitente tem o CNPJ duplicado nos cadastros. */
const NFE_XML = `<?xml version="1.0" encoding="UTF-8"?>
  <nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
    <NFe><infNFe Id="NFe${ACCESS_KEY}" versao="4.00">
      <ide><cUF>42</cUF><natOp>VENDA</natOp><mod>55</mod><serie>001</serie><nNF>000000123</nNF><dhEmi>2026-09-28T10:00:00-03:00</dhEmi></ide>
      <emit><CNPJ>11222333000181</CNPJ><xNome>FORNECEDOR SINTETICO DUPLICADO</xNome></emit>
      <det nItem="1"><prod><cProd>23107</cProd><xProd>ITEM SINTETICO DE TESTE</xProd><NCM>84716050</NCM><CFOP>5102</CFOP><uCom>PC</uCom><qCom>1.0000</qCom><vUnCom>10.0000</vUnCom><vProd>10.00</vProd><cEAN>SEM GTIN</cEAN></prod></det>
      <total><ICMSTot><vNF>10.00</vNF></ICMSTot></total>
    </infNFe></NFe>
  </nfeProc>`;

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

/** Abre a tela real de Entradas e importa a NF-e sintética por XML. */
async function importXmlOnRealScreen() {
  render(
    <MemoryRouter initialEntries={["/entries"]}>
      <EntriesPage />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: /Importar NF-e XML/i }));

  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input).toBeTruthy();

  const file = new File([NFE_XML], "nfe-sintetica.xml", {
    type: "application/xml",
  });
  // jsdom pode não implementar Blob.text() — o conteúdo é o mesmo arquivo.
  Object.defineProperty(file, "text", { value: async () => NFE_XML });

  fireEvent.change(input, { target: { files: [file] } });

  // A conferência é aberta pela própria tela (sem nenhum clique extra).
  await screen.findByText(/Conferir NF-e/);
}

describe("conferência NF-e — ambiguidade de fornecedor (tela real de Entradas)", () => {
  it("CNPJ duplicado: o matching real não escolhe nenhum cadastro", () => {
    const match = findSupplierMatch(
      { emitterCnpj: "11222333000181", emitterName: "FORNECEDOR SINTETICO DUPLICADO" } as any,
      state.suppliers as any,
    );

    expect(match.found).toBe(false);
    expect(match.supplierId).toBeUndefined();
    expect(match.ambiguous).toBe(true);
    expect(match.ambiguousBy).toBe("cnpj");
    expect(match.ambiguityReason).toBe(AMBIGUITY_MESSAGE);
  });

  it("importar NF-e com CNPJ duplicado: mostra a ambiguidade e não pré-seleciona fornecedor", async () => {
    await importXmlOnRealScreen();

    // 1. A mensagem de ambiguidade é EXIBIDA pela interface renderizada.
    const message = await screen.findByText(AMBIGUITY_MESSAGE);
    expect(message).toBeTruthy();

    // A pendência é explicada como bloqueio de vínculo automático, e NÃO como
    // "fornecedor não cadastrado".
    expect(
      screen.getByText(/Associação automática bloqueada — confira os cadastros no seletor acima\./),
    ).toBeTruthy();
    expect(screen.queryByText("Fornecedor não cadastrado")).toBeNull();

    // 2. Nenhum fornecedor foi selecionado automaticamente.
    expect(screen.queryByText(/Fornecedor identificado:/)).toBeNull();
    expect(screen.queryByText(/CNPJ 11\.222\.333\/0001-81/)).toBeNull();

    // 3. O seletor real está presente e utilizável.
    const comboboxes = screen.getAllByRole("combobox");
    expect(comboboxes.length).toBeGreaterThan(0);
  });

  it("escolher manualmente no seletor real encerra a ambiguidade e identifica o fornecedor", async () => {
    await importXmlOnRealScreen();

    await screen.findByText(AMBIGUITY_MESSAGE);

    // Abre o mesmo componente compartilhado que a tela usa (`SupplierSelect`).
    const trigger = screen.getAllByRole("combobox")[0];
    fireEvent.keyDown(trigger, { key: "Enter" });

    // O dropdown lista os dois cadastros ambíguos com o CNPJ formatado.
    const option = await screen.findByRole("option", {
      name: /Fornecedor Sintético Beta/,
    });
    fireEvent.click(option);

    // 4. O fornecedor escolhido é identificado na tela...
    await waitFor(() =>
      expect(
        screen.getByText(/Fornecedor identificado: Fornecedor Sintético Beta/),
      ).toBeTruthy(),
    );
    // Razão social (valor do seletor) e CNPJ aparecem juntos no bloco de
    // identificação — o mesmo CNPJ também consta no gatilho do seletor.
    expect(
      screen.getAllByText(/CNPJ 11\.222\.333\/0001-81/).length,
    ).toBeGreaterThan(0);

    // ...e a ambiguidade foi encerrada (mensagem e aviso desapareceram).
    await waitFor(() =>
      expect(screen.queryByText(AMBIGUITY_MESSAGE)).toBeNull(),
    );
    expect(
      screen.queryByText(/Associação automática bloqueada/),
    ).toBeNull();
    expect(screen.queryByText("Fornecedor não cadastrado")).toBeNull();
  });
});
