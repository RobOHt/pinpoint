import { useState } from "react";
import type { Chart, ChartRow, CheckResult, DocumentData, Element, Paragraph, Status } from "../verify/types.ts";
import type { ExaminerCell } from "../lib/examiner.ts";
import { CHECK_ORDER, checkLabel, pad4, pinpoint, worstStatus } from "../lib/format.ts";
import type { ElementVerdicts } from "../lib/support.ts";
import { segment } from "../lib/text.ts";
import { CheckPill, StatusIcon, VerdictBadge } from "./badges.tsx";
import { partsSummary, SupportParts } from "./SupportParts.tsx";
import { VerdictCell } from "./VerdictCell.tsx";

export function rowDomId(prefix: string, elementId: string): string {
  return `${prefix}-row-${elementId.replace(/[^A-Za-z0-9]+/g, "-").replace(/-+$/, "")}`;
}

interface ChartTableProps {
  chart: Chart;
  elements: Element[];
  checks: CheckResult[];
  referenceLabel: string;
  /** Prefix for DOM ids, so two tables on one page do not clash. */
  idPrefix?: string;
  examiner?: Map<string, ExaminerCell> | null;
  showExaminer?: boolean;
  amended?: Set<string>;
  /** Added word ranges per element, relative to the element's text. */
  addedByElement?: Map<string, Array<[number, number]>>;
  /** Per element: the chart's verdict, the judge's and the verdict after the support check. */
  verdicts?: Map<string, ElementVerdicts>;
  /** The cited document, so the judge's words for each part can be placed in a paragraph. */
  doc?: DocumentData;
  active?: string | null;
  onActivate?: (id: string | null) => void;
  onOpenCitation: (elementId: string, index: number) => void;
  onOpenParagraph?: (paragraph: number, elementId: string) => void;
  onShowIssue?: (checkId: string) => void;
  caption?: string;
}

interface RowModel {
  key: string;
  id: string;
  element: Element | null;
  row: ChartRow | null;
}

function buildRows(chart: Chart, elements: Element[]): RowModel[] {
  const out: RowModel[] = [];
  const used = new Set<number>();
  for (const el of elements) {
    let found = false;
    chart.rows.forEach((r, i) => {
      if (r.element === el.id) {
        out.push({ key: `${el.id}#${i}`, id: el.id, element: el, row: r });
        used.add(i);
        found = true;
      }
    });
    if (!found) out.push({ key: `${el.id}#none`, id: el.id, element: el, row: null });
  }
  chart.rows.forEach((r, i) => {
    if (!used.has(i)) out.push({ key: `${r.element}#${i}`, id: r.element, element: null, row: r });
  });
  return out;
}

const EXAMINER_LIMIT = 6;

