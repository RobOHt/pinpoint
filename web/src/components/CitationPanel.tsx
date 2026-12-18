import { useLayoutEffect, useRef, useState } from "react";
import type { CheckResult, DocumentData, Paragraph, Verdict } from "../verify/types.ts";
import type { CaseReference } from "../lib/schema.ts";
import { checkLabel, pad4, pinpoint } from "../lib/format.ts";
import { analyzeCitation, MarkedParagraph } from "../lib/highlight.tsx";
import { isVerdict } from "../lib/support.ts";
import { CheckPill, StatusIcon, VerdictBadge } from "./badges.tsx";
import { IconChevronDown, IconClose, IconExternal } from "./icons.tsx";
import { partsSummary, SupportParts } from "./SupportParts.tsx";
import { VerdictCell } from "./VerdictCell.tsx";

export interface PanelTarget {
  paragraph: number;
  quote?: string;
  start?: number;
  end?: number;
  elementId?: string;
  elementText?: string;
  verdict?: string;
  /** The support judge's verdict and the verdict after the support check, when the judge ran on the row. */
  judgeVerdict?: Verdict | null;
  checkedVerdict?: Verdict | null;
  /** Every paragraph the row cites: the judge reads them together. */
  citedParagraphs?: number[];
  source: "chart" | "examiner";
}

interface CitationPanelProps {
  target: PanelTarget | null;
  doc: DocumentData;
  reference: CaseReference;
  /** Check results that belong to this citation. */
  checks?: CheckResult[];
  /** The support check result of the element, shown for every citation of the row. */
  support?: CheckResult | null;
  onClose: () => void;
}

const CONTEXT = 2;

