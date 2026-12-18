"""Overclaimed charts: the amended elements marked disclosed with the closest real passage of D1.

Starts from the pipeline's own chart of each granted claim. Every element that carries the amendment
(which D1 lacks, since the examiner granted the claim over D1) is rewritten as "disclosed", citing the
D1 paragraph closest to it with a verbatim sentence, and the claim read becomes "anticipated". This is
a citation that is real, verbatim and correctly located, so every deterministic check passes it; only
the support judge can catch it. The judge then checks the whole chart, as it would any chart.

Usage: python scripts/run_overclaim.py --run sonnet+sonnet_broad_final --judge sonnet
Writes results/runs/<run>/test/<case>_granted-overclaim.json and results/overclaim.json
"""
from __future__ import annotations

import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.align import align, amendment_elements  # noqa: E402
from pinpoint.data.fine import FINE_DIR, granted_elements, load_case, rejected_elements  # noqa: E402
from pinpoint.examiner_chart import best_sentence  # noqa: E402
from pinpoint.export import document_json  # noqa: E402
from pinpoint.judge import checked_read, judge, support_checks  # noqa: E402
from pinpoint.llm.claude_cli import get_model  # noqa: E402
from pinpoint.verify import verify_chart  # noqa: E402

MODELS = {"haiku": "claude-haiku-5-5", "sonnet": "claude-sonnet-5-5", "opus": "claude-opus-5-5"}


def overclaim(chart: dict, amended: list[str], candidates: dict[str, list[int]], paras: dict[int, str],
              texts: dict[str, str]) -> dict:
    c = json.loads(json.dumps(chart))
    for row in c["rows"]:
        if row["element"] not in amended:
            # a challenger's chart calls everything disclosed; the other rows keep their own citations
            if row["verdict"] != "disclosed" and row["citations"]:
                row.update({"verdict": "disclosed", "missing": ""})
            continue
        cands = [n for n in candidates.get(row["element"], []) if n in paras] or sorted(paras)[:1]
        n = cands[0]
        a, b, _ = best_sentence(texts[row["element"]], paras[n])
        row.update({"verdict": "disclosed", "missing": "",
                    "citations": [{"paragraph": n, "quote": paras[n][a:b], "start": a, "end": b}],
                    "analysis": "The closest passage in D1, cited as a disclosure of the amended feature."})
    c["read"] = "anticipated"
    c["summary"] = "Every element is charted as disclosed in D1."
    c["generator"] = {**c.get("generator", {}), "name": "overclaim", "overclaimed": amended}
    return c


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--split", default="test")
    ap.add_argument("--judge", default="sonnet")
    ap.add_argument("--construction", default="broad")
    ap.add_argument("--workers", type=int, default=6)
    a = ap.parse_args()
    run_dir = ROOT / "results" / "runs" / a.run / a.split
    model = get_model(MODELS[a.judge])
    jobs = []
    for p in sorted(run_dir.glob("*_granted.json")):
        r = json.loads(p.read_text(encoding="utf-8"))
        case = load_case(FINE_DIR / r["case"])
        gra = granted_elements(case)
        amended = amendment_elements(align(case.rejected_claim, case.granted_claim, gra, rejected_elements(case)))
        if not amended:
            continue
        doc = document_json(case)
        paras = {x["n"]: x["text"] for x in doc["paragraphs"]}
        texts = {e.id: e.text for e in gra}
        chart = overclaim(r["chart"], amended, r["candidates"], paras, texts)
        jobs.append((r["case"], case, gra, doc, paras, texts, chart, amended))

    def work(job):
        app, case, gra, doc, paras, texts, chart, amended = job
        rows = []
        for row in chart["rows"]:
            nums = [c["paragraph"] for c in row["citations"] if c["paragraph"] in paras][:3]
            rows.append({"element": row["element"], "text": texts[row["element"]], "paragraphs": [(n, paras[n]) for n in nums]})
        verdicts, usage, problems = judge(model, case.granted_claim, rows, construction=a.construction)
        det = verify_chart(chart, doc, [e.to_json() for e in gra])
        read, final = checked_read(chart, verdicts)
        claim_name = "granted-overclaim" if (a.judge == "sonnet" and a.construction == "broad") else             f"granted-overclaim-{a.judge}-{a.construction}"
        res = {"case": app, "claim": claim_name, "config": f"overclaim/{a.judge}/{a.construction}",
               "chart": chart, "checks": det + support_checks(chart, verdicts), "judge": verdicts,
               "final": {"read": read, "verdicts": final}, "amended": amended,
               "problems": {"writer": [], "judge": problems}, "usage": {"judge": usage.to_json()}}
        # the Sonnet broad judge's file is the one the site shows; other judges get their own suffix
        suffix = "" if (a.judge == "sonnet" and a.construction == "broad") else f"-{a.judge}-{a.construction}"
        (run_dir / f"{app}_granted-overclaim{suffix}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1),
                                                                       encoding="utf-8")
        return res

    with ThreadPoolExecutor(max_workers=a.workers) as pool:
        results = list(pool.map(work, jobs))
    flagged_rows = rows_n = claims_caught = single_n = single_caught = det_fail = 0
    for res in results:
        am = res["amended"]
        flags = [el for el in am if res["final"]["verdicts"].get(el) != "disclosed"]
        rows_n += len(am)
        flagged_rows += len(flags)
        claims_caught += res["final"]["read"] == "not_anticipated"
        det_fail += any(c["status"] == "fail" and c["check"] != "support" for c in res["checks"])
        if len(am) == 1:
            single_n += 1
            single_caught += bool(flags)
    out = {"run": a.run, "judge": MODELS[a.judge], "construction": a.construction, "charts": len(results),
           "overclaimed_rows": rows_n, "rows_flagged": round(flagged_rows / max(1, rows_n), 4),
           "charts_read_flipped_to_not_anticipated": round(claims_caught / max(1, len(results)), 4),
           "single_amendment_charts": single_n, "single_amendment_caught": round(single_caught / max(1, single_n), 4),
           "charts_failing_a_deterministic_check": det_fail}
    (ROOT / "results" / f"overclaim_{a.judge}_{a.construction}.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
