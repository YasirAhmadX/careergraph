"""Parser for the profile's own LaTeX macros.

It understands the macros in the profile template (\\entry, \\lbl, \\stack, \\chk,
\\note and the status tags), not LaTeX in general. Every item keeps its line.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum

from careergraph.ingest.gate import redact_contacts


class Kind(StrEnum):
    ENTRY = "entry"
    TEXT = "text"
    BULLET = "bullet"
    ROW = "row"
    STACK = "stack"
    CHECK = "check"
    NOTE = "note"


class Status(StrEnum):
    CONFIRMED = "confirmed"
    EVIDENCE = "evidence"
    RESUME_ONLY = "resume_only"
    UNMARKED = "unmarked"


@dataclass(frozen=True)
class ProfileItem:
    """One line of the profile, as plain text."""

    line: int
    kind: Kind
    section: str
    entry: str
    label: str
    text: str
    status: Status
    working_note: bool
    cells: tuple[str, ...] = ()
    backed_numbers: frozenset[str] = frozenset()
    doubtful_numbers: frozenset[str] = frozenset()


_TAGS = ((r"\ok", Status.CONFIRMED), (r"\repo", Status.EVIDENCE), (r"\res", Status.RESUME_ONLY))
_SKIP = ("\\begin", "\\end", "\\endhead", "\\clearpage", "\\tableofcontents", "\\pagestyle",
         "\\color", "\\newif", "\\hline", "\\small")
_SYMBOLS = {r"\&": "&", r"\%": "%", r"\_": "_", r"\#": "#", r"\$": "$", "``": '"', "''": '"',
            r"\textbackslash": "\\", "---": "-", "--": "-", "~": " ", r"\quad": " ", r"\ ": " "}


def _strip_comment(line: str) -> str:
    return re.sub(r"(?<!\\)%.*", "", line)


def _argument(text: str, start: int) -> tuple[str, int]:
    """Return the {...} argument at `start` and the index after it."""
    while start < len(text) and text[start].isspace():
        start += 1
    if start >= len(text) or text[start] != "{":
        raise ValueError("expected an argument")
    depth = 0
    for i in range(start, len(text)):
        if text[i] in "{}" and text[i - 1] != "\\":
            depth += 1 if text[i] == "{" else -1
            if depth == 0:
                return text[start + 1 : i], i + 1
    raise ValueError("unbalanced braces")


def _arguments(text: str, macro: str, count: int) -> list[str]:
    position, values = text.index(macro) + len(macro), []
    for _ in range(count):
        value, position = _argument(text, position)
        values.append(value)
    return values


def _status(text: str, default: Status) -> Status:
    """The weakest tag on the line wins, so doubt is never hidden."""
    found = [s for tag, s in _TAGS if re.search(re.escape(tag) + r"(?![A-Za-z])", text)]
    return found[-1] if found else default


def numbers_in(text: str) -> frozenset[str]:
    """Figures in plain text. Years are left out, since they repeat everywhere."""
    found = (n.strip(",") for n in re.findall(r"(?<![\w.])\d[\d,]*(?:\.\d+)?", text))
    return frozenset(n for n in found if not re.fullmatch(r"(?:19|20)\d\d", n))


def _numbers_by_tag(text: str, default: Status) -> tuple[frozenset[str], frozenset[str]]:
    """Split a line's figures into backed and doubtful. A tag covers the text before it."""
    backed: set[str] = set()
    doubtful: set[str] = set()
    parts = re.split(r"(\\ok|\\repo|\\res)(?![A-Za-z])", text)
    tags = dict(_TAGS)
    for i in range(0, len(parts), 2):
        status = tags[parts[i + 1]] if i + 1 < len(parts) else default
        if status in (Status.CONFIRMED, Status.EVIDENCE):
            backed |= numbers_in(to_plain(parts[i]))
        elif status is Status.RESUME_ONLY:
            doubtful |= numbers_in(to_plain(parts[i]))
    return frozenset(backed), frozenset(doubtful)


