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
