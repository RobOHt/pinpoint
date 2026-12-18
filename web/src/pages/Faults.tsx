import { Fragment, useEffect, useMemo } from "react";
import type { CheckResult, Citation, DocumentData, Status } from "../verify/types.ts";
import { CertaintyBadge, CheckName, PlaceholderNote, StatusBadge } from "../components/badges.tsx";
import { IconExternal } from "../components/icons.tsx";
import { Page } from "../components/Layout.tsx";
import { ErrorState, Loading } from "../components/states.tsx";
import { loadCase, loadEvals, loadFaults, loadIndex, paths, useResource } from "../lib/data.ts";
import { CHECK_ORDER, checkLabel, formatDate, formatInt, formatPercent, isModelCheck, pad4, pinpoint, plural } from "../lib/format.ts";
import { analyzeCitation, excerptWindows, MarkedParagraph } from "../lib/highlight.tsx";
import { chartHref, href, useRoute } from "../lib/router.ts";
import type { CaseBundle, CleanChartsSummary, EvalsFile, FaultExample, FaultKind, FaultsFile } from "../lib/schema.ts";
import { JUDGE_STAGES, stageHref } from "../lib/stages.ts";
import { diffWords, truncate } from "../lib/text.ts";

/** A fault the check must flag, or a benign variation it must accept. */
function isBenign(f: FaultKind): boolean {
  return f.expected_status === "pass";
}

function rate(f: FaultKind): number | null {
  return typeof f.caught === "number" && f.n > 0 ? f.caught / f.n : null;
}

function formatRate(r: number | null): string {
  if (r === null) return "";
  return formatPercent(r, r === 1 || r === 0 ? 0 : 1);
}

const STATUS_WORD: Record<Status, string> = { fail: "fail", warn: "warn", pass: "pass" };

function expectation(f: FaultKind): string {
  if (!f.expected_status) return "";
  if (f.expected_status === "pass") return "Must pass, with no alarm.";
  const certainty = f.expected_certainty ? `, ${f.expected_certainty}` : "";
  return `Must ${STATUS_WORD[f.expected_status]}${certainty}.`;
}

function epoRegister(caseId: string): string {
  return `https://register.epo.org/application?number=${encodeURIComponent(caseId)}&lng=en`;
}

function highlightedText(doc: DocumentData | null, c: Citation): string | null {
  if (!doc || typeof c.start !== "number" || typeof c.end !== "number") return null;
  const p = doc.paragraphs.find((x) => x.n === c.paragraph);
  if (!p || c.start < 0 || c.end > p.text.length || c.end <= c.start) return null;
  return p.text.slice(c.start, c.end);
}

/** The paragraphs an example refers to, as a document: from the example itself, else from the case file. */
export function exampleDocument(example: FaultExample, bundle?: CaseBundle | null): DocumentData | null {
  const entries = Object.entries(example.paragraphs ?? {})
    .map(([n, text]) => ({ n: parseInt(n, 10), text }))
    .filter((p) => Number.isInteger(p.n) && typeof p.text === "string")
    .sort((a, b) => a.n - b.n);
  if (entries.length) {
    const pub = example.reference ?? bundle?.reference?.pub ?? "D1";
    return { pub, title: "", source_url: "", paragraphs: entries };
  }
  return bundle?.document ?? null;
}

/** The cited paragraph around the citation's highlight, with the quote marked, and what the highlight shows. */
function InContext({ cite, doc, label }: { cite: Citation; doc: DocumentData; label: string }) {
  const para = doc.paragraphs.find((p) => p.n === cite.paragraph);
  const analysis = analyzeCitation(cite, para, doc, label);
  if (!para) return analysis.note ? <p className={`ba__note tone--${analysis.tone}`}>{analysis.note}</p> : null;
  const windows = excerptWindows(
    para.text,
    analysis.highlights.map((h) => [h.start, h.end] as [number, number]),
  );
  return (
    <>
      <div className="ba__para">
        <span className="ba__para-n mono" aria-hidden="true">
          [{pad4(para.n)}]
        </span>
        <p className="ba__para-text doc-text">
          <span className="visually-hidden">Paragraph [{pad4(para.n)}] of {label}, around the highlight. </span>
          {windows.map(([a, b], i) => (
            <Fragment key={a}>
              {(i > 0 || a > 0) && <span className="ba__gap">… </span>}
              <MarkedParagraph text={para.text} highlights={analysis.highlights} start={a} end={b} />
              {i === windows.length - 1 && b < para.text.length && <span className="ba__gap"> …</span>}
            </Fragment>
          ))}
        </p>
      </div>
      {analysis.note && <p className={`ba__note tone--${analysis.tone}`}>{analysis.note}</p>}
    </>
  );
}

