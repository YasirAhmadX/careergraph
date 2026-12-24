# CareerGraph

Answers questions about a person's projects and skills with cited evidence, and
drafts one-page resumes from a job description. Every claim must trace back to a
file, line, page or notebook cell. When there is no evidence, it says so.

**Status: early.** The privacy gate and the profile parser work. Search, answers and
the website are not built yet. See [docs/PLAN.md](docs/PLAN.md) for the design.

```
python -m unittest discover -s tests          # with src on PYTHONPATH
python -m careergraph.review sample_data/profile.tex sample_data/visibility.toml review.md
```

This repository will ship with sample data for a fictional person. Real career
data stays on the owner's machine and is never committed.
