import type { CheckKind, Read, Status, Verdict } from "../verify/types.ts";

export const pad4 = (n: number): string => String(n).padStart(4, "0");

/** "D1 ¶[0039]" */
export const pinpoint = (label: string, n: number): string => `${label} ¶[${pad4(n)}]`;

export const VERDICT_LABEL: Record<Verdict, string> = {
  disclosed: "Disclosed",
  suggested: "Suggested",
  not_disclosed: "Not disclosed",
};

export const READ_LABEL: Record<Read, string> = {
  anticipated: "Anticipated",
  not_anticipated: "Not anticipated",
};

export const CHECK_ORDER: CheckKind[] = ["coverage", "quote", "locator", "anchor", "rollup", "duplicate", "support"];

export const CHECK_LABEL: Record<CheckKind, string> = {
  coverage: "Coverage",
  quote: "Quote",
  locator: "Locator",
  anchor: "Anchor",
  rollup: "Rollup",
  duplicate: "Duplicate",
  support: "Support",
};

export const CHECK_PROVES: Record<CheckKind, string> = {
  coverage: "Every claim element has a row, and every row names a real element.",
  quote: "The quote is verbatim in the cited paragraph.",
  locator: "The cited paragraph is where the quote is.",
  anchor: "The highlighted span is exactly the quote.",
  rollup: "The claim level read follows from the element verdicts.",
  duplicate: "No citation repeats within a row, and no quote carries three or more elements.",
  support: "The cited passage discloses every part of the element.",
};

/** Deterministic checks prove their result; support is a model judgment. */
export const isModelCheck = (c: string): boolean => c === "support";

export const STATUS_LABEL: Record<Status, string> = { pass: "Pass", warn: "Warn", fail: "Fail" };

const STATUS_RANK: Record<Status, number> = { pass: 0, warn: 1, fail: 2 };

export function worstStatus(statuses: Status[]): Status | null {
  let worst: Status | null = null;
  for (const s of statuses) if (worst === null || STATUS_RANK[s] > STATUS_RANK[worst]) worst = s;
  return worst;
}

export function checkLabel(kind: string): string {
  return (CHECK_LABEL as Record<string, string>)[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
}

export function verdictLabel(v: string): string {
  return (VERDICT_LABEL as Record<string, string>)[v] ?? v.replace(/_/g, " ");
}

export function readLabel(r: string): string {
  return (READ_LABEL as Record<string, string>)[r] ?? r.replace(/_/g, " ");
}

const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function formatInt(n: number): string {
  return intFmt.format(n);
}

export function formatCost(usd: number): string {
  if (!Number.isFinite(usd)) return "";
  if (usd === 0) return "$0";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
}

export function formatPercent(x: number, digits = 0): string {
  return `${(x * 100).toFixed(digits)}%`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatInt(n)} ${n === 1 ? one : many}`;
}

/** Decimals needed to show every number of a column, capped at three. */
export function decimalsFor(values: number[]): number {
  let d = 0;
  for (const v of values) {
    if (!Number.isFinite(v) || Number.isInteger(v)) continue;
    const s = v.toString();
    const frac = s.includes("e") ? 3 : (s.split(".")[1]?.length ?? 0);
    d = Math.max(d, Math.min(3, frac));
  }
  return d;
}

export function formatCell(v: unknown, decimals: number): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return String(v);
    if (Number.isInteger(v) && decimals === 0) return formatInt(v);
    return v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  return String(v);
}

export function formatDate(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}
