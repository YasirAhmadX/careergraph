"""Settings from environment variables. Keys are read here and nowhere else."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

from careergraph.providers import Gemini


@dataclass(frozen=True)
class Settings:
    database_url: str = field(repr=False)
    gemini_key: str = field(repr=False)
    answer_model: str = "gemini-3.5-flash-lite"
    embedding_model: str = "gemini-embedding-2"
    allowed_origins: tuple[str, ...] = ()
    visitor_limit: int = 30
    daily_limit: int = 300
    live: bool = True
    behind_proxy: bool = False
    # Mixed into visitor hashes, so a hash cannot be turned back into an address.
    salt: str = field(default="", repr=False)

    @classmethod
    def from_environment(cls) -> Settings:
        env = os.environ
        return cls(
            database_url=env["DATABASE_URL"],
            gemini_key=env["GEMINI_API_KEY"],
            answer_model=env.get("ANSWER_MODEL", cls.answer_model),
            embedding_model=env.get("EMBEDDING_MODEL", cls.embedding_model),
            allowed_origins=tuple(filter(None, env.get("ALLOWED_ORIGINS", "").split(","))),
            visitor_limit=int(env.get("VISITOR_LIMIT", cls.visitor_limit)),
            daily_limit=int(env.get("DAILY_LIMIT", cls.daily_limit)),
            live=env.get("LIVE_ANSWERS", "on") != "off",
            behind_proxy=env.get("BEHIND_PROXY", "") == "yes",
            salt=env.get("VISITOR_SALT", "") or os.urandom(16).hex(),
        )

    def llm(self) -> Gemini:
        return Gemini(self.gemini_key, self.answer_model)

    def embedder(self, timeout: float = 6.0) -> Gemini:
        return Gemini(self.gemini_key, self.embedding_model, timeout)
