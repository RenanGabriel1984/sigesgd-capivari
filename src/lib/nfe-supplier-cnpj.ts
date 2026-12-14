import { digitsOnly, isValidAccessKey, isValidCnpj } from "./br-validators";

export type NfeSupplierCnpjCheck =
  | { status: "match"; supplierCnpj: string; invoiceCnpj: string }
  | { status: "mismatch"; supplierCnpj: string; invoiceCnpj: string }
  | { status: "document_mismatch"; supplierCnpj?: string; invoiceCnpj: string; documentCnpj: string }
  | { status: "invalid_supplier_cnpj"; supplierCnpj: string; invoiceCnpj: string }
  | { status: "supplier_cnpj_missing"; invoiceCnpj: string }
  | { status: "invoice_cnpj_missing"; supplierCnpj?: string };

/**
 * Compara o CNPJ do fornecedor selecionado com o CNPJ do emitente da NF-e.
 * A chave válida é a fonte prioritária; o emitente lido do XML/OCR é a
 * segunda fonte. O CNPJ do destinatário nunca participa desta comparação.
 */
export function compareNfeSupplierCnpj(input: {
  supplierCnpj?: string | null;
  accessKey?: string | null;
  emitterCnpj?: string | null;
}): NfeSupplierCnpjCheck {
  const keyDigits = digitsOnly(input.accessKey);
  const keyEmitterCnpj =
    keyDigits.length === 44 && isValidAccessKey(keyDigits)
      ? keyDigits.slice(6, 20)
      : undefined;

  const emitterDigits = digitsOnly(input.emitterCnpj);
  const parsedEmitterCnpj =
    emitterDigits.length === 14 && isValidCnpj(emitterDigits)
      ? emitterDigits
      : undefined;

  const invoiceCnpj = keyEmitterCnpj ?? parsedEmitterCnpj;
  const supplierDigits = digitsOnly(input.supplierCnpj);

  if (keyEmitterCnpj && parsedEmitterCnpj && keyEmitterCnpj !== parsedEmitterCnpj) {
    return {
      status: "document_mismatch",
      supplierCnpj: supplierDigits || undefined,
      invoiceCnpj: keyEmitterCnpj,
      documentCnpj: parsedEmitterCnpj,
    };
  }

  if (!invoiceCnpj) {
    return {
      status: "invoice_cnpj_missing",
      supplierCnpj: supplierDigits || undefined,
    };
  }

  if (!supplierDigits) {
    return { status: "supplier_cnpj_missing", invoiceCnpj };
  }

  if (supplierDigits.length !== 14 || !isValidCnpj(supplierDigits)) {
    return {
      status: "invalid_supplier_cnpj",
      supplierCnpj: supplierDigits,
      invoiceCnpj,
    };
  }

  return supplierDigits === invoiceCnpj
    ? { status: "match", supplierCnpj: supplierDigits, invoiceCnpj }
    : { status: "mismatch", supplierCnpj: supplierDigits, invoiceCnpj };
}

export function nfeSupplierCnpjErrorMessage(
  check: NfeSupplierCnpjCheck,
): string | null {
  switch (check.status) {
    case "mismatch":
      return `O CNPJ do emitente da NF-e (${check.invoiceCnpj}) não corresponde ao CNPJ do fornecedor cadastrado (${check.supplierCnpj}). Corrija o cadastro em Fornecedores ou selecione o fornecedor correto antes de continuar.`;
    case "document_mismatch":
      return `A chave de acesso identifica o emitente pelo CNPJ ${check.invoiceCnpj}, mas o CNPJ lido do emitente no documento é ${check.documentCnpj}. Confira a chave e a DANFE/XML antes de continuar.`;
    case "invalid_supplier_cnpj":
      return `O fornecedor selecionado possui CNPJ inválido (${check.supplierCnpj}). Corrija o cadastro antes de continuar com esta NF-e.`;
    default:
      return null;
  }
}
