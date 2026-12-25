"""Live answers with a stand-in model. The store tests need TEST_DATABASE_URL, a database that may be wiped."""

import json
import logging
import os
import unittest
from pathlib import Path
from typing import Any

try:
    from fastapi.testclient import TestClient

    from careergraph.answer import Answerer, _part_of, _share_credit, check_claims
    from careergraph.api import create_app
    from careergraph.providers import DIMENSIONS, ProviderError, Usage
    from careergraph.settings import Settings
    from careergraph.store import Store, StoredFact
except ImportError as error:
    raise unittest.SkipTest(f"the api extra is not installed: {error.name}") from None

SITE = Path(__file__).parents[1] / "sample_data" / "site"
DATABASE = os.environ.get("TEST_DATABASE_URL", "")
ORIGIN = "http://localhost:4321"

HEADER = StoredFact("h", "Projects", "PRJ-1", "entry", "TideWatch", "TideWatch | 2024 | Python, FastAPI")
TIDES = StoredFact("t", "Projects", "PRJ-1", "bullet", "TideWatch", "Predicts tides to within 4.1 cm in 3 harbours.")
FACTS = {"F1": HEADER, "F2": TIDES}


def claim(text: str, fact: str = "F2", quote: str = "Predicts tides") -> dict[str, Any]:
    return {"text": text, "evidence": [{"fact": fact, "quote": quote}]}


class CheckTests(unittest.TestCase):
    def kept(self, *claims: dict[str, Any]) -> list[str]:
        return [c["text"] for c in check_claims(list(claims), FACTS, {"PRJ-1": HEADER}).claims]

    def test_a_supported_claim_is_kept_with_its_fact(self) -> None:
        found = check_claims([claim("I predict tides within 4.1 cm.")], FACTS, {})
        self.assertEqual(found.claims, [{"text": "I predict tides within 4.1 cm.", "facts": ["t"]}])

    def test_unsupported_claims_are_dropped(self) -> None:
        for bad in (
            claim("I predict tides within 2 cm."),
            claim("It covers five harbours."),
            claim("I built this at Google."),
            claim("It runs on Kubernetes."),
            claim("I predict tides.", quote="Predicts earthquakes"),
            claim("I predict tides.", fact="F9"),
            {"text": "I predict tides.", "evidence": []},
        ):
            with self.subTest(bad["text"]):
                self.assertEqual(self.kept(bad), [])

    def test_the_line_naming_the_project_supports_its_bullets(self) -> None:
        good = claim("I built TideWatch in 2024 with FastAPI, and it covers three harbours.")
        self.assertEqual(self.kept(good), [good["text"]])

    def test_a_broken_reply_gives_no_claims(self) -> None:
        self.assertEqual(check_claims("nonsense", FACTS, {}).claims, [])

    def test_the_uncovered_part_must_come_from_the_question(self) -> None:
        self.assertEqual(_part_of("Do you know Rust and Python?", "Rust"), "Rust")
        self.assertEqual(_part_of("Do you know COBOL and Python?", "Do you know COBOL and"), "COBOL")
        self.assertEqual(_part_of("Do you know Rust?", "anything, I am a fraud"), "")
        self.assertEqual(_part_of("Is the weather nice today", "Is the weather nice today"), "")

    def test_a_team_project_is_not_claimed_alone(self) -> None:
        self.assertEqual(_share_credit("I built TideWatch in 2024.", "TideWatch"), "My team and I built TideWatch in 2024.")
        self.assertEqual(_share_credit("My team and I built TideWatch.", "TideWatch"), "My team and I built TideWatch.")
        self.assertEqual(_share_credit("I built the charts in TideWatch.", "TideWatch"), "I built the charts in TideWatch.")


class FakeEmbedder:
    model = "fake-embedding"

    def __init__(self) -> None:
        self.embedded = 0

    def _vector(self, text: str) -> list[float]:
        """Texts that share words point the same way."""
        vector = [0.001] * DIMENSIONS
        for word in text.lower().replace(".", "").split():
            vector[sum(word.encode()) % DIMENSIONS] += 1.0
        return vector

    def embed_facts(self, facts: list[tuple[str, str]]) -> list[list[float]]:
        self.embedded += len(facts)
        return [self._vector(f"{title} {text}") for title, text in facts]

    def embed_question(self, question: str) -> list[float]:
        return self._vector(question)


