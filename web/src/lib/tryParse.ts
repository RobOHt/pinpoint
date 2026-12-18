// Parsers for the Try it page: a chart pasted as a table (tab separated, comma separated or a Markdown table)
// and a document pasted as "[0012] text" lines.
import type { Chart, ChartRow, Paragraph, Read, Verdict } from "../verify/types.ts";

export interface ParsedCitationRow {
  line: number; // 1-based line in the pasted text
  element: string;
  paragraph: number;
  quote: string;
  verdict: Verdict | null;
  missing: string;
}

export interface LineError {
  line: number;
  message: string;
}

export interface ParsedTable {
  rows: ParsedCitationRow[];
  errors: LineError[];
  format: "tsv" | "csv" | "markdown" | "empty";
}

/** "1[a]", "[a]", "a", "1a", "1.a", "1 [a]" become "1[a]"; "pre" and "preamble" become "1[pre]". */
export function normalizeElementId(raw: string, claimNo = 1): string | null {
  const s = raw.trim().replace(/^element\s+/i, "");
  if (!s) return null;
  let m = /^(\d+)?\s*[.\s]?\s*\[\s*([a-z]{1,3}|pre)\s*\]$/i.exec(s);
  if (m) return `${m[1] ?? claimNo}[${m[2].toLowerCase()}]`;
  m = /^(\d+)?\s*[.\s]?\s*(pre|preamble)$/i.exec(s);
  if (m) return `${m[1] ?? claimNo}[pre]`;
  m = /^(\d+)\s*[.\s]?\s*([a-z]{1,2})\)?$/i.exec(s);
  if (m) return `${m[1]}[${m[2].toLowerCase()}]`;
  m = /^\(?([a-z]{1,2})\)?$/i.exec(s);
  if (m) return `${claimNo}[${m[1].toLowerCase()}]`;
  return null;
}

/** "39", "[0039]", "0039", "¶[0039]", "¶ 39", "D1 ¶[0039]", "para. 39", "paragraph [0039]" become 39. */
export function normalizeParagraph(raw: string): number | null {
  let s = raw.trim();
  s = s.replace(/^D\d+\s*,?\s*/i, "");
  s = s.replace(/^(?:¶+|paragraphs?|paras?\.?|p\.)\s*/i, "");
  const m = /^\[?\s*(\d{1,5})\s*\]?$/.exec(s);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

export function normalizeVerdict(raw: string): Verdict | null | "invalid" {
  const s = raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!s) return null;
  if (["disclosed", "d", "yes", "y", "anticipated", "expressly disclosed", "inherently disclosed"].includes(s)) return "disclosed";
  if (["suggested", "s", "partly", "partially", "partial", "partly disclosed", "implicit", "implicitly disclosed"].includes(s)) return "suggested";
  if (["not disclosed", "notdisclosed", "n", "no", "nd", "missing", "absent", "not found"].includes(s)) return "not_disclosed";
  return "invalid";
}

function stripQuotes(s: string): string {
  const t = s.trim();
  const pairs: Array<[string, string]> = [["\"", "\""], ["“", "”"], ["'", "'"], ["‘", "’"], ["«", "»"]];
  for (const [a, b] of pairs) {
    if (t.length >= 2 && t.startsWith(a) && t.endsWith(b)) return t.slice(a.length, t.length - b.length).trim();
  }
  return t;
}

