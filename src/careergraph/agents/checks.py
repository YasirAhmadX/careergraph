"""Checks in plain code that every sentence must pass, whatever a model wrote."""

from __future__ import annotations

import re
from collections.abc import Iterable

from careergraph.graph.store import Proof
from careergraph.ingest.gate import find_secrets, redact_contacts

_NUMBER_WORDS = {w: str(n) for n, w in enumerate("three four five six seven eight nine ten eleven twelve".split(), start=3)}
_GENERAL = {"i", "ai", "ml", "llm", "llms", "a", "the", "english"}


def plain(text: str) -> str:
    """Some models type special hyphens and spaces that look like ordinary ones."""
    return re.sub("[\u00a0\u2007\u2009\u202f]", " ", re.sub("[\u2010\u2011]", "-", text))


def flat(text: str) -> str:
    text = re.sub(r"[*`]", "", plain(text).lower()).replace("’", "'").replace("–", "-").replace("—", "-")
    return re.sub(r"\s+", " ", text).strip()


def quoted(quote: str, text: str) -> bool:
    """The quote's words are in the text in the same order. Bullets, bold marks and punctuation do not count."""

    def words(value: str) -> str:
        return " " + " ".join(re.findall(r"[a-z0-9]+(?:\.\d+)?", flat(value))) + " "

    parts = [p for p in re.split(r"\.\.\.|…", quote) if len(p.strip()) >= 3]
    return bool(parts) and all(words(p) in words(text) and words(p).strip() for p in parts)


def numbers(text: str) -> set[str]:
    found = {n.replace(",", "").rstrip(".") for n in re.findall(r"(?<![\w.])\d[\d,]*(?:\.\d+)?", text)}
    return found | {_NUMBER_WORDS[w] for w in re.findall(r"[a-z]+", text.lower()) if w in _NUMBER_WORDS}


def figures(text: str) -> set[str]:
    """Results such as 96.94%, 0.85 or 83 percent."""
    return {n for n in re.findall(r"(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(?:%|percent)", text)} | set(re.findall(r"(?<![\w.])0\.\d+", text))


def names(text: str) -> set[str]:
    """Words that look like names: capitals inside a sentence, or anywhere in a word."""
    found = set()
    for sentence in re.split(r"(?<=[.!?:])\s+", text.replace("**", "")):
        for i, word in enumerate(re.findall(r"[A-Za-z][\w+#.]*", re.sub(r"['’]s\b", "", sentence))):
            word = word.rstrip(".")
            inner = re.search(r"[A-Z+#\d]", word[1:])
            if inner or (word[0].isupper() and i > 0):
                found.add(re.sub(r"(?<=[A-Z])s$", "", word).lower())
    return found - _GENERAL


# "I have not used X" and "the graph says nothing about X". A gap in the evidence proves neither.
_DENIAL = re.compile(
    r"(?i)\b(?:I|we)(?:'ve| have| had| did| do| am| was)?\s*(?:n't|not|never|no)\b|\b(?:I|we) (?:haven|hadn|didn|don|wasn)['’]t\b"
    r"|\bno (?:experience|knowledge)\b|\bI lack\b"
    r"|\b(?:the|this|provided|available) (?:knowledge )?(?:graph|evidence|context|information)\b.{0,30}\b(?:not|no|n't|nothing)\b"
)

# "It was not published there" needs a source that says no to something. A short "No, ..." may open an answer.
_NEGATIVE = re.compile(r"(?i)(?<!^)\b(?:not|never|no|none|nothing|neither|nor|cannot|unrelated)\b(?! only)|n['’]t\b")

_PERSONAL = re.compile(r"\b(?:I|we|We|my team|My team)\b")
# Kinds that show what the owner did. A README, a video, slides or a document only describe the project.
_OWN_WORK = ("fact", "graph", "repository", "code", "notebook")
_INFLATED = re.compile(r"(?i)\b(?:expert(?:ise)?|proficien\w+|seasoned|mastered|years of experience|world-class|cutting-edge|state-of-the-art)\b")
_PUFF = "extensive|strong|solid|proven|deep|broad|significant"
_GLOSS = "robust|innovative|seamless|powerful|comprehensive|cutting-edge|sophisticated|impressive|exceptional"


def deflate(text: str) -> str:
    """Take out sales words. "Extensive experience with Python" is experience with Python."""
    text = re.sub(rf"(?i)\b(an?) (?:{_PUFF}) (?=(?:\w+ )?background\b)", "a ", text)
    text = re.sub(rf"(?i)\b(?:an? )?(?:{_PUFF}) (?=(?:\w+ )?(?:experience|skills|knowledge|understanding)\b)|\bextensively\b", "", text)
    text = re.sub(rf"(?i)\b(a)n? (?:{_GLOSS}) (?=([a-z]))", lambda m: f"{m[1]}n " if m[2].lower() in "aeiou" else f"{m[1]} ", text)
    text = re.sub(rf"\b(?:{_GLOSS}) (?=[a-z])", "", text)
    return re.sub(r" +([,.;]|$)", r"\1", re.sub(r"\s+", " ", text)).strip()


def _only_listed(proofs: list[Proof]) -> bool:
    return all(p.title == "Skills" or p.id.startswith("node:skill-area:") for p in proofs)


