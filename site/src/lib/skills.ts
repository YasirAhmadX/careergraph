import type { Fact, SiteData } from "./types";
import { listWork } from "./work.ts";

export interface Skill {
  name: string;
  group: string;
  /** Facts that list the skill. */
  facts: string[];
  /** Projects and jobs that used it. */
  usedIn: string[];
}

/** Other names for the same skill. The key is the name shown. */
const ALIASES: Record<string, string[]> = {
  "Azure Kubernetes Service": ["aks", "azure kubernetes service (aks)"],
  "LiteRT": ["litert (formerly tensorflow lite)", "tensorflow lite", "tflite"],
  "CI/CD": ["cicd", "ci cd", "continuous integration", "continuous delivery"],
  "MCP": ["model context protocol", "mcp (fastmcp)", "fastmcp"],
  "RAG": ["retrieval augmented generation", "retrieval-augmented generation"],
  "Google Gemini": ["google gemini api", "gemini", "gemini api"],
  "Hugging Face": ["hugging face transformers", "huggingface"],
  "scikit-learn": ["sklearn", "scikit learn"],
  "JavaScript": ["javascript/node.js", "js", "html/javascript"],
  "Node.js": ["nodejs", "node.js (mcp servers)"],
  "React": ["react (front end)", "reactjs", "react.js"],
  "Next.js": ["nextjs"],
  "LoRA": ["lora/qlora", "qlora", "lora/peft", "peft"],
  "Computer vision": ["computer vision"],
  "NLP": ["natural language processing"],
  "LLMs": ["llm", "large language models", "large language model", "local llms"],
  "LLM agents": ["agentic ai", "agentic", "ai agents", "multi-agent systems", "multi-llm agent"],
  "LLM evaluation": ["offline and online llm evaluation", "llm-as-judge", "llm evals"],
  "TensorFlow": ["tensorflow/keras"],
  "C++": ["c++ (arduino)", "c++ (arduino/esp32)", "cpp"],
  "YOLO": ["yolov12"],
  "Firebase": ["firebase realtime database"],
  "Azure DevOps": ["azure devops (repos, pipelines)"],
  "Microsoft Azure": ["microsoft azure (aks, devops)", "azure"],
  "GPU training": ["gpu training on a100 and t4"],
  "SQL": ["structured query language"],
  "Drift detection": ["drift detection (psi)"],
  "Feature flags": ["feature flags (flagsmith)", "flagsmith"],
};

/** Using the tool on the left is, by definition, using the skills on the right. */
const IMPLIES: Record<string, string[]> = {
  "Azure Kubernetes Service": ["Kubernetes", "Microsoft Azure"],
  "Azure DevOps": ["Microsoft Azure"],
  "GitHub Actions": ["CI/CD", "Git"],
  FastAPI: ["API development"],
  PyTorch: ["Deep learning"],
  TensorFlow: ["Deep learning"],
  Keras: ["Deep learning"],
  YOLO: ["Computer vision"],
  SegFormer: ["Computer vision"],
  OpenCV: ["Computer vision"],
  DINOv2: ["Computer vision"],
  LoRA: ["LLM fine-tuning", "Fine-tuning"],
  "LLM fine-tuning": ["Fine-tuning"],
  CrewAI: ["LLM agents"],
  "LLM agents": ["LLMs"],
  "Google Gemini": ["LLMs"],
  "Claude API": ["LLMs"],
  Ollama: ["LLMs"],
  ESP32: ["Embedded systems"],
  Arduino: ["Embedded systems"],
  "Raspberry Pi": ["Embedded systems"],
  "Bayesian A/B testing": ["A/B testing", "Bayesian analysis"],
};

/** Names that really are written in lower case. */
const LOWERCASE = new Set(["scikit-learn", "pytest"]);

const canonical = new Map<string, string>();
for (const [name, others] of Object.entries(ALIASES)) {
  canonical.set(name.toLowerCase(), name);
  for (const other of others) canonical.set(other, name);
}

/** The shown name for a skill, so "sklearn" and "scikit-learn" are one. */
export function canonicalSkill(name: string): string {
  const clean = name.trim().replace(/\.$/, "");
  const known = canonical.get(clean.toLowerCase());
  if (known) return known;
  return LOWERCASE.has(clean) ? clean : clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Split on commas that are not inside brackets. */
function splitList(text: string): string[] {
  return text.split(/,\s*(?![^()]*\))/).map((s) => s.trim()).filter(Boolean);
}

