"""Tests for the deterministic verifier (pinpoint/verify.py) on the shared fixtures.

tests/fixtures/verify_cases.json holds, per case, the inputs, hand written key expectations ("expect")
and the full expected results ("expected"). The TypeScript twin is held to the same "expected" by
web/src/verify/verify.test.ts, so both implementations return identical output.

After an intended change of behavior, rewrite "expected" from the Python implementation with
    python tests/test_verify.py --regen
then check the diff and run both test suites.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.normalize import QuoteForms, ParagraphForms, ladder, normalize, repair_artifacts  # noqa: E402
from pinpoint.verify import plabel, snippet, verify_chart  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures" / "verify_cases.json"
DATA = json.loads(FIXTURES.read_text(encoding="utf-8"))
CASES = DATA["cases"]


def _subset(want, got) -> bool:
    if isinstance(want, dict):
        return isinstance(got, dict) and all(k in got and _subset(v, got[k]) for k, v in want.items())
    return want == got


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_fixture_full_output(case):
    got = verify_chart(case["chart"], case["document"], case["elements"])
    assert got == case["expected"]


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_fixture_key_expectations(case):
    got = verify_chart(case["chart"], case["document"], case["elements"])
    for want in case["expect"]:
        assert any(_subset(want, r) for r in got), f"no result matches {want}"


def test_fixture_coverage_of_statuses_and_levels():
    seen = set()
    for case in CASES:
        for r in case["expected"]:
            seen.add((r["check"], r["status"], r["certainty"]))
            if r["check"] == "quote":
                seen.add(("match", r["details"].get("match")))
    for check in ("coverage", "quote", "locator", "anchor", "rollup", "duplicate"):
        assert (check, "pass", None) in seen
    for item in [("quote", "warn", "Definite"), ("quote", "warn", "Review"), ("quote", "fail", "Definite"),
                 ("locator", "fail", "Definite"), ("anchor", "fail", "Definite"), ("anchor", "warn", "Review"),
                 ("rollup", "fail", "Definite"), ("coverage", "fail", "Definite"), ("coverage", "warn", "Review"),
                 ("duplicate", "warn", "Review")]:
        assert item in seen, item
    for level in ("exact", "normalized", "artifact", "brackets", "ellipsis", "fuzzy", "not_found", "no_paragraph",
                  "no_quote"):
        assert ("match", level) in seen, level
    assert len(CASES) >= 40


def test_ids_and_order():
    order = ["coverage", "quote", "locator", "anchor", "rollup", "duplicate"]
    for case in CASES:
        got = case["expected"]
        checks = [order.index(r["check"]) for r in got]
        assert checks == sorted(checks)
        counters: dict[str, int] = {}
        for r in got:
            counters[r["check"]] = counters.get(r["check"], 0) + 1
            assert r["id"] == f"{'CQLARD'[order.index(r['check'])]}-{counters[r['check']]}"
            assert (r["status"] == "pass") == (r["certainty"] is None)


def test_one_quote_locator_anchor_result_per_citation():
    for case in CASES:
        n = sum(len(row.get("citations") or []) for row in case["chart"]["rows"])
        for check in ("quote", "locator", "anchor"):
            assert sum(1 for r in case["expected"] if r["check"] == check) == n, (case["name"], check)


def test_messages_are_single_sentences_without_dashes():
    for case in CASES:
        for r in case["expected"]:
            for field in ("issue", "fix"):
                text = r[field]
                assert "\u2014" not in text and "\u2013" not in text
                if text:
                    assert text.endswith("."), text


def test_offsets_are_valid_spans_of_the_cited_paragraph():
    for case in CASES:
        paras = {p["n"]: p["text"] for p in case["document"]["paragraphs"]}
        for r in case["expected"]:
            if r["check"] == "quote" and "span" in r["details"]:
                row = next(x for x in case["chart"]["rows"] if x.get("element") == r["element"])
                n = row["citations"][r["citation"]]["paragraph"]
                a, b = r["details"]["span"]
                assert 0 <= a < b <= len(paras[n])


# ---------------------------------------------------------------------------------------------- units

def test_plabel_and_snippet():
    assert plabel(30) == "[0030]"
    assert plabel(12345) == "[12345]"
    assert plabel("30") == "[?]"
    assert plabel(30.0) == "[0030]"
    assert snippet("one two three", 2) == "one two..."


def test_normalize_maps_back_to_original_offsets():
    text = "The device\u2019s \u201ctrust\u201d is a \ufb01lter \u2013 detec- tor"
    n = normalize(text)
    assert n.text == "The device's \"trust\" is a filter - detector"
    i = n.text.index("filter")
    a, b = n.span(i, i + len("filter"))
    assert text[a:b] == "\ufb01lter"
    i = n.text.index("detector")
    a, b = n.span(i, i + len("detector"))
    assert text[a:b] == "detec- tor"


def _reference_normalize(text: str, is_quote: bool = False):
    """The plain character by character algorithm that normalize() implements in bulk."""
    from pinpoint.normalize import BIT, WHITESPACE, _fold, _trim_quote_edges

    touched = [0] * len(text)
    a, b = 0, len(text)
    while a < b and text[a] in WHITESPACE:
        a += 1
    while b > a and text[b - 1] in WHITESPACE:
        b -= 1
    chars, pos = [], []
    for i in range(a, b):
        out, bit = _fold(text[i])
        if bit:
            touched[i] |= bit
        for ch in out:
            chars.append(ch)
            pos.append(i)
    c2, p2 = [], []
    for ch, p in zip(chars, pos):
        if ch == " " and (not c2 or c2[-1] == " "):
            touched[p] |= BIT["whitespace"]
            continue
        c2.append(ch)
        p2.append(p)
    if c2 and c2[-1] == " ":
        touched[p2[-1]] |= BIT["whitespace"]
        c2.pop()
        p2.pop()
    c3, p3 = [], []
    k, n = 0, len(c2)
    while k < n:
        if (c2[k] == "-" and k + 2 < n and c2[k + 1] == " " and c3 and "a" <= c3[-1] <= "z"
                and "a" <= c2[k + 2] <= "z"):
            touched[p2[k]] |= BIT["hyphenated_line_break"]
            touched[p2[k + 1]] |= BIT["hyphenated_line_break"]
            k += 2
            continue
        c3.append(c2[k])
        p3.append(p2[k])
        k += 1
    untrimmed = "".join(c3)
    untrimmed_steps = 0
    for t in touched:
        untrimmed_steps |= t
    if is_quote:
        c3, p3 = _trim_quote_edges(c3, p3, touched)
    steps = 0
    for t in touched:
        steps |= t
    return "".join(c3), p3, touched, steps, untrimmed, untrimmed_steps


def test_normalize_equals_the_character_by_character_reference():
    import random

    texts = [p["text"] for case in CASES for p in case["document"]["paragraphs"]]
    texts += [c.get("quote") or "" for case in CASES for row in case["chart"]["rows"]
              for c in row.get("citations") or [] if isinstance(c.get("quote"), str)]
    alphabet = (list("abcdeXYZ .,;:-()[]\"'019") + ["  ", "- ", "...", "\t", "\n", "\u00a0", "\u00ad", "\u200b",
                "\ufb01", "\u2019", "\u201c", "\u201d", "\u2013", "\u2014", "\u2026", "\u00b4", "\uff11", "\u2033",
                "\u3000", "detec- tor", " n ", "\\n"])
    rng = random.Random(5)
    for _ in range(3000):
        texts.append("".join(rng.choice(alphabet) for _ in range(rng.randint(0, 40))))
    for text in texts:
        for is_quote in (False, True):
            n = normalize(text, is_quote)
            assert (n.text, n.pos, n.touched, n.steps, n.untrimmed, n.untrimmed_steps) == \
                _reference_normalize(text, is_quote), repr(text)


def test_repair_artifacts():
    text, arts = repair_artifacts("analysis. n The Engine, o which\\nis")
    assert text == "analysis. The Engine, which is"
    assert [a["kind"] for a in arts] == ["literal_escape", "stray_letter", "stray_letter"]


def test_ladder_levels():
    pf = ParagraphForms.of(1, "When the risk engine 320 detects a threat, the server sends an update. The update is signed.")
    cases = {
        "When the risk engine 320 detects a threat": "exact",
        "When the risk engine 320 detects a threat,": "exact",
        "\u201cWhen the risk engine 320 detects a threat\u201d": "normalized",
        "sends an update. n The update": "artifact",
        "a threat. n The server": "fuzzy",
        "[w]hen the risk engine 320": "brackets",
        "When the risk engine ... sends an update": "ellipsis",
        "When the risk engine detects a threat, the server sends an update": "fuzzy",
        "when the risk engine 320 detects a threat": "normalized",
        "The server sends an update.": "normalized",
        "When the Risk engine 320 detects a threat": "fuzzy",
        "when the Risk engine 320 detects a threat": "fuzzy",
        "The engine encrypts the update": None,
    }
    for quote, level in cases.items():
        m = ladder(QuoteForms.of(quote), pf)
        assert (m.level if m else None) == level, quote


def test_first_letter_case_is_tried_last_at_the_normalized_level():
    pf = ParagraphForms.of(1, "When the risk engine 320 detects a threat, the server sends an update. The update is signed.")
    # capitalized mid sentence, with its trailing period: the edges kept win over the edges trimmed
    m = ladder(QuoteForms.of("The server sends an update."), pf)
    assert (m.level, m.normalizations, pf.raw[m.span[0]:m.span[1]]) == \
        ("normalized", ["first_letter_case"], "the server sends an update.")
    # the case as written wins over the first letter swapped, even when only the trimmed quote has it
    pf2 = ParagraphForms.of(2, "the update is signed, and The update is signed.")
    m = ladder(QuoteForms.of("the update is signed."), pf2)
    assert (m.level, m.normalizations, m.span) == ("normalized", ["edge_punctuation"], (0, 20))
    # what a quoter adds at the edges is dropped first, so the first letter is the trimmed quote's
    m = ladder(QuoteForms.of("\u2026the update is signed"), pf)
    assert m.normalizations == ["unicode_nfkc", "edge_ellipsis", "first_letter_case"]
    m = ladder(QuoteForms.of("(the update is signed"), pf)
    assert m.normalizations == ["edge_punctuation", "first_letter_case"]
    # only an ASCII letter that starts the quote counts; other case changes stay fuzzy
    pf3 = ParagraphForms.of(3, "Step 2: the update is signed. État")
    assert ladder(QuoteForms.of("2: The update is signed"), pf3).level == "fuzzy"
    assert ladder(QuoteForms.of("état"), pf3).level == "fuzzy"


def regenerate() -> None:
    for case in CASES:
        case["expected"] = verify_chart(case["chart"], case["document"], case["elements"])
    FIXTURES.write_text(json.dumps(DATA, ensure_ascii=True, indent=1) + "\n", encoding="utf-8")
    print(f"rewrote expected results for {len(CASES)} cases in {FIXTURES}")


if __name__ == "__main__":
    if "--regen" in sys.argv:
        regenerate()
    else:
        sys.exit(pytest.main([__file__, "-q"]))
