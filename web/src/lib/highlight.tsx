// What to highlight for a citation inside its paragraph, and what to say about it. Shared by the side panel on
// the Charts page and the fault examples, so a citation is shown the same way wherever it appears.
import type { ReactNode, RefObject } from "react";
import type { DocumentData, Paragraph } from "../verify/types.ts";
import { anchorQuote, findQuoteElsewhere } from "./anchor.ts";
import { pad4 } from "./format.ts";
import { sameText } from "./locate.ts";
import { segment } from "./text.ts";

export type HighlightKind = "quote" | "wrong";

export interface Highlight {
  start: number;
  end: number;
  /** "quote" marks the quoted words; "wrong" marks a highlight the chart gives that is not the quote. */
  kind: HighlightKind;
}

export interface CitationAnalysis {
  highlights: Highlight[];
  note: ReactNode | null;
  tone: "ok" | "warn" | "fail" | "neutral";
  /** Other paragraphs where the quote is found, when it is not in the cited one. */
  elsewhere: number[];
}

export interface CitationTarget {
  paragraph: number;
  quote?: string;
  start?: number;
  end?: number;
}

function validRange(text: string, s?: number, e?: number): boolean {
  return typeof s === "number" && typeof e === "number" && s >= 0 && e > s && e <= text.length;
}

const LEVEL_NOTE: Record<string, [string, CitationAnalysis["tone"]]> = {
  exact: ["The quote is in this paragraph, verbatim.", "ok"],
  normalized: ["The quote is in this paragraph once quotes, dashes, spacing and line break hyphens are normalized.", "ok"],
  artifact: ["The quote matches this paragraph only after an extraction artifact in the quote is removed.", "warn"],
  brackets: ["The quote matches this paragraph once its bracketed edits are resolved.", "warn"],
  ellipsis: ["The parts of the quote around the ellipsis are in this paragraph, in order.", "ok"],
  fuzzy: ["The quote matches this paragraph only approximately. The quote check lists the words that differ.", "warn"],
};

function spanHoldsQuote(quote: string, shown: string, level: string): boolean {
  const inner = anchorQuote(quote, shown);
  if (!inner || inner.level !== level) return false;
  return /^[\s\p{P}]*$/u.test(shown.slice(0, inner.start) + shown.slice(inner.end));
}

/** "paragraph [0040]" or "paragraphs [0040] and [0041]". */
export function paraList(ns: number[]): string {
  const items = ns.slice(0, 4).map((n) => `[${pad4(n)}]`);
  const more = ns.length > 4 ? ` and ${ns.length - 4} more` : "";
  if (items.length === 1) return `paragraph ${items[0]}`;
  return `paragraphs ${items.slice(0, -1).join(", ")}${more ? ", " : " and "}${items[items.length - 1]}${more}`;
}

function notFound(label: string, elsewhere: number[], lead: string): ReactNode {
  return (
    <>
      {lead}
      {elsewhere.length > 0 ? <> It appears in {paraList(elsewhere)}.</> : <> It is not anywhere in {label}.</>}
    </>
  );
}

/**
 * The highlights and the note for a citation in its paragraph. The quote is anchored with the verifier's own
 * ladder; a highlight the chart gives (start and end) is shown as given and compared with the quote.
 * `doc` is searched when the quote is not in the cited paragraph; it may hold only some of D1's paragraphs.
 */
