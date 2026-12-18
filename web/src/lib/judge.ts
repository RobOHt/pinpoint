// The optional support judge on the Try it page. It runs in the visitor's browser with the visitor's own
// Anthropic API key, which stays in memory and is sent only to api.anthropic.com. The prompt, the templates and
// the model list come from data/judge.json (pinpoint.judge/1), the same prompt the pipeline's judge uses.
import type { Verdict } from "../verify/types.ts";
import type { JudgeFile, JudgeModel } from "./schema.ts";

export const API_URL = "https://api.anthropic.com/v1/messages";

export interface JudgeParagraph {
  n: number;
  text: string;
}

export interface JudgeRowInput {
  element: string;
  text: string;
  paragraphs: JudgeParagraph[];
}

export interface JudgePart {
  part: string;
  found: boolean;
  quote: string;
  /** False when a found part's quote is not in the paragraphs the row cites (set by groundParts). */
  grounded?: boolean;
}

export interface JudgeRowResult {
  element: string;
  verdict: Verdict | string;
  missing: string;
  parts: JudgePart[];
}

export interface JudgeSuccess {
  ok: true;
  model: string;
  text: string;
  rows: JudgeRowResult[] | null;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
}

export interface JudgeFailure {
  ok: false;
  message: string;
  status?: number;
}

export type JudgeOutcome = JudgeSuccess | JudgeFailure;

export function modelId(m: JudgeModel): string {
  return typeof m === "string" ? m : m.id;
}

export function modelLabel(m: JudgeModel): string {
  return typeof m === "string" ? m : (m.label ?? m.name ?? m.id);
}

/** The construction styles the judge offers (keys of `system` when it is an object). */
export function systemVariants(cfg: JudgeFile): string[] {
  return typeof cfg.system === "string" ? [] : Object.keys(cfg.system);
}

export function systemPrompt(cfg: JudgeFile, variant?: string): string {
  if (typeof cfg.system === "string") return cfg.system;
  const keys = Object.keys(cfg.system);
  const key = variant && keys.includes(variant) ? variant : keys.includes("broad") ? "broad" : keys[0];
  return key ? cfg.system[key] : "";
}

/**
 * Fill {name} and {{name}} placeholders in one pass. Unknown names stay as written, so JSON examples inside
 * a template keep their braces, and substituted text is never scanned again.
 */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}|\{([A-Za-z_]\w*)\}/g, (m, a?: string, b?: string) => {
    const name = a ?? b ?? "";
    return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : m;
  });
}

const pad4 = (n: number) => String(n).padStart(4, "0");

/** The user message: the claim for context, then one block per row with its cited paragraphs. */
export function buildUserMessage(cfg: JudgeFile, claimText: string, rows: JudgeRowInput[]): string {
  const paragraphTemplate = cfg.paragraph_template ?? "[{n4}] {text}";
  const rowTemplate = cfg.row_template ?? "Element {element}: {text}\nCited paragraphs:\n{paragraphs}";
  const rowsText = rows
    .map((r) =>
      fillTemplate(rowTemplate, {
        element: r.element,
        text: r.text,
        paragraphs: r.paragraphs.map((p) => fillTemplate(paragraphTemplate, { n4: pad4(p.n), n: String(p.n), text: p.text })).join("\n"),
      }),
    )
    .join("\n\n");
  return fillTemplate(cfg.user_template, { claim: claimText, rows: rowsText });
}

/** The first JSON object in a model reply: the whole text, a fenced block, or the outermost braces. */
export function extractJson(text: string): Record<string, unknown> | null {
  const attempts: string[] = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) attempts.push(fence[1].trim());
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a !== -1 && b > a) attempts.push(text.slice(a, b + 1));
  for (const s of attempts) {
    try {
      const v: unknown = JSON.parse(s);
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // try the next form
    }
  }
  return null;
}

function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join("; ");
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Read the judge's {"rows": [...]} answer; null when the reply has no such shape. */
export function parseJudgeRows(parsed: Record<string, unknown> | null): JudgeRowResult[] | null {
  const rows = parsed?.rows;
  if (!Array.isArray(rows)) return null;
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      element: str(r.element),
      verdict: str(r.verdict).trim().toLowerCase().replace(/\s+/g, "_"),
      missing: str(r.missing),
      parts: Array.isArray(r.parts)
        ? r.parts
            .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
            .map((p) => ({ part: str(p.part), found: p.found === true || p.found === "true", quote: str(p.quote) }))
        : [],
    }));
}

/** As pinpoint/normalize_lite.py::norm: NFKC, no soft hyphens, one kind of dash and of quote mark, single spaces. */
export function normLite(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\u00ad/g, "")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** As pinpoint/normalize_lite.py::contains: the quote is in the text, as written or after normLite with case aside. */
export function containsLite(text: string, quote: string): boolean {
  if (!quote) return false;
  if (text.includes(quote)) return true;
  return normLite(text).toLowerCase().includes(normLite(quote).toLowerCase());
}

