import { CheckName, PlaceholderNote, ReadBadge, StatusIcon } from "../components/badges.tsx";
import { IconArrowRight } from "../components/icons.tsx";
import { Headlines, HeadlinesLoading } from "../components/Headlines.tsx";
import { Loading } from "../components/states.tsx";
import type { CheckResult, Element, Read, Status } from "../verify/types.ts";
import { loadCase, loadEvals, loadFaults, loadIndex, paths, useResource } from "../lib/data.ts";
import { formatInt, pinpoint, plural } from "../lib/format.ts";
import { locateQuote } from "../lib/locate.ts";
import { chartHref, href } from "../lib/router.ts";
import { claimOf, type CaseBundle, type ChartKey, type FaultsFile, type SupportPart } from "../lib/schema.ts";
import { JUDGE_STAGES, stageHref } from "../lib/stages.ts";
import { overclaimedElements, supportDetails } from "../lib/support.ts";
import { addedRanges, elementRange, segment, truncate } from "../lib/text.ts";
import { displayTitle } from "../lib/titles.ts";

interface Example {
  chartKey: ChartKey;
  element: Element;
  index: number;
  paragraph: number;
  quote: string;
  quoteDetail: string;
  /** Every deterministic check on this element and citation passes. */
  allPass: boolean;
  support: CheckResult;
  parts: SupportPart[];
  added: Array<[number, number]>;
}

const CHART_PHRASE: Record<ChartKey, string> = {
  rejected: "rejected claim 1",
  granted: "granted claim 1",
  granted_overclaim: "overclaimed chart of granted claim 1",
};

/**
 * A citation of the featured case whose quote is verbatim and in place while the support check rejects it.
 * The overclaimed chart comes first, and in it a rewritten element, since that is the citation the
 * deterministic checks cannot catch by design.
 */
export function findExample(bundle: CaseBundle): Example | null {
  for (const key of ["granted_overclaim", "granted", "rejected"] as const) {
    const chart = bundle.charts?.[key];
    const checks = bundle.checks?.[key] ?? [];
    const claim = claimOf(key);
    const claimData = bundle.claims[claim];
    if (!chart) continue;
    const preferred = new Set(key === "granted_overclaim" ? overclaimedElements(chart) : []);
    const rank = (el: string) => {
      const s = checks.find((c) => c.check === "support" && c.element === el);
      return (preferred.has(el) ? 0 : 2) + (s?.status === "fail" ? 0 : 1);
    };
    const rows = [...chart.rows].sort((a, b) => rank(a.element) - rank(b.element));
    for (const row of rows) {
      const element = claimData.elements.find((e) => e.id === row.element);
      if (!element) continue;
      const support = checks.find((c) => c.check === "support" && c.element === row.element && c.status !== "pass");
      if (!support) continue;
      for (let i = 0; i < row.citations.length; i++) {
        const cite = row.citations[i];
        const quoteCheck = checks.find((c) => c.check === "quote" && c.element === row.element && c.citation === i);
        let quoteDetail: string;
        if (quoteCheck) {
          if (quoteCheck.status !== "pass") continue;
          const match = typeof quoteCheck.details?.match === "string" ? quoteCheck.details.match : "exact";
          quoteDetail = match === "exact" ? "verbatim" : `a ${match} match`;
        } else {
          const para = bundle.document.paragraphs.find((p) => p.n === cite.paragraph);
          const loc = para ? locateQuote(cite.quote, para.text) : null;
          if (!loc || loc.level !== "exact") continue;
          quoteDetail = "verbatim";
        }
        const deterministic = checks.filter(
          (c) => c.check !== "support" && ((c.element === row.element && (c.citation === i || c.citation === null)) || c.element === null),
        );
        let added: Array<[number, number]> = [];
        if (claim === "granted") {
          const r = elementRange(claimData.text, element);
          if (r) {
            added = addedRanges(claimData.text, [element], bundle.claims.granted.amendment).map(
              ([s, e]) => [s - r[0], e - r[0]] as [number, number],
            );
          }
        }
        return {
          chartKey: key,
          element,
          index: i,
          paragraph: cite.paragraph,
          quote: cite.quote,
          quoteDetail,
          allPass: deterministic.length > 0 && deterministic.every((c) => c.status === "pass"),
          support,
          parts: supportDetails(support)?.parts ?? [],
          added,
        };
      }
    }
  }
  return null;
}

