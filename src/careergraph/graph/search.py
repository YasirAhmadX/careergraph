"""GraphRAG: find evidence by meaning, by words and by how things are linked.

1. The vector index and the word index each propose evidence and entities.
2. Those entities are the seeds of a walk over the graph around them (Personalized
   PageRank), which brings in related things that the words alone would miss.
3. Evidence is ranked by closeness to the question, by both indexes and by the walk.
"""

from __future__ import annotations

import re
import logging
from collections import defaultdict
from dataclasses import dataclass, field

from careergraph.graph.store import Entity, GraphStore, Proof
from careergraph.providers import Embedder, ProviderError

log = logging.getLogger("careergraph")

# Everything links to these, so they say nothing about what a question is about.
HUBS = {"Person", "Skill area", "Resume"}


@dataclass
class Found:
    proofs: list[Proof] = field(default_factory=list)
    entities: list[Entity] = field(default_factory=list)
    links: list[tuple[str, str, str]] = field(default_factory=list)


def pagerank(links: list[tuple[str, str, str]], seeds: dict[str, float], restart: float = 0.35, rounds: int = 25) -> dict[str, float]:
    """How often a walker who keeps going back to the seeds visits each node."""
    total = sum(seeds.values())
    if not total:
        return {}
    ends: dict[str, set[str]] = defaultdict(set)
    for start, _, end in links:
        ends[start].add(end)
        ends[end].add(start)
    home = {n: w / total for n, w in seeds.items()}
    rank = dict(home)
    for _ in range(rounds):
        moved: dict[str, float] = defaultdict(float)
        for node, weight in rank.items():
            near = ends.get(node)
            for other in near or ():
                moved[other] += weight / len(near)  # type: ignore[arg-type]
            if not near:
                moved[node] += weight
        rank = {n: (1 - restart) * moved.get(n, 0) + restart * home.get(n, 0) for n in moved.keys() | home.keys()}
    return rank


def _fused(*rankings: list[tuple[str, float]]) -> dict[str, float]:
    """Reciprocal rank fusion, scaled so that first place in every list gives 1."""
    score: dict[str, float] = defaultdict(float)
    for ranking in rankings:
        for place, (item, _) in enumerate(ranking):
            score[item] += 11 / (11 + place) / len(rankings)
    return score


_FILLER = set("a an and any are at can could did do does for from give had has have how i in is it me my of on or please show some tell that the there to was were what when where which who with would you your".split())


def _words(text: str) -> list[str]:
    return [w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in re.findall(r"[a-z0-9+#]+", text.lower())]


def covers(question: str, phrases: list[str]) -> float:
    """How much of the question the phrases explain, from 0 to 1. "What did the agent at Northwind check?" is
    about more than Northwind, so a general answer about Northwind does not fit it."""
    asked = _words(question)
    topic = {w for w in asked if w not in _FILLER}
    if not topic:
        return float(any(f" {' '.join(_words(p))} " in f" {' '.join(asked)} " for p in phrases))
    known = [{w for w in _words(p) if w not in _FILLER} for p in phrases]
    return len(set().union(*(k for k in known if k <= topic)) & topic) / len(topic)


class GraphSearch:
    def __init__(self, store: GraphStore, embedder: Embedder) -> None:
        self.store, self.embedder = store, embedder

    def overview(self, *questions: str) -> Proof | None:
        """The owner's own short answer, when the question is a common one, in any of these wordings."""
        fits = [(max(covers(q, phrases) for q in questions), proof) for phrases, proof in self.store.overviews()]
        best, proof = max(fits, key=lambda x: x[0], default=(0.0, None))
        return proof if best >= 0.6 else None

    def vector(self, question: str) -> list[float] | None:
        """The question's meaning, or nothing when the service is busy. Words and links still work then."""
        try:
            return self.embedder.embed_question(question)
        except ProviderError as error:
            log.warning("searching without vectors: %s", error)
            return None

    def search(self, question: str, limit: int = 14) -> Found:
        vector = self.vector(question)
        near_proofs, near_entities = self.store.near(vector, 24) if vector else ([], [])
        word_proofs, word_entities = self.store.words(question, 24)
        direct = _fused(near_proofs, word_proofs) if vector else _fused(word_proofs)

        seeds: dict[str, float] = defaultdict(float)
        for entity, weight in _fused(*([near_entities[:10], word_entities[:10]] if vector else [word_entities[:10]])).items():
            seeds[entity] += weight
        best = sorted(direct, key=lambda e: -direct[e])[:12]
        for proof, entities in self.store.about(best).items():
            for entity in entities:
                seeds[entity] += direct[proof] / len(entities)
        seeds = dict(sorted(seeds.items(), key=lambda s: -s[1])[:16])

        around = self.store.around(list(seeds))
        hubs = {i for i, e in around.entities.items() if e.type in HUBS}
        links = [x for x in around.links if x[0] not in hubs and x[2] not in hubs]
        rank = pagerank(links, {s: w for s, w in seeds.items() if s not in hubs})
        ranked = [n for n in sorted(rank, key=lambda n: -rank[n]) if n in around.entities]

        proofs = self.store.evidence(vector, best, ranked[:14])
        top = max(rank.values(), default=1) or 1
        closest, furthest = max((p.score for p in proofs), default=1), min((p.score for p in proofs), default=0)

        def score(proof: Proof) -> float:
            meaning = (proof.score - furthest) / ((closest - furthest) or 1)
            linked = max((rank.get(n, 0) for n in proof.about), default=0) / top
            approved = 0.12 if proof.kind == "fact" else 0
            return 0.5 * meaning + 0.3 * direct.get(proof.id, 0) + 0.2 * linked + approved

        scores = {p.id: score(p) for p in proofs}
        chosen: list[Proof] = []
        seen: dict[str, int] = defaultdict(int)
        rest = list(proofs)
        while rest and len(chosen) < limit:
            # Each further piece about the same project counts less, so a broad question gets a broad answer.
            pick = max(rest, key=lambda p: scores[p.id] * 0.87 ** seen[p.title])
            rest.remove(pick)
            chosen.append(pick)
            seen[pick.title] += 1
        keep = set(ranked[:10])
        return Found(chosen, [around.entities[n] for n in ranked[:10]], [x for x in links if x[0] in keep and x[2] in keep])
