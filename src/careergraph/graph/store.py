"""CareerGraph in Neo4j: people, projects, skills and sources, the evidence for them, and vectors.

    python -m careergraph.graph.store GRAPH.json --cache FOLDER

    (:Entity)-[typed relation {evidence}]->(:Entity)      what is linked to what, and why
    (:Evidence)-[:ABOUT]->(:Entity)                       the text behind it
    (:Entity)-[:IN_GROUP]->(:Community)                   groups of related work, with summaries

One vector index and one word index cover the text. Cached answers and visit counts live here too.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import ssl
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import certifi
from neo4j import GraphDatabase, ManagedTransaction, NotificationMinimumSeverity

from careergraph.providers import DIMENSIONS, Usage

# Relations between entities. The other two kinds tie evidence and groups to them.
LINK = "!ABOUT&!IN_GROUP"

SCHEMA = [
    "CREATE CONSTRAINT entity_id IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT evidence_id IF NOT EXISTS FOR (n:Evidence) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT community_id IF NOT EXISTS FOR (n:Community) REQUIRE n.id IS UNIQUE",
    "CREATE CONSTRAINT answer_key IF NOT EXISTS FOR (n:CachedAnswer) REQUIRE n.key IS UNIQUE",
    "CREATE CONSTRAINT visit_key IF NOT EXISTS FOR (n:Visit) REQUIRE n.key IS UNIQUE",
    *(
        f"CREATE VECTOR INDEX {label.lower()}_vector IF NOT EXISTS FOR (n:{label}) ON (n.vector) "
        f"OPTIONS {{indexConfig: {{`vector.dimensions`: {DIMENSIONS}, `vector.similarity_function`: 'cosine'}}}}"
        for label in ("Entity", "Evidence")
    ),
    "CREATE FULLTEXT INDEX words IF NOT EXISTS FOR (n:Entity|Evidence) ON EACH [n.name, n.other_names, n.description, n.title, n.text] "
    "OPTIONS {indexConfig: {`fulltext.analyzer`: 'english'}}",
]


@dataclass(frozen=True)
class Entity:
    id: str
    type: str
    name: str
    description: str = ""
    when: str = ""
    entry: str = ""
    team: str = ""
    community: str = ""


@dataclass(frozen=True)
class Proof:
    """A piece of evidence, with how close it is to the question."""

    id: str
    kind: str
    title: str
    text: str
    url: str = ""
    entry: str = ""
    author: str = "owner"
    place: str = ""
    about: tuple[str, ...] = ()
    score: float = 0.0
    # For an overview: the cards that go with it, as JSON.
    cards: str = ""


@dataclass
class Subgraph:
    entities: dict[str, Entity] = field(default_factory=dict)
    links: list[tuple[str, str, str]] = field(default_factory=list)


def label(kind: str) -> str:
    return "".join(w.capitalize() for w in kind.split())


# Only these leave the database. A whole node would bring its 1,536-number vector along.
ENTITY = "{" + ", ".join(f".{f}" for f in Entity.__dataclass_fields__) + "}"
PROOF = "{.id, .kind, .title, .text, .url, .entry, .author, .place, .cards}"


def _entity(node: dict[str, Any]) -> Entity:
    return Entity(**{f: v or "" for f, v in node.items()})


def _proof(node: dict[str, Any], about: list[str], score: float = 0.0) -> Proof:
    return Proof(**{f: v or "" for f, v in node.items()}, about=tuple(about), score=score)


def secured(uri: str) -> tuple[str, dict[str, Any]]:
    """The address and the certificates to check it with. An address with "+s" promises a checked, encrypted
    connection. The computer's own list can lack the issuer of Aura's certificate, as on a fresh Windows, so
    Mozilla's list is added to it. The driver takes a list only with the plain form of the address."""
    scheme, _, rest = uri.partition("://")
    if scheme not in ("neo4j+s", "bolt+s"):
        return uri, {}
    context = ssl.create_default_context()  # checks the certificate and the host's name
    context.load_verify_locations(certifi.where())
    return f"{scheme.removesuffix('+s')}://{rest}", {"encrypted": True, "ssl_context": context}


