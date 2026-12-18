// Links into the Evals page. Stage ids come from evals.json and vary between releases, so a link names the
// stages it can point to, best first, and goes to the first one the loaded file has.
import { href } from "./router.ts";
import type { EvalsFile } from "./schema.ts";

/** Where the support judge is measured, best first. */
export const JUDGE_STAGES = ["judge", "overclaim", "operating_points", "endtoend"];

/** A link to the first of `stages` that evals.json has; before the file loads, to the first; without any, to the page. */
export function stageHref(evals: EvalsFile | null | undefined, stages: string[]): string {
  if (!evals) return href("evals", { s: stages[0] });
  const ids = new Set(evals.stages.map((s) => s.id));
  const found = stages.find((s) => ids.has(s));
  return found ? href("evals", { s: found }) : href("evals");
}
