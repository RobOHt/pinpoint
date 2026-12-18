"""Command line: python -m pinpoint <command>

  fetch PUB                      numbered paragraphs of a publication as JSON (US: Google Patents, EP: EPO)
  check CHART DOC CLAIM          check a chart (pinpoint.chart/1 JSON) against a document JSON and a claim
                                 text file; prints the issues table (add --judge haiku|sonnet|opus to also
                                 judge support, --json for machine output)
  case APP [--claim granted]     run the full pipeline on one FiNE case and print the checked chart
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODELS = {"haiku": "claude-haiku-5-5", "sonnet": "claude-sonnet-5-5", "opus": "claude-opus-5-5"}


def issues_table(checks: list[dict], all_results: bool = False) -> str:
    rows = [c for c in checks if all_results or c["status"] != "pass"]
    if not rows:
        return "No issues: every check passed."
    out = ["| Check | ID | Location | Issue | Evidence | Certainty | Fix |", "|---|---|---|---|---|---|---|"]
    for c in rows:
        loc = c.get("element") or "claim"
        if c.get("citation") is not None and c.get("element"):
            loc += f", citation {c['citation'] + 1}"
        ev = (c.get("evidence") or "").replace("|", "\\|")
        out.append(f"| {c['check']} | {c['id']} | {loc} | {c['issue'] or c['status']} | {ev[:80]} | "
                   f"{c.get('certainty') or ''} | {c.get('fix') or ''} |")
    return "\n".join(out)


def cmd_fetch(a) -> None:
    from .sources import epo
    from .sources.google_patents import load_publication, normalise_pub

    pub = normalise_pub(a.pub)
    cache = ROOT / "data" / "cache" / ("eps" if pub.startswith("EP") else "gp")
    p = epo.load_publication(pub, cache) if pub.startswith("EP") else load_publication(pub, cache)
    if p is None:
        sys.exit(f"no publication found for {pub}")
    print(json.dumps(p.to_json(), ensure_ascii=False, indent=1))


def cmd_check(a) -> None:
    from .claims import parse_claim
    from .verify import verify_chart

    chart = json.loads(Path(a.chart).read_text(encoding="utf-8"))
    doc = json.loads(Path(a.doc).read_text(encoding="utf-8"))
    claim = Path(a.claim).read_text(encoding="utf-8")
    elements = parse_claim(claim)
    checks = verify_chart(chart, doc, [e.to_json() for e in elements])
    if a.judge:
        from .judge import judge, support_checks
        from .llm.claude_cli import get_model

        paras = {p["n"]: p["text"] for p in doc["paragraphs"]}
        texts = {e.id: e.text for e in elements}
        rows = [{"element": r["element"], "text": texts.get(r["element"], ""),
                 "paragraphs": [(c["paragraph"], paras[c["paragraph"]]) for c in r["citations"] if c["paragraph"] in paras][:3]}
                for r in chart["rows"] if r["element"] in texts]
        verdicts, _usage, _problems = judge(get_model(MODELS[a.judge]), claim, rows, construction=a.construction)
        checks += support_checks(chart, verdicts)
    if a.json:
        print(json.dumps(checks, ensure_ascii=False, indent=1))
    else:
        print(issues_table(checks, all_results=a.all))


def cmd_case(a) -> None:
    from .data.fine import FINE_DIR, granted_elements, load_case, rejected_elements
    from .export import document_json
    from .llm.claude_cli import get_model
    from .pipeline import Config, Retriever, run_claim

    case = load_case(FINE_DIR / a.app)
    doc = document_json(case)
    els = granted_elements(case) if a.claim == "granted" else rejected_elements(case)
    text = case.granted_claim if a.claim == "granted" else case.rejected_claim
    cands = Retriever(a.retrieval).candidates(doc["pub"], [(p["n"], p["text"]) for p in doc["paragraphs"]], els, k=a.k)
    cfg = Config(name="cli", writer=get_model(MODELS[a.writer]), judge=get_model(MODELS[a.judge]), k=a.k,
                 retrieval=a.retrieval, construction=a.construction)
    res = run_claim(cfg, case.app, a.claim, text, els, doc, cands)
    print(f"Read: {res['final']['read']} (writer said {res['chart']['read']})")
    for row in res["chart"]["rows"]:
        print(f"  {row['element']}: {res['final']['verdicts'][row['element']]}  cites "
              + ", ".join(f"[{c['paragraph']:04d}]" for c in row["citations"]))
    print()
    print(issues_table(res["checks"]))


def main() -> None:
    ap = argparse.ArgumentParser(prog="pinpoint")
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("pub")
    c = sub.add_parser("check")
    c.add_argument("chart")
    c.add_argument("doc")
    c.add_argument("claim")
    c.add_argument("--judge", choices=sorted(MODELS))
    c.add_argument("--construction", default="broad", choices=["broad", "narrow"])
    c.add_argument("--json", action="store_true")
    c.add_argument("--all", action="store_true", help="list passing checks too")
    k = sub.add_parser("case")
    k.add_argument("app")
    k.add_argument("--claim", default="granted", choices=["rejected", "granted"])
    k.add_argument("--writer", default="sonnet", choices=sorted(MODELS))
    k.add_argument("--judge", default="sonnet", choices=sorted(MODELS))
    k.add_argument("--construction", default="broad", choices=["broad", "narrow"])
    k.add_argument("--retrieval", default="hybrid3", choices=["hybrid3", "bm25_sent"])
    k.add_argument("--k", type=int, default=5)
    a = ap.parse_args()
    {"fetch": cmd_fetch, "check": cmd_check, "case": cmd_case}[a.cmd](a)


if __name__ == "__main__":
    main()
