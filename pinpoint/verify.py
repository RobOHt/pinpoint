"""Deterministic checks of a claim chart against its cited reference D1 (pinpoint.check/1).

verify_chart(chart, document, elements) returns CheckResult dicts for six checks (DESIGN.md section 4):

  coverage   every claim element has a row and every row names a real element
  quote      the quote is in the cited paragraph, under the ladder in pinpoint/normalize.py
  locator    the cited paragraph is where the quote is; otherwise where it is, or that D1 lacks it
  anchor     the highlighted span (start, end) is exactly the quote; without offsets, that the quote
             occurs once in the paragraph so the verifier can place the highlight itself
  rollup     the claim level read follows from the element verdicts
  duplicate  no citation repeats within a row, and no quote is cited for three or more different elements
             (one sentence may disclose two elements); a quote cited for k >= 3 elements gets one warning
             at each element after the second, in claim order

The support check (does the passage disclose the element) is the LLM judge's, in pinpoint/judge.py.

Pass results are emitted too: one per citation for quote, locator and anchor, and one per chart for
coverage, rollup and duplicate when clean. Results are sorted by check (in the order above), then by
the element's position in the claim (chart level results first, rows naming unknown elements last),
then by citation, and numbered per check: C-1, Q-1, L-1, A-1, R-1, D-1.

The TypeScript twin web/src/verify/index.ts returns identical results; tests/fixtures/verify_cases.json
holds both to that, so change them together.
"""
from __future__ import annotations

from typing import Any

from .normalize import (ParagraphForms, QuoteForms, _WS_RUN, covers, ladder, normalize, search, strip_ws,
                        tokens)

CHECKS = ("coverage", "quote", "locator", "anchor", "rollup", "duplicate")
PREFIX = {"coverage": "C", "quote": "Q", "locator": "L", "anchor": "A", "rollup": "R", "duplicate": "D"}
VERDICTS = ("disclosed", "suggested", "not_disclosed")
READS = ("anticipated", "not_anticipated")
VERDICT_WORDS = {"disclosed": "disclosed", "suggested": "suggested", "not_disclosed": "not disclosed"}
EVIDENCE_WORDS = 12
MESSAGE_WORDS = 8


# --------------------------------------------------------------------------------------------------
# small helpers shared by the checks

def as_int(v: Any) -> int | None:
    """An integral JSON number as int (12 and 12.0 alike), else None. Booleans are not numbers."""
    if isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return None


def plabel(n: Any) -> str:
    """Paragraph label as printed in patents: 30 -> "[0030]"."""
    i = as_int(n)
    if i is None or i < 0:
        return "[?]"
    return "[" + str(i).rjust(4, "0") + "]"


def snippet(text: str, limit: int = EVIDENCE_WORDS) -> str:
    """The first words of a text, for evidence."""
    words = [w for w in _WS_RUN.split(text) if w]
    s = " ".join(words[:limit])
    return s + "..." if len(words) > limit else s


def plural(k: int, word: str) -> str:
    return f"{k} {word}" if k == 1 else f"{k} {word}s"


def paragraphs_phrase(found: list[int], nearest: int) -> str:
    labels = [plabel(n) for n in found]
    if len(found) == 1:
        return "paragraph " + labels[0]
    if len(found) <= 3:
        return "paragraphs " + ", ".join(labels[:-1]) + " and " + labels[-1]
    return f"{len(found)} paragraphs, including {plabel(nearest)}"


def nearest_paragraph(found: list[int], cited: int | None) -> int:
    if cited is None:
        return found[0]
    best = found[0]
    for n in found[1:]:
        if abs(n - cited) < abs(best - cited):
            best = n
    return best


def para_key(p: Any) -> str:
    i = as_int(p)
    if i is not None:
        return "n:" + str(i)
    if isinstance(p, str):
        return "s:" + p
    return "x"


def _result(check: str, element: str | None, citation: int | None, status: str, certainty: str | None,
            issue: str, evidence: str, fix: str, details: dict) -> dict:
    return {"id": "", "check": check, "element": element, "citation": citation, "status": status,
            "certainty": certainty, "issue": issue, "evidence": evidence, "fix": fix, "details": details}


# --------------------------------------------------------------------------------------------------

