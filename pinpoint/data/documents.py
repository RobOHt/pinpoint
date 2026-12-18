"""The cited document D1 of a FiNE case as numbered paragraphs, the way an examiner cites it.

US pre-grant publications: FiNE ships the description in publication order, one entry per numbered
paragraph, so entry i is printed paragraph [i+1]. This was checked against the numbered paragraphs on
Google Patents for 91 documents and held for 90 (a share of matching paragraphs above 90%).
European publications: the numbered <p num="..."> paragraphs of the EPO publication server XML.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..sources import epo
from ..sources.google_patents import Paragraph, Publication, normalise_pub
from .fine import FINE_DIR

ROOT = Path(__file__).resolve().parents[2]
EPS_CACHE = ROOT / "data" / "cache" / "eps"


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def from_fine(app: str) -> Publication | None:
    cited = json.loads((FINE_DIR / app / "cited_patent.json").read_text(encoding="utf-8"))
    pub = normalise_pub(cited.get("publication_number") or "")
    desc = cited.get("description") or []
    paras = [Paragraph(i + 1, _clean(x)) for i, x in enumerate(desc) if isinstance(x, str) and x.strip()]
    claims = [c for c in (cited.get("claims") or []) if isinstance(c, str)]
    return Publication(pub=pub, title=cited.get("title") or "", paragraphs=paras, claims=claims,
                       source_url=f"https://patents.google.com/patent/{pub}/en")


def load_d1(app: str) -> tuple[Publication | None, str]:
    """Return (publication, numbering source)."""
    cited = json.loads((FINE_DIR / app / "cited_patent.json").read_text(encoding="utf-8"))
    pub = normalise_pub(cited.get("publication_number") or "")
    if pub.startswith("US"):
        return from_fine(app), "fine-order"
    if pub.startswith("EP"):
        p = epo.load_publication(pub, EPS_CACHE)
        if p is not None:
            p.title = p.title or (cited.get("title") or "")
            return p, "eps"
        return None, "missing"
    return None, "unsupported"
