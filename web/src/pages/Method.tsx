import { CheckName } from "../components/badges.tsx";
import { FINE_URL, LICENSE_URL, Page, REPO_URL } from "../components/Layout.tsx";
import { CHECK_ORDER, CHECK_PROVES } from "../lib/format.ts";
import { href } from "../lib/router.ts";

const FAILS_WHEN: Record<string, string> = {
  coverage: "An element has no row, or a row names an element the claim does not have.",
  quote: "The quote is not in the cited paragraph, even after normalization.",
  locator: "The quote is in another paragraph (the fix names it) or nowhere in the document.",
  anchor: "The highlighted span is other text, such as a sentence that only starts with the quote's first words.",
  rollup: "The claim level read does not follow from the verdicts, a disclosed row has no citation, or a row that is not disclosed does not say what is missing.",
  duplicate: "A citation repeats within a row, or one quote carries three or more elements. Citing one sentence for two elements is normal, so that passes. This is a warning for review.",
  support: "The judge finds a part of the element that the cited passage does not disclose, and names it.",
};

const STAGES: Array<{ id: string; name: string; does: string; measure: string }> = [
  {
    id: "segmentation",
    name: "Parse the claim",
    does: "Splits claim 1 into the preamble 1[pre] and the elements 1[a], 1[b] and on, each with character offsets. In the EP two part form, “characterized in that” separates the known features from the new ones.",
    measure: "Share of the examiner's features matched by one element, and of elements matched by one feature.",
  },
  {
    id: "retrieval",
    name: "Retrieve paragraphs",
    does: "Ranks the paragraphs of D1 for each element with BM25, dense retrieval, their reciprocal rank fusion, and a reranker.",
    measure: "Recall at 1, 3, 5 and 10 of the paragraphs the examiner cited, and mean reciprocal rank.",
  },
  {
    id: "quotes",
    name: "Check quotes",
    does: "Runs the quote check on the quotes examiners wrote into their own rejections, to calibrate the normalization ladder.",
    measure: "Share of examiner quotes found at each rung of the ladder, and the share found nowhere.",
  },
  {
    id: "faults",
    name: "Verify",
    does: "Runs the deterministic checks on every citation of every chart. The same checks exist in Python for the pipeline and in TypeScript for this site.",
    measure: "Faults of each kind injected into clean charts and caught by the expected check, and false alarms on the clean charts.",
  },
  {
    id: "judge",
    name: "Judge support",
    does: "A model splits each element into its parts, finds the words in the cited paragraphs that disclose each part, and names the parts it cannot find.",
    measure: "Precision and recall of “not disclosed” on amended elements, recall of “disclosed” on the examiner's passages, cost and latency per model.",
  },
  {
    id: "overclaim",
    name: "Catch an overclaim",
    does: "Rewrites the pipeline's chart of each granted claim so that every amended element is disclosed, citing the closest real passage in D1 word for word at the right paragraph, then checks that chart like any other.",
    measure: "Overclaimed rows the support check flags, and charts whose read returns to not anticipated. No deterministic check can fail these charts, by design.",
  },
  {
    id: "endtoend",
    name: "Read the claim",
    does: "Derives the claim level read from the element verdicts and compares it with the examiner's outcome for both claims.",
    measure: "Rejected claims read as anticipated, granted claims read as not anticipated, and the gap found in the amended element.",
  },
];

