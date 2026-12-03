/**
 * Prepara valores de documentos Convex para atravessar a resposta da query
 * e depois serem gravados em JSONB. JSON não possui tipo BigInt; por isso,
 * BigInts recebem uma representação marcada e decimal, sem perda de precisão.
 */
export const BACKUP_BIGINT_MARKER = "__sigesgd_backup_bigint__";

export function normalizeBackupValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    return { [BACKUP_BIGINT_MARKER]: value.toString() };
  }

  if (Array.isArray(value)) {
    return value.map(normalizeBackupValue);
  }

  if (value !== null && typeof value === "object") {
    // Não transformar os bytes: o Convex possui suporte próprio para valores
    // binários, que devem continuar intactos no transporte.
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        normalizeBackupValue(nestedValue),
      ]),
    );
  }

  return value;
}
