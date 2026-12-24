"""Writes the sheet the owner uses to approve what may become public.

    python -m careergraph.review PROFILE.tex POLICY.toml OUTPUT.md

Nothing is public until the owner approves it. Each line carries a hash of its
text, so an approval stops applying when the text changes.
"""

from __future__ import annotations

import argparse
import hashlib
import re
from collections import Counter
from itertools import groupby
from pathlib import Path

from careergraph.ingest.profile_tex import parse_profile
from careergraph.visibility import Decision, Level, Policy, decide_all

_LINE = re.compile(r"^- \[(?P<mark>[ xX])\] `(?P<id>[0-9a-f]{10})`", re.M)


def item_id(decision: Decision) -> str:
    item = decision.item
    key = "\x1f".join((item.section, item.entry, item.label, item.text))
    return hashlib.sha256(key.encode()).hexdigest()[:10]


def render(decisions: list[Decision]) -> str:
    """Public candidates are ticked and private items are not."""
    counts = Counter(d.level for d in decisions)
    out = [
        "# What may become public",
        "",
        f"{counts[Level.PUBLIC]} items proposed as public, {counts[Level.PRIVATE]} kept private, "
        f"{counts[Level.NEVER]} dropped.",
        "",
        "Ticked items may go to Gemini and Groq and onto the site. Untick anything you want to",
        "keep private, or tick a private item to publish it. Nothing is used until you approve.",
        "",
    ]
    by_place = groupby(decisions, key=lambda d: (d.item.section, d.item.entry))
    for (section, entry), group in by_place:
        out += [f"## {section}" + (f" / {entry}" if entry else ""), ""]
        for d in group:
            if d.level is Level.NEVER:
                out.append(f"- dropped, line {d.item.line}: {d.reason}")
                continue
            mark = "x" if d.level is Level.PUBLIC else " "
            why = f" _(private: {d.reason})_" if d.reason else ""
            out.append(f"- [{mark}] `{item_id(d)}` {d.item.text}{why}")
        out.append("")
    return "\n".join(out)


def approved_ids(sheet: str) -> set[str]:
    """IDs of the ticked lines."""
    return {m["id"] for m in _LINE.finditer(sheet) if m["mark"] in "xX"}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("profile", type=Path)
    parser.add_argument("policy", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error(f"{args.output} exists and may hold approvals; move it first")
    items = parse_profile(args.profile.read_text(encoding="utf-8"))
    decisions = decide_all(items, Policy.load(args.policy))
    args.output.write_text(render(decisions), encoding="utf-8", newline="\n")
    counts = Counter(d.level.value for d in decisions)
    print(", ".join(f"{level}: {n}" for level, n in sorted(counts.items())))


if __name__ == "__main__":
    main()
