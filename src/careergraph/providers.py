"""Language model and embedding providers, behind two small interfaces."""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

DIMENSIONS = 1536
BATCH = 50


class ProviderError(Exception):
    """The provider failed or ran out of quota. The message never holds the key or the prompt."""

    def __init__(self, message: str, retry_after: float = 0) -> None:
        super().__init__(message)
        self.retry_after = retry_after


@dataclass(frozen=True)
class Usage:
    model: str
    input_tokens: int
    output_tokens: int
    ms: int


class LLM(Protocol):
    model: str

    def generate(self, system: str, prompt: str, schema: dict[str, Any]) -> tuple[Any, Usage]: ...


class Embedder(Protocol):
    model: str

    def embed_facts(self, facts: list[tuple[str, str]]) -> list[list[float]]: ...

    def embed_question(self, question: str) -> list[float]: ...


class Gemini:
    """Google's Gemini API. On its free tier Google may keep the text, so send only public text."""

    def __init__(self, key: str, model: str, timeout: float = 9.0) -> None:
        self.model = model
        self._http = httpx.Client(
            base_url="https://generativelanguage.googleapis.com/v1beta",
            headers={"x-goog-api-key": key},
            timeout=timeout,
        )

    def _post(self, method: str, body: dict[str, Any]) -> dict[str, Any]:
        for attempt in (1, 2):
            try:
                reply = self._http.post(f"/models/{self.model}:{method}", json=body)
            except httpx.HTTPError as error:
                raise ProviderError(f"{self.model}: {type(error).__name__}") from None
            if reply.status_code == 200:
                return reply.json()
            if reply.status_code not in (500, 503) or attempt == 2:
                break
            time.sleep(0.5)
        wait = re.search(r"retry in ([\d.]+)s", reply.text) if reply.status_code == 429 else None
        raise ProviderError(f"{self.model}: HTTP {reply.status_code}", float(wait[1]) if wait else 0)

    def generate(self, system: str, prompt: str, schema: dict[str, Any]) -> tuple[Any, Usage]:
        start = time.monotonic()
        data = self._post("generateContent", {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": 2048,
                "responseMimeType": "application/json",
                "responseJsonSchema": schema,
                "thinkingConfig": {"thinkingLevel": "low"},
            },
        })
        try:
            parts = data["candidates"][0]["content"]["parts"]
            result = json.loads("".join(p["text"] for p in parts if not p.get("thought")))
        except (KeyError, IndexError, ValueError):
            raise ProviderError(f"{self.model}: no usable reply") from None
        used = data.get("usageMetadata", {})
        total, prompt_tokens = used.get("totalTokenCount", 0), used.get("promptTokenCount", 0)
        ms = round((time.monotonic() - start) * 1000)
        return result, Usage(self.model, prompt_tokens, total - prompt_tokens, ms)

    def _embed(self, texts: list[str]) -> list[list[float]]:
        requests = [
            {
                "model": f"models/{self.model}",
                "content": {"parts": [{"text": text}]},
                "outputDimensionality": DIMENSIONS,
            }
            for text in texts
        ]
        return [e["values"] for e in self._post("batchEmbedContents", {"requests": requests})["embeddings"]]

    # gemini-embedding-2 takes the task as a prefix in the text.
    def embed_facts(self, facts: list[tuple[str, str]]) -> list[list[float]]:
        """One batch. The free tier allows 100 texts a minute, so this waits when told to."""
        texts = [f"title: {title} | text: {text}" for title, text in facts]
        for _ in range(3):
            try:
                return self._embed(texts)
            except ProviderError as error:
                if not 0 < error.retry_after <= 70:
                    raise
                time.sleep(error.retry_after + 1)
        return self._embed(texts)

    def embed_question(self, question: str) -> list[float]:
        return self._embed([f"task: question answering | query: {question}"])[0]