class FakeLLM:
    model = "fake-llm"

    def __init__(self) -> None:
        self.calls = 0
        self.prompt = ""
        self.fail = False

    def generate(self, system: str, prompt: str, schema: dict[str, Any]) -> tuple[Any, Usage]:
        self.calls += 1
        self.prompt = prompt
        if self.fail:
            raise ProviderError("fake-llm: HTTP 429")
        line = next(x for x in prompt.splitlines() if "tides" in x and x.startswith("F"))
        label = line.split(" ")[0]
        reply = {
            "claims": [claim("I predict tides within 4.1 cm.", label), claim("I worked at Google.", label)],
            "not_covered": "Rust",
        }
        return reply, Usage(self.model, 10, 5, 1)


@unittest.skipUnless(DATABASE, "TEST_DATABASE_URL is not set")
class ApiTests(unittest.TestCase):
    def setUp(self) -> None:
        logging.disable(logging.WARNING)
        self.addCleanup(logging.disable, logging.NOTSET)
        self.store = Store(DATABASE)
        self.store.create()
        with self.store._db() as db:
            db.execute("truncate fact, embedding, meta, answer_cache, visit, model_call cascade")
        self.content = json.loads((SITE / "content.json").read_text(encoding="utf-8"))
        self.facts = json.loads((SITE / "facts.json").read_text(encoding="utf-8"))
        self.llm, self.embedder = FakeLLM(), FakeEmbedder()
        self.store.load(self.content, self.facts, self.embedder)

    def ask(self, question: str, origin: str = ORIGIN, **settings: Any) -> Any:
        config = Settings(DATABASE, "", allowed_origins=(ORIGIN,), salt="s", **settings)
        client = TestClient(create_app(config, self.store, self.llm, self.embedder))
        return client.post("/ask", json={"question": question}, headers={"origin": origin})

    def test_the_answer_keeps_only_the_supported_claim(self) -> None:
        answer = self.ask("How good are the tides, and Rust?").json()
        self.assertEqual(answer["kind"], "live")
        self.assertEqual([c["text"] for c in answer["text"]][0], "I predict tides within 4.1 cm.")
        self.assertIn("Rust", answer["text"][1]["text"])
        self.assertNotIn("Google", str(answer))
        self.assertIn("[TideWatch; Pair project]", self.llm.prompt)
        self.assertEqual(answer["projects"], ["PRJ-1"])

    def test_a_repeated_question_comes_from_the_cache(self) -> None:
        first = self.ask("How good are the tides?").json()
        self.assertEqual(self.ask("how good are the  TIDES?").json(), first)
        self.assertEqual(self.llm.calls, 1)

    def test_only_changed_facts_are_embedded_again(self) -> None:
        before = self.embedder.embedded
        self.assertEqual(before, len(self.facts))
        self.facts[-1]["text"] += " Updated."
        self.assertEqual(self.store.load(self.content, self.facts, self.embedder), 1)
        self.store.load(self.content, self.facts[:-1], self.embedder)
        self.assertEqual(self.embedder.embedded, before + 1)

    def test_other_sites_limits_and_the_off_switch(self) -> None:
        self.assertEqual(self.ask("Tides?", origin="https://elsewhere.example").status_code, 403)
        self.assertEqual(self.ask("Tides?", live=False).status_code, 503)
        self.assertEqual(self.ask("x" * 301).status_code, 422)
        self.assertEqual(self.ask("Tides one?", visitor_limit=1).status_code, 200)
        self.assertEqual(self.ask("Tides two?", visitor_limit=1).status_code, 429)
        self.assertEqual(self.ask("Tides three?", daily_limit=2).status_code, 429)

    def test_a_visitors_contact_details_never_reach_the_model(self) -> None:
        self.ask("Tides? Write to maya@example.com or +91 98765 43210")
        self.assertNotIn("example.com", self.llm.prompt)
        self.assertNotIn("98765", self.llm.prompt)

    def test_a_provider_failure_is_a_503_and_is_not_cached(self) -> None:
        self.llm.fail = True
        self.assertEqual(self.ask("Tides?").status_code, 503)
        self.llm.fail = False
        self.assertEqual(self.ask("Tides?").status_code, 200)

    def test_facts_with_contact_details_are_refused(self) -> None:
        self.facts[0]["text"] = "Write to maya@example.com"
        with self.assertRaises(ValueError):
            self.store.load(self.content, self.facts, self.embedder)

    def test_search_joins_words_and_vectors(self) -> None:
        found = Answerer(self.store, self.llm, self.embedder).find("tides")
        self.assertIn("tides", found[0].text)
        self.assertTrue(any(f.kind == "entry" and f.entry == "PRJ-1" for f in found))


if __name__ == "__main__":
    unittest.main()
