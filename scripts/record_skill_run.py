"""Record a general Claude agent using the claim-chart-check Skill on a real overclaimed chart.

Sets up an empty folder with only the Skill under .claude/skills, the chart, the D1 document and the
claim, then runs Claude Code headless with project settings only (no user settings, hooks or MCP
servers), the pinpoint CLI on PATH, and Bash limited to `python -m pinpoint`. Writes docs/skill-run.md.

Usage: python scripts/record_skill_run.py --case EP14002581 --run sonnet+sonnet_broad_final
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pinpoint.data.fine import FINE_DIR, load_case  # noqa: E402
from pinpoint.export import document_json  # noqa: E402

PROMPT = ("A colleague sent the claim chart in chart.json, which says the claim in claim.txt is anticipated by "
          "the reference in doc.json. Check it before it goes out, and give me your findings.")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", default="EP14002581")
    ap.add_argument("--run", default="sonnet+sonnet_broad_final")
    ap.add_argument("--split", default="test")
    ap.add_argument("--model", default="claude-sonnet-5-5")
    a = ap.parse_args()
    src = ROOT / "results" / "runs" / a.run / a.split / f"{a.case}_granted-overclaim.json"
    run = json.loads(src.read_text(encoding="utf-8"))
    case = load_case(FINE_DIR / a.case)
    doc = document_json(case)
    venv_scripts = ROOT / ".venv" / "Scripts"
    with tempfile.TemporaryDirectory(prefix="pinpoint-skill-") as tmp:
        t = Path(tmp)
        (t / ".claude" / "skills" / "claim-chart-check").mkdir(parents=True)
        shutil.copy(ROOT / "skills" / "claim-chart-check" / "SKILL.md", t / ".claude" / "skills" / "claim-chart-check")
        chart = {k: v for k, v in run["chart"].items() if k != "generator"}
        (t / "chart.json").write_text(json.dumps(chart, ensure_ascii=False, indent=1), encoding="utf-8")
        (t / "doc.json").write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        (t / "claim.txt").write_text(case.granted_claim, encoding="utf-8")
        env = dict(os.environ)
        env["PATH"] = str(venv_scripts) + os.pathsep + env.get("PATH", "")
        cmd = ["claude", "-p", PROMPT, "--model", a.model, "--output-format", "stream-json", "--verbose",
               "--setting-sources", "project", "--strict-mcp-config", "--no-session-persistence",
               "--allowedTools", "Bash(python -m pinpoint:*)", "Read", "Skill",
               "--disallowedTools", "WebFetch", "WebSearch", "Agent", "Task", "Edit", "Write", "NotebookEdit"]
        started = time.time()
        proc = subprocess.run(cmd, cwd=tmp, env=env, capture_output=True, timeout=1800,
                              executable=shutil.which("claude"))
        elapsed = time.time() - started
    events = []
    for line in proc.stdout.decode("utf-8", errors="replace").splitlines():
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    (ROOT / "results" / "skill_run.jsonl").write_text("\n".join(json.dumps(e) for e in events), encoding="utf-8")
    calls, answer, model, turns, cost = [], "", a.model, 0, None
    for e in events:
        if e.get("type") == "assistant":
            for block in e.get("message", {}).get("content", []):
                if block.get("type") == "tool_use":
                    calls.append((block.get("name"), json.dumps(block.get("input"))[:300]))
        if e.get("type") == "result":
            answer = e.get("result", "")
            turns = e.get("num_turns", 0)
            cost = e.get("total_cost_usd")
    lines = [
        "# A general agent running the claim-chart-check Skill",
        "",
        f"Recorded {time.strftime('%Y-%m-%d')} with Claude Code headless, model `{model}`, from an empty folder that holds "
        "only the Skill (`.claude/skills/claim-chart-check/SKILL.md`), `chart.json`, `doc.json` and `claim.txt`. Project "
        "settings only (no user settings, hooks or MCP servers); Bash was limited to `python -m pinpoint`.",
        "",
        f"The chart is the overclaimed chart of case {a.case}'s granted claim: the amended element is charted as disclosed with "
        "the closest real passage of D1, quoted word for word at the right paragraph, and the chart reads anticipated.",
        "",
        "## Prompt",
        "",
        f"> {PROMPT}",
        "",
        "## Tool calls",
        "",
        "| # | Tool | Input |",
        "|---|---|---|",
    ]
    for i, (name, inp) in enumerate(calls, 1):
        lines.append(f"| {i} | `{name}` | `{inp.replace('|', '/')}` |")
    lines += ["", f"{turns} turns, {elapsed:.0f} seconds" + (f", API equivalent cost ${cost:.3f}." if cost else "."), "",
              "## The agent's answer, verbatim", ""]
    lines += ["> " + ln if ln.strip() else ">" for ln in answer.splitlines()]
    text = sanitize("\n".join(lines) + "\n", tmp)
    (ROOT / "docs").mkdir(exist_ok=True)
    (ROOT / "docs" / "skill-run.md").write_text(text, encoding="utf-8")
    print(text)


def sanitize(text: str, folder: str | None = None) -> str:
    """Replace the temporary working folder, in any slash style, with a neutral placeholder."""
    import re

    sep = r"(?:/|\\{1,2})"
    pattern = r"[A-Za-z]:" + sep + r"Users" + sep + r"[^/\\\s`\"]+" + sep + r"AppData" + sep + r"Local" + sep + \
        r"Temp" + sep + r"pinpoint-skill-[A-Za-z0-9_]+"
    return re.sub(pattern, "<work folder>", text)


if __name__ == "__main__":
    main()
