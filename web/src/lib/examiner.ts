// The Examiner column: the D1 paragraphs the examiner cited for each element.
// For the rejected claim they come straight from the examiner's feature mapping. For the granted claim, an
// element that carries the amendment was, by the grant, not found in D1. The pipeline exports the paragraphs
// that each element the amendment left unchanged inherits from the rejected element it repeats
// (claims.granted.examiner.elements). Older files lack that mapping, and then an unchanged element is matched
// here to the rejected element it repeats (same content words as pinpoint/align.py).
import type { Element } from "../verify/types.ts";
import type { CaseBundle, ClaimKey } from "./schema.ts";
import { stem, words } from "./text.ts";

export interface ExaminerCell {
  paragraphs: number[];
  figures: string[];
  quotes: string[];
  /** The rejected element the paragraphs come from, when it is not the same id. */
  via?: string;
  /** The element carries the amendment. */
  amended?: boolean;
  /** The amendment reworded the element without the element carrying it alone (a changed preamble). */
  changed?: boolean;
}

const STOP = new Set(
  ("a an the said of to and or for in on at by with is are be being which that wherein whereby from as its it this " +
    "each one least further comprising comprises including configured adapted so such than into via having has").split(" "),
);

export function contentStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of words(text)) {
    const s = stem(w.word);
    if (!STOP.has(s) && !/^\d+$/.test(s)) out.add(s);
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** For each granted element, the rejected element it repeats (or null when it is new or amended). */
export function matchToRejected(granted: Element[], rejected: Element[]): Map<string, string | null> {
  const rej = rejected.map((r) => ({ id: r.id, pre: r.part === "preamble", set: contentStems(r.text) }));
  const out = new Map<string, string | null>();
  for (const g of granted) {
    if (g.part === "preamble") {
      out.set(g.id, rej.find((r) => r.pre)?.id ?? null);
      continue;
    }
    const gs = contentStems(g.text);
    let best: string | null = null;
    let bestSim = 0;
    for (const r of rej) {
      if (r.pre) continue;
      const sim = jaccard(gs, r.set);
      if (sim > bestSim) {
        best = r.id;
        bestSim = sim;
      }
    }
    out.set(g.id, bestSim >= 0.3 ? best : null);
  }
  return out;
}

export function examinerCells(bundle: CaseBundle, claim: ClaimKey): Map<string, ExaminerCell> {
  const rejected = bundle.claims.rejected;
  const map = new Map<string, ExaminerCell>();
  const cellFor = (rejectedId: string) => {
    const e = rejected.examiner?.elements?.[rejectedId];
    return e ? { paragraphs: [...(e.paragraphs ?? [])], figures: e.figures ?? [], quotes: e.quotes ?? [] } : null;
  };
  if (claim === "rejected") {
    for (const el of rejected.elements) {
      const c = cellFor(el.id);
      if (c) map.set(el.id, c);
    }
    return map;
  }
  const granted = bundle.claims.granted;
  const amended = new Set(granted.examiner?.amended_elements ?? []);
  const own = granted.examiner?.elements;
  if (own) {
    for (const el of granted.elements) {
      if (amended.has(el.id)) {
        map.set(el.id, { paragraphs: [], figures: [], quotes: [], amended: true });
        continue;
      }
      const e = own[el.id];
      if (e) {
        const from = e.from_rejected_element;
        map.set(el.id, {
          paragraphs: [...(e.paragraphs ?? [])],
          figures: e.figures ?? [],
          quotes: e.quotes ?? [],
          ...(from && from !== el.id ? { via: from } : {}),
        });
      } else if (granted.amendment?.[el.id]) {
        map.set(el.id, { paragraphs: [], figures: [], quotes: [], changed: true });
      }
    }
    return map;
  }
  const matches = matchToRejected(granted.elements, rejected.elements);
  for (const el of granted.elements) {
    if (amended.has(el.id)) {
      map.set(el.id, { paragraphs: [], figures: [], quotes: [], amended: true });
      continue;
    }
    const via = matches.get(el.id);
    if (!via) continue;
    const c = cellFor(via);
    if (c) map.set(el.id, via === el.id ? c : { ...c, via });
  }
  return map;
}
