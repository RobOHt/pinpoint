import { describe, expect, it } from "vitest";
import type { CaseBundle } from "./schema.ts";
import { letters, parseClaim } from "./claims.ts";
import { caseFiles, readData } from "../test/data.ts";

describe("parseClaim", () => {
  it("labels elements a to z, then aa", () => {
    expect([0, 1, 25, 26, 27].map(letters)).toEqual(["a", "b", "z", "aa", "ab"]);
  });

  it("splits the preamble, the body and the characterizing part", () => {
    const text =
      "1. A device for testing, comprising:\na housing; and\na sensor in the housing,\ncharacterized in that\nthe sensor is wireless.";
    const els = parseClaim(text);
    expect(els.map((e) => [e.id, e.part, e.text])).toEqual([
      ["1[pre]", "preamble", "A device for testing, comprising"],
      ["1[a]", "body", "a housing"],
      ["1[b]", "body", "a sensor in the housing"],
      ["1[c]", "characterizing", "the sensor is wireless"],
    ]);
    for (const e of els) expect(text.slice(e.start, e.end)).toBe(e.text);
  });

  // The site parses pasted claims with the same rules as pinpoint/claims.py. The bundled cases carry the
  // pipeline's own elements, so the two parsers must agree on every claim in the data.
  for (const file of caseFiles()) {
    const bundle = readData<CaseBundle>(`cases/${file}`);
    for (const key of ["rejected", "granted"] as const) {
      it(`gives the pipeline's elements for ${bundle.id} ${key} claim 1`, () => {
        const claim = bundle.claims[key];
        const mine = parseClaim(claim.text, 1).map((e) => ({ id: e.id, start: e.start, end: e.end, part: e.part }));
        const theirs = claim.elements.map((e) => ({ id: e.id, start: e.start, end: e.end, part: e.part }));
        expect(mine).toEqual(theirs);
      });
    }
  }
});
