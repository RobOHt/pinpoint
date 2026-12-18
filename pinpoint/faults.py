"""Fault injection: one realistic citation fault at a time, to measure what the deterministic checks catch.

inject(chart, document, elements, kind, rng) returns (faulty_chart, expectation). The faulty chart is a
deep copy of the input with exactly one fault; the input is never changed. The expectation names the
check that should report the fault, the status and certainty it should report, and where (element and
citation), with the citation before and after the change. When a kind cannot be injected into a chart
(no citation qualifies), the result is (None, {"kind": ..., "skipped": reason}).

The kinds recreate failures seen in practice:

  wrong_paragraph      the citation moves to an existing paragraph 1 to 3 away that does not contain the
                       quote, quote kept (locator fail)
  fabricated_quote     the quote becomes a fluent sentence built from the element's words that occurs
                       nowhere in D1 (locator fail: not in D1)
  artifact_newline     " n " inserted between two sentences or clauses of the quote, as left by a broken
                       line break (quote warn, Definite)
  hyphen_linebreak     a long word of the quote split by a line break hyphen ("detec- tor"); benign, so
                       every check must still pass (it measures false alarms)
  prefix_anchor        the highlight moves to another sentence of the paragraph, preferring one that
                       starts with the same words as the quote (anchor fail)
  unsupported_passage  the citation becomes a verbatim sentence from a D1 paragraph the examiner cited for
                       no element: the one sharing the most terms with the element. Every deterministic
                       check must pass it; only the support judge can catch it
  rollup_contradiction one row becomes not disclosed, with a missing text, while the claim stays read as
                       anticipated (rollup fail)
  duplicate_citation   a citation repeated in its own row (duplicate warn)
"""
from __future__ import annotations

import copy
import random
import re
from typing import Iterable

from .examiner_chart import best_sentence
from .normalize import ParagraphForms, collapse, covers, ladder, normalize, tokens
from .text import sentences
from .verify import DocIndex, as_int, plabel

KINDS = ("wrong_paragraph", "fabricated_quote", "artifact_newline", "hyphen_linebreak", "prefix_anchor",
         "unsupported_passage", "rollup_contradiction", "duplicate_citation")

# kind -> (check, status, certainty) the fault should produce at its location
EXPECTED = {
    "wrong_paragraph": ("locator", "fail", "Definite"),
    "fabricated_quote": ("locator", "fail", "Definite"),
    "artifact_newline": ("quote", "warn", "Definite"),
    "hyphen_linebreak": ("quote", "pass", None),
    "prefix_anchor": ("anchor", "fail", "Definite"),
    "unsupported_passage": ("support", "fail", "Probable"),
    "rollup_contradiction": ("rollup", "fail", "Definite"),
    "duplicate_citation": ("duplicate", "warn", "Review"),
}

_BOUNDARY = re.compile(r"[.;:,] (?=[A-Za-z])")
_LONG_WORD = re.compile(r"(?<![A-Za-z])[a-z]{8,}(?![A-Za-z])")
_LEAD = re.compile(r"^(?:wherein|whereby|such that|and|or|characteri[sz]ed\s+(?:in\s+that|by))\s+", re.IGNORECASE)
_TRAIL = re.compile(r"[,:]?\s*(?:comprising|comprises|including|includes|consisting of|having)$", re.IGNORECASE)
_NOUN_START = frozenset("a an the said at one two three each every plurality plural means first second".split())


def _skip(kind: str, reason: str) -> tuple[None, dict]:
    return None, {"kind": kind, "skipped": reason}


