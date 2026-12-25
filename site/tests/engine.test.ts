import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Engine, listOf } from "../src/lib/engine.ts";
import { buildSkills, canonicalSkill, findElsewhere, matchJob, mentions } from "../src/lib/skills.ts";

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../sample_data/site/${name}.json`, import.meta.url), "utf8"));
const data = { content: read("content"), facts: read("facts") };
const engine = new Engine(data);
const known = new Set(data.facts.map((f: { id: string }) => f.id));

test("a prepared question gets the prepared answer", () => {
  const answer = engine.answer("What did you do at Northwind?");
  assert.equal(answer.kind, "written");
  assert.deepEqual(answer.jobs, ["EXP-1"]);
});

test("a question that names a project gets that project", () => {
  assert.deepEqual(engine.answer("What is tidewatch?").projects, ["PRJ-1"]);
  assert.match(engine.answer("What tools did you use to build TideWatch?").text[0]!.text, /Python and FastAPI/);
});

test("a skill question says where the skill was used", () => {
  const answer = engine.answer("Do you know FastAPI?");
  assert.equal(answer.kind, "skill");
  assert.match(answer.text[0]!.text, /^Yes\. I used FastAPI in TideWatch/);
});

test("asking for experience with a skill is about the skill", () => {
  assert.equal(engine.answer("do you have fastapi experience").kind, "skill");
});

test("asking how good a project is gives its result", () => {
  assert.match(engine.answer("How accurate is TideWatch?").text.map((c) => c.text).join(" "), /4\.1 cm: average error/);
});

test("a skill with no project behind it is not dressed up", () => {
  const answer = engine.answer("Do you know REST APIs?");
  assert.doesNotMatch(answer.text[0]!.text, /^Yes/);
  assert.equal(answer.contact, true);
});

test("an unknown topic gets no made-up answer", () => {
  for (const q of ["Do you know COBOL?", "What is your favourite film?", "", "???", "asdf qwerty"]) {
    const answer = engine.answer(q);
    assert.equal(answer.kind, "none", q);
    assert.deepEqual(answer.text, []);
  }
});

test("every sentence that claims something cites a known fact", () => {
  for (const q of [...data.content.starters, "tides", "FastAPI?", "forecast waiting time"]) {
    for (const claim of engine.answer(q).text) {
      if (!claim.plain) assert.ok(claim.facts.length > 0, `${q}: ${claim.text}`);
      for (const id of claim.facts) assert.ok(known.has(id));
    }
  }
});

test("skill names are matched as whole words", () => {
  assert.equal(mentions("We use Java and Go daily", "Java"), true);
  assert.equal(mentions("We use JavaScript", "Java"), false);
  assert.equal(mentions("ready to go live", "Go"), false);
  assert.equal(mentions("C++ and C#", "C"), false);
  assert.equal(mentions("Experience with R.", "R"), true);
  assert.equal(canonicalSkill("sklearn"), "scikit-learn");
});

test("job matching separates used, listed and missing", () => {
  const match = matchJob("Python, FastAPI, REST APIs and Kotlin required", engine.skills);
  assert.deepEqual(match.used.map((s) => s.name).sort(), ["FastAPI", "Python"]);
  assert.deepEqual(match.listed.map((s) => s.name), ["REST APIs"]);
  assert.deepEqual(match.missing, ["Kotlin"]);
});

test("everyday words are not read as skills", () => {
  const match = matchJob("Go beyond in your next role: swift replies, R&D with sales agents, each node counts", engine.skills);
  assert.deepEqual([match.used, match.listed, match.missing], [[], [], []]);
  assert.deepEqual(matchJob("Python, Go and Rust", engine.skills).missing, ["Go", "Rust"]);
});

test("a skill counts as shown when a project fact names it", () => {
  const facts = [
    { id: "s1", section: "Skills", entry: "", kind: "row", status: "unmarked", text: "Languages | Java, COBOL, R", links: [] },
    { id: "p1", section: "Projects", entry: "PRJ-9", kind: "row", status: "unmarked", text: "PRJ-9 | Menace | menace | 2023 | Learns in Java, R² 0.9", links: [] },
  ];
  const skills = buildSkills({ content: { ...data.content, projects: [], experience: [] }, facts } as never);
  assert.deepEqual(skills.map((s) => [s.name, s.usedIn]), [["Java", ["PRJ-9"]], ["COBOL", []], ["R", []]]);
  assert.deepEqual(skills[0]!.facts, ["p1", "s1"]);
});

test("a requirement found only in a certificate is not called missing", () => {
  const facts = [{ id: "c1", section: "Certifications", entry: "", kind: "row", status: "unmarked", text: "Data Analytics on AWS | Amazon", links: [] }];
  const match = matchJob("AWS and Kotlin", [], findElsewhere(facts as never, []));
  assert.deepEqual(match.elsewhere.map((e) => [e.name, e.facts]), [["AWS", ["c1"]]]);
  assert.deepEqual(match.missing, ["Kotlin"]);
});

test("lists read naturally", () => {
  assert.equal(listOf(["a"]), "a");
  assert.equal(listOf(["a", "b", "c"]), "a, b and c");
});

test("only questions the quick answer does not cover go to the language model", () => {
  const settled = (q: string) => engine.settles(q, engine.answer(q));
  for (const q of ["What did you do at Northwind?", "Tell me about TideWatch", "Do you know FastAPI?", "How accurate is TideWatch?"]) {
    assert.ok(settled(q), q);
  }
  for (const q of ["Did the Northwind forecast ever fail?", "How does TideWatch handle storms?", "Do you know COBOL?"]) {
    assert.ok(!settled(q), q);
  }
});
