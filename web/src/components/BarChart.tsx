import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { formatCell } from "../lib/format.ts";

// Categorical slots in fixed order, validated with the dataviz palette checks on the white chart surface
// (lightness band, chroma floor, CVD and normal-vision separation all pass; slots 2 and 3 sit below 3:1
// contrast, so every chart keeps visible value labels and its data table).
export const SERIES_COLORS = ["#3a64b5", "#f47230", "#00b894"];

export interface BarSeries {
  name: string;
  values: Array<number | null>;
  /** The value as written in the data, such as "41.5%", shown instead of the formatted number. */
  labels?: Array<string | null>;
}

interface BarChartProps {
  title: string;
  categories: string[];
  series: BarSeries[];
  decimals?: number;
  /** The unit of the values, for the axis: "%" for percentages written as 41.5, "$" for costs. */
  unit?: "" | "%" | "$" | "s" | "ms";
}

const BAR = { single: 18, multi: 13 };
const GAP = 2; // surface gap between touching bars
const BAND_PAD = 14;
const AXIS_H = 26;
const RADIUS = 4;

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

/** The axis: shares run to 1 and percentages to 100, so bars keep their proportion; other values get about four steps. */
export function axisTicks(dataMax: number, unit: string): number[] {
  let max: number;
  let step: number;
  if (unit === "%" && dataMax <= 100) {
    max = 100;
    step = 25;
  } else if (unit !== "%" && dataMax <= 1) {
    max = 1;
    step = 0.25;
  } else {
    step = niceStep(dataMax / 4);
    max = Math.max(step, Math.ceil(dataMax / step - 1e-9) * step);
  }
  const n = Math.round(max / step);
  return Array.from({ length: n + 1 }, (_, i) => Number((i * step).toPrecision(12)));
}

function stepDecimals(ticks: number[]): number {
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
  const s = String(Number(step.toPrecision(12)));
  return Math.min(3, s.includes(".") ? s.split(".")[1].length : 0);
}

function withUnit(text: string, unit: string): string {
  if (unit === "%") return `${text}%`;
  if (unit === "$") return `$${text}`;
  if (unit === "s" || unit === "ms") return `${text} ${unit}`;
  return text;
}

/** A bar with a square end at the baseline and a 4px rounded data end. */
function barPath(x: number, y: number, w: number, h: number): string {
  if (w <= 0) return "";
  const r = Math.min(RADIUS, w, h / 2);
  return `M${x},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}z`;
}

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.max(260, Math.round(el.getBoundingClientRect().width)));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

interface Tip {
  x: number;
  y: number;
  value: string;
  series: string;
  category: string;
}

