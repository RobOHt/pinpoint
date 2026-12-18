import { useId } from "react";
import type { Chart, CheckResult, Element, Read, Status, Verdict } from "../verify/types.ts";
import { plural, readLabel, worstStatus } from "../lib/format.ts";
import type { ChartKey, FinalRead } from "../lib/schema.ts";
import { checkedRead, flaggedElements, loweredElements, type ElementVerdicts } from "../lib/support.ts";
import { AgreeBadge, ReadBadge, StatusBadge, StatusIcon, VerdictBadge } from "./badges.tsx";
import { listWords } from "./ChartTable.tsx";

const VERDICT_ORDER: Verdict[] = ["disclosed", "suggested", "not_disclosed"];

function counts(values: Verdict[]): Array<[Verdict, number]> {
  const m = new Map<Verdict, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return VERDICT_ORDER.filter((v) => m.has(v)).map((v) => [v, m.get(v)!]);
}

function VerdictCounts({ values }: { values: Verdict[] }) {
  return (
    <span className="facts__verdicts">
      {counts(values).map(([v, n]) => (
        <span key={v} className="facts__verdict">
          <VerdictBadge verdict={v} /> <span className="muted">{n}</span>
        </span>
      ))}
    </span>
  );
}

/** One sentence on what the support check did to the chart's verdicts and read. */
export function changeSentence(chartRead: Read, after: Read, lowered: string[], flagged: string[]): string {
  if (lowered.length === 0) return "The support check leaves every verdict as the chart has it.";
  if (after !== chartRead) {
    if (after === "not_anticipated") {
      const cause = lowered.filter((id) => flagged.includes(id));
      const list = listWords(cause.length ? cause : lowered);
      return `The support judge does not find every part of ${list} in the cited passages, so the claim no longer reads as anticipated.`;
    }
    return "Every element is disclosed after the support check, so the claim reads as anticipated, which the chart's own read contradicts.";
  }
  return `The support check lowers the ${lowered.length === 1 ? "verdict" : "verdicts"} of ${listWords(lowered)}, and the read stays ${readLabel(after).toLowerCase()}.`;
}

/** Which flagged elements carry the amendment, as one sentence. */
export function amendmentSentence(flagged: string[], amended: string[]): string {
  const carriers = flagged.filter((id) => amended.includes(id));
  if (carriers.length) return `${listWords(carriers)} ${carriers.length === 1 ? "carries" : "carry"} the amendment.`;
  if (!flagged.length) return `The amendment is in ${listWords(amended)}, which the check does not flag.`;
  return `None of them carries the amendment, which is in ${listWords(amended)}.`;
}

function ReadColumn({ label, read, outcome, emphasis = false }: { label: string; read: Read; outcome?: Read; emphasis?: boolean }) {
  const ok = outcome ? read === outcome : null;
  return (
    <div className={`reads__col${emphasis ? " reads__col--after" : ""}`}>
      <p className="reads__label">{label}</p>
      <ReadBadge read={read} />
      {ok !== null && (
        <p className={`reads__agree status-ink--${ok ? "pass" : "fail"}`}>
          <StatusIcon status={ok ? "pass" : "fail"} size={13} />
          {ok ? "Matches the examiner" : "Differs from the examiner"}
        </p>
      )}
    </div>
  );
}

interface ReadPanelProps {
  chartKey: ChartKey;
  chart: Chart;
  final?: FinalRead | null;
  verdicts: Map<string, ElementVerdicts>;
  elements: Element[];
  /** The examiner's outcome for this claim. */
  outcome?: Read;
  /** Elements that carry the amendment (granted and overclaimed charts). */
  amended: Set<string>;
  /** Elements the overclaimed chart rewrote as disclosed. */
  overclaimed?: string[];
  /** Whether the checked chart flags an element that carries the amendment, as the pipeline recorded it. */
  gapFound?: boolean | null;
  referenceLabel: string;
  rollup: CheckResult[];
  examinerAgreement?: { hits: number; of: number } | null;
  onSelectElement?: (id: string) => void;
}

