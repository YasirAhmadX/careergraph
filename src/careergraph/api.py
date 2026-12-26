"""The public API: one endpoint that streams what the agents do, then the answer.

    uvicorn --factory careergraph.api:from_environment

Each line of the reply is one JSON object: steps first, and {"answer": ...} or {"error": ...} last.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from neo4j.exceptions import DriverError, Neo4jError
from pydantic import BaseModel, Field

from careergraph.agents.pipeline import RULES_VERSION, Outcome, Pipeline
from careergraph.providers import ProviderError
from careergraph.settings import Settings

log = logging.getLogger("careergraph")
HEADERS = {"cache-control": "no-store", "x-accel-buffering": "no", "x-content-type-options": "nosniff"}


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    earlier: str = Field(default="", max_length=600)


def _visitor(request: Request, settings: Settings) -> str:
    """A hash that changes daily. The address itself is never stored."""
    address = request.client.host if request.client else ""
    if settings.behind_proxy:
        address = request.headers.get("x-real-ip", address)
    day = datetime.now(UTC).date().isoformat()
    return hashlib.sha256(f"{settings.salt}|{day}|{address}".encode()).hexdigest()[:20]


def create_app(settings: Settings, pipeline: Pipeline) -> FastAPI:
    app = FastAPI(title="CareerGraph", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.allowed_origins),
        allow_methods=["POST"],
        allow_headers=["content-type"],
        max_age=86400,
    )
    store = pipeline.store

    def reply(question: str, earlier: str, key: str) -> Iterator[str]:
        try:
            for step in pipeline.ask(question, earlier):
                if not isinstance(step, Outcome):
                    yield json.dumps(step, ensure_ascii=False) + "\n"
                    continue
                yield json.dumps({"answer": step.answer}, ensure_ascii=False) + "\n"
                if step.dropped:
                    # Reasons only. Questions are not logged.
                    log.warning("changed or dropped %d lines: %s", len(step.dropped), sorted({d.split(":")[0] for d in step.dropped}))
                store.log_calls(step.usage)
                if step.answer["kind"] != "none":
                    store.remember(key, step.answer)
        except ProviderError as error:
            log.warning("provider failed: %s", error)
            yield json.dumps({"error": "busy"}) + "\n"
        except (Neo4jError, DriverError) as error:
            log.warning("database failed: %s", type(error).__name__)
            yield json.dumps({"error": "unavailable"}) + "\n"

    @app.get("/health")
    def health() -> dict[str, bool]:
        return {"live": settings.live}

    @app.get("/wake")
    def wake(request: Request) -> dict[str, bool]:
        """Called once a day by the host's scheduler. A free database is paused after three days without use."""
        sent = request.headers.get("authorization", "")
        if not settings.cron_secret or not hmac.compare_digest(sent.encode(), f"Bearer {settings.cron_secret}".encode()):
            raise HTTPException(401, "Not allowed")
        try:
            store.wake()
        except (Neo4jError, DriverError) as error:
            log.error("could not wake the database: %s", type(error).__name__)
            raise HTTPException(503, "The database did not answer") from None
        return {"awake": True}

    @app.post("/ask")
    def ask(body: Question, request: Request) -> StreamingResponse:
        if request.headers.get("origin") not in settings.allowed_origins:
            raise HTTPException(403, "Not allowed from here")
        if not settings.live:
            raise HTTPException(503, "Live answers are off")
        question, earlier = " ".join(body.question.split()), " ".join(body.earlier.split())
        if not question:
            raise HTTPException(422, "Empty question")
        try:
            version = store.meta()["version"]
            key = hashlib.sha256("\x1f".join((version, RULES_VERSION, earlier.lower(), question.lower())).encode()).hexdigest()
            if found := store.cached(key):
                lines: Any = iter([json.dumps({"answer": found}, ensure_ascii=False) + "\n"])
                return StreamingResponse(lines, media_type="application/x-ndjson", headers=HEADERS)
            mine, everyone = store.count_visit(_visitor(request, settings))
        except (Neo4jError, DriverError) as error:
            log.warning("database failed: %s", type(error).__name__)
            raise HTTPException(503, "Live answers are not available right now") from None
        if mine > settings.visitor_limit or everyone > settings.daily_limit:
            raise HTTPException(429, "Too many questions today")
        return StreamingResponse(reply(question, earlier, key), media_type="application/x-ndjson", headers=HEADERS)

    return app


def from_environment() -> FastAPI:
    settings = Settings.from_environment()
    pipeline = Pipeline(settings.store(), settings.embedder(), settings.guard(), settings.graph_agent(), settings.writer())
    return create_app(settings, pipeline)
