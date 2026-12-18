# Pinpoint design and data contracts

Pinpoint charts a patent claim against a cited reference and checks every citation twice: that the quote really sits at the cited paragraph, and that the cited passage really discloses the claim element. It is measured on real EPO examination outcomes (FiNE-Patents, CC BY 4.0).

This file is the contract between the Python pipeline (`pinpoint/`), the deterministic verifier (Python `pinpoint/verify.py` and its TypeScript twin `web/src/verify/`), and the site (`web/`). All JSON is UTF-8. Paragraph numbers are integers (30 for "[0030]"). Offsets are JavaScript string indices into the exact text given (the Python side must produce offsets that are valid in JavaScript: the texts are NFC normalized and the pipeline never emits astral plane characters, so Python `str` indices equal UTF-16 indices; the exporter asserts this).

## 1. Element (`pinpoint/claims.py`)

```json
{"id": "1[a]", "label": "a", "text": "a first focus detector that detects ...", "start": 48, "end": 129, "part": "body"}
```
`part` is `preamble`, `body` or `characterizing` (after "characterized in that" in the EP two part form). The preamble is always `1[pre]`. Offsets index the claim text.

## 2. Document (cited reference)

```json
{"pub": "US20080025717A1", "title": "Focusing device, ...", "source_url": "https://patents.google.com/patent/US20080025717A1/en",
 "numbering": "fine-order | eps",
 "paragraphs": [{"n": 1, "text": "1. Field of the Invention"}, {"n": 30, "text": "FIG. 1 is a block diagram ..."}]}
```
Paragraph numbers are not guaranteed to be contiguous.

## 3. Chart (`pinpoint.chart/1`)

```json
{
  "schema": "pinpoint.chart/1",
  "case": "EP12000049",
  "claim": "rejected",
  "reference": "US20080025717A1",
  "generator": {"name": "examiner-grounded | pipeline", "model": "claude-sonnet-5-5", "retrieval": "hybrid", "k": 6,
                "cost_usd": 0.0123, "latency_ms": 21000, "input_tokens": 9000, "output_tokens": 1400},
  "read": "anticipated",
  "summary": "One sentence that states the claim level read.",
  "rows": [
    {
      "element": "1[a]",
      "verdict": "disclosed",
      "citations": [{"paragraph": 30, "quote": "exact words from the paragraph", "start": 812, "end": 845}],
      "analysis": "One or two sentences mapping the passage to the element.",
      "missing": ""
    }
  ]
}
```
- `read`: `anticipated` or `not_anticipated`.
- `verdict`: `disclosed` (expressly or inherently disclosed), `suggested` (partly or only implicitly), `not_disclosed`.
- `citations[].start/end` are optional. When present they are the anchor, the highlighted span inside `paragraph`'s text. When absent the verifier anchors the quote itself.
- `missing`: what the reference lacks, required when the verdict is not `disclosed`.

## 4. Check result (`pinpoint.check/1`)

```json
{"id": "L-2", "check": "locator", "element": "1[b]", "citation": 0,
 "status": "fail", "certainty": "Definite",
 "issue": "The quote is in paragraph [0041], not [0040].",
 "evidence": "such as phase detection",
 "fix": "Cite paragraph [0041].",
 "details": {"found_in": [41]}}
```
- `check`: `coverage`, `quote`, `locator`, `anchor`, `rollup`, `duplicate`, `support`.
- `status`: `pass`, `warn`, `fail`. `certainty` (only for warn and fail): `Definite` (deterministic proof), `Probable` (model judgment with a named gap), `Review` (needs a person).
- IDs: prefix per check (`C`, `Q`, `L`, `A`, `R`, `D`, `S`) and a running number, sorted by check then element.
- The issue and the fix are one sentence each. `evidence` is the shortest identifying snippet.

### The checks

