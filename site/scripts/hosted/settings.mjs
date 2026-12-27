/**
 * The host runs this before it serves public/. It applies the choices made in the host's own settings, so that
 * they need a new deployment there, but no new build on the owner's computer.
 *
 *     GRAPH_VIEW   how the graph page draws the graph. Without it, the graph stays as it was built.
 */
import { readFileSync, writeFileSync } from "node:fs";

const page = new URL("public/graph/index.html", import.meta.url);
const html = readFileSync(page, "utf8");
const [mark, built, all] = /data-view="(\w+)" data-views="([\w ]+)"/.exec(html) ?? [];
if (!mark) throw new Error("public/graph/index.html does not say how the graph is drawn");

const wanted = (process.env.GRAPH_VIEW ?? "").trim().toLowerCase();
if (wanted && !all.split(" ").includes(wanted)) {
  console.error(`GRAPH_VIEW is "${wanted}", but it must be one of: ${all.replaceAll(" ", ", ")}`);
  process.exit(1);
}
const view = wanted || built;
writeFileSync(page, html.replace(mark, `data-view="${view}" data-views="${all}"`));
console.log(`The graph is drawn as: ${view} (${wanted ? "from GRAPH_VIEW" : "GRAPH_VIEW is not set"})`);
