// Text helpers: splitting a text into highlighted segments, the amendment's added words, and word diffs.
import type { Element } from "../verify/types.ts";
import type { AmendmentEntry } from "./schema.ts";

export interface Span<T> {
  start: number;
  end: number;
  data: T;
}

export interface Segment<T> {
  start: number;
  end: number;
  text: string;
  covers: T[];
}

/** Split text at every span boundary. Each segment lists the spans that cover it, in input order. */
export function segment<T>(text: string, spans: Span<T>[]): Segment<T>[] {
  const len = text.length;
  const valid = spans
    .map((s) => ({ ...s, start: clamp(s.start, 0, len), end: clamp(s.end, 0, len) }))
    .filter((s) => s.end > s.start);
  const cuts = new Set<number>([0, len]);
  for (const s of valid) {
    cuts.add(s.start);
    cuts.add(s.end);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out: Segment<T>[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (b <= a) continue;
    out.push({ start: a, end: b, text: text.slice(a, b), covers: valid.filter((s) => s.start <= a && s.end >= b).map((s) => s.data) });
  }
  return out;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Same suffix stripping as pinpoint/align.py::_stem, so the site marks exactly the words the pipeline counted. */
export function stem(word: string): string {
  const w = word.toLowerCase();
  for (const suf of ["ings", "ing", "edly", "ed", "es", "s", "ion", "ions", "ly"]) {
    if (w.length > suf.length + 3 && w.endsWith(suf)) return w.slice(0, -suf.length);
  }
  return w;
}

const WORD = /[A-Za-z0-9]+/g;

export function words(text: string): Array<{ word: string; start: number; end: number }> {
  const out: Array<{ word: string; start: number; end: number }> = [];
  for (const m of text.matchAll(WORD)) {
    const start = m.index ?? 0;
    out.push({ word: m[0], start, end: start + m[0].length });
  }
  return out;
}

/** Where an element's text sits in the claim: its own offsets when they match, else a search. */
export function elementRange(claimText: string, el: Element): [number, number] | null {
  if (claimText.slice(el.start, el.end) === el.text) return [el.start, el.end];
  const i = claimText.indexOf(el.text);
  return i === -1 ? null : [i, i + el.text.length];
}

/**
 * Offsets in the claim text of the words the amendment added: in each amended element, every word whose
 * stem is one of the element's added stems. Neighboring words are merged into one range.
 */
export function addedRanges(
  claimText: string,
  elements: Element[],
  amendment: Record<string, AmendmentEntry> | undefined,
): Array<[number, number]> {
  if (!amendment) return [];
  const ranges: Array<[number, number]> = [];
  for (const el of elements) {
    const entry = amendment[el.id];
    if (!entry || !entry.added_words?.length) continue;
    const range = elementRange(claimText, el);
    if (!range) continue;
    const stems = new Set(entry.added_words.map((w) => w.toLowerCase()));
    const text = claimText.slice(range[0], range[1]);
    for (const w of words(text)) {
      if (stems.has(stem(w.word))) ranges.push([range[0] + w.start, range[0] + w.end]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && /^[ \t]*$/.test(claimText.slice(last[1], r[0]))) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

export type DiffPart = { type: "same" | "add" | "del"; text: string };

/** Word level diff of two short texts (quotes), by longest common subsequence over tokens. */
export function diffWords(a: string, b: string): DiffPart[] {
  const ta = a.match(/\s+|[^\s]+/g) ?? [];
  const tb = b.match(/\s+|[^\s]+/g) ?? [];
  const n = ta.length;
  const m = tb.length;
  if (n * m > 250_000) {
    return a === b ? [{ type: "same", text: a }] : [{ type: "del", text: a }, { type: "add", text: b }];
  }
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const parts: DiffPart[] = [];
  const push = (type: DiffPart["type"], text: string) => {
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ta[i] === tb[j]) {
      push("same", ta[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push("del", ta[i++]);
    } else {
      push("add", tb[j++]);
    }
  }
  while (i < n) push("del", ta[i++]);
  while (j < m) push("add", tb[j++]);
  return parts;
}

/** Shorten text to about `max` characters at a word boundary. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max);
  return `${text.slice(0, cut > max * 0.6 ? cut : max).trimEnd()}…`;
}