class DocIndex:
    """D1 paragraphs with their normalized forms, built lazily and reusable across charts of one document."""

    def __init__(self, document: dict):
        self.text: dict[int, str] = {}
        self.order: list[int] = []
        for p in (document or {}).get("paragraphs") or []:
            if not isinstance(p, dict):
                continue
            n = as_int(p.get("n"))
            t = p.get("text")
            if n is None or not isinstance(t, str) or n in self.text:
                continue
            self.text[n] = t
            self.order.append(n)
        self._forms: dict[int, ParagraphForms] = {}
        self._quotes: dict[str, QuoteForms] = {}
        self._search: dict[tuple[str, int | None], tuple[str | None, list[int]]] = {}

    def forms(self, n: int | None) -> ParagraphForms | None:
        if n is None or n not in self.text:
            return None
        f = self._forms.get(n)
        if f is None:
            f = ParagraphForms.of(n, self.text[n])
            self._forms[n] = f
        return f

    def quote(self, q: str) -> QuoteForms:
        f = self._quotes.get(q)
        if f is None:
            f = QuoteForms.of(q)
            self._quotes[q] = f
        return f

    def search(self, qf: QuoteForms, skip: int | None) -> tuple[str | None, list[int]]:
        key = (qf.raw, skip)
        if key not in self._search:
            self._search[key] = search(qf, [self.forms(n) for n in self.order], skip)
        return self._search[key]


