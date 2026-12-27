"""Reads cloned repositories into evidence: from GitHub, from another host, or private ones.

Only files the owner committed to are read, and only their current content. A file with
a secret is skipped whole. Every excerpt of a public repository links to its lines at
the commit that was read.
"""

from __future__ import annotations

import ast
import json
import re
import subprocess
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path

from careergraph.ingest.gate import find_secrets
from careergraph.sources.evidence import Cleaner, Evidence, Source, evidence_id

# A data folder describes what others collected, which reads like the owner's own work.
SKIP = re.compile(r"(^|/)(node_modules|vendor|dist|build|venv|\.venv|migrations|generated|third_party|__pycache__|data|datasets?)/|\.min\.|(^|/)LICENSE", re.I)
CODE = {".py", ".js", ".jsx", ".ts", ".tsx", ".java", ".c", ".h", ".cpp", ".ino", ".dart", ".sql"}
LONGEST = 1100
# Sections about people, terms or setup say nothing about the work.
ASIDE = re.compile(r"team|contributor|author|acknowledg|licen[sc]e|contact|citation|table of contents|install|virtual env|clone|prerequisite|requirements|quick ?start|getting started|running it|support$|local development|spaces deployment|deploy steps|dockerfile|configuration notes|^troubleshooting|^important$", re.I)

# Package names in code, and the skill each one shows.
PACKAGES = {
    "torch": "PyTorch", "torchvision": "PyTorch", "tensorflow": "TensorFlow", "keras": "Keras", "sklearn": "scikit-learn",
    "cv2": "OpenCV", "ultralytics": "YOLO", "transformers": "Hugging Face Transformers", "peft": "PEFT", "trl": "TRL",
    "bitsandbytes": "bitsandbytes", "unsloth": "Unsloth", "datasets": "Hugging Face Datasets", "langchain": "LangChain",
    "langgraph": "LangGraph", "crewai": "CrewAI", "mcp": "MCP", "fastmcp": "MCP", "fastapi": "FastAPI", "flask": "Flask",
    "streamlit": "Streamlit", "gradio": "Gradio", "pandas": "Pandas", "numpy": "NumPy", "scipy": "SciPy",
    "matplotlib": "Matplotlib", "seaborn": "Seaborn", "plotly": "Plotly", "pymongo": "MongoDB", "sqlite3": "SQLite",
    "mysql": "MySQL", "xgboost": "XGBoost", "nltk": "NLTK", "spacy": "spaCy", "pygame": "Pygame", "selenium": "Selenium",
    "mlflow": "MLflow", "nibabel": "NiBabel", "albumentations": "Albumentations", "openai": "OpenAI API",
    "google.generativeai": "Google Gemini", "google.genai": "Google Gemini", "ollama": "Ollama", "whisper": "Whisper",
    "next": "Next.js", "react": "React", "flagsmith": "Flagsmith", "@anthropic-ai/sdk": "Claude API", "tailwindcss": "Tailwind CSS",
    "networkx": "NetworkX", "vaderSentiment": "VADER", "textblob": "TextBlob", "yfinance": "yfinance", "firebase_admin": "Firebase",
    "xarray": "xarray", "netCDF4": "NetCDF", "pytest": "pytest", "whois": "WHOIS", "timm": "timm",
}
LANGUAGES = {".py": "Python", ".ipynb": "Python", ".js": "JavaScript", ".jsx": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript",
             ".java": "Java", ".c": "C", ".cpp": "C++", ".ino": "C++", ".dart": "Dart", ".sql": "SQL"}


AI = re.compile(r"\b(claude|copilot|codex|cursor|devin|gemini|aider)\b", re.I)


def _git(folder: Path, *args: str) -> str:
    run = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, check=True, timeout=120)
    return run.stdout.decode("utf-8", "replace")


