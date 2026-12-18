// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Chart, CheckResult } from "../verify/types.ts";
import { IssuesTable, sortIssues } from "./IssuesTable.tsx";

function check(partial: Partial<CheckResult>): CheckResult {
  return { id: "X-1", check: "quote", element: null, citation: null, status: "pass", certainty: null, issue: "", evidence: "", fix: "", details: {}, ...partial };
}

const CHART: Chart = {
  schema: "pinpoint.chart/1",
  case: "EP1",
  claim: "rejected",
  reference: "US1",
  read: "anticipated",
  summary: "",
  rows: [{ element: "1[a]", verdict: "disclosed", citations: [{ paragraph: 40, quote: "a quote" }], analysis: "", missing: "" }],
};

const CHECKS: CheckResult[] = [
  check({ id: "Q-1", check: "quote", element: "1[a]", citation: 0, status: "pass", evidence: "a quote" }),
  check({ id: "L-1", check: "locator", element: "1[a]", citation: 0, status: "fail", certainty: "Definite", issue: "The quote is in paragraph [0041], not [0040].", evidence: "a quote", fix: "Cite paragraph [0041]." }),
  check({ id: "D-1", check: "duplicate", element: "1[b]", citation: 0, status: "warn", certainty: "Review", issue: "The same quote is cited for 1[a] and 1[b].", evidence: "a quote", fix: "Cite a passage for 1[b]." }),
  check({ id: "R-1", check: "rollup", element: null, status: "fail", certainty: "Definite", issue: "The claim is read as anticipated while 1[c] is not disclosed.", evidence: "1[c]", fix: "Read the claim as not anticipated." }),
  check({ id: "S-1", check: "support", element: "1[a]", citation: 0, status: "warn", certainty: "Probable", issue: "The wire area is missing.", evidence: "a quote", fix: "Mark 1[a] suggested." }),
];

function rows() {
  const table = screen.getByRole("table");
  return within(table).getAllByRole("row").slice(1);
}

describe("IssuesTable", () => {
  it("lists warnings and failures only, failures first, in the column order Check, ID, Location, Issue, Evidence, Certainty, Fix", () => {
    render(<IssuesTable checks={CHECKS} chart={CHART} referenceLabel="D1" />);
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Check", "ID", "Location", "Issue", "Evidence", "Certainty", "Fix"]);
    expect(rows().map((r) => within(r).getAllByRole("cell")[1].textContent)).toEqual(["L-1", "R-1", "D-1", "S-1"]);
    expect(screen.queryByText("Q-1")).not.toBeInTheDocument();
    expect(screen.getByText(/5 check results\./)).toBeInTheDocument();
    const first = within(rows()[0]).getAllByRole("cell");
    expect(first.map((c) => c.textContent)).toEqual([
      "Locator",
      "L-1",
      "1[a]D1 ¶[0040]",
      "The quote is in paragraph [0041], not [0040].",
      "a quote",
      "Definite",
      "Cite paragraph [0041].",
    ]);
    expect(within(rows()[1]).getAllByRole("cell")[2]).toHaveTextContent("Claim");
  });

  it("filters by status, check and certainty, and clears the filters", async () => {
    render(<IssuesTable checks={CHECKS} chart={CHART} referenceLabel="D1" />);
    await userEvent.click(screen.getByRole("radio", { name: /Warn/ }));
    expect(rows().map((r) => within(r).getAllByRole("cell")[1].textContent)).toEqual(["D-1", "S-1"]);
    await userEvent.click(screen.getByRole("radio", { name: /All/ }));
    await userEvent.click(screen.getByRole("button", { name: /Rollup/ }));
    expect(rows().map((r) => within(r).getAllByRole("cell")[1].textContent)).toEqual(["R-1"]);
    await userEvent.click(screen.getByRole("button", { name: /Locator/ }));
    expect(rows()).toHaveLength(2);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Certainty" }), "Definite");
    expect(rows()).toHaveLength(2);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Certainty" }), "Review");
    expect(screen.getByText("No issues match these filters")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
    expect(rows()).toHaveLength(4);
  });

  it("opens the cited paragraph from the location", async () => {
    const onOpen = vi.fn();
    render(<IssuesTable checks={CHECKS} chart={CHART} referenceLabel="D1" onOpenCitation={onOpen} />);
    await userEvent.click(within(rows()[0]).getByRole("button", { name: "D1 ¶[0040]" }));
    expect(onOpen).toHaveBeenCalledWith("1[a]", 0);
  });

  it("says so when every check passed, or when there are no results", () => {
    const { rerender } = render(<IssuesTable checks={[CHECKS[0]]} chart={CHART} referenceLabel="D1" />);
    expect(screen.getByText("No warnings or failures")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    rerender(<IssuesTable checks={[]} chart={CHART} referenceLabel="D1" />);
    expect(screen.getByText("No check results for this chart.")).toBeInTheDocument();
  });

  it("sorts by status, then check order, then the running number", () => {
    const list = sortIssues([
      check({ id: "S-2", check: "support", status: "fail" }),
      check({ id: "Q-10", check: "quote", status: "fail" }),
      check({ id: "Q-9", check: "quote", status: "fail" }),
      check({ id: "A-1", check: "anchor", status: "warn" }),
    ]);
    expect(list.map((c) => c.id)).toEqual(["Q-9", "Q-10", "S-2", "A-1"]);
  });
});
