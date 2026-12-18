"""Regression gate: fail (exit 1) when any tracked metric falls past its threshold in results/gate.json.

Run after the experiments and before publishing: python scripts/gate.py
The deploy script runs it first, so a change that loses recall, breaks a deterministic check or lets a
false alarm through on clean charts never reaches the site.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.evals.report import flat_metrics  # noqa: E402


def main() -> int:
    rules = json.loads((ROOT / "results" / "gate.json").read_text(encoding="utf-8"))["rules"]
    metrics = flat_metrics()
    failed = 0
    for r in rules:
        v = metrics.get(r["metric"])
        ok = v is not None and (v >= r["threshold"] if r["op"] == ">=" else v <= r["threshold"])
        failed += not ok
        shown = "missing" if v is None else f"{v:.4f}"
        print(f"{'PASS' if ok else 'FAIL'}  {r['metric']} {r['op']} {r['threshold']}  (now {shown})  {r.get('why', '')}")
    print(f"\n{len(rules) - failed} of {len(rules)} rules pass")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
