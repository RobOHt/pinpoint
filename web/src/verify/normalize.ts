// Quote normalization and the quote matching ladder used by the deterministic verifier.
//
// Twin of pinpoint/normalize.py: the same functions with the same behavior, held to identical output by
// tests/fixtures/verify_cases.json, so change them together. See the Python module for the ladder:
// exact, normalized, artifact, brackets, ellipsis, fuzzy. The normalized level keeps case, except that the
// quote's first letter may differ in case from the source (first_letter_case).
//
// Normalized texts keep, for every character, the offset of the original character it came from, so a
// match in normalized text maps back to exact offsets in the paragraph. Offsets are UTF-16 indices,
// which equal the Python code point indices because documents carry no astral plane characters.

export const WHITESPACE = new Set<string>([
  " ", "\t", "\n", "\r", "\f", "\v", "\u0085", "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003",
  "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009", "\u200a", "\u2028", "\u2029", "\u202f",
  "\u205f", "\u3000",
]);
const WS_CLASS = "[ \\t\\n\\r\\f\\v\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
export const WS_RUN = new RegExp(WS_CLASS + "+", "g");

const SOFT_HYPHEN = "\u00ad";
const ZERO_WIDTH = new Set<string>(["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff"]);
const LIGATURES: Record<string, string> = {
  "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl", "\ufb05": "st", "\ufb06": "st",
};
const QUOTE_MARKS: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'", "\u2032": "'", "\u2039": "'", "\u203a": "'",
  "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u201f": '"', "\u2033": '"', "\u00ab": '"', "\u00bb": '"',
};
const DASHES = new Set<string>([
  "\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015", "\u2043", "\u2212", "\u2e3a", "\u2e3b", "\ufe58",
  "\ufe63", "\uff0d",
]);

// Normalization steps in the order they are reported in details.normalizations. first_letter_case is never
// applied by normalize(); the normalized level adds it to the readings that change the first letter's case.
export const STEPS = [
  "whitespace", "quotes", "dashes", "soft_hyphens", "zero_width", "ligatures", "unicode_nfkc",
  "hyphenated_line_break", "enclosing_quotes", "edge_ellipsis", "edge_punctuation", "first_letter_case",
] as const;
type Step = (typeof STEPS)[number];
const BIT = Object.fromEntries(STEPS.map((s, i) => [s, 1 << i])) as Record<Step, number>;

export const LEVELS = ["exact", "normalized", "artifact", "brackets", "ellipsis", "fuzzy"] as const;
export type Level = (typeof LEVELS)[number];
export const RANK: Record<Level, number> = { exact: 0, normalized: 1, artifact: 2, brackets: 3, ellipsis: 4, fuzzy: 5 };
const MAX_SPANS = 20; // occurrences kept per match
const MAX_DIFF = 10; // differing token groups kept per fuzzy match

// An ellipsis: three or more dots, optionally spaced, optionally in square or round brackets.
const ELLIPSIS = String.raw`(?:\[ ?(?:\. ?){2,}\. ?\]|\( ?(?:\. ?){2,}\. ?\)|(?:\. ?){2,}\.)`;
const LEAD_ELLIPSIS = new RegExp("^" + ELLIPSIS + " ?");
const TRAIL_ELLIPSIS = new RegExp(" ?" + ELLIPSIS + "$");
const INNER_ELLIPSIS = new RegExp(" ?" + ELLIPSIS + " ?");

// Extraction artifacts in a quote: a literal backslash escape, and a stray letter or bullet between two
// sentences or clauses (". n The", ", n which"), left by a broken line break or a list bullet.
const LITERAL_ESCAPE_SRC = String.raw`\\[nrt]`;
const STRAY_SRC = "([.!?;:,]) ([A-Za-z\u2022\u2023\u2219\u25aa\u25a0\u25a1\u25cf\u25e6\u00b7]) (?=[A-Za-z0-9(\"'\\[])";

const TOKEN_SRC = String.raw`[\p{L}\p{N}]+`; // Python: [^\W_]+
const HAS_TOKEN = /[\p{L}\p{N}]/u;

