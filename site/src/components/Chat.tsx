import { ArrowUp, ChevronRight, Ellipsis, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type SubmitEvent } from "react";
import { Engine } from "../lib/engine.ts";
import type { Answer, Claim, Content, Job, Quick, SiteData } from "../lib/types";
import Avatar from "./Avatar";
import ContactForm from "./ContactForm";
import { ICONS, askLink } from "./icons";
import ProjectCards from "./ProjectCards";

const API = import.meta.env.PUBLIC_API_URL;

/** Ask the server. Any problem means the browser answers instead. */
async function askServer(question: string, earlier: string): Promise<Answer | undefined> {
  if (!API) return undefined;
  try {
    const reply = await fetch(`${API}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, earlier }),
      signal: AbortSignal.timeout(15_000),
    });
    return reply.ok ? ((await reply.json()) as Answer) : undefined;
  } catch {
    return undefined;
  }
}

/** The question lives after the # in the address, so Back works and it is never sent anywhere. */
const asked = () => decodeURIComponent(location.hash.match(/^#q=(.*)$/)?.[1] ?? "").slice(0, 300);
const ask = (question: string) => {
  location.hash = askLink(question).split("#")[1] ?? "";
};

function Profile({ content }: { content: Content }) {
  const now = content.experience.find((j) => /present/i.test(j.dates));
  const lines = [content.education[0]?.title, now && `${now.title.split(",")[0]}, ${now.org}`].filter(Boolean);
  return (
    <section className="profile">
      <Avatar src={content.person.avatar} />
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

function Reply({ answer, content, engine }: { answer: Answer; content: Content; engine: Engine }) {
  const projects = answer.projects.flatMap((id) => content.projects.find((p) => p.id === id) ?? []);
  const jobs = answer.jobs.flatMap((id) => content.experience.find((j) => j.id === id) ?? []);
  const resume = (answer.resume || answer.me) && content.person.resume;
  let n = 0;
  return (
    <>
      <div className="says">
        {answer.kind === "none" && <p>I don't have anything about that here, so I won't guess. Send me a message and I'll answer it myself.</p>}
        {answer.kind === "search" && <p>Nothing here answers that directly. The closest facts are:</p>}
        {answer.text.map((claim, i) => (
          <p key={i} style={{ "--i": i } as React.CSSProperties}>
            {claim.text}
            {claim.facts.length > 0 && (
              <button type="button" className="cite" data-facts={claim.facts.join(",")} aria-label={`Show the evidence: ${claim.text}`}>{++n}</button>
            )}
          </p>
        ))}
      </div>
      {answer.kind === "live" && <p className="source">Written by AI from my approved facts. Click a number to check it.</p>}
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

export default function Chat({ quick, groups, avatar }: { quick: Quick[]; groups: Content["groups"]; avatar: string | undefined }) {
  const [data, setData] = useState<SiteData>();
  const [question, setQuestion] = useState("");
  const latest = useRef("");
  const earlier = useRef("");
  const [answer, setAnswer] = useState<Answer>();
  const [talking, setTalking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const more = useRef<HTMLDialogElement>(null);
  const engine = useMemo(() => data && new Engine(data), [data]);

  useEffect(() => {
    fetch("/data.json").then((r) => r.json()).then(setData).catch(() => setFailed(true));
    const read = () => {
      const next = asked();
      if (next !== latest.current) earlier.current = latest.current;
      latest.current = next;
      setQuestion(next);
      setAnswer(undefined);
      more.current?.close();
      scrollTo({ top: 0, behavior: "instant" });
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);

  useEffect(() => {
    if (!engine || !question) return undefined;
    let current = true;
    let quiet = 0;
    const local = engine.answer(question);
    const show = (a: Answer) => {
      if (!current) return;
      setAnswer(a);
      setTalking(true);
      const length = a.text.reduce((sum, c) => sum + c.text.length, 60);
      quiet = window.setTimeout(() => setTalking(false), Math.min(4000, length * 14));
    };
    // The language model is only for questions that the quick answer does not cover.
    if (!API || engine.settles(question, local)) show(local);
    else {
      void askServer(question, earlier.current).then((live) => {
        const useful = live && (live.kind !== "none" || local.kind === "search");
        show(useful ? { ...live, next: live.next.length > 0 ? live.next : engine.starters } : local);
      });
    }
    return () => {
      current = false;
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
      <div className={`face${question ? " small" : ""}`}><Avatar src={avatar} talking={talking} /></div>
      <h1 className={question ? "question" : ""}>{question || "What would you like to know?"}</h1>
      <div className="reply" aria-live="polite">
        {!question && <Suggestions groups={groups} />}
        {question && failed && <p>The answers didn't load. Check your connection and reload the page.</p>}
        {question && !answer && !failed && <p className="dots" aria-label="Loading"><i /><i /><i /></p>}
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
        <form className="ask" onSubmit={submit}>
          <label className="hidden-label" htmlFor="question">Your question</label>
          <input id="question" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" placeholder="Ask me anything…" />
          <button disabled={!text.trim()} aria-label="Ask"><ArrowUp size={20} /></button>
        </form>
        {API && <p className="notice">Some questions go to Google's Gemini. Please don't include private details.</p>}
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
