import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chart, Element } from "../verify/types.ts";
import { verifyChart } from "../verify/index.ts";
import { PlaceholderNote } from "../components/badges.tsx";
import { CasePicker } from "../components/CasePicker.tsx";
import { ChartTable, listWords, rowDomId } from "../components/ChartTable.tsx";
import { CitationPanel, type PanelTarget } from "../components/CitationPanel.tsx";
import { ClaimText } from "../components/ClaimText.tsx";
import { HarveyBall, IconExternal, StatusLegendIcons } from "../components/legend.tsx";
import { IssuesTable, issueDomId } from "../components/IssuesTable.tsx";
import { Page } from "../components/Layout.tsx";
import { OutcomeMarks, type OutcomeFields } from "../components/OutcomeMarks.tsx";
import { ReadPanel } from "../components/ReadPanel.tsx";
import { Empty, ErrorState, Loading } from "../components/states.tsx";
import { loadCase, loadIndex, paths, useResource } from "../lib/data.ts";
import { examinerCells } from "../lib/examiner.ts";
import { formatCost, formatInt, formatLatency, plural } from "../lib/format.ts";
import { compareChecks } from "../lib/rerun.ts";
import { chartHref, chartKeyFromSegment, navigate, useRoute } from "../lib/router.ts";
import { claimOf, type CaseBundle, type ChartKey, type IndexEntry } from "../lib/schema.ts";
import { elementVerdicts, overclaimedElements, supportByElement } from "../lib/support.ts";
import { addedRanges, elementRange } from "../lib/text.ts";
import { displayTitle } from "../lib/titles.ts";

const CHART_LABEL: Record<ChartKey, string> = {
  rejected: "Rejected claim 1",
  granted: "Granted claim 1",
  granted_overclaim: "Overclaimed chart",
};

const CHART_ORDER: ChartKey[] = ["rejected", "granted", "granted_overclaim"];