class GraphStore:
    def __init__(self, uri: str, user: str, password: str) -> None:
        address, security = secured(uri)
        self._driver = GraphDatabase.driver(
            address,
            **security,
            auth=(user, password),
            connection_timeout=8,
            max_transaction_retry_time=6,
            # A sleeping server finds its old connections cut, so one that rested is tested before it is used.
            liveness_check_timeout=20,
            max_connection_lifetime=600,
            notifications_min_severity=NotificationMinimumSeverity.OFF,
        )

    def close(self) -> None:
        self._driver.close()

    def _run(self, query: str, /, **values: Any) -> list[Any]:
        return self._driver.execute_query(query, values).records  # type: ignore[arg-type]

    # Loading

    def create(self) -> None:
        for statement in SCHEMA:
            self._run(statement)
        self._run("CALL db.awaitIndexes(60)")

    def load(self, graph: dict[str, Any], vectors: dict[str, list[float]]) -> None:
        """Replace the whole graph in one transaction, so a visitor never sees half of it."""
        centres = entity_vectors(graph, vectors)
        entities = [
            {k: e.get(k) or "" for k in ("id", "type", "name", "description", "when", "entry", "team", "community")}
            | {"other_names": ", ".join(e["aliases"]), "links": json.dumps(e["links"]), "vector": centres.get(e["id"]), "label": label(e["type"]), "rank": e.get("rank") or 99}
            for e in graph["entities"]
        ]
        evidence = [
            {k: v for k, v in e.items() if k != "source"} | {"vector": vectors.get(e["id"]), "cards": json.dumps(e["cards"]) if e.get("cards") else ""}
            for e in graph["evidence"]
        ]
        groups = [{k: g[k] for k in ("id", "name", "summary", "members", "evidence")} for g in graph["communities"]]

        def replace(tx: ManagedTransaction) -> None:
            tx.run("MATCH (n:Entity|Evidence|Community|CachedAnswer|Meta) DETACH DELETE n").consume()
            for start in range(0, len(entities), 100):
                tx.run("UNWIND $rows AS row CREATE (n:Entity) SET n = row {.*, label: null}, n:$(row.label)", rows=entities[start : start + 100]).consume()
            for start in range(0, len(evidence), 100):
                tx.run(
                    """UNWIND $rows AS row CREATE (n:Evidence) SET n = row {.*, about: null}
                       WITH n, row UNWIND row.about AS id MATCH (e:Entity {id: id}) CREATE (n)-[:ABOUT]->(e)""",
                    rows=evidence[start : start + 100],
                ).consume()
            tx.run(
                """UNWIND $rows AS row MATCH (a:Entity {id: row.from}), (b:Entity {id: row.to})
                   CREATE (a)-[r:$(row.type)]->(b) SET r.evidence = row.evidence, r.note = row.note""",
                rows=graph["relations"],
            ).consume()
            tx.run(
                """UNWIND $rows AS row CREATE (c:Community {id: row.id, name: row.name, summary: row.summary, evidence: row.evidence})
                   WITH c, row UNWIND row.members AS id MATCH (e:Entity {id: id}) CREATE (e)-[:IN_GROUP]->(c)""",
                rows=groups,
            ).consume()
            tx.run("CREATE (:Meta {version: $version, name: $name})", version=graph["version"], name=graph["name"]).consume()

        with self._driver.session() as session:
            session.execute_write(replace)

    # Reading

    def meta(self) -> dict[str, Any]:
        """The version, whose graph this is, their links, the names people ask about and which projects are shared."""
        row = self._run(
            """MATCH (m:Meta), (p:Person) OPTIONAL MATCH (e:Entity) WHERE e.type IN ['Project', 'Job', 'Achievement', 'Organization']
               RETURN m.version AS version, m.name AS name, p.description AS about, p.links AS links, collect(e.name) AS known,
                      collect(CASE WHEN e.team =~ '(?i)(team|pair).*' THEN [e.entry, e.team] END) AS teams"""
        )[0]
        return dict(row) | {"links": [link["label"] for link in json.loads(row["links"])], "teams": dict(row["teams"])}

    def near(self, vector: list[float], limit: int) -> tuple[list[tuple[str, float]], list[tuple[str, float]]]:
        """The evidence and the entities closest in meaning."""
        found = []
        for name, index in (("Evidence", "evidence_vector"), ("Entity", "entity_vector")):
            rows = self._run(
                f"CYPHER 25 MATCH (n:{name}) SEARCH n IN (VECTOR INDEX {index} FOR $vector LIMIT {int(limit)}) SCORE AS score "
                "RETURN n.id AS id, score ORDER BY score DESC",
                vector=vector,
            )
            found.append([(r["id"], r["score"]) for r in rows])
        return found[0], found[1]

    def words(self, question: str, limit: int) -> tuple[list[tuple[str, float]], list[tuple[str, float]]]:
        """The evidence and the entities that share words with the question."""
        # Only letters, digits and a few signs reach the query language of the index.
        query = " ".join(re.findall(r"[\w+#]+", question.replace("+", r"\+")))
        query = re.sub(r"\b(AND|OR|NOT|TO)\b", lambda m: m[1].lower(), query)
        if not query.strip():
            return [], []
        rows = self._run(
            """CALL db.index.fulltext.queryNodes('words', $query, {limit: $limit}) YIELD node, score
               RETURN node.id AS id, node:Entity AS entity, score ORDER BY score DESC""",
            query=query,
            limit=limit * 2,
        )
        return tuple([(r["id"], r["score"]) for r in rows if r["entity"] == kind][:limit] for kind in (False, True))  # type: ignore[return-value]

    def about(self, evidence: list[str]) -> dict[str, list[str]]:
        rows = self._run("MATCH (e:Evidence)-[:ABOUT]->(n:Entity) WHERE e.id IN $ids RETURN e.id AS id, collect(n.id) AS about", ids=evidence)
        return {r["id"]: r["about"] for r in rows}

    def around(self, seeds: list[str]) -> Subgraph:
        """Everything within two steps of the seeds. The person links to everything, so no path runs through them."""
        rows = self._run(
            f"""MATCH (s:Entity) WHERE s.id IN $seeds
                OPTIONAL MATCH (s)-[:{LINK}]-(m:Entity) WHERE NOT m:Person AND NOT m:SkillArea
                WITH collect(DISTINCT s) + collect(DISTINCT m) AS near
                UNWIND near AS a WITH DISTINCT a
                MATCH (a)-[r:{LINK}]-(b:Entity)
                WITH DISTINCT r, startNode(r) AS s, endNode(r) AS e
                RETURN s {ENTITY} AS start, type(r) AS type, e {ENTITY} AS end""",
            seeds=seeds,
        )
        found = Subgraph()
        for r in rows:
            for node in (r["start"], r["end"]):
                found.entities.setdefault(node["id"], _entity(node))
            found.links.append((r["start"]["id"], r["type"], r["end"]["id"]))
        return found

    def evidence(self, vector: list[float] | None, ids: list[str], entities: list[str], limit: int = 90) -> list[Proof]:
        """The named evidence, and what else is about these entities, closest to the question first."""
        rows = self._run(
            """MATCH (e:Evidence) WHERE e.id IN $ids OR EXISTS { MATCH (e)-[:ABOUT]->(n:Entity) WHERE n.id IN $entities }
               WITH e, CASE WHEN $vector IS NULL THEN 0.0 ELSE coalesce(vector.similarity.cosine(e.vector, $vector), 0.0) END AS score ORDER BY e.id IN $ids DESC, score DESC LIMIT $limit
               RETURN e PROOF AS e, score, [(e)-[:ABOUT]->(n) | n.id] AS about""".replace("PROOF", PROOF),
            ids=ids,
            entities=entities,
            vector=vector,
            limit=limit,
        )
        return [_proof(r["e"], r["about"], r["score"]) for r in rows]

    def proofs(self, ids: list[str]) -> list[Proof]:
        rows = self._run(f"MATCH (e:Evidence) WHERE e.id IN $ids RETURN e {PROOF} AS e, [(e)-[:ABOUT]->(n) | n.id] AS about", ids=ids)
        found = {r["e"]["id"]: _proof(r["e"], r["about"]) for r in rows}
        return [found[i] for i in ids if i in found]

    def entities(self, ids: Iterable[str]) -> list[Entity]:
        rows = self._run(f"MATCH (n:Entity) WHERE n.id IN $ids AND NOT n:Person RETURN n {ENTITY} AS n ORDER BY n.rank, n.id", ids=list(ids))
        return [_entity(r["n"]) for r in rows]

    def overviews(self) -> list[tuple[list[str], Proof]]:
        """The owner's short answers, each with the phrases people use to ask for it."""
        rows = self._run(f"MATCH (e:Evidence {{place: 'Overview'}}) RETURN e {PROOF} AS e, e.other_names AS ask, [(e)-[:ABOUT]->(n) | n.id] AS about ORDER BY e.id")
        return [(r["ask"].split(", "), _proof(r["e"], r["about"])) for r in rows]

    def approved(self, entries: list[str]) -> list[Proof]:
        """Every approved fact about these projects and jobs, so nothing about who did what is missed."""
        rows = self._run(
            f"""MATCH (e:Evidence {{kind: 'fact'}}) WHERE e.entry IN $entries AND e.entry <> ''
                RETURN e {PROOF} AS e, [(e)-[:ABOUT]->(n) | n.id] AS about ORDER BY e.entry, e.id""",
            entries=entries,
        )
        return [_proof(r["e"], r["about"]) for r in rows]

    def find(self, name: str) -> Entity | None:
        """The entity with this name, exactly or as the closest match in the word index."""
        rows = self._run(
            f"""MATCH (n:Entity) WHERE toLower(n.name) = toLower($name) OR toLower($name) IN split(toLower(n.other_names), ', ')
               WITH n ORDER BY COUNT {{ (n)--() }} DESC LIMIT 1 RETURN n {ENTITY} AS n""",
            name=name.strip(),
        )
        if rows:
            return _entity(rows[0]["n"])
        _, close = self.words(name, 5)
        rows = self._run(f"MATCH (n:Entity {{id: $id}}) RETURN n {ENTITY} AS n", id=close[0][0]) if close else []
        return _entity(rows[0]["n"]) if rows else None

    def neighbours(self, entity: str) -> list[tuple[str, bool, Entity, list[str]]]:
        """Each relation of an entity: its type, whether it points outward, the other end and the evidence."""
        rows = self._run(
            f"""MATCH (n:Entity {{id: $id}})-[r:{LINK}]-(m:Entity)
                WITH n, r, m ORDER BY type(r), m.when DESC, m.name
                RETURN type(r) AS type, startNode(r) = n AS outward, m {ENTITY} AS m, r.evidence AS evidence""",
            id=entity,
        )
        return [(r["type"], r["outward"], _entity(r["m"]), r["evidence"] or []) for r in rows]

    def paths(self, start: str, end: str) -> list[tuple[list[Entity], list[str], list[str]]]:
        """The shortest ways from one entity to another: the entities, the relations and the evidence."""
        rows = self._run(
            f"""MATCH (a:Entity {{id: $start}}), (b:Entity {{id: $end}})
                MATCH p = SHORTEST 4 (a)-[:{LINK}]-{{1,4}}(b)
                WHERE none(n IN nodes(p)[1..-1] WHERE n:Person OR n:SkillArea)
                RETURN [n IN nodes(p) | n {ENTITY}] AS nodes, [r IN relationships(p) | type(r)] AS types,
                       reduce(all = [], r IN relationships(p) | all + r.evidence[..2]) AS evidence""",
            start=start,
            end=end,
        )
        return [([_entity(n) for n in r["nodes"]], r["types"], r["evidence"]) for r in rows]

    def listing(self, kind: str, linked_to: str = "") -> list[Entity]:
        """Entities of one type, the owner's main work first, then the newest. Work that uses a kind of the other entity counts as linked to it."""
        rows = self._run(
            f"""MATCH (n:Entity {{type: $kind}})
                WHERE $other = '' OR EXISTS {{ MATCH (n)-[:{LINK}]-(:Entity {{id: $other}}) }}
                   OR EXISTS {{ MATCH (n)-[:USES]->(:Entity)-[:KIND_OF]->{{1,3}}(:Entity {{id: $other}}) }}
                WITH n ORDER BY n.rank, n.team <> '' DESC, right(n.when, 4) DESC, n.name LIMIT 60 RETURN n {ENTITY} AS n""",
            kind=kind,
            other=linked_to,
        )
        return [_entity(r["n"]) for r in rows]

    def groups(self) -> list[dict[str, Any]]:
        rows = self._run("MATCH (c:Community) RETURN c.name AS name, c.summary AS summary, c.evidence AS evidence, COUNT { (c)--() } AS size ORDER BY size DESC")
        return [dict(r) for r in rows]

    # Answers, visits and usage

    def cached(self, key: str) -> dict[str, Any] | None:
        rows = self._run("MATCH (n:CachedAnswer {key: $key}) RETURN n.answer AS answer", key=key)
        return json.loads(rows[0]["answer"]) if rows else None

    def remember(self, key: str, answer: dict[str, Any]) -> None:
        self._run("MERGE (n:CachedAnswer {key: $key}) SET n.answer = $answer, n.made = datetime()", key=key, answer=json.dumps(answer, ensure_ascii=False))

    def count_visit(self, visitor: str) -> tuple[int, int]:
        """Count one question. Returns today's totals for this visitor and for everyone."""
        row = self._run(
            """OPTIONAL MATCH (old:Visit) WHERE old.day < date() DETACH DELETE old
               WITH count(*) AS gone MERGE (v:Visit {key: toString(date()) + $visitor})
               ON CREATE SET v.day = date(), v.questions = 1 ON MATCH SET v.questions = v.questions + 1
               WITH v MATCH (all:Visit) RETURN v.questions AS mine, sum(all.questions) AS everyone""",
            visitor=visitor,
        )[0]
        return row["mine"], row["everyone"]

    def log_calls(self, calls: list[tuple[str, Usage]]) -> None:
        self._run(
            "UNWIND $rows AS row CREATE (c:ModelCall) SET c = row, c.at = datetime()",
            rows=[{"purpose": p, "model": u.model, "input": u.input_tokens, "output": u.output_tokens, "ms": u.ms} for p, u in calls],
        )

    def wake(self) -> None:
        """A small write, so a free database counts as used, and old records go."""
        self._run("MERGE (n:Wake) SET n.at = datetime()")
        self._run("MATCH (n:ModelCall) WHERE n.at < datetime() - duration('P60D') DETACH DELETE n")
        self._run("MATCH (n:CachedAnswer) WHERE n.made < datetime() - duration('P60D') DETACH DELETE n")


