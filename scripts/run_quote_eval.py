"""The quote ladder on the examiners' own quotes: how often is a quote in a novelty rejection verbatim?

For every quote an EPO examiner wrote into a FiNE-Patents test rejection for D1 (Feature.quotes), run the
ladder of pinpoint/normalize.py against the D1 paragraphs the examiner cited for that feature; when the
quote is in none of them, search the whole of D1. Each quote lands in one category:

  exact, normalized, artifact, brackets, ellipsis, fuzzy   best level in a cited paragraph
  other paragraph                                          not in a cited paragraph, but elsewhere in D1
  not found                                                nowhere in D1 at any level

Quotes whose feature cites no D1 paragraph are reported apart. A quote the dataset repeats for several
features with the same cited paragraphs is counted once. A quote that differs from the source only in the
case of its first letter is normalized (first_letter_case), so the fuzzy kind case_only counts the other
case changes. Writes results/quote_eval.json.

Usage: python scripts/run_quote_eval.py [--limit N] [--workers N]
"""
from __future__ import annotations

import argparse
import json
import random
import re
import sys
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.documents import load_d1  # noqa: E402
from pinpoint.data.fine import FINE_DIR, iter_cases, load_case  # noqa: E402
from pinpoint.normalize import (LEVELS, RANK, ParagraphForms, QuoteForms, ellipsis_fragments,  # noqa: E402
                                has_inner_ellipsis, ladder, search)
from pinpoint.text import nfc  # noqa: E402

OUT = ROOT / "results" / "quote_eval.json"
CATEGORIES = list(LEVELS) + ["other_paragraph", "not_found"]
LABELS = {"exact": "exact", "normalized": "normalized", "artifact": "artifact", "brackets": "brackets",
          "ellipsis": "ellipsis", "fuzzy": "fuzzy", "other_paragraph": "other paragraph", "not_found": "not found"}
EXAMPLES = 5


def _fuzzy_kind(diff: list[dict]) -> str:
    if not diff:
        return "punctuation_or_spacing_only"
    if all(g["quote"].lower() == g["source"].lower() for g in diff):
        return "case_only"            # beyond the first letter, or with a difference outside the word tokens
    if all(g["quote"] == "" for g in diff):
        if all(re.fullmatch(r"[0-9]+[a-z]?( [0-9]+[a-z]?)*", g["source"]) for g in diff):
            return "reference_numerals_left_out"
        return "source_words_left_out"
    return "words_changed"


