"""The entry file a host loads, and the settings that go with it. Nothing here needs a database or a key."""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

try:
    import fastapi  # noqa: F401
    import neo4j  # noqa: F401
except ImportError as error:
    raise unittest.SkipTest(f"a package of the service is not installed: {error.name}") from None

ROOT = Path(__file__).parents[1]
SETTINGS = {
    "GEMINI_API_KEY": "a", "NEO4J_URI": "neo4j+s://example.invalid", "NEO4J_USERNAME": "someone", "NEO4J_PASSWORD": "b",
    "ALLOWED_ORIGINS": "https://maya.example", "VISITOR_SALT": "c", "CRON_SECRET": "d",
}  # fmt: skip


def load(code: str, **settings: str) -> subprocess.CompletedProcess[str]:
    """Load server.py the way a host does: from the repository's folder, with nothing else on the path."""
    kept = {k: v for k, v in os.environ.items() if k.upper() in ("PATH", "SYSTEMROOT", "TEMP", "HOME", "USERPROFILE")}
    return subprocess.run([sys.executable, "-c", f"import server; {code}"], cwd=ROOT, env=kept | settings, capture_output=True, text=True, check=False)


class DeployTests(unittest.TestCase):
    def test_the_host_finds_the_app_and_its_routes(self) -> None:
        shown = load("print(sorted(r.path for r in server.app.routes))", **SETTINGS)
        self.assertEqual(shown.stdout.strip(), "['/ask', '/health', '/wake']", shown.stderr[-500:])

    def test_a_missing_setting_is_named(self) -> None:
        failed = load("", **{k: v for k, v in SETTINGS.items() if k not in ("VISITOR_SALT", "NEO4J_URI")})
        self.assertIn("These settings are missing: NEO4J_URI, VISITOR_SALT", failed.stderr)

    def test_vercel_uses_that_file_and_wakes_the_database_every_day(self) -> None:
        plan = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
        self.assertEqual(list(plan["functions"]), ["server.py"])
        minute, hour, *every = plan["crons"][0]["schedule"].split()
        self.assertTrue(minute.isdigit() and hour.isdigit())
        self.assertEqual((plan["crons"][0]["path"], every), ("/wake", ["*", "*", "*"]))


if __name__ == "__main__":
    unittest.main()