function fold(c: string): [string, number] {
  if (c === SOFT_HYPHEN) return ["", BIT.soft_hyphens];
  if (ZERO_WIDTH.has(c)) return ["", BIT.zero_width];
  if (WHITESPACE.has(c)) return [" ", c === " " ? 0 : BIT.whitespace];
  if (c in LIGATURES) return [LIGATURES[c], BIT.ligatures];
  if (c in QUOTE_MARKS) return [QUOTE_MARKS[c], BIT.quotes];
  if (DASHES.has(c)) return ["-", BIT.dashes];
  if (c.codePointAt(0)! < 128) return [c, 0];
  const n = c.normalize("NFKC");
  if (n === c) return [c, 0];
  let out = "";
  for (const ch of n) {
    // NFKC can produce spaces, dashes or quotation marks
    if (WHITESPACE.has(ch)) out += " ";
    else if (ch in QUOTE_MARKS) out += QUOTE_MARKS[ch];
    else if (DASHES.has(ch)) out += "-";
    else if (ch !== SOFT_HYPHEN && !ZERO_WIDTH.has(ch)) out += ch;
  }
  return [out, BIT.unicode_nfkc];
}

function isLowerAscii(ch: string): boolean {
  return ch >= "a" && ch <= "z" && ch.length === 1;
}

export function stripWs(text: string): string {
  let a = 0;
  let b = text.length;
  while (a < b && WHITESPACE.has(text[a])) a++;
  while (b > a && WHITESPACE.has(text[b - 1])) b--;
  return text.slice(a, b);
}

export function collapse(text: string): string {
  return stripWs(text.replace(WS_RUN, " "));
}

export class Normalized {
  text: string;
  pos: number[];
  touched: number[];
  steps: number;
  untrimmed: string; // quotes only: the text before the quote edges were trimmed
  untrimmedSteps: number; // quotes only: step bits before the quote edges were trimmed
  constructor(text: string, pos: number[], touched: number[], steps: number, untrimmed: string, untrimmedSteps: number) {
    this.text = text;
    this.pos = pos;
    this.touched = touched;
    this.steps = steps;
    this.untrimmed = untrimmed;
    this.untrimmedSteps = untrimmedSteps;
  }
  /** Original offsets of the normalized span [a, b). */
  span(a: number, b: number): [number, number] {
    return [this.pos[a], this.pos[b - 1] + 1];
  }
  stepsIn(start: number, end: number): number {
    let bits = 0;
    for (let i = start; i < Math.min(end, this.touched.length); i++) bits |= this.touched[i];
    return bits;
  }
}

function dropEdges(chars: string[], pos: number[], a: number, b: number): [string[], number[]] {
  let c = chars.slice(a, b);
  let p = pos.slice(a, b);
  while (c.length && c[0] === " ") {
    c = c.slice(1);
    p = p.slice(1);
  }
  while (c.length && c[c.length - 1] === " ") {
    c = c.slice(0, -1);
    p = p.slice(0, -1);
  }
  return [c, p];
}

