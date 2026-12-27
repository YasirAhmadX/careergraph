import type { Link } from "./types";

/** One dot in the graph view. Its place is worked out when the site is built. */
export interface GraphNode {
  id: string;
  type: string;
  group: Group;
  name: string;
  description: string;
  when: string;
  team: string;
  links: Link[];
  /** This site's own page about it. */
  page?: string;
  /** The drawing that stands for it in the star chart. */
  art?: string;
  theme: number;
  /** Where it is listed inside its group, such as "Computer vision" or "Videos". */
  category: string;
  degree: number;
  /** Texts behind it, best first. */
  evidence: string[];
  x: number;
  y: number;
  z: number;
}
export interface GraphLink {
  source: string;
  target: string;
  type: string;
}
export interface Theme {
  name: string;
  summary: string;
}
export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
  themes: Theme[];
}
/** The text behind a node, with a link to the exact place it comes from. */
export interface Excerpt {
  title: string;
  kind: string;
  text: string;
  url: string;
  place: string;
  author: string;
}

export const GROUPS = {
  person: "Me",
  project: "Projects",
  job: "Experience",
  skill: "Skills",
  topic: "Topics and data",
  award: "Awards",
  source: "Sources",
} as const;
export type Group = keyof typeof GROUPS;

const OF: Record<string, Group> = {
  Person: "person", Project: "project", Job: "job", Education: "job", Organization: "job", Skill: "skill", "Skill area": "skill",
  Topic: "topic", Model: "topic", Dataset: "topic", Event: "award", Achievement: "award", Certification: "award",
  Repository: "source", Video: "source", Slides: "source", Document: "source", Resume: "source",
};
/** Categories of the kinds that need nothing finer. */
export const SHELVES: Record<string, string> = {
  Job: "Jobs and internships", Education: "Education", Organization: "Organizations", Topic: "Topics", Model: "Models", Dataset: "Data sets",
  Achievement: "Achievements", Event: "Events", Certification: "Certificates",
  Repository: "Repositories", Video: "Videos", Slides: "Slides", Document: "Documents", Resume: "Documents",
};
export const groupOf = (type: string): Group => OF[type] ?? "topic";

const WORDS: Record<string, [string, string]> = {
  USES: ["Uses", "Used in"], COVERS: ["Covers", "Covered by"], HAS_CODE: ["Code", "Code of"], SHOWN_IN: ["Video", "Video of"],
  PRESENTED_IN: ["Slides", "Slides of"], DESCRIBED_IN: ["Design notes", "Design notes of"], TRAINED_ON: ["Trained on", "Used to train"], EARNED: ["Earned", "Earned by"], ACHIEVED: ["Awards", "Won by"],
  AT: ["At", "Roles here"], WORKED_AS: ["Jobs", "Held by"], STUDIED_AT: ["Studied at", "Student"], BUILT: ["Built", "Built by"], PROPOSED: ["Proposed", "Proposed by"], LED: ["Led", "Led by"],
  PRESENTED_AT: ["Presented at", "Shown there"], MADE_FOR: ["Linked with", "Linked with"], INCLUDES: ["Includes", "Listed under"],
  KIND_OF: ["A kind of", "Includes"], KNOWS: ["Skill areas", "Known by"], MEMBER_OF: ["Member of", "Member"], HAS_RESUME: ["Resume", "Resume of"],
};
/** A relation in plain words, read from either end. */
export const words = (type: string, outward: boolean) => WORDS[type]?.[outward ? 0 : 1] ?? type.toLowerCase().replaceAll("_", " ");
