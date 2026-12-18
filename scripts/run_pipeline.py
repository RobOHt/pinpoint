"""Run the charting pipeline on a fixed sample of FiNE cases, both claim versions, for one configuration.

Usage:
  python scripts/run_pipeline.py --split val --n 12 --config sonnet+haiku/broad --retrieval bm25_sent
  python scripts/run_pipeline.py --split test --n 100 --config sonnet+sonnet/broad

A configuration is "<writer>+<judge>/<construction>" where writer and judge are haiku, sonnet or opus.
Results go to results/runs/<config>/<split>/<case>_<version>.json; model calls are cached, so a rerun
only pays for what changed.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.fine import FINE_DIR, granted_elements, load_case, rejected_elements  # noqa: E402
from pinpoint.export import document_json  # noqa: E402
from pinpoint.llm.claude_cli import get_model  # noqa: E402
from pinpoint.pipeline import Config, Retriever, run_claim  # noqa: E402
from pinpoint.sample import draw  # noqa: E402

MODELS = {"haiku": "claude-haiku-5-5", "sonnet": "claude-sonnet-5-5", "opus": "claude-opus-5-5"}


def parse_config(name: str, retrieval: str, k: int) -> Config:
    """'<writer>+<judge>/<construction>[/<stance>]', for example 'sonnet+haiku/broad/advocate'."""
    parts = name.split("/")
    pair, construction = parts[0], parts[1]
    stance = parts[2] if len(parts) > 2 else "neutral"
    w, j = pair.split("+")
    return Config(name=name, writer=get_model(MODELS[w]), judge=get_model(MODELS[j]), k=k,
                  retrieval=retrieval, construction=construction, stance=stance)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="val")
    ap.add_argument("--n", type=int, default=12)
    ap.add_argument("--seed", type=int, default=11)
    ap.add_argument("--config", action="append", required=True)
    ap.add_argument("--retrieval", default="hybrid3")
    ap.add_argument("--k", type=int, default=5)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--cases", default="", help="comma separated case ids instead of a sample")
    ap.add_argument("--tag", default="", help="suffix for the run directory, for prompt or retrieval variants")
    ap.add_argument("--context", default="full", choices=["full", "retrieved"])
    a = ap.parse_args()

    ids = a.cases.split(",") if a.cases else draw(a.split, a.n, a.seed)
    print(f"{len(ids)} cases: {', '.join(ids)}", flush=True)
    retriever = Retriever(a.retrieval)
    jobs = []
    started = time.time()
    for app in ids:
        case = load_case(FINE_DIR / app)
        doc = document_json(case)
        paras = [(p["n"], p["text"]) for p in doc["paragraphs"]]
        for version, els, text in (("rejected", rejected_elements(case), case.rejected_claim),
                                   ("granted", granted_elements(case), case.granted_claim)):
            cands = retriever.candidates(doc["pub"], paras, els, k=a.k)
            jobs.append((app, version, text, els, doc, cands))
    print(f"retrieval done for {len(jobs)} claims in {time.time() - started:.0f}s", flush=True)

    for cname in a.config:
        cfg = parse_config(cname, a.retrieval, a.k)
        cfg.context = a.context
        out_dir = ROOT / "results" / "runs" / (cname.replace("/", "_") + (f"_{a.tag}" if a.tag else "")) / a.split
        out_dir.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        done = 0

        def work(job):
            app, version, text, els, doc, cands = job
            res = run_claim(cfg, app, version, text, els, doc, cands)
            (out_dir / f"{app}_{version}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1),
                                                           encoding="utf-8")
            return app, version, res["final"]["read"]

        with ThreadPoolExecutor(max_workers=a.workers) as pool:
            futs = [pool.submit(work, j) for j in jobs]
            for f in as_completed(futs):
                try:
                    app, version, read = f.result()
                except Exception as exc:  # keep the batch going; the scorer reports missing runs
                    print(f"  FAILED: {exc}", flush=True)
                    continue
                done += 1
                if done % 10 == 0 or done == len(jobs):
                    print(f"  {cname}: {done}/{len(jobs)} claims, {(time.time() - t0) / 60:.1f} min", flush=True)
    print("done", flush=True)


if __name__ == "__main__":
    main()
