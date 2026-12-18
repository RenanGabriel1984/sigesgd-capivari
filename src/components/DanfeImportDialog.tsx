"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, ClipboardCopy, FileText, Loader2, ScanLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { resolvedConvexHost } from "@/lib/convex-url";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { cn } from "@/lib/utils";
import {
  digitsOnly,
  formatAccessKeyPrint,
  formatCnpj,
  formatIsoDateBrazilian,
} from "@/lib/br-validators";

import type { DanfeParseResult } from "@/lib/danfe-ocr";
import { reconstructPdfTextLines, extractTextFromPdfStreams } from "@/lib/pdf-text-layer";
import { configurePdfJsWorker } from "@/lib/pdfjs-worker";
import {
  APP_VERSION,
  buildDanfeDiagnostic,
  countTextLines,
  trechoDe,
  type DanfeDiagnostic,
  type DanfeDiagnosticIdentificacao,
  type PdfLayerStage,
} from "@/lib/danfe-diagnostics";
import {
  isDanfeOrientationBetter,
  isDanfeParseBetter,
} from "@/lib/danfe-ocr";
import { decodeDanfeAccessKeyBarcode } from "@/lib/danfe-barcode";
import { alignDanfeProductColumnLines, detectHorizontalRuleCenters, detectVerticalRuleColumns, findDanfeProductColumn, type DanfeProductColumnKey, type DanfeProductColumnLine } from "@/lib/danfe-columns";
import {
  DANFE_REGIONS,
  danfeFieldNotes,
  danfeFieldSummary,
  danfeFieldWarnings,
  hasUsableTextLayer,
  scoreDanfeParseQuality,
  mergeDanfeSources,
  parseDanfeText,
  validateAccessKey44,
  type DanfeRegionReading,
} from "@/lib/danfe-ocr";

export type DanfeImportResult = DanfeParseResult & {
  supplierId?: string;
  file?: { name: string; storageId: string };
};

export interface DanfeImportDialogProps {
  open: boolean;
  onClose: () => void;
  suppliers: Array<{
    _id: string;
    legalName: string;
    cnpj?: string | null;
  }>;
  onImport: (result: DanfeImportResult) => void;
  /** Reabre uma leitura já existente sem limpar OCR, fornecedor ou arquivo. */
  preserveStateOnOpen?: boolean;
  /** Retorna à conferência atual sem reaplicar os dados do OCR. */
  onResumeConference?: (supplierId?: string) => void;
  /** Arquivo original (PDF/imagen) anexado — salvo pela Entrada, nunca aqui. */
  onFile?: (file: File | null) => void;
}

// ─── Pipeline de leitura (camada textual do PDF + OCR de imagem/escaneado) ──
const TARGET_DPI = 300;
const MIN_OCR_WIDTH = 1200;
const MAX_PDF_PAGES = 3;

function isDevEnvironment(): boolean {
  // Build de desenvolvimento/preview: VITE_APP_ENV explícito (o Vite define
  // import.meta.env.DEV=false em qualquer build, inclusive no preview).
  const explicit = String(import.meta.env?.VITE_APP_ENV ?? "").trim().toLowerCase();
  if (["development", "desenvolvimento", "dev", "preview", "preview-deployment"].includes(explicit)) return true;
  return Boolean(import.meta.env?.DEV);
}

/**
 * Ambiente de execução (R31.9 Parte D): `VITE_APP_ENV` explícito quando
 * existir (ex.: "homologacao"); caso contrário, desenvolvimento/produção pelo
 * modo do Vite. Nenhum segredo é lido — apenas rótulos.
 */
function environmentLabel(): "desenvolvimento" | "homologacao" | "producao" {
  const explicit = String(import.meta.env?.VITE_APP_ENV ?? "").trim().toLowerCase();
  if (["homolog", "homologacao", "homologation", "staging"].includes(explicit)) {
    return "homologacao";
  }
  if (["development", "desenvolvimento", "dev", "preview", "preview-deployment"].includes(explicit)) {
    return "desenvolvimento";
  }
  if (["production", "producao", "prod"].includes(explicit)) return "producao";
  return import.meta.env?.DEV ? "desenvolvimento" : "producao";
}

/**
 * Host do deployment Convex EFETIVAMENTE usado por esta build (mesma fonte do
 * cliente em `src/main.tsx`) — produção = deployment oficial; homologação =
 * deployment isolado. Sem chaves/segredos: apenas o host público.
 */
function backendHost(): string | null {
  return resolvedConvexHost;
}

/** Hash do bundle de entrada servido — identificador do build. */
function buildIdFrom(bundle: string | null): string | null {
  const match = bundle?.match(/index-([A-Za-z0-9_-]+)\.js$/);
  return match ? match[1] : null;
}

/**
 * Identificação da execução do diagnóstico: correlaciona o JSON copiado com a
 * revisão do build servido e com a leitura específica (id único por importação).
 */
