"""Assemble the site's data from pipeline runs and evaluation results.

Usage: python scripts/export_site.py --run sonnet+sonnet_broad_final
Writes web/public/data/index.json, cases/<id>.json, evals.json and skill.json. The case bundles keep
the shape in DESIGN.md section 5, with additions: charts.granted_overclaim (the granted claim charted
with every amended element overclaimed, from scripts/run_overclaim.py), final.<chart> = {"read",
"verdicts", "chart_read"} after the support judge, and outcome.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.fine import FINE_DIR, load_case  # noqa: E402
from pinpoint.evals.report import build_evals  # noqa: E402
from pinpoint.export import WEB_DATA, case_bundle, write_json  # noqa: E402
from pinpoint.judge import support_checks  # noqa: E402
from pinpoint.verify import verify_chart  # noqa: E402

FEATURED = "EP22169483"


def load_runs(run_name: str, split: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    d = ROOT / "results" / "runs" / run_name / split
    for p in sorted(d.glob("*.json")):
        r = json.loads(p.read_text(encoding="utf-8"))
        out.setdefault(r["case"], {})[r["claim"]] = r
    return out


def enrich_faults() -> None:
    """Attach the cited paragraphs' text and the element text to each fault example, so the site can show
    the highlight in context without the case file."""
    from pinpoint.data.documents import load_d1
    from pinpoint.data.fine import rejected_elements

    path = WEB_DATA / "faults.json"
    if not path.exists():
        return
    d = json.loads(path.read_text(encoding="utf-8"))
    for k in d.get("kinds", []):
        ex = k.get("example")
        if not isinstance(ex, dict) or not ex.get("case"):
            continue
        doc, _ = load_d1(ex["case"])
        if doc is None:
            continue
        texts = {p.n: p.text for p in doc.paragraphs}
        nums: set[int] = set()
        for side in ("before", "after"):
            c = ex.get(side)
            if isinstance(c, dict) and isinstance(c.get("paragraph"), int):
                nums.add(c["paragraph"])
        res = ex.get("result") or {}
        for n in (res.get("details") or {}).get("found_in", []) or []:
            if isinstance(n, int):
                nums.add(n)
        ex["paragraphs"] = {str(n): texts[n] for n in sorted(nums) if n in texts}
        els = {e.id: e.text for e in rejected_elements(load_case(FINE_DIR / ex["case"]))}
        if ex.get("element") in els:
            ex["element_text"] = els[ex["element"]]
        ex["reference"] = doc.pub
    path.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--split", default="test")
    a = ap.parse_args()
    runs = load_runs(a.run, a.split)
    cases_dir = WEB_DATA / "cases"
    cases_dir.mkdir(parents=True, exist_ok=True)
    for old in cases_dir.glob("*.json"):
        old.unlink()
    index = []
    for app, versions in sorted(runs.items()):
        if "rejected" not in versions or "granted" not in versions:
            continue
        case = load_case(FINE_DIR / app)
        charts = {"rejected": versions["rejected"]["chart"], "granted": versions["granted"]["chart"]}
        checks = {"rejected": versions["rejected"]["checks"], "granted": versions["granted"]["checks"]}
        final = {k: {**versions[k]["final"], "chart_read": versions[k]["chart"]["read"]} for k in ("rejected", "granted")}
        oc = versions.get("granted-overclaim")
        if oc:
            charts["granted_overclaim"] = oc["chart"]
            checks["granted_overclaim"] = oc["checks"]
            final["granted_overclaim"] = {**oc["final"], "chart_read": oc["chart"]["read"]}
        bundle = case_bundle(case, charts, checks)
        if bundle is None:
            continue
        # deterministic checks are recomputed with the current verifier, and support results are rebuilt from
        # the judge verdicts stored with the run, so message wording stays current without new model calls
        judged = {"rejected": versions["rejected"]["judge"], "granted": versions["granted"]["judge"]}
        if oc:
            judged["granted_overclaim"] = oc["judge"]
        for key, chart in charts.items():
            els = bundle["claims"]["rejected" if key == "rejected" else "granted"]["elements"]
            bundle["checks"][key] = verify_chart(chart, bundle["document"], els) + support_checks(chart, judged[key])
        bundle["final"] = final
        amended = bundle["claims"]["granted"]["examiner"]["amended_elements"]
        flagged = [el for el, v in final["granted"]["verdicts"].items() if v != "disclosed" and not el.endswith("[pre]")]
        bundle["outcome"] = {
            "rejected_read_right": final["rejected"]["read"] == "anticipated",
            "granted_read_right": final["granted"]["read"] == "not_anticipated",
            "gap_in_amended_element": bool(set(flagged) & set(amended)),
        }
        write_json(cases_dir / f"{app}.json", bundle)
        fails = sum(1 for k in bundle["checks"] for c in bundle["checks"][k] if c["status"] == "fail")
        index.append({"id": app, "title": case.title, "reference": bundle["reference"]["pub"],
                      "elements": len(bundle["claims"]["rejected"]["elements"]), "amended": len(amended),
                      "rejected_read": final["rejected"]["read"], "granted_read": final["granted"]["read"],
                      "rejected_correct": bundle["outcome"]["rejected_read_right"],
                      "granted_correct": bundle["outcome"]["granted_read_right"],
                      "gap_found": bundle["outcome"]["gap_in_amended_element"],
                      "has_overclaim": "granted_overclaim" in charts,
                      "failures": fails, "featured": app == FEATURED})
    if index and not any(c["featured"] for c in index):
        best = next((c for c in index if c["rejected_correct"] and c["granted_correct"] and c["gap_found"]
                     and c["amended"] == 1), index[0])
        best["featured"] = True
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    write_json(WEB_DATA / "index.json", {"schema": "pinpoint.index/1", "generated": now, "run": a.run,
                                         "cases": index})
    write_json(WEB_DATA / "evals.json", build_evals(now))
    skill_md = (ROOT / "skills" / "claim-chart-check" / "SKILL.md").read_text(encoding="utf-8")
    run_md_path = ROOT / "docs" / "skill-run.md"
    write_json(WEB_DATA / "skill.json", {"schema": "pinpoint.skill/1", "skill_md": skill_md,
                                         "run": run_md_path.read_text(encoding="utf-8") if run_md_path.exists() else ""})
    enrich_faults()
    print(f"exported {len(index)} cases")


if __name__ == "__main__":
    main()