export default function Charts() {
  const route = useRoute();
  const index = useResource(paths.index, loadIndex);
  const caseParam = route.path[1] ?? null;
  const requested: ChartKey = chartKeyFromSegment(route.path[2]);
  const cases = index.data?.cases ?? [];
  const fallback = cases.find((c) => c.featured) ?? cases[0];
  const caseId = caseParam ?? fallback?.id ?? null;
  const [showExaminer, setShowExaminer] = useState(true);
  const entry = cases.find((c) => c.id === caseId);

  // Without a case in the address, show the featured case and put it in the address, so the link can be shared.
  useEffect(() => {
    if (!caseParam && caseId) navigate(chartHref(caseId, requested), { replace: true });
  }, [caseParam, caseId, requested]);

  const bundle = useResource(caseId ? paths.case(caseId) : null, () => loadCase(caseId!));
  const loaded = bundle.status === "ready" && bundle.data.id === caseId ? bundle.data : null;
  // The overclaimed chart exists for most cases. The option and its note show until the index or the case file says
  // there is none, so the toolbar does not grow under the reader once the data arrives.
  const hasOverclaim = loaded ? !!loaded.charts?.granted_overclaim : entry ? entry.has_overclaim !== false : true;
  const chartKey: ChartKey = requested === "granted_overclaim" && loaded && !loaded.charts?.granted_overclaim ? "granted" : requested;

  // A link to the overclaimed chart of a case that has none shows the granted chart, and says so in the address.
  useEffect(() => {
    if (caseId && loaded && requested !== chartKey) navigate(chartHref(caseId, chartKey), { replace: true });
  }, [caseId, loaded, requested, chartKey]);

  const options = CHART_ORDER.filter((k) => k !== "granted_overclaim" || hasOverclaim || requested === k);
  const setChart = (k: ChartKey) => caseId && navigate(chartHref(caseId, k));

  return (
    <Page
      title="Charts"
      lede="Each element of claim 1 charted against D1, with every citation checked. Switch between the claim the examiner rejected, the amended claim that was granted over the same D1, and a chart of the granted claim that overclaims."
    >
      <div className={`toolbar${options.includes("granted_overclaim") ? " toolbar--noted" : ""}`} role="group" aria-label="Chart selection">
        {index.status === "ready" ? (
          <CasePicker cases={cases} value={caseId} onChange={(id) => navigate(chartHref(id, chartKey))} />
        ) : index.status === "error" ? (
          <ErrorState title="The case list could not be loaded" error={index.error} onRetry={index.retry} />
        ) : (
          <div className="picker">
            <span className="field-label">Case</span>
            <div className="combo__input combo__input--placeholder" aria-hidden="true" />
          </div>
        )}
        <fieldset className="toolbar__claim">
          <legend className="field-label">Chart</legend>
          <div className="seg">
            {options.map((k) => (
              <label key={k} className="seg__opt">
                <input
                  type="radio"
                  name="chart"
                  value={k}
                  checked={chartKey === k}
                  onChange={() => setChart(k)}
                  aria-describedby={k === "granted_overclaim" ? "overclaim-note" : undefined}
                />
                <span>{CHART_LABEL[k]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {options.includes("granted_overclaim") && (
          <p id="overclaim-note" className="toolbar__note">
            The overclaimed chart marks the amended elements disclosed with D1's closest real passages, so every deterministic check
            passes it and only the support check can catch it.
          </p>
        )}
        <label className="switch toolbar__switch">
          <input type="checkbox" role="switch" checked={showExaminer} onChange={(e) => setShowExaminer(e.target.checked)} />
          <span>Examiner column</span>
        </label>
      </div>

      {bundle.status === "loading" && (
        <div className="case-loading">
          <Loading label="Loading the case" lines={3} />
          <div className="charts-grid">
            <div className="card">
              <Loading lines={6} />
            </div>
            <div className="card">
              <Loading lines={5} />
            </div>
          </div>
        </div>
      )}
      {bundle.status === "error" && (
        <ErrorState
          title={bundle.error.message.includes("404") ? `There is no case ${caseId}` : "The case could not be loaded"}
          error={bundle.error.message.includes("404") ? "Pick another case from the list above." : bundle.error}
          onRetry={bundle.error.message.includes("404") ? undefined : bundle.retry}
        />
      )}
      {bundle.status === "ready" && (
        <CaseView
          key={`${bundle.data.id}/${chartKey}`}
          bundle={bundle.data}
          chartKey={chartKey}
          showExaminer={showExaminer}
          query={route.query}
          entry={cases.find((c) => c.id === bundle.data.id)}
          run={typeof index.data?.run === "string" ? index.data.run : undefined}
        />
      )}
    </Page>
  );
}

function generatorItems(gen: Record<string, unknown> | undefined): string[] {
  if (!gen) return [];
  const out: string[] = [];
  const s = (k: string) => (typeof gen[k] === "string" && gen[k] ? (gen[k] as string) : null);
  const n = (k: string) => (typeof gen[k] === "number" && Number.isFinite(gen[k]) ? (gen[k] as number) : null);
  if (s("model")) out.push(s("model")!);
  if (s("retrieval")) out.push(n("k") !== null ? `${s("retrieval")} retrieval, top ${n("k")}` : `${s("retrieval")} retrieval`);
  if (s("construction")) out.push(`${s("construction")} construction`);
  if (s("context") === "full") out.push("whole document in context");
  else if (s("context")) out.push(`${s("context")} paragraphs in context`);
  if (n("cost_usd") !== null) out.push(formatCost(n("cost_usd")!));
  if (n("latency_ms") !== null) out.push(formatLatency(n("latency_ms")!));
  if (n("input_tokens") !== null && n("output_tokens") !== null)
    out.push(`${formatInt(n("input_tokens")!)} tokens in, ${formatInt(n("output_tokens")!)} out`);
  return out;
}

const GENERATOR_NOTE: Record<string, string> = {
  "examiner-grounded": "Built from the examiner's own citations, without a model. Each quote is the sentence in the examiner's paragraphs that shares the most terms with the element.",
  pipeline: "Written by the pipeline, which retrieves paragraphs, has a model chart them under the JSON contract, then runs the deterministic checks and the support judge.",
  overclaim:
    "The pipeline's chart of the granted claim, rewritten to call every element disclosed. Each amended element cites the closest real passage in D1, word for word at the right paragraph. The model, cost and timing are those of the chart it was rewritten from.",
};

function GeneratorLine({ chart }: { chart: Chart }) {
  const gen = chart.generator as Record<string, unknown> | undefined;
  const name = typeof gen?.name === "string" ? gen.name : null;
  const items = generatorItems(gen);
  return (
    <span className="gen">
      {name && <span className="gen__name mono">{name}</span>}
      {items.map((it) => (
        <span key={it} className="gen__item">
          {it}
        </span>
      ))}
      {!name && items.length === 0 && <span className="muted">Not recorded</span>}
      {name && GENERATOR_NOTE[name] && <span className="gen__note">{GENERATOR_NOTE[name]}</span>}
    </span>
  );
}

type Rerun = { ms: number; total: number; agree: number; differences: string[]; error?: string };

function CaseView({
  bundle,
  chartKey,
  showExaminer,
  query,
  entry,
  run,
}: {
  bundle: CaseBundle;
  chartKey: ChartKey;
  showExaminer: boolean;
  query: URLSearchParams;
  entry?: IndexEntry;
  /** The pipeline run the charts come from (index.json). */
  run?: string;
}) {
  const claim = claimOf(chartKey);
  const claimData = bundle.claims[claim];
  const chart = bundle.charts?.[chartKey] ?? null;
  const checks = useMemo(() => bundle.checks?.[chartKey] ?? [], [bundle, chartKey]);
  const final = bundle.final?.[chartKey] ?? null;
  const label = bundle.reference?.label || "D1";
  const elements: Element[] = claimData.elements;
  const amended = useMemo(
    () => new Set(claim === "granted" ? (bundle.claims.granted.examiner?.amended_elements ?? []) : []),
    [bundle, claim],
  );
  const added = useMemo(
    () => (claim === "granted" ? addedRanges(claimData.text, elements, bundle.claims.granted.amendment) : []),
    [bundle, claim, claimData.text, elements],
  );
  const addedByElement = useMemo(() => {
    const m = new Map<string, Array<[number, number]>>();
    for (const el of elements) {
      const r = elementRange(claimData.text, el);
      if (!r) continue;
      const inside = added.filter(([s, e]) => s >= r[0] && e <= r[1]).map(([s, e]) => [s - r[0], e - r[0]] as [number, number]);
      if (inside.length) m.set(el.id, inside);
    }
    return m;
  }, [added, elements, claimData.text]);
  const examiner = useMemo(() => examinerCells(bundle, claim), [bundle, claim]);
  const verdicts = useMemo(() => (chart ? elementVerdicts(chart, checks, final) : new Map()), [chart, checks, final]);
  const support = useMemo(() => supportByElement(checks), [checks]);
  const overclaimed = useMemo(() => overclaimedElements(chart), [chart]);
  const [active, setActive] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [rerun, setRerun] = useState<Rerun | null>(null);
  const openedHere = useRef(false);

  // The side panel follows the address: ?el=1[a]&c=0 for a chart citation, ?el=1[a]&p=39 for an examiner paragraph.
  const target: PanelTarget | null = useMemo(() => {
    const el = query.get("el");
    const c = query.get("c");
    const p = query.get("p");
    const element = elements.find((e) => e.id === el);
    const row = chart?.rows.find((r) => r.element === el);
    if (el && c !== null && row) {
      const cite = row.citations[parseInt(c, 10)];
      if (!cite) return null;
      const v = verdicts.get(el);
      return {
        paragraph: cite.paragraph,
        quote: cite.quote,
        start: cite.start,
        end: cite.end,
        elementId: el,
        elementText: element?.text,
        verdict: row.verdict,
        judgeVerdict: v?.judge ?? null,
        checkedVerdict: v?.checked ?? null,
        citedParagraphs: [...new Set(row.citations.map((x) => x.paragraph))],
        source: "chart",
      };
    }
    if (p !== null && /^\d+$/.test(p)) {
      return { paragraph: parseInt(p, 10), elementId: el ?? undefined, elementText: element?.text, source: "examiner" };
    }
    return null;
  }, [query, chart, elements, verdicts]);

  const panelChecks = useMemo(() => {
    if (!target || target.source !== "chart") return [];
    const c = query.get("c");
    const i = c !== null ? parseInt(c, 10) : -1;
    return checks.filter((x) => x.element === target.elementId && x.citation === i && x.check !== "support");
  }, [target, checks, query]);
  const panelSupport = target?.source === "chart" && target.elementId ? (support.get(target.elementId) ?? null) : null;

  const segment = chartHref(bundle.id, chartKey);
  const openCitation = useCallback(
    (elementId: string, i: number) => {
      openedHere.current = true;
      navigate(chartHref(bundle.id, chartKey, { el: elementId, c: i }));
    },
    [bundle.id, chartKey],
  );
  const openParagraph = useCallback(
    (n: number, elementId: string) => {
      openedHere.current = true;
      navigate(chartHref(bundle.id, chartKey, { el: elementId, p: n }));
    },
    [bundle.id, chartKey],
  );
  const closePanel = useCallback(() => {
    if (!query.get("el") && !query.get("p")) return;
    if (openedHere.current) {
      openedHere.current = false;
      window.history.back();
    } else {
      navigate(segment, { replace: true });
    }
  }, [segment, query]);

  const showRow = (id: string) => {
    const row = document.getElementById(rowDomId("chart", id));
    if (row) {
      row.scrollIntoView({ block: "center", behavior: "smooth" });
      row.focus({ preventScroll: true });
      setActive(id);
    }
  };

  const showIssue = (id: string) => {
    const el = document.getElementById(issueDomId("issues", id));
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.focus({ preventScroll: true });
    }
    setFlash(null);
    window.requestAnimationFrame(() => setFlash(id));
  };

  const runLocal = () => {
    if (!chart) return;
    const t0 = performance.now();
    try {
      const local = verifyChart(chart, bundle.document, elements);
      const ms = performance.now() - t0;
      setRerun({ ms, ...compareChecks(local, checks) });
    } catch (err) {
      setRerun({ ms: 0, total: 0, agree: 0, differences: [], error: err instanceof Error ? err.message : String(err) });
    }
  };

  const outcome = claimData.examiner?.outcome;
  const rollup = checks.filter((c) => c.check === "rollup");
  const examinerAgreement = useMemo(() => {
    if (!chart) return null;
    let withExaminer = 0;
    let hits = 0;
    for (const el of elements) {
      const cell = examiner.get(el.id);
      if (!cell || cell.amended || !cell.paragraphs.length) continue;
      withExaminer++;
      const row = chart.rows.find((r) => r.element === el.id);
      if (row?.citations.some((c) => cell.paragraphs.includes(c.paragraph))) hits++;
    }
    return withExaminer ? { hits, of: withExaminer } : null;
  }, [chart, elements, examiner]);
  const isPlaceholder = !!chart?.placeholder || checks.some((c) => c.placeholder);
  const results: OutcomeFields = {
    rejected_correct: entry?.rejected_correct ?? bundle.outcome?.rejected_read_right,
    granted_correct: entry?.granted_correct ?? bundle.outcome?.granted_read_right,
    gap_found: entry?.gap_found ?? bundle.outcome?.gap_in_amended_element,
  };
  const gapFound = chartKey === "granted" ? (bundle.outcome?.gap_in_amended_element ?? entry?.gap_found ?? null) : null;

  return (
    <>
      <section className="case-head" aria-labelledby="case-title">
        <p className="eyebrow">
          <span className="mono">{bundle.id}</span>
          {bundle.split ? ` · ${bundle.split} split` : ""}
          {entry?.featured ? " · featured case" : ""}
        </p>
        <h2 id="case-title" className="case-head__title">
          {displayTitle(bundle.title)}
        </h2>
        <dl className="meta">
          <div>
            <dt>Reference</dt>
            <dd>
              <span className="mono">{label}</span>{" "}
              {bundle.reference.url ? (
                <a href={bundle.reference.url} target="_blank" rel="noopener noreferrer" className="link-ext">
                  {bundle.reference.cited_as || bundle.reference.pub}
                  <IconExternal size={12} />
                </a>
              ) : (
                bundle.reference.cited_as || bundle.reference.pub
              )}
              {bundle.reference.title ? <span className="muted">, {bundle.reference.title}</span> : null}
            </dd>
          </div>
          <div>
            <dt>Chart by</dt>
            <dd>{chart ? <GeneratorLine chart={chart} /> : <span className="muted">No chart</span>}</dd>
          </div>
          {(typeof results.rejected_correct === "boolean" || typeof results.granted_correct === "boolean") && (
            <div>
              <dt>Pipeline</dt>
              <dd>
                <OutcomeMarks outcome={results} long />
              </dd>
            </div>
          )}
          {run && (
            <div>
              <dt>Run</dt>
              <dd className="mono">{run}</dd>
            </div>
          )}
        </dl>
      </section>

      {isPlaceholder && (
        <PlaceholderNote>Part of this chart or its checks is a placeholder until the pipeline runs on this case.</PlaceholderNote>
      )}

      <div className="charts-grid">
        <section className="card claim-card" aria-labelledby="claim-h">
          <div className="card__head">
            <h3 id="claim-h">{claim === "rejected" ? "Claim 1 as rejected" : "Claim 1 as granted"}</h3>
            <span className="muted small">{plural(elements.length, "element")}</span>
          </div>
          <ClaimText
            text={claimData.text}
            elements={elements}
            added={added}
            amended={amended}
            active={active}
            onActivate={setActive}
            onSelect={showRow}
          />
          {claim === "granted" && (
            <p className="legend-line">
              {added.length > 0 ? (
                <>
                  <mark className="added">Underlined words</mark> were added by the amendment.{" "}
                </>
              ) : null}
              {amended.size > 0 ? (
                <>
                  The amendment is in {listWords([...amended])}, which the examiner did not find in {label}.
                </>
              ) : (
                <>No element carries the amendment on its own.</>
              )}
            </p>
          )}
        </section>

        <section className="card read-card" aria-labelledby="read-h">
          <h3 id="read-h">Claim level read</h3>
          {chart ? (
            <ReadPanel
              chartKey={chartKey}
              chart={chart}
              final={final}
              verdicts={verdicts}
              elements={elements}
              outcome={outcome}
              amended={amended}
              overclaimed={overclaimed}
              gapFound={gapFound}
              referenceLabel={label}
              rollup={rollup}
              examinerAgreement={examinerAgreement}
              onSelectElement={showRow}
            />
          ) : (
            <Empty title="No chart for this claim">The pipeline has not written a chart for this claim yet.</Empty>
          )}
        </section>
      </div>

      <section className="section" aria-labelledby="chart-h">
        <div className="section__head">
          <h2 id="chart-h">Chart</h2>
          <ChartLegend />
        </div>
        {chart ? (
          <ChartTable
            chart={chart}
            elements={elements}
            checks={checks}
            referenceLabel={label}
            examiner={examiner}
            showExaminer={showExaminer}
            amended={amended}
            addedByElement={addedByElement}
            verdicts={verdicts}
            doc={bundle.document}
            active={active}
            onActivate={setActive}
            onOpenCitation={openCitation}
            onOpenParagraph={openParagraph}
            onShowIssue={showIssue}
            caption={`${chartKey === "granted_overclaim" ? "Overclaimed chart of granted" : `Chart of ${claim}`} claim 1 of ${bundle.id} against ${label}`}
          />
        ) : (
          <Empty title="No chart for this claim" />
        )}
        {chart && (showExaminer || [...verdicts.values()].some((v) => v.checked !== v.chart)) && (
          <p className="legend-line">
            {[...verdicts.values()].some((v) => v.checked !== v.chart) && (
              <>A struck through verdict is the chart's own, followed by the verdict after the support check. </>
            )}
            {showExaminer && (
              <>
                The Examiner column lists the {label} paragraphs the examiner tied to each feature in the rejection.{" "}
                <span className="chip chip--match" aria-hidden="true">
                  ¶[0000]
                </span>{" "}
                marks a paragraph the chart also cites.
              </>
            )}
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="issues-h">
        <div className="section__head">
          <h2 id="issues-h">Issues</h2>
        </div>
        <p className="section__intro">
          Warnings and failures from the checks, each with the evidence it rests on and a one sentence fix. Definite issues are
          proven by a deterministic check, Probable ones are model judgments with a named gap, and Review means a person should
          look.
        </p>
        <IssuesTable checks={checks} chart={chart} referenceLabel={label} onOpenCitation={openCitation} highlightId={flash} idPrefix="issues" />

        {chart && (
          <div className="rerun">
            <div>
              <h3 className="rerun__title">Re-run the deterministic checks here</h3>
              <p className="rerun__text">
                The checks are plain code. This runs the TypeScript verifier on this chart in your browser and compares every result
                with the pipeline's, leaving out the support check, which is a model's judgment.
              </p>
            </div>
            <button type="button" className="btn btn--secondary" onClick={runLocal}>
              Run the checks
            </button>
            {rerun && (
              <div className="rerun__result" role="status">
                {rerun.error ? (
                  <p className="status-ink--fail">The verifier stopped with an error. {rerun.error}</p>
                ) : (
                  <>
                    <p>
                      {plural(rerun.total, "result")} in {formatLatency(rerun.ms)}.{" "}
                      {rerun.differences.length === 0 ? (
                        <span className="status-ink--pass">All of them match the pipeline's exactly.</span>
                      ) : (
                        <span className="status-ink--warn">
                          {rerun.agree} match the pipeline's exactly and {plural(rerun.differences.length, "result")} differ.
                        </span>
                      )}
                    </p>
                    {rerun.differences.length > 0 && (
                      <ul className="rerun__diffs">
                        {rerun.differences.slice(0, 12).map((d, i) => (
                          <li key={`${i}-${d}`}>{d}</li>
                        ))}
                        {rerun.differences.length > 12 && <li>{rerun.differences.length - 12} more.</li>}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <CitationPanel
        target={target}
        doc={bundle.document}
        reference={bundle.reference}
        checks={panelChecks}
        support={panelSupport}
        onClose={closePanel}
      />
    </>
  );
}

function ChartLegend() {
  return (
    <ul className="legend" aria-label="Legend">
      <li>
        <span className="verdict-ink--disclosed">
          <HarveyBall fill="full" />
        </span>
        Disclosed
      </li>
      <li>
        <span className="verdict-ink--suggested">
          <HarveyBall fill="half" />
        </span>
        Suggested
      </li>
      <li>
        <span className="verdict-ink--not_disclosed">
          <HarveyBall fill="empty" />
        </span>
        Not disclosed
      </li>
      <li className="legend__sep" aria-hidden="true" />
      <StatusLegendIcons />
    </ul>
  );
}