def authorship(folder: Path, owner: tuple[str, ...]) -> tuple[int, int, dict[str, str], set[str]]:
    """The owner's commits, all commits, who wrote each file, and the other authors' names."""
    counts: dict[str, Counter[bool]] = defaultdict(Counter)
    mine = total = 0
    others: set[str] = set()
    is_mine = False
    for line in _git(folder, "log", "--no-renames", "--name-only", "--format=\x01%an\x02%ae").splitlines():
        if line.startswith("\x01"):
            name, email = line[1:].split("\x02")
            is_mine = any(o.lower() in f"{name} {email}".lower() for o in owner)
            total += 1
            mine += is_mine
            if not is_mine:
                others.add(name)
        elif line:
            counts[line][is_mine] += 1
    who = {p: "owner" if not c[False] else "shared" if c[True] else "team" for p, c in counts.items()}
    return mine, total, who, others


def _markdown(text: str) -> Iterator[tuple[str, int, int, str]]:
    """Sections of a Markdown file as heading, first line, last line and text."""
    heading, start, block = "", 1, []
    fenced = False
    # Settings at the top, as in a Hugging Face space, are not text. Line numbers stay the same.
    text = re.sub(r"\A---\n.*?\n---(?:\n|\Z)", lambda m: "\n" * m[0].count("\n"), text, flags=re.S)
    for number, line in enumerate([*text.splitlines(), "# "], start=1):
        fenced ^= line.lstrip().startswith("```")
        if not fenced and re.match(r"#{1,4}\s", line):
            if len("".join(block).strip()) > 60 and not ASIDE.search(heading):
                yield heading, start, number - 1, "\n".join(block)
            heading, start, block = line.lstrip("# ").strip(), number, []
        elif not re.match(r"\s*(!\[|\[!\[|<img|<p|</p|<div|</div|---)", line):
            block.append(line)


def _python(text: str) -> Iterator[tuple[str, int, int, str]]:
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError):
        yield from _windows(text)
        return
    lines = text.splitlines()
    if doc := ast.get_docstring(tree):
        yield "module", 1, doc.count("\n") + 1, doc
    for node in tree.body:
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) and node.end_lineno:
            yield node.name, node.lineno, node.end_lineno, "\n".join(lines[node.lineno - 1 : node.end_lineno])


def _windows(text: str, size: int = 45) -> Iterator[tuple[str, int, int, str]]:
    lines = text.splitlines()
    for start in range(0, len(lines), size):
        yield "", start + 1, min(start + size, len(lines)), "\n".join(lines[start : start + size])


def _notebook(text: str) -> Iterator[tuple[str, int, int, str]]:
    """Written cells and code cells. Outputs are left out, since they can be stale."""
    try:
        cells = json.loads(text).get("cells", [])
    except ValueError:
        return
    for number, cell in enumerate(cells, start=1):
        body = "".join(cell.get("source", []))
        # Kaggle puts the same first cell in every new notebook.
        if len(body.strip()) > 120 and "kaggle/python Docker image" not in body:
            yield f"cell {number}", 0, 0, re.sub(r"!\[[^\]]*\]\([^)]*\)", "", body)


def _skills(path: str, text: str) -> set[str]:
    """Skills the file shows: its language, and the packages it imports."""
    suffix = Path(path).suffix
    found = {LANGUAGES[suffix]} if suffix in LANGUAGES else set()
    names: list[str] = []
    if path.endswith("package.json"):
        try:
            data = json.loads(text)
        except ValueError:
            return found
        names = [*data.get("dependencies", {}), *data.get("devDependencies", {})]
    elif suffix in (".py", ".ipynb"):
        # In a notebook, each line of code is a quoted string.
        start = r"^\s*\"" if suffix == ".ipynb" else r"^"
        names = re.findall(start + r"\s*(?:from|import)\s+([\w.]+)", text, re.M)
    for name in names:
        parts = name.split(".")
        if skill := PACKAGES.get(name) or PACKAGES.get(".".join(parts[:2])) or PACKAGES.get(parts[0]):
            found.add(skill)
    return found


