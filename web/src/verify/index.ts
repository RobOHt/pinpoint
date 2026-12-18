// Deterministic checks of a claim chart against its cited reference D1 (pinpoint.check/1).
//
// Twin of pinpoint/verify.py: verifyChart returns the same CheckResult list as verify_chart, held to
// identical output by tests/fixtures/verify_cases.json, so change them together. The checks are
// coverage, quote, locator, anchor, rollup and duplicate (DESIGN.md section 4); support is the LLM
// judge's. The duplicate check warns on a repeat within a row, and on a quote cited for three or more
// elements (once per element after the second). Pass results are emitted too: one per citation for
// quote, locator and anchor, and one per chart for coverage, rollup and duplicate when clean. Results
// are sorted by check, then by the element's position in the claim (chart level results first, rows
// naming unknown elements last), then by citation, and numbered per check: C-1, Q-1, L-1, A-1, R-1, D-1.
import type { Chart, CheckResult, DocumentData, Element } from "./types.ts";
import {
  covers,
  ladder,
  normalize,
  ParagraphForms,
  QuoteForms,
  search,
  stripWs,
  tokens,
  WS_RUN,
  matchDetails,
} from "./normalize.ts";
import type { Level, Match } from "./normalize.ts";

const CHECKS = ["coverage", "quote", "locator", "anchor", "rollup", "duplicate"] as const;
type DeterministicCheck = (typeof CHECKS)[number];
const PREFIX: Record<DeterministicCheck, string> = {
  coverage: "C", quote: "Q", locator: "L", anchor: "A", rollup: "R", duplicate: "D",
};
const VERDICTS = ["disclosed", "suggested", "not_disclosed"];
const READS = ["anticipated", "not_anticipated"];
const VERDICT_WORDS: Record<string, string> = { disclosed: "disclosed", suggested: "suggested", not_disclosed: "not disclosed" };
const EVIDENCE_WORDS = 12;
const MESSAGE_WORDS = 8;

type Json = unknown;
type Obj = Record<string, Json>;

// ------------------------------------------------------------------------------------------------
// small helpers shared by the checks

/** An integral JSON number, else null. */
export function asInt(v: Json): number | null {
  return typeof v === "number" && Number.isInteger(v) ? v : null;
}

/** Paragraph label as printed in patents: 30 -> "[0030]". */
export function plabel(n: Json): string {
  const i = asInt(n);
  if (i === null || i < 0) return "[?]";
  return "[" + String(i).padStart(4, "0") + "]";
}

/** The first words of a text, for evidence. */
export function snippet(text: string, limit = EVIDENCE_WORDS): string {
  const words = text.split(WS_RUN).filter((w) => w);
  const s = words.slice(0, limit).join(" ");
  return words.length > limit ? s + "..." : s;
}

function plural(k: number, word: string): string {
  return k === 1 ? `${k} ${word}` : `${k} ${word}s`;
}

function paragraphsPhrase(found: number[], nearest: number): string {
  const labels = found.map(plabel);
  if (found.length === 1) return "paragraph " + labels[0];
  if (found.length <= 3) return "paragraphs " + labels.slice(0, -1).join(", ") + " and " + labels[labels.length - 1];
  return `${found.length} paragraphs, including ${plabel(nearest)}`;
}

function nearestParagraph(found: number[], cited: number | null): number {
  if (cited === null) return found[0];
  let best = found[0];
  for (const n of found.slice(1)) if (Math.abs(n - cited) < Math.abs(best - cited)) best = n;
  return best;
}

function paraKey(p: Json): string {
  const i = asInt(p);
  if (i !== null) return "n:" + String(i);
  if (typeof p === "string") return "s:" + p;
  return "x";
}

function isObj(v: Json): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: Json): string | null {
  return typeof v === "string" ? v : null;
}

function result(check: DeterministicCheck, element: string | null, citation: number | null, status: CheckResult["status"],
  certainty: CheckResult["certainty"], issue: string, evidence: string, fix: string, details: Obj): CheckResult {
  return { id: "", check, element, citation, status, certainty, issue, evidence, fix, details };
}

// ------------------------------------------------------------------------------------------------

/** D1 paragraphs with their normalized forms, built lazily and reusable across charts of one document. */
export class DocIndex {
  text = new Map<number, string>();
  order: number[] = [];
  private forms_ = new Map<number, ParagraphForms>();
  private quotes = new Map<string, QuoteForms>();
  private searches = new Map<string, [Level | null, number[]]>();

