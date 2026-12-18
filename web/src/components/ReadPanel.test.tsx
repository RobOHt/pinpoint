// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Chart, CheckResult, Element } from "../verify/types.ts";
import { elementVerdicts } from "../lib/support.ts";
import { amendmentSentence, changeSentence, ReadPanel } from "./ReadPanel.tsx";

const ELEMENTS: Element[] = [
  { id: "1[pre]", label: "pre", text: "A film", start: 3, end: 9, part: "preamble" },
  { id: "1[a]", label: "a", text: "a base", start: 10, end: 16, part: "body" },
  { id: "1[b]", label: "b", text: "a sensor", start: 17, end: 25, part: "body" },
  { id: "1[e]", label: "e", text: "a fold", start: 26, end: 32, part: "characterizing" },
];

function row(element: string, verdict: Chart["rows"][number]["verdict"]) {
  return { element, verdict, citations: [{ paragraph: 20, quote: "q" }], analysis: "", missing: "" };
}

const OVERCLAIM: Chart = {
  schema: "pinpoint.chart/1",
  case: "EP1",
  claim: "granted",
  reference: "US1",
  read: "anticipated",
  summary: "Every element is charted as disclosed in D1.",
  generator: { name: "overclaim", overclaimed: ["1[e]"] },
  rows: [row("1[pre]", "disclosed"), row("1[a]", "disclosed"), row("1[b]", "disclosed"), row("1[e]", "disclosed")],
};

function support(element: string, judge: string, status: CheckResult["status"]): CheckResult {
  return {
    id: `S-${element}`,
    check: "support",
    element,
    citation: 0,
    status,
    certainty: status === "fail" ? "Probable" : null,
    issue: "",
    evidence: "",
    fix: "",
    details: { chart_verdict: "disclosed", judge_verdict: judge, missing: "", parts: [] },
  };
}

const CHECKS: CheckResult[] = [
  support("1[pre]", "disclosed", "pass"),
  support("1[a]", "not_disclosed", "fail"),
  support("1[b]", "disclosed", "pass"),
  support("1[e]", "not_disclosed", "fail"),
  { ...support("1[a]", "x", "pass"), id: "R-1", check: "rollup", element: null, citation: null, details: {} },
];

function setup(chart: Chart = OVERCLAIM, checks: CheckResult[] = CHECKS, extra: Partial<Parameters<typeof ReadPanel>[0]> = {}) {
  const onSelectElement = vi.fn();
  const final =
    chart === OVERCLAIM
      ? { read: "not_anticipated" as const, chart_read: "anticipated" as const, verdicts: { "1[pre]": "disclosed" as const, "1[a]": "not_disclosed" as const, "1[b]": "disclosed" as const, "1[e]": "not_disclosed" as const } }
      : null;
  const utils = render(
    <ReadPanel
      chartKey="granted_overclaim"
      chart={chart}
      final={final}
      verdicts={elementVerdicts(chart, checks, final)}
      elements={ELEMENTS}
      outcome="not_anticipated"
      amended={new Set(["1[e]"])}
      overclaimed={["1[e]"]}
      referenceLabel="D1"
      rollup={checks.filter((c) => c.check === "rollup")}
      onSelectElement={onSelectElement}
      {...extra}
    />,
  );
  return { ...utils, onSelectElement };
}

