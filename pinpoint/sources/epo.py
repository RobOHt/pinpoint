"""Numbered paragraphs of a European publication from the EPO's European Publication Server.

The server (https://data.epo.org/publication-server) is public, needs no registration, and allows
5 GB per IP address per week. Its XML carries every description paragraph as <p num="0030">.
"""
from __future__ import annotations

import gzip
import json
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

from lxml import etree

from .google_patents import USER_AGENT, Paragraph, Publication

BASE = "https://data.epo.org/publication-server/rest/v1.2/patents"
_last = 0.0


def eps_id(pub: str) -> str | None:
    """'EP1289325A1' -> 'EP1289325NWA1' (the server's document id)."""
    m = re.fullmatch(r"EP(\d{6,7})([AB]\d)", pub.upper())
    if not m:
        return None
    return f"EP{m.group(1)}NW{m.group(2)}"


def _text(el) -> str:
    s = "".join(el.itertext())
    s = re.sub(r"\s+", " ", s).strip()
    return s


def parse_xml(xml: bytes, pub: str) -> Publication:
    parser = etree.XMLParser(resolve_entities=False, no_network=True, recover=True, load_dtd=False)
    root = etree.fromstring(xml, parser)
    title = ""
    for block in root.iter("B540"):
        lang = None
        for child in block:
            if child.tag == "B541":
                lang = (child.text or "").strip().lower()
            elif child.tag == "B542":
                if lang == "en" or not title:
                    title = _text(child)
                if lang == "en":
                    break
    paragraphs: list[Paragraph] = []
    seen: set[int] = set()
    for desc in root.iter("description"):
        for p in desc.iter("p"):
            num = p.get("num") or ""
            if not re.fullmatch(r"\d{1,5}", num):
                continue
            n = int(num)
            text = _text(p)
            if n in seen or not text:
                continue
            seen.add(n)
            paragraphs.append(Paragraph(n, text))
        break
    claims: list[str] = []
    for cl in root.iter("claims"):
        if (cl.get("lang") or "en").lower() != "en":
            continue
        for c in cl.iter("claim"):
            claims.append(_text(c))
        break
    return Publication(pub=pub, title=title, paragraphs=paragraphs, claims=claims,
                       source_url=f"{BASE}/{eps_id(pub)}/document.xml")


def load_publication(pub: str, cache_dir: Path, min_interval: float = 0.6) -> Publication | None:
    global _last
    cache_dir.mkdir(parents=True, exist_ok=True)
    parsed = cache_dir / f"{pub}.json"
    if parsed.exists():
        return Publication.from_json(json.loads(parsed.read_text(encoding="utf-8")))
    doc_id = eps_id(pub)
    if not doc_id:
        return None
    raw_path = cache_dir / f"{pub}.xml.gz"
    if raw_path.exists():
        xml = gzip.decompress(raw_path.read_bytes())
    else:
        for attempt in range(4):
            wait = min_interval - (time.monotonic() - _last)
            if wait > 0:
                time.sleep(wait)
            _last = time.monotonic()
            req = urllib.request.Request(f"{BASE}/{doc_id}/document.xml", headers={"User-Agent": USER_AGENT})
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    xml = resp.read()
                break
            except urllib.error.HTTPError as exc:
                if exc.code == 404:
                    (cache_dir / f"{pub}.missing").write_text("404")
                    return None
                if attempt == 3:
                    raise
                time.sleep(5 * (attempt + 1))
        raw_path.write_bytes(gzip.compress(xml))
    publication = parse_xml(xml, pub)
    if not publication.paragraphs:
        return None
    parsed.write_text(json.dumps(publication.to_json(), ensure_ascii=False), encoding="utf-8")
    return publication