function countChar(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

/** Normalize a paragraph or a quote, keeping the map back to original offsets. */
export function normalize(text: string, isQuote = false): Normalized {
  const touched = new Array<number>(text.length).fill(0);
  // Leading and trailing whitespace is dropped without being reported as a normalization.
  let a = 0;
  let b = text.length;
  while (a < b && WHITESPACE.has(text[a])) a++;
  while (b > a && WHITESPACE.has(text[b - 1])) b--;
  const chars: string[] = [];
  const pos: number[] = [];
  let i = a;
  while (i < b) {
    const c = String.fromCodePoint(text.codePointAt(i)!);
    const [out, bit] = fold(c);
    if (bit) touched[i] |= bit;
    for (let k = 0; k < out.length; k++) {
      chars.push(out[k]);
      pos.push(i);
    }
    i += c.length;
  }
  // collapse whitespace runs
  const c2: string[] = [];
  const p2: number[] = [];
  for (let k = 0; k < chars.length; k++) {
    const ch = chars[k];
    if (ch === " " && (c2.length === 0 || c2[c2.length - 1] === " ")) {
      touched[pos[k]] |= BIT.whitespace;
      continue;
    }
    c2.push(ch);
    p2.push(pos[k]);
  }
  if (c2.length && c2[c2.length - 1] === " ") {
    touched[p2[p2.length - 1]] |= BIT.whitespace;
    c2.pop();
    p2.pop();
  }
  // hyphenated line break: "detec- tor" -> "detector"
  let c3: string[] = [];
  let p3: number[] = [];
  const n = c2.length;
  let k = 0;
  while (k < n) {
    if (c2[k] === "-" && k + 2 < n && c2[k + 1] === " " && c3.length && isLowerAscii(c3[c3.length - 1]) &&
        isLowerAscii(c2[k + 2])) {
      touched[p2[k]] |= BIT.hyphenated_line_break;
      touched[p2[k + 1]] |= BIT.hyphenated_line_break;
      k += 2;
      continue;
    }
    c3.push(c2[k]);
    p3.push(p2[k]);
    k++;
  }
  const untrimmed = c3.join("");
  let untrimmedSteps = 0;
  for (const t of touched) untrimmedSteps |= t;
  if (isQuote) [c3, p3] = trimQuoteEdges(c3, p3, touched);
  let steps = 0;
  for (const t of touched) steps |= t;
  return new Normalized(c3.join(""), p3, touched, steps, untrimmed, untrimmedSteps);
}

/** Drop what a quoter adds at the edges of a quote: enclosing quotation marks, a leading or trailing
 * ellipsis, and punctuation at the cut (a trailing comma, an unbalanced closing bracket). */
function trimQuoteEdges(c3: string[], p3: number[], touched: number[]): [string[], number[]] {
  let changed = true;
  while (changed && c3.length > 1) {
    changed = false;
    const joined = c3.join("");
    const first = c3[0];
    const last = c3[c3.length - 1];
    if (c3.length >= 3 && first === last && (first === '"' || first === "'") &&
        (first === "'" || !joined.slice(1, -1).includes('"'))) {
      touched[p3[0]] |= BIT.enclosing_quotes;
      touched[p3[p3.length - 1]] |= BIT.enclosing_quotes;
      [c3, p3] = dropEdges(c3, p3, 1, c3.length - 1);
      changed = true;
      continue;
    }
    let m = LEAD_ELLIPSIS.exec(joined);
    if (m && m[0].length < joined.length) {
      for (const p of p3.slice(0, m[0].length)) touched[p] |= BIT.edge_ellipsis;
      [c3, p3] = dropEdges(c3, p3, m[0].length, c3.length);
      changed = true;
      continue;
    }
    m = TRAIL_ELLIPSIS.exec(joined);
    if (m && m.index > 0) {
      for (const p of p3.slice(m.index)) touched[p] |= BIT.edge_ellipsis;
      [c3, p3] = dropEdges(c3, p3, 0, m.index);
      changed = true;
      continue;
    }
    if (",;:.!?".includes(last) || (last === ")" && countChar(joined, "(") < countChar(joined, ")"))) {
      touched[p3[p3.length - 1]] |= BIT.edge_punctuation;
      [c3, p3] = dropEdges(c3, p3, 0, c3.length - 1);
      changed = true;
      continue;
    }
    if (",;:.!?".includes(first) || (first === "(" && countChar(joined, "(") > countChar(joined, ")"))) {
      touched[p3[0]] |= BIT.edge_punctuation;
      [c3, p3] = dropEdges(c3, p3, 1, c3.length);
      changed = true;
    }
  }
  return [c3, p3];
}

export function stepNames(bits: number): string[] {
  return STEPS.filter((s) => (bits & BIT[s]) !== 0);
}

export type Token = [string, number, number];

/** Word tokens (runs of letters and digits) with their offsets in text. */
export function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(new RegExp(TOKEN_SRC, "gu"))) out.push([m[0], m.index!, m.index! + m[0].length]);
  return out;
}

export interface Artifact {
  kind: "literal_escape" | "stray_letter";
  text: string;
}

const MAX_READINGS = 64; // artifact level readings tried per quote, besides the one without every candidate

/** The number of combinations of size items out of k. */
function choose(k: number, size: number): number {
  let r = 1;
  for (let i = 0; i < size; i++) r = Math.floor((r * (k - i)) / (i + 1));
  return r;
}

function rfind(text: string, ch: string, end: number): number {
  for (let i = Math.min(end, text.length) - 1; i >= 0; i--) if (text[i] === ch) return i;
  return -1;
}

/** text[a:b] with the word before and the word after it, for evidence. */
function context(text: string, a: number, b: number): string {
  const left = rfind(text, " ", Math.max(0, a - 1));
  const right = text.indexOf(" ", b + 1);
  return text.slice(left + 1, right !== -1 ? right : text.length);
}

/** Index combinations in lexicographic order, as Python's itertools.combinations gives them. */
function combinations(k: number, size: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, acc: number[]): void => {
    if (acc.length === size) {
      out.push(acc);
      return;
    }
    for (let i = start; i < k; i++) rec(i + 1, [...acc, i]);
  };
  rec(0, []);
  return out;
}

export type ArtifactReading = [string, Artifact[], string];

