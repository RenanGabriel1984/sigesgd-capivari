/**
 * Validação dos identificadores administrativos na entrada de compra por NF-e.
 * A ausência de AF nunca pode passar despercebida: o operador informa o número
 * ou declara explicitamente que a compra não possui autorização de fornecimento.
 */
export const NFE_AF_REVIEW_REQUIRED_MESSAGE =
  "Informe o número da Autorização de Fornecimento (AF) ou marque que esta compra não possui AF.";

export interface NfeAfReviewResult {
  ok: boolean;
  normalizedAfNumber?: string;
  message?: string;
}

export function validateNfeAfReview(
  afNumber: string | null | undefined,
  noAfDeclared: boolean,
): NfeAfReviewResult {
  const normalizedAfNumber = (afNumber ?? "").trim();
  if (normalizedAfNumber) {
    return { ok: true, normalizedAfNumber };
  }
  if (noAfDeclared) return { ok: true };
  return { ok: false, message: NFE_AF_REVIEW_REQUIRED_MESSAGE };
}
