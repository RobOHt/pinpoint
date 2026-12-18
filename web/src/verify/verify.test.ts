// Parity tests: the TypeScript verifier must return exactly the results that pinpoint/verify.py returns on
// every case of the shared fixtures (tests/fixtures/verify_cases.json).
//
// Runs under Node's test runner from the repository root:
//   node --experimental-strip-types --test web/src/verify/verify.test.ts
// and under the site's vitest suite (npm test in web/). The file therefore imports no Node built-in
// modules, which the site's jsdom test environment cannot load: the fixtures come in as a JSON module,
// the test function comes from whichever runner is running the file, and results are compared as
// canonical JSON.
import data from "../../../tests/fixtures/verify_cases.json" with { type: "json" };
import { verifyChart } from "./index.ts";
import { normalize, QuoteForms, ParagraphForms, ladder } from "./normalize.ts";

type TestFn = (name: string, fn: () => void) => void;
interface FixtureCase {
  name: string;
  chart: Parameters<typeof verifyChart>[0];
  document: Parameters<typeof verifyChart>[1];
  elements: Parameters<typeof verifyChart>[2];
  expect: Record<string, unknown>[];
  expected: unknown[];
}

const env = globalThis as { __vitest_worker__?: unknown; process?: { env?: Record<string, string | undefined> } };
const underVitest = env.__vitest_worker__ !== undefined || env.process?.env?.VITEST !== undefined;
// Vite resolves the literal "vitest" import when it transforms the file; Node never evaluates that branch.
// The Node runner's name sits in a variable so that Vite leaves it alone.
const nodeRunner = "node:test";
const { test } = underVitest
  ? ((await import("vitest")) as unknown as { test: TestFn })
  : ((await import(/* @vite-ignore */ nodeRunner)) as { test: TestFn });

const cases = (data as unknown as { cases: FixtureCase[] }).cases;

/** JSON with object keys sorted, so two values compare equal exactly when they hold the same data. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

function subset(want: unknown, got: unknown): boolean {
  if (want !== null && typeof want === "object" && !Array.isArray(want)) {
    if (got === null || typeof got !== "object" || Array.isArray(got)) return false;
    const g = got as Record<string, unknown>;
    return Object.entries(want as Record<string, unknown>).every(([k, v]) => k in g && subset(v, g[k]));
  }
  return canonical(want) === canonical(got);
}

test("fixtures cover at least 40 cases", () => {
  check(cases.length >= 40, `only ${cases.length} cases`);
});

for (const c of cases) {
  test(`fixture: ${c.name}`, () => {
    const got = verifyChart(c.chart, c.document, c.elements);
    if (canonical(got) !== canonical(c.expected)) {
      const i = got.findIndex((r, k) => canonical(r) !== canonical(c.expected[k]));
      throw new Error(`result ${i} differs:\n  got      ${canonical(got[i])}\n  expected ${canonical(c.expected[i])}`);
    }
    for (const want of c.expect) check(got.some((r) => subset(want, r)), `no result matches ${canonical(want)}`);
  });
}

test("normalize maps back to original offsets", () => {
  const text = "The device\u2019s \u201ctrust\u201d is a \ufb01lter \u2013 detec- tor";
  const n = normalize(text);
  check(n.text === "The device's \"trust\" is a filter - detector", n.text);
  const i = n.text.indexOf("detector");
  const [a, b] = n.span(i, i + "detector".length);
  check(text.slice(a, b) === "detec- tor", text.slice(a, b));
});

test("ladder levels", () => {
  const pf = new ParagraphForms(1, "When the risk engine 320 detects a threat, the server sends an update. The update is signed.");
  const levels: [string, string | null][] = [
    ["When the risk engine 320 detects a threat", "exact"],
    ["\u201cWhen the risk engine 320 detects a threat\u201d", "normalized"],
    ["sends an update. n The update", "artifact"],
    ["[w]hen the risk engine 320", "brackets"],
    ["When the risk engine ... sends an update", "ellipsis"],
    ["When the risk engine detects a threat, the server sends an update", "fuzzy"],
    ["when the risk engine 320 detects a threat", "normalized"],
    ["The server sends an update.", "normalized"],
    ["When the Risk engine 320 detects a threat", "fuzzy"],
    ["when the Risk engine 320 detects a threat", "fuzzy"],
    ["The engine encrypts the update", null],
  ];
  for (const [quote, level] of levels) {
    const m = ladder(QuoteForms.of(quote), pf);
    check((m ? m.level : null) === level, `${quote}: ${m ? m.level : null}`);
  }
});

test("first letter case is tried last at the normalized level", () => {
  const pf = new ParagraphForms(1, "When the risk engine 320 detects a threat, the server sends an update. The update is signed.");
  const got = (quote: string, p: ParagraphForms = pf): string => {
    const m = ladder(QuoteForms.of(quote), p);
    return m === null ? "null" : canonical([m.level, m.normalizations, m.span, p.raw.slice(m.span[0], m.span[1])]);
  };
  // capitalized mid sentence, with its trailing period: the edges kept win over the edges trimmed
  check(got("The server sends an update.") === canonical(["normalized", ["first_letter_case"], [43, 70], "the server sends an update."]),
    got("The server sends an update."));
  // the case as written wins over the first letter swapped, even when only the trimmed quote has it
  const pf2 = new ParagraphForms(2, "the update is signed, and The update is signed.");
  check(got("the update is signed.", pf2) === canonical(["normalized", ["edge_punctuation"], [0, 20], "the update is signed"]),
    got("the update is signed.", pf2));
  // what a quoter adds at the edges is dropped first, so the first letter is the trimmed quote's
  check(canonical(ladder(QuoteForms.of("\u2026the update is signed"), pf)?.normalizations) ===
    canonical(["unicode_nfkc", "edge_ellipsis", "first_letter_case"]), "leading ellipsis");
  check(canonical(ladder(QuoteForms.of("(the update is signed"), pf)?.normalizations) ===
    canonical(["edge_punctuation", "first_letter_case"]), "leading bracket");
  // only an ASCII letter that starts the quote counts; other case changes stay fuzzy
  const pf3 = new ParagraphForms(3, "Step 2: the update is signed. État");
  check(ladder(QuoteForms.of("2: The update is signed"), pf3)?.level === "fuzzy", "digit first");
  check(ladder(QuoteForms.of("état"), pf3)?.level === "fuzzy", "non-ASCII first letter");
});
