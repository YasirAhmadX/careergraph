"""Exports approved facts, and checks that website copy says nothing more.

    python -m careergraph.export facts PROFILE.tex POLICY.toml SHEET.md facts.json [--stated STATED.toml]
    python -m careergraph.export check content.json facts.json

This is the only path from the profile to anything public. A fact is exported when
the policy allows it and the owner ticked its current text. STATED.toml holds things the
owner said directly that the profile lacks, such as when they can start.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import tomllib
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from careergraph.ingest.gate import find_secrets, redact_contacts
from careergraph.ingest.profile_tex import Kind, numbers_in, parse_profile
from careergraph.review import approved_ids, item_id
from careergraph.visibility import Decision, Level, Policy, decide_all

_LINK = re.compile(r"([^()|]+?)\s*\((https?://[^)\s]+)\)")
_ENTRY_ID = re.compile(r"\b(?:EXP|PRJ|EDU|ACH|CRT|RES|ACT)-\d+\b")


def to_fact(decision: Decision, dropped_links: tuple[str, ...] = ()) -> dict[str, Any]:
    item = decision.item
    links = [{"label": m[1].strip(), "url": m[2]} for m in _LINK.finditer(item.text) if m[2] not in dropped_links]
    entry = item.entry
    if not entry and item.kind is Kind.ROW and (found := _ENTRY_ID.match(item.text)):
        entry = found[0]
    text = re.sub(r"\s*\((https?://[^)\s]+)\)", "", item.text)
    return {
        "id": item_id(decision),
        "section": item.section,
        "entry": entry,
        "kind": item.kind.value,
        "status": item.status.value,
        "text": re.sub(r"\s+", " ", text).strip(),
        "links": links,
    }


def export_facts(profile: str, policy: Policy, sheet: str) -> list[dict[str, Any]]:
    """Facts that are both allowed and ticked. A ticked private item is allowed too."""
    ticked = approved_ids(sheet)
    facts = []
    for decision in decide_all(parse_profile(profile), policy):
        if decision.level is Level.NEVER or item_id(decision) not in ticked:
            continue
        if find_secrets(decision.item.text) or redact_contacts(decision.item.text)[1]:
            raise ValueError(f"line {decision.item.line} holds a secret or contact detail")
        facts.append(to_fact(decision, policy.dropped_links))
    return facts


def stated_facts(raw: str) -> list[dict[str, Any]]:
    """Facts from [[fact]] tables: a section, a text, and optionally the entry they belong to, a source's url
    and a status: "confirmed" by the owner, or "evidence" when it was read in the source."""
    facts = []
    for number, table in enumerate(tomllib.loads(raw)["fact"], start=1):
        section, text, entry = table["section"], table["text"], table.get("entry", "")
        if find_secrets(text) or redact_contacts(text)[1]:
            raise ValueError(f"stated fact {number} holds a secret or contact detail")
        key = "\x1f".join((section, entry, "stated", text))
        facts.append({
            "id": hashlib.sha256(key.encode()).hexdigest()[:10],
            "section": section,
            "entry": entry,
            "kind": "stated",
            "status": table.get("status", "confirmed"),
            "text": text,
            "links": [{"label": "Source", "url": table["url"]}] if "url" in table else [],
        })
    return facts


def _claims(node: Any, where: str = "content") -> Iterator[tuple[str, dict[str, Any]]]:
    """Every object with a `facts` list is a claim."""
    if isinstance(node, dict):
        if "facts" in node:
            yield where, node
        for key, value in node.items():
            yield from _claims(value, f"{where}.{key}")
    elif isinstance(node, list):
        for index, value in enumerate(node):
            yield from _claims(value, f"{where}[{index}]")


def check_content(content: dict[str, Any], facts: list[dict[str, Any]]) -> list[str]:
    """Problems in the copy: missing facts, unknown facts and unsupported figures.

    A sentence that claims nothing, such as "use the form below", is marked `plain`.
    """
    by_id = {fact["id"]: fact for fact in facts}
    problems = []
    for where, claim in _claims(content):
        text = " ".join(str(claim.get(key, "")) for key in ("value", "label", "text"))
        unknown = [i for i in claim["facts"] if i not in by_id]
        if unknown:
            problems.append(f"{where}: unknown fact {', '.join(unknown)}")
            continue
        if claim.get("plain") and not claim["facts"]:
            if numbers_in(text):
                problems.append(f"{where}: a plain sentence cannot hold figures")
            continue
        if not claim["facts"]:
            problems.append(f"{where}: no evidence for: {text[:80]}")
            continue
        support: set[str] = set()
        for fact_id in claim["facts"]:
            support |= numbers_in(by_id[fact_id]["text"])
        missing = numbers_in(text) - support
        if missing:
            problems.append(f"{where}: figure {', '.join(sorted(missing))} is not in its evidence")
    raw = json.dumps(content, ensure_ascii=False)
    if redact_contacts(raw)[1]:
        problems.append("content: holds an email address or phone number")
    return problems


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    facts = commands.add_parser("facts")
    for name in ("profile", "policy", "sheet", "output"):
        facts.add_argument(name, type=Path)
    facts.add_argument("--stated", type=Path)
    check = commands.add_parser("check")
    for name in ("content", "facts"):
        check.add_argument(name, type=Path)
    args = parser.parse_args()

    def read(path: Path) -> str:
        return path.read_text(encoding="utf-8")

    if args.command == "facts":
        found = export_facts(read(args.profile), Policy.load(args.policy), read(args.sheet))
        if args.stated:
            found += stated_facts(read(args.stated))
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(found, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
        )
        print(f"{len(found)} facts exported")
        return
    problems = check_content(json.loads(read(args.content)), json.loads(read(args.facts)))
    print("\n".join(problems) or "content: every claim has evidence")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
