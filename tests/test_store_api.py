"""The Neo4j store and the web API. They need TEST_NEO4J_URI, a database that may be wiped."""

import json
import logging
import os
import re
import unittest
from typing import Any

try:
    from fastapi.testclient import TestClient

    from careergraph.agents.pipeline import Pipeline
    from careergraph.api import create_app
    from careergraph.graph.search import GraphSearch
    from careergraph.graph.store import GraphStore, entity_vectors
    from careergraph.providers import ProviderError
    from careergraph.settings import Settings
    from tests.standins import FakeEmbedder, FakeLLM, sample_graph
except ImportError as error:
    raise unittest.SkipTest(f"a package of the service is not installed: {error.name}") from None

URI = os.environ.get("TEST_NEO4J_URI", "")
ORIGIN = "http://localhost:4321"
ALLOW = {"verdict": "allow", "question": "How good are the tides?", "language": "English"}
WRITTEN = {"lines": [{"kind": "text", "text": "Tides within 4.1 cm.", "claims": ["C1"]}], "show": [], "next": []}


def good(seen: str) -> list[dict[str, Any]]:
    label = re.findall(r"(E\d+) \[TideWatch; approved[^\]]*\] Predicts", seen)[0]
    claim = {"text": "We predict tides with an error of 4.1 cm.", "evidence": [{"label": label, "quote": "an error of 4.1 cm"}]}
    return [{"name": "submit_answer", "args": {"claims": [claim], "not_covered": ""}}]


class VectorTests(unittest.TestCase):
    def test_a_node_means_what_its_evidence_says(self) -> None:
        graph = {"evidence": [{"id": "a", "about": ["n", "m"]}, {"id": "b", "about": ["n"]}]}
        found = entity_vectors(graph, {"a": [1.0, 0.0], "b": [0.0, 1.0]})
        self.assertEqual(found["m"], [1.0, 0.0])
        self.assertGreater(found["n"][1], found["n"][0])
        self.assertAlmostEqual(sum(v * v for v in found["n"]), 1)


