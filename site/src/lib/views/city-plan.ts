/** Works out the plan of the city from the graph: what is a building, which district it stands in and where that lies. */
import type { Theme } from "../graph-types";
import { dice, type Thing } from "./common";

/** The width of one plot, streets included. */
export const CELL = 22;
export type Shape = "tower" | "house" | "hall";
export interface Lot {
  n: Thing;
  shape: Shape;
  x: number;
  z: number;
  /** What it was made with, from the ground up. Topics are the foundations. */
  floors: Thing[];
  /** What stands beside it. */
  flags: Thing[];
  boards: Thing[];
  tanks: Thing[];
  /** The building this one belongs to. */
  host?: Thing;
}
/** One paved block. Places are counted in plots, from the corner at the back. */
export interface Block { name: string; i: number; j: number; w: number; d: number; kind: "district" | "square" | "park" }
export interface Pier { area: Thing; skills: Thing[] }
export interface Plan { cols: number; rows: number; blocks: Block[]; lots: Lot[]; square: { x: number; z: number }; statues: Thing[]; papers: Thing[]; piers: Pier[] }

const others = (n: Thing, test: (type: string, m: Thing, out: boolean) => boolean) => [...new Set(n.near.filter((x) => test(x.type, x.n, x.out)).map((x) => x.n))];
export const isTower = (n: Thing) => n.group === "project" || (n.group === "job" && n.type !== "Organization");
/** A skill, model or topic that something was made with or is about. */
export const madeWith = (n: Thing) => others(n, (type, m, out) => out && (type === "USES" || type === "COVERS") && (m.group === "skill" || m.group === "topic") && m.type !== "Dataset" && m.type !== "Skill area");
export const usersOf = (n: Thing) => others(n, (type, _m, out) => !out && (type === "USES" || type === "COVERS"));

interface District { name: string; towers: Thing[]; small: Thing[]; plots: number; high: number }

export function plan(all: Map<string, Thing>, themes: Theme[]): Plan {
  const nodes = [...all.values()];
  const popular = new Map(nodes.map((n) => [n, usersOf(n).length]));
  const layer = (n: Thing) => (n.type === "Topic" ? 0 : n.group === "topic" ? 1 : 2);
  const floorsOf = (n: Thing) => madeWith(n).sort((a, b) => layer(a) - layer(b) || (popular.get(b) ?? 0) - (popular.get(a) ?? 0) || a.name.localeCompare(b.name));

  // Code stands beside the project it belongs to. Where one owner has many, each gets a small house of its own.
  const hostOf = new Map<Thing, Thing>();
  for (const n of nodes.filter((m) => m.type === "Repository")) {
    const host = n.near.find((x) => x.type === "HAS_CODE" && !x.out && isTower(x.n))?.n;
    if (host && host.near.filter((x) => x.type === "HAS_CODE").length <= 2) hostOf.set(n, host);
  }
  const smallOnes = nodes.filter((n) => n.type === "Organization" || (n.type === "Repository" && !hostOf.has(n)));

  // Districts are the themes. What has no theme shares one without a printed theme name.
  const places = new Map<number, District>();
  const district = (t: number) => {
    const made = places.get(t) ?? { name: themes[t]?.name ?? "", towers: [], small: [], plots: 0, high: 0 };
    places.set(t, made);
    return made;
  };
  for (const n of nodes.filter(isTower)) district(n.theme).towers.push(n);
  for (const n of smallOnes) district(n.theme).small.push(n);
  const districts = [...places.values()];
  for (const d of districts) {
    d.towers.sort((a, b) => floorsOf(b).length - floorsOf(a).length);
    d.plots = d.towers.length + Math.ceil(d.small.length / 4);
    d.high = d.towers.reduce((sum, n) => sum + floorsOf(n).length, 0) / Math.max(1, d.plots);
  }

  const { cols, rows, blocks } = pack(districts);
  const at = (i: number, j: number) => ({ x: (i - cols / 2 + 0.5) * CELL, z: (j - rows / 2 + 0.5) * CELL });
  const lots: Lot[] = [];
  const beside = (n: Thing) => ({
    flags: others(n, (_t, m) => m.group === "award"),
    boards: others(n, (_t, m) => m.group === "source" && m.type !== "Repository"),
    tanks: others(n, (_t, m, out) => out && m.type === "Dataset"),
  });
  districts.forEach((d, k) => {
    const b = blocks[k];
    if (!b) return;
    // Tall ones at the back, so that nothing hides behind them.
    const plots = Array.from({ length: b.w * b.d }, (_, q) => ({ i: b.i + (q % b.w), j: b.j + Math.floor(q / b.w) })).sort((p, q) => p.i + p.j - q.i - q.j);
    d.towers.forEach((n) => {
      const spot = plots.shift()!;
      const { x, z } = at(spot.i, spot.j);
      lots.push({ n, shape: "tower", x: x - 2, z: z - 2, floors: floorsOf(n), ...beside(n) });
      nodes.filter((m) => hostOf.get(m) === n).forEach((m, q) => lots.push({ n: m, shape: "house", x: x - 6 + q * 6.6, z: z + 7, floors: floorsOf(m), flags: [], boards: [], tanks: [], host: n }));
    });
    for (let q = 0; q < d.small.length; q += 4) {
      const [spot, group] = [plots.shift()!, d.small.slice(q, q + 4)];
      const { x, z } = at(spot.i, spot.j);
      const seats = group.length === 1 ? [[0, 0]] : group.length === 2 ? [[-5, 4], [5, -4]] : [[-5, -5], [5, -5], [-5, 5], [5, 5]];
      group.forEach((n, s) => {
        const [dx = 0, dz = 0] = seats[s] ?? [];
        lots.push({ n, shape: n.type === "Organization" ? "hall" : "house", x: x + dx, z: z + dz, floors: floorsOf(n), flags: [], boards: [], tanks: [] });
      });
    }
  });

  // Awards that no building carries, and papers that belong to the person alone, stand on the square.
  const carried = new Set(lots.flatMap((l) => [...l.flags, ...l.boards, ...l.tanks, ...l.floors]));
  const square = blocks.find((b) => b.kind === "square")!;
  const middle = at(square.i + (square.w - 1) / 2, square.j + (square.d - 1) / 2);
  const piers = nodes.filter((n) => n.type === "Skill area").map((area) => ({ area, skills: others(area, (type, _m, out) => out && type === "INCLUDES").sort((a, b) => (popular.get(b) ?? 0) - (popular.get(a) ?? 0)) })).sort((a, b) => b.skills.length - a.skills.length);
  return {
    cols, rows, blocks, lots, square: middle, piers,
    statues: nodes.filter((n) => n.group === "award" && !carried.has(n)),
    papers: nodes.filter((n) => n.group === "source" && n.type !== "Repository" && !carried.has(n)),
  };
}

