/** The Work page lists only what a visitor can open. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import type { Fact, SiteData } from "../src/lib/types.ts";
import { listWork, shownProjects, smallProjects } from "../src/lib/work.ts";

const folder = resolve(import.meta.dirname, "..", "../sample_data/site");
const content = JSON.parse(readFileSync(resolve(folder, "content.json"), "utf8")) as SiteData["content"];
const built = content.projects[0]!;
const idea = { ...built, id: "PRJ-90", slug: "idea", name: "Harbour Idea", links: [] };
const withIdea = { ...content, projects: [built, idea] };

test("a project without code or a demo is not on the Work page", () => {
  assert.deepEqual(shownProjects(withIdea), [built]);
});

test("its name still leads somewhere: to the chat", () => {
  const url = listWork({ content: withIdea, facts: [] }).find((w) => w.id === "PRJ-90")?.url;
  assert.equal(url, "/chat/#q=Tell%20me%20about%20Harbour%20Idea");
});

test("a small build needs a link too, and a name broken after a dot still gets one", () => {
  const row = (id: string, repo: string): Fact => ({ id, section: "", entry: id, kind: "row", status: "evidence", text: `${id} | Site | ${repo} | 2022 | A page`, links: [] });
  const github = { ...content, person: { ...content.person, links: [{ label: "GitHub", url: "https://github.com/example" }] } };
  const found = smallProjects({ content: github, facts: [row("PRJ-91", "example. github.io"), row("PRJ-92", "Shown in class")] });
  assert.deepEqual(found.map((p) => p.links[0]?.url), ["https://github.com/example/example.github.io"]);
});

test("a small build with a page of its own is not listed twice", () => {
  const row: Fact = { id: "a", section: "", entry: idea.id, kind: "row", status: "evidence", text: `${idea.id} | Harbour Idea | harbour | 2022 | A page`, links: [{ label: "App", url: "https://example.com" }] };
  assert.deepEqual(smallProjects({ content: withIdea, facts: [row] }), []);
});
