# Acceptance test on the live site

Driven by hand in a real browser (Chromium 152) on https://roboht.github.io/pinpoint/ on 2026-12-17, after the final deploy, at 1440 by 900 and at a phone width of 430 pixels. Every flow below passed.

| # | Flow | What was checked | Screenshot |
|---|---|---|---|
| 1 | Overview | Headline numbers load from evals.json; the hero card shows the featured citation passing every deterministic check and failing the support check, with the judge's parts | `01-overview-desktop.png` |
| 2 | Main call to action | "See a chart that passes every quote check and is still not right" opens the featured case's overclaimed chart; the read panel shows "The chart says Anticipated" beside "After the support check Not anticipated" | `02-charts-overclaim-desktop.png` |
| 3 | Open a citation | The side panel for 1[c] shows the chart's verdict struck through, the support check's "Not disclosed", the exact match of quote, locator and anchor, the judge's three parts with the missing one named, a judge quote marked as not in the cited paragraphs, and D1 [0050] with the quote highlighted at its offsets | `03-citation-panel-support-parts.png` |
| 4 | Switch to the rejected claim | Every row passes every check; the read is anticipated before and after the support check and matches the examiner; the Examiner column lists the examiner's paragraphs | `04-charts-rejected-matches-examiner.png` |
| 5 | Try it | "Load an example" puts a wrong paragraph and a stray "n" into a real chart; "Run the checks" runs the TypeScript verifier in the browser (21 results in 69 ms) and reports the wrong paragraph as a quote, locator and anchor failure with the fix "Cite paragraph [0027]" and the artifact as a Definite warning | `05-try-it-checks-in-browser.png` |
| 6 | Faults | Every fault kind with its counts, the clean chart result and a before and after example | `06-faults-desktop.png` |
| 7 | Evals | Every stage renders, including the model comparison, the operating points and the regression gate (17 of 17 rules hold) | `07-evals-operating-points.png` |
| 8 | Phone | No sideways scrolling (page width 415 in a 430 viewport); chart rows become cards with the support parts folded | `08-charts-overclaim-phone.png` |

The Skill and Method pages were opened as well: the Skill page renders SKILL.md and the recorded agent run with its tool calls, and Method renders without errors. The site's own headless suite (`npm run shots -- --axe` in `web/`) covers 15 views at two widths with no console errors, failed requests, horizontal overflow or serious accessibility findings.
