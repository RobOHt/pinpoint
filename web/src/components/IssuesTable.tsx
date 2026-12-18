import { useMemo, useState } from "react";
import type { Certainty, Chart, CheckResult, Status } from "../verify/types.ts";
import { CHECK_ORDER, checkLabel, pinpoint, plural } from "../lib/format.ts";
import { truncate } from "../lib/text.ts";
import { CertaintyBadge, StatusIcon } from "./badges.tsx";
import { Empty } from "./states.tsx";

interface IssuesTableProps {
  checks: CheckResult[];
  chart?: Chart | null;
  referenceLabel: string;
  onOpenCitation?: (elementId: string, index: number) => void;
  /** The ID of an issue to mark, for example after a click on a check badge. */
  highlightId?: string | null;
  idPrefix?: string;
}

type StatusFilter = "all" | "fail" | "warn";

const STATUS_RANK: Record<Status, number> = { fail: 0, warn: 1, pass: 2 };

function idNumber(id: string): number {
  const m = /(\d+)$/.exec(id);
  return m ? parseInt(m[1], 10) : 0;
}

export function issueDomId(prefix: string, id: string): string {
  return `${prefix}-issue-${id.replace(/[^A-Za-z0-9]+/g, "-")}`;
}

export function sortIssues(list: CheckResult[]): CheckResult[] {
  const order = (k: string) => {
    const i = CHECK_ORDER.indexOf(k as (typeof CHECK_ORDER)[number]);
    return i === -1 ? CHECK_ORDER.length : i;
  };
  return [...list].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      order(a.check) - order(b.check) ||
      idNumber(a.id) - idNumber(b.id) ||
      a.id.localeCompare(b.id),
  );
}

