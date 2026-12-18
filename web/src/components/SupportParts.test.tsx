// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CheckResult } from "../verify/types.ts";
import { paragraphOfQuote, partsSummary, SupportParts } from "./SupportParts.tsx";

const RESULT: CheckResult = {
  id: "S-2",
  check: "support",
  element: "1[a]",
  citation: 0,
  status: "fail",
  certainty: "Probable",
  issue: "The cited passage does not disclose wire area around the sensor area.",
  evidence: "The transparent conductive layer 24 is disposed on the first surface 221.",
  fix: "Mark the element not disclosed, or cite a passage that discloses the missing part.",
  details: {
    chart_verdict: "disclosed",
    judge_verdict: "not_disclosed",
    missing: "wire area around the sensor area",
    parts: [
      { part: "a base member", found: true, quote: "The substrate 22 has a first surface 221", grounded: true },
      { part: "a sensor area of the base member", found: true, quote: "the shape of the touch field may be rectangular", grounded: false },
      { part: "a wire area around the sensor area", found: false, quote: "", grounded: true },
      { part: "a folding portion", found: false, quote: "the substrate may be flexible", grounded: true },
    ],
  },
};

const CITED = [
  { n: 20, text: "Referring to FIG. 1, the substrate 22 has a first surface 221 and a second surface 222." },
  { n: 40, text: "Generally, the shape of the touch field may be triangular or rectangular." },
];

describe("SupportParts", () => {
  it("lists every part of the element, found with the judge's words or marked missing", () => {
    render(<SupportParts result={RESULT} referenceLabel="D1" cited={CITED} />);
    const list = screen.getByRole("list", { name: "The element's parts, as the judge splits it" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(4);

    expect(items[0]).toHaveTextContent("Found. a base member");
    expect(items[0]).toHaveTextContent("“The substrate 22 has a first surface 221”");
    // the words are found case aside in paragraph [0020], which the row cites
    expect(within(items[0]).getByText("D1 ¶[0020]", { exact: false })).toBeInTheDocument();

    // a quote that is not in the cited paragraphs is flagged, and gets no paragraph
    expect(items[1]).toHaveTextContent("Not in the cited paragraphs");
    expect(items[1]).not.toHaveTextContent("¶[");

    expect(items[2]).toHaveTextContent("a wire area around the sensor areaMissing");
    expect(items[2]).toHaveClass("is-missing");
    expect(items[2]).not.toHaveTextContent("“");

    // a missing part may come with the closest words the judge saw
    expect(items[3]).toHaveTextContent("Closest words “the substrate may be flexible”");
  });

  it("shows the chart's and the judge's verdicts and the judge's summary of what is missing", () => {
    const { container } = render(<SupportParts result={RESULT} referenceLabel="D1" cited={CITED} />);
    const verdicts = container.querySelector(".sparts__verdicts")!;
    expect(verdicts).toHaveTextContent("ChartDisclosed");
    expect(verdicts).toHaveTextContent("JudgeNot disclosed");
    expect(container.querySelector(".sparts__missing")).toHaveTextContent("Missing wire area around the sensor area");
  });

  it("can leave the verdicts out, and says when the judge listed no parts", () => {
    const { container } = render(
      <SupportParts result={{ ...RESULT, details: { judge_verdict: "disclosed", parts: [] } }} referenceLabel="D1" showVerdicts={false} />,
    );
    expect(container.querySelector(".sparts__verdicts")).toBeNull();
    expect(screen.getByText("The judge did not list the element's parts.")).toBeInTheDocument();
  });

  it("renders nothing for a result of another check", () => {
    const { container } = render(<SupportParts result={{ ...RESULT, check: "quote" }} referenceLabel="D1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("summarizes how many parts were found", () => {
    expect(partsSummary(RESULT)).toBe("2 of 4 parts found");
    expect(partsSummary({ ...RESULT, details: { parts: [{ part: "x", found: true, quote: "" }] } })).toBe("1 of 1 part found");
    expect(partsSummary(null)).toBeNull();
  });

  it("places a quote in the cited paragraph that holds it", () => {
    expect(paragraphOfQuote("the shape of the touch field", CITED)).toBe(40);
    expect(paragraphOfQuote("THE SUBSTRATE 22  has", CITED)).toBe(20);
    expect(paragraphOfQuote("nowhere", CITED)).toBeNull();
  });
});
