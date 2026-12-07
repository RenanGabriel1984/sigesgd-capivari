import { describe, expect, it } from "vitest";
import { resolveLegacyLotReference } from "@/lib/legacy-return-lot";

const lots = [
  { _id: "lot-id-001", lotNumber: "LOT-2026-000001" },
  { _id: "lot-id-002", lotNumber: "LOT-2026-000002" },
];

describe("resolução segura de lote em devolução legada", () => {
  it("resolve por ID exato do lote", () => {
    expect(resolveLegacyLotReference(lots, "lot-id-001")).toEqual(lots[0]);
  });

  it("resolve por número exato do lote armazenado na saída antiga", () => {
    expect(resolveLegacyLotReference(lots, "LOT-2026-000001")).toEqual(lots[0]);
  });

  it("retorna null para referência inexistente", () => {
    expect(resolveLegacyLotReference(lots, "lote-inexistente")).toBeNull();
  });

  it("não tenta correspondência parcial nem escolhe lote arbitrariamente", () => {
    expect(resolveLegacyLotReference(lots, "000001")).toBeNull();
    expect(resolveLegacyLotReference(lots, "LOT-2026-00000")).toBeNull();
    expect(resolveLegacyLotReference(lots, "lot-id-00")).toBeNull();
  });

  it("ignora referências vazias ou de tipo inválido", () => {
    expect(resolveLegacyLotReference(lots, "")).toBeNull();
    expect(resolveLegacyLotReference(lots, "   ")).toBeNull();
    expect(resolveLegacyLotReference(lots, null)).toBeNull();
    expect(resolveLegacyLotReference(lots, undefined)).toBeNull();
    expect(resolveLegacyLotReference(lots, 1)).toBeNull();
  });

  it("retorna null quando o número do lote é duplicado ou ambíguo", () => {
    const duplicated = [
      { _id: "lot-id-001", lotNumber: "LOT-DUP" },
      { _id: "lot-id-002", lotNumber: "LOT-DUP" },
    ];
    expect(resolveLegacyLotReference(duplicated, "LOT-DUP")).toBeNull();
    expect(resolveLegacyLotReference(duplicated, "lot-id-001")).toEqual(duplicated[0]);
  });
});
