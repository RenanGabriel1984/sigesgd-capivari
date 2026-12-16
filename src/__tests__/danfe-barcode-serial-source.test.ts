import { describe, expect, it } from "vitest";
import { selectDanfeAccessKeyBarcode } from "@/lib/danfe-barcode";
import { normalizeAccessKeyBarcode, parseDanfeText } from "@/lib/danfe-ocr";

const NF_15941 = "35261132084616000184550010000159411485208061";
const NF_15940 = "35261132084616000184550010000159401226493811";

describe("DANFE CODE-128 access-key decoding", () => {
  it("accepts only a complete 44-digit key with a valid check digit", () => {
    expect(normalizeAccessKeyBarcode(NF_15941)).toBe(NF_15941);
    expect(normalizeAccessKeyBarcode(NF_15940)).toBe(NF_15940);
    expect(normalizeAccessKeyBarcode(NF_15941.slice(0, 43))).toBeUndefined();
    expect(normalizeAccessKeyBarcode(NF_15941.slice(0, 43) + "0")).toBeUndefined();
  });

  it("selects one valid CODE-128 key and ignores unrelated formats", () => {
    expect(selectDanfeAccessKeyBarcode([
      { format: "qr_code", rawValue: NF_15940 },
      { format: "code_128", rawValue: NF_15941 },
    ])).toEqual({ status: "decoded", accessKey: NF_15941 });
  });

  it("refuses to choose when two distinct valid access keys are detected", () => {
    expect(selectDanfeAccessKeyBarcode([
      { format: "code_128", rawValue: NF_15941 },
      { format: "code_128", rawValue: NF_15940 },
    ])).toEqual({ status: "ambiguous" });
  });

  it("uses the barcode key as authority and preserves an OCR conflict as a warning", () => {
    const parsed = parseDanfeText([
      "NF-e Nº 15940",
      "SÉRIE: 001",
      "CNPJ: 32.084.616/0001-84",
    ].join("\n"), { barcodeAccessKey: NF_15941 });

    expect(parsed.accessKey).toBe(NF_15941);
    expect(parsed.nfeNumber).toBe("15941");
    expect(parsed.series).toBe("001");
    expect(parsed.notes?.accessKey).toContain("OCR da chave divergiu");
  });

  it("can produce fiscal identifiers from the barcode even when OCR returns no text", () => {
    const parsed = parseDanfeText("", { barcodeAccessKey: NF_15941 });

    expect(parsed.accessKey).toBe(NF_15941);
    expect(parsed.nfeNumber).toBe("15941");
    expect(parsed.emitterCnpj).toBe("32.084.616/0001-84");
  });
});
