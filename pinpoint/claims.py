"""Split a patent claim into labeled elements: 1[pre], 1[a], 1[b], ...

A claim is one sentence made of a preamble, a transitional phrase ("comprising", "consisting of"),
and the body elements, usually separated by semicolons or line breaks. European claims often use
the two part form, where "characterized in that" (or "characterised by") separates the features
known from the closest prior art from the new ones; the phrase is a separator, not an element.

Every element keeps its character offsets in the original claim text, so a chart cell can highlight
the exact words it covers and evaluations can align elements across claim versions.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass

_TRANSITIONS = r"(?:comprising|comprises|including|includes|consisting essentially of|consisting of|" \
               r"consists of|having|has|wherein|characterized by|characterised by|" \
               r"characterized in that|characterised in that)"
_CHARACTERIZING = re.compile(
    r"\b(?:characteri[sz]ed\s+(?:in\s+that|by)|wherein\s+the\s+improvement\s+comprises)\s*[:,]?\s*",
    re.IGNORECASE)
_LEADING_NUMBER = re.compile(r"^\s*(\d+)\s*[.)]\s*")
# Spans that only connect elements ("and", "further comprising") are separators, not elements.
_CONNECTIVE = re.compile(
    r"^(?:and|or|and/or|then|further|further\s+(?:comprising|including|having)|"
    r"(?:and\s+)?(?:further\s+)?(?:comprising|including|having|wherein|whereby)|"
    r"the\s+(?:method|apparatus|system|device)\s+(?:further\s+)?(?:comprising|including))$",
    re.IGNORECASE)


@dataclass(frozen=True)
class Element:
    id: str          # "1[pre]", "1[a]", ...
    label: str       # "pre", "a", ...
    text: str        # element text as written, without the trailing separator
    start: int       # offset of text in the claim string
    end: int
    part: str = "body"   # "preamble", "body" or "characterizing"

    def to_json(self) -> dict:
        return asdict(self)


def _letters(i: int) -> str:
    # a..z, then aa, ab, ... for very long claims
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(97 + r) + s
    return s


def _strip_span(text: str, start: int, end: int) -> tuple[int, int]:
    """Trim whitespace and separators (";", ",", ":", " and", " or") from both ends of a span."""
    while start < end and text[start] in " \t\r\n;,:":
        start += 1
    changed = True
    while changed:
        changed = False
        while end > start and text[end - 1] in " \t\r\n;,:.":
            end -= 1
            changed = True
        for tail in (" and", " or", " and/or"):
            if text[start:end].lower().endswith(tail) and end - len(tail) > start:
                end -= len(tail)
                changed = True
    return start, end


def _split_points(text: str, lo: int, hi: int) -> list[tuple[int, int]]:
    """Split text[lo:hi] into spans at line breaks and at semicolons outside brackets."""
    spans: list[tuple[int, int]] = []
    depth = 0
    cur = lo
    for i in range(lo, hi):
        ch = text[i]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth = max(0, depth - 1)
        elif (ch == ";" and depth == 0) or ch == "\n":
            spans.append((cur, i))
            cur = i + 1
    spans.append((cur, hi))
    return spans


def parse_claim(claim_text: str, claim_no: int | None = None) -> list[Element]:
    """Return the elements of one claim. The preamble runs up to and including the transition."""
    text = claim_text.rstrip()
    m = _LEADING_NUMBER.match(text)
    if claim_no is None:
        claim_no = int(m.group(1)) if m else 1
    body_start = m.end() if m else 0

    # Preamble: up to the first transitional phrase followed by ":" or a line break, else the first ":".
    pre_end = None
    t = re.search(_TRANSITIONS + r"\s*(?::|,?\s*\n)", text[body_start:], re.IGNORECASE)
    if t:
        pre_end = body_start + t.end()
    else:
        colon = text.find(":", body_start)
        if colon != -1:
            pre_end = colon + 1
        else:
            t2 = re.search(r"\b" + _TRANSITIONS + r"\b", text[body_start:], re.IGNORECASE)
            if t2:
                pre_end = body_start + t2.end()
    elements: list[Element] = []
    if pre_end is None:
        s, e = _strip_span(text, body_start, len(text))
        return [Element(f"{claim_no}[pre]", "pre", text[s:e], s, e, "preamble")]

    s, e = _strip_span(text, body_start, pre_end)
    # keep the transitional word inside the preamble text but drop the colon
    elements.append(Element(f"{claim_no}[pre]", "pre", text[s:e], s, e, "preamble"))

    # Two part form: the characterizing phrase separates two groups of elements.
    regions: list[tuple[int, int, str]] = []
    ch = _CHARACTERIZING.search(text, pre_end)
    if ch:
        regions.append((pre_end, ch.start(), "body"))
        regions.append((ch.end(), len(text), "characterizing"))
    else:
        regions.append((pre_end, len(text), "body"))

    idx = 0
    for lo, hi, part in regions:
        for a, b in _split_points(text, lo, hi):
            s, e = _strip_span(text, a, b)
            if e - s < 3 or _CONNECTIVE.match(text[s:e].strip(" ,:;.")):
                continue
            # a leading connective ("and a speed setting unit") is not part of the element
            lead = re.match(r"(?:and|or|then)\s+", text[s:e], re.IGNORECASE)
            if lead and e - (s + lead.end()) >= 3:
                s += lead.end()
            label = _letters(idx)
            elements.append(Element(f"{claim_no}[{label}]", label, text[s:e], s, e, part))
            idx += 1
    return elements


def element_by_id(elements: list[Element], element_id: str) -> Element | None:
    return next((e for e in elements if e.id == element_id), None)