export default function Method() {
  return (
    <Page
      title="Method"
      narrow
      lede="Where the data comes from, how the labels follow from what the examiner did, what each stage of the pipeline does and how it is measured, and where the approach stops."
    >
      <div className="prose">
        <h2>The data</h2>
        <p>
          The cases come from{" "}
          <a href={FINE_URL} target="_blank" rel="noopener noreferrer">
            FiNE-Patents
          </a>{" "}
          (Knappich et al., “Is It Novel and Why?”, SIGIR 2026, Bosch Research), published under{" "}
          <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer">
            CC BY 4.0
          </a>
          . Each case is a European patent application whose claim 1 an EPO examiner rejected for lack of novelty over one cited
          document, called D1. The examiner tied every feature of the claim to the paragraphs of D1 that disclose it. Each case
          also holds the claim 1 that the applicant later had granted over the same D1.
        </p>
        <p>
          Pinpoint uses the cases of the test split for which the full text of D1 is available. It keeps the rejected claim 1, the
          examiner's citations feature by feature, the granted claim 1 and the numbered paragraphs of D1. The only changes to the
          text are Unicode NFC normalization and the split of each claim into elements.
        </p>

        <h2>Labels from the examination</h2>
        <p>The labels come from what the examiner decided, not from anyone's opinion of a chart.</p>
        <ul>
          <li>
            <strong>Rejected claim 1 reads as anticipated.</strong> The examiner found every feature in D1. The gold paragraphs of
            an element are the D1 paragraphs the examiner cited for the features that overlap it.
          </li>
          <li>
            <strong>Granted claim 1 reads as not anticipated.</strong> The examiner allowed the amended claim over the same D1.
          </li>
          <li>
            <strong>The gap sits in the amended element.</strong> Pinpoint aligns the granted claim with the rejected one and finds
            the elements that carry the words the applicant added. When exactly one element carries them, its gold verdict is not
            disclosed, because it is the only place where the granted claim differs from a claim that D1 anticipates. Unchanged
            elements keep the gold paragraphs of the rejected element they repeat.
          </li>
        </ul>
        <p>
          So for every case there is a known right answer at two levels. The rejected claim should read as anticipated, the granted
          claim as not anticipated, and the chart of the granted claim should find its gap in the amended element.
        </p>

        <h2>Paragraph numbering in D1</h2>
        <p>
          Examiners cite D1 by paragraph number, so the charts do too, as in D1 ¶[0039]. For a US pre-grant publication, FiNE gives
          the description in publication order with one entry per numbered paragraph, so entry <em>i</em> is printed paragraph
          [<em>i</em>+1]. Checked against the numbered paragraphs on Google Patents, this held for 90 of 91 documents. For a
          European publication, the numbers are those of the numbered paragraphs in the EPO publication server's XML. Numbers are
          not always contiguous, because headings and claims are not numbered paragraphs.
        </p>

        <h2>The pipeline, stage by stage</h2>
        <p>
          Each stage is measured on its own, so that a regression points at the stage that caused it. The results are on the{" "}
          <a href={href("evals")}>Evals</a> page.
        </p>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Pipeline stages">
          <table className="dtable">
            <caption className="visually-hidden">Pipeline stages and how each is measured</caption>
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col">What it does</th>
                <th scope="col">Measured by</th>
              </tr>
            </thead>
            <tbody>
              {STAGES.map((s) => (
                <tr key={s.id}>
                  <th scope="row">
                    <a href={href("evals", { s: s.id })}>{s.name}</a>
                  </th>
                  <td>{s.does}</td>
                  <td>{s.measure}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          The chart itself is written by a model under a JSON contract, <code>pinpoint.chart/1</code>. Each row names an element, a
          verdict (disclosed, suggested or not disclosed), its citations with the paragraph number and the exact quote, a short
          analysis, and what D1 is missing when the verdict is not disclosed.
        </p>

        <h2>The checks</h2>
        <p>
          Six checks are deterministic. They prove their result from the text, so a failure is Definite. The support check is a
          model judgment with a named gap, so its failures are Probable. A duplicate citation is flagged for Review by a person.
        </p>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="The checks">
          <table className="dtable">
            <caption className="visually-hidden">The checks, what each proves and when it fails</caption>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">What it proves</th>
                <th scope="col">Fails when</th>
              </tr>
            </thead>
            <tbody>
              {CHECK_ORDER.map((k) => (
                <tr key={k}>
                  <th scope="row">
                    <CheckName kind={k} />
                  </th>
                  <td>{CHECK_PROVES[k]}</td>
                  <td>{FAILS_WHEN[k]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          The quote check climbs an explicit ladder and reports the rung it reached. An exact match comes first. Then a normalized
          match, after Unicode NFKC, collapsed whitespace, straight quotes, one kind of dash, rejoined hyphenated line breaks, and no
          soft hyphens, zero width characters or ligatures, with case kept. Then a match with extraction artifacts removed, such as
          a literal \n or a stray letter n that a broken line or a list bullet left between two clauses. The check names each
          artifact it removes. Then a match that undoes editorial square brackets, as in [T]he for a changed capital. Then the
          fragments around an ellipsis, found in order. Last, a fuzzy token alignment at 0.9 or above, reported as a warning that
          lists the tokens that differ.
        </p>

        <h2>Limits</h2>
        <ul>
          <li>
            The labels are indirect. An examiner cites the paragraphs that suffice, not every paragraph that discloses a feature, so
            a chart that cites another correct paragraph can count as a miss at the paragraph level.
          </li>
          <li>
            A granted claim is novel over D1, but the examiner may have weighed other documents too. An amendment can also add
            features to more than one element. Then no single element carries the gap, and the element level label is left out.
          </li>
          <li>
            The support judge is a model. Its verdicts are Probable, never Definite. It can miss a disclosure spread across
            paragraphs it was not shown, or one that only a figure makes clear.
          </li>
          <li>Pinpoint reads text only. Figures, formulas and tables in D1 are not used, although examiners often cite them.</li>
          <li>It checks novelty over one document. Inventive step, which combines documents, is out of scope.</li>
          <li>
            The text of D1 comes from a full text source and can differ from the printed publication in places, such as special
            characters and line breaks.
          </li>
          <li>Each evaluation states its sample size. Read small samples as indicative.</li>
        </ul>

        <h2>Independence</h2>
        <p>
          Pinpoint is an independent prototype built on public data. It is not affiliated with, endorsed by or connected to any
          company, any patent office or the authors of FiNE-Patents. Its charts are research output, not legal advice. The code and
          the data contracts are in the{" "}
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            GitHub repository
          </a>
          .
        </p>
      </div>
    </Page>
  );
}
