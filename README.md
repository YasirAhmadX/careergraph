# CareerGraph

A chat-first portfolio site. Visitors ask about a person's projects, skills and
experience, and it answers with text and cards. Every claim has a number. Click it to
see the approved fact behind it and open its source. When nothing fits, the site says so
instead of guessing.

**Status:** the site works and answers in the browser, from prepared answers and a
search of approved facts. Live answers from a language model, the 100-question
evaluation, the graph and the resume tools are not built yet. See
[docs/PLAN.md](docs/PLAN.md).

The repository holds sample data for a fictional person. Real career data stays on the
owner's machine and is never committed.

## How facts reach the site

1. `careergraph.review` splits a LaTeX profile into single facts, drops secrets and
   contact details, holds back unconfirmed figures, and writes a sheet to approve.
2. The owner reads the sheet and approves it.
3. `careergraph.export facts` writes the approved facts. An approval ends when the
   fact's text changes.
   `--stated` adds facts the owner gave directly, such as when they can start.
4. `careergraph.export check` fails if any sentence or figure in the site's copy has no
   approved fact behind it.

## Run it

Python 3.11 or later, no packages needed (put `src` on `PYTHONPATH`):

```
python -m unittest discover -s tests
python -m careergraph.review sample_data/profile.tex sample_data/visibility.toml review.md
python -m careergraph.export check sample_data/site/content.json sample_data/site/facts.json
```

The site needs Node 22.18 or later:

```
cd site
npm install
npm test
npm run build
npm run preview
```

Set `SITE_DATA` to a folder with your own `content.json`, `facts.json` and
`questions.json`. Files in its `public/` folder, such as an avatar or a resume, are copied
into the site; name them in `person.avatar` and `person.resume`. Without an avatar, a small
robot appears. `npm run dev` does not work if a folder in the path has `#` in its
name; build and preview do.

## Licences

See [site/THIRD_PARTY.md](site/THIRD_PARTY.md). The layout is inspired by
[toukoum/portfolio](https://github.com/toukoum/portfolio). That project has no licence,
so none of its code, text or pictures are used here.
