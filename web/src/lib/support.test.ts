import { describe, expect, it } from "vitest";
import type { Chart, CheckResult, Element } from "../verify/types.ts";
import type { CaseBundle, ChartKey } from "./schema.ts";
import { claimOf } from "./schema.ts";
import {
  checkedRead,
  elementVerdicts,
  flaggedElements,
  loweredElements,
  overclaimedElements,
  readFromVerdicts,
  stricter,
  supportByElement,
  supportDetails,
} from "./support.ts";
import { caseFiles, readData } from "../test/data.ts";

const ELEMENTS: Element[] = [
  { id: "1[pre]", label: "pre", text: "A film", start: 3, end: 9, part: "preamble" },
  { id: "1[a]", label: "a", text: "a base", start: 10, end: 16, part: "body" },
  { id: "1[b]", label: "b", text: "a fold", start: 17, end: 23, part: "characterizing" },
];

function chart(verdicts: Record<string, Chart["rows"][number]["verdict"]>, read: Chart["read"] = "anticipated"): Chart {
  return {
    schema: "pinpoint.chart/1",
    case: "EP1",
    claim: "granted",
    reference: "US1",
    read,
    summary: "",
    rows: Object.entries(verdicts).map(([element, verdict]) => ({
      element,
      verdict,
      citations: [{ paragraph: 1, quote: "q" }],
      analysis: "",
      missing: "",
    })),
  };
}

function support(element: string, chartVerdict: string, judgeVerdict: string, status: CheckResult["status"] = "pass"): CheckResult {
  return {
    id: "S-1",
    check: "support",
    element,
    citation: 0,
    status,
    certainty: status === "pass" ? null : "Probable",
    issue: "",
    evidence: "",
    fix: "",
    details: { chart_verdict: chartVerdict, judge_verdict: judgeVerdict, missing: "", parts: [] },
  };
}

describe("verdicts after the support check", () => {
  it("takes the stricter of the chart's and the judge's verdict", () => {
    expect(stricter("disclosed", "not_disclosed")).toBe("not_disclosed");
    expect(stricter("suggested", "disclosed")).toBe("suggested");
    expect(stricter("not_disclosed", "suggested")).toBe("not_disclosed");
    expect(stricter("disclosed", "disclosed")).toBe("disclosed");
  });

  it("derives each element's checked verdict, and prefers the recorded one", () => {
    const c = chart({ "1[pre]": "disclosed", "1[a]": "disclosed", "1[b]": "suggested" });
    const checks = [support("1[a]", "disclosed", "not_disclosed", "fail"), support("1[b]", "suggested", "disclosed", "warn")];
    const v = elementVerdicts(c, checks);
    expect(v.get("1[pre]")).toEqual({ element: "1[pre]", chart: "disclosed", judge: null, checked: "disclosed" });
    expect(v.get("1[a]")?.checked).toBe("not_disclosed");
    expect(v.get("1[b]")).toMatchObject({ chart: "suggested", judge: "disclosed", checked: "suggested" });
    const recorded = elementVerdicts(c, checks, { read: "not_anticipated", chart_read: "anticipated", verdicts: { "1[a]": "suggested" } });
    expect(recorded.get("1[a]")?.checked).toBe("suggested");
  });

  it("flags elements that are not disclosed after the check, preamble left out, in claim order", () => {
    const c = chart({ "1[b]": "disclosed", "1[pre]": "suggested", "1[a]": "disclosed" });
    const v = elementVerdicts(c, [support("1[b]", "disclosed", "not_disclosed", "fail"), support("1[a]", "disclosed", "suggested", "warn")]);
    expect(flaggedElements(v, ELEMENTS)).toEqual(["1[a]", "1[b]"]);
    expect(loweredElements(v, ELEMENTS)).toEqual(["1[a]", "1[b]"]);
    expect(readFromVerdicts(v, ELEMENTS)).toBe("not_anticipated");
  });

  it("reads the claim as anticipated only when every element but the preamble is disclosed", () => {
    const c = chart({ "1[pre]": "not_disclosed", "1[a]": "disclosed", "1[b]": "disclosed" });
    expect(readFromVerdicts(elementVerdicts(c, []), ELEMENTS)).toBe("anticipated");
    expect(checkedRead(null, elementVerdicts(c, []), ELEMENTS)).toBeNull();
    expect(checkedRead(null, elementVerdicts(c, [support("1[a]", "disclosed", "disclosed")]), ELEMENTS)).toBe("anticipated");
  });

  it("reads support details defensively", () => {
    expect(supportDetails(null)).toBeNull();
    expect(supportDetails({ ...support("1[a]", "x", "y"), details: { parts: [{ part: "a", found: "yes" }, null] } })).toEqual({
      chart_verdict: undefined,
      judge_verdict: undefined,
      missing: "",
      parts: [{ part: "a", found: false, quote: "", grounded: undefined }],
    });
    expect(overclaimedElements({ ...chart({}), generator: { overclaimed: ["1[b]", 3] } })).toEqual(["1[b]"]);
    expect(overclaimedElements(null)).toEqual([]);
  });
});

// The pipeline records the verdicts and the read after the support check (final). The site derives the same from
// the support results, so a file without `final` would show the same thing.
describe("the published charts", () => {
  for (const file of caseFiles()) {
    const b = readData<CaseBundle>(`cases/${file}`);
    it(`${b.id}: the derived checked verdicts and reads equal the pipeline's`, () => {
      for (const key of Object.keys(b.charts) as ChartKey[]) {
        const c = b.charts[key];
        const final = b.final?.[key];
        if (!c || !final) continue;
        const elements = b.claims[claimOf(key)].elements;
        const derived = elementVerdicts(c, b.checks[key] ?? []);
        for (const [el, v] of Object.entries(final.verdicts)) expect(derived.get(el)?.checked, `${key} ${el}`).toBe(v);
        expect(readFromVerdicts(derived, elements), key).toBe(final.read);
        expect(final.chart_read, key).toBe(c.read);
        // one support result per element at most
        const support = (b.checks[key] ?? []).filter((x) => x.check === "support");
        expect(supportByElement(b.checks[key] ?? []).size, key).toBe(support.length);
      }
      if (b.outcome && b.charts.granted && b.final?.granted) {
        const v = elementVerdicts(b.charts.granted, b.checks.granted ?? [], b.final.granted);
        const flagged = flaggedElements(v, b.claims.granted.elements);
        const amended = b.claims.granted.examiner.amended_elements;
        expect(flagged.some((id) => amended.includes(id))).toBe(b.outcome.gap_in_amended_element);
        expect(b.outcome.rejected_read_right).toBe(b.final.rejected?.read === "anticipated");
        expect(b.outcome.granted_read_right).toBe(b.final.granted.read === "not_anticipated");
      }
      const oc = b.charts.granted_overclaim;
      if (oc) {
        // the overclaimed chart calls every element disclosed and names the rewritten ones, which carry the amendment
        expect(oc.read).toBe("anticipated");
        expect(oc.rows.every((r) => r.verdict === "disclosed")).toBe(true);
        for (const id of overclaimedElements(oc)) expect(b.claims.granted.examiner.amended_elements).toContain(id);
      }
    });
  }
});
