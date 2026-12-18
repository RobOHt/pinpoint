import { StatusIcon } from "./badges.tsx";

export { HarveyBall, IconExternal } from "./icons.tsx";

/** Legend items for check results: pass, warn, fail. */
export function StatusLegendIcons() {
  return (
    <>
      <li>
        <span className="status-ink--pass">
          <StatusIcon status="pass" size={13} />
        </span>
        Check passes
      </li>
      <li>
        <span className="status-ink--warn">
          <StatusIcon status="warn" size={13} />
        </span>
        Warns
      </li>
      <li>
        <span className="status-ink--fail">
          <StatusIcon status="fail" size={13} />
        </span>
        Fails
      </li>
    </>
  );
}
