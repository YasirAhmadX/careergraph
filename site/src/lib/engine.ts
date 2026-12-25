/**
 * Answers questions in the browser, from prepared answers and approved facts.
 * It works with no server, so the site still answers when the API is down.
 */
import { buildSkills, mentions, type Skill } from "./skills.ts";
import type { Answer, Fact, Job, Project, SiteData } from "./types";
import { listWork, smallProjects, type SmallProject } from "./work.ts";

/** Words that say nothing about the topic. */
const STOP_WORDS = ("a an and any are as at be been by can could did do does for from has have how i in is it its me my of on or " +
    "please show so some tell than that the their them there these this to was what when where which who why will " +
    "with would you your yours about ever know work worked working used use using experience like into get got " +
    "am was we us our no not yes just really very much many more most good great best first last new now then hi hello hey there learn").split(" ");

export function words(text: string): string[] {
  return (text.toLowerCase().replace(/['’](s|re|m|ve|ll|d|t)\b/g, "").match(/[a-z0-9][a-z0-9+#.-]*/g) ?? [])
    .map((w) => w.replace(/[.-]+$/, ""))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

const STOP = new Set(STOP_WORDS.flatMap(words));
const contentWords = (text: string, skip: string[] = []) =>
  words(text).filter((w) => !STOP.has(w) && !skip.includes(w) && w.length > 1);

/**
 * How well a prepared phrase fits: every word of the phrase must be in the question.
 * Everyday words barely count, so "AI agents" beats "what have you built".
 */
function phraseScore(question: string[], phrase: string): number {
  const need = words(phrase);
  const have = new Set(question);
  if (need.length === 0 || !need.every((w) => have.has(w))) return 0;
  return need.reduce((sum, w) => sum + w.length * (STOP.has(w) ? 0.1 : 1), 0);
}

/** BM25 over the facts. A fact must cover most of the question, or nothing is returned. */
function search(facts: Fact[], question: string, skip: string[], limit: number): Fact[] {
  const query = [...new Set(contentWords(question, skip))];
  if (query.length === 0) return [];
  const docs = facts.map((f) => contentWords(f.text));
  const average = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  // A word that no fact contains keeps the highest weight, so it counts against every fact.
  const idf = new Map(
    query.map((w) => {
      const n = docs.filter((d) => d.includes(w)).length;
      return [w, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))];
    }),
  );
  const total = query.reduce((sum, w) => sum + (idf.get(w) ?? 0), 0);
  const ranked = facts
    .map((fact, i) => {
      const doc = docs[i]!;
      const score = query.reduce((sum, w) => {
        const tf = doc.filter((x) => x === w).length;
        return sum + ((idf.get(w) ?? 0) * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * doc.length) / average));
      }, 0);
      const covered = query.reduce((sum, w) => sum + (doc.includes(w) ? (idf.get(w) ?? 0) : 0), 0) / total;
      return { fact, score, covered };
    })
    .filter((r) => r.score > 2.5 && r.covered >= 0.65)
    .sort((a, b) => b.score - a.score);
  const best = ranked[0]?.score ?? 0;
  return ranked.filter((r) => r.score >= best * 0.6).slice(0, limit).map((r) => r.fact);
}

/** Words people use to ask about a project or a skill, beyond its name. */
const ORDINARY = words("stack tech technology technologies tool build built use make made project result accurate accuracy " +
  "good perform performance score metric familiar know experience skill describe explain detail");
const REQUESTS = words("see send download build built make made project");

const empty = { projects: [], jobs: [], next: [] };

function describeProject(p: Project): Answer {
  const text = [p.summary, ...(p.role ? [p.role] : []), ...p.points.slice(0, 2)];
  return { ...empty, kind: "project", text, projects: [p.id], next: [`What did you use to build ${p.name}?`] };
}

function describeJobs(jobs: Job[]): Answer {
  const text = jobs.flatMap((j) => [{ text: `${j.title} at ${j.org}, ${j.dates}.`, facts: j.facts }, ...j.points.slice(0, 2)]);
  return { ...empty, kind: "written", text, jobs: jobs.map((j) => j.id), next: ["What are you strongest at?"] };
}

function projectResults(p: Project): Answer {
  const text = p.results.map((r) => ({ text: `${r.value}: ${r.label}.`, facts: r.facts }));
  return { ...empty, kind: "project", text: [p.summary, ...text], projects: [p.id], next: [`Tell me about ${p.name}`] };
}

function projectStack(p: Project): Answer {
  const text = [{ text: `${p.name} uses ${listOf(p.stack)}.`, facts: p.stackFacts }];
  return { ...empty, kind: "project", text, projects: [p.id], next: [`Tell me about ${p.name}`] };
}

/** "Computer vision" is an ordinary phrase, so it loses its capital mid-sentence. "Raspberry Pi" does not. */
const inSentence = (name: string) =>
  /^[A-Z][a-z]+([ -][a-z]+)+$/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name;

