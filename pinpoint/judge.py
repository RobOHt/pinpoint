"""Support judge: an independent check that each cited passage discloses every part of its element.

The judge sees only the element and the paragraphs the chart cites for it, never the writer's verdict
or analysis, so it cannot simply agree with the chart. It splits the element into parts, quotes the
words that disclose each part, and the quotes are checked against the cited paragraphs like any other
citation. Its verdict is what the checked chart reports.
"""
from __future__ import annotations

import json

from .llm.base import TextModel, Usage, extract_json, extract_json_all
from .normalize_lite import contains
from .prompts import JUDGE_USER, judge_system

RANK = {"not_disclosed": 0, "suggested": 1, "disclosed": 2}


def build_prompt(claim_text: str, rows: list[dict]) -> str:
    """rows: [{"element": id, "text": element text, "paragraphs": [(n, text), ...]}]"""
    blocks = []
    for r in rows:
        paras = "\n".join(f"[{n:04d}] {t}" for n, t in r["paragraphs"]) or "(no paragraph cited)"
        blocks.append(f"Element {r['element']}: {r['text']}\nCited paragraphs:\n{paras}")
    return JUDGE_USER.format(claim=claim_text, rows="\n\n".join(blocks))


def parse(reply: str, rows: list[dict]) -> dict[str, dict]:
    data = extract_json(reply, key="rows")
    want = {r["element"]: r for r in rows}
    out: dict[str, dict] = {}
    for r in data.get("rows") or []:
        el = str(r.get("element", "")).strip()
        if el not in want or el in out:
            continue
        verdict = str(r.get("verdict", "")).strip().lower().replace(" ", "_")
        if verdict not in RANK:
            verdict = "not_disclosed"
        parts = []
        texts = [t for _, t in want[el]["paragraphs"]]
        for p in r.get("parts") or []:
            q = str(p.get("quote") or "").strip()
            found = bool(p.get("found"))
            parts.append({"part": str(p.get("part") or "").strip(), "found": found, "quote": q,
                          "grounded": (not found) or (bool(q) and any(contains(t, q) for t in texts))})
        out[el] = {"verdict": verdict, "missing": str(r.get("missing") or "").strip(), "parts": parts}
    return out


def judge(model: TextModel, claim_text: str, rows: list[dict], construction: str = "broad"
          ) -> tuple[dict[str, dict], Usage, list[str]]:
    if not rows:
        return {}, Usage(provider=model.provider, model=model.model), []
    reply, usage = model.complete(judge_system(construction), build_prompt(claim_text, rows))
    problems: list[str] = []
    try:
        result = parse(reply, rows)
    except (ValueError, json.JSONDecodeError) as exc:
        return {}, usage, [f"judge reply was not valid JSON: {exc}"]
    if len(extract_json_all(reply)) > 1:
        problems.append("judge reply held more than one JSON object; used the most complete one")
    for r in rows:
        if r["element"] not in result:
            problems.append(f"judge skipped {r['element']}")
    return result, usage, problems


def _phrase(text: str) -> str:
    """The judge's note on what is missing, made to sit inside a sentence: no trailing punctuation, and a
    lower case first letter unless the word is an acronym or a name (its second letter is upper case)."""
    t = (text or "").strip().rstrip(".;:, ")
    if len(t) > 1 and t[0].isupper() and not t[1].isupper() and not t[1].isdigit():
        t = t[0].lower() + t[1:]
    return t


def support_checks(chart: dict, verdicts: dict[str, dict], start_id: int = 1) -> list[dict]:
    """Turn judge verdicts into pinpoint.check/1 results for the check "support"."""
    out = []
    i = start_id
    for row in chart["rows"]:
        el = row["element"]
        j = verdicts.get(el)
        if j is None:
            continue
        w, v = row["verdict"], j["verdict"]
        missing = _phrase(j.get("missing") or "")
        evidence = row["citations"][0]["quote"][:90] if row["citations"] else ""
        if w == v or (w != "disclosed" and v != "disclosed" and RANK[v] <= RANK[w]):
            status, certainty, issue, fix = "pass", None, "", ""
        elif RANK[v] < RANK[w]:
            if v == "not_disclosed":
                status, certainty = "fail", "Probable"
                issue = f"The cited passage does not disclose {missing or 'every part of the element'}."
                fix = "Mark the element not disclosed, or cite a passage that discloses the missing part."
            else:
                status, certainty = "warn", "Review"
                issue = (f"Part of the element is only implied by the cited passage, {missing}." if missing
                         else "Part of the element is only implied by the cited passage.")
                fix = "Downgrade the element to suggested, or cite an express disclosure."
        else:
            status, certainty = "warn", "Review"
            issue = "The judge found every part of the element in the cited passage, but the chart says it is not disclosed."
            fix = "Review the element and upgrade the verdict if the passage discloses it."
        out.append({"id": f"S-{i}", "check": "support", "element": el, "citation": 0 if row["citations"] else None,
                    "status": status, "certainty": certainty, "issue": issue, "evidence": evidence, "fix": fix,
                    "details": {"chart_verdict": w, "judge_verdict": v, "missing": missing, "parts": j.get("parts", [])}})
        i += 1
    return out


def checked_read(chart: dict, verdicts: dict[str, dict]) -> tuple[str, dict[str, str]]:
    """The claim level read after the judge: an element counts as disclosed only if the judge agrees."""
    final: dict[str, str] = {}
    for row in chart["rows"]:
        j = verdicts.get(row["element"])
        v = row["verdict"] if j is None else min(row["verdict"], j["verdict"], key=lambda x: RANK[x])
        final[row["element"]] = v
    body = [v for el, v in final.items() if not el.endswith("[pre]")]
    read = "anticipated" if body and all(v == "disclosed" for v in body) else "not_anticipated"
    return read, final
