"""Which elements of the granted claim are new or changed relative to the rejected claim.

The examiner found every feature of the rejected claim 1 in D1 and later granted an amended claim 1
over the same D1. So the amended claim as a whole is not anticipated by D1, and the words the
applicant added are where D1 falls short. When exactly one element carries the amendment, that
element is the one D1 does not disclose, which gives an element level negative label.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from difflib import SequenceMatcher

from .claims import Element

_WORD = re.compile(r"[A-Za-z0-9]+")
_STOP = {"a", "an", "the", "said", "of", "to", "and", "or", "for", "in", "on", "at", "by", "with", "is",
         "are", "be", "being", "which", "that", "wherein", "whereby", "from", "as", "its", "it", "this",
         "each", "one", "least", "further", "comprising", "comprises", "including", "configured",
         "adapted", "so", "such", "than", "into", "via", "having", "has"}


@dataclass
class AlignedElement:
    id: str
    status: str            # "same", "changed" or "new"
    added_words: list[str]
    added_share: float     # share of the element's content words that were added by the amendment


def _stem(word: str) -> str:
    """Crude suffix stripping so that rewording ("that detects" to "for detecting") is not an amendment."""
    w = word.lower()
    for suf in ("ings", "ing", "edly", "ed", "es", "s", "ion", "ions", "ly"):
        if len(w) > len(suf) + 3 and w.endswith(suf):
            return w[: -len(suf)]
    return w


def _tokens(text: str, start: int = 0) -> list[tuple[str, int]]:
    return [(_stem(m.group(0)), start + m.start()) for m in _WORD.finditer(text)]


def added_positions(rejected: str, granted: str) -> set[int]:
    """Character offsets in the granted claim of words that the amendment inserted or replaced.

    Words that already occur anywhere in the rejected claim are not counted as added, which keeps
    reordered or reworded features from looking like new limitations.
    """
    rtoks = _tokens(rejected)
    rt = [w for w, _ in rtoks]
    known = set(rt)
    gt = _tokens(granted)
    sm = SequenceMatcher(None, rt, [w for w, _ in gt], autojunk=False)
    added: set[int] = set()
    for tag, _i1, _i2, j1, j2 in sm.get_opcodes():
        if tag in ("insert", "replace"):
            for w, pos in gt[j1:j2]:
                if w not in known:
                    added.add(pos)
    return added


def _content(text: str) -> list[str]:
    return [w for w, _ in _tokens(text) if w not in _STOP and not w.isdigit()]


def align(rejected_claim: str, granted_claim: str, granted: list[Element],
          rejected: list[Element] | None = None) -> list[AlignedElement]:
    """Label each granted element "same", "changed" or "new" against the rejected claim's elements.

    Each granted element is matched to the rejected element whose content words it shares most. With
    no reasonable match it is new; otherwise it is changed when it adds two or more content words
    that its match does not have (stems, so "detects" and "detecting" are the same word).
    """
    from .claims import parse_claim  # local import keeps the module light for callers

    rej = rejected if rejected is not None else parse_claim(rejected_claim, 1)
    rej_sets = [(r, set(_content(r.text))) for r in rej if r.label != "pre"]
    out: list[AlignedElement] = []
    for el in granted:
        words = _content(el.text)
        wset = set(words)
        if el.label == "pre":
            pre = next((set(_content(r.text)) for r in rej if r.label == "pre"), set())
            new_words = [w for w in words if w not in pre]
            share = len(new_words) / max(1, len(words))
            out.append(AlignedElement(el.id, "changed" if share >= 0.5 else "same", new_words, round(share, 3)))
            continue
        best, best_sim = None, 0.0
        for r, rset in rej_sets:
            if not wset or not rset:
                continue
            sim = len(wset & rset) / len(wset | rset)
            if sim > best_sim:
                best, best_sim = rset, sim
        if best is None or best_sim < 0.3:
            new_words = words
            status = "new"
        else:
            new_words = [w for w in words if w not in best]
            status = "changed" if len(set(new_words)) >= 2 else "same"
        share = len(new_words) / max(1, len(words))
        out.append(AlignedElement(el.id, status, new_words, round(share, 3)))
    return out


def amendment_elements(aligned: list[AlignedElement]) -> list[str]:
    return [a.id for a in aligned if a.status in ("new", "changed") and not a.id.endswith("[pre]")]
