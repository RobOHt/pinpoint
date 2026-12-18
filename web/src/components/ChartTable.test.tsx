// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Chart, CheckResult, Element } from "../verify/types.ts";
import type { ExaminerCell } from "../lib/examiner.ts";
import { ChartTable } from "./ChartTable.tsx";

const ELEMENTS: Element[] = [
  { id: "1[pre]", label: "pre", text: "A conductive film", start: 3, end: 20, part: "preamble" },
  { id: "1[a]", label: "a", text: "a base member including a sensor area", start: 22, end: 59, part: "body" },
  { id: "1[b]", label: "b", text: "a folding portion", start: 61, end: 78, part: "characterizing" },
];

const CHART: Chart = {
  schema: "pinpoint.chart/1",
  case: "EP1",
  claim: "granted",
  reference: "US1",
  read: "not_anticipated",
  summary: "The folding portion is not in D1.",
  rows: [
    { element: "1[pre]", verdict: "disclosed", citations: [{ paragraph: 20, quote: "a touch panel 20" }], analysis: "", missing: "" },
    {
      element: "1[a]",
      verdict: "suggested",
      citations: [
        { paragraph: 39, quote: "a substrate 22" },
        { paragraph: 41, quote: "the sensing region" },
      ],
      analysis: "The substrate is the base member.",
      missing: "a wire area",
    },
    { element: "1[z]", verdict: "disclosed", citations: [{ paragraph: 5, quote: "stray" }], analysis: "", missing: "" },
  ],
};

function check(partial: Partial<CheckResult>): CheckResult {
  return { id: "X-1", check: "quote", element: null, citation: null, status: "pass", certainty: null, issue: "", evidence: "", fix: "", details: {}, ...partial };
}

const CHECKS: CheckResult[] = [
  check({ id: "Q-1", check: "quote", element: "1[a]", citation: 0, status: "pass" }),
  check({ id: "L-1", check: "locator", element: "1[a]", citation: 1, status: "fail", certainty: "Definite", issue: "The quote is in paragraph [0042], not [0041]." }),
  check({ id: "S-1", check: "support", element: "1[a]", citation: 0, status: "warn", certainty: "Probable", issue: "The wire area is missing." }),
  check({ id: "C-1", check: "coverage", element: "1[b]", status: "fail", certainty: "Definite", issue: "No row for 1[b]." }),
];

const EXAMINER = new Map<string, ExaminerCell>([
  ["1[pre]", { paragraphs: [20, 21], figures: ["1"], quotes: [] }],
  ["1[a]", { paragraphs: [3, 39, 40, 41, 42, 43, 44, 45], figures: [], quotes: [] }],
  ["1[b]", { paragraphs: [], figures: [], quotes: [], amended: true }],
]);

function setup(extra: Partial<Parameters<typeof ChartTable>[0]> = {}) {
  const onOpenCitation = vi.fn();
  const onOpenParagraph = vi.fn();
  const onShowIssue = vi.fn();
  const utils = render(
    <ChartTable
      chart={CHART}
      elements={ELEMENTS}
      checks={CHECKS}
      referenceLabel="D1"
      examiner={EXAMINER}
      showExaminer
      amended={new Set(["1[b]"])}
      onOpenCitation={onOpenCitation}
      onOpenParagraph={onOpenParagraph}
      onShowIssue={onShowIssue}
      {...extra}
    />,
  );
  return { ...utils, onOpenCitation, onOpenParagraph, onShowIssue };
}

function rowFor(id: string): HTMLElement {
  const cell = screen.getAllByRole("rowheader").find((th) => th.textContent?.startsWith(id));
  if (!cell) throw new Error(`no row for ${id}`);
  return cell.closest("tr") as HTMLElement;
}