export function analyzeCitation(target: CitationTarget, para: Paragraph | undefined, doc: DocumentData, label: string): CitationAnalysis {
  if (!para) {
    const elsewhere = target.quote ? findQuoteElsewhere(target.quote, doc, null) : [];
    return {
      highlights: [],
      tone: "fail",
      elsewhere,
      note: (
        <>
          {label} has no paragraph [{pad4(target.paragraph)}].
          {elsewhere.length > 0 && <> The quote appears in {paraList(elsewhere)}.</>}
        </>
      ),
    };
  }
  if (!target.quote) return { highlights: [], note: null, tone: "neutral", elsewhere: [] };

  const located = anchorQuote(target.quote, para.text);
  const given = validRange(para.text, target.start, target.end) ? { start: target.start!, end: target.end! } : null;

  if (given) {
    const shown = para.text.slice(given.start, given.end);
    const sameSpan = !!located && located.start === given.start && located.end === given.end;
    if ((sameSpan && located!.level === "exact") || sameText(shown, target.quote)) {
      return { highlights: [{ ...given, kind: "quote" }], note: "The highlight is exactly the quote.", tone: "ok", elsewhere: [] };
    }
    // As the anchor check does: the highlight holds the quote when the quote matches the highlighted text itself at
    // the same rung of the ladder, with nothing left over but spaces and punctuation.
    if (located && (sameSpan || spanHoldsQuote(target.quote, shown, located.level))) {
      const [note, tone] = LEVEL_NOTE[located.level] ?? ["The highlight holds the quote.", "ok"];
      return { highlights: [{ ...given, kind: "quote" }], note, tone, elsewhere: [] };
    }
    if (located) {
      return {
        highlights: [
          { ...given, kind: "wrong" },
          { start: located.start, end: located.end, kind: "quote" },
        ],
        tone: "fail",
        elsewhere: [],
        note: "The chart highlights a different span than the quote. Its highlight is underlined in red, and the quote itself is marked.",
      };
    }
    const elsewhere = findQuoteElsewhere(target.quote, doc, para.n);
    return {
      highlights: [{ ...given, kind: "wrong" }],
      tone: "fail",
      elsewhere,
      note: notFound(label, elsewhere, "The quote is not in this paragraph, so the highlight cannot show it."),
    };
  }

  if (located) {
    const [note, tone] = LEVEL_NOTE[located.level] ?? ["The quote is in this paragraph.", "ok"];
    return { highlights: [{ start: located.start, end: located.end, kind: "quote" }], note, tone, elsewhere: [] };
  }
  const elsewhere = findQuoteElsewhere(target.quote, doc, para.n);
  return { highlights: [], tone: "fail", elsewhere, note: notFound(label, elsewhere, "The quote is not in this paragraph.") };
}

/** Paragraph text with its highlights marked. The first mark gets `markRef`, so a caller can scroll to it. */
export function MarkedParagraph({
  text,
  highlights,
  markRef,
  start = 0,
  end = text.length,
}: {
  text: string;
  highlights: Highlight[];
  markRef?: RefObject<HTMLElement | null>;
  /** Show only this part of the text (offsets stay those of the whole text). */
  start?: number;
  end?: number;
}) {
  const inside = highlights
    .filter((h) => h.end > start && h.start < end)
    .map((h) => ({ start: Math.max(h.start, start) - start, end: Math.min(h.end, end) - start, data: h.kind }));
  const shown = text.slice(start, end);
  if (!inside.length) return <>{shown}</>;
  let refSet = false;
  return (
    <>
      {segment(shown, inside).map((s) => {
        if (!s.covers.length) return <span key={s.start}>{s.text}</span>;
        const isQuote = s.covers.includes("quote");
        const isWrong = s.covers.includes("wrong");
        const attachRef = !!markRef && !refSet;
        if (attachRef) refSet = true;
        return (
          <mark
            key={s.start}
            className={`hl${isQuote ? " hl--quote" : ""}${isWrong ? " hl--wrong" : ""}`}
            ref={attachRef ? (markRef as RefObject<HTMLElement>) : undefined}
          >
            {s.text}
          </mark>
        );
      })}
    </>
  );
}

/**
 * Windows of a long text around the given ranges, each widened by `pad` characters and cut at word boundaries.
 * Windows that overlap or nearly touch are merged. Without ranges, the start of the text.
 */
export function excerptWindows(text: string, ranges: Array<[number, number]>, pad = 140): Array<[number, number]> {
  const len = text.length;
  if (len <= pad * 2.5) return [[0, len]];
  const valid = ranges.filter(([s, e]) => e > s && s >= 0 && e <= len);
  if (!valid.length) {
    const cut = text.lastIndexOf(" ", pad * 2);
    return [[0, cut > pad ? cut : pad * 2]];
  }
  const windows = valid
    .map(([s, e]): [number, number] => {
      let a = Math.max(0, s - pad);
      let b = Math.min(len, e + pad);
      if (a > 0) {
        const sp = text.indexOf(" ", a);
        if (sp !== -1 && sp < s) a = sp + 1;
      }
      if (b < len) {
        const sp = text.lastIndexOf(" ", b);
        if (sp > e) b = sp;
      }
      return [a, b];
    })
    .sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const w of windows) {
    const last = merged[merged.length - 1];
    if (last && w[0] <= last[1] + 40) last[1] = Math.max(last[1], w[1]);
    else merged.push([w[0], w[1]]);
  }
  // A window that reaches close to either end takes in the rest, so no ellipsis stands for a few words.
  if (merged[0][0] < 40) merged[0][0] = 0;
  const tail = merged[merged.length - 1];
  if (len - tail[1] < 40) tail[1] = len;
  return merged;
}
