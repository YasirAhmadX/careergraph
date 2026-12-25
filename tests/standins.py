"""Stand-ins for Gemini, so tests need no key and no network."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from careergraph.providers import DIMENSIONS, ProviderError, Turn, Usage

SAMPLE = Path(__file__).parents[1] / "sample_data"
USAGE = Usage("fake", 10, 5, 1)


def sample_graph() -> dict[str, Any]:
    return json.loads((SAMPLE / "site" / "graph.json").read_text(encoding="utf-8"))


class FakeEmbedder:
    model = "fake-embedding"
    fail = False

    def _vector(self, text: str) -> list[float]:
        """Texts that share words point the same way."""
        vector = [0.001] * DIMENSIONS
        for word in text.lower().replace(".", "").split():
            vector[sum(word.encode()) % DIMENSIONS] += 1.0
        return vector

    def embed_texts(self, items: list[tuple[str, str]]) -> list[list[float]]:
        return [self._vector(f"{title} {text}") for title, text in items]

    def embed_question(self, question: str) -> list[float]:
        if self.fail:
            raise ProviderError("fake: HTTP 429")
        return self._vector(question)


class FakeLLM:
    """Gives the next prepared reply. A reply that is an exception is raised."""

    def __init__(self, *replies: Any) -> None:
        self.replies = list(replies)
        self.seen: list[str] = []

    def _next(self, seen: str) -> Any:
        self.seen.append(seen)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    def generate(self, system: str, prompt: Any, schema: dict[str, Any]) -> tuple[Any, Usage]:
        return self._next(str(prompt)), USAGE

    def act(self, system: str, contents: list[dict[str, Any]], tools: list[dict[str, Any]], model: str = "") -> Turn:
        reply = self._next(json.dumps(contents, ensure_ascii=False))
        # A prepared reply can look at the evidence to find a label.
        calls = reply(self.seen[-1]) if callable(reply) else reply
        return Turn({"role": "model", "parts": [{"functionCall": c} for c in calls]}, calls, USAGE)
