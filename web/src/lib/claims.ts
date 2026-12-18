// Split a pasted claim into labeled elements 1[pre], 1[a], ... The same rules as pinpoint/claims.py, so a
// claim pasted on the Try it page gets the elements the pipeline would give it.
import type { Element, Part } from "../verify/types.ts";

const TRANSITIONS =
  "(?:comprising|comprises|including|includes|consisting essentially of|consisting of|" +
  "consists of|having|has|wherein|characterized by|characterised by|" +
  "characterized in that|characterised in that)";
const CHARACTERIZING = /\b(?:characteri[sz]ed\s+(?:in\s+that|by)|wherein\s+the\s+improvement\s+comprises)\s*[:,]?\s*/gi;
const LEADING_NUMBER = /^\s*(\d+)\s*[.)]\s*/;
const CONNECTIVE = new RegExp(
  "^(?:and|or|and/or|then|further|further\\s+(?:comprising|including|having)|" +
    "(?:and\\s+)?(?:further\\s+)?(?:comprising|including|having|wherein|whereby)|" +
    "the\\s+(?:method|apparatus|system|device)\\s+(?:further\\s+)?(?:comprising|including))$",
  "i",
);

export function letters(i: number): string {
  let s = "";
  let n = i + 1;
  while (n) {
    const r = (n - 1) % 26;
    n = Math.floor((n - 1) / 26);
    s = String.fromCharCode(97 + r) + s;
  }
  return s;
}

function stripSpan(text: string, start: number, end: number): [number, number] {
  while (start < end && " \t\r\n;,:".includes(text[start])) start++;
  let changed = true;
  while (changed) {
    changed = false;
    while (end > start && " \t\r\n;,:.".includes(text[end - 1])) {
      end--;
      changed = true;
    }
    for (const tail of [" and", " or", " and/or"]) {
      if (text.slice(start, end).toLowerCase().endsWith(tail) && end - tail.length > start) {
        end -= tail.length;
        changed = true;
      }
    }
  }
  return [start, end];
}

function splitPoints(text: string, lo: number, hi: number): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let cur = lo;
  for (let i = lo; i < hi; i++) {
    const ch = text[i];
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
    else if ((ch === ";" && depth === 0) || ch === "\n") {
      spans.push([cur, i]);
      cur = i + 1;
    }
  }
  spans.push([cur, hi]);
  return spans;
}

function stripChars(s: string, chars: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

export function parseClaim(claimText: string, claimNo?: number): Element[] {
  const text = claimText.trimEnd();
  const m = LEADING_NUMBER.exec(text);
  const no = claimNo ?? (m ? parseInt(m[1], 10) : 1);
  const bodyStart = m ? m[0].length : 0;
  const el = (label: string, s: number, e: number, part: Part): Element => ({
    id: `${no}[${label}]`,
    label,
    text: text.slice(s, e),
    start: s,
    end: e,
    part,
  });

  // Preamble: up to the first transitional phrase followed by ":" or a line break, else the first ":".
  let preEnd: number | null = null;
  const rest = text.slice(bodyStart);
  const t = new RegExp(`${TRANSITIONS}\\s*(?::|,?\\s*\\n)`, "i").exec(rest);
  if (t) {
    preEnd = bodyStart + t.index + t[0].length;
  } else {
    const colon = text.indexOf(":", bodyStart);
    if (colon !== -1) {
      preEnd = colon + 1;
    } else {
      const t2 = new RegExp(`\\b${TRANSITIONS}\\b`, "i").exec(rest);
      if (t2) preEnd = bodyStart + t2.index + t2[0].length;
    }
  }
  if (preEnd === null) {
    const [s, e] = stripSpan(text, bodyStart, text.length);
    return [el("pre", s, e, "preamble")];
  }

  const elements: Element[] = [];
  const [ps, pe] = stripSpan(text, bodyStart, preEnd);
  elements.push(el("pre", ps, pe, "preamble"));

  // Two part form: the characterizing phrase separates two groups of elements.
  const regions: Array<[number, number, Part]> = [];
  CHARACTERIZING.lastIndex = preEnd;
  const ch = CHARACTERIZING.exec(text);
  if (ch) {
    regions.push([preEnd, ch.index, "body"]);
    regions.push([ch.index + ch[0].length, text.length, "characterizing"]);
  } else {
    regions.push([preEnd, text.length, "body"]);
  }

  let idx = 0;
  for (const [lo, hi, part] of regions) {
    for (const [a, b] of splitPoints(text, lo, hi)) {
      let [s, e] = stripSpan(text, a, b);
      if (e - s < 3 || CONNECTIVE.test(stripChars(text.slice(s, e).trim(), " ,:;."))) continue;
      // a leading connective ("and a speed setting unit") is not part of the element
      const lead = /^(?:and|or|then)\s+/i.exec(text.slice(s, e));
      if (lead && e - (s + lead[0].length) >= 3) s += lead[0].length;
      elements.push(el(letters(idx), s, e, part));
      idx++;
    }
  }
  return elements;
}
