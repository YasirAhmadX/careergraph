# CareerGraph

A chat-first portfolio site. Visitors ask about a person's projects, skills and
experience, and it answers with text and cards. Every claim has a number. Click it to
see the approved fact behind it and open its source. When nothing fits, the site says so
instead of guessing.

**Status:** the site works, with quick answers in the browser and live answers from a
language model for other questions. Reading code repositories, the 100-question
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

## Live answers

Without this part the site still answers, from prepared answers and lookups. With it,
questions that those do not fully cover go to `POST /ask`:

1. Postgres finds the closest facts, by word and by meaning, and merges the two lists.
2. Gemini gets those facts and the question, and replies with claims. Each claim quotes
   its facts.
3. Code checks each claim. The quote must be in the fact, and so must every number and
   name in the claim. A claim that fails is dropped. If none are left, the site says it
   has no answer.

The checks catch invented numbers, names and quotes. They cannot catch every wrong
wording, so each answer is marked as written by AI and links to its facts.

It needs Postgres with [pgvector](https://github.com/pgvector/pgvector) and a Gemini API
key. Copy `.env.example`, fill it in, load it into the environment, then:

```
pip install ".[api]"
python -m careergraph.store sample_data/site/content.json sample_data/site/facts.json
uvicorn --factory careergraph.api:from_environment
```

Build the site with `PUBLIC_API_URL` set to the service's address. Set
`TEST_DATABASE_URL` to a database that may be wiped to run the service's tests. They use
a stand-in model, so they need no key.

On Gemini's free tier Google may use what it receives, so only approved public facts are
loaded, and visitors' email addresses and phone numbers are removed first.

## Licences

See [site/THIRD_PARTY.md](site/THIRD_PARTY.md). The layout is inspired by
[toukoum/portfolio](https://github.com/toukoum/portfolio). That project has no licence,
so none of its code, text or pictures are used here.
