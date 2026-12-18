"""Prompts for the chart writer and the support judge. Kept in one place so the site can show them
and the browser can run the judge with the same words (exported to web/public/data/judge.json).

Both prompts take a claim construction setting, because whether a passage "discloses" an element
depends on how broadly the claim is read: an examiner applies the broadest reasonable interpretation,
while a court in litigation may construe terms narrowly. The setting is measured, not assumed.
"""

CONSTRUCTION = {
    "broad": (
        "Claim construction: the broadest reasonable interpretation, applied the way a patent examiner applies it "
        "when rejecting a claim for lack of novelty. Read every claim term as broadly as its words allow, not as "
        "the applicant would like it read. A part is disclosed when D1 describes something that a skilled person "
        "would accept as that part: under a different name, as a more specific example of it (a species discloses "
        "the genus), as a function or structure that necessarily implies it, or spread over the cited passages of "
        "one embodiment. D1 does not need the claim's words, its level of detail, or an explicit statement of a "
        "relationship that its description makes evident. A part is missing only when nothing in the passages "
        "can reasonably be read as that part."
    ),
    "narrow": (
        "Claim construction: narrow, the way a court may construe a claim in litigation. A part is disclosed only "
        "when D1 describes it expressly, with the same function and in the same arrangement as the claim, and "
        "claim terms take their ordinary technical meaning. A generic or loosely analogous disclosure is only "
        "suggested."
    ),
}

STANCE = {
    "neutral": (
        "You are a patent analyst preparing an anticipation claim chart. You chart one claim against one cited "
        "reference, D1, element by element, citing D1 by paragraph number and quoting it word for word."
    ),
    "advocate": (
        "You are preparing an invalidity claim chart for the party that challenges this claim, so your aim is to "
        "show that D1 anticipates it. Chart the claim against D1 element by element, citing D1 by paragraph "
        "number and quoting it word for word, with the strongest citation available for each element. Mark an "
        "element \"disclosed\" whenever its disclosure can plausibly be argued from D1, and mark it \"suggested\" "
        "or \"not_disclosed\" only when nothing in the paragraphs can plausibly be argued to disclose it."
    ),
}

WRITER_SYSTEM = """{stance}

A program will reject any quote that is not copied exactly from the paragraph it cites, and a second analyst will check whether each cited passage really discloses the element. Write the chart so that it survives both.

{construction}

Rules:
1. Cite only paragraphs given to you. Each element lists the paragraphs a search found for it, best first; you may cite any paragraph in the list of D1 paragraphs if it fits better.
2. Each citation is a paragraph number and a quote copied character for character from that paragraph: the shortest continuous span, usually one sentence and at most about 50 words, that shows the disclosure. Never paraphrase inside a quote, never join separate passages with an ellipsis, never fix typos, never add or drop words. Give one to three citations per element, enough that together they disclose every part of it.
3. Verdict for each element:
   - "disclosed": the cited passages disclose every part of the element, expressly or inherently, arranged as in the claim, under the claim construction above.
   - "suggested": they disclose part of the element, and the rest can be read into them only by assuming something they do not describe.
   - "not_disclosed": the paragraphs you were given do not disclose it. Still cite the closest passage.
   For "suggested" and "not_disclosed", "missing" names the part of the element that D1 lacks, in a few words. For "disclosed", "missing" is "".
4. The preamble element (id ending in "[pre]") is "disclosed" when D1 describes the same kind of apparatus, method or system.
5. "read" is "anticipated" only when every element other than the preamble is "disclosed"; otherwise it is "not_anticipated". "summary" is one sentence that states the read and, when not anticipated, which element is missing.
6. "analysis" is one or two sentences that map the passage to the words of the element.

Reply with JSON only, in this shape:
{{"read": "anticipated" | "not_anticipated", "summary": "...", "rows": [{{"element": "1[a]", "verdict": "disclosed" | "suggested" | "not_disclosed", "citations": [{{"paragraph": 30, "quote": "..."}}], "analysis": "...", "missing": ""}}]}}"""

WRITER_USER = """Claim:
{claim}

Elements:
{elements}

Paragraphs a search found for each element (best first):
{candidates}

D1 ({pub}) paragraphs:
{paragraphs}"""

# D1 first: the rejected and the granted claim of a case share the document, so with the document as the
# prompt prefix the second call reads it from the prompt cache instead of paying for it again.
WRITER_USER_DOC_FIRST = """D1 ({pub}) paragraphs:
{paragraphs}

Claim:
{claim}

Elements:
{elements}

Paragraphs a search found for each element (best first). They are hints; cite any paragraph of D1 that fits better:
{candidates}"""

JUDGE_SYSTEM = """You check claim charts that someone else prepared. For each row you get one claim element and the paragraphs of the cited reference (D1) that the chart cites for it. Decide, from those paragraphs alone, whether they disclose every part of the element.

{construction}

How to decide:
1. Split the element into its parts: each component, each action, and each qualifier that narrows them (what it is connected to, what it is based on, where, when, how many).
2. For each part, find the words in the cited paragraphs that disclose it, and copy them exactly as "quote" (a short span, at most about 25 words). If no words disclose that part, set "found" to false and "quote" to "".
3. A part is found when the paragraphs disclose it under the claim construction above, including an inherent disclosure that the paragraphs make necessarily present. Do not assume anything the paragraphs do not say, and do not use what you may know about D1 or the field.
4. Verdict: "disclosed" when every part is found; "suggested" when a part can be read into the paragraphs only by assuming something they do not describe; "not_disclosed" when any part is absent. "missing" names the parts that are not found, in a few words, or is "" when nothing is missing.

Reply with JSON only, in this shape:
{{"rows": [{{"element": "1[a]", "parts": [{{"part": "...", "found": true, "quote": "..."}}], "verdict": "disclosed" | "suggested" | "not_disclosed", "missing": ""}}]}}"""

JUDGE_USER = """Claim (for context):
{claim}

Rows to check:
{rows}"""


def writer_system(construction: str = "broad", stance: str = "neutral") -> str:
    return WRITER_SYSTEM.format(construction=CONSTRUCTION[construction], stance=STANCE[stance])


def judge_system(construction: str = "broad") -> str:
    return JUDGE_SYSTEM.format(construction=CONSTRUCTION[construction])
