import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  duplicateInvoiceMessage,
  entryInvoiceFingerprint,
  findDuplicateInvoice,
  normalizeInvoiceNumber,
  normalizeSeries,
  type EntryInvoiceIdentity,
} from "@/lib/entry-duplicates";

const read = (relativePath: string) =>
  readFileSync(resolve(__dirname, "..", "..", relativePath), "utf8");

const ENTRIES_UI = read("src/pages/Entries.tsx");
const ENTRIES_BACKEND = read("src/convex/entries.ts");

describe("anti-duplicidade de NF-e — identidade fiscal", () => {
  const confirmed: EntryInvoiceIdentity = {
    _id: "entry-confirmed",
    entryNumber: "ENT-2026-000004",
    status: "confirmed",
    accessKey: "35261031722206000159550010000043091244290950",
    invoiceNumber: "4309",
    series: "1",
    supplierId: "supplier-lumivally",
  };

  it("prioriza a chave de acesso de 44 dígitos quando ambas as notas têm chave", () => {
    expect(
      findDuplicateInvoice([confirmed], {
        accessKey: "35.2610.317222.060001.595500.1000004309.1244290950",
      }),
    ).toEqual(confirmed);
  });

  it("detecta sem chave por fornecedor + número + série normalizados", () => {
    const legacy = {
      ...confirmed,
      accessKey: undefined,
      invoiceNumber: "00004309",
      series: "001",
    };

    expect(normalizeInvoiceNumber(" 00004309 ")).toBe("4309");
    expect(normalizeSeries("001")).toBe("1");
    expect(
      findDuplicateInvoice([legacy], {
        invoiceNumber: "4309",
        series: "1",
        supplierId: "supplier-lumivally",
      }),
    ).toEqual(legacy);
  });

  it("não confunde o mesmo número/série de fornecedores diferentes", () => {
    expect(
      findDuplicateInvoice([confirmed], {
        invoiceNumber: "4309",
        series: "1",
        supplierId: "supplier-other",
      }),
    ).toBeUndefined();
  });

  it("chaves válidas diferentes continuam sendo documentos diferentes", () => {
    expect(
      findDuplicateInvoice([confirmed], {
        accessKey: "35261031722206000159550010000043091244290951",
        invoiceNumber: "4309",
        series: "1",
        supplierId: "supplier-lumivally",
      }),
    ).toBeUndefined();
  });

  it("ignora entradas estornadas e permite novo registro com histórico preservado", () => {
    expect(
      findDuplicateInvoice([{ ...confirmed, status: "reversed" }], {
        accessKey: confirmed.accessKey,
      }),
    ).toBeUndefined();
  });

  it("a mensagem orienta a reutilizar um rascunho existente", () => {
    expect(
      duplicateInvoiceMessage({ ...confirmed, status: "draft" }, confirmed),
    ).toContain("Confirme o rascunho existente");
  });

  it("gera impressão digital com número e série normalizados", () => {
    expect(
      entryInvoiceFingerprint({
        supplierId: "supplier-lumivally",
        invoiceNumber: "00004309",
        series: "001",
      }),
    ).toBe("nf:4309|ser:1|sup:supplier-lumivally");
  });
});

describe("prévia de duplicidade antes do avanço da conferência DANFE", () => {
  it("mostra o estado de verificação em destaque e bloqueia o avanço até concluir a consulta", () => {
    expect(ENTRIES_UI).toContain("Verificação de duplicidade em andamento");
    expect(ENTRIES_UI).toContain("Aguarde a conferência desta nota fiscal.");

    const handlerStart = ENTRIES_UI.indexOf("const handleAdvanceToSummary = () => {");
    const handlerEnd = ENTRIES_UI.indexOf("const handleDestinationConfirm", handlerStart);
    const handler = ENTRIES_UI.slice(handlerStart, handlerEnd);

    expect(handler).toContain("if (nfeDuplicateCheckEnabled)");
    expect(handler).toContain("if (nfeDuplicate === undefined)");
    expect(handler).toContain("if (nfeDuplicate)");

    const buttonIndex = ENTRIES_UI.indexOf("Avançar para resumo");
    const button = ENTRIES_UI.slice(buttonIndex - 550, buttonIndex + 100);
    expect(button).toContain("disabled=");
    expect(button).toContain("Nota já cadastrada");
    expect(button).toContain("Verificando nota…");
  });
});