function Side({
  label,
  cite,
  other,
  after,
  doc,
  refLabel,
}: {
  label: string;
  cite: Citation;
  other: Citation;
  after?: boolean;
  doc: DocumentData | null;
  refLabel: string;
}) {
  const paraChanged = cite.paragraph !== other.paragraph;
  const parts = after && cite.quote !== other.quote ? diffWords(other.quote, cite.quote) : null;
  // A quote that shares little with the original was replaced, and a word diff of it is only noise.
  const kept = parts ? parts.filter((p) => p.type === "same").reduce((n, p) => n + p.text.trim().length, 0) : 0;
  const replaced = !!parts && kept < 0.5 * cite.quote.replace(/\s+/g, "").length;
  const quoteParts = parts && !replaced ? parts : null;
  // The highlight moved within the same quote and paragraph: the anchor fault.
  const anchorMoved = (cite.start !== other.start || cite.end !== other.end) && cite.quote === other.quote && !paraChanged;
  const withContext = !!doc?.paragraphs.some((p) => p.n === cite.paragraph);
  const shown = withContext ? null : highlightedText(doc, cite);
  return (
    <div className={`ba__side${after ? " ba__side--after" : ""}`}>
      <p className="ba__label">{label}</p>
      <p className={`ba__pin mono${after && paraChanged ? " is-changed" : ""}`}>
        {pinpoint(refLabel, cite.paragraph)}
        {replaced && <span className="tag tag--fail">Replaced</span>}
      </p>
      <blockquote className="ba__quote doc-text">
        <span className="visually-hidden">Quote. </span>
        {quoteParts
          ? quoteParts.map((p, i) =>
              p.type === "same" ? (
                <span key={i}>{p.text}</span>
              ) : p.type === "add" ? (
                <ins key={i} className="diff-add">
                  {p.text}
                </ins>
              ) : (
                <del key={i} className="diff-del">
                  {p.text}
                </del>
              ),
            )
          : cite.quote}
      </blockquote>
      {typeof cite.start === "number" && typeof cite.end === "number" && (
        <p className={`ba__span${after && anchorMoved ? " is-changed" : ""}`}>
          Highlight at characters {formatInt(cite.start)} to {formatInt(cite.end)}
          {shown !== null && shown !== cite.quote && <>, which shows “{truncate(shown, 160)}”</>}.
        </p>
      )}
      {withContext && doc && <InContext cite={cite} doc={doc} label={refLabel} />}
    </div>
  );
}

function Result({ result, fault }: { result: CheckResult; fault: FaultKind }) {
  const verb = result.status === "fail" ? "fails" : result.status === "warn" ? "warns" : "passes";
  const other = result.check !== fault.expected_check;
  return (
    <div className="result">
      <div className="result__head">
        <StatusBadge status={result.status}>
          {checkLabel(result.check)} check {verb}
        </StatusBadge>
        <span className="mono small">{result.id}</span>
        {result.certainty && <CertaintyBadge certainty={result.certainty} />}
      </div>
      {result.issue && <p className="result__body">{result.issue}</p>}
      {result.fix && (
        <p className="result__fix">
          <span className="label">Fix</span> {result.fix}
        </p>
      )}
      {other && (
        <p className="result__fix">
          The {checkLabel(result.check).toLowerCase()} check {verb} on the faulty citation, so only the{" "}
          {checkLabel(fault.expected_check).toLowerCase()} check can catch this fault.
        </p>
      )}
    </div>
  );
}

function Example({ example, fault, known }: { example: FaultExample; fault: FaultKind; known: boolean }) {
  // Examples carry their paragraphs; an older file without them falls back to the case file when the site has it.
  const needCase = known && !Object.keys(example.paragraphs ?? {}).length;
  const bundle = useResource(needCase ? paths.case(example.case) : null, () => loadCase(example.case));
  const doc = useMemo(() => exampleDocument(example, bundle.data), [example, bundle.data]);
  const refLabel = bundle.data?.reference?.label || "D1";
  const reference = example.reference ?? bundle.data?.reference?.pub;
  return (
    <div className="fault__example">
      <h3 className="fault__example-title">
        Example from{" "}
        {known ? (
          <a href={chartHref(example.case, "rejected")} className="mono">
            {example.case}
          </a>
        ) : (
          <a href={epoRegister(example.case)} target="_blank" rel="noopener noreferrer" className="mono link-ext">
            {example.case}
            <IconExternal size={12} />
          </a>
        )}
        , element <span className="mono">{example.element}</span>
        {reference && (
          <>
            , cited against D1{" "}
            <a
              href={`https://patents.google.com/patent/${encodeURIComponent(reference)}/en`}
              target="_blank"
              rel="noopener noreferrer"
              className="mono link-ext"
            >
              {reference}
              <IconExternal size={12} />
            </a>
          </>
        )}
      </h3>
      {example.element_text && (
        <p className="fault__el">
          <span className="claim-el__tag fault__el-tag">{example.element}</span>
          <span className="doc-text">{example.element_text}</span>
        </p>
      )}
      {example.change && <p className="fault__change">{example.change}</p>}
      <div className="ba">
        <Side label="Before, clean" cite={example.before} other={example.after} doc={doc} refLabel={refLabel} />
        <Side
          label={isBenign(fault) ? "After, varied" : "After, fault injected"}
          cite={example.after}
          other={example.before}
          after
          doc={doc}
          refLabel={refLabel}
        />
      </div>
      {example.result && <Result result={example.result} fault={fault} />}
    </div>
  );
}

