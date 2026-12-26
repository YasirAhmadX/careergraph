"""The three agents in order: guard, graph agent, presenter. Each step is reported as it happens.

The first search starts together with the guard to save time. Its result is thrown away
unless the guard lets the question through.
"""

from __future__ import annotations

import hashlib
import inspect
import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from careergraph.agents import checks, guard, presenter, researcher
from careergraph.agents.guard import REPLIES, tidy
from careergraph.graph.search import GraphSearch
from careergraph.graph.store import GraphStore, Proof
from careergraph.providers import LLM, Embedder, ProviderError, Usage

# Changing any agent must not serve answers made by the old one.
RULES_VERSION = hashlib.sha256("".join(inspect.getsource(m) for m in (guard, researcher, presenter, checks)).encode()).hexdigest()[:8]


@dataclass
class Outcome:
    """The finished answer in the shape the site shows, and what happened on the way."""

    answer: dict[str, Any]
    usage: list[tuple[str, Usage]] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)


def _plain(kind: str, text: str, **more: Any) -> dict[str, Any]:
    return {"kind": kind, "text": [{"text": text, "facts": [], "plain": True}], "projects": [], "jobs": [], "next": [], **more}


def _source(proof: Proof) -> dict[str, str]:
    return {k: getattr(proof, k) for k in ("kind", "title", "text", "url", "place", "author")}


class Pipeline:
    def __init__(self, store: GraphStore, embedder: Embedder, guard_llm: LLM, graph_llm: LLM, writer_llm: LLM) -> None:
        self.store, self.embedder = store, embedder
        self.guard_llm, self.graph_llm, self.writer_llm = guard_llm, graph_llm, writer_llm
        self.search = GraphSearch(store, embedder)
        self._pool = ThreadPoolExecutor(8)

    def ask(self, question: str, earlier: str = "") -> Iterator[dict[str, Any] | Outcome]:
        """Yields {"agent": ..., "note": ...} for each step, then the outcome."""
        meta = self.store.meta()
        name: str = meta["name"]
        question, earlier = tidy(question), tidy(earlier)
        usage: list[tuple[str, Usage]] = []

        yield {"agent": "guard", "note": "Checking the question"}
        if guard.screen(question) is None and not earlier:
            early = self._pool.submit(self.search.search, question, 18)
        else:
            early = None
        ruling = guard.guard(self.guard_llm, name, meta["known"], question, earlier)
        if ruling.usage:
            usage.append(("guard", ruling.usage))
        if not ruling.allowed:
            extra = {"contact": True} if ruling.verdict == "private" else {}
            yield Outcome(_plain("guarded", REPLIES[ruling.verdict], verdict=ruling.verdict, **extra), usage)
            return

        yield {"agent": "graph", "note": "Searching CareerGraph"}
        found = early.result() if early and ruling.language.lower() == "english" else self.search.search(ruling.question, 18)
        yield {"agent": "graph", "note": f"Read {len(found.proofs)} pieces of evidence", "nodes": [e.id for e in found.entities]}
        person = researcher.person_proof(name, meta["about"], meta["links"])
        agent = researcher.Researcher(self.graph_llm, self.store, self.search, name, person, meta["teams"])
        draft = researcher.Draft()
        for step in agent.run(ruling.question, found, self.search.overview(ruling.question, *([] if earlier else [question]))):
            if isinstance(step, researcher.Draft):
                draft = step
            else:
                yield {"agent": "graph", "note": step}
        usage += [("graph", u) for u in draft.usage]
        if not draft.claims:
            yield Outcome(self._nothing(draft), usage, draft.dropped)
            return

        yield {"agent": "writer", "note": "Checking the claims, removing personal details and writing the reply"}
        try:
            reply = presenter.present(self.writer_llm, name, ruling.question, ruling.language, draft, meta["known"], meta["teams"])
        except ProviderError:
            reply = presenter.as_written(draft.claims, meta["teams"])
        if reply.usage:
            usage.append(("writer", reply.usage))
        if not reply.lines:
            yield Outcome(self._nothing(draft), usage, draft.dropped + reply.fixed)
            return
        yield Outcome(self._answer(draft, reply), usage, draft.dropped + reply.fixed)

    @staticmethod
    def _nothing(draft: researcher.Draft) -> dict[str, Any]:
        text = "I don't have a checked answer to that. You can ask me directly."
        if draft.not_covered:
            text = f"I don't have anything here about “{draft.not_covered}”. You can ask me directly."
        return _plain("none", text, contact=True, steps=draft.steps)

    def _answer(self, draft: researcher.Draft, reply: presenter.Reply) -> dict[str, Any]:
        lines = [{"text": x["text"], "facts": [p.id for p in x["proofs"]]} | ({"bullet": True} if x["kind"] == "bullet" else {}) for x in reply.lines]
        proofs = {p.id: p for x in reply.lines for p in x["proofs"]}
        if draft.not_covered:
            lines.append({"text": f"I don't have anything here about “{draft.not_covered}”.", "facts": [], "plain": True})
        entries = list(dict.fromkeys(p.entry for p in proofs.values() if p.entry))
        # An overview brings its own cards, such as the main projects or the list of skills.
        cards = next((json.loads(p.cards) for p in proofs.values() if p.cards), {})
        entries = [*cards.pop("projects", []), *cards.pop("jobs", [])] or entries
        projects = {e.entry for e in draft.nodes if e.type == "Project"}
        return {
            "kind": "live",
            "text": lines,
            "sources": {i: _source(p) for i, p in proofs.items()},
            "projects": [e for e in entries if e.startswith("PRJ-") or e in projects][:6],
            "jobs": [e for e in entries if e.startswith("EXP-")][:4],
            "next": reply.next,
            "nodes": [e.id for e in draft.nodes][:24],
            "steps": draft.steps,
            **cards,
            **({} if cards else {s: True for s in reply.show}),
        }