function identificacaoDiagnostico(): DanfeDiagnosticIdentificacao {
  const bundle =
    typeof document !== "undefined"
      ? (document.querySelector('script[src^="/assets/index-"]')?.getAttribute("src") ?? null)
      : null;
  return {
    diagnosticoId: `danfe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    geradoEm: new Date().toISOString(),
    versaoApp: APP_VERSION,
    modo: isDevEnvironment() ? "desenvolvimento" : "producao",
    bundleEntrada: bundle,
    buildId: buildIdFrom(bundle),
    ambiente: environmentLabel(),
    backendHost: backendHost(),
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
  };
}

/**
 * Captura direta pela câmera: oferecida em DISPOSITIVOS MÓVEIS (telefone/tablet)
 * e em viewports estreitos. No desktop nada é alterado — o anexo de arquivo
 * (PDF/imagem) continua sendo o caminho padrão.
 *
 * O input usa `capture="environment"`: quando o navegador móvel suporta, abre a
 * câmera traseira; quando não suporta, cai automaticamente no seletor de
 * imagens existentes — ou seja, nunca bloqueia o operador.
 */
function supportsCameraCapture(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent ?? "";
  const mobileDevice = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(ua);
  const narrowViewport =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 640px)").matches;
  return mobileDevice || narrowViewport;
}

/**
 * Diagnóstico técnico da importação (seção “Diagnóstico técnico” do diálogo):
 * montado a partir dos valores REAIS de cada etapa desta leitura — pdf.js,
 * fallback dos fluxos de conteúdo, OCR, combinação de textos, parses e objeto
 * final. Sempre disponível na importação (era restrito a uma flag de
 * desenvolvimento e o usuário não conseguia gerar o JSON para correlação).
 * Local e descritivo: nada é gravado nem enviado; texto integral e binário
 * ficam de fora (apenas contagens e trechos limitados).
 */

async function loadImageCanvas(f: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Imagem inválida"));
      element.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas indisponível");
    ctx.drawImage(img, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Cinza + estiramento de contraste antes do OCR (melhora a leitura da DANFE). */
function preprocessForOcr(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;

  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] =
      0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    const value = data[i];
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const range = Math.max(1, max - min);

  for (let i = 0; i < data.length; i += 4) {
    const value = Math.min(255, Math.max(0, Math.round(((data[i] - min) * 255) / range)));
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }

  ctx.putImageData(image, 0, 0);
  return canvas;
}

function upscaleCanvas(
  canvas: HTMLCanvasElement,
  targetWidth: number,
  maximumScale = 3,
): HTMLCanvasElement {
  const scale = Math.min(maximumScale, targetWidth / Math.max(1, canvas.width));
  if (scale <= 1) return canvas;
  const upscaled = document.createElement("canvas");
  upscaled.width = Math.floor(canvas.width * scale);
  upscaled.height = Math.floor(canvas.height * scale);
  const ctx = upscaled.getContext("2d");
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(canvas, 0, 0, upscaled.width, upscaled.height);
  return upscaled;
}

function rotateCanvas(canvas: HTMLCanvasElement, angle: number): HTMLCanvasElement {
  const rotated = document.createElement("canvas");
  const swap = angle === 90 || angle === 270;
  rotated.width = swap ? canvas.height : canvas.width;
  rotated.height = swap ? canvas.width : canvas.height;
  const ctx = rotated.getContext("2d");
  if (!ctx) return canvas;
  ctx.translate(rotated.width / 2, rotated.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return rotated;
}

/**
 * Procura a chave do DANFE sem depender do OCR textual. A leitura é feita em
 * quatro orientações e também em um recorte do cabeçalho; somente uma chave
 * completa e com DV válido é aceita.
 */
async function decodeDanfeBarcodeFromPages(
  canvases: readonly HTMLCanvasElement[],
  onStatus: (status: string) => void,
): Promise<string | undefined> {
  const keys = new Set<string>();
  const rotations = [0, 90, 180, 270] as const;

  for (const [pageIndex, page] of canvases.entries()) {
    for (const angle of rotations) {
      const oriented = angle === 0 ? page : rotateCanvas(page, angle);
      const fullResult = await decodeDanfeAccessKeyBarcode(oriented);
      if (fullResult.status === "decoded") keys.add(fullResult.accessKey);

      if (fullResult.status === "ambiguous") {
        onStatus("O código de barras apresentou mais de uma chave fiscal válida; a identificação ficou pendente para conferência.");
        return undefined;
      }

      if (keys.size > 1) {
        onStatus("Foram encontradas chaves de acesso diferentes no documento; confira a nota antes de avançar.");
        return undefined;
      }
    }
  }

  if (keys.size === 1) {
    const [key] = [...keys];
    onStatus("Código de barras da chave de acesso validado. As outras páginas e orientações não apresentaram outra chave válida.");
    return key;
  }

  onStatus("Código de barras não decodificado; o OCR continua como alternativa para a chave de acesso.");
  return undefined;
}

// ── Assets do OCR: CDN ou própria origem ────────────────────────────────────
// Sem VITE_OCR_ASSETS_BASE o tesseract.js baixa worker, core wasm e o
// traineddata do português do CDN do jsdelivr. Com a variável definida (por
// exemplo "/ocr"), os três vêm da própria origem — requisito da hospedagem
// municipal. scripts/prepare-ocr-assets.mjs gera a pasta de assets.
const OCR_ASSETS_BASE = (
  (import.meta.env as Record<string, string | undefined>).VITE_OCR_ASSETS_BASE ?? ""
)
  .trim()
  .replace(/\/+$/, "");

type DanfeOcrWord = {
  text?: string;
  confidence?: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
};

type DanfeOcrWorker = {
  recognize(image: HTMLCanvasElement): Promise<{
    data?: { text?: string; words?: DanfeOcrWord[] };
  }>;
  setParameters?: (parameters: any) => Promise<unknown>;
  terminate(): Promise<unknown>;
};

interface DanfeOcrOrientationResult {
  text: string;
  canvas: HTMLCanvasElement;
  rotationDegrees: number;
  attempts: Array<{
    rotationDegrees: number;
    score: number;
    validFields: number;
    textCharacters: number;
  }>;
}

async function createDanfeOcrWorker(): Promise<DanfeOcrWorker> {
  const { createWorker } = await import("tesseract.js");
  // gzip:false porque os arquivos locais são servidos sem compressão própria.
  const workerOptions = OCR_ASSETS_BASE
    ? {
        workerPath: `${OCR_ASSETS_BASE}/worker.min.js`,
        corePath: OCR_ASSETS_BASE,
        langPath: OCR_ASSETS_BASE,
        gzip: false,
      }
    : undefined;
  return createWorker("por", undefined, workerOptions);
}

async function runTesseractOcr(
  canvas: HTMLCanvasElement,
  worker: DanfeOcrWorker,
  pageSegMode: "3" | "6" = "3",
): Promise<string> {
  // PSM 6 (bloco uniforme) é aplicado à tabela de produtos e resetado nas
  // demais regiões. Isso evita que um modo de página anterior contamine a leitura.
  await worker.setParameters?.({
    tessedit_pageseg_mode: pageSegMode,
    tessedit_char_whitelist: "",
  });
  const preprocessed = preprocessForOcr(canvas);
  const prepared =
    preprocessed.width < MIN_OCR_WIDTH
      ? upscaleCanvas(preprocessed, MIN_OCR_WIDTH)
      : preprocessed;
  const result = await worker.recognize(prepared);
  return result.data?.text ?? "";
}

/**
 * Avalia sempre as quatro orientações. Uma leitura parcial não é sinal de que
 * a página está na posição correta: a seleção usa campos DANFE validados e
 * coerência matemática dos itens, nunca apenas texto não vazio/tamanho.
 */
async function ocrPageWithBestOrientation(
  canvas: HTMLCanvasElement,
  worker: DanfeOcrWorker,
  onStatus: (status: string) => void,
): Promise<DanfeOcrOrientationResult> {
  const rotations = [0, 90, 180, 270] as const;
  let best:
    | {
        text: string;
        canvas: HTMLCanvasElement;
        rotationDegrees: number;
        score: number;
        parsed: DanfeParseResult;
      }
    | undefined;
  const attempts: DanfeOcrOrientationResult["attempts"] = [];

  onStatus("Lendo a DANFE e corrigindo rotação automaticamente quando necessário…");
  for (const rotationDegrees of rotations) {
    onStatus(`OCR da DANFE: avaliando orientação ${rotationDegrees}°…`);
    const candidateCanvas =
      rotationDegrees === 0 ? canvas : rotateCanvas(canvas, rotationDegrees);
    const text = await runTesseractOcr(candidateCanvas, worker);
    const parsed = parseDanfeText(text);
    const score = scoreDanfeParseQuality(parsed);
    const validFields = danfeFieldSummary(parsed).found;

    attempts.push({
      rotationDegrees,
      score,
      validFields,
      textCharacters: text.length,
    });

    // A rotação deve maximizar primeiro os campos fiscais validados.
    // Só quando duas orientações reconhecem a mesma quantidade de campos a
    // pontuação ponderada por itens/chave e o desempate estrutural decidem.
    const isBetter = !best || isDanfeOrientationBetter(parsed, best.parsed);
    if (isBetter) {
      best = {
        text,
        canvas: candidateCanvas,
        rotationDegrees,
        score,
        parsed,
      };
    }
  }

  // O laço sempre testa 0°, portanto best nunca fica vazio.
  if (!best) throw new Error("Não foi possível avaliar a orientação da DANFE.");
  onStatus(
    best.rotationDegrees === 0
      ? "Orientação original selecionada pela qualidade da leitura."
      : `Orientação corrigida automaticamente: ${best.rotationDegrees}°.`,
  );
  return {
    text: best.text,
    canvas: best.canvas,
    rotationDegrees: best.rotationDegrees,
    attempts,
  };
}

const DANFE_PRODUCT_COLUMN_RANGES: ReadonlyArray<{
  column: DanfeProductColumnKey;
  start: number;
  end: number;
}> = [
  { column: "code", start: 0.045, end: 0.145 },
  { column: "description", start: 0.145, end: 0.372 },
  { column: "ncm", start: 0.372, end: 0.433 },
  { column: "cst", start: 0.433, end: 0.473 },
  { column: "cfop", start: 0.473, end: 0.520 },
  { column: "unit", start: 0.520, end: 0.565 },
  { column: "quantity", start: 0.565, end: 0.628 },
  { column: "unitValue", start: 0.628, end: 0.699 },
  { column: "totalValue", start: 0.699, end: 0.774 },
];

// Geometry observed in the scanned GDAI DANFE compact row crop. The standard
// full-table pass retains the broader standard ranges above; the isolated-row
// fallback uses its own bounds because the scan places code/description and
// the quantity/price baselines slightly left/right of those nominal bounds.
const DANFE_PRODUCT_FALLBACK_COLUMN_RANGES: ReadonlyArray<{
  column: DanfeProductColumnKey;
  start: number;
  end: number;
}> = [
  // Calibrated to the actual product-table crop of the scanned GDAI PDF.
  { column: "code", start: 0.015, end: 0.084 },
  { column: "description", start: 0.084, end: 0.300 },
  { column: "ncm", start: 0.300, end: 0.402 },
  { column: "cst", start: 0.402, end: 0.447 },
  { column: "cfop", start: 0.447, end: 0.497 },
  { column: "unit", start: 0.497, end: 0.568 },
  { column: "quantity", start: 0.568, end: 0.645 },
  { column: "unitValue", start: 0.645, end: 0.718 },
  { column: "totalValue", start: 0.718, end: 0.790 },
];

/**
 * Segunda leitura isolada das células numéricas de linhas compactas.
 *
 * Na DANFE GDAI, as linhas de mouse/teclado são muito baixas: o PSM 6/11
 * frequentemente perde UN, quantidade ou centavos. A leitura por célula usa
 * as coordenadas impressas da própria tabela e whitelist numérica, sem misturar
 * colunas de base de cálculo/alíquotas. O chamador só substitui valores quando
 * quantidade × unitário fecha com o total da mesma linha.
 */
async function ocrDanfeCompactRowCells(
  rowCanvas: HTMLCanvasElement,
  worker: DanfeOcrWorker,
): Promise<DanfeProductColumnLine[]> {
  const cells: Array<{
    column: DanfeProductColumnKey;
    start: number;
    end: number;
    kind: "unit" | "quantity" | "money";
  }> = [
    { column: "unit", start: 0.497, end: 0.568, kind: "unit" },
    { column: "quantity", start: 0.568, end: 0.645, kind: "quantity" },
    { column: "unitValue", start: 0.645, end: 0.718, kind: "money" },
    { column: "totalValue", start: 0.718, end: 0.790, kind: "money" },
  ];
  const knownUnits = new Set([
    "UN", "UND", "UNID", "PC", "PÇ", "CX", "KG", "G", "L", "LT", "ML",
    "MT", "M", "M2", "M3", "PAR", "PCT", "RL", "FD", "KIT",
  ]);
  const moneyPattern = /^(?:\d{1,3}(?:\.\d{3})*,\d{2,6}|\d+[,\.]\d{2,6})$/;
  const output: DanfeProductColumnLine[] = [];

  for (const cell of cells) {
    const left = Math.max(0, Math.floor(rowCanvas.width * cell.start));
    const right = Math.min(rowCanvas.width, Math.ceil(rowCanvas.width * cell.end));
    const cellWidth = right - left;
    if (cellWidth < 4) continue;

    const crop = document.createElement("canvas");
    crop.width = cellWidth;
    crop.height = rowCanvas.height;
    const cropContext = crop.getContext("2d");
    if (!cropContext) continue;
    cropContext.drawImage(
      rowCanvas,
      left,
      0,
      cellWidth,
      rowCanvas.height,
      0,
      0,
      cellWidth,
      rowCanvas.height,
    );

    const preprocessed = preprocessForOcr(crop);
    const prepared = upscaleCanvas(
      preprocessed,
      Math.ceil(preprocessed.width * 4),
      4,
    );
    await worker.setParameters?.({
      tessedit_pageseg_mode: "7",
      preserve_interword_spaces: "1",
      tessedit_char_whitelist:
        cell.kind === "unit" ? "ABCDEFGHIJKLMNOPQRSTUVWXYZÇ" : "0123456789,.",
    });
    const result = await worker.recognize(prepared);
    const raw = result.data?.text ?? "";
    let value: string | undefined;

    if (cell.kind === "unit") {
      const token = raw.toUpperCase().replace(/[^A-ZÇ]/g, "");
      const match = [...knownUnits].sort((a, b) => b.length - a.length).find((unit) => token.includes(unit));
      value = match;
    } else {
      const tokens = (raw.replace(/[OoQ]/g, "0").match(/\d+(?:[,.]\d+)?/g) ?? []);
      if (cell.kind === "quantity") {
        value = tokens
          .filter((token) => /^\d{1,6}$/.test(token) && Number(token) > 0)
          .sort((a, b) => b.length - a.length)[0];
      } else {
        value = tokens.find((token) => moneyPattern.test(token) && Number(token.replace(",", ".")) > 0);
      }
    }

    if (value) output.push({ column: cell.column, text: value, y: 10, height: 10 });
  }

  return output;
}

/**
 * Lê a tabela fiscal como um único bloco para obter caixas de palavras e,
 * em seguida, separa cada palavra pela coluna X impressa na DANFE. As linhas
 * são reconstruídas pela coordenada Y, preservando as linhas de continuação
 * da descrição (incluindo o bloco de seriais) sem deslocar quantidade/preços.
 */
async function ocrDanfeProductColumns(
  canvas: HTMLCanvasElement,
  worker: DanfeOcrWorker,
  region: (typeof DANFE_REGIONS)[number],
): Promise<DanfeRegionReading> {
  const x = Math.max(0, Math.floor(canvas.width * region.x));
  const y = Math.max(0, Math.floor(canvas.height * region.y));
  const width = Math.min(canvas.width - x, Math.floor(canvas.width * region.w));
  const height = Math.min(canvas.height - y, Math.floor(canvas.height * region.h));
  if (width <= 0 || height <= 0) return { text: "" };

  const crop = document.createElement("canvas");
  crop.width = width;
  crop.height = height;
  const cropContext = crop.getContext("2d");
  if (!cropContext) return { text: "" };

  cropContext.drawImage(canvas, x, y, width, height, 0, 0, width, height);
  const preprocessed = preprocessForOcr(crop);
  const prepared =
    preprocessed.width < MIN_OCR_WIDTH
      ? upscaleCanvas(preprocessed, MIN_OCR_WIDTH)
      : preprocessed;
  const scale = prepared.width / crop.width;

  await worker.setParameters?.({
    tessedit_pageseg_mode: "6",
    preserve_interword_spaces: "1",
    tessedit_char_whitelist: "",
  });
  const result = await worker.recognize(prepared);
  const words = result.data?.words ?? [];

  const columnLines: DanfeProductColumnLine[] = [];
  for (const word of words) {
    const text = word.text?.trim();
    const bbox = word.bbox;
    if (!text || !bbox) continue;

    const centerX = ((bbox.x0 + bbox.x1) / 2) / prepared.width;
    const layout = DANFE_PRODUCT_COLUMN_RANGES.find(
      (candidate) => centerX >= candidate.start && centerX < candidate.end,
    );
    if (!layout) continue;

    columnLines.push({
      column: layout.column,
      text,
      y: y + ((bbox.y0 + bbox.y1) / 2) / scale,
      height: Math.max(1, (bbox.y1 - bbox.y0) / scale),
    });
  }

  const columnText = columnLines.length
    ? alignDanfeProductColumnLines(columnLines, Math.max(7, 9 / scale)).join("\n")
    : result.data?.text?.trim() ?? "";

  // A long serial-number block beside short product rows can make Tesseract's
  // PSM 6 skip a compact row (observed with product 476 in the real GDAI PDF).
  // Detect the table's horizontal rules and OCR only short row bands separately.
  // The fallback is appended only when it contributes a product code missing
  // from the column pass, so it cannot duplicate items already extracted.
  const primaryParsed = parseDanfeText(columnText);
  const bestItemByCode = new Map(
    primaryParsed.items
      .filter((item) => item.code)
      .map((item) => [item.code, item]),
  );
  const supersededPrimaryLines = new Set<string>();
  const normalizeItemLine = (line: string) => line.trim().replace(/\s+/g, " ").toLowerCase();
  const itemReadQuality = (item: (typeof primaryParsed.items)[number]) =>
    Number(item.quantity > 0) +
    Number(Boolean(item.unit)) +
    Number(item.unitValue > 0) +
    Number(item.totalValue > 0) +
    Number(Boolean(item.description?.trim())) +
    Number(Boolean(item.ncm));
  const supplementalRows: string[] = [];
  try {
    const rules = detectHorizontalRuleCenters(
      cropContext.getImageData(0, 0, width, height).data,
      width,
      height,
      { darkThreshold: 150, minimumCoverage: 0.5, xInset: 0.01, mergeGap: 2 },
    );

    // Process both enclosed bands and the trailing band. In this scanned DANFE
    // the keyboard line is tall (large blank tax cells) and reaches the bottom
    // of the product crop, so it has no lower rule inside the crop.
    const bands: Array<{ top: number; bottom: number }> = [];
    for (let index = 0; index < rules.length - 1; index++) {
      bands.push({ top: rules[index], bottom: rules[index + 1] });
    }
    if (rules.length) bands.push({ top: rules[rules.length - 1], bottom: height - 2 });

    for (const band of bands) {
      const bandHeight = band.bottom - band.top;
      if (bandHeight < 22 || bandHeight > height * 0.55) continue;

      const top = band.top + 4;
      const bottom = band.bottom - 4;
      const rowHeight = bottom - top;
      if (rowHeight < 14) continue;

      const rowCrop = document.createElement("canvas");
      rowCrop.width = width;
      rowCrop.height = rowHeight;
      const rowContext = rowCrop.getContext("2d");
      if (!rowContext) continue;
      rowContext.drawImage(crop, 0, top, width, rowHeight, 0, 0, width, rowHeight);

      // Remove continuous table borders before OCR. Without this, the left
      // border is frequently read as an extra leading digit (1476 vs 476).
      const rowPixels = rowContext.getImageData(0, 0, width, rowHeight);
      const verticalRules = detectVerticalRuleColumns(
        rowPixels.data,
        width,
        rowHeight,
        { darkThreshold: 140, minimumCoverage: 0.78, yInset: 0.08, mergeGap: 1 },
      );
      for (const ruleX of verticalRules) {
        for (let dx = -2; dx <= 2; dx++) {
          const xToClear = ruleX + dx;
          if (xToClear < 0 || xToClear >= width) continue;
          for (let rowY = 0; rowY < rowHeight; rowY++) {
            const offset = (rowY * width + xToClear) * 4;
            rowPixels.data[offset] = 255;
            rowPixels.data[offset + 1] = 255;
            rowPixels.data[offset + 2] = 255;
            rowPixels.data[offset + 3] = 255;
          }
        }
      }
      rowContext.putImageData(rowPixels, 0, 0);

      const rowPreprocessed = preprocessForOcr(rowCrop);
      const desiredScale = Math.min(3, Math.max(1, 144 / rowHeight));
      const rowPrepared = upscaleCanvas(
        rowPreprocessed,
        Math.ceil(rowPreprocessed.width * desiredScale),
      );
      const rowScale = rowPrepared.width / rowCrop.width;
      // Compact horizontal-rule bands are a single fiscal item row. Normalize
      // their Y coordinate so PSM 11 and PSM 6 bboxes with slightly different
      // baselines still assemble into one line; tall serial rows retain Y data.
      const compactSingleLineBand = bandHeight <= height * 0.16;

      const runRowRecognition = async (pageSegMode: "6" | "11") => {
        await worker.setParameters?.({
          tessedit_pageseg_mode: pageSegMode,
          preserve_interword_spaces: "1",
          tessedit_char_whitelist: "",
        });
        return worker.recognize(rowPrepared);
      };

      // PSM 11 separates noisy table cells better for short rows and currency;
      // PSM 6 often recovers compact unit cells (e.g. OCR "GUN" for "UN").
      const sparseResult = await runRowRecognition("11");
      const denseResult = await runRowRecognition("6");
      const rowColumnLines: DanfeProductColumnLine[] = [];
      const seenColumns = new Set<DanfeProductColumnKey>();

      const collectColumnWords = (
        result: Awaited<ReturnType<typeof runRowRecognition>>,
        fillMissingColumnsOnly: boolean,
      ) => {
        for (const word of result.data?.words ?? []) {
          let text = word.text?.trim();
          const bbox = word.bbox;
          if (!text || !bbox) continue;
          // Remove only OCR punctuation stuck to word edges (e.g. '"MOUSE',
          // '(84716053', '0,01!'); internal punctuation in product codes and
          // descriptions remains untouched.
          text = text
            .replace(/^[\][\[(){}|"'\x60´^~*#%&@!?:;<=.,\\/-]+/, "")
            .replace(/[\][\[(){}|"'\x60´^~*#%&@!?:;<=.,\\/-]+$/, "");
          if (!text) continue;

          const centerX = ((bbox.x0 + bbox.x1) / 2) / rowPrepared.width;
          const column = findDanfeProductColumn(
            centerX,
            DANFE_PRODUCT_FALLBACK_COLUMN_RANGES,
            false,
          );
          if (!column) continue;
          if (fillMissingColumnsOnly && seenColumns.has(column)) continue;
          // Currency columns must contain a numeric OCR token. PSM 11 can
          // emit a stray "E"/vertical-stroke artifact beside 0,01; keeping it
          // between unit price and total prevents the parser's value window
          // from validating the row.
          if (
            (column === "quantity" || column === "unitValue" || column === "totalValue") &&
            !/^\d+(?:[.,]\d+)?$/.test(text)
          ) continue;

          // The isolated unit cell is "UN" on the page; in PSM 6 the left
          // table stroke is sometimes attached as "GUN". Drop only that
          // single leading OCR glyph in the known unit column.
          if (column === "unit" && /^GUN$/i.test(text)) text = "UN";

          rowColumnLines.push({
            column,
            text,
            y: compactSingleLineBand
              ? 10
              : ((bbox.y0 + bbox.y1) / 2) / rowScale,
            height: compactSingleLineBand
              ? 10
              : Math.max(1, (bbox.y1 - bbox.y0) / rowScale),
          });
          seenColumns.add(column);
        }
      };

      collectColumnWords(sparseResult, false);
      collectColumnWords(denseResult, true);

      // As linhas compactas (mouse/teclado) recebem uma segunda leitura por
      // célula: unidade, quantidade, valor unitário e total. Quando o trio
      // numérico fecha aritmeticamente, substitui tokens livres/ruidosos da
      // mesma coluna; sem fechamento, só preenche o que estava ausente.
      const hasCompactItemIdentity =
        compactSingleLineBand &&
        rowColumnLines.some((line) => line.column === "code" && /^\d{3,6}$/.test(line.text)) &&
        rowColumnLines.some((line) => line.column === "description" && /[A-Za-zÀ-ÿ]{3}/.test(line.text));
      if (hasCompactItemIdentity) {
        const cellReads = await ocrDanfeCompactRowCells(rowPrepared, worker);
        const readByColumn = new Map(cellReads.map((line) => [line.column, line.text]));
        const quantityText = readByColumn.get("quantity");
        const unitValueText = readByColumn.get("unitValue");
        const totalValueText = readByColumn.get("totalValue");
        const quantity = quantityText ? Number(quantityText) : 0;
        const parseCellMoney = (raw: string | undefined): number => {
          if (!raw) return 0;
          const token = raw.replace(/\s+/g, "");
          if (token.includes(",")) {
            return Number(token.replace(/\./g, "").replace(",", "."));
          }
          // OCR pode devolver 2634.98 (ponto decimal) ou 2.634.98
          // (milhar e decimal com pontos). Preserva o último ponto como decimal.
          if (/^\d{1,3}(?:\.\d{3})+\.\d{2,6}$/.test(token)) {
            return Number(token.replace(/\.(?=\d{2,6}$)/, ",").replace(/\./g, "").replace(",", "."));
          }
          return Number(token);
        };
        const unitValue = parseCellMoney(unitValueText);
        const totalValue = parseCellMoney(totalValueText);
        const arithmeticCloses =
          quantity > 0 &&
          unitValue > 0 &&
          totalValue > 0 &&
          Math.abs(quantity * unitValue - totalValue) <=
            Math.max(0.011, quantity * unitValue * 0.005);

        if (arithmeticCloses) {
          const fiscalCells = new Set<DanfeProductColumnKey>([
            "unit",
            "quantity",
            "unitValue",
            "totalValue",
          ]);
          for (let index = rowColumnLines.length - 1; index >= 0; index--) {
            if (fiscalCells.has(rowColumnLines[index].column)) rowColumnLines.splice(index, 1);
          }
          rowColumnLines.push(...cellReads);
          for (const line of cellReads) seenColumns.add(line.column);
        } else {
          for (const line of cellReads) {
            if (seenColumns.has(line.column)) continue;
            rowColumnLines.push(line);
            seenColumns.add(line.column);
          }
        }
      }

      const alignedRowText = rowColumnLines.length
        ? alignDanfeProductColumnLines(rowColumnLines, Math.max(7, 9 / rowScale)).join("\n")
        : "";
      const rowCandidates = [
        alignedRowText,
        sparseResult.data?.text?.trim() ?? "",
        denseResult.data?.text?.trim() ?? "",
      ].filter(Boolean);

      for (const rowText of rowCandidates) {
        const rowParsed = parseDanfeText(
          `DADOS DOS PRODUTOS / SERVICOS\n${rowText}`,
        );
        const improvedItems = rowParsed.items.filter((item) => {
          if (!item.code) return false;
          const current = bestItemByCode.get(item.code);
          if (!current) {
            bestItemByCode.set(item.code, item);
            return true;
          }

          // A partial first-pass line must not suppress a more complete
          // isolated-row read. Replace its raw line rather than appending a
          // duplicate product with the same supplier code.
          if (itemReadQuality(item) > itemReadQuality(current)) {
            if (current.rawLine) {
              supersededPrimaryLines.add(normalizeItemLine(current.rawLine));
            }
            bestItemByCode.set(item.code, item);
            return true;
          }
          return false;
        });
        if (!improvedItems.length) continue;

        supplementalRows.push(rowText);
        break;
      }
    }
  } catch {
    // A canvas without readable pixel data must not abort the original OCR.
    // The primary column extraction remains available as a safe fallback.
  }

  const primaryWithoutSuperseded = supersededPrimaryLines.size
    ? columnText
        .split("\n")
        .filter((line) => !supersededPrimaryLines.has(normalizeItemLine(line)))
        .join("\n")
    : columnText;
  // Cada linha mantém a origem da PASSAGEM que a leu: a leitura principal por
  // colunas e cada leitura suplementar por faixa da mesma região ficam com
  // origens distintas (`regiao:<n>#principal` × `#suplementar:<k>`) para que
  // o parser possa combinar leituras alternativas da mesma linha física sem
  // fundir duas linhas legítimas repetidas da DANFE.
  const primaryLines = primaryWithoutSuperseded
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => ({ text, origin: "principal" }));
  const supplementalLines = supplementalRows.flatMap((rowText, passIndex) =>
    rowText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text) => ({ text, origin: `suplementar:${passIndex}` })),
  );
  const labeledLines = [...primaryLines, ...supplementalLines];
  return {
    text: labeledLines.map((line) => line.text).join("\n"),
    lineOrigins: labeledLines.map((line) => line.origin),
  };
}

