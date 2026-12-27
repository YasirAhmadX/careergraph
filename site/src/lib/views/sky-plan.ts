/** Works out where everything stands on the star chart. The chart is a disc with a radius of 1. */
import type { Theme } from "../graph-types";
import { dice, type Thing } from "./common";

export interface Star {
  n: Thing;
  x: number;
  y: number;
  /** A project or a job is a drawn figure, everything else is a single star. */
  figure: boolean;
  /** How far one has to zoom in before its name is written. */
  close: number;
}
export interface Sector { name: string; from: number; to: number }
export interface Chart { stars: Star[]; sectors: Sector[]; figure: number }

const TAU = Math.PI * 2;
/** The themes stand on the rim, figures within these two circles, and what is shared by many in the middle. */
const [INNER, OUTER] = [0.41, 0.8];
export const RIM = 0.9;
export const isFigure = (n: Thing) => n.group === "project" || (n.group === "job" && n.type !== "Organization");

export function chart(all: Map<string, Thing>, themes: Theme[]): Chart {
  const nodes = [...all.values()];
  const roll = dice(23);
  const stars = new Map<Thing, Star>();
  const put = (n: Thing, x: number, y: number, close = 1) => stars.set(n, { n, x, y, figure: isFigure(n), close });

  // Every theme with a figure gets a sector. The more figures, the wider, but a name on the rim needs room as well.
  const groups = new Map<number, Thing[]>();
  for (const n of nodes.filter(isFigure)) groups.set(n.theme, [...(groups.get(n.theme) ?? []), n]);
  const need = (count: number) => 0.17 + count * 0.115;
  const order = arrange([...groups.entries()], nodes);
  const total = order.reduce((sum, [, figures]) => sum + need(figures.length), 0);
  const count = order.reduce((sum, [, figures]) => sum + figures.length, 0);
  // The size of a figure follows from the room there is, and leaves some for its name.
  const gap = Math.min(0.24, 0.84 * Math.sqrt((Math.PI * (OUTER ** 2 - INNER ** 2) * 1.25) / Math.max(1, count)));
  const figure = gap * 0.86;
  const sectors: Sector[] = [];
  const homes: Home[] = [];
  let at = -Math.PI / 2 - (need(order[0]?.[1].length ?? 1) / total) * Math.PI;
  for (const [theme, figures] of order) {
    const wide = (need(figures.length) / total) * TAU;
    const sector = { name: themes[theme]?.name ?? "More work", from: at, to: at + wide };
    sectors.push(sector);
    for (const n of figures) homes.push({ star: put(n, 0, 0).get(n)!, from: sector.from, to: sector.to });
    at += wide;
  }
  spread(homes, gap, roll);

  const aim = new Map<Star, { x: number; y: number; r: number; pull: number }>();
  const goal = (n: Thing, x: number, y: number, r: number, close: number, pull = 0.1) => aim.set(put(n, x, y, close).get(n)!, { x, y, r, pull });
  const around = (n: Thing) => [...new Set(n.near.map((m) => m.n).filter((m) => isFigure(m)))].map((m) => stars.get(m)!);
  for (const n of nodes) if (n.group === "person") put(n, 0, 0, 0);

  // The skill areas form a ring around the middle. Each lies on the side where its skills are used most.
  const areas = nodes.filter((n) => n.type === "Skill area").map((n) => {
    let [x, y] = [0, 0];
    for (const m of n.near) for (const s of around(m.n)) [x, y] = [x + s.x, y + s.y];
    return { n, t: Math.atan2(y, x) };
  }).sort((a, b) => a.t - b.t);
  areas.forEach(({ n, t }, k) => {
    const even = (k / areas.length) * TAU - Math.PI;
    const mixed = even + Math.atan2(Math.sin(t - even), Math.cos(t - even)) * 0.25;
    goal(n, Math.cos(mixed) * 0.27, Math.sin(mixed) * 0.27, 0.024, 1.5, 0.3);
  });

  const count_ = new Map<Star, number>();
  for (const n of [...nodes].sort((a, b) => b.near.length - a.near.length)) {
    if (stars.has(n)) continue;
    const hosts = around(n);
    if (hosts.length === 1 || (hosts.length && n.group !== "skill")) {
      // It belongs to one figure, so it stands beside it like the smaller stars of a constellation.
      const host = hosts[0]!;
      const k = count_.get(host) ?? 0;
      count_.set(host, k + 1);
      const t = Math.atan2(-host.y, -host.x) + (k % 2 ? 1 : -1) * (0.5 + k * 0.42);
      const r = gap * 0.64;
      goal(n, host.x + Math.cos(t) * r, host.y + Math.sin(t) * r, n.group === "source" ? 0.0135 : 0.0165, n.group === "award" ? 1.7 : n.group === "source" ? 3 : 2.4);
    } else if (hosts.length > 1) {
      // The more figures share a skill, the nearer it is to the middle, on the side where most of them are.
      const [x, y] = [hosts.reduce((s, h) => s + h.x, 0) / hosts.length, hosts.reduce((s, h) => s + h.y, 0) / hosts.length];
      const t = Math.atan2(y, x);
      const r = Math.max(0.13, 0.41 - hosts.length * 0.02);
      goal(n, Math.cos(t) * r, Math.sin(t) * r, hosts.length > 5 ? 0.031 : hosts.length > 2 ? 0.024 : 0.02, hosts.length > 7 ? 0.9 : hosts.length > 4 ? 1.25 : hosts.length > 2 ? 1.7 : 2.2, 0.06);
    }
  }
  for (const n of nodes) {
    if (stars.has(n)) continue;
    const area = n.near.find((m) => m.n.type === "Skill area")?.n;
    const other = area ?? n.near.find((m) => m.n.group !== "person" && stars.has(m.n))?.n;
    const s = other && stars.get(other);
    const t = roll() * TAU;
    // Skills that nothing uses yet are the small stars of the cluster around their area.
    if (s) goal(n, s.x + Math.cos(t) * 0.03, s.y + Math.sin(t) * 0.03, 0.0118, 4.2, 0.12);
    else goal(n, Math.cos(t) * 0.19, Math.sin(t) * 0.19, 0.022, 1.5, 0.12);
  }

  // Let all stars find room near the place they belong to.
  const free = [...aim.keys()];
  const fixed = [...stars.values()].filter((s) => s.figure || s.n.group === "person");
  const cell = 0.066;
  for (let step = 0; step < 260; step++) {
    const grid = new Map<number, Star[]>();
    const key = (x: number, y: number) => Math.floor((x + 2) / cell) * 1000 + Math.floor((y + 2) / cell);
    for (const s of free) {
      const k = key(s.x, s.y);
      const list = grid.get(k);
      if (list) list.push(s);
      else grid.set(k, [s]);
    }
    const cool = 1 - step / 300;
    for (const s of free) {
      const a = aim.get(s)!;
      s.x += (a.x - s.x) * a.pull * cool;
      s.y += (a.y - s.y) * a.pull * cool;
      for (const f of fixed) {
        const [dx, dy] = [s.x - f.x || 0.001, s.y - f.y];
        const [d, room] = [Math.hypot(dx, dy), (f.figure ? figure * 0.55 : 0.085) + a.r];
        if (d < room) [s.x, s.y] = [f.x + (dx / d) * room, f.y + (dy / d) * room];
      }
      for (let i = -1; i < 2; i++) {
        for (let j = -1; j < 2; j++) {
          for (const b of grid.get(key(s.x + i * cell, s.y + j * cell)) ?? []) {
            if (b === s) continue;
            const [dx, dy] = [s.x - b.x || 0.0004, s.y - b.y];
            const [d, room] = [Math.hypot(dx, dy), a.r + aim.get(b)!.r];
            if (d >= room) continue;
            const push = ((room - d) / d) * 0.42;
            s.x += dx * push;
            s.y += dy * push;
            b.x -= dx * push;
            b.y -= dy * push;
          }
        }
      }
      const r = Math.hypot(s.x, s.y);
      if (r > RIM - a.r) [s.x, s.y] = [(s.x / r) * (RIM - a.r), (s.y / r) * (RIM - a.r)];
    }
  }
  return { stars: [...stars.values()], sectors, figure };
}

