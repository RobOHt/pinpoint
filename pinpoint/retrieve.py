"""Find the paragraphs of a cited document that are most likely to disclose a claim element.

Four retrievers, each returning paragraph numbers ranked best first:
- BM25 over the document's own paragraphs (IDF from that document, stemmed terms, stopwords removed);
- dense similarity from a sentence embedding model (bge-base-en-v1.5 by default);
- a hybrid that fuses the two rankings with reciprocal rank fusion (k = 60);
- the hybrid's top candidates reranked by a cross encoder (bge-reranker-base by default).
Patent paragraphs are long and claim language is abstract, so lexical and semantic signals fail in
different places, which is why fusion is the default.
"""
from __future__ import annotations

import math
from collections import Counter
from dataclasses import dataclass

from .text import content_terms

RRF_K = 60


@dataclass
class Ranked:
    paragraphs: list[int]           # paragraph numbers, best first
    scores: list[float]


class BM25:
    def __init__(self, paragraphs: list[tuple[int, str]], k1: float = 1.2, b: float = 0.75):
        self.nums = [n for n, _ in paragraphs]
        self.docs = [content_terms(t) for _, t in paragraphs]
        self.k1, self.b = k1, b
        self.avgdl = sum(len(d) for d in self.docs) / max(1, len(self.docs))
        df: Counter = Counter()
        for d in self.docs:
            df.update(set(d))
        n = len(self.docs)
        self.idf = {t: math.log(1 + (n - f + 0.5) / (f + 0.5)) for t, f in df.items()}
        self.tf = [Counter(d) for d in self.docs]

    def search(self, query: str, k: int | None = None) -> Ranked:
        q = content_terms(query)
        scores = []
        for i, tf in enumerate(self.tf):
            dl = len(self.docs[i])
            s = 0.0
            for t in q:
                f = tf.get(t)
                if not f:
                    continue
                s += self.idf.get(t, 0.0) * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * dl / max(1e-9, self.avgdl)))
            scores.append(s)
        order = sorted(range(len(scores)), key=lambda i: (-scores[i], i))
        if k:
            order = order[:k]
        return Ranked([self.nums[i] for i in order], [scores[i] for i in order])


class SentenceBM25:
    """BM25 over sentences, with a paragraph scored by its best sentence.

    Long paragraphs dilute term statistics; a claim element is usually disclosed by one or two
    sentences, so the best sentence is a sharper signal than the whole paragraph.
    """

    def __init__(self, paragraphs: list[tuple[int, str]]):
        from .text import sentences

        units: list[tuple[int, str]] = []
        for n, t in paragraphs:
            for a, b in sentences(t):
                units.append((n, t[a:b]))
            if not t.strip():
                continue
        self.owner = [n for n, _ in units]
        self.bm = BM25([(i, s) for i, (_, s) in enumerate(units)])
        self.nums = [n for n, _ in paragraphs]

    def search(self, query: str, k: int | None = None) -> Ranked:
        r = self.bm.search(query)
        best: dict[int, float] = {}
        for idx, s in zip(r.paragraphs, r.scores):
            n = self.owner[idx]
            if n not in best:
                best[n] = s
        for n in self.nums:
            best.setdefault(n, 0.0)
        order = sorted(best, key=lambda n: (-best[n], self.nums.index(n)))
        if k:
            order = order[:k]
        return Ranked(order, [best[n] for n in order])


def rrf(*rankings: Ranked, k: int = RRF_K, top: int | None = None) -> Ranked:
    score: dict[int, float] = {}
    for r in rankings:
        for rank, n in enumerate(r.paragraphs):
            score[n] = score.get(n, 0.0) + 1.0 / (k + rank + 1)
    order = sorted(score, key=lambda n: (-score[n], n))
    if top:
        order = order[:top]
    return Ranked(order, [score[n] for n in order])


class DenseEncoder:
    """Sentence embedding model on the GPU when available. Paragraph vectors are cached per document."""

    def __init__(self, model_name: str = "BAAI/bge-base-en-v1.5", device: str | None = None,
                 query_prefix: str = "Represent this sentence for searching relevant passages: ",
                 max_seq_length: int = 384):
        from sentence_transformers import SentenceTransformer
        import torch

        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        # fp32 on purpose: on the Turing GPU used here, fp16 attention was four times slower.
        self.model = SentenceTransformer(model_name, device=self.device)
        self.model.max_seq_length = max_seq_length
        self.name = model_name
        self.query_prefix = query_prefix if "bge" in model_name.lower() else ""

    def encode_passages(self, texts: list[str], batch_size: int = 32):
        return self.model.encode(texts, batch_size=batch_size, normalize_embeddings=True,
                                 convert_to_numpy=True, show_progress_bar=False)

    def encode_queries(self, texts: list[str], batch_size: int = 64):
        return self.model.encode([self.query_prefix + t for t in texts], batch_size=batch_size,
                                 normalize_embeddings=True, convert_to_numpy=True, show_progress_bar=False)


def dense_rank(query_vec, para_vecs, nums: list[int], k: int | None = None) -> Ranked:
    sims = para_vecs @ query_vec
    order = sorted(range(len(nums)), key=lambda i: (-float(sims[i]), i))
    if k:
        order = order[:k]
    return Ranked([nums[i] for i in order], [float(sims[i]) for i in order])


class Reranker:
    def __init__(self, model_name: str = "BAAI/bge-reranker-base", device: str | None = None):
        from sentence_transformers import CrossEncoder
        import torch

        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.model = CrossEncoder(model_name, device=self.device, max_length=384)
        self.name = model_name

    def rerank(self, query: str, candidates: Ranked, texts: dict[int, str], top: int | None = None,
               batch_size: int = 32) -> Ranked:
        pairs = [(query, texts[n]) for n in candidates.paragraphs]
        if not pairs:
            return candidates
        scores = self.model.predict(pairs, batch_size=batch_size, show_progress_bar=False)
        order = sorted(range(len(pairs)), key=lambda i: (-float(scores[i]), i))
        if top:
            order = order[:top]
        return Ranked([candidates.paragraphs[i] for i in order], [float(scores[i]) for i in order])
