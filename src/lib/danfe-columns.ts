export type DanfeProductColumnKey =
  | "code"
  | "description"
  | "ncm"
  | "cst"
  | "cfop"
  | "unit"
  | "quantity"
  | "unitValue"
  | "totalValue";

export interface DanfeProductColumnLine {
  column: DanfeProductColumnKey;
  text: string;
  y: number;
  height: number;
}

const COLUMN_ORDER: readonly DanfeProductColumnKey[] = [
  "code",
  "description",
  "ncm",
  "cst",
  "cfop",
  "unit",
  "quantity",
  "unitValue",
  "totalValue",
];

/**
 * Rebuilds product-table rows from independently recognized columns using
 * vertical word coordinates. It preserves continuation lines (notably the
 * DANFE SERIE(s) block) as description-only rows immediately below the item.
 */
export function alignDanfeProductColumnLines(
  input: readonly DanfeProductColumnLine[],
  tolerancePx = 9,
): string[] {
  const sorted = input
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => line.text && Number.isFinite(line.y))
    .sort((a, b) => a.y - b.y);

  const rows: Array<{
    centerY: number;
    samples: number;
    height: number;
    columns: Map<DanfeProductColumnKey, Array<{ y: number; text: string }>>;
  }> = [];

  for (const line of sorted) {
    let target: (typeof rows)[number] | undefined;
    let smallestDistance = Number.POSITIVE_INFINITY;

    for (const row of rows) {
      const distance = Math.abs(row.centerY - line.y);
      const allowed = Math.max(
        tolerancePx,
        Math.min(14, (row.height + line.height) * 0.35),
      );
      if (distance <= allowed && distance < smallestDistance) {
        target = row;
        smallestDistance = distance;
      }
    }

    if (!target) {
      target = {
        centerY: line.y,
        samples: 0,
        height: line.height,
        columns: new Map(),
      };
      rows.push(target);
    }

    target.centerY =
      (target.centerY * target.samples + line.y) / (target.samples + 1);
    target.samples++;
    target.height = Math.max(target.height, line.height);

    const columnLines = target.columns.get(line.column) ?? [];
    columnLines.push({ y: line.y, text: line.text });
    target.columns.set(line.column, columnLines);
  }

  return rows
    .sort((a, b) => a.centerY - b.centerY)
    .map((row) => {
      const fields: string[] = [];
      for (const column of COLUMN_ORDER) {
        const columnLines = row.columns.get(column);
        if (!columnLines?.length) continue;
        const value = columnLines
          .sort((a, b) => a.y - b.y)
          .map((line) => line.text)
          .join(" ");
        if (value) fields.push(value);
      }
      return fields.join(" ").replace(/\s+/g, " ").trim();
    })
    .filter(Boolean);
}

/**
 * Detects long horizontal table rules in an RGBA canvas buffer.
 *
 * The OCR page mode can omit short DANFE item rows when a product table mixes
 * a tall serial-number row with compact rows. These rule centers allow the
 * caller to OCR compact row bands independently. Text-only rows are ignored
 * because they do not cover enough of the image width.
 */
export function detectHorizontalRuleCenters(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    darkThreshold?: number;
    minimumCoverage?: number;
    xInset?: number;
    mergeGap?: number;
  } = {},
): number[] {
  if (
    width < 2 ||
    height < 2 ||
    pixels.length < width * height * 4
  ) return [];

  const darkThreshold = options.darkThreshold ?? 150;
  const minimumCoverage = options.minimumCoverage ?? 0.5;
  const xInset = Math.max(0, Math.min(0.2, options.xInset ?? 0.01));
  const mergeGap = Math.max(0, Math.floor(options.mergeGap ?? 2));
  const xStart = Math.floor(width * xInset);
  const xEnd = Math.max(xStart + 1, Math.ceil(width * (1 - xInset)));
  const span = xEnd - xStart;
  const qualifyingRows: number[] = [];

  for (let y = 0; y < height; y++) {
    let dark = 0;
    const rowOffset = y * width * 4;
    for (let x = xStart; x < xEnd; x++) {
      const offset = rowOffset + x * 4;
      const luminance =
        0.299 * pixels[offset] +
        0.587 * pixels[offset + 1] +
        0.114 * pixels[offset + 2];
      if (pixels[offset + 3] > 0 && luminance <= darkThreshold) dark++;
    }
    if (dark / span >= minimumCoverage) qualifyingRows.push(y);
  }

  const centers: number[] = [];
  let groupStart = -1;
  let previous = -1;

  const flush = () => {
    if (groupStart < 0) return;
    centers.push(Math.round((groupStart + previous) / 2));
    groupStart = -1;
    previous = -1;
  };

  for (const y of qualifyingRows) {
    if (groupStart < 0) {
      groupStart = previous = y;
    } else if (y - previous <= mergeGap + 1) {
      previous = y;
    } else {
      flush();
      groupStart = previous = y;
    }
  }
  flush();

  return centers;
}

/** Finds near-full-height vertical table rules in a compact row crop. */
export function detectVerticalRuleColumns(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    darkThreshold?: number;
    minimumCoverage?: number;
    yInset?: number;
    mergeGap?: number;
  } = {},
): number[] {
  if (
    width < 2 ||
    height < 2 ||
    pixels.length < width * height * 4
  ) return [];

  const darkThreshold = options.darkThreshold ?? 140;
  const minimumCoverage = options.minimumCoverage ?? 0.78;
  const yInset = Math.max(0, Math.min(0.2, options.yInset ?? 0.08));
  const mergeGap = Math.max(0, Math.floor(options.mergeGap ?? 1));
  const yStart = Math.floor(height * yInset);
  const yEnd = Math.max(yStart + 1, Math.ceil(height * (1 - yInset)));
  const span = yEnd - yStart;
  const qualifyingColumns: number[] = [];

  for (let x = 0; x < width; x++) {
    let dark = 0;
    for (let y = yStart; y < yEnd; y++) {
      const offset = (y * width + x) * 4;
      const luminance =
        0.299 * pixels[offset] +
        0.587 * pixels[offset + 1] +
        0.114 * pixels[offset + 2];
      if (pixels[offset + 3] > 0 && luminance <= darkThreshold) dark++;
    }
    if (dark / span >= minimumCoverage) qualifyingColumns.push(x);
  }

  const centers: number[] = [];
  let groupStart = -1;
  let previous = -1;
  const flush = () => {
    if (groupStart < 0) return;
    centers.push(Math.round((groupStart + previous) / 2));
    groupStart = -1;
    previous = -1;
  };

  for (const x of qualifyingColumns) {
    if (groupStart < 0) {
      groupStart = previous = x;
    } else if (x - previous <= mergeGap + 1) {
      previous = x;
    } else {
      flush();
      groupStart = previous = x;
    }
  }
  flush();
  return centers;
}
/**
 * Assigns a normalized X coordinate to its fiscal column. Compact row crops
 * can shift the first code token slightly left after border removal; the
 * supplemental-only gutter keeps those codes from being discarded while the
 * primary full-table pass retains its stricter boundary.
 */
export function findDanfeProductColumn(
  centerX: number,
  ranges: ReadonlyArray<{ column: DanfeProductColumnKey; start: number; end: number }>,
  includeLeftCodeGutter = false,
): DanfeProductColumnKey | undefined {
  const match = ranges.find((range) => {
    const start =
      includeLeftCodeGutter && range.column === "code"
        ? Math.min(range.start, 0.015)
        : range.start;
    return centerX >= start && centerX < range.end;
  });
  return match?.column;
}

