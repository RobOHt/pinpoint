// Hash routing, so that deep links work on GitHub Pages without a server: #/charts/EP14002581/granted?el=1[e]&c=0
import { useSyncExternalStore } from "react";
import type { ChartKey } from "./schema.ts";

export interface Route {
  path: string[];
  query: URLSearchParams;
  /** The raw hash without the leading "#", used as a stable key. */
  raw: string;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, "");
  const q = raw.indexOf("?");
  const pathPart = q === -1 ? raw : raw.slice(0, q);
  const queryPart = q === -1 ? "" : raw.slice(q + 1);
  const path = pathPart
    .split("/")
    .filter(Boolean)
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    });
  return { path, query: new URLSearchParams(queryPart), raw };
}

export type Query = Record<string, string | number | null | undefined | false>;

/** Build a hash link such as "#/charts/EP14002581/granted?el=1%5Be%5D". */
export function href(path: string | string[], query?: Query): string {
  const segs = (Array.isArray(path) ? path : path.split("/")).filter(Boolean).map(encodeURIComponent);
  let out = `#/${segs.join("/")}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== null && v !== undefined && v !== false && v !== "") qs.set(k, String(v));
    }
    const s = qs.toString();
    if (s) out += `?${s}`;
  }
  return out;
}

/** The address segment of each chart: #/charts/<case>/rejected, /granted or /overclaim. */
export const CHART_SEGMENT: Record<ChartKey, string> = { rejected: "rejected", granted: "granted", granted_overclaim: "overclaim" };

export function chartKeyFromSegment(seg: string | undefined): ChartKey {
  if (seg === "granted") return "granted";
  if (seg === "overclaim" || seg === "granted_overclaim") return "granted_overclaim";
  return "rejected";
}

/** A link to one chart of a case, optionally with an open citation: chartHref("EP1", "granted", { el: "1[a]", c: 0 }). */
export function chartHref(caseId: string, chart: ChartKey, query?: Query): string {
  return href(["charts", caseId, CHART_SEGMENT[chart]], query);
}

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  const target = to.startsWith("#") ? to : `#${to}`;
  if (opts.replace) {
    const url = `${window.location.pathname}${window.location.search}${target}`;
    window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else if (window.location.hash !== target) {
    window.location.hash = target;
  }
}

function subscribe(cb: () => void): () => void {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

let lastHash: string | null = null;
let lastRoute: Route = parseHash("");

function snapshot(): Route {
  const h = window.location.hash;
  if (h !== lastHash) {
    lastHash = h;
    lastRoute = parseHash(h);
  }
  return lastRoute;
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, snapshot, () => lastRoute);
}