async function ocrDanfeRegions(
  canvas: HTMLCanvasElement,
  worker: DanfeOcrWorker,
  onStatus: (status: string) => void,
): Promise<DanfeRegionReading[]> {
  onStatus("OCR por regiões da DANFE…");
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  const texts: string[] = [];
  const regionReadings: DanfeRegionReading[] = [];

  for (const region of DANFE_REGIONS) {
    if (region.key === "produtos") {
      onStatus("Lendo tabela por colunas e alinhando linhas da DANFE…");
      const columnReading = await ocrDanfeProductColumns(canvas, worker, region);
      texts.push(columnReading.text.trim());
      regionReadings.push({ ...columnReading, text: columnReading.text.trim() });
      continue;
    }

    const x = Math.max(0, Math.floor(canvas.width * region.x));
    const y = Math.max(0, Math.floor(canvas.height * region.y));
    const width = Math.min(canvas.width - x, Math.floor(canvas.width * region.w));
    const height = Math.min(canvas.height - y, Math.floor(canvas.height * region.h));
    if (width <= 0 || height <= 0) continue;
    const crop = document.createElement("canvas");
    crop.width = width;
    crop.height = height;
    const cropCtx = crop.getContext("2d");
    if (!cropCtx) continue;
    cropCtx.drawImage(canvas, x, y, width, height, 0, 0, width, height);
    const pageSegMode = region.key.startsWith("produtos") ? "6" : "3";
    const text = await runTesseractOcr(crop, worker, pageSegMode);
    // Mantém um slot por região, inclusive quando vazio: o índice precisa
    // continuar alinhado a DANFE_REGIONS para o diagnóstico indicar se a falha
    // ocorreu no cabeçalho, emitente, destinatário, produtos ou totais.
    texts.push(text.trim());
  }

  // Recompõe a ordem por região: a tabela de produtos entra com a leitura
  // estruturada (origens por passagem); as demais, com o texto simples.
  let productReadingIndex = 0;
  return DANFE_REGIONS.slice(0, texts.length).map((region, index) =>
    region.key === "produtos"
      ? regionReadings[productReadingIndex++] ?? { text: texts[index] ?? "" }
      : { text: texts[index] ?? "" },
  );
}

