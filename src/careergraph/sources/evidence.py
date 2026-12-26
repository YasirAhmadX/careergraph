"""One piece of evidence: an approved fact, or an excerpt of a public source."""

from __future__ import annotations

import hashlib
import re
from dataclasses import asdict, dataclass, field
from typing import Any

from careergraph.ingest.gate import redact_contacts


@dataclass(frozen=True)
class Source:
    """Where evidence comes from, and which project or job it belongs to."""

    id: str
    kind: str  # profile, repository, video, deck, document, resume
    name: str
    url: str
    entry: str = ""
    description: str = ""
    details: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Evidence:
    id: str
    source: str
    kind: str  # fact, readme, notebook, code, video, slide, document
    title: str
    text: str
    url: str
    entry: str = ""
    author: str = "owner"  # owner, shared, team, or source for a fact that was read there
    place: str = ""

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def evidence_id(source: str, place: str, text: str) -> str:
    return "x" + hashlib.sha256(f"{source}\x1f{place}\x1f{text}".encode()).hexdigest()[:10]


@dataclass(frozen=True)
class Cleaner:
    """What must never leave a source: contact details, other people's names, ID numbers and outdated figures."""

    people: tuple[str, ...] = ()
    outdated: dict[str, tuple[str, ...]] = field(default_factory=dict)
    ids: str = ""  # a pattern for numbers such as a student's registration number

    def clean(self, text: str, entry: str = "") -> str:
        text = redact_contacts(text)[0]
        if self.ids:
            text = re.sub(rf"\s*[\[(]?\s*(?:{self.ids})\s*[\])]?", "", text)
        for name in sorted(self.people, key=len, reverse=True):
            text = re.sub(rf"https?://\S*{re.escape(name)}\S*", "", text, flags=re.I)
            text = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", "a teammate", text, flags=re.I)
        text = re.sub(r"a teammate(?:(?:, and|,| and| &) a teammate)+", "teammates", text)
        old = self.outdated.get(entry, ())
        lines = [line for line in text.splitlines() if not any(re.search(rf"(?<![\d.]){re.escape(n)}(?!\d)", line) for n in old)]
        return "\n".join(lines).strip()
