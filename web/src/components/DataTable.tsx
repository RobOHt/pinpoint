import type { Cell } from "../lib/schema.ts";
import { decimalsFor, formatCell } from "../lib/format.ts";

export type NumericUnit = "" | "%" | "$" | "s" | "ms";

/**
 * The number in a cell written as text, such as "41.0%", "$0.137", "33.6 s" or "8,486", with its unit. The page
 * shows cells as given; this is only for alignment and charts.
 */
export function parseNumeric(cell: Cell | undefined): { value: number; unit: NumericUnit } | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? { value: cell, unit: "" } : null;
  if (typeof cell !== "string") return null;
  const m = /^\s*(\$)?\s*([-+−]?\d[\d,]*(?:\.\d+)?)\s*(%|ms|s)?\s*$/.exec(cell);
  if (!m) return null;
  const value = parseFloat(m[2].replace(/,/g, "").replace("−", "-"));
  if (!Number.isFinite(value)) return null;
  const unit: NumericUnit = m[1] ? "$" : ((m[3] as NumericUnit | undefined) ?? "");
  return { value, unit };
}

export interface ColumnFormat {
  /** Every filled cell is a number. */
  numeric: boolean;
  /** Every filled cell is a number or a number written as text: right aligned. */
  numericLike: boolean;
  decimals: number;
}

/** Per column: numeric when every filled cell is a number, with the decimals that column needs. */
export function columnFormats(columns: string[], rows: Cell[][]): ColumnFormat[] {
  return columns.map((_, ci) => {
    const cells = rows.map((r) => r[ci]).filter((c) => c !== null && c !== undefined && c !== "");
    const numeric = cells.length > 0 && cells.every((c) => typeof c === "number");
    const numericLike = cells.length > 0 && cells.every((c) => parseNumeric(c) !== null);
    return { numeric, numericLike, decimals: numeric ? decimalsFor(cells as number[]) : 0 };
  });
}

/** A plain table for any stage of evals.json. The first column names the row. */
export function DataTable({ columns, rows, caption }: { columns: string[]; rows: Cell[][]; caption?: string }) {
  const formats = columnFormats(columns, rows);
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={caption ?? "Table"}>
      <table className={`dtable${columns.length >= 6 ? " dtable--compact" : ""}`}>
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col" className={i > 0 && formats[i].numericLike ? "num" : undefined}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri}>
              {columns.map((_, ci) => {
                const text = formatCell(r[ci], formats[ci].decimals);
                const cls = ci > 0 && formats[ci].numericLike ? "num" : !/\s/.test(text) && text.length <= 32 ? "keep" : undefined;
                return ci === 0 ? (
                  <th key={ci} scope="row" className={cls}>
                    {text}
                  </th>
                ) : (
                  <td key={ci} className={cls}>
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
