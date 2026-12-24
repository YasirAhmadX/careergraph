import { useState } from "react";
import type { Skill } from "../lib/skills.ts";
import type { Work } from "../lib/work.ts";
import "../styles/skills.css";

/** Pick a skill to see the work that used it, or a piece of work to see its skills. */
export default function SkillMap({ skills, work }: { skills: Skill[]; work: Work[] }) {
  const [picked, setPicked] = useState<string>();
  const shown = skills.filter((s) => s.usedIn.length > 0).sort((a, b) => b.usedIn.length - a.usedIn.length);
  const listed = skills.filter((s) => s.usedIn.length === 0);
  const skill = shown.find((s) => s.name === picked);
  const place = work.find((w) => w.id === picked);
  const toggle = (id: string) => setPicked((now) => (now === id ? undefined : id));
  // Keep the order of the skills list, with unlisted tools last.
  const order = [...new Set(skills.map((s) => s.group))].sort((a, b) => Number(a === "Also used") - Number(b === "Also used"));
  const byGroup = (items: Skill[]) => order.flatMap((g) => {
    const inGroup = items.filter((s) => s.group === g);
    return inGroup.length > 0 ? [[g, inGroup] as const] : [];
  });
  const main = work.filter((w) => !w.url.startsWith("/work/#"));

  return (
    <>
      <div className="map">
        <div className="map-skills">
          {byGroup(shown).map(([group, items]) => (
            <section key={group}>
              <h2>{group}</h2>
              <ul>
                {items.map((s) => (
                  <li key={s.name}>
                    <button type="button" className={place && !s.usedIn.includes(place.id) ? "dim" : ""} aria-pressed={picked === s.name} onClick={() => toggle(s.name)}>
                      {s.name}
                      <span aria-label={`used in ${s.usedIn.length}`}>{s.usedIn.length}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <aside className="map-work" aria-live="polite">
          <h2>{skill?.name ?? (place ? `Used in ${place.name}` : "Where I used them")}</h2>
          {!picked && <p className="soft">Pick a skill to see the work behind it, or a piece of work to see its skills.</p>}
          <ul>
            {(skill ? work.filter((w) => skill.usedIn.includes(w.id)) : main).map((w) => (
              <li key={w.id} className={place && place.id !== w.id ? "dim" : ""}>
                <button type="button" aria-pressed={picked === w.id} onClick={() => toggle(w.id)}>{w.name}<span>{w.detail}</span></button>
                <a href={w.url} aria-label={`Open ${w.name}, ${w.detail}`}>Open</a>
              </li>
            ))}
          </ul>
          {skill && <button type="button" className="button quiet" data-facts={skill.facts.slice(0, 6).join(",")}>Show the evidence</button>}
        </aside>
      </div>
      {listed.length > 0 && (
        <details className="listed">
          <summary>{listed.length} more skills on my list, not shown by the work here</summary>
          <dl>
            {byGroup(listed).map(([group, items]) => (
              <div key={group}><dt>{group}</dt><dd>{items.map((s) => s.name).join(", ")}</dd></div>
            ))}
          </dl>
        </details>
      )}
    </>
  );
}