  constructor(doc: DocumentData) {
    const paras = isObj(doc) && Array.isArray(doc.paragraphs) ? doc.paragraphs : [];
    for (const p of paras as Json[]) {
      if (!isObj(p)) continue;
      const n = asInt(p.n);
      const t = p.text;
      if (n === null || typeof t !== "string" || this.text.has(n)) continue;
      this.text.set(n, t);
      this.order.push(n);
    }
  }

  forms(n: number | null): ParagraphForms | null {
    if (n === null || !this.text.has(n)) return null;
    let f = this.forms_.get(n);
    if (f === undefined) {
      f = new ParagraphForms(n, this.text.get(n)!);
      this.forms_.set(n, f);
    }
    return f;
  }

  quote(q: string): QuoteForms {
    let f = this.quotes.get(q);
    if (f === undefined) {
      f = QuoteForms.of(q);
      this.quotes.set(q, f);
    }
    return f;
  }

  search(qf: QuoteForms, skip: number | null): [Level | null, number[]] {
    const key = JSON.stringify([qf.raw, skip]);
    let r = this.searches.get(key);
    if (r === undefined) {
      r = search(qf, this.order.map((n) => this.forms(n)!), skip);
      this.searches.set(key, r);
    }
    return r;
  }
}

type Entry = [number, number, number, number, CheckResult];

class Run {
  chart: Obj;
  rows: Obj[];
  elements: Obj[];
  index: DocIndex;
  rank = new Map<string, number>();
  part = new Map<string, string>();
  text = new Map<string, string>();
  unknownRank = new Map<string, number>();
  out: Entry[] = [];

  constructor(chart: Chart, doc: DocumentData, elements: Element[], index?: DocIndex) {
    this.chart = isObj(chart) ? chart : {};
    const rows = this.chart.rows;
    this.rows = Array.isArray(rows) ? rows.map((r) => (isObj(r) ? r : {})) : [];
    this.elements = (Array.isArray(elements) ? elements : []).filter((e) => isObj(e) && typeof (e as Obj).id === "string") as unknown as Obj[];
    this.index = index ?? new DocIndex(doc);
    this.elements.forEach((e, i) => {
      const id = e.id as string;
      if (!this.rank.has(id)) {
        this.rank.set(id, i);
        this.part.set(id, typeof e.part === "string" ? e.part : "body");
        this.text.set(id, typeof e.text === "string" ? e.text : "");
      }
    });
    this.rows.forEach((row, ri) => {
      const eid = Run.rowElement(row);
      if (eid !== null && !this.rank.has(eid) && !this.unknownRank.has(eid)) this.unknownRank.set(eid, this.elements.length + ri);
    });
  }

  static rowElement(row: Obj): string | null {
    return str(row.element);
  }

  static rowCitations(row: Obj): Obj[] {
    const c = row.citations;
    if (!Array.isArray(c)) return [];
    return c.map((x) => (isObj(x) ? x : {}));
  }

  elementRank(eid: string | null): number {
    if (eid === null) return -1;
    const r = this.rank.get(eid);
    if (r !== undefined) return r;
    return this.unknownRank.get(eid) ?? this.elements.length + this.rows.length;
  }

  emit(r: CheckResult): void {
    this.out.push([CHECKS.indexOf(r.check as DeterministicCheck), this.elementRank(r.element),
      r.citation === null ? -1 : r.citation, this.out.length, r]);
  }

  finish(): CheckResult[] {
    this.out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
    const counters: Record<string, number> = {};
    return this.out.map(([, , , , r]) => {
      const c = r.check as DeterministicCheck;
      counters[c] = (counters[c] ?? 0) + 1;
      r.id = `${PREFIX[c]}-${counters[c]}`;
      return r;
    });
  }