/**
 * Extração da camada de texto de um PDF anexado — função EXPORTADA para o
 * teste de regressão exercitar exatamente o código que roda na tela (o pdf.js
 * desanexa o ArrayBuffer; uma reimplementação no teste não pega esse defeito).
 * Devolve também o estágio REAL da extração para o “Diagnóstico técnico”.
 */
export async function extractPdfTextLayer(
  f: File,
): Promise<{ text: string; stage: PdfLayerStage }> {
  const stage: PdfLayerStage = {
    pdfjsExecutado: false,
    paginas: null,
    itensTextoPdfjs: null,
    bufferDisponivelAposPdfjs: null,
    erroPdfjs: null,
    fallbackExecutado: false,
    fallbackCaracteres: null,
    fallbackLinhas: null,
    fallbackErro: null,
    fonteDoTexto: "nenhuma",
    camadaCaracteres: 0,
    camadaLinhas: 0,
  };
  const pdfjs = configurePdfJsWorker(await import("pdfjs-dist"));

  const data = await f.arrayBuffer();
  // DEFEITO REAL COMPROVADO: o pdf.js TRANSFERE o ArrayBuffer para o worker
  // (navegador e bun) e o buffer original fica DESANEXADO — após
  // getTextContent(), data.byteLength === 0 e "new Uint8Array(data)" chega a
  // lançar "Buffer is already detached". O fallback lia esse buffer vazio,
  // devolvia 0 caracteres e a camada de texto do PDF era DESCARTADA: o fluxo
  // caía todo no OCR, que devolve só os campos numéricos (6/10, razões
  // sociais em branco e zero itens — o sintoma real da DANFE Incotech).
  // A cópia é feita ANTES de entregar o buffer ao pdf.js.
  const snapshot = new Uint8Array(data.slice(0));
  let text = "";
  let pdfjsUtilizavel = false;
  try {
    const doc = await pdfjs.getDocument({ data }).promise;
    stage.pdfjsExecutado = true;
    stage.paginas = doc.numPages;
    const pages: string[] = [];
    let itensTexto = 0;
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      itensTexto += content.items.length;
      // Linhas visuais reconstruídas por coordenada Y: o parser é orientado a
      // linhas (seções, razões sociais e itens). Colar os fragmentos em UMA
      // linha por página perdia emitente/destinatário e itens — só os campos
      // numéricos sobreviviam (regressão real da DANFE Incotech no PDF).
      const positioned = content.items.flatMap((item) =>
        "str" in item && typeof item.str === "string" && item.str
          ? [{ str: item.str, x: item.transform?.[4] ?? 0, y: item.transform?.[5] ?? 0 }]
          : [],
      );
      pages.push(reconstructPdfTextLines(positioned));
    }
    stage.itensTextoPdfjs = itensTexto;
    // Disponibilidade do buffer ORIGINAL após a chamada ao pdf.js (no navegador
    // o worker consome o ArrayBuffer; o diagnóstico registra o valor real).
    stage.bufferDisponivelAposPdfjs = data.byteLength > 0;
    text = pages.join("\n");
    pdfjsUtilizavel = hasUsableTextLayer(text);
  } catch (err) {
    // pdf.js não conseguiu ler (PDF corrompido/instalado incompleto): o
    // fallback dos fluxos de conteúdo abaixo continua tentando — o texto que
    // está literalmente no arquivo não é descartado por falha do pdf.js.
    stage.erroPdfjs = String(err);
    try {
      stage.bufferDisponivelAposPdfjs = data.byteLength > 0;
    } catch {
      stage.bufferDisponivelAposPdfjs = null;
    }
    text = "";
  }
  if (!pdfjsUtilizavel) {
    // PDFs com operadores de conteúdo malformados (Tm/Tf inválidos) fazem o
    // pdfjs devolver ZERO itens mesmo com camada de texto completa no arquivo.
    // Fallback: os próprios operadores de texto (Tj/TJ) dos fluxos de conteúdo
    // são lidos diretamente — só o que está literalmente no documento.
    stage.fallbackExecutado = true;
    try {
      const raw = await extractTextFromPdfStreams(snapshot);
      stage.fallbackCaracteres = raw.length;
      stage.fallbackLinhas = countTextLines(raw);
      if (hasUsableTextLayer(raw)) {
        text = raw;
        stage.fonteDoTexto = "fluxos-de-conteudo";
      }
    } catch (err) {
      stage.fallbackErro = String(err);
    }
  } else {
    stage.fonteDoTexto = "camada-pdfjs";
  }
  if (stage.fonteDoTexto === "nenhuma") text = "";
  stage.camadaCaracteres = text.length;
  stage.camadaLinhas = countTextLines(text);
  return { text, stage };
}

