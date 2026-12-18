// The support check's results, the verdicts after it, and the claim level read they give. The rules are those
// of pinpoint/judge.py: an element counts as disclosed only when the chart and the judge agree, so the
// verdict after the check is the stricter of the two, and the claim reads as anticipated only when every
// element but the preamble is disclosed after the check.
import type { Chart, CheckResult, Element, Read, Verdict } from "../verify/types.ts";
import type { FinalRead, SupportDetails, SupportPart } from "./schema.ts";

export const VERDICT_RANK: Record<Verdict, number> = { not_disclosed: 0, suggested: 1, disclosed: 2 };

export function isVerdict(v: unknown): v is Verdict {
  return v === "disclosed" || v === "suggested" || v === "not_disclosed";
}

/** The stricter of two verdicts. */
export function stricter(a: Verdict, b: Verdict): Verdict {
  return VERDICT_RANK[b] < VERDICT_RANK[a] ? b : a;
}

/** The details of a support result, with every field checked, or null for a result of another check. */
export function supportDetails(result: CheckResult | null | undefined): SupportDetails | null {
  if (!result || result.check !== "support") return null;
  const d = (result.details ?? {}) as Record<string, unknown>;
  const parts: SupportPart[] = Array.isArray(d.parts)
    ? d.parts
        .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
        .map((p) => ({
          part: typeof p.part === "string" ? p.part : String(p.part ?? ""),
          found: p.found === true,
          quote: typeof p.quote === "string" ? p.quote : "",
          grounded: typeof p.grounded === "boolean" ? p.grounded : undefined,
        }))
    : [];
  return {
    chart_verdict: isVerdict(d.chart_verdict) ? d.chart_verdict : undefined,
    judge_verdict: isVerdict(d.judge_verdict) ? d.judge_verdict : undefined,
    missing: typeof d.missing === "string" ? d.missing : "",
    parts,
  };
}

/** The support result of each element. The judge reads all the paragraphs a row cites at once. */
export function supportByElement(checks: CheckResult[]): Map<string, CheckResult> {
  const out = new Map<string, CheckResult>();
  for (const c of checks) if (c.check === "support" && c.element && !out.has(c.element)) out.set(c.element, c);
  return out;
}

export interface ElementVerdicts {
  element: string;
  /** The chart's own verdict. */
  chart: Verdict;
  /** The support judge's verdict, when the judge ran on the row. */
  judge: Verdict | null;
  /** The verdict after the support check. */
  checked: Verdict;
}

/** For each row of the chart: its verdict, the judge's, and the verdict after the support check. */
export function elementVerdicts(chart: Chart, checks: CheckResult[], final?: FinalRead | null): Map<string, ElementVerdicts> {
  const support = supportByElement(checks);
  const out = new Map<string, ElementVerdicts>();
  for (const row of chart.rows) {
    if (out.has(row.element) || !isVerdict(row.verdict)) continue;
    const judge = supportDetails(support.get(row.element))?.judge_verdict ?? null;
    const recorded = final?.verdicts?.[row.element];
    const checked = isVerdict(recorded) ? recorded : judge ? stricter(row.verdict, judge) : row.verdict;
    out.set(row.element, { element: row.element, chart: row.verdict, judge, checked });
  }
  return out;
}

function isPreamble(id: string, elements?: Element[]): boolean {
  return id.endsWith("[pre]") || elements?.find((e) => e.id === id)?.part === "preamble";
}

/** In claim order, the elements that are not disclosed after the support check, preamble left out. */
export function flaggedElements(verdicts: Map<string, ElementVerdicts>, elements: Element[] = []): string[] {
  const order = new Map(elements.map((e, i) => [e.id, i]));
  return [...verdicts.values()]
    .filter((v) => v.checked !== "disclosed" && !isPreamble(v.element, elements))
    .map((v) => v.element)
    .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
}

/** In claim order, the elements whose verdict the support check lowers. */
export function loweredElements(verdicts: Map<string, ElementVerdicts>, elements: Element[] = []): string[] {
  const order = new Map(elements.map((e, i) => [e.id, i]));
  return [...verdicts.values()]
    .filter((v) => v.checked !== v.chart)
    .map((v) => v.element)
    .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
}

/** The claim level read the verdicts after the check give: anticipated only when every element but the preamble is disclosed. */
export function readFromVerdicts(verdicts: Map<string, ElementVerdicts>, elements: Element[] = []): Read {
  const body = [...verdicts.values()].filter((v) => !isPreamble(v.element, elements));
  return body.length > 0 && body.every((v) => v.checked === "disclosed") ? "anticipated" : "not_anticipated";
}

/** The read after the support check: the recorded one, else derived from the verdicts. Null when no judge ran. */
export function checkedRead(final: FinalRead | null | undefined, verdicts: Map<string, ElementVerdicts>, elements: Element[] = []): Read | null {
  if (final && (final.read === "anticipated" || final.read === "not_anticipated")) return final.read;
  if (![...verdicts.values()].some((v) => v.judge !== null)) return null;
  return readFromVerdicts(verdicts, elements);
}

/** The elements a chart's generator rewrote as disclosed (the overclaimed chart). */
export function overclaimedElements(chart: Chart | null | undefined): string[] {
  const list = (chart?.generator as Record<string, unknown> | undefined)?.overclaimed;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
}