function Marked({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  if (!ranges.length) return <>{text}</>;
  return (
    <>
      {segment(
        text,
        ranges.map(([s, e]) => ({ start: s, end: e, data: true })),
      ).map((s) =>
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

function ExampleCard({ bundle }: { bundle: CaseBundle }) {
  const ex = findExample(bundle);
  const label = bundle.reference?.label || "D1";
  if (!ex) return <ConceptCard />;
  const link = chartHref(bundle.id, ex.chartKey, { el: ex.element.id, c: ex.index });
  const shownParts = ex.parts.slice(0, 3);
  return (
    <figure className="excard" aria-label="An example citation and its two checks">
      <div className="excard__top">
        <p className="eyebrow">
          <span className="mono">{bundle.id}</span>, {CHART_PHRASE[ex.chartKey]}
        </p>
        <p className="excard__el doc-text">
          <span className="claim-el__tag excard__tag">{ex.element.id}</span>
          <Marked text={truncate(ex.element.text, 220)} ranges={ex.added.filter(([, e]) => e <= 220)} />
        </p>
        <blockquote className="excard__quote doc-text">{truncate(ex.quote, 200)}</blockquote>
        <p className="excard__pin mono">{pinpoint(label, ex.paragraph)}</p>
      </div>
      <ol className="excard__checks">
        <li className="status-ink--pass">
          <StatusIcon status="pass" size={15} />
          <span>
            <strong>The quote is there.</strong> It is at {pinpoint(label, ex.paragraph)}, {ex.quoteDetail}
            {ex.allPass ? ", and every deterministic check passes." : "."}
            <span className="excard__kind">Deterministic checks</span>
          </span>
        </li>
        <li className={`status-ink--${ex.support.status}`}>
          <StatusIcon status={ex.support.status} size={15} />
          <span>
            <strong>{ex.support.status === "fail" ? "It does not disclose the element." : "It only partly discloses the element."}</strong>{" "}
            {ex.support.issue}
            {shownParts.length > 0 && (
              <ul className="excard__parts" aria-label="The element's parts, as the judge splits it">
                {shownParts.map((p, i) => (
                  <li key={i} className={p.found ? "status-ink--pass" : "status-ink--fail"}>
                    <StatusIcon status={p.found ? "pass" : "fail"} size={12} />
                    <span>
                      <span className="visually-hidden">{p.found ? "Found. " : "Missing. "}</span>
                      {truncate(p.part, 110)}
                    </span>
                  </li>
                ))}
                {ex.parts.length > shownParts.length && <li className="excard__more">{ex.parts.length - shownParts.length} more parts</li>}
              </ul>
            )}
            <span className="excard__kind">Support judge, {ex.support.certainty ?? "model"}</span>
          </span>
        </li>
      </ol>
      <figcaption className="excard__foot">
        <a href={link}>
          Open this citation <IconArrowRight size={14} />
        </a>
      </figcaption>
    </figure>
  );
}

function ConceptCard() {
  return (
    <figure className="excard excard--concept" aria-label="The two checks on every citation">
      <div className="excard__top">
        <p className="eyebrow">Every citation</p>
        <p className="excard__el doc-text">
          <span className="claim-el__tag excard__tag">1[b]</span>a claim element, and the passage cited for it
        </p>
        <p className="excard__pin mono">D1 ¶[0039]</p>
      </div>
      <ol className="excard__checks">
        <li className="status-ink--pass">
          <StatusIcon status="pass" size={15} />
          <span>
            <strong>Is the quote really there?</strong> Quote, locator and anchor checks prove it, character by character.
            <span className="excard__kind">Deterministic checks</span>
          </span>
        </li>
        <li className="status-ink--fail">
          <StatusIcon status="fail" size={15} />
          <span>
            <strong>Does the passage disclose the element?</strong> The support judge reads it and names any missing part.
            <span className="excard__kind">Model judgment</span>
          </span>
        </li>
      </ol>
    </figure>
  );
}

const FAILURES: Array<{ kind: string; title: string; body: string; check: string; how: string }> = [
  {
    kind: "unsupported_passage",
    title: "A real quote that does not support the element",
    body: "The words are verbatim at the cited paragraph, but the passage describes another part, or only half of the element.",
    check: "support",
    how: "The support judge reads the passage against every part of the element and names what is missing.",
  },
  {
    kind: "prefix_anchor",
    title: "A highlight on a different sentence",
    body: "The highlighted span starts with the same words as the quote and then runs into another sentence, so the reader is shown the wrong text.",
    check: "anchor",
    how: "The anchor check compares the highlighted span with the quote, character by character.",
  },
  {
    kind: "artifact_newline",
    title: "An extraction artifact inside a verbatim quote",
    body: "A line or bullet break in the source became a stray letter n, or a hyphen split a word, inside text presented as a quotation.",
    check: "quote",
    how: "The quote check matches under an explicit normalization ladder and names the artifact it finds.",
  },
  {
    kind: "rollup_contradiction",
    title: "A claim read that contradicts its own elements",
    body: "The chart calls the claim anticipated while one of its elements is marked not disclosed, or the other way round.",
    check: "rollup",
    how: "The rollup check derives the claim level read from the element verdicts and compares.",
  },
];

const STEPS: Array<{ title: string; body: string; metric: string; stages: string[] }> = [
  {
    title: "Parse the claim",
    body: "Split claim 1 into elements 1[pre], 1[a], 1[b] and so on, each with its character offsets.",
    metric: "Agreement with the examiner's feature split",
    stages: ["segmentation"],
  },
  {
    title: "Retrieve paragraphs",
    body: "Rank the numbered paragraphs of D1 for each element with lexical and dense retrieval.",
    metric: "Recall of examiner paragraphs in the top k",
    stages: ["retrieval"],
  },
  {
    title: "Chart with a JSON contract",
    body: "A model writes a verdict, verbatim quotes, pinpoints and a short analysis per element, in a fixed schema.",
    metric: "Claim level read against the examiner",
    stages: ["endtoend"],
  },
  {
    title: "Verify",
    body: "Deterministic checks prove coverage, each quote, its paragraph, its highlight and the claim level read.",
    metric: "Injected faults caught, false alarms on clean charts",
    stages: ["faults"],
  },
  {
    title: "Judge support",
    body: "A model decides whether each cited passage discloses every part of its element and names what is missing.",
    metric: "Overclaimed rows caught, gaps found in amended elements",
    stages: JUDGE_STAGES,
  },
];

function faultStat(faults: FaultsFile | undefined, kind: string): string | null {
  const f = faults?.kinds.find((k) => k.kind === kind);
  if (!f || !f.n || typeof f.caught !== "number") return null;
  const alarms = typeof f.false_alarms_on_clean === "number" ? `, ${plural(f.false_alarms_on_clean, "false alarm")} on clean charts` : "";
  return `Caught ${formatInt(f.caught)} of ${formatInt(f.n)} injected${alarms}.`;
}

export default function Overview() {
  const index = useResource(paths.index, loadIndex);
  const evals = useResource(paths.evals, loadEvals);
  const faults = useResource(paths.faults, loadFaults);
  const featured = index.data?.cases.find((c) => c.featured) ?? index.data?.cases[0];
  const featuredCase = useResource(featured ? paths.case(featured.id) : null, () => loadCase(featured!.id));
  const bundle = featuredCase.status === "ready" ? featuredCase.data : null;
  const hasOverclaim = bundle ? !!bundle.charts?.granted_overclaim : !!featured?.has_overclaim;
  const overclaim = bundle?.final?.granted_overclaim;

  return (
    <div className="overview">
      <section className="hero">
        <div className="wrap hero__inner">
          <div className="hero__text">
            <p className="eyebrow">Patent claim charts, checked</p>
            <h1 className="hero__title" tabIndex={-1} data-page-heading>
              Every citation in a claim chart, checked twice
            </h1>
            <p className="hero__lede">
              Pinpoint charts a patent claim against a cited reference, element by element, with verbatim quotes pinned to
              numbered paragraphs. It then checks every citation twice, once with deterministic checks that prove the quote
              sits where the chart says, and once with a support judge that decides whether the passage discloses the whole
              element.
            </p>
            <p className="hero__point">
              A quote can be verbatim, at the right paragraph, and still not support the element. So each way a citation fails gets
              its own check, measured on real examination outcomes.
            </p>
            <div className="hero__actions">
              {/* The label assumes the overclaimed chart until the case list says otherwise, so it does not change on load. */}
              {!featured || hasOverclaim ? (
                <a className="btn btn--primary btn--cta" href={featured ? chartHref(featured.id, "granted_overclaim") : href("charts")}>
                  See a chart that passes every quote check and is still not right <IconArrowRight size={15} />
                </a>
              ) : (
                <a className="btn btn--primary" href={featured ? chartHref(featured.id, "granted") : href("charts")}>
                  Open the featured chart <IconArrowRight size={15} />
                </a>
              )}
              <a className="btn btn--secondary" href={href("evals")}>
                See the evaluations
              </a>
            </div>
          </div>
          <div className="hero__visual">
            {bundle ? (
              <ExampleCard bundle={bundle} />
            ) : featuredCase.status === "error" || index.status === "error" ? (
              <ConceptCard />
            ) : (
              <div className="excard excard--loading" aria-hidden="true">
                <Loading lines={7} label="Loading an example" />
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="wrap">
        <section className="section" aria-labelledby="numbers-h">
          <div className="section__head">
            <h2 id="numbers-h">Measured on EPO examination outcomes</h2>
            <a href={href("evals")} className="section__link">
              All evaluations <IconArrowRight size={14} />
            </a>
          </div>
          {evals.status === "ready" && evals.data.placeholder && <PlaceholderNote>These numbers are placeholders until the evaluation runs.</PlaceholderNote>}
          {evals.status === "ready" ? (
            evals.data.headline?.length ? (
              <Headlines items={evals.data.headline} />
            ) : (
              <p className="muted">
                This release has no headline numbers. The results of every stage are on the <a href={href("evals")}>Evals</a> page.
              </p>
            )
          ) : evals.status === "error" ? (
            <p className="muted">The evaluation results could not be loaded.</p>
          ) : (
            <HeadlinesLoading />
          )}
        </section>

        <section className="section" aria-labelledby="failures-h">
          <div className="section__head">
            <h2 id="failures-h">Four ways a citation goes wrong</h2>
            <a href={href("faults")} className="section__link">
              Faults and catch rates <IconArrowRight size={14} />
            </a>
          </div>
          <p className="section__intro">
            Each failure class needs its own check. Three are deterministic and prove their result. The fourth needs a model,
            because only a reading of the passage can tell whether it supports the element.
          </p>
          <ol className="failures">
            {FAILURES.map((f, i) => {
              const stat = faultStat(faults.data, f.kind);
              return (
                <li key={f.kind} className="failure">
                  <span className="failure__n mono">{String(i + 1).padStart(2, "0")}</span>
                  <h3 className="failure__title">{f.title}</h3>
                  <p className="failure__body">{f.body}</p>
                  <p className="failure__how">
                    <CheckName kind={f.check} /> {f.how}
                  </p>
                  {stat && <p className="failure__stat">{stat}</p>}
                </li>
              );
            })}
          </ol>
        </section>

        <section className="section" aria-labelledby="featured-h">
          <div className="section__head">
            <h2 id="featured-h">Featured case</h2>
            <a href={href("charts")} className="section__link">
              All cases <IconArrowRight size={14} />
            </a>
          </div>
          {featured ? (
            <article className="feature card">
              <div className="feature__main">
                <p className="eyebrow">
                  <span className="mono">{featured.id}</span>
                </p>
                <h3 className="feature__title">{displayTitle(featured.title)}</h3>
                <p className="feature__ref">
                  Cited reference D1 <span className="mono">{featured.reference}</span>
                  {bundle?.reference?.title ? `, ${bundle.reference.title}` : ""}
                </p>
                <p className="feature__story">
                  The examiner rejected claim 1 as anticipated by D1 and tied each feature to D1 paragraphs. The applicant then
                  amended claim 1 and had it granted over the same D1, so the amended claim should read as not anticipated and
                  the gap should sit in the {featured.amended === 1 ? "amended element" : "amended elements"}.
                  {hasOverclaim && (
                    <>
                      {" "}
                      The overclaimed chart marks the {featured.amended === 1 ? "amended element" : "amended elements"} disclosed
                      anyway, citing the closest real passage in D1, which is what the support check is for.
                    </>
                  )}
                </p>
              </div>
              <div className="feature__reads">
                <FeatureRead
                  title="Rejected claim 1"
                  read={featured.rejected_read}
                  chartRead={bundle?.charts?.rejected?.read}
                  correct={featured.rejected_correct}
                  link={chartHref(featured.id, "rejected")}
                />
                <FeatureRead
                  title="Granted claim 1"
                  read={featured.granted_read}
                  chartRead={bundle?.charts?.granted?.read}
                  correct={featured.granted_correct}
                  link={chartHref(featured.id, "granted")}
                />
                {hasOverclaim && (
                  <FeatureRead
                    title="Overclaimed chart"
                    read={overclaim?.read}
                    chartRead={bundle?.charts?.granted_overclaim?.read}
                    correct={overclaim ? overclaim.read === "not_anticipated" : undefined}
                    link={chartHref(featured.id, "granted_overclaim")}
                  />
                )}
              </div>
            </article>
          ) : index.status === "loading" ? (
            <div className="card">
              <Loading lines={4} />
            </div>
          ) : (
            <p className="muted">No featured case.</p>
          )}
        </section>

        <section className="section" aria-labelledby="pipeline-h">
          <div className="section__head">
            <h2 id="pipeline-h">The pipeline</h2>
            <a href={href("method")} className="section__link">
              Method <IconArrowRight size={14} />
            </a>
          </div>
          <ol className="pipeline">
            {STEPS.map((s, i) => (
              <li key={s.title} className="pipeline__step">
                <span className="pipeline__n mono">{i + 1}</span>
                <h3 className="pipeline__title">{s.title}</h3>
                <p className="pipeline__body">{s.body}</p>
                <a className="pipeline__metric" href={stageHref(evals.data, s.stages)}>
                  {s.metric}
                </a>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

function FeatureRead({
  title,
  read,
  chartRead,
  correct,
  link,
}: {
  title: string;
  /** The read after the support check. */
  read?: Read | string;
  /** The chart's own read, shown when the support check changes it. */
  chartRead?: Read | string;
  correct?: boolean;
  link: string;
}) {
  const changed = !!read && !!chartRead && chartRead !== read;
  return (
    <a className="fread" href={link}>
      <span className="fread__title">{title}</span>
      {changed && (
        <span className="fread__was">
          The chart says <ReadBadge read={chartRead!} />
        </span>
      )}
      <span className="fread__row">
        {changed && <span className="fread__after">After the support check</span>}
        {read ? <ReadBadge read={read} /> : <span className="muted">No read</span>}
        {correct !== undefined && (
          <span className={`fread__ok status-ink--${(correct ? "pass" : "fail") as Status}`}>
            <StatusIcon status={correct ? "pass" : "fail"} size={14} />
            {correct ? "matches the examiner" : "differs from the examiner"}
          </span>
        )}
      </span>
      <span className="fread__open">
        Open the chart <IconArrowRight size={14} />
      </span>
    </a>
  );
}