def _elements(elements: list[dict]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for e in elements:
        if isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"] not in out:
            out[e["id"]] = e
    return out


def _citations(chart: dict, els: dict[str, dict]) -> list[tuple[int, int, str, dict]]:
    """(row index, citation index, element, citation) for every citation with a quote in a row naming a
    known element."""
    out = []
    for ri, row in enumerate(chart.get("rows") or []):
        eid = row.get("element")
        if eid not in els:
            continue
        for ci, c in enumerate(row.get("citations") or []):
            if isinstance(c, dict) and isinstance(c.get("quote"), str) and c["quote"].strip():
                out.append((ri, ci, eid, c))
    return out


def _expect(kind: str, element: str, citation: int | None, before, after, change: str, **extra) -> dict:
    check, status, certainty = EXPECTED[kind]
    d = {"kind": kind, "check": check, "status": status, "certainty": certainty, "element": element,
         "citation": citation, "change": change, "before": before, "after": after}
    d.update(extra)
    return d


def _set_citation(chart: dict, ri: int, ci: int, new: dict) -> dict:
    faulty = copy.deepcopy(chart)
    faulty["rows"][ri]["citations"][ci] = new
    return faulty


def _non_preamble(els: dict[str, dict], eid: str) -> bool:
    return els[eid].get("part") != "preamble"


def fabrications(element_text: str) -> list[str]:
    """Fluent sentences built from an element's words, in the voice of a patent description."""
    t = collapse(element_text).rstrip(" ;:,.")
    t = _LEAD.sub("", t)
    t = _TRAIL.sub("", t).rstrip(" ;:,.")
    words = t.split(" ")
    if len(words) > 30:
        t = " ".join(words[:30]).rstrip(" ;:,.")
    if not t:
        return []
    low = t[0].lower() + t[1:]
    first = words[0].lower()
    if first in _NOUN_START or first.isdigit():
        return [f"In this embodiment, {low} is provided.",
                f"The apparatus further includes {low}, as described above.",
                f"As shown in the drawings, {low} is arranged in the housing."]
    if first.endswith("ing"):
        return [f"The method further comprises {low}.",
                f"In a first step, the controller performs {low}.",
                f"The process then continues by {low}."]
    return [f"According to this embodiment, {low}.",
            f"In other words, {low}.",
            f"It is thus provided that {low}."]


def inject(chart: dict, document: dict, elements: list[dict], kind: str, rng: random.Random, *,
           index: DocIndex | None = None, examiner_paragraphs: Iterable[int] | None = None) -> tuple[dict | None, dict]:
    """Inject one fault of the given kind. See the module docstring for the kinds.

    index: a DocIndex of the document, to reuse across calls. examiner_paragraphs: every paragraph the
    examiner cited for any element; unsupported_passage takes its sentence from outside them."""
    if kind not in EXPECTED:
        raise ValueError(f"unknown fault kind {kind!r}")
    index = index if index is not None else DocIndex(document)
    els = _elements(elements)
    cits = _citations(chart, els)

    if kind == "wrong_paragraph":
        cands = []
        for ri, ci, eid, c in cits:
            n = as_int(c.get("paragraph"))
            if n is None or index.forms(n) is None:
                continue
            qf = index.quote(c["quote"])
            dests = sorted({m for d in (1, 2, 3) for m in (n - d, n + d)
                            if index.forms(m) is not None and ladder(qf, index.forms(m)) is None})
            if dests:
                cands.append((ri, ci, eid, c, n, dests))
        if not cands:
            return _skip(kind, "no citation has a paragraph 1 to 3 away without the quote")
        ri, ci, eid, c, n, dests = rng.choice(cands)
        m = rng.choice(dests)
        new = dict(c, paragraph=m)
        return _set_citation(chart, ri, ci, new), _expect(
            kind, eid, ci, c, new, f"Moved the citation of {eid} from paragraph {plabel(n)} to {plabel(m)}, keeping the quote.",
            original_paragraph=n, moved_to=m)

    if kind == "fabricated_quote":
        pool = [x for x in cits if _non_preamble(els, x[2])] or cits
        if not pool:
            return _skip(kind, "no citation")
        ri, ci, eid, c = rng.choice(pool)
        options = fabrications(els[eid].get("text") or "")
        rng.shuffle(options)
        for sentence in options:
            level, found = index.search(index.quote(sentence), None)
            if level is None:
                new = {"paragraph": c.get("paragraph"), "quote": sentence}
                return _set_citation(chart, ri, ci, new), _expect(
                    kind, eid, ci, c, new, f"Replaced the quote of {eid} with a sentence that D1 does not contain.")
        return _skip(kind, "every fabricated sentence occurs in D1")

    if kind == "artifact_newline":
        cands = [(ri, ci, eid, c, [m.end() for m in _BOUNDARY.finditer(c["quote"])]) for ri, ci, eid, c in cits]
        cands = [x for x in cands if x[4]]
        if not cands:
            return _skip(kind, "no quote has two sentences or clauses")
        ri, ci, eid, c, bounds = rng.choice(cands)
        at = rng.choice(bounds)
        q = c["quote"]
        new = dict(c, quote=q[:at] + "n " + q[at:])
        return _set_citation(chart, ri, ci, new), _expect(
            kind, eid, ci, c, new, f'Inserted a stray "n" between two sentences or clauses of the quote of {eid}.')

    if kind == "hyphen_linebreak":
        cands = [(ri, ci, eid, c, [(m.start(), m.end()) for m in _LONG_WORD.finditer(c["quote"])])
                 for ri, ci, eid, c in cits]
        cands = [x for x in cands if x[4]]
        if not cands:
            return _skip(kind, "no quote has a word of eight letters or more")
        ri, ci, eid, c, words = rng.choice(cands)
        a, b = rng.choice(words)
        k = rng.randint(3, (b - a) - 3)
        q = c["quote"]
        new = dict(c, quote=q[:a + k] + "- " + q[a + k:])
        return _set_citation(chart, ri, ci, new), _expect(
            kind, eid, ci, c, new, f'Split the word "{q[a:b]}" in the quote of {eid} with a line break hyphen.')

    if kind == "prefix_anchor":
        cands = []
        for ri, ci, eid, c in cits:
            n = as_int(c.get("paragraph"))
            pf = index.forms(n)
            if pf is None:
                continue
            qf = index.quote(c["quote"])
            m = ladder(qf, pf)
            if m is None:
                continue
            q_tokens = [t.lower() for t in qf.token_list(m.matched_text)]
            targets = []
            for a, b in sentences(pf.raw):
                while a < b and pf.raw[a].isspace():
                    a += 1
                while b > a and pf.raw[b - 1].isspace():
                    b -= 1
                if b - a < 2 or any(min(b, e) > max(a, s) for s, e in m.spans):
                    continue
                spf = ParagraphForms.of(-1, pf.raw[a:b])
                sm = ladder(qf, spf, m.level)
                if sm is not None and covers(spf.raw, *sm.span):
                    continue                  # the other sentence also shows the quote: not a fault
                s_tokens = [t.lower() for t, _, _ in tokens(normalize(pf.raw[a:b]).text)]
                shared = 0
                while shared < len(s_tokens) and shared < len(q_tokens) and s_tokens[shared] == q_tokens[shared]:
                    shared += 1
                targets.append((shared, a, b))
            if targets:
                cands.append((ri, ci, eid, c, targets))
        if not cands:
            return _skip(kind, "no cited paragraph has a second sentence")
        ri, ci, eid, c, targets = rng.choice(cands)
        best = max(t[0] for t in targets)
        shared, a, b = rng.choice([t for t in targets if t[0] == best])
        new = dict(c, start=a, end=b)
        return _set_citation(chart, ri, ci, new), _expect(
            kind, eid, ci, c, new, f"Moved the highlight of {eid} to another sentence of the same paragraph.",
            shared_words=shared)

    if kind == "unsupported_passage":
        rows = [(ri, row) for ri, row in enumerate(chart.get("rows") or [])
                if row.get("element") in els and _non_preamble(els, row["element"]) and row.get("citations")]
        if not rows:
            return _skip(kind, "no body row with a citation")
        ri, row = rng.choice(rows)
        eid = row["element"]
        avoid = set(examiner_paragraphs or [])
        for r in chart.get("rows") or []:
            for c in r.get("citations") or []:
                n = as_int(c.get("paragraph")) if isinstance(c, dict) else None
                if n is not None:
                    avoid.add(n)
        # a sentence the chart already quotes (D1 may repeat a sentence in two paragraphs) would reuse the
        # quote of another element, which the duplicate check reports once three elements share it; such
        # sentences are not candidates
        used = {index.quote(c["quote"]).norm.text for _, _, _, c in cits}
        best = None
        for n in index.order:
            if n in avoid:
                continue
            text = index.text[n]
            a, b, score = best_sentence(els[eid].get("text") or "", text)
            if b - a < 20 or score <= 0 or index.quote(text[a:b]).norm.text in used:
                continue
            if best is None or score > best[0]:
                best = (score, n, a, b)
        if best is None:
            return _skip(kind, "no uncited paragraph shares a term with the element")
        score, n, a, b = best
        text = index.text[n]
        new = {"paragraph": n, "quote": text[a:b], "start": a, "end": b}
        faulty = copy.deepcopy(chart)
        faulty["rows"][ri]["citations"] = [new]
        return faulty, _expect(
            kind, eid, 0, row["citations"][0], new,
            f"Replaced the citation of {eid} with a sentence of paragraph {plabel(n)}, which the examiner did not cite.",
            deterministic="pass", overlap=score)

    if kind == "rollup_contradiction":
        if chart.get("read") != "anticipated":
            return _skip(kind, "the chart is not read as anticipated")
        rows = [(ri, row) for ri, row in enumerate(chart.get("rows") or [])
                if row.get("element") in els and _non_preamble(els, row["element"]) and row.get("verdict") == "disclosed"]
        if not rows:
            return _skip(kind, "no disclosed body row")
        ri, row = rng.choice(rows)
        eid = row["element"]
        missing = f"D1 does not disclose what {eid} requires."
        faulty = copy.deepcopy(chart)
        faulty["rows"][ri]["verdict"] = "not_disclosed"
        faulty["rows"][ri]["missing"] = missing
        cit = (row.get("citations") or [None])[0]
        return faulty, _expect(
            kind, eid, None, cit, cit, f"Marked {eid} not disclosed while the claim stays read as anticipated.",
            row_before={"verdict": row.get("verdict"), "missing": row.get("missing", "")},
            row_after={"verdict": "not_disclosed", "missing": missing})

    # duplicate_citation
    rows = [(ri, row) for ri, row in enumerate(chart.get("rows") or [])
            if row.get("element") in els and row.get("citations")]
    if not rows:
        return _skip(kind, "no row with a citation")
    ri, row = rng.choice(rows)
    eid = row["element"]
    ci = rng.randrange(len(row["citations"]))
    c = row["citations"][ci]
    faulty = copy.deepcopy(chart)
    faulty["rows"][ri]["citations"].append(copy.deepcopy(c))
    new_index = len(row["citations"])
    return faulty, _expect(
        kind, eid, new_index, c, c, f"Repeated citation {ci + 1} of {eid} in the same row.",
        repeats=ci)
