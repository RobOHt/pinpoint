import { describe, expect, it } from "vitest";
import type { DocumentData } from "../verify/types.ts";
import { analyzeCitation, excerptWindows } from "./highlight.tsx";

const TEXT = "At 506, a row 204 or other desired group of cells 202 is enabled. The row is then read out.";
const DOC: DocumentData = { pub: "US1", title: "", source_url: "", paragraphs: [{ n: 47, text: TEXT }] };

describe("analyzeCitation", () => {
  it("accepts a highlight that holds the quote at a lower rung of the ladder, as the anchor check does", () => {
    // the quote has a stray "n" after "506,", and the highlight covers the sentence with its full stop
    const a = analyzeCitation({ paragraph: 47, quote: "At 506, n a row 204 or other desired group of cells 202 is enabled.", start: 0, end: 65 }, DOC.paragraphs[0], DOC, "D1");
    expect(a.highlights).toEqual([{ start: 0, end: 65, kind: "quote" }]);
    expect(a.tone).toBe("warn");
    expect(String(a.note)).toMatch(/extraction artifact/);
  });

  it("marks both spans when the highlight sits on another sentence", () => {
    const a = analyzeCitation({ paragraph: 47, quote: "The row is then read out.", start: 0, end: 65 }, DOC.paragraphs[0], DOC, "D1");
    expect(a.highlights).toEqual([
      { start: 0, end: 65, kind: "wrong" },
      { start: 66, end: 91, kind: "quote" },
    ]);
    expect(a.tone).toBe("fail");
  });

  it("says when the highlight is exactly the quote", () => {
    const a = analyzeCitation({ paragraph: 47, quote: "The row is then read out.", start: 66, end: 91 }, DOC.paragraphs[0], DOC, "D1");
    expect(a.note).toBe("The highlight is exactly the quote.");
  });
});

describe("excerptWindows", () => {
  const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");

  it("keeps a short text whole", () => {
    expect(excerptWindows(TEXT, [[3, 10]])).toEqual([[0, TEXT.length]]);
  });

  it("widens each range to word boundaries and merges ranges that nearly touch", () => {
    const a = long.indexOf("word50");
    const b = long.indexOf("word52") + "word52".length;
    const c = long.indexOf("word100");
    const windows = excerptWindows(long, [
      [a, b],
      [c, c + 7],
    ], 40);
    expect(windows).toHaveLength(2);
    for (const [s, e] of windows) {
      expect(s === 0 || long[s - 1] === " ").toBe(true);
      expect(e === long.length || long[e] === " ").toBe(true);
    }
    expect(windows[0][0]).toBeLessThan(a);
    expect(windows[0][1]).toBeGreaterThanOrEqual(b);
    expect(windows[1][0]).toBeLessThanOrEqual(c);
    const merged = excerptWindows(long, [
      [a, a + 6],
      [b - 6, b],
    ], 40);
    expect(merged).toHaveLength(1);
  });

  it("shows the start of the text when there is nothing to mark", () => {
    const [[s, e]] = excerptWindows(long, [], 40);
    expect(s).toBe(0);
    expect(e).toBeLessThan(long.length);
  });
});