def unsupported(text: str, proofs: Iterable[Proof], known: str = "") -> str:
    """Why the evidence does not back the text, or nothing when it does."""
    proofs = list(proofs)
    source = " | ".join(f"{p.title} | {p.text}" for p in proofs) + f" | {known}"
    if extra := numbers(text) - numbers(source):
        return "number: " + ", ".join(sorted(extra))
    # A result has to come from a statement the owner approved. Old figures live on in old READMEs.
    approved = " | ".join(p.text for p in proofs if p.kind in ("fact", "graph"))
    if extra := figures(text) - {n for n in numbers(approved)}:
        return "result without an approved fact: " + ", ".join(sorted(extra))
    whole = flat(source)
    if (praise := _INFLATED.search(text)) and flat(praise[0]) not in whole:
        return f"praise that the evidence does not contain: {praise[0]}"
    if _PERSONAL.search(text) and not any(p.kind in _OWN_WORK for p in proofs):
        return "says who did it, but cites only a description: cite approved evidence, or describe the project without I or we"
    if _only_listed(proofs) and not re.search(r"(?i)\blist", text):
        return "only the skills list is cited: cite a project or job that uses it, or say that it is on my skills list"
    if (denied := _DENIAL.search(text)) and flat(denied[0]) not in whole:
        return "a denial: missing evidence proves nothing. Say what the evidence does show, with the project as the subject instead of I or we"
    if _NEGATIVE.search(text) and not _NEGATIVE.search(" " + whole):
        return "a denial that the evidence does not contain: say what the evidence does show"
    if extra := {n for n in names(text) if n not in whole}:
        return "name: " + ", ".join(sorted(extra))
    return ""


_AWARD = re.compile(
    r"(?i)\b(?:w[io]n|wins|winn\w+|award\w*|prize\w*|(?:semi-?)?final(?:s|ists?)|runners?-up|(?:first|second|third|1st|2nd|3rd) place"
    r"|top \d+ ?(?:%|percent|worldwide|globally|at|in|of))(?!\w)"
)
_ANY_EVENT = set("hackathon championship challenge competition contest international global national award prize place".split())


def wrong_winner(text: str, proofs: Iterable[Proof], projects: Iterable[str], events: Iterable[str]) -> str:
    """"TideWatch won the Harbour Prize" needs one approved text that names both. Two true facts can add up to a
    false one: a prize, and a project that has nothing to do with it."""
    if not _AWARD.search(text):
        return ""
    said = flat(text)
    marks = {w for e in events for w in re.findall(r"[a-z]{4,}", flat(e)) if w not in _ANY_EVENT and re.search(rf"\b{w}\b", said)}
    # A path or a list puts names side by side without saying that they belong together.
    texts = [flat(f"{p.title} | {p.text}") for p in proofs if p.kind in ("fact", "graph") and not p.id.startswith(("path:", "list:"))]
    for project in projects:
        about = [t for t in texts if flat(project) in t]
        if flat(project) in said and not any(marks & set(re.findall(r"[a-z]+", t)) if marks else _AWARD.search(t) for t in about):
            return f"says that {project} won something, but no single piece of evidence does"
    return ""


def clean(text: str) -> str:
    """The last step before a visitor sees text. Contact details and secrets never pass."""
    if find_secrets(text):
        return ""
    text = redact_contacts(plain(text))[0].replace("[email removed]", "the contact form").replace("[phone removed]", "the contact form")
    text = re.sub(r"<[^>]*>|\]\([^)]*\)|https?://\S+", "", text)
    return re.sub(r"\s+", " ", text).strip()


_SHARED = re.compile(r"(?i)\b(?:team\w*|we|our|us|pair|together|co-\w+)\b")


def team_note(lines: Iterable[tuple[str, list[Proof]]], teams: dict[str, str]) -> tuple[str, list[Proof]] | None:
    """A closing sentence for a reply that says "I" about a team project and never mentions the team."""
    lines = list(lines)
    if any(_SHARED.search(text) for text, _ in lines):
        return None
    shared = {p.entry: p for text, proofs in lines if re.search(r"\bI\b", text) for p in proofs if p.entry in teams}
    if not 1 <= len(shared) <= 3:
        return None
    # Only a fact is titled with the name of its project. Others carry the name of a video or a section.
    titles = [p.title for p in shared.values() if p.kind == "fact"]
    if len(titles) < len(shared):
        return "This was a team project." if len(shared) == 1 else "These were team projects.", list(shared.values())
    listed = " and ".join(filter(None, [", ".join(titles[:-1]), titles[-1]]))
    return f"{listed} {'was a team project' if len(titles) == 1 else 'were team projects'}.", list(shared.values())


def share_credit(text: str, proofs: list[Proof], teams: dict[str, str]) -> str:
    """A team project is never "I built it", whatever a model wrote. When its evidence was only read in a source,
    nobody said who did what, so no part of it is "I" either."""
    shared = [p for p in proofs if p.entry in teams]
    for project in {p.title for p in shared}:
        made = rf"(?<!and )\bI ((?:built|created|made|developed|designed) (?:an? |the )?(?:\*\*)?{re.escape(project)}\b)"
        text = re.sub(made, r"My team and I \1", text)
    mine = any(p.author == "owner" and p.kind in ("fact", "code", "notebook", "repository") for p in proofs)
    if any(p.author == "source" for p in shared) and not mine:

        def we(found: re.Match[str]) -> str:
            first = re.search(r"(?:^|[.!?] )$", found.string[: found.start()])
            return ("We" if first else "we") + {"am": " are", "was": " were"}.get(found[1], "")

        text = re.sub(r"(?<!and )\bI\b(?: (am|was)\b)?", we, text)
    return text
