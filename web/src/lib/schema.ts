// Site-side shapes of the JSON files in public/data (see DESIGN.md). Chart, element and check shapes come
// from the shared contract in ../verify/types.ts.
import type { Certainty, Chart, CheckKind, CheckResult, Citation, DocumentData, Element, Read, Status, Verdict } from "../verify/types.ts";

export type ClaimKey = "rejected" | "granted";
export const CLAIM_KEYS: ClaimKey[] = ["rejected", "granted"];

/**
 * The charts a case bundle can hold. `granted_overclaim` charts the granted claim with every amended element
 * rewritten as disclosed, citing D1's closest real passage (scripts/run_overclaim.py).
 */
export type ChartKey = "rejected" | "granted" | "granted_overclaim";
export const CHART_KEYS: ChartKey[] = ["rejected", "granted", "granted_overclaim"];

/** The claim a chart is about: the overclaimed chart charts the granted claim. */
export function claimOf(chart: ChartKey): ClaimKey {
  return chart === "rejected" ? "rejected" : "granted";
}

export interface ExaminerElement {
  paragraphs: number[];
  quotes?: string[];
  figures?: string[];
  /** For a granted element the amendment left unchanged: the rejected element its paragraphs come from. */
  from_rejected_element?: string;
}

/** The claim level read after the support check: an element counts as disclosed only when chart and judge agree. */
export interface FinalRead {
  read: Read;
  verdicts: Record<string, Verdict>;
  /** The chart's own read, before the support check. */
  chart_read: Read;
}

export interface CaseOutcome {
  rejected_read_right: boolean;
  granted_read_right: boolean;
  gap_in_amended_element: boolean;
}

/** One part of an element as the support judge splits it, with the words that disclose it. */
export interface SupportPart {
  part: string;
  found: boolean;
  quote: string;
  /** False when the judge's quote is not in the cited paragraphs. */
  grounded?: boolean;
}

/** `details` of a support check result. */
export interface SupportDetails {
  chart_verdict?: Verdict;
  judge_verdict?: Verdict;
  missing?: string;
  parts?: SupportPart[];
}

export interface RejectedClaim {
  text: string;
  elements: Element[];
  examiner: { outcome: Read; elements: Record<string, ExaminerElement> };
}

export interface AmendmentEntry {
  status: string; // "changed" or "new"
  added_words: string[]; // word stems, see pinpoint/align.py::_stem
}

export interface GrantedClaim {
  text: string;
  elements: Element[];
  amendment?: Record<string, AmendmentEntry>;
  /** `elements` is optional: when the pipeline exports it, the Examiner column uses it instead of matching. */
  examiner: { outcome: Read; amended_elements: string[]; elements?: Record<string, ExaminerElement> };
}

export interface CaseReference {
  label: string; // "D1"
  pub: string;
  cited_as?: string;
  title?: string;
  url?: string;
}

export interface CaseBundle {
  schema: string;
  id: string;
  title: string;
  split?: string;
  source?: { dataset: string; license: string; url: string };
  reference: CaseReference;
  document: DocumentData;
  claims: { rejected: RejectedClaim; granted: GrantedClaim };
  charts: Partial<Record<ChartKey, Chart | null>>;
  checks: Partial<Record<ChartKey, CheckResult[] | null>>;
  /** The read after the support check, per chart. Absent in files written before the pipeline ran. */
  final?: Partial<Record<ChartKey, FinalRead>>;
  outcome?: CaseOutcome;
}

export interface IndexEntry {
  id: string;
  title: string;
  reference: string;
  elements: number;
  amended: number;
  /** The reads after the support check. */
  rejected_read?: Read;
  granted_read?: Read;
  rejected_correct?: boolean;
  granted_correct?: boolean;
  /** The checked chart of the granted claim flags an element that carries the amendment. */
  gap_found?: boolean;
  has_overclaim?: boolean;
  failures?: number;
  featured?: boolean;
}

export interface IndexFile {
  schema: string;
  generated?: string;
  /** The pipeline run the cases come from. */
  run?: string | Record<string, unknown>;
  placeholder?: boolean;
  cases: IndexEntry[];
}

export interface Headline {
  label: string;
  value: string | number;
  detail?: string;
}

export type Cell = string | number | boolean | null;

export interface EvalStage {
  id: string;
  title: string;
  question?: string;
  dataset?: string;
  n?: number | null;
  columns: string[];
  rows: Cell[][];
  chart?: { type: string; x: string; y: string[] } | null;
  notes?: string;
  placeholder?: boolean;
}

export interface GateRule {
  metric: string;
  op: string;
  threshold: number | string;
  value: number | string | null;
  ok: boolean;
  /** What the rule protects, in a few words. */
  why?: string;
}

export interface Gate {
  status: string; // "pass" or "fail"
  checked?: string;
  rules: GateRule[];
}

export interface EvalsFile {
  schema: string;
  generated?: string;
  placeholder?: boolean;
  headline?: Headline[];
  stages: EvalStage[];
  gate?: Gate | null;
}

export interface FaultExample {
  case: string;
  element: string;
  /** One sentence that says what was changed, e.g. "Moved the citation of 1[pre] from paragraph [0020] to [0021]". */
  change?: string;
  before: Citation;
  after: Citation;
  result: CheckResult;
  /** Full text of every paragraph the citations and the result refer to, keyed by the paragraph number. */
  paragraphs?: Record<string, string>;
  element_text?: string;
  /** D1's publication number. */
  reference?: string;
}

export interface FaultKind {
  kind: string;
  title: string;
  seen_in_practice: string;
  expected_check: CheckKind | string;
  /** "fail" or "warn" for a fault the check must flag; "pass" for a benign variation it must accept. */
  expected_status?: Status;
  expected_certainty?: Certainty;
  n: number;
  /** Injected charts where the expected check gave the expected status; null when measured elsewhere. */
  caught: number | null;
  caught_any?: number | null;
  false_alarms?: number | null;
  false_alarms_on_clean: number | null;
  skipped?: number;
  /** For a fault only the support judge can catch: injections that every deterministic check passed. */
  deterministic_pass?: number;
  /** One or two sentences that explain how to read the counts. */
  note?: string;
  example: FaultExample | null;
}

export interface CleanChartsSummary {
  charts: number;
  citations: number;
  charts_with_a_fail: number;
  fails: Record<string, number>;
  warns: Record<string, number>;
}

export interface FaultsFile {
  schema: string;
  generated?: string;
  placeholder?: boolean;
  seed?: number;
  dataset?: string;
  cases?: number;
  charted?: number;
  documents_missing?: number;
  charts_not_built?: number;
  clean?: CleanChartsSummary;
  kinds: FaultKind[];
}

export type JudgeModel = string | { id: string; label?: string; name?: string };

/** data/judge.json (pinpoint.judge/1): the support judge's prompt, as the pipeline uses it. */
export interface JudgeFile {
  schema?: string;
  /** One system prompt, or one per claim construction ("broad", "narrow"). */
  system: string | Record<string, string>;
  /** Placeholders {claim} and {rows}. */
  user_template: string;
  /** Placeholders {element}, {text} and {paragraphs}; rows are joined with a blank line. */
  row_template?: string;
  /** Placeholders {n4} (paragraph number padded to four digits) and {text}. */
  paragraph_template?: string;
  models: JudgeModel[];
  default_model?: string;
  notes?: string;
  max_tokens?: number;
  output_config?: Record<string, unknown>;
}

export interface SkillFile {
  schema?: string;
  /** The SKILL.md text, with YAML front matter at the top. */
  skill_md: string;
  /** A recorded agent run, as Markdown. */
  run: string;
}
