# Pinpoint site

The site for Pinpoint, served from GitHub Pages at https://roboht.github.io/pinpoint/. Vite, React and TypeScript, no
router or chart library. It reads only the JSON files in `public/data/` (contract in `../DESIGN.md`).

## Commands

```sh
npm install
npm run dev        # http://localhost:5173/pinpoint/
npm run build      # type check (app, tests, config), then build to dist/ with base /pinpoint/
npm run preview    # serve dist/
npm run test       # vitest: components, data loading, parsers, and contract checks on public/data
npm run test:parity  # after an export: the TypeScript verifier reproduces every exported deterministic
                     # result exactly, which is what "Re-run the checks" on the Charts page shows
npm run shots      # build first; screenshots of every page at 1440 and 390 px into screenshots/,
                   # with console errors, failed requests, sideways overflow and layout shift
npm run shots -- --axe   # the same, plus the axe accessibility rules (serious and critical)
```

Deploy with `../scripts/deploy-pages.sh` (builds, then commits `dist/` to the `gh-pages` branch through a temporary
worktree and pushes; `--no-push` stops before the push).

## Pages

Hash routes, so deep links work on Pages: `#/` overview, `#/charts/<case>/<rejected|granted|overclaim>` with
`?el=1[a]&c=0` for an open citation or `?el=1[a]&p=39` for an examiner paragraph, `#/faults?k=<kind>`,
`#/evals?s=<stage>`, `#/try`, `#/method`, `#/skill`.

`overclaim` is the granted claim's chart with every amended element rewritten as disclosed, citing D1's closest real
passage (`charts.granted_overclaim`). A case without one shows the granted chart instead.

On the Charts page, a verdict that the support check lowers is shown struck through, followed by the verdict after
the check (`final.<chart>.verdicts`, else the stricter of the chart's and the judge's verdict). The claim level read
shows the chart's own read next to the read after the check, and the citation panel lists the judge's parts of the
element (`details.parts` of the support result). The case picker marks and filters cases by `rejected_correct`,
`granted_correct` and `gap_found`.

## Layout

- `src/pages/` one file per page; every page but the overview is loaded on demand.
- `src/components/` the chart table, issues table, citation panel, claim text, case picker, bar chart.
- `src/lib/` data loading (`data.ts`), routing, formatting, the Try it parsers, a port of the claim parser
  (`claims.ts`, held to `pinpoint/claims.py` by a test on every bundled claim), the support judge client (`judge.ts`).
- `src/verify/` the deterministic verifier, owned by its own workstream. The site calls `verifyChart` on the Try it
  page and for the in-browser re-run on the Charts page, and highlights quotes with the verifier's own matching ladder.
- `public/data/` written by the pipeline. Never edit it by hand.

## Data handling

- `index.json`, `evals.json` and `faults.json` load when a page needs them; a case file loads only when it is shown.
- `judge.json` and `skill.json` are optional. A build requests them only if they existed when it was built, so a
  missing file never shows up as a 404 in the console. Rebuild after adding one.
- Objects marked `"placeholder": true` get a visible sample data note.
- Every field added after the first contract (`final`, `outcome`, `charts.granted_overclaim`, support `details`,
  `claims.granted.examiner.elements`, fault example `paragraphs`) is optional: without it the page falls back to what
  it can derive, for example the Examiner column matches granted elements to rejected ones by their words.
- evals.json stages render generically. Cells are shown as written; numbers written as text ("41.0%", "$0.137") are
  right aligned and can be charted.

## The support judge on Try it

It calls `https://api.anthropic.com/v1/messages` from the browser with the visitor's own key (headers `x-api-key`,
`anthropic-version: 2023-06-01`, `anthropic-dangerous-direct-browser-access: true`), using the prompt, templates and
models in `judge.json`. The key lives in React state only: never stored, never in the address. The built page carries a
content security policy that allows no outside connection except that API.
