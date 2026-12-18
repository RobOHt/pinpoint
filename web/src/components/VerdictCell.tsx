import type { Verdict } from "../verify/types.ts";
import { verdictLabel } from "../lib/format.ts";
import { stricter } from "../lib/support.ts";
import { VerdictBadge } from "./badges.tsx";
import { HarveyBall } from "./icons.tsx";

const BALL: Record<Verdict, "full" | "half" | "empty"> = { disclosed: "full", suggested: "half", not_disclosed: "empty" };

interface VerdictCellProps {
  /** The chart's own verdict. */
  chart: Verdict;
  /** The support judge's verdict, when the judge ran on the row. */
  judge?: Verdict | null;
  /** The verdict after the support check; derived from the two when not given. */
  checked?: Verdict | null;
}

/**
 * A row's verdict. When the support check lowers it, the chart's verdict is struck through and the checked
 * verdict follows, labeled as the support check's. When the judge reads the element as more fully disclosed
 * than the chart does, the chart's stricter verdict stands and the judge's is noted under it.
 */
export function VerdictCell({ chart, judge = null, checked = null }: VerdictCellProps) {
  const after = checked ?? (judge ? stricter(chart, judge) : chart);
  if (after !== chart) {
    return (
      <div className="vcell vcell--changed">
        <span className="vcell__was">
          <span className="visually-hidden">The chart says</span>{" "}
          <del>
            <VerdictBadge verdict={chart} />
          </del>
        </span>
        <span className="vcell__label">
          <span className="visually-hidden">After the </span>
          <span className="vcell__label-text">Support check</span>
        </span>
        <VerdictBadge verdict={after} />
      </div>
    );
  }
  if (judge && judge !== chart) {
    return (
      <div className="vcell">
        <VerdictBadge verdict={chart} />
        <span className="vcell__label">Support judge</span>
        <span className={`vcell__judge verdict-ink--${judge}`}>
          <HarveyBall fill={BALL[judge]} size={12} />
          <span>{verdictLabel(judge)}</span>
        </span>
        <span className="vcell__note">The chart's stricter verdict counts.</span>
      </div>
    );
  }
  return <VerdictBadge verdict={chart} />;
}