/** Rectangles that hold this many plots with little to spare. */
function shapes(plots: number): [number, number][] {
  const found: [number, number][] = [];
  for (let spare = 0; !found.length; spare++) {
    for (let w = 1; w <= plots + spare; w++) {
      const d = (plots + spare) / w;
      if (Number.isInteger(d) && Math.max(w, d) <= Math.max(3, Math.min(w, d) * 2)) found.push([w, d]);
    }
  }
  return found;
}

/**
 * Packs all districts into a rectangle that is nearly square, with the person's square near the middle. It tries many orders and keeps the one
 * with tall districts at the back and few holes. Holes become parks. The blocks come back in the order of the districts.
 */
function pack(districts: District[]): { cols: number; rows: number; blocks: Block[] } {
  const total = 4 + districts.reduce((sum, d) => sum + d.plots, 0);
  const roll = dice(11);
  for (let cols = Math.max(4, Math.ceil(Math.sqrt(total * 1.03))), rows = cols * (cols - 1) >= total * 1.03 ? cols - 1 : cols; ; cols === rows ? cols++ : rows++) {
    let best: Block[] | undefined;
    let least = Infinity;
    for (let tries = 0; tries < 700; tries++) {
      const full = new Uint8Array(cols * rows);
      const fits = (i: number, j: number, w: number, d: number) => {
        if (i + w > cols || j + d > rows) return false;
        for (let b = j; b < j + d; b++) for (let a = i; a < i + w; a++) if (full[b * cols + a]) return false;
        return true;
      };
      const fill = (i: number, j: number, w: number, d: number) => {
        for (let b = j; b < j + d; b++) full.fill(1, b * cols + i, b * cols + i + w);
      };
      const [si, sj] = [Math.round(cols / 2) - 1 + Math.floor(roll() * 2), Math.round(rows / 2) - 1 + Math.floor(roll() * 2)];
      const square: Block = { name: "", kind: "square", i: si, j: sj, w: 2, d: 2 };
      fill(si, sj, 2, 2);
      const order = districts.map((d, k) => ({ d, k, key: d.plots * (0.6 + roll() * 0.8) + d.high * roll() * 0.25 })).sort((a, b) => b.key - a.key);
      const blocks: Block[] = [];
      let cost = 0;
      for (const { d, k } of order) {
        let spot: { i: number; j: number; w: number; d: number } | undefined;
        let near = Infinity;
        for (const [w, deep] of shapes(d.plots)) {
          for (let j = 0; j < rows; j++) {
            for (let i = 0; i < cols; i++) {
              const far = i + j + (w + deep) / 2;
              if (far < near && fits(i, j, w, deep)) [near, spot] = [far + roll() * 0.8, { i, j, w, d: deep }];
            }
          }
        }
        if (!spot) {
          cost = Infinity;
          break;
        }
        fill(spot.i, spot.j, spot.w, spot.d);
        blocks[k] = { name: d.name, kind: "district", ...spot };
        cost += d.high * near;
      }
      if (cost < least) [least, best] = [cost, [...blocks, square]];
    }
    if (!best) continue;
    const covered = (i: number, j: number) => best!.some((b) => i >= b.i && i < b.i + b.w && j >= b.j && j < b.j + b.d);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (!covered(i, j)) best.push({ name: "", kind: "park", i, j, w: 1, d: 1 });
    return { cols, rows, blocks: best };
  }
}
