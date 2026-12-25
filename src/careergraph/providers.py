"""Gemini, behind small interfaces that tests can stand in for."""

from __future__ import annotations

import json
import re
import time
from collections.abc import Sequence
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


@dataclass(frozen=True)
class Turn:
    """One reply from a model that may call tools. `content` goes back unchanged on the next turn."""

    content: dict[str, Any]
    calls: list[dict[str, Any]]
    usage: Usage


class LLM(Protocol):
    def generate(self, system: str, prompt: str | list[dict[str, Any]], schema: dict[str, Any]) -> tuple[Any, Usage]: ...

    def act(self, system: str, contents: list[dict[str, Any]], tools: list[dict[str, Any]], model: str = "") -> Turn: ...


class Embedder(Protocol):
    model: str

    def embed_texts(self, items: list[tuple[str, str]]) -> list[list[float]]: ...

    def embed_question(self, question: str) -> list[float]: ...


# When each model may be used again. Shared, since the limits hold for the whole key.
_resting: dict[str, float] = {}


def _wait(reply: httpx.Response) -> float:
    """How long Google asks to wait after a 429, in seconds. A daily limit can mean hours."""
    found = re.search(r'"retryDelay":\s*"([\d.]+)s"', reply.text) or re.search(r"retry in ([\d.]+)s", reply.text)
    return float(found[1]) if found else 5.0


class Gemini:
    """Google's Gemini API. On its free tier Google may keep the text, so send only public text.

    Several models can be named. When one is busy or out of quota, the next one is tried.
    """

    # The longest wait for a model that is over its limit for this minute, in seconds.
    patience = 6.0

    def __init__(self, key: str, models: Sequence[str], timeout: float = 12.0, thinking: str = "low") -> None:
        self.thinking = thinking
        self.models = tuple(models)
        self.model = self.models[0]
        self._http = httpx.Client(
            base_url="https://generativelanguage.googleapis.com/v1beta",
            headers={"x-goog-api-key": key},
            timeout=timeout,
        )

    def _post(self, method: str, body: dict[str, Any], model: str = "") -> tuple[str, dict[str, Any]]:
        names, problem = (model,) if model else self.models, ""

        def busy() -> float:
            return max(0.0, min(_resting.get(name, 0.0) for name in names) - time.monotonic())

        for _ in range(2):
            # When every model is over its limit, a short wait beats no answer.
            if 0 < busy() <= self.patience:
                time.sleep(busy() + 0.05)
            for name in names:
                if (left := _resting.get(name, 0.0) - time.monotonic()) > 0:
                    problem = f"{name}: over its limit for {left:.0f} s"
                    continue
                for attempt in (1, 2):
                    try:
                        reply = self._http.post(f"/models/{name}:{method}", json=self._shape(name, body))
                    except httpx.HTTPError as error:
                        problem = f"{name}: {type(error).__name__}"
                        break
                    if reply.status_code == 200:
                        return name, reply.json()
                    problem = f"{name}: HTTP {reply.status_code}"
                    if reply.status_code == 429:
                        _resting[name] = time.monotonic() + _wait(reply)
                    if reply.status_code not in (500, 503) or attempt == 2:
                        break
                    time.sleep(0.5)
            if not 0 < busy() <= self.patience:
                break
        raise ProviderError(problem, busy())

    def _shape(self, name: str, body: dict[str, Any]) -> dict[str, Any]:
        """The 2.5 models take a number of thinking tokens, and later ones take a level."""
        if "generationConfig" not in body:
            return body
        budget = {"thinkingBudget": 0 if self.thinking == "minimal" else 512}
        thinking = budget if "-2.5-" in name else {"thinkingLevel": self.thinking}
        return body | {"generationConfig": body["generationConfig"] | {"thinkingConfig": thinking}}

    @staticmethod
    def _usage(model: str, data: dict[str, Any], start: float) -> Usage:
        used = data.get("usageMetadata", {})
        total, prompt = used.get("totalTokenCount", 0), used.get("promptTokenCount", 0)
        return Usage(model, prompt, total - prompt, round((time.monotonic() - start) * 1000))

    def generate(self, system: str, prompt: str | list[dict[str, Any]], schema: dict[str, Any]) -> tuple[Any, Usage]:
        """A reply in the shape of the schema. The prompt is text, or parts such as a video link."""
        start = time.monotonic()
        body = {
            "contents": [{"role": "user", "parts": [{"text": prompt}] if isinstance(prompt, str) else prompt}],
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": 8192,
                "mediaResolution": "MEDIA_RESOLUTION_LOW",
                "responseMimeType": "application/json",
                "responseJsonSchema": schema,
            },
        }
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        model, data = self._post("generateContent", body)
        try:
            parts = data["candidates"][0]["content"]["parts"]
            result = json.loads("".join(p["text"] for p in parts if "text" in p and not p.get("thought")))
        except (KeyError, IndexError, ValueError):
            raise ProviderError(f"{model}: no usable reply") from None
        return result, self._usage(model, data, start)

    def act(self, system: str, contents: list[dict[str, Any]], tools: list[dict[str, Any]], model: str = "") -> Turn:
        """One turn in which the model must call at least one of the tools."""
        start = time.monotonic()
        used, data = self._post("generateContent", {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "tools": [{"functionDeclarations": tools}],
            "toolConfig": {"functionCallingConfig": {"mode": "ANY"}},
            "generationConfig": {"temperature": 0, "maxOutputTokens": 4096},
        }, model)
        try:
            content = data["candidates"][0]["content"]
            calls = [p["functionCall"] for p in content["parts"] if "functionCall" in p]
        except (KeyError, IndexError):
            raise ProviderError(f"{used}: no usable reply") from None
        return Turn(content, calls, self._usage(used, data, start))

    def _embed(self, texts: list[str]) -> list[list[float]]:
        requests = [
            {
                "model": f"models/{self.model}",
                "content": {"parts": [{"text": text}]},
                "outputDimensionality": DIMENSIONS,
            }
            for text in texts
        ]
        return [e["values"] for e in self._post("batchEmbedContents", {"requests": requests})[1]["embeddings"]]

    # gemini-embedding-2 takes the task as a prefix in the text.
    def embed_texts(self, items: list[tuple[str, str]]) -> list[list[float]]:
        """One batch of titles and texts. The free tier allows 100 a minute, so this waits when told to."""
        texts = [f"title: {title} | text: {text}" for title, text in items]
        for _ in range(4):
            try:
                return self._embed(texts)
            except ProviderError as error:
                if not 0 < error.retry_after <= 70:
                    raise
                time.sleep(error.retry_after + 1)
        return self._embed(texts)

    def embed_question(self, question: str) -> list[float]:
        return self._embed([f"task: question answering | query: {question}"])[0]
