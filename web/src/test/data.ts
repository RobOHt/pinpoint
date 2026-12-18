// Test helpers that read the real data files in public/data, so the tests check the site against the data
// contract as the pipeline writes it, whatever the values are.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";

// Vitest runs from the web/ folder, where vite.config.ts is.
export const DATA_DIR = join(process.cwd(), "public", "data") + "/";

export function hasData(rel: string): boolean {
  return existsSync(DATA_DIR + rel);
}

export function readData<T>(rel: string): T {
  return JSON.parse(readFileSync(DATA_DIR + rel, "utf8")) as T;
}

export function caseFiles(): string[] {
  return readdirSync(DATA_DIR + "cases")
    .filter((f) => f.endsWith(".json"))
    .sort();
}

/** A fetch that serves /pinpoint/data/... from public/data, with 404 for missing files. */
export function fetchFromDisk(): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = decodeURIComponent(new URL(url, "http://localhost").pathname);
    const prefix = `${import.meta.env.BASE_URL}data/`;
    if (!path.startsWith(prefix)) return new Response("not found", { status: 404 });
    const rel = path.slice(prefix.length);
    if (!hasData(rel)) return new Response("not found", { status: 404 });
    return new Response(readFileSync(DATA_DIR + rel, "utf8"), { status: 200, headers: { "content-type": "application/json" } });
  });
}
