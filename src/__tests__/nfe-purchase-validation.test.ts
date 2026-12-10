import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateNfeAfReview } from "@/lib/nfe-purchase-validation";

const entriesSource = readFileSync(
  resolve(__dirname, "../pages/Entries.tsx"),
  "utf8",
);

describe("revisão da Autorização de Fornecimento em compras por NF-e", () => {
  it("bloqueia AF vazia quando o operador não declarou ausência", () => {
    expect(validateNfeAfReview("", false)).toMatchObject({
      ok: false,
    });
  });

  it("aceita AF preenchida e normaliza espaços externos", () => {
    expect(validateNfeAfReview(" 2224/2026 ", false)).toEqual({
      ok: true,
      normalizedAfNumber: "2224/2026",
    });
  });

  it("aceita ausência somente quando o operador marca a declaração", () => {
    expect(validateNfeAfReview("", true)).toEqual({ ok: true });
  });

  it("a tela exige a revisão antes do resumo e antes da confirmação", () => {
    expect(entriesSource).toContain("validateNfeAfReview(nfeAfNumber, nfeAfNotApplicable)");
    expect(entriesSource).toContain('id="nfe-af-field"');
    expect(entriesSource).toContain("Esta compra não possui AF");
  });

  it("o número de AF revisado chega ao payload persistido da entrada", () => {
    expect(entriesSource).toContain(
      "purchaseAuthorizationNumber: nfeAfNumber.trim() || undefined",
    );
  });

  it("a declaração de ausência de AF permanece nas observações da entrada", () => {
    expect(entriesSource).toContain(
      "AF não aplicável — declarado pelo operador na conferência.",
    );
  });
});
