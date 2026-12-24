import unittest
from pathlib import Path

from careergraph.ingest.profile_tex import Kind, Status, numbers_in, parse_profile, to_plain
from careergraph.review import approved_ids, item_id, render
from careergraph.visibility import Level, Policy, decide_all

SAMPLE = Path(__file__).parents[1] / "sample_data"


class ProfileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.source = (SAMPLE / "profile.tex").read_text(encoding="utf-8")
        self.items = parse_profile(self.source)

    def find(self, text: str):
        return next(i for i in self.items if text in i.text)

    def test_every_item_points_at_its_line(self) -> None:
        lines = self.source.splitlines()
        self.assertIn("Predicts tides", lines[self.find("Predicts tides").line - 1])

    def test_contact_details_never_become_items(self) -> None:
        text = " ".join(i.text for i in self.items)
        self.assertNotIn("9000000001", text)
        self.assertNotIn("maya@", text)

    def test_status_kind_and_plain_text(self) -> None:
        bullet = self.find("demand forecast")
        self.assertEqual((bullet.kind, bullet.status), (Kind.BULLET, Status.CONFIRMED))
        self.assertEqual(bullet.text, "Built a demand forecast that cut waiting time by 12%.")
        self.assertEqual(self.find("Cut costs").text, "Cut costs 3x.")
        self.assertEqual(self.find("Cut costs").status, Status.RESUME_ONLY)

    def test_the_weakest_tag_wins(self) -> None:
        item = parse_profile(r"""\begin{document}
\section{S}
\item 4x faster\ok, fewer failures.\res
\end{document}""")[0]
        self.assertEqual(item.status, Status.RESUME_ONLY)

    def test_unbalanced_braces_are_an_error(self) -> None:
        with self.assertRaises(ValueError):
            parse_profile("\\begin{document}\n\\section{S}\n\\item \\textbf{open\n\\end{document}")

    def test_years_are_not_figures(self) -> None:
        self.assertEqual(numbers_in("In 2024, 1,422 images; 83.0% by 2025."), {"1,422", "83.0"})

    def test_escapes(self) -> None:
        self.assertEqual(to_plain(r"A \& B, 5\% of \texttt{x\_y}"), "A & B, 5% of x_y")


class VisibilityTests(unittest.TestCase):
    def setUp(self) -> None:
        items = parse_profile((SAMPLE / "profile.tex").read_text(encoding="utf-8"))
        self.decisions = decide_all(items, Policy.load(SAMPLE / "visibility.toml"))

    def text(self, level: Level) -> str:
        return "\n".join(d.item.text for d in self.decisions if d.level is level)

    def test_private_items_stay_private(self) -> None:
        public, private = self.text(Level.PUBLIC), self.text(Level.PRIVATE)
        for phrase in ("Platform Engineer", "internal queues", "Cut costs", "Django",
                       "measured on unseen data", "Error of 2 cm"):
            with self.subTest(phrase):
                self.assertNotIn(phrase, public)
                self.assertIn(phrase, private)

    def test_public_text_has_no_names_or_private_links(self) -> None:
        public = self.text(Level.PUBLIC)
        self.assertNotIn("Arun", public)
        self.assertNotIn("drive.google.com", public)
        self.assertIn("a teammate", public)
        self.assertIn("https://github.com/example/tidewatch", public)

    def test_a_bullet_cannot_launder_an_unconfirmed_figure(self) -> None:
        self.assertNotIn("Rewrote the reports", self.text(Level.PUBLIC))
        self.assertIn("Rewrote the reports", self.text(Level.PRIVATE))

    def test_a_confirmed_figure_survives_a_doubtful_line(self) -> None:
        source = r"""\begin{document}
\section{S}
\entry{E}{N}{D}{T}{L}
\item 4x faster\ok, 9 fewer failures.\res
\item Made it 4x faster.
\item Removed 9 failures.
\end{document}"""
        levels = {d.item.text: d.level for d in decide_all(parse_profile(source), Policy())}
        self.assertEqual(levels["Made it 4x faster."], Level.PUBLIC)
        self.assertEqual(levels["Removed 9 failures."], Level.PRIVATE)

    def test_local_paths_stay_private(self) -> None:
        self.assertNotIn("C:/work", self.text(Level.PUBLIC))

    def test_a_list_of_names_becomes_teammates(self) -> None:
        source = "\\begin{document}\n\\section{S}\nTeam: Ann Lee, Bo Ray and Cy Fox.\n\\end{document}"
        policy = Policy(people=("Ann Lee", "Bo Ray", "Cy Fox"))
        self.assertEqual(decide_all(parse_profile(source), policy)[0].item.text, "Team: teammates.")

    def test_unticking_a_line_withdraws_it(self) -> None:
        sheet = render(self.decisions)
        public = {item_id(d) for d in self.decisions if d.level is Level.PUBLIC}
        self.assertEqual(approved_ids(sheet), public)
        one = next(iter(public))
        self.assertEqual(approved_ids(sheet.replace(f"[x] `{one}`", f"[ ] `{one}`")), public - {one})

    def test_unknown_policy_keys_are_an_error(self) -> None:
        import tempfile
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "p.toml"
            path.write_text('private_section = ["typo"]', encoding="utf-8")
            with self.assertRaises(ValueError):
                Policy.load(path)


if __name__ == "__main__":
    unittest.main()
