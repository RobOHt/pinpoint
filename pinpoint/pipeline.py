"""The charting pipeline: parse, retrieve, write the chart, verify citations, judge support, roll up.

Stages and their contracts:
1. parse      claim text -> elements (pinpoint.claims), deterministic
2. retrieve   element -> top k D1 paragraphs (pinpoint.retrieve), deterministic given the models
3. write      elements + candidates -> chart (pinpoint.chart), one model call, JSON contract
4. verify     chart + D1 -> quote, locator, anchor, rollup, duplicate, coverage checks, deterministic
5. judge      element + cited paragraphs only -> verdict per part (pinpoint.judge), one model call
6. roll up    an element counts as disclosed only when the writer and the judge agree
"""
from __future__ import annotations

from dataclasses import dataclass

from .chart import write_chart
from .claims import Element
from .judge import checked_read, judge, support_checks
from .llm.base import TextModel
from .retrieve import BM25, DenseEncoder, SentenceBM25, dense_rank, rrf

try:  # the deterministic verifier is its own module; the pipeline still runs without it
    from .verify import verify_chart
except ImportError:  # pragma: no cover
    verify_chart = None


class Retriever:
    """Top k candidate paragraphs per element. Modes: bm25_sent (CPU only) or hybrid3 (default)."""

    def __init__(self, mode: str = "hybrid3"):
        self.mode = mode
        self._bge = self._paecter = None
        self._doc_cache: dict[str, tuple] = {}

    def _encoders(self):
        if self._bge is None:
            self._bge = DenseEncoder("BAAI/bge-base-en-v1.5")
            self._paecter = DenseEncoder("mpi-inno-comp/paecter", query_prefix="")
        return self._bge, self._paecter

    def candidates(self, pub: str, paragraphs: list[tuple[int, str]], elements: list[Element],
                   k: int = 5) -> dict[str, list[int]]:
        bms = SentenceBM25(paragraphs)
        out: dict[str, list[int]] = {}
        if self.mode == "bm25_sent":
            for e in elements:
                out[e.id] = bms.search(e.text, k=k).paragraphs
            return out
        bge, pae = self._encoders()
        nums = [n for n, _ in paragraphs]
        if pub not in self._doc_cache:
            texts = [t for _, t in paragraphs]
            self._doc_cache[pub] = (bge.encode_passages(texts), pae.encode_passages(texts))
        pv_b, pv_p = self._doc_cache[pub]
        qb = bge.encode_queries([e.text for e in elements])
        qp = pae.encode_queries([e.text for e in elements])
        for i, e in enumerate(elements):
            fused = rrf(bms.search(e.text, k=50), dense_rank(qb[i], pv_b, nums, k=50),
                        dense_rank(qp[i], pv_p, nums, k=50), top=k)
            out[e.id] = fused.paragraphs
        return out


@dataclass
class Config:
    name: str
    writer: TextModel
    judge: TextModel
    k: int = 5
    retrieval: str = "hybrid3"
    construction: str = "broad"
    stance: str = "neutral"
    context: str = "full"


def run_claim(cfg: Config, case_id: str, version: str, claim_text: str, elements: list[Element],
              doc: dict, candidates: dict[str, list[int]]) -> dict:
    paragraphs = {p["n"]: p["text"] for p in doc["paragraphs"]}
    chart, wu, problems = write_chart(cfg.writer, case_id, version, claim_text, elements, candidates, paragraphs,
                                      doc["pub"], retrieval=cfg.retrieval, k=cfg.k,
                                      construction=cfg.construction, stance=cfg.stance,
                                      context=cfg.context)
    elements_json = [e.to_json() for e in elements]
    det = verify_chart(chart, doc, elements_json) if verify_chart else []
    text_by_id = {e.id: e.text for e in elements}
    rows = []
    for row in chart["rows"]:
        nums: list[int] = []
        for c in row["citations"]:
            if c["paragraph"] in paragraphs and c["paragraph"] not in nums:
                nums.append(c["paragraph"])
        if not nums:  # nothing citable: let the judge look at the best candidate
            nums = [n for n in candidates.get(row["element"], [])[:1] if n in paragraphs]
        rows.append({"element": row["element"], "text": text_by_id[row["element"]],
                     "paragraphs": [(n, paragraphs[n]) for n in nums[:3]]})
    verdicts, ju, jproblems = judge(cfg.judge, claim_text, rows, construction=cfg.construction)
    support = support_checks(chart, verdicts)
    final_read, final_verdicts = checked_read(chart, verdicts)
    return {
        "case": case_id, "claim": version, "config": cfg.name,
        "candidates": candidates,
        "chart": chart,
        "checks": det + support,
        "judge": verdicts,
        "final": {"read": final_read, "verdicts": final_verdicts},
        "problems": {"writer": problems, "judge": jproblems},
        "usage": {"writer": wu.to_json(), "judge": ju.to_json()},
    }
