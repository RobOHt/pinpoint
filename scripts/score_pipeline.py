"""Score every pipeline run directory: python scripts/score_pipeline.py [--split val]"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.evals.pipeline_metrics import score_dir  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="val")
    ap.add_argument("--only", default="")
    ap.add_argument("--sample", default="", help="JSON list of case ids to score (others in the directory are ignored)")
    a = ap.parse_args()
    keep = set(json.loads(Path(a.sample).read_text(encoding="utf-8"))) if a.sample else None
    out = {}
    for cfg_dir in sorted((ROOT / "results" / "runs").glob("*")):
        d = cfg_dir / a.split
        if not d.exists() or (a.only and a.only not in cfg_dir.name):
            continue
        out[cfg_dir.name] = score_dir(d, keep=keep)
    print(json.dumps(out, indent=1))
    (ROOT / "results" / f"pipeline_{a.split}.json").write_text(json.dumps(out, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
