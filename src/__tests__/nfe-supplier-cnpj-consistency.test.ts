import { describe, expect, it } from "vitest";
import {
  compareNfeSupplierCnpj,
  nfeSupplierCnpjErrorMessage,
} from "@/lib/nfe-supplier-cnpj";

const STS_ACCESS_KEY =
  "35261019448616000158550010000271851721329263";
const STS_CNPJ = "19448616000158";
const MUNICIPIO_CNPJ = "44723674000190";

describe("conferência do CNPJ do fornecedor com a NF-e", () => {
  it("reconhece o CNPJ da STS extraído da chave de acesso", () => {
    expect(
      compareNfeSupplierCnpj({
        supplierCnpj: STS_CNPJ,
        accessKey: STS_ACCESS_KEY,
      }),
    ).toEqual({
      status: "match",
      supplierCnpj: STS_CNPJ,
      invoiceCnpj: STS_CNPJ,
    });
  });

  it("detecta quando o cadastro do fornecedor contém o CNPJ do destinatário", () => {
    const result = compareNfeSupplierCnpj({
      supplierCnpj: MUNICIPIO_CNPJ,
      accessKey: STS_ACCESS_KEY,
    });
    expect(result.status).toBe("mismatch");
    expect(nfeSupplierCnpjErrorMessage(result)).toContain(
      "não corresponde ao CNPJ do fornecedor cadastrado",
    );
  });

  it("detecta conflito entre o CNPJ da chave e o CNPJ lido do emitente", () => {
    const result = compareNfeSupplierCnpj({
      supplierCnpj: STS_CNPJ,
      accessKey: STS_ACCESS_KEY,
      emitterCnpj: MUNICIPIO_CNPJ,
    });
    expect(result.status).toBe("document_mismatch");
    expect(nfeSupplierCnpjErrorMessage(result)).toContain(
      "Confira a chave e a DANFE/XML",
    );
  });

  it("usa o CNPJ de emitente válido quando a chave não está disponível", () => {
    expect(
      compareNfeSupplierCnpj({
        supplierCnpj: STS_CNPJ,
        emitterCnpj: STS_CNPJ,
      }).status,
    ).toBe("match");
  });

  it("não bloqueia quando o cadastro ainda não tem CNPJ para comparar", () => {
    const result = compareNfeSupplierCnpj({
      supplierCnpj: undefined,
      accessKey: STS_ACCESS_KEY,
    });
    expect(result.status).toBe("supplier_cnpj_missing");
    expect(nfeSupplierCnpjErrorMessage(result)).toBeNull();
  });

  it("não inventa uma comparação quando não há CNPJ fiscal confiável", () => {
    expect(
      compareNfeSupplierCnpj({
        supplierCnpj: STS_CNPJ,
        accessKey: "chave incompleta",
      }).status,
    ).toBe("invoice_cnpj_missing");
  });
});
