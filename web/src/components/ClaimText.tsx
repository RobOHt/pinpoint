import type { ReactNode } from "react";
import type { Element } from "../verify/types.ts";
import { segment, type Span } from "../lib/text.ts";

type Mark = { type: "el"; id: string } | { type: "added" };

interface ClaimTextProps {
  text: string;
  elements: Element[];
  /** Ranges of words the amendment added, in claim text offsets. */
  added?: Array<[number, number]>;
  /** Elements that carry the amendment. */
  amended?: Set<string>;
  active?: string | null;
  onActivate?: (id: string | null) => void;
  onSelect?: (id: string) => void;
}

/** The claim as written, with each element highlighted and labeled, and the amendment's added words marked. */
export function ClaimText({ text, elements, added = [], amended, active, onActivate, onSelect }: ClaimTextProps) {
  const spans: Span<Mark>[] = [
    ...elements.map((e) => ({ start: e.start, end: e.end, data: { type: "el", id: e.id } as Mark })),
    ...added.map(([s, e]) => ({ start: s, end: e, data: { type: "added" } as Mark })),
  ];
  const segs = segment(text, spans);

  // Group consecutive segments by the element that covers them.
  const groups: Array<{ id: string | null; parts: typeof segs }> = [];
  for (const s of segs) {
    const el = s.covers.find((c): c is { type: "el"; id: string } => c.type === "el");
    const id = el ? el.id : null;
    const last = groups[groups.length - 1];
    if (last && last.id === id) last.parts.push(s);
    else groups.push({ id, parts: [s] });
  }

  const renderParts = (parts: typeof segs): ReactNode[] =>
    parts.map((p) =>
      p.covers.some((c) => c.type === "added") ? (
        <mark key={p.start} className="added">
          {p.text}
        </mark>
      ) : (
        <span key={p.start}>{p.text}</span>
      ),
    );

  return (
    <p className="claim-text doc-text">
      {groups.map((g, gi) => {
        if (!g.id) {
          return (
            <span key={`g${gi}`} className="claim-text__joint">
              {renderParts(g.parts)}
            </span>
          );
        }
        const id = g.id;
        const isAmended = amended?.has(id) ?? false;
        return (
          <span
            key={`g${gi}`}
            className={`claim-el${active === id ? " is-active" : ""}${isAmended ? " is-amended" : ""}`}
            data-el={id}
            onMouseEnter={onActivate ? () => onActivate(id) : undefined}
            onMouseLeave={onActivate ? () => onActivate(null) : undefined}
          >
            <button
              type="button"
              className="claim-el__tag"
              onClick={onSelect ? () => onSelect(id) : undefined}
              onFocus={onActivate ? () => onActivate(id) : undefined}
              onBlur={onActivate ? () => onActivate(null) : undefined}
              aria-label={`Element ${id}${isAmended ? ", amended" : ""}. Show its row in the chart`}
            >
              {id}
            </button>
            {renderParts(g.parts)}
          </span>
        );
      })}
    </p>
  );
}