function FaultCard({ fault, knownCases, judgeLink }: { fault: FaultKind; knownCases: Set<string>; judgeLink: string }) {
  const r = rate(fault);
  const benign = isBenign(fault);
  const model = isModelCheck(fault.expected_check);
  return (
    <article className="fault" id={`fault-${fault.kind}`} aria-labelledby={`fault-${fault.kind}-h`}>
      <header className="fault__head">
        <div>
          <h2 id={`fault-${fault.kind}-h`} className="fault__title">
            {fault.title}
          </h2>
          <p className="fault__kind mono">{fault.kind}</p>
          <p className="fault__seen">
            <strong>Seen in practice.</strong> {fault.seen_in_practice}
          </p>
        </div>
        <div className="fault__expect">
          <span className="field-label">Expected check</span>
          <CheckName kind={fault.expected_check} />
          <p className="fault__expect-note">
            {expectation(fault)} {model ? "A model judgment." : "Deterministic."}
          </p>
        </div>
      </header>
      <dl className="stats">
        <div>
          <dt>Injected</dt>
          <dd>{formatInt(fault.n)}</dd>
          {!!fault.skipped && <dd className="stats__note">{formatInt(fault.skipped)} skipped, no place to inject</dd>}
        </div>
        <div>
          <dt>{benign ? "Passed as expected" : "Caught"}</dt>
          <dd>{typeof fault.caught === "number" ? formatInt(fault.caught) : <span className="stats__na">Judge evaluation</span>}</dd>
        </div>
        <div>
          <dt>{benign ? "Rate" : "Recall"}</dt>
          <dd>
            {r === null ? <span className="stats__na">{fault.n ? "Judge evaluation" : "Not run"}</span> : formatRate(r)}
            <span className="stats__bar" aria-hidden="true">
              <span style={{ width: `${(r ?? 0) * 100}%` }} />
            </span>
          </dd>
        </div>
        <div>
          <dt>False alarms on clean charts</dt>
          <dd>
            {typeof fault.false_alarms_on_clean === "number" ? formatInt(fault.false_alarms_on_clean) : <span className="stats__na">Judge evaluation</span>}
          </dd>
        </div>
      </dl>
      {fault.caught === null ? (
        <p className="fault__elsewhere">
          {typeof fault.deterministic_pass === "number" ? (
            <>
              Every deterministic check passed {formatInt(fault.deterministic_pass)} of the {formatInt(fault.n)} injected citations, as it
              should, because each quote is real and in place.{" "}
            </>
          ) : null}
          The {checkLabel(fault.expected_check).toLowerCase()} check is {model ? "a model judgment" : "measured separately"}, so its
          catch rate and false alarms come from the <a href={judgeLink}>support judge evaluation</a>.
        </p>
      ) : (
        fault.note && <p className="fault__note">{fault.note}</p>
      )}
      {fault.example ? (
        <Example example={fault.example} fault={fault} known={knownCases.has(fault.example.case)} />
      ) : (
        <div className="fault__example">
          <p className="muted small">No example recorded yet.</p>
        </div>
      )}
    </article>
  );
}

