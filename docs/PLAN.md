# CareerGraph: plan

Status: proposed, waiting for approval. Prices were checked on 24 December 2026.

## 1. Goals

1. Answer questions about a career with a citation for every claim, and say "no
   evidence" when there is none.
2. Never credit the owner with a teammate's or an upstream author's work.
3. Show both sides when a source disagrees with the profile.
4. Draft a tailored resume in which every claim, number and link has evidence.
5. Report measured results, including the ones that disappoint.

## 2. Constraints

| Constraint | Effect on the design |
|---|---|
| Dual-core laptop, 8 GB RAM, no GPU | Small ONNX models on the CPU, no PyTorch, one heavy job at a time |
| No Docker on the development machine | Postgres runs from a portable install; Docker Compose is tested in CI |
| Real data is private | It lives outside the repository. The repository has a fictional person only |
| The portfolio site is static (GitHub Pages) | It can show recorded results, but cannot run the API |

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
    API --> W[Web app]
    API --> M[MCP server]
    API -. reviewed export .-> PS[Static portfolio page]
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
2. A small cross-encoder reranks the top 30 and keeps about 8.
3. The model returns claims, each with chunk IDs and an exact quote.
4. Code, not a model, checks that every quote is in the cited chunk. Claims that
   fail are dropped. If none survive, the answer is "no evidence found".
5. If a source conflicts with the profile, both are returned, marked as a conflict.

Citation checks do not use one provider's citation feature, so every model is
held to the same rule.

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
  web/           React and TypeScript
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

### Language model

Cost per question assumes 6,000 input and 1,000 output tokens, without caching.

| Model | Input / output per 1M tokens | Per question | Notes |
|---|---|---|---|
| Claude Haiku 5.5 | $0.10 / $0.50 | $0.001 | Bulk extraction. Candidate for answers |
| Gemini 3.5 Flash-Lite | $0.30 / $2.50 | $0.004 | Second provider, proves the swap works |
| Claude Sonnet 5.6 | $2 / $10 | $0.022 | **Proposed for answers and resume writing** |
| Claude Opus 5.6 | $4 / $20 | $0.044 | **Proposed as evaluation judge**, half price in batches |
| Local 4-bit model, up to about 4B | Free | $0 | Private, but slow on this CPU and weaker. Offline option only |

The judge differs from the model that answers, to reduce self-marking. Haiku is
compared with Sonnet on the development questions and replaces it if the scores
are close.

### Embeddings

| Model | Cost per 1M tokens | Notes |
|---|---|---|
| **bge-small-en-v1.5 on ONNX (proposed)** | Free | 384 dimensions, MIT licence, runs on the CPU, text never leaves the machine |
| Gemini Embedding 2 | $0.20 | Hosted alternative. Sends the whole corpus to Google |

### Privacy

- Embedding and reranking are local. A hosted model sees only the question and
  the passages retrieved for it, plus chunks sent for graph extraction.
- Google's free tier may use content to improve its products and its paid tier
  does not, so real data must not go through a free-tier key.
- Personal contact details and files with secrets never reach a model.

### Estimated spend

| Item | Estimate |
|---|---|
| Graph extraction, Haiku, about 4,000 chunks | $1 |
| 8 development runs of 70 questions (6 on Haiku, 2 on Sonnet), with a batched Opus judge | $13 |
| 2 held-out runs of 30 questions | $2 |
| About 200 manual questions, Sonnet | $4 |
| About 15 resume runs, Sonnet | $4 |
| **Total** | **about $24** |

These are estimates, not measurements. The chunk count is a guess until
ingestion runs. A hard limit in the provider layer stops calls when the budget
is reached, based on logged token use.

## 7. Evaluation

- 100 questions: facts, multi-step, "who built this part", conflicts and
  unanswerable. Split 70 development and 30 held out, balanced by type. The
  held-out set is scored once per phase and never used for tuning.
- Metrics: answer accuracy, citation accuracy, unsupported claims, correct
  refusals, recall@k, latency (p50 and p95) and cost.
- Baseline and graph retrieval run on the same questions, with confidence
  intervals. Thirty questions can only show large differences, so small gains
  will be reported as inconclusive.
- CI scores the fictional data set with recorded model replies, so it needs no
  key and costs nothing. Retrieval is scored live.

## 8. Portfolio site

The site is a static page, so it gets a CareerGraph project page with recorded
answers on the fictional person, a graph view, the results table and links. The
other projects are listed from one reviewed data file that holds only approved,
public claims. A live demo needs hosting and is planned in phase 7, not deployed.

## 9. Risks

| Risk | Response |
|---|---|
| Private data reaches the public repository | Separate folder, ignore rules, pre-commit scan, review before any push |
| Teammates' work credited to the owner | Per-file authorship, checked in tests and by "who built this" questions |
| Per-file authorship is coarse on shared files | Marked `shared`, and the answer says so |
| Instructions hidden in READMEs or job descriptions | Text passed as data, no tools during answering, injection tests |
| The laptop runs out of memory or disk | No PyTorch, small batches, data and tools on the drive with space |
| Docker setup cannot be run locally | Tested in CI once pushing is approved. Until then, reported as untested |
| The graph adds cost without better answers | Compared on the same questions and reported either way |
| The question set is written by the system's builder | The owner reviews every answer before scoring |