describe("anti-duplicidade — integração da interface e backend", () => {
  it("expõe uma consulta somente leitura com a mesma regra usada nas mutations", () => {
    const start = ENTRIES_BACKEND.indexOf("export const checkDuplicate = query({");
    const end = ENTRIES_BACKEND.indexOf("export const get = query({", start);
    expect(start).toBeGreaterThanOrEqual(0);
    const query = ENTRIES_BACKEND.slice(start, end);
    expect(query).toContain("await requireUser(ctx)");
    expect(query).toContain("findExistingInvoice(ctx");
    expect(query).toContain("entryNumber: existing.entryNumber");
    expect(query).toContain("status: existing.status");
  });

  it("usa a verificação antecipada no OCR/XML e na entrada manual", () => {
    expect((ENTRIES_UI.match(/useQuery\(\s*api\.entries\.checkDuplicate/g) ?? []).length).toBe(2);
    expect(ENTRIES_UI).toContain("nfeDuplicateCheckEnabled");
    expect(ENTRIES_UI).toContain("manualDuplicateCheckEnabled");
    expect(ENTRIES_UI).toContain("invoiceNumber: nfNumber.trim()");
    expect(ENTRIES_UI).toContain("invoiceNumber: nfe.number.trim()");
  });

  it("impede a criação pela interface quando a duplicidade foi confirmada", () => {
    const nfeHandlerStart = ENTRIES_UI.indexOf("const handleConfirmImport = async");
    const nfeHandlerEnd = ENTRIES_UI.indexOf("const handleCreateDraft = async", nfeHandlerStart);
    const nfeHandler = ENTRIES_UI.slice(nfeHandlerStart, nfeHandlerEnd);
    expect(nfeHandler).toContain("if (nfeDuplicate)");
    expect(nfeHandler).toContain("setDetailsEntryId(String(nfeDuplicate._id))");
    expect(nfeHandler.indexOf("if (nfeDuplicate)")).toBeLessThan(nfeHandler.indexOf("runEntryImport"));

    const manualHandlerStart = ENTRIES_UI.indexOf("const handleCreateDraft = async");
    const manualHandlerEnd = ENTRIES_UI.indexOf("const handleConfirmEntry", manualHandlerStart);
    const manualHandler = ENTRIES_UI.slice(manualHandlerStart, manualHandlerEnd);
    expect(manualHandler).toContain("if (manualDuplicate)");
    expect(manualHandler).toContain("setDetailsEntryId(String(manualDuplicate._id))");
    expect(manualHandler.indexOf("if (manualDuplicate)")).toBeLessThan(manualHandler.indexOf("runEntryImport"));
  });

  it("mostra status da entrada existente e oferece acesso direto aos detalhes", () => {
    expect(ENTRIES_UI).toContain("Rascunho — ainda não alterou o estoque");
    expect(ENTRIES_UI).toContain("Confirmada — estoque já atualizado");
    expect(ENTRIES_UI).toContain("Abrir entrada existente");
    expect(ENTRIES_UI).toContain("onOpen={() => setDetailsEntryId(String(nfeDuplicate._id))}");
    expect(ENTRIES_UI).toContain("onOpen={() => setDetailsEntryId(String(manualDuplicate._id))}");
  });

  it("mantém a barreira definitiva do backend na criação e na confirmação", () => {
    const createStart = ENTRIES_BACKEND.indexOf("export const create = mutation({");
    const confirmStart = ENTRIES_BACKEND.indexOf("export const confirm = mutation({");
    const create = ENTRIES_BACKEND.slice(createStart, confirmStart);
    const confirm = ENTRIES_BACKEND.slice(confirmStart);
    expect(create).toContain("findExistingInvoice(ctx");
    expect(create).toContain("duplicateInvoiceMessage(existingInvoice");
    expect(confirm).toContain("findExistingInvoice(");
    expect(confirm).toContain("duplicateInvoiceMessage(conflictingInvoice");
  });
});
