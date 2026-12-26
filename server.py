"""Where a host such as Vercel finds the question service: the variable "app". docs/DEPLOY.md has the steps.

On your own computer, use:  uvicorn --factory careergraph.api:from_environment
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "src"))  # in case the host does not install the package

from careergraph.api import from_environment  # noqa: E402

NEEDED = ("GEMINI_API_KEY", "NEO4J_URI", "NEO4J_PASSWORD", "ALLOWED_ORIGINS", "VISITOR_SALT", "CRON_SECRET")
if missing := [name for name in NEEDED if not os.environ.get(name)]:
    raise RuntimeError(f"These settings are missing: {', '.join(missing)}")

if os.environ.get("VERCEL"):
    os.environ.setdefault("BEHIND_PROXY", "yes")  # Vercel sets x-real-ip itself, so a visitor cannot fake it

app = from_environment()
