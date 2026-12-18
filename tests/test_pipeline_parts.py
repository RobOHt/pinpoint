"""Tests for the claim parser, amendment alignment, retrieval, the chart contract and the judge."""
import json

from pinpoint.align import align, amendment_elements
from pinpoint.chart import anchor, build_prompt, parse_chart
from pinpoint.claims import parse_claim
from pinpoint.data.fine import parse_paragraph_numbers
from pinpoint.judge import checked_read, parse as parse_judge, support_checks
from pinpoint.llm.base import extract_json
from pinpoint.retrieve import BM25, Ranked, SentenceBM25, rrf
from pinpoint.text import sentences

CLAIM = ("1. An automatic focusing apparatus comprising:\n"
         "a first focus detector that detects a first focus evaluation value based on a phase difference;\n"
         "a focusing mechanism; and\n"
         "a speed setting unit that sets a driving speed for the focusing mechanism.")


def test_parse_claim_labels_and_offsets():
    els = parse_claim(CLAIM)
    assert [e.id for e in els] == ["1[pre]", "1[a]", "1[b]", "1[c]"]
    for e in els:
        assert CLAIM[e.start:e.end] == e.text
    assert els[0].text == "An automatic focusing apparatus comprising"
    assert els[2].text == "a focusing mechanism"
    assert els[3].text.startswith("a speed setting unit")


def test_parse_claim_two_part_form_and_connectives():
    claim = ("1. A camera assembly comprising:\n a case;\n a circuit board,\n"
             "characterized in that the camera assembly further comprising:\n"
             "a heat sink in contact with the circuit board;\nand\nan insert in contact with the heat sink.")
    els = parse_claim(claim)
    texts = [e.text for e in els]
    assert "and" not in texts
    assert all("further comprising" != t for t in texts)
    parts = {e.text: e.part for e in els}
    assert parts["a heat sink in contact with the circuit board"] == "characterizing"
    assert parts["a case"] == "body"


def test_parse_claim_keeps_semicolons_inside_brackets():
    claim = "1. A device comprising: a part (made of steel; or of iron); and a lid."
    els = parse_claim(claim)
    assert [e.text for e in els[1:]] == ["a part (made of steel; or of iron)", "a lid"]


def test_amendment_alignment_ignores_rewording_and_finds_new_element():
    rejected = CLAIM
    granted = ("1. An automatic focusing apparatus comprising:\n"
               "a first focus detector for detecting a first focus evaluation value based on a phase difference;\n"
               "a focusing mechanism;\n"
               "a contrast detector for detecting a contrast of an object; and\n"
               "a speed setting unit that sets a driving speed for the focusing mechanism.")
    g = parse_claim(granted)
    al = {a.id: a.status for a in align(rejected, granted, g)}
    assert al["1[a]"] == "same"          # "that detects" became "for detecting"
    assert al["1[c]"] in ("new", "changed")  # the contrast detector
    assert amendment_elements(align(rejected, granted, g)) == ["1[c]"]


def test_paragraph_number_formats():
    assert parse_paragraph_numbers("30") == [30]
    assert parse_paragraph_numbers("30-41") == list(range(30, 42))
    assert parse_paragraph_numbers("[0021]-[0028]") == list(range(21, 29))
    assert parse_paragraph_numbers("[0067]") == [67]
    assert parse_paragraph_numbers("5A") == []


def test_sentences_respect_patent_abbreviations():
    text = "As shown in FIG. 1, the lens 105 moves. The motor drives it, e.g. by a gear. Done."
    spans = [text[a:b] for a, b in sentences(text)]
    assert spans == ["As shown in FIG. 1, the lens 105 moves.", "The motor drives it, e.g. by a gear.", "Done."]


def test_bm25_and_sentence_bm25_and_rrf():
    paras = [(1, "The housing holds a battery."), (2, "A phase difference sensor detects focus. The lens moves."),
             (3, "Unrelated text about packaging.")]
    assert BM25(paras).search("phase difference focus detector", k=1).paragraphs == [2]
    assert SentenceBM25(paras).search("phase difference", k=1).paragraphs == [2]
    fused = rrf(Ranked([1, 2, 3], [3, 2, 1]), Ranked([2, 1, 3], [3, 2, 1]))
    assert set(fused.paragraphs[:2]) == {1, 2} and fused.paragraphs[2] == 3


