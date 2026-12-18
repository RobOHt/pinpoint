# Pinpoint

Patent claim charts where every citation is checked twice, and the checks are measured on real EPO examination outcomes.

**Live demo: https://roboht.github.io/pinpoint/**

![The overclaimed chart of EP22169483, where every quote is verbatim and the support check flags the amended element](docs/screenshot.png)

A claim chart maps every element of a patent claim to evidence in a cited reference, with a pinpoint citation for each quote. Pinpoint writes such charts and then checks each citation in two different ways. Deterministic checks prove that the quote is word for word at the paragraph it cites, that the highlight sits on the quoted words and not on another sentence that starts the same way, and that the claim level read follows from the element reads. An independent support judge, which sees only the element and the cited paragraphs, decides whether the passage discloses every part of the element and names the part that is missing.

The two checks exist because they fail differently. A quote can be verbatim, correctly located and still not support the element, for example a sentence about a fingerprint sensor cited for an ambient light sensor, and no check of quote existence can catch that. A model judgment, on the other hand, cannot prove that a quote is real. Pinpoint keeps the two apart and measures each one.

I built it as a working answer to Patlytics' AI Engineer posting, which asks for multi step LLM pipelines for claim analysis and prior art search with structured output contracts, an evals framework with golden datasets curated from real IP cases and continuous regression testing, and retrieval tuned to patent text. It is an independent prototype on public data and is not affiliated with Patlytics.

## What the site does

- **Charts.** 81 cases from the test split. Each one shows claim 1 as the examiner rejected it and as it was granted after amendment, charted against the same D1, element by element (1[pre], 1[a], ...), with the quote and its paragraph for every element, the verdict, a badge per check, and the paragraphs the examiner actually cited. Clicking a citation opens the D1 paragraph with the quote highlighted at its exact offsets. A third view shows the granted claim charted the way an overclaiming chart would chart it, every element disclosed with D1's closest real passage, and what the checks make of it.
- **Faults.** One card per failure class, each injected into charts built from the examiner's own citations, with the check that caught it.
- **Evals.** Every stage of the pipeline with its question, its data, its numbers and the regression gate.
- **Try it.** Paste a chart, pick a document, and the deterministic checks run in your browser. With your own Anthropic key you can run the support judge too; the key stays in memory.
- **Method** and **Skill**. How the labels are derived and what the numbers do not show, and the checker packaged as an Agent Skill with a recorded run of a general agent using it.

## How it works

| Stage | Input to output | How | Measured by |
|---|---|---|---|
| 1. Parse | claim text to elements 1[pre], 1[a], ... | deterministic: preamble up to the transition, then semicolons and line breaks outside brackets, the European "characterized in that" form | agreement with the features the examiner split the claim into |
| 2. Retrieve | element to candidate paragraphs of D1 | BM25 over sentences, two dense encoders (bge-base and the patent trained PaECTER), fused by reciprocal rank | recall at k of the paragraphs the examiner cited |
| 3. Write | claim, D1 and candidates to a chart | one model call under a JSON contract: verdict, paragraph, verbatim quote, analysis and what is missing per element; D1 goes first in the prompt so both claim versions of a case share a cached prefix | contract repairs, the checks below |
| 4. Verify | chart and D1 to check results | deterministic: quote ladder (exact, normalized, brackets, ellipsis, fuzzy) with named artifacts, locator, anchor, roll up, duplicates, coverage | injected faults, examiners' own quotes |
| 5. Judge | element and cited paragraphs only to a verdict per part | one independent model call per chart; the judge's own quotes are checked against the paragraphs | examiner citations accepted, amended elements flagged |
| 6. Roll up | verdicts to the claim read | an element counts as disclosed only when the chart and the judge agree | rejected claims read anticipated, granted claims not, gap found in the amended element |

Every model call is cached on disk by its exact prompt, so experiments rerun for free and every number on the site can be re-scored from the files in `results/`.

## The data and the labels

