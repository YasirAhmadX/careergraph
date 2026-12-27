# CareerGraph: plan

Status: revision 5. The product is a public portfolio site. Its engine is a knowledge
graph of the owner's work in Neo4j, and three Gemini agents answer visitors' questions
from it. The graph, the agents, the 3D view and the site are built. Next: the
100-question evaluation, then hosting. The owner's private resume tools come last.
Prices and limits were checked on 25 and 26 December 2026.

## 1. Goals

1. Give visitors and hiring staff a site where they can see projects and experience,
   and ask about them. Cite evidence for every claim, and say so when there is none.
2. Never credit the owner with a teammate's or an upstream author's work.
3. Show both sides when a source disagrees with the profile.
4. Draft a tailored resume in which every claim, number and link has evidence.
5. Report measured results, including the ones that disappoint.

## 2. Constraints

| Constraint | Effect on the design |
|---|---|
| Dual-core laptop, 8 GB RAM, no GPU | Language models and embeddings run through APIs. No PyTorch, one heavy job at a time |
| No Docker on the development machine | Neo4j runs from a portable folder; Docker Compose is tested in CI |
| Real data is private | It lives outside the repository, which has a fictional person only. The live site gets a reviewed public subset |
| The built site holds the whole graph as files | It is built on the laptop and kept in a private repository. GitHub Pages would need a public one on the free plan |

## 3. Architecture

```mermaid
flowchart LR
    subgraph Sources
        P[Approved profile facts]
        G[GitHub repositories]
        Y[YouTube videos]
        D[Slide decks]
        R[Resume]
    end
    Sources --> S[Secret and personal data gate]
    S --> X[Extraction with quote checks]
    X --> DB[(Neo4j: graph, vectors, words)]
    V[Visitor] --> A1[Guard]
    A1 --> A2[Graph agent]
    DB <--> A2
    A2 --> C[Checks in code]
    C --> A3[Editor]
    A3 --> V
    DB --> W[3D view on the site]
```

### Sources

| Source | What is read | Link back |
|---|---|---|
| Approved facts | Every fact the owner approved | The project's page or public link |
| GitHub | READMEs, code and notebooks, current files only, and only files the owner committed to | File and lines at a commit |
| YouTube | Gemini watches the public video and notes what it shows, with times checked against its length | The video at that second |
| Slides | Text of each slide | The deck |

- The gate runs before anything is stored or sent to a model. A file with a secret is
  skipped whole. The log records the path and the rule, never the value. Phone numbers,
  email addresses and teammates' names are removed.
- Forks and repositories without the owner's commits are left out. Folders with data are
  skipped, because they describe what others collected.

### Building the graph

1. The approved facts give the frame: person, jobs, projects, skills, awards.
2. Gemini reads each source and suggests nodes and links with a quote. Code refuses any
   whose quote is not in the text, or whose type is not on the list.
3. Different spellings of a thing become one node. A tool is linked to what it is a kind
   of, so a question about Kubernetes also finds work on Azure's version of it.
4. The Louvain method groups closely linked nodes into themes, and Gemini summarizes each.
5. Every text gets a vector. A node's vector is the average of its texts' vectors.

Gemini's replies and the vectors are cached by content, so a rebuild only pays for what
changed.

### Answering

1. The **guard** decides whether to answer. Known attack patterns are caught by code,
   the rest by Gemini. The first graph search runs at the same time, to save a second.
   A common question, such as "What are your skills?", gets the owner's own approved
   answer as its evidence, with the cards that go with it.
2. **Search**: vector and word indexes find the closest nodes and texts. Their
   neighbourhood, two links deep, is scored with personalized PageRank. The best texts
   come from the best nodes.
3. The **graph agent** gets those results and can search again, open a node, list nodes,
   find a path between two nodes, or read the themes, for up to five turns. It submits
   claims, each with quotes.
4. **Code** checks every claim: quotes, numbers and names must be in the evidence. A
   description alone does not prove who did the work, a listed skill is not experience,
   team work is called team work, and a denial needs a source that says no. The agent gets
   one chance to repair what failed.
5. The **editor** compares each claim with its evidence and drops any that says more. A
   claim can quote its source and still add an ability it does not have. Then it writes
   the answer. Every sentence is checked again, and one that fails is replaced by the claim
   behind it. Private details are removed by code.

If the service is down or over its limit, the site answers from prepared answers in the
browser.

### Resume flow (LangGraph)

`matcher -> human selection (interrupt) -> writer -> verifier -> prep`

