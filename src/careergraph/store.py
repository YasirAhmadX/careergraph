"""Postgres storage: approved facts, their vectors, cached answers and usage counts.

    python -m careergraph.store content.json facts.json

loads what the exporter wrote. Only facts whose text changed are embedded again.
Needs DATABASE_URL and GEMINI_API_KEY.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from careergraph.ingest.gate import find_secrets, redact_contacts
from careergraph.providers import BATCH, DIMENSIONS, Embedder, Usage

# A few hundred rows are scanned exactly in under a millisecond, so there is no vector index.
SCHEMA = f"""
create extension if not exists vector;
create table if not exists meta (key text primary key, value jsonb not null);
create table if not exists fact (
  id text primary key, position int not null, section text not null, entry text not null,
  kind text not null, status text not null, title text not null, text text not null,
  tsv tsvector generated always as (to_tsvector('english', title || ' ' || text)) stored);
create table if not exists embedding (
  fact_id text not null references fact on delete cascade, model text not null,
  input_hash text not null, vector vector({DIMENSIONS}) not null, primary key (fact_id, model));
create table if not exists answer_cache (
  key text primary key, answer jsonb not null, made_at timestamptz not null default now());
create table if not exists visit (
  day date not null, visitor text not null, questions int not null, primary key (day, visitor));
create table if not exists model_call (
  at timestamptz not null default now(), purpose text not null, model text not null,
  input_tokens int not null, output_tokens int not null, ms int not null);
"""

# Reciprocal rank fusion: a fact ranked high by either search comes first.
SEARCH = """
with q as (
  select %(vector)s::vector as v,
         replace(plainto_tsquery('english', %(question)s)::text, '&', '|')::tsquery as t),
by_vector as (
  select e.fact_id as id, row_number() over (order by e.vector <=> q.v) as rank
  from embedding e, q where e.model = %(model)s order by e.vector <=> q.v limit 30),
by_word as (
  select f.id, row_number() over (order by ts_rank_cd(f.tsv, q.t) desc, f.position) as rank
  from fact f, q where f.tsv @@ q.t order by rank limit 30)
