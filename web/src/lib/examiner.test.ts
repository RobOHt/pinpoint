import { describe, expect, it } from "vitest";
import type { CaseBundle } from "./schema.ts";
import { examinerCells, matchToRejected } from "./examiner.ts";
import { caseFiles, readData } from "../test/data.ts";

/** A copy of a bundle without the exported mapping of the granted claim, as older files have it. */
function withoutGrantedMapping(bundle: CaseBundle): CaseBundle {
  const { elements: _dropped, ...examiner } = bundle.claims.granted.examiner;
  return { ...bundle, claims: { ...bundle.claims, granted: { ...bundle.claims.granted, examiner } } };
}

describe("examinerCells", () => {
  for (const file of caseFiles()) {
    const bundle = readData<CaseBundle>(`cases/${file}`);
    it(`maps ${bundle.id}: rejected elements directly, granted elements from the exported mapping`, () => {
      const rej = examinerCells(bundle, "rejected");
      for (const el of bundle.claims.rejected.elements) {
        const e = bundle.claims.rejected.examiner.elements[el.id];
        if (e) expect(rej.get(el.id)?.paragraphs).toEqual(e.paragraphs);
      }
      const gra = examinerCells(bundle, "granted");
      const amended = bundle.claims.granted.examiner.amended_elements;
      const own = bundle.claims.granted.examiner.elements;
      for (const el of bundle.claims.granted.elements) {
        const cell = gra.get(el.id);
        if (amended.includes(el.id)) {
          expect(cell?.amended, el.id).toBe(true);
        } else if (own?.[el.id]) {
          // Unchanged elements inherit the paragraphs of the rejected element they repeat, and name it when it differs.
          expect(cell?.paragraphs, el.id).toEqual(own[el.id].paragraphs);
          const from = own[el.id].from_rejected_element;
          expect(cell?.via, el.id).toBe(from && from !== el.id ? from : undefined);
        } else if (own) {
          // No mapping: either reworded by the amendment, or the examiner cited no paragraph for it.
          expect(cell === undefined || cell.changed === true, el.id).toBe(true);
          if (cell?.changed) expect(bundle.claims.granted.amendment?.[el.id], el.id).toBeTruthy();
        }
      }
    });
  }

  it("falls back to matching words when the bundle has no granted mapping", () => {
    for (const file of caseFiles().slice(0, 10)) {
      const bundle = withoutGrantedMapping(readData<CaseBundle>(`cases/${file}`));
      const gra = examinerCells(bundle, "granted");
      for (const id of bundle.claims.granted.examiner.amended_elements) expect(gra.get(id)?.amended).toBe(true);
      // the preamble of the granted claim repeats the rejected preamble
      const pre = bundle.claims.granted.elements.find((e) => e.part === "preamble");
      if (pre && !bundle.claims.granted.examiner.amended_elements.includes(pre.id)) {
        expect(gra.get(pre.id)?.paragraphs).toEqual(bundle.claims.rejected.examiner.elements["1[pre]"]?.paragraphs ?? undefined);
      }
    }
  });

  it("matches an unchanged granted element to the rejected element it repeats, even under another label", () => {
    const rejected = [
      { id: "1[pre]", label: "pre", text: "A method comprising", start: 0, end: 19, part: "preamble" as const },
      { id: "1[a]", label: "a", text: "suspending a target service program when it is running", start: 20, end: 70, part: "body" as const },
    ];
    const granted = [
      { id: "1[pre]", label: "pre", text: "A method for identity verification comprising", start: 0, end: 40, part: "preamble" as const },
      { id: "1[a]", label: "a", text: "detecting, by a control program, a call interface of a target function", start: 41, end: 100, part: "body" as const },
      { id: "1[b]", label: "b", text: "suspending the target service program when it is running the target process", start: 101, end: 170, part: "body" as const },
    ];
    const m = matchToRejected(granted, rejected);
    expect(m.get("1[pre]")).toBe("1[pre]");
    expect(m.get("1[b]")).toBe("1[a]");
    expect(m.get("1[a]")).toBeNull();
  });

  it("uses the granted claim's own examiner mapping when the bundle has one, and names the rejected element", () => {
    const bundle = readData<CaseBundle>(`cases/${caseFiles()[0]}`);
    const first = bundle.claims.granted.elements.find((e) => !bundle.claims.granted.examiner.amended_elements.includes(e.id))!;
    const withOwn: CaseBundle = {
      ...bundle,
      claims: {
        ...bundle.claims,
        granted: {
          ...bundle.claims.granted,
          examiner: { ...bundle.claims.granted.examiner, elements: { [first.id]: { paragraphs: [7, 8], from_rejected_element: "1[zz]" } } },
        },
      },
    };
    const cell = examinerCells(withOwn, "granted").get(first.id);
    expect(cell?.paragraphs).toEqual([7, 8]);
    expect(cell?.via).toBe("1[zz]");
  });
});
