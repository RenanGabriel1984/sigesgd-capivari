import { describe, expect, it } from "vitest";
import { formatIsoDateBrazilian } from "./br-validators";

describe("formatIsoDateBrazilian", () => {
  it("exibe datas ISO no padrão brasileiro sem alterar o dia", () => {
    expect(formatIsoDateBrazilian("2026-09-28")).toBe("28/09/2026");
  });

  it("mantém valores não ISO e trata data ausente com segurança", () => {
    expect(formatIsoDateBrazilian("28/09/2026")).toBe("28/09/2026");
    expect(formatIsoDateBrazilian(null)).toBe("—");
    expect(formatIsoDateBrazilian(undefined)).toBe("—");
  });
});