  // ----------------------------------------------------------------------------------------------
  coverage(): void {
    const seen = new Map<string, number[]>();
    const before = this.out.length;
    this.rows.forEach((row, ri) => {
      const eid = Run.rowElement(row);
      if (eid === null) {
        this.emit(result("coverage", null, null, "fail", "Definite", `Row ${ri + 1} names no element.`, "",
          `Name the claim element that row ${ri + 1} charts.`, { kind: "unnamed_row", row: ri }));
      } else if (!this.rank.has(eid)) {
        this.emit(result("coverage", eid, null, "fail", "Definite",
          `Row ${ri + 1} names ${eid}, which is not an element of the claim.`, eid,
          `Map row ${ri + 1} to an element of the claim or remove it.`, { kind: "unknown_row", row: ri }));
      } else {
        if (!seen.has(eid)) seen.set(eid, []);
        seen.get(eid)!.push(ri);
      }
    });
    for (const eid of this.rank.keys()) {
      if (!seen.has(eid)) {
        this.emit(result("coverage", eid, null, "fail", "Definite", `The chart has no row for ${eid}.`,
          snippet(this.text.get(eid)!), `Add a row for ${eid}.`, { kind: "missing_element" }));
      }
    }
    for (const [eid, idxs] of seen) {
      if (idxs.length > 1) {
        this.emit(result("coverage", eid, null, "warn", "Review", `The chart has ${idxs.length} rows for ${eid}.`, eid,
          `Merge the rows for ${eid} into one.`, { kind: "repeated_row", rows: idxs }));
      }
    }
    if (this.out.length === before) {
      this.emit(result("coverage", null, null, "pass", null, "", "", "", { elements: this.rank.size, rows: this.rows.length }));
    }
  }

  // ----------------------------------------------------------------------------------------------
  citations(): void {
    for (const row of this.rows) {
      const eid = Run.rowElement(row);
      Run.rowCitations(row).forEach((cit, ci) => this.citation(eid, ci, cit));
    }
  }

  citation(eid: string | null, ci: number, cit: Obj): void {
    const para = cit.paragraph;
    const quote = str(cit.quote) ?? "";
    const label = plabel(para);
    const pnum = asInt(para);
    const pf = this.index.forms(pnum);
    const who = eid !== null ? eid : "the element";
    const ev = snippet(quote);
    const rawStart = cit.start;
    const rawEnd = cit.end;
    const given = (rawStart !== null && rawStart !== undefined) || (rawEnd !== null && rawEnd !== undefined);
    const start = asInt(rawStart);
    const end = asInt(rawEnd);

    if (!stripWs(quote)) {
      const fix = `Quote the words of paragraph ${label} that disclose ${who}.`;
      this.emit(result("quote", eid, ci, "fail", "Definite", "The citation has no quote.", "", fix, { match: "no_quote" }));
      this.emit(result("locator", eid, ci, "fail", "Definite", "The citation has no quote, so its paragraph cannot be confirmed.",
        "", fix, { match: "no_quote", found_in: [] }));
      this.emit(result("anchor", eid, ci, "fail", "Definite", "The citation has no quote to highlight.", "", fix,
        { reason: "no_quote", given }));
      return;
    }

    const qf = this.index.quote(quote);
    const m = pf !== null ? ladder(qf, pf) : null;
    if (m === null) {
      const [level, found] = this.index.search(qf, pf !== null ? pnum : null);
      const near = found.length ? nearestParagraph(found, pnum) : null;
      let qIssue: string;
      let lIssue: string;
      let aIssue: string;
      let kind: string;
      if (pf === null) {
        qIssue = `Paragraph ${label} is not in D1.`;
        lIssue = found.length
          ? `Paragraph ${label} is not in D1; the quote is in ${paragraphsPhrase(found, near!)}.`
          : `Paragraph ${label} is not in D1, and neither is the quote.`;
        aIssue = `The quote cannot be highlighted because paragraph ${label} is not in D1.`;
        kind = "no_paragraph";
      } else {
        qIssue = `The quote is not in paragraph ${label}.`;
        lIssue = found.length ? `The quote is in ${paragraphsPhrase(found, near!)}, not ${label}.` : "The quote is not in D1.";
        aIssue = `The quote cannot be highlighted because it is not in paragraph ${label}.`;
        kind = "not_found";
      }
      let qFix: string;
      let lFix: string;
      let aFix: string;
      if (found.length) {
        qFix = `Cite paragraph ${plabel(near)}, where the quote is.`;
        lFix = `Cite paragraph ${plabel(near)}.`;
        aFix = `Cite paragraph ${plabel(near)} and highlight the quote there.`;
      } else {
        qFix = pf !== null ? `Quote paragraph ${label} word for word.` : "Cite the paragraph of D1 that contains the quote.";
        lFix = "Quote a passage that is in D1.";
        aFix = "Quote a passage that is in D1, then highlight it.";
      }
      const locatorDetails: Obj = { match: kind, found_in: [...found] };
      if (level !== null) locatorDetails.match_elsewhere = level;
      this.emit(result("quote", eid, ci, "fail", "Definite", qIssue, ev, qFix, { match: kind }));
      this.emit(result("locator", eid, ci, "fail", "Definite", lIssue, ev, lFix, locatorDetails));
      this.emit(result("anchor", eid, ci, "fail", "Definite", aIssue, ev, aFix,
        { reason: pf !== null ? "quote_not_found" : "no_paragraph", given }));
      return;
    }

    this.quoteResult(eid, ci, label, qf, m, ev);
    this.emit(result("locator", eid, ci, "pass", null, "", ev, "", { match: m.level, found_in: [pnum] }));
    this.anchorResult(eid, ci, label, pf!, qf, m, ev, given, start, end);
  }