def to_plain(text: str) -> str:
    """Turn a line of profile LaTeX into plain text. Links become `label (url)`."""
    for tag, _ in _TAGS:
        text = re.sub(re.escape(tag) + r"(?![A-Za-z])(?:\{\})?", "", text)
    text = re.sub(r"\\role\{[^{}]*\}", "", text)
    for macro in (r"\link", r"\href"):
        while macro + "{" in text:
            at = text.index(macro + "{")
            url, end = _argument(text, at + len(macro))
            label, end = _argument(text, end)
            text = f"{text[:at]}{label} ({url}){text[end:]}"
    text = re.sub(r"\\hfill|\\hline|\\\\(\[[^\]]*\])?", " ", text)
    text = text.replace(r"$\times$", "x").replace(r"\times", "x")
    text = re.sub(r"(?<!\\)\$([^$]*)(?<!\\)\$", r"\1", text)
    for source, plain in _SYMBOLS.items():
        text = text.replace(source, plain)
    while re.search(r"\\[A-Za-z]+\*?\{[^{}]*\}", text):
        text = re.sub(r"\\[A-Za-z]+\*?\{([^{}]*)\}", r"\1", text)
    text = re.sub(r"\\[A-Za-z]+\*?", "", text).replace("{", "").replace("}", "")
    return re.sub(r"\s+", " ", text).strip()


def parse_profile(source: str) -> list[ProfileItem]:
    """Read the document body into items. Contact details are already removed."""
    items: list[ProfileItem] = []
    section = entry = label = ""
    label_status, in_body, note_depth, in_header = Status.UNMARKED, False, 0, True
    pending, pending_line = "", 0

    for number, raw in enumerate(source.splitlines(), start=1):
        if r"\begin{document}" in raw:
            in_body = True
            continue
        if r"\end{document}" in raw:
            break
        line = _strip_comment(raw).strip()
        if not in_body or not line:
            continue
        if line == r"\ifnotes":
            note_depth += 1
            continue
        if line == r"\fi":
            note_depth = max(0, note_depth - 1)
            continue

        # Join lines until the braces balance.
        pending, pending_line = f"{pending} {line}".strip(), pending_line or number
        if len(re.findall(r"(?<!\\)\{", pending)) > len(re.findall(r"(?<!\\)\}", pending)):
            continue
        line, at, pending, pending_line = pending, pending_line, "", 0

        def add(kind: Kind, text: str, cells: tuple[str, ...] = ()) -> None:
            clean = redact_contacts(to_plain(text))[0]
            if clean:
                items.append(ProfileItem(at, kind, section, entry, label, clean,
                                         _status(text, label_status), note_depth > 0, cells,
                                         *_numbers_by_tag(text, label_status)))

        if line.startswith((r"\section{", r"\subsection{")):
            macro = r"\section" if line.startswith(r"\section{") else r"\subsection"
            section, entry, label, in_header = to_plain(_arguments(line, macro, 1)[0]), "", "", False
            label_status = Status.UNMARKED
        elif in_header:
            continue  # The title block holds contact details.
        elif line.startswith(r"\entry{"):
            entry, name, dates, title, extra = _arguments(line, r"\entry", 5)
            label, label_status = "", Status.UNMARKED
            add(Kind.ENTRY, f"{name} | {dates} | {title} | {extra}")
        elif line.startswith(r"\lbl{"):
            value = _arguments(line, r"\lbl", 1)[0]
            label, label_status = to_plain(value), _status(value, Status.UNMARKED)
        elif line.startswith(r"\stack{"):
            add(Kind.STACK, _arguments(line, r"\stack", 1)[0])
        elif line.startswith(r"\chk{"):
            add(Kind.CHECK, _arguments(line, r"\chk", 1)[0])
        elif line.startswith(r"\note{"):
            add(Kind.NOTE, _arguments(line, r"\note", 1)[0])
        elif line.startswith(r"\item"):
            add(Kind.BULLET, line[len(r"\item"):])
        elif line.startswith(_SKIP):
            continue
        elif re.search(r"(?<!\\)&", line):
            if r"\hline" not in line:  # The header row ends with \hline.
                cells = re.split(r"(?<!\\)&", re.sub(r"\\\\\s*$", "", line))
                add(Kind.ROW, line_from(cells), tuple(to_plain(c) for c in cells))
        else:
            add(Kind.TEXT, line)
    if pending:
        raise ValueError(f"unbalanced braces from line {pending_line}")
    return items


def line_from(cells: list[str]) -> str:
    """Join table cells into one readable line."""
    return " | ".join(c.strip() for c in cells if c.strip())
