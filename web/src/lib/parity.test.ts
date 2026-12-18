// The data gate behind "Re-run the checks" on the Charts page: the exporter recomputes every chart's
// deterministic results with the current verifier, so the TypeScript verifier must reproduce them exactly.
//
// It reads the exported case files, so it fails when they were exported before the verifier last changed, which
// says to re-export (python scripts/export_site.py) rather than that the site is wrong. It therefore runs on its
// own, after an export:
//
//   npm run test:parity
//
// The comparison logic itself is tested in rerun.test.ts, which runs with every `npm run test`.
import { describe, expect, it } from "vitest";
import { verifyChart } from "../verify/index.ts";
import type { CaseBundle, ChartKey } from "./schema.ts";
import { claimOf } from "./schema.ts";
import { compareChecks } from "./rerun.ts";
import { caseFiles, readData } from "../test/data.ts";

describe.runIf(import.meta.env.MODE === "parity")("the in-browser re-run matches the exported deterministic checks", () => {
  for (const file of caseFiles()) {
    const b = readData<CaseBundle>(`cases/${file}`);
    it(b.id, () => {
      for (const key of Object.keys(b.charts) as ChartKey[]) {
        const chart = b.charts[key];
        if (!chart) continue;
        const local = verifyChart(chart, b.document, b.claims[claimOf(key)].elements);
        expect(compareChecks(local, b.checks[key] ?? []).differences, key).toEqual([]);
      }
    });
  }
});
