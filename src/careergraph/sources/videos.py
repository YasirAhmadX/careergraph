"""Gemini watches a public YouTube video and lists what it shows, with times."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import httpx

from careergraph.providers import Gemini, ProviderError

ASK = """\
This is a demo video of a student project. List what it shows or says about the project: the problem, what it does,
how it is built, tools named on screen or in speech, and results. Write one plain factual sentence for each moment,
with the time where it appears as MM:SS. Do not name any people. Do not guess. The summary is two sentences."""
SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "moments": {
            "type": "array",
            "maxItems": 12,
            "items": {
                "type": "object",
                "properties": {"time": {"type": "string"}, "what": {"type": "string"}},
                "required": ["time", "what"],
            },
        },
    },
    "required": ["summary", "moments"],
}


def length(video: str) -> int:
    """Seconds, from the public watch page. Zero when the page does not say."""
    page = httpx.get(f"https://www.youtube.com/watch?v={video}", timeout=20, follow_redirects=True).text
    found = re.search(r'"lengthSeconds":"(\d+)"', page)
    return int(found[1]) if found else 0


def watch(video: str, model: Gemini, cache: Path) -> dict[str, Any] | None:
    """What the video shows, or None when Gemini may not open it, as with an unlisted video."""
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    link = {"fileData": {"fileUri": f"https://www.youtube.com/watch?v={video}"}}
    try:
        seen, _ = model.generate("", [link, {"text": ASK}], SCHEMA)
    except ProviderError as error:
        if "403" in str(error):
            return None
        raise
    seconds = length(video)
    moments = []
    for moment in seen["moments"]:
        parts = [int(p) for p in re.findall(r"\d+", moment["time"])]
        at = sum(p * 60**i for i, p in enumerate(reversed(parts)))
        if not seconds or at <= seconds:
            moments.append({"at": at, "what": moment["what"].strip()})
    seen = {"summary": seen["summary"].strip(), "seconds": seconds, "moments": moments}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(seen, indent=1, ensure_ascii=False), encoding="utf-8")
    return seen
