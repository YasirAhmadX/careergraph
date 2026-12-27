"""Building the graph from the sample person, and reading sources."""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from careergraph.graph.build import about_the_work, Graph, build
from careergraph.graph.names import canonical, key, split_list
from careergraph.sources.collect import collect
from careergraph.sources.evidence import Cleaner

try:
    import networkx  # noqa: F401
except ImportError:
    networkx = None

SAMPLE = Path(__file__).parents[1] / "sample_data"


class SourceTests(unittest.TestCase):
    def test_slides_lose_names_and_outdated_figures(self) -> None:
        slides = [e["text"] for e in collect(SAMPLE / "sources.toml")["evidence"] if e["kind"] == "slide"]
        self.assertEqual(len(slides), 4)
        self.assertNotIn("9.9", " ".join(slides))
        self.assertIn("a teammate collected the gauge data", slides[2])

    def test_a_private_document_is_quoted_without_a_link_or_names(self) -> None:
        notes = [e for e in collect(SAMPLE / "sources.toml")["evidence"] if e["kind"] == "document"]
        self.assertEqual([(e["place"], e["url"], e["author"]) for e in notes], [("Choosing a model", "", "shared"), ("What a missing reading means", "", "shared")])
        self.assertIn("a teammate suggested predicting the gap", notes[0]["text"])
        graph = json.loads((SAMPLE / "site/graph.json").read_text(encoding="utf-8"))
        node = next(e for e in graph["entities"] if e["type"] == "Document")
        self.assertEqual((node["name"], node["links"]), ("TideWatch design notes", []))
        self.assertIn(("project:tidewatch", "DESCRIBED_IN", node["id"]), {(r["from"], r["type"], r["to"]) for r in graph["relations"]})

    def test_links_with_a_name_go_too(self) -> None:
        cleaner = Cleaner(("devokafor",))
        self.assertEqual(cleaner.clean("Code at https://github.com/devokafor/tides and tests"), "Code at  and tests")

    def test_a_repository_gives_owned_code_with_exact_links(self) -> None:
        from careergraph.sources.repos import read_repository

        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)

            def git(*args: str, who: str = "Maya Fernandes") -> None:
                env = ["-c", f"user.name={who}", "-c", f"user.email={who.split()[0].lower()}@example.com", "-c", "core.autocrlf=false"]
                subprocess.run(["git", "-C", folder, *env, *args], check=True, capture_output=True)

            git("init", "-q")
            (repo / "README.md").write_text("---\ntitle: Tides\nsdk: docker\n---\n# Tides\n\n## How it works\n" + "A small model learns the gap between table and gauge. " * 3 + "\n\n## Team\nDev Okafor and Maya, two students who like the sea and numbers.\n\n## Local Development\nCreate an environment, install the packages and start the server on port 8000.\n", encoding="utf-8")
            (repo / "model.py").write_text('import torch\n\n\ndef forecast(gauge):\n    """Predict the next hour from the last day of gauge data and wind."""\n    return torch.stack(gauge).mean() + 1\n', encoding="utf-8")
            (repo / "keys.py").write_text('import pandas\napi_key = "9f8e7d6c5b4a39281706"\n', encoding="utf-8")
            git("add", ".")
            git("commit", "-qm", "one")
            (repo / "theirs.py").write_text("import flask\n\n\ndef page():\n    return 'a page that a teammate wrote for the project, not me'\n" * 2, encoding="utf-8")
            git("add", ".")
            git("commit", "-qm", "two\n\nCo-Authored-By: Claude <noreply@anthropic.com>", who="Dev Okafor")
            source, found, skipped = read_repository(repo, "maya/tides", "PRJ-1", "TideWatch", Cleaner(("Dev Okafor",)), ("Maya",), 9)
            space = read_repository(repo, "maya/tides", "", "Tides", Cleaner(), ("Maya",), 9, "https://huggingface.co/spaces", "model")[1]
            private = read_repository(repo, "maya/tides", "", "Tides", Cleaner(), ("Maya",), 9, "")
        self.assertEqual([e.url.split("/blob/")[0] for e in space], ["https://huggingface.co/spaces/maya/tides"])
        self.assertEqual({private[0].url, *(e.url for e in private[1])}, {""})
        self.assertEqual((source.details["owner_commits"], source.details["commits"]), (1, 2))
        self.assertEqual(source.details["ai_commits"], 1)
        self.assertEqual(source.details["skills"], ["PyTorch", "Python"])
        self.assertEqual(skipped, ["keys.py: assigned-secret"])
        self.assertEqual(sorted(e.place for e in found), ["README.md, lines 7-9", "model.py, lines 4-6"])
        self.assertTrue(found[0].url.startswith(f"https://github.com/maya/tides/blob/{source.details['commit']}/"))
        self.assertNotIn("Okafor", " ".join(e.text for e in found))

    def test_a_readme_with_only_settings_has_no_text(self) -> None:
        from careergraph.sources.repos import _markdown

        self.assertEqual([text for *_, text in _markdown("---\ntitle: Tides\nsdk: docker\n---") if text.strip()], [])