def run_case(app: str) -> dict:
    case = load_case(FINE_DIR / app)
    pub, numbering = load_d1(app)
    quotes = []
    seen = set()
    for fi, f in enumerate(case.features):
        for q in f.quotes:
            key = (q, tuple(f.paragraphs))
            quotes.append({"feature": fi, "quote": q, "paragraphs": list(f.paragraphs), "repeat": key in seen})
            seen.add(key)
    if pub is None:
        return {"app": app, "missing": True, "numbering": numbering, "quotes": len(quotes)}
    forms = [ParagraphForms.of(p.n, nfc(p.text)) for p in pub.paragraphs]
    by_n = {pf.n: pf for pf in forms}
    out = []
    for item in quotes:
        if item["repeat"]:
            out.append({"repeat": True})
            continue
        q = item["quote"]
        qf = QuoteForms.of(nfc(q))
        cited = [n for n in item["paragraphs"] if n in by_n]
        best = None
        for n in cited:
            m = ladder(qf, by_n[n])
            if m is not None and (best is None or RANK[m.level] < RANK[best[1].level]):
                best = (n, m)
        rec = {"app": app, "quote": q, "cited": item["paragraphs"], "cited_in_d1": bool(cited),
               "uncited": not item["paragraphs"]}
        if best is not None:
            n, m = best
            rec.update(category=m.level, paragraph=n, normalizations=m.normalizations)
            if m.fuzzy is not None:
                rec.update(ratio=m.fuzzy["ratio"], diff=m.fuzzy["diff"][:4], fuzzy_kind=_fuzzy_kind(m.fuzzy["diff"]))
            if m.artifacts:
                rec["artifacts"] = m.artifacts
        else:
            level, found = search(qf, forms)
            if level is None:
                rec["category"] = "not_found"
                if has_inner_ellipsis(qf.norm.text) and cited:
                    frags = ellipsis_fragments(qf.norm.text)
                    rec["fragments_across_cited"] = bool(frags) and all(
                        any(f in by_n[n].norm.text for n in cited) for f in frags)
            else:
                rec.update(category="other_paragraph", level_elsewhere=level, found_in=found[:10])
                if cited:
                    near = min(found, key=lambda x: (min(abs(x - c) for c in cited), x))
                    rec["offset"] = near - min(cited, key=lambda c: (abs(near - c), c))
        out.append(rec)
    return {"app": app, "missing": False, "numbering": numbering, "results": out}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    apps = [c.app for c in iter_cases("test")]
    if a.limit:
        apps = apps[: a.limit]
    started = time.time()
    if a.workers > 1:
        with ProcessPoolExecutor(max_workers=a.workers) as ex:
            records = list(ex.map(run_case, apps, chunksize=8))
    else:
        records = [run_case(x) for x in apps]

    missing = [r for r in records if r["missing"]]
    rows = [x for r in records if not r["missing"] for x in r["results"]]
    raw = sum(r["quotes"] for r in missing) + len(rows)
    unique = [x for x in rows if not x.get("repeat")]
    cited = [x for x in unique if not x["uncited"]]
    uncited = [x for x in unique if x["uncited"]]

    def distribution(items: list[dict]) -> dict:
        c = Counter(x["category"] for x in items)
        n = len(items)
        return {cat: {"count": c.get(cat, 0), "share": round(c.get(cat, 0) / n, 4) if n else 0.0} for cat in CATEGORIES}

    rng = random.Random(20261217)
    examples = {}
    for cat in CATEGORIES:
        pool = [x for x in cited if x["category"] == cat]
        pick = rng.sample(pool, min(EXAMPLES, len(pool)))
        examples[cat] = [{k: v for k, v in x.items() if k not in ("uncited", "cited_in_d1")} for x in pick]

    norm_steps = Counter(s for x in cited if x["category"] == "normalized" for s in x["normalizations"])
    fuzzy_kinds = Counter(x["fuzzy_kind"] for x in cited if x["category"] == "fuzzy")
    offsets = Counter(x.get("offset") for x in cited if x["category"] == "other_paragraph" and "offset" in x)
    elsewhere = Counter(x["level_elsewhere"] for x in cited if x["category"] == "other_paragraph")
    not_found = [x for x in cited if x["category"] == "not_found"]
    dist = distribution(cited)
    report = {
        "schema": "pinpoint.quote-eval/1",
        "generated": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "dataset": "FiNE-Patents test split: quotes EPO examiners wrote into novelty rejections, D1 only",
        "question": "How often is an examiner's quote verbatim at the cited paragraph, and what separates the rest?",
        "quotes_written": raw,
        "quotes": len(unique),
        "repeats_counted_once": len(rows) - len(unique),
        "documents_missing": len(missing),
        "quotes_in_missing_documents": sum(r["quotes"] for r in missing),
        "cited": {"n": len(cited), "levels": dist,
                  "cited_paragraph_numbers_not_in_d1": sum(1 for x in cited if not x["cited_in_d1"])},
        "uncited": {"n": len(uncited),
                    "found_in_d1": sum(1 for x in uncited if x["category"] == "other_paragraph"),
                    "not_found": sum(1 for x in uncited if x["category"] == "not_found"),
                    "level_found": dict(Counter(x["level_elsewhere"] for x in uncited
                                                if x["category"] == "other_paragraph").most_common()),
                    "note": "The feature cites no D1 paragraph (figures or nothing), so the quote is searched in all of D1."},
        "rows": [[LABELS[c], dist[c]["count"], dist[c]["share"]] for c in CATEGORIES],
        "normalizations": dict(norm_steps.most_common()),
        "fuzzy_differences": dict(fuzzy_kinds.most_common()),
        "other_paragraph": {"level_elsewhere": dict(elsewhere.most_common()),
                            "offset_from_nearest_cited": {str(k): v for k, v in sorted(offsets.items())}},
        "not_found": {"n": len(not_found),
                      "ellipsis_fragments_each_in_a_cited_paragraph": sum(1 for x in not_found if x.get("fragments_across_cited")),
                      "note": ("Mostly paraphrase, examiner commentary inside the quote, lists of terms, and passages "
                               "stitched across paragraphs.")},
        "examples": examples,
        "runtime_s": round(time.time() - started, 1),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"quotes written {raw}, counted {len(unique)} (cited {len(cited)}, uncited {len(uncited)}), "
          f"documents missing {len(missing)}, {time.time() - started:.0f}s")
    for c in CATEGORIES:
        print(f"  {LABELS[c]:16s} {dist[c]['count']:5d}  {dist[c]['share']:.3f}")
    print("  uncited:", {k: v for k, v in report["uncited"].items() if k != "note"})
    print("  normalizations:", report["normalizations"])
    print("  fuzzy:", report["fuzzy_differences"])
    print("  other paragraph:", report["other_paragraph"])
    print("  not found:", {k: v for k, v in report["not_found"].items() if k != "note"})


if __name__ == "__main__":
    main()
