import { useEffect, useMemo, useRef, useState } from "react";
import type { Chart, CheckResult, DocumentData, Element, Read } from "../verify/types.ts";
import { verifyChart } from "../verify/index.ts";
import { StatusIcon, VerdictBadge } from "../components/badges.tsx";
import { ChartTable } from "../components/ChartTable.tsx";
import { CitationPanel, type PanelTarget } from "../components/CitationPanel.tsx";
import { IssuesTable } from "../components/IssuesTable.tsx";
import { Page } from "../components/Layout.tsx";
import { ErrorState, Loading } from "../components/states.tsx";
import { parseClaim } from "../lib/claims.ts";
import { loadCase, loadIndex, loadJudge, paths, useResource } from "../lib/data.ts";
import { formatInt, formatLatency, pad4, plural } from "../lib/format.ts";
import { judgeRows, modelId, modelLabel, runJudge, systemPrompt, systemVariants, type JudgeOutcome, type JudgeRowInput } from "../lib/judge.ts";
import { IconWarn } from "../components/icons.tsx";
import type { CaseBundle, CaseReference, ClaimKey, JudgeFile } from "../lib/schema.ts";
import { displayTitle } from "../lib/titles.ts";
import { buildChart, chartToTable, parseChartTable, parseDocumentText } from "../lib/tryParse.ts";

type Source = "case" | "paste";

interface RunResult {
  chart: Chart;
  checks: CheckResult[];
  doc: DocumentData;
  elements: Element[];
  claimText: string;
  reference: CaseReference;
  ms: number;
}

const VARIANT_NOTE: Record<string, string> = {
  broad: "Broadest reasonable interpretation, the way an examiner reads a claim.",
  narrow: "Narrow construction, the way a court may read a claim.",
};

/** An example chart from a case's own chart, with two faults put in: a wrong paragraph and a stray "n" in a quote. */
export function exampleTable(bundle: CaseBundle, claim: ClaimKey): string {
  const chart = bundle.charts?.[claim];
  const rows: Array<{ element: string; paragraph: number; quote: string; verdict: Chart["rows"][number]["verdict"]; missing: string }> = [];
  for (const r of chart?.rows ?? []) {
    for (const c of r.citations) rows.push({ element: r.element, paragraph: c.paragraph, quote: c.quote, verdict: r.verdict, missing: r.missing });
  }
  const paras = bundle.document.paragraphs.map((p) => p.n);
  // A wrong paragraph: cite the neighbor of the real one.
  if (rows.length > 1) {
    const r = rows[1];
    const i = paras.indexOf(r.paragraph);
    const neighbor = paras[i + 1] ?? paras[i - 1];
    if (neighbor !== undefined) r.paragraph = neighbor;
  }
  // An extraction artifact: a stray "n" that a broken line break or a list bullet left after a clause.
  if (rows.length > 2) {
    const r = rows[2];
    const m = /[.;:,] (?=[A-Za-z])/.exec(r.quote.slice(8));
    if (m) {
      const at = 8 + m.index + 2;
      r.quote = `${r.quote.slice(0, at)}n ${r.quote.slice(at)}`;
    } else {
      const words = r.quote.split(" ");
      if (words.length > 6) {
        words.splice(Math.floor(words.length / 2), 0, "n");
        r.quote = words.join(" ");
      }
    }
  }
  return chartToTable(rows);
}

function exampleDocument(bundle: CaseBundle, claim: ClaimKey): string {
  const cited = new Set((bundle.charts?.[claim]?.rows ?? []).flatMap((r) => r.citations.map((c) => c.paragraph)));
  const keep = new Set<number>();
  const ns = bundle.document.paragraphs.map((p) => p.n);
  for (const n of cited) {
    const i = ns.indexOf(n);
    for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < ns.length) keep.add(ns[j]);
  }
  return bundle.document.paragraphs
    .filter((p) => keep.has(p.n))
    .map((p) => `[${pad4(p.n)}] ${p.text}`)
    .join("\n\n");
}

