/** A sentence and the approved facts behind it. */
export interface Claim {
  text: string;
  facts: string[];
  title?: string;
  year?: string;
  plain?: boolean;
}

export interface Result {
  value: string;
  label: string;
  facts: string[];
}

export interface Link {
  label: string;
  url: string;
}

export interface Fact {
  id: string;
  section: string;
  entry: string;
  kind: string;
  status: "confirmed" | "evidence" | "resume_only" | "unmarked";
  text: string;
  links: Link[];
}

export interface Job {
  id: string;
  org: string;
  title: string;
  dates: string;
  place: string;
  facts: string[];
  points: Claim[];
  tags: string[];
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  year: string;
  area: string;
  team: string;
  featured?: boolean;
  summary: Claim;
  role?: Claim;
  points: Claim[];
  results: Result[];
  stack: string[];
  stackFacts: string[];
  links: Link[];
}

export interface WrittenAnswer {
  id: string;
  ask: string[];
  text: Claim[];
  projects: string[];
  jobs: string[];
  skills?: boolean;
  recognition?: boolean;
  education?: boolean;
  contact?: boolean;
  /** Links shown under the answer: all work, job matching, how the site works, profiles, the resume. */
  work?: boolean;
  match?: boolean;
  how?: boolean;
  profiles?: boolean;
  resume?: boolean;
  /** Cards shown with the answer. */
  me?: boolean;
  certifications?: boolean;
  next: string[];
}

export interface Quick {
  label: string;
  icon: "me" | "projects" | "skills" | "fun" | "contact";
  ask: string;
}

export interface Content {
  person: {
    name: string;
    role: string;
    hello: string;
    intro: Claim;
    links: Link[];
    formEndpoint?: string;
    /** Files in the data folder's public/ directory. Without an avatar, the robot appears. */
    avatar?: string;
    resume?: string;
    available?: Claim;
  };
  starters: string[];
  /** The buttons on the first screen. */
  quick: Quick[];
  /** Longer list of suggested questions. */
  groups: { name: string; questions: string[] }[];
  experience: Job[];
  projects: Project[];
  recognition: Claim[];
  education: Claim[];
  certifications: Claim[];
  activities: Claim[];
  answers: WrittenAnswer[];
}

export interface SiteData {
  content: Content;
  facts: Fact[];
}

/** What the chat shows for one question. */
export interface Answer {
  /** Which prepared answer was used. */
  topic?: string;
  /** written: prepared copy. skill: looked up. search: nearest facts. live: from the API. */
  kind: "written" | "project" | "skill" | "search" | "live" | "none";
  text: Claim[];
  projects: string[];
  jobs: string[];
  skills?: boolean;
  recognition?: boolean;
  education?: boolean;
  contact?: boolean;
  /** Links shown under the answer: all work, job matching, how the site works, profiles, the resume. */
  work?: boolean;
  match?: boolean;
  how?: boolean;
  profiles?: boolean;
  resume?: boolean;
  /** Cards shown with the answer. */
  me?: boolean;
  certifications?: boolean;
  next: string[];
}