/** Readings of a normalized quote with extraction artifacts removed, in the order they are tried.
 * A literal escape ("\n") is always replaced by a space. Stray letters between two sentences or clauses are
 * removed one at a time first, then two at a time, and so on while the readings stay within MAX_READINGS, and
 * last all of them at once, because the same pattern also matches real one letter words (", a sensor, a key");
 * a reading is only accepted when it is in the paragraph. Each reading is
 * [text, artifacts removed, evidence around the first one]. */
export function artifactVariants(text: string): ArtifactReading[] {
  const escapes = [...text.matchAll(new RegExp(LITERAL_ESCAPE_SRC, "g"))];
  const escArts: Artifact[] = escapes.map((m) => ({ kind: "literal_escape", text: m[0] }));
  const escEv = escapes.length ? context(text, escapes[0].index!, escapes[0].index! + escapes[0][0].length) : "";
  const base = escapes.length ? collapse(text.replace(new RegExp(LITERAL_ESCAPE_SRC, "g"), " ")) : text;
  const out: ArtifactReading[] = [];
  if (escapes.length) out.push([base, escArts, escEv]);
  const strays = [...base.matchAll(new RegExp(STRAY_SRC, "g"))];
  const k = strays.length;
  if (k === 0) return out;
  const sizes: number[] = [];
  let total = 0;
  for (let size = 1; size < k; size++) {
    const count = choose(k, size);
    if (total + count > MAX_READINGS) break;
    sizes.push(size);
    total += count;
  }
  sizes.push(k);
  for (const size of sizes) {
    for (const combo of combinations(k, size)) {
      let t = "";
      let last = 0;
      for (const idx of combo) {
        const m = strays[idx];
        t += base.slice(last, m.index!) + m[1] + " ";
        last = m.index! + m[0].length;
      }
      t += base.slice(last);
      const arts: Artifact[] = [...escArts, ...combo.map((i): Artifact => ({ kind: "stray_letter", text: strays[i][2] }))];
      const first = strays[combo[0]];
      const ev = escEv || context(base, first.index!, first.index! + first[0].length);
      out.push([t, arts, ev]);
    }
  }
  return out;
}

/** The longest stretch of a normalized quote that every artifact level reading keeps intact. A paragraph
 * without it cannot contain any reading, so the readings need not be tried there. */
export function artifactProbe(text: string): string {
  if (new RegExp(LITERAL_ESCAPE_SRC).test(text)) text = collapse(text.replace(new RegExp(LITERAL_ESCAPE_SRC, "g"), " "));
  const segments: string[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(STRAY_SRC, "g"))) {
    segments.push(text.slice(last, m.index! + 2)); // the punctuation and its space stay in every reading
    last = m.index! + m[0].length;
  }
  segments.push(text.slice(last));
  let best = "";
  for (const s of segments) if (s.length > best.length) best = s;
  return best;
}

/** The normalized quote with every artifact candidate removed, and the artifacts. */
export function repairArtifacts(text: string): [string, Artifact[]] {
  const variants = artifactVariants(text);
  if (!variants.length) return [text, []];
  const [t, arts] = variants[variants.length - 1];
  return [t, arts];
}

function swapCase(c: string): string {
  return c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase();
}

/** text with the case of its first character swapped when that character is an ASCII letter, else null.
 * Limited to ASCII so that Python and JavaScript case mappings cannot differ. */
export function swapFirstLetter(text: string): string | null {
  const c = text.slice(0, 1);
  if ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z")) return swapCase(c) + text.slice(1);
  return null;
}

/** The readings of a normalized quote tried at the normalized level, in order, with their step bits. The
 * quote with its edges kept comes first (when trimming changed them), then the trimmed quote, then the same
 * two with the case of the first letter swapped. So the edges are trimmed only when the quote is not in the
 * paragraph with them, and the first letter's case is changed only when the quote is not there with the case
 * as written. */
export function normalizedReadings(norm: Normalized): [string, number][] {
  const plain: [string, number][] = [];
  if (norm.untrimmed !== norm.text) plain.push([norm.untrimmed, norm.untrimmedSteps]);
  plain.push([norm.text, norm.steps]);
  const out: [string, number][] = [...plain];
  for (const [text, steps] of plain) {
    const swapped = swapFirstLetter(text);
    if (swapped !== null) out.push([swapped, steps | BIT.first_letter_case]);
  }
  return out;
}

export type BracketKind = "kept_content" | "swapped_case" | "dropped_content";

