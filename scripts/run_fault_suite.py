"""Run the deterministic checks on clean examiner-grounded charts and on injected faults.

For every FiNE-Patents test case whose D1 is available (US documents from FiNE, EP documents from the
EPO publication server cache in data/cache/eps), build the clean chart from the examiner's own
citations (pinpoint/examiner_chart.py; a preamble the examiner cited no paragraph for cites the closest
of the paragraphs cited for the claim), verify it (any fail on it is a false alarm), then inject each
fault kind of pinpoint/faults.py once with a fixed seed and verify again.

Per kind it reports: injected (n), caught (the expected check gives the expected status at the injected
citation), caught by any check, false alarms (injected charts with a new fail elsewhere, or for the
benign kinds any new warning or fail), false alarms of the expected check on clean charts, and one
concrete example. Writes results/faults.json (with diagnostics and the injected unsupported passages,
for the support judge) and web/public/data/faults.json (pinpoint.faults/1, DESIGN.md section 5).

Usage: python scripts/run_fault_suite.py [--limit N] [--workers N] [--seed S]
"""
from __future__ import annotations

import argparse
import json
import random
import sys
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint import examiner_chart  # noqa: E402
from pinpoint.data.documents import load_d1  # noqa: E402
from pinpoint.data.fine import FINE_DIR, gold_for_elements, iter_cases, load_case, rejected_elements  # noqa: E402
from pinpoint.faults import EXPECTED, KINDS, inject  # noqa: E402
from pinpoint.text import nfc  # noqa: E402
from pinpoint.verify import CHECKS, DocIndex, verify_chart  # noqa: E402

RESULTS = ROOT / "results" / "faults.json"
WEB = ROOT / "web" / "public" / "data" / "faults.json"
SEED = 20261217

# Wording for kinds the site file does not have yet; existing titles and seen_in_practice texts are kept.
NEW_KINDS = {
    "hyphen_linebreak": {
        "title": "Line break hyphen inside a word",
        "seen_in_practice": "A word split across two lines of a PDF, copied as \"detec- tor\"; benign, so it must not raise an alarm.",
    },
    "duplicate_citation": {
        "title": "Same citation twice in one row",
        "seen_in_practice": "A row that lists the same passage twice, which makes the evidence look stronger than it is.",
    },
}
ORDER = ["wrong_paragraph", "prefix_anchor", "artifact_newline", "hyphen_linebreak", "fabricated_quote",
         "unsupported_passage", "rollup_contradiction", "duplicate_citation"]


def _document(pub, numbering: str) -> dict:
    return {"pub": pub.pub, "title": pub.title, "source_url": f"https://patents.google.com/patent/{pub.pub}/en",
            "numbering": numbering, "paragraphs": [{"n": p.n, "text": nfc(p.text)} for p in pub.paragraphs]}


def _location(results: list[dict], exp: dict) -> list[dict]:
    """The results that speak about the injected spot."""
    kind = exp["kind"]
    if kind == "rollup_contradiction":
        return [r for r in results if r["check"] == "rollup" and r["element"] == exp["element"]]
    if kind == "duplicate_citation":
        return [r for r in results if r["check"] == "duplicate" and r["element"] == exp["element"]
                and r["citation"] == exp["citation"]]
    return [r for r in results if r["check"] in ("quote", "locator", "anchor") and r["element"] == exp["element"]
            and r["citation"] == exp["citation"]]


def _key(r: dict) -> tuple:
    return (r["check"], r["element"], r["citation"], r["status"])


