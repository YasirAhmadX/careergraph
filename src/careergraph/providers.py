"""Gemini, and Groq as its backup, behind small interfaces that tests can stand in for."""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Protocol, TypeVar

import httpx

log = logging.getLogger("careergraph")
DIMENSIONS = 1536
BATCH = 50
T = TypeVar("T")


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
    """One reply from a model that may call tools. `content` goes back unchanged on the next turn. It has the form
    Gemini uses, whichever provider wrote it."""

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
    """How long the provider asks to wait after a 429, in seconds. A daily limit can mean hours."""
    if re.fullmatch(r"[\d.]+", header := reply.headers.get("retry-after", "")):
        return float(header)
    found = re.search(r'"retryDelay":\s*"([\d.]+)s"', reply.text) or re.search(r"retry in ([\d.]+)s", reply.text)
    return float(found[1]) if found else 5.0


class _Models:
    """Several models of one provider. When one is busy or out of quota, the next one is tried."""

    # The longest wait for a model that is over its limit for this minute, in seconds.
    patience = 6.0

    def __init__(self, models: Sequence[str], http: httpx.Client) -> None:
        self.models = tuple(models)
        self.model = self.models[0]
        self._http = http

    def _ask(self, names: Sequence[str], send: Callable[[str], httpx.Response]) -> tuple[str, dict[str, Any]]:
        problem = ""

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
                        reply = send(name)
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


class Gemini(_Models):
    """Google's Gemini API. On its free tier Google may keep the text, so send only public text."""

    def __init__(self, key: str, models: Sequence[str], timeout: float = 12.0, thinking: str = "low") -> None:
        self.thinking = thinking
        super().__init__(models, httpx.Client(
            base_url="https://generativelanguage.googleapis.com/v1beta",
            headers={"x-goog-api-key": key},
            timeout=timeout,
        ))

    def _post(self, method: str, body: dict[str, Any], model: str = "") -> tuple[str, dict[str, Any]]:
        names = (model,) if model else self.models
        return self._ask(names, lambda name: self._http.post(f"/models/{name}:{method}", json=self._shape(name, body)))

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


def _strict(schema: Any) -> Any:
    """The schema as Groq's strict mode wants it: every field is required and no others are allowed."""
    if isinstance(schema, list):
        return [_strict(x) for x in schema]
    if not isinstance(schema, dict):
        return schema
    found = {k: _strict(v) for k, v in schema.items()}
    if schema.get("type") == "object":
        found |= {"required": list(schema.get("properties", {})), "additionalProperties": False}
    return found


def _messages(system: str, contents: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A conversation in Gemini's form as chat messages. Calls without an id get one from their place."""
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}] if system else []
    asked: list[str] = []
    for number, content in enumerate(contents):
        parts = content["parts"]
        calls = [p["functionCall"] for p in parts if "functionCall" in p]
        answers = [p["functionResponse"] for p in parts if "functionResponse" in p]
        if calls:
            asked = [c.get("id") or f"call_{number}_{i}" for i, c in enumerate(calls)]
            messages.append({"role": "assistant", "content": None, "tool_calls": [
                {"id": id, "type": "function", "function": {"name": c["name"], "arguments": json.dumps(c.get("args") or {})}}
                for id, c in zip(asked, calls, strict=True)
            ]})
        elif answers:
            messages += [
                {"role": "tool", "tool_call_id": a.get("id") or id, "content": str(a["response"]["result"])}
                for id, a in zip(asked, answers, strict=False)
            ]
        else:
            role = "assistant" if content.get("role") == "model" else "user"
            messages.append({"role": role, "content": "".join(p.get("text", "") for p in parts)})
    return messages


class Groq(_Models):
    """Open models on Groq, for when Gemini is over its limit.

    The free tier counts the room kept for the reply against 8,000 tokens a minute, so replies are kept short.
    """

    # Nothing steps in after this one, so a longer wait beats no answer.
    patience = 15.0

    def __init__(self, key: str, models: Sequence[str], timeout: float = 20.0, thinking: str = "low", room: int = 2048) -> None:
        self.thinking, self.room = thinking, room
        super().__init__(models, httpx.Client(
            base_url="https://api.groq.com/openai/v1",
            headers={"authorization": f"Bearer {key}"},
            timeout=timeout,
        ))

    def _chat(self, body: dict[str, Any], names: Sequence[str]) -> tuple[dict[str, Any], Usage]:
        start = time.monotonic()
        body = body | {"temperature": 0, "max_completion_tokens": self.room, "reasoning_effort": self.thinking, "include_reasoning": False}
        model, data = self._ask(names, lambda name: self._http.post("/chat/completions", json=body | {"model": name}))
        used = data.get("usage") or {}
        usage = Usage(model, used.get("prompt_tokens", 0), used.get("completion_tokens", 0), round((time.monotonic() - start) * 1000))
        try:
            return data["choices"][0]["message"], usage
        except (KeyError, IndexError):
            raise ProviderError(f"{model}: no usable reply") from None

    def generate(self, system: str, prompt: str | list[dict[str, Any]], schema: dict[str, Any]) -> tuple[Any, Usage]:
        """A reply in the shape of the schema. The prompt is text only."""
        contents = [{"role": "user", "parts": [{"text": prompt}] if isinstance(prompt, str) else prompt}]
        shape = {"type": "json_schema", "json_schema": {"name": "reply", "strict": True, "schema": _strict(schema)}}
        message, usage = self._chat({"messages": _messages(system, contents), "response_format": shape}, self.models)
        try:
            return json.loads(message["content"]), usage
        except (KeyError, TypeError, ValueError):
            raise ProviderError(f"{usage.model}: no usable reply") from None

    def act(self, system: str, contents: list[dict[str, Any]], tools: list[dict[str, Any]], model: str = "") -> Turn:
        """One turn in which the model must call at least one of the tools. Any model can go on where another stopped."""
        names = (model, *(m for m in self.models if m != model)) if model else self.models
        message, usage = self._chat({
            "messages": _messages(system, contents),
            "tools": [
                {"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["parametersJsonSchema"]}}
                for t in tools
            ],
            "tool_choice": "required",
        }, names)
        try:
            calls = [
                {"id": c["id"], "name": c["function"]["name"], "args": json.loads(c["function"]["arguments"] or "{}")}
                for c in message["tool_calls"]
            ]
        except (KeyError, TypeError, ValueError):
            raise ProviderError(f"{usage.model}: no usable reply") from None
        return Turn({"role": "model", "parts": [{"functionCall": c} for c in calls]}, calls, usage)


class Fallback:
    """Asks the first provider, and the next one when it fails."""

    def __init__(self, *providers: Gemini | Groq) -> None:
        self.providers = providers

    @staticmethod
    def _first(providers: Sequence[Gemini | Groq], ask: Callable[[Gemini | Groq], T]) -> T:
        for provider in providers[:-1]:
            try:
                return ask(provider)
            except ProviderError as error:
                log.warning("using the backup: %s", error)
        return ask(providers[-1])

    def generate(self, system: str, prompt: str | list[dict[str, Any]], schema: dict[str, Any]) -> tuple[Any, Usage]:
        return self._first(self.providers, lambda p: p.generate(system, prompt, schema))

    def act(self, system: str, contents: list[dict[str, Any]], tools: list[dict[str, Any]], model: str = "") -> Turn:
        """A conversation stays with the provider that began it, since only Gemini can read Gemini's notes."""
        began = [p for p in self.providers if model in p.models] or self.providers
        return self._first(began, lambda p: p.act(system, contents, tools, model))
