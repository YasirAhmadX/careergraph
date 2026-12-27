"""Gathers evidence from every source named in the owner's list.

    python -m careergraph.sources.collect SOURCES.toml OUT.json

The list says which repositories, videos, slide decks, documents and resume to read, and which
project or job each belongs to. Approved facts come from the exporter.
"""

from __future__ import annotations

import argparse
import json
import re
import tomllib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from careergraph.ingest.gate import find_secrets
from careergraph.sources.evidence import Cleaner, Evidence, Source, evidence_id
from careergraph.sources.repos import read_repository
from careergraph.sources.videos import watch


def titles(content: dict[str, Any], facts: list[dict[str, Any]]) -> dict[str, str]:
    """A readable name for every entry, so a lone line still says what it is about."""
    names = {f["entry"]: f["text"].split(" | ")[0] for f in facts if f["kind"] == "entry" and f["entry"]}
    names |= {f["entry"]: f["text"].split(" | ")[1] for f in facts if f["kind"] == "row" and f["entry"].startswith("PRJ")}
    names |= {p["id"]: p["name"] for p in content["projects"]}
    return names | {j["id"]: f"{j['title']} at {j['org']}, {j['dates']}" for j in content["experience"]}


def _facts(facts: list[dict[str, Any]], names: dict[str, str]) -> list[Evidence]:
    result = []
    for fact in facts:
        # Internal labels such as "PRJ-14 |" mean nothing to a reader.
        text = re.sub(r"^PRJ-\d+ \| ", "", fact["text"])
        url = fact["links"][0]["url"] if fact["links"] else ""
        title = names.get(fact["entry"], fact["section"])
        # A stated fact that the owner has not confirmed was read in the source it links to.
        author = "source" if fact["kind"] == "stated" and fact["status"] != "confirmed" else "owner"
        result.append(Evidence(fact["id"], "profile", "fact", title, text, url, fact["entry"], author, fact["section"]))
    return result


def _card(source: Source, owner: str) -> Evidence:
    """What the commit history and the imports say about a repository."""
    d = source.details
    kind = "Hugging Face space" if "huggingface.co" in source.url else "public repository" if source.url else "private repository"
    text = f"{d['title']}: {kind} {source.name}."
    if d["commits"] > 1:  # one upload does not say who did what
        text += f" {owner} made {d['owner_commits']} of its {d['commits']} commits."
    if ai := d.get("ai_commits"):
        text += f" {ai} of the commits {'names' if ai == 1 else 'name'} an AI coding assistant as co-author."
    if source.description:
        text += f" {source.description}."
    if d["skills"]:
        text += f" The code uses {', '.join(d['skills'])}."
    return Evidence(evidence_id(source.id, "card", ""), source.id, "repository", d["title"], text, source.url, source.entry, "owner", "commit history")


