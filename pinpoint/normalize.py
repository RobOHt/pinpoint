"""Quote normalization and the quote matching ladder used by the deterministic verifier.

The TypeScript twin web/src/verify/normalize.ts implements the same functions with the same behavior,
and tests/fixtures/verify_cases.json holds both to identical output, so change them together.

The ladder, from strictest to loosest (the first level that matches is reported):

  exact       the quote, trimmed, is a substring of the paragraph
  normalized  equal after benign normalization of both texts: Unicode NFKC per character, whitespace
              collapsed, curly quotes and apostrophes to straight, dash variants to "-", soft hyphens and
              zero width characters removed, ligatures expanded, hyphenated line breaks ("detec- tor")
              joined; on the quote only, what a quoter adds at the edges is dropped: a pair of enclosing
              quotation marks, a leading or trailing ellipsis, and punctuation at the cut (a trailing
              comma or period, an unbalanced bracket). Case is kept, except that the quote's first
              letter may differ in case from the source (first_letter_case): a quote that starts mid
              sentence is often capitalized, and one that starts a sentence lowercased. Any other case
              change is left to the fuzzy level.
  artifact    equal after also removing an extraction artifact from the quote: a stray single letter or
              bullet between two sentences or clauses (". n The"), or a literal "\\n"
  brackets    equal after undoing square bracket alterations: bracket characters removed (with the case
              of a single bracketed letter swapped, as in "[t]he"), or bracketed words removed
  ellipsis    the fragments around an inner "..." appear in the paragraph in order
  fuzzy       the word tokens of the quote align with a window of the paragraph, case ignored, with at
              least 90% of the quote's tokens matched

Normalized texts keep, for every character, the offset of the original character it came from, so a
match in normalized text maps back to exact offsets in the paragraph. Offsets are code point indices,
which equal JavaScript string indices because documents carry no astral plane characters.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

# Spelled out rather than taken from str.isspace or a regex \s, which differ from JavaScript's.
WHITESPACE = frozenset(" \t\n\r\f\v\u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
                       "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000")
_WS_CLASS = "[ \\t\\n\\r\\f\\v\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]"
_WS_RUN = re.compile(_WS_CLASS + "+")

SOFT_HYPHEN = "\u00ad"
ZERO_WIDTH = frozenset("\u200b\u200c\u200d\u2060\ufeff")
LIGATURES = {"\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl",
             "\ufb05": "st", "\ufb06": "st"}
QUOTE_MARKS = {"\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'", "\u2032": "'",
               "\u2039": "'", "\u203a": "'",
               "\u201c": '"', "\u201d": '"', "\u201e": '"', "\u201f": '"', "\u2033": '"',
               "\u00ab": '"', "\u00bb": '"'}
DASHES = frozenset("\u2010\u2011\u2012\u2013\u2014\u2015\u2043\u2212\u2e3a\u2e3b\ufe58\ufe63\uff0d")

# Normalization steps in the order they are reported in details.normalizations. first_letter_case is never
# applied by normalize(); the normalized level adds it to the readings that change the first letter's case.
STEPS = ("whitespace", "quotes", "dashes", "soft_hyphens", "zero_width", "ligatures", "unicode_nfkc",
         "hyphenated_line_break", "enclosing_quotes", "edge_ellipsis", "edge_punctuation", "first_letter_case")
BIT = {name: 1 << i for i, name in enumerate(STEPS)}

LEVELS = ("exact", "normalized", "artifact", "brackets", "ellipsis", "fuzzy")
RANK = {name: i for i, name in enumerate(LEVELS)}
MAX_SPANS = 20                                 # occurrences kept per match
MAX_DIFF = 10                                   # differing token groups kept per fuzzy match

# An ellipsis: three or more dots, optionally spaced, optionally in square or round brackets.
_ELLIPSIS = r"(?:\[ ?(?:\. ?){2,}\. ?\]|\( ?(?:\. ?){2,}\. ?\)|(?:\. ?){2,}\.)"
_LEAD_ELLIPSIS = re.compile("^" + _ELLIPSIS + " ?")
_TRAIL_ELLIPSIS = re.compile(" ?" + _ELLIPSIS + "$")
_INNER_ELLIPSIS = re.compile(" ?" + _ELLIPSIS + " ?")

# Extraction artifacts in a quote: a literal backslash escape, and a stray letter or bullet between two
# sentences or clauses (". n The", ", n which"), left by a broken line break or a list bullet.
_LITERAL_ESCAPE = re.compile(r"\\[nrt]")
_STRAY = re.compile("([.!?;:,]) ([A-Za-z\u2022\u2023\u2219\u25aa\u25a0\u25a1\u25cf\u25e6\u00b7]) "
                    "(?=[A-Za-z0-9(\"'\\[])")

_BRACKET_LETTER = re.compile(r"\[([A-Za-z])\]")
_BRACKETED = re.compile(r"\[[^\[\]]*\]")
_SPACE_BEFORE_PUNCT = re.compile(r" ([,.;:!?)])")
_TOKEN = re.compile(r"[^\W_]+")                 # letters and digits; JavaScript: [\p{L}\p{N}]+ with u
_EDGE_NON_TOKEN = re.compile(r"^[\W_]+|[\W_]+$")


def _fold(c: str) -> tuple[str, int]:
    """Normalize one character: the replacement text and the step bit that changed it (0 if none)."""
    if c == SOFT_HYPHEN:
        return "", BIT["soft_hyphens"]
    if c in ZERO_WIDTH:
        return "", BIT["zero_width"]
    if c in WHITESPACE:
        return " ", 0 if c == " " else BIT["whitespace"]
    if c in LIGATURES:
        return LIGATURES[c], BIT["ligatures"]
    if c in QUOTE_MARKS:
        return QUOTE_MARKS[c], BIT["quotes"]
    if c in DASHES:
        return "-", BIT["dashes"]
    if ord(c) < 128:
        return c, 0
    n = unicodedata.normalize("NFKC", c)
    if n == c:
        return c, 0
    out = []
    for ch in n:                              # NFKC can produce spaces, dashes or quotation marks
        if ch in WHITESPACE:
            out.append(" ")
        elif ch in QUOTE_MARKS:
            out.append(QUOTE_MARKS[ch])
        elif ch in DASHES:
            out.append("-")
        elif ch != SOFT_HYPHEN and ch not in ZERO_WIDTH:
            out.append(ch)
    return "".join(out), BIT["unicode_nfkc"]


def strip_ws(text: str) -> str:
    a, b = 0, len(text)
    while a < b and text[a] in WHITESPACE:
        a += 1
    while b > a and text[b - 1] in WHITESPACE:
        b -= 1
    return text[a:b]


def collapse(text: str) -> str:
    """Collapse whitespace runs to one space and trim."""
    return strip_ws(_WS_RUN.sub(" ", text))


@dataclass
class Normalized:
    text: str                 # normalized text
    pos: list[int]            # pos[i]: offset in the original text of normalized character i
    touched: list[int]        # step bits per original offset
    steps: int = 0            # step bits applied anywhere (used for quotes)
    untrimmed: str = ""       # quotes only: the text before the quote edges were trimmed
    untrimmed_steps: int = 0  # quotes only: step bits before the quote edges were trimmed

    def span(self, a: int, b: int) -> tuple[int, int]:
        """Original offsets of the normalized span [a, b)."""
        return self.pos[a], self.pos[b - 1] + 1

    def steps_in(self, start: int, end: int) -> int:
        bits = 0
        for i in range(start, min(end, len(self.touched))):
            bits |= self.touched[i]
        return bits


def _drop_edges(chars: list[str], pos: list[int], a: int, b: int) -> tuple[list[str], list[int]]:
    chars, pos = chars[a:b], pos[a:b]
    while chars and chars[0] == " ":
        chars, pos = chars[1:], pos[1:]
    while chars and chars[-1] == " ":
        chars, pos = chars[:-1], pos[:-1]
    return chars, pos


_SPECIAL = re.compile(r"[^\x20-\x7e]")         # anything but printable ASCII may need folding
_SPACES = re.compile(r" +")
_HYPHEN_BREAK = re.compile(r"(?<=[a-z])- (?=[a-z])")


def _delete(s: str, pos: list[int], spans: list[tuple[int, int]], touched: list[int], bit: int) -> tuple[str, list[int]]:
    """Remove the spans [x, y) from s and pos, marking the removed original offsets with bit."""
    out: list[str] = []
    out_pos: list[int] = []
    last = 0
    for x, y in spans:
        out.append(s[last:x])
        out_pos.extend(pos[last:x])
        for j in range(x, y):
            touched[pos[j]] |= bit
        last = y
    out.append(s[last:])
    out_pos.extend(pos[last:])
    return "".join(out), out_pos


def normalize(text: str, is_quote: bool = False) -> Normalized:
    """Normalize a paragraph or a quote, keeping the map back to original offsets.

    Equivalent to folding every character with _fold, then dropping each space that follows a space or
    starts the text and a trailing space, then joining "x- y" for lower case letters x and y; plain
    ASCII stretches are copied in bulk because nearly all patent text is plain ASCII."""
    touched = [0] * len(text)
    # Leading and trailing whitespace is dropped without being reported as a normalization.
    a, b = 0, len(text)
    while a < b and text[a] in WHITESPACE:
        a += 1
    while b > a and text[b - 1] in WHITESPACE:
        b -= 1
    pieces: list[str] = []
    pos: list[int] = []
    steps = 0
    last = a
    for m in _SPECIAL.finditer(text, a, b):
        i = m.start()
        if i > last:
            pieces.append(text[last:i])
            pos.extend(range(last, i))
        out, bit = _fold(text[i])
        if bit:
            touched[i] |= bit
            steps |= bit
        if out:
            pieces.append(out)
            pos.extend([i] * len(out))
        last = i + 1
    if last < b:
        pieces.append(text[last:b])
        pos.extend(range(last, b))
    s = "".join(pieces)
    # collapse whitespace: a run keeps its first space, except at the start and the end of the text
    if "  " in s or s.startswith(" ") or s.endswith(" "):
        spans = []
        for m in _SPACES.finditer(s):
            if m.start() == 0 or m.end() == len(s):
                spans.append((m.start(), m.end()))
            elif m.end() - m.start() > 1:
                spans.append((m.start() + 1, m.end()))
        if spans:
            s, pos = _delete(s, pos, spans, touched, BIT["whitespace"])
            steps |= BIT["whitespace"]
    # hyphenated line break: "detec- tor" -> "detector"
    if "- " in s:
        spans = [(m.start(), m.end()) for m in _HYPHEN_BREAK.finditer(s)]
        if spans:
            s, pos = _delete(s, pos, spans, touched, BIT["hyphenated_line_break"])
            steps |= BIT["hyphenated_line_break"]
    untrimmed_steps = steps
    untrimmed = s
    if is_quote:
        c3, p3 = _trim_quote_edges(list(s), pos, touched)
        s, pos = "".join(c3), p3
        for t in touched:
            steps |= t
    return Normalized(s, pos, touched, steps, untrimmed, untrimmed_steps)


def _trim_quote_edges(c3: list[str], p3: list[int], touched: list[int]) -> tuple[list[str], list[int]]:
    """Drop what a quoter adds at the edges of a quote: enclosing quotation marks, a leading or trailing
    ellipsis, and punctuation at the cut (a trailing comma, an unbalanced closing bracket)."""
    changed = True
    while changed and len(c3) > 1:
        changed = False
        joined = "".join(c3)
        first, last = c3[0], c3[-1]
        if (len(c3) >= 3 and first == last and first in "\"'"
                and (first == "'" or '"' not in joined[1:-1])):
            touched[p3[0]] |= BIT["enclosing_quotes"]
            touched[p3[-1]] |= BIT["enclosing_quotes"]
            c3, p3 = _drop_edges(c3, p3, 1, len(c3) - 1)
            changed = True
            continue
        m = _LEAD_ELLIPSIS.match(joined)
        if m and m.end() < len(joined):
            for p in p3[:m.end()]:
                touched[p] |= BIT["edge_ellipsis"]
            c3, p3 = _drop_edges(c3, p3, m.end(), len(c3))
            changed = True
            continue
        m = _TRAIL_ELLIPSIS.search(joined)
        if m and m.start() > 0:
            for p in p3[m.start():]:
                touched[p] |= BIT["edge_ellipsis"]
            c3, p3 = _drop_edges(c3, p3, 0, m.start())
            changed = True
            continue
        if last in ",;:.!?" or (last == ")" and joined.count("(") < joined.count(")")):
            touched[p3[-1]] |= BIT["edge_punctuation"]
            c3, p3 = _drop_edges(c3, p3, 0, len(c3) - 1)
            changed = True
            continue
        if first in ",;:.!?" or (first == "(" and joined.count("(") > joined.count(")")):
            touched[p3[0]] |= BIT["edge_punctuation"]
            c3, p3 = _drop_edges(c3, p3, 1, len(c3))
            changed = True
    return c3, p3


def step_names(bits: int) -> list[str]:
    return [name for name in STEPS if bits & BIT[name]]


def tokens(text: str) -> list[tuple[str, int, int]]:
    """Word tokens (runs of letters and digits) with their offsets in text."""
    return [(m.group(), m.start(), m.end()) for m in _TOKEN.finditer(text)]


MAX_READINGS = 64  # artifact level readings tried per quote, besides the one without every candidate


def _context(text: str, a: int, b: int) -> str:
    """text[a:b] with the word before and the word after it, for evidence."""
    left = text.rfind(" ", 0, max(0, a - 1))
    right = text.find(" ", b + 1)
    return text[left + 1: right if right != -1 else len(text)]


def _choose(k: int, size: int) -> int:
    """The number of combinations of size items out of k."""
    r = 1
    for i in range(size):
        r = r * (k - i) // (i + 1)
    return r


def _combinations(k: int, size: int) -> list[tuple[int, ...]]:
    """Index combinations in lexicographic order, as itertools.combinations gives them."""
    out: list[tuple[int, ...]] = []

    def rec(start: int, acc: list[int]) -> None:
        if len(acc) == size:
            out.append(tuple(acc))
            return
        for i in range(start, k):
            rec(i + 1, acc + [i])

    rec(0, [])
    return out


def artifact_variants(text: str) -> list[tuple[str, list[dict], str]]:
    """Readings of a normalized quote with extraction artifacts removed, in the order they are tried.

    A literal escape ("\\n") is always replaced by a space. Stray letters between two sentences or
    clauses are removed one at a time first, then two at a time, and so on while the readings stay
    within MAX_READINGS, and last all of them at once, because the same pattern also matches real one
    letter words (", a sensor, a key"); a reading is only accepted when it is in the paragraph. Each
    reading is (text, artifacts removed, evidence around the first one)."""
    escapes = list(_LITERAL_ESCAPE.finditer(text))
    esc_arts = [{"kind": "literal_escape", "text": m.group()} for m in escapes]
    esc_ev = _context(text, escapes[0].start(), escapes[0].end()) if escapes else ""
    base = collapse(_LITERAL_ESCAPE.sub(" ", text)) if escapes else text
    out: list[tuple[str, list[dict], str]] = []
    if escapes:
        out.append((base, esc_arts, esc_ev))
    strays = list(_STRAY.finditer(base))
    k = len(strays)
    if k == 0:
        return out
    sizes: list[int] = []
    total = 0
    for size in range(1, k):
        count = _choose(k, size)
        if total + count > MAX_READINGS:
            break
        sizes.append(size)
        total += count
    sizes.append(k)
    for size in sizes:
        for combo in _combinations(k, size):
            pieces = []
            last = 0
            for idx in combo:
                m = strays[idx]
                pieces.append(base[last:m.start()])
                pieces.append(m.group(1) + " ")
                last = m.end()
            pieces.append(base[last:])
            arts = esc_arts + [{"kind": "stray_letter", "text": strays[i].group(2)} for i in combo]
            first = strays[combo[0]]
            ev = esc_ev or _context(base, first.start(), first.end())
            out.append(("".join(pieces), arts, ev))
    return out


def artifact_probe(text: str) -> str:
    """The longest stretch of a normalized quote that every artifact level reading keeps intact. A
    paragraph without it cannot contain any reading, so the readings need not be tried there."""
    if _LITERAL_ESCAPE.search(text) is not None:
        text = collapse(_LITERAL_ESCAPE.sub(" ", text))
    segments = []
    last = 0
    for m in _STRAY.finditer(text):
        segments.append(text[last:m.start() + 2])      # the punctuation and its space stay in every reading
        last = m.end()
    segments.append(text[last:])
    best = ""
    for s in segments:
        if len(s) > len(best):
            best = s
    return best


def repair_artifacts(text: str) -> tuple[str, list[dict]]:
    """The normalized quote with every artifact candidate removed, and the artifacts."""
    variants = artifact_variants(text)
    if not variants:
        return text, []
    t, arts, _ev = variants[-1]
    return t, arts


def bracket_variants(text: str) -> list[tuple[str, str]]:
    """Readings of a quote with square bracket alterations undone: (kind, text)."""
    if "[" not in text and "]" not in text:
        return []
    out: list[tuple[str, str]] = []
    out.append(("kept_content", collapse(text.replace("[", "").replace("]", ""))))
    if _BRACKET_LETTER.search(text):
        swapped = _BRACKET_LETTER.sub(lambda m: _swap_case(m.group(1)), text)
        out.append(("swapped_case", collapse(swapped.replace("[", "").replace("]", ""))))
    dropped = _SPACE_BEFORE_PUNCT.sub(r"\1", collapse(_BRACKETED.sub("", text)))
    out.append(("dropped_content", dropped))
    seen: set[str] = set()
    result = []
    for kind, v in out:
        if v and v not in seen:
            seen.add(v)
            result.append((kind, v))
    return result


def _swap_case(c: str) -> str:
    return c.upper() if c == c.lower() else c.lower()


def swap_first_letter(text: str) -> str | None:
    """text with the case of its first character swapped when that character is an ASCII letter, else None.

    Limited to ASCII so that Python and JavaScript case mappings cannot differ."""
    c = text[:1]
    if "a" <= c <= "z" or "A" <= c <= "Z":
        return _swap_case(c) + text[1:]
    return None


def normalized_readings(norm: Normalized) -> list[tuple[str, int]]:
    """The readings of a normalized quote tried at the normalized level, in order, with their step bits.

    The quote with its edges kept comes first (when trimming changed them), then the trimmed quote, then
    the same two with the case of the first letter swapped. So the edges are trimmed only when the quote
    is not in the paragraph with them, and the first letter's case is changed only when the quote is not
    there with the case as written."""
    plain: list[tuple[str, int]] = []
    if norm.untrimmed != norm.text:
        plain.append((norm.untrimmed, norm.untrimmed_steps))
    plain.append((norm.text, norm.steps))
    out = list(plain)
    for text, steps in plain:
        swapped = swap_first_letter(text)
        if swapped is not None:
            out.append((swapped, steps | BIT["first_letter_case"]))
    return out


def has_inner_ellipsis(text: str) -> bool:
    return _INNER_ELLIPSIS.search(text) is not None


def ellipsis_fragments(text: str) -> list[str]:
    """Fragments of a quote around its inner ellipses, trimmed of edge punctuation, empty ones dropped."""
    frags = []
    for f in _INNER_ELLIPSIS.split(text):
        f = _EDGE_NON_TOKEN.sub("", f)
        if f:
            frags.append(f)
    return frags


def count_at_least_ratio(matched: int, total: int) -> bool:
    """matched / total >= 0.9 in integer arithmetic."""
    return total > 0 and 10 * matched >= 9 * total


# --------------------------------------------------------------------------------------------------
# Forms of a quote and a paragraph, computed once and reused across the ladder.

@dataclass
class QuoteForms:
    raw: str                                  # the quote as given
    stripped: str                             # trimmed of whitespace (exact level)
    norm: Normalized                          # normalized (normalized level)
    variants: list[tuple[str, list[dict], str]] = field(default_factory=list)   # artifact level readings
    repaired: str | None = None               # the reading without every artifact candidate, if any
    artifacts: list[dict] = field(default_factory=list)
    probe: str = ""                           # see artifact_probe
    readings: list[tuple[str, int]] = field(default_factory=list)   # normalized level, see normalized_readings
    _cache: dict = field(default_factory=dict)

    @staticmethod
    def of(quote: str) -> "QuoteForms":
        stripped = strip_ws(quote)
        norm = normalize(quote, is_quote=True)
        variants = artifact_variants(norm.text)
        repaired, artifacts = (variants[-1][0], variants[-1][1]) if variants else (None, [])
        probe = artifact_probe(norm.text) if variants else ""
        return QuoteForms(quote, stripped, norm, variants, repaired, artifacts, probe, normalized_readings(norm))

    def bases(self) -> list[tuple[str, list[dict]]]:
        """The normalized text, then the artifact-repaired text when there is one."""
        out = [(self.norm.text, [])]
        if self.repaired is not None:
            out.append((self.repaired, self.artifacts))
        return out

    def _cached(self, kind: str, text: str, make):
        key = (kind, text)
        if key not in self._cache:
            self._cache[key] = make(text)
        return self._cache[key]

    def token_list(self, text: str) -> list[str]:
        return self._cached("tokens", text, lambda t: [x for x, _, _ in tokens(t)])

    def lower_tokens(self, text: str) -> tuple[list[str], dict[str, int]]:
        """Lower-cased tokens of a reading and their counts."""
        def make(t: str):
            low = [x.lower() for x in self.token_list(t)]
            need: dict[str, int] = {}
            for x in low:
                need[x] = need.get(x, 0) + 1
            return low, need
        return self._cached("lower", text, make)

    def brackets(self, text: str) -> list[tuple[str, str]]:
        return self._cached("brackets", text, bracket_variants)

    def fragments(self, text: str) -> list[str]:
        return self._cached("fragments", text, ellipsis_fragments)

    def has_ellipsis(self, text: str) -> bool:
        return self._cached("ellipsis", text, has_inner_ellipsis)


@dataclass
class ParagraphForms:
    n: int
    raw: str
    norm: Normalized
    toks: list[tuple[str, int, int]]          # tokens of norm.text
    lower: list[str]                          # lower-cased token strings
    counts: dict[str, int]

    @staticmethod
    def of(n: int, text: str) -> "ParagraphForms":
        norm = normalize(text)
        toks = tokens(norm.text)
        lower = [t.lower() for t, _, _ in toks]
        counts: dict[str, int] = {}
        for t in lower:
            counts[t] = counts.get(t, 0) + 1
        return ParagraphForms(n, text, norm, toks, lower, counts)


@dataclass
class Match:
    level: str
    span: tuple[int, int]                     # original offsets of the first occurrence
    spans: list[tuple[int, int]]              # all occurrences found (capped)
    normalizations: list[str]
    artifacts: list[dict] = field(default_factory=list)
    brackets: str | None = None
    fragments: list[tuple[int, int]] | None = None
    fuzzy: dict | None = None
    matched_text: str = ""                    # the normalized quote text that matched
    evidence: str = ""                        # artifact level: the artifact with a word on each side

    def details(self) -> dict:
        d: dict = {"match": self.level, "span": [self.span[0], self.span[1]],
                   "normalizations": list(self.normalizations)}
        if self.artifacts:
            d["artifacts"] = [dict(a) for a in self.artifacts]
        if self.brackets:
            d["brackets"] = self.brackets
        if self.fragments is not None:
            d["fragments"] = [[a, b] for a, b in self.fragments]
        if self.fuzzy is not None:
            d.update(self.fuzzy)
        return d


def _all_positions(hay: str, needle: str) -> list[int]:
    out = []
    i = hay.find(needle)
    while i != -1 and len(out) < MAX_SPANS:
        out.append(i)
        i = hay.find(needle, i + 1)
    return out


def _norm_match(level: str, needle: str, pf: ParagraphForms, qf: QuoteForms,
                artifacts: list[dict] | None = None, brackets: str | None = None,
                quote_steps: int | None = None) -> Match | None:
    if not needle:
        return None
    starts = _all_positions(pf.norm.text, needle)
    if not starts:
        return None
    spans = [pf.norm.span(s, s + len(needle)) for s in starts]
    bits = (qf.norm.steps if quote_steps is None else quote_steps) | pf.norm.steps_in(*spans[0])
    return Match(level, spans[0], spans, step_names(bits), artifacts or [], brackets, matched_text=needle)


def _ellipsis_match(frags: list[str], pf: ParagraphForms) -> tuple[list[tuple[int, int]], int] | None:
    """Greedy in-order search of the fragments; returns the normalized spans of the first embedding and
    the number of distinct start positions of the first fragment from which all fragments follow."""
    text = pf.norm.text

    def embed(first: int) -> list[tuple[int, int]] | None:
        spans = [(first, first + len(frags[0]))]
        at = first + len(frags[0])
        for f in frags[1:]:
            j = text.find(f, at)
            if j == -1:
                return None
            spans.append((j, j + len(f)))
            at = j + len(f)
        return spans

    first_spans = None
    count = 0
    starts = []
    i = text.find(frags[0])
    while i != -1:
        e = embed(i)
        if e is None:
            break                     # a later start cannot succeed where an earlier one failed
        if first_spans is None:
            first_spans = e
        count += 1
        starts.append(e)
        if count >= MAX_SPANS:
            break
        i = text.find(frags[0], i + 1)
    if first_spans is None:
        return None
    return starts, count


def _align(q: list[str], p: list[str]) -> tuple[int, int, list[tuple[str, int, int]]]:
    """Semi-global token alignment: the quote aligned in full against the cheapest window of the
    paragraph (unit cost for a substitution, a quote token left out, or a paragraph token skipped).
    Returns (window start, window end, ops); an op is (kind, quote index, paragraph index) with kind
    eq, sub, del (quote token absent from the window) or ins (window token absent from the quote).
    Tokens are compared as given; ties prefer the earliest window and, backwards, diagonal moves."""
    n, m = len(q), len(p)
    rows = [[0] * (m + 1)]
    for i in range(1, n + 1):
        prev = rows[i - 1]
        cur = [i] + [0] * m
        qi = q[i - 1]
        for j in range(1, m + 1):
            best = prev[j - 1] + (0 if qi == p[j - 1] else 1)
            up = prev[j] + 1
            if up < best:
                best = up
            left = cur[j - 1] + 1
            if left < best:
                best = left
            cur[j] = best
        rows.append(cur)
    last = rows[n]
    end = 0
    for j in range(1, m + 1):
        if last[j] < last[end]:
            end = j
    ops: list[tuple[str, int, int]] = []
    i, j = n, end
    while i > 0:
        if j > 0 and rows[i][j] == rows[i - 1][j - 1] + (0 if q[i - 1] == p[j - 1] else 1):
            ops.append(("eq" if q[i - 1] == p[j - 1] else "sub", i - 1, j - 1))
            i -= 1
            j -= 1
        elif rows[i][j] == rows[i - 1][j] + 1:
            ops.append(("del", i - 1, -1))
            i -= 1
        else:
            ops.append(("ins", -1, j - 1))
            j -= 1
    ops.reverse()
    return j, end, ops


def _fuzzy_once(q_tokens: list[str], q_lower: list[str], need: dict[str, int], lower: list[str],
                counts: dict[str, int] | None = None) -> dict | None:
    n = len(q_tokens)
    if n == 0:
        return None
    # cheap bound: the multiset overlap caps the number of matched tokens
    if counts is None:
        counts = {}
        for t in lower:
            counts[t] = counts.get(t, 0) + 1
    overlap = sum(min(c, counts.get(t, 0)) for t, c in need.items())
    if not count_at_least_ratio(overlap, n):
        return None
    start, end, ops = _align(q_lower, lower)
    matched = sum(1 for op in ops if op[0] == "eq")
    if not count_at_least_ratio(matched, n) or end <= start:
        return None
    return {"start": start, "end": end, "ops": ops, "matched": matched}


def _diff_groups(ops, q_tokens: list[str], pf: ParagraphForms) -> list[dict]:
    """Consecutive differing tokens grouped as {"quote": ..., "source": ...}; a case change counts."""
    groups: list[dict] = []
    cur_q: list[str] = []
    cur_s: list[str] = []
    for kind, qi, pj in ops:
        same = kind == "eq" and q_tokens[qi] == pf.toks[pj][0]
        if same:
            if cur_q or cur_s:
                groups.append({"quote": " ".join(cur_q), "source": " ".join(cur_s)})
                cur_q, cur_s = [], []
            continue
        if qi >= 0:
            cur_q.append(q_tokens[qi])
        if pj >= 0:
            cur_s.append(pf.toks[pj][0])
    if cur_q or cur_s:
        groups.append({"quote": " ".join(cur_q), "source": " ".join(cur_s)})
    return groups


def _fuzzy_match(qf: QuoteForms, pf: ParagraphForms) -> Match | None:
    best = None
    for base, artifacts in qf.bases():
        q_tokens = qf.token_list(base)
        q_lower, need = qf.lower_tokens(base)
        r = _fuzzy_once(q_tokens, q_lower, need, pf.lower, pf.counts)
        # keep the reading with the higher ratio (compared in integers); a tie keeps the earlier one
        if r is not None and (best is None or r["matched"] * len(best[3]) > best[0]["matched"] * len(q_tokens)):
            best = (r, base, artifacts, q_tokens, q_lower, need)
    if best is None:
        return None
    r, base, artifacts, q_tokens, q_lower, need = best
    toks = pf.toks
    a = toks[r["start"]][1]
    b = toks[r["end"] - 1][2]
    span = pf.norm.span(a, b)
    spans = [span]
    # further occurrences: mask the windows found so far and align again
    masked = list(pf.lower)
    s0, e0 = r["start"], r["end"]
    while len(spans) < MAX_SPANS:
        for j in range(s0, e0):
            masked[j] = "\u0000"
        again = _fuzzy_once(q_tokens, q_lower, need, masked)
        if again is None:
            break
        s0, e0 = again["start"], again["end"]
        spans.append(pf.norm.span(toks[s0][1], toks[e0 - 1][2]))
    n = len(q_tokens)
    diff = _diff_groups(r["ops"], q_tokens, pf)
    fuzzy = {"ratio": r["matched"] / n, "matched": r["matched"], "tokens": n,
             "diff": diff[:MAX_DIFF], "differences": len(diff)}
    bits = qf.norm.steps | pf.norm.steps_in(*span)
    return Match("fuzzy", span, spans, step_names(bits), list(artifacts), None, fuzzy=fuzzy,
                 matched_text=base)


def match_level(qf: QuoteForms, pf: ParagraphForms, level: str) -> Match | None:
    """Try one level of the ladder."""
    if level == "exact":
        if not qf.stripped:
            return None
        starts = _all_positions(pf.raw, qf.stripped)
        if not starts:
            return None
        spans = [(s, s + len(qf.stripped)) for s in starts]
        return Match("exact", spans[0], spans, [], matched_text=qf.stripped)
    if level == "normalized":
        # edges kept before trimmed, and the first letter's case as written before swapped
        for text, steps in qf.readings:
            m = _norm_match("normalized", text, pf, qf, quote_steps=steps)
            if m is not None:
                return m
        return None
    if level == "artifact":
        if not qf.variants or qf.probe not in pf.norm.text:
            return None
        for text, artifacts, evidence in qf.variants:
            m = _norm_match("artifact", text, pf, qf, artifacts)
            if m is not None:
                m.evidence = evidence
                return m
        return None
    if level == "brackets":
        for base, artifacts in qf.bases():
            for kind, variant in qf.brackets(base):
                m = _norm_match("brackets", variant, pf, qf, artifacts, kind)
                if m is not None:
                    return m
        return None
    if level == "ellipsis":
        for base, artifacts in qf.bases():
            if not qf.has_ellipsis(base):
                continue
            for kind, variant in [(None, base)] + qf.brackets(base):
                frags = qf.fragments(variant)
                if not frags:
                    continue
                found = _ellipsis_match(frags, pf)
                if found is None:
                    continue
                embeddings, _count = found
                spans = [pf.norm.span(e[0][0], e[-1][1]) for e in embeddings]
                fragments = [pf.norm.span(a, b) for a, b in embeddings[0]]
                bits = qf.norm.steps | pf.norm.steps_in(*spans[0])
                return Match("ellipsis", spans[0], spans, step_names(bits), list(artifacts), kind,
                             fragments=fragments, matched_text=variant)
        return None
    if level == "fuzzy":
        return _fuzzy_match(qf, pf)
    raise ValueError(level)


def ladder(qf: QuoteForms, pf: ParagraphForms, worst: str = "fuzzy") -> Match | None:
    """The first level of the ladder, up to and including worst, at which the quote is in the paragraph."""
    for level in LEVELS[: RANK[worst] + 1]:
        m = match_level(qf, pf, level)
        if m is not None:
            return m
    return None


def search(qf: QuoteForms, paragraphs: list[ParagraphForms], skip: int | None = None) -> tuple[str | None, list[int]]:
    """Best level at which the quote occurs anywhere in the document, and the paragraphs at that level.
    Levels are tried across all paragraphs before moving to a looser one."""
    for level in LEVELS:
        found = [pf.n for pf in paragraphs if pf.n != skip and match_level(qf, pf, level) is not None]
        if found:
            return level, found
    return None, []


def covers(text: str, start: int, end: int) -> bool:
    """True when text outside [start, end) has no word token."""
    return _TOKEN.search(text[:start]) is None and _TOKEN.search(text[end:]) is None
