/** The 3D scene: draws the graph, moves the camera and lights up what is selected. */
import ForceGraph3D, { type ForceGraph3DInstance } from "3d-force-graph";
import * as THREE from "three";
import type { GraphData, GraphLink, GraphNode, Group } from "./graph-types";

type Placed = GraphNode & { fx: number; fy: number; fz: number };
type Drawn = Omit<GraphLink, "source" | "target"> & { source: string | Placed; target: string | Placed };
type Ball = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
interface Label { n: Placed; text: string; size: number; width: number; rank: number; alpha: number }
/** Room taken on each side by the page's panels, in pixels. */
export interface Insets { left: number; right: number; top: number; bottom: number }

const idOf = (end: string | Placed) => (typeof end === "string" ? end : end.id);
const LABELLED = new Set(["Person", "Project", "Job", "Achievement", "Skill area", "Education"]);

function radius(n: GraphNode): number {
  if (n.group === "person") return 11;
  if (n.group === "project") return 4.4 + Math.min(4, Math.sqrt(n.degree) * 0.7);
  if (n.type === "Skill area") return 4.6;
  return { job: 4.6, award: 4, source: 2.6, topic: 2.5, skill: 2.1 }[n.group as "job"] + Math.min(3, Math.sqrt(n.degree) * 0.42);
}

/** Shape tells groups apart as well as colour does: awards are gems and sources are blocks. */
function shape(n: GraphNode): THREE.BufferGeometry {
  const r = radius(n);
  if (n.group === "award") return new THREE.OctahedronGeometry(r * 1.25);
  if (n.group === "source") return new THREE.BoxGeometry(r * 1.6, r * 1.6, r * 1.6);
  return new THREE.SphereGeometry(r, 24, 18);
}

const font = (size: number) => `600 ${size}px "Geist Variable", sans-serif`;

export class Scene {
  private view: ForceGraph3DInstance<Placed, Drawn>;
  private balls = new Map<string, Ball>();
  /** One material for each state of a link. Later ones are drawn over earlier ones. */
  private wires = { gone: this.line(false), off: this.line(), calm: this.line(), on: this.line() };
  /** Names are written on a flat sheet over the scene, so they stay sharp at any distance. */
  private sheet = document.createElement("canvas");
  private pen = this.sheet.getContext("2d")!;
  private labels: Label[] = [];
  private faces = new Map<string, Label>();
  private inks = { ink: "", paper: "" };
  private inset: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private shift = { x: 0, y: 0 };
  private last = "";
  private frame = 0;
  private near = new Map<string, Set<string>>();
  private byId: Map<string, Placed>;
  private lit: Set<string> | undefined;
  private picked = "";
  private hovered = "";
  private hidden = new Set<Group>();
  private turning = 0;
  private stop = new AbortController();
  private box: HTMLElement;