def entity_vectors(graph: dict[str, Any], vectors: dict[str, list[float]]) -> dict[str, list[float]]:
    """An entity means what its evidence says, so its vector is the average of theirs.

    Evidence about few things counts more than a long list that only mentions it.
    """
    totals: dict[str, list[float]] = {}
    for item in graph["evidence"]:
        if item["id"] not in vectors:
            continue
        weight = 1 / len(item["about"]) if item["about"] else 0
        for entity in item["about"]:
            total = totals.setdefault(entity, [0.0] * len(vectors[item["id"]]))
            totals[entity] = [t + weight * v for t, v in zip(total, vectors[item["id"]], strict=True)]
    result = {}
    for entity, total in totals.items():
        length = math.sqrt(sum(v * v for v in total)) or 1
        result[entity] = [v / length for v in total]
    return result


def main() -> None:
    from careergraph.graph.build import embed
    from careergraph.settings import Settings

    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("graph", type=Path)
    parser.add_argument("--cache", type=Path, required=True)
    args = parser.parse_args()
    settings = Settings.from_environment()
    graph = json.loads(args.graph.read_text(encoding="utf-8"))
    vectors, new = embed(settings.embedder(timeout=60), args.cache, {e["id"]: (e["title"], e["text"]) for e in graph["evidence"]})
    store = settings.store()
    store.create()
    store.load(graph, vectors)
    print(f"loaded {len(graph['entities'])} entities, {len(graph['relations'])} relations and {len(graph['evidence'])} pieces of evidence; {new} new vectors")
    store.close()


if __name__ == "__main__":
    main()