def with_ai(folder: Path) -> int:
    """How many commits name an AI assistant as co-author. A commit count alone would hide that."""
    names = _git(folder, "log", "--format=%x01%(trailers:key=Co-Authored-By,valueonly)")
    return sum(bool(AI.search(name)) for name in names.split("\x01"))


def read_repository(
    folder: Path, full_name: str, entry: str, title: str, cleaner: Cleaner, owner: tuple[str, ...], limit: int,
    site: str = "https://github.com", skip: str = "",
) -> tuple[Source, list[Evidence], list[str]]:
    """The repository, its best excerpts, and the files that were skipped with the reason. An empty site means that
    visitors cannot open it, so nothing links there. Paths that match skip are not read."""
    commit = _git(folder, "rev-parse", "HEAD").strip()
    mine, total, who, others = authorship(folder, owner)
    # A short plain handle could match an ordinary word, so only distinctive names are hidden.
    others = {o for o in others if "bot" not in o and o != "github-actions" and re.search(r"[\s\d_@-]|.{8}", o)}
    cleaner = replace(cleaner, people=(*cleaner.people, *others))
    source_id = f"repo:{full_name}"
    base = f"{site}/{full_name}" if site else ""
    skipped: list[str] = []
    skills: Counter[str] = Counter()
    found: list[tuple[float, Evidence]] = []
    for path in _git(folder, "ls-files").splitlines():
        file = folder / path
        author = who.get(path, "team")
        readme = path.lower() == "readme.md"
        if SKIP.search(path) or (skip and re.search(skip, path)) or not file.is_file() or file.stat().st_size > 12_000_000 or (author == "team" and not readme):
            continue
        text = file.read_text(encoding="utf-8", errors="replace")
        if secrets := find_secrets(text):
            skipped.append(f"{path}: {secrets[0].rule}")
            continue
        if author != "team":
            skills.update(_skills(path, text))
        suffix = file.suffix.lower()
        if suffix == ".md":
            kind, pieces, weight = "readme", _markdown(text), 3.0 if readme else 1.5
        elif suffix == ".ipynb":
            kind, pieces, weight = "notebook", _notebook(text), 1.0
        elif suffix in CODE:
            kind, pieces, weight = "code", _python(text) if suffix == ".py" else _windows(text), 1.2
        else:
            continue
        for name, first, last, piece in pieces:
            body = cleaner.clean(piece, entry)[:LONGEST]
            if len(body) < 80 or find_secrets(body):
                continue
            anchor = f"#L{first}-L{last}" if first else ""
            place = f"{path}{f', lines {first}-{last}' if first else f', {name}'}"
            name = re.sub(r"<[^>]*>|!?\[[^\]]*\]\([^)]*\)", "", name)
            name = re.sub(r"[^\w\s.,:()/&+#'-]|_{2,}", "", name).strip(" -:")
            label = f"{title}: {name}" if name and not name.startswith("cell") else title
            # Written explanations first, then longer code. Later cells and tests come last.
            score = weight + min(len(body), 900) / 900 - 0.02 * len(found) / 5 - ("test" in path.lower())
            found.append((score, Evidence(
                evidence_id(source_id, place, body), source_id, kind, label[:120], body,
                base and f"{base}/blob/{commit}/{path.replace(' ', '%20').replace('#', '%23')}{anchor}", entry, author, place,
            )))
    names = [s for s, _ in sorted(skills.items(), key=lambda s: (-s[1], s[0]))[:14]]
    best = sorted(found, key=lambda f: -f[0])
    unique = {e.text: e for _, e in reversed(best)}
    kept = [e for _, e in best if unique[e.text] is e][:limit]
    source = Source(source_id, "repository", full_name, base, entry, "", {
        "commits": total, "owner_commits": mine, "ai_commits": with_ai(folder), "commit": commit, "skills": names,
    })
    return source, kept, skipped