def run_case(app: str, seed: int) -> dict:
    """Clean chart and every fault kind for one case; returns a compact record."""
    case = load_case(FINE_DIR / app)
    pub, numbering = load_d1(app)
    if pub is None:
        return {"app": app, "status": "missing_document", "numbering": numbering}
    paragraphs = {p.n: nfc(p.text) for p in pub.paragraphs}
    elements_obj = rejected_elements(case)
    gold = gold_for_elements(case, elements_obj)
    chart = examiner_chart.build(case.app, "rejected", case.d1_pub, elements_obj, gold, paragraphs)
    if chart is None:
        return {"app": app, "status": "no_chart"}
    document = _document(pub, numbering)
    elements = [e.to_json() for e in elements_obj]
    index = DocIndex(document)
    clean = verify_chart(chart, document, elements, index)
    clean_fail_keys = {_key(r) for r in clean if r["status"] == "fail"}
    clean_keys = {_key(r) for r in clean}
    examiner = {n for ps in gold.values() for n in ps}
    preamble_closest = any(e.part == "preamble" and not any(n in paragraphs for n in gold.get(e.id, []))
                           for e in elements_obj)
    record = {
        "app": app, "status": "ok", "numbering": numbering, "preamble_closest": preamble_closest,
        "citations": sum(len(r["citations"]) for r in chart["rows"]),
        "clean": {"fails": Counter(r["check"] for r in clean if r["status"] == "fail"),
                  "warns": Counter(r["check"] for r in clean if r["status"] == "warn"),
                  "fail_results": [r for r in clean if r["status"] == "fail"][:5]},
        "kinds": {},
    }
    for kind in KINDS:
        rng = random.Random(f"{seed}:{app}:{kind}")
        faulty, exp = inject(chart, document, elements, kind, rng, index=index, examiner_paragraphs=examiner)
        if faulty is None:
            record["kinds"][kind] = {"skipped": exp["skipped"]}
            continue
        results = verify_chart(faulty, document, elements, index)
        at = _location(results, exp)
        at_ids = {id(r) for r in at}
        check, status, certainty = EXPECTED[kind]
        expected = [r for r in at if r["check"] == check and r["citation"] == exp["citation"]]
        if kind == "unsupported_passage":
            caught = None
            ok = all(r["status"] == "pass" for r in at) and len(at) == 3
        else:
            caught = any(r["status"] == status and r["certainty"] == certainty for r in expected)
            ok = caught
        flagged_any = any(r["status"] != "pass" for r in at)
        if kind in ("hyphen_linebreak", "unsupported_passage"):
            # benign for the deterministic checks: any new warning or fail anywhere is a false alarm
            new = [r for r in results if r["status"] != "pass" and _key(r) not in clean_keys]
        else:
            new = [r for r in results if r["status"] == "fail" and id(r) not in at_ids and _key(r) not in clean_fail_keys]
        info = {"caught": caught, "ok": ok, "flagged_any": flagged_any, "false_alarm": bool(new),
                "expected_result": expected[0] if expected else None, "at": at, "new": new[:3],
                "exp": exp}
        if kind == "wrong_paragraph" and expected:
            info["found_original"] = exp["original_paragraph"] in expected[0]["details"].get("found_in", [])
        if kind == "prefix_anchor" and expected:
            info["reason"] = expected[0]["details"].get("reason")
        if kind == "unsupported_passage":
            el = next(e for e in elements if e["id"] == exp["element"])
            info["passage"] = {"case": app, "element": exp["element"], "element_text": el["text"],
                               "paragraph": exp["after"]["paragraph"], "quote": exp["after"]["quote"],
                               "start": exp["after"]["start"], "end": exp["after"]["end"],
                               "examiner_paragraphs": gold.get(exp["element"], []), "overlap": exp.get("overlap")}
        record["kinds"][kind] = info
    return record


