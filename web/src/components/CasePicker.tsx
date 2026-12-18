import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { IndexEntry } from "../lib/schema.ts";
import { displayTitle } from "../lib/titles.ts";
import { IconChevronDown, IconSearch } from "./icons.tsx";
import { hasOutcomes, OUTCOME_FILTERS, OutcomeMarks, type OutcomeFilter } from "./OutcomeMarks.tsx";

interface CasePickerProps {
  cases: IndexEntry[];
  value: string | null;
  onChange: (id: string) => void;
  label?: string;
}

const LIMIT = 50;

function norm(s: string): string {
  return s.toLowerCase().replace(/[\s/.,-]+/g, "");
}

export function filterCases(cases: IndexEntry[], query: string): IndexEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return cases;
  const qn = norm(q);
  const scored: Array<[number, IndexEntry]> = [];
  for (const c of cases) {
    const id = norm(c.id);
    const ref = norm(c.reference ?? "");
    const title = (c.title ?? "").toLowerCase();
    let score = -1;
    if (id.startsWith(qn)) score = 0;
    else if (id.includes(qn)) score = 1;
    else if (ref.includes(qn)) score = 2;
    else if (title.includes(q)) score = 3;
    else if (q.split(/\s+/).every((w) => title.includes(w))) score = 4;
    if (score >= 0) scored.push([score, c]);
  }
  return scored.sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

/**
 * A searchable list of cases (ARIA combobox): search by application number, title or D1 publication. Each case
 * shows whether its checked charts got the two reads and the gap right, and a filter narrows the list to the
 * cases the pipeline got wrong.
 */
export function CasePicker({ cases, value, onChange, label = "Case" }: CasePickerProps) {
  const uid = useId();
  const inputId = `${uid}-input`;
  const listId = `${uid}-list`;
  const filterId = `${uid}-filter`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [outcome, setOutcome] = useState<OutcomeFilter>("all");
  const selected = cases.find((c) => c.id === value) ?? null;
  const withOutcomes = useMemo(() => hasOutcomes(cases), [cases]);

  const filters = useMemo(
    () => OUTCOME_FILTERS.map((f) => ({ ...f, count: cases.filter(f.test).length })).filter((f) => f.id === "all" || f.count > 0),
    [cases],
  );
  const activeFilter = filters.find((f) => f.id === outcome) ?? filters[0];
  const pool = useMemo(() => (activeFilter ? cases.filter(activeFilter.test) : cases), [cases, activeFilter]);
  const matches = useMemo(() => filterCases(pool, query), [pool, query]);
  const shown = matches.slice(0, LIMIT);

  const choose = (c: IndexEntry) => {
    setOpen(false);
    setQuery("");
    onChange(c.id);
    inputRef.current?.blur();
  };

  const openList = () => {
    setOpen(true);
    const i = shown.findIndex((c) => c.id === value);
    setActiveIdx(i >= 0 ? i : 0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) openList();
      else setActiveIdx((i) => Math.min(shown.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) openList();
      else setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Home" && open) {
      setActiveIdx(0);
    } else if (e.key === "End" && open) {
      setActiveIdx(Math.max(0, shown.length - 1));
    } else if (e.key === "Enter") {
      if (open && shown[activeIdx]) {
        e.preventDefault();
        choose(shown[activeIdx]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery("");
      }
    }
  };

  const display = open ? query : selected ? `${selected.id}  ${displayTitle(selected.title)}` : "";
  const activeId = open && shown[activeIdx] ? `${listId}-${shown[activeIdx].id}` : undefined;
  const filtered = outcome !== "all";

  return (
    <div className="picker">
      <div className="picker__head">
        <label htmlFor={inputId} className="field-label">
          {label}
        </label>
        {withOutcomes && filters.length > 1 && (
          <span className="picker__filter">
            <label htmlFor={filterId}>Show</label>
            <select
              id={filterId}
              value={activeFilter?.id ?? "all"}
              onChange={(e) => {
                setOutcome(e.target.value as OutcomeFilter);
                setActiveIdx(0);
              }}
            >
              {filters.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} ({f.count})
                </option>
              ))}
            </select>
          </span>
        )}
      </div>
      <div className={`combo${open ? " is-open" : ""}`}>
        <IconSearch className="combo__icon" />
        <input
          ref={inputRef}
          id={inputId}
          className="combo__input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search by application number, title or D1"
          value={display}
          onFocus={(e) => {
            openList();
            e.currentTarget.select();
          }}
          onClick={() => !open && openList()}
          onBlur={() => {
            setOpen(false);
            setQuery("");
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIdx(0);
          }}
          onKeyDown={onKeyDown}
        />
        <IconChevronDown className="combo__chev" />
        <ul id={listId} role="listbox" className="combo__list" aria-label={filtered && activeFilter ? `Cases, ${activeFilter.label.toLowerCase()}` : "Cases"} hidden={!open}>
          {filtered && activeFilter && (
            <li className="combo__empty combo__filtered" role="presentation">
              {activeFilter.label}, {pool.length === 1 ? "1 case" : `${pool.length} cases`} of {cases.length}.
            </li>
          )}
          {shown.length === 0 && (
            <li className="combo__empty" role="presentation">
              {query ? `No case matches "${query}"` : "No case"}
              {filtered && activeFilter ? ` in ${activeFilter.label.toLowerCase()}.` : "."}
            </li>
          )}
          {shown.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${c.id}`}
              role="option"
              aria-selected={c.id === value}
              className={`combo__opt${i === activeIdx ? " is-active" : ""}${c.id === value ? " is-selected" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActiveIdx(i)}
              onClick={() => choose(c)}
            >
              <span className="combo__id mono">{c.id}</span>
              <span className="combo__title">{displayTitle(c.title)}</span>
              <span className="combo__meta">
                <span>
                  D1 {c.reference}
                  {c.featured ? " · featured" : ""}
                </span>
                <OutcomeMarks outcome={c} />
              </span>
            </li>
          ))}
          {matches.length > LIMIT && (
            <li className="combo__empty" role="presentation">
              {matches.length - LIMIT} more. Type to narrow the list.
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
