"""Chart writer: one model call charts a whole claim against D1 under a strict JSON contract."""
from __future__ import annotations

import json
import re

from .claims import Element
from .llm.base import TextModel, Usage, extract_json, extract_json_all
from .prompts import WRITER_USER, WRITER_USER_DOC_FIRST, writer_system

VERDICTS = {"disclosed", "suggested", "not_disclosed"}


def _para_tag(n: int) -> str:
    return f"[{n:04d}]"


FULL_DOC_CHARS = 160_000   # about 40k tokens; longer documents fall back to the retrieved paragraphs


def build_prompt(claim_text: str, elements: list[Element], candidates: dict[str, list[int]],
                 paragraphs: dict[int, str], pub: str, context: str = "retrieved") -> str:
    """context "retrieved": only the union of the candidates; "full": the whole document, D1 first."""
    el_lines = "\n".join(f"{el.id}: {el.text}" for el in elements)
    cand_lines = "\n".join(f"{el.id}: " + ", ".join(_para_tag(n) for n in candidates.get(el.id, []) if n in paragraphs)
                           for el in elements)
    if context == "full" and sum(len(t) for t in paragraphs.values()) <= FULL_DOC_CHARS:
        para_lines = "\n\n".join(f"{_para_tag(n)} {paragraphs[n]}" for n in sorted(paragraphs))
        return WRITER_USER_DOC_FIRST.format(claim=claim_text, elements=el_lines, candidates=cand_lines,
                                            paragraphs=para_lines, pub=pub)
    used: list[int] = []
    for el in elements:
        for n in candidates.get(el.id, []):
            if n in paragraphs and n not in used:
                used.append(n)
    used.sort()
    para_lines = "\n\n".join(f"{_para_tag(n)} {paragraphs[n]}" for n in used)
    return WRITER_USER.format(claim=claim_text, elements=el_lines, candidates=cand_lines, paragraphs=para_lines, pub=pub)


def _coerce_paragraph(v) -> int | None:
    if isinstance(v, int):
        return v
    m = re.search(r"\d+", str(v))
    return int(m.group(0)) if m else None


def parse_chart(reply: str, elements: list[Element]) -> tuple[dict, list[str]]:
    """Parse the writer's reply into chart fields, recording every contract violation it repaired."""
    problems: list[str] = []
    data = extract_json(reply, key="rows")
    if len(extract_json_all(reply)) > 1:
        problems.append("reply held more than one JSON object; used the most complete one")
    ids = [e.id for e in elements]
    rows_in = data.get("rows") or []
    rows = []
    seen = set()
    for r in rows_in:
        el = str(r.get("element", "")).strip()
        if el not in ids:
            problems.append(f"unknown element {el!r}")
            continue
        if el in seen:
            problems.append(f"duplicate row for {el}")
            continue
        seen.add(el)
        verdict = str(r.get("verdict", "")).strip().lower().replace(" ", "_")
        if verdict not in VERDICTS:
            problems.append(f"{el}: verdict {verdict!r} outside the contract")
            verdict = "not_disclosed"
        cits = []
        for c in r.get("citations") or []:
            n = _coerce_paragraph(c.get("paragraph"))
            q = str(c.get("quote") or "").strip()
            if n is None or not q:
                problems.append(f"{el}: citation without paragraph or quote")
                continue
            cits.append({"paragraph": n, "quote": q})
        rows.append({"element": el, "verdict": verdict, "citations": cits,
                     "analysis": str(r.get("analysis") or "").strip(), "missing": str(r.get("missing") or "").strip()})
    for el in ids:
        if el not in seen:
            problems.append(f"no row for {el}")
    order = {e: i for i, e in enumerate(ids)}
    rows.sort(key=lambda r: order[r["element"]])
    read = str(data.get("read", "")).strip().lower().replace(" ", "_")
    if read not in ("anticipated", "not_anticipated"):
        problems.append(f"read {read!r} outside the contract")
        read = "not_anticipated"
    return {"read": read, "summary": str(data.get("summary") or "").strip(), "rows": rows}, problems


def anchor(rows: list[dict], paragraphs: dict[int, str]) -> None:
    """Add start and end offsets for quotes found verbatim in their cited paragraph."""
    for r in rows:
        for c in r["citations"]:
            text = paragraphs.get(c["paragraph"])
            if text is None:
                continue
            i = text.find(c["quote"])
            if i != -1:
                c["start"], c["end"] = i, i + len(c["quote"])


def write_chart(model: TextModel, case_id: str, claim_version: str, claim_text: str, elements: list[Element],
                candidates: dict[str, list[int]], paragraphs: dict[int, str], pub: str,
                retrieval: str = "hybrid3", k: int = 5, construction: str = "broad",
                stance: str = "neutral", context: str = "retrieved") -> tuple[dict, Usage, list[str]]:
    prompt = build_prompt(claim_text, elements, candidates, paragraphs, pub, context=context)
    reply, usage = model.complete(writer_system(construction, stance), prompt)
    try:
        fields, problems = parse_chart(reply, elements)
    except (ValueError, json.JSONDecodeError) as exc:
        fields = {"read": "not_anticipated", "summary": "", "rows": []}
        problems = [f"reply was not valid JSON: {exc}"]
    anchor(fields["rows"], paragraphs)
    chart = {
        "schema": "pinpoint.chart/1",
        "case": case_id,
        "claim": claim_version,
        "reference": pub,
        "generator": {"name": "pipeline", "model": model.model, "retrieval": retrieval, "k": k,
                      "construction": construction, "stance": stance, "context": context,
                      "cost_usd": usage.cost_usd, "latency_ms": usage.latency_ms,
                      "input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens,
                      "contract_repairs": problems},
        **fields,
    }
    return chart, usage, problems