@unittest.skipUnless(URI, "TEST_NEO4J_URI is not set")
class StoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        logging.disable(logging.WARNING)
        cls.addClassCleanup(logging.disable, logging.NOTSET)
        cls.store = GraphStore(URI, os.environ.get("TEST_NEO4J_USER", "neo4j"), os.environ["TEST_NEO4J_PASSWORD"])
        cls.addClassCleanup(cls.store.close)
        cls.store.create()
        cls.graph, cls.embedder = sample_graph(), FakeEmbedder()
        cls.vectors = dict(zip([e["id"] for e in cls.graph["evidence"]], cls.embedder.embed_texts([(e["title"], e["text"]) for e in cls.graph["evidence"]]), strict=True))

    def setUp(self) -> None:
        self.store._run("MATCH (n:Visit|ModelCall|Wake) DETACH DELETE n")
        self.store.load(self.graph, self.vectors)
        self.store._run("CALL db.index.fulltext.awaitEventuallyConsistentIndexRefresh()")

    def ask(self, question: str, *replies: Any, origin: str = ORIGIN, **settings: Any) -> Any:
        self.models = [FakeLLM(*([r] if r else [])) for r in (replies or (ALLOW, good, WRITTEN))]
        config = Settings("", allowed_origins=(ORIGIN,), salt="s", **settings)
        client = TestClient(create_app(config, Pipeline(self.store, self.embedder, *self.models)))
        return client.post("/ask", json={"question": question}, headers={"origin": origin})

    def last(self, reply: Any) -> dict[str, Any]:
        return json.loads(reply.text.splitlines()[-1])

    def test_loading_twice_gives_the_same_graph(self) -> None:
        self.store.load(self.graph, self.vectors)
        count = self.store._run("MATCH (e:Entity) WITH count(e) AS e MATCH ()-[r:!ABOUT&!IN_GROUP]->() RETURN e, count(r) AS r")[0]
        self.assertEqual((count["e"], count["r"]), (len(self.graph["entities"]), len(self.graph["relations"])))

    def test_search_joins_meaning_words_and_links(self) -> None:
        found = GraphSearch(self.store, self.embedder).search("tides")
        self.assertIn("tide", (found.proofs[0].title + found.proofs[0].text).lower())
        self.assertIn("TideWatch", [e.name for e in found.entities])

    def test_odd_characters_do_not_break_the_word_index(self) -> None:
        for text in ('C++ AND "x', "a:b OR (", "tides~ *?[", "NOT", "   ", "!!!"):
            with self.subTest(text):
                self.store.words(text, 5)

    def test_nodes_paths_and_lists(self) -> None:
        tides, api = self.store.find("tidewatch"), self.store.find("FastAPI")
        assert tides and api
        self.assertIn(("USES", True, "FastAPI"), [(k, o, e.name) for k, o, e, _ in self.store.neighbours(tides.id)])
        path = self.store.paths(tides.id, api.id)[0]
        self.assertEqual(([e.name for e in path[0]], path[1]), (["TideWatch", "FastAPI"], ["USES"]))
        self.assertEqual([e.name for e in self.store.listing("Project", api.id)], ["TideWatch"])
        self.assertEqual(self.store.listing("Project", "nothing"), [])

    def test_an_overview_brings_its_phrases_cards_and_nodes(self) -> None:
        [(phrases, proof)] = self.store.overviews()
        self.assertIn("experience", phrases)
        self.assertEqual(json.loads(proof.cards), {"jobs": ["EXP-1"]})
        found = self.store.entities(proof.about)
        self.assertTrue(found)
        self.assertNotIn("Person", {e.type for e in found})

    def test_the_answer_streams_after_the_steps(self) -> None:
        reply = self.ask("How good are the tides?")
        lines = [json.loads(x) for x in reply.text.splitlines()]
        self.assertEqual([x.get("agent") for x in lines], ["guard", "graph", "graph", "writer", None])
        self.assertEqual(lines[-1]["answer"]["text"][0]["text"], "Tides within 4.1 cm.")
        self.assertIn("Pair project", self.models[1].seen[0])

    def test_a_repeated_question_comes_from_the_cache(self) -> None:
        first = self.last(self.ask("How good are the tides?"))
        again = self.ask("how good are the  TIDES?")
        self.assertEqual(self.last(again), first)
        self.assertEqual(self.models[0].seen, [])

    def test_other_sites_limits_and_the_off_switch(self) -> None:
        self.assertEqual(self.ask("Tides?", origin="https://elsewhere.example").status_code, 403)
        self.assertEqual(self.ask("Tides?", live=False).status_code, 503)
        self.assertEqual(self.ask("x" * 2001).status_code, 422)
        self.assertEqual(self.ask("Tides one?", visitor_limit=1).status_code, 200)
        self.assertEqual(self.ask("Tides two?", visitor_limit=1).status_code, 429)
        self.assertEqual(self.ask("Tides three?", daily_limit=2).status_code, 429)

    def test_only_the_scheduler_can_wake_the_database(self) -> None:
        def wake(secret: str, sent: str) -> int:
            client = TestClient(create_app(Settings("", salt="s", cron_secret=secret), Pipeline(self.store, self.embedder, *[FakeLLM()] * 3)))
            return client.get("/wake", headers={"authorization": sent}).status_code

        self.store._run("CREATE (:ModelCall {purpose: 'old', at: datetime() - duration('P61D')}), (:ModelCall {purpose: 'new', at: datetime()})")
        self.assertEqual([wake("", "Bearer "), wake("right", "Bearer wrong"), wake("right", "")], [401, 401, 401])
        self.assertEqual(self.store._run("MATCH (n:Wake) RETURN count(n) AS n")[0]["n"], 0)
        self.assertEqual(wake("right", "Bearer right"), 200)
        self.assertEqual(self.store._run("MATCH (n:Wake) RETURN count(n) AS n")[0]["n"], 1)
        self.assertEqual([r["p"] for r in self.store._run("MATCH (n:ModelCall) RETURN n.purpose AS p")], ["new"])

    def test_a_failure_ends_the_stream_and_is_not_cached(self) -> None:
        self.assertEqual(self.last(self.ask("Tides?", ProviderError("fake: HTTP 429"), None, None)), {"error": "busy"})
        self.assertIn("answer", self.last(self.ask("Tides?")))


if __name__ == "__main__":
    unittest.main()
