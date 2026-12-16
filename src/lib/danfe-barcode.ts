import { normalizeAccessKeyBarcode } from "./danfe-ocr";

export interface DanfeBarcodeDetection {
  rawValue: string;
  format?: string;
}

export type DanfeBarcodeDecodeResult =
  | { status: "decoded"; accessKey: string }
  | { status: "not_found" | "ambiguous" | "error" };

type BrowserBarcodeDetector = {
  detect(source: CanvasImageSource): Promise<DanfeBarcodeDetection[]>;
};

type BrowserBarcodeDetectorConstructor = new (options: {
  formats: string[];
}) => BrowserBarcodeDetector;

/**
 * CODE-128 symbol-width patterns (ISO/IEC 15417), derived from ZXing C++
 * ODCode128Patterns.h. Pattern widths are factual standard data; decoder logic
 * below is local TypeScript so desktop browsers do not depend on BarcodeDetector.
 * Source table: https://github.com/zxing-cpp/zxing-cpp/blob/master/core/src/oned/ODCode128Patterns.h
 */
export const CODE128_PATTERNS: readonly string[] = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 " +
  "112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 " +
  "311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 " +
  "112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 " +
  "122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 " +
  "124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 233111"
).split(" ");

function matchPattern(
  runs: readonly number[],
  offset: number,
  expectedPattern: string,
): { score: number; moduleWidth: number } | undefined {
  if (offset + 6 > runs.length) return undefined;
  const observed = runs.slice(offset, offset + 6);
  const totalObserved = observed.reduce((sum, width) => sum + width, 0);
  if (totalObserved <= 0) return undefined;

  const moduleWidth = totalObserved / 11;
  let totalError = 0;
  for (let index = 0; index < 6; index++) {
    const expected = Number(expectedPattern[index]) * moduleWidth;
    const error = Math.abs(observed[index] - expected);
    // Reject a badly distorted individual bar/space instead of accepting the
    // closest codeword solely because every input has a closest match.
    if (error > moduleWidth * 0.8) return undefined;
    totalError += error;
  }
  return { score: totalError / totalObserved, moduleWidth };
}

function bestCodeword(
  runs: readonly number[],
  offset: number,
): { codeword: number; score: number; moduleWidth: number } | undefined {
  let best: { codeword: number; score: number; moduleWidth: number } | undefined;
  for (let codeword = 0; codeword < CODE128_PATTERNS.length; codeword++) {
    const match = matchPattern(runs, offset, CODE128_PATTERNS[codeword]);
    if (match && (!best || match.score < best.score)) {
      best = { codeword, ...match };
    }
  }
  if (!best || best.score > 0.24) return undefined;
  return best;
}

/**
 * Decodes a Code 128-C scanline already reduced to alternating bar/space run
 * widths, beginning with the first black bar after the quiet zone.
 * It verifies the Code 128 weighted checksum and the NF-e 44-digit DV.
 */
export function decodeCode128CFromRuns(runs: readonly number[]): string | undefined {
  if (runs.length < 6 * 25 + 1) return undefined;

  // A scanline may contain a page rule or a fold artifact before the barcode.
  // Search only even run offsets, where a black start bar can begin.
  for (let startOffset = 0; startOffset <= runs.length - 151; startOffset += 2) {
    const start = bestCodeword(runs, startOffset);
    if (!start || start.codeword !== 105) continue;

    const dataAndChecksum: number[] = [];
    let cursor = startOffset + 6;
    let foundStop = false;

    for (let symbols = 0; symbols < 32 && cursor + 6 <= runs.length; symbols++) {
      // Exactly 22 Code-128-C data pairs plus one weighted checksum have been
      // read. The following symbol must be STOP; some scanned folds damage
      // its bars, so permit only a short terminal region and validate both
      // checksums below before accepting the result.
      if (dataAndChecksum.length === 23) {
        const stop = bestCodeword(runs, cursor);
        if (stop?.codeword === 106) {
          const terminationBar = runs[cursor + 6];
          foundStop =
            terminationBar !== undefined &&
            Math.abs(terminationBar - 2 * stop.moduleWidth) <= stop.moduleWidth * 0.85;
        } else {
          foundStop = runs.length - cursor <= 13;
        }
        break;
      }

      const match = bestCodeword(runs, cursor);
      if (!match) {
        break;
      }

      if (match.codeword === 106) {
        // Code 128 STOP has a seventh, two-module black termination bar.
        const terminationBar = runs[cursor + 6];
        foundStop =
          terminationBar !== undefined &&
          Math.abs(terminationBar - 2 * match.moduleWidth) <= match.moduleWidth * 0.85;
        break;
      }

      if (match.codeword > 102) break;
      dataAndChecksum.push(match.codeword);
      cursor += 6;
    }

    if (!foundStop || dataAndChecksum.length !== 23) continue;

    const checksum = dataAndChecksum[dataAndChecksum.length - 1];
    const dataCodes = dataAndChecksum.slice(0, -1);
    if (dataCodes.length !== 22 || dataCodes.some((value) => value < 0 || value > 99)) {
      continue;
    }

    const expectedChecksum = (
      105 + dataCodes.reduce((sum, value, index) => sum + value * (index + 1), 0)
    ) % 103;
    if (checksum !== expectedChecksum) continue;

    const rawKey = dataCodes.map((value) => String(value).padStart(2, "0")).join("");
    const validKey = normalizeAccessKeyBarcode(rawKey);
    if (validKey) return validKey;
  }

  return undefined;
}

