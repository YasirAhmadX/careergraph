import { useEffect, useMemo, useRef, useState, type SubmitEvent } from "react";
import { Engine } from "../lib/engine.ts";
import type { Answer, Claim, Content, Job, Project, SiteData } from "../lib/types";
import ContactForm from "./ContactForm";
import "../styles/ask.css";

const API = import.meta.env.PUBLIC_API_URL;

interface Turn {
  id: number;
  question: string;
  answer?: Answer;
}

/** Ask the server. Any problem means the browser answers instead. */
async function askServer(question: string): Promise<Answer | undefined> {
  if (!API) return undefined;
  try {
    const reply = await fetch(`${API}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(15_000),
    });
    return reply.ok ? ((await reply.json()) as Answer) : undefined;
  } catch {
    return undefined;
  }
}

function Sentence({ claim, n, i }: { claim: Claim; n: number; i: number }) {
  return (
    <p style={{ "--i": i } as React.CSSProperties}>
      {claim.text}
      {claim.facts.length > 0 && (
        <button type="button" className="cite" data-facts={claim.facts.join(",")} aria-label={`Show the evidence: ${claim.text}`}>
          {n}
        </button>
      )}
    </p>
  );
}

function ProjectCard({ project }: { project: Project }) {
  const result = project.results[0];
  return (
    <a className="card" href={`/work/${project.slug}/`}>
      <b className="big">{project.name}</b>
      <span>{project.summary.text}</span>
      <span className="meta">{result ? `${result.value}, ${result.label}` : project.stack.slice(0, 4).join(", ")}</span>
    </a>
  );
}

function JobCard({ job }: { job: Job }) {
  return (
    <a className="card" href={`/experience/#${job.id.toLowerCase()}`}>
      <b className="big">{job.org}</b>
      <span>{job.title}</span>
      <span className="meta">{job.dates}</span>
    </a>
  );
}

function Reply({ answer, content, onAsk }: { answer: Answer; content: Content; onAsk: (q: string) => void }) {
  const projects = answer.projects.flatMap((id) => content.projects.find((p) => p.id === id) ?? []);
  const jobs = answer.jobs.flatMap((id) => content.experience.find((j) => j.id === id) ?? []);
  const name = content.person.name.split(" ")[0];
  let n = 0;
  return (
    <>
      <div className="says">
        {answer.kind === "none" && <p>I don't have anything about that here, so I won't guess. {name} can answer it directly.</p>}
        {answer.kind === "search" && <p className="note">Nothing here answers that directly. The closest facts are:</p>}
        {answer.text.map((claim, i) => <Sentence key={i} claim={claim} i={i} n={claim.facts.length > 0 ? ++n : 0} />)}
      </div>
      {(projects.length > 0 || jobs.length > 0) && (
        <div className="cards">
          {jobs.map((j) => <JobCard key={j.id} job={j} />)}
          {projects.map((p) => <ProjectCard key={p.id} project={p} />)}
        </div>
      )}
      {answer.recognition && (
        <ul className="awards">
          {content.recognition.map((r) => <li key={r.title}><span className="soft">{r.year}</span><span><b>{r.title}.</b> {r.text}</span></li>)}
        </ul>
      )}
      {(answer.skills || answer.work || answer.match || answer.how) && (
        <div className="links">
          {answer.match && <a className="button" href="/match/">Match a job description</a>}
          {answer.work && <a className="button quiet" href="/work/">See all my work</a>}
          {answer.skills && <a className="button quiet" href="/skills/">See every skill and where I used it</a>}
          {answer.how && <a className="button quiet" href="/how-it-works/">How this site answers</a>}
        </div>
      )}
      {answer.profiles && <div className="links">{content.person.links.map((l) => <a key={l.url} href={l.url} rel="noopener">{l.label}</a>)}</div>}
      {answer.contact && content.person.formEndpoint && <ContactForm endpoint={content.person.formEndpoint} />}
      {answer.contact && <div className="links">{content.person.links.slice(0, 2).map((l) => <a key={l.url} href={l.url} rel="noopener">{l.label}</a>)}</div>}
      {answer.next.length > 0 && (
        <div className="starters" aria-label="Follow-up questions">
          {answer.next.map((q) => <button key={q} type="button" onClick={() => onAsk(q)}>{q}</button>)}
        </div>
      )}
    </>
  );
}

export default function Ask({ content }: { content: Content }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [data, setData] = useState<SiteData>();
  const [text, setText] = useState("");
  const last = useRef<HTMLElement>(null);
  const engine = useMemo(() => new Engine(data ?? { content, facts: [] }), [data, content]);

  useEffect(() => {
    fetch("/data.json").then((r) => r.json()).then(setData).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (turns.length > 0) last.current?.scrollIntoView({ block: "start" });
  }, [turns.length]);

  async function ask(question: string) {
    const q = question.trim().slice(0, 300);
    if (!q) return;
    const id = Date.now();
    setText("");
    const local = engine.answer(q);
    // Prepared answers are already checked, so they never use the server.
    const needsServer = Boolean(API) && local.kind !== "written";
    setTurns((all) => [...all, needsServer ? { id, question: q } : { id, question: q, answer: local }]);
    if (!needsServer) return;
    const answer = (await askServer(q)) ?? local;
    setTurns((all) => all.map((t) => (t.id === id ? { ...t, answer } : t)));
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void ask(text);
  }

  const talking = turns.length > 0;
  return (
    <section className={`ask wrap${talking ? " talking" : ""}`}>
      <div className="hero">
      <div>
      <h1>{talking ? content.person.name : `I'm ${content.person.name}. ${content.person.hello}`}</h1>
      {!talking && <p className="intro">{content.person.intro.text}</p>}
      <div className="turns" aria-live="polite">
        {turns.map((t, i) => (
          <article className="turn" key={t.id} ref={i === turns.length - 1 ? last : null}>
            <p className="question">{t.question}</p>
            {t.answer ? <Reply answer={t.answer} content={content} onAsk={(q) => void ask(q)} /> : <p className="note">Checking the evidence…</p>}
          </article>
        ))}
      </div>
      <form className="box" onSubmit={submit}>
        <label className="hidden-label" htmlFor="question">Your question</label>
        <input id="question" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" placeholder={talking ? "Ask something else" : "Ask about a project, a skill or a job"} />
        <button className="button" disabled={!text.trim()}>Ask</button>
      </form>
      {!talking && (
        <div className="starters">
          {content.starters.map((q) => <button key={q} type="button" onClick={() => void ask(q)}>{q}</button>)}
        </div>
      )}
      <p className="promise">Every claim has a number. Click it to see the evidence.</p>
      </div>
      {!talking && content.recognition.length > 0 && (
        <aside className="paper proof" aria-label="Recent results">
          <header><h2>Recent results</h2><span>{content.recognition[0]?.year}</span></header>
          <ul>
            {content.recognition.slice(0, 3).map((r) => (
              <li key={r.title}>
                <span className="from">{r.title}</span>
                <span>{r.text}</span>
                <button type="button" data-facts={r.facts.join(",")} aria-label={`Show the evidence: ${r.title}`}>Show the evidence</button>
              </li>
            ))}
          </ul>
        </aside>
      )}
      </div>
    </section>
  );
}