/** Readings of a quote with square bracket alterations undone: [kind, text]. */
export function bracketVariants(text: string): [BracketKind, string][] {
  if (!text.includes("[") && !text.includes("]")) return [];
  const out: [BracketKind, string][] = [];
  out.push(["kept_content", collapse(text.replaceAll("[", "").replaceAll("]", ""))]);
  if (/\[([A-Za-z])\]/.test(text)) {
    const swapped = text.replace(/\[([A-Za-z])\]/g, (_m, c: string) => swapCase(c));
    out.push(["swapped_case", collapse(swapped.replaceAll("[", "").replaceAll("]", ""))]);
  }
  const dropped = collapse(text.replace(/\[[^\[\]]*\]/g, "")).replace(/ ([,.;:!?)])/g, "$1");
  out.push(["dropped_content", dropped]);
  const seen = new Set<string>();
  const result: [BracketKind, string][] = [];
  for (const [kind, v] of out) {
    if (v && !seen.has(v)) {
      seen.add(v);
      result.push([kind, v]);
    }
  }
  return result;
}

export function hasInnerEllipsis(text: string): boolean {
  return INNER_ELLIPSIS.test(text);
}

/** Fragments of a quote around its inner ellipses, trimmed of edge punctuation, empty ones dropped. */
export function ellipsisFragments(text: string): string[] {
  const frags: string[] = [];
  for (let f of text.split(INNER_ELLIPSIS)) {
    f = f.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (f) frags.push(f);
  }
  return frags;
}

/** matched / total >= 0.9 in integer arithmetic. */
export function atLeastRatio(matched: number, total: number): boolean {
  return total > 0 && 10 * matched >= 9 * total;
}

// ------------------------------------------------------------------------------------------------
// Forms of a quote and a paragraph, computed once and reused across the ladder.

export class QuoteForms {
  raw: string;
  stripped: string;
  norm: Normalized;
  variants: ArtifactReading[]; // artifact level readings
  repaired: string | null; // the reading without every artifact candidate, if any
  artifacts: Artifact[];
  probe: string; // see artifactProbe
  readings: [string, number][]; // normalized level, see normalizedReadings
  private tok = new Map<string, string[]>();
  private lower = new Map<string, [string[], Map<string, number>]>();
  private brk = new Map<string, [BracketKind, string][]>();
  private frags = new Map<string, string[]>();
  private ell = new Map<string, boolean>();
  constructor(raw: string, stripped: string, norm: Normalized, variants: ArtifactReading[]) {
    this.raw = raw;
    this.stripped = stripped;
    this.norm = norm;
    this.variants = variants;
    const last = variants.length ? variants[variants.length - 1] : null;
    this.repaired = last ? last[0] : null;
    this.artifacts = last ? last[1] : [];
    this.probe = variants.length ? artifactProbe(norm.text) : "";
    this.readings = normalizedReadings(norm);
  }
  /** Lower-cased tokens of a reading and their counts. */
  lowerTokens(text: string): [string[], Map<string, number>] {
    let v = this.lower.get(text);
    if (v === undefined) {
      const low = this.tokenList(text).map((t) => t.toLowerCase());
      const need = new Map<string, number>();
      for (const t of low) need.set(t, (need.get(t) ?? 0) + 1);
      v = [low, need];
      this.lower.set(text, v);
    }
    return v;
  }
  brackets(text: string): [BracketKind, string][] {
    let v = this.brk.get(text);
    if (v === undefined) {
      v = bracketVariants(text);
      this.brk.set(text, v);
    }
    return v;
  }
  fragments(text: string): string[] {
    let v = this.frags.get(text);
    if (v === undefined) {
      v = ellipsisFragments(text);
      this.frags.set(text, v);
    }
    return v;
  }
  hasEllipsis(text: string): boolean {
    let v = this.ell.get(text);
    if (v === undefined) {
      v = hasInnerEllipsis(text);
      this.ell.set(text, v);
    }
    return v;
  }
  static of(quote: string): QuoteForms {
    const norm = normalize(quote, true);
    return new QuoteForms(quote, stripWs(quote), norm, artifactVariants(norm.text));
  }
  /** The normalized text, then the artifact-repaired text when there is one. */
  bases(): [string, Artifact[]][] {
    const out: [string, Artifact[]][] = [[this.norm.text, []]];
    if (this.repaired !== null) out.push([this.repaired, this.artifacts]);
    return out;
  }
  tokenList(text: string): string[] {
    let t = this.tok.get(text);
    if (t === undefined) {
      t = tokens(text).map((x) => x[0]);
      this.tok.set(text, t);
    }
    return t;
  }
}

