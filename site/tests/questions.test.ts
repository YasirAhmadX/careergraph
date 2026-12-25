/** Asks every listed question and checks which kind of answer comes back. SITE_DATA picks whose. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { Engine } from "../src/lib/engine.ts";

interface Question {
  ask: string;
  topic?: string;
  project?: string;
  /** true: work shows it. false: only on the skills list. */
  skill?: boolean;
  says?: string;
  nothing?: boolean;
}

const folder = resolve(import.meta.dirname, "..", process.env["SITE_DATA"] ?? "../sample_data/site");
const read = (name: string) => JSON.parse(readFileSync(resolve(folder, `${name}.json`), "utf8"));
const content = read("content");
const facts = read("facts");
const engine = new Engine({ content, facts });
const known = new Set(facts.map((f: { id: string }) => f.id));

for (const q of read("questions") as Question[]) {
  test(q.ask, () => {
    const answer = engine.answer(q.ask);
    const said = answer.text.map((c) => c.text).join(" ");
    const got = `${answer.kind} ${answer.topic ?? ""} ${answer.projects} "${said.slice(0, 120)}"`;
    if (q.topic) assert.equal(answer.topic, q.topic, got);
    if (q.project) assert.deepEqual([answer.kind, answer.projects], ["project", [q.project]], got);
    if (q.skill !== undefined) assert.deepEqual([answer.kind, said.startsWith("Yes.")], ["skill", q.skill], got);
    if (q.says) assert.ok(said.includes(q.says), got);
    if (q.nothing) assert.equal(answer.kind, "none", got);
    for (const claim of answer.text) {
      assert.ok(claim.plain || claim.facts.length > 0, `no evidence: ${claim.text}`);
      for (const id of claim.facts) assert.ok(known.has(id), `unknown fact ${id}`);
    }
  });
}

test("follow-up questions all lead somewhere", () => {
  const next = new Set<string>([
    ...content.starters,
    ...content.quick.map((q: { ask: string }) => q.ask),
    ...content.groups.flatMap((g: { questions: string[] }) => g.questions),
    ...content.answers.flatMap((a: { next: string[] }) => a.next),
  ]);
  for (const q of next) assert.notEqual(engine.answer(q).kind, "none", q);
  for (const q of next) assert.notEqual(engine.answer(q).kind, "search", q);
});
