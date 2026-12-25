import { Briefcase, Layers, Mail, PartyPopper, Smile } from "lucide-react";
import type { Quick } from "../lib/types";

export const ICONS: Record<Quick["icon"], typeof Smile> = {
  me: Smile,
  projects: Briefcase,
  skills: Layers,
  fun: PartyPopper,
  contact: Mail,
};

/** Link that opens the chat with a question. The part after # never leaves the browser. */
export const askLink = (question: string) => `/chat/#q=${encodeURIComponent(question)}`;
