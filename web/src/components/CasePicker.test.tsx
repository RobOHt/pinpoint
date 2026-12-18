// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { IndexEntry, IndexFile } from "../lib/schema.ts";
import { readData } from "../test/data.ts";
import { CasePicker } from "./CasePicker.tsx";
import { OUTCOME_FILTERS, outcomeMarks } from "./OutcomeMarks.tsx";

function entry(id: string, o: Partial<IndexEntry>): IndexEntry {
  return { id, title: `Title ${id}`, reference: `US${id}`, elements: 4, amended: 1, ...o };
}

const CASES: IndexEntry[] = [
  entry("EP1", { rejected_correct: true, granted_correct: true, gap_found: true, featured: true }),
  entry("EP2", { rejected_correct: false, granted_correct: true, gap_found: true }),
  entry("EP3", { rejected_correct: true, granted_correct: false, gap_found: false }),
  entry("EP4", { rejected_correct: true, granted_correct: true, gap_found: false }),
];

async function openList() {
  await userEvent.click(screen.getByRole("combobox", { name: "Case" }));
  return screen.getByRole("listbox");
}

describe("CasePicker", () => {
  it("marks each case's rejected read, granted read and gap as right or wrong", async () => {
    render(<CasePicker cases={CASES} value="EP1" onChange={() => {}} />);
    const list = await openList();
    const options = within(list).getAllByRole("option");
    expect(options).toHaveLength(4);
    // jsdom joins the spans without the spaces a browser keeps, so the pattern allows for both
    expect(options[1]).toHaveAccessibleName(/EP2.*Rejected\s?read wrong.*Granted\s?read right.*Gap\s?found/);
    expect(options[2]).toHaveAccessibleName(/EP3.*Rejected\s?read right.*Granted\s?read wrong.*Gap\s?missed/);
    expect(within(options[1]).getByText("Rejected").closest(".omark")).toHaveClass("omark--bad");
    expect(within(options[1]).getByText("Granted").closest(".omark")).toHaveClass("omark--ok");
  });

  it("narrows the list to the cases the pipeline got wrong, with counts", async () => {
    const onChange = vi.fn();
    render(<CasePicker cases={CASES} value="EP1" onChange={onChange} />);
    const show = screen.getByRole("combobox", { name: "Show" });
    expect(within(show).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All cases (4)",
      "Pipeline wrong (3)",
      "Rejected read wrong (1)",
      "Granted read wrong (1)",
      "Gap missed (2)",
      "All three right (1)",
    ]);
    await userEvent.selectOptions(show, "wrong");
    let list = await openList();
    expect(within(list).getAllByRole("option").map((o) => o.textContent?.slice(0, 3))).toEqual(["EP2", "EP3", "EP4"]);
    expect(within(list).getByText("Pipeline wrong, 3 cases of 4.")).toBeInTheDocument();
    await userEvent.click(within(list).getByRole("option", { name: /^EP3/ }));
    expect(onChange).toHaveBeenCalledWith("EP3");

    await userEvent.selectOptions(show, "gap");
    list = await openList();
    expect(within(list).getAllByRole("option").map((o) => o.textContent?.slice(0, 3))).toEqual(["EP3", "EP4"]);
    // a search works inside the filter
    await userEvent.type(screen.getByRole("combobox", { name: "Case" }), "EP4");
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(1);
  });

  it("leaves out the filter when the index has no outcomes", () => {
    render(<CasePicker cases={CASES.map(({ id, title, reference, elements, amended }) => ({ id, title, reference, elements, amended }))} value={null} onChange={() => {}} />);
    expect(screen.queryByRole("combobox", { name: "Show" })).not.toBeInTheDocument();
  });

  it("counts the published cases the same way the marks show them", () => {
    const index = readData<IndexFile>("index.json");
    const wrong = OUTCOME_FILTERS.find((f) => f.id === "wrong")!;
    for (const c of index.cases) {
      const marks = outcomeMarks(c);
      expect(wrong.test(c), c.id).toBe(marks.some((m) => !m.ok));
    }
  });
});
