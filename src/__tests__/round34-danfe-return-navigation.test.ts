/**
 * R34 — retorno entre a conferência da NF-e e a leitura da DANFE.
 *
 * Garante que o operador possa voltar para consultar a leitura original sem
 * descartar o OCR, o fornecedor selecionado, o diagnóstico ou o PDF anexado.
 * Os testes são estáticos de integração da navegação; não escrevem no banco.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (relativePath: string) =>
  readFileSync(resolve(__dirname, "..", "..", relativePath), "utf8");

const ENTRIES = read("src/pages/Entries.tsx");
const DANFE_DIALOG = read("src/components/DanfeImportDialog.tsx");

describe("R34 — navegação de retorno DANFE ↔ conferência", () => {
  it("oferece o retorno à leitura original somente para DANFE sem rascunho criado", () => {
    expect(ENTRIES).toContain('sourceLabel === "DANFE/OCR" && !nfeDraft');
    expect(ENTRIES).toContain("Voltar à leitura da DANFE");
    expect(ENTRIES).toContain("onClick={handleBackToDanfeReview}");
  });

  it("fecha a conferência e reabre a leitura sem limpar a conferência atual", () => {
    const start = ENTRIES.indexOf("const handleBackToDanfeReview = () => {");
    const end = ENTRIES.indexOf("\n  };", start);
    expect(start).toBeGreaterThanOrEqual(0);
    const handler = ENTRIES.slice(start, end);

    expect(handler).toContain('sourceLabel !== "DANFE/OCR" || nfeDraft');
    expect(handler).toContain("setDanfeResumeMode(true)");
    expect(handler).toContain("setNfeOpen(false)");
    expect(handler).toContain("setDanfeOpen(true)");
    expect(handler).not.toMatch(/setNfe(?:Items|\()|setNfeDraft\(|setDanfeFile\(/);
  });

  it("retomar a conferência não reaplica a leitura nem descarta os itens já revisados", () => {
    const start = ENTRIES.indexOf("const handleResumeNfeConference = (selectedSupplierId?: string) => {");
    const end = ENTRIES.indexOf("\n  };", start);
    expect(start).toBeGreaterThanOrEqual(0);
    const handler = ENTRIES.slice(start, end);

    expect(handler).toContain("setNfeSupplierId(");
    expect(handler).toContain("setDanfeResumeMode(false)");
    expect(handler).toContain("setDanfeOpen(false)");
    expect(handler).toContain("setNfeOpen(true)");
    expect(handler).not.toMatch(/handleDanfeImport|setNfeItems\(|setNfe\(|setNfeDraft\(/);
  });

  it("preserva OCR, fornecedor, diagnóstico e arquivo original ao reabrir a leitura", () => {
    const guardStart = DANFE_DIALOG.indexOf("if (!preserveStateOnOpen) {");
    const cameraStart = DANFE_DIALOG.indexOf("// Câmera do aparelho:", guardStart);
    const effectEnd = DANFE_DIALOG.indexOf("}, [open, preserveStateOnOpen]);", cameraStart);
    expect(guardStart).toBeGreaterThanOrEqual(0);
    const resetBlock = DANFE_DIALOG.slice(guardStart, cameraStart);

    for (const reset of [
      "setSelectedSupplierId(\"\")",
      "setParsed(EMPTY_PARSED)",
      "setFileName(\"\")",
      "setDiagnostic(null)",
      "onFile?.(null)",
    ]) {
      expect(resetBlock).toContain(reset);
    }
    expect(effectEnd).toBeGreaterThan(cameraStart);
  });

  it("na leitura retomada, evita reimportar a DANFE por engano e permite voltar com o fornecedor escolhido", () => {
    expect(DANFE_DIALOG).toContain("onResumeConference(selectedSupplierId || undefined)");
    expect(DANFE_DIALOG).toContain("Voltar à conferência");
    expect(DANFE_DIALOG).toContain("{!preserveStateOnOpen ? (");
    expect(DANFE_DIALOG).toContain("Avançar para a entrada");
  });
});