def test_chart_contract_repairs_and_anchors():
    els = parse_claim(CLAIM)
    reply = json.dumps({"read": "anticipated", "summary": "s", "rows": [
        {"element": "1[a]", "verdict": "Disclosed", "citations": [{"paragraph": "[0030]", "quote": "phase difference sensor"}],
         "analysis": "a", "missing": ""},
        {"element": "1[z]", "verdict": "disclosed", "citations": [], "analysis": "", "missing": ""},
        {"element": "1[b]", "verdict": "maybe", "citations": [{"paragraph": 31, "quote": ""}], "analysis": "", "missing": ""}]})
    fields, problems = parse_chart("Here is the chart:\n```json\n" + reply + "\n```", els)
    rows = {r["element"]: r for r in fields["rows"]}
    assert rows["1[a]"]["verdict"] == "disclosed" and rows["1[a]"]["citations"][0]["paragraph"] == 30
    assert rows["1[b]"]["verdict"] == "not_disclosed" and rows["1[b]"]["citations"] == []
    assert any("1[z]" in p for p in problems) and any("no row for 1[c]" in p for p in problems)
    anchor(fields["rows"], {30: "A phase difference sensor detects focus."})
    c = rows["1[a]"]["citations"][0]
    assert (c["start"], c["end"]) == (2, 25)


def test_writer_prompt_lists_each_paragraph_once():
    els = parse_claim(CLAIM)
    p = build_prompt(CLAIM, els, {"1[a]": [30, 31], "1[b]": [31]}, {30: "alpha", 31: "beta"}, "US1")
    assert p.count("[0031] beta") == 1 and "1[a]: [0030], [0031]" in p


def test_judge_parse_support_checks_and_checked_read():
    rows = [{"element": "1[a]", "text": "x", "paragraphs": [(30, "A phase difference sensor detects focus.")]},
            {"element": "1[b]", "text": "y", "paragraphs": [(31, "The lens moves.")]}]
    reply = json.dumps({"rows": [
        {"element": "1[a]", "verdict": "disclosed", "missing": "",
         "parts": [{"part": "sensor", "found": True, "quote": "phase difference sensor"}]},
        {"element": "1[b]", "verdict": "not_disclosed", "missing": "a focusing mechanism",
         "parts": [{"part": "mechanism", "found": True, "quote": "a mechanism that is not there"}]}]})
    v = parse_judge(reply, rows)
    assert v["1[a]"]["parts"][0]["grounded"] is True
    assert v["1[b]"]["parts"][0]["grounded"] is False
    chart = {"rows": [{"element": "1[pre]", "verdict": "disclosed", "citations": []},
                      {"element": "1[a]", "verdict": "disclosed", "citations": [{"paragraph": 30, "quote": "q"}]},
                      {"element": "1[b]", "verdict": "disclosed", "citations": [{"paragraph": 31, "quote": "q"}]}]}
    checks = {c["element"]: c for c in support_checks(chart, v)}
    assert checks["1[a]"]["status"] == "pass"
    assert checks["1[b]"]["status"] == "fail" and checks["1[b]"]["certainty"] == "Probable"
    read, final = checked_read(chart, v)
    assert read == "not_anticipated" and final["1[b]"] == "not_disclosed" and final["1[pre]"] == "disclosed"


def test_extract_json_handles_braces_in_strings():
    assert extract_json('note {"a": "x } y", "b": {"c": 1}} trailing') == {"a": "x } y", "b": {"c": 1}}


def test_judge_reply_with_a_corrected_second_answer_uses_the_complete_one():
    rows = [{"element": e, "text": "", "paragraphs": []} for e in ("1[pre]", "1[a]")]
    reply = ('{"rows":[{"element":"1[pre]","parts":[],"verdict":"suggested","missing":"x"}]}\n\n'
             'Wait, I need to cover all rows. Corrected full answer:\n\n'
             '{"rows":[{"element":"1[pre]","parts":[],"verdict":"disclosed","missing":""},'
             '{"element":"1[a]","parts":[],"verdict":"not_disclosed","missing":"y"}]}')
    v = parse_judge(reply, rows)
    assert set(v) == {"1[pre]", "1[a]"} and v["1[pre]"]["verdict"] == "disclosed"
