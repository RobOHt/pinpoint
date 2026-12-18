import { useEffect, useState, type MouseEvent } from "react";
import { PlaceholderNote, StatusBadge } from "../components/badges.tsx";
import { BarChart, type BarSeries } from "../components/BarChart.tsx";
import { columnFormats, DataTable, parseNumeric, type NumericUnit } from "../components/DataTable.tsx";
import { Headlines, HeadlinesLoading } from "../components/Headlines.tsx";
import { Page } from "../components/Layout.tsx";
import { ErrorState, Loading } from "../components/states.tsx";
import { loadEvals, paths, useResource } from "../lib/data.ts";
import { formatCell, formatDate, formatInt } from "../lib/format.ts";
import { useRoute } from "../lib/router.ts";
import type { Cell, EvalStage, Gate } from "../lib/schema.ts";

const OPS: Record<string, string> = { ">=": "≥", "<=": "≤", ">": ">", "<": "<", "==": "=", "=": "=" };

/** Older stage files list metrics as [{name, value}] instead of columns and rows. */
function normalizeStage(stage: EvalStage & { metrics?: unknown }): EvalStage {
  if (Array.isArray(stage.columns) && Array.isArray(stage.rows)) return stage;
  const metrics = Array.isArray(stage.metrics) ? (stage.metrics as Array<Record<string, Cell>>) : [];
  const keys = [...new Set(metrics.flatMap((m) => Object.keys(m)))];
  return { ...stage, columns: keys, rows: metrics.map((m) => keys.map((k) => m[k] ?? null)) };
}

/**
 * The bar chart a stage asks for. Values may be numbers or numbers written as text ("41.5%", "$0.137"); bars use
 * the number, labels keep the text as written, and the axis takes the unit of the text.
 */
export function stageChart(stage: EvalStage): { categories: string[]; series: BarSeries[]; decimals: number; unit: NumericUnit } | null {
  const chart = stage.chart;
  if (!chart || chart.type !== "bar") return null;
  const xi = stage.columns.indexOf(chart.x);
  if (xi < 0) return null;
  const ys = (chart.y ?? []).map((name) => ({ name, i: stage.columns.indexOf(name) })).filter((y) => y.i >= 0);
  if (!ys.length || !stage.rows.length) return null;
  const formats = columnFormats(stage.columns, stage.rows);
  const decimals = Math.max(2, ...ys.map((y) => formats[y.i].decimals));
  const units = new Set<NumericUnit>();
  const series: BarSeries[] = ys.map((y) => {
    const parsed = stage.rows.map((r) => parseNumeric(r[y.i]));
    for (const p of parsed) if (p) units.add(p.unit);
    return {
      name: y.name,
      values: parsed.map((p) => (p ? p.value : null)),
      labels: stage.rows.map((r) => (typeof r[y.i] === "string" && parseNumeric(r[y.i]) ? (r[y.i] as string).trim() : null)),
    };
  });
  // Bars on one axis need one unit; a chart that mixes them, or has no number at all, is left to the table.
  if (units.size > 1 || !series.some((s) => s.values.some((v) => v !== null))) return null;
  return {
    categories: stage.rows.map((r) => String(r[xi] ?? "")),
    series,
    decimals,
    unit: [...units][0] ?? "",
  };
}

function StageView({ stage }: { stage: EvalStage }) {
  const chart = stageChart(stage);
  return (
    <section className="stage" id={`stage-${stage.id}`} aria-labelledby={`stage-${stage.id}-h`}>
      <h2 id={`stage-${stage.id}-h`}>{stage.title}</h2>
      {stage.question && <p className="stage__q">{stage.question}</p>}
      <dl className="stage__meta">
        {stage.dataset && (
          <div>
            <dt>Dataset</dt>
            <dd>{stage.dataset}</dd>
          </div>
        )}
        {typeof stage.n === "number" && (
          <div>
            <dt>n</dt>
            <dd>{formatInt(stage.n)}</dd>
          </div>
        )}
      </dl>
      <div className="stage__body">
        {stage.columns.length > 0 && stage.rows.length > 0 ? (
          <DataTable columns={stage.columns} rows={stage.rows} caption={stage.title} />
        ) : (
          <p className="muted stage__empty">This release has no results for this stage.</p>
        )}
        {chart && (
          <BarChart
            title={`${chart.series.map((s) => s.name).join(" and ")} by ${stage.chart!.x.toLowerCase()}`}
            categories={chart.categories}
            series={chart.series}
            decimals={chart.decimals}
            unit={chart.unit}
          />
        )}
      </div>
      {stage.notes && <p className="stage__notes">{stage.notes}</p>}
    </section>
  );
}