def _example_score(kind: str, info: dict) -> tuple | None:
    """Lower is better: short, readable examples that show the fault plainly."""
    if not info.get("ok"):
        return None
    exp = info["exp"]
    before = (exp.get("before") or {}).get("quote", "") or ""
    after = (exp.get("after") or {}).get("quote", "") or ""
    length = max(len(before), len(after))
    if length < 40:
        return None
    pref = 0
    if kind == "prefix_anchor":
        pref = 0 if info.get("reason") == "different_sentence" else 1
    if kind == "wrong_paragraph":
        pref = 0 if info["expected_result"]["details"].get("found_in") == [exp["original_paragraph"]] else 1
    return (pref, 0 if length <= 240 else 1, length)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=SEED)
    a = ap.parse_args()
    apps = [c.app for c in iter_cases("test")]
    if a.limit:
        apps = apps[: a.limit]
    started = time.time()
    records: list[dict] = []
    if a.workers > 1:
        with ProcessPoolExecutor(max_workers=a.workers) as ex:
            for i, rec in enumerate(ex.map(run_case, apps, [a.seed] * len(apps), chunksize=8), 1):
                records.append(rec)
                if i % 100 == 0:
                    print(f"{i}/{len(apps)} cases, {time.time() - started:.0f}s", flush=True)
    else:
        for i, app in enumerate(apps, 1):
            records.append(run_case(app, a.seed))
            if i % 50 == 0:
                print(f"{i}/{len(apps)} cases, {time.time() - started:.0f}s", flush=True)

    ok = [r for r in records if r["status"] == "ok"]
    missing = [r for r in records if r["status"] == "missing_document"]
    no_chart = [r for r in records if r["status"] == "no_chart"]
    clean_fails: Counter = Counter()
    clean_warns: Counter = Counter()
    for r in ok:
        clean_fails.update(r["clean"]["fails"])
        clean_warns.update(r["clean"]["warns"])
    clean = {"charts": len(ok), "citations": sum(r["citations"] for r in ok),
             "charts_with_a_fail": sum(1 for r in ok if sum(r["clean"]["fails"].values())),
             "fails": {c: clean_fails.get(c, 0) for c in CHECKS},
             "warns": {c: clean_warns.get(c, 0) for c in CHECKS},
             "fail_examples": [x for r in ok for x in r["clean"]["fail_results"]][:10]}

    old = {}
    if WEB.exists():
        try:
            old = {k["kind"]: k for k in json.loads(WEB.read_text(encoding="utf-8")).get("kinds", [])}
        except (ValueError, KeyError):
            old = {}
    web_kinds = []
    diag = {}
    unsupported = []
    for kind in ORDER:
        check, status, certainty = EXPECTED[kind]
        infos = [(r["app"], r["kinds"][kind]) for r in ok if kind in r["kinds"]]
        injected = [(app, i) for app, i in infos if "skipped" not in i]
        skipped = Counter(i["skipped"] for _, i in infos if "skipped" in i)
        n = len(injected)
        caught = None if kind == "unsupported_passage" else sum(1 for _, i in injected if i["caught"])
        caught_any = sum(1 for _, i in injected if i["flagged_any"])
        false_alarms = sum(1 for _, i in injected if i["false_alarm"])
        fa_clean = None if check == "support" else sum(1 for r in ok if r["clean"]["fails"].get(check, 0))
        best = None
        for app, i in injected:
            s = _example_score(kind, i)
            if s is not None and (best is None or s < best[0]):
                best = (s, app, i)
        example = None
        if best is not None:
            _, app, i = best
            exp = i["exp"]
            result = i["expected_result"] if i["expected_result"] is not None else next(
                (r for r in i["at"] if r["check"] == "quote"), None)
            example = {"case": app, "element": exp["element"], "change": exp["change"],
                       "before": exp["before"], "after": exp["after"], "result": result}
            for k in ("row_before", "row_after"):
                if k in exp:
                    example[k] = exp[k]
        base = old.get(kind, {})
        entry = {
            "kind": kind,
            "title": base.get("title") or NEW_KINDS[kind]["title"],
            "seen_in_practice": base.get("seen_in_practice") or NEW_KINDS[kind]["seen_in_practice"],
            "expected_check": check,
            "expected_status": status,
            "expected_certainty": certainty,
            "n": n,
            "caught": caught,
            "caught_any": caught_any,
            "false_alarms": false_alarms,
            "false_alarms_on_clean": fa_clean,
            "skipped": sum(skipped.values()),
            "example": example,
        }
        if kind == "hyphen_linebreak":
            entry["note"] = "Benign: caught counts the injections that every check still passes."
            entry["caught"] = sum(1 for _, i in injected if all(r["status"] == "pass" for r in i["at"]))
        if kind == "unsupported_passage":
            entry["deterministic_pass"] = sum(1 for _, i in injected if i["ok"])
            entry["note"] = "Only the support judge can catch this; the deterministic checks must pass it."
        web_kinds.append(entry)
        d = {"skipped_reasons": dict(skipped),
             "status_at_location": dict(Counter(
                 f"{r['check']}:{r['status']}" for _, i in injected for r in i["at"])),
             "misses": [{"case": app, "change": i["exp"]["change"], "before": i["exp"]["before"],
                         "after": i["exp"]["after"], "at": i["at"]}
                        for app, i in injected if not i["ok"]][:8],
             "false_alarm_examples": [{"case": app, "new": i["new"]} for app, i in injected if i["false_alarm"]][:5]}
        if kind == "wrong_paragraph":
            d["found_original"] = sum(1 for _, i in injected if i.get("found_original"))
        if kind == "prefix_anchor":
            d["reasons"] = dict(Counter(i.get("reason") for _, i in injected))
            d["shared_words"] = dict(sorted(Counter(i["exp"].get("shared_words") for _, i in injected).items()))
        if kind == "unsupported_passage":
            unsupported = [i["passage"] for _, i in injected]
        diag[kind] = d

    generated = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    head = {"schema": "pinpoint.faults/1", "generated": generated, "seed": a.seed,
            "dataset": "FiNE-Patents test split, rejected claim 1, charts built from the examiner's citations",
            "cases": len(records), "charted": len(ok),
            "preamble_from_closest_paragraph": sum(1 for r in ok if r["preamble_closest"]),
            "documents_missing": len(missing), "charts_not_built": len(no_chart)}
    web = dict(head, clean={k: v for k, v in clean.items() if k != "fail_examples"}, kinds=web_kinds)
    full = dict(head, clean=clean, kinds=web_kinds, diagnostics=diag,
                missing_documents=[r["app"] for r in missing], unsupported_passages=unsupported,
                runtime_s=round(time.time() - started, 1))
    RESULTS.parent.mkdir(parents=True, exist_ok=True)
    RESULTS.write_text(json.dumps(full, ensure_ascii=False, indent=1), encoding="utf-8")
    WEB.write_text(json.dumps(web, ensure_ascii=False, indent=1), encoding="utf-8")
    # the site shows each example in context: attach the paragraph and element texts the way the site
    # export does, so that rerunning the suite alone leaves a complete site file
    from export_site import enrich_faults
    enrich_faults()
    print(f"cases {len(records)}, charted {len(ok)} (preamble from the closest paragraph in "
          f"{head['preamble_from_closest_paragraph']}), documents missing {len(missing)}, no chart {len(no_chart)}, "
          f"{time.time() - started:.0f}s")
    print("clean: citations", clean["citations"], "charts with a fail", clean["charts_with_a_fail"],
          "fails", clean["fails"], "warns", clean["warns"])
    for e in web_kinds:
        print(f"{e['kind']:22s} n={e['n']:5d} caught={e['caught']} any={e['caught_any']} "
              f"false_alarms={e['false_alarms']} fa_clean={e['false_alarms_on_clean']} skipped={e['skipped']}")


if __name__ == "__main__":
    main()
