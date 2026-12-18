// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitFrontMatter } from "../lib/markdown.tsx";
import type { SkillFile } from "../lib/schema.ts";
import { fetchFromDisk, hasData, readData } from "../test/data.ts";
import Skill from "./Skill.tsx";

describe.runIf(hasData("skill.json"))("Skill page", () => {
  const skill = readData<SkillFile>("skill.json");
  const { meta } = splitFrontMatter(skill.skill_md);

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchFromDisk());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the skill's name and description as a header and the SKILL.md without its front matter", async () => {
    const { container } = render(<Skill />);
    expect(await screen.findByRole("heading", { name: "SKILL.md" })).toBeInTheDocument();
    expect(meta.name && meta.description).toBeTruthy();
    const head = container.querySelector(".skill-head") as HTMLElement;
    expect(within(head).getByRole("heading", { name: meta.name })).toBeInTheDocument();
    expect(head).toHaveTextContent(meta.description);
    // the front matter is not rendered as a block, and its delimiter is not shown
    expect(container.querySelector(".md-front")).toBeNull();
    const rendered = container.querySelector(".file .file__body .md") as HTMLElement;
    expect(rendered.textContent).not.toContain("description:");
    expect(rendered.textContent?.startsWith("---")).toBe(false);
  });

  it("shows the source with its front matter on request", async () => {
    render(<Skill />);
    await screen.findByRole("heading", { name: "SKILL.md" });
    await userEvent.click(screen.getByRole("radio", { name: "Source" }));
    expect(document.querySelector("pre.md-code code")?.textContent).toBe(skill.skill_md);
  });

  it("renders the recorded run with its tables", async () => {
    const { container } = render(<Skill />);
    const runHeading = await screen.findByRole("heading", { name: "A recorded run" });
    const section = runHeading.closest("section") as HTMLElement;
    const tables = within(section).queryAllByRole("table");
    // one table per separator row such as |---|---| (inside a block quote too)
    const expected = (skill.run.match(/^\s*>?\s*\|\s*:?-{3,}/gm) ?? []).length;
    expect(tables.length).toBe(expected);
    expect(container.querySelectorAll(".md table").length).toBeGreaterThanOrEqual(expected);
  });
});