function otsuThreshold(data: Uint8ClampedArray): number {
  const histogram = new Array<number>(256).fill(0);
  const pixels = data.length / 4;
  let totalIntensity = 0;

  for (let index = 0; index < data.length; index += 4) {
    const gray = Math.round(
      0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2],
    );
    histogram[gray]++;
    totalIntensity += gray;
  }

  let backgroundWeight = 0;
  let backgroundIntensity = 0;
  let bestVariance = -1;
  let bestThreshold = 160;

  for (let threshold = 0; threshold < 256; threshold++) {
    backgroundWeight += histogram[threshold];
    if (backgroundWeight === 0) continue;
    const foregroundWeight = pixels - backgroundWeight;
    if (foregroundWeight === 0) break;

    backgroundIntensity += threshold * histogram[threshold];
    const backgroundMean = backgroundIntensity / backgroundWeight;
    const foregroundMean = (totalIntensity - backgroundIntensity) / foregroundWeight;
    const betweenVariance =
      backgroundWeight * foregroundWeight * (backgroundMean - foregroundMean) ** 2;

    if (betweenVariance > bestVariance) {
      bestVariance = betweenVariance;
      bestThreshold = threshold;
    }
  }

  return bestThreshold;
}

function runsFromScanline(
  image: ImageData,
  row: number,
  threshold: number,
): number[] {
  const { width, data } = image;
  let firstBlack = -1;
  for (let x = 0; x < width; x++) {
    const offset = (row * width + x) * 4;
    const gray = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    if (gray <= threshold) {
      firstBlack = x;
      break;
    }
  }
  if (firstBlack < 0) return [];

  const runs: number[] = [];
  let previousBlack = true;
  let runLength = 0;

  for (let x = firstBlack; x < width; x++) {
    const offset = (row * width + x) * 4;
    const gray = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    const isBlack = gray <= threshold;
    if (isBlack === previousBlack) {
      runLength++;
    } else {
      runs.push(runLength);
      runLength = 1;
      previousBlack = isBlack;
    }
  }
  if (runLength > 0) runs.push(runLength);

  while (runs.length > 0 && runs[runs.length - 1] < 1) runs.pop();
  return runs;
}

/**
 * Pure browser fallback: scans multiple horizontal rows of the standard DANFE
 * header crop. It supports desktop Chrome on Windows even where BarcodeDetector
 * is unavailable, and never accepts a partial key or a bad check digit.
 */
export function decodeCode128CFromCanvas(source: HTMLCanvasElement): string | undefined {
  const width = source.width;
  const height = source.height;
  if (width < 200 || height < 100) return undefined;

  const cropX = Math.floor(width * 0.48);
  const cropY = Math.floor(height * 0.035);
  const cropWidth = Math.max(1, width - cropX - Math.floor(width * 0.01));
  const cropHeight = Math.max(1, Math.floor(height * 0.24));
  const context = source.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;

  try {
    const image = context.getImageData(cropX, cropY, cropWidth, cropHeight);
    const threshold = otsuThreshold(image.data);
    const firstRow = Math.floor(cropHeight * 0.22);
    const lastRow = Math.floor(cropHeight * 0.78);
    // Fold/crease artifacts vary row by row; sample every other scanline
    // so at least one clean row can survive even when the barcode is damaged.
    const step = 2;

    for (let row = firstRow; row <= lastRow; row += step) {
      const runs = runsFromScanline(image, row, threshold);
      const key = decodeCode128CFromRuns(runs);
      if (key) return key;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Escolhe uma chave somente quando há exatamente uma chave NF-e válida em
 * leituras CODE-128. Leituras inválidas e formatos diferentes são descartados;
 * duas chaves válidas distintas tornam o resultado ambíguo.
 */
export function selectDanfeAccessKeyBarcode(
  detections: readonly DanfeBarcodeDetection[],
): DanfeBarcodeDecodeResult {
  const keys = new Set<string>();
  for (const detection of detections) {
    if (detection.format && detection.format.toLowerCase() !== "code_128") continue;
    const key = normalizeAccessKeyBarcode(detection.rawValue);
    if (key) keys.add(key);
  }

  if (keys.size === 1) {
    return { status: "decoded", accessKey: [...keys][0] };
  }
  if (keys.size > 1) return { status: "ambiguous" };
  return { status: "not_found" };
}

/**
 * Tenta primeiro a API nativa quando implementada; se não existir ou não
 * decodificar a imagem, usa o decoder CODE-128 local. O OCR continua como
 * último fallback do pipeline, sem converter dígitos duvidosos em chave.
 */
export async function decodeDanfeAccessKeyBarcode(
  source: HTMLCanvasElement,
): Promise<DanfeBarcodeDecodeResult> {
  const host = globalThis as typeof globalThis & {
    BarcodeDetector?: BrowserBarcodeDetectorConstructor;
  };
  const Detector = host.BarcodeDetector;

  if (Detector) {
    try {
      const detector = new Detector({ formats: ["code_128"] });
      const result = selectDanfeAccessKeyBarcode(await detector.detect(source));
      if (result.status === "decoded" || result.status === "ambiguous") return result;
    } catch {
      // A implementação nativa pode não oferecer CODE-128 nesta plataforma.
    }
  }

  const accessKey = decodeCode128CFromCanvas(source);
  return accessKey ? { status: "decoded", accessKey } : { status: "not_found" };
}
