/** The list beside the graph: every node is in exactly one category, and headings are not counted as members. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphNode } from "../src/lib/graph-types.ts";
import { sections } from "../src/lib/sections.ts";

const node = (id: string, type: string, group: GraphNode["group"], category: string): GraphNode =>
  ({ id, type, group, category, name: id, description: "", when: "", team: "", links: [], theme: -1, degree: 0, evidence: [], x: 0, y: 0, z: 0 });
const NODES = [
  node("me", "Person", "person", "Other"),
  node("a", "Project", "project", "Other"), node("b", "Project", "project", "Vision"), node("c", "Project", "project", "Agents"), node("d", "Project", "project", "Agents"), node("e", "Project", "project", "Other"), node("f", "Project", "project", "Other"),
  node("languages", "Skill area", "skill", "Languages"), node("python", "Skill", "skill", "Languages"),
];

test("large categories come first and leftovers last", () => {
  const [projects] = sections(NODES, ["project"]);
  assert.deepEqual(projects?.categories.map((c) => [c.name, c.count]), [["Agents", 2], ["Vision", 1], ["Other", 3]]);
  assert.equal(projects?.count, 6);
});

test("a skill area belongs to its category but is not counted", () => {
  const [skills] = sections(NODES, ["skill"]);
  assert.deepEqual(skills?.categories, [{ name: "Languages", ids: ["languages", "python"], count: 1 }]);
});

test("empty sections are left out, and no node is listed twice", () => {
  const all = sections(NODES, ["project", "skill", "award"]);
  assert.deepEqual(all.map((s) => s.group), ["project", "skill"]);
  const ids = all.flatMap((s) => s.categories.flatMap((c) => c.ids));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, NODES.length - 1);
});
