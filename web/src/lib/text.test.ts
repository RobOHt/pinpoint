import { describe, expect, it } from "vitest";
import type { CaseBundle } from "./schema.ts";
import { addedRanges, diffWords, elementRange, segment, stem, truncate, words } from "./text.ts";
import { caseFiles, readData } from "../test/data.ts";

describe("segment", () => {
  it("cuts the text at every span boundary and lists the covering spans", () => {
    const segs = segment("abcdefghij", [
      { start: 2, end: 6, data: "x" },
      { start: 4, end: 8, data: "y" },
    ]);
    expect(segs.map((s) => [s.text, s.covers])).toEqual([
      ["ab", []],
      ["cd", ["x"]],
      ["ef", ["x", "y"]],
      ["gh", ["y"]],
      ["ij", []],
    ]);
  });

  it("clamps spans to the text and drops empty ones", () => {
    const segs = segment("abc", [
      { start: -5, end: 1, data: 1 },
      { start: 2, end: 99, data: 2 },
      { start: 2, end: 2, data: 3 },
    ]);
    expect(segs.map((s) => [s.text, s.covers])).toEqual([
      ["a", [1]],
      ["b", []],
      ["c", [2]],
    ]);
  });
});

describe("stem", () => {
  it("strips suffixes in the order pinpoint/align.py does", () => {
    expect(stem("folding")).toBe("fold");
    expect(stem("located")).toBe("locat");
    expect(stem("portion")).toBe("port");
    expect(stem("portions")).toBe("portion");
    expect(stem("allows")).toBe("allow");
    expect(stem("Information")).toBe("informat");
    expect(stem("runs")).toBe("runs");
    expect(stem("data")).toBe("data");
  });
});

describe("addedRanges", () => {
  // For every amended element in the data, the marked words are exactly the words whose stem the pipeline
  // listed as added, and every listed stem is marked at least once.
  for (const file of caseFiles()) {
    const bundle = readData<CaseBundle>(`cases/${file}`);
    const g = bundle.claims.granted;
    it(`marks the added words of ${bundle.id}`, () => {
      const ranges = addedRanges(g.text, g.elements, g.amendment);
      const marked = ranges.flatMap(([s, e]) => words(g.text.slice(s, e)).map((w) => stem(w.word)));
      const expected = new Set(
        Object.entries(g.amendment ?? {}).flatMap(([id, a]) => {
          const el = g.elements.find((e) => e.id === id);
          return el ? a.added_words.filter((w) => words(el.text).some((x) => stem(x.word) === w)) : [];
        }),
      );
      for (const m of marked) expect(expected.has(m)).toBe(true);
      for (const w of expected) expect(marked).toContain(w);
      for (const [s, e] of ranges) {
        const inside = g.elements.some((el) => {
          const r = elementRange(g.text, el);
          return r && s >= r[0] && e <= r[1] && g.amendment?.[el.id];
        });
        expect(inside).toBe(true);
      }
    });
  }

  it("merges neighboring words into one range", () => {
    const text = "1. A thing comprising:\na folding portion located here.";
    const el = { id: "1[a]", label: "a", text: "a folding portion located here", start: 23, end: 53, part: "body" as const };
    const r = addedRanges(text, [el], { "1[a]": { status: "changed", added_words: ["fold", "port", "locat"] } });
    expect(r.map(([s, e]) => text.slice(s, e))).toEqual(["folding portion located"]);
  });
});

describe("diffWords", () => {
  it("marks inserted and deleted words", () => {
    expect(diffWords("the base member", "the n base member")).toEqual([
      { type: "same", text: "the " },
      { type: "add", text: "n " },
      { type: "same", text: "base member" },
    ]);
    expect(diffWords("a b c", "a c")).toEqual([
      { type: "same", text: "a " },
      { type: "del", text: "b " },
      { type: "same", text: "c" },
    ]);
  });
});

describe("truncate", () => {
  it("cuts at a word boundary and adds an ellipsis", () => {
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("one two three four five", 14)).toBe("one two three…");
  });
});
