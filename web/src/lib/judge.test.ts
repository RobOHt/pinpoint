import { afterEach, describe, expect, it, vi } from "vitest";
import type { JudgeFile } from "./schema.ts";
import { buildUserMessage, containsLite, extractJson, fillTemplate, groundParts, judgeRows, parseJudgeRows, runJudge, systemPrompt, systemVariants } from "./judge.ts";
import { hasData, readData } from "../test/data.ts";

const CONFIG: JudgeFile = {
  system: { broad: "Broad prompt.", narrow: "Narrow prompt." },
  user_template: "Claim (for context):\n{claim}\n\nRows to check:\n{rows}",
  row_template: "Element {element}: {text}\nCited paragraphs:\n{paragraphs}",
  paragraph_template: "[{n4}] {text}",
  models: [{ id: "claude-haiku-5-5", label: "Claude Haiku 5.5" }],
  default_model: "claude-haiku-5-5",
};

const ROWS = [
  { element: "1[a]", text: "a base member", paragraphs: [{ n: 39, text: "The base 22 is flat." }, { n: 40, text: "It is thin {not a slot}." }] },
  { element: "1[b]", text: "a sensor {element}", paragraphs: [{ n: 7, text: "A sensor." }] },
];

describe("judge prompt", () => {
  it("fills placeholders once and leaves unknown braces alone", () => {
    expect(fillTemplate("{a} and {{ a }} and {b} and {\"json\": 1}", { a: "{b}" })).toBe('{b} and {b} and {b} and {"json": 1}');
  });

  it("builds the user message from the row and paragraph templates", () => {
    expect(buildUserMessage(CONFIG, "1. A claim.", ROWS)).toBe(
      "Claim (for context):\n1. A claim.\n\nRows to check:\n" +
        "Element 1[a]: a base member\nCited paragraphs:\n[0039] The base 22 is flat.\n[0040] It is thin {not a slot}." +
        "\n\n" +
        "Element 1[b]: a sensor {element}\nCited paragraphs:\n[0007] A sensor.",
    );
  });

  it("picks the system prompt for the construction, broad by default", () => {
    expect(systemVariants(CONFIG)).toEqual(["broad", "narrow"]);
    expect(systemPrompt(CONFIG)).toBe("Broad prompt.");
    expect(systemPrompt(CONFIG, "narrow")).toBe("Narrow prompt.");
    expect(systemPrompt({ ...CONFIG, system: "One prompt." }, "narrow")).toBe("One prompt.");
  });

  it.runIf(hasData("judge.json"))("works with the published judge.json", () => {
    const cfg = readData<JudgeFile>("judge.json");
    const msg = buildUserMessage(cfg, "1. A claim.", ROWS);
    expect(msg).toContain("1[a]");
    expect(msg).toContain("[0039] The base 22 is flat.");
    expect(msg).not.toContain("{rows}");
    expect(systemPrompt(cfg).length).toBeGreaterThan(100);
  });
});

describe("judge reply", () => {
  it("finds the JSON object in a fenced or chatty reply", () => {
    expect(extractJson('{"rows": []}')).toEqual({ rows: [] });
    expect(extractJson('Here it is:\n```json\n{"rows": [1]}\n```')).toEqual({ rows: [1] });
    expect(extractJson('Sure. {"a": {"b": 2}} Done.')).toEqual({ a: { b: 2 } });
    expect(extractJson("no json")).toBeNull();
  });

  it("reads rows with parts, verdict and missing", () => {
    const rows = parseJudgeRows({
      rows: [
        { element: "1[e]", parts: [{ part: "a folding portion", found: false, quote: "" }, { part: "base member", found: true, quote: "a substrate 22" }], verdict: "not_disclosed", missing: "the folding portion" },
        { element: "1[a]", verdict: "Disclosed", missing: "" },
      ],
    });
    expect(rows).toEqual([
      {
        element: "1[e]",
        verdict: "not_disclosed",
        missing: "the folding portion",
        parts: [
          { part: "a folding portion", found: false, quote: "" },
          { part: "base member", found: true, quote: "a substrate 22" },
        ],
      },
      { element: "1[a]", verdict: "disclosed", missing: "", parts: [] },
    ]);
    expect(parseJudgeRows({ verdict: "x" })).toBeNull();
  });
});

