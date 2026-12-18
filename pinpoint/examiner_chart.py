"""A clean chart built only from the examiner's own citations (the base for fault injection).

For each element of the rejected claim, the examiner named the D1 paragraphs that disclose it. The
chart cites, for each element, the sentence in those paragraphs that shares the most terms with the
element, quoted verbatim with its exact offsets. Examiners often cite no paragraph for the preamble;
the preamble then cites, among all paragraphs cited for the claim, the one whose best sentence shares
the most terms with it. Every citation is therefore real and correctly located by construction, so
any check that fires on these charts is a false alarm.
"""
from __future__ import annotations

from .claims import Element
from .text import content_terms, overlap_score, sentences


def best_sentence(element_text: str, paragraph_text: str, max_chars: int = 320) -> tuple[int, int, float]:
    terms = content_terms(element_text)
    best = (0, min(len(paragraph_text), max_chars), -1.0)
    for a, b in sentences(paragraph_text):
        s = overlap_score(terms, paragraph_text[a:b])
        if s > best[2]:
            best = (a, b, s)
    a, b, s = best
    # trim whitespace and cap the quote length at a word boundary
    while a < b and paragraph_text[a].isspace():
        a += 1
    while b > a and paragraph_text[b - 1].isspace():
        b -= 1
    if b - a > max_chars:
        cut = paragraph_text.rfind(" ", a, a + max_chars)
        b = cut if cut > a else a + max_chars
    return a, b, s


def build(case_id: str, claim: str, reference: str, elements: list[Element], gold: dict[str, list[int]],
          paragraphs: dict[int, str]) -> dict | None:
    """Return a chart (pinpoint.chart/1), or None when a body element has no usable examiner paragraph.

    A preamble without one cites the closest of the paragraphs cited for the claim: the one whose best
    sentence shares the most terms with the preamble."""
    cited_for_claim = sorted({n for el in elements for n in gold.get(el.id, []) if n in paragraphs})
    rows = []
    closest_preamble = False
    for el in elements:
        paras = [n for n in gold.get(el.id, []) if n in paragraphs]
        closest = False
        if not paras:
            if el.part != "preamble" or not cited_for_claim:
                return None
            paras = cited_for_claim
            closest = closest_preamble = True
        scored = []
        for n in paras:
            a, b, s = best_sentence(el.text, paragraphs[n])
            scored.append((s, n, a, b))
        s, n, a, b = max(scored)
        quote = paragraphs[n][a:b]
        if closest:
            analysis = (f"The examiner cited no paragraph of D1 for the preamble. Paragraph [{n:04d}] is the "
                        "closest of the paragraphs cited for the claim: its quoted sentence shares the most "
                        "terms with the preamble.")
        else:
            analysis = f"The examiner cited paragraph [{n:04d}] of D1 for this feature."
        rows.append({
            "element": el.id,
            "verdict": "disclosed",
            "citations": [{"paragraph": n, "quote": quote, "start": a, "end": b}],
            "analysis": analysis,
            "missing": "",
        })
    summary = "Every element is disclosed in D1 at the paragraphs the examiner cited"
    if closest_preamble:
        summary += ", the preamble at the closest of them because the examiner cited none for it"
    return {
        "schema": "pinpoint.chart/1",
        "case": case_id,
        "claim": claim,
        "reference": reference,
        "generator": {"name": "examiner-grounded"},
        "read": "anticipated",
        "summary": summary + ".",
        "rows": rows,
    }
