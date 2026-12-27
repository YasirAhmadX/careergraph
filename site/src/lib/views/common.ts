/** Shared by the views: the graph as linked objects, the page's theme, the uncovered part of the window, and names. */
import type { GraphData, GraphNode } from "../graph-types";
import type { Insets } from "./view";

export interface Near { n: Thing; type: string; out: boolean }
export interface Thing extends GraphNode { near: Near[] }

/** Every node with its neighbours. The data itself stays as it was. */
export function gather(data: GraphData): Map<string, Thing> {
  const all = new Map(data.nodes.map((n): [string, Thing] => [n.id, { ...n, near: [] }]));
  for (const { source, target, type } of data.links) {
    const [a, b] = [all.get(source), all.get(target)];
    if (!a || !b || a === b) continue;
    a.near.push({ n: b, type, out: true });
    b.near.push({ n: a, type, out: false });
  }
  return all;
}

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const isDark = () => document.documentElement.dataset["theme"] === "dark";
export function onTheme(signal: AbortSignal, then: () => void) {
  const watch = new MutationObserver(then);
  watch.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  signal.addEventListener("abort", () => watch.disconnect());
}
/** The same numbers every time, so that the same data always gives the same picture. */
export function dice(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
export const hash = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** The part of the window that no panel covers. It moves gently when a panel opens. */
export class Free {
  goal: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  x = 0;
  y = 0;
  private started = false;
  size(w: number, h: number) {
    return { w: Math.max(160, w - this.goal.left - this.goal.right), h: Math.max(160, h - this.goal.top - this.goal.bottom) };
  }
  /** One step towards the goal. Answers whether it is still on its way. */
  step(ease: number): boolean {
    const [gx, gy] = [(this.goal.left - this.goal.right) / 2, (this.goal.top - this.goal.bottom) / 2];
    const share = this.started ? ease : 1;
    this.started = true;
    this.x += (gx - this.x) * share;
    this.y += (gy - this.y) * share;
    if (Math.abs(gx - this.x) + Math.abs(gy - this.y) > 0.4) return true;
    [this.x, this.y] = [gx, gy];
    return false;
  }
}

export type Box = [left: number, top: number, right: number, bottom: number];
export type Side = "over" | "under" | "left" | "right";
export interface Name {
  id: string;
  text: string;
  size: number;
  weight?: number;
  slant?: boolean;
  /** The middle of the thing it belongs to, and half of its width and height. */
  x: number;
  y: number;
  rx?: number;
  ry?: number;
  /** Names with a higher rank choose their place first. */
  rank: number;
  sides?: Side[];
  /** How much of other things it may cover before it is left out. */
  limit?: number;
  ink?: string;
  /** A name on a coloured plate. */
  plate?: string;
}
/** Something a name should not cover, unless it belongs to it. */
export interface Block { id: string; box: Box; weight: number }

const shared = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/** Two lines of about the same length. */
function halves(text: string): string[] {
  const words = text.split(" ");
  const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")] as const);
  const best = cuts.sort((a, b) => Math.max(a[0].length, a[1].length) - Math.max(b[0].length, b[1].length))[0];
  return best ? [...best] : [text];
}

interface Shown { alpha: number; side: Side; ox: number; oy: number; name: Name; rows: string[]; w: number; h: number; wanted: boolean; key: string }

/** Names are written on a flat sheet over the scene, so they stay sharp at any distance and never cover one another. */
export class Names {
  readonly sheet = document.createElement("canvas");
  /** Parts of the window where no name may go, because a panel is there. */
  covered: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private pen = this.sheet.getContext("2d")!;
  private shown = new Map<string, Shown>();
  constructor(private face: string, private long = 22) {
    this.sheet.setAttribute("aria-hidden", "true");
    this.sheet.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  }
  /** Forget all widths, for when the font has arrived. */
  fresh() {
    for (const s of this.shown.values()) s.key = "";
  }
  private measure(s: Shown, n: Name) {
    const key = `${n.text}|${n.size}|${n.weight}|${n.slant}`;
    if (s.key === key) return;
    s.key = key;
    s.rows = n.text.length > this.long ? halves(n.text) : [n.text];
    this.pen.font = this.font(n);
    s.w = Math.max(...s.rows.map((r) => this.pen.measureText(r).width)) + (n.plate ? 20 : 6);
    s.h = s.rows.length * n.size * 1.16 + (n.plate ? 9 : 2);
  }
  private font(n: Name) {
    return `${n.slant ? "italic " : ""}${n.weight ?? 600} ${n.size}px ${this.face}`;
  }
  /** Write these names. Answers whether some are still fading in or out. */
  write(w: number, h: number, names: Name[], blocks: Block[], inks: { ink: string; paper: string }, jump: boolean): boolean {
    const [sharp, pen] = [Math.min(devicePixelRatio, 2), this.pen];
    if (this.sheet.width !== Math.round(w * sharp)) this.sheet.width = Math.round(w * sharp);
    if (this.sheet.height !== Math.round(h * sharp)) this.sheet.height = Math.round(h * sharp);
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.textAlign = "center";
    pen.textBaseline = "alphabetic";
    pen.lineJoin = "round";
    for (const s of this.shown.values()) s.wanted = false;
    const { left, right, top, bottom } = this.covered;
    const taken: Box[] = ([[-999, -999, left, h + 999], [w - right, -999, w + 999, h + 999], [-999, -999, w + 999, top], [-999, h - bottom, w + 999, h + 999]] as Box[]).filter((_, k) => [left, right, top, bottom][k]! > 0);
    // A name that is already there goes before a newcomer of similar rank, so names don't flicker.
    const order = names.map((n) => ({ n, s: this.shown.get(n.id) })).sort((a, b) => b.n.rank + (b.s?.alpha ? 6 : 0) - a.n.rank - (a.s?.alpha ? 6 : 0));
    for (const { n, s: old } of order) {
      const s: Shown = old ?? { alpha: 0, side: "over", ox: 0, oy: 0, name: n, rows: [], w: 0, h: 0, wanted: false, key: "" };
      this.measure(s, n);
      const spot = this.place(n, s, w, h, taken, blocks);
      if (!spot) continue;
      taken.push(spot.box);
      const [dx, dy] = [spot.x - n.x, spot.y - n.y];
      const glide = s.alpha && !jump ? 0.25 : 1;
      s.ox += (dx - s.ox) * glide;
      s.oy += (dy - s.oy) * glide;
      Object.assign(s, { name: n, side: spot.side, wanted: true });
      this.shown.set(n.id, s);
    }
    let busy = false;
    for (const [id, s] of this.shown) {
      s.alpha = Math.max(0, Math.min(1, s.alpha + (s.wanted ? 0.14 : -0.2) * (jump ? 10 : 1)));
      if (!s.alpha) {
        this.shown.delete(id);
        continue;
      }
      busy ||= s.alpha < 1 || !s.wanted;
      const n = s.name;
      const [x, top] = [n.x + s.ox, n.y + s.oy - s.h / 2];
      pen.globalAlpha = s.alpha;
      pen.font = this.font(n);
      if (n.plate) {
        pen.fillStyle = n.plate;
        pen.beginPath();
        pen.roundRect(x - s.w / 2, top, s.w, s.h, 5);
        pen.fill();
      }
      pen.fillStyle = n.ink ?? inks.ink;
      pen.strokeStyle = inks.paper;
      pen.lineWidth = Math.max(3, n.size * 0.3);
      s.rows.forEach((row, i) => {
        const y = top + (n.plate ? 4 : 0) + n.size * (0.93 + i * 1.16);
        if (!n.plate) pen.strokeText(row, x, y);
        pen.fillText(row, x, y);
      });
    }
    pen.globalAlpha = 1;
    return busy;
  }
  /** The side where it covers no other name and as little as possible of other things. */
  private place(n: Name, s: Shown, w: number, h: number, taken: Box[], blocks: Block[]) {
    const { rx = 0, ry = 0, sides = ["over"], limit = Infinity } = n;
    const [from, to] = [this.covered.left + s.w / 2 + 2, w - this.covered.right - s.w / 2 - 2];
    let best: { x: number; y: number; side: Side; box: Box } | undefined;
    let least = limit;
    sides.forEach((side, i) => {
      let x = side === "left" ? n.x - rx - s.w / 2 : side === "right" ? n.x + rx + s.w / 2 : n.x;
      const y = side === "over" ? n.y - ry - s.h / 2 : side === "under" ? n.y + ry + s.h / 2 : n.y;
      if ((side === "over" || side === "under") && n.x > from - s.w / 2 - 20 && n.x < to + s.w / 2 + 20) x = Math.max(from, Math.min(to, x));
      const box: Box = [x - s.w / 2, y - s.h / 2, x + s.w / 2, y + s.h / 2];
      const cut = side === "left" || side === "right" ? 0 : s.w / 2; // a name beside its thing is never cut off
      if (box[0] < -cut || box[2] > w + cut || box[3] < 4 || box[1] > h - 4 || taken.some((t) => shared(box, t) > 0)) return;
      let cost = i * 0.15 - (s.alpha && side === s.side ? 0.3 : 0);
      if (limit !== Infinity || sides.length > 1) {
        for (const b of blocks) if (b.id !== n.id) cost += (shared(box, b.box) / (s.w * s.h)) * b.weight;
      }
      if (cost >= least && best) return;
      if (cost >= limit) return;
      least = cost;
      best = { x, y, side, box };
    });
    return best;
  }
}