/**
 * Ground the judge's quotes as pinpoint/judge.py::parse does: a part counts as grounded when it is not found, or
 * when its quote is in one of the paragraphs the row cites.
 */
export function groundParts(rows: JudgeRowResult[], inputs: JudgeRowInput[]): JudgeRowResult[] {
  return rows.map((r) => {
    const texts = inputs.find((i) => i.element === r.element)?.paragraphs.map((p) => p.text) ?? [];
    return {
      ...r,
      parts: r.parts.map((p) => ({ ...p, grounded: !p.found || (!!p.quote && texts.some((t) => containsLite(t, p.quote))) })),
    };
  });
}

/**
 * The rows the judge reads, as pinpoint/pipeline.py builds them: per chart row, the cited paragraphs that exist in
 * the document, each once and in citation order, at most three. A row with none is left out, since this page has
 * no retrieval to fall back on.
 */
export function judgeRows(
  rows: Array<{ element: string; citations: Array<{ paragraph: number }> }>,
  elementText: (id: string) => string | undefined,
  paragraph: (n: number) => JudgeParagraph | undefined,
): JudgeRowInput[] {
  const out: JudgeRowInput[] = [];
  for (const r of rows) {
    const text = elementText(r.element);
    if (text === undefined) continue;
    const ns: number[] = [];
    for (const c of r.citations) if (paragraph(c.paragraph) && !ns.includes(c.paragraph)) ns.push(c.paragraph);
    if (!ns.length) continue;
    out.push({ element: r.element, text, paragraphs: ns.slice(0, 3).map((n) => paragraph(n)!) });
  }
  return out;
}

interface ApiContentBlock {
  type: string;
  text?: string;
}

interface ApiResponse {
  model?: string;
  content?: ApiContentBlock[];
  stop_reason?: string | null;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { type?: string; message?: string };
}

export function errorMessage(status: number, body: ApiResponse | null): string {
  const detail = body?.error?.message ? ` The API returned the message “${body.error.message.replace(/\.$/, "")}”.` : "";
  switch (status) {
    case 400:
      return `The API rejected the request.${detail}`;
    case 401:
      return "The API key was not accepted. Check that it is a valid Anthropic API key.";
    case 403:
      return `This API key may not use this model.${detail}`;
    case 404:
      return `The model was not found.${detail}`;
    case 413:
      return "The request is too large for the API.";
    case 429:
      return "The API is rate limiting this key. Wait a moment and run the judge again.";
    case 529:
      return "The API is overloaded right now. Try again in a minute.";
    default:
      return status >= 500 ? `The API had an internal error (HTTP ${status}). Try again.` : `The request failed (HTTP ${status}).${detail}`;
  }
}

export async function runJudge(
  apiKey: string,
  model: string,
  cfg: JudgeFile,
  opts: { variant?: string; claimText: string; rows: JudgeRowInput[] },
  signal?: AbortSignal,
): Promise<JudgeOutcome> {
  const body: Record<string, unknown> = {
    model,
    max_tokens: cfg.max_tokens ?? 16000,
    system: systemPrompt(cfg, opts.variant),
    messages: [{ role: "user", content: buildUserMessage(cfg, opts.claimText, opts.rows) }],
  };
  if (cfg.output_config && typeof cfg.output_config === "object") body.output_config = cfg.output_config;
  const t0 = performance.now();
  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return { ok: false, message: "Stopped." };
    return { ok: false, message: "Could not reach api.anthropic.com. Check the network connection and try again." };
  }
  const latencyMs = performance.now() - t0;
  let json: ApiResponse | null = null;
  try {
    json = (await res.json()) as ApiResponse;
  } catch {
    json = null;
  }
  if (!res.ok) return { ok: false, status: res.status, message: errorMessage(res.status, json) };
  if (!json) return { ok: false, message: "The API returned a response that is not JSON." };
  if (json.stop_reason === "refusal") return { ok: false, message: "The model declined to answer this request." };
  // Thinking blocks may come first; the answer is in the text blocks.
  const text = (json.content ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!text) {
    return {
      ok: false,
      message: json.stop_reason === "max_tokens" ? "The model ran out of output tokens before it answered." : "The model returned no text.",
    };
  }
  const parsed = parseJudgeRows(extractJson(text));
  return {
    ok: true,
    model: json.model ?? model,
    text,
    rows: parsed ? groundParts(parsed, opts.rows) : null,
    inputTokens: json.usage?.input_tokens ?? null,
    outputTokens: json.usage?.output_tokens ?? null,
    latencyMs,
  };
}