  quoteResult(eid: string | null, ci: number, label: string, qf: QuoteForms, m: Match, ev: string): void {
    const d = matchDetails(m);
    if (m.level === "exact" || m.level === "normalized") {
      this.emit(result("quote", eid, ci, "pass", null, "", ev, "", d));
      return;
    }
    if (m.level === "artifact") {
      const arts = m.artifacts;
      const first = arts[0];
      const desc = first.kind === "stray_letter"
        ? `a stray "${first.text}" between two sentences or clauses`
        : `a literal "${first.text}"`;
      let issue: string;
      let fix: string;
      if (arts.length === 1) {
        issue = `The quote contains an extraction artifact, ${desc}.`;
        fix = first.kind === "stray_letter"
          ? `Remove the stray "${first.text}" from the quote.`
          : `Replace the literal "${first.text}" in the quote with a space.`;
      } else {
        issue = `The quote contains ${arts.length} extraction artifacts, such as ${desc}.`;
        fix = "Remove the extraction artifacts from the quote.";
      }
      this.emit(result("quote", eid, ci, "warn", "Definite", issue, m.evidence, fix, d));
      return;
    }
    if (m.level === "brackets") {
      const issue = m.brackets === "dropped_content"
        ? `The quote adds bracketed words that paragraph ${label} does not contain.`
        : "The quote marks a change to the source with square brackets.";
      this.emit(result("quote", eid, ci, "warn", "Review", issue, ev,
        `Check that the bracketed change keeps the meaning of paragraph ${label}.`, d));
      return;
    }
    if (m.level === "ellipsis") {
      const gaps = (m.fragments ?? []).length - 1;
      const issue = gaps >= 1
        ? `The quote leaves out text of paragraph ${label} in ${plural(gaps, "place")}, marked with an ellipsis.`
        : "The quote contains an ellipsis.";
      this.emit(result("quote", eid, ci, "warn", "Review", issue, ev,
        `Check that the text the quote leaves out does not change the meaning of paragraph ${label}.`, d));
      return;
    }
    // fuzzy
    const diff = m.fuzzy!.diff;
    const count = m.fuzzy!.differences;
    let issue: string;
    if (!diff.length) {
      issue = `The quote differs from paragraph ${label} in punctuation or spacing only.`;
    } else {
      const g = diff[0];
      const q = snippet(g.quote, MESSAGE_WORDS);
      const s = snippet(g.source, MESSAGE_WORDS);
      let desc: string;
      if (q && s) desc = `"${q}" where the source has "${s}"`;
      else if (q) desc = `"${q}", which the source does not have`;
      else desc = `the omission of "${s}"`;
      issue = `The quote differs from paragraph ${label} in ${plural(count, "place")}, for example ${desc}.`;
    }
    this.emit(result("quote", eid, ci, "warn", "Review", issue, ev, `Quote paragraph ${label} word for word.`, d));
  }

