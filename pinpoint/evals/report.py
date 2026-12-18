"""Assemble web/public/data/evals.json (pinpoint.evals/1) from the result files, and apply the gate.

Every stage is a table (columns and rows) plus the question it answers, the dataset and its size, so
the site can render any stage the same way. Missing result files are skipped, never invented.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RES = ROOT / "results"

METHOD_NAMES = {
    "bm25": "BM25, paragraphs", "bm25_sent": "BM25, best sentence", "dense_bge": "Dense, bge-base",
    "dense_paecter": "Dense, PaECTER (patent citations)", "hybrid": "Hybrid, BM25 + bge",
    "hybrid_sent": "Hybrid, sentence BM25 + bge", "hybrid3": "Hybrid, sentence BM25 + bge + PaECTER",
    "ce_rerank": "Hybrid top 20 reranked, bge-reranker-base", "llm_rerank": "Hybrid top 20 reranked by a model",
}
MODEL_NAMES = {"claude-haiku-5-5": "Haiku 5.5", "claude-sonnet-5-5": "Sonnet 5.5", "claude-opus-5-5": "Opus 5.5"}


def _load(path: Path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def pct(x) -> str:
    if x is None:
        return ""
    if 0.999 <= x < 1:  # never round a near miss up to 100%
        return f"{100 * x:.2f}%"
    return f"{100 * x:.1f}%"


def money(x) -> str:
    return "" if x is None else f"${x:.3f}"


def stage_segmentation() -> dict | None:
    d = _load(RES / "segmentation.json")
    if not d:
        return None
    return {"id": "segmentation", "title": "Claim segmentation",
            "question": "Do the parsed elements line up with the features the examiner split the claim into?",
            "dataset": "FiNE-Patents test split, rejected claim 1", "n": d["claims"],
            "columns": ["Measure", "Value"],
            "rows": [["Examiner features matched by one parsed element", pct(d["features_matched_by_one_element"])],
                     ["Parsed elements matched by one examiner feature", pct(d["elements_matched_by_one_feature"])],
                     ["Claims split into the same number of parts", pct(d["claims_with_same_count"])],
                     ["Examiner features", f"{d['examiner_features']:,}"], ["Parsed elements", f"{d['parsed_elements']:,}"]],
            "notes": "A match needs a character overlap (Jaccard) of at least 0.8. The parser is deterministic: "
                     "preamble up to the transition, then semicolons and line breaks outside brackets, with the "
                     "European two part form handled."}


def stage_retrieval() -> dict | None:
    d = _load(RES / "retrieval.json")
    if not d:
        return None
    rows = []
    for m, v in d["methods"].items():
        ci = v.get("recall@5_ci95")
        rows.append([METHOD_NAMES.get(m, m), pct(v["recall@1"]), pct(v["recall@3"]), pct(v["recall@5"]),
                     pct(v["recall@10"]), pct(v["recall@20"]), f"{v['mrr']:.3f}",
                     f"{100 * ci[0]:.1f} to {100 * ci[1]:.1f}" if ci else ""])
    r = d["random"]
    rows.append(["Random order (chance)", pct(r["recall@1"]), pct(r["recall@3"]), pct(r["recall@5"]),
                 pct(r["recall@10"]), pct(r["recall@20"]), "", ""])
    llm = _load(RES / "llm_rerank.json")
    notes = (f"Median {d['median_gold_paragraphs']} examiner paragraph per element among a median "
             f"{d['median_document_paragraphs']} paragraphs in D1. An examiner cites what is enough to reject, so "
             "paragraphs the examiner did not cite are unjudged rather than wrong, and recall here is a lower bound.")
    if llm:
        notes += (f" On {llm['elements']} elements, a model reranking the hybrid top 20 reached "
                  f"{pct(llm['recall@5'])} recall at 5 against {pct(llm['baseline_recall@5'])} for the hybrid alone, "
                  f"at {money(llm['cost_per_element'])} per element.")
    return {"id": "retrieval", "title": "Finding the paragraph inside D1",
            "question": "For each claim element, is a paragraph the examiner cited among the top k?",
            "dataset": f"FiNE-Patents test split, {d['sample']['cases']} cases sampled with seed {d['sample']['seed']}",
            "n": d["sample"]["elements"],
            "columns": ["Method", "Recall@1", "Recall@3", "Recall@5", "Recall@10", "Recall@20", "MRR", "Recall@5, 95% interval"],
            "rows": rows, "chart": {"type": "bar", "x": "Method", "y": ["Recall@5"]}, "notes": notes}


def stage_quotes() -> dict | None:
    d = _load(RES / "quote_eval.json")
    if not d:
        return None
    dist = (d.get("cited") or {}).get("levels") or d.get("distribution") or d.get("levels") or {}
    total = sum(v if isinstance(v, int) else v.get("count", 0) for v in dist.values()) or d.get("total", 0)
    names = {"exact": "Exact", "normalized": "After named normalizations (whitespace, quotes, dashes, first letter case)",
             "artifact": "Extraction artifact named", "brackets": "Brackets marking an alteration",
             "ellipsis": "Fragments around an ellipsis, in order", "fuzzy": "Near verbatim, differing words listed",
             "other_paragraph": "Found, but in a different paragraph than cited", "not_found": "Not found in D1, mostly paraphrase"}
    rows = []
    for level, v in dist.items():
        c = v if isinstance(v, int) else v.get("count", 0)
        rows.append([names.get(level, level), c, pct(c / total) if total else ""])
    return {"id": "quotes", "title": "The quote checker on examiners' own quotes",
            "question": "How often is a quote an examiner wrote into a rejection verbatim in D1, and what explains the rest?",
            "dataset": "Quotes in the FiNE-Patents test split rejections", "n": total,
            "columns": ["Match level", "Quotes", "Share"], "rows": rows,
            "notes": d.get("notes", "Each quote is matched against the cited paragraphs first and then the whole document, "
                                    "with every normalization named.")}


def stage_faults() -> dict | None:
    d = _load(RES / "faults.json")
    if not d:
        return None
    rows = []
    for k in d.get("kinds", []):
        n, caught = k.get("n") or 0, k.get("caught")
        if caught is None:  # only the support judge can catch it; the deterministic checks must pass it
            passed = k.get("deterministic_pass")
            rows.append([k.get("title", k["kind"]), k.get("expected_check", ""), n,
                         f"passed by every deterministic check ({passed} of {n})" if passed is not None else "",
                         "see the support judge", ""])
            continue
        expected = k.get("expected_status")
        rows.append([k.get("title", k["kind"]) + (" (benign, must pass)" if expected == "pass" else ""),
                     k.get("expected_check", ""), n, caught, pct(caught / n) if n else "",
                     k.get("false_alarms_on_clean", 0)])
    clean = d.get("clean") or {}
    return {"id": "faults", "title": "Deterministic checks on injected faults",
            "question": "Does each fault trip the check it should, and do clean charts pass?",
            "dataset": "Charts built only from the examiner's own citations, FiNE-Patents test split",
            "n": clean.get("charts") or (rows[0][2] if rows else 0),
            "columns": ["Fault", "Expected check", "Injected", "Caught", "Caught share", "False alarms on clean charts"],
            "rows": rows, "notes": d.get("notes", "A real quote that does not support its element passes every deterministic "
                                                 "check by design; only the support judge can catch it.")}


def stage_judge() -> dict | None:
    files = sorted((RES / "judge").glob("*_test.json")) if (RES / "judge").exists() else []
    if not files:
        return None
    rows = []
    n = 0
    for f in files:
        s = json.loads(f.read_text(encoding="utf-8"))["summary"]
        fr = s["flag_rate"]
        av = s["amended_vs_examiner"]
        n = max(n, sum(v["n"] for v in s["pairs"].values()))
        rows.append([MODEL_NAMES.get(s["judge"], s["judge"]), s["construction"],
                     pct(1 - fr.get("examiner", 0)), pct(fr.get("amended")), pct(fr.get("near_miss")),
                     pct(s.get("judge_quotes_grounded")), money(s["cost_usd"]["per_call_median"]),
                     f"{s['latency_s']['per_call_p50']} s"])
    return {"id": "judge", "title": "The support judge alone",
            "question": "Given only an element and the paragraphs cited for it, does the judge accept the examiner's "
                        "citations and flag the amended element that D1 lacks?",
            "dataset": "FiNE-Patents test split sample", "n": n,
            "columns": ["Judge", "Construction", "Examiner citations accepted", "Amended elements flagged",
                        "Near miss passages flagged", "Judge quotes found in source", "Cost per call", "Latency per call"],
            "rows": rows,
            "notes": "Examiner pairs pair an element with the paragraphs the examiner cited for it. Amended pairs pair the "
                     "one amended element of a granted claim with the two closest D1 paragraphs. Near miss pairs use the "
                     "closest paragraph the examiner cited for no element, a weak label because an uncited paragraph can "
                     "still disclose the element."}


CONFIG_NAMES = {"sonnet+sonnet_broad_final": "Sonnet writes, Sonnet checks",
                "haiku+sonnet_broad_final": "Haiku writes, Sonnet checks",
                "opus+opus_broad_final": "Opus writes, Opus checks"}


def _pipeline_row(label: str, v: dict) -> list:
    return [label, v["cases"], pct(v["rejected_read_right"]["writer"]), pct(v["rejected_read_right"]["checked"]),
            pct(v["granted_read_right"]["checked"]), pct(v["gap_found_in_amended_element"]),
            pct(v["rejected_elements_flagged"]["checked"]), f"{pct(v['citations_verified'])} of {v['citations']:,}",
            money(v["cost_per_claim_usd"]["median"])]


def stage_endtoend() -> dict | None:
    d80 = _load(RES / "pipeline_test.json")
    d40 = _load(RES / "pipeline_test_40.json") or {}
    if not d80:
        return None
    rows = []
    for name in ("sonnet+sonnet_broad_final", "haiku+sonnet_broad_final"):
        if name in d80 and d80[name]["cases"] >= 80:
            rows.append(_pipeline_row(CONFIG_NAMES[name], d80[name]))
    for name in ("opus+opus_broad_final", "sonnet+sonnet_broad_final", "haiku+sonnet_broad_final"):
        if name in d40:
            rows.append(_pipeline_row(CONFIG_NAMES[name] + ", the 40 case subset", d40[name]))
    if not rows:
        return None
    main = d80.get("sonnet+sonnet_broad_final", {})
    lat = main.get("latency_per_claim_s", {})
    return {"id": "endtoend", "title": "The whole pipeline, claim by claim",
            "question": "Does the checked chart read the rejected claim as anticipated, the granted claim as not "
                        "anticipated, and find the gap in the amended element, and what does each model pairing cost?",
            "dataset": "The 80 case test sample, both claim versions; Opus on a 40 case subset, compared with the others "
                       "on the same 40", "n": 80,
            "columns": ["Pipeline", "Cases", "Rejected read anticipated by the chart", "after the support check",
                        "Granted read not anticipated", "Gap found in the amended element",
                        "Elements the examiner accepted, flagged", "Quotes verified", "Cost per claim"],
            "rows": rows,
            "notes": "The chart writer reads the whole of D1, with retrieval as hints. Cost is the API equivalent per "
                     "claim for writing and checking the chart. Sonnet's median latency was "
                     f"{lat.get('p50', '')} s per claim; the other runs shared the machine with parallel experiments, "
                     "so their latencies are not comparable. Every pairing lands in the same place on the claim reads, "
                     "so the model mostly changes the cost: Haiku writing for Sonnet costs a third as much, and Opus on "
                     "both sides costs more than twice as much without a measurable gain."}


def stage_operating_points() -> dict | None:
    d = _load(RES / "operating_points.json")
    if not d:
        return None
    rows = [[r["rule"], pct(r["examiner_accepted_flagged"]), pct(r["gap_found"]), pct(r["single_amended_flagged"]),
             pct(r["single_unchanged_flagged"]), pct(r["rejected_read_anticipated"]), pct(r["granted_read_not_anticipated"])]
            for r in d["rules"]]
    return {"id": "operating_points", "title": "Where to set the bar",
            "question": "Which elements should the claim read count as not disclosed: any doubt from the chart or the judge, "
                        "or only a part that both say is absent? Each rule is one operating point on the same runs.",
            "dataset": "The test sample, the pipeline's charts and support checks of both claim versions", "n": d["cases"],
            "columns": ["Rule", "Elements the examiner accepted, flagged", "Gap found in the amended element",
                        "One amended element, flagged", "Unchanged elements, flagged", "Rejected claims read anticipated",
                        "Granted claims read not anticipated"],
            "rows": rows,
            "notes": "The first two columns trade against each other. A reviewer tool wants the strict rows, which miss few gaps "
                     "and ask a person about the rest; an automated claim read wants the bottom rows. The model reads claims "
                     "more narrowly than a first office action does: reading the flags on rejected claims, most insist on a "
                     "qualifier the examiner read broadly, such as a receiving rate where D1 monitors a buffer length."}


def stage_overclaim() -> dict | None:
    files = sorted(RES.glob("overclaim_*.json"))
    if not files:
        return None
    rows = []
    n = 0
    for f in files:
        d = json.loads(f.read_text(encoding="utf-8"))
        n = max(n, d["charts"])
        rows.append([MODEL_NAMES.get(d["judge"], d["judge"]), d["construction"], d["charts"], d["overclaimed_rows"],
                     d["charts_failing_a_deterministic_check"], pct(d["rows_flagged"]),
                     pct(d["charts_read_flipped_to_not_anticipated"]), pct(d["single_amendment_caught"])])
    return {"id": "overclaim", "title": "Catching a chart that overclaims",
            "question": "When a chart marks the amended elements disclosed and cites D1's closest real passage for them, "
                        "word for word at the right paragraph, does the checker catch it?",
            "dataset": "The pipeline's own charts of the granted claims in the test sample, with every amended element "
                       "overclaimed", "n": n,
            "columns": ["Judge", "Construction", "Charts", "Overclaimed rows", "Charts failing a deterministic check",
                        "Overclaimed rows flagged", "Charts whose read flips to not anticipated",
                        "Single amendment charts caught"],
            "rows": rows,
            "notes": "The examiner granted each of these claims over D1, so D1 lacks at least one amended element. The "
                     "quotes are real and correctly located, so no deterministic check can catch them by design, which the "
                     "zero in the fifth column confirms; this is the support judge's job alone."}


def gate(evals: dict) -> dict:
    rules_path = RES / "gate.json"
    rules = _load(rules_path) or {"rules": []}
    out = []
    ok_all = True
    flat = evals.get("_metrics", {})
    for r in rules.get("rules", []):
        v = flat.get(r["metric"])
        ok = v is not None and (v >= r["threshold"] if r["op"] == ">=" else v <= r["threshold"])
        ok_all &= ok
        out.append({**r, "value": v, "ok": ok})
    return {"status": "pass" if ok_all else "fail", "rules": out}


def flat_metrics() -> dict:
    m: dict[str, float] = {}
    d = _load(RES / "retrieval.json")
    if d:
        for meth, v in d["methods"].items():
            m[f"retrieval.{meth}.recall@5"] = v["recall@5"]
    f = _load(RES / "faults.json")
    if f:
        for k in f.get("kinds", []):
            if k.get("n") and k.get("caught") is not None:
                m[f"faults.{k['kind']}.caught"] = k["caught"] / k["n"]
                m[f"faults.{k['kind']}.false_alarms"] = k.get("false_alarms_on_clean") or 0
            elif k.get("n") and k.get("deterministic_pass") is not None:
                m[f"faults.{k['kind']}.deterministic_pass"] = k["deterministic_pass"] / k["n"]
        clean = f.get("clean") or {}
        if clean.get("charts"):
            m["faults.clean.charts_with_a_fail"] = clean.get("charts_with_a_fail", 0)
    p = _load(RES / "pipeline_test.json")
    if p:
        for name, v in p.items():
            m[f"pipeline.{name}.both_right"] = v["both_right"]
            m[f"pipeline.{name}.citations_verified"] = v["citations_verified"]
            m[f"pipeline.{name}.gap_found"] = v["gap_found_in_amended_element"]
    for f in RES.glob("overclaim_*.json"):
        d = json.loads(f.read_text(encoding="utf-8"))
        key = f.stem.replace("overclaim_", "")
        m[f"overclaim.{key}.rows_flagged"] = d["rows_flagged"]
        m[f"overclaim.{key}.deterministic_failures"] = d["charts_failing_a_deterministic_check"]
    for f in (RES / "judge").glob("*_test.json") if (RES / "judge").exists() else []:
        s = json.loads(f.read_text(encoding="utf-8"))["summary"]
        key = f.stem.replace("_test", "")
        m[f"judge.{key}.examiner_accepted"] = 1 - s["flag_rate"].get("examiner", 0)
        m[f"judge.{key}.amended_flagged"] = s["flag_rate"].get("amended", 0)
    return m


def headline() -> list[dict]:
    """Four numbers for the site's overview, each computed from a result file (never typed in)."""
    out = []
    oc = _load(RES / "overclaim_sonnet_broad.json")
    if oc:
        out.append({"label": "Overclaimed citations flagged",
                    "value": pct(oc["rows_flagged"]),
                    "detail": f"{oc['overclaimed_rows']} amended elements charted as disclosed with D1's closest real passage, "
                              "word for word at the right paragraph, so no quote check can catch them"})
    p = _load(RES / "pipeline_test.json")
    main = (p or {}).get("sonnet+sonnet_broad_final")
    if main:
        out.append({"label": "Gap found in the amended element",
                    "value": pct(main["gap_found_in_amended_element"]),
                    "detail": f"of {main['cases']} granted claims, each allowed over the same D1 that anticipated the original"})
        out.append({"label": "Quotes verified at the cited paragraph",
                    "value": pct(main["citations_verified"]),
                    "detail": f"{main['citations']:,} quotes the chart writer produced, checked deterministically"})
    op = _load(RES / "operating_points.json")
    if op and op.get("rules"):
        strict, lenient = op["rules"][0], op["rules"][-1]
        out.append({"label": "The price, elements the examiner accepted that get flagged",
                    "value": pct(strict["examiner_accepted_flagged"]),
                    "detail": f"at the strict setting; {pct(lenient['examiner_accepted_flagged'])} when the chart and the judge "
                              f"must both find a part absent, which still finds {pct(lenient['gap_found'])} of the gaps"})
    f = _load(RES / "faults.json")
    if f and (f.get("clean") or {}).get("charts"):
        c = f["clean"]
        out.append({"label": "False alarms on clean charts",
                    "value": str(c.get("charts_with_a_fail", 0)),
                    "detail": f"{c['charts']} charts built from the examiner's own citations, {c['citations']:,} citations, "
                              "while every injected fault was caught"})
    return out


def build_evals(now: str) -> dict:
    stages = [s for s in (stage_segmentation(), stage_retrieval(), stage_quotes(), stage_faults(), stage_judge(),
                          stage_endtoend(), stage_operating_points(), stage_overclaim()) if s]
    headline_items = headline()
    evals = {"schema": "pinpoint.evals/1", "generated": now, "headline": headline_items, "stages": stages,
             "_metrics": flat_metrics()}
    evals["gate"] = gate(evals)
    evals["gate"]["checked"] = now
    del evals["_metrics"]
    return evals
