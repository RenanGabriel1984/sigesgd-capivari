import { describe, expect, it } from "vitest";
import { normalizeCurrency } from "@/lib/br-validators";

describe("custo unitário da entrada manual", () => {
  it("interpreta 7,80 como sete reais e oitenta centavos", () => {
    expect(normalizeCurrency("7,80")).toBe("7.8");
  });

  it("interpreta o valor com prefixo de moeda", () => {
    expect(normalizeCurrency("R$ 7,80")).toBe("7.8");
  });

  it("preserva separadores de milhar e decimal brasileiros", () => {
    expect(normalizeCurrency("1.234,56")).toBe("1234.56");
  });
});
