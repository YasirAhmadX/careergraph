/**
 * The graph as a star chart that turns. The person is the pole star. Projects and jobs are constellations, each with its
 * own drawing, under the name of their theme on the rim. Skills are stars: what many projects share is near the middle,
 * what one project uses stands beside its figure, and what none uses yet belongs to the cluster of its skill area.
 * An engraved chart by day, the sky itself by night.
 */
import * as THREE from "three";
import type { GraphData, Group } from "../graph-types";
import type { Insets, View } from "./view";
import { type Drawing, drawingOf, trace } from "./art";
import { type Block, calm, dice, Free, gather, hash, isDark, type Name, Names, onTheme, type Thing } from "./common";
import { disc, EDGE, fills, ink, type Layer, links, LOOK, rgb, ribbons, starLayer, strokes, type Vec4 } from "./sky-kit";
import { chart, type Chart, RIM, type Star } from "./sky-plan";

const FACE = '"Palatino Linotype", Palatino, "Book Antiqua", "Iowan Old Style", Georgia, serif';
const TAU = Math.PI * 2;
const DAY = {
  paper: "#f7f1e2", disc: "#fcf8ec", edge: "#f3e8cf", ink: "#1b2847", line: "#24335a", soft: "#5a617a", accent: "#ad2c1f", wash: "#efe3c6", milk: "96 124 172", speck: "#1c2a4a",
  person: "#b3271e", project: "#b9821a", job: "#1b2847", skill: "#3a5da8", topic: "#6d4a94", award: "#b3271e", source: "#8a8272",
};
const NIGHT: typeof DAY = {
  paper: "#050a1a", disc: "#101d47", edge: "#0a1330", ink: "#dfe7ff", line: "#9db8f5", soft: "#a9b6dc", accent: "#f2c75c", wash: "#1b2c62", milk: "150 175 255", speck: "#e8eeff",
  person: "#fff0c0", project: "#ffcf66", job: "#ffb37a", skill: "#8db8ff", topic: "#c39bff", award: "#ff8a7a", source: "#a9b4cf",
};
const COLUMNS = 8;
/** The lens over a chosen figure: how much it adds to its size, and how far it reaches in figure sizes. */
const LENS = 1.1;
const REACH = 1.1;

interface Figure { star: Star; drawing: Drawing; first: number; count: number; cell: number }
interface Line { a: Star; b: Star; rest: number; on: number; shown: number }
/** How strong a star is and should be, and what was last sent to the graphics chip. */
interface Look { shown: number; want: number; sent: string }

export class Sky implements View {
  private all: Map<string, Thing>;
  private chart: Chart;
  private at = new Map<Thing, Star>();
  private looks = new Map<Star, Look>();
  private figures = new Map<Star, Figure>();
  private lines: Line[] = [];
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private names = new Names(FACE, 16);
  private ink = ink();
  private stars!: Layer;
  private links!: Layer;
  private strokes!: Layer;
  private fills!: Layer;
  private net!: Layer;
  private ribbons!: Layer;
  private layers: Layer[] = [];
  private sheets = { disc: sheet(1600, 1600, false), fills: sheet(1024, 1024, true), rim: sheet(2048, 4096, true) };

  private free = new Free();
  private hidden = new Set<Group>();
  private picked: Thing | undefined;
  private hot: Thing | undefined;
  private lit: Set<Thing> | undefined;
  /** The middle of the chart from the middle of the free part, how large it is, and how far it is turned. */
  private cam = { x: 0, y: 0, k: 0.9, turn: -0.5 };
  private goal = { x: 0, y: 0, k: 1, turn: 0 };
  private radius = 300;
  private grow = 1;
  /** How far the lens over the chosen figure has opened. */
  private focus = 0;
  private spin = 0;
  private away = false;
  private fading = true;
  private frame = 0;
  private last = 0;
  private stir = 2;
  private stop = new AbortController();
  private see = new ResizeObserver(() => this.resize());

  constructor(private box: HTMLElement, data: GraphData, private onPick: (id: string) => void) {
    this.all = gather(data);
    this.chart = chart(this.all, data.themes);
    for (const s of this.chart.stars) {
      this.at.set(s.n, s);
      this.looks.set(s, { shown: 0, want: 1, sent: "" });
    }
    const canvas = this.renderer.domElement;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab";
    canvas.setAttribute("aria-hidden", "true");
    box.append(canvas, this.names.sheet);
    this.build(data);
    this.theme();
    this.listen();
    this.see.observe(box);
    if (calm()) Object.assign(this.cam, this.goal);
    this.resize();
  }

