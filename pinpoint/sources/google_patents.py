"""Numbered paragraphs and claims of a patent publication, from its public Google Patents page.

Google Patents marks every description paragraph of a publication with its printed number
(``<div class="description-line" num="0030">``), which is the number an examiner or a litigator
cites as "paragraph [0030]". Only ``/patent/`` pages are fetched, which robots.txt allows, at about
one request per second, and every page is cached on disk so a run never fetches the same page twice.
"""
from __future__ import annotations

import gzip
import json
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

from bs4 import BeautifulSoup

USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
_last_request = 0.0


@dataclass
class Paragraph:
    n: int            # printed paragraph number, 30 for "[0030]"
    text: str


@dataclass
class Publication:
    pub: str                      # "US20080025717A1"
    title: str
    paragraphs: list[Paragraph] = field(default_factory=list)
    claims: list[str] = field(default_factory=list)
    source_url: str = ""

    def to_json(self) -> dict:
        return {"pub": self.pub, "title": self.title, "source_url": self.source_url,
                "paragraphs": [{"n": p.n, "text": p.text} for p in self.paragraphs],
                "claims": self.claims}

    @staticmethod
    def from_json(d: dict) -> "Publication":
        return Publication(pub=d["pub"], title=d.get("title", ""), source_url=d.get("source_url", ""),
                           paragraphs=[Paragraph(int(p["n"]), p["text"]) for p in d["paragraphs"]],
                           claims=list(d.get("claims", [])))


def page_url(pub: str) -> str:
    return f"https://patents.google.com/patent/{pub}/en"


def _clean(text: str) -> str:
    # Google inserts a space before punctuation that followed an inline tag ("FIG. 1 , a").
    text = re.sub(r"\s+", " ", text).strip()
    return re.sub(r" ([,.;:)])", r"\1", text)


def parse_html(html: str, pub: str) -> Publication:
    soup = BeautifulSoup(html, "lxml")
    title_el = soup.find(attrs={"itemprop": "title"})
    title = _clean(title_el.get_text(" ", strip=True)) if title_el else ""
    paragraphs: list[Paragraph] = []
    desc = soup.select_one("section[itemprop=description]")
    if desc is not None:
        seen: set[int] = set()
        for el in desc.find_all(attrs={"num": True}):
            if el.name == "para-num":
                continue
            num = el.get("num", "")
            if not re.fullmatch(r"\d{1,5}", num):
                continue
            n = int(num)
            if n in seen:          # nested elements repeat the number of their parent paragraph
                continue
            text = _clean(el.get_text(" ", strip=True))
            if not text:
                continue
            seen.add(n)
            paragraphs.append(Paragraph(n, text))
    claims: list[str] = []
    for c in soup.select("section[itemprop=claims] div.claim"):
        if c.get("num"):
            claims.append(_clean(c.get_text(" ", strip=True)))
    return Publication(pub=pub, title=title, paragraphs=paragraphs, claims=claims, source_url=page_url(pub))


def fetch_html(pub: str, cache_dir: Path, min_interval: float = 1.1, attempts: int = 4) -> str | None:
    """Return the page HTML from the cache or the web; None when Google has no page for it."""
    global _last_request
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / f"{pub}.html.gz"
    missing = cache_dir / f"{pub}.missing"
    if path.exists():
        return gzip.decompress(path.read_bytes()).decode("utf-8")
    if missing.exists():
        return None
    for attempt in range(attempts):
        wait = min_interval - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()
        req = urllib.request.Request(page_url(pub), headers={"User-Agent": USER_AGENT, "Accept-Language": "en"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                html = resp.read().decode("utf-8", errors="replace")
            path.write_bytes(gzip.compress(html.encode("utf-8")))
            return html
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                missing.write_text("404")
                return None
            if exc.code in (429, 500, 502, 503) and attempt + 1 < attempts:
                time.sleep(10 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError):
            if attempt + 1 < attempts:
                time.sleep(5 * (attempt + 1))
                continue
            raise
    return None


def normalise_pub(raw: str) -> str:
    """'US 2008/025717 A1' or 'US20080025717A1' -> 'US20080025717A1' (Google's form).

    Search reports often drop a leading zero from the US publication serial ("2008/025717");
    US pre-grant publications have a seven digit serial, so it is padded back.
    """
    s = re.sub(r"[\s/,.-]", "", raw.upper())
    m = re.fullmatch(r"US(\d{4})(\d{1,7})(A1|A2|A9|B1|B2)", s)
    if m:
        return f"US{m.group(1)}{int(m.group(2)):07d}{m.group(3)}"
    return s


def load_publication(pub: str, cache_dir: Path) -> Publication | None:
    parsed = cache_dir / f"{pub}.json"
    if parsed.exists():
        return Publication.from_json(json.loads(parsed.read_text(encoding="utf-8")))
    html = fetch_html(pub, cache_dir)
    if html is None:
        return None
    publication = parse_html(html, pub)
    parsed.write_text(json.dumps(publication.to_json(), ensure_ascii=False), encoding="utf-8")
    return publication
