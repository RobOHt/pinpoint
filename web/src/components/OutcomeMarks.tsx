import { StatusIcon } from "./badges.tsx";

/** What the checked charts of one case got right: the two claim level reads and the gap in the amended element. */
export interface OutcomeFields {
  rejected_correct?: boolean;
  granted_correct?: boolean;
  gap_found?: boolean;
}

interface Mark {
  key: string;
  ok: boolean;
  short: string;
  long: string;
  /** Words after the visible label for screen readers, so "Rejected" reads "Rejected read right". */
  spoken: string;
  title: string;
}

export function outcomeMarks(o: OutcomeFields): Mark[] {
  const out: Mark[] = [];
  if (typeof o.rejected_correct === "boolean") {
    out.push({
      key: "rejected",
      ok: o.rejected_correct,
      short: "Rejected",
      long: "Rejected read",
      spoken: o.rejected_correct ? " read right" : " read wrong",
      title: o.rejected_correct
        ? "The rejected claim reads as anticipated after the support check, as the examiner found."
        : "The rejected claim does not read as anticipated after the support check, although the examiner found it anticipated.",
    });
  }
  if (typeof o.granted_correct === "boolean") {
    out.push({
      key: "granted",
      ok: o.granted_correct,
      short: "Granted",
      long: "Granted read",
      spoken: o.granted_correct ? " read right" : " read wrong",
      title: o.granted_correct
        ? "The granted claim reads as not anticipated after the support check, as the grant implies."
        : "The granted claim reads as anticipated after the support check, although it was granted over D1.",
    });
  }
  if (typeof o.gap_found === "boolean") {
    out.push({
      key: "gap",
      ok: o.gap_found,
      short: "Gap",
      long: "Gap in the amended element",
      spoken: o.gap_found ? " found" : " missed",
      title: o.gap_found
        ? "The checked chart of the granted claim flags an element that carries the amendment."
        : "The checked chart of the granted claim flags no element that carries the amendment.",
    });
  }
  return out;
}

/** Small right or wrong marks for a case's reads and gap. */
export function OutcomeMarks({ outcome, long = false }: { outcome: OutcomeFields; long?: boolean }) {
  const marks = outcomeMarks(outcome);
  if (!marks.length) return null;
  return (
    <span className={`omarks${long ? " omarks--long" : ""}`}>
      {marks.map((m) => (
        <span key={m.key} className={`omark omark--${m.ok ? "ok" : "bad"}`} title={m.title}>
          <StatusIcon status={m.ok ? "pass" : "fail"} size={11} />
          <span>{long ? m.long : m.short}</span>
          <span className="visually-hidden">{long ? (m.ok ? ", right" : ", wrong") : m.spoken}</span>
        </span>
      ))}
    </span>
  );
}

export type OutcomeFilter = "all" | "wrong" | "rejected" | "granted" | "gap" | "right";

export const OUTCOME_FILTERS: Array<{ id: OutcomeFilter; label: string; test: (o: OutcomeFields) => boolean }> = [
  { id: "all", label: "All cases", test: () => true },
  {
    id: "wrong",
    label: "Pipeline wrong",
    test: (o) => o.rejected_correct === false || o.granted_correct === false || o.gap_found === false,
  },
  { id: "rejected", label: "Rejected read wrong", test: (o) => o.rejected_correct === false },
  { id: "granted", label: "Granted read wrong", test: (o) => o.granted_correct === false },
  { id: "gap", label: "Gap missed", test: (o) => o.gap_found === false },
  {
    id: "right",
    label: "All three right",
    test: (o) => o.rejected_correct === true && o.granted_correct === true && o.gap_found !== false,
  },
];

export function hasOutcomes(list: OutcomeFields[]): boolean {
  return list.some((o) => typeof o.rejected_correct === "boolean" || typeof o.granted_correct === "boolean" || typeof o.gap_found === "boolean");
}