class _Run:
    def __init__(self, chart: dict, document: dict, elements: list[dict], index: DocIndex | None):
        self.chart = chart if isinstance(chart, dict) else {}
        rows = self.chart.get("rows")
        self.rows = [r if isinstance(r, dict) else {} for r in rows] if isinstance(rows, list) else []
        self.elements = [e for e in (elements or []) if isinstance(e, dict) and isinstance(e.get("id"), str)]
        self.index = index if index is not None else DocIndex(document)
        self.rank: dict[str, int] = {}
        self.part: dict[str, str] = {}
        self.text: dict[str, str] = {}
        for i, e in enumerate(self.elements):
            if e["id"] not in self.rank:
                self.rank[e["id"]] = i
                self.part[e["id"]] = e.get("part") if isinstance(e.get("part"), str) else "body"
                self.text[e["id"]] = e.get("text") if isinstance(e.get("text"), str) else ""
        self.unknown_rank: dict[str, int] = {}
        for ri, row in enumerate(self.rows):
            eid = self.row_element(row)
            if eid is not None and eid not in self.rank and eid not in self.unknown_rank:
                self.unknown_rank[eid] = len(self.elements) + ri
        self.out: list[tuple[int, int, int, int, dict]] = []

    @staticmethod
    def row_element(row: dict) -> str | None:
        e = row.get("element")
        return e if isinstance(e, str) else None

    @staticmethod
    def row_citations(row: dict) -> list[dict]:
        c = row.get("citations")
        if not isinstance(c, list):
            return []
        return [x if isinstance(x, dict) else {} for x in c]

    def element_rank(self, eid: str | None) -> int:
        if eid is None:
            return -1
        if eid in self.rank:
            return self.rank[eid]
        return self.unknown_rank.get(eid, len(self.elements) + len(self.rows))

    def emit(self, r: dict) -> None:
        self.out.append((CHECKS.index(r["check"]), self.element_rank(r["element"]),
                         -1 if r["citation"] is None else r["citation"], len(self.out), r))

    def finish(self) -> list[dict]:
        self.out.sort(key=lambda t: t[:4])
        counters = {c: 0 for c in CHECKS}
        results = []
        for *_, r in self.out:
            counters[r["check"]] += 1
            r["id"] = f"{PREFIX[r['check']]}-{counters[r['check']]}"
            results.append(r)
        return results

    # ----------------------------------------------------------------------------------------------
    def coverage(self) -> None:
        seen: dict[str, list[int]] = {}
        before = len(self.out)
        for ri, row in enumerate(self.rows):
            eid = self.row_element(row)
            if eid is None:
                self.emit(_result("coverage", None, None, "fail", "Definite",
                                  f"Row {ri + 1} names no element.", "",
                                  f"Name the claim element that row {ri + 1} charts.",
                                  {"kind": "unnamed_row", "row": ri}))
            elif eid not in self.rank:
                self.emit(_result("coverage", eid, None, "fail", "Definite",
                                  f"Row {ri + 1} names {eid}, which is not an element of the claim.", eid,
                                  f"Map row {ri + 1} to an element of the claim or remove it.",
                                  {"kind": "unknown_row", "row": ri}))
            else:
                seen.setdefault(eid, []).append(ri)
        for eid in self.rank:
            if eid not in seen:
                self.emit(_result("coverage", eid, None, "fail", "Definite",
                                  f"The chart has no row for {eid}.", snippet(self.text[eid]),
                                  f"Add a row for {eid}.", {"kind": "missing_element"}))
        for eid, idxs in seen.items():
            if len(idxs) > 1:
                self.emit(_result("coverage", eid, None, "warn", "Review",
                                  f"The chart has {len(idxs)} rows for {eid}.", eid,
                                  f"Merge the rows for {eid} into one.",
                                  {"kind": "repeated_row", "rows": idxs}))
        if len(self.out) == before:
            self.emit(_result("coverage", None, None, "pass", None, "", "", "",
                              {"elements": len(self.rank), "rows": len(self.rows)}))

    # ----------------------------------------------------------------------------------------------
    def citations(self) -> None:
        for row in self.rows:
            eid = self.row_element(row)
            for ci, cit in enumerate(self.row_citations(row)):
                self.citation(eid, ci, cit)

    def citation(self, eid: str | None, ci: int, cit: dict) -> None:
        para = cit.get("paragraph")
        quote = cit.get("quote") if isinstance(cit.get("quote"), str) else ""
        label = plabel(para)
        pnum = as_int(para)
        pf = self.index.forms(pnum)
        who = eid if eid is not None else "the element"
        ev = snippet(quote)
        raw_start, raw_end = cit.get("start"), cit.get("end")
        given = raw_start is not None or raw_end is not None
        start, end = as_int(raw_start), as_int(raw_end)

        if not strip_ws(quote):
            fix = f"Quote the words of paragraph {label} that disclose {who}."
            self.emit(_result("quote", eid, ci, "fail", "Definite", "The citation has no quote.", "", fix,
                              {"match": "no_quote"}))
            self.emit(_result("locator", eid, ci, "fail", "Definite",
                              "The citation has no quote, so its paragraph cannot be confirmed.", "", fix,
                              {"match": "no_quote", "found_in": []}))
            self.emit(_result("anchor", eid, ci, "fail", "Definite", "The citation has no quote to highlight.",
                              "", fix, {"reason": "no_quote", "given": given}))
            return

        qf = self.index.quote(quote)
        m = ladder(qf, pf) if pf is not None else None
        if m is None:
            level, found = self.index.search(qf, pnum if pf is not None else None)
            near = nearest_paragraph(found, pnum) if found else None
            if pf is None:
                q_issue = f"Paragraph {label} is not in D1."
                if found:
                    l_issue = f"Paragraph {label} is not in D1; the quote is in {paragraphs_phrase(found, near)}."
                else:
                    l_issue = f"Paragraph {label} is not in D1, and neither is the quote."
                a_issue = f"The quote cannot be highlighted because paragraph {label} is not in D1."
                kind = "no_paragraph"
            else:
                q_issue = f"The quote is not in paragraph {label}."
                if found:
                    l_issue = f"The quote is in {paragraphs_phrase(found, near)}, not {label}."
                else:
                    l_issue = "The quote is not in D1."
                a_issue = f"The quote cannot be highlighted because it is not in paragraph {label}."
                kind = "not_found"
            if found:
                q_fix = f"Cite paragraph {plabel(near)}, where the quote is."
                l_fix = f"Cite paragraph {plabel(near)}."
                a_fix = f"Cite paragraph {plabel(near)} and highlight the quote there."
            else:
                q_fix = (f"Quote paragraph {label} word for word." if pf is not None
                         else "Cite the paragraph of D1 that contains the quote.")
                l_fix = "Quote a passage that is in D1."
                a_fix = "Quote a passage that is in D1, then highlight it."
            locator_details: dict = {"match": kind, "found_in": list(found)}
            if level is not None:
                locator_details["match_elsewhere"] = level
            self.emit(_result("quote", eid, ci, "fail", "Definite", q_issue, ev, q_fix, {"match": kind}))
            self.emit(_result("locator", eid, ci, "fail", "Definite", l_issue, ev, l_fix, locator_details))
            self.emit(_result("anchor", eid, ci, "fail", "Definite", a_issue, ev, a_fix,
                              {"reason": "quote_not_found" if pf is not None else "no_paragraph", "given": given}))
            return

        self.quote_result(eid, ci, label, qf, m, ev)
        self.emit(_result("locator", eid, ci, "pass", None, "", ev, "", {"match": m.level, "found_in": [pnum]}))
        self.anchor_result(eid, ci, label, pf, qf, m, ev, given, start, end)

    def quote_result(self, eid, ci, label, qf: QuoteForms, m, ev: str) -> None:
        d = m.details()
        if m.level in ("exact", "normalized"):
            self.emit(_result("quote", eid, ci, "pass", None, "", ev, "", d))
            return
        if m.level == "artifact":
            arts = m.artifacts
            first = arts[0]
            desc = (f'a stray "{first["text"]}" between two sentences or clauses' if first["kind"] == "stray_letter"
                    else f'a literal "{first["text"]}"')
            if len(arts) == 1:
                issue = f"The quote contains an extraction artifact, {desc}."
                fix = (f'Remove the stray "{first["text"]}" from the quote.' if first["kind"] == "stray_letter"
                       else f'Replace the literal "{first["text"]}" in the quote with a space.')
            else:
                issue = f"The quote contains {len(arts)} extraction artifacts, such as {desc}."
                fix = "Remove the extraction artifacts from the quote."
            self.emit(_result("quote", eid, ci, "warn", "Definite", issue, m.evidence, fix, d))
            return
        if m.level == "brackets":
            if m.brackets == "dropped_content":
                issue = f"The quote adds bracketed words that paragraph {label} does not contain."
            else:
                issue = "The quote marks a change to the source with square brackets."
            fix = f"Check that the bracketed change keeps the meaning of paragraph {label}."
            self.emit(_result("quote", eid, ci, "warn", "Review", issue, ev, fix, d))
            return
        if m.level == "ellipsis":
            gaps = len(m.fragments or []) - 1
            if gaps >= 1:
                issue = f"The quote leaves out text of paragraph {label} in {plural(gaps, 'place')}, marked with an ellipsis."
            else:
                issue = "The quote contains an ellipsis."
            fix = f"Check that the text the quote leaves out does not change the meaning of paragraph {label}."
            self.emit(_result("quote", eid, ci, "warn", "Review", issue, ev, fix, d))
            return
        # fuzzy
        diff = m.fuzzy["diff"]
        count = m.fuzzy["differences"]
        if not diff:
            issue = f"The quote differs from paragraph {label} in punctuation or spacing only."
        else:
            g = diff[0]
            q, s = snippet(g["quote"], MESSAGE_WORDS), snippet(g["source"], MESSAGE_WORDS)
            if q and s:
                desc = f'"{q}" where the source has "{s}"'
            elif q:
                desc = f'"{q}", which the source does not have'
            else:
                desc = f'the omission of "{s}"'
            issue = f"The quote differs from paragraph {label} in {plural(count, 'place')}, for example {desc}."
        fix = f"Quote paragraph {label} word for word."
        self.emit(_result("quote", eid, ci, "warn", "Review", issue, ev, fix, d))

    def anchor_result(self, eid, ci, label, pf: ParagraphForms, qf: QuoteForms, m, ev: str, given: bool,
                      start: int | None, end: int | None) -> None:
        spans = m.spans
        if not given:
            if len(spans) == 1:
                self.emit(_result("anchor", eid, ci, "pass", None, "", ev, "",
                                  {"anchor": [m.span[0], m.span[1]], "given": False, "occurrences": 1}))
            else:
                self.emit(_result("anchor", eid, ci, "warn", "Review",
                                  f"The quote occurs {len(spans)} times in paragraph {label}, so the highlight is ambiguous.",
                                  ev, "Give the citation the start and end offsets of the intended occurrence.",
                                  {"anchor": [m.span[0], m.span[1]], "given": False, "occurrences": len(spans),
                                   "spans": [[a, b] for a, b in spans]}))
            return
        text = pf.raw
        if start is None or end is None or not (0 <= start < end <= len(text)):
            exp = m.span
            if start is None or end is None:
                issue = "The highlight needs whole number start and end offsets."
                reason = "invalid_offsets"
            else:
                issue = f"The highlight offsets {start} to {end} do not fit paragraph {label}, which has {len(text)} characters."
                reason = "out_of_range"
            self.emit(_result("anchor", eid, ci, "fail", "Definite", issue, ev,
                              f"Move the highlight to characters {exp[0]} to {exp[1]}.",
                              {"reason": reason, "given": True, "expected": [exp[0], exp[1]]}))
            return
        # the expected span: the occurrence that overlaps the highlight most, else the first
        exp = spans[0]
        best = 0
        for a, b in spans:
            ov = min(b, end) - max(a, start)
            if ov > best:
                best, exp = ov, (a, b)
        s2, e2 = start, end
        while s2 < e2 and text[s2] in " \t\n\r":
            s2 += 1
        while e2 > s2 and text[e2 - 1] in " \t\n\r":
            e2 -= 1
        ok = (s2, e2) in spans
        if not ok:
            spf = ParagraphForms.of(-1, text[start:end])
            sm = ladder(qf, spf, m.level)
            ok = sm is not None and sm.level == m.level and covers(spf.raw, sm.span[0], sm.span[1])
        if ok:
            self.emit(_result("anchor", eid, ci, "pass", None, "", ev, "",
                              {"anchor": [start, end], "given": True, "occurrences": len(spans)}))
            return
        details: dict = {"reason": "", "given": True, "anchor": [start, end], "expected": [exp[0], exp[1]]}
        if exp[0] <= start and end <= exp[1]:
            details["reason"] = "partial"
            issue = "The highlight covers only part of the quote."
        elif start <= exp[0] and exp[1] <= end:
            details["reason"] = "overlong"
            issue = "The highlight covers more than the quote."
        else:
            st = [t.lower() for t, _, _ in tokens(normalize(text[start:end]).text)]
            qt = [t.lower() for t in qf.token_list(m.matched_text)]
            k = 0
            while k < len(st) and k < len(qt) and st[k] == qt[k]:
                k += 1
            if k >= 3 and k < len(st) and k < len(qt):
                details["reason"] = "different_sentence"
                details["shared_words"] = k
                issue = f"The highlight is on a different sentence that shares only its first {k} words with the quote."
            else:
                details["reason"] = "other"
                issue = "The highlighted text is not the quote."
        self.emit(_result("anchor", eid, ci, "fail", "Definite", issue, snippet(text[start:end]),
                          f"Move the highlight to characters {exp[0]} to {exp[1]}.", details))

    # ----------------------------------------------------------------------------------------------
    def rollup(self) -> None:
        before = len(self.out)
        read = self.chart.get("read")
        valid_read = isinstance(read, str) and read in READS
        if not valid_read:
            if isinstance(read, str):
                issue = f'The claim read "{read}" is neither "anticipated" nor "not_anticipated".'
            else:
                issue = "The chart does not state a claim read."
            self.emit(_result("rollup", None, None, "fail", "Definite", issue, read if isinstance(read, str) else "",
                              'Set the read to "anticipated" or "not_anticipated".', {"rule": "invalid_read"}))
        counts = {v: 0 for v in VERDICTS}
        gaps = 0
        for row in self.rows:
            eid = self.row_element(row)
            if eid is None or eid not in self.rank:
                continue
            verdict = row.get("verdict")
            if not (isinstance(verdict, str) and verdict in VERDICTS):
                if isinstance(verdict, str):
                    issue = (f'{eid} has the verdict "{verdict}", which is not "disclosed", "suggested" '
                             f'or "not_disclosed".')
                else:
                    issue = f"{eid} has no verdict."
                self.emit(_result("rollup", eid, None, "fail", "Definite", issue,
                                  verdict if isinstance(verdict, str) else "",
                                  f'Set the verdict of {eid} to "disclosed", "suggested" or "not_disclosed".',
                                  {"rule": "invalid_verdict"}))
                continue
            counts[verdict] += 1
            if verdict != "disclosed":
                gaps += 1
            words = VERDICT_WORDS[verdict]
            if valid_read and read == "anticipated" and verdict != "disclosed" and self.part[eid] != "preamble":
                self.emit(_result("rollup", eid, None, "fail", "Definite",
                                  f"The claim is read as anticipated, but {eid} is marked {words}.", verdict,
                                  f"Read the claim as not anticipated, or cite where D1 discloses {eid}.",
                                  {"rule": "anticipated_needs_every_element_disclosed", "read": read,
                                   "verdict": verdict}))
            if verdict == "disclosed" and not self.row_citations(row):
                self.emit(_result("rollup", eid, None, "fail", "Definite",
                                  f"{eid} is marked disclosed but cites no passage.", verdict,
                                  f"Cite the passage of D1 that discloses {eid}.",
                                  {"rule": "disclosed_needs_citation"}))
            missing = row.get("missing")
            if verdict != "disclosed" and not (isinstance(missing, str) and strip_ws(missing)):
                self.emit(_result("rollup", eid, None, "fail", "Definite",
                                  f"{eid} is marked {words} but does not say what D1 lacks.", verdict,
                                  f"State what D1 lacks for {eid}.", {"rule": "gap_needs_missing"}))
        if valid_read and read == "not_anticipated" and gaps == 0:
            self.emit(_result("rollup", None, None, "fail", "Definite",
                              "The claim is read as not anticipated, but no element is marked not disclosed or suggested.",
                              read, "Read the claim as anticipated, or mark the element that D1 lacks.",
                              {"rule": "not_anticipated_needs_a_gap", "read": read}))
        if len(self.out) == before:
            self.emit(_result("rollup", None, None, "pass", None, "", read, "",
                              {"read": read, "disclosed": counts["disclosed"], "suggested": counts["suggested"],
                               "not_disclosed": counts["not_disclosed"]}))

    # ----------------------------------------------------------------------------------------------
    def duplicate(self) -> None:
        before = len(self.out)
        entries = []                      # (element rank, row, citation, element, quote key, quote)
        total = 0
        for ri, row in enumerate(self.rows):
            eid = self.row_element(row)
            seen: dict[tuple[str, str], int] = {}
            for ci, cit in enumerate(self.row_citations(row)):
                quote = cit.get("quote") if isinstance(cit.get("quote"), str) else ""
                if not strip_ws(quote):
                    continue
                total += 1
                key = self.index.quote(quote).norm.text or strip_ws(quote)
                pk = (para_key(cit.get("paragraph")), key)
                if pk in seen:
                    self.emit(_result("duplicate", eid, ci, "warn", "Review",
                                      f"Citation {ci + 1} of {eid if eid is not None else 'this row'} repeats citation {seen[pk] + 1}.",
                                      snippet(quote), f"Remove citation {ci + 1} from the row.",
                                      {"kind": "repeat_in_row", "first": seen[pk]}))
                    continue
                seen[pk] = ci
                if eid is not None:
                    entries.append((self.element_rank(eid), ri, ci, eid, key, quote))
        entries.sort(key=lambda t: t[:3])
        # the elements that cite each quote, in claim order, each with its first citation of the quote
        users: dict[str, list[tuple[str, int, str]]] = {}
        for _rank, _ri, ci, eid, key, quote in entries:
            same = users.setdefault(key, [])
            if all(u[0] != eid for u in same):
                same.append((eid, ci, quote))
        for same in users.values():
            if len(same) < 3:
                continue                  # a claim chart may cite one sentence for two elements
            names = [u[0] for u in same]
            listed = ", ".join(names[:-1]) + " and " + names[-1]
            for eid, ci, quote in same[2:]:
                self.emit(_result("duplicate", eid, ci, "warn", "Review",
                                  f"The same quote is cited for {listed}.", snippet(quote),
                                  f"Cite a passage that discloses {eid} itself.",
                                  {"kind": "reused_across_elements",
                                   "first": {"element": same[0][0], "citation": same[0][1]},
                                   "uses": [{"element": e, "citation": c} for e, c, _ in same]}))
        if len(self.out) == before:
            self.emit(_result("duplicate", None, None, "pass", None, "", "", "", {"citations": total}))


def verify_chart(chart: dict, document: dict, elements: list[dict], index: DocIndex | None = None) -> list[dict]:
    """Run the deterministic checks on one chart. Pass a DocIndex built once per document to reuse the
    normalized paragraphs across many charts of the same document."""
    run = _Run(chart, document, elements, index)
    run.coverage()
    run.citations()
    run.rollup()
    run.duplicate()
    return run.finish()


__all__ = ["verify_chart", "DocIndex", "plabel", "snippet", "as_int", "CHECKS"]