function GateView({ gate }: { gate: Gate }) {
  const ok = gate.status === "pass";
  const checked = formatDate(gate.checked);
  const failing = gate.rules.filter((r) => !r.ok).length;
  return (
    <div className="gate">
      <div className="gate__status">
        <StatusBadge status={ok ? "pass" : "fail"}>{ok ? "Gate passes" : "Gate fails"}</StatusBadge>
      </div>
      <p className="gate__text">
        {ok
          ? `Every rule holds${checked ? ` as of ${checked}` : ""}. A change to the pipeline that breaks a rule fails the build.`
          : `${formatInt(failing)} of ${formatInt(gate.rules.length)} rules fail${checked ? ` as of ${checked}` : ""}. The pipeline change that caused it does not ship.`}
      </p>
      {gate.rules.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Regression gate rules">
          <table className="dtable">
            <caption className="visually-hidden">Regression gate rules</caption>
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Rule</th>
                <th scope="col" className="num">
                  Value
                </th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {gate.rules.map((r, i) => (
                <tr key={`${r.metric}-${i}`}>
                  <th scope="row">
                    <span className="mono">{r.metric}</span>
                    {r.why && <span className="gate__why">{r.why}</span>}
                  </th>
                  <td className="nowrap">
                    {OPS[r.op] ?? r.op} {typeof r.threshold === "number" ? formatCell(r.threshold, decimalsOf(r.threshold)) : r.threshold}
                  </td>
                  <td className="num">{typeof r.value === "number" ? formatCell(r.value, decimalsOf(r.value)) : (r.value ?? "")}</td>
                  <td>
                    <StatusBadge status={r.ok ? "pass" : "fail"}>{r.ok ? "Holds" : "Broken"}</StatusBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function decimalsOf(v: number): number {
  if (Number.isInteger(v)) return 0;
  return Math.min(3, (v.toString().split(".")[1] ?? "").length);
}

export default function Evals() {
  const evals = useResource(paths.evals, loadEvals);
  const route = useRoute();
  const focus = route.query.get("s");
  const [current, setCurrent] = useState<string | null>(null);
  const stages = evals.data ? evals.data.stages.map(normalizeStage) : [];

  // Scroll to the stage named in the address (#/evals?s=retrieval).
  useEffect(() => {
    if (evals.status !== "ready" || !focus) return;
    const el = document.getElementById(`stage-${focus}`);
    if (el) el.scrollIntoView({ block: "start" });
  }, [evals.status, focus]);

  // Mark the section in view in the table of contents.
  useEffect(() => {
    if (evals.status !== "ready" || typeof IntersectionObserver === "undefined") return;
    const ids = ["evals-headline", "evals-gate", ...stages.map((s) => `stage-${s.id}`)];
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setCurrent(visible[0].target.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evals.status, stages.length]);

  const scrollTo = (id: string) => (e: MouseEvent) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" });
    setCurrent(id);
  };

  return (
    <Page
      title="Evals"
      lede="Every stage of the pipeline is measured on its own, against what the examiner actually did. Each stage answers one question, and the regression gate fails the build when a guarded metric drops below its floor."
    >
      {evals.status === "loading" && (
        <>
          <HeadlinesLoading />
          <Loading lines={8} />
        </>
      )}
      {evals.status === "error" && <ErrorState title="The evaluation results could not be loaded" error={evals.error} onRetry={evals.retry} />}
      {evals.status === "ready" && (
        <div className="evals-layout">
          <nav className="toc" aria-label="Stages">
            <ol>
              {[
                { id: "evals-headline", title: "Headline" },
                ...(evals.data.gate ? [{ id: "evals-gate", title: "Regression gate" }] : []),
                ...stages.map((s) => ({ id: `stage-${s.id}`, title: s.title })),
              ].map((item) => (
                <li key={item.id}>
                  <a href={`#/evals?s=${item.id.replace(/^stage-/, "")}`} onClick={scrollTo(item.id)} className={current === item.id ? "is-current" : undefined}>
                    {item.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="evals-main">
            {evals.data.placeholder && <PlaceholderNote>The numbers on this page are placeholders until the evaluation runs.</PlaceholderNote>}
            <section id="evals-headline" aria-labelledby="evals-headline-h">
              <h2 id="evals-headline-h" className="visually-hidden">
                Headline
              </h2>
              {evals.data.headline?.length ? <Headlines items={evals.data.headline} /> : <p className="muted">No headline numbers yet.</p>}
              {evals.data.generated && formatDate(evals.data.generated) && (
                <p className="muted small evals-generated">Generated on {formatDate(evals.data.generated)}.</p>
              )}
            </section>
            {evals.data.gate && (
              <section id="evals-gate" className="stage" aria-labelledby="evals-gate-h">
                <h2 id="evals-gate-h">Regression gate</h2>
                <p className="stage__q">Does every guarded metric stay above its floor?</p>
                <GateView gate={evals.data.gate} />
              </section>
            )}
            {stages.map((s) => (
              <StageView key={s.id} stage={s} />
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}
