import type { CheckResult, Paragraph } from "../verify/types.ts";
import { pad4 } from "../lib/format.ts";
import { locateQuote } from "../lib/locate.ts";
import { supportDetails } from "../lib/support.ts";
import { StatusIcon, VerdictBadge } from "./badges.tsx";
import { IconWarn } from "./icons.tsx";

/** The cited paragraph that holds a quote of the judge, found as the judge grounds it (case aside). */
export function paragraphOfQuote(quote: string, cited: Paragraph[]): number | null {
  if (!quote.trim()) return null;
  for (const p of cited) if (locateQuote(quote, p.text)) return p.n;
  const q = quote.toLowerCase().replace(/\s+/g, " ").trim();
  for (const p of cited) if (p.text.toLowerCase().replace(/\s+/g, " ").includes(q)) return p.n;
  return null;
}

interface SupportPartsProps {
  /** The support check result of one element. */
  result: CheckResult;
  referenceLabel: string;
  /** The paragraphs the row cites, so each found part can say where its words are. */
  cited?: Paragraph[];
  /** Show the chart's and the judge's verdicts above the parts. */
  showVerdicts?: boolean;
}

/**
 * The support judge's reading of one element: the element split into its parts, each found with the words
 * that disclose it or marked missing, and the judge's summary of what is missing.
 */
export function SupportParts({ result, referenceLabel, cited = [], showVerdicts = true }: SupportPartsProps) {
  const d = supportDetails(result);
  if (!d) return null;
  const parts = d.parts ?? [];
  return (
    <div className="sparts">
      {showVerdicts && (d.chart_verdict || d.judge_verdict) && (
        <dl className="sparts__verdicts">
          {d.chart_verdict && (
            <div>
              <dt>Chart</dt>
              <dd>
                <VerdictBadge verdict={d.chart_verdict} />
              </dd>
            </div>
          )}
          {d.judge_verdict && (
            <div>
              <dt>Judge</dt>
              <dd>
                <VerdictBadge verdict={d.judge_verdict} />
              </dd>
            </div>
          )}
        </dl>
      )}
      {parts.length > 0 ? (
        <ul className="sparts__list" aria-label="The element's parts, as the judge splits it">
          {parts.map((p, i) => {
            const at = p.found && p.quote && p.grounded !== false ? paragraphOfQuote(p.quote, cited) : null;
            return (
              <li key={i} className={`sparts__part${p.found ? "" : " is-missing"}`}>
                <span className={`sparts__mark status-ink--${p.found ? "pass" : "fail"}`}>
                  <StatusIcon status={p.found ? "pass" : "fail"} size={12} />
                </span>
                <span className="sparts__body">
                  <span className="sparts__name">
                    {p.found && <span className="visually-hidden">Found. </span>}
                    {p.part || <span className="muted">Unnamed part</span>}
                    {!p.found && <span className="sparts__tag">Missing</span>}
                  </span>
                  {p.quote && (
                    <span className="sparts__quote">
                      {!p.found && <span className="sparts__qlabel">Closest words </span>}
                      <span className="sparts__qtext">“{p.quote}”</span>
                      {at !== null && <span className="sparts__pin mono"> {referenceLabel} ¶[{pad4(at)}]</span>}
                    </span>
                  )}
                  {p.found && p.grounded === false && (
                    <span className="sparts__flag">
                      <IconWarn size={12} /> Not in the cited paragraphs
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="sparts__none">The judge did not list the element's parts.</p>
      )}
      {d.missing && (
        <p className="sparts__missing">
          <span className="label">Missing</span> {d.missing}
        </p>
      )}
    </div>
  );
}

/** "2 of 3 parts found", for a summary line. */
export function partsSummary(result: CheckResult | null | undefined): string | null {
  const parts = supportDetails(result)?.parts ?? [];
  if (!parts.length) return null;
  const found = parts.filter((p) => p.found).length;
  return `${found} of ${parts.length} ${parts.length === 1 ? "part" : "parts"} found`;
}
