"""Claim segmentation: do the parsed elements line up with the features the examiner charted?

For every rejected claim 1 in the FiNE test split, each examiner feature located in the claim text is
matched to the parsed element that overlaps it most; a match counts when the character overlap covers
at least 80% of both spans (Jaccard over character positions of at least 0.8 is reported as well).
Writes results/segmentation.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.fine import iter_cases, rejected_elements  # noqa: E402


def main() -> None:
    n_feat = n_el = feat_matched = el_matched = exact_count = claims = located = 0
    for case in iter_cases("test"):
        els = rejected_elements(case)
        feats = [f.span for f in case.features if f.span]
        if not feats:
            continue
        claims += 1
        located += len(feats)
        n_feat += len(feats)
        n_el += len(els)
        exact_count += len(els) == len(feats)
        used = set()
        for a, b in feats:
            best, best_j = None, 0.0
            for i, e in enumerate(els):
                inter = max(0, min(b, e.end) - max(a, e.start))
                union = max(b, e.end) - min(a, e.start)
                j = inter / union if union else 0.0
                if j > best_j:
                    best, best_j = i, j
            if best is not None and best_j >= 0.8:
                feat_matched += 1
                used.add(best)
        el_matched += len(used)
    result = {
        "dataset": "FiNE-Patents test split, rejected claim 1",
        "claims": claims, "examiner_features": n_feat, "parsed_elements": n_el,
        "features_matched_by_one_element": round(feat_matched / max(1, n_feat), 4),
        "elements_matched_by_one_feature": round(el_matched / max(1, n_el), 4),
        "claims_with_same_count": round(exact_count / max(1, claims), 4),
        "match_rule": "character Jaccard of at least 0.8 between an examiner feature and one parsed element",
    }
    (ROOT / "results").mkdir(exist_ok=True)
    (ROOT / "results" / "segmentation.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
