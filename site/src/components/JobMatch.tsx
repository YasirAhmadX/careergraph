import { useMemo, useState } from "react";
import { listOf } from "../lib/engine.ts";
import { matchJob, type Elsewhere, type Skill } from "../lib/skills.ts";
import type { Work } from "../lib/work.ts";
import "../styles/skills.css";

interface Props {
  skills: Skill[];
  work: Work[];
  elsewhere: Elsewhere[];
}

export default function JobMatch({ skills, work, elsewhere }: Props) {
  const [text, setText] = useState("");
  const match = useMemo(() => matchJob(text, skills, elsewhere), [text, skills, elsewhere]);
  const names = new Map(work.map((w) => [w.id, w.name]));
  const enough = text.trim().length > 20;
  const nothing = match.used.length + match.listed.length + match.elsewhere.length + match.missing.length === 0;

  return (
    <div className="match">
      <label className="field">
        Job description
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the requirements here" />
      </label>
      <p className="soft">It stays in your browser. Nothing is sent or saved.</p>
      <div className="found" aria-live="polite">
        {enough && nothing && <p>No skills I recognise in that text. Try pasting the requirements section.</p>}
        {enough && match.used.length > 0 && (
          <section>
            <h2>Shown in my work</h2>
            <ul>
              {match.used.map((s) => (
                <li key={s.name}>
                  <b>{s.name}</b>
                  <span>
                    {listOf([...new Set(s.usedIn.map((id) => names.get(id) ?? id))])}
                    <button type="button" className="cite" data-facts={s.facts.slice(0, 6).join(",")} aria-label={`Show the evidence for ${s.name}`}>source</button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {enough && match.listed.length > 0 && (
          <section>
            <h2>On my skills list</h2>
            <p>{listOf(match.listed.map((s) => s.name))}. The work on this site doesn't show these, so ask me about them.</p>
          </section>
        )}
        {enough && match.elsewhere.length > 0 && (
          <section>
            <h2>Mentioned elsewhere</h2>
            <ul>
              {match.elsewhere.map((e) => (
                <li key={e.name}>
                  <b>{e.name}</b>
                  <span>
                    {e.text}
                    <button type="button" className="cite" data-facts={e.facts.join(",")} aria-label={`Show the evidence for ${e.name}`}>source</button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {enough && match.missing.length > 0 && (
          <section>
            <h2>Not covered here</h2>
            <p>{listOf(match.missing)}. This site has no evidence either way.</p>
          </section>
        )}
        {enough && !nothing && <p><a className="button" href="/chat/#q=How%20can%20I%20contact%20you%3F">Get in touch about this role</a></p>}
      </div>
    </div>
  );
}
