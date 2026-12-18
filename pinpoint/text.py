"""Small text utilities shared by retrieval, chart building and checks."""
from __future__ import annotations

import re
import unicodedata

_WORD = re.compile(r"[A-Za-z][A-Za-z0-9\-]*|\d+(?:\.\d+)?")
STOP = frozenset("""a an the said of to and or for in on at by with is are be been being which that wherein whereby
from as its it this these those each one least further comprising comprises comprise including includes
configured adapted so such than into via having has have when where while if then also not no
may can could would should will shall first second third plurality thereof therein""".split())

# Sentence boundary: ". " followed by an upper case letter, a digit or an opening bracket, except after
# abbreviations that patents use constantly ("FIG. 1", "e.g. the", "i.e. a", "No. 5", "Ser. No.").
_ABBREV = re.compile(r"(?:\b(?:FIG|FIGS|Fig|Figs|e\.g|i\.e|No|Nos|Ser|U\.S|al|etc|approx|ca|cf|vs|Ref|Eq|resp|Pat|Appl)\.)$")


def nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def words(text: str) -> list[str]:
    return [w.lower() for w in _WORD.findall(text)]


def stem(w: str) -> str:
    w = w.lower()
    for suf in ("ations", "ation", "ings", "ing", "edly", "ed", "es", "s", "ly"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[: -len(suf)]
    return w


def content_terms(text: str) -> list[str]:
    return [stem(w) for w in words(text) if w not in STOP and len(w) > 1]


def sentences(text: str) -> list[tuple[int, int]]:
    """Sentence spans (start, end) in text, robust to the abbreviations patents use."""
    spans: list[tuple[int, int]] = []
    start = 0
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in ".;?!" and i + 1 < n and text[i + 1] == " ":
            j = i + 2
            nxt = text[j] if j < n else ""
            head = text[max(start, i - 8): i + 1]
            if ch == "." and _ABBREV.search(head):
                i += 1
                continue
            if ch == ";" or nxt.isupper() or nxt.isdigit() or nxt in "([\"'":
                spans.append((start, i + 1))
                start = j
                i = j
                continue
        i += 1
    if start < n:
        spans.append((start, n))
    return [(a, b) for a, b in spans if text[a:b].strip()]


def overlap_score(query_terms: list[str], text: str) -> float:
    q = set(query_terms)
    if not q:
        return 0.0
    t = set(content_terms(text))
    return len(q & t) / len(q)