export class ParagraphForms {
  n: number;
  raw: string;
  norm: Normalized;
  toks: Token[];
  lower: string[];
  counts: Map<string, number>;
  constructor(n: number, raw: string) {
    this.n = n;
    this.raw = raw;
    this.norm = normalize(raw);
    this.toks = tokens(this.norm.text);
    this.lower = this.toks.map((t) => t[0].toLowerCase());
    this.counts = new Map();
    for (const t of this.lower) this.counts.set(t, (this.counts.get(t) ?? 0) + 1);
  }
}

export interface FuzzyInfo {
  ratio: number;
  matched: number;
  tokens: number;
  diff: { quote: string; source: string }[];
  differences: number;
}

export interface Match {
  level: Level;
  span: [number, number]; // original offsets of the first occurrence
  spans: [number, number][]; // all occurrences found (capped)
  normalizations: string[];
  artifacts: Artifact[];
  brackets: BracketKind | null;
  fragments: [number, number][] | null;
  fuzzy: FuzzyInfo | null;
  matchedText: string; // the normalized quote text that matched
  evidence: string; // artifact level: the artifact with a word on each side
}

export function matchDetails(m: Match): Record<string, unknown> {
  const d: Record<string, unknown> = { match: m.level, span: [m.span[0], m.span[1]], normalizations: [...m.normalizations] };
  if (m.artifacts.length) d.artifacts = m.artifacts.map((a) => ({ kind: a.kind, text: a.text }));
  if (m.brackets) d.brackets = m.brackets;
  if (m.fragments !== null) d.fragments = m.fragments.map(([a, b]) => [a, b]);
  if (m.fuzzy !== null) Object.assign(d, m.fuzzy);
  return d;
}

function makeMatch(level: Level, span: [number, number], spans: [number, number][], normalizations: string[],
  extra: Partial<Match> = {}): Match {
  return {
    level, span, spans, normalizations, artifacts: [], brackets: null, fragments: null, fuzzy: null, matchedText: "",
    evidence: "", ...extra,
  };
}

function allPositions(hay: string, needle: string): number[] {
  const out: number[] = [];
  let i = hay.indexOf(needle);
  while (i !== -1 && out.length < MAX_SPANS) {
    out.push(i);
    i = hay.indexOf(needle, i + 1);
  }
  return out;
}

function normMatch(level: Level, needle: string, pf: ParagraphForms, qf: QuoteForms, artifacts: Artifact[] = [],
  brackets: BracketKind | null = null, quoteSteps: number | null = null): Match | null {
  if (!needle) return null;
  const starts = allPositions(pf.norm.text, needle);
  if (!starts.length) return null;
  const spans = starts.map((s) => pf.norm.span(s, s + needle.length));
  const bits = (quoteSteps === null ? qf.norm.steps : quoteSteps) | pf.norm.stepsIn(spans[0][0], spans[0][1]);
  return makeMatch(level, spans[0], spans, stepNames(bits), { artifacts: [...artifacts], brackets, matchedText: needle });
}

/** Greedy in-order search of the fragments: the normalized spans of each embedding, one per distinct start
 * of the first fragment from which all fragments follow. */
function ellipsisEmbeddings(frags: string[], pf: ParagraphForms): [number, number][][] | null {
  const text = pf.norm.text;
  const embed = (first: number): [number, number][] | null => {
    const spans: [number, number][] = [[first, first + frags[0].length]];
    let at = first + frags[0].length;
    for (const f of frags.slice(1)) {
      const j = text.indexOf(f, at);
      if (j === -1) return null;
      spans.push([j, j + f.length]);
      at = j + f.length;
    }
    return spans;
  };
  const found: [number, number][][] = [];
  let i = text.indexOf(frags[0]);
  while (i !== -1) {
    const e = embed(i);
    if (e === null) break; // a later start cannot succeed where an earlier one failed
    found.push(e);
    if (found.length >= MAX_SPANS) break;
    i = text.indexOf(frags[0], i + 1);
  }
  return found.length ? found : null;
}

type Op = ["eq" | "sub" | "del" | "ins", number, number];

/** Semi-global token alignment: the quote aligned in full against the cheapest window of the paragraph
 * (unit cost for a substitution, a quote token left out, or a paragraph token skipped). Tokens are
 * compared as given; ties prefer the earliest window and, backwards, diagonal moves. */
