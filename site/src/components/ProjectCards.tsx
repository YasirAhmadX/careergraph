import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Claim, Project } from "../lib/types";
import { canOpen } from "../lib/work";

/** Each area of work has its own colours and drawing, for projects without a picture. */
const LOOKS: Record<string, [from: string, to: string, art: string]> = {
  "AI agents": ["#2563eb", "#7c3aed", "M20 70a9 9 0 1 0 18 0 9 9 0 1 0-18 0M80 30a9 9 0 1 0 18 0 9 9 0 1 0-18 0M90 100a9 9 0 1 0 18 0 9 9 0 1 0-18 0M37 65 81 35M37 75 91 96M90 39 98 91"],
  "Computer vision": ["#0f766e", "#22a06b", "M20 45V22h23M77 22h23v23M100 77v23H77M43 100H20V77M42 61a18 18 0 1 0 36 0 18 18 0 1 0-36 0"],
  "Robotics and IoT": ["#c2410c", "#e8912d", "M54 88a7 7 0 1 0 14 0 7 7 0 1 0-14 0M43 70a26 26 0 0 1 36 0M31 55a43 43 0 0 1 60 0M19 40a60 60 0 0 1 84 0"],
  "Data science": ["#a21caf", "#e0457b", "M20 100V68M42 100V48M64 100V60M86 100V30M108 100V18"],
  "Language models": ["#334155", "#5b7a99", "M18 30h84M18 50h64M18 70h84M18 90h44"],
};
const PLAIN = LOOKS["Data science"]!;

function Cited({ claim }: { claim: Claim }) {
  return (
    <>
      {claim.text}
      <button type="button" className="cite" data-facts={claim.facts.join(",")} aria-label={`Show the evidence: ${claim.text}`}>source</button>
    </>
  );
}

function Details({ project, onClose }: { project: Project; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog className="details" ref={dialog} onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()} aria-labelledby="details-title">
      <div>
        <button type="button" className="round close" onClick={() => dialog.current?.close()} aria-label="Close"><X size={18} /></button>
        <p className="soft">{[project.area, project.year, project.team].filter(Boolean).join(", ")}</p>
        <h2 id="details-title">{project.name}</h2>
        <p className="lead"><Cited claim={project.summary} /></p>
        {project.results.length > 0 && (
          <dl>
            {project.results.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
          </dl>
        )}
        {project.role && <p><b>My part.</b> <Cited claim={project.role} /></p>}
        {project.points.length > 0 && <ul>{project.points.map((p) => <li key={p.text}><Cited claim={p} /></li>)}</ul>}
        <p className="pills">{project.stack.map((s) => <span key={s}>{s}</span>)}</p>
        <p className="links">
          {project.links.map((l) => <a className="button quiet" key={l.url} href={l.url} rel="noopener">{l.label}</a>)}
          {canOpen(project) && <a className="button quiet" href={`/work/${project.slug}/`}>Full page</a>}
        </p>
      </div>
    </dialog>
  );
}

export default function ProjectCards({ projects }: { projects: Project[] }) {
  const [open, setOpen] = useState<Project>();
  const strip = useRef<HTMLUListElement>(null);
  const slide = (way: number) => strip.current?.scrollBy({ left: way * 272, behavior: "smooth" });
  return (
    <section className="carousel" aria-label="Projects">
      <ul ref={strip}>
        {projects.map((p) => {
          const [from, to, art] = LOOKS[p.area] ?? PLAIN;
          const result = p.results[0];
          return (
            <li key={p.id}>
              <button type="button" className={p.thumb ? "project pictured" : "project"} style={{ "--from": from, "--to": to } as React.CSSProperties} onClick={() => setOpen(p)}>
                {p.thumb ? <img src={p.thumb} alt="" width={256} height={336} loading="lazy" /> : <svg viewBox="0 0 120 120" aria-hidden="true"><path d={art} /></svg>}
                <span>{p.area}</span>
                <strong>{p.name}</strong>
                <span className="foot">{result ? <><b>{result.value}</b>{result.label}</> : p.summary.text}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {projects.length > 2 && (
        <p className="arrows">
          <button type="button" className="round" onClick={() => slide(-1)} aria-label="Earlier projects"><ChevronLeft size={20} /></button>
          <button type="button" className="round" onClick={() => slide(1)} aria-label="More projects"><ChevronRight size={20} /></button>
        </p>
      )}
      {open && <Details project={open} onClose={() => setOpen(undefined)} />}
    </section>
  );
}
