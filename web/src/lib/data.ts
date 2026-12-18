// Loading the site's JSON files. Every file is fetched once and cached; case files load only when a page
// asks for them. Optional files (judge.json, skill.json) resolve to null when they are absent.
import { useCallback, useEffect, useState } from "react";
import type { CaseBundle, EvalsFile, FaultsFile, IndexFile, JudgeFile, SkillFile } from "./schema.ts";

export class DataError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "DataError";
    this.status = status;
  }
}

export function dataUrl(path: string): string {
  return `${import.meta.env.BASE_URL}data/${path}`;
}

const pending = new Map<string, Promise<unknown>>();
const resolved = new Map<string, unknown>();

async function fetchJson<T>(path: string, optional: boolean): Promise<T | null> {
  let res: Response;
  try {
    // An explicit Accept header keeps the dev server from answering a missing file with index.html.
    res = await fetch(dataUrl(path), { headers: { Accept: "application/json" } });
  } catch {
    throw new DataError(`Could not reach the server to load ${path}.`);
  }
  if (!res.ok) {
    if (optional && (res.status === 404 || res.status === 403)) return null;
    throw new DataError(`Could not load ${path} (HTTP ${res.status}).`, res.status);
  }
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    if (optional) return null;
    throw new DataError(`${path} is not valid JSON.`);
  }
}

export function load<T>(path: string, optional = false): Promise<T | null> {
  const key = `${optional ? "?" : ""}${path}`;
  let p = pending.get(key) as Promise<T | null> | undefined;
  if (!p) {
    p = fetchJson<T>(path, optional).then(
      (value) => {
        resolved.set(key, value);
        return value;
      },
      (err: unknown) => {
        pending.delete(key);
        throw err;
      },
    );
    pending.set(key, p);
  }
  return p;
}

/** The value of a file that has already loaded, so a page can render it without a loading state. */
export function peek<T>(path: string, optional = false): T | null | undefined {
  const key = `${optional ? "?" : ""}${path}`;
  return resolved.has(key) ? (resolved.get(key) as T | null) : undefined;
}

export const paths = {
  index: "index.json",
  evals: "evals.json",
  faults: "faults.json",
  judge: "judge.json",
  skill: "skill.json",
  case: (id: string) => `cases/${encodeURIComponent(id)}.json`,
};

export const loadIndex = () => load<IndexFile>(paths.index) as Promise<IndexFile>;
export const loadEvals = () => load<EvalsFile>(paths.evals) as Promise<EvalsFile>;
export const loadFaults = () => load<FaultsFile>(paths.faults) as Promise<FaultsFile>;
export const loadCase = (id: string) => load<CaseBundle>(paths.case(id)) as Promise<CaseBundle>;
/** In a build, an optional file is requested only when it was present at build time. */
export function optionalPublished(file: string): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return __OPTIONAL_DATA__.includes(file);
  } catch {
    return true;
  }
}

export const loadJudge = () => (optionalPublished(paths.judge) ? load<JudgeFile>(paths.judge, true) : Promise.resolve(null));
export const loadSkill = () => (optionalPublished(paths.skill) ? load<SkillFile>(paths.skill, true) : Promise.resolve(null));

export type Resource<T> =
  | { status: "loading"; data: undefined; error: undefined; retry: () => void }
  | { status: "ready"; data: T; error: undefined; retry: () => void }
  | { status: "error"; data: undefined; error: Error; retry: () => void };

type State<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: Error };

/**
 * Load one data file for a component. `path` identifies the file (null skips loading); the loader runs
 * when the path changes. A file that already loaded is returned at once, without a loading state.
 */
export function useResource<T>(path: string | null, loader: () => Promise<T>, optional = false): Resource<T> {
  const initial = (): State<T> => {
    if (path == null) return { status: "loading" };
    const cached = peek<T>(path, optional);
    return cached !== undefined ? { status: "ready", data: cached as T } : { status: "loading" };
  };
  const [state, setState] = useState<State<T>>(initial);
  const [attempt, setAttempt] = useState(0);
  const [statePath, setStatePath] = useState(path);

  if (statePath !== path) {
    // The path changed: show the cached value or a loading state right away, in the same render.
    setStatePath(path);
    setState(initial());
  }

  useEffect(() => {
    if (path == null) return;
    let live = true;
    const cached = peek<T>(path, optional);
    if (cached !== undefined && attempt === 0) {
      setState({ status: "ready", data: cached as T });
      return;
    }
    loader().then(
      (data) => live && setState({ status: "ready", data }),
      (error: unknown) =>
        live && setState({ status: "error", error: error instanceof Error ? error : new Error(String(error)) }),
    );
    return () => {
      live = false;
    };
    // The loader is tied to the path; listing it would reload on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((a) => a + 1);
  }, []);

  if (state.status === "ready") return { status: "ready", data: state.data, error: undefined, retry };
  if (state.status === "error") return { status: "error", data: undefined, error: state.error, retry };
  return { status: "loading", data: undefined, error: undefined, retry };
}