export function CitationPanel({ target, doc, reference, checks = [], support = null, onClose }: CitationPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [view, setView] = useState<PanelTarget | null>(target);
  const [before, setBefore] = useState(CONTEXT);
  const [after, setAfter] = useState(CONTEXT);
  const [prevTarget, setPrevTarget] = useState(target);

  if (prevTarget !== target) {
    setPrevTarget(target);
    setView(target);
    setBefore(CONTEXT);
    setAfter(CONTEXT);
  }

  // Bring the highlight (or the cited paragraph) into view. Only the panel's own scroll area moves; the page
  // behind the panel stays where it is. It needs the dialog open, since a closed dialog has no layout.
  const scrollToHighlight = () => {
    const body = bodyRef.current;
    if (!body || !dialogRef.current?.open) return;
    const anchor = markRef.current ?? body.querySelector<HTMLElement>(".para.is-cited");
    if (!anchor) return;
    const b = body.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const offset = a.top - b.top + body.scrollTop;
    const centered = markRef.current ? offset - (b.height - a.height) / 2 : offset - 12;
    body.scrollTop = Math.max(0, centered);
  };

  // Open and close the native dialog with the target, before the browser paints.
  useLayoutEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (target && !d.open) {
      returnFocus.current = document.activeElement as HTMLElement | null;
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
      scrollToHighlight();
    } else if (!target && d.open) {
      if (typeof d.close === "function") d.close();
      else d.removeAttribute("open");
      returnFocus.current?.focus?.();
    }
    // scrollToHighlight reads refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  // A jump to another paragraph inside the open panel.
  useLayoutEffect(() => {
    if (view) scrollToHighlight();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const label = reference.label || "D1";
  const idx = view ? doc.paragraphs.findIndex((p) => p.n === view.paragraph) : -1;
  const para = idx >= 0 ? doc.paragraphs[idx] : undefined;
  const analysis = view ? analyzeCitation(view, para, doc, label) : null;
  const lo = idx >= 0 ? Math.max(0, idx - before) : 0;
  const hi = idx >= 0 ? Math.min(doc.paragraphs.length, idx + after + 1) : 0;
  const isOriginal = view && target && view.paragraph === target.paragraph;
  const deterministic = checks.filter((c) => c.check !== "support");
  const showSupport = !!support && view?.source === "chart" && support.element === view?.elementId;
  const cited: Paragraph[] = (view?.citedParagraphs ?? [])
    .map((n) => doc.paragraphs.find((p) => p.n === n))
    .filter((p): p is Paragraph => !!p);

  const jumpTo = (n: number) => {
    if (!view) return;
    setView({ ...view, paragraph: n, start: undefined, end: undefined });
    setBefore(CONTEXT);
    setAfter(CONTEXT);
  };

  return (
    <dialog
      ref={dialogRef}
      className="panel"
      aria-labelledby="panel-title"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      {view && (
        <div className="panel__inner">
          <header className="panel__head">
            <div>
              <p className="eyebrow">{view.source === "examiner" ? "Cited by the examiner" : "Cited in the chart"}</p>
              <h2 id="panel-title" className="panel__title mono">
                {pinpoint(label, view.paragraph)}
              </h2>
              <p className="panel__ref">
                {reference.cited_as || reference.pub}
                {reference.title ? `, ${reference.title}` : ""}
              </p>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close the paragraph view">
              <IconClose size={18} />
            </button>
          </header>

          <div className="panel__top">
            {view.elementId && (
              <section className="panel__context" aria-label="Claim element">
                <div className="panel__el">
                  <span className="mono">{view.elementId}</span>
                  {view.verdict &&
                    (isVerdict(view.verdict) && (view.judgeVerdict || view.checkedVerdict) ? (
                      <VerdictCell chart={view.verdict} judge={view.judgeVerdict} checked={view.checkedVerdict} />
                    ) : (
                      <VerdictBadge verdict={view.verdict} />
                    ))}
                </div>
                {view.elementText && <p className="panel__el-text doc-text">{view.elementText}</p>}
              </section>
            )}

            {(analysis?.note || (isOriginal && deterministic.length > 0)) && (
              <section className="panel__checks" aria-label="Checks for this citation">
                {analysis?.note && (
                  <p className={`panel__note tone--${analysis.tone}`}>
                    {analysis.note}
                    {analysis.elsewhere.length > 0 && (
                      <span className="panel__jumps">
                        {analysis.elsewhere.slice(0, 4).map((n) => (
                          <button key={n} type="button" className="chip" onClick={() => jumpTo(n)}>
                            Show ¶[{pad4(n)}]
                          </button>
                        ))}
                      </span>
                    )}
                  </p>
                )}
                {isOriginal && deterministic.length > 0 && (
                  <ul className="panel__results">
                    {deterministic.every((c) => c.status === "pass") ? (
                      <li className="status-ink--pass">
                        <StatusIcon status="pass" size={13} />
                        <span>{allPassLine(deterministic)}</span>
                      </li>
                    ) : (
                      deterministic.map((c) => (
                        <li key={c.id} className={`status-ink--${c.status}`}>
                          <StatusIcon status={c.status} size={13} />
                          <span>
                            <strong>{checkLabel(c.check)}</strong>
                            {c.status === "pass" ? passDetail(c) : ` ${c.issue}`}
                            {c.status !== "pass" && c.fix && <span className="muted"> {c.fix}</span>}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </section>
            )}

            {showSupport && support && (
              <section className="panel__support" aria-label="Support check">
                <details open={support.status !== "pass"}>
                  <summary className="panel__support-head">
                    <IconChevronDown size={14} className="panel__support-chev" />
                    <span className="panel__support-title">Support check</span>
                    <CheckPill kind="support" status={support.status} detail={support.status !== "pass" ? support.issue : undefined} />
                    {partsSummary(support) && <span className="panel__support-count">{partsSummary(support)}</span>}
                  </summary>
                  <p className="panel__support-intro">
                    The judge reads every paragraph the row cites, splits the element into its parts and quotes the words that disclose
                    each part.
                  </p>
                  <SupportParts result={support} referenceLabel={label} cited={cited} />
                </details>
              </section>
            )}
          </div>

          <div className="panel__body" ref={bodyRef} tabIndex={0} aria-label={`${label} paragraphs around ${pinpoint(label, view.paragraph)}`}>
            {idx < 0 ? (
              <p className="muted">This paragraph number is not in {label}.</p>
            ) : (
              <>
                {lo > 0 && (
                  <button type="button" className="btn btn--quiet panel__more" onClick={() => setBefore((b) => b + 3)}>
                    Show earlier paragraphs
                  </button>
                )}
                {doc.paragraphs.slice(lo, hi).map((p) => {
                  const isCited = p.n === view.paragraph;
                  return (
                    <article key={p.n} className={`para${isCited ? " is-cited" : ""}`} aria-current={isCited ? "true" : undefined}>
                      <span className="para__n mono">[{pad4(p.n)}]</span>
                      <p className="para__text doc-text">
                        {isCited && analysis ? <MarkedParagraph text={p.text} highlights={analysis.highlights} markRef={markRef} /> : p.text}
                      </p>
                    </article>
                  );
                })}
                {hi < doc.paragraphs.length && (
                  <button type="button" className="btn btn--quiet panel__more" onClick={() => setAfter((a) => a + 3)}>
                    Show later paragraphs
                  </button>
                )}
              </>
            )}
          </div>

          <footer className="panel__foot">
            {doc.source_url && (
              <a href={doc.source_url} target="_blank" rel="noopener noreferrer" className="link-ext">
                Open {label} on Google Patents <IconExternal size={13} />
              </a>
            )}
            {doc.numbering && <span className="muted small">Numbering {doc.numbering === "eps" ? "from the EPO publication" : "in publication order"}</span>}
          </footer>
        </div>
      )}
    </dialog>
  );
}

function passDetail(c: CheckResult): string {
  const match = typeof c.details?.match === "string" ? c.details.match : null;
  if (c.check === "quote" && match) return ` passes (${match} match).`;
  return " passes.";
}

/** One line for a citation whose checks all pass: "Quote, locator and anchor checks pass (exact match)." */
export function allPassLine(results: CheckResult[]): string {
  const names = [...new Set(results.map((c) => checkLabel(c.check).toLowerCase()))];
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "");
  const quote = results.find((c) => c.check === "quote");
  const match = quote && typeof quote.details?.match === "string" ? quote.details.match : null;
  const text = `${list} ${names.length === 1 ? "check passes" : "checks pass"}${match ? ` (${match} match)` : ""}.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