select f.id, f.section, f.entry, f.kind, f.title, f.text
from fact f left join by_vector v using (id) left join by_word w using (id)
where v.id is not null or w.id is not null
order by coalesce(1.0 / (60 + v.rank), 0) + coalesce(1.0 / (60 + w.rank), 0) desc, f.position
limit %(limit)s
"""


@dataclass(frozen=True)
class StoredFact:
    id: str
    section: str
    entry: str
    kind: str
    title: str
    text: str


def titles(content: dict[str, Any], facts: list[dict[str, Any]]) -> dict[str, str]:
    """A readable name for every entry, so a lone bullet still says what it is about."""
    names = {f["entry"]: f["text"].split(" | ")[0] for f in facts if f["kind"] == "entry" and f["entry"]}
    names |= {p["id"]: p["name"] for p in content["projects"]}
    return names | {j["id"]: f"{j['title']} at {j['org']}, {j['dates']}" for j in content["experience"]}


class Store:
    def __init__(self, url: str) -> None:
        self._url = url

    @contextmanager
    def _db(self) -> Iterator[psycopg.Cursor[dict[str, Any]]]:
        # No server-side prepared statements, so it also works behind a connection pooler.
        with psycopg.connect(self._url, row_factory=dict_row, prepare_threshold=None, connect_timeout=8) as db:
            with db.cursor() as cursor:
                yield cursor

    def create(self) -> None:
        with self._db() as db:
            db.execute(SCHEMA)

    def load(self, content: dict[str, Any], facts: list[dict[str, Any]], embedder: Embedder) -> int:
        """Replace the facts and embed the new or changed ones. Returns how many were embedded."""
        for fact in facts:
            if find_secrets(fact["text"]) or redact_contacts(fact["text"])[1]:
                raise ValueError(f"fact {fact['id']} holds a secret or contact detail")
        names = titles(content, facts)
        rows = [
            (f["id"], i, f["section"], f["entry"], f["kind"], f["status"], names.get(f["entry"], f["section"]), f["text"])
            for i, f in enumerate(facts)
        ]
        hashes = {r[0]: hashlib.sha256(f"{r[6]}\x1f{r[7]}".encode()).hexdigest() for r in rows}
        # Projects made with others, so an answer can share the credit.
        shared = {p["id"]: p["team"] for p in content["projects"] if p["team"].lower().startswith(("team", "pair"))}
        version = hashlib.sha256(json.dumps([rows, shared]).encode()).hexdigest()[:12]
        with self._db() as db:
            db.execute("delete from fact where id <> all(%s)", ([r[0] for r in rows],))
            db.executemany(
                """insert into fact (id, position, section, entry, kind, status, title, text)
                   values (%s, %s, %s, %s, %s, %s, %s, %s)
                   on conflict (id) do update set position = excluded.position, section = excluded.section,
                     entry = excluded.entry, kind = excluded.kind, status = excluded.status,
                     title = excluded.title, text = excluded.text""",
                rows,
            )
            for key, value in (("name", content["person"]["name"]), ("version", version), ("shared", shared)):
                db.execute(
                    "insert into meta values (%s, %s) on conflict (key) do update set value = excluded.value",
                    (key, Jsonb(value)),
                )
            db.execute("delete from answer_cache")
            db.execute("select fact_id, input_hash from embedding where model = %s", (embedder.model,))
            done = {r["fact_id"]: r["input_hash"] for r in db.fetchall()}
        todo = [r for r in rows if done.get(r[0]) != hashes[r[0]]]
        # Each batch is saved at once, so an interrupted load continues where it stopped.
        for start in range(0, len(todo), BATCH):
            batch = todo[start : start + BATCH]
            vectors = embedder.embed_facts([(r[6], r[7]) for r in batch])
            with self._db() as db:
                db.executemany(
                    """insert into embedding (fact_id, model, input_hash, vector) values (%s, %s, %s, %s::vector)
                       on conflict (fact_id, model) do update
                       set input_hash = excluded.input_hash, vector = excluded.vector""",
                    [(r[0], embedder.model, hashes[r[0]], json.dumps(v)) for r, v in zip(batch, vectors, strict=True)],
                )
        return len(todo)

    def meta(self) -> dict[str, Any]:
        with self._db() as db:
            db.execute("select key, value from meta")
            return {r["key"]: r["value"] for r in db.fetchall()}

    def search(self, question: str, vector: list[float], model: str, limit: int) -> list[StoredFact]:
        with self._db() as db:
            db.execute(SEARCH, {"question": question, "vector": json.dumps(vector), "model": model, "limit": limit})
            return [StoredFact(**r) for r in db.fetchall()]

    def headers(self, entries: list[str]) -> list[StoredFact]:
        """The line that names each job or project, with its dates and tools."""
        with self._db() as db:
            db.execute(
                """select id, section, entry, kind, title, text from fact
                   where entry = any(%s) and entry <> '' and kind = 'entry' order by position""",
                (entries,),
            )
            return [StoredFact(**r) for r in db.fetchall()]

    def cached(self, key: str) -> dict[str, Any] | None:
        with self._db() as db:
            db.execute("select answer from answer_cache where key = %s", (key,))
            row = db.fetchone()
            return row["answer"] if row else None

    def remember(self, key: str, answer: dict[str, Any]) -> None:
        with self._db() as db:
            db.execute("insert into answer_cache (key, answer) values (%s, %s) on conflict do nothing", (key, Jsonb(answer)))

    def count_visit(self, visitor: str) -> tuple[int, int]:
        """Count one question. Returns today's totals for this visitor and for everyone."""
        with self._db() as db:
            db.execute("delete from visit where day < current_date")
            db.execute(
                """insert into visit values (current_date, %s, 1)
                   on conflict (day, visitor) do update set questions = visit.questions + 1 returning questions""",
                (visitor,),
            )
            mine = db.fetchone()
            db.execute("select sum(questions)::int as n from visit")
            everyone = db.fetchone()
            return (mine or {})["questions"], (everyone or {})["n"]

    def log_call(self, purpose: str, usage: Usage) -> None:
        with self._db() as db:
            db.execute(
                "insert into model_call (purpose, model, input_tokens, output_tokens, ms) values (%s, %s, %s, %s, %s)",
                (purpose, usage.model, usage.input_tokens, usage.output_tokens, usage.ms),
            )


def main() -> None:
    from careergraph.settings import Settings

    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("content", type=Path)
    parser.add_argument("facts", type=Path)
    args = parser.parse_args()
    settings = Settings.from_environment()
    store = Store(settings.database_url)
    store.create()
    facts = json.loads(args.facts.read_text(encoding="utf-8"))
    embedded = store.load(json.loads(args.content.read_text(encoding="utf-8")), facts, settings.embedder(timeout=60))
    print(f"{len(facts)} facts loaded, {embedded} embedded")


if __name__ == "__main__":
    main()
