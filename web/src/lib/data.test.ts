// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaseBundle, EvalsFile, FaultsFile, IndexFile } from "./schema.ts";
import { caseFiles, fetchFromDisk, hasData, readData } from "../test/data.ts";

// data.ts keeps a module level cache, so each test imports a fresh copy.
async function freshData() {
  vi.resetModules();
  return import("./data.ts");
}

describe("loading data files", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchFromDisk());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches from the site's base path with a JSON Accept header, once", async () => {
    const data = await freshData();
    const a = await data.loadIndex();
    const b = await data.loadIndex();
    expect(a).toBe(b);
    const f = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(`${import.meta.env.BASE_URL}data/index.json`);
    expect(f.mock.calls[0][1]).toMatchObject({ headers: { Accept: "application/json" } });
    expect(data.peek("index.json")).toBe(a);
  });

  it("loads a case file only when asked, by id", async () => {
    const data = await freshData();
    const id = caseFiles()[0].replace(/\.json$/, "");
    const bundle = await data.loadCase(id);
    expect(bundle.id).toBe(id);
  });

  it("resolves a missing optional file to null and rejects a missing required one", async () => {
    const data = await freshData();
    await expect(data.load("nothing-here.json", true)).resolves.toBeNull();
    await expect(data.load("nothing-here.json")).rejects.toThrow(/HTTP 404/);
  });

  it("names the file when the server fails or the JSON is broken", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("broken.json") ? new Response("{not json", { status: 200 }) : new Response("oops", { status: 500 }),
      ),
    );
    const data = await freshData();
    await expect(data.load("evals.json")).rejects.toThrow("Could not load evals.json (HTTP 500).");
    await expect(data.load("broken.json")).rejects.toThrow("broken.json is not valid JSON.");
  });

  it("useResource goes from loading to ready, and from error to ready on retry", async () => {
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => (fail ? new Response("down", { status: 503 }) : new Response('{"ok":true}', { status: 200 }))),
    );
    const data = await freshData();
    const { result } = renderHook(() => data.useResource("thing.json", () => data.load<{ ok: boolean }>("thing.json")));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error?.message).toMatch(/HTTP 503/);
    fail = false;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual({ ok: true });
  });
});

