import { ArrowUp, ChevronRight, Ellipsis, Share2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type SubmitEvent } from "react";
import { askAgents, live, type Step } from "../lib/ask";
import { Engine } from "../lib/engine.ts";
import { bend } from "../lib/glass";
import { sources } from "../lib/sources";
import type { Answer, Claim, Content, Job, Quick, SiteData } from "../lib/types";
import Avatar from "./Avatar";
import ContactForm from "./ContactForm";
import { ICONS, askLink } from "./icons";
import ProjectCards from "./ProjectCards";

/** The question lives after the # in the address, so Back works and it is never sent anywhere. */
const asked = () => decodeURIComponent(location.hash.match(/^#q=(.*)$/)?.[1] ?? "").slice(0, 600);
const ask = (question: string) => {
  location.hash = askLink(question).split("#")[1] ?? "";
};

function Profile({ content }: { content: Content }) {
  const now = content.experience.find((j) => /present/i.test(j.dates));
  const lines = [content.education[0]?.title, now && `${now.title.split(",")[0]}, ${now.org}`].filter(Boolean);
  return (
    <section className="profile">
      <Avatar src={content.person.avatar} drawing={content.person.drawing} />
      <div>
        <h2>{content.person.name}</h2>
        <p className="soft">{content.person.role}</p>
        <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
        {content.person.available && <p className="open">{content.person.available.text}</p>}
        <p className="pills">{[...new Set(content.projects.map((p) => p.area))].map((a) => <span key={a}>{a}</span>)}</p>
      </div>
    </section>
  );
}

function Skills({ engine }: { engine: Engine }) {
  const shown = engine.skills.filter((s) => s.usedIn.length > 0 && s.group !== "Also used");
  return (
    <section className="skill-groups">
      {[...new Set(shown.map((s) => s.group))].map((group) => (
        <div key={group}>
          <h3>{group}</h3>
          <p className="pills">
            {shown.filter((s) => s.group === group).sort((a, b) => b.usedIn.length - a.usedIn.length).map((s) => (
              <a key={s.name} href={askLink(`Have you used ${s.name}?`)}>{s.name}</a>
            ))}
          </p>
        </div>
      ))}
    </section>
  );
}

function Jobs({ jobs }: { jobs: Job[] }) {
  return (
    <ul className="panel">
      {jobs.map((j) => (
        <li key={j.id}>
          <a href={`/experience/#${j.id.toLowerCase()}`}>
            <span><b>{j.org}</b>{j.title}</span>
            <span className="soft">{j.dates}</span>
            <ChevronRight size={18} />
          </a>
        </li>
      ))}
    </ul>
  );
}

function Records({ items }: { items: Claim[] }) {
  return (
    <ul className="panel">
      {items.map((r) => <li key={r.title}><span><b>{r.title}</b>{r.text}</span><span className="soft">{r.year}</span></li>)}
    </ul>
  );
}

function Contact({ content }: { content: Content }) {
  const { links, formEndpoint } = content.person;
  return (
    <section className="contact-card">
      <h2>Contact</h2>
      <p className="links">{links.slice(0, 2).map((l) => <a key={l.url} href={l.url} rel="noopener">{l.label}</a>)}</p>
      {formEndpoint && <ContactForm endpoint={formEndpoint} />}
    </section>
  );
}

/** Text with **names** in bold. */
const rich = (text: string) => text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));

const AGENTS: [Step["agent"], string][] = [["guard", "Guard"], ["graph", "Graph agent"], ["writer", "Editor"]];

/** The three agents at work. */
function Working({ steps }: { steps: Step[] }) {
  const now = steps.at(-1)?.agent ?? "guard";
  const at = AGENTS.findIndex(([agent]) => agent === now);
  return (
    <ol className="agents" aria-label="Working on it">
      {AGENTS.map(([agent, name], i) => (
        <li key={agent} className={i < at ? "done" : i === at ? "now" : ""}>
          <b>{name}</b>
          <span>{steps.findLast((s) => s.agent === agent)?.note ?? (i === 0 ? "Checking the question" : "")}</span>
        </li>
      ))}
    </ol>
  );
}

