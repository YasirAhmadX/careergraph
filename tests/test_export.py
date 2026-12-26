import unittest
from dataclasses import replace
from pathlib import Path

from careergraph.export import check_content, export_facts, stated_facts
from careergraph.ingest.profile_tex import parse_profile
from careergraph.review import render
from careergraph.visibility import Policy, decide_all

SAMPLE = Path(__file__).parents[1] / "sample_data"


class ExportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.profile = (SAMPLE / "profile.tex").read_text(encoding="utf-8")
        self.policy = Policy.load(SAMPLE / "visibility.toml")
        self.sheet = render(decide_all(parse_profile(self.profile), self.policy))
        self.facts = export_facts(self.profile, self.policy, self.sheet)
        self.tides = next(f for f in self.facts if "Predicts tides" in f["text"])

    def test_nothing_is_exported_without_a_tick(self) -> None:
        self.assertEqual(export_facts(self.profile, self.policy, self.sheet.replace("[x]", "[ ]")), [])

    def test_an_approval_ends_when_the_text_changes(self) -> None:
        changed = self.profile.replace("4.1 cm ($R^2$", "1.1 cm ($R^2$")
        texts = [f["text"] for f in export_facts(changed, self.policy, self.sheet)]
        self.assertFalse(any("Predicts tides" in t for t in texts))

    def test_links_are_separated_from_text(self) -> None:
        entry = next(f for f in self.facts if f["entry"] == "PRJ-1" and f["kind"] == "entry")
        self.assertEqual(entry["links"], [{"label": "GitHub", "url": "https://github.com/example/tidewatch"}])
        self.assertNotIn("http", entry["text"])

    def test_a_dropped_link_disappears_but_its_fact_stays(self) -> None:
        policy = replace(self.policy, dropped_links=("https://github.com/example/tidewatch",))
        facts = export_facts(self.profile, policy, self.sheet)
        self.assertEqual([f["id"] for f in facts], [f["id"] for f in self.facts])
        self.assertNotIn("example/tidewatch", str(facts))

    def test_copy_is_checked_against_its_evidence(self) -> None:
        def problems(text: str, facts: list[str]) -> list[str]:
            return check_content({"points": [{"text": text, "facts": facts}]}, self.facts)

        good = self.tides["id"]
        self.assertEqual(problems("Error of 4.1 cm", [good]), [])
        self.assertIn("figure 2.5", problems("Error of 2.5 cm", [good])[0])
        self.assertIn("unknown fact", problems("Error of 4.1 cm", ["0000000000"])[0])
        self.assertIn("no evidence", problems("Loved by everyone", [])[0])

    def test_stated_facts_can_back_a_claim_but_not_carry_contact_details(self) -> None:
        table = '[[fact]]\nsection = "Availability"\ntext = "{}"\n'
        facts = stated_facts(table.format("Free from June 2030."))
        claim = {"text": "I can start in June 2030.", "facts": [facts[0]["id"]]}
        self.assertEqual(check_content({"person": claim}, facts), [])
        with self.assertRaises(ValueError):
            stated_facts(table.format("Write to maya@example.com."))

    def test_a_stated_fact_can_belong_to_a_project_and_name_its_source(self) -> None:
        plain = '[[fact]]\nsection = "Quayside"\ntext = "The error was 1.4%."\n'
        url = "https://example.com/slides#8"
        fact = stated_facts(f'{plain}entry = "deck-quayside"\nurl = "{url}"\n')[0]
        self.assertEqual([stated_facts(plain + s)[0]["status"] for s in ("", 'status = "evidence"\n')], ["confirmed", "evidence"])
        self.assertEqual((fact["entry"], fact["links"]), ("deck-quayside", [{"label": "Source", "url": url}]))
        self.assertNotEqual(fact["id"], stated_facts(plain)[0]["id"])

    def test_contact_details_in_copy_are_reported(self) -> None:
        self.assertTrue(check_content({"intro": "write to maya@example.com"}, self.facts))


if __name__ == "__main__":
    unittest.main()
