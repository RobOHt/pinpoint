"""Write a few real case bundles with PLACEHOLDER charts, checks and evals, so the site can be built
before the pipeline runs. Every placeholder object carries "placeholder": true. Replaced later by
scripts/export_site.py."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint import examiner_chart  # noqa: E402
from pinpoint.data.fine import FINE_DIR, gold_for_elements, granted_elements, load_case, rejected_elements  # noqa: E402
from pinpoint.export import WEB_DATA, case_bundle, claim_parts, document_json, write_json  # noqa: E402
from pinpoint.text import content_terms, overlap_score  # noqa: E402
from pinpoint.examiner_chart import best_sentence  # noqa: E402

CASES = ["EP14002581", "EP17802002", "EP21750900"]


def placeholder_granted_chart(case, parts, rejected_chart, doc) -> dict:
    paras = {p["n"]: p["text"] for p in doc["paragraphs"]}
    amended = set(parts["granted"]["examiner"]["amended_elements"])
    rej_rows = {r["element"]: r for r in rejected_chart["rows"]}
    rows = []
    for el in parts["granted"]["elements"]:
        if el["id"] not in amended and el["id"] in rej_rows:
            row = dict(rej_rows[el["id"]])
            row["element"] = el["id"]
            rows.append(row)
            continue
        terms = content_terms(el["text"])
        n = max(paras, key=lambda k: overlap_score(terms, paras[k]))
        a, b, _ = best_sentence(el["text"], paras[n])
        rows.append({"element": el["id"], "verdict": "not_disclosed",
                     "citations": [{"paragraph": n, "quote": paras[n][a:b], "start": a, "end": b}],
                     "analysis": "PLACEHOLDER: nearest passage by term overlap; the judge has not run yet.",
                     "missing": "PLACEHOLDER: the amended feature."})
    return {"schema": "pinpoint.chart/1", "case": case.app, "claim": "granted", "reference": case.d1_pub,
            "generator": {"name": "placeholder"}, "placeholder": True, "read": "not_anticipated",
            "summary": "PLACEHOLDER: the amended element is not found in D1.", "rows": rows}


def main() -> None:
    index = []
    for app in CASES:
        case = load_case(FINE_DIR / app)
        doc = document_json(case)
        parts = claim_parts(case)
        rej = rejected_elements(case)
        gold = gold_for_elements(case, rej)
        paras = {p["n"]: p["text"] for p in doc["paragraphs"]}
        rchart = examiner_chart.build(case.app, "rejected", case.d1_pub, rej, gold, paras)
        gchart = placeholder_granted_chart(case, parts, rchart, doc)
        checks = {
            "rejected": [{"id": "Q-1", "check": "quote", "element": rchart["rows"][0]["element"], "citation": 0,
                          "status": "pass", "certainty": None, "issue": "", "evidence": rchart["rows"][0]["citations"][0]["quote"][:60],
                          "fix": "", "details": {"match": "exact"}, "placeholder": True}],
            "granted": [{"id": "S-1", "check": "support", "element": parts["granted"]["examiner"]["amended_elements"][0],
                         "citation": 0, "status": "fail", "certainty": "Probable",
                         "issue": "PLACEHOLDER: the cited passage does not disclose the amended feature.",
                         "evidence": gchart["rows"][-1]["citations"][0]["quote"][:60],
                         "fix": "PLACEHOLDER: mark the element not disclosed.", "details": {}, "placeholder": True}],
        }
        bundle = case_bundle(case, {"rejected": rchart, "granted": gchart}, checks)
        write_json(WEB_DATA / "cases" / f"{app}.json", bundle)
        index.append({"id": app, "title": case.title, "reference": case.d1_pub, "elements": len(rej),
                      "amended": len(parts["granted"]["examiner"]["amended_elements"]),
                      "rejected_read": "anticipated", "granted_read": "not_anticipated",
                      "rejected_correct": True, "granted_correct": True, "failures": 0,
                      "featured": app == CASES[0]})
    write_json(WEB_DATA / "index.json", {"schema": "pinpoint.index/1", "generated": "placeholder", "placeholder": True,
                                         "cases": index})
    print("wrote", len(index), "cases to", WEB_DATA)


if __name__ == "__main__":
    main()