  anchorResult(eid: string | null, ci: number, label: string, pf: ParagraphForms, qf: QuoteForms, m: Match, ev: string,
    given: boolean, start: number | null, end: number | null): void {
    const spans = m.spans;
    if (!given) {
      if (spans.length === 1) {
        this.emit(result("anchor", eid, ci, "pass", null, "", ev, "", { anchor: [m.span[0], m.span[1]], given: false, occurrences: 1 }));
      } else {
        this.emit(result("anchor", eid, ci, "warn", "Review",
          `The quote occurs ${spans.length} times in paragraph ${label}, so the highlight is ambiguous.`, ev,
          "Give the citation the start and end offsets of the intended occurrence.",
          { anchor: [m.span[0], m.span[1]], given: false, occurrences: spans.length, spans: spans.map(([a, b]) => [a, b]) }));
      }
      return;
    }
    const text = pf.raw;
    if (start === null || end === null || !(start >= 0 && start < end && end <= text.length)) {
      const exp = m.span;
      let issue: string;
      let reason: string;
      if (start === null || end === null) {
        issue = "The highlight needs whole number start and end offsets.";
        reason = "invalid_offsets";
      } else {
        issue = `The highlight offsets ${start} to ${end} do not fit paragraph ${label}, which has ${text.length} characters.`;
        reason = "out_of_range";
      }
      this.emit(result("anchor", eid, ci, "fail", "Definite", issue, ev, `Move the highlight to characters ${exp[0]} to ${exp[1]}.`,
        { reason, given: true, expected: [exp[0], exp[1]] }));
      return;
    }
    // the expected span: the occurrence that overlaps the highlight most, else the first
    let exp = spans[0];
    let best = 0;
    for (const [a, b] of spans) {
      const ov = Math.min(b, end) - Math.max(a, start);
      if (ov > best) {
        best = ov;
        exp = [a, b];
      }
    }
    let s2 = start;
    let e2 = end;
    while (s2 < e2 && " \t\n\r".includes(text[s2])) s2++;
    while (e2 > s2 && " \t\n\r".includes(text[e2 - 1])) e2--;
    let ok = spans.some(([a, b]) => a === s2 && b === e2);
    if (!ok) {
      const spf = new ParagraphForms(-1, text.slice(start, end));
      const sm = ladder(qf, spf, m.level);
      ok = sm !== null && sm.level === m.level && covers(spf.raw, sm.span[0], sm.span[1]);
    }
    if (ok) {
      this.emit(result("anchor", eid, ci, "pass", null, "", ev, "", { anchor: [start, end], given: true, occurrences: spans.length }));
      return;
    }
    const details: Obj = { reason: "", given: true, anchor: [start, end], expected: [exp[0], exp[1]] };
    let issue: string;
    if (exp[0] <= start && end <= exp[1]) {
      details.reason = "partial";
      issue = "The highlight covers only part of the quote.";
    } else if (start <= exp[0] && exp[1] <= end) {
      details.reason = "overlong";
      issue = "The highlight covers more than the quote.";
    } else {
      const st = tokens(normalize(text.slice(start, end)).text).map((t) => t[0].toLowerCase());
      const qt = qf.tokenList(m.matchedText).map((t) => t.toLowerCase());
      let k = 0;
      while (k < st.length && k < qt.length && st[k] === qt[k]) k++;
      if (k >= 3 && k < st.length && k < qt.length) {
        details.reason = "different_sentence";
        details.shared_words = k;
        issue = `The highlight is on a different sentence that shares only its first ${k} words with the quote.`;
      } else {
        details.reason = "other";
        issue = "The highlighted text is not the quote.";
      }
    }
    this.emit(result("anchor", eid, ci, "fail", "Definite", issue, snippet(text.slice(start, end)),
      `Move the highlight to characters ${exp[0]} to ${exp[1]}.`, details));
  }

