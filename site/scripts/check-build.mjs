/** Fails when a built page points at a file, page or section that does not exist. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const dist = resolve(process.argv[2] ?? "dist");
const pages = readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith(".html"));
const html = new Map(pages.map((f) => [f.replaceAll("\\", "/"), readFileSync(join(dist, f), "utf8")]));
const problems = [];

for (const [page, text] of html) {
  const links = [...text.matchAll(/\s(?:href|src|component-url|renderer-url)="(\/[^"]*|#[^"]*)"/g)].map((m) => m[1]);
  for (const link of new Set(links)) {
    const [path, id] = link.split("#");
    let file = path === "" ? page : path.slice(1);
    if (file === "" || file.endsWith("/")) file += "index.html";
    const full = join(dist, file);
    if (!existsSync(full) || !statSync(full).isFile()) problems.push(`${page}: ${link} is missing`);
    // "#q=" carries a question to the chat, it is not a section.
    else if (id && !id.startsWith("q=") && !html.get(file)?.includes(`id="${id}"`)) problems.push(`${page}: ${link} has no such section`);
  }
  if (!text.includes("<style>")) problems.push(`${page}: has no styles`);
}
// Pictures on the project cards are named in the data, not in the pages.
const data = join(dist, "data.json");
if (existsSync(data)) {
  for (const { name, thumb } of JSON.parse(readFileSync(data, "utf8")).content?.projects ?? []) {
    if (thumb && !existsSync(join(dist, thumb))) problems.push(`data.json: ${name} has no picture at ${thumb}`);
  }
}
if (pages.length === 0) problems.push("no pages were built");
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`checked ${pages.length} pages: every link and file exists`);