// The site reads these files exactly as the pipeline writes them. These checks hold for any values.
describe("data contract", () => {
  const index = readData<IndexFile>("index.json");

  it("index.json lists cases that each have a case file", () => {
    expect(index.schema).toBe("pinpoint.index/1");
    expect(index.cases.length).toBeGreaterThan(0);
    const files = new Set(caseFiles());
    for (const c of index.cases) {
      expect(files.has(`${c.id}.json`), c.id).toBe(true);
      expect(typeof c.title).toBe("string");
      expect(typeof c.reference).toBe("string");
    }
    expect(index.cases.filter((c) => c.featured).length).toBeLessThanOrEqual(1);
  });

  for (const file of caseFiles()) {
    it(`${file} follows pinpoint.case/1`, () => {
      const b = readData<CaseBundle>(`cases/${file}`);
      expect(b.schema).toBe("pinpoint.case/1");
      expect(b.reference.label).toBeTruthy();
      expect(b.document.paragraphs.length).toBeGreaterThan(0);
      const ns = b.document.paragraphs.map((p) => p.n);
      expect(new Set(ns).size).toBe(ns.length);
      for (const key of ["rejected", "granted"] as const) {
        const claim = b.claims[key];
        for (const el of claim.elements) expect(claim.text.slice(el.start, el.end), el.id).toBe(el.text);
        const chart = b.charts[key];
        if (chart) {
          expect(chart.schema).toBe("pinpoint.chart/1");
          expect(["anticipated", "not_anticipated"]).toContain(chart.read);
          for (const row of chart.rows) {
            expect(["disclosed", "suggested", "not_disclosed"]).toContain(row.verdict);
            for (const c of row.citations) {
              expect(Number.isInteger(c.paragraph)).toBe(true);
              expect(typeof c.quote).toBe("string");
            }
          }
        }
        for (const r of b.checks[key] ?? []) {
          expect(["coverage", "quote", "locator", "anchor", "rollup", "duplicate", "support"]).toContain(r.check);
          expect(["pass", "warn", "fail"]).toContain(r.status);
        }
      }
      for (const id of b.claims.granted.examiner.amended_elements) {
        expect(b.claims.granted.elements.some((e) => e.id === id), id).toBe(true);
      }

      // Additions made once the pipeline ran (DESIGN.md section 5), all optional.
      const verdicts = ["disclosed", "suggested", "not_disclosed"];
      const reads = ["anticipated", "not_anticipated"];
      for (const [key, f] of Object.entries(b.final ?? {})) {
        expect(Object.keys(b.charts), key).toContain(key);
        expect(reads, key).toContain(f.read);
        expect(reads, key).toContain(f.chart_read);
        for (const v of Object.values(f.verdicts)) expect(verdicts, key).toContain(v);
      }
      if (b.outcome) {
        for (const k of ["rejected_read_right", "granted_read_right", "gap_in_amended_element"] as const) expect(typeof b.outcome[k], k).toBe("boolean");
      }
      for (const [key, list] of Object.entries(b.checks)) {
        for (const r of list ?? []) {
          if (r.check !== "support") continue;
          const d = r.details as Record<string, unknown>;
          expect(verdicts, `${key} ${r.id}`).toContain(d.chart_verdict);
          expect(verdicts, `${key} ${r.id}`).toContain(d.judge_verdict);
          expect(typeof d.missing, `${key} ${r.id}`).toBe("string");
          expect(Array.isArray(d.parts), `${key} ${r.id}`).toBe(true);
          for (const p of d.parts as Array<Record<string, unknown>>) {
            expect(typeof p.part).toBe("string");
            expect(typeof p.found).toBe("boolean");
            expect(typeof p.quote).toBe("string");
            if ("grounded" in p) expect(typeof p.grounded).toBe("boolean");
          }
        }
      }
      if (b.charts.granted_overclaim) {
        expect(b.checks.granted_overclaim, "checks of the overclaimed chart").toBeTruthy();
        const over = (b.charts.granted_overclaim.generator as Record<string, unknown> | undefined)?.overclaimed;
        expect(Array.isArray(over), "generator.overclaimed").toBe(true);
      }
      for (const [id, e] of Object.entries(b.claims.granted.examiner.elements ?? {})) {
        expect(b.claims.granted.elements.some((x) => x.id === id), id).toBe(true);
        expect(b.claims.granted.examiner.amended_elements, id).not.toContain(id);
        if (e.from_rejected_element) expect(b.claims.rejected.elements.some((x) => x.id === e.from_rejected_element), id).toBe(true);
      }
    });
  }

  it("index.json entries carry the pipeline's outcome fields when present", () => {
    for (const c of index.cases) {
      for (const k of ["rejected_correct", "granted_correct", "gap_found", "has_overclaim"] as const) {
        if (k in c) expect(typeof c[k], `${c.id} ${k}`).toBe("boolean");
      }
    }
    if (index.run !== undefined) expect(["string", "object"]).toContain(typeof index.run);
  });

  it("evals.json stages have rows as wide as their columns", () => {
    const evals = readData<EvalsFile>("evals.json");
    expect(evals.schema).toBe("pinpoint.evals/1");
    for (const h of evals.headline ?? []) {
      expect(typeof h.label).toBe("string");
      expect(["string", "number"]).toContain(typeof h.value);
    }
    for (const s of evals.stages) {
      expect(s.id && s.title, s.id).toBeTruthy();
      for (const r of s.rows) expect(r.length, s.id).toBe(s.columns.length);
      if (s.chart) {
        expect(s.columns).toContain(s.chart.x);
        for (const y of s.chart.y) expect(s.columns).toContain(y);
      }
    }
  });

  it("faults.json kinds carry their counts", () => {
    const faults = readData<FaultsFile>("faults.json");
    expect(faults.schema).toBe("pinpoint.faults/1");
    for (const k of faults.kinds) {
      expect(k.kind && k.title && k.expected_check, k.kind).toBeTruthy();
      expect(Number.isInteger(k.n)).toBe(true);
      if (k.caught !== null) expect(k.caught).toBeLessThanOrEqual(k.n);
      if (k.example) {
        expect(Number.isInteger(k.example.before.paragraph) && Number.isInteger(k.example.after.paragraph)).toBe(true);
        expect(k.example.result.check).toBeTruthy();
        // paragraph number as a string to its full text, for the paragraphs the citations refer to
        for (const [n, text] of Object.entries(k.example.paragraphs ?? {})) {
          expect(n, k.kind).toMatch(/^\d+$/);
          expect(typeof text, k.kind).toBe("string");
        }
      }
    }
  });

  it.runIf(hasData("skill.json"))("skill.json has a SKILL.md with a name and a description, and a recorded run", () => {
    const s = readData<{ skill_md: string; run: string }>("skill.json");
    expect(s.skill_md.startsWith("---")).toBe(true);
    expect(s.skill_md).toMatch(/^name:\s*\S/m);
    expect(s.skill_md).toMatch(/^description:\s*\S/m);
    expect(typeof s.run).toBe("string");
  });

  it.runIf(hasData("judge.json"))("judge.json has a prompt, templates and models", () => {
    const j = readData<{ system: unknown; user_template: string; models: unknown[] }>("judge.json");
    expect(j.system).toBeTruthy();
    expect(j.user_template).toContain("{rows}");
    expect(j.models.length).toBeGreaterThan(0);
  });
});