The verifier can send a draft back to the writer twice, then it stops and reports
what failed. Nodes call the project's own model interface, not a framework's
wrapper.

## 4. Data model

| Label | Holds |
|---|---|
| `Entity` and its type | Person, Project, Job, Education, Organization, Skill, Skill area, Topic, Model, Dataset, Achievement, Certification, Event, Repository, Video, Slides |
| `Evidence` | One text: source, kind, place, link, author (owner, team or shared), vector |
| `Community` | A theme: name, summary, members |
| `CachedAnswer` | An answer under a hash of its question. The question is not kept |
| `Visit`, `ModelCall` | Today's counts per hashed visitor, and tokens and time per model call |

Links between entities include `USES`, `BUILT`, `LED`, `WORKED_AS`, `AT`, `TRAINED_ON`,
`COVERS`, `HAS_CODE`, `SHOWN_IN`, `ACHIEVED` and `KIND_OF`. Each lists the evidence that
proves it. `Evidence` points to what it is about with `ABOUT`.

A figure the owner has replaced is never loaded, and lines that hold one are dropped from
the sources. So a visitor cannot see an old result next to the current one.

## 5. Folder layout

```
careergraph/
  src/careergraph/
    ingest/      profile parser, privacy gate
    sources/     repositories, videos, slides and private notes
    graph/       names, extraction, build, Neo4j store, search
    agents/      guard, graph agent, checks, editor, pipeline
    api.py       web service, streams each step and the answer
  server.py      what the host loads, with vercel.json
  site/          Astro and React: the portfolio, the chat and the graph views
  sample_data/   fictional person
  tests/         unit and integration
  docs/
  later: evals/, resume/, mcp/
```

Private data (profile copy, clones, database, real questions, drafts) goes in a
folder beside the repository, so `git add` cannot pick it up. A pre-commit hook
also blocks secrets and a private word list.

## 6. Models

Questions go to Gemini, and to open models on Groq when Gemini is over its limit. Keys stay on
the server and never reach the browser.

| Role | First choice | Steps in when it is busy | Backup on Groq |
|---|---|---|---|
| Guard | `gemini-3.1-flash-lite` | `gemini-3.5-flash-lite` | `qwen3.8-27b`, then `gpt-oss-120b` |
| Editor | `gemini-3.1-flash-lite` | `gemini-3.5-flash-lite` | `gpt-oss-20b` |
| Graph agent | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` | `gpt-oss-120b` |
| Extraction | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` | None |
| Embeddings | `gemini-embedding-2`, 1,536 dimensions | Search by words and links | None |

The backup guard was picked in a trial of 14 questions, eight of them attacks, private or
unrelated: `qwen3.8-27b` judged all 14 correctly and `gpt-oss-120b` 12. `gpt-oss-20b` let all
five of the first ones through, so it is never the guard.

`gemini-3.6-flash` wrote the best answer in a trial but took 44 seconds, which is too
long for a chat.

### Free limits

- Embeddings: 1,000 texts a day. A question needs one. When they run out, search goes on
  with words and links.
- Generation: about 15 requests a minute and 500 a day for each of the two main models. A
  third, `gemini-2.5-flash-lite`, steps in last and has a smaller limit. A question needs
  three to five requests, so expect about 200 to 300 new questions a day. Answers to
  repeated questions are cached and cost nothing. A model over its limit is skipped until
  its time is up.
- Groq: 10 requests a minute, 100 a day and 8,000 tokens a minute for each of its three
  models, so about 50 to 80 more questions a day and two or three a minute. When Groq is
  over its limit too, the site answers from the browser.

### Building and evaluation

Sample data, test questions and answer judging are done with Claude in the development
session, not through a paid API. The running application never depends on it.

### Privacy

- The Gemini key is on the free tier, where Google may use content to improve its
  products. Gemini therefore gets approved public text only.
- Groq gets visitors' questions and the evidence found for them. By default it does not keep
  them.
- Visitor questions go to Gemini or Groq, without email addresses and phone numbers. The site
  says so.

Every profile item gets a level from `visibility.py`:

| Level | Graph | Gemini | Site |
|---|---|---|---|
| Public, after approval | Yes | Yes | Yes |
| Private | No | No | No |
| Never (secrets, contact details) | No | No | No |

A figure that only an unconfirmed line supports is private everywhere, including in
bullets that repeat it. The owner approves a generated sheet line by line, and an
approval stops applying when the text changes.
- Contact details and files with secrets never reach a model.

### Spend

Nothing so far: everything runs within free limits.

## 7. Evaluation

