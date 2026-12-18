// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axisTicks } from "../components/BarChart.tsx";
import { columnFormats, parseNumeric } from "../components/DataTable.tsx";
import type { EvalsFile, EvalStage } from "../lib/schema.ts";
import { fetchFromDisk, readData } from "../test/data.ts";
import Evals, { stageChart } from "./Evals.tsx";

const STAGE: EvalStage = {
  id: "retrieval",
  title: "Finding the paragraph",
  columns: ["Method", "Recall@5", "Cost", "Note"],
  rows: [
    ["BM25", "35.0%", "$0.137", "lexical"],
    ["Hybrid", "41.5%", "$0.2", "fused"],
    ["Chance", "12.6%", "", "random"],
  ],
  chart: { type: "bar", x: "Method", y: ["Recall@5"] },
};

describe("stages with numbers written as text", () => {
  it("reads numbers and units from cells such as 41.0%, $0.137, 33.6 s and 8,486", () => {
    expect(parseNumeric("41.0%")).toEqual({ value: 41, unit: "%" });
    expect(parseNumeric("$0.137")).toEqual({ value: 0.137, unit: "$" });
    expect(parseNumeric("33.6 s")).toEqual({ value: 33.6, unit: "s" });
    expect(parseNumeric("8,486")).toEqual({ value: 8486, unit: "" });
    expect(parseNumeric(0.25)).toEqual({ value: 0.25, unit: "" });
    expect(parseNumeric("31.4 to 38.9")).toBeNull();
    expect(parseNumeric("see the support judge")).toBeNull();
  });

  it("aligns number-like columns to the right but keeps every cell as written", () => {
    const f = columnFormats(STAGE.columns, STAGE.rows);
    expect(f.map((c) => c.numericLike)).toEqual([false, true, true, false]);
  });

  it("charts percentages written as text, labels them as written, on a 0 to 100% axis", () => {
    const chart = stageChart(STAGE)!;
    expect(chart.unit).toBe("%");
    expect(chart.categories).toEqual(["BM25", "Hybrid", "Chance"]);
    expect(chart.series[0].values).toEqual([35, 41.5, 12.6]);
    expect(chart.series[0].labels).toEqual(["35.0%", "41.5%", "12.6%"]);
    expect(stageChart({ ...STAGE, chart: { type: "bar", x: "Method", y: ["Note"] } })).toBeNull();
  });

  it("chooses round axis steps", () => {
    expect(axisTicks(41.5, "%")).toEqual([0, 25, 50, 75, 100]);
    expect(axisTicks(0.42, "")).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(axisTicks(8486, "")).toEqual([0, 2500, 5000, 7500, 10000]);
    expect(axisTicks(33.6, "s")).toEqual([0, 10, 20, 30, 40]);
  });
});

describe("Evals page", () => {
  const evals = readData<EvalsFile>("evals.json");
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchFromDisk());
    window.location.hash = "#/evals";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  it("renders every stage of evals.json, with its cells as written", async () => {
    render(<Evals />);
    for (const s of evals.stages) {
      const heading = await screen.findByRole("heading", { name: s.title, level: 2 });
      const section = heading.closest("section") as HTMLElement;
      if (!s.rows.length) {
        expect(within(section).getByText("This release has no results for this stage.")).toBeInTheDocument();
        continue;
      }
      const table = within(section).getByRole("table", { name: s.title });
      const first = s.rows[0];
      for (const cell of first) {
        if (typeof cell === "string" && cell) expect(table).toHaveTextContent(cell);
      }
    }
  }, 30_000);
});
