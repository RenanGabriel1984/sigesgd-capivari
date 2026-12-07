// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { DanfeReadError, readDanfeFile } from "@/components/DanfeImportDialog";

const OCR_TEXT = [
  "DANFE N Fe0012967 NOTA FISCAL ELETRONICA SAO PAULO 1 28/09/26 42260922816315000144550010000029671515440064",
  "NOTA FISCAL ELETRONICA 002967 NOME / RAZÃO SOCIAL NOME / RAZÃO SOCIAL da Nota Fiscal Eletronica SAIDA",
  "CNPJ/CPF CNPJ/CPF 22.816.315/0001-44 22.816.315/0001-44",
  "INCOTECH COMPANY LTDA 22.816.315/0001-44",
  "RUA RUI BARBOSA, 263 - SALA 01 TUBARÃO/SC - CEP: 88701-600",
  "MUNICIPIO DE CAPIVARI 44.723.674/0001-90",
  "1 231071 KIT TECLADO E MOUSE USB SLIM CHOCO 84716053 25,0000 52,94 1.323,50",
  "1.323,50",
  "28/09/2026 DANFE folha 1/1",
].join("\n");

const ocrState = vi.hoisted(() => ({
  calls: 0,
  shouldFail: false,
  text: "",
}));

vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(async () => {
    ocrState.calls += 1;
    if (ocrState.shouldFail) {
      throw new Error("OCR indisponível no ambiente de teste");
    }
    return {
      recognize: vi.fn(async () => ({ data: { text: ocrState.text } })),
      terminate: vi.fn(async () => {}),
    };
  }),
}));

beforeAll(() => {
  ocrState.calls = 0;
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
  };
  (HTMLCanvasElement.prototype as any).getContext = vi.fn(() => context);
});

afterEach(() => {
  ocrState.calls = 0;
  ocrState.shouldFail = false;
  ocrState.text = OCR_TEXT;
});

describe("readDanfeFile — caminho real de imagem (PNG sintética)", () => {
  it("classifica como imagem, chama OCR e usa o texto retornado pelo OCR", async () => {
    const file = new File([new Uint8Array([137, 80, 78, 71])], "danfe-sintetica.png", {
      type: "image/png",
    });

    const status = vi.fn();
    const { parsed, diagnostic } = await readDanfeFile(file, status);

    expect(diagnostic.arquivo.formato).toBe("imagem");
    expect(diagnostic.arquivo.nome).toBe("danfe-sintetica.png");
    expect(diagnostic.etapas.imagem?.ocrExecutado).toBe(true);
    expect(diagnostic.etapas.decisaoOcr.executado).toBe(true);
    expect(diagnostic.etapas.decisaoOcr.motivo).toContain("Arquivo de imagem");
    expect(ocrState.calls).toBeGreaterThan(0);

    expect(parsed.emitterName).toContain("INCOTECH");
    expect(parsed.items.length).toBeGreaterThan(0);
    expect(diagnostic.resultadoFinal.itensDetectados).toBe(parsed.items.length);
    expect(diagnostic.resultadoFinal.camposAusentes.length).toBeGreaterThan(0);
    expect(diagnostic.etapas.imagem?.textoPaginaCaracteres).toBeGreaterThan(0);
  });

  it("falha do OCR preserva o diagnóstico parcial com erro real", async () => {
    ocrState.shouldFail = true;
    const file = new File([new Uint8Array([137, 80, 78, 71])], "danfe-sintetica.png", {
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
  });
});
