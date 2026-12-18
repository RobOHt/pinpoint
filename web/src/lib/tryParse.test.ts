import { describe, expect, it } from "vitest";
import {
  buildChart,
  chartToTable,
  normalizeElementId,
  normalizeParagraph,
  normalizeVerdict,
  parseChartTable,
  parseDocumentText,
  splitCsvLine,
} from "./tryParse.ts";

describe("normalizers", () => {
  it("reads element ids in the forms people type", () => {
    expect(normalizeElementId("1[a]")).toBe("1[a]");
    expect(normalizeElementId("[b]")).toBe("1[b]");
    expect(normalizeElementId("c")).toBe("1[c]");
    expect(normalizeElementId("1a")).toBe("1[a]");
    expect(normalizeElementId("1.d")).toBe("1[d]");
    expect(normalizeElementId("(e)")).toBe("1[e]");
    expect(normalizeElementId("pre")).toBe("1[pre]");
    expect(normalizeElementId("Preamble")).toBe("1[pre]");
    expect(normalizeElementId("1[PRE]")).toBe("1[pre]");
    expect(normalizeElementId("2[aa]")).toBe("2[aa]");
    expect(normalizeElementId("element 1[b]")).toBe("1[b]");
    expect(normalizeElementId("")).toBeNull();
    expect(normalizeElementId("claim one")).toBeNull();
  });

  it("reads paragraph numbers with or without the pinpoint dressing", () => {
    for (const s of ["39", "[0039]", "0039", "¶[0039]", "¶ 39", "D1 ¶[0039]", "para. 39", "paragraph [0039]", "p. 39", " [ 39 ] "]) {
      expect(normalizeParagraph(s), s).toBe(39);
    }
    expect(normalizeParagraph("[0039]-[0041]")).toBeNull();
    expect(normalizeParagraph("page 4")).toBeNull();
    expect(normalizeParagraph("")).toBeNull();
  });

  it("reads verdicts and rejects unknown words", () => {
    expect(normalizeVerdict("Disclosed")).toBe("disclosed");
    expect(normalizeVerdict("not disclosed")).toBe("not_disclosed");
    expect(normalizeVerdict("not_disclosed")).toBe("not_disclosed");
    expect(normalizeVerdict("Not-Disclosed")).toBe("not_disclosed");
    expect(normalizeVerdict("partly")).toBe("suggested");
    expect(normalizeVerdict("")).toBeNull();
    expect(normalizeVerdict("maybe")).toBe("invalid");
  });

  it("splits CSV lines with quoted fields and doubled quotes", () => {
    expect(splitCsvLine('1[a],39,"a quote, with a comma",disclosed')).toEqual(["1[a]", "39", "a quote, with a comma", "disclosed"]);
    expect(splitCsvLine('1[a],39,"he said ""yes""",')).toEqual(["1[a]", "39", 'he said "yes"', ""]);
  });
});

