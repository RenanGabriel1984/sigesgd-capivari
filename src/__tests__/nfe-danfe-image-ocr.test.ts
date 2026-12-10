// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { DanfeReadError, readDanfeFile } from "@/components/DanfeImportDialog";

// Dados totalmente fictícios (não reutilizam CNPJ, chave, nota, fornecedor,
// produto ou endereço de documentos reais).
const OCR_TEXT = [
  "DANFE - DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA",
  "Nº 000000001",
  "SÉRIE 001",
  "CHAVE DE ACESSO",
  "11223333444455556666777788889999000011112222",
  "NATUREZA DA OPERACAO",
  "VENDA DE MERCADORIA",
  "FORNECEDOR FICTICIO LTDA",
  "11.222.333/0001-99",
  "RUA EXEMPLO, 123 - CENTRO",
  "CIDADE FICTICIA",
  "UF",
  "CEP: 00000-000",
  "DATA DE EMISSÃO 01/01/2025",
  "DESTINATARIO / REMETENTE",
  "CLIENTE FICTICIO LTDA",
  "CNPJ: 99.888.777/0001-66",
  "DADOS DOS PRODUTOS / SERVICOS",
  "1 99999 KIT TESTE FICTICIO 10 UN 12,34 123,40",
  "VALOR TOTAL DA NF R$ 123,40",
].join("\n");

const OCR_TEXT_PARCIAL = [
  "DANFE - DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRONICA",
  "Nº 000000001",
  "SÉRIE 001",
  "FORNECEDOR FICTICIO LTDA",
  "11.222.333/0001-99",
].join("\n");

// PNG sintético válido (1x1).
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);

const ocrState = vi.hoisted(() => ({
  createWorkerCalls: 0,
  recognizeCalls: 0,
  terminateCalls: 0,
  shouldFail: false,
  text: "",
  responses: [] as string[],
  lastRecognizeText: "",
}));

vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(async () => {
    ocrState.createWorkerCalls += 1;
    const worker = {
      recognize: vi.fn(async () => {
        ocrState.recognizeCalls += 1;
        if (ocrState.shouldFail) {
          throw new Error("OCR indisponível no ambiente de teste");
        }
        const recognizedText =
          ocrState.responses.length > 0 ? ocrState.responses.shift()! : ocrState.text;
        ocrState.lastRecognizeText = recognizedText;
        return { data: { text: recognizedText } };
      }),
      terminate: vi.fn(async () => {
        ocrState.terminateCalls += 1;
      }),
    };
    return worker;
  }),
}));

beforeAll(() => {
  ocrState.text = OCR_TEXT;

  (globalThis as any).URL.createObjectURL = vi.fn(() => "blob:fake-image");
  (globalThis as any).URL.revokeObjectURL = vi.fn();

  class FakeImage {
    naturalWidth = 64;
    naturalHeight = 64;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private _src = "";
    get src() {
      return this._src;
    }
    set src(value: string) {
      this._src = value;
      setTimeout(() => this.onload?.(), 0);
    }
  }
  (globalThis as any).Image = FakeImage;

  const context = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({
      data: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]),
      width: 2,
      height: 1,
    })),
    putImageData: vi.fn(),
    imageSmoothingEnabled: true,
    translate: vi.fn(),
    rotate: vi.fn(),
  };
  (HTMLCanvasElement.prototype as any).getContext = vi.fn(() => context);
});

afterEach(() => {
  ocrState.createWorkerCalls = 0;
  ocrState.recognizeCalls = 0;
  ocrState.terminateCalls = 0;
  ocrState.shouldFail = false;
  ocrState.text = OCR_TEXT;
  ocrState.responses = [];
  ocrState.lastRecognizeText = "";
});

