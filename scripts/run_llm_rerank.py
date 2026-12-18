"""Rerank the hybrid top 20 with a model, on a subset of the retrieval sample, and compare recall at 5.

Reads results/retrieval_rankings.jsonl.gz (written by run_retrieval_eval.py), takes the elements of the
first N cases, asks the model for the five paragraphs most likely to disclose the element, best first,
and writes results/llm_rerank.json.

Usage: python scripts/run_llm_rerank.py --cases 60 --model haiku
"""
from __future__ import annotations

import argparse
import gzip
import json
import statistics
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.documents import load_d1  # noqa: E402
from pinpoint.data.fine import FINE_DIR, load_case, rejected_elements  # noqa: E402
from pinpoint.llm.base import extract_json  # noqa: E402
from pinpoint.llm.claude_cli import get_model  # noqa: E402

MODELS = {"haiku": "claude-haiku-5-5", "sonnet": "claude-sonnet-5-5", "opus": "claude-opus-5-5"}
SYSTEM = ("You rank passages of a patent document by how directly they disclose one claim element. Read the "
          "element, then the numbered paragraphs, and return the five paragraph numbers that most directly "
          "disclose the element, best first. Reply with JSON only: {\"paragraphs\": [n1, n2, n3, n4, n5]}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cases", type=int, default=60)
    ap.add_argument("--model", default="haiku")
    ap.add_argument("--method", default="hybrid3")
    ap.add_argument("--workers", type=int, default=6)
    a = ap.parse_args()
    rows = []
    with gzip.open(ROOT / "results" / "retrieval_rankings.jsonl.gz", "rt", encoding="utf-8") as f:
        for line in f:
            rows.append(json.loads(line))
    cases = []
    for r in rows:
        if r["case"] not in cases:
            cases.append(r["case"])
    keep = set(cases[: a.cases])
    rows = [r for r in rows if r["case"] in keep]
    docs, texts = {}, {}
    for app in keep:
        doc, _ = load_d1(app)
        docs[app] = {p.n: p.text for p in doc.paragraphs}
        texts[app] = {e.id: e.text for e in rejected_elements(load_case(FINE_DIR / app))}
    model = get_model(MODELS[a.model])

    def work(r):
        paras = docs[r["case"]]
        cands = [n for n in r[a.method][:20] if n in paras]
        body = "\n\n".join(f"[{n:04d}] {paras[n][:900]}" for n in cands)
        prompt = f"Claim element:\n{texts[r['case']][r['element']]}\n\nParagraphs:\n{body}"
        reply, usage = model.complete(SYSTEM, prompt)
        try:
            ranked = [int(x) for x in extract_json(reply).get("paragraphs", []) if int(x) in cands]
        except (ValueError, TypeError):
            ranked = []
        ranked += [n for n in cands if n not in ranked]
        return r, ranked, usage

    with ThreadPoolExecutor(max_workers=a.workers) as pool:
        results = list(pool.map(work, rows))
    hit_llm = hit_base = 0
    costs = []
    for r, ranked, usage in results:
        g = set(r["gold"])
        hit_llm += any(n in g for n in ranked[:5])
        hit_base += any(n in g for n in r[a.method][:5])
        costs.append(usage.cost_usd or 0)
    n = len(results)
    out = {"model": MODELS[a.model], "base_method": a.method, "cases": len(keep), "elements": n,
           "recall@5": round(hit_llm / max(1, n), 4), "baseline_recall@5": round(hit_base / max(1, n), 4),
           "cost_per_element": round(statistics.mean(costs), 5) if costs else None}
    (ROOT / "results" / "llm_rerank.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
