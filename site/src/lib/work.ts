import type { Content, Fact, Link, Project, SiteData } from "./types";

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

/** Work lists what a visitor can open: code or a demo. Ideas and slides stay in the chat and the graph. */
export const canOpen = (project: { links: Link[] }) => project.links.length > 0;
export const shownProjects = (content: Content): Project[] => content.projects.filter(canOpen);

const isSmall = (f: Fact) => f.kind === "row" && f.entry.startsWith("PRJ-") && f.text.startsWith(`${f.entry} |`);

/** Smaller projects come straight from the approved table rows, unless they have a page of their own. */
export function smallProjects({ content, facts }: SiteData): SmallProject[] {
  const github = content.person.links.find((l) => l.label === "GitHub")?.url;
  const paged = new Set(content.projects.map((p) => p.id));
  return facts.filter((f) => isSmall(f) && !paged.has(f.entry)).map((f) => {
    const [, name = "", cell = "", date = "", about = ""] = f.text.split(" | ");
    const repo = cell.replace(/\.\s+/g, "."); // the table breaks long names after a dot
    const labels = f.links.map((l) => l.label.replace(/^.*\.\s*/, ""));
    const text = labels.reduce((t, l) => t.replace(new RegExp(`\\s*${l}$`), ""), about);
    const links = f.links.map((l, i) => ({ ...l, label: labels[i] ?? l.label }));
    if (github && /^[\w.-]+$/.test(repo)) links.unshift({ label: "Code", url: `${github}/${repo}` });
    return { id: f.entry, name, date, text, facts: [f.id], links };
  }).filter(canOpen);
}

/** Everything on the site that can show a skill, most important first. */
export function listWork(data: SiteData): Work[] {
  return [
    ...data.content.experience.map((j) => ({ id: j.id, name: j.org, detail: j.dates, url: `/experience/#${j.id.toLowerCase()}` })),
    ...data.content.projects.map((p) => ({ id: p.id, name: p.name, detail: p.area, url: canOpen(p) ? `/work/${p.slug}/` : `/chat/#q=${encodeURIComponent(`Tell me about ${p.name}`)}` })),
    ...smallProjects(data).map((p) => ({ id: p.id, name: p.name, detail: `Smaller build, ${p.date}`, url: `/work/#${p.id.toLowerCase()}` })),
  ];
}