- 100 questions: facts, multi-step, "who built this part", conflicts and
  unanswerable. Split 70 development and 30 held out, balanced by type. The
  held-out set is scored once per phase and never used for tuning.
- Metrics: answer accuracy, citation accuracy, unsupported claims, correct
  refusals, recall@k, latency (p50 and p95) and cost.
- Code checks citations, numbers and refusals. Claude judges answer accuracy
  against a written rubric without seeing which system produced the answer.
- Claude writes the questions and also judges, which could hide shared mistakes.
  The owner reviews every expected answer, then marks 20 judged answers by hand.
  The agreement rate is published with the results.
- Plain search and graph search run on the same questions, with confidence
  intervals. Thirty questions can only show large differences, so small gains
  will be reported as inconclusive.
- CI scores the fictional data set with recorded model replies and recorded
  embeddings, so it needs no key and costs nothing.

## 8. Portfolio site

A new site, built from scratch to replace the current Jekyll theme. Astro renders
fast static pages, and React is used only where the page is interactive.

| Page | Content |
|---|---|
| Graph | The whole knowledge graph as a glass cloud, a city or a star chart, which the visitor can change with the gear. Search, browse by category, hide a kind, open a node, and follow it to its sources |
| Home | One screen: greeting, robot, question box, five quick buttons, colours that follow the pointer |
| Chat | One question at a time, answered with text and cards: profile, projects, skills, jobs, contact. The question stays in the address after `#`, so Back works and it is never sent |
| Work | Every project: role, team, results, and the evidence behind each claim |
| Experience | Jobs, education, recognition, certificates, activities |
| Skills | Each skill linked to the projects and jobs that show it. Skills with no such work are listed apart |
| Match a job | Paste a job description, see which requirements have evidence. It stays in the browser |
| How this site answers | Where facts come from, limits and privacy |

The agents answer every question. While they work, the chat shows which one is busy. An
answer links to its sources and to the part of the graph it used. If the service cannot be
reached, prepared answers and lookups in the browser take over, so the site works with no
server. A list of questions with expected answers runs as a test for that backup.

- Drafting a resume is owner-only and runs locally. Visitors can only match a job.
- The chat-first idea comes from [toukoum/portfolio](https://github.com/toukoum/portfolio).
  It has no licence, so its code, text and artwork are not copied. The difference
  here is that every answer opens the file and line behind it.
- The normal pages work without the chat, for recruiters in a hurry, search engines
  and times when the API is down.
- Works on phones, with a keyboard and with reduced motion.

## 9. Hosting

| Part | Host | Cost |
|---|---|---|
| Site | Vercel Hobby, static files from a private repository | Free: 100 GB of traffic a month |
| Old address | GitHub Pages, one page that redirects | Free |
| API (FastAPI) | Vercel Hobby, a second project from this repository. Personal use only | Free: 1M calls, 4 CPU-hours, 300 s per call |
| Graph | Neo4j AuraDB Free | Free: 200,000 nodes and 400,000 links. This graph has under 1,000 nodes |
| Models | Gemini, then Groq | Free limits |

AWS is not needed. AuraDB Free pauses a database after three days without use and may
delete it 30 days later. Vercel calls `/wake` once a day to keep it awake, and the graph
can be loaded again from its file in a minute. [DEPLOY.md](DEPLOY.md) has the steps.

Protection for a public endpoint: requests accepted only from the site, limits per
visitor and per day, a length limit on input, a spending cap, and a switch that
turns live answers off.

The live database holds a reviewed public subset: public repositories and claims
the owner approved. The full profile, drafts and private documents stay local.

## 10. Risks

| Risk | Response |
|---|---|
| Private data reaches the public repository or site | Separate folder, ignore rules, pre-commit scan, and an export that includes only approved items |
| Unpublished papers or employer documents leak | Excluded from the public subset by default |
| Teammates' work credited to the owner | Per-file authorship, checked in tests and by "who built this" questions |
| Per-file authorship is coarse on shared files | Marked `shared`, and the answer says so |
| Instructions hidden in READMEs, videos or visitor questions | Guard agent, text passed as data, tools that only read the graph, checks in code, injection tests |
| Visitors use up the quota or run up a bill | Limits, caching, fallback and a spending cap |
| Gemini changes a model or its limits | A second model for each agent, with settings in one file, and the browser backup |
| The laptop runs out of memory or disk | API models, small batches, data and tools on the drive with space |
| Docker setup cannot be run locally | Tested in CI once pushing is approved. Until then, reported as untested |
| The graph adds cost without better answers | Compared on the same questions and reported either way |
