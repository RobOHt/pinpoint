// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaseBundle, IndexFile } from "../lib/schema.ts";
import { displayTitle } from "../lib/titles.ts";
import { fetchFromDisk, readData } from "../test/data.ts";
import Charts from "./Charts.tsx";

const index = readData<IndexFile>("index.json");
const featured = index.cases.find((c) => c.featured) ?? index.cases[0];
const bundle = readData<CaseBundle>(`cases/${featured.id}.json`);

describe("Charts page", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchFromDisk());
    window.location.hash = `#/charts/${featured.id}/rejected`;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  it("shows the featured case: claim text, chart rows, the claim level read and the issues", async () => {
    render(<Charts />);
    expect(await screen.findByRole("heading", { name: displayTitle(bundle.title) })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Claim 1 as rejected" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Claim level read" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Issues" })).toBeInTheDocument();

    const table = screen.getByRole("table", { name: /Chart of rejected claim 1/ });
    const heads = within(table).getAllByRole("rowheader").map((th) => th.textContent?.replace("Amended", ""));
    expect(heads).toEqual(bundle.claims.rejected.elements.map((e) => e.id));

    const chart = bundle.charts.rejected!;
    const first = chart.rows[0].citations[0];
    const pin = `D1 ¶[${String(first.paragraph).padStart(4, "0")}], open the paragraph with the quote highlighted`;
    expect(within(table).getAllByRole("button", { name: pin }).length).toBeGreaterThan(0);
    // every element has a labeled button in the claim text
    const tags = Array.from(document.querySelectorAll(".claim-el__tag")).map((b) => b.textContent);
    expect(tags).toEqual(bundle.claims.rejected.elements.map((e) => e.id));
  }, 30_000);

  it("switches to the granted claim and marks the amended element", async () => {
    render(<Charts />);
    await screen.findByRole("heading", { name: "Claim 1 as rejected" });
    await userEvent.click(screen.getByRole("radio", { name: "Granted claim 1" }));
    await waitFor(() => expect(window.location.hash).toBe(`#/charts/${featured.id}/granted`));
    expect(await screen.findByRole("heading", { name: "Claim 1 as granted" })).toBeInTheDocument();
    const amended = bundle.claims.granted.examiner.amended_elements;
    const table = screen.getByRole("table", { name: /Chart of granted claim 1/ });
    for (const id of amended) {
      const th = within(table).getAllByRole("rowheader").find((h) => h.textContent?.startsWith(id));
      expect(th).toHaveTextContent("Amended");
    }
  }, 30_000);

  it("offers the overclaimed chart, says what it is, and strikes the verdicts the support check lowers", async () => {
    const oc = bundle.charts.granted_overclaim;
    const final = bundle.final?.granted_overclaim;
    expect(oc && final).toBeTruthy();
    render(<Charts />);
    await screen.findByRole("heading", { name: "Claim 1 as rejected" });
    const option = screen.getByRole("radio", { name: "Overclaimed chart" });
    expect(option).toHaveAccessibleDescription(
      "The overclaimed chart marks the amended elements disclosed with D1's closest real passages, so every deterministic check passes it and only the support check can catch it.",
    );
    await userEvent.click(option);
    await waitFor(() => expect(window.location.hash).toBe(`#/charts/${featured.id}/overclaim`));
    const table = await screen.findByRole("table", { name: /Overclaimed chart of granted claim 1/ });
    expect(screen.getByRole("heading", { name: "Claim 1 as granted" })).toBeInTheDocument();

    for (const r of oc!.rows) {
      const th = within(table).getAllByRole("rowheader").find((h) => h.textContent?.replace("Amended", "") === r.element)!;
      const verdict = th.closest("tr")!.querySelector<HTMLElement>(".ctable__verdict")!;
      const checked = final!.verdicts[r.element];
      if (checked && checked !== r.verdict) {
        expect(verdict.querySelector("del"), r.element).toHaveTextContent("Disclosed");
        expect(verdict, r.element).toHaveTextContent("Support check");
      } else {
        expect(verdict.querySelector("del"), r.element).toBeNull();
      }
    }
    // the rewritten elements are the ones the check catches
    for (const id of (oc!.generator as { overclaimed: string[] }).overclaimed) expect(final!.verdicts[id]).not.toBe("disclosed");

    const reads = screen.getByRole("group", { name: "Claim level read before and after the support check" });
    expect(reads).toHaveTextContent("The chart saysAnticipated");
    expect(reads).toHaveTextContent(final!.read === "not_anticipated" ? "After the support checkNot anticipated" : "After the support checkAnticipated");
  }, 30_000);

  it("opens an overclaimed citation with the judge's parts of the element", async () => {
    const oc = bundle.charts.granted_overclaim!;
    const id = (oc.generator as { overclaimed: string[] }).overclaimed[0];
    const s = bundle.checks.granted_overclaim!.find((c) => c.check === "support" && c.element === id)!;
    const parts = (s.details as { parts: Array<{ part: string; found: boolean }> }).parts;
    window.location.hash = `#/charts/${featured.id}/overclaim?el=${encodeURIComponent(id)}&c=0`;
    render(<Charts />);
    const row = oc.rows.find((r) => r.element === id)!;
    const pin = `D1 ¶[${String(row.citations[0].paragraph).padStart(4, "0")}]`;
    expect(await screen.findByRole("heading", { name: pin })).toBeInTheDocument();
    const dialog = document.querySelector("dialog.panel")!;
    const support = within(dialog as HTMLElement).getByRole("region", { name: "Support check" });
    const list = within(support).getByRole("list", { name: "The element's parts, as the judge splits it" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(parts.length);
    for (const p of parts.filter((x) => !x.found)) expect(list).toHaveTextContent(`${p.part}Missing`);
    // the deterministic checks of the citation pass: the quote is real and in place
    expect(dialog).toHaveTextContent(/checks pass/);
  }, 30_000);

  it("re-runs the deterministic checks in the browser and compares them with the pipeline's", async () => {
    render(<Charts />);
    await screen.findByRole("heading", { name: "Claim 1 as rejected" });
    await userEvent.click(screen.getByRole("button", { name: "Run the checks" }));
    expect(await screen.findByText(/results? in .*(ms|s)\./)).toBeInTheDocument();
  }, 30_000);

  it("opens a citation in the side panel from the address", async () => {
    const chart = bundle.charts.rejected!;
    const row = chart.rows[0];
    window.location.hash = `#/charts/${featured.id}/rejected?el=${encodeURIComponent(row.element)}&c=0`;
    render(<Charts />);
    const pin = `D1 ¶[${String(row.citations[0].paragraph).padStart(4, "0")}]`;
    expect(await screen.findByRole("heading", { name: pin })).toBeInTheDocument();
    const quote = row.citations[0].quote;
    const marked = Array.from(document.querySelectorAll("mark.hl--quote")).map((m) => m.textContent).join("");
    expect(marked).toBe(quote);
  }, 30_000);
});