function CleanCharts({ clean }: { clean: CleanChartsSummary }) {
  const checks = CHECK_ORDER.filter((c) => c in clean.fails || c in clean.warns);
  const dup = clean.warns.duplicate ?? 0;
  return (
    <section className="clean card" aria-labelledby="clean-h">
      <h2 id="clean-h" className="clean__title">
        Clean charts
      </h2>
      <p className="clean__text">
        {plural(clean.charts, "chart")} with {plural(clean.citations, "citation")}, built from the examiner's own citations, so every
        quote is real and in place.{" "}
        {clean.charts_with_a_fail === 0 ? "No check failed on any of them." : `${plural(clean.charts_with_a_fail, "chart")} had a failing check.`}
        {dup > 0 && (
          <>
            {" "}
            The duplicate check raised {formatInt(dup)} warnings for review, because examiners often cite one passage for several
            features.
          </>
        )}
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Check results on the clean charts">
        <table className="dtable clean__table">
          <caption className="visually-hidden">Check results on the clean charts</caption>
          <thead>
            <tr>
              <th scope="col">Result</th>
              {checks.map((c) => (
                <th key={c} scope="col" className="num">
                  {checkLabel(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Fails</th>
              {checks.map((c) => (
                <td key={c} className="num">
                  {formatInt(clean.fails[c] ?? 0)}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row">Warnings</th>
              {checks.map((c) => (
                <td key={c} className="num">
                  {formatInt(clean.warns[c] ?? 0)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Setup({ data }: { data: FaultsFile }) {
  const when = formatDate(data.generated);
  return (
    <div className="faults-setup">
      <dl className="stage__meta">
        {data.dataset && (
          <div>
            <dt>Dataset</dt>
            <dd>{data.dataset}</dd>
          </div>
        )}
        {typeof data.seed === "number" && (
          <div>
            <dt>Seed</dt>
            <dd className="mono">{data.seed}</dd>
          </div>
        )}
        {when && (
          <div>
            <dt>Run</dt>
            <dd>{when}</dd>
          </div>
        )}
      </dl>
      {typeof data.cases === "number" && typeof data.charted === "number" && (
        <p>
          Of the {formatInt(data.cases)} cases, {formatInt(data.charted)} have an examiner citation for every element of claim 1,
          which a clean chart needs.{data.documents_missing ? ` ${plural(data.documents_missing, "case")} had no D1 text.` : ""} Faults
          are placed at random with a fixed seed, so the run repeats exactly.
        </p>
      )}
    </div>
  );
}

export default function Faults() {
  const faults = useResource(paths.faults, loadFaults);
  const index = useResource(paths.index, loadIndex);
  const evals = useResource(paths.evals, loadEvals);
  const judgeLink = stageHref(evals.data as EvalsFile | undefined, JUDGE_STAGES);
  const route = useRoute();
  const focus = route.query.get("k");
  const knownCases = new Set((index.data?.cases ?? []).map((c) => c.id));

  useEffect(() => {
    if (faults.status !== "ready" || !focus) return;
    document.getElementById(`fault-${focus}`)?.scrollIntoView({ block: "start" });
  }, [faults.status, focus]);

  return (
    <Page
      title="Faults"
      lede="Each kind of citation fault is injected into clean charts built from the examiner's own citations. The expected check has to catch it, benign variations have to pass, and no check may fail on the clean charts."
    >
      {faults.status === "loading" && <Loading lines={10} />}
      {faults.status === "error" && <ErrorState title="The fault results could not be loaded" error={faults.error} onRetry={faults.retry} />}
      {faults.status === "ready" && (
        <>
          {faults.data.placeholder && (
            <PlaceholderNote>The counts and examples on this page are placeholders until the fault injection runs.</PlaceholderNote>
          )}
          <Setup data={faults.data} />
          <div className="table-scroll faults-summary" tabIndex={0} role="region" aria-label="Fault kinds">
            <table className="dtable">
              <caption className="visually-hidden">Fault kinds and how often the expected check caught them</caption>
              <thead>
                <tr>
                  <th scope="col">Fault</th>
                  <th scope="col">Expected</th>
                  <th scope="col" className="num">
                    Injected
                  </th>
                  <th scope="col" className="num">
                    Caught
                  </th>
                  <th scope="col" className="num">
                    Rate
                  </th>
                  <th scope="col" className="num">
                    False alarms
                  </th>
                </tr>
              </thead>
              <tbody>
                {faults.data.kinds.map((f) => {
                  const r = rate(f);
                  return (
                    <tr key={f.kind}>
                      <th scope="row">
                        <a
                          href={href("faults", { k: f.kind })}
                          onClick={(e) => {
                            e.preventDefault();
                            document.getElementById(`fault-${f.kind}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
                          }}
                        >
                          {f.title}
                        </a>
                      </th>
                      <td className="keep">
                        {checkLabel(f.expected_check)}
                        {f.expected_status && <span className="muted"> {f.expected_status === "pass" ? "passes" : `${f.expected_status}s`}</span>}
                      </td>
                      <td className="num">{formatInt(f.n)}</td>
                      <td className="num">{typeof f.caught === "number" ? formatInt(f.caught) : <a href={judgeLink}>Judge eval</a>}</td>
                      <td className="num">{r === null ? (f.n ? "" : "Not run") : formatRate(r)}</td>
                      <td className="num">{typeof f.false_alarms_on_clean === "number" ? formatInt(f.false_alarms_on_clean) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {faults.data.clean && <CleanCharts clean={faults.data.clean} />}
          <div className="faults">
            {faults.data.kinds.map((f) => (
              <FaultCard key={f.kind} fault={f} knownCases={knownCases} judgeLink={judgeLink} />
            ))}
          </div>
        </>
      )}
    </Page>
  );
}
