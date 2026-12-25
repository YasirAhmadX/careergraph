# CareerGraph: plan

Status: revision 4. The product is a public portfolio site that answers visitors'
questions with evidence. The site is built, with quick answers in the browser and live
answers from Gemini over the approved facts. Next: public repositories as sources, then
the 100-question evaluation. The owner's private resume tools come last.
Prices and limits were checked on 25 December 2026.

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
| No Docker on the development machine | Postgres runs from a portable install; Docker Compose is tested in CI |
| Real data is private | It lives outside the repository, which has a fictional person only. The live site gets a reviewed public subset |
| GitHub Pages serves static files only | The site stays there. The API runs on a separate free host |

## 3. Architecture

```mermaid
flowchart LR
    subgraph Sources
        P[Profile .tex]
        G[GitHub repos]
        H[Hugging Face]
        D[Chosen PDFs]
    end
    Sources --> S[Secret and personal data gate]
    S --> C[Parsers and chunker]
    C --> DB[(Postgres + pgvector)]
    DB --> R[Hybrid search + rerank]
    DB --> K[Graph retrieval]
    R --> A[Answer + citation check]
    K --> A
    A --> API[FastAPI]
    R --> L[LangGraph resume flow]
    K --> L
    L --> API
    API --> W[Portfolio site]
    API --> M[MCP server]
```

### Ingestion

- Repositories are fetched as blobless clones. That gives commit authors and
  dates without downloading old file contents. Only current files are read.
- Authorship is recorded per file: the owner's commits against everyone else's.
  Forks count only the owner's own commits. Files the owner never touched are
  stored as `other`, and can be cited as context but not as the owner's work.
- The gate runs before anything is stored, embedded or sent to a model. A file
  with a secret is skipped whole. The log records the path and the rule, never
  the value. Phone numbers and email addresses are removed.
- Parsers: a LaTeX parser for the profile's own macros, tree-sitter for code,
  cell by cell for notebooks (large outputs dropped), headings for Markdown and
  model cards, page by page for PDFs.
- Content hashes decide what to process again. Unchanged chunks keep their
  embeddings. Deleted files are removed.

### Answering

1. Keyword search (Postgres full text) and vector search run side by side, and
   reciprocal rank fusion merges them.
2. A small cross-encoder reranks the top 30 and keeps about 8. It runs inside the
   API as a small ONNX file, because a hosted reranker would use up another quota.
3. The model returns claims, each with chunk IDs and an exact quote.
4. Code, not a model, checks that every quote is in the cited chunk. Claims that
   fail are dropped. If none survive, the answer is "no evidence found".
5. If a source conflicts with the profile, both are returned, marked as a conflict.

Citation checks do not use one provider's citation feature, so every model is
held to the same rule.

Built so far: steps 1, 3 and 4 over the approved facts, without the reranker. A few
hundred short facts do not need one, so it waits for the repositories, where its effect
can be measured. Code also checks that every number and name in a claim is in its facts.
The first model is `gemini-3.5-flash-lite`, because no Groq key is set up yet.

### Resume flow (LangGraph)

`matcher -> human selection (interrupt) -> writer -> verifier -> prep`

The verifier can send a draft back to the writer twice, then it stops and reports
what failed. Nodes call the project's own model interface, not a framework's
wrapper.

## 4. Data model

| Table | Key columns |
|---|---|
| `source` | kind, uri, commit, licence, is_fork, upstream |
| `document` | source_id, path, content_hash, authorship (owner / shared / other), owner_commits, total_commits |
| `chunk` | document_id, text, start and end line, page, cell, symbol, commit, last_author, content_hash, `tsv` |
| `embedding` | chunk_id, model, dimensions, vector |
| `node` | type, canonical name, aliases, properties |
| `edge` | from, to, type, evidence_chunk_id, confidence |
| `claim` | text, status, subject node, value and unit |
| `claim_evidence` | claim_id, chunk_id, supports or contradicts, quote |
| `llm_call` | purpose, model, tokens, cost, latency, trace id |
| `eval_run`, `eval_result` | commit, configuration, question id, scores |

Node types: Skill, Project, Job, Achievement, Repo, File, Model, Dataset, Metric,
Claim, Evidence, Person. Edge types: USES, BUILT, LED, BACKED_BY, MEASURED_ON,
CONTRADICTS, REPLACED_BY.

Claim status:

| Status | Rule |
|---|---|
| `confirmed` | The owner confirmed it in the profile |
| `evidence_found` | A source the owner wrote supports it |
| `unverified` | Listed, with no evidence found |
| `retired` | Replaced. Never used in answers or resumes except to explain the change |

The graph starts in Postgres with recursive queries. A move to Neo4j would need a
measured query that Postgres handles badly.

## 5. Folder layout

```
careergraph/
  src/careergraph/
    ingest/      sources, gate, parsers, chunker, authorship
    store/       schema, migrations, repositories
    retrieve/    keyword, vector, fusion, rerank, graph
    answer/      prompts, claim schema, citation check
    graph/       extraction, skill merging, claim status
    resume/      LangGraph nodes, checker, fonts
    providers/   LLM and embedding interfaces and adapters
    api/         FastAPI
    mcp/         MCP server
  site/          Astro and React: the portfolio and the CareerGraph pages
  evals/         runner, metrics, sample question set
  sample_data/   fictional person: profile, small repos, job description
  tests/         unit and integration
  docs/
```

Private data (profile copy, clones, database, real questions, drafts) goes in a
folder beside the repository, so `git add` cannot pick it up. A pre-commit hook
also blocks secrets and a private word list.

## 6. Models

Two interfaces, `LLMProvider` and `EmbeddingProvider`, chosen in configuration.
API keys stay on the server and never reach the browser.