def collect(listing: Path, gemini: Any = None) -> dict[str, Any]:
    base = listing.parent
    plan = tomllib.loads(listing.read_text(encoding="utf-8"))
    content = json.loads((base / plan["content"]).read_text(encoding="utf-8"))
    facts = json.loads((base / plan["facts"]).read_text(encoding="utf-8"))
    names = titles(content, facts) | {f"deck-{d['id']}": d["project"]["name"] for d in plan.get("deck", []) if "project" in d}
    cleaner = Cleaner(tuple(plan.get("people", ())), {k: tuple(v) for k, v in plan.get("outdated", {}).items()}, plan.get("ids", ""))
    owner = tuple(plan["commit_names"])
    sources = [Source("profile", "profile", "Career profile", "", "", "Statements the owner checked and approved")]
    evidence = _facts(facts, names)
    skipped: list[str] = []

    def repository(item: dict[str, Any]) -> tuple[Source, list[Evidence], list[str]]:
        folder = base / plan["clones"] / item["name"].replace("/", "_")
        entry = item.get("entry", "")
        title = item.get("title") or names.get(entry) or item["name"].split("/")[1]
        source, found, bad = read_repository(folder, item["name"], entry, title, cleaner, owner, item.get("limit", 4), item.get("site", "https://github.com"), item.get("skip", ""))
        details = source.details | {"title": title}
        if item.get("sample"):
            details["skills"] = []  # The code is only there to be worked on by a tool.
        about = cleaner.clean(item.get("about", ""), entry)
        return Source(source.id, source.kind, source.name, source.url, entry, about, details), found, bad

    with ThreadPoolExecutor(4) as pool:
        for source, found, bad in pool.map(repository, plan.get("repo", [])):
            sources.append(source)
            evidence += found
            skipped += [f"{source.name}/{b}" for b in bad]
            evidence.append(_card(source, content["person"]["name"]))

    for item in plan.get("video", []):
        url, entry = f"https://www.youtube.com/watch?v={item['id']}", item["entry"]
        source_id = f"video:{item['id']}"
        seen = watch(item["id"], gemini, base / plan["cache"] / f"video-{item['id']}.json") if gemini else None
        details = {"channel": item["channel"], "seconds": (seen or {}).get("seconds", 0), "watched": bool(seen)}
        sources.append(Source(source_id, "video", item["title"], url, entry, cleaner.clean((seen or {}).get("summary", "")), details))
        if not seen:
            skipped.append(f"{url}: could not be opened, so only its link is used")
        for moment in (seen or {}).get("moments", []):
            text, at = cleaner.clean(moment["what"], entry), moment["at"]
            place = f"{at // 60}:{at % 60:02d}"
            if text:
                evidence.append(Evidence(evidence_id(source_id, place, text), source_id, "video", item["title"], text, f"{url}&t={at}s", entry, "team", place))

    for item in plan.get("deck", []):
        # A project that exists only as slides is described next to them, under "project".
        source_id, entry, url = f"deck:{item['id']}", item.get("entry") or f"deck-{item['id']}", item.get("url", "")
        details = {"project": item["project"]} if "project" in item else {}
        sources.append(Source(source_id, "deck", item["title"], url, entry, item.get("about", ""), details))
        for slide in json.loads((base / item["text"]).read_text(encoding="utf-8")):
            text, place = cleaner.clean(slide["text"], entry), f"slide {slide['slide']}"
            if len(text) > 60 and not find_secrets(text):
                evidence.append(Evidence(evidence_id(source_id, place, text), source_id, "slide", item["title"], text[:1400], f"{url}#{slide['slide']}" if url else "", entry, item.get("author", "team"), place))

    for item in plan.get("document", []):
        # Design notes that are not public: chosen passages are quoted, and there is no link to follow.
        source_id, entry = f"document:{item['id']}", item["entry"]
        sources.append(Source(source_id, "document", item["title"], "", entry, item.get("about", "")))
        for passage in json.loads((base / item["text"]).read_text(encoding="utf-8")):
            text, place = cleaner.clean(passage["text"], entry), passage["place"]
            if find_secrets(text):
                skipped.append(f"{source_id}, {place}: a secret")
            else:
                evidence.append(Evidence(evidence_id(source_id, place, text), source_id, "document", item["title"], text[:1400], "", entry, item.get("author", "shared"), place))

    for item in plan.get("resume", []):
        sources.append(Source("resume", "resume", item["title"], item["url"], "", item.get("about", "")))

    ids = [e.id for e in evidence]
    if len(ids) != len(set(ids)):
        raise ValueError("two pieces of evidence share an id")
    return {
        "sources": [s.__dict__ for s in sources],
        "evidence": [e.as_dict() for e in evidence],
        "skipped": skipped,
        "ignore": plan.get("ignore", []),
    }


def main() -> None:
    from careergraph.settings import Settings

    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("listing", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--no-model", action="store_true", help="do not watch videos; needs no key")
    args = parser.parse_args()
    result = collect(args.listing, None if args.no_model else Settings.from_environment().builder())
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=1, ensure_ascii=False), encoding="utf-8")
    kinds: dict[str, int] = {}
    for item in result["evidence"]:
        kinds[item["kind"]] = kinds.get(item["kind"], 0) + 1
    print(f"{len(result['sources'])} sources, evidence: {kinds}")
    for line in result["skipped"]:
        print("skipped", line)


if __name__ == "__main__":
    main()
