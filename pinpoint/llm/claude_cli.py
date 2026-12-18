"""Claude through the Claude Code CLI in headless mode, which is how the recorded runs were made.

Each call runs `claude -p --model <model> --output-format json --max-turns 1 --tools ""` with the
prompt on stdin and the system prompt in a file, from an empty temporary folder, with `--safe-mode`
and `--strict-mcp-config` so no user settings, hooks, skills or MCP servers reach the model. The CLI
reports the text, token usage and the API equivalent cost of the call.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from .base import LLMError, TextModel, Usage

_TRANSIENT = {408, 409, 429, 500, 502, 503, 504, 529}


class ClaudeCLI(TextModel):
    provider = "claude-cli"

    def __init__(self, model: str, timeout_s: float = 600.0, attempts: int = 4, max_concurrency: int = 6):
        super().__init__(model)
        exe = shutil.which("claude")
        if not exe:
            raise LLMError("the claude CLI is not on PATH")
        self.exe = exe
        self.timeout_s = timeout_s
        self.attempts = attempts
        self._slots = threading.BoundedSemaphore(max_concurrency)

    def _call(self, system: str, prompt: str) -> tuple[str, Usage]:
        with self._slots:
            for attempt in range(1, self.attempts + 1):
                try:
                    return self._once(system, prompt)
                except LLMError as exc:
                    if not exc.transient or attempt == self.attempts:
                        raise
                    time.sleep(min(60.0, 5.0 * 2 ** attempt))
        raise AssertionError("unreachable")

    def _once(self, system: str, prompt: str) -> tuple[str, Usage]:
        with tempfile.TemporaryDirectory(prefix="pinpoint-cli-") as tmp:
            sys_file = Path(tmp) / "system.txt"
            sys_file.write_text(system, encoding="utf-8")
            prompt_file = Path(tmp) / "prompt.txt"
            prompt_file.write_bytes(prompt.encode("utf-8"))
            cmd = [self.exe, "-p", "--model", self.model, "--output-format", "json", "--max-turns", "1",
                   "--tools", "", "--system-prompt-file", str(sys_file), "--safe-mode", "--strict-mcp-config",
                   "--no-session-persistence"]
            started = time.monotonic()
            try:
                with prompt_file.open("rb") as stdin:
                    proc = subprocess.run(cmd, stdin=stdin, capture_output=True, timeout=self.timeout_s,
                                          cwd=tmp, check=False)
            except subprocess.TimeoutExpired as exc:
                raise LLMError(f"claude CLI timed out after {self.timeout_s:.0f}s", transient=True) from exc
        latency = int((time.monotonic() - started) * 1000)
        out = proc.stdout.decode("utf-8", errors="replace")
        payload = None
        for line in reversed([ln for ln in out.splitlines() if ln.strip()]):
            try:
                v = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(v, dict):
                payload = v
                break
        if payload is None:
            err = proc.stderr.decode("utf-8", errors="replace")[:300]
            raise LLMError(f"claude CLI exited {proc.returncode} without JSON: {err}", transient=True)
        if payload.get("is_error") or proc.returncode != 0:
            status = payload.get("api_error_status")
            raise LLMError(f"claude CLI error {status}: {str(payload.get('result'))[:300]}",
                           transient=(status in _TRANSIENT) or status is None)
        text = payload.get("result")
        if not isinstance(text, str) or not text.strip():
            raise LLMError("empty result", transient=True)
        u = payload.get("usage") or {}
        inp = sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        cost = payload.get("total_cost_usd")
        return text, Usage(provider=self.provider, model=self.model, input_tokens=inp,
                           output_tokens=int(u.get("output_tokens") or 0),
                           cost_usd=float(cost) if cost is not None else None, latency_ms=latency)


class AnthropicAPI(TextModel):
    """The same calls through the Anthropic Messages API, for anyone reproducing with an API key."""

    provider = "anthropic-api"

    def __init__(self, model: str, api_key: str, max_tokens: int = 8000):
        super().__init__(model)
        self.api_key = api_key
        self.max_tokens = max_tokens

    def _call(self, system: str, prompt: str) -> tuple[str, Usage]:
        import urllib.request

        body = json.dumps({"model": self.model, "max_tokens": self.max_tokens, "system": system,
                           "messages": [{"role": "user", "content": prompt}]}).encode("utf-8")
        req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, method="POST",
                                     headers={"x-api-key": self.api_key, "anthropic-version": "2023-06-01",
                                              "content-type": "application/json"})
        started = time.monotonic()
        with urllib.request.urlopen(req, timeout=600) as resp:
            d = json.loads(resp.read())
        text = "".join(b.get("text", "") for b in d.get("content", []) if b.get("type") == "text")
        u = d.get("usage") or {}
        return text, Usage(provider=self.provider, model=self.model,
                           input_tokens=int(u.get("input_tokens") or 0), output_tokens=int(u.get("output_tokens") or 0),
                           latency_ms=int((time.monotonic() - started) * 1000))


def get_model(name: str) -> TextModel:
    import os

    key = os.environ.get("ANTHROPIC_API_KEY")
    if key:
        return AnthropicAPI(name, key)
    return ClaudeCLI(name)