  // ---- drawing the chart ------------------------------------------------------------------------------------------
  private eye(s: Star): [number, number] {
    const f = this.figures.get(s);
    return f ? [(f.drawing.eye[0] - 50) / 100, (f.drawing.eye[1] - 50) / 100] : [0, 0];
  }
  private build(data: GraphData) {
    const { stars, sectors } = this.chart;
    // The figures: every drawing becomes a number of straight strokes, and a body on one shared sheet.
    const pieces: { star: Star; a: [number, number]; b: [number, number] }[] = [];
    const g = this.sheets.fills.pen;
    g.fillStyle = "#fff";
    for (const star of stars.filter((s) => s.figure)) {
      const drawing = drawingOf(star.n.type, star.n.art, hash(star.n.id));
      const cell = this.figures.size;
      const figure: Figure = { star, drawing, first: pieces.length, count: 0, cell };
      g.setTransform(1.28, 0, 0, 1.28, (cell % COLUMNS) * 128, Math.floor(cell / COLUMNS) * 128);
      g.beginPath();
      for (const line of trace(drawing.d)) {
        line.slice(1).forEach((b, k) => pieces.push({ star, a: line[k]!, b }));
        const [first, end] = [line[0], line.at(-1)];
        // Only closed shapes have a body.
        if (first && end && line.length > 3 && Math.hypot(first[0] - end[0], first[1] - end[1]) < 3) line.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      }
      g.fill();
      figure.count = pieces.length - figure.first;
      this.figures.set(star, figure);
    }
    this.sheets.fills.texture.needsUpdate = true;
    this.fills = fills(this.figures.size, this.ink, this.sheets.fills.texture, COLUMNS, COLUMNS, 3);
    this.strokes = strokes(pieces.length, this.ink, 4, true);
    pieces.forEach(({ star, a, b }, i) => {
      this.strokes.set("aA", i, star.x, star.y, (a[0] - 50) / 100, (a[1] - 50) / 100);
      this.strokes.set("aB", i, star.x, star.y, (b[0] - 50) / 100, (b[1] - 50) / 100);
    });
    for (const { star, cell } of this.figures.values()) this.fills.set("aAt", cell, star.x, star.y, 0, 0);

    // The net: circles, hour lines, the borders of the themes and a scale on the rim.
    const net: [a: [number, number], b: [number, number], strength: number, width: number][] = [];
    const dot = (t: number, r: number): [number, number] => [Math.cos(t) * r, Math.sin(t) * r];
    for (const [r, strength, width] of [[0.14, 0.13, 0.8], [0.27, 0.13, 0.8], [0.4, 0.17, 0.8], [0.615, 0.1, 0.8], [0.908, 0.95, 1.4], [0.9995, 0.95, 1.5], [1.012, 0.8, 0.8]] as const) {
      const steps = Math.round(60 + r * 130);
      for (let k = 0; k < steps; k++) net.push([dot((k / steps) * TAU, r), dot(((k + 1) / steps) * TAU, r), strength, width]);
    }
    for (let k = 0; k < 24; k++) net.push([dot((k / 24) * TAU, k % 6 ? 0.14 : 0.045), dot((k / 24) * TAU, 0.9), 0.09, 0.8]);
    for (let k = 0; k < 360; k += 2) net.push([dot((k / 360) * TAU, 0.908), dot((k / 360) * TAU, k % 10 ? 0.9 : 0.892), 0.6, 0.8]);
    for (const s of sectors) for (let r = 0.42; r < 0.89; r += 0.014) net.push([dot(s.from, r), dot(s.from, r + 0.004), 0.5, 1.3]);
    this.net = strokes(net.length, this.ink, 1, false);
    net.forEach(([a, b, strength, width], i) => {
      this.net.set("aA", i, ...a, 0, 0);
      this.net.set("aB", i, ...b, 0, 0);
      this.net.set("aPen", i, strength, width);
    });

    // Links. Those that make up a constellation can be seen at rest, the others only just.
    const seen = new Set<string>();
    for (const l of data.links) {
      const [a, b] = [this.all.get(l.source), this.all.get(l.target)].map((n) => n && this.at.get(n));
      const key = [l.source, l.target].sort().join("|");
      if (!a || !b || a === b || seen.has(key)) continue;
      seen.add(key);
      const near = Math.hypot(a.x - b.x, a.y - b.y) < this.chart.figure * 1.5;
      const person = a.n.group === "person" || b.n.group === "person";
      const cluster = l.type === "INCLUDES";
      this.lines.push({ a, b, rest: person ? 0 : cluster ? (near ? 0.3 : 0.02) : near ? 0.5 : 0.1, on: 0, shown: 0 });
    }
    this.links = links(this.lines.length, this.ink, 2);
    this.lines.forEach((l, i) => {
      this.links.set("aA", i, l.a.x, l.a.y, ...this.eye(l.a));
      this.links.set("aB", i, l.b.x, l.b.y, ...this.eye(l.b));
    });

    this.stars = starLayer(stars.length, this.ink, 5);
    stars.forEach((s, i) => this.stars.set("aAt", i, s.x, s.y, ...this.eye(s)));
    this.ribbons = ribbons(sectors.length, this.ink, this.sheets.rim.texture, 2);
    this.rim();
    this.layers = [disc(this.ink, this.sheets.disc.texture), this.net, this.links, this.fills, this.strokes, this.stars, this.ribbons];
    for (const layer of this.layers) this.scene.add(layer.mesh);
  }

