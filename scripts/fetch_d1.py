"""Fetch the numbered paragraphs of every cited D1 document in a FiNE-Patents split from Google Patents.

Usage: python scripts/fetch_d1.py [--split test] [--limit N]
Pages are cached under data/cache/gp, so the script can be stopped and resumed at any point.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.sources.google_patents import load_publication, normalise_pub  # noqa: E402

FINE = ROOT / "data" / "cache" / "fine-packaged"
CACHE = ROOT / "data" / "cache" / "gp"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="test")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    apps = sorted(p.name for p in FINE.iterdir() if p.is_dir())
    todo = []
    for app in apps:
        meta = json.loads((FINE / app / "metadata.json").read_text(encoding="utf-8"))
        if meta.get("split") != a.split:
            continue
        cited = json.loads((FINE / app / "cited_patent.json").read_text(encoding="utf-8"))
        todo.append((app, normalise_pub(cited["publication_number"])))
    if a.limit:
        todo = todo[: a.limit]
    ok = missing = failed = 0
    started = time.time()
    for i, (app, pub) in enumerate(todo, 1):
        try:
            pubn = load_publication(pub, CACHE)
        except Exception as exc:  # keep going, the next run retries it
            failed += 1
            print(f"FAIL {app} {pub}: {exc}", flush=True)
            continue
        if pubn is None:
            missing += 1
            print(f"MISSING {app} {pub}", flush=True)
        else:
            ok += 1
        if i % 50 == 0:
            rate = i / max(1e-9, time.time() - started)
            print(f"{i}/{len(todo)} ok={ok} missing={missing} failed={failed} ({rate:.2f}/s)", flush=True)
    print(f"done ok={ok} missing={missing} failed={failed} of {len(todo)}", flush=True)


if __name__ == "__main__":
    main()
