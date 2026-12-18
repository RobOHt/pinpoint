// Shared data contract (see DESIGN.md). Owned by the main thread; both the verifier and the site import it.

export type Part = "preamble" | "body" | "characterizing";

export interface Element {
  id: string; // "1[pre]", "1[a]"
  label: string; // "pre", "a"
  text: string;
  start: number;
  end: number;
  part: Part;
}

export interface Paragraph {
  n: number; // 30 for "[0030]"
  text: string;
}

export interface DocumentData {
  pub: string;
  title: string;
  source_url: string;
  numbering?: string;
  paragraphs: Paragraph[];
}

export type Verdict = "disclosed" | "suggested" | "not_disclosed";
export type Read = "anticipated" | "not_anticipated";

export interface Citation {
  paragraph: number;
  quote: string;
  start?: number; // anchor offsets inside the paragraph text, optional
  end?: number;
}

export interface ChartRow {
  element: string;
  verdict: Verdict;
  citations: Citation[];
  analysis: string;
  missing: string;
}

export interface Chart {
  schema: "pinpoint.chart/1";
  case: string;
  claim: "rejected" | "granted" | string;
  reference: string;
  generator?: Record<string, unknown>;
  read: Read;
  summary: string;
  rows: ChartRow[];
  placeholder?: boolean;
}

export type CheckKind = "coverage" | "quote" | "locator" | "anchor" | "rollup" | "duplicate" | "support";
export type Status = "pass" | "warn" | "fail";
export type Certainty = "Definite" | "Probable" | "Review" | null;

export interface CheckResult {
  id: string; // "L-2"
  check: CheckKind;
  element: string | null;
  citation: number | null;
  status: Status;
  certainty: Certainty;
  issue: string;
  evidence: string;
  fix: string;
  details: Record<string, unknown>;
  placeholder?: boolean;
}

// Implemented in ./index.ts (deterministic checks: coverage, quote, locator, anchor, rollup, duplicate).
export type VerifyChart = (chart: Chart, doc: DocumentData, elements: Element[]) => CheckResult[];
