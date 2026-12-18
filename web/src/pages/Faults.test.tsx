// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FaultsFile } from "../lib/schema.ts";
import { fetchFromDisk, readData } from "../test/data.ts";
import Faults, { exampleDocument } from "./Faults.tsx";

// faults.json is rewritten by the fault suite; these checks hold for any file of the same shape.
describe("Faults page", () => {
  const faults = readData<FaultsFile>("faults.json");

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchFromDisk());
    window.location.hash = "#/faults";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = "";
  });

  it("shows each example's cited paragraphs in context, from the paragraphs the example carries", async () => {
    render(<Faults />);
    for (const k of faults.kinds) await screen.findByRole("heading", { name: k.title, level: 2 });
    for (const k of faults.kinds) {
      const ex = k.example;
      if (!ex?.paragraphs) continue;
      const card = document.getElementById(`fault-${k.kind}`)!;
      const sides = card.querySelectorAll(".ba__side");
      expect(sides, k.kind).toHaveLength(2);
      const [before, after] = Array.from(sides);
      if (String(ex.before.paragraph) in ex.paragraphs) expect(before.querySelector(".ba__para"), k.kind).not.toBeNull();
      if (String(ex.after.paragraph) in ex.paragraphs) expect(after.querySelector(".ba__para"), k.kind).not.toBeNull();
      if (ex.element_text) expect(card.querySelector(".fault__el"), k.kind).toHaveTextContent(ex.element_text);
      if (ex.reference) expect(card.querySelector(".fault__example-title"), k.kind).toHaveTextContent(ex.reference);
    }
  }, 30_000);

  it("marks both spans of a highlight on a different sentence: the chart's highlight and the quote", async () => {
    const k = faults.kinds.find((x) => x.kind === "prefix_anchor" && x.example?.paragraphs);
    if (!k) return;
    render(<Faults />);
    await screen.findByRole("heading", { name: k.title, level: 2 });
    const after = document.querySelector(`#fault-${k.kind} .ba__side--after`)!;
    const wrong = after.querySelector("mark.hl--wrong");
    const quote = after.querySelector("mark.hl--quote");
    expect(wrong).not.toBeNull();
    expect(quote).not.toBeNull();
    const text = exampleDocument(k.example!)!.paragraphs.find((p) => p.n === k.example!.after.paragraph)!.text;
    expect(wrong!.textContent).toBe(text.slice(k.example!.after.start!, k.example!.after.end!));
    expect(after).toHaveTextContent("The chart highlights a different span than the quote.");
    // the clean side marks the quote only
    const before = document.querySelector(`#fault-${k.kind} .ba__side:not(.ba__side--after)`)!;
    expect(before.querySelector("mark.hl--wrong")).toBeNull();
    expect(before.querySelector("mark.hl--quote")).not.toBeNull();
  }, 30_000);

  it("builds a document from an example's paragraphs, in paragraph order", () => {
    const doc = exampleDocument({
      case: "EP1",
      element: "1[a]",
      before: { paragraph: 21, quote: "x" },
      after: { paragraph: 20, quote: "x" },
      result: { id: "L-1", check: "locator", element: "1[a]", citation: 0, status: "fail", certainty: "Definite", issue: "", evidence: "", fix: "", details: {} },
      paragraphs: { "21": "Later.", "20": "Earlier." },
      reference: "US1",
    });
    expect(doc).toEqual({ pub: "US1", title: "", source_url: "", paragraphs: [{ n: 20, text: "Earlier." }, { n: 21, text: "Later." }] });
  });
});