describe("readDanfeFile — caminho real de imagem (PNG sintética)", () => {
  it("classifica como imagem, chama OCR e usa o texto retornado pelo OCR", async () => {
    const file = new File([PNG_BYTES], "danfe-sintetica.png", {
      type: "image/png",
    });

    const status = vi.fn();
    const { parsed, diagnostic } = await readDanfeFile(file, status);

    expect(diagnostic.arquivo.formato).toBe("imagem");
    expect(diagnostic.arquivo.nome).toBe("danfe-sintetica.png");
    expect(diagnostic.etapas.imagem?.ocrExecutado).toBe(true);
    expect(diagnostic.etapas.decisaoOcr.executado).toBe(true);
    expect(diagnostic.etapas.decisaoOcr.motivo).toContain("Arquivo de imagem");
    // Contagem explícita de recognize (não apenas createWorker).
    expect(ocrState.recognizeCalls).toBeGreaterThan(0);
    expect(ocrState.recognizeCalls).toBeGreaterThanOrEqual(ocrState.createWorkerCalls);

    // O texto retornado por recognize é a origem dos campos interpretados.
    expect(ocrState.lastRecognizeText).toBe(OCR_TEXT);
    expect(parsed.items.length).toBeGreaterThan(0);
    expect(parsed.items[0].description).toContain("KIT TESTE FICTICIO");
    expect(diagnostic.resultadoFinal.itensDetectados).toBe(parsed.items.length);
    expect(diagnostic.resultadoFinal.camposAusentes.length).toBeGreaterThan(0);
    expect(diagnostic.etapas.imagem?.textoPaginaCaracteres).toBeGreaterThan(0);
  });

  it("OCR parcial mantém itens/campos não reconhecidos pendentes, sem preencher ausentes", async () => {
    ocrState.text = OCR_TEXT_PARCIAL;
    const file = new File([PNG_BYTES], "danfe-parcial.png", {
      type: "image/png",
    });

    const { parsed, diagnostic } = await readDanfeFile(file, () => {});

    expect(diagnostic.arquivo.formato).toBe("imagem");
    expect(ocrState.recognizeCalls).toBeGreaterThan(0);
    // Itens não reconhecidos permanecem pendentes (sem invenção).
    expect(parsed.items.length).toBe(0);
    expect(diagnostic.resultadoFinal.itensDetectados).toBe(0);
    expect(diagnostic.resultadoFinal.camposAusentes.length).toBeGreaterThan(0);
    // Campos ausentes incluem chave de acesso e itens.
    expect(diagnostic.resultadoFinal.camposAusentes).toContain("Chave de acesso");
    // Valores não reconhecidos não são preenchidos.
    expect(parsed.accessKey).toBeUndefined();
    expect(parsed.totalValue).toBeUndefined();
  });

  it("seleciona 90° quando a leitura original é parcial e usa a orientação vencedora", async () => {
    // A leitura 0° reconhece apenas um fragmento. A de 90° reconhece o item;
    // 180° e 270° continuam parciais. As leituras regionais usam o texto padrão.
    ocrState.text = OCR_TEXT_PARCIAL;
    ocrState.responses = [OCR_TEXT_PARCIAL, OCR_TEXT, OCR_TEXT_PARCIAL, OCR_TEXT_PARCIAL];
    const file = new File([PNG_BYTES], "danfe-girada.png", { type: "image/png" });

    const { parsed, diagnostic } = await readDanfeFile(file, () => {});

    const orientacao = diagnostic.etapas.orientacao?.paginas[0];
    expect(orientacao?.rotacaoSelecionadaGraus).toBe(90);
    expect(orientacao?.tentativas.map((item) => item.rotacaoGraus)).toEqual([0, 90, 180, 270]);
    expect(orientacao?.tentativas[1].pontuacao).toBeGreaterThan(
      orientacao?.tentativas[0].pontuacao ?? 0,
    );
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].description).toContain("KIT TESTE FICTICIO");
    // Uma única instância do worker atende as quatro orientações e os recortes.
    expect(ocrState.createWorkerCalls).toBe(1);
    expect(ocrState.terminateCalls).toBe(1);
  });

  it("falha do OCR (recognize rejeita) preserva diagnóstico e finaliza o worker (terminate)", async () => {
    ocrState.shouldFail = true;
    const file = new File([PNG_BYTES], "danfe-sintetica.png", {
      type: "image/png",
    });

    let diagnostic: any = null;
    await readDanfeFile(file, () => {}).catch((err: unknown) => {
      if (err instanceof DanfeReadError) diagnostic = err.diagnostic;
    });

    expect(diagnostic).not.toBeNull();
    expect(diagnostic.arquivo.formato).toBe("imagem");
    expect(diagnostic.etapas.imagem?.ocrExecutado).toBe(true);
    expect(diagnostic.erros.length).toBeGreaterThan(0);
    expect(diagnostic.erros[0]).toContain("OCR indisponível");
    expect(diagnostic.resultadoFinal.itensDetectados).toBe(0);
    expect(diagnostic.resultadoFinal.itens).toEqual([]);
    // recognize foi chamado e rejeitou; worker foi finalizado.
    expect(ocrState.recognizeCalls).toBeGreaterThan(0);
    expect(ocrState.terminateCalls).toBeGreaterThan(0);
  });
});
