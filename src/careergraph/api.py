"""The public API: one endpoint that answers a visitor's question.

    uvicorn --factory careergraph.api:from_environment
"""

from __future__ import annotations

import hashlib
import logging
from datetime import UTC, datetime
from typing import Any

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from careergraph.answer import RULES_VERSION, Answerer, empty_answer
from careergraph.ingest.gate import find_secrets, redact_contacts
from careergraph.providers import LLM, Embedder, ProviderError
from careergraph.settings import Settings
from careergraph.store import Store

log = logging.getLogger("careergraph")


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=300)
    earlier: str = Field(default="", max_length=300)


def _visitor(request: Request, settings: Settings) -> str:
    """A hash that changes daily. The address itself is never stored."""
    address = request.client.host if request.client else ""
    if settings.behind_proxy:
        address = request.headers.get("x-real-ip", address)
    day = datetime.now(UTC).date().isoformat()
    return hashlib.sha256(f"{settings.salt}|{day}|{address}".encode()).hexdigest()[:20]


def create_app(settings: Settings, store: Store, llm: LLM, embedder: Embedder) -> FastAPI:
    app = FastAPI(title="CareerGraph", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.allowed_origins),
        allow_methods=["POST"],
        allow_headers=["content-type"],
        max_age=86400,
    )
    answerer = Answerer(store, llm, embedder)

    @app.get("/health")
    def health() -> dict[str, bool]:
        return {"live": settings.live}

    @app.post("/ask")
    def ask(body: Question, request: Request) -> dict[str, Any]:
        if request.headers.get("origin") not in settings.allowed_origins:
            raise HTTPException(403, "Not allowed from here")
        if not settings.live:
            raise HTTPException(503, "Live answers are off")
        if find_secrets(body.question) or find_secrets(body.earlier):
            return empty_answer()
        # Visitors' own contact details never reach the model.
        question = " ".join(redact_contacts(body.question)[0].split())
        earlier = " ".join(redact_contacts(body.earlier)[0].split())
        if not question:
            return empty_answer()
        try:
            meta = store.meta()
            parts = (meta["version"], RULES_VERSION, llm.model, earlier.lower(), question.lower())
            key = hashlib.sha256("\x1f".join(parts).encode()).hexdigest()
            if found := store.cached(key):
                return found
            mine, everyone = store.count_visit(_visitor(request, settings))
            if mine > settings.visitor_limit or everyone > settings.daily_limit:
                raise HTTPException(429, "Too many questions today")
            answer, dropped = answerer.answer(question, earlier)
            if dropped:
                # Reasons only. Questions are not logged.
                log.warning("dropped %d claims: %s", len(dropped), sorted({d.split(":")[0] for d in dropped}))
            store.remember(key, answer)
            return answer
        except ProviderError as error:
            log.warning("provider failed: %s", error)
            raise HTTPException(503, "Live answers are not available right now") from None
        except psycopg.Error as error:
            log.warning("database failed: %s", type(error).__name__)
            raise HTTPException(503, "Live answers are not available right now") from None

    return app


def from_environment() -> FastAPI:
    settings = Settings.from_environment()
    return create_app(settings, Store(settings.database_url), settings.llm(), settings.embedder())