  /** The names on the rim, each in one or two lines, on one sheet. */
  private rim() {
    const { pen: g, texture } = this.sheets.rim;
    const [size, row] = [56, 160];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, 2048, 4096);
    g.fillStyle = "#fff";
    g.font = `italic ${size}px ${FACE}`;
    g.textAlign = "center";
    this.chart.sectors.forEach((s, i) => {
      const room = (s.to - s.from) * 0.955 * 0.93;
      const line = 0.0385; // the height of one line, as a share of the radius
      const wide = (text: string) => (g.measureText(text).width / 66) * line;
      const words = s.name.split(" ");
      const cuts = words.slice(1).map((_, k) => [words.slice(0, k + 1).join(" "), words.slice(k + 1).join(" ")]).sort((a, b) => Math.max(...a.map(wide)) - Math.max(...b.map(wide)));
      const rows = wide(s.name) < room || !cuts[0] ? [s.name] : cuts[0];
      const width = Math.max(...rows.map(wide));
      const pixels = Math.min(2048, Math.max(...rows.map((r) => g.measureText(r).width)) + 24);
      const shrink = Math.min(1, room / width) * (pixels / (pixels - 24));
      rows.forEach((r, k) => g.fillText(r, pixels / 2, i * row + 52 + k * 66));
      const tall = rows.length * 66 + 16;
      this.ribbons.set("aArc", i, (s.from + s.to) / 2, (width * shrink) / 0.955 / 2, 0.955, ((tall / 66) * line * Math.min(1, room / width)) / 2);
      this.ribbons.set("aCell", i, pixels / 2048, 1 - (i * row + tall) / 4096, 1 - (i * row) / 4096, 1);
    });
    texture.needsUpdate = true;
  }

  private theme() {
    const [dark, c, u] = [isDark(), isDark() ? NIGHT : DAY, this.ink];
    u.uNight.value = dark ? 1 : 0;
    for (const [name, colour] of [["uDisc", c.disc], ["uInk", c.ink], ["uLine", c.line], ["uAccent", c.accent], ["uWash", c.wash]] as const) u[name].value.copy(rgb(colour));
    u.uShade.value.set(...(dark ? ([0.25, 0.4, 0.95, 0.2] as Vec4) : ([0.42, 0.34, 0.2, 0.26] as Vec4)));
    this.box.style.background = dark ? `radial-gradient(70% 70% at 50% 50%, #0b1430, ${c.paper})` : `radial-gradient(80% 80% at 50% 45%, #fffdf7, ${c.paper})`;

    // The sky behind the stars: the milky way as many soft puffs along a band, and very small stars.
    const { pen: g, texture } = this.sheets.disc;
    const h = 800;
    const roll = dice(9);
    const base = g.createRadialGradient(h, h, 0, h, h, h);
    if (dark) for (const [at, colour] of [[0, "#1c2e66"], [0.55, c.disc], [1, c.edge]] as const) base.addColorStop(at, colour);
    else for (const [at, colour] of [[0, "#fffdf6"], [0.72, c.disc], [1, c.edge]] as const) base.addColorStop(at, colour);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = base;
    g.fillRect(0, 0, h * 2, h * 2);
    g.translate(h, h);
    g.rotate(-0.7);
    for (let k = 0; k < 260; k++) {
      const [x, w] = [(roll() * 2 - 1) * h, 40 + roll() * 120];
      const y = (roll() + roll() + roll() - 1.5) * 160 + Math.sin(x / 210) * 46;
      const puff = g.createRadialGradient(x, y, 0, x, y, w);
      puff.addColorStop(0, `rgb(${c.milk} / ${dark ? 0.032 : 0.017})`);
      puff.addColorStop(1, `rgb(${c.milk} / 0)`);
      g.fillStyle = puff;
      g.fillRect(x - w, y - w, w * 2, w * 2);
    }
    g.fillStyle = c.speck;
    for (let k = 0; k < 1100; k++) {
      const [r, t, size] = [Math.sqrt(roll()) * h * 0.9, roll() * TAU, 0.5 + roll() ** 5 * 1.7];
      const band = Math.exp(-(((r * Math.sin(t)) / (h * 0.2)) ** 2));
      if (roll() > 0.35 + band) continue;
      g.globalAlpha = (0.2 + roll() * 0.5) * (dark ? 0.85 : 0.3);
      g.beginPath();
      g.arc(Math.cos(t) * r, Math.sin(t) * r, size, 0, TAU);
      g.fill();
    }
    texture.needsUpdate = true;

    this.chart.stars.forEach((s, i) => {
      const tint = rgb(c[s.n.group]);
      this.stars.set("aTint", i, tint.x, tint.y, tint.z);
    });
    this.paint();
  }

  // ---- what is chosen ---------------------------------------------------------------------------------------------
  private gone = (n: Thing) => this.hidden.has(n.group) && n !== this.picked;
  private linked(n: Thing, m: Thing) {
    return n === m || n.near.some((x) => x.n === m);
  }

  /** Decide how strong everything is. The frames after this fade it there. */
  private paint() {
    const { picked: at, hot, lit } = this;
    const everyone = at?.group === "person";
    for (const [s, look] of this.looks) {
      const strong = lit ? lit.has(s.n) : !at || everyone ? 1 : this.linked(at, s.n);
      const close = hot && this.linked(hot, s.n);
      look.want = this.gone(s.n) ? 0 : close ? 1 : strong ? (hot && !at && !lit ? 0.42 : 1) : 0.13;
    }
    for (const l of this.lines) {
      const [a, b] = [l.a.n, l.b.n];
      const on = a === at || b === at || a === hot || b === hot || Boolean(lit?.has(a) && lit.has(b));
      l.on = on && !this.gone(a) && !this.gone(b) ? 1 : 0;
    }
    this.fading = true;
    this.wake(3);
  }

  /** One step of fading. Answers whether anything still changes. */
  private fade(ease: number): boolean {
    if (!this.fading) return false;
    let busy = false;
    const step = (now: number, want: number) => {
      if (Math.abs(want - now) < 0.004) return want;
      busy = true;
      return now + (want - now) * ease;
    };
    const { picked: at, hot, lit } = this;
    const rest = at || lit ? 0.16 : hot ? 0.4 : 1;
    this.chart.stars.forEach((s, i) => {
      const look = this.looks.get(s)!;
      look.shown = step(look.shown, look.want);
      this.stars.set("aLook", i, this.size(s), this.points(s), look.shown, s.n === hot || s.n === at ? 1 : 0);
      const f = this.figures.get(s);
      if (!f) return;
      const chosen = s.n === at || s.n === hot || ((at || hot) && look.want === 1 && !lit && at?.group !== "person") ? 1 : 0;
      const strength = look.shown * (isDark() ? 0.86 : 0.9) + chosen * 0.1;
      const main = s.n === at || s.n === hot ? 1 : 0;
      const sent = `${strength.toFixed(3)}|${chosen}|${main}`;
      if (sent === look.sent) return;
      look.sent = sent;
      this.strokes.many("aPen", f.first, f.count, [strength, main ? 2 : chosen ? 1.65 : 1.15]);
      this.fills.set("aCell", f.cell, f.cell % COLUMNS, COLUMNS - 1 - Math.floor(f.cell / COLUMNS), look.shown);
    });
    this.lines.forEach((l, i) => {
      l.shown = l.on || step(l.shown, Math.min(this.looks.get(l.a)!.want, this.looks.get(l.b)!.want) > 0 ? l.rest * rest : 0);
      const from = l.a.n === at || (l.a.n === hot && l.b.n !== at) ? l.a : l.b;
      this.links.set("aLine", i, l.on ? (lit ? 0.6 : 0.92) : l.shown * (isDark() ? 0.8 : 1), l.on, from === l.b ? 1 : 0);
    });
    const figure = [...this.figures.keys()].filter((f) => f.n === at || lit?.has(f.n));
    this.chart.sectors.forEach((s, i) => {
      const inside = figure.some((f) => {
        const t = Math.atan2(f.y, f.x) - s.from;
        return t - Math.floor(t / TAU) * TAU < s.to - s.from;
      });
      this.ribbons.set("aCell", i, ...this.cell(i), !(at || lit) || !figure.length || inside ? 1 : 0.35);
    });
    this.fading = busy;
    return busy;
  }
  private arc = (i: number) => [...(this.ribbons.mesh.geometry.getAttribute("aArc")!.array as Float32Array).slice(i * 4, i * 4 + 4)];
  private cell = (i: number) => [...(this.ribbons.mesh.geometry.getAttribute("aCell")!.array as Float32Array).slice(i * 4, i * 4 + 3)];

  private size(s: Star): number {
    const { n } = s;
    if (n.group === "person") return 12;
    if (s.figure) return 6.4;
    if (n.type === "Skill area") return 5.2;
    if (n.group === "skill") return 1.9 + Math.sqrt(n.near.filter((x) => !x.out && x.type === "USES").length) * 1.25;
    return { award: 5.2, topic: 3, source: 1.9, job: 4.2, project: 6, person: 12 }[n.group];
  }
  private points(s: Star): number {
    const { n } = s;
    if (n.group === "person") return 16;
    if (s.figure) return 8;
    if (n.type === "Skill area") return LOOK.cluster;
    return { award: 5, topic: LOOK.topic, source: LOOK.dot, job: 7, project: 8, skill: 6 }[n.group];
  }

  // ---- movement ---------------------------------------------------------------------------------------------------
  private wake(frames = 2) {
    this.stir = Math.max(this.stir, frames);
    if (this.frame || this.stop.signal.aborted) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame((now) => this.draw(now));
  }

  private draw(now: number) {
    this.frame = -1; // nothing that happens while drawing may start a second loop
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    const still = calm();
    const ease = still ? 1 : 1 - Math.exp(-dt * 5);
    let moving = this.free.step(ease);
    if (Math.abs(this.spin) > 0.0003 && !still) {
      this.goal.turn += this.spin;
      this.cam.turn = this.goal.turn;
      this.spin *= Math.exp(-dt * 3.6);
      moving = true;
    } else this.spin = 0;
    for (const [key, least] of [["x", 0.05], ["y", 0.05], ["k", 0.0005], ["turn", 0.0003]] as const) {
      const d = this.goal[key] - this.cam[key];
      if (Math.abs(d) > least) [this.cam[key], moving] = [this.cam[key] + d * ease, true];
      else this.cam[key] = this.goal[key];
    }
    if (this.grow < 1) [this.grow, moving] = [still ? 1 : Math.min(1, this.grow + dt * 1.7), true];
    if (this.focus < 1 && this.picked) [this.focus, moving] = [still || this.focus > 0.995 ? 1 : this.focus + (1 - this.focus) * ease, true];
    if (this.fade(still ? 1 : 1 - Math.exp(-dt * 9))) moving = true;

    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    const u = this.ink;
    const size = this.radius * this.cam.k;
    u.uCam.value.set(w / 2 + this.free.x + this.cam.x, h / 2 + this.free.y + this.cam.y, size, size * this.chart.figure);
    u.uWin.value.set(w, h);
    u.uAngle.value = this.cam.turn;
    u.uGrow.value = this.grow;
    const at = this.picked && this.at.get(this.picked);
    const shift = at?.figure ? this.shift(at, this.focus) : { x: 0, y: 0 };
    u.uLens.value.set(at?.x ?? 0, at?.y ?? 0, at?.figure ? LENS * this.focus : 0, this.chart.figure * REACH);
    u.uShift.value.set(shift.x, shift.y);
    // Stars and strokes grow more slowly than the chart, so that a closer look brings more room.
    u.uMag.value = Math.max(0.72, Math.min(2.6, Math.sqrt(size / 330)));
    u.uPen.value = Math.max(0.85, Math.min(1.7, 0.75 + size / 1400));
    this.renderer.render(this.scene, this.camera);
    if (this.write(w, h, still)) moving = true;
    this.stir = moving ? 2 : this.stir - 1;
    this.frame = this.stir > 0 ? requestAnimationFrame((t) => this.draw(t)) : 0;
  }

  /** Where a star is on the screen, and where the middle of its figure is. */
  private spot(s: Star, eye = true): { x: number; y: number } {
    const { x: cx, y: cy, z: size, w: figure } = this.ink.uCam.value;
    const [c, n] = [Math.cos(this.cam.turn), Math.sin(this.cam.turn)];
    const { x, y, large } = this.lens(s);
    const [ex, ey] = eye ? this.eye(s) : [0, 0];
    return { x: cx + (x * c - y * n) * size + ex * figure * large, y: cy + (x * n + y * c) * size + ey * figure * large };
  }
  /** Where the lens over the chosen figure puts a star, and how much larger it makes it. The shaders do the same. */
  private lens(s: Star, share = this.focus): { x: number; y: number; large: number } {
    const at = this.picked && this.at.get(this.picked);
    if (!at?.figure || !share) return { x: s.x, y: s.y, large: 1 };
    const { x: sx, y: sy } = this.shift(at, share);
    const [vx, vy] = [s.x - at.x, s.y - at.y];
    const near = Math.exp(-(vx * vx + vy * vy) / (this.chart.figure * REACH) ** 2);
    const [x, y] = [s.x + (vx * LENS * share + sx) * near, s.y + (vy * LENS * share + sy) * near];
    const keep = Math.min(1, Math.max(Math.hypot(s.x, s.y), EDGE) / Math.max(Math.hypot(x, y), 0.001));
    return { x: x * keep, y: y * keep, large: s === at ? 1 + LENS * share : 1 };
  }
  /** A large figure near the rim moves in a little. */
  private shift(at: Star, share: number) {
    const from = Math.hypot(at.x, at.y) || 1;
    const by = Math.min(0, EDGE - this.chart.figure * 0.5 * (1 + LENS) - from) * share;
    return { x: (at.x / from) * by, y: (at.y / from) * by };
  }

  private write(w: number, h: number, jump: boolean): boolean {
    const { picked: at, hot, lit } = this;
    const [size, rest, mag] = [this.ink.uCam.value.z, this.ink.uCam.value.w, this.ink.uMag.value];
    const zoom = size / 330;
    const c = isDark() ? NIGHT : DAY;
    const names: Name[] = [];
    const blocks: Block[] = [];
    this.chart.sectors.forEach((s, i) => {
      const [middle, half] = [(s.from + s.to) / 2, this.arc(i)[1] ?? 0];
      for (let k = -2; k <= 2; k++) {
        const t = middle + this.cam.turn + (k / 2) * half;
        const [x, y, r] = [this.ink.uCam.value.x + Math.cos(t) * size * 0.955, this.ink.uCam.value.y + Math.sin(t) * size * 0.955, size * 0.043];
        blocks.push({ id: "", box: [x - r, y - r, x + r, y + r], weight: 2.5 });
      }
    });
    // Letters have the size they will have in the end, in steps: new sizes are slow to draw.
    const letter = Math.round(Math.max(0.92, Math.min(1.3, 0.78 + ((this.radius * this.goal.k) / 330) * 0.2)) * 20) / 20;
    for (const s of this.chart.stars) {
      const look = this.looks.get(s)!;
      if (look.want < 0.3) continue;
      const { n } = s;
      const main = n === at || n === hot;
      const near = main || Boolean(at && at.group !== "person" && this.linked(at, n)) || Boolean(hot && this.linked(hot, n)) || Boolean(lit?.has(n) && lit.size < 60);
      const p = this.spot(s, !s.figure);
      if (p.x < -80 || p.x > w + 80 || p.y < -60 || p.y > h + 60) continue;
      if (s.figure) {
        const figure = rest * this.lens(s).large;
        blocks.push({ id: n.id, box: [p.x - figure * 0.4, p.y - figure * 0.42, p.x + figure * 0.4, p.y + figure * 0.42], weight: 1.5 });
        const low = Math.sin(Math.atan2(s.y, s.x) + this.cam.turn) > 0.45; // names keep away from the rim
        names.push({ id: n.id, text: label(n), size: (main ? 19 : near ? 15 : n.group === "project" ? 13 : 12.4) * letter, weight: main ? 700 : 400, slant: n.group === "job", ...p, rx: figure * 0.46, ry: figure * 0.47, rank: main ? 2000 : (near ? 700 : 0) + 300 + n.near.length, sides: n === at ? (low ? ["under", "right", "left"] : ["over", "right", "left"]) : low ? ["over", "under", "right", "left"] : ["under", "over", "right", "left"], limit: main ? Infinity : near ? 1.8 : 0.8, ink: main ? c.accent : c.ink });
        continue;
      }
      const r = this.size(s) * mag;
      if (n.group !== "source" || near) blocks.push({ id: n.id, box: [p.x - r, p.y - r, p.x + r, p.y + r], weight: 0.35 });
      if (!near && zoom < s.close * (hot ? 1.6 : 1)) continue;
      const person = n.group === "person";
      const area = n.type === "Skill area";
      names.push({ id: n.id, text: label(n), size: (main ? 18 : person ? 18 : area ? 14 : n.group === "skill" ? 13.5 : 12.5) * letter, weight: main ? 700 : 400, slant: !person, ...p, rx: r + 3, ry: r + 1, rank: main ? 2000 : person ? 900 : (near ? 500 : 0) + (area ? 60 : 0) + (n.group === "skill" ? 40 : 0) + n.near.length * 2, sides: ["under", "right", "left", "over"], limit: main || person ? Infinity : near ? 1.3 : 0.5, ink: main ? c.accent : area ? c.soft : c.ink });
    }
    return this.names.write(w, h, names, blocks, { ink: c.ink, paper: c.disc }, jump);
  }

  // ---- the camera -------------------------------------------------------------------------------------------------
  private room() {
    const [w, h] = [this.box.clientWidth || 1, this.box.clientHeight || 1];
    return { w, h, ...{ free: this.free.size(w, h) } };
  }
  private resize() {
    const { w, h } = this.room();
    if (!this.box.clientWidth) return;
    this.renderer.setSize(w, h, false);
    this.measure();
    this.aim();
  }
  /** At rest the whole disc fits. On a phone it would be tiny, so there it is larger than the window and can be turned. */
  private measure() {
    const { w, free } = this.room();
    const whole = this.picked || this.lit ? this.radius : 0;
    if (!whole) this.radius = Math.max(140, w < 700 ? Math.min(free.h * 0.47, free.w * 0.78) : Math.min(free.w - 36, free.h - 18) / 2 / 1.012);
  }

  /** Turn so that this angle comes to the top, the short way round. */
  private turnTo(t: number) {
    const d = -Math.PI / 2 - t - this.goal.turn;
    this.goal.turn += d - Math.round(d / TAU) * TAU;
  }
  private aim() {
    const { picked: at, lit } = this;
    const stars = lit ? [...lit].map((n) => this.at.get(n)) : at ? [at, ...at.near.map((x) => x.n).filter((n) => n.group !== "person")].map((n) => this.at.get(n)) : [];
    let seen = stars.filter((s): s is Star => Boolean(s));
    this.away = seen.length > 0;
    if (!seen.length || at?.group === "person") {
      Object.assign(this.goal, { x: 0, y: 0, k: at && this.radius > 0 ? Math.min(1, this.fit()) : 1 });
      return this.wake(3);
    }
    const own = at && this.at.get(at);
    // A skill area is shown with its cluster. Lines lead on to what is used elsewhere.
    if (own && at.type === "Skill area") seen = seen.filter((s) => Math.hypot(s.x - own.x, s.y - own.y) < 0.13);
    const middle = own?.figure ? [own] : seen.filter((s) => s.figure);
    const focus = middle.length ? middle : seen;
    const [mx, my] = [focus.reduce((sum, s) => sum + s.x, 0), focus.reduce((sum, s) => sum + s.y, 0)];
    if (Math.hypot(mx, my) / focus.length > 0.2) this.turnTo(Math.atan2(my, mx));
    const [c, n] = [Math.cos(this.goal.turn), Math.sin(this.goal.turn)];
    let [l, r, t, b] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const s of seen) {
      const to = this.lens(s, 1);
      const [x, y, pad] = [to.x * c - to.y * n, to.x * n + to.y * c, s.figure ? this.chart.figure * 0.62 * to.large : 0.03];
      [l, r, t, b] = [Math.min(l, x - pad), Math.max(r, x + pad), Math.min(t, y - pad), Math.max(b, y + pad)];
    }
    // Figures are shown up to the rim, where the name of their theme is.
    if (own?.figure || (lit && middle.length)) t = Math.min(t, -1.02);
    const { free } = this.room();
    const edge = free.w < 500 ? 24 : 44;
    this.goal.k = Math.max(0.55, Math.min(3.4, (free.w - edge * 1.5) / (r - l) / this.radius, (free.h - edge) / (b - t) / this.radius));
    this.goal.x = (-(l + r) / 2) * this.radius * this.goal.k;
    this.goal.y = (-(t + b) / 2) * this.radius * this.goal.k;
    this.wake(3);
  }
  /** How large the chart may be to fit whole into the free part. */
  private fit() {
    const { free } = this.room();
    return Math.min(free.w - 30, free.h - 16) / 2 / this.radius;
  }

  home(ms = 900) {
    this.away = false;
    this.measure();
    Object.assign(this.goal, { x: 0, y: 0, k: 1 });
    if (!ms || calm()) Object.assign(this.cam, this.goal);
    this.wake(3);
  }
  cover(inset: Insets) {
    this.free.goal = this.names.covered = { ...inset };
    if (this.picked || this.lit) this.aim();
    else {
      this.measure();
      if (!this.away) this.home();
    }
    this.wake(3);
  }
  pick(id: string) {
    const next = this.all.get(id);
    const back = !next && (this.picked || this.lit);
    this.picked = next;
    this.lit = this.hot = undefined;
    this.grow = next && !calm() ? 0 : 1;
    this.focus = calm() ? 1 : 0;
    this.spin = 0;
    this.paint();
    if (next) this.aim();
    else if (back) this.home();
  }
  light(ids: string[] | undefined) {
    const back = !ids?.length && Boolean(this.lit || this.picked);
    const found = (ids ?? []).map((id) => this.all.get(id)).filter((n): n is Thing => Boolean(n));
    this.picked = this.hot = undefined;
    this.lit = found.length ? new Set(found) : undefined;
    this.grow = this.lit && !calm() ? 0 : 1;
    this.paint();
    if (this.lit) this.aim();
    else if (back) this.home();
  }
  show(hidden: Set<Group>) {
    this.hidden = new Set(hidden);
    this.hot = undefined;
    this.paint();
  }

  // ---- pointer ----------------------------------------------------------------------------------------------------
  /** The star next to this point, or the figure under it. */
  private under(x: number, y: number, more: number): Thing | undefined {
    let best: Star | undefined;
    let least = more;
    const figures: Star[] = [];
    for (const s of this.chart.stars) {
      if (this.looks.get(s)!.want < 0.05) continue;
      const p = this.spot(s);
      const d = Math.hypot(p.x - x, p.y - y) - this.size(s) * this.ink.uMag.value * 0.8;
      if (d < least) [least, best] = [d, s];
      if (s.figure) figures.push(s);
    }
    if (best) return best.n;
    return figures.find((s) => {
      const half = this.ink.uCam.value.w * 0.5 * this.lens(s).large;
      const p = this.spot(s, false);
      return Math.abs(p.x - x) < half && Math.abs(p.y - y) < half;
    })?.n;
  }
  private zoom(x: number, y: number, by: number) {
    const k = Math.max(0.7, Math.min(14, this.goal.k * by));
    const [cx, cy] = [this.box.clientWidth / 2 + this.free.x, this.box.clientHeight / 2 + this.free.y];
    const share = k / this.goal.k;
    this.goal.x = x - cx - (x - cx - this.goal.x) * share;
    this.goal.y = y - cy - (y - cy - this.goal.y) * share;
    this.goal.k = k;
    this.keep();
  }
  /** The middle of the free part always shows some of the chart. */
  private keep() {
    const reach = this.radius * this.goal.k;
    const far = Math.hypot(this.goal.x, this.goal.y);
    if (far > reach) [this.goal.x, this.goal.y] = [(this.goal.x / far) * reach, (this.goal.y / far) * reach];
    this.away = true;
    this.wake(3);
  }

  private listen() {
    const { signal } = this.stop;
    const canvas = this.renderer.domElement;
    const place = (e: PointerEvent | WheelEvent): [number, number] => {
      const b = canvas.getBoundingClientRect();
      return [e.clientX - b.left, e.clientY - b.top];
    };
    const fingers = new Map<number, [number, number]>();
    let moved = 0;
    const point = (n: Thing | undefined) => {
      canvas.style.cursor = n ? "pointer" : "grab";
      if (n === this.hot) return;
      this.hot = n;
      this.paint();
    };
    canvas.addEventListener("pointerdown", (e) => {
      fingers.set(e.pointerId, place(e));
      canvas.setPointerCapture(e.pointerId);
      moved = fingers.size > 1 ? 99 : 0;
      this.spin = 0;
      canvas.style.cursor = "grabbing";
    }, { signal });
    canvas.addEventListener("pointermove", (e) => {
      const [x, y] = place(e);
      const was = fingers.get(e.pointerId);
      if (!was) {
        if (e.pointerType !== "touch") point(this.under(x, y, 9));
        return;
      }
      moved += Math.hypot(x - was[0], y - was[1]);
      if (moved < 5) return;
      fingers.set(e.pointerId, [x, y]);
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
      const { x: cx, y: cy, z: size } = this.ink.uCam.value;
      if (other) {
        this.zoom((x + other[0]) / 2, (y + other[1]) / 2, Math.hypot(x - other[0], y - other[1]) / Math.max(1, Math.hypot(was[0] - other[0], was[1] - other[1])));
        this.goal.x += (x - was[0]) / 2;
        this.goal.y += (y - was[1]) / 2;
      } else if (this.goal.k < 1.3 || Math.hypot(x - cx, y - cy) > size * RIM) {
        // As a whole the chart turns like the real thing. Closer, it is moved, and only the rim still turns it.
        const d = Math.atan2(y - cy, x - cx) - Math.atan2(was[1] - cy, was[0] - cx);
        this.spin = (d - Math.round(d / TAU) * TAU) * Math.min(1, Math.hypot(x - cx, y - cy) / (size * 0.25));
        this.goal.turn += this.spin;
      } else {
        this.goal.x += x - was[0];
        this.goal.y += y - was[1];
        this.keep();
      }
      // What a finger moves follows it at once.
      Object.assign(this.cam, { x: this.goal.x, y: this.goal.y, turn: this.goal.turn });
      this.wake(3);
    }, { signal });
    const lift = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      canvas.style.cursor = "grab";
      if (moved >= 5 || e.type === "pointercancel") return void this.wake(3);
      this.onPick(this.under(...place(e), e.pointerType === "touch" ? 18 : 9)?.id ?? "");
    };
    canvas.addEventListener("pointerup", lift, { signal });
    canvas.addEventListener("pointercancel", lift, { signal });
    canvas.addEventListener("pointerleave", () => !fingers.size && point(undefined), { signal });
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.zoom(...place(e), Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)));
    }, { signal, passive: false });
    onTheme(signal, () => this.theme());
  }

  close() {
    this.stop.abort();
    cancelAnimationFrame(this.frame);
    this.see.disconnect();
    for (const layer of this.layers) layer.close();
    for (const s of Object.values(this.sheets)) s.texture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.names.sheet.remove();
    this.box.style.background = "";
  }
}

/** Long names lose what comes after the first comma. The details panel has the full name. */
function label(n: Thing): string {
  const text = n.group === "job" ? (n.name.split(",")[0] ?? n.name) : n.name;
  return text.length > 40 ? `${text.slice(0, 38).trimEnd()}…` : text;
}

/** A canvas that the graphics chip reads. Drawings and letters need one channel only. */
function sheet(w: number, h: number, single: boolean) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w, h];
  const pen = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  if (single) {
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, w, h);
    texture.format = THREE.RedFormat;
  }
  Object.assign(texture, { anisotropy: 4, colorSpace: THREE.NoColorSpace });
  return { canvas, pen, texture };
}
