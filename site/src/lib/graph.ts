/** Reads the knowledge graph at build time and works out where each node sits in space. */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimNode } from "d3-force-3d";
import { content } from "./data";
import { groupOf, SHELVES, type Excerpt, type GraphData, type GraphNode } from "./graph-types";
import type { Link } from "./types";
import { VIEWS, type ViewName } from "./views/view";
import { shownProjects } from "./work";

interface Built {
  entities: { id: string; type: string; name: string; description: string; when: string; team?: string; entry: string; links: Link[]; community: string }[];
  relations: { from: string; to: string; type: string; evidence: string[] }[];
  communities: { id: string; name: string; summary: string }[];
  evidence: (Excerpt & { id: string; about: string[] })[];
}

const folder = resolve(process.cwd(), process.env.SITE_DATA ?? "../sample_data/site");
const built: Built = JSON.parse(readFileSync(resolve(folder, "graph.json"), "utf8"));

/** The owner's choices for the graph page. The file and everything in it is optional. */
interface Choices {
  view?: ViewName;
  /** Nodes that belong in another category than the one worked out here, or that have none: category to node ids. */
  categories?: Record<string, string[]>;
  /** The drawing that stands for a node in the star chart, by a name from views/art.ts. */
  drawings?: Record<string, string>;
}
const file = resolve(folder, "graph-page.json");
const { view: chosen = "cloud", categories = {}, drawings = {} }: Choices = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
if (!VIEWS.includes(chosen)) throw new Error(`graph-page.json: "view" is "${chosen}", but it must be one of ${VIEWS.join(", ")}`);
export const view = chosen;

const areas = new Map(built.entities.filter((e) => e.type === "Skill area").map((e) => [e.id, e.name]));
const listed = new Map<string, string>([
  ...built.relations.flatMap((r): [string, string][] => (r.type === "INCLUDES" && areas.has(r.from) ? [[r.to, areas.get(r.from)!]] : [])).reverse(),
  ...Object.entries(categories).flatMap(([name, ids]) => ids.map((id): [string, string] => [id, name])),
]);
/** A project is listed under its area on the Work page, a skill under its skill area, anything else under its kind. */
function categoryOf(e: Built["entities"][number]): string {
  const kind = groupOf(e.type) === "skill" || e.type === "Project" ? undefined : SHELVES[e.type];
  return areas.get(e.id) ?? kind ?? listed.get(e.id) ?? content.projects.find((p) => p.id === e.entry)?.area ?? "Other";
}

const ORDER = ["fact", "slide", "document", "readme", "repository", "video", "notebook", "code"];
const themes = built.communities.map((c) => c.id);
const slugs = new Map(shownProjects(content).map((p) => [p.id, `/work/${p.slug}/`]));

/** Up to six texts for a node: those that only talk about it and little else come first. */
function excerpts(id: string): string[] {
  const own = built.relations.filter((r) => r.from === id || r.to === id).flatMap((r) => r.evidence);
  return built.evidence
    .filter((e) => e.about.includes(id))
    .map((e) => ({ id: e.id, rank: ORDER.indexOf(e.kind) + Math.min(e.about.length, 12) / 6 - (own.includes(e.id) ? 1.5 : 0) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 6)
    .map((e) => e.id);
}

function layout(): GraphData {
  const degree = new Map<string, number>();
  for (const r of built.relations) for (const id of [r.from, r.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const nodes: (SimNode & { id: string; theme: number })[] = built.entities.map((e) => ({ id: e.id, theme: themes.indexOf(e.community) }));
  const links = built.relations.map((r) => ({ source: r.from, target: r.to }));
  const pull = (alpha: number) => {
    // Nodes of one theme drift towards their shared middle, so themes show up as clusters.
    const middle = themes.map(() => ({ x: 0, y: 0, z: 0, n: 0 }));
    for (const n of nodes) {
      const m = middle[n.theme];
      if (m) { m.x += n.x ?? 0; m.y += n.y ?? 0; m.z += n.z ?? 0; m.n += 1; }
    }
    for (const n of nodes) {
      const m = middle[n.theme];
      if (!m) continue;
      n.vx = (n.vx ?? 0) + (m.x / m.n - (n.x ?? 0)) * alpha * 0.22;
      n.vy = (n.vy ?? 0) + (m.y / m.n - (n.y ?? 0)) * alpha * 0.22;
      n.vz = (n.vz ?? 0) + (m.z / m.n - (n.z ?? 0)) * alpha * 0.22;
    }
  };
  forceSimulation(nodes, 3)
    .force("link", forceLink(links).id((n) => n.id).distance(34).strength((l) => 1 / Math.min(degree.get(l.source.id) ?? 1, degree.get(l.target.id) ?? 1, 12)))
    .force("push", forceManyBody().strength(-95).distanceMax(420))
    .force("room", forceCollide(9))
    .force("middle", forceCenter())
    .force("themes", pull)
    .stop()
    .tick(320);
  const at = new Map(nodes.map((n) => [n.id, n]));
  const round = (v: number | undefined) => Math.round((v ?? 0) * 10) / 10;
  return {
    nodes: built.entities.map((e): GraphNode => {
      const p = at.get(e.id);
      const page = slugs.get(e.entry) ?? (e.type === "Job" ? `/experience/#${e.entry.toLowerCase()}` : undefined);
      return {
        id: e.id, type: e.type, group: groupOf(e.type), name: e.name, description: e.description, when: e.when, team: e.team ?? "",
        links: e.links, ...(page ? { page } : {}), ...(drawings[e.id] ? { art: drawings[e.id] } : {}), theme: themes.indexOf(e.community), category: categoryOf(e), degree: degree.get(e.id) ?? 0, evidence: excerpts(e.id),
        x: round(p?.x), y: round(p?.y), z: round(p?.z),
      };
    }),
    links: built.relations.map((r) => ({ source: r.from, target: r.to, type: r.type })),
    themes: built.communities.map(({ name, summary }) => ({ name, summary })),
  };
}

export const graph = layout();
const shown = new Set(graph.nodes.flatMap((n) => n.evidence));
export const evidence: Record<string, Excerpt> = Object.fromEntries(
  built.evidence.filter((e) => shown.has(e.id)).map(({ id, title, kind, text, url, place, author }) => [id, { title, kind, text: text.slice(0, 420), url, place, author }]),
);
/** What the graph holds, for the page's own text. */
export const counts = {
  nodes: graph.nodes.length,
  links: graph.links.length,
  evidence: built.evidence.length,
  repositories: graph.nodes.filter((n) => n.type === "Repository").length,
};
