/**
 * The host runs this before it serves public/. It applies the choices made in the host's own settings, so that
 * they need a new deployment there, but no new build on the owner's computer.
 *
 *     GRAPH_VIEW   how the graph is drawn for a new visitor. Without it, each one starts on cloud or city, by chance.
 *                  Someone who was there before keeps the view they had.
 */
import { readFileSync, writeFileSync } from "node:fs";

const page = new URL("public/graph/index.html", import.meta.url);
const html = readFileSync(page, "utf8");
const [mark, , all] = /data-view="(\w+)" data-views="([\w ]+)"/.exec(html) ?? [];
if (!mark) throw new Error("public/graph/index.html does not say how the graph is drawn");

const wanted = (process.env.GRAPH_VIEW ?? "").trim().toLowerCase();
if (wanted && !all.split(" ").includes(wanted)) {
  console.error(`GRAPH_VIEW is "${wanted}", but it must be one of: ${all.replaceAll(" ", ", ")}. Remove it for a random one.`);
  process.exit(1);
}
const view = wanted || "random";
writeFileSync(page, html.replace(mark, `data-view="${view}" data-views="${all}"`));
console.log(`New visitors see the graph as: ${view} (${wanted ? "from GRAPH_VIEW" : "GRAPH_VIEW is not set"})`);
