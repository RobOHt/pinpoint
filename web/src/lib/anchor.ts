// The span to highlight for a quote inside a paragraph when the chart gives no start and end. It is the span
// the verifier's quote ladder finds (verify/normalize.ts), so the highlight is the text the checks matched.
// The site's own locator is only a fallback in case the verifier throws on unusual input.
import type { DocumentData } from "../verify/types.ts";
import { ladder, ParagraphForms, QuoteForms, search } from "../verify/normalize.ts";
import { findInDocument as fallbackFind, locateQuote } from "./locate.ts";

export interface Anchor {
  start: number;
  end: number;
  /** The ladder rung: exact, normalized, artifact, brackets, ellipsis or fuzzy. */
  level: string;
}

export function anchorQuote(quote: string, paragraphText: string): Anchor | null {
  if (!quote.trim()) return null;
  try {
    const m = ladder(QuoteForms.of(quote), new ParagraphForms(0, paragraphText));
    return m ? { start: m.span[0], end: m.span[1], level: m.level } : null;
  } catch {
    return locateQuote(quote, paragraphText);
  }
}

/** Paragraphs other than `skip` where the quote is found, at the best rung that finds it anywhere. */
export function findQuoteElsewhere(quote: string, doc: DocumentData, skip: number | null): number[] {
  if (!quote.trim()) return [];
  try {
    const [, found] = search(
      QuoteForms.of(quote),
      doc.paragraphs.map((p) => new ParagraphForms(p.n, p.text)),
      skip,
    );
    return found;
  } catch {
    return fallbackFind(quote, doc).filter((n) => n !== skip);
  }
}