class NameTests(unittest.TestCase):
    def test_one_name_for_one_thing(self) -> None:
        self.assertEqual(canonical("sklearn"), "scikit-learn")
        self.assertEqual({canonical("KMeans"), canonical("k-means clustering")}, {"K-means"})
        self.assertEqual(key("Diffusion Model"), key("diffusion models"))
        self.assertNotEqual(key("C"), key("C++"))
        self.assertEqual(split_list("Azure (AKS, DevOps), SQL"), ["Azure (AKS, DevOps)", "SQL"])

    def test_the_same_thing_found_twice_is_one_node(self) -> None:
        graph = Graph()
        self.assertEqual(graph.thing("Skill", "Model Context Protocol"), graph.thing("Topic", "MCP"))
        self.assertEqual(graph.entities[graph.thing("Topic", "mcp")]["type"], "Skill")


@unittest.skipUnless(networkx, "networkx is not installed")
class BuildTests(unittest.TestCase):
    def test_the_sample_graph_is_up_to_date_and_every_link_has_both_ends(self) -> None:
        import json

        collected = collect(SAMPLE / "sources.toml")
        content = json.loads((SAMPLE / "site" / "content.json").read_text(encoding="utf-8"))
        graph, _ = build(collected, content, None, Path())
        self.assertEqual(graph, json.loads((SAMPLE / "site" / "graph.json").read_text(encoding="utf-8")))
        ids = {e["id"] for e in graph["entities"]}
        self.assertTrue(all({r["from"], r["to"]} <= ids for r in graph["relations"]))
        self.assertTrue(all(e["about"] and set(e["about"]) <= ids for e in graph["evidence"]))
        proofs = {e["id"] for e in graph["evidence"]}
        self.assertTrue(all(set(r["evidence"]) <= proofs for r in graph["relations"]))

    def test_the_owners_short_answers_become_evidence_with_cards(self) -> None:
        graph = json.loads((SAMPLE / "site/graph.json").read_text(encoding="utf-8"))
        found = next(e for e in graph["evidence"] if e["id"] == "overview:work")
        self.assertEqual((found["kind"], found["cards"]), ("fact", {"jobs": ["EXP-1"]}))
        self.assertTrue(any(n.startswith("job:") for n in found["about"]))
        self.assertFalse(any(e["id"] == "overview:contact" for e in graph["evidence"]))  # it rests on no fact

    def test_a_theme_says_what_was_done_and_not_who_did_it(self) -> None:
        text = "TideWatch forecasts tides. Maya led a team of five. It reaches 91% accuracy and 0.85 AUC. It uses FastAPI."
        self.assertEqual(about_the_work(text, "Maya Lindqvist"), "TideWatch forecasts tides. It uses FastAPI.")

    def test_a_project_can_come_from_slides_alone(self) -> None:
        graph = json.loads((SAMPLE / "site/graph.json").read_text(encoding="utf-8"))
        links = {(r["type"], r["to"]) for r in graph["relations"] if "project:quayside" in (r["from"], r["to"])}
        self.assertEqual(links, {("PROPOSED", "project:quayside"), ("COVERS", "skill:python"), ("PRESENTED_IN", "slides:deck-quayside")})
        collected = collect(SAMPLE / "sources.toml")
        next(s for s in collected["sources"] if s["id"] == "deck:quayside")["details"]["project"]["skills"] = ["Rust"]
        content = json.loads((SAMPLE / "site/content.json").read_text(encoding="utf-8"))
        with self.assertRaises(ValueError):
            build(collected, content, None, Path())

    def test_evidence_with_contact_details_is_refused(self) -> None:
        collected = collect(SAMPLE / "sources.toml")
        collected["evidence"][0]["text"] = "Write to maya@example.com"
        with self.assertRaises(ValueError):
            build(collected, {}, None, Path())


if __name__ == "__main__":
    unittest.main()
