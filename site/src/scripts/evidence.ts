/** Opens the evidence slip for any button that carries data-facts. */
import type { Excerpt } from "../lib/graph-types";
import { sources } from "../lib/sources";
import type { Content, Fact } from "../lib/types";
import { listWork } from "../lib/work";

const dialog = document.querySelector<HTMLDialogElement>("dialog.slip");
const list = dialog?.querySelector("ul");
let data: Promise<{ content: Content; facts: Fact[] }> | undefined;

function sourceName(fact: Fact, content: Content): string {
  const job = content.experience.find((j) => j.id === fact.entry);
  if (job) return `${job.org}, ${job.dates}`;
  return listWork({ content, facts: [fact] }).find((w) => w.id === fact.entry)?.name ?? fact.section;
}

function statusText(fact: Fact, name: string): [string, boolean] {
  if (fact.status === "confirmed") return [`Confirmed by ${name}`, false];
  if (fact.status === "evidence") return ["Seen in code, files or documents", false];
  return [`From ${name}'s profile`, true];
}

function add(parent: Element, tag: string, text: string, className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function addLink(parent: Element, label: string, url: string): void {
  const link = add(parent, "a", label) as HTMLAnchorElement;
  link.href = url;
  link.rel = "noopener";
}

const KINDS: Record<string, string> = { readme: "From the README", code: "From the code", notebook: "From a notebook", repository: "From the repository's history", video: "From the video", slide: "From the slides", document: "From design notes that are not public" };

/** Evidence outside the approved facts: an excerpt of a public source, or a node of the graph. */
function addExcerpt(parent: Element, id: string, e: Excerpt): void {
  const item = add(parent, "li", "");
  add(item, "span", e.title, "from");
  add(item, "span", e.text.length > 600 ? `${e.text.slice(0, 600)}…` : e.text);
  if (e.kind === "graph") {
    add(item, "span", id.startsWith("site:") ? "About this site" : "From the links in CareerGraph", "status");
    if (id.startsWith("node:")) addLink(item, "See it in the graph", `/graph/#node=${encodeURIComponent(id.slice(5))}`);
    return;
  }
  add(item, "span", `${KINDS[e.kind] ?? "From a public source"}, ${e.place}${e.author === "team" ? ". Written by teammates" : ""}`, "status");
  if (e.url) addLink(item, "Open the source", e.url);
}

async function open(ids: string[]): Promise<void> {
  if (!dialog || !list) return;
  data ??= fetch("/data.json").then((r) => r.json());
  const { content, facts } = await data;
  const name = content.person.name.split(" ")[0] ?? "";
  list.replaceChildren();
  for (const id of ids) {
    const fact = facts.find((f) => f.id === id);
    if (!fact) {
      const excerpt = sources.get(id);
      if (excerpt) addExcerpt(list, id, excerpt);
      continue;
    }
    const item = add(list, "li", "");
    add(item, "span", sourceName(fact, content), "from");
    add(item, "span", fact.text.replace(`${fact.entry} | `, "").replaceAll(" | ", " / "));
    const [text, weak] = statusText(fact, name);
    add(item, "span", text, weak ? "status weak" : "status");
    // The entry's own links are where a reader can check the claim.
    const entry = facts.find((f) => f.entry === fact.entry && f.entry !== "" && f.kind === "entry");
    const links = new Map([...fact.links, ...(entry?.links ?? [])].map((l) => [l.url, l.label]));
    for (const [url, label] of links) addLink(item, label, url);
  }
  dialog.showModal();
}

document.addEventListener("click", (event) => {
  const target = event.target as Element;
  const button = target.closest<HTMLElement>("[data-facts]");
  if (button?.dataset["facts"]) void open(button.dataset["facts"].split(","));
  if (target === dialog || target.closest("[data-close]")) dialog?.close();
});