describe("parseChartTable", () => {
  it("reads tab separated rows and skips a header row", () => {
    const text = [
      "element\tparagraph\tquote\tverdict\tmissing",
      "1[pre]\t20\tA touch panel 20 includes a substrate 22.\tdisclosed\t",
      "a\t[0039]\tcarbon nanotube wires 240\tsuggested\tthe wire area",
      "1[b]\t¶[0041]\tthe sensor electrode\t\t",
    ].join("\n");
    const r = parseChartTable(text);
    expect(r.format).toBe("tsv");
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { line: 2, element: "1[pre]", paragraph: 20, quote: "A touch panel 20 includes a substrate 22.", verdict: "disclosed", missing: "" },
      { line: 3, element: "1[a]", paragraph: 39, quote: "carbon nanotube wires 240", verdict: "suggested", missing: "the wire area" },
      { line: 4, element: "1[b]", paragraph: 41, quote: "the sensor electrode", verdict: null, missing: "" },
    ]);
  });

  it("reads comma separated rows, quoted or not", () => {
    const r = parseChartTable(
      ['1[a],39,"first, second and third",disclosed', "1[b],40,an unquoted quote, with a comma,not disclosed", "1[c],41,plain quote"].join("\n"),
    );
    expect(r.format).toBe("csv");
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.element, x.paragraph, x.quote, x.verdict])).toEqual([
      ["1[a]", 39, "first, second and third", "disclosed"],
      ["1[b]", 40, "an unquoted quote, with a comma", "not_disclosed"],
      ["1[c]", 41, "plain quote", null],
    ]);
  });

  it("reads a Markdown table", () => {
    const r = parseChartTable(
      ["| Element | Paragraph | Quote | Verdict |", "|---|---:|---|---|", "| 1[a] | 39 | “the base member” | disclosed |"].join("\n"),
    );
    expect(r.format).toBe("markdown");
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ element: "1[a]", paragraph: 39, quote: "the base member", verdict: "disclosed" });
  });

  it("reports each unreadable line with its number and keeps the good ones", () => {
    const r = parseChartTable(["1[a]\t39\tgood quote", "claim one\t39\tq", "1[b]\tpage 4\tq", "1[c]\t40\t", "1[d]\t41\tq\tperhaps", "1[e]\t42"].join("\n"));
    expect(r.rows.map((x) => x.element)).toEqual(["1[a]"]);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 6]);
    expect(r.errors[0].message).toMatch(/not an element id/);
    expect(r.errors[1].message).toMatch(/not a paragraph number/);
    expect(r.errors[2].message).toMatch(/quote is empty/);
    expect(r.errors[3].message).toMatch(/not a verdict/);
    expect(r.errors[4].message).toMatch(/three columns/);
  });

  it("returns nothing for empty input", () => {
    expect(parseChartTable("  \n\n")).toEqual({ rows: [], errors: [], format: "empty" });
  });

  it("round trips the example table format", () => {
    const rows = [
      { element: "1[a]", paragraph: 39, quote: "a quote, with commas, and “curly” marks", verdict: "not_disclosed" as const, missing: "the wire area" },
      { element: "1[b]", paragraph: 40, quote: "second", verdict: "disclosed" as const, missing: "" },
    ];
    const r = parseChartTable(chartToTable(rows));
    expect(r.errors).toEqual([]);
    expect(r.rows.map(({ line: _line, ...rest }) => rest)).toEqual(rows);
  });
});

describe("buildChart", () => {
  it("groups citations by element and takes the first verdict given", () => {
    const { rows } = parseChartTable(["1[a]\t39\tone\t\t", "1[b]\t40\ttwo\tnot disclosed\tno wire", "1[a]\t41\tthree\tsuggested\tpart", "1[a]\t42\tfour\tdisclosed"].join("\n"));
    const chart = buildChart(rows, { caseId: "X", claim: "pasted", reference: "D", read: "not_anticipated" });
    expect(chart.schema).toBe("pinpoint.chart/1");
    expect(chart.read).toBe("not_anticipated");
    expect(chart.rows.map((r) => r.element)).toEqual(["1[a]", "1[b]"]);
    expect(chart.rows[0].citations).toEqual([
      { paragraph: 39, quote: "one" },
      { paragraph: 41, quote: "three" },
      { paragraph: 42, quote: "four" },
    ]);
    expect(chart.rows[0].verdict).toBe("suggested");
    expect(chart.rows[0].missing).toBe("part");
    expect(chart.rows[1]).toMatchObject({ verdict: "not_disclosed", missing: "no wire" });
  });

  it("defaults to disclosed when no verdict is given", () => {
    const { rows } = parseChartTable("1[a]\t39\tone");
    expect(buildChart(rows, { caseId: "X", claim: "c", reference: "D", read: "anticipated" }).rows[0].verdict).toBe("disclosed");
  });
});

describe("parseDocumentText", () => {
  it("opens a paragraph at each number and joins continuation lines", () => {
    const r = parseDocumentText("[0012] A touch panel\nincludes a substrate.\n\n[13] The layer is thin.\n¶[0014] Last one.");
    expect(r.errors).toEqual([]);
    expect(r.paragraphs).toEqual([
      { n: 12, text: "A touch panel includes a substrate." },
      { n: 13, text: "The layer is thin." },
      { n: 14, text: "Last one." },
    ]);
  });

  it("reports text before the first number and repeated numbers", () => {
    const r = parseDocumentText("Intro text\n[0001] One.\n[0001] Again.");
    expect(r.paragraphs).toEqual([{ n: 1, text: "One." }]);
    expect(r.errors.map((e) => e.line)).toEqual([1, 3]);
  });
});
