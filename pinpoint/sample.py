"""Fixed, reproducible samples of FiNE cases for the model based experiments.

A case qualifies when D1 is available with paragraph numbers, the rejected claim parses into at least
two elements, most of its elements carry examiner paragraphs, and the granted claim differs from it.
Half of each sample has exactly one amended element (element level labels), half has several.
"""
from __future__ import annotations

import random

from .align import align, amendment_elements
from .data.documents import load_d1
from .data.fine import FineCase, gold_for_elements, granted_elements, iter_cases, rejected_elements


def qualifies(case: FineCase) -> tuple[bool, int]:
    if not case.granted_claim or case.granted_claim.strip() == case.rejected_claim.strip():
        return False, 0
    rej = rejected_elements(case)
    body = [e for e in rej if e.label != "pre"]
    if len(body) < 2:
        return False, 0
    gold = gold_for_elements(case, rej)
    if sum(1 for e in body if gold.get(e.id)) < 0.6 * len(body):
        return False, 0
    gra = granted_elements(case)
    amended = amendment_elements(align(case.rejected_claim, case.granted_claim, gra, rej))
    if not amended:
        return False, 0
    doc, _ = load_d1(case.app)
    if doc is None or len(doc.paragraphs) < 5:
        return False, 0
    return True, len(amended)


def draw(split: str, n: int, seed: int = 11) -> list[str]:
    single, multi = [], []
    for case in iter_cases(split):
        ok, k = qualifies(case)
        if ok:
            (single if k == 1 else multi).append(case.app)
    rng = random.Random(seed)
    rng.shuffle(single)
    rng.shuffle(multi)
    half = n // 2
    picked = single[:half] + multi[: n - min(half, len(single))]
    return sorted(picked[:n])