/** Split one CSV line, honoring double quoted fields with "" escapes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += ch;
    } else if (ch === '"' && cur.trim() === "") {
      inQ = true;
      cur = "";
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function splitMarkdownLine(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|"));
}

const HEADER_WORDS = /^(element|elements|feature|id|claim element|paragraph|para|¶|pinpoint|quote|quotation|passage|evidence|verdict|missing)$/i;

function looksLikeHeader(cells: string[]): boolean {
  const hits = cells.filter((c) => HEADER_WORDS.test(c.trim())).length;
  return hits >= 2 || (cells.length >= 2 && normalizeParagraph(cells[1] ?? "") === null && hits >= 1);
}

export function parseChartTable(text: string, claimNo = 1): ParsedTable {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const nonEmpty = lines.filter((l) => l.trim());
  if (nonEmpty.length === 0) return { rows: [], errors: [], format: "empty" };
  const format: ParsedTable["format"] = nonEmpty.some((l) => l.includes("\t"))
    ? "tsv"
    : nonEmpty.every((l) => l.trim().startsWith("|"))
      ? "markdown"
      : "csv";

  const rows: ParsedCitationRow[] = [];
  const errors: LineError[] = [];
  let sawData = false;
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    if (!raw.trim()) return;
    if (format === "markdown" && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(raw)) return;
    const rawCells = format === "tsv" ? raw.split("\t") : format === "markdown" ? splitMarkdownLine(raw) : splitCsvLine(raw);
    const cells = rawCells.map((c) => c.trim());
    if (!sawData && looksLikeHeader(cells)) return;
    sawData = true;
    if (cells.length < 3) {
      errors.push({ line: lineNo, message: "Expected at least three columns, for the element, the paragraph and the quote." });
      return;
    }
    // Columns: element, paragraph, quote, then an optional verdict and an optional note of what is missing.
    let quoteText: string;
    let verdictCell = "";
    let missingCell = "";
    if (format !== "csv") {
      quoteText = cells[2];
      verdictCell = cells[3] ?? "";
      missingCell = cells.slice(4).join(" ");
    } else {
      // An unquoted CSV quote may itself contain commas: everything between the paragraph and a trailing
      // verdict (or a verdict followed by the missing note) belongs to the quote.
      const n = cells.length;
      const isVerdict = (c: string | undefined) => c !== undefined && normalizeVerdict(c) !== "invalid";
      // Rejoin the untrimmed cells so the spaces after the commas inside the quote are kept.
      if (n >= 4 && isVerdict(cells[n - 1])) {
        verdictCell = cells[n - 1];
        quoteText = rawCells.slice(2, n - 1).join(",").trim();
      } else if (n >= 5 && cells[n - 2] !== "" && isVerdict(cells[n - 2])) {
        verdictCell = cells[n - 2];
        missingCell = cells[n - 1];
        quoteText = rawCells.slice(2, n - 2).join(",").trim();
      } else {
        quoteText = rawCells.slice(2).join(",").trim();
      }
    }
    const element = normalizeElementId(cells[0], claimNo);
    const paragraph = normalizeParagraph(cells[1]);
    const quote = stripQuotes(quoteText);
    const verdict = normalizeVerdict(verdictCell);
    if (!element) {
      errors.push({ line: lineNo, message: `"${cells[0]}" is not an element id. Use the form 1[a] or 1[pre].` });
      return;
    }
    if (paragraph === null) {
      errors.push({ line: lineNo, message: `"${cells[1]}" is not a paragraph number. Use one number such as 39 or [0039].` });
      return;
    }
    if (!quote) {
      errors.push({ line: lineNo, message: "The quote is empty." });
      return;
    }
    if (verdict === "invalid") {
      errors.push({ line: lineNo, message: `"${verdictCell}" is not a verdict. Use disclosed, suggested or not disclosed.` });
      return;
    }
    rows.push({ line: lineNo, element, paragraph, quote, verdict, missing: missingCell.trim() });
  });
  return { rows, errors, format };
}

/** Group parsed citation rows into chart rows, one per element, in order of first appearance. */
export function buildChart(
  rows: ParsedCitationRow[],
  opts: { caseId: string; claim: string; reference: string; read: Read },
): Chart {
  // The verdict of an element is the first one given on any of its lines; with none it is "disclosed".
  const byElement = new Map<string, ChartRow>();
  const explicit = new Set<string>();
  for (const r of rows) {
    let row = byElement.get(r.element);
    if (!row) {
      row = { element: r.element, verdict: "disclosed", citations: [], analysis: "", missing: "" };
      byElement.set(r.element, row);
    }
    if (r.verdict && !explicit.has(r.element)) {
      row.verdict = r.verdict;
      explicit.add(r.element);
    }
    if (!row.missing && r.missing) row.missing = r.missing;
    row.citations.push({ paragraph: r.paragraph, quote: r.quote });
  }
  return {
    schema: "pinpoint.chart/1",
    case: opts.caseId,
    claim: opts.claim,
    reference: opts.reference,
    generator: { name: "pasted" },
    read: opts.read,
    summary: "",
    rows: [...byElement.values()],
  };
}

export interface ParsedDocument {
  paragraphs: Paragraph[];
  errors: LineError[];
}

const PARA_START = /^\s*(?:¶\s*)?\[\s*(\d{1,5})\s*\]\s*/;

/** Lines that start with "[0012]" open a paragraph; other lines continue the paragraph above. */
export function parseDocumentText(text: string): ParsedDocument {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const paragraphs: Paragraph[] = [];
  const errors: LineError[] = [];
  const seen = new Set<number>();
  let current: Paragraph | null = null;
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const m = PARA_START.exec(raw);
    if (m) {
      const n = parseInt(m[1], 10);
      if (seen.has(n)) {
        errors.push({ line: i + 1, message: `Paragraph [${m[1]}] appears twice.` });
        current = null;
        return;
      }
      seen.add(n);
      current = { n, text: raw.slice(m[0].length).trim() };
      paragraphs.push(current);
    } else if (current) {
      current.text = current.text ? `${current.text} ${raw.trim()}` : raw.trim();
    } else {
      errors.push({ line: i + 1, message: "Text before the first paragraph number. Start each paragraph with its number, such as [0012]." });
    }
  });
  return { paragraphs: paragraphs.filter((p) => p.text), errors };
}

/** A chart as tab separated text, the inverse of parseChartTable for the example loader. */
export function chartToTable(rows: Array<{ element: string; paragraph: number; quote: string; verdict?: Verdict | null; missing?: string }>): string {
  const head = "element\tparagraph\tquote\tverdict\tmissing";
  const body = rows.map((r) =>
    [r.element, String(r.paragraph), r.quote.replace(/\s*\n\s*/g, " "), r.verdict ? r.verdict.replace("_", " ") : "", r.missing ?? ""].join("\t"),
  );
  return [head, ...body].join("\n");
}