function align(q: string[], p: string[]): [number, number, Op[]] {
  const n = q.length;
  const m = p.length;
  const w = m + 1;
  const rows = new Int32Array((n + 1) * w);
  for (let i = 1; i <= n; i++) {
    const base = i * w;
    const prev = (i - 1) * w;
    rows[base] = i;
    const qi = q[i - 1];
    for (let j = 1; j <= m; j++) {
      let best = rows[prev + j - 1] + (qi === p[j - 1] ? 0 : 1);
      const up = rows[prev + j] + 1;
      if (up < best) best = up;
      const left = rows[base + j - 1] + 1;
      if (left < best) best = left;
      rows[base + j] = best;
    }
  }
  const lastBase = n * w;
  let end = 0;
  for (let j = 1; j <= m; j++) if (rows[lastBase + j] < rows[lastBase + end]) end = j;
  const ops: Op[] = [];
  let i = n;
  let j = end;
  while (i > 0) {
    const cur = rows[i * w + j];
    if (j > 0 && cur === rows[(i - 1) * w + j - 1] + (q[i - 1] === p[j - 1] ? 0 : 1)) {
      ops.push([q[i - 1] === p[j - 1] ? "eq" : "sub", i - 1, j - 1]);
      i--;
      j--;
    } else if (cur === rows[(i - 1) * w + j] + 1) {
      ops.push(["del", i - 1, -1]);
      i--;
    } else {
      ops.push(["ins", -1, j - 1]);
      j--;
    }
  }
  ops.reverse();
  return [j, end, ops];
}

interface FuzzyRun {
  start: number;
  end: number;
  ops: Op[];
  matched: number;
}

