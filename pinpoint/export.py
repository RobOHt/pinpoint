"""Build the site's case bundles (pinpoint.case/1) from FiNE cases, documents, charts and checks."""
from __future__ import annotations

import json
from pathlib import Path

from .align import align, amendment_elements
from .claims import Element
from .data.documents import load_d1
from .data.fine import FineCase, gold_for_elements, granted_elements, rejected_elements
from .text import nfc

ROOT = Path(__file__).resolve().parents[1]
WEB_DATA = ROOT / "web" / "public" / "data"


def _assert_js_safe(text: str) -> None:
    # Python str indices equal JavaScript UTF-16 indices only without astral plane characters.
    if any(ord(ch) > 0xFFFF for ch in text):
        raise ValueError("text contains astral plane characters; offsets would differ in JavaScript")


def document_json(case: FineCase) -> dict | None:
    pub, numbering = load_d1(case.app)
    if pub is None:
        return None
    paras = []
    for p in pub.paragraphs:
        t = nfc(p.text)
        _assert_js_safe(t)
        paras.append({"n": p.n, "text": t})
    return {"pub": pub.pub, "title": pub.title, "source_url": f"https://patents.google.com/patent/{pub.pub}/en",
            "numbering": numbering, "paragraphs": paras}


def claim_parts(case: FineCase) -> dict:
    rej = rejected_elements(case)
    gra = granted_elements(case)
    gold = gold_for_elements(case, rej)
    # examiner quotes and figures per element, via the features that overlap it
    per_el: dict[str, dict] = {}
    for el in rej:
        quotes: list[str] = []
        figures: list[str] = []
        for f in case.features:
            if not f.span:
                continue
            a, b = f.span
            ov = min(b, el.end) - max(a, el.start)
            if ov > 0 and ov >= 0.3 * min(b - a, el.end - el.start):
                quotes += [q for q in f.quotes if q not in quotes]
                figures += [x for x in f.figures if x not in figures]
        per_el[el.id] = {"paragraphs": gold.get(el.id, []), "quotes": quotes, "figures": figures}
    aligned = align(case.rejected_claim, case.granted_claim, gra, rej)
    amended = amendment_elements(aligned)
    # unchanged granted elements inherit the examiner paragraphs of the rejected element they match best
    from .align import _content  # same stemmed content words the alignment uses
    rej_words = [(e.id, set(_content(e.text))) for e in rej]
    granted_examiner: dict[str, dict] = {}
    status = {a.id: a.status for a in aligned}
    for el in gra:
        if status.get(el.id) != "same":
            continue
        words = set(_content(el.text))
        best_id, best_sim = None, 0.0
        for rid, rw in rej_words:
            if (rid.endswith("[pre]")) != (el.id.endswith("[pre]")) or not words or not rw:
                continue
            sim = len(words & rw) / len(words | rw)
            if sim > best_sim:
                best_id, best_sim = rid, sim
        if best_id and best_sim >= 0.5 and per_el.get(best_id, {}).get("paragraphs"):
            granted_examiner[el.id] = {**per_el[best_id], "from_rejected_element": best_id}
    return {
        "rejected": {"text": nfc(case.rejected_claim), "elements": [e.to_json() for e in rej],
                     "examiner": {"outcome": "anticipated", "elements": per_el}},
        "granted": {"text": nfc(case.granted_claim), "elements": [e.to_json() for e in gra],
                    "amendment": {a.id: {"status": a.status, "added_words": sorted(set(a.added_words))}
                                  for a in aligned if a.status != "same"},
                    "examiner": {"outcome": "not_anticipated", "amended_elements": amended,
                                 "elements": granted_examiner}},
    }


def case_bundle(case: FineCase, charts: dict, checks: dict) -> dict | None:
    doc = document_json(case)
    if doc is None:
        return None
    return {
        "schema": "pinpoint.case/1",
        "id": case.app,
        "title": case.title,
        "split": case.split,
        "source": {"dataset": "FiNE-Patents", "license": "CC BY 4.0",
                   "url": "https://github.com/boschresearch/fine-patents"},
        "reference": {"label": "D1", "pub": doc["pub"], "cited_as": case.d1_cited_as, "title": doc["title"],
                      "url": doc["source_url"]},
        "document": doc,
        "claims": claim_parts(case),
        "charts": charts,
        "checks": checks,
    }


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")


def elements_from_json(rows: list[dict]) -> list[Element]:
    return [Element(**r) for r in rows]
