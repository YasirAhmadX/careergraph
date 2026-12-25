import type { Excerpt } from "./graph-types";

/** Evidence that came with live answers, by id. The chat fills it and the evidence slip reads it. */
export const sources = new Map<string, Excerpt>();