  // ----------------------------------------------------------------------------------------------
  rollup(): void {
    const before = this.out.length;
    const read = this.chart.read;
    const validRead = typeof read === "string" && READS.includes(read);
    if (!validRead) {
      const issue = typeof read === "string"
        ? `The claim read "${read}" is neither "anticipated" nor "not_anticipated".`
        : "The chart does not state a claim read.";
      this.emit(result("rollup", null, null, "fail", "Definite", issue, typeof read === "string" ? read : "",
        'Set the read to "anticipated" or "not_anticipated".', { rule: "invalid_read" }));
    }
    const counts: Record<string, number> = { disclosed: 0, suggested: 0, not_disclosed: 0 };
    let gaps = 0;
    for (const row of this.rows) {
      const eid = Run.rowElement(row);
      if (eid === null || !this.rank.has(eid)) continue;
      const verdict = row.verdict;
      if (!(typeof verdict === "string" && VERDICTS.includes(verdict))) {
        const issue = typeof verdict === "string"
          ? `${eid} has the verdict "${verdict}", which is not "disclosed", "suggested" or "not_disclosed".`
          : `${eid} has no verdict.`;
        this.emit(result("rollup", eid, null, "fail", "Definite", issue, typeof verdict === "string" ? verdict : "",
          `Set the verdict of ${eid} to "disclosed", "suggested" or "not_disclosed".`, { rule: "invalid_verdict" }));
        continue;
      }
      counts[verdict]++;
      if (verdict !== "disclosed") gaps++;
      const words = VERDICT_WORDS[verdict];
      if (validRead && read === "anticipated" && verdict !== "disclosed" && this.part.get(eid) !== "preamble") {
        this.emit(result("rollup", eid, null, "fail", "Definite", `The claim is read as anticipated, but ${eid} is marked ${words}.`,
          verdict, `Read the claim as not anticipated, or cite where D1 discloses ${eid}.`,
          { rule: "anticipated_needs_every_element_disclosed", read, verdict }));
      }
      if (verdict === "disclosed" && !Run.rowCitations(row).length) {
        this.emit(result("rollup", eid, null, "fail", "Definite", `${eid} is marked disclosed but cites no passage.`, verdict,
          `Cite the passage of D1 that discloses ${eid}.`, { rule: "disclosed_needs_citation" }));
      }
      const missing = row.missing;
      if (verdict !== "disclosed" && !(typeof missing === "string" && stripWs(missing))) {
        this.emit(result("rollup", eid, null, "fail", "Definite", `${eid} is marked ${words} but does not say what D1 lacks.`,
          verdict, `State what D1 lacks for ${eid}.`, { rule: "gap_needs_missing" }));
      }
    }
    if (validRead && read === "not_anticipated" && gaps === 0) {
      this.emit(result("rollup", null, null, "fail", "Definite",
        "The claim is read as not anticipated, but no element is marked not disclosed or suggested.", read as string,
        "Read the claim as anticipated, or mark the element that D1 lacks.", { rule: "not_anticipated_needs_a_gap", read }));
    }
    if (this.out.length === before) {
      this.emit(result("rollup", null, null, "pass", null, "", read as string, "",
        { read, disclosed: counts.disclosed, suggested: counts.suggested, not_disclosed: counts.not_disclosed }));
    }
  }

  // ----------------------------------------------------------------------------------------------
  duplicate(): void {
    const before = this.out.length;
    const entries: [number, number, number, string, string, string][] = [];
    let total = 0;
    this.rows.forEach((row, ri) => {
      const eid = Run.rowElement(row);
      const seen = new Map<string, number>();
      Run.rowCitations(row).forEach((cit, ci) => {
        const quote = str(cit.quote) ?? "";
        if (!stripWs(quote)) return;
        total++;
        const key = this.index.quote(quote).norm.text || stripWs(quote);
        const pk = JSON.stringify([paraKey(cit.paragraph), key]);
        const prior = seen.get(pk);
        if (prior !== undefined) {
          this.emit(result("duplicate", eid, ci, "warn", "Review",
            `Citation ${ci + 1} of ${eid !== null ? eid : "this row"} repeats citation ${prior + 1}.`, snippet(quote),
            `Remove citation ${ci + 1} from the row.`, { kind: "repeat_in_row", first: prior }));
          return;
        }
        seen.set(pk, ci);
        if (eid !== null) entries.push([this.elementRank(eid), ri, ci, eid, key, quote]);
      });
    });
    entries.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    // the elements that cite each quote, in claim order, each with its first citation of the quote
    const users = new Map<string, [string, number, string][]>();
    for (const [, , ci, eid, key, quote] of entries) {
      let same = users.get(key);
      if (same === undefined) {
        same = [];
        users.set(key, same);
      }
      if (same.every(([e]) => e !== eid)) same.push([eid, ci, quote]);
    }
    for (const same of users.values()) {
      if (same.length < 3) continue; // a claim chart may cite one sentence for two elements
      const names = same.map(([e]) => e);
      const listed = names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
      for (const [eid, ci, quote] of same.slice(2)) {
        this.emit(result("duplicate", eid, ci, "warn", "Review", `The same quote is cited for ${listed}.`,
          snippet(quote), `Cite a passage that discloses ${eid} itself.`,
          {
            kind: "reused_across_elements",
            first: { element: same[0][0], citation: same[0][1] },
            uses: same.map(([e, c]) => ({ element: e, citation: c })),
          }));
      }
    }
    if (this.out.length === before) {
      this.emit(result("duplicate", null, null, "pass", null, "", "", "", { citations: total }));
    }
  }
}

/** Run the deterministic checks on one chart. Pass a DocIndex built once per document to reuse the normalized
 * paragraphs across many charts of the same document. */
export function verifyChart(chart: Chart, doc: DocumentData, elements: Element[], index?: DocIndex): CheckResult[] {
  const run = new Run(chart, doc, elements, index);
  run.coverage();
  run.citations();
  run.rollup();
  run.duplicate();
  return run.finish();
}
