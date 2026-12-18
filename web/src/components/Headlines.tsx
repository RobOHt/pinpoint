import type { Headline } from "../lib/schema.ts";
import { formatInt } from "../lib/format.ts";
import { Loading } from "./states.tsx";

export function Headlines({ items }: { items: Headline[] }) {
  return (
    <dl className="tiles">
      {items.map((h) => (
        <div key={h.label} className="tile">
          <dt className="tile__label">{h.label}</dt>
          <dd className="tile__value">{typeof h.value === "number" ? formatInt(h.value) : h.value}</dd>
          {h.detail && <dd className="tile__detail">{h.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function HeadlinesLoading() {
  return (
    <div className="tiles">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="tile">
          <Loading lines={3} />
        </div>
      ))}
    </div>
  );
}
