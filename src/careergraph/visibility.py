"""Decides who may see each profile item.

There are three levels:

PUBLIC   may be embedded, sent to any configured model and shown on the site,
         once the owner approves it.
PRIVATE  stays in the local database and is searched by keyword only.
NEVER    is dropped on ingestion.

The rules here are general. Anything about a real person, such as entry IDs or
names, comes from a policy file kept outside the repository.
"""

from __future__ import annotations

import re
import tomllib
from collections import defaultdict
from dataclasses import dataclass, field, replace
from enum import StrEnum
from pathlib import Path

from careergraph.ingest.gate import find_secrets
from careergraph.ingest.profile_tex import Kind, ProfileItem, Status, numbers_in

_LOCAL_PATH = re.compile(r"\b[A-Za-z]:[\\/]\w|(?<!\S)/(?:home|Users)/")


class Level(StrEnum):
    PUBLIC = "public"
    PRIVATE = "private"
    NEVER = "never"


@dataclass(frozen=True)
class Policy:
    """The owner's choices. Values are matched against the item's own fields."""

    private_sections: tuple[str, ...] = ()
    private_entries: dict[str, str] = field(default_factory=dict)
    private_labels: dict[str, str] = field(default_factory=dict)
    public_labels_only: dict[str, tuple[str, ...]] = field(default_factory=dict)
    private_text: dict[str, str] = field(default_factory=dict)
    rewrite: dict[str, str] = field(default_factory=dict)
    people: tuple[str, ...] = ()
    private_link_hosts: tuple[str, ...] = ()
    # Exact links to leave out of the export. The fact and its approval stay as they are.
    dropped_links: tuple[str, ...] = ()
    unproven_columns: dict[str, tuple[int, ...]] = field(default_factory=dict)

    @classmethod
    def load(cls, path: Path) -> Policy:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
        unknown = set(data) - set(cls.__dataclass_fields__)
        if unknown:
            raise ValueError(f"unknown policy keys: {', '.join(sorted(unknown))}")
        for key in ("public_labels_only", "unproven_columns"):
            data[key] = {k: tuple(v) for k, v in data.get(key, {}).items()}
        for key in ("private_sections", "people", "private_link_hosts", "dropped_links"):
            data[key] = tuple(data.get(key, ()))
        return cls(**data)


@dataclass(frozen=True)
class Decision:
    item: ProfileItem
    level: Level
    reason: str


def _clean(item: ProfileItem, policy: Policy) -> ProfileItem:
    """Remove other people's names and private links from text that may go public."""

    def scrub(text: str) -> str:
        for phrase, replacement in policy.rewrite.items():
            text = text.replace(phrase, replacement)
        for host in policy.private_link_hosts:
            text = re.sub(rf"\S*\s*\(https?://{re.escape(host)}[^)]*\)", "", text)
        for person in policy.people:
            text = re.sub(rf"\b{re.escape(person)}\b", "a teammate", text)
        text = re.sub(r"a teammate(?:(?:, and|,| and) a teammate)+", "teammates", text)
        return re.sub(r"\s+", " ", text).strip(" |")

    return replace(item, text=scrub(item.text), cells=tuple(scrub(c) for c in item.cells))


def doubtful_figures(items: list[ProfileItem]) -> dict[str, frozenset[str]]:
    """Figures in each entry that only an unconfirmed line supports."""
    backed: dict[str, set[str]] = defaultdict(set)
    doubtful: dict[str, set[str]] = defaultdict(set)
    for item in items:
        if item.entry:
            backed[item.entry] |= item.backed_numbers
            doubtful[item.entry] |= item.doubtful_numbers
    return {entry: frozenset(doubtful[entry] - backed[entry]) for entry in doubtful}


def decide(
    item: ProfileItem, policy: Policy, doubtful: frozenset[str] = frozenset()
) -> list[Decision]:
    """Decide one item. A table row can split into a public and a private part."""
    if find_secrets(item.text):
        return [Decision(item, Level.NEVER, "contains a secret")]

    def private(reason: str) -> list[Decision]:
        return [Decision(item, Level.PRIVATE, reason)]

    if item.working_note:
        return private("working notes")
    if item.kind in (Kind.CHECK, Kind.NOTE):
        return private("open question or note to self")
    if item.section in policy.private_sections:
        return private("private section")
    if item.entry in policy.private_entries:
        return private(policy.private_entries[item.entry])
    if item.label in policy.private_labels:
        return private(policy.private_labels[item.label])
    allowed = policy.public_labels_only.get(item.entry)
    if allowed is not None and item.kind is not Kind.ENTRY and item.label not in allowed:
        return private("internal detail; only the resume wording is public")
    for phrase, reason in policy.private_text.items():
        if phrase.lower() in item.text.lower():
            return private(reason)
    if _LOCAL_PATH.search(item.text):
        return private("path on the owner's computer")
    if item.status is Status.RESUME_ONLY:
        return private("on old resumes, not confirmed")
    if item.kind is not Kind.ENTRY and numbers_in(item.text) & doubtful:
        return private("repeats a figure that is not confirmed")

    columns = policy.unproven_columns.get(item.section, ())
    if item.cells and columns:
        shown = tuple("" if i in columns else c for i, c in enumerate(item.cells))
        hidden = [c for i, c in enumerate(item.cells) if i in columns and c]
        text = " | ".join(c for c in shown if c)
        result = [Decision(_clean(replace(item, text=text, cells=shown), policy), Level.PUBLIC, "")]
        if hidden:
            rest = replace(item, text=f"{item.cells[0]}: {'; '.join(hidden)}", cells=())
            result.append(Decision(rest, Level.PRIVATE, "skill listed with no example found"))
        return result
    return [Decision(_clean(item, policy), Level.PUBLIC, "")]


def decide_all(items: list[ProfileItem], policy: Policy) -> list[Decision]:
    doubtful = doubtful_figures(items)
    return [
        decision
        for item in items
        for decision in decide(item, policy, doubtful.get(item.entry, frozenset()))
    ]
