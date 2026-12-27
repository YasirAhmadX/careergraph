/** Sorts the graph's nodes for the list beside the drawing: a section for every kind of thing, with categories in it. */
import type { GraphNode, Group } from "./graph-types";

export interface Category { name: string; ids: string[]; count: number }
export interface Section { group: Group; count: number; categories: Category[] }

/** The largest category comes first, and what fits nowhere comes last. */
export function sections(nodes: GraphNode[], groups: Group[]): Section[] {
  return groups.flatMap((group) => {
    const shelves = new Map<string, GraphNode[]>();
    for (const n of nodes) if (n.group === group) shelves.set(n.category, [...(shelves.get(n.category) ?? []), n]);
    // A skill area is the heading of its category, not one of the skills in it.
    const count = (all: GraphNode[]) => all.filter((n) => n.type !== "Skill area").length;
    const categories = [...shelves].map(([name, all]): Category => ({ name, ids: all.map((n) => n.id), count: count(all) }))
      .sort((a, b) => Number(a.name === "Other") - Number(b.name === "Other") || b.count - a.count || a.name.localeCompare(b.name));
    return categories.length ? [{ group, count: categories.reduce((sum, c) => sum + c.count, 0), categories }] : [];
  });
}
