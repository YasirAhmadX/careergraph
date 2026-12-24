/** Opens the evidence slip for any button that carries data-facts. */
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

async function open(ids: string[]): Promise<void> {
  if (!dialog || !list) return;
  data ??= fetch("/data.json").then((r) => r.json());
  const { content, facts } = await data;
  const name = content.person.name.split(" ")[0] ?? "";
  list.replaceChildren();
  for (const id of ids) {
    const fact = facts.find((f) => f.id === id);
    if (!fact) continue;
    const item = add(list, "li", "");
    add(item, "span", sourceName(fact, content), "from");
    add(item, "span", fact.text.replace(`${fact.entry} | `, "").replaceAll(" | ", " / "));
    const [text, weak] = statusText(fact, name);
    add(item, "span", text, weak ? "status weak" : "status");
    // The entry's own links are where a reader can check the claim.
    const entry = facts.find((f) => f.entry === fact.entry && f.entry !== "" && f.kind === "entry");
    const links = new Map([...fact.links, ...(entry?.links ?? [])].map((l) => [l.url, l.label]));
    for (const [url, label] of links) {
      const link = add(item, "a", label) as HTMLAnchorElement;
      link.href = url;
      link.rel = "noopener";
    }
  }
  dialog.showModal();
}

document.addEventListener("click", (event) => {
  const target = event.target as Element;
  const button = target.closest<HTMLElement>("[data-facts]");
  if (button?.dataset["facts"]) void open(button.dataset["facts"].split(","));
  if (target === dialog || target.closest("[data-close]")) dialog?.close();
});
