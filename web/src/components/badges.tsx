import type { ReactNode } from "react";
import type { Certainty, Status, Verdict } from "../verify/types.ts";
import { checkLabel, isModelCheck, readLabel, STATUS_LABEL, verdictLabel } from "../lib/format.ts";
import { HarveyBall, IconCheck, IconCross, IconWarn } from "./icons.tsx";

const BALL: Record<Verdict, "full" | "half" | "empty"> = { disclosed: "full", suggested: "half", not_disclosed: "empty" };

export function VerdictBadge({ verdict }: { verdict: Verdict | string }) {
  const known = verdict in BALL ? (verdict as Verdict) : null;
  return (
    <span className={`verdict verdict--${known ?? "unknown"}`}>
      {known && <HarveyBall fill={BALL[known]} />}
      <span>{verdictLabel(verdict)}</span>
    </span>
  );
}

export function StatusIcon({ status, size = 14 }: { status: Status; size?: number }) {
  if (status === "pass") return <IconCheck size={size} />;
  if (status === "warn") return <IconWarn size={size} />;
  return <IconCross size={size} />;
}

export function StatusBadge({ status, children }: { status: Status; children?: ReactNode }) {
  return (
    <span className={`status status--${status}`}>
      <StatusIcon status={status} />
      <span>{children ?? STATUS_LABEL[status]}</span>
    </span>
  );
}

interface CheckPillProps {
  kind: string;
  status: Status;
  detail?: string;
  onClick?: () => void;
}

/**
 * One check's result for a row: "Quote" with a pass, warn or fail mark. The accessible name starts with the
 * visible text and continues with the result and the issue, kept visually hidden.
 */
export function CheckPill({ kind, status, detail, onClick }: CheckPillProps) {
  const model = isModelCheck(kind);
  const result = `check ${status === "pass" ? "passed" : status === "warn" ? "warned" : "failed"}${detail ? `. ${detail}` : ""}`;
  const title = `${checkLabel(kind)} ${result}`;
  const body = (
    <>
      <StatusIcon status={status} size={12} />
      <span>{checkLabel(kind)}</span>
      {model && " "}
      {model && <span className="pill__model">model</span>}{" "}
      <span className="visually-hidden">{result}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={`pill pill--${status}`} title={title} onClick={onClick}>
        {body}
      </button>
    );
  }
  return (
    <span className={`pill pill--${status}`} title={title}>
      {body}
    </span>
  );
}

/** The name of a check, without a result: "Anchor", marked when the check is a model judgment. */
export function CheckName({ kind }: { kind: string }) {
  return (
    <span className="pill pill--neutral">
      <span>{checkLabel(kind)}</span>
      {isModelCheck(kind) && <span className="pill__model">model</span>}
    </span>
  );
}

export function CertaintyBadge({ certainty }: { certainty: Certainty }) {
  if (!certainty) return <span className="muted">None</span>;
  return <span className={`certainty certainty--${certainty.toLowerCase()}`}>{certainty}</span>;
}

export function ReadBadge({ read }: { read: string }) {
  return <span className={`read read--${read}`}>{readLabel(read)}</span>;
}

export function AgreeBadge({ ok, yes = "Matches the examiner", no = "Differs from the examiner" }: { ok: boolean; yes?: string; no?: string }) {
  return <StatusBadge status={ok ? "pass" : "fail"}>{ok ? yes : no}</StatusBadge>;
}

export function PlaceholderNote({ children }: { children: ReactNode }) {
  return (
    <p className="note note--placeholder" role="note">
      <strong>Sample data.</strong> {children}
    </p>
  );
}