async function rasterizePdfPages(f: File): Promise<HTMLCanvasElement[]> {
  const pdfjs = configurePdfJsWorker(await import("pdfjs-dist"));

  const data = await f.arrayBuffer();
  const doc = await pdfjs.getDocument({ data }).promise;
  const canvases: HTMLCanvasElement[] = [];
  const pages = Math.min(doc.numPages, MAX_PDF_PAGES);

  for (let pageNumber = 1; pageNumber <= pages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: TARGET_DPI / 72 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport }).promise;
    canvases.push(canvas);
  }

  return canvases;
}

export type DanfeReadResult = { parsed: DanfeParseResult; diagnostic: DanfeDiagnostic };

/** Falha na leitura que preserva o diagnóstico parcial das etapas executadas. */
export class DanfeReadError extends Error {
  readonly diagnostic: DanfeDiagnostic;
  constructor(message: string, diagnostic: DanfeDiagnostic) {
    super(message);
    this.name = "DanfeReadError";
    this.diagnostic = diagnostic;
  }
}

/**
 * Leitura de um DANFE anexada — EXPORTADA para os testes cobrirem o caminho
 * real da tela, inclusive a montagem do “Diagnóstico técnico”.
 */
export async function readDanfeFile(
  f: File,
  onStatus: (status: string) => void,
): Promise<DanfeReadResult> {
  const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
  const formato: "pdf" | "imagem" | "desconhecido" = isPdf
    ? "pdf"
    : /^image\//.test(f.type || "")
      ? "imagem"
      : "desconhecido";
  let rawText = "";
  let pageOcrText = "";
  const regionTexts: string[] = [];
  const regionReadings: DanfeRegionReading[] = [];
  const erros: string[] = [];
  let layerStage: PdfLayerStage | null = null;
  let hasLayer = false;
  let parsedLayer: DanfeParseResult | undefined;
  let parsedOcr: DanfeParseResult | undefined;
  let final: DanfeParseResult | undefined;
  let escolhido: "camada" | "ocr" | null = null;
  let mergedOcr = "";
  let layerMissingCore = false;
  let needsOcr = false;
  let comparisonBetter = false;
  let motivoDecisaoOcr = "Decisão de OCR ainda não registrada.";
  const orientationPages: Array<{
    pagina: number;
    rotacaoSelecionadaGraus: number;
    tentativas: Array<{ rotacaoGraus: number; pontuacao: number; camposValidos: number; caracteresTexto: number }>;
  }> = [];

  const somaDosTextos = (parts: readonly string[]) => ({
    caracteres: parts.reduce((n, t) => n + t.length, 0),
    linhas: parts.reduce((n, t) => n + countTextLines(t), 0),
  });

  /** Diagnóstico das etapas REALMENTE executadas até aqui (sucesso ou falha). */
  const montarDiagnostico = (): DanfeDiagnostic =>
    buildDanfeDiagnostic({
      identificacao: identificacaoDiagnostico(),
      arquivo: {
        nome: f.name,
        tipo: f.type || "(sem tipo informado)",
        tamanhoBytes: f.size,
        formato,
      },
      pdf: layerStage ?? undefined,
      imagem:
        formato === "imagem"
          ? {
              ocrExecutado: needsOcr,
              motivoDecisao: motivoDecisaoOcr,
              textoPaginaCaracteres: pageOcrText.length,
              textoPaginaLinhas: countTextLines(pageOcrText),
              regioesQuantidade: regionTexts.length,
              regioesCaracteres: somaDosTextos(regionTexts).caracteres,
              regioesLinhas: somaDosTextos(regionTexts).linhas,
            }
          : undefined,
      orientacao: { paginas: orientationPages },
      decisaoOcr: { executado: needsOcr, motivo: motivoDecisaoOcr },
      fontesTexto: [
        {
          nome: isPdf
            ? "camada de texto do PDF (pdf.js + fallback dos fluxos de conteúdo)"
            : "texto da página (fonte inexistente em imagem)",
          caracteres: rawText.length,
          linhas: countTextLines(rawText),
          ...trechoDe(rawText),
        },
        {
          nome: "OCR página inteira (tesseract.js)",
          caracteres: pageOcrText.length,
          linhas: countTextLines(pageOcrText),
          ...trechoDe(pageOcrText),
        },
        {
          nome: "OCR regiões da DANFE (tesseract.js)",
          ...somaDosTextos(regionTexts),
          ...trechoDe(regionTexts.join("\n")),
        },
        {
          nome: "texto combinado (mergeDanfeTexts) — entrada do parse",
          caracteres: mergedOcr.length,
          linhas: countTextLines(mergedOcr),
          ...trechoDe(mergedOcr),
        },
      ],
      fontesTextoCompletas: {
        camada: rawText || null,
        pageOcr: pageOcrText || null,
        regionOcr: regionTexts.length ? regionTexts.map((t) => t ?? null) : [],
        mergedOcr: mergedOcr || null,
      },
      textoUtilizadoPor: hasLayer && !needsOcr ? "camada" : mergedOcr ? "ocr" : "nenhuma",
      parses: { camada: parsedLayer, ocr: parsedOcr, escolhido },
      decisoesConectoras: {
        hasLayer,
        layerMissingCore,
        needsOcr,
        parsedLayer,
        parsedOcr,
        comparisonBetter,
      },
      final,
      estadoInterface: {
        transformacoes: [
          "Nenhuma transformação: o parse final é exibido sem alteração (setParsed) e enviado em onImport como {...parsed, supplierId}.",
        ],
      },
      erros,
    });

  try {
    if (isPdf) {
      onStatus("Lendo a camada de texto do PDF…");
      try {
        const leitura = await extractPdfTextLayer(f);
        rawText = leitura.text;
        layerStage = leitura.stage;
      } catch (err) {
        // Falha da extração (ex.: pdf.js indisponível) é registrada com a
        // mensagem real e o fluxo segue para OCR — nunca mascarada.
        erros.push(`Extração da camada de texto falhou: ${String(err)}`);
        rawText = "";
      }
    }

    hasLayer = hasUsableTextLayer(rawText);
    parsedLayer = parseDanfeText(rawText || "");
    // Camada textual NUMÉRICA sem nomes nem itens (texto parcial de PDF): o OCR
    // complementar é executado TAMBÉM e os dois parses entram na comparação —
    // um parse pobre da camada nunca descarta dados válidos que o OCR conseguiu
    // ler, e a camada permanece disponível como alternativa.
    layerMissingCore =
      !hasLayer || (parsedLayer.items.length === 0 && !parsedLayer.emitterName && !parsedLayer.receiverName);
    needsOcr = !hasLayer || layerMissingCore;
    motivoDecisaoOcr = !hasLayer
      ? isPdf
        ? "Camada de texto ausente ou não utilizável no PDF — OCR executado sobre a página rasterizada."
        : "Arquivo de imagem: OCR é a única fonte de texto."
      : layerMissingCore
        ? "Camada presente, mas sem itens e sem razões sociais — OCR complementar executado para não descartar dados."
        : "Camada de texto com itens/razões sociais utilizáveis — OCR não executado.";
    // A rasterização também é necessária para ler o código de barras quando o
    // PDF já possui camada textual utilizável. Isso não força OCR adicional.
    let canvases: HTMLCanvasElement[] = [];
    try {
      canvases = isPdf
        ? await rasterizePdfPages(f)
        : formato === "imagem"
          ? [await loadImageCanvas(f)]
          : [];
    } catch (barcodeRasterError) {
      // Barcode é uma fonte adicional. Um PDF cuja camada textual já é
      // utilizável não pode falhar só porque a rasterização do código de
      // barras não está disponível neste ambiente (por exemplo, worker PDF.js
      // ausente em testes). Nessa situação, a chave continua vindo do texto
      // validado e a falha opcional não contamina o diagnóstico como erro fatal.
      // Quando OCR é necessário, a rasterização continua obrigatória.
      if (needsOcr) {
        erros.push(`Rasterização da DANFE necessária para OCR/barcode falhou: ${String(barcodeRasterError)}`);
        throw barcodeRasterError;
      }
      onStatus("A camada de texto do PDF está disponível; leitura do código de barras não executada neste ambiente.");
    }
    const barcodeAccessKey = canvases.length
      ? await decodeDanfeBarcodeFromPages(canvases, onStatus)
      : undefined;
    if (barcodeAccessKey) {
      parsedLayer = parseDanfeText(rawText || "", { barcodeAccessKey });
    }

    if (needsOcr) {
      onStatus(
        isPdf
          ? layerMissingCore
            ? "Camada de texto sem itens/razões sociais — executando OCR complementar (tesseract.js)…"
            : "PDF escaneado — rasterizando a 300 DPI e executando OCR (tesseract.js)…"
          : "Imagem da DANFE — executando OCR (tesseract.js)…",
      );
      const worker = await createDanfeOcrWorker();
      try {
        for (const [index, canvas] of canvases.entries()) {
          const orientation = await ocrPageWithBestOrientation(canvas, worker, onStatus);
          pageOcrText += `\n${orientation.text}`;
          orientationPages.push({
            pagina: index + 1,
            rotacaoSelecionadaGraus: orientation.rotationDegrees,
            tentativas: orientation.attempts.map((attempt) => ({
              rotacaoGraus: attempt.rotationDegrees,
              pontuacao: attempt.score,
              camposValidos: attempt.validFields,
              caracteresTexto: attempt.textCharacters,
            })),
          });
          // A tabela/regiões é recortada da mesma imagem já corrigida; não
          // volta para as coordenadas da página com a orientação original.
          for (const reading of await ocrDanfeRegions(orientation.canvas, worker, onStatus)) {
            regionReadings.push(reading);
            regionTexts.push(reading.text);
          }
        }
      } finally {
        await worker.terminate();
      }
    }

    // A combinação preserva a FONTE de cada linha: a deduplicação de itens
    // entre página e regiões (códigos com caracteres trocados pelo OCR) só
    // pode descartar o que veio de outra fonte — nunca dois itens legítimos da
    // mesma leitura.
    const sourcedOcr = mergeDanfeSources(
      hasLayer && !layerMissingCore ? rawText : pageOcrText,
      regionReadings.length ? regionReadings : regionTexts,
    );
    mergedOcr = sourcedOcr.merged;
    parsedOcr = parseDanfeText(mergedOcr, {
      lineSources: sourcedOcr.lines.map((line) => line.source),
      barcodeAccessKey,
    });
    comparisonBetter = isDanfeParseBetter(parsedOcr, parsedLayer);
    final = comparisonBetter ? parsedOcr : parsedLayer;
    escolhido = final === parsedOcr ? "ocr" : "camada";

    return { parsed: final, diagnostic: montarDiagnostico() };
  } catch (err) {
    erros.push(String(err));
    throw new DanfeReadError(String(err), montarDiagnostico());
  }
}

