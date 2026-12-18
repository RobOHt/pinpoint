"""FiNE-Patents cases: EPO novelty rejections tied feature by feature to the cited document D1.

Each case is one European application whose claim 1 an EPO examiner rejected for lack of novelty
over D1, with every claim feature tied to the passages of D1 that disclose it, plus the claim 1 the
applicant later had granted over the same D1. Source: Knappich et al., "Is It Novel and Why?",
SIGIR 2026 (https://github.com/boschresearch/fine-patents), data under CC BY 4.0.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from pathlib import Path

from ..claims import Element, parse_claim
from ..sources.google_patents import normalise_pub

ROOT = Path(__file__).resolve().parents[2]
FINE_DIR = ROOT / "data" / "cache" / "fine-packaged"


@dataclass
class Feature:
    text: str
    paragraphs: list[int]          # D1 paragraph numbers the examiner cited for this feature
    quotes: list[str]              # short quotes the examiner wrote into the rejection, if any
    figures: list[str]
    other_refs: list[str]
    span: tuple[int, int] | None   # where the feature sits in the rejected claim text


@dataclass
class FineCase:
    app: str
    split: str
    title: str
    d1_pub: str                    # Google form, "US20080025717A1"
    d1_cited_as: str               # as the examiner wrote it, "US 2008/025717 A1"
    rejected_claim: str
    granted_claim: str
    features: list[Feature] = field(default_factory=list)


def parse_paragraph_numbers(raw) -> list[int]:
    """'30' -> [30]; '30-41' -> [30..41]; '[0021]-[0028]' -> [21..28]."""
    s = str(raw).strip()
    s = s.replace("[", "").replace("]", "")
    m = re.fullmatch(r"(\d{1,5})\s*[-–]\s*(\d{1,5})", s)
    if m:
        a, b = int(m.group(1)), int(m.group(2))
        if a <= b and b - a <= 400:
            return list(range(a, b + 1))
        return []
    if re.fullmatch(r"\d{1,5}", s):
        return [int(s)]
    return []


def _clean_claim(text: str | None) -> str:
    return (text or "").replace("\r\n", "\n").strip()


def _locate(feature: str, claim: str) -> tuple[int, int] | None:
    """Find a feature's text inside the claim (exact first, then the longest matching block)."""
    f = feature.strip()
    if not f:
        return None
    i = claim.find(f)
    if i != -1:
        return i, i + len(f)
    core = f.rstrip(";:,. ")
    i = claim.find(core)
    if i != -1:
        return i, i + len(core)
    sm = SequenceMatcher(None, claim, f, autojunk=False)
    blk = sm.find_longest_match(0, len(claim), 0, len(f))
    if blk.size >= max(12, 0.6 * len(core)):
        start = max(0, blk.a - blk.b)
        return start, min(len(claim), start + len(f))
    return None


def load_case(app_dir: Path) -> FineCase:
    meta = json.loads((app_dir / "metadata.json").read_text(encoding="utf-8"))
    bd = json.loads((app_dir / "breakdown.json").read_text(encoding="utf-8"))
    rej = json.loads((app_dir / "rejected_patent.json").read_text(encoding="utf-8"))
    cited = json.loads((app_dir / "cited_patent.json").read_text(encoding="utf-8"))
    granted_path = app_dir / "granted_patent.json"
    granted = json.loads(granted_path.read_text(encoding="utf-8")) if granted_path.exists() else {}
    d1 = next((d for d in bd.get("prior_art_documents") or [] if d.get("label") == "D1"), {}) or {}
    rejected_claim = _clean_claim((rej.get("claims") or [""])[0])
    case = FineCase(
        app=app_dir.name,
        split=meta.get("split", ""),
        title=rej.get("title") or "",
        d1_pub=normalise_pub(cited.get("publication_number") or d1.get("identifier") or ""),
        d1_cited_as=d1.get("identifier") or "",
        rejected_claim=rejected_claim,
        granted_claim=_clean_claim((granted.get("claims") or [""])[0]),
    )
    for f in bd.get("breakdown") or []:
        paragraphs: set[int] = set()
        quotes: list[str] = []
        figures: list[str] = []
        other: list[str] = []
        for ref in f.get("prior_art_references") or []:
            if (ref.get("document") or "").strip() != "D1":
                continue
            loc = ref.get("location") or {}
            kind = loc.get("reference_type")
            nums = loc.get("numbers") or []
            if kind == "paragraph":
                for n in nums:
                    paragraphs.update(parse_paragraph_numbers(n))
            elif kind == "figure":
                figures += [str(n) for n in nums]
            elif kind:
                other += [f"{kind} {n}" for n in nums]
            if loc.get("quote"):
                quotes.append(str(loc["quote"]))
        text = (f.get("feature") or "").strip()
        case.features.append(Feature(text=text, paragraphs=sorted(paragraphs), quotes=quotes,
                                     figures=figures, other_refs=other,
                                     span=_locate(text, rejected_claim)))
    return case


def iter_cases(split: str | None = "test", root: Path = FINE_DIR):
    for app_dir in sorted(p for p in root.iterdir() if p.is_dir()):
        meta = json.loads((app_dir / "metadata.json").read_text(encoding="utf-8"))
        if split is None or meta.get("split") == split:
            yield load_case(app_dir)


def gold_for_elements(case: FineCase, elements: list[Element]) -> dict[str, list[int]]:
    """Map each parsed element of the rejected claim to the D1 paragraphs of the features it overlaps."""
    out: dict[str, list[int]] = {}
    for el in elements:
        paras: set[int] = set()
        for f in case.features:
            if not f.span:
                continue
            a, b = f.span
            overlap = min(b, el.end) - max(a, el.start)
            if overlap > 0 and overlap >= 0.3 * min(b - a, el.end - el.start):
                paras.update(f.paragraphs)
        out[el.id] = sorted(paras)
    return out


def rejected_elements(case: FineCase) -> list[Element]:
    return parse_claim(case.rejected_claim, 1)


def granted_elements(case: FineCase) -> list[Element]:
    return parse_claim(case.granted_claim, 1)