describe("runJudge", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls the Messages API from the browser with the visitor's key and reads the text blocks", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(
        JSON.stringify({
          model: "claude-haiku-5-5",
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "" },
            { type: "text", text: '{"rows": [{"element": "1[a]", "verdict": "disclosed", "missing": "", "parts": []}]}' },
          ],
          usage: { input_tokens: 1200, output_tokens: 80 },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await runJudge("sk-test", "claude-haiku-5-5", CONFIG, { variant: "narrow", claimText: "1. A claim.", rows: ROWS });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.rows?.[0]).toMatchObject({ element: "1[a]", verdict: "disclosed" });
    expect(out.inputTokens).toBe(1200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-api-key": "sk-test",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    });
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.system).toBe("Narrow prompt.");
    expect(body.messages).toEqual([{ role: "user", content: buildUserMessage(CONFIG, "1. A claim.", ROWS) }]);
    expect(body.max_tokens).toBeGreaterThan(1000);
  });

  it("turns API errors, refusals and network failures into plain messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 })));
    expect(await runJudge("bad", "m", CONFIG, { claimText: "", rows: ROWS })).toMatchObject({ ok: false, status: 401, message: expect.stringMatching(/API key was not accepted/) });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ stop_reason: "refusal", content: [] }), { status: 200 })));
    expect(await runJudge("k", "m", CONFIG, { claimText: "", rows: ROWS })).toMatchObject({ ok: false, message: expect.stringMatching(/declined/) });

    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await runJudge("k", "m", CONFIG, { claimText: "", rows: ROWS })).toMatchObject({ ok: false, message: expect.stringMatching(/Could not reach/) });
  });
});

describe("judge rows and grounding, as the Python judge does them", () => {
  it.runIf(hasData("judge.json"))("builds the same message as pinpoint/judge.py from the published templates", () => {
    const cfg = readData<JudgeFile>("judge.json");
    // pinpoint/judge.py::build_prompt: paragraphs joined by one line break, rows by a blank line
    const python =
      "Claim (for context):\n1. A claim.\n\nRows to check:\n" +
      "Element 1[a]: a base member\nCited paragraphs:\n[0039] The base 22 is flat.\n[0040] It is thin {not a slot}." +
      "\n\n" +
      "Element 1[b]: a sensor {element}\nCited paragraphs:\n[0007] A sensor.";
    expect(buildUserMessage(cfg, "1. A claim.", ROWS)).toBe(python);
    expect(systemPrompt(cfg, "broad")).toBe((cfg.system as Record<string, string>).broad);
    expect(systemPrompt(cfg, "narrow")).toBe((cfg.system as Record<string, string>).narrow);
  });

  it("cites each row's paragraphs that exist, once, in citation order, at most three", () => {
    const paras = new Map([1, 2, 3, 4, 5].map((n) => [n, { n, text: `Paragraph ${n}.` }]));
    const rows = judgeRows(
      [
        { element: "1[a]", citations: [{ paragraph: 3 }, { paragraph: 1 }, { paragraph: 3 }, { paragraph: 9 }, { paragraph: 4 }, { paragraph: 5 }] },
        { element: "1[b]", citations: [{ paragraph: 9 }] },
        { element: "1[z]", citations: [{ paragraph: 1 }] },
      ],
      (id) => ({ "1[a]": "a base", "1[b]": "a fold" })[id],
      (n) => paras.get(n),
    );
    expect(rows).toEqual([{ element: "1[a]", text: "a base", paragraphs: [3, 1, 4].map((n) => paras.get(n)) }]);
  });

  it("finds a quote as pinpoint/normalize_lite.py::contains does", () => {
    expect(containsLite("The base 22 is flat.", "base 22")).toBe(true);
    expect(containsLite("The “base”\u00a0layer – thin", 'the "base" layer - thin')).toBe(true);
    expect(containsLite("The base 22 is flat.", "base 23")).toBe(false);
    expect(containsLite("The base", "")).toBe(false);
  });

  it("marks the parts whose quote is not in the row's cited paragraphs", () => {
    const grounded = groundParts(
      [
        {
          element: "1[a]",
          verdict: "suggested",
          missing: "",
          parts: [
            { part: "base", found: true, quote: "THE BASE 22" },
            { part: "film", found: true, quote: "a film" },
            { part: "fold", found: false, quote: "" },
          ],
        },
      ],
      ROWS,
    );
    expect(grounded[0].parts.map((p) => p.grounded)).toEqual([true, false, true]);
  });
});