/** The claim level read: what the chart says, the read after the support check, and how both compare with the examiner. */
export function ReadPanel({
  chartKey,
  chart,
  final,
  verdicts,
  elements,
  outcome,
  amended,
  overclaimed = [],
  gapFound,
  referenceLabel: label,
  rollup,
  examinerAgreement,
  onSelectElement,
}: ReadPanelProps) {
  const uid = useId();
  const after = checkedRead(final, verdicts, elements);
  const lowered = loweredElements(verdicts, elements);
  const flagged = flaggedElements(verdicts, elements);
  const amendedList = elements.map((e) => e.id).filter((id) => amended.has(id));
  const showAmendment = chartKey !== "rejected" && amendedList.length > 0;
  const gap = gapFound ?? (showAmendment ? flagged.some((id) => amended.has(id)) : null);
  const rollupStatus = worstStatus(rollup.map((c) => c.status)) as Status | null;
  const chartVerdicts = [...verdicts.values()].map((v) => v.chart);
  const checkedVerdicts = [...verdicts.values()].map((v) => v.checked);

  return (
    <>
      {after ? (
        <div className="reads" role="group" aria-label="Claim level read before and after the support check">
          <ReadColumn label="The chart says" read={chart.read} outcome={outcome} />
          <ReadColumn label="After the support check" read={after} outcome={outcome} emphasis />
        </div>
      ) : (
        <div className="read-card__line">
          <ReadBadge read={chart.read} />
          {outcome && <AgreeBadge ok={chart.read === outcome} />}
        </div>
      )}
      {after && (
        <p className="read-card__change">
          {changeSentence(chart.read, after, lowered, flagged)}{" "}
          <span className="muted">An element counts as disclosed only when the chart and the support judge agree.</span>
        </p>
      )}
      {chart.summary && (
        <figure className="read-card__quote">
          <figcaption className="read-card__summary-label">The chart's summary</figcaption>
          <p className="read-card__summary doc-text">{chart.summary}</p>
        </figure>
      )}
      <dl className="facts">
        {outcome && (
          <div>
            <dt>Examiner</dt>
            <dd>
              {chartKey === "rejected"
                ? `Rejected claim 1 as anticipated by ${label} (lack of novelty).`
                : `Granted the amended claim 1 over ${label}, so it reads as ${readLabel(outcome).toLowerCase()}.`}
            </dd>
          </div>
        )}
        {chartKey === "granted_overclaim" && overclaimed.length > 0 && (
          <div>
            <dt>Overclaimed</dt>
            <dd>
              The chart marks {listWords(overclaimed)} disclosed, citing the closest real passage in {label} word for word at the right
              paragraph.
            </dd>
          </div>
        )}
        <div>
          <dt>Verdicts</dt>
          <dd className="facts__vblock">
            <span className="facts__vline">
              <span className="facts__vlabel">{after ? "In the chart" : "Elements"}</span>
              <VerdictCounts values={chartVerdicts} />
            </span>
            {after && lowered.length > 0 && (
              <span className="facts__vline">
                <span className="facts__vlabel">After the check</span>
                <VerdictCounts values={checkedVerdicts} />
              </span>
            )}
          </dd>
        </div>
        {after && (
          <div>
            <dt>Flagged</dt>
            <dd>
              {flagged.length > 0 ? (
                <>
                  <ul className="elchips" aria-label="Elements not fully disclosed after the support check">
                    {flagged.map((id) => {
                      const carries = amended.has(id) && chartKey !== "rejected";
                      return (
                        <li key={id}>
                          <button
                            type="button"
                            className={`elchip${carries ? " elchip--amended" : ""}`}
                            onClick={onSelectElement ? () => onSelectElement(id) : undefined}
                            aria-describedby={carries ? `${uid}-carries` : `${uid}-show`}
                          >
                            <span className="mono">{id}</span>
                            {carries && <span className="elchip__tag">Amended</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <span id={`${uid}-show`} hidden>
                    Shows its row in the chart.
                  </span>
                  <span id={`${uid}-carries`} hidden>
                    Carries the amendment. Shows its row in the chart.
                  </span>
                  <p className="facts__note">
                    {flagged.length === 1 ? "This element is" : `These ${plural(flagged.length, "element")} are`} not fully disclosed after the
                    support check.
                    {showAmendment && <> {amendmentSentence(flagged, amendedList)}</>}
                    {chartKey === "rejected" && <> The examiner found every feature of this claim in {label}.</>}
                  </p>
                </>
              ) : (
                <>None. Every element but the preamble is disclosed after the support check.</>
              )}
            </dd>
          </div>
        )}
        {showAmendment && gap !== null && (
          <div>
            <dt>{amendedList.length === 1 ? "Amended element" : "Amended elements"}</dt>
            <dd>
              <AgreeBadge
                ok={gap}
                yes={`Gap found in the amended ${amendedList.length === 1 ? "element" : "elements"}`}
                no={`Gap not found in the amended ${amendedList.length === 1 ? "element" : "elements"}`}
              />
            </dd>
          </div>
        )}
        {examinerAgreement && (
          <div>
            <dt>Examiner paragraphs</dt>
            <dd>
              The chart cites a paragraph the examiner cited for {examinerAgreement.hits} of {plural(examinerAgreement.of, "element")}.
            </dd>
          </div>
        )}
        <div>
          <dt>Rollup check</dt>
          <dd>
            {rollupStatus ? (
              <StatusBadge status={rollupStatus}>
                {rollupStatus === "pass" ? "The read follows from the verdicts" : (rollup.find((c) => c.status !== "pass")?.issue ?? "Fails")}
              </StatusBadge>
            ) : (
              <span className="muted">No result</span>
            )}
          </dd>
        </div>
      </dl>
    </>
  );
}
