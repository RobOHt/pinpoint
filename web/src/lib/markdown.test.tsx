// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown, parseMarkdown, splitFrontMatter } from "./markdown.tsx";

const SKILL = `---
name: claim-chart-check
description: Check a patent claim chart citation by citation.
  Use whenever someone wants to verify a chart.
license: "CC BY 4.0"
notes: >
  folded
  text
---

# Claim chart check

You check a chart.
`;

describe("front matter", () => {
  it("splits YAML front matter from the body, with continued, quoted and folded values", () => {
    const { meta, body } = splitFrontMatter(SKILL);
    expect(meta).toEqual({
      name: "claim-chart-check",
      description: "Check a patent claim chart citation by citation. Use whenever someone wants to verify a chart.",
      license: "CC BY 4.0",
      notes: "folded text",
    });
    expect(body.startsWith("# Claim chart check")).toBe(true);
    expect(parseMarkdown(body).some((b) => b.kind === "front")).toBe(false);
  });

  it("leaves text without front matter as it is", () => {
    expect(splitFrontMatter("# Title\n\ntext")).toEqual({ meta: {}, body: "# Title\n\ntext" });
    expect(splitFrontMatter("---\nnot closed\n")).toEqual({ meta: {}, body: "---\nnot closed\n" });
  });
});

describe("Markdown tables", () => {
  it("keeps short single word cells on one line, inside a block quote too", () => {
    render(<Markdown source={"> | Check | ID | Issue |\n> |---|---|---|\n> | S | S-2 | The part is missing. |"} />);
    const table = screen.getByRole("table");
    const cells = within(table).getAllByRole("cell");
    expect(cells.map((c) => c.textContent)).toEqual(["S", "S-2", "The part is missing."]);
    expect(cells[1]).toHaveClass("keep");
    expect(cells[2]).not.toHaveClass("keep");
    expect(table.closest("blockquote")).not.toBeNull();
  });
});