function fuzzyOnce(qTokens: string[], qLower: string[], need: Map<string, number>, lower: string[],
  counts?: Map<string, number>): FuzzyRun | null {
  const n = qTokens.length;
  if (n === 0) return null;
  // cheap bound: the multiset overlap caps the number of matched tokens
  if (counts === undefined) {
    counts = new Map();
    for (const t of lower) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  let overlap = 0;
  for (const [t, c] of need) overlap += Math.min(c, counts.get(t) ?? 0);
  if (!atLeastRatio(overlap, n)) return null;
  const [start, end, ops] = align(qLower, lower);
  let matched = 0;
  for (const op of ops) if (op[0] === "eq") matched++;
  if (!atLeastRatio(matched, n) || end <= start) return null;
  return { start, end, ops, matched };
}

/** Consecutive differing tokens grouped as {quote, source}; a case change counts. */
function diffGroups(ops: Op[], qTokens: string[], pf: ParagraphForms): { quote: string; source: string }[] {
  const groups: { quote: string; source: string }[] = [];
  let curQ: string[] = [];
  let curS: string[] = [];
  for (const [kind, qi, pj] of ops) {
    const same = kind === "eq" && qTokens[qi] === pf.toks[pj][0];
    if (same) {
      if (curQ.length || curS.length) {
        groups.push({ quote: curQ.join(" "), source: curS.join(" ") });
        curQ = [];
        curS = [];
      }
      continue;
    }
    if (qi >= 0) curQ.push(qTokens[qi]);
    if (pj >= 0) curS.push(pf.toks[pj][0]);
  }
  if (curQ.length || curS.length) groups.push({ quote: curQ.join(" "), source: curS.join(" ") });
  return groups;
}

function fuzzyMatch(qf: QuoteForms, pf: ParagraphForms): Match | null {
  let best: {
    r: FuzzyRun; base: string; artifacts: Artifact[]; qTokens: string[]; qLower: string[]; need: Map<string, number>;
  } | null = null;
  for (const [base, artifacts] of qf.bases()) {
    const qTokens = qf.tokenList(base);
    const [qLower, need] = qf.lowerTokens(base);
    const r = fuzzyOnce(qTokens, qLower, need, pf.lower, pf.counts);
    // keep the reading with the higher ratio (compared in integers); a tie keeps the earlier one
    if (r !== null && (best === null || r.matched * best.qTokens.length > best.r.matched * qTokens.length)) {
      best = { r, base, artifacts, qTokens, qLower, need };
    }
  }
  if (best === null) return null;
  const { r, base, artifacts, qTokens, qLower, need } = best;
  const toks = pf.toks;
  const span = pf.norm.span(toks[r.start][1], toks[r.end - 1][2]);
  const spans: [number, number][] = [span];
  // further occurrences: mask the windows found so far and align again
  const masked = [...pf.lower];
  let s0 = r.start;
  let e0 = r.end;
  while (spans.length < MAX_SPANS) {
    for (let j = s0; j < e0; j++) masked[j] = "\u0000";
    const again = fuzzyOnce(qTokens, qLower, need, masked);
    if (again === null) break;
    s0 = again.start;
    e0 = again.end;
    spans.push(pf.norm.span(toks[s0][1], toks[e0 - 1][2]));
  }
  const n = qTokens.length;
  const diff = diffGroups(r.ops, qTokens, pf);
  const fuzzy: FuzzyInfo = { ratio: r.matched / n, matched: r.matched, tokens: n, diff: diff.slice(0, MAX_DIFF), differences: diff.length };
  const bits = qf.norm.steps | pf.norm.stepsIn(span[0], span[1]);
  return makeMatch("fuzzy", span, spans, stepNames(bits), { artifacts: [...artifacts], fuzzy, matchedText: base });
}

/** Try one level of the ladder. */
export function matchLevel(qf: QuoteForms, pf: ParagraphForms, level: Level): Match | null {
  switch (level) {
    case "exact": {
      if (!qf.stripped) return null;
      const starts = allPositions(pf.raw, qf.stripped);
      if (!starts.length) return null;
      const spans = starts.map((s): [number, number] => [s, s + qf.stripped.length]);
      return makeMatch("exact", spans[0], spans, [], { matchedText: qf.stripped });
    }
    case "normalized": {
      // edges kept before trimmed, and the first letter's case as written before swapped
      for (const [text, steps] of qf.readings) {
        const m = normMatch("normalized", text, pf, qf, [], null, steps);
        if (m !== null) return m;
      }
      return null;
    }
    case "artifact":
      if (!qf.variants.length || !pf.norm.text.includes(qf.probe)) return null;
      for (const [text, artifacts, evidence] of qf.variants) {
        const m = normMatch("artifact", text, pf, qf, artifacts);
        if (m !== null) {
          m.evidence = evidence;
          return m;
        }
      }
      return null;
    case "brackets":
      for (const [base, artifacts] of qf.bases()) {
        for (const [kind, variant] of qf.brackets(base)) {
          const m = normMatch("brackets", variant, pf, qf, artifacts, kind);
          if (m !== null) return m;
        }
      }
      return null;
    case "ellipsis":
      for (const [base, artifacts] of qf.bases()) {
        if (!qf.hasEllipsis(base)) continue;
        const variants: [BracketKind | null, string][] = [[null, base], ...qf.brackets(base)];
        for (const [kind, variant] of variants) {
          const frags = qf.fragments(variant);
          if (!frags.length) continue;
          const embeddings = ellipsisEmbeddings(frags, pf);
          if (embeddings === null) continue;
          const spans = embeddings.map((e) => pf.norm.span(e[0][0], e[e.length - 1][1]));
          const fragments = embeddings[0].map(([a, b]) => pf.norm.span(a, b));
          const bits = qf.norm.steps | pf.norm.stepsIn(spans[0][0], spans[0][1]);
          return makeMatch("ellipsis", spans[0], spans, stepNames(bits),
            { artifacts: [...artifacts], brackets: kind, fragments, matchedText: variant });
        }
      }
      return null;
    case "fuzzy":
      return fuzzyMatch(qf, pf);
  }
}

/** The first level of the ladder, up to and including worst, at which the quote is in the paragraph. */
export function ladder(qf: QuoteForms, pf: ParagraphForms, worst: Level = "fuzzy"): Match | null {
  for (const level of LEVELS.slice(0, RANK[worst] + 1)) {
    const m = matchLevel(qf, pf, level);
    if (m !== null) return m;
  }
  return null;
}

/** Best level at which the quote occurs anywhere in the document, and the paragraphs at that level.
 * Levels are tried across all paragraphs before moving to a looser one. */
export function search(qf: QuoteForms, paragraphs: ParagraphForms[], skip: number | null): [Level | null, number[]] {
  for (const level of LEVELS) {
    const found = paragraphs.filter((pf) => pf.n !== skip && matchLevel(qf, pf, level) !== null).map((pf) => pf.n);
    if (found.length) return [level, found];
  }
  return [null, []];
}

/** True when text outside [start, end) has no word token. */
export function covers(text: string, start: number, end: number): boolean {
  return !HAS_TOKEN.test(text.slice(0, start)) && !HAS_TOKEN.test(text.slice(end));
}
