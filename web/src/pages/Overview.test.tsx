// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaseBundle, EvalsFile, IndexFile } from "../lib/schema.ts";
import { fetchFromDisk, readData } from "../test/data.ts";
import Overview, { findExample } from "./Overview.tsx";

const index = readData<IndexFile>("index.json");
const featured = index.cases.find((c) => c.featured) ?? index.cases[0];
const bundle = readData<CaseBundle>(`cases/${featured.id}.json`);

describe("Overview page", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchFromDisk());
    window.location.hash = "#/";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  it("makes the featured case's overclaimed chart the main call to action", async () => {
    render(<Overview />);
    const cta = await screen.findByRole("link", { name: /See a chart that passes every quote check and is still not right/ });
    if (bundle.charts.granted_overclaim) {
      await vi.waitFor(() => expect(cta).toHaveAttribute("href", `#/charts/${featured.id}/overclaim`));
    }
    expect(screen.getByRole("link", { name: "See the evaluations" })).toHaveAttribute("href", "#/evals");
  });

  it("keeps the four failure classes and the headline numbers of evals.json", async () => {
    const evals = readData<EvalsFile>("evals.json");
    render(<Overview />);
    expect(await screen.findByRole("heading", { name: "Four ways a citation goes wrong" })).toBeInTheDocument();
    for (const title of [
      "A real quote that does not support the element",
      "A highlight on a different sentence",
      "An extraction artifact inside a verbatim quote",
      "A claim read that contradicts its own elements",
    ]) {
      expect(screen.getByRole("heading", { name: title, level: 3 })).toBeInTheDocument();
    }
    if (evals.headline?.length) {
      for (const h of evals.headline) expect(await screen.findByText(h.label)).toBeInTheDocument();
    } else {
      expect(await screen.findByText(/This release has no headline numbers/)).toBeInTheDocument();
    }
  });

  it("shows the overclaimed chart's read before and after the support check in the featured case", async () => {
    const final = bundle.final?.granted_overclaim;
    if (!final) return;
    render(<Overview />);
    const link = await screen.findByRole("link", { name: /^Overclaimed chart/ });
    expect(link).toHaveAttribute("href", `#/charts/${featured.id}/overclaim`);
    await vi.waitFor(() => expect(link).toHaveTextContent("The chart says"));
    expect(link).toHaveTextContent("After the support check");
  });
});

describe("the hero example", () => {
  it("is a citation of the overclaimed chart that every deterministic check passes and the support check rejects", () => {
    const ex = findExample(bundle);
    expect(ex).not.toBeNull();
    if (!bundle.charts.granted_overclaim) return;
    expect(ex!.chartKey).toBe("granted_overclaim");
    const overclaimed = (bundle.charts.granted_overclaim.generator as { overclaimed?: string[] }).overclaimed ?? [];
    if (overclaimed.length) expect(overclaimed).toContain(ex!.element.id);
    expect(ex!.support.status).not.toBe("pass");
    expect(ex!.quoteDetail).toBe("verbatim");
  });
});