| Check | What it proves | Fails when |
|---|---|---|
| coverage | Every claim element has a row, and every row names a real element | an element is missing or a row is unknown |
| quote | The quote is verbatim in the cited paragraph, under an explicit normalization ladder: `exact`, then `normalized` (Unicode NFKC, whitespace, curly quotes, dash variants, soft hyphens, ligatures, a hyphenated line break "detec- tor", and what a quoter adds at the edges: enclosing quotation marks, an edge ellipsis, punctuation at the cut; case is kept, except the case of the quote's first letter, reported as `first_letter_case`, because a quote that starts mid sentence is often capitalized and one that starts a sentence lowercased), then `artifact` (an extraction artifact removed, for example a stray single letter token such as the "n" left by a broken line break, or a literal "\n"; warn), then `brackets` (square bracket alterations undone; warn), then `ellipsis` (fragments around "..." found in order; warn), then `fuzzy` (token alignment at or above 0.9 with case ignored, reported as warn with the differing tokens, where any other case change counts as a difference). `exact` and `normalized` pass, and every normalization applied is named. | the quote is not in the cited paragraph |
| locator | The cited paragraph is where the quote is | the quote is in a different paragraph (the fix names it) or nowhere in the document (fabricated) |
| anchor | The highlighted span is exactly the quote | the span is different text, in particular a span that shares only the first words with the quote (anchored on a different sentence) |
| rollup | The claim level read follows from the element verdicts: `anticipated` requires every non preamble element `disclosed`; `not_anticipated` requires at least one element `not_disclosed` or `suggested`; a `disclosed` row needs a citation; a row that is not `disclosed` needs `missing` | any of these is violated |
| duplicate | No citation repeats within a row, and no single quote is cited for three or more different elements (a claim chart may cite one sentence for two elements, so a quote shared by two passes) | a repeat within a row, or one quote cited for three or more elements, with one warning at each element after the second in claim order, naming them all: "The same quote is cited for 1[a], 1[b] and 1[c]." (warn, Review) |
| support | The cited passage discloses every part of the element (model judgment, `pinpoint/judge.py`) | the judge finds a named part missing |

## 5. Case bundle for the site (`web/public/data/cases/<id>.json`, `pinpoint.case/1`)

```json
{
  "schema": "pinpoint.case/1",
  "id": "EP12000049",
  "title": "Automatic focusing apparatus ...",
  "split": "test",
  "source": {"dataset": "FiNE-Patents", "license": "CC BY 4.0", "url": "https://github.com/boschresearch/fine-patents"},
  "reference": {"label": "D1", "pub": "US20080025717A1", "cited_as": "US 2008/025717 A1", "title": "...", "url": "..."},
  "document": { ...Document... },
  "claims": {
    "rejected": {
      "text": "1. An automatic focusing apparatus comprising: ...",
      "elements": [ ...Element... ],
      "examiner": {"outcome": "anticipated",
                   "elements": {"1[a]": {"paragraphs": [30], "quotes": ["such as phase detection"], "figures": ["1"]}}}
    },
    "granted": {
      "text": "...",
      "elements": [ ...Element... ],
      "amendment": {"1[e]": {"status": "changed", "added_words": ["contrast", "object"]}},
      "examiner": {"outcome": "not_anticipated", "amended_elements": ["1[a]", "1[e]", "1[f]", "1[g]"]}
    }
  },
  "charts": {"rejected": { ...Chart... }, "granted": { ...Chart... }},
  "checks": {"rejected": [ ...CheckResult... ], "granted": [ ...CheckResult... ]}
}
```

`web/public/data/index.json`:
```json
{"schema": "pinpoint.index/1", "generated": "2026-12-18T10:00:00Z",
 "cases": [{"id": "EP12000049", "title": "...", "reference": "US20080025717A1", "elements": 6,
            "amended": 4, "rejected_read": "anticipated", "granted_read": "not_anticipated",
            "rejected_correct": true, "granted_correct": true, "failures": 0, "featured": true}]}
```

Additions made once the pipeline ran (all optional for older files):
- `charts.granted_overclaim` and `checks.granted_overclaim`: the granted claim's chart with every amended element rewritten as disclosed, citing D1's closest real passage (scripts/run_overclaim.py).
- `final.<chart>`: `{"read", "verdicts": {element: verdict}, "chart_read"}`, the read after the support check (an element counts as disclosed only when the chart and the judge agree).
- `outcome`: `{"rejected_read_right", "granted_read_right", "gap_in_amended_element"}`.
- `claims.granted.examiner.elements`: examiner paragraphs inherited by granted elements that the amendment left unchanged, with `from_rejected_element`.
- Support results carry `details.chart_verdict`, `details.judge_verdict`, `details.missing` and `details.parts` (`{"part", "found", "quote", "grounded"}`).

`web/public/data/evals.json` (`pinpoint.evals/1`): `headline` (a list of `{label, value, detail}`), `stages` (each with `id`, `title`, `question`, `dataset`, `n`, `columns`, `rows`, an optional `chart` `{type, x, y}`, and `notes`; cells are strings or numbers), and `gate` (`{status, checked, rules: [{metric, op, threshold, value, ok}]}`). Built by `pinpoint/evals/report.py` from the files in `results/`.

`web/public/data/faults.json` (`pinpoint.faults/1`): `{"kinds": [{"kind": "wrong_paragraph", "title": "...", "seen_in_practice": "...", "expected_check": "locator", "n": 500, "caught": 500, "false_alarms_on_clean": 0, "example": {"case": "...", "element": "...", "before": Citation, "after": Citation, "result": CheckResult}}]}`.

## 6. Labels and evaluations

- Rejected claim 1: the examiner found every feature in D1. Element gold = D1 paragraphs of the FiNE features that overlap the element (`pinpoint/data/fine.py::gold_for_elements`). Claim gold = anticipated.
- Granted claim 1: allowed over the same D1, so claim gold = not anticipated. Elements that carry the amendment are found by `pinpoint/align.py`. When exactly one element carries it, that element's gold is not disclosed. Unchanged elements inherit the rejected claim's gold paragraphs.
- Stages measured: claim segmentation against the examiner's features, paragraph retrieval recall at k, the quote checker on the examiners' own quotes, the deterministic checks on injected faults and on clean charts, the support judge per element, and the claim level read end to end, with cost and latency per model.
