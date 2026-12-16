import { describe, expect, it } from "vitest";
import {
  CODE128_PATTERNS,
  decodeCode128CFromRuns,
  selectDanfeAccessKeyBarcode,
} from "@/lib/danfe-barcode";
import { normalizeAccessKeyBarcode, parseDanfeText } from "@/lib/danfe-ocr";

function makeValidAccessKey(nfeNumber: number, numericCode: number): string {
  const base =
    "35" + "2612" + "11222333000181" + "55" + "001" +
    String(nfeNumber).padStart(9, "0") + "1" +
    String(numericCode).padStart(8, "0");
  if (base.length !== 43) throw new Error("Test access-key fixture must have 43 base digits");

  let sum = 0;
  let weight = 2;
  for (let index = base.length - 1; index >= 0; index--) {
    sum += Number(base[index]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const remainder = sum % 11;
  const checkDigit = remainder === 0 || remainder === 1 ? 0 : 11 - remainder;
  return base + String(checkDigit);
}

function code128RunsForKey(key: string, corruptChecksum = false): number[] {
  const digitPairs = Array.from({ length: 22 }, (_, index) =>
    Number(key.slice(index * 2, index * 2 + 2)),
  );
  const checksum = (
    105 + digitPairs.reduce((sum, value, index) => sum + value * (index + 1), 0)
  ) % 103;
  const codewords = [105, ...digitPairs, corruptChecksum ? (checksum + 1) % 103 : checksum, 106];
  const runs = codewords.flatMap((codeword) =>
    CODE128_PATTERNS[codeword].split("").map(Number),
  );

  // STOP has a seventh, two-module black termination bar.
  runs.push(2);
  // Include a leading page mark and quiet zone; the decoder must find START C.
  return [3, 24, ...runs];
}

const KEY_1 = makeValidAccessKey(1, 1);
const KEY_2 = makeValidAccessKey(2, 2);

describe("DANFE CODE-128 access-key decoding", () => {
  it("accepts only a complete 44-digit key with a valid fiscal check digit", () => {
    expect(KEY_1).toHaveLength(44);
    expect(KEY_2).toHaveLength(44);
    expect(normalizeAccessKeyBarcode(KEY_1)).toBe(KEY_1);
    expect(normalizeAccessKeyBarcode(KEY_2)).toBe(KEY_2);
    expect(normalizeAccessKeyBarcode(KEY_1.slice(0, 43))).toBeUndefined();

    const wrongCheckDigit = KEY_1.slice(0, 43) + String((Number(KEY_1[43]) + 1) % 10);
    expect(normalizeAccessKeyBarcode(wrongCheckDigit)).toBeUndefined();
  });

  it("decodes a Code 128-C stream and verifies its weighted checksum and NF-e DV", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(CODE128_PATTERNS[105]).toBe("211232");
    expect(CODE128_PATTERNS[106]).toBe("233111");
    expect(decodeCode128CFromRuns(code128RunsForKey(KEY_1))).toBe(KEY_1);
  });

  it("rejects a Code 128 stream whose weighted checksum is wrong", () => {
    expect(decodeCode128CFromRuns(code128RunsForKey(KEY_1, true))).toBeUndefined();
  });

  it("selects one valid CODE-128 key and ignores unrelated formats", () => {
    expect(selectDanfeAccessKeyBarcode([
      { format: "qr_code", rawValue: KEY_2 },
      { format: "code_128", rawValue: KEY_1 },
    ])).toEqual({ status: "decoded", accessKey: KEY_1 });
  });

  it("refuses to choose when two distinct valid access keys are detected", () => {
    expect(selectDanfeAccessKeyBarcode([
      { format: "code_128", rawValue: KEY_1 },
      { format: "code_128", rawValue: KEY_2 },
    ])).toEqual({ status: "ambiguous" });
  });

  it("uses the barcode key as authority and preserves an OCR conflict as a warning", () => {
    const parsed = parseDanfeText([
      "Chave de acesso: " + KEY_2,
      "NF-e Nº 2",
      "SÉRIE: 001",
      "CNPJ: 11.222.333/0001-81",
    ].join("\n"), { barcodeAccessKey: KEY_1 });

    expect(parsed.accessKey).toBe(KEY_1);
    expect(parsed.nfeNumber).toBe("1");
    expect(parsed.series).toBe("001");
    expect(parsed.notes?.accessKey).toContain("OCR da chave divergiu");
  });

  it("can produce fiscal identifiers from the barcode even when OCR returns no text", () => {
    const parsed = parseDanfeText("", { barcodeAccessKey: KEY_1 });

    expect(parsed.accessKey).toBe(KEY_1);
    expect(parsed.nfeNumber).toBe("1");
    expect(parsed.emitterCnpj).toBe("11.222.333/0001-81");
  });
});