### Running application

Cost per question assumes 6,000 input and 1,000 output tokens.

| Role | Model | Price per 1M tokens | Per question |
|---|---|---|---|
| Answers, first choice | Groq `openai/gpt-oss-120b` | $0.33 in, $0.71 out | $0.003 |
| Answers, fallback | Gemini `gemini-3.5-flash-lite` | $0.30 in, $2.50 out | $0.004 |
| Embeddings | Gemini `gemini-embedding-2`, 1,536 dimensions | $0.20 in | Close to zero |

- Groq has no embedding model in its list, so embeddings need the Gemini key.
- 1,536 dimensions fits pgvector's standard index (limit 2,000). 768 is compared
  on the test set, since it halves storage.
- Changing the embedding model means embedding everything again, so the model name
  is stored with every vector and mixed searches are refused.

### Free limits

Groq's free plan allows 10 requests a minute, 100 a day, 8,000 tokens a minute
and 200,000 tokens a day for this model. At 7,000 tokens a question that is about
one question a minute and **28 a day**. The response, in order: shorter context,
cached answers to common questions, the Gemini fallback, then recorded answers.
Groq's paid plan removes the problem for about $3 per 1,000 questions.

### Building and evaluation

Graph extraction, sample data, test questions and answer judging are done with
Claude in the development session, not through a paid API. Every generated file
records the model and date. The running application never depends on it.

### Privacy

- Groq does not keep inference data by default, and zero retention can be switched
  on in its settings.
- The Gemini key is on the free tier, where Google may use content to improve its
  products. Gemini therefore gets approved public text only.
- Private text has no embedding. It is stored locally and found by keyword search.
  Private results are weaker for questions worded differently from the source, and
  the test set measures by how much.
- Visitor questions are embedded by Gemini too. The site says so next to the box.

Every profile item gets a level from `visibility.py`:

| Level | Database | Gemini | Groq | Site |
|---|---|---|---|---|
| Public, after approval | Local and live | Yes | Yes | Yes |
| Private | Local only | No | Only when the owner drafts a resume locally | No |
| Never (secrets, contact details) | No | No | No | No |

A figure that only an unconfirmed line supports is private everywhere, including in
bullets that repeat it. The owner approves a generated sheet line by line, and an
approval stops applying when the text changes.
- Contact details and files with secrets never reach a model.

### Estimated spend

| Item | Estimate |
|---|---|
| Embeddings, about 1.6M tokens, embedded three times | $1.00 |
| 8 development runs of 70 questions on Groq | $1.50 |
| 2 comparison runs on Gemini | $0.60 |
| Held-out runs, manual questions, 15 resume runs | $1.15 |
| **Total to build** | **under $5** |

These are estimates, not measurements. The provider layer logs token use and stops
at a hard limit.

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
- Baseline and graph retrieval run on the same questions, with confidence
  intervals. Thirty questions can only show large differences, so small gains
  will be reported as inconclusive.
- CI scores the fictional data set with recorded model replies and recorded
  embeddings, so it needs no key and costs nothing.

## 8. Portfolio site

A new site, built from scratch to replace the current Jekyll theme. Astro renders
fast static pages, and React is used only where the page is interactive.

| Page | Content |
|---|---|
| Home | One screen: greeting, robot, question box, five quick buttons, colours that follow the pointer |
| Chat | One question at a time, answered with text and cards: profile, projects, skills, jobs, contact. The question stays in the address after `#`, so Back works and it is never sent |
| Work | Every project: role, team, results, and the evidence behind each claim |
| Experience | Jobs, education, recognition, certificates, activities |
| Skills | Each skill linked to the projects and jobs that show it. Skills with no such work are listed apart |
| Match a job | Paste a job description, see which requirements have evidence. It stays in the browser |
| How this site answers | Where facts come from, limits and privacy |

Answers come from three places, in this order:

1. Prepared answers to common questions, each checked against the approved facts.
2. Lookups: a named project, employer or skill, then a strict search of the facts.
3. A language model limited to the approved facts, for everything else.

The first two run in the visitor's browser, so the site works with no server. A list
of questions with expected answers runs as a test.

- Drafting a resume is owner-only and runs locally. Visitors can only match a job.
- The chat-first idea comes from [toukoum/portfolio](https://github.com/toukoum/portfolio).
  It has no licence, so its code, text and artwork are not copied. The difference
  here is that every answer opens the file and line behind it.
- The normal pages work without the chat, for recruiters in a hurry, search engines
  and times when the API is down.
- If the API is down or over its limit, the browser answers alone, from steps 1 and 2.
- Works on phones, with a keyboard and with reduced motion.

## 9. Hosting

| Part | Host | Cost |
|---|---|---|
| Site | GitHub Pages, same address as today | Free |
| API (FastAPI) | Vercel Hobby, personal use only | Free: 1M calls, 4 CPU-hours, 300 s per call |
| Database | Neon Postgres with pgvector | Free: 1 GB, 100 compute hours a month, sleeps after 5 minutes idle |
| Models | Groq and Gemini | Free limits, or about $3 per 1,000 questions |

AWS is not needed. The first question after a quiet period will be slower while
the database wakes.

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
| Instructions hidden in READMEs, job descriptions or visitor questions | Text passed as data, no tools during answering, injection tests |
| Visitors use up the quota or run up a bill | Limits, caching, fallback and a spending cap |
| A provider changes a model or its limits | Two providers behind one interface, with settings in one file |
| The laptop runs out of memory or disk | API models, small batches, data and tools on the drive with space |
| Docker setup cannot be run locally | Tested in CI once pushing is approved. Until then, reported as untested |
| The graph adds cost without better answers | Compared on the same questions and reported either way |
