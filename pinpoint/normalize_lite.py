"""Minimal text containment used by the judge to ground its own quotes (the full ladder lives in verify.py)."""
from __future__ import annotations

import re
import unicodedata

_DASHES = dict.fromkeys(map(ord, "‐‑‒–—―−"), "-")
_QUOTES = {ord("‘"): "'", ord("’"): "'", ord("“"): '"', ord("”"): '"'}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).replace("­", "")
    s = s.translate(_DASHES).translate(_QUOTES)
    return re.sub(r"\s+", " ", s).strip()


def contains(text: str, quote: str) -> bool:
    if not quote:
        return False
    if quote in text:
        return True
    return norm(quote).lower() in norm(text).lower()
