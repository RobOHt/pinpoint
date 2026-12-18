"""The support judge alone, on labeled element and passage pairs from real examination outcomes.

Pairs per case:
- examiner: a rejected claim element with the D1 paragraphs the examiner cited for it (expected: disclosed)
- amended: in cases where exactly one element of the granted claim carries the amendment, that element
  with the two D1 paragraphs closest to it (expected: flagged, because D1 lacks it)
- near_miss: a rejected claim element with the closest D1 paragraph the examiner cited for no element
  of the claim (weak label: expected flagged, but an uncited paragraph can still disclose the element)
A row is "flagged" when the judge says suggested or not_disclosed.

Usage: python scripts/run_judge_eval.py --split test --n 100 --judge haiku --construction broad
Writes results/judge/<judge>_<construction>_<split>.json
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.align import align, amendment_elements  # noqa: E402
from pinpoint.data.fine import FINE_DIR, gold_for_elements, granted_elements, load_case, rejected_elements  # noqa: E402
from pinpoint.export import document_json  # noqa: E402
from pinpoint.judge import judge  # noqa: E402
from pinpoint.llm.claude_cli import get_model  # noqa: E402
from pinpoint.pipeline import Retriever  # noqa: E402
from pinpoint.retrieve import BM25  # noqa: E402
from pinpoint.sample import draw  # noqa: E402

MODELS = {"haiku": "claude-haiku-5-5", "sonnet": "claude-sonnet-5-5", "opus": "claude-opus-5-5"}
FLAG = {"suggested", "not_disclosed"}


def build_pairs(app: str, retriever: Retriever) -> list[dict]:
    case = load_case(FINE_DIR / app)
    doc = document_json(case)
    paras = {p["n"]: p["text"] for p in doc["paragraphs"]}
    plist = [(p["n"], p["text"]) for p in doc["paragraphs"]]
    rej = rejected_elements(case)
    gold = gold_for_elements(case, rej)
    cited_any = {n for v in gold.values() for n in v}
    groups: list[dict] = []
    # examiner pairs: up to two examiner paragraphs per element, the ones that share most terms with it
    rows = []
    near = []
    for e in rej:
        if e.label == "pre":
            continue
        g = [n for n in gold.get(e.id, []) if n in paras]
        if not g:
            continue
        bm = BM25([(n, paras[n]) for n in g])
        best = bm.search(e.text, k=2).paragraphs
        rows.append({"element": e.id, "text": e.text, "paragraphs": [(n, paras[n]) for n in sorted(best)], "kind": "examiner"})
        outside = [(n, t) for n, t in plist if n not in cited_any]
        if outside:
            nb = BM25(outside).search(e.text, k=1).paragraphs
            near.append({"element": e.id, "text": e.text, "paragraphs": [(nb[0], paras[nb[0]])], "kind": "near_miss"})
    if rows:
        groups.append({"case": app, "claim": "rejected", "claim_text": case.rejected_claim, "rows": rows})
    if near:
        groups.append({"case": app, "claim": "rejected-near", "claim_text": case.rejected_claim, "rows": near})
    gra = granted_elements(case)
    amended = amendment_elements(align(case.rejected_claim, case.granted_claim, gra, rej))
    if len(amended) == 1:
        el = next(e for e in gra if e.id == amended[0])
        cands = retriever.candidates(doc["pub"], plist, [el], k=2)[el.id]
        groups.append({"case": app, "claim": "granted", "claim_text": case.granted_claim,
                       "rows": [{"element": el.id, "text": el.text, "paragraphs": [(n, paras[n]) for n in sorted(cands)],
                                 "kind": "amended"}]})
    return groups


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="test")
    ap.add_argument("--n", type=int, default=100)
    ap.add_argument("--seed", type=int, default=11)
    ap.add_argument("--judge", default="haiku")
    ap.add_argument("--construction", default="broad")
    ap.add_argument("--retrieval", default="hybrid3")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--build-only", action="store_true", help="build and save the pairs, call no model")
    a = ap.parse_args()
    # Pairs are built once per sample and saved, so every judge model sees exactly the same pairs and only
    # one process ever needs the GPU retriever.
    pairs_path = ROOT / "results" / "judge" / f"pairs_{a.split}_{a.n}_seed{a.seed}.json"
    if pairs_path.exists():
        saved = json.loads(pairs_path.read_text(encoding="utf-8"))
        ids, groups = saved["cases"], saved["groups"]
        for g in groups:
            for r in g["rows"]:
                r["paragraphs"] = [tuple(p) for p in r["paragraphs"]]
    else:
        ids = draw(a.split, a.n, a.seed)
        retriever = Retriever(a.retrieval)
        groups = [g for app in ids for g in build_pairs(app, retriever)]
        pairs_path.parent.mkdir(parents=True, exist_ok=True)
        pairs_path.write_text(json.dumps({"cases": ids, "retrieval": a.retrieval, "groups": groups}, ensure_ascii=False),
                              encoding="utf-8")
    if a.build_only:
        print(f"saved {sum(len(g['rows']) for g in groups)} pairs in {len(groups)} groups to {pairs_path}")
        return
    model = get_model(MODELS[a.judge])
    print(f"{len(ids)} cases, {len(groups)} judge calls, {sum(len(g['rows']) for g in groups)} pairs", flush=True)
    t0 = time.time()

    def work(g):
        verdicts, usage, problems = judge(model, g["claim_text"], g["rows"], construction=a.construction)
        return g, verdicts, usage, problems

    with ThreadPoolExecutor(max_workers=a.workers) as pool:
        results = list(pool.map(work, groups))
    counts: dict[str, dict[str, int]] = {}
    rows_out = []
    costs, lat = [], []
    grounded = parts = 0
    for g, verdicts, usage, problems in results:
        costs.append(usage.cost_usd or 0)
        lat.append(usage.latency_ms)
        for r in g["rows"]:
            v = verdicts.get(r["element"], {}).get("verdict")
            c = counts.setdefault(r["kind"], {"n": 0, "flagged": 0, "not_disclosed": 0, "missing_verdict": 0})
            c["n"] += 1
            if v is None:
                c["missing_verdict"] += 1
                continue
            c["flagged"] += v in FLAG
            c["not_disclosed"] += v == "not_disclosed"
            for p in verdicts[r["element"]].get("parts", []):
                if p.get("found"):
                    parts += 1
                    grounded += bool(p.get("grounded"))
            rows_out.append({"case": g["case"], "claim": g["claim"], "element": r["element"], "kind": r["kind"],
                             "verdict": v, "missing": verdicts[r["element"]].get("missing", ""),
                             "paragraphs": [n for n, _ in r["paragraphs"]]})
    ex, am = counts.get("examiner", {}), counts.get("amended", {})
    tp, fn = am.get("flagged", 0), am.get("n", 0) - am.get("flagged", 0)
    fp, tn = ex.get("flagged", 0), ex.get("n", 0) - ex.get("flagged", 0)
    prec = tp / (tp + fp) if tp + fp else None
    rec = tp / (tp + fn) if tp + fn else None
    f1 = 2 * prec * rec / (prec + rec) if prec and rec else None
    summary = {
        "judge": MODELS[a.judge], "construction": a.construction, "split": a.split, "cases": len(ids),
        "pairs": {k: v for k, v in counts.items()},
        "flag_rate": {k: round(v["flagged"] / v["n"], 4) for k, v in counts.items() if v["n"]},
        "amended_vs_examiner": {"precision": None if prec is None else round(prec, 4),
                                "recall": None if rec is None else round(rec, 4),
                                "f1": None if f1 is None else round(f1, 4),
                                "examiner_pairs_accepted": round(tn / (tn + fp), 4) if tn + fp else None,
                                "note": "precision is inflated or deflated by the ratio of examiner to amended pairs; read with the flag rates"},
        "judge_quotes_grounded": round(grounded / parts, 4) if parts else None,
        "cost_usd": {"total": round(sum(costs), 4), "per_call_median": round(statistics.median(costs), 5) if costs else None},
        "latency_s": {"per_call_p50": round(sorted(lat)[len(lat) // 2] / 1000, 1) if lat else None},
        "minutes": round((time.time() - t0) / 60, 1),
    }
    out = ROOT / "results" / "judge"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{a.judge}_{a.construction}_{a.split}.json").write_text(
        json.dumps({"summary": summary, "rows": rows_out}, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