describe("ChartTable", () => {
  it("shows one row per claim element in claim order, then rows for unknown elements", () => {
    setup();
    const heads = screen.getAllByRole("rowheader").map((th) => th.textContent);
    expect(heads).toEqual(["1[pre]", "1[a]", "1[b]Amended", "1[z]"]);
    expect(within(rowFor("1[b]")).getByText("The chart has no row for this element.")).toBeInTheDocument();
    expect(within(rowFor("1[z]")).getByText("This row names an element that is not in the claim.")).toBeInTheDocument();
  });

  it("has the columns of a claim chart, with Examiner only when asked", () => {
    const { rerender } = setup();
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Element",
      "Claim language",
      "Evidence",
      "Verdict",
      "Checks",
      "Examiner",
    ]);
    rerender(<ChartTable chart={CHART} elements={ELEMENTS} checks={CHECKS} referenceLabel="D1" examiner={EXAMINER} onOpenCitation={() => {}} />);
    expect(screen.queryByRole("columnheader", { name: "Examiner" })).not.toBeInTheDocument();
  });

  it("shows the claim language, quotes with pinpoints, analysis, verdict and what is missing", () => {
    setup();
    const row = rowFor("1[a]");
    expect(within(row).getByText("a base member including a sensor area")).toBeInTheDocument();
    expect(within(row).getByText("a substrate 22")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "D1 ¶[0039], open the paragraph with the quote highlighted" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /^D1 ¶\[0041\], open/ })).toBeInTheDocument();
    expect(within(row).getByText("The substrate is the base member.")).toBeInTheDocument();
    expect(within(row).getByText("Suggested")).toBeInTheDocument();
    expect(within(row).getByText("a wire area")).toBeInTheDocument();
    expect(within(rowFor("1[pre]")).getByText("Disclosed")).toBeInTheDocument();
  });

  it("opens a citation with its element and index", async () => {
    const { onOpenCitation } = setup();
    await userEvent.click(within(rowFor("1[a]")).getByRole("button", { name: /^D1 ¶\[0041\], open/ }));
    expect(onOpenCitation).toHaveBeenCalledWith("1[a]", 1);
  });

  it("shows the worst status per check, and a failing check links to its issue", async () => {
    const { onShowIssue } = setup();
    const row = rowFor("1[a]");
    expect(within(row).getByTitle("Quote check passed")).toHaveClass("pill--pass");
    const locator = within(row).getByRole("button", { name: /^Locator check failed\. The quote is in paragraph \[0042\]/ });
    expect(within(row).getByRole("button", { name: /^Support model check warned\. The wire area is missing/ })).toHaveClass("pill--warn");
    await userEvent.click(locator);
    expect(onShowIssue).toHaveBeenCalledWith("L-1");
    expect(within(rowFor("1[b]")).getByRole("button", { name: /^Coverage check failed/ })).toBeInTheDocument();
  });

  it("lists the examiner's paragraphs, marks the ones the chart cites, and folds long lists", async () => {
    const { onOpenParagraph } = setup();
    const exam = rowFor("1[a]").querySelector<HTMLElement>(".ctable__exam")!;
    const chips = within(exam).getAllByRole("button", { name: /^D1 ¶\[\d{4}\]/ });
    expect(chips.map((c) => c.textContent)).toEqual([
      "D1 ¶[0003]",
      "D1 ¶[0039], also cited by the chart",
      "D1 ¶[0040]",
      "D1 ¶[0041], also cited by the chart",
      "D1 ¶[0042]",
      "D1 ¶[0043]",
    ]);
    expect(within(exam).getByRole("button", { name: "D1 ¶[0039], also cited by the chart" })).toHaveClass("chip--match");
    expect(within(exam).getByRole("button", { name: "D1 ¶[0040]" })).not.toHaveClass("chip--match");
    await userEvent.click(within(exam).getByRole("button", { name: "2 more" }));
    expect(within(exam).getAllByRole("button", { name: /^D1 ¶\[\d{4}\]/ })).toHaveLength(8);
    await userEvent.click(within(exam).getByRole("button", { name: "D1 ¶[0040]" }));
    expect(onOpenParagraph).toHaveBeenCalledWith(40, "1[a]");
    expect(within(rowFor("1[b]")).getByText(/Added by the amendment/)).toBeInTheDocument();
    expect(within(rowFor("1[pre]")).getByText("Fig. 1")).toBeInTheDocument();
  });

  it("marks the words the amendment added in the claim language", () => {
    setup({ addedByElement: new Map([["1[b]", [[2, 17]]]]) });
    const mark = within(rowFor("1[b]")).getByText("folding portion");
    expect(mark.tagName).toBe("MARK");
    expect(mark).toHaveClass("added");
  });
});