/** Every skill in the approved facts, with the work that shows it. */
export function buildSkills(data: SiteData): Skill[] {
  const { content, facts } = data;
  const skills = new Map<string, Skill>();
  const add = (raw: string, group: string, factIds: string[], usedIn?: string) => {
    const name = canonicalSkill(raw);
    const key = name.toLowerCase();
    const skill = skills.get(key) ?? { name, group, facts: [], usedIn: [] };
    if (!skill.group) skill.group = group;
    for (const id of factIds) if (!skill.facts.includes(id)) skill.facts.push(id);
    if (usedIn && !skill.usedIn.includes(usedIn)) skill.usedIn.push(usedIn);
    skills.set(key, skill);
  };
  for (const fact of facts) {
    if (fact.section !== "Skills" || fact.kind !== "row") continue;
    const [group = "", list = ""] = fact.text.split(" | ");
    for (const name of splitList(list)) add(name, group, [fact.id]);
  }
  const use = (raw: string, factIds: string[], where: string, seen = new Set<string>()) => {
    const name = canonicalSkill(raw);
    if (seen.has(name)) return;
    seen.add(name);
    add(name, "", factIds, where);
    for (const other of IMPLIES[name] ?? []) use(other, factIds, where, seen);
  };
  for (const p of content.projects) for (const s of p.stack) use(s, p.stackFacts, p.id);
  for (const j of content.experience) for (const s of j.tags) use(s, j.points.flatMap((c) => c.facts), j.id);
  // A listed skill also counts as shown when a fact about a job or project names it.
  const work = new Set(listWork(data).map((w) => w.id));
  const about = facts.filter((f) => work.has(f.entry));
  for (const name of [...skills.values()].map((s) => s.name)) {
    const named = matcher(name);
    for (const fact of about) if (named(fact.text)) use(name, [fact.id], fact.entry);
  }
  // Show evidence from the work before the plain skills list.
  const listed = new Set(facts.filter((f) => f.section === "Skills").map((f) => f.id));
  return [...skills.values()].map((s) => ({
    ...s,
    group: s.group || "Also used",
    facts: s.facts.sort((a, b) => Number(listed.has(a)) - Number(listed.has(b))),
  }));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Looks for a skill as a whole word. Short names must match case, so "R" is not "R&D" or "r". */
function matcher(name: string, matchCase = false): (text: string) => boolean {
  const patterns = [name, ...(ALIASES[name] ?? [])].map((n) => {
    const strict = matchCase || (n.length <= 2 && /^[A-Z]/.test(n));
    // A lone letter is not a language in "A/B/C test" or "R^2".
    const before = n.length === 1 ? "(?<!\\b[A-Z]/)" : "";
    return new RegExp(`${before}(?<![\\w+#.°-])${escape(n)}(?![\\w+#²^&-]|\\.\\w)`, strict ? "" : "i");
  });
  return (text) => patterns.some((p) => p.test(text));
}

export function mentions(text: string, name: string): boolean {
  return matcher(name)(text);
}

/** Common job requirements, used only to say plainly what is not recorded. */
const COMMON = [
  "Golang", "Rust", "Scala", "Kotlin", "Swift", "Ruby", "PHP", "Angular", "Vue", "Spring Boot", "Django", "Flask",
  "PostgreSQL", "Redis", "Elasticsearch", "Cassandra", "Snowflake", "BigQuery", "dbt", "Airflow", "Databricks",
  "PySpark", "Hadoop", "AWS", "GCP", "SageMaker", "Vertex AI", "Helm", "Ansible", "Jenkins", "GraphQL", "gRPC",
  "LangChain", "LlamaIndex", "Pinecone", "Weaviate", "Neo4j", "Tableau", "Power BI", "JAX", "Triton", "TensorRT", "MATLAB",
];

/** A common requirement that is not on the skills list but appears in another fact, such as a certificate. */
export interface Elsewhere {
  name: string;
  text: string;
  facts: string[];
}

export function findElsewhere(facts: Fact[], skills: Skill[]): Elsewhere[] {
  const known = new Set(skills.map((s) => s.name.toLowerCase()));
  return COMMON.filter((n) => !known.has(n.toLowerCase())).flatMap((name) => {
    const fact = facts.find((f) => matcher(name, true)(f.text));
    return fact ? [{ name, text: fact.text.replaceAll(" | ", ", "), facts: [fact.id] }] : [];
  });
}

/** "Go" is also an everyday word, so it only counts inside a list. */
const GO = /\bGolang\b|(?:[,/(]\s*|\b(?:and|or|in)\s+)Go(?=\s*(?:[,/).;]|$|and\b|or\b))/m;

export interface Match {
  used: Skill[];
  listed: Skill[];
  elsewhere: Elsewhere[];
  missing: string[];
}

/** Compare a job description with the recorded skills. Runs in the browser only. */
export function matchJob(description: string, skills: Skill[], elsewhere: Elsewhere[] = []): Match {
  const found = skills.filter((s) => mentions(description, s.name));
  const known = new Set([...skills, ...elsewhere].map((s) => s.name.toLowerCase()));
  const wants = (n: string) => (n === "Golang" ? GO.test(description) : matcher(n, true)(description));
  return {
    used: found.filter((s) => s.usedIn.length > 0).sort((a, b) => b.usedIn.length - a.usedIn.length),
    listed: found.filter((s) => s.usedIn.length === 0),
    elsewhere: elsewhere.filter((e) => wants(e.name)),
    missing: COMMON.filter((n) => !known.has(n.toLowerCase()) && wants(n)).map((n) => (n === "Golang" ? "Go" : n)),
  };
}