export function listOf(items: string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export class Engine {
  readonly skills: Skill[];
  private readonly data: SiteData;
  private readonly names: Map<string, string>;
  private readonly small: SmallProject[];
  private readonly suggested: Set<string>;

  constructor(data: SiteData) {
    this.data = data;
    this.skills = buildSkills(data);
    this.names = new Map(listWork(data).map((w) => [w.id, w.name]));
    this.small = smallProjects(data);
    const { starters, quick, groups, answers } = data.content;
    this.suggested = new Set([
      ...starters, ...quick.map((q) => q.ask), ...groups.flatMap((g) => g.questions), ...answers.flatMap((a) => a.next),
    ]);
  }

  get starters(): string[] {
    return this.data.content.starters.slice(0, 2);
  }

  /** How a fact reads when it is quoted in an answer. */
  private quote(fact: Fact): string {
    const small = this.small.find((p) => p.facts.includes(fact.id));
    return small ? `${small.name}: ${small.text}` : fact.text.replaceAll(" | ", ", ");
  }

  private skillAnswer(skill: Skill): Answer {
    const places = [...new Set(skill.usedIn.map((id) => this.names.get(id) ?? id))];
    const extra = places.length - 4;
    const shown = extra > 1 ? [...places.slice(0, 4), `${extra} other places`] : places.slice(0, 5);
    const text =
      places.length > 0
        ? `Yes. I used ${inSentence(skill.name)} in ${listOf(shown)}.`
        : `${skill.name} is on my skills list, but none of the work here shows it. Ask me about it directly.`;
    return {
      ...empty,
      kind: "skill",
      text: [{ text, facts: skill.facts.slice(0, 4) }],
      projects: skill.usedIn.filter((id) => this.data.content.projects.some((p) => p.id === id)).slice(0, 3),
      jobs: skill.usedIn.filter((id) => this.data.content.experience.some((j) => j.id === id)).slice(0, 3),
      contact: places.length === 0,
      next: ["What are you strongest at?"],
    };
  }

  /**
   * True when a quick answer covers the whole question. If words are left over, as in
   * "did that forecast ever fail?", the question is worth sending to the language model.
   */
  settles(question: string, answer: Answer): boolean {
    if (this.suggested.has(question)) return true;
    let covered: string[];
    if (answer.kind === "written") {
      const asked = words(question);
      const { answers, experience } = this.data.content;
      const topic = answers.find((a) => a.id === answer.topic);
      covered = topic
        ? topic.ask.filter((p) => phraseScore(asked, p) > 0).flatMap(words)
        : experience.filter((j) => answer.jobs.includes(j.id)).flatMap((j) => words(j.org));
      covered.push(...REQUESTS);
    } else if (answer.kind === "project" && answer.projects.length === 1) {
      const project = this.data.content.projects.find((p) => p.id === answer.projects[0]);
      covered = [...words(`${project?.name} ${project?.slug.replaceAll("-", " ")}`), ...ORDINARY];
    } else if (answer.kind === "skill") {
      covered = [...this.skills.filter((s) => mentions(question, s.name)).slice(0, 1).flatMap((s) => words(s.name)), ...ORDINARY];
    } else return false;
    return contentWords(question, covered).length === 0;
  }

  answer(question: string): Answer {
    const { content, facts } = this.data;
    const asked = words(question);

    const nothing: Answer = { ...empty, kind: "none", text: [], contact: true, next: content.starters.slice(0, 3) };
    // This is a portfolio, not a general assistant.
    if (/\b(write|generate|solve|translate|summari[sz]e)\s+(me|a|an|this|my|some)\b/i.test(question)) return nothing;

    const project = content.projects.find((p) => mentions(question, p.name) || mentions(question, p.slug));
    const written = content.answers
      .map((a) => ({ a, score: Math.max(...a.ask.map((phrase) => phraseScore(asked, phrase))) }))
      .sort((x, y) => y.score - x.score)[0];

    // A question that names a project beats a general topic, unless the topic names it too.
    const topicNamesProject = written && project && written.a.ask.some(
      (phrase) => phraseScore(asked, phrase) > 0 && mentions(phrase, project.name),
    );
    if (project && !topicNamesProject) {
      const wantsResults = /\b(accura\w*|good|results?|perform\w*|score|metrics?|win|won)\b/i.test(question);
      if (wantsResults && project.results.length > 0) return projectResults(project);
      return /\b(stack|tech|technolog\w*|tools?|built with|use to build|used to build)\b/i.test(question)
        ? projectStack(project)
        : describeProject(project);
    }

    // "Do you know X?" is about one skill, so look it up before the general topics.
    const skill = this.skills
      .filter((s) => mentions(question, s.name))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const about_one_skill = /\b(know|used?|using|experienced?|worked with|familiar|good (with|in)|can you)\b/i;
    if (skill && about_one_skill.test(question)) return this.skillAnswer(skill);

    const small = this.small.find((p) => p.name.length > 3 && mentions(question, p.name));
    if (small) {
      const text = [{ text: `${small.name}: ${small.text}`, facts: small.facts }];
      return { ...empty, kind: "project", text, next: content.starters.slice(0, 2) };
    }

    if (written && written.score > 0) {
      const { ask: _ask, id, ...rest } = written.a;
      return { ...rest, kind: "written", topic: id };
    }
    if (skill) return this.skillAnswer(skill);

    const jobs = content.experience.filter((j) => asked.includes(words(j.org)[0] ?? ""));
    if (jobs.length > 0) return describeJobs(jobs);

    // "Did you work at X?" needs a job at X. A fact that merely mentions X would mislead.
    if (/\b(work(ed)?|intern(ed)?|employed)\s+(at|for)\b/i.test(question)) return nothing;

    const found = search(facts, question, words(content.person.name), 3);
    if (found.length > 0) {
      const ids = [...new Set(found.map((f) => f.entry))];
      return {
        kind: "search",
        text: found.map((f) => ({ text: this.quote(f), facts: [f.id] })),
        projects: ids.filter((id) => content.projects.some((p) => p.id === id)).slice(0, 3),
        jobs: ids.filter((id) => content.experience.some((j) => j.id === id)),
        next: content.starters.slice(0, 2),
      };
    }
    return nothing;
  }
}
