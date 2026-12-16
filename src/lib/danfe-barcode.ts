import { normalizeAccessKeyBarcode } from "./danfe-ocr";

export interface DanfeBarcodeDetection {
  rawValue: string;
  format?: string;
}

export type DanfeBarcodeDecodeResult =
  | { status: "decoded"; accessKey: string }
  | { status: "unsupported" | "not_found" | "ambiguous" | "error" };

type BrowserBarcodeDetector = {
  detect(source: CanvasImageSource): Promise<DanfeBarcodeDetection[]>;
};

type BrowserBarcodeDetectorConstructor = new (options: {
  formats: string[];
}) => BrowserBarcodeDetector;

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
 * Usa o BarcodeDetector nativo quando disponível (Chrome/Edge em contexto
 * seguro). O fallback de OCR continua ativo quando o navegador não oferece
 * essa API; nenhum valor parcial é tratado como chave.
 */
export async function decodeDanfeAccessKeyBarcode(
  source: CanvasImageSource,
): Promise<DanfeBarcodeDecodeResult> {
  const host = globalThis as typeof globalThis & {
    BarcodeDetector?: BrowserBarcodeDetectorConstructor;
  };
  const Detector = host.BarcodeDetector;
  if (!Detector) return { status: "unsupported" };

  try {
    const detector = new Detector({ formats: ["code_128"] });
    const detections = await detector.detect(source);
    return selectDanfeAccessKeyBarcode(detections);
  } catch {
    return { status: "error" };
  }
}