const EMPTY_PARSED: DanfeParseResult = { ok: false, items: [] };

function formatCurrencyStable(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

/**
 * Seção “Diagnóstico técnico” — temporária, local e colapsável. Registra as
 * etapas REAIS da leitura (pdf.js, fallback dos fluxos, OCR, combinação de
 * textos, parses antes/depois da comparação e objeto final) e permite
 * exibir/copiar o JSON para correlação do problema. Nada é gravado no banco nem
 * enviado a serviços; o conteúdo binário do arquivo e o texto integral do
 * documento ficam de fora (somente contagens e trechos limitados).
 */
function DiagnosticoTecnicoSecao({
  diagnostic,
  onCopy,
}: {
  diagnostic: DanfeDiagnostic;
  onCopy: (json: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [mostrarJson, setMostrarJson] = useState(false);
  const json = useMemo(() => JSON.stringify(diagnostic, null, 2), [diagnostic]);

  return (
    <section className="min-w-0 max-w-full space-y-2 rounded-md border border-dashed p-3">
      <button
        type="button"
        aria-expanded={aberto}
        className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold uppercase text-muted-foreground"
        onClick={() => setAberto((value) => !value)}
      >
        <span>Diagnóstico técnico</span>
        <span className="font-normal normal-case">{aberto ? "Recolher" : "Expandir"}</span>
      </button>

      {aberto && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {diagnostic.etapas.decisaoOcr.executado ? "OCR executado" : "OCR não executado"} ·
            fonte do texto do parser: {diagnostic.etapas.textoUtilizadoPor} · campos finais:{" "}
            {diagnostic.estadoInterface.camposNoObjetoFinal} de {diagnostic.resultadoFinal.camposTotais}{" "}
            · itens: {diagnostic.estadoInterface.itensNoObjetoFinal} · execução{" "}
            {diagnostic.identificacao.diagnosticoId} · versão {diagnostic.identificacao.versaoApp} (
            {diagnostic.identificacao.modo})
            {diagnostic.identificacao.ambiente
              ? ` · ambiente ${diagnostic.identificacao.ambiente}`
              : ""}
            {diagnostic.identificacao.buildId
              ? ` · build ${diagnostic.identificacao.buildId}`
              : ""}
            {diagnostic.identificacao.backendHost
              ? ` · backend ${diagnostic.identificacao.backendHost}`
              : ""}
            {diagnostic.identificacao.bundleEntrada
              ? ` · bundle ${diagnostic.identificacao.bundleEntrada}`
              : ""}
            . Diagnóstico local e temporário: nada é gravado no banco nem enviado; o conteúdo
            binário do arquivo e o texto integral do documento ficam de fora.
          </p>

          {diagnostic.etapas.orientacao?.paginas?.length ? (
            <div className="rounded-md border bg-muted/40 p-2 text-xs">
              <p className="font-semibold uppercase">Orientação automática</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {diagnostic.etapas.orientacao.paginas.map((pagina) => (
                  <li key={pagina.pagina}>
                    Página {pagina.pagina}: rotação selecionada {pagina.rotacaoSelecionadaGraus}°.
                    <div className="text-muted-foreground">
                      {pagina.tentativas
                        .map((tentativa) =>
                          `${tentativa.rotacaoGraus}°: ${tentativa.pontuacao} pontos / ${tentativa.camposValidos} campos`,
                        )
                        .join(" / ")}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {diagnostic.etapas.decisoesConectoras && (
            <div className="rounded-md border bg-muted/40 p-2 text-xs">
              <p className="font-semibold uppercase">Decisões que conectam as etapas</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                <li>
                  camada legível: {diagnostic.etapas.decisoesConectoras.hasLayer !== null
                    ? String(diagnostic.etapas.decisoesConectoras.hasLayer)
                    : "não registrado"}
                </li>
                <li>
                  camada sem núcleo (itens/razões sociais): {diagnostic.etapas.decisoesConectoras.layerMissingCore !== null
                    ? String(diagnostic.etapas.decisoesConectoras.layerMissingCore)
                    : "não registrado"}
                </li>
                <li>
                  OCR necessário: {diagnostic.etapas.decisoesConectoras.needsOcr !== null
                    ? String(diagnostic.etapas.decisoesConectoras.needsOcr)
                    : "não registrado"}
                </li>
              </ul>
            </div>
          )}

          {diagnostic.erros.length > 0 && (
            <ul className="space-y-0.5 text-xs text-red-800">
              {diagnostic.erros.map((erro, index) => (
                <li key={index}>Erro registrado: {erro}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setMostrarJson((value) => !value)}
            >
              {mostrarJson ? "Ocultar JSON" : "Exibir JSON"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={() => onCopy(json)}
            >
              <ClipboardCopy className="h-3.5 w-3.5" /> Copiar JSON
            </Button>
          </div>

          {mostrarJson && (
            <pre className="max-h-64 min-w-0 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-2 text-[10px] leading-4">
              {json}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}

function DataCell({
  label,
  children,
  mono,
  wide,
}: {
  label: string;
  children: React.ReactNode;
  mono?: boolean;
  wide?: boolean;
}) {
  return (
    <div className={cn("min-w-0 max-w-full overflow-hidden", wide && "col-span-1 sm:col-span-2")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 min-w-0 max-w-full overflow-hidden break-words text-foreground",
          mono && "font-mono",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

export function DanfeImportDialog({
  open,
  onClose,
  suppliers,
  onImport,
  preserveStateOnOpen = false,
  onResumeConference,
  onFile,
}: DanfeImportDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [cameraAvailable, setCameraAvailable] = useState(true);
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [showReview, setShowReview] = useState(false);
  const [parsed, setParsed] = useState<DanfeParseResult>(EMPTY_PARSED);
  const [fileName, setFileName] = useState("");
  const [status, setStatus] = useState("");
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [diagnostic, setDiagnostic] = useState<DanfeDiagnostic | null>(null);

  // Resumo SEMPRE recalculado do parse atual (nunca de um estado obsoleto).
  const fieldSummary = useMemo(() => danfeFieldSummary(parsed), [parsed]);
  const summary = fieldSummary;
  // Rodada 18 §7: o contador conta SÓ campos validados; pendências e
  // observações da leitura são explicadas explicitamente na interface.
  const pendingFields = useMemo(() => danfeFieldNotes(parsed), [parsed]);
  const readWarnings = useMemo(() => danfeFieldWarnings(parsed), [parsed]);
  const accessKeyDigits = digitsOnly(parsed.accessKey ?? "");
  const keyValid = validateAccessKey44(parsed.accessKey ?? "");

  useEffect(() => {
    if (!open) return;
    // Ao voltar da conferência para a leitura, preserve o resultado do OCR,
    // fornecedor selecionado, diagnóstico e arquivo original já anexado.
    if (!preserveStateOnOpen) {
      setSelectedSupplierId("");
      setShowReview(false);
      setParsed(EMPTY_PARSED);
      setFileName("");
      setStatus("");
      setReading(false);
      setError("");
      setDiagnostic(null);
      onFile?.(null);
    }

    // Câmera do aparelho: reavaliada a cada abertura e quando o viewport muda
    // (celular deitado/em pé, rotação).
    const refreshCamera = () => setCameraAvailable(supportsCameraCapture());
    refreshCamera();
    const mediaQuery =
      typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 640px)") : null;
    mediaQuery?.addEventListener("change", refreshCamera);
    window.addEventListener("orientationchange", refreshCamera);

    return () => {
      mediaQuery?.removeEventListener("change", refreshCamera);
      window.removeEventListener("orientationchange", refreshCamera);
    };
  }, [open, preserveStateOnOpen]);

  const startRead = async (file: File) => {
    setReading(true);
    setError("");
    setStatus("Preparando a leitura da DANFE…");
    setFileName(file.name);
    onFile?.(file);
    try {
      const {
        parsed: result,
        diagnostic: diagnosticoDaLeitura,
      } = await readDanfeFile(file, setStatus);
      setParsed(result);
      setDiagnostic(diagnosticoDaLeitura);
      setShowReview(true);
      if (danfeFieldSummary(result).found === 0) {
        setError(
          "Nada foi identificado nesta leitura — nada foi perdido: os campos continuam pendentes. " +
            "use a entrada manual ou volte e importe o XML (Importar NF-e XML).",
        );
      }
    } catch (err) {
      // O diagnóstico parcial (etapas já executadas + erro real, sem máscara)
      // fica disponível para o operador copiar na seção “Diagnóstico técnico”.
      if (err instanceof DanfeReadError) setDiagnostic(err.diagnostic);
      setError(
        "Não foi possível ler o arquivo selecionado — nada foi perdido: use a entrada manual ou " +
          "importe o XML (Importar NF-e XML) e confira os campos manualmente.",
      );
    } finally {
      setReading(false);
      setStatus("");
    }
  };

  const handleFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void startRead(file);
  };

  const copyToClipboard = async (value: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(successMessage);
    } catch {
      toast.error("Não foi possível copiar. Selecione o valor manualmente.");
    }
  };

  const handleImport = () => {
    if (!parsed.ok) return;
    onImport({ ...parsed, supplierId: selectedSupplierId || undefined });
  };

  const canImport = parsed.ok && showReview;

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="w-[calc(100vw-32px)] max-w-[960px] max-h-[85dvh] flex flex-col gap-0 overflow-hidden p-0 sm:p-0">
        <div className="min-w-0 max-w-full shrink-0 border-b px-5 pt-4 pb-3 sm:px-6">
          <DialogTitle className="text-lg font-semibold">
            Importar DANFE / PDF / Imagem
          </DialogTitle>
          <DialogDescription>
            Fotografe a DANFE com a câmera do aparelho (celular) ou anexe um PDF/imagem.
            Os campos lidos entram em uma etapa de conferência — nada é criado sem a sua confirmação.
          </DialogDescription>
        </div>

        <div className="min-w-0 max-w-full overflow-x-hidden">
          <div className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto px-5 pb-3 sm:px-6 space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,image/*"
              className="hidden"
              onChange={handleFileInput}
            />
            {/** Câmera do aparelho (mobile): mesmo fluxo de leitura da DANFE. Se o
             * navegador não permitir captura direta, o input abre o seletor de
             * imagens — a alternativa de escolher uma imagem existente segue
             * disponível no botão de anexo. */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFileInput}
            />

            {!showReview && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-2"
                    disabled={reading || !cameraAvailable}
                    onClick={() => cameraAvailable && cameraInputRef.current?.click()}
                  >
                    <Camera className="h-4 w-4" />
                    {cameraAvailable ? "Tirar foto da DANFE" : "Câmera não disponível"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-2"
                    disabled={reading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {reading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ScanLine className="h-4 w-4" />
                    )}
                    Anexar DANFE (PDF ou imagem)
                  </Button>
                </div>
                {reading && (
                  <p className="text-xs text-muted-foreground" aria-live="polite">
                    {status || "Lendo o documento…"}
                  </p>
                )}
                {error && !reading && (
                  <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    {error}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  O arquivo é lido localmente: camada textual do PDF (pdfjs-dist) ou OCR
                  (tesseract.js) quando o PDF é escaneado ou o arquivo é uma imagem. Se a câmera
                  não abrir no aparelho, use "Anexar DANFE" para escolher uma foto da galeria. Se
                  a leitura não identificar os campos, use a entrada manual ou importe o XML —
                  Importar NF-e XML.
                </p>
                {cameraAvailable ? (
                  <p className="text-xs text-muted-foreground">
                    No celular, a câmera traseira é aberta direto para capturar a DANFE. Anexar
                    continua aceitando PDF, foto da galeria e imagem já salva no aparelho.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Este aparelho não detectou câmera disponível. Para importar, anexe um PDF ou
                    imagem, ou use a entrada manual / Importar NF-e XML.
                  </p>
                )}
              </div>
            )}

            {showReview && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-emerald-100 text-emerald-800">OCR concluído</Badge>
                  <span className="text-sm">
                    Dados identificados: {fieldSummary.found} de {fieldSummary.total} campos
                  </span>
                </div>

                {summary.found === 0 && (
                  <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    Nada foi identificado nesta leitura — nada foi perdido: os campos ficam
                    pendentes e você pode informar tudo manualmente, ou voltar e usar a entrada
                    manual / Importar NF-e XML.
                  </div>
                )}

                {summary.found > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {"Você pode informar ou corrigir qualquer campo antes de seguir para a conferência. " +
                      "Itens não associados ficam pendentes para você coordenar a associação manual na conferência — nenhum produto é inventado."}
                  </p>
                )}

                {pendingFields.length > 0 && (
                  <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <p className="font-medium">Pendente de conferência manual:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {pendingFields.map((field) => (
                        <li key={field.campo}>
                          <span className="font-medium">{field.titulo}:</span> {field.note}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {readWarnings.length > 0 && (
                  <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    <p className="font-medium">Como os campos foram obtidos:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {readWarnings.map((field) => (
                        <li key={field.campo}>
                          <span className="font-medium">{field.titulo}:</span> {field.note}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {!keyValid && (
                  <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs text-amber-700">
                    Chave de acesso não identificada automaticamente. Confira a DANFE e informe a chave na etapa de conferência.
                  </div>
                )}

                {error && (
                  <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    {error}
                  </div>
                )}

                <section className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase">Dados lidos da DANFE</h4>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <DataCell label="Número da NF-e">{parsed.nfeNumber ?? "—"}</DataCell>
                    <DataCell label="Série">{parsed.series ?? "—"}</DataCell>
                    <DataCell label="Data de emissão" mono>
                      {parsed.emissionDate ? (
                        <span className="font-mono text-xs break-all">
                          {formatIsoDateBrazilian(parsed.emissionDate)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </DataCell>
                    <DataCell label="CNPJ do emitente" mono>
                      {parsed.emitterCnpj ?? "—"}
                    </DataCell>
                    <DataCell label="Razão social do emitente">
                      {parsed.emitterName ?? "—"}
                    </DataCell>
                    <DataCell label="Cidade do emitente">{parsed.emitterCity ?? "—"}</DataCell>
                    <DataCell label="UF do emitente">{parsed.emitterState ?? "—"}</DataCell>
                    <DataCell label="CEP do emitente">{parsed.emitterPostalCode ?? "—"}</DataCell>
                    <DataCell label="Chave de acesso" mono wide>
                      {parsed.accessKey ? (
                        <div className="space-y-1">
                          <p className="text-sm min-w-0 max-w-full overflow-hidden break-words">
                            {formatAccessKeyPrint(parsed.accessKey)}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 gap-1 px-2 text-xs"
                              onClick={() =>
                                void copyToClipboard(
                                  accessKeyDigits,
                                  "Chave de acesso copiada (44 dígitos, sem formatação)",
                                )
                              }
                            >
                              <ClipboardCopy className="h-3 w-3" /> Copiar chave (44 dígitos)
                            </Button>
                            <span
                              className={cn(
                                "text-xs",
                                keyValid ? "text-emerald-700" : "text-amber-700",
                              )}
                            >
                              {accessKeyDigits.length} dígitos — dígito verificador{" "}
                              {keyValid ? "válido" : "INVÁLIDO"}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Chave pendente de conferência</span>
                      )}
                    </DataCell>
                  </dl>
                </section>

                <section className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase">Destinatário</h4>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <DataCell label="Razão social">{parsed.receiverName ?? "—"}</DataCell>
                    <DataCell label="CNPJ" mono>
                      {parsed.receiverCnpj ?? "—"}
                    </DataCell>
                  </dl>
                </section>

                <section className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase">Itens ({parsed.items.length})</h4>
                  {parsed.items.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Nenhum item identificado automaticamente — informe os itens na conferência.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {parsed.items.map((item, index) => (
                        <li
                          key={index}
                          className="min-w-0 max-w-full overflow-hidden rounded-md border border-border/40 bg-muted/20 px-3 py-2"
                        >
                          {/* Código do fornecedor e descrição em LINHAS DE
                              BLOCO distintas — não compartilham a mesma linha
                              nem dependem de gap: o texto copiado nunca cola o
                              código ao nome do produto (R31.8 §2). */}
                          <div className="space-y-1">
                            <p className="font-mono text-xs text-muted-foreground">
                              Cód. fornecedor {item.code}
                            </p>
                            <p className="text-sm min-w-0 max-w-full break-words">
                              {item.description}
                            </p>
                          </div>
                          {(item.ncm || item.cst) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2">
                              {item.ncm ? (
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                  NCM {item.ncm}
                                </span>
                              ) : null}
                              {/* Separador TEXTO entre os identificadores: mesmo
                                  que a cópia perca o espaçamento visual, NCM e
                                  CST nunca ficam colados (R31.8 §2). */}
                              {item.ncm && item.cst ? (
                                <span aria-hidden="true" className="text-[11px] text-muted-foreground">
                                  ·
                                </span>
                              ) : null}
                              {item.cst ? (
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                  CST {item.cst}
                                </span>
                              ) : null}
                            </div>
                          )}
                          {/* Quantidade, unidade, unitário e total em CAMPOS
                              DISTINTOS empilhados, cada um com rótulo próprio:
                              nenhuma depende de gap para ser compreendida no
                              texto copiado (R31.8 §2). */}
                          <div className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                            <p className="font-mono">Quantidade: {item.quantity}</p>
                            <p className="font-mono">Unidade: {item.unit}</p>
                            <p className="font-mono">
                              Valor unitário: {formatCurrencyStable(item.unitValue)}
                            </p>
                            <p className="font-mono">
                              Valor total do item: {formatCurrencyStable(item.totalValue)}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <DataCell label="Itens identificados" mono>
                      {String(parsed.items.length)}
                    </DataCell>
                    <DataCell label="Total dos produtos" mono>
                      {parsed.productsTotal != null ? formatCurrencyStable(parsed.productsTotal) : "Não identificado"}
                    </DataCell>
                    <DataCell label="Valor total da NF" mono>
                      {parsed.totalValue != null ? formatCurrencyStable(parsed.totalValue) : "—"}
                    </DataCell>
                  </dl>
                </section>

                <section className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase">Fornecedor</h4>
                  <Select
                    value={selectedSupplierId || "none"}
                    onValueChange={(value) => setSelectedSupplierId(value === "none" ? "" : value)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Selecione o fornecedor" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Detectar automaticamente</SelectItem>
                      {suppliers.map((supplier) => (
                        <SelectItem
                          key={supplier._id}
                          value={supplier._id}
                          textValue={supplier.legalName}
                        >
                          {/* Nome e CNPJ em linhas separadas — o CNPJ nunca é
                              colado ao nome do fornecedor. */}
                          <span className="flex min-w-0 flex-col leading-tight">
                            <span className="min-w-0 truncate">{supplier.legalName}</span>
                            {supplier.cnpj ? (
                              <span className="text-xs text-muted-foreground">
                                CNPJ {formatCnpj(supplier.cnpj)}
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                CNPJ pendente de conferência
                              </span>
                            )}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </section>

                <section className="space-y-1">
                  <h4 className="text-xs font-semibold uppercase">Documento original</h4>
                  <p className="flex items-center gap-2 text-sm min-w-0 max-w-full overflow-hidden break-words">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 max-w-full overflow-hidden break-words">
                      {fileName || "—"}
                    </span>
                  </p>
                </section>
              </>
            )}

            {diagnostic && (
              <DiagnosticoTecnicoSecao
                diagnostic={diagnostic}
                onCopy={(json) => void copyToClipboard(json, "Diagnóstico técnico copiado (JSON)")}
              />
            )}
          </div>
        </div>

        <div className="min-w-0 max-w-full shrink-0 overflow-x-hidden border-t bg-background px-5 py-3 sm:px-6">
          {onResumeConference ? (
            <p className="mb-2 text-xs text-muted-foreground">
              Para continuar exatamente de onde parou, volte à conferência atual.
              “Conferir na Entrada” reaplica esta leitura e reinicia a conferência.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Fechar
            </Button>
            {onResumeConference ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onResumeConference(selectedSupplierId || undefined)}
              >
                Voltar à conferência
              </Button>
            ) : null}
            {!preserveStateOnOpen ? (
              <Button type="button" onClick={handleImport} disabled={!canImport}>
                Conferir na Entrada
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default DanfeImportDialog;