interface Home { star: Star; from: number; to: number }
/** Finds a place for every figure inside its own sector, as far from the others as possible: the best of many tries. */
function spread(homes: Home[], gap: number, roll: () => number) {
  let best: [number, number][] = [];
  let least = Infinity;
  for (let round = 0; round < 24; round++) {
    const at = homes.map(({ from, to }): [number, number] => {
      const [t, r] = [from + (to - from) * roll(), INNER + (OUTER - INNER) * roll()];
      return [Math.cos(t) * r, Math.sin(t) * r];
    });
    let tight = 0;
    for (let step = 0; step < 240; step++) {
      tight = 0;
      const room = gap * (step < 200 ? 1.3 : 1.15);
      at.forEach((a, i) => {
        for (let j = 0; j < i; j++) {
          const b = at[j]!;
          const [dx, dy] = [a[0] - b[0] || 0.001, a[1] - b[1]];
          const d = Math.hypot(dx, dy);
          if (d >= room) continue;
          tight += (1 - d / room) ** 2;
          const push = ((room - d) / d) * 0.3;
          a[0] += dx * push;
          a[1] += dy * push;
          b[0] -= dx * push;
          b[1] -= dy * push;
        }
      });
      at.forEach((a, i) => {
        const { from, to } = homes[i]!;
        const r = Math.max(INNER, Math.min(OUTER, Math.hypot(...a)));
        const middle = (from + to) / 2;
        const edge = Math.max(0, (to - from) / 2 - (gap * 0.4) / r);
        const t = Math.atan2(a[1], a[0]) - middle;
        const near = middle + Math.max(-edge, Math.min(edge, t - Math.round(t / TAU) * TAU));
        [a[0], a[1]] = [Math.cos(near) * r, Math.sin(near) * r];
      });
    }
    if (tight < least) [least, best] = [tight, at];
  }
  homes.forEach(({ star }, i) => ([star.x, star.y] = best[i]!));
}

/** Puts themes that share many skills next to each other, so that lines stay short. */
function arrange(groups: [number, Thing[]][], nodes: Thing[]): [number, Thing[]][] {
  const uses = new Map(groups.map(([t, figures]) => [t, new Set(figures.flatMap((f) => f.near.filter((m) => m.n.group === "skill" || m.n.group === "topic").map((m) => m.n)))]));
  const rare = new Map(nodes.map((n) => [n, 1 / Math.max(2, n.near.length)]));
  const alike = (a: number, b: number) => [...uses.get(a)!].reduce((sum, n) => sum + (uses.get(b)!.has(n) ? rare.get(n)! : 0), 0);
  const left = [...groups].sort((a, b) => b[1].length - a[1].length);
  const chain = left.splice(0, 1);
  while (left.length) {
    const last = chain.at(-1)![0];
    left.sort((a, b) => alike(b[0], last) - alike(a[0], last) || b[1].length - a[1].length);
    chain.push(left.shift()!);
  }
  return chain;
}
