"""Tests for fault injection (pinpoint/faults.py) on real case bundles with real D1 paragraphs."""
from __future__ import annotations

import copy
import json
import random
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.faults import EXPECTED, KINDS, fabrications, inject  # noqa: E402
from pinpoint.verify import DocIndex, verify_chart  # noqa: E402

BUNDLES = sorted((ROOT / "web" / "public" / "data" / "cases").glob("*.json"))


def _load(path: Path):
    b = json.loads(path.read_text(encoding="utf-8"))
    chart = b["charts"]["rejected"]
    elements = b["claims"]["rejected"]["elements"]
    examiner = {n for v in b["claims"]["rejected"]["examiner"]["elements"].values() for n in v["paragraphs"]}
    return chart, b["document"], elements, examiner


def _at(results, check, element, citation):
    return [r for r in results if r["check"] == check and r["element"] == element and r["citation"] == citation]


def _fails(results):
    return {(r["check"], r["element"], r["citation"]) for r in results if r["status"] == "fail"}


@pytest.mark.parametrize("path", BUNDLES, ids=[p.stem for p in BUNDLES])
@pytest.mark.parametrize("kind", KINDS)
def test_each_fault_is_reported_where_it_was_injected(path, kind):
    chart, document, elements, examiner = _load(path)
    index = DocIndex(document)
    clean = verify_chart(chart, document, elements, index)
    faulty, exp = inject(chart, document, elements, kind, random.Random(f"test:{path.stem}:{kind}"),
                         index=index, examiner_paragraphs=examiner)
    if faulty is None:
        pytest.skip(exp["skipped"])
    results = verify_chart(faulty, document, elements, index)
    check, status, certainty = EXPECTED[kind]
    if kind == "unsupported_passage":
        for c in ("quote", "locator", "anchor"):
            assert [r["status"] for r in _at(results, c, exp["element"], exp["citation"])] == ["pass"]
        assert _fails(results) <= _fails(clean)
        return
    got = _at(results, check, exp["element"], exp["citation"])
    assert got, f"no {check} result at {exp['element']} citation {exp['citation']}"
    assert any(r["status"] == status and r["certainty"] == certainty for r in got), got
    if kind == "hyphen_linebreak":
        q = _at(results, "quote", exp["element"], exp["citation"])[0]
        assert "hyphenated_line_break" in q["details"]["normalizations"]
        for c in ("locator", "anchor"):
            assert [r["status"] for r in _at(results, c, exp["element"], exp["citation"])] == ["pass"]
    if kind == "wrong_paragraph":
        loc = got[0]
        assert exp["original_paragraph"] in loc["details"]["found_in"]
    if kind == "fabricated_quote":
        assert got[0]["details"]["found_in"] == []
        assert got[0]["issue"] == "The quote is not in D1."
    if kind == "artifact_newline":
        assert got[0]["details"]["match"] == "artifact"


@pytest.mark.parametrize("kind", KINDS)
def test_injection_is_deterministic_and_leaves_the_input_alone(kind):
    chart, document, elements, examiner = _load(BUNDLES[0])
    before = copy.deepcopy(chart)
    a = inject(chart, document, elements, kind, random.Random(7), examiner_paragraphs=examiner)
    b = inject(chart, document, elements, kind, random.Random(7), examiner_paragraphs=examiner)
    assert a == b
    assert chart == before


def test_fabrications_read_as_sentences():
    s = fabrications("a sensor electrode located on the base member in the sensor area;")
    assert s[0] == "In this embodiment, a sensor electrode located on the base member in the sensor area is provided."
    s = fabrications("wherein the controller stops the motor")
    assert all(x.endswith(".") and "wherein" not in x for x in s)
    s = fabrications("detecting a focus state of the lens")
    assert s[0] == "The method further comprises detecting a focus state of the lens."


def test_unknown_kind_is_an_error():
    chart, document, elements, _ = _load(BUNDLES[0])
    with pytest.raises(ValueError):
        inject(chart, document, elements, "nonsense", random.Random(1))