export default function TryIt() {
  const index = useResource(paths.index, loadIndex);
  const judge = useResource(paths.judge, loadJudge, true);
  const cases = index.data?.cases ?? [];
  const featured = cases.find((c) => c.featured) ?? cases[0];

  const [source, setSource] = useState<Source>("case");
  const [caseId, setCaseId] = useState<string | null>(null);
  const [claimKey, setClaimKey] = useState<ClaimKey>("rejected");
  const [docText, setDocText] = useState("");
  const [claimText, setClaimText] = useState("");
  const [table, setTable] = useState("");
  const [read, setRead] = useState<Read>("anticipated");
  const [result, setResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [target, setTarget] = useState<PanelTarget | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  const activeCaseId = caseId ?? featured?.id ?? null;
  const bundle = useResource(activeCaseId ? paths.case(activeCaseId) : null, () => loadCase(activeCaseId!));

  const pastedDoc = useMemo(() => parseDocumentText(docText), [docText]);
  const pastedElements = useMemo(() => (claimText.trim() ? parseClaim(claimText) : []), [claimText]);
  const parsed = useMemo(() => parseChartTable(table), [table]);

  const doc: DocumentData | null =
    source === "case"
      ? (bundle.data?.document ?? null)
      : pastedDoc.paragraphs.length
        ? { pub: "Pasted document", title: "", source_url: "", paragraphs: pastedDoc.paragraphs }
        : null;
  const elements: Element[] = source === "case" ? (bundle.data?.claims[claimKey].elements ?? []) : pastedElements;
  const currentClaimText = source === "case" ? (bundle.data?.claims[claimKey].text ?? "") : claimText;
  const reference: CaseReference =
    source === "case" && bundle.data
      ? bundle.data.reference
      : { label: "D1", pub: "Pasted document", cited_as: "Pasted document" };

  const loadExample = () => {
    if (!bundle.data) return;
    setTable(exampleTable(bundle.data, claimKey));
    setRead(bundle.data.charts?.[claimKey]?.read ?? (claimKey === "rejected" ? "anticipated" : "not_anticipated"));
    if (source === "paste") {
      setDocText(exampleDocument(bundle.data, claimKey));
      setClaimText(bundle.data.claims[claimKey].text);
    }
    setResult(null);
    setRunError(null);
  };

  const canRun = !!doc && elements.length > 0 && parsed.rows.length > 0;

  const run = () => {
    if (!doc) return;
    setRunError(null);
    const chart = buildChart(parsed.rows, {
      caseId: source === "case" ? (activeCaseId ?? "pasted") : "pasted",
      claim: source === "case" ? claimKey : "pasted",
      reference: doc.pub,
      read,
    });
    const t0 = performance.now();
    try {
      const checks = verifyChart(chart, doc, elements);
      setResult({ chart, checks, doc, elements, claimText: currentClaimText, reference, ms: performance.now() - t0 });
      window.requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    } catch (err) {
      setResult(null);
      setRunError(err instanceof Error ? err.message : String(err));
    }
  };

  const openCitation = (elementId: string, i: number) => {
    if (!result) return;
    const row = result.chart.rows.find((r) => r.element === elementId);
    const cite = row?.citations[i];
    if (!row || !cite) return;
    setTarget({
      paragraph: cite.paragraph,
      quote: cite.quote,
      elementId,
      elementText: result.elements.find((e) => e.id === elementId)?.text,
      verdict: row.verdict,
      source: "chart",
    });
  };

  const panelChecks = useMemo(() => {
    if (!target || !result) return [];
    const row = result.chart.rows.find((r) => r.element === target.elementId);
    const i = row ? row.citations.findIndex((c) => c.paragraph === target.paragraph && c.quote === target.quote) : -1;
    return result.checks.filter((c) => c.element === target.elementId && c.citation === i);
  }, [target, result]);

  return (
    <Page
      title="Try it"
      lede="Paste a chart, one row per citation, and check it against a D1 in your browser. The deterministic checks run here, without a server. The support judge is optional and runs with your own API key."
    >
      <div className="steps">
        <section className="step" aria-labelledby="step1-h">
          <div className="step__head">
            <span className="step__n" aria-hidden="true">
              1
            </span>
            <h2 id="step1-h">Document and claim</h2>
          </div>
          <p className="step__intro">Check against the D1 of one of the cases, or paste the paragraphs of any document and a claim.</p>
          <div className="choice" role="radiogroup" aria-label="Document source">
            <label>
              <input type="radio" name="source" checked={source === "case"} onChange={() => setSource("case")} /> A case's D1
            </label>
            <label>
              <input type="radio" name="source" checked={source === "paste"} onChange={() => setSource("paste")} /> Paste your own
            </label>
          </div>

          {source === "case" ? (
            <div className="row">
              <label className="grow">
                <span className="field-label">Case</span>
                {index.status === "ready" ? (
                  <select className="input" value={activeCaseId ?? ""} onChange={(e) => setCaseId(e.target.value)}>
                    {cases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id}, {displayTitle(c.title)} (D1 {c.reference})
                      </option>
                    ))}
                  </select>
                ) : index.status === "error" ? (
                  <ErrorState title="The case list could not be loaded" error={index.error} onRetry={index.retry} />
                ) : (
                  <span className="input" aria-hidden="true">
                    Loading the cases
                  </span>
                )}
              </label>
              <fieldset className="toolbar__claim">
                <legend className="field-label">Claim</legend>
                <div className="seg">
                  {(["rejected", "granted"] as const).map((c) => (
                    <label key={c} className="seg__opt">
                      <input type="radio" name="try-claim" checked={claimKey === c} onChange={() => setClaimKey(c)} />
                      <span>{c === "rejected" ? "Rejected claim 1" : "Granted claim 1"}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          ) : (
            <div className="paste-grid">
              <label>
                <span className="field-label">Document paragraphs</span>
                <textarea
                  className="textarea"
                  rows={8}
                  value={docText}
                  onChange={(e) => setDocText(e.target.value)}
                  placeholder={"[0012] A touch panel includes a substrate and a transparent conductive layer.\n[0013] The conductive layer is formed of carbon nanotube wires."}
                  spellCheck={false}
                />
                <span className="field-hint">Start each paragraph with its number in brackets, such as [0012].</span>
                {pastedDoc.errors.length > 0 && (
                  <ul className="parse-msgs">
                    {pastedDoc.errors.slice(0, 5).map((e) => (
                      <li key={e.line}>
                        Line {e.line}. {e.message}
                      </li>
                    ))}
                  </ul>
                )}
                {pastedDoc.paragraphs.length > 0 && <p className="parse-ok">{plural(pastedDoc.paragraphs.length, "paragraph")} read.</p>}
              </label>
              <label>
                <span className="field-label">Claim</span>
                <textarea
                  className="textarea textarea--doc"
                  rows={8}
                  value={claimText}
                  onChange={(e) => setClaimText(e.target.value)}
                  placeholder={"1. A conductive film for use in a touch panel, comprising:\na base member including a sensor area and a wire area;\na sensor electrode located in the sensor area."}
                />
                <span className="field-hint">The claim is split into elements the same way the pipeline splits it.</span>
                {pastedElements.length > 0 && (
                  <ul className="elements-list" aria-label="Parsed elements">
                    {pastedElements.map((el) => (
                      <li key={el.id}>
                        <span className="mono">{el.id}</span>
                        <span className="doc-text small">{el.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </label>
            </div>
          )}
          {source === "case" && bundle.status === "ready" && (
            <p className="field-hint">
              D1 is {bundle.data.reference.cited_as || bundle.data.reference.pub}, with {plural(bundle.data.document.paragraphs.length, "paragraph")}.
              Claim 1 has {plural(elements.length, "element")}
              {elements.length > 1 ? `, ${elements[0].id} to ${elements[elements.length - 1].id}` : ""}.
            </p>
          )}
          {source === "case" && bundle.status === "loading" && <Loading lines={1} label="Loading the case" />}
          {source === "case" && bundle.status === "error" && <ErrorState title="The case could not be loaded" error={bundle.error} onRetry={bundle.retry} />}
        </section>

        <section className="step" aria-labelledby="step2-h">
          <div className="step__head">
            <span className="step__n" aria-hidden="true">
              2
            </span>
            <h2 id="step2-h">Chart</h2>
          </div>
          <p className="step__intro">
            One row per citation with the element, the paragraph number and the quote, then optionally a verdict (disclosed,
            suggested or not disclosed) and what D1 is missing. Paste tab separated rows from a spreadsheet, comma separated
            rows, or a Markdown table. The example puts two faults into a real chart.
          </p>
          <div className="actions actions--top">
            <button type="button" className="btn btn--secondary btn--small" onClick={loadExample} disabled={!bundle.data}>
              Load an example
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              onClick={() => {
                setTable("");
                setResult(null);
              }}
              disabled={!table}
            >
              Clear
            </button>
          </div>
          <label>
            <span className="visually-hidden">Chart rows</span>
            <textarea
              className="textarea textarea--chart"
              rows={9}
              value={table}
              onChange={(e) => setTable(e.target.value)}
              placeholder={"element\tparagraph\tquote\tverdict\n1[a]\t39\tseparately and parallel disposing a plurality of carbon nanotube wires\tdisclosed"}
              spellCheck={false}
              wrap="off"
            />
          </label>
          {parsed.errors.length > 0 && (
            <ul className="parse-msgs">
              {parsed.errors.slice(0, 6).map((e) => (
                <li key={e.line}>
                  Line {e.line}. {e.message}
                </li>
              ))}
              {parsed.errors.length > 6 && <li>{parsed.errors.length - 6} more lines could not be read.</li>}
            </ul>
          )}
          {parsed.rows.length > 0 && (
            <p className="parse-ok">
              {plural(parsed.rows.length, "citation")} for {plural(new Set(parsed.rows.map((r) => r.element)).size, "element")}, read as{" "}
              {parsed.format === "tsv" ? "tab separated" : parsed.format === "csv" ? "comma separated" : "a Markdown table"}.
            </p>
          )}
          <div className="actions">
            <label className="select-label">
              <span>Claim level read</span>
              <select value={read} onChange={(e) => setRead(e.target.value as Read)}>
                <option value="anticipated">Anticipated</option>
                <option value="not_anticipated">Not anticipated</option>
              </select>
            </label>
            <button type="button" className="btn btn--primary" onClick={run} disabled={!canRun}>
              Run the checks
            </button>
            {!canRun && (
              <span className="muted small">
                {!doc ? "Choose a document first." : elements.length === 0 ? "Add a claim first." : "Add at least one chart row."}
              </span>
            )}
          </div>
          {runError && <ErrorState title="The verifier stopped with an error" error={runError} />}
        </section>

        {result && (
          <section className="step step--results" id="try-results" ref={resultsRef} aria-labelledby="results-h" tabIndex={-1}>
            <div className="step__head">
              <span className="step__n" aria-hidden="true">
                <StatusIcon status="pass" size={13} />
              </span>
              <h2 id="results-h">Results</h2>
            </div>
            <p className="step__intro">
              {plural(result.checks.length, "check result")} from the deterministic checks in {formatLatency(result.ms)}, computed in
              this browser.
            </p>
            <div className="results">
              <div>
                <h3>Issues</h3>
                <IssuesTable checks={result.checks} chart={result.chart} referenceLabel="D1" onOpenCitation={openCitation} idPrefix="try-issues" />
              </div>
              <div>
                <h3>Chart</h3>
                <ChartTable
                  chart={result.chart}
                  elements={result.elements}
                  checks={result.checks}
                  referenceLabel="D1"
                  idPrefix="try-chart"
                  onOpenCitation={openCitation}
                  caption="The pasted chart with its check results"
                />
              </div>
            </div>
          </section>
        )}

        <JudgeStep judge={judge.data ?? null} judgeStatus={judge.status} result={result} />
      </div>

      {result && <CitationPanel target={target} doc={result.doc} reference={result.reference} checks={panelChecks} onClose={() => setTarget(null)} />}
    </Page>
  );
}

type JudgeRun = { state: "idle" } | { state: "running"; started: number } | { state: "done"; outcome: JudgeOutcome };

function JudgeStep({ judge, judgeStatus, result }: { judge: JudgeFile | null; judgeStatus: string; result: RunResult | null }) {
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [variant, setVariant] = useState<string | null>(null);
  const [run, setRun] = useState<JudgeRun>({ state: "idle" });
  const [now, setNow] = useState(0);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (run.state !== "running") return;
    const t = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(t);
  }, [run.state]);

  useEffect(() => () => abort.current?.abort(), []);

  const models = judge?.models ?? [];
  const defaultModel = judge?.default_model && models.some((m) => modelId(m) === judge.default_model) ? judge.default_model : models[0] ? modelId(models[0]) : "";
  const chosenModel = model ?? defaultModel;
  const variants = judge ? systemVariants(judge) : [];
  const chosenVariant = variant ?? (variants.includes("broad") ? "broad" : variants[0]);

  const rows: JudgeRowInput[] = useMemo(() => {
    if (!result) return [];
    return judgeRows(
      result.chart.rows,
      (id) => result.elements.find((e) => e.id === id)?.text,
      (n) => result.doc.paragraphs.find((p) => p.n === n),
    );
  }, [result]);

  const start = async () => {
    if (!judge || !result || !apiKey.trim()) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setRun({ state: "running", started: performance.now() });
    setNow(performance.now());
    const outcome = await runJudge(apiKey.trim(), chosenModel, judge, { variant: chosenVariant, claimText: result.claimText, rows }, ctrl.signal);
    if (abort.current === ctrl) setRun({ state: "done", outcome });
  };

  const stop = () => {
    abort.current?.abort();
    abort.current = null;
    setRun({ state: "idle" });
  };

  return (
    <section className="step" aria-labelledby="step3-h">
      <div className="step__head">
        <span className="step__n" aria-hidden="true">
          3
        </span>
        <h2 id="step3-h">Support judge, optional</h2>
      </div>
      <p className="step__intro">
        The checks above prove where each quote is. Whether the passage discloses every part of its element takes a reading. The
        judge sends the claim and the cited paragraphs to a Claude model with your Anthropic API key. The key stays in this tab's
        memory, goes only to api.anthropic.com, and is gone when you reload or close the page. The call is billed to your key.
      </p>

      {judgeStatus === "loading" && <Loading lines={2} label="Loading the judge prompt" />}
      {judgeStatus !== "loading" && !judge && (
        <div className="state state--empty">
          <h3 className="state__title">The judge prompt is not published yet</h3>
          <p className="state__body">When the pipeline publishes its judge prompt, this step runs the same prompt in your browser.</p>
        </div>
      )}
      {judge && (
        <>
          <div className="keybox">
            <label>
              <span className="field-label">Anthropic API key</span>
              <input
                className="input mono"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-ant-..."
                autoComplete="off"
                spellCheck={false}
                aria-describedby="key-note"
              />
            </label>
            <button type="button" className="btn btn--quiet btn--small" onClick={() => setApiKey("")} disabled={!apiKey}>
              Forget the key
            </button>
          </div>
          <p id="key-note" className="field-hint">
            Never stored. Nothing on this page writes it to storage, a cookie or the address.
          </p>
          <div className="row judge-opts">
            <label>
              <span className="field-label">Model</span>
              <select value={chosenModel} onChange={(e) => setModel(e.target.value)}>
                {models.map((m) => (
                  <option key={modelId(m)} value={modelId(m)}>
                    {modelLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            {variants.length > 1 && (
              <label>
                <span className="field-label">Claim construction</span>
                <select value={chosenVariant} onChange={(e) => setVariant(e.target.value)}>
                  {variants.map((v) => (
                    <option key={v} value={v}>
                      {v.charAt(0).toUpperCase() + v.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {chosenVariant && VARIANT_NOTE[chosenVariant] && <p className="field-hint">{VARIANT_NOTE[chosenVariant]}</p>}
          <div className="actions">
            {run.state === "running" ? (
              <>
                <button type="button" className="btn btn--secondary" onClick={stop}>
                  Stop
                </button>
                <span className="muted small" role="status">
                  Waiting for {modelLabel(models.find((m) => modelId(m) === chosenModel) ?? chosenModel)}, {formatLatency(Math.max(0, now - run.started))}
                </span>
              </>
            ) : (
              <button type="button" className="btn btn--primary" onClick={start} disabled={!result || !apiKey.trim() || rows.length === 0}>
                Run the support judge
              </button>
            )}
            {!result && <span className="muted small">Run the checks first. The judge reads the same chart.</span>}
            {result && rows.length === 0 && <span className="muted small">No row cites a paragraph that is in the document.</span>}
          </div>
          {run.state === "done" && <JudgeResult outcome={run.outcome} result={result} />}
          <details className="judge-raw">
            <summary>Show the system prompt</summary>
            <pre>{systemPrompt(judge, chosenVariant)}</pre>
          </details>
        </>
      )}
    </section>
  );
}

function JudgeResult({ outcome, result }: { outcome: JudgeOutcome; result: RunResult | null }) {
  if (!outcome.ok) {
    return <ErrorState title="The judge did not answer" error={outcome.message} />;
  }
  const rows = outcome.rows;
  const chartRows = result?.chart.rows ?? [];
  const agree = rows ? rows.filter((r) => chartRows.find((c) => c.element === r.element)?.verdict === r.verdict).length : 0;
  return (
    <div className="judge-result" role="status">
      <p className="parse-ok">
        Answered by <span className="mono">{outcome.model}</span> in {formatLatency(outcome.latencyMs)}
        {outcome.inputTokens !== null && outcome.outputTokens !== null && (
          <>
            , {formatInt(outcome.inputTokens)} tokens in and {formatInt(outcome.outputTokens)} out
          </>
        )}
        .{rows && ` The judge agrees with the chart's verdict on ${agree} of ${plural(rows.length, "element")}.`}
      </p>
      {rows ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="The judge's verdicts">
          <table className="dtable judge-table">
            <caption className="visually-hidden">The support judge's verdict per element</caption>
            <thead>
              <tr>
                <th scope="col">Element</th>
                <th scope="col">Chart</th>
                <th scope="col">Judge</th>
                <th scope="col">Missing</th>
                <th scope="col">Parts</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const chartVerdict = chartRows.find((c) => c.element === r.element)?.verdict;
                return (
                  <tr key={r.element}>
                    <th scope="row" className="mono">
                      {r.element}
                    </th>
                    <td>{chartVerdict ? <VerdictBadge verdict={chartVerdict} /> : <span className="muted">None</span>}</td>
                    <td>{r.verdict ? <VerdictBadge verdict={r.verdict} /> : <span className="muted">None</span>}</td>
                    <td>{r.missing || <span className="muted">Nothing</span>}</td>
                    <td>
                      {r.parts.length ? (
                        <ul className="parts">
                          {r.parts.map((p, i) => (
                            <li key={i} className={p.found ? "status-ink--pass" : "status-ink--fail"}>
                              <StatusIcon status={p.found ? "pass" : "fail"} size={12} />
                              <span>
                                <span className="visually-hidden">{p.found ? "Found. " : "Missing. "}</span>
                                <span className="parts__name">{p.part}</span>
                                {p.quote && <span className="parts__quote doc-text"> “{p.quote}”</span>}
                                {p.found && p.grounded === false && (
                                  <span className="sparts__flag">
                                    {" "}
                                    <IconWarn size={12} /> Not in the cited paragraphs
                                  </span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="muted">Not listed</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">The reply was not in the expected JSON shape. The raw reply is below.</p>
      )}
      <details className="judge-raw">
        <summary>Show the raw reply</summary>
        <pre>{outcome.text}</pre>
      </details>
    </div>
  );
}