/** How a live answer was made, and the way to see it in the graph. */
function Made({ answer }: { answer: Answer }) {
  const count = Object.keys(answer.sources ?? {}).length;
  return (
    <div className="made">
      <details>
        <summary>Checked against {count} {count === 1 ? "source" : "sources"} in CareerGraph</summary>
        <ol>
          <li>The guard let the question through.</li>
          <li>The graph agent searched CareerGraph.</li>
          {(answer.steps ?? []).map((s) => <li key={s}>{s}.</li>)}
          <li>Code matched every sentence to its source.</li>
          <li>The editor removed personal details and wrote the reply.</li>
        </ol>
      </details>
      {answer.nodes && answer.nodes.length > 0 && (
        <a href={`/graph/#set=${encodeURIComponent(answer.nodes.join(","))}`}><Share2 size={15} />See it in the graph</a>
      )}
    </div>
  );
}

/** Cards that go with a well-known question, such as the profile for "Who are you?". */
const CARDS = ["me", "skills", "recognition", "education", "certifications", "contact", "work", "match", "how", "profiles", "resume"] as const;

function Reply({ answer, content, engine }: { answer: Answer; content: Content; engine: Engine }) {
  const projects = answer.projects.flatMap((id) => content.projects.find((p) => p.id === id) ?? []);
  const jobs = answer.jobs.flatMap((id) => content.experience.find((j) => j.id === id) ?? []);
  const resume = (answer.resume || answer.me) && content.person.resume;
  let n = 0;
  return (
    <>
      <div className="says">
        {answer.backup && <p className="soft">The AI agents aren't available right now, so this is a prepared answer.</p>}
        {answer.kind === "none" && answer.text.length === 0 && <p>I don't have anything about that here, so I won't guess. Send me a message and I'll answer it myself.</p>}
        {answer.kind === "search" && <p>Nothing here answers that directly. The closest facts are:</p>}
        {answer.text.map((claim, i) => (
          <p key={i} className={claim.bullet ? "bullet" : undefined} style={{ "--i": i } as React.CSSProperties}>
            {rich(claim.text)}
            {claim.facts.length > 0 && (
              <button type="button" className="cite" data-facts={claim.facts.join(",")} aria-label={`Show the evidence: ${claim.text}`}>{++n}</button>
            )}
          </p>
        ))}
      </div>
      {answer.kind === "live" && <Made answer={answer} />}
      {answer.me && <Profile content={content} />}
      {projects.length > 0 && <ProjectCards projects={projects} />}
      {jobs.length > 0 && <Jobs jobs={jobs} />}
      {answer.skills && <Skills engine={engine} />}
      {answer.recognition && <Records items={content.recognition} />}
      {answer.education && <Records items={content.education} />}
      {answer.certifications && <Records items={content.certifications} />}
      {(answer.skills || answer.work || answer.match || answer.how || resume) && (
        <p className="links">
          {resume && <a className="button" href={resume} target="_blank" rel="noopener">Open my resume (PDF)</a>}
          {answer.match && <a className="button" href="/match/">Match a job description</a>}
          {answer.work && <a className="button quiet" href="/work/">See all my work</a>}
          {answer.skills && <a className="button quiet" href="/skills/">Skills and where I used them</a>}
          {answer.how && <a className="button quiet" href="/how-it-works/">How this site answers</a>}
        </p>
      )}
      {answer.profiles && <p className="links">{content.person.links.map((l) => <a className="button quiet" key={l.url} href={l.url} rel="noopener">{l.label}</a>)}</p>}
      {answer.contact && <Contact content={content} />}
      {answer.next.length > 0 && (
        <p className="next" aria-label="Follow-up questions">
          {answer.next.map((q) => <a key={q} href={askLink(q)}>{q}</a>)}
        </p>
      )}
    </>
  );
}

function Suggestions({ groups }: { groups: Content["groups"] }) {
  return (
    <div className="suggestions">
      {groups.map((g) => (
        <section key={g.name}>
          <h3>{g.name}</h3>
          <ul>{g.questions.map((q) => <li key={q}><a href={askLink(q)}>{q}<ChevronRight size={16} /></a></li>)}</ul>
        </section>
      ))}
    </div>
  );
}

export default function Chat({ quick, groups, person }: { quick: Quick[]; groups: Content["groups"]; person: Pick<Content["person"], "avatar" | "drawing"> }) {
  const [data, setData] = useState<SiteData>();
  const [question, setQuestion] = useState("");
  const latest = useRef("");
  const earlier = useRef("");
  const [answer, setAnswer] = useState<Answer>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [talking, setTalking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const more = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const engine = useMemo(() => data && new Engine(data), [data]);

  useEffect(() => (box.current ? bend(box.current) : undefined), []);

  useEffect(() => {
    fetch("/data.json").then((r) => r.json()).then(setData).catch(() => setFailed(true));
    const read = () => {
      const next = asked();
      if (next !== latest.current) earlier.current = latest.current;
      latest.current = next;
      setQuestion(next);
      setAnswer(undefined);
      setSteps([]);
      more.current?.close();
      scrollTo({ top: 0, behavior: "instant" });
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);

  useEffect(() => {
    if (!engine || !question) return undefined;
    const stop = new AbortController();
    let quiet = 0;
    const local = engine.answer(question);
    const show = (a: Answer) => {
      if (stop.signal.aborted) return;
      setAnswer(a);
      setTalking(true);
      const length = a.text.reduce((sum, c) => sum + c.text.length, 60);
      quiet = window.setTimeout(() => setTalking(false), Math.min(4000, length * 14));
    };
    // The agents answer every question. The browser only steps in when they can't be reached.
    if (!live) show(local);
    else {
      void askAgents(question, earlier.current, (step) => setSteps((now) => [...now, step]), stop.signal).then((reply) => {
        if (!reply) return show({ ...local, backup: true });
        for (const [id, source] of Object.entries(reply.sources ?? {})) sources.set(id, source);
        const known = reply.kind === "live" && engine.settles(question, local);
        const cards = known ? Object.fromEntries(CARDS.filter((c) => local[c]).map((c) => [c, true])) : {};
        return show({ ...cards, ...reply, next: reply.next.length > 0 ? reply.next : engine.starters });
      });
    }
    return () => {
      stop.abort();
      clearTimeout(quiet);
      setTalking(false);
    };
  }, [engine, question]);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    ask(text.trim());
    setText("");
  }

  return (
    <div className="chat">
      <div className={`face${question ? " small" : ""}`}><Avatar src={person.avatar} drawing={person.drawing} talking={talking} /></div>
      <h1 className={question ? "question" : ""}>{question || "What would you like to know?"}</h1>
      <div className="reply" aria-live="polite">
        {!question && <Suggestions groups={groups} />}
        {question && failed && <p>The answers didn't load. Check your connection and reload the page.</p>}
        {question && !answer && !failed && (live ? <Working steps={steps} /> : <p className="dots" aria-label="Loading"><i /><i /><i /></p>)}
        {data && engine && answer && <Reply key={question} answer={answer} content={data.content} engine={engine} />}
      </div>
      <div className="dock">
        <nav aria-label="Quick questions">
          {quick.map((q) => {
            const Icon = ICONS[q.icon];
            return <a key={q.label} className={`tile ${q.icon}`} href={askLink(q.ask)}><Icon size={18} />{q.label}</a>;
          })}
          <button type="button" className="tile" onClick={() => more.current?.showModal()} aria-label="More questions"><Ellipsis size={18} /></button>
        </nav>
        <form className="ask" ref={box} onSubmit={submit}>
          <label className="hidden-label" htmlFor="question">Your question</label>
          <input id="question" value={text} onChange={(e) => setText(e.target.value)} maxLength={600} autoComplete="off" placeholder="Ask me anything…" />
          <button disabled={!text.trim()} aria-label="Ask"><ArrowUp size={20} /></button>
          {live && <p className="notice">AI from Google or Groq answers. Please don't include private details.</p>}
        </form>
      </div>
      <dialog className="more" ref={more} onClick={(e) => e.target === more.current && more.current.close()} aria-labelledby="more-title">
        <div>
          <header>
            <h2 id="more-title">More questions</h2>
            <button type="button" className="round" onClick={() => more.current?.close()} aria-label="Close"><X size={18} /></button>
          </header>
          <Suggestions groups={groups} />
        </div>
      </dialog>
    </div>
  );
}