The cases come from [FiNE-Patents](https://github.com/boschresearch/fine-patents) (Knappich, Hätty, Razniewski and Friedrich, "Is It Novel and Why?", SIGIR 2026, data under CC BY 4.0): 3,163 European applications, 1,594 of them in the test split, whose claim 1 an EPO examiner rejected for lack of novelty over a cited document D1, with every claim feature tied to the D1 passages that disclose it, together with the claim 1 the applicant later had granted over the same D1. That pairing gives labels that come from real examination, not from me.

- The rejected claim is anticipated by D1, and the examiner's paragraphs are the gold evidence for each element.
- The granted claim is not anticipated by D1. The words the amendment added mark where D1 falls short, and when exactly one element carries the amendment, that element is the one D1 lacks.
- D1's paragraph numbers are the printed ones an examiner cites: from FiNE's own paragraph order for US publications (checked against Google Patents for 91 documents, right for 90), and from the EPO publication server's numbered XML for European ones.

## Results

All numbers are on FiNE-Patents' test split. Prompts and settings were tuned on 12 cases of its validation split only. The Evals page has every table with its notes, and `results/` has the files behind them.

**Overclaimed citations.** For each granted claim in the 80 case test sample (plus the featured case), the pipeline's own chart was rewritten so that every amended element is "disclosed", citing D1's closest real passage word for word at the right paragraph. These citations pass every deterministic check by construction (0 of 81 charts failed one), so this is the support judge's job alone.

| Judge | Overclaimed rows | Rows flagged | Single amendment charts caught | Cost per chart |
|---|---|---|---|---|
| Haiku 5.5 | 233 | 80.7% | 90.2% of 41 | $0.003 |
| Sonnet 5.5 | 233 | 88.0% | 95.1% of 41 | $0.029 |
| Opus 5.5 | 233 | 88.8% | 97.6% of 41 | $0.087 |

**The support judge alone.** 512 labeled pairs from 60 test cases, the same pairs for every judge. Examiner pairs pair an element with the D1 paragraphs the examiner cited for it (at most two); amended pairs pair the one amended element of a granted claim with the two closest D1 paragraphs.

| Judge | Construction | Examiner pairs flagged | Amended elements flagged | Judge quotes found in source | Cost per call | Latency per call |
|---|---|---|---|---|---|---|
| Haiku 5.5 | broad | 61.8% | 96.7% | 89.6% | $0.002 | 16 s |
| Sonnet 5.5 | broad | 58.1% | 93.3% | 97.5% | $0.017 | 10 s |
| Opus 5.5 | broad | 60.2% | 90.0% | 97.7% | $0.048 | 21 s |
| Sonnet 5.5 | narrow | 79.7% | 96.7% | 98.3% | $0.017 | 13 s |

**The whole pipeline**, both claim versions of the 80 sampled cases, the chart writer reading the whole document and the judge checking every row.

| Writer, judge | Cases | Rejected read anticipated, chart / checked | Granted read not anticipated | Gap found in the amended element | Elements the examiner accepted, flagged | Quotes verified | Cost per claim |
|---|---|---|---|---|---|---|---|
| Sonnet, Sonnet | 80 | 36.2% / 21.2% | 96.2% | 93.8% | 43.2% | 99.94% of 1,669 | $0.137 |
| Haiku, Sonnet | 80 | 28.7% / 21.2% | 97.5% | 92.5% | 45.1% | 99.95% of 2,010 | $0.043 |
| Opus, Opus | 40 | 32.5% / 25.0% | 100% | 92.5% | 42.8% | 100% of 1,021 | $0.325 |
| Sonnet, Sonnet, same 40 | 40 | 40.0% / 22.5% | 97.5% | 95.0% | 43.4% | 99.88% of 868 | $0.137 |

Every pairing lands in the same place on the claim reads, so the model mostly changes the cost: Haiku writing for a Sonnet judge costs a third as much, and Opus on both sides costs more than twice as much for no measurable gain. Sonnet took a median 34 s per claim to write and check; the other runs shared the machine with parallel experiments, so their latencies are not comparable.

**Where to set the bar.** The same runs under different rules for what counts as not disclosed.

| Rule | Elements the examiner accepted, flagged | Gap found in the amended element | Rejected claims read anticipated | Granted claims read not anticipated |
|---|---|---|---|---|
| The chart or the judge has any doubt (strict) | 43.2% | 93.8% | 21.2% | 96.2% |
| The judge has any doubt | 41.0% | 91.2% | 23.8% | 96.2% |
| Both have a doubt | 30.0% | 87.5% | 38.8% | 95.0% |
| Either finds a part absent | 26.5% | 80.0% | 46.2% | 90.0% |
| Both find a part absent | 6.9% | 52.5% | 76.2% | 66.2% |

**Deterministic checks.** On 860 charts built only from the examiners' own citations (4,029 citations) no check failed, and every injected fault was caught at the spot it was injected: wrong paragraph (860 of 860), highlight on another sentence (841 of 841), extraction artifact (833 of 833), fabricated quote (860 of 860), contradictory claim read (858 of 858), repeated citation (860 of 860), while a benign line break hyphen passed every check (859 of 859). All 855 injected unsupported passages pass every deterministic check, as they must, which is why the judge exists. The Python verifier and its TypeScript twin in the browser gave identical results on 9,908 charts (187,748 check results).

**Examiners' own quotes.** Of 3,620 quotes examiners wrote into the rejections, 44.9% are verbatim in the cited paragraph, 10.5% after named normalizations, 6.3% as fragments around an ellipsis, 8.7% near verbatim, 4.2% in a different paragraph than cited, and 25.4% are not in D1 at all, mostly paraphrase.

**Retrieval.** 979 elements from 300 test cases; recall at k is the share of elements with a paragraph the examiner cited in the top k (a lower bound, since an uncited paragraph is unjudged).

| Method | Recall@1 | Recall@5 | Recall@20 | MRR |
|---|---|---|---|---|
| BM25 | 13.4% | 35.0% | 69.8% | 0.251 |
| BM25, best sentence | 12.4% | 33.6% | 69.0% | 0.239 |
| Dense, bge-base | 13.4% | 39.0% | 70.2% | 0.264 |
| Dense, PaECTER (patent citations) | 11.7% | 32.1% | 66.9% | 0.226 |
| Hybrid, BM25 and bge | 15.4% | 41.5% | 74.9% | 0.280 |
| Hybrid, three way | 15.8% | 41.0% | 75.0% | 0.284 |
| Random order | 2.9% | 12.6% | 39.7% | |

A model reranking the hybrid top 20 helped where the web trained cross encoder had not: Haiku 5.5 reached 52.1% recall at 5 against 42.2% for the hybrid alone on the same 192 elements (60 of these cases), at $0.0016 per element.

**Claim segmentation.** The deterministic parser matches 86.0% of the 8,486 features examiners split 1,590 claims into, one to one.

## What I learned

1. **Verbatim is not support.** An overclaimed citation is real, correctly located and quoted word for word, so a metric of quote existence scores it perfect. Only a judgment of the passage against the element catches it, and the judge's own quotes then need the same deterministic check, because a cheap judge invents some of them (Haiku's quotes were not in the source 10.4% of the time, Sonnet's 2.5%).
2. **Models read claims more narrowly than a first office action.** Given the examiner's own paragraphs, every judge flagged about 60% of the examiner's mappings, with specific reasons (a buffer length is not a receiving rate; pilot codes shared by every cell are not unique to the apparatus). Swapping Haiku, Sonnet and Opus barely moved that number, the construction setting moved it most, so the bar is a product decision. The site lays it out as operating points, the way an evidence threshold would.
3. **Context beat retrieval for a single reference.** The median D1 is about 12k tokens. Giving the writer the whole document, first in the prompt so both claim versions of a case reuse the cached prefix, did better on the validation cases than giving it retrieved paragraphs, and retrieval stays useful as hints and for long documents.
4. **Patent retrieval rewards fusion, and training granularity matters.** Fusing BM25 with a general passage embedder beat either alone; PaECTER, trained on citations between whole patents, was worse at finding the paragraph; a web trained cross encoder lowered recall in a pilot.
5. **Contracts need repair logs.** Models sometimes answer twice in one reply ("Wait, I need to cover all rows"), which a parser that takes the first JSON object silently truncates; the parser takes the most complete object and records the repair.

## How it was tested

- `pytest` runs the Python suites: the claim parser, amendment alignment, retrieval, the chart and judge contracts (including a model that answers twice in one reply), and the verifier on 40+ shared fixtures.
- The TypeScript verifier that runs in the browser is held to the same fixtures (`node --experimental-strip-types --test web/src/verify/verify.test.ts`), so the site and the pipeline give identical results.
- `npm test` in `web/` runs the site's component tests.
- Every page was driven in a real browser on the live site at desktop and phone widths, including the overclaimed chart, a citation's support parts and Try it with a chart that has two planted faults. The walkthrough and screenshots are in [docs/uat](docs/uat).
- The site's headless suite checks 15 views at two widths for console errors, failed requests, overflow and accessibility, and a parity test confirms the browser verifier reproduces every exported check result (81 of 81 cases).

## Run it locally

```bash
python -m venv .venv && .venv/Scripts/pip install -e ".[retrieval,dev]"   # Windows paths; use .venv/bin on macOS and Linux
bash scripts/get_fine.sh                       # FiNE-Patents into data/cache (about 150 MB)
pytest -q
python scripts/run_segmentation_eval.py        # stage 1, no model needed
python scripts/run_retrieval_eval.py --cases 300
python scripts/run_fault_suite.py              # stage 4 on injected faults
python scripts/run_pipeline.py --split test --n 80 --config "sonnet+sonnet/broad" --tag final
python scripts/run_overclaim.py --run sonnet+sonnet_broad_final --judge sonnet
python scripts/score_pipeline.py --split test --sample results/samples/test_80_seed11.json
python scripts/export_site.py --run sonnet+sonnet_broad_final
cd web && npm install && npm run dev
```

Model calls go through the Claude Code CLI in headless mode (`claude -p`), which is how the recorded runs were made, or through the Anthropic API when `ANTHROPIC_API_KEY` is set. One command charts and checks any test case: `python -m pinpoint case EP14002581 --claim granted`. Checking a chart of your own needs no model at all: `python -m pinpoint check chart.json doc.json claim.txt`.

## Repository layout

```
pinpoint/            the pipeline: claims, align, retrieve, chart, verify, judge, pipeline, prompts
pinpoint/data        FiNE-Patents loader, D1 documents with printed paragraph numbers
pinpoint/sources     Google Patents and EPO publication server readers
pinpoint/llm         Claude CLI and API callers with the on-disk cache
pinpoint/evals       metrics and the evals report with its gate
scripts/             every experiment, the site export and the deploy
skills/              the claim-chart-check Agent Skill
results/             run outputs and metrics, committed so every number can be re-scored
web/                 the site (React, Vite), with the browser twin of the verifier in web/src/verify
tests/               pytest suites and the shared verifier fixtures
```

## Limits

- The labels say what D1 does not disclose only for the claim as a whole. When several elements carry the amendment, the element level truth is unknown, so those cases count only at the claim level.
- Examiners cite what is enough to reject, so an uncited paragraph is unjudged rather than wrong, and recall against the examiner's paragraphs is a lower bound.
- Figures are out of scope: some examiner mappings rest on figures that the text only names, which the text only pipeline cannot see.
- The cases are novelty rejections at the EPO, mostly in electronics and software. Obviousness combinations, infringement charts against product documents, sequence and chemical claims, and US claim construction practice are not covered by these numbers, although the checks themselves apply to any chart with numbered sources.
- 80 cases give clear differences between configurations but wide intervals on small ones.

## License

Code under MIT. The cases and labels are from FiNE-Patents under CC BY 4.0; patent text comes from public publications via Google Patents and the EPO publication server.