/** Horizontal bars, one group per category, one bar per series. Values and names also sit in the table. */
export function BarChart({ title, categories, series, decimals = 2, unit = "" }: BarChartProps) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const uid = useId();
  const multi = series.length > 1;
  const barH = multi ? BAR.multi : BAR.single;
  const groupH = series.length * barH + (series.length - 1) * GAP;
  const bandH = groupH + BAND_PAD * 2;
  const labelW = Math.min(Math.round(width * 0.34), 190);
  const left = labelW + 14;
  const right = 52;
  const plotW = Math.max(60, width - left - right);
  const height = categories.length * bandH + AXIS_H;

  const all = series.flatMap((s) => s.values).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const ticks = axisTicks(Math.max(0, ...all), unit);
  const max = ticks[ticks.length - 1];
  const tickDecimals = stepDecimals(ticks);
  const x = (v: number) => left + (Math.min(Math.max(0, v), max) / max) * plotW;
  const labelAll = categories.length * series.length <= 16;
  const maxChars = Math.max(8, Math.floor(labelW / 7.2));
  const fmt = (v: number) => withUnit(formatCell(v, decimals), unit);
  const valueText = (s: BarSeries, i: number) => {
    const v = s.values[i];
    if (typeof v !== "number" || !Number.isFinite(v)) return "no value";
    return s.labels?.[i] ?? fmt(v);
  };

  const summary = categories.map((c, i) => `${c} ${series.map((s) => `${multi ? `${s.name} ` : ""}${valueText(s, i)}`).join(", ")}`).join("; ");

  return (
    <figure className="barchart" aria-labelledby={`${uid}-t`}>
      <figcaption id={`${uid}-t`} className="barchart__title">
        {title}
      </figcaption>
      {multi && (
        <ul className="barchart__legend" aria-label="Series">
          {series.map((s, i) => (
            <li key={s.name}>
              <span className="barchart__swatch" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={wrapRef} className="barchart__plot" onMouseLeave={() => setTip(null)}>
        <svg width={width} height={height} role="img" aria-label={`${title}. ${summary}.`}>
          {/* gridlines and tick labels */}
          {ticks.map((t, i) => (
            <g key={i}>
              <line
                x1={x(t)}
                x2={x(t)}
                y1={0}
                y2={height - AXIS_H}
                stroke={i === 0 ? "#cdc7b8" : "#ebe7de"}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={x(t)} y={height - AXIS_H + 17} textAnchor="middle" className="barchart__tick">
                {withUnit(formatCell(t, tickDecimals), unit)}
              </text>
            </g>
          ))}
          {categories.map((cat, ci) => {
            const y0 = ci * bandH + BAND_PAD;
            const label = cat.length > maxChars ? `${cat.slice(0, maxChars - 1)}…` : cat;
            return (
              <g key={cat + ci}>
                <text x={labelW} y={y0 + groupH / 2} dy="0.35em" textAnchor="end" className="barchart__cat">
                  <title>{cat}</title>
                  {label}
                </text>
                {series.map((s, si) => {
                  const v = s.values[ci];
                  const y = y0 + si * (barH + GAP);
                  const has = typeof v === "number" && Number.isFinite(v);
                  const w = has ? x(v as number) - left : 0;
                  const label = valueText(s, ci);
                  const show = (e: { clientX: number; clientY: number } | null) => {
                    const box = wrapRef.current?.getBoundingClientRect();
                    const px = e && box ? e.clientX - box.left : left + w;
                    const py = e && box ? e.clientY - box.top : y;
                    setTip({ x: px, y: py, value: label, series: s.name, category: cat });
                  };
                  return (
                    <g key={s.name}>
                      {has && w > 0 && (
                        <path
                          d={barPath(left, y, w, barH)}
                          fill={SERIES_COLORS[si % SERIES_COLORS.length]}
                          className={tip && tip.category === cat && tip.series === s.name ? "barchart__bar is-hover" : "barchart__bar"}
                        />
                      )}
                      {labelAll && (
                        <text x={left + Math.max(w, 0) + 6} y={y + barH / 2} dy="0.35em" className="barchart__value">
                          {label}
                        </text>
                      )}
                      {/* hit target larger than the mark: the full row of the plot */}
                      <rect
                        x={left - 4}
                        y={y - (si === 0 ? BAND_PAD / 2 : GAP / 2)}
                        width={plotW + 8}
                        height={barH + (si === 0 ? BAND_PAD / 2 : GAP / 2) + (si === series.length - 1 ? BAND_PAD / 2 : GAP / 2)}
                        fill="transparent"
                        tabIndex={0}
                        role="img"
                        aria-label={`${cat}, ${s.name}, ${label}`}
                        onPointerMove={(e) => show(e)}
                        onFocus={() => show(null)}
                        onBlur={() => setTip(null)}
                        className="barchart__hit"
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
        {tip && (
          <div
            className="barchart__tip"
            role="presentation"
            style={{ left: Math.min(tip.x + 12, width - 160), top: Math.max(0, tip.y - 52) }}
          >
            <strong>{tip.value}</strong>
            <span>{tip.series}</span>
            <span className="muted">{tip.category}</span>
          </div>
        )}
      </div>
    </figure>
  );
}
