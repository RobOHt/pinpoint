import { describe, expect, it } from "vitest";
import type { CheckResult } from "../verify/types.ts";
import { compareChecks } from "./rerun.ts";

function r(partial: Partial<CheckResult>): CheckResult {
  return {
    id: "Q-1",
    check: "quote",
    element: "1[a]",
    citation: 0,
    status: "pass",
    certainty: null,
    issue: "",
    evidence: "words",
    fix: "",
    details: {},
    ...partial,
  };
}

describe("compareChecks", () => {
  it("matches identical results, whatever their ids and order, and leaves support out", () => {
    const pipeline = [
      r({ id: "Q-1" }),
      r({ id: "L-1", check: "locator" }),
      r({ id: "S-1", check: "support", status: "fail", certainty: "Probable" }),
      r({ id: "R-1", check: "rollup", element: null, citation: null }),
    ];
    const local = [r({ id: "R-9", check: "rollup", element: null, citation: null }), r({ id: "L-7", check: "locator" }), r({ id: "Q-3" })];
    expect(compareChecks(local, pipeline)).toEqual({ total: 3, agree: 3, differences: [] });
  });

  it("names a different status, a different result text, and results on one side only", () => {
    const pipeline = [
      r({ check: "anchor", status: "fail", certainty: "Definite", issue: "The highlight is on a different sentence." }),
      r({ check: "quote", status: "warn", certainty: "Review", issue: "The quote differs in 1 place." }),
      r({ check: "duplicate", element: "1[b]", citation: 1, status: "warn", certainty: "Review", issue: "Repeat." }),
    ];
    const local = [
      r({ check: "anchor", status: "pass" }),
      r({ check: "quote", status: "warn", certainty: "Review", issue: "The quote differs in 2 places." }),
      r({ check: "duplicate", element: null, citation: null }),
    ];
    const c = compareChecks(local, pipeline);
    expect(c.total).toBe(3);
    expect(c.agree).toBe(0);
    expect(c.differences).toEqual([
      "Anchor check on 1[a], citation 1 passes here and fails in the pipeline.",
      "Quote check on 1[a], citation 1 warns in both, with a different result text.",
      "Duplicate check on the claim passes here and is not in the pipeline's results.",
      "Duplicate check on 1[b], citation 2 warns in the pipeline and is missing here.",
    ]);
  });

  it("compares certainty, evidence and fix too, but not details", () => {
    expect(compareChecks([r({ details: { span: [0, 5] } })], [r({ details: { span: [0, 6] } })]).differences).toEqual([]);
    expect(compareChecks([r({ fix: "a" })], [r({ fix: "b" })]).differences).toHaveLength(1);
    expect(compareChecks([r({ evidence: "a" })], [r({ evidence: "b" })]).differences).toHaveLength(1);
  });
});