export function IssuesTable({ checks, chart, referenceLabel, onOpenCitation, highlightId, idPrefix = "issues" }: IssuesTableProps) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [kinds, setKinds] = useState<Set<string>>(new Set());
  const [certainty, setCertainty] = useState<Certainty | "all">("all");

  const issues = useMemo(() => sortIssues(checks.filter((c) => c.status !== "pass")), [checks]);
  const counts = {
    total: checks.length,
    pass: checks.filter((c) => c.status === "pass").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
  };
  const issueKinds = CHECK_ORDER.filter((k) => issues.some((c) => c.check === k)).concat(
    [...new Set(issues.map((c) => c.check))].filter((k) => !CHECK_ORDER.includes(k)),
  );
  const certainties = (["Definite", "Probable", "Review"] as const).filter((c) => issues.some((i) => i.certainty === c));

  const shown = issues.filter(
    (c) =>
      (status === "all" || c.status === status) &&
      (kinds.size === 0 || kinds.has(c.check)) &&
      (certainty === "all" || c.certainty === certainty),
  );
  const filtered = status !== "all" || kinds.size > 0 || certainty !== "all";

  const toggleKind = (k: string) =>
    setKinds((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const clear = () => {
    setStatus("all");
    setKinds(new Set());
    setCertainty("all");
  };

  return (
    <div className="issues">
      <p className="issues__summary" aria-live="polite">
        {counts.total === 0 ? (
          "No check results for this chart."
        ) : (
          <>
            {plural(counts.total, "check result")}.{" "}
            <span className="status-ink--pass">{counts.pass} pass</span>,{" "}
            <span className={counts.warn ? "status-ink--warn" : "muted"}>{counts.warn} warn</span>,{" "}
            <span className={counts.fail ? "status-ink--fail" : "muted"}>{counts.fail} fail</span>.
          </>
        )}
      </p>

      {issues.length > 0 && (
        <div className="filters" role="group" aria-label="Filter issues">
          <div className="seg seg--small" role="radiogroup" aria-label="Status">
            {(["all", "fail", "warn"] as const).map((s) => (
              <label key={s} className="seg__opt">
                <input type="radio" name={`${idPrefix}-status`} value={s} checked={status === s} onChange={() => setStatus(s)} />
                <span>
                  {s === "all" ? "All" : s === "fail" ? "Fail" : "Warn"}{" "}
                  <span className="seg__count">{s === "all" ? issues.length : s === "fail" ? counts.fail : counts.warn}</span>
                </span>
              </label>
            ))}
          </div>
          {issueKinds.length > 1 && (
            <div className="filter-chips" role="group" aria-label="Check">
              {issueKinds.map((k) => (
                <button key={k} type="button" className={`fchip${kinds.has(k) ? " is-on" : ""}`} aria-pressed={kinds.has(k)} onClick={() => toggleKind(k)}>
                  {checkLabel(k)} <span className="seg__count">{issues.filter((c) => c.check === k).length}</span>
                </button>
              ))}
            </div>
          )}
          {certainties.length > 1 && (
            <label className="select-label">
              <span>Certainty</span>
              <select value={certainty ?? "all"} onChange={(e) => setCertainty(e.target.value as Certainty | "all")}>
                <option value="all">All</option>
                {certainties.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
          {filtered && (
            <button type="button" className="btn btn--quiet btn--small" onClick={clear}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {counts.total > 0 && issues.length === 0 && (
        <Empty title="No warnings or failures">Every check passed on this chart.</Empty>
      )}
      {issues.length > 0 && shown.length === 0 && (
        <Empty title="No issues match these filters">
          <button type="button" className="btn btn--secondary btn--small" onClick={clear}>
            Clear filters
          </button>
        </Empty>
      )}

      {shown.length > 0 && (
        <div className="itable-wrap">
          <table className="itable">
            <caption className="visually-hidden">Warnings and failures from the checks</caption>
            <colgroup>
              <col className="itable__c-check" />
              <col className="itable__c-id" />
              <col className="itable__c-loc" />
              <col className="itable__c-issue" />
              <col className="itable__c-evidence" />
              <col className="itable__c-cert" />
              <col className="itable__c-fix" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">ID</th>
                <th scope="col">Location</th>
                <th scope="col">Issue</th>
                <th scope="col">Evidence</th>
                <th scope="col">Certainty</th>
                <th scope="col">Fix</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const row = chart && c.element ? chart.rows.find((r) => r.element === c.element) : undefined;
                const cite = row && c.citation !== null && c.citation !== undefined ? row.citations[c.citation] : undefined;
                return (
                  <tr key={c.id} id={issueDomId(idPrefix, c.id)} className={highlightId === c.id ? "is-flash" : undefined} tabIndex={-1}>
                    <td data-label="Check">
                      <span className={`check-name status-ink--${c.status}`}>
                        <StatusIcon status={c.status} size={13} />
                        {checkLabel(c.check)}
                      </span>
                    </td>
                    <td data-label="ID" className="mono nowrap">
                      {c.id}
                    </td>
                    <td data-label="Location" className="nowrap">
                      {c.element ? (
                        <span className="loc">
                          <span className="mono">{c.element}</span>
                          {cite && (
                            <>
                              {onOpenCitation ? (
                                <button type="button" className="pinpoint pinpoint--small" onClick={() => onOpenCitation(c.element!, c.citation!)}>
                                  {pinpoint(referenceLabel, cite.paragraph)}
                                </button>
                              ) : (
                                <span className="mono">{pinpoint(referenceLabel, cite.paragraph)}</span>
                              )}
                            </>
                          )}
                          {!cite && c.citation !== null && c.citation !== undefined && <span className="muted">citation {c.citation + 1}</span>}
                        </span>
                      ) : (
                        <span>Claim</span>
                      )}
                    </td>
                    <td data-label="Issue">{c.issue}</td>
                    <td data-label="Evidence" className="itable__evidence doc-text" title={c.evidence.length > 140 ? c.evidence : undefined}>
                      {c.evidence ? truncate(c.evidence, 140) : <span className="muted">None</span>}
                    </td>
                    <td data-label="Certainty">
                      <CertaintyBadge certainty={c.certainty} />
                    </td>
                    <td data-label="Fix">{c.fix || <span className="muted">None</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
