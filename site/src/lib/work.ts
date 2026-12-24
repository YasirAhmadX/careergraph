import type { Fact, Link, SiteData } from "./types";

export interface SmallProject {
  id: string;
  name: string;
  date: string;
  text: string;
  facts: string[];
  links: Link[];
}

/** One job or project, large or small. */
export interface Work {
  id: string;
  name: string;
  detail: string;
  url: string;
}

const isSmall = (f: Fact) => f.kind === "row" && f.entry.startsWith("PRJ-") && f.text.startsWith(`${f.entry} |`);

/** Smaller projects come straight from the approved table rows. */
export function smallProjects({ content, facts }: SiteData): SmallProject[] {
  const github = content.person.links.find((l) => l.label === "GitHub")?.url;
  return facts.filter(isSmall).map((f) => {
    const [, name = "", repo = "", date = "", about = ""] = f.text.split(" | ");
    const labels = f.links.map((l) => l.label.replace(/^.*\.\s*/, ""));
    const text = labels.reduce((t, l) => t.replace(new RegExp(`\\s*${l}$`), ""), about);
    const links = f.links.map((l, i) => ({ ...l, label: labels[i] ?? l.label }));
    if (github && /^[\w.-]+$/.test(repo)) links.unshift({ label: "Code", url: `${github}/${repo}` });
    return { id: f.entry, name, date, text, facts: [f.id], links };
  });
}

/** Everything on the site that can show a skill, most important first. */
export function listWork(data: SiteData): Work[] {
  return [
    ...data.content.experience.map((j) => ({ id: j.id, name: j.org, detail: j.dates, url: `/experience/#${j.id.toLowerCase()}` })),
    ...data.content.projects.map((p) => ({ id: p.id, name: p.name, detail: p.area, url: `/work/${p.slug}/` })),
    ...smallProjects(data).map((p) => ({ id: p.id, name: p.name, detail: `Smaller build, ${p.date}`, url: `/work/#${p.id.toLowerCase()}` })),
  ];
}
