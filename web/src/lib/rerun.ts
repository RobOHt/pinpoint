// The in-browser re-run of the deterministic checks, compared with the pipeline's results. The exporter
// recomputes the deterministic results with the current verifier, so the TypeScript twin should reproduce them
// exactly: same check, element, citation, status, certainty, issue, evidence and fix. Support results come
// from a model and are left out of the comparison.
import type { CheckResult, Status } from "../verify/types.ts";
import { checkLabel } from "./format.ts";

export interface Comparison {
  /** Deterministic results computed here. */
  total: number;
  /** Results that match one of the pipeline's exactly. */
  agree: number;
  /** One sentence per result that differs. */
  differences: string[];
}

const VERB: Record<Status, string> = { pass: "passes", warn: "warns", fail: "fails" };

function where(c: CheckResult): string {
  const cite = c.citation !== null && c.citation !== undefined ? `, citation ${c.citation + 1}` : "";
  return `${checkLabel(c.check)} check on ${c.element ?? "the claim"}${cite}`;
}

function same(a: CheckResult, b: CheckResult): boolean {
  return (
    a.status === b.status &&
    (a.certainty ?? null) === (b.certainty ?? null) &&
    (a.issue ?? "") === (b.issue ?? "") &&
    (a.evidence ?? "") === (b.evidence ?? "") &&
    (a.fix ?? "") === (b.fix ?? "")
  );
}

export function compareChecks(local: CheckResult[], pipeline: CheckResult[]): Comparison {
  const mine = local.filter((c) => c.check !== "support");
  const bag = new Map<string, CheckResult[]>();
  for (const c of pipeline) {
    if (c.check === "support") continue;
    const k = where(c);
    bag.set(k, [...(bag.get(k) ?? []), c]);
  }
  let agree = 0;
  const unmatched: CheckResult[] = [];
  // Exact matches first, so that a result with a twin at the same place is never reported as different.
  for (const c of mine) {
    const list = bag.get(where(c));
    const i = list ? list.findIndex((p) => same(p, c)) : -1;
    if (list && i >= 0) {
      list.splice(i, 1);
      agree++;
    } else {
      unmatched.push(c);
    }
  }
  const differences: string[] = [];
  for (const c of unmatched) {
    const k = where(c);
    const theirs = bag.get(k)?.shift();
    if (!theirs) differences.push(`${k} ${VERB[c.status]} here and is not in the pipeline's results.`);
    else if (theirs.status === c.status) differences.push(`${k} ${VERB[c.status]} in both, with a different result text.`);
    else differences.push(`${k} ${VERB[c.status]} here and ${VERB[theirs.status]} in the pipeline.`);
  }
  for (const [k, list] of bag) for (const p of list) differences.push(`${k} ${VERB[p.status]} in the pipeline and is missing here.`);
  return { total: mine.length, agree, differences };
}