  constructor(box: HTMLElement, data: GraphData, onPick: (id: string) => void) {
    this.box = box;
    const nodes: Placed[] = data.nodes.map((n) => ({ ...n, fx: n.x, fy: n.y, fz: n.z }));
    this.byId = new Map(nodes.map((n) => [n.id, n]));
    for (const { source, target } of data.links) {
      for (const [a, b] of [[source, target], [target, source]] as const) this.near.set(a, (this.near.get(a) ?? new Set()).add(b));
    }
    this.view = new ForceGraph3D(box, { controlType: "orbit", rendererConfig: { antialias: true, alpha: true } }) as unknown as ForceGraph3DInstance<Placed, Drawn>;
    this.view
      .backgroundColor("rgba(0,0,0,0)")
      .showNavInfo(false)
      .cooldownTicks(0)
      .enableNodeDrag(false)
      .nodeLabel(() => "")
      .nodeThreeObject((n) => this.draw(n))
      .linkMaterial((l) => this.wires[this.wire(l)])
      .linkHoverPrecision(0) // links do nothing when clicked, so they must not catch clicks
      .onNodeClick((n) => onPick(n.id))
      .onBackgroundClick(() => onPick(""))
      .onNodeHover((n) => {
        this.hovered = n?.id ?? "";
        box.style.cursor = n ? "pointer" : "grab";
        this.paint();
      })
      .graphData({ nodes, links: data.links.map((l) => ({ ...l })) });
    this.view.renderer().setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.view.lights([new THREE.HemisphereLight(0xffffff, 0x9aa0b4, 2.4), this.sun()]);
    const { signal } = this.stop;
    this.sheet.className = "names";
    this.sheet.setAttribute("aria-hidden", "true");
    box.append(this.sheet);
    const fit = new ResizeObserver(() => this.view.width(box.clientWidth).height(box.clientHeight));
    fit.observe(box);
    signal.addEventListener("abort", () => fit.disconnect());
    for (const event of ["pointerdown", "wheel", "keydown"]) box.addEventListener(event, () => this.rest(), { signal, passive: true });
    const theme = new MutationObserver(() => this.redraw());
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    signal.addEventListener("abort", () => theme.disconnect());
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.redraw(), { signal });
    this.paint();
    this.home(0);
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.name();
    };
    loop();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) this.turn();
  }

  private sun() {
    const light = new THREE.DirectionalLight(0xffffff, 1.5);
    light.position.set(180, 320, 260);
    return light;
  }

  private colour(name: string) {
    return getComputedStyle(this.box).getPropertyValue(name).trim() || "#888888";
  }

  private draw(n: Placed): THREE.Object3D {
    const material = new THREE.MeshStandardMaterial({ color: this.colour(`--g-${n.group}`), roughness: 0.42, metalness: 0.02 });
    const ball: Ball = new THREE.Mesh(shape(n), material);
    ball.renderOrder = 11; // after the links, which have 10, so that no link crosses a ball
    this.balls.set(n.id, ball);
    return ball;
  }

  /** Write the names that fit, the most important first, and leave out any that would cover another. */
  private name() {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    const camera = this.view.camera() as THREE.PerspectiveCamera;
    // Slide the scene into the part of the window that no panel covers.
    const goal = { x: (this.inset.left - this.inset.right) / 2, y: (this.inset.top - this.inset.bottom) / 2 };
    const moves = this.calm(1) > 0;
    const ease = moves ? 0.14 : 1;
    this.shift.x += Math.abs(goal.x - this.shift.x) < 0.5 ? goal.x - this.shift.x : (goal.x - this.shift.x) * ease;
    this.shift.y += Math.abs(goal.y - this.shift.y) < 0.5 ? goal.y - this.shift.y : (goal.y - this.shift.y) * ease;
    const now = [w, h, this.shift.x, this.shift.y, ...camera.matrixWorldInverse.elements].map((x) => x.toFixed(2)).join();
    const fading = this.labels.some((l) => l.alpha > 0 && l.alpha < 1);
    if (now === this.last && !fading) return;
    this.last = now;
    camera.setViewOffset(w, h, -this.shift.x, -this.shift.y, w, h);
    const sharp = Math.min(devicePixelRatio, 2);
    if (this.sheet.width !== Math.round(w * sharp) || this.sheet.height !== Math.round(h * sharp)) {
      this.sheet.width = Math.round(w * sharp);
      this.sheet.height = Math.round(h * sharp);
    }
    const pen = this.pen;
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.textAlign = "center";
    pen.lineJoin = "round";
    pen.lineWidth = 4;
    pen.strokeStyle = this.inks.paper;
    pen.fillStyle = this.inks.ink;
    const zoom = h / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const taken: [number, number, number, number][] = [];
    const most = w < 700 ? 16 : 60;
    const spot = new THREE.Vector3();
    // A name that is already there goes before a newcomer of similar rank, so names don't flicker as the graph turns.
    for (const label of [...this.labels].sort((a, b) => b.rank + (b.alpha ? 8 : 0) - a.rank - (a.alpha ? 8 : 0))) {
      const { n, size, width } = label;
      spot.set(n.x, n.y, n.z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -spot.z;
      spot.applyMatrix4(camera.projectionMatrix);
      const [x, y] = [((spot.x + 1) / 2) * w, ((1 - spot.y) / 2) * h - (radius(n) * 1.2 * zoom) / depth - 6];
      const area: (typeof taken)[number] = [x - width / 2 - 5, y - size - 1, x + width / 2 + 5, y + 5];
      const fits = depth > 5 && !this.gone(n) && taken.length < most && area[2] > 0 && area[0] < w && area[3] > 0 && area[1] < h
        && !taken.some((t) => area[0] < t[2] && area[2] > t[0] && area[1] < t[3] && area[3] > t[1]);
      if (fits) taken.push(area);
      label.alpha = Math.max(0, Math.min(1, label.alpha + (fits ? 0.12 : -0.2) * (moves ? 1 : 10)));
      if (!label.alpha) continue;
      pen.globalAlpha = label.alpha;
      pen.font = font(size);
      pen.strokeText(label.text, x, y);
      pen.fillText(label.text, x, y);
    }
    pen.globalAlpha = 1;
  }

  private line(visible = true) {
    return new THREE.LineBasicMaterial({ depthWrite: false, visible });
  }

  /** A filter hides a node, unless the visitor opened that node. */
  private gone(n: Placed): boolean {
    return this.hidden.has(n.group) && n.id !== this.picked;
  }

  private wire(l: Drawn): "gone" | "off" | "calm" | "on" {
    const [a, b] = [idOf(l.source), idOf(l.target)];
    if (this.gone(this.byId.get(a)!) || this.gone(this.byId.get(b)!)) return "gone";
    const focus = this.hovered || this.picked;
    if ((focus && (a === focus || b === focus)) || (this.lit?.has(a) && this.lit.has(b))) return "on";
    return this.lit || this.picked ? "off" : "calm";
  }

  /** Bring forward what is selected, hovered or part of a theme, and let the rest fade. */
  private paint() {
    const focus = this.hovered || this.picked;
    const around = focus ? this.near.get(focus) : undefined;
    const few = (around?.size ?? 0) <= 60;
    const labels: Label[] = [];
    this.wires.off.color.set(this.colour("--g-wire-off"));
    this.wires.calm.color.set(this.colour("--g-wire"));
    this.wires.on.color.set(this.colour("--g-wire-on"));
    this.inks = { ink: this.colour("--ink"), paper: this.colour("--paper") };
    for (const [id, ball] of this.balls) {
      const n = this.byId.get(id)!;
      // The camera and the pointer only see layer 0.
      ball.layers.set(this.gone(n) ? 1 : 0);
      const strong = this.lit ? this.lit.has(id) : !this.picked || id === this.picked || Boolean(this.near.get(this.picked)?.has(id));
      const close = id === focus || Boolean(around?.has(id));
      const faint = !strong && !close;
      if (ball.material.transparent !== faint) {
        // A solid ball hides the lines behind it. A faint one must not.
        ball.material.transparent = faint;
        ball.material.depthWrite = !faint;
        ball.material.opacity = faint ? 0.13 : 1;
        ball.material.needsUpdate = true;
      }
      ball.scale.setScalar(id === focus ? 1.25 : 1);
      if (faint || !(LABELLED.has(n.type) || id === focus || (close && few) || this.lit)) continue;
      const rank = (id === focus ? 1000 : 0) + (close ? 200 : 0) + (n.group === "person" ? 300 : n.group === "project" ? 100 : LABELLED.has(n.type) ? 50 : 0) + n.degree;
      const size = id === focus || n.group === "person" ? 15 : n.group === "project" ? 13 : 12;
      labels.push(this.label(n, size, rank));
    }
    this.labels = labels;
    this.last = "";
    this.view.linkMaterial((l) => this.wires[this.wire(l)]);
  }

  private label(n: Placed, size: number, rank: number): Label {
    const old = this.faces.get(n.id);
    if (old?.size === size) {
      old.rank = rank;
      return old;
    }
    const text = n.name.length > 34 ? `${n.name.slice(0, 32).trimEnd()}…` : n.name;
    this.pen.font = font(size);
    const made: Label = { n, text, size, rank, width: this.pen.measureText(text).width, alpha: old?.alpha ?? 0 };
    this.faces.set(n.id, made);
    return made;
  }

  /** Colours come from the page's theme, so everything is painted again when it changes. */
  private redraw() {
    for (const [id, ball] of this.balls) ball.material.color.set(this.colour(`--g-${this.byId.get(id)!.group}`));
    this.paint();
  }

  private turn() {
    const controls = this.view.controls() as { autoRotate?: boolean; autoRotateSpeed?: number };
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.45;
    this.turning = 1;
  }

  private rest() {
    if (!this.turning) return;
    (this.view.controls() as { autoRotate?: boolean }).autoRotate = false;
    this.turning = 0;
  }

  /** Tell the scene which part of the window is covered. */
  cover(inset: Insets) {
    this.inset = inset;
    this.last = "";
  }

  /** How far away the camera must be for a ball of this size to fill the uncovered part. */
  private reach(size: number): number {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    const free = Math.max(160, Math.min(w - this.inset.left - this.inset.right, h - this.inset.top - this.inset.bottom));
    return (size / Math.tan(((this.view.camera() as THREE.PerspectiveCamera).fov * Math.PI) / 360)) * (h / free);
  }

  /** Look at a point from the outside, with this much around it in view. */
  private look(at: { x: number; y: number; z: number }, size: number, ms: number) {
    const out = Math.hypot(at.x, at.y, at.z);
    const from = out < 30 ? { x: 0.16, y: 0.19, z: 0.97 } : { x: at.x / out, y: at.y / out, z: at.z / out };
    const away = this.reach(size);
    this.view.cameraPosition({ x: at.x + from.x * away, y: at.y + from.y * away, z: at.z + from.z * away }, at, this.calm(ms));
  }

  /** The size of a ball around a point that holds this share of the nodes. */
  private span(at: { x: number; y: number; z: number }, nodes: Placed[], share: number): number {
    const far = nodes.map((n) => Math.hypot(n.x - at.x, n.y - at.y, n.z - at.z)).sort((a, b) => a - b);
    return far[Math.min(far.length - 1, Math.floor(far.length * share))] ?? 0;
  }

  /** The whole graph in view. */
  home(ms = 900) {
    const middle = { x: 0, y: 0, z: 0 };
    this.look(middle, this.span(middle, [...this.byId.values()], 0.96), ms);
  }

  private calm(ms: number) {
    return matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
  }

  /** Move to a node and light up its links. An empty id clears the selection. */
  pick(id: string) {
    this.rest();
    this.picked = this.byId.has(id) ? id : "";
    this.lit = undefined;
    this.paint();
    const n = this.byId.get(this.picked);
    if (!n) return;
    const around = [...(this.near.get(n.id) ?? [])].map((i) => this.byId.get(i)!);
    this.look(n, Math.min(n.group === "person" ? 230 : 130, Math.max(60, this.span(n, around, 0.75))), 1100);
  }

  /** Light up a set of nodes, such as a theme or the ones behind an answer. */
  light(ids: string[] | undefined) {
    this.rest();
    this.picked = "";
    this.lit = ids?.length ? new Set(ids.filter((i) => this.byId.has(i))) : undefined;
    this.paint();
    const nodes = [...(this.lit ?? [])].map((i) => this.byId.get(i)!);
    if (!nodes.length) return this.home();
    const mean = (axis: "x" | "y" | "z") => nodes.reduce((sum, n) => sum + n[axis], 0) / nodes.length;
    const middle = { x: mean("x"), y: mean("y"), z: mean("z") };
    this.look(middle, Math.max(60, this.span(middle, nodes, 0.9)), 1000);
  }

  /** Hide groups. The library's own filter deletes what it hides and brings it back without a position, so it isn't used. */
  show(hidden: Set<Group>) {
    this.hidden = hidden;
    this.hovered = "";
    this.paint();
  }

  close() {
    this.stop.abort();
    cancelAnimationFrame(this.frame);
    this.view._destructor();
  }
}
