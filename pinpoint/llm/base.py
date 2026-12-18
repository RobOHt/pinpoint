"""Text model interface, usage accounting and an on-disk response cache.

Every call is cached under .cache/llm keyed by provider, model, system prompt and user prompt, so a
rerun of an experiment costs nothing and returns the same text, and recorded runs can be re-scored.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "llm"


class LLMError(RuntimeError):
    def __init__(self, message: str, transient: bool = False):
        super().__init__(message)
        self.transient = transient


@dataclass
class Usage:
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float | None = None
    latency_ms: int = 0
    cached: bool = False

    def to_json(self) -> dict:
        return asdict(self)


class TextModel:
    provider = "base"

    def __init__(self, model: str):
        self.model = model

    def _call(self, system: str, prompt: str) -> tuple[str, Usage]:  # pragma: no cover - interface
        raise NotImplementedError

    def complete(self, system: str, prompt: str, *, use_cache: bool = True) -> tuple[str, Usage]:
        key = hashlib.sha256(json.dumps([self.provider, self.model, system, prompt]).encode("utf-8")).hexdigest()
        path = CACHE / key[:2] / f"{key}.json"
        if use_cache and path.exists():
            d = json.loads(path.read_text(encoding="utf-8"))
            u = Usage(**d["usage"])
            u.cached = True
            return d["text"], u
        text, usage = self._call(system, prompt)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"provider": self.provider, "model": self.model, "text": text,
                                    "usage": usage.to_json()}, ensure_ascii=False), encoding="utf-8")
        return text, usage


def extract_json_all(text: str) -> list[dict]:
    """Every top level JSON object in a model reply, in order, tolerating code fences and prose around them.

    Models sometimes answer, notice a mistake, and answer again in the same reply ("Wait, I need to
    cover all rows. Corrected full answer: {...}"), so callers choose among all objects rather than
    trusting the first one.
    """
    s = text
    found: list[dict] = []
    i = 0
    n = len(s)
    while i < n:
        start = s.find("{", i)
        if start == -1:
            break
        depth = 0
        in_str = False
        esc = False
        end = None
        for j in range(start, n):
            ch = s[j]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = j
                    break
        if end is None:
            break
        try:
            obj = json.loads(s[start:end + 1])
            if isinstance(obj, dict):
                found.append(obj)
            i = end + 1
        except json.JSONDecodeError:
            i = start + 1
    return found


def extract_json(text: str, key: str | None = None) -> dict:
    """The most complete JSON object in a reply: with `key`, the one whose list under key is longest (the
    last one on ties); without, the first one."""
    objs = extract_json_all(text)
    if not objs:
        raise ValueError("no JSON object in the reply")
    if key is None:
        return objs[0]
    best = None
    for o in objs:
        v = o.get(key)
        if isinstance(v, list) and (best is None or len(v) >= len(best.get(key, []))):
            best = o
    return best if best is not None else objs[-1]
