"""Paragraph retrieval inside D1: is a paragraph the examiner cited among the top k?

For every non preamble element of the rejected claim 1 in a fixed random sample of FiNE test cases,
rank all paragraphs of D1 with each method and measure recall at k (at least one examiner paragraph in
the top k) and MRR, with bootstrap 95% intervals over cases. Writes results/retrieval.json and
results/retrieval_rankings.jsonl.gz (top 20 per element and method).

Methods: bm25 (paragraphs), bm25_sent (best sentence), dense_bge (bge-base-en-v1.5), dense_paecter
(PaECTER, trained on patent citations), hybrid (RRF of bm25 and dense_bge), hybrid_sent (RRF of
bm25_sent and dense_bge), hybrid3 (RRF of bm25_sent, dense_bge and dense_paecter), ce_rerank (the
hybrid top 20 reranked by bge-reranker-base).

Usage: python scripts/run_retrieval_eval.py [--cases 500] [--seed 7]
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.documents import load_d1  # noqa: E402
from pinpoint.data.fine import gold_for_elements, iter_cases, rejected_elements  # noqa: E402
from pinpoint.retrieve import (BM25, DenseEncoder, Ranked, Reranker, SentenceBM25, dense_rank,  # noqa: E402
                               rrf)

KS = (1, 3, 5, 10, 20)
METHODS = ["bm25", "bm25_sent", "dense_bge", "dense_paecter", "hybrid", "hybrid_sent", "hybrid3"]


def random_hit_at_k(n: int, g: int, k: int) -> float:
    if g <= 0 or n <= 0:
        return 0.0
    k = min(k, n)
    if n - g < k:
        return 1.0
    return 1.0 - math.comb(n - g, k) / math.comb(n, k)


def sample_cases(n: int, seed: int) -> list:
    pool = []
    for case in iter_cases("test"):
        els = rejected_elements(case)
        gold = gold_for_elements(case, els)
        if any(gold.get(e.id) for e in els if e.label != "pre"):
            pool.append(case)
    rng = random.Random(seed)
    rng.shuffle(pool)
    return pool[:n]


def bootstrap(per_case: list[tuple[int, int]], iters: int = 1000, seed: int = 1) -> tuple[float, float]:
    """95% interval of hits / elements, resampling cases."""
    rng = random.Random(seed)
    vals = []
    for _ in range(iters):
        s = [per_case[rng.randrange(len(per_case))] for _ in per_case]
        h = sum(x for x, _ in s)
        t = sum(y for _, y in s)
        vals.append(h / max(1, t))
    vals.sort()
    return round(vals[int(0.025 * iters)], 4), round(vals[int(0.975 * iters)], 4)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cases", type=int, default=500)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--out", default=str(ROOT / "results"))
    ap.add_argument("--rerank", action="store_true", help="also rerank the hybrid top 20 with bge-reranker-base")
    a = ap.parse_args()
    if a.rerank:
        METHODS.append("ce_rerank")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    cases = sample_cases(a.cases, a.seed)
    print(f"{len(cases)} cases sampled", flush=True)

    bge = DenseEncoder("BAAI/bge-base-en-v1.5", max_seq_length=256)
    paecter = DenseEncoder("mpi-inno-comp/paecter", query_prefix="", max_seq_length=256)
    ce = Reranker("BAAI/bge-reranker-base") if a.rerank else None

    hits = {m: {k: 0 for k in KS} for m in METHODS}
    rr = {m: 0.0 for m in METHODS}
    per_case5 = {m: [] for m in METHODS}
    rand = {k: 0.0 for k in KS}
    n_el = 0
    gold_sizes, doc_sizes, used_cases = [], [], []
    started = time.time()
    with gzip.open(out / "retrieval_rankings.jsonl.gz", "wt", encoding="utf-8") as rank_file:
        for ci, case in enumerate(cases, 1):
            doc, source = load_d1(case.app)
            if doc is None or not doc.paragraphs:
                continue
            els_all = rejected_elements(case)
            gold = gold_for_elements(case, els_all)
            nums = [p.n for p in doc.paragraphs]
            valid = set(nums)
            queries = [(e, [g for g in gold.get(e.id, []) if g in valid]) for e in els_all if e.label != "pre"]
            queries = [(e, g) for e, g in queries if g]
            if not queries:
                continue
            used_cases.append(case.app)
            paras = [(p.n, p.text) for p in doc.paragraphs]
            texts = dict(paras)
            bm, bms = BM25(paras), SentenceBM25(paras)
            pv_b = bge.encode_passages([t for _, t in paras], batch_size=16)
            pv_p = paecter.encode_passages([t for _, t in paras], batch_size=16)
            qv_b = bge.encode_queries([e.text for e, _ in queries])
            qv_p = paecter.encode_queries([e.text for e, _ in queries])
            case_hits = {m: 0 for m in METHODS}
            for qi, (e, g) in enumerate(queries):
                gset = set(g)
                r: dict[str, Ranked] = {
                    "bm25": bm.search(e.text, k=50),
                    "bm25_sent": bms.search(e.text, k=50),
                    "dense_bge": dense_rank(qv_b[qi], pv_b, nums, k=50),
                    "dense_paecter": dense_rank(qv_p[qi], pv_p, nums, k=50),
                }
                r["hybrid"] = rrf(r["bm25"], r["dense_bge"], top=50)
                r["hybrid_sent"] = rrf(r["bm25_sent"], r["dense_bge"], top=50)
                r["hybrid3"] = rrf(r["bm25_sent"], r["dense_bge"], r["dense_paecter"], top=50)
                if ce is not None:
                    top20 = Ranked(r["hybrid"].paragraphs[:20], r["hybrid"].scores[:20])
                    r["ce_rerank"] = ce.rerank(e.text, top20, texts)
                for m in METHODS:
                    lst = r[m].paragraphs
                    first = next((i for i, p in enumerate(lst) if p in gset), None)
                    for k in KS:
                        if first is not None and first < k:
                            hits[m][k] += 1
                    if first is not None:
                        rr[m] += 1.0 / (first + 1)
                        if first < 5:
                            case_hits[m] += 1
                for k in KS:
                    rand[k] += random_hit_at_k(len(nums), len(gset), k)
                n_el += 1
                gold_sizes.append(len(gset))
                doc_sizes.append(len(nums))
                rank_file.write(json.dumps({"case": case.app, "element": e.id, "gold": g, "source": source,
                                            **{m: r[m].paragraphs[:20] for m in METHODS}}) + "\n")
            for m in METHODS:
                per_case5[m].append((case_hits[m], len(queries)))
            if ci % 10 == 0:
                print(f"{ci}/{len(cases)} cases, {n_el} elements, {(time.time() - started) / 60:.1f} min, "
                      f"hybrid3@5 {hits['hybrid3'][5] / max(1, n_el):.3f}", flush=True)

    def pct(x: float) -> float:
        return round(x / max(1, n_el), 4)

    result = {
        "dataset": "FiNE-Patents test split, rejected claim 1, non preamble elements with examiner paragraphs",
        "sample": {"cases": len(used_cases), "seed": a.seed, "elements": n_el},
        "models": {"dense_bge": "BAAI/bge-base-en-v1.5", "dense_paecter": "mpi-inno-comp/paecter",
                   **({"ce_rerank": "BAAI/bge-reranker-base"} if ce is not None else {})},
        "max_seq_length": 256,
        "median_gold_paragraphs": sorted(gold_sizes)[len(gold_sizes) // 2] if gold_sizes else 0,
        "median_document_paragraphs": sorted(doc_sizes)[len(doc_sizes) // 2] if doc_sizes else 0,
        "methods": {m: {**{f"recall@{k}": pct(hits[m][k]) for k in KS}, "mrr": pct(rr[m]),
                        "recall@5_ci95": bootstrap(per_case5[m])} for m in METHODS},
        "random": {f"recall@{k}": pct(rand[k]) for k in KS},
        "minutes": round((time.time() - started) / 60, 1),
        "cases": used_cases,
    }
    (out / "retrieval.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in result.items() if k != "cases"}, indent=1))


if __name__ == "__main__":
    main()