function ExaminerCellView({
  cell,
  cited,
  referenceLabel,
  elementId,
  onOpenParagraph,
}: {
  cell: ExaminerCell | undefined;
  cited: Set<number>;
  referenceLabel: string;
  elementId: string;
  onOpenParagraph?: (paragraph: number, elementId: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (!cell) return <span className="muted small">No examiner paragraph</span>;
  if (cell.amended) {
    return (
      <p className="exam-note">
        <strong>Added by the amendment.</strong> The claim with this feature was granted over {referenceLabel}.
      </p>
    );
  }
  if (cell.changed) {
    return (
      <p className="exam-note">
        <strong>Reworded by the amendment.</strong> No examiner paragraph carries over.
      </p>
    );
  }
  if (!cell.paragraphs.length) return <span className="muted small">No paragraph cited</span>;
  const shown = all ? cell.paragraphs : cell.paragraphs.slice(0, EXAMINER_LIMIT);
  const more = cell.paragraphs.length - shown.length;
  return (
    <div className="exam">
      <ul className="chips" aria-label={`Paragraphs the examiner cited for ${elementId}`}>
        {shown.map((n) => (
          <li key={n}>
            <button
              type="button"
              className={`chip${cited.has(n) ? " chip--match" : ""}`}
              onClick={onOpenParagraph ? () => onOpenParagraph(n, elementId) : undefined}
              disabled={!onOpenParagraph}
            >
              <span className="visually-hidden">{referenceLabel}</span> ¶[{pad4(n)}]
              {cited.has(n) && <span className="visually-hidden">, also cited by the chart</span>}
            </button>
          </li>
        ))}
        {more > 0 && (
          <li>
            <button type="button" className="chip chip--more" onClick={() => setAll(true)}>
              {more} more
            </button>
          </li>
        )}
      </ul>
      {cell.via && (
        <p className="exam-note">
          As cited for rejected <span className="mono">{cell.via}</span>
        </p>
      )}
      {cell.figures.length > 0 && (
        <p className="exam-note">
          {cell.figures.length === 1 ? "Fig." : "Figs."} {cell.figures.join(", ")}
        </p>
      )}
    </div>
  );
}

function ClaimLanguage({ text, added }: { text: string; added?: Array<[number, number]> }) {
  if (!added?.length) return <>{text}</>;
  const segs = segment(
    text,
    added.map(([s, e]) => ({ start: s, end: e, data: true })),
  );
  return (
    <>
      {segs.map((s) =>
        s.covers.length ? (
          <mark key={s.start} className="added">
            {s.text}
          </mark>
        ) : (
          <span key={s.start}>{s.text}</span>
        ),
      )}
    </>
  );
}

export function ChartTable({
  chart,
  elements,
  checks,
  referenceLabel,
  idPrefix = "chart",
  examiner,
  showExaminer = false,
  amended,
  addedByElement,
  verdicts,
  doc,
  active,
  onActivate,
  onOpenCitation,
  onOpenParagraph,
  onShowIssue,
  caption,
}: ChartTableProps) {
  const rows = buildRows(chart, elements);
  const withExaminer = showExaminer && !!examiner;
  const paragraphs = new Map<number, Paragraph>((doc?.paragraphs ?? []).map((p) => [p.n, p]));

  return (
    <div className="ctable-wrap">
      <table className={`ctable${withExaminer ? " ctable--examiner" : ""}`}>
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <colgroup>
          <col className="ctable__c-el" />
          <col className="ctable__c-claim" />
          <col className="ctable__c-evidence" />
          <col className="ctable__c-verdict" />
          <col className="ctable__c-checks" />
          {withExaminer && <col className="ctable__c-exam" />}
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Element</th>
            <th scope="col">Claim language</th>
            <th scope="col">Evidence</th>
            <th scope="col">Verdict</th>
            <th scope="col">Checks</th>
            {withExaminer && <th scope="col">Examiner</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const elChecks = checks.filter((c) => c.element === m.id);
            const kinds = CHECK_ORDER.filter((k) => elChecks.some((c) => c.check === k));
            const extraKinds = [...new Set(elChecks.map((c) => c.check))].filter((k) => !kinds.includes(k));
            const cited = new Set((m.row?.citations ?? []).map((c) => c.paragraph));
            const isAmended = amended?.has(m.id) ?? false;
            const support = m.row ? elChecks.find((c) => c.check === "support") : undefined;
            const v = verdicts?.get(m.id);
            const citedParagraphs = [...cited].map((n) => paragraphs.get(n)).filter((p): p is Paragraph => !!p);
            return (
              <tr
                key={m.key}
                id={rowDomId(idPrefix, m.id)}
                className={`${active === m.id ? "is-active" : ""}${m.row ? "" : " is-missing"}`}
                onMouseEnter={onActivate ? () => onActivate(m.id) : undefined}
                onMouseLeave={onActivate ? () => onActivate(null) : undefined}
                tabIndex={-1}
              >
                <th scope="row" className="ctable__el" data-label="Element">
                  <span className="mono">{m.id}</span>
                  {isAmended && <span className="tag tag--amended">Amended</span>}
                </th>
                <td className="ctable__claim doc-text" data-label="Claim language">
                  {m.element ? (
                    <ClaimLanguage text={m.element.text} added={addedByElement?.get(m.id)} />
                  ) : (
                    <span className="muted">This row names an element that is not in the claim.</span>
                  )}
                </td>
                <td className="ctable__evidence" data-label="Evidence">
                  {!m.row && <span className="muted">The chart has no row for this element.</span>}
                  {m.row?.citations.length === 0 && <span className="muted">No citation.</span>}
                  {m.row?.citations.map((c, i) => {
                    const citeChecks = elChecks.filter((x) => x.citation === i && x.check !== "support");
                    const st = worstStatus(citeChecks.map((x) => x.status));
                    return (
                      <figure key={i} className="cite">
                        <blockquote className="cite__quote doc-text">{c.quote}</blockquote>
                        <figcaption className="cite__meta">
                          <button type="button" className="pinpoint" onClick={() => onOpenCitation(m.id, i)}>
                            {pinpoint(referenceLabel, c.paragraph)}
                            <span className="visually-hidden">, open the paragraph with the quote highlighted</span>
                          </button>
                          {st && (
                            <span
                              className={`cite__status status-ink--${st}`}
                              title={citeStatusTitle(st, citeChecks)}
                              role="img"
                              aria-label={citeStatusTitle(st, citeChecks)}
                            >
                              <StatusIcon status={st} size={13} />
                            </span>
                          )}
                        </figcaption>
                      </figure>
                    );
                  })}
                  {m.row?.analysis && <p className="ctable__analysis">{m.row.analysis}</p>}
                  {m.row && m.row.verdict !== "disclosed" && m.row.missing && (
                    <p className="ctable__missing">
                      <span className="label">Missing in {referenceLabel}</span> {m.row.missing}
                    </p>
                  )}
                </td>
                <td className="ctable__verdict" data-label="Verdict">
                  {m.row ? (
                    v && v.chart === m.row.verdict ? (
                      <VerdictCell chart={v.chart} judge={v.judge} checked={v.checked} />
                    ) : (
                      <VerdictBadge verdict={m.row.verdict} />
                    )
                  ) : (
                    <span className="muted">None</span>
                  )}
                </td>
                {support && (
                  // Shown on narrow screens only: there the row is a card, and the judge's reading belongs in it.
                  // Wide screens show it in the citation panel.
                  <td className="ctable__support" data-label="Support check">
                    <details className="sdetails" open={support.status !== "pass"}>
                      <summary>{partsSummary(support) ?? "The judge's reading of the element"}</summary>
                      <SupportParts result={support} referenceLabel={referenceLabel} cited={citedParagraphs} showVerdicts={false} />
                    </details>
                  </td>
                )}
                <td className="ctable__checks" data-label="Checks">
                  {kinds.length + extraKinds.length === 0 ? (
                    <span className="muted small">No results</span>
                  ) : (
                    <ul className="pills">
                      {[...kinds, ...extraKinds].map((k) => {
                        const ofKind = elChecks.filter((c) => c.check === k);
                        const st = worstStatus(ofKind.map((c) => c.status)) as Status;
                        const firstIssue = ofKind.find((c) => c.status === st && c.status !== "pass");
                        return (
                          <li key={k}>
                            <CheckPill
                              kind={k}
                              status={st}
                              detail={firstIssue?.issue}
                              onClick={firstIssue && onShowIssue ? () => onShowIssue(firstIssue.id) : undefined}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </td>
                {withExaminer && (
                  <td className="ctable__exam" data-label="Examiner">
                    <ExaminerCellView
                      cell={examiner?.get(m.id)}
                      cited={cited}
                      referenceLabel={referenceLabel}
                      elementId={m.id}
                      onOpenParagraph={onOpenParagraph}
                    />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function listWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function citeStatusTitle(st: Status, results: CheckResult[]): string {
  const names = [...new Set(results.map((r) => checkLabel(r.check)))];
  if (st === "pass") return `${listWords(names)} ${names.length === 1 ? "check passes" : "checks pass"} for this citation.`;
  const bad = results.filter((r) => r.status === st);
  return bad.map((r) => `${checkLabel(r.check)} check ${st === "fail" ? "fails" : "warns"}. ${r.issue}`).join(" ");
}
