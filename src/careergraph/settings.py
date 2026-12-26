"""Settings from environment variables. Keys are read here and nowhere else."""

from __future__ import annotations

import os
from dataclasses import dataclass, field, fields
from typing import Any

from careergraph.graph.store import GraphStore
from careergraph.providers import LLM, Fallback, Gemini, Groq


@dataclass(frozen=True)
class Settings:
    gemini_key: str = field(repr=False)
    neo4j_uri: str = ""
    neo4j_user: str = "neo4j"
    neo4j_password: str = field(default="", repr=False)
    # Each agent has its own first choice, so the free limits of several models add up.
    guard_models: tuple[str, ...] = ("gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite")
    graph_models: tuple[str, ...] = ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite")
    writer_models: tuple[str, ...] = ("gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite")
    embedding_model: str = "gemini-embedding-2"
    # The backup for when Gemini is over its limit. Not used without a key. gpt-oss-20b is no guard: in a trial it
    # let every attack through.
    groq_key: str = field(default="", repr=False)
    groq_guard_models: tuple[str, ...] = ("qwen/qwen3.8-27b", "openai/gpt-oss-120b")
    groq_graph_models: tuple[str, ...] = ("openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b")
    groq_writer_models: tuple[str, ...] = ("openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b")
    allowed_origins: tuple[str, ...] = ()
    visitor_limit: int = 30
    daily_limit: int = 300
    live: bool = True
    behind_proxy: bool = False
    # Mixed into visitor hashes, so a hash cannot be turned back into an address.
    salt: str = field(default="", repr=False)
    # Whoever knows this may call /wake, which keeps a free database from being paused.
    cron_secret: str = field(default="", repr=False)

    @classmethod
    def from_environment(cls) -> Settings:
        """The keys are spelled GEMINI_API_KEY and GROQ_API_KEY, and SALT is VISITOR_SALT. The rest use their own names.

        Neo4j's own credentials file says NEO4J_USERNAME, so that works as well as NEO4J_USER."""
        spelled = {"gemini_key": "GEMINI_API_KEY", "groq_key": "GROQ_API_KEY", "salt": "VISITOR_SALT", "live": "LIVE_ANSWERS"}
        found: dict[str, object] = {}
        for f in fields(cls):
            value = os.environ.get(spelled.get(f.name, f.name.upper()), "")
            if not value:
                continue
            if f.name.endswith(("_models", "_origins")):
                found[f.name] = tuple(v.strip() for v in value.split(",") if v.strip())
            elif f.name.endswith("_limit"):
                found[f.name] = int(value)
            elif f.name in ("live", "behind_proxy"):
                found[f.name] = value.lower() in ("on", "yes", "true", "1")
            else:
                found[f.name] = value
        if name := os.environ.get("NEO4J_USERNAME", ""):
            found.setdefault("neo4j_user", name)
        found.setdefault("salt", os.urandom(16).hex())
        return cls(**found)  # type: ignore[arg-type]

    def store(self) -> GraphStore:
        return GraphStore(self.neo4j_uri, self.neo4j_user, self.neo4j_password)

    def _backed_up(self, first: Gemini, models: tuple[str, ...], **options: Any) -> LLM:
        return Fallback(first, Groq(self.groq_key, models, **options)) if self.groq_key else first

    def guard(self) -> LLM:
        return self._backed_up(Gemini(self.gemini_key, self.guard_models, 6, "minimal"), self.groq_guard_models, thinking="medium", room=800)

    def graph_agent(self) -> LLM:
        return self._backed_up(Gemini(self.gemini_key, self.graph_models), self.groq_graph_models)

    def writer(self) -> LLM:
        return self._backed_up(Gemini(self.gemini_key, self.writer_models, 8, "minimal"), self.groq_writer_models)

    def builder(self) -> Gemini:
        """For building the graph, where a slow reply is fine."""
        return Gemini(self.gemini_key, self.graph_models, 40)

    def embedder(self, timeout: float = 6.0) -> Gemini:
        return Gemini(self.gemini_key, (self.embedding_model,), timeout)
