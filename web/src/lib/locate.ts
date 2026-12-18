// Where a quote sits inside a paragraph, for highlighting. The verifier decides whether a citation is right;
// this only finds the span to show, with the same first rungs of the normalization ladder (exact, then
// normalized, then fragments around an ellipsis).
import type { DocumentData } from "../verify/types.ts";

export type MatchLevel = "exact" | "normalized" | "ellipsis";

export interface Located {
  start: number;
  end: number;
  level: MatchLevel;
}

// Curly and low quotes and primes become straight quotes.
const QUOTES: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
};
// Hyphen, non-breaking hyphen, figure dash, en dash, em dash, horizontal bar, minus, small and fullwidth hyphen.
const DASHES = /[‐‑‒–—―−﹘﹣－]/;
// Soft hyphen, zero width space, non-joiner, joiner, word joiner, byte order mark.
const DROP = /[­​‌‍⁠﻿]/;

interface Normalized {
  text: string;
  /** map[i] is the offset in the original text of normalized character i; map[text.length] is the end. */
  map: number[];
}

/** NFKC per character, unified quotes and dashes, soft hyphens and zero width characters dropped, runs of whitespace as one space. Case is kept. */
export function normalizeWithMap(src: string): Normalized {
  let out = "";
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (DROP.test(ch)) continue;
    if (/\s/.test(ch)) {
      if (!prevSpace && out.length > 0) {
        out += " ";
        map.push(i);
      }
      prevSpace = true;
      continue;
    }
    prevSpace = false;
    let rep = QUOTES[ch] ?? (DASHES.test(ch) ? "-" : ch.normalize("NFKC"));
    if (rep.length === 0) rep = ch;
    for (const r of rep) {
      out += r;
      map.push(i);
    }
  }
  // drop a trailing space
  if (out.endsWith(" ")) {
    out = out.slice(0, -1);
    map.pop();
  }
  map.push(src.length);
  return { text: out, map };
}

function normalizeQuote(q: string): string {
  return normalizeWithMap(q).text;
}

/** End offset in the original text for a normalized end index (exclusive). */
function endOffset(n: Normalized, normEnd: number): number {
  if (normEnd <= 0) return n.map[0] ?? 0;
  return n.map[normEnd - 1] + 1;
}

export function locateQuote(quote: string, text: string): Located | null {
  const q = quote.trim();
  if (!q) return null;
  const exact = text.indexOf(q);
  if (exact !== -1) return { start: exact, end: exact + q.length, level: "exact" };

  const nt = normalizeWithMap(text);
  const nq = normalizeQuote(q);
  if (nq) {
    const i = nt.text.indexOf(nq);
    if (i !== -1) return { start: nt.map[i], end: endOffset(nt, i + nq.length), level: "normalized" };
  }

  // fragments around "..." found in order
  const parts = q
    .split(/\.{3,}|…/)
    .map((p) => normalizeQuote(p.trim().replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, "")))
    .filter((p) => p.length >= 3);
  if (parts.length >= 2) {
    let from = 0;
    let first = -1;
    let last = -1;
    for (const p of parts) {
      const i = nt.text.indexOf(p, from);
      if (i === -1) return null;
      if (first === -1) first = i;
      last = i + p.length;
      from = last;
    }
    return { start: nt.map[first], end: endOffset(nt, last), level: "ellipsis" };
  }
  return null;
}

/** Paragraph numbers of the document where the quote can be found. */
export function findInDocument(quote: string, doc: DocumentData): number[] {
  const out: number[] = [];
  for (const p of doc.paragraphs) if (locateQuote(quote, p.text)) out.push(p.n);
  return out;
}

/** True when the two texts are the same after normalization. */
export function sameText(a: string, b: string): boolean {
  return normalizeQuote(a) === normalizeQuote(b);
}
