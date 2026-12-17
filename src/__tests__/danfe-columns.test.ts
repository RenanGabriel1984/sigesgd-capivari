import { describe, expect, it } from "vitest";
import { alignDanfeProductColumnLines, detectHorizontalRuleCenters, detectVerticalRuleColumns, findDanfeProductColumn } from "@/lib/danfe-columns";

describe("DANFE product table column reconstruction", () => {
  it("aligns independent columns into item rows without shifting values", () => {
    const lines = alignDanfeProductColumnLines([
      { column: "code", text: "5483", y: 100, height: 10 },
      { column: "description", text: "COMPUTADOR AMD R5", y: 101, height: 10 },
      { column: "ncm", text: "84715010", y: 100, height: 10 },
      { column: "cst", text: "000", y: 100, height: 10 },
      { column: "cfop", text: "5102", y: 101, height: 10 },
      { column: "unit", text: "UN", y: 100, height: 10 },
      { column: "quantity", text: "15", y: 100, height: 10 },
      { column: "unitValue", text: "2634,98", y: 101, height: 10 },
      { column: "totalValue", text: "39524,70", y: 100, height: 10 },
      { column: "description", text: "SERIE(s): 1051265483086 -", y: 113, height: 9 },
      { column: "description", text: "1051265483087 - 1051265483088", y: 126, height: 9 },
      { column: "code", text: "476", y: 145, height: 10 },
      { column: "description", text: "MOUSE USB", y: 145, height: 10 },
      { column: "ncm", text: "84716053", y: 146, height: 10 },
      { column: "quantity", text: "15", y: 145, height: 10 },
      { column: "unitValue", text: "0,01", y: 145, height: 10 },
      { column: "totalValue", text: "0,15", y: 145, height: 10 },
    ]);

    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("5483 COMPUTADOR AMD R5 84715010 000 5102 UN 15 2634,98 39524,70");
    expect(lines[1]).toBe("SERIE(s): 1051265483086 -");
    expect(lines[2]).toBe("1051265483087 - 1051265483088");
    expect(lines[3]).toContain("476 MOUSE USB 84716053");
  });

  it("does not merge adjacent item rows whose baselines are farther apart", () => {
    const lines = alignDanfeProductColumnLines([
      { column: "code", text: "476", y: 100, height: 10 },
      { column: "description", text: "MOUSE", y: 100, height: 10 },
      { column: "code", text: "5649", y: 121, height: 10 },
      { column: "description", text: "TECLADO", y: 121, height: 10 },
    ]);

    expect(lines).toEqual(["476 MOUSE", "5649 TECLADO"]);
  });
});


describe("DANFE horizontal rule detection", () => {
  it("finds full-width table rules and ignores text-only rows", () => {
    const width = 100;
    const height = 80;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      pixels[i * 4] = 255;
      pixels[i * 4 + 1] = 255;
      pixels[i * 4 + 2] = 255;
      pixels[i * 4 + 3] = 255;
    }

    // Two 2px horizontal table rules spanning 90% of the crop.
    for (const y of [10, 11, 35, 36]) {
      for (let x = 5; x < 95; x++) {
        const offset = (y * width + x) * 4;
        pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
      }
    }
    // A short text line has insufficient horizontal coverage.
    for (let x = 30; x < 45; x++) {
      const offset = (22 * width + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
    }

    expect(detectHorizontalRuleCenters(pixels, width, height)).toEqual([11, 36]);
  });

  it("returns no rules when the crop contains only text and vertical separators", () => {
    const width = 80;
    const height = 40;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = 255;
      pixels[i * 4 + 3] = 255;
    }
    for (let y = 0; y < height; y++) {
      for (const x of [10, 30, 50, 70]) {
        const offset = (y * width + x) * 4;
        pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
      }
    }
    for (let x = 20; x < 35; x++) {
      const offset = (18 * width + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
    }

    expect(detectHorizontalRuleCenters(pixels, width, height)).toEqual([]);
  });
});


describe("DANFE vertical rule detection", () => {
  it("finds table separators and ignores ordinary text strokes", () => {
    const width = 40;
    const height = 30;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = 255;
      pixels[i * 4 + 3] = 255;
    }
    for (const x of [5, 6, 25]) {
      for (let y = 2; y < 28; y++) {
        const offset = (y * width + x) * 4;
        pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
      }
    }
    // A short text stroke does not occupy enough of the row height.
    for (let y = 10; y < 20; y++) {
      const offset = (y * width + 15) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
    }

    expect(detectVerticalRuleColumns(pixels, width, height)).toEqual([6, 25]);
  });
});

describe("DANFE fiscal column assignment", () => {
  const ranges = [
    { column: "code" as const, start: 0.045, end: 0.145 },
    { column: "description" as const, start: 0.145, end: 0.372 },
    { column: "ncm" as const, start: 0.372, end: 0.433 },
  ];

  it("maps observed compact-row coordinates to code, description and financial columns", () => {
    const fallbackRanges = [
      { column: "code" as const, start: 0.015, end: 0.084 },
      { column: "description" as const, start: 0.084, end: 0.300 },
      { column: "ncm" as const, start: 0.300, end: 0.402 },
      { column: "cst" as const, start: 0.402, end: 0.447 },
      { column: "cfop" as const, start: 0.447, end: 0.497 },
      { column: "unit" as const, start: 0.497, end: 0.568 },
      { column: "quantity" as const, start: 0.568, end: 0.645 },
      { column: "unitValue" as const, start: 0.645, end: 0.718 },
      { column: "totalValue" as const, start: 0.718, end: 0.790 },
    ];

    // Word centers measured in the real GDAI row crop after border removal.
    expect(findDanfeProductColumn(0.029, fallbackRanges)).toBe("code");
    expect(findDanfeProductColumn(0.139, fallbackRanges)).toBe("description");
    expect(findDanfeProductColumn(0.377, fallbackRanges)).toBe("ncm");
    expect(findDanfeProductColumn(0.426, fallbackRanges)).toBe("cst");
    expect(findDanfeProductColumn(0.469, fallbackRanges)).toBe("cfop");
    expect(findDanfeProductColumn(0.526, fallbackRanges)).toBe("unit");
    expect(findDanfeProductColumn(0.611, fallbackRanges)).toBe("quantity");
    expect(findDanfeProductColumn(0.680, fallbackRanges)).toBe("unitValue");
    expect(findDanfeProductColumn(0.755, fallbackRanges)).toBe("totalValue");
  });
});
