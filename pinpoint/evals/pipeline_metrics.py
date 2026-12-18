"""Score pipeline runs against the examiner's outcomes.

Labels per case: the rejected claim 1 is anticipated by D1 (every element disclosed, at the examiner's
paragraphs); the granted claim 1 is not anticipated by D1, and the gap lies in its amended elements.
"""
from __future__ import annotations

import json
import statistics
from pathlib import Path

from ..align import align, amendment_elements
from ..data.fine import FINE_DIR, gold_for_elements, granted_elements, load_case, rejected_elements
from ..normalize_lite import contains

FLAG = {"not_disclosed", "suggested"}


def _labels(app: str) -> dict:
    case = load_case(FINE_DIR / app)
    rej = rejected_elements(case)
    gra = granted_elements(case)
    return {"gold": gold_for_elements(case, rej),
            "amended": amendment_elements(align(case.rejected_claim, case.granted_claim, gra, rej))}


def _ratio(a: int, b: int) -> float | None:
    return round(a / b, 4) if b else None


def score_dir(run_dir: Path, doc_text: dict[str, dict[int, str]] | None = None, keep: set[str] | None = None) -> dict:
    runs = []
    by_case: dict[str, dict] = {}
    for p in sorted(run_dir.glob("*.json")):
        r = json.loads(p.read_text(encoding="utf-8"))
        if r["claim"] not in ("rejected", "granted") or (keep is not None and r["case"] not in keep):
            continue
        runs.append(p)
        by_case.setdefault(r["case"], {})[r["claim"]] = r
    m = {k: 0 for k in ("rej_n", "rej_writer_ok", "rej_final_ok", "gra_n", "gra_writer_ok", "gra_final_ok",
                        "gap_n", "gap_found", "single_n", "single_amended_flagged", "single_other_n",
                        "single_other_flagged", "rej_el_n", "rej_el_flagged", "rej_el_writer_flagged",
                        "cit_n", "cit_ok", "exam_n", "exam_hit", "both_n", "both_ok", "repairs", "judge_parts",
                        "judge_parts_grounded")}
    costs, latencies = [], []
    for app, versions in by_case.items():
        lab = _labels(app)
        if "rejected" in versions:
            r = versions["rejected"]
            m["rej_n"] += 1
            m["rej_writer_ok"] += r["chart"]["read"] == "anticipated"
            m["rej_final_ok"] += r["final"]["read"] == "anticipated"
            for row in r["chart"]["rows"]:
                if row["element"].endswith("[pre]"):
                    continue
                g = lab["gold"].get(row["element"], [])
                if g:
                    m["rej_el_n"] += 1
                    m["rej_el_flagged"] += r["final"]["verdicts"].get(row["element"]) in FLAG
                    m["rej_el_writer_flagged"] += row["verdict"] in FLAG
                    m["exam_n"] += 1
                    m["exam_hit"] += any(c["paragraph"] in g for c in row["citations"])
        if "granted" in versions:
            r = versions["granted"]
            m["gra_n"] += 1
            m["gra_writer_ok"] += r["chart"]["read"] == "not_anticipated"
            m["gra_final_ok"] += r["final"]["read"] == "not_anticipated"
            flagged = {el for el, v in r["final"]["verdicts"].items() if v in FLAG and not el.endswith("[pre]")}
            amended = set(lab["amended"])
            if amended:
                m["gap_n"] += 1
                m["gap_found"] += bool(flagged & amended)
            if len(amended) == 1:
                m["single_n"] += 1
                m["single_amended_flagged"] += bool(flagged & amended)
                others = [el for el in r["final"]["verdicts"] if el not in amended and not el.endswith("[pre]")]
                m["single_other_n"] += len(others)
                m["single_other_flagged"] += sum(1 for el in others if el in flagged)
        if "rejected" in versions and "granted" in versions:
            m["both_n"] += 1
            m["both_ok"] += (versions["rejected"]["final"]["read"] == "anticipated"
                             and versions["granted"]["final"]["read"] == "not_anticipated")
        for r in versions.values():
            u = r["usage"]
            c = (u["writer"].get("cost_usd") or 0) + (u["judge"].get("cost_usd") or 0)
            costs.append(c)
            latencies.append((u["writer"].get("latency_ms") or 0) + (u["judge"].get("latency_ms") or 0))
            m["repairs"] += len(r["problems"]["writer"]) + len(r["problems"]["judge"])
            for el, j in r["judge"].items():
                for part in j.get("parts", []):
                    if part.get("found"):
                        m["judge_parts"] += 1
                        m["judge_parts_grounded"] += bool(part.get("grounded"))
            # citation validity: every writer quote found in its cited paragraph
            checks = [c for c in r.get("checks", []) if c["check"] in ("quote", "locator")]
            if checks:
                for row in r["chart"]["rows"]:
                    for ci, _c in enumerate(row["citations"]):
                        m["cit_n"] += 1
                        fails = [c for c in checks if c["element"] == row["element"] and c.get("citation") == ci
                                 and c["status"] == "fail"]
                        m["cit_ok"] += not fails
            elif doc_text is not None:
                paras = doc_text.get(r["chart"]["reference"], {})
                for row in r["chart"]["rows"]:
                    for c in row["citations"]:
                        m["cit_n"] += 1
                        m["cit_ok"] += contains(paras.get(c["paragraph"], ""), c["quote"])
    # The checker's own confusion matrix on charts that claim "disclosed":
    # should flag  = an amended element of a granted claim with exactly one amended element, charted disclosed;
    # should pass  = a rejected claim element charted disclosed with a citation to a paragraph the examiner cited.
    ck = {"pos": 0, "pos_flag": 0, "neg": 0, "neg_flag": 0, "overclaim_n": 0, "overclaim": 0}
    for app, versions in by_case.items():
        lab = _labels(app)
        amended = set(lab["amended"])
        if "granted" in versions and len(amended) == 1:
            r = versions["granted"]
            for row in r["chart"]["rows"]:
                if row["element"] in amended:
                    ck["overclaim_n"] += 1
                    if row["verdict"] == "disclosed":
                        ck["overclaim"] += 1
                        ck["pos"] += 1
                        ck["pos_flag"] += r["judge"].get(row["element"], {}).get("verdict") in FLAG
        if "rejected" in versions:
            r = versions["rejected"]
            for row in r["chart"]["rows"]:
                g = lab["gold"].get(row["element"], [])
                if row["element"].endswith("[pre]") or row["verdict"] != "disclosed":
                    continue
                if any(c["paragraph"] in g for c in row["citations"]):
                    ck["neg"] += 1
                    ck["neg_flag"] += r["judge"].get(row["element"], {}).get("verdict") in FLAG
    tp, fp = ck["pos_flag"], ck["neg_flag"]
    checker = {
        "writer_marked_amended_element_disclosed": _ratio(ck["overclaim"], ck["overclaim_n"]),
        "overclaims_caught": _ratio(tp, ck["pos"]), "overclaims": ck["pos"],
        "examiner_backed_rows_flagged": _ratio(fp, ck["neg"]), "examiner_backed_rows": ck["neg"],
        "precision": _ratio(tp, tp + fp),
    }
    lat_sorted = sorted(latencies)
    return {
        "checker": checker,
        "cases": len(by_case), "claims": len(runs),
        "rejected_read_right": {"writer": _ratio(m["rej_writer_ok"], m["rej_n"]), "checked": _ratio(m["rej_final_ok"], m["rej_n"])},
        "granted_read_right": {"writer": _ratio(m["gra_writer_ok"], m["gra_n"]), "checked": _ratio(m["gra_final_ok"], m["gra_n"])},
        "both_right": _ratio(m["both_ok"], m["both_n"]),
        "balanced_accuracy": (round((m["rej_final_ok"] / m["rej_n"] + m["gra_final_ok"] / m["gra_n"]) / 2, 4)
                              if m["rej_n"] and m["gra_n"] else None),
        "gap_found_in_amended_element": _ratio(m["gap_found"], m["gap_n"]),
        "single_amendment": {"cases": m["single_n"], "amended_flagged": _ratio(m["single_amended_flagged"], m["single_n"]),
                             "unchanged_flagged": _ratio(m["single_other_flagged"], m["single_other_n"])},
        "rejected_elements_flagged": {"writer": _ratio(m["rej_el_writer_flagged"], m["rej_el_n"]),
                                      "checked": _ratio(m["rej_el_flagged"], m["rej_el_n"]), "n": m["rej_el_n"]},
        "cites_examiner_paragraph": _ratio(m["exam_hit"], m["exam_n"]),
        "citations_verified": _ratio(m["cit_ok"], m["cit_n"]), "citations": m["cit_n"],
        "judge_quotes_grounded": _ratio(m["judge_parts_grounded"], m["judge_parts"]),
        "contract_repairs": m["repairs"],
        "cost_per_claim_usd": {"median": round(statistics.median(costs), 4) if costs else None,
                               "mean": round(statistics.mean(costs), 4) if costs else None},
        "latency_per_claim_s": {"p50": round(lat_sorted[len(lat_sorted) // 2] / 1000, 1) if lat_sorted else None,
                                "p90": round(lat_sorted[int(0.9 * (len(lat_sorted) - 1))] / 1000, 1) if lat_sorted else None},
    }
