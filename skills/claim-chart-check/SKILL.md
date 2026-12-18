---
name: claim-chart-check
description: Check a patent claim chart citation by citation and return one consolidated issues table. Use whenever someone wants to verify an invalidity or infringement chart against a reference with numbered paragraphs, for example "check this chart", "are these citations right", "does D1 really disclose element 1[c]", or before a chart goes to a client or a court. Proves that each quote is verbatim at the cited paragraph, that each highlight is anchored on the quoted words, that the claim level read follows from the element reads, and judges whether each cited passage discloses every part of its element.
---

# Claim chart check

You check a chart that someone else prepared. You never rewrite the chart and never add evidence of your own. You report.

## Step 0: get the three inputs

1. **The claim** as plain text. Save it as `claim.txt`.
2. **The reference** as numbered paragraphs. For a US or EP publication run `python -m pinpoint fetch <publication number> > doc.json` (US from its Google Patents page, EP from the EPO publication server). If the user supplies the reference text instead, write it as `{"pub": "...", "title": "...", "source_url": "", "paragraphs": [{"n": 12, "text": "..."}]}` using the reference's own paragraph numbers.
3. **The chart** in the pinpoint.chart/1 shape: `{"schema": "pinpoint.chart/1", "case": "", "claim": "", "reference": "<pub>", "read": "anticipated" | "not_anticipated", "summary": "...", "rows": [{"element": "1[a]", "verdict": "disclosed" | "suggested" | "not_disclosed", "citations": [{"paragraph": 30, "quote": "..."}], "analysis": "...", "missing": ""}]}`. Element ids follow `python -m pinpoint` parsing: `1[pre]` for the preamble, then `1[a]`, `1[b]` in claim order. When converting a Word or spreadsheet chart, copy quotes character for character; a conversion that changes a quote would hide the very errors this check exists to find.

Ask the user for anything missing, then stop until they answer. Do not guess a paragraph number or a quote.

## Step 1: deterministic checks

Run `python -m pinpoint check chart.json doc.json claim.txt --json > checks.json`. These results are proofs, not opinions:
- **quote** (Q): the quote is in the cited paragraph, under an explicit normalization ladder. Extraction artifacts, such as a stray "n" left by a broken line break, are named.
- **locator** (L): when the quote is elsewhere, the paragraph it is really in; when it is nowhere, the quote is not in the reference.
- **anchor** (A): the highlight covers the quoted words, not another sentence that merely starts the same way.
- **rollup** (R): an "anticipated" read requires every non preamble element to be disclosed.
- **duplicate** (D) and **coverage** (C).

Report every fail and warn exactly as the tool states it, with the certainty the tool gives (Definite for proofs, Review where a person should look).

## Step 2: support judgment

For each row, read only the element and the paragraphs the chart cites for it. Do not use what you know about the reference or the field.
1. Split the element into its parts: each component, each action, and each qualifier that narrows them.
2. For each part, find the words in the cited paragraphs that disclose it. Quote them exactly, at most about 25 words. A part with no such words is missing.
3. Use the claim construction the user asked for. Default to the broadest reasonable interpretation, the way an examiner reads claims: D1 may use other words, and a specific example discloses the generic term, but nothing counts that the paragraphs do not describe.
4. Verdict: disclosed when every part is found; suggested when a part is only implied; not disclosed when a part is absent.

Where your verdict is weaker than the chart's, add a **support** (S) row: certainty **Probable** when a part is absent, **Review** when it is only implied. Where it is stronger, add a Review row. To run the same judgment with a model instead, add `--judge sonnet` to the Step 1 command.

## Output

One table and nothing else, sorted by check (C, Q, L, A, R, D, S) and then by ID:

| Check | ID | Location | Issue | Evidence | Certainty | Fix |
|---|---|---|---|---|---|---|

- Location is the element id and the citation number, for example `1[c], citation 2`.
- Issue and Fix are one sentence each. Evidence is the shortest snippet that identifies the problem.
- If nothing fails, say so in one sentence instead of the table.

## Guardrails
- Never invent a paragraph number, a quote, or a part of the reference.
- Never change the chart. If the user asks for a corrected chart, that is a separate task.
- State no legal conclusion about validity or infringement; the table reports whether the chart's citations hold up.
