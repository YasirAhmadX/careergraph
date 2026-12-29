# CareerGraph

A portfolio that answers questions. Visitors ask about a person's projects, skills and
experience, and AI agents answer from a knowledge graph. Every sentence has a number.
Click it to read the text behind it and open its source: a line of code, a notebook, a
moment in a video or a slide. The graph can also be explored as a glass cloud,
a city or a star chart, as each visitor likes.

**Status:** the graph, the agents, the three graph views and the site work and are
online. A 100-question evaluation and the resume tools are not done yet. See
[docs/PLAN.md](docs/PLAN.md).

The repository holds sample data for a fictional person. Real career data stays on the
owner's machine and is never committed.

## How it works

The [design document](https://yasirahmadx.vercel.app/design/) explains all of it with
diagrams and follows one real question from start to finish. This is the short version.

```mermaid
flowchart LR
    S[Checked profile, GitHub repositories,<br>YouTube videos, slides, resume] --> G[Secrets and contact<br>details removed]
    G --> K[(Knowledge graph<br>Neo4j)]
    Q[Question] --> A1[1. Guard]
    A1 --> A2[2. Graph agent]
    K <--> A2
    A2 --> C[Checks in code]
    C --> A3[3. Editor]
    A3 --> R[Answer with sources]
    K --> V[3D view]
```

**The graph.** Nodes are projects, jobs, skills, models, datasets, awards, repositories
and videos. Links say how they relate, such as `USES`, `BUILT` or `TRAINED_ON`. Each link
keeps the texts that prove it. The approved profile gives the frame. Gemini reads the
sources and suggests more nodes and links, and code refuses any whose quote is not in the
text. Closely linked nodes are grouped into themes, each with a summary.

**Search (GraphRAG).** A question is matched by meaning and by words. The closest nodes
are the start of a walk along the links (personalized PageRank), which finds related work
that the words alone would miss. The texts behind the best nodes go to the graph agent.

**The agents.** All three use Gemini. With a Groq key set, open models on Groq answer when
Gemini is over its limit.

1. *Guard* turns away prompt injection, jailbreaks, private and unrelated questions. It
   also makes a follow-up question complete.
2. *Graph agent* searches the graph, opens nodes and follows paths, then submits claims.
   Each claim quotes its evidence.
3. *Editor* compares each claim with its evidence, drops any that says more, writes the
   answer without personal details and suggests what to ask next.

**Checks in code.** Models can be wrong, so code has the last word. A quote must be in its
source, and so must every number and name in the sentence. A README alone does not prove
who did the work. A skill that is only on a list is not described as experience. Team work
is called team work. Email addresses, phone numbers and other people's names are removed.
A sentence that fails is replaced or left out. The checks cannot catch every wrong
wording, so answers are marked as written by AI and link to their sources.

## Run it

You need Python 3.11, Node 22.18, [Neo4j](https://neo4j.com/deployment-center/) 2026.11
(the free Community edition is enough) and a Gemini API key. Copy `.env.example`, fill it
in and load it into the environment.

```
pip install -e ".[serve,build]"
python -m careergraph.sources.collect sample_data/sources.toml sources.json --no-model
python -m careergraph.graph.build sources.json sample_data/site/content.json sample_data/site/graph.json --cache cache --no-model
python -m careergraph.graph.store sample_data/site/graph.json --cache cache
uvicorn --factory careergraph.api:from_environment
```

`--no-model` builds the graph from the approved facts alone. Without it, Gemini also reads
the sources listed in `sources.toml`. Its replies are cached, so a second run only pays
for what changed.

```
cd site
npm install
PUBLIC_API_URL=http://127.0.0.1:8000 npm run build
npm run preview
```

If the service is down or over its limit, the site answers from prepared answers in the
browser and says so.

### Your own data

Keep it outside this repository and set `SITE_DATA` to its folder.

1. `careergraph.review` splits a LaTeX profile into single facts, drops secrets and contact
   details, holds back unconfirmed figures, and writes a sheet to approve.
2. `careergraph.export facts` writes the facts you approved. An approval ends when the
   fact's text changes.
3. `careergraph.export check` fails if a sentence or figure in the site's own copy has no
   approved fact behind it.
4. List your repositories, videos, slides and private notes in `sources.toml`, as in the
   [sample](sample_data/sources.toml). Only files you committed to are read.

Files in the folder's `public/` are copied into the site, such as an avatar or a resume.
A project's `thumb`, such as `"/thumbs/name.webp"`, names a tall picture for its card. White text lies over
its top and bottom, so keep the subject in the middle. Without one, the card shows a drawing for its area.
An optional `graph-page.json` in the folder holds your choices for the graph page, as in the
[sample](sample_data/site/graph-page.json). Build again after an edit.

- `categories` puts nodes into another category of the list beside the graph, or gives them one when they have none.
- `drawings` names the figure of a project in the star chart. The names are those in `site/src/lib/views/art.ts`.

A new visitor starts on the glass cloud or the city, by chance. The gear on the page changes that, also to the star
chart, and the browser remembers it. To start everyone on the same view, set `GRAPH_VIEW` in the host's settings to
`cloud`, `city` or `sky`, as in [docs/DEPLOY.md](docs/DEPLOY.md#afterwards).

An SVG avatar moves if its parts have the classes `head`, `eyes`, `lids`, `smile` and `mouth`,
and the drawing itself has the class `portrait`. Add `cutout` to show it without a round frame.
`npm run dev` does not work if a folder in the path has `#` in its name. Build and
preview do.

On Gemini's free tier, Google may use what it receives. List only what you would publish. Groq is
only asked visitors' questions, with the evidence found for them.

## Put it online

[docs/DEPLOY.md](docs/DEPLOY.md) has the steps for Vercel and Neo4j AuraDB, both free. The built
site goes into a private repository, because it holds the whole graph as files.

## Tests

```
python -m unittest discover -s tests -t .
cd site && npm test && npx astro check
```

The tests use stand-in models, so they need no key. Those for the database and the web
service run when `TEST_NEO4J_URI` and `TEST_NEO4J_PASSWORD` point to a Neo4j that may be
wiped.

## Licences

The code is under the [Apache License 2.0](LICENSE). Fonts and adapted code from others
keep their own licences, listed in [site/THIRD_PARTY.md](site/THIRD_PARTY.md). The layout is inspired by
[toukoum/portfolio](https://github.com/toukoum/portfolio). That project has no licence,
so none of its code, text or pictures are used here.
