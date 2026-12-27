/** What the graph page needs from a view, so that one drawing of the graph can take another's place. */
import type { GraphData, Group } from "../graph-types";

/** The drawings there are. */
export const VIEWS = ["cloud", "city", "sky"] as const;
export type ViewName = (typeof VIEWS)[number];
/** Those a new visitor can start on by chance. The star chart is only in the menu. */
const STARTS: ViewName[] = ["cloud", "city"];

const KEY = "graph-view";
const known = (name: string | null | undefined) => VIEWS.find((v) => v === name);

/** A browser that blocks storage still draws the graph. It only forgets the choice. */
export function remember(view: ViewName) {
  try { localStorage.setItem(KEY, view); } catch {}
}
function remembered() {
  try { return known(localStorage.getItem(KEY)); } catch { return undefined; }
}
/** The view this visitor had last. A new visitor starts with the owner's choice, or else with one of STARTS, and keeps it. */
export function firstView(owner: string | undefined, random = Math.random): ViewName {
  const view = remembered() ?? known(owner) ?? STARTS[Math.floor(random() * STARTS.length)]!;
  remember(view);
  return view;
}

/** Room taken on each side by the page's panels, in pixels. */
export interface Insets { left: number; right: number; top: number; bottom: number }

export interface View {
  /** Tell the view which part of the window is covered. What matters must sit in the rest. */
  cover(inset: Insets): void;
  /** Show everything. */
  home(ms?: number): void;
  /** Bring one node forward with what it is linked to. An empty id clears the selection. */
  pick(id: string): void;
  /** Light up a set of nodes, such as a theme or the ones behind an answer. */
  light(ids: string[] | undefined): void;
  /** Hide whole groups. A node the visitor opened stays, even when its group is hidden. */
  show(hidden: Set<Group>): void;
  close(): void;
}
/** Calls onPick with a node's id when it is chosen, or with "" when the visitor clicks beside everything. */
export type ViewClass = new (box: HTMLElement, data: GraphData, onPick: (id: string) => void) => View;
