// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DocumentData } from "../verify/types.ts";
import { CitationPanel } from "./CitationPanel.tsx";

const DOC: DocumentData = {
  pub: "US1",
  title: "Touch panel",
  source_url: "https://patents.google.com/patent/US1/en",
  numbering: "fine-order",
  paragraphs: [
    { n: 38, text: "The panel has a frame." },
    { n: 39, text: "The base 22 is flat. The base 22 carries wires 240 along the first direction." },
    { n: 40, text: "The wires 240 cross." },
    { n: 41, text: "Folding is not described here." },
  ],
};
const REF = { label: "D1", pub: "US1", cited_as: "US 1 A1", title: "Touch panel" };

function marks(cls: string) {
  return Array.from(document.querySelectorAll(`mark.${cls}`)).map((m) => m.textContent);
}

describe("CitationPanel", () => {
  it("shows the paragraph with its neighbors and the quote highlighted at the verifier's anchor", () => {
    render(
      <CitationPanel
        target={{ paragraph: 39, quote: "The base 22 carries wires 240", elementId: "1[a]", elementText: "a base member", verdict: "disclosed", source: "chart" }}
        doc={DOC}
        reference={REF}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole("heading", { name: "D1 ¶[0039]" })).toBeInTheDocument();
    expect(marks("hl--quote")).toEqual(["The base 22 carries wires 240"]);
    expect(screen.getByText("The quote is in this paragraph, verbatim.")).toBeInTheDocument();
    for (const n of ["[0038]", "[0039]", "[0040]", "[0041]"]) expect(screen.getByText(n)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open D1 on Google Patents/ })).toHaveAttribute("href", DOC.source_url);
  });

  it("uses the chart's offsets when given, and flags a highlight on a different sentence", () => {
    // The chart's span starts with the same words as the quote but runs over the first sentence.
    const { rerender } = render(
      <CitationPanel target={{ paragraph: 39, quote: "The base 22 is flat.", start: 0, end: 20, source: "chart" }} doc={DOC} reference={REF} onClose={() => {}} />,
    );
    expect(marks("hl--quote")).toEqual(["The base 22 is flat."]);
    expect(screen.getByText("The highlight is exactly the quote.")).toBeInTheDocument();

    rerender(
      <CitationPanel
        target={{ paragraph: 39, quote: "The base 22 carries wires 240", start: 0, end: 20, source: "chart" }}
        doc={DOC}
        reference={REF}
        onClose={() => {}}
      />,
    );
    expect(marks("hl--wrong")).toEqual(["The base 22 is flat."]);
    expect(marks("hl--quote")).toEqual(["The base 22 carries wires 240"]);
    expect(screen.getByText(/The chart highlights a different span than the quote/)).toBeInTheDocument();
  });

  it("says where the quote is when it is not in the cited paragraph, and jumps there", async () => {
    render(<CitationPanel target={{ paragraph: 38, quote: "The wires 240 cross.", source: "chart" }} doc={DOC} reference={REF} onClose={() => {}} />);
    expect(screen.getByText(/It appears in paragraph \[0040\]/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show ¶[0040]" }));
    expect(screen.getByRole("heading", { name: "D1 ¶[0040]" })).toBeInTheDocument();
    expect(marks("hl--quote")).toEqual(["The wires 240 cross."]);
  });

  it("closes with the close button", async () => {
    const onClose = vi.fn();
    render(<CitationPanel target={{ paragraph: 40, source: "examiner" }} doc={DOC} reference={REF} onClose={onClose} />);
    expect(screen.getByText("Cited by the examiner")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close the paragraph view" }));
    expect(onClose).toHaveBeenCalled();
  });
});