describe("ReadPanel", () => {
  it("shows the chart's own read and the read after the support check side by side, each against the examiner", () => {
    setup();
    const reads = screen.getByRole("group", { name: "Claim level read before and after the support check" });
    const [before, after] = Array.from(reads.children) as HTMLElement[];
    expect(before).toHaveTextContent("The chart says");
    expect(within(before).getByText("Anticipated")).toHaveClass("read--anticipated");
    expect(before).toHaveTextContent("Differs from the examiner");
    expect(after).toHaveTextContent("After the support check");
    expect(within(after).getByText("Not anticipated")).toHaveClass("read--not_anticipated");
    expect(after).toHaveTextContent("Matches the examiner");
    expect(
      screen.getByText(/The support judge does not find every part of 1\[a\] and 1\[e\] in the cited passages, so the claim no longer reads as anticipated\./),
    ).toBeInTheDocument();
  });

  it("names the flagged elements, marks the one that carries the amendment, and the gap", async () => {
    const { onSelectElement } = setup();
    const flagged = screen.getByRole("list", { name: "Elements not fully disclosed after the support check" });
    const chips = within(flagged).getAllByRole("button");
    expect(chips.map((b) => b.querySelector(".mono")?.textContent)).toEqual(["1[a]", "1[e]"]);
    expect(chips[0].querySelector(".elchip__tag")).toBeNull();
    expect(chips[1].querySelector(".elchip__tag")).toHaveTextContent("Amended");
    // the accessible name is the visible text; what the button does is its description
    expect(chips[1]).toHaveAccessibleName(/^1\[e\]\s?Amended$/);
    expect(chips[1]).toHaveAccessibleDescription("Carries the amendment. Shows its row in the chart.");
    expect(chips[0]).toHaveAccessibleDescription("Shows its row in the chart.");
    expect(screen.getByText(/These 2 elements are not fully disclosed after the support check\. 1\[e\] carries the amendment\./)).toBeInTheDocument();
    expect(screen.getByText("Gap found in the amended element")).toBeInTheDocument();
    await userEvent.click(chips[0]);
    expect(onSelectElement).toHaveBeenCalledWith("1[a]");
  });

  it("says what the overclaimed chart rewrote, and that the rollup still passes", () => {
    setup();
    expect(screen.getByText(/The chart marks 1\[e\] disclosed, citing the closest real passage in D1 word for word/)).toBeInTheDocument();
    expect(screen.getByText("The read follows from the verdicts")).toBeInTheDocument();
    expect(screen.getByText("The chart's summary")).toBeInTheDocument();
  });

  it("falls back to the chart's read alone when no support check ran", () => {
    const chart: Chart = { ...OVERCLAIM, read: "not_anticipated", generator: {} };
    setup(chart, [], { chartKey: "granted", overclaimed: [] });
    expect(screen.queryByRole("group", { name: /before and after/ })).not.toBeInTheDocument();
    expect(screen.getByText("Not anticipated")).toBeInTheDocument();
    expect(screen.getByText("Matches the examiner")).toBeInTheDocument();
    expect(screen.queryByText("Flagged")).not.toBeInTheDocument();
  });
});

describe("read panel sentences", () => {
  it("say what the support check did", () => {
    expect(changeSentence("anticipated", "anticipated", [], [])).toBe("The support check leaves every verdict as the chart has it.");
    expect(changeSentence("not_anticipated", "not_anticipated", ["1[a]", "1[c]"], ["1[a]", "1[c]", "1[e]"])).toBe(
      "The support check lowers the verdicts of 1[a] and 1[c], and the read stays not anticipated.",
    );
    expect(changeSentence("anticipated", "not_anticipated", ["1[pre]", "1[e]"], ["1[e]"])).toBe(
      "The support judge does not find every part of 1[e] in the cited passages, so the claim no longer reads as anticipated.",
    );
  });

  it("say which flagged elements carry the amendment", () => {
    expect(amendmentSentence(["1[a]", "1[e]"], ["1[e]"])).toBe("1[e] carries the amendment.");
    expect(amendmentSentence(["1[a]", "1[e]", "1[f]"], ["1[e]", "1[f]"])).toBe("1[e] and 1[f] carry the amendment.");
    expect(amendmentSentence(["1[a]"], ["1[e]"])).toBe("None of them carries the amendment, which is in 1[e].");
    expect(amendmentSentence([], ["1[e]"])).toBe("The amendment is in 1[e], which the check does not flag.");
  });
});
