// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { VerdictCell } from "./VerdictCell.tsx";

describe("VerdictCell", () => {
  it("shows the chart's verdict alone when the judge agrees or did not run", () => {
    const { container, rerender } = render(<VerdictCell chart="disclosed" judge="disclosed" checked="disclosed" />);
    expect(container.textContent).toBe("Disclosed");
    expect(container.querySelector("del")).toBeNull();
    rerender(<VerdictCell chart="suggested" />);
    expect(container.textContent).toBe("Suggested");
  });

  it("strikes the chart's verdict and follows it with the support check's when the check lowers it", () => {
    const { container } = render(<VerdictCell chart="disclosed" judge="not_disclosed" checked="not_disclosed" />);
    const struck = container.querySelector("del");
    expect(struck).toHaveTextContent("Disclosed");
    expect(screen.getByText("Support check")).toHaveClass("vcell__label-text");
    // the checked verdict comes after the label, outside the deletion
    const badges = Array.from(container.querySelectorAll(".verdict")).map((b) => b.textContent);
    expect(badges).toEqual(["Disclosed", "Not disclosed"]);
    expect(struck?.contains(container.querySelectorAll(".verdict")[1])).toBe(false);
    // read aloud as a sentence
    expect(container.textContent).toBe("The chart says DisclosedAfter the Support checkNot disclosed");
  });

  it("derives the checked verdict from the chart's and the judge's when it is not given", () => {
    const { container } = render(<VerdictCell chart="suggested" judge="not_disclosed" />);
    expect(container.querySelector("del")).toHaveTextContent("Suggested");
    expect(Array.from(container.querySelectorAll(".verdict")).map((b) => b.textContent)).toEqual(["Suggested", "Not disclosed"]);
  });

  it("keeps the chart's stricter verdict and notes the judge's when the judge reads more", () => {
    const { container } = render(<VerdictCell chart="suggested" judge="disclosed" checked="suggested" />);
    expect(container.querySelector("del")).toBeNull();
    expect(screen.getByText("Support judge")).toBeInTheDocument();
    expect(container.querySelector(".vcell__judge")).toHaveTextContent("Disclosed");
    expect(screen.getByText("The chart's stricter verdict counts.")).toBeInTheDocument();
  });
});
