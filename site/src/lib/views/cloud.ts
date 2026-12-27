/** The glass cloud: the whole graph in 3D. Choosing a node gathers everything linked to it in rings around it. */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { BALL_FRAGMENT, BALL_VERTEX, WIRE_FRAGMENT, WIRE_VERTEX } from "./cloud-shaders";
import type { GraphData, GraphNode, Group } from "../graph-types";
import type { Insets, View } from "./view";

interface Item {
  node: GraphNode;
  near: Set<Item>;
  size: number;
  home: THREE.Vector3;
  /** Where it is, and where it is going. */
  at: THREE.Vector3;
  to: THREE.Vector3;
  shown: number;
  lit: number;
  grown: number;
  /** On the screen, in pixels. */
  x: number;
  y: number;
  r: number;
  depth: number;
  rows: string[];
  widths: Map<string, number>;
  name: { alpha: number; dx: number; dy: number; side: Side };
}
interface Speck { home: THREE.Vector3; at: THREE.Vector3; phase: number; size: number; shown: number; depth: number }
interface Wire { a: Item; b: Item; alpha: number; flow: number }
type Side = "under" | "over" | "left" | "right";
type Box = [left: number, top: number, right: number, bottom: number];

const LOOK: Record<Group, number> = { project: 0, job: 0, person: 0, skill: 1, topic: 2, award: 3, source: 4 };
const RANK: Record<Group, number> = { person: 900, project: 500, job: 330, award: 160, skill: 60, topic: 50, source: 20 };
const ORDER: Group[] = ["project", "job", "award", "person", "topic", "source", "skill"];
const SPECKS = 96;
const BEND = 18; // steps in the curve of a link
const FACE = '"Geist Variable", sans-serif';
const TAN = Math.tan((34 * Math.PI) / 360);

function sizeOf(n: GraphNode): number {
  if (n.type === "Skill area") return 8;
  return { person: 20, project: 16.5, job: 13, award: 7.5, topic: 5.6, source: 4, skill: 3 + Math.min(6, Math.sqrt(n.degree)) }[n.group];
}

/** A long name in two rows of about the same length. */
export function rowsOf(name: string, most = 24): string[] {
  const text = name.length > 46 ? `${name.slice(0, 44).trimEnd()}…` : name;
  const words = text.split(" ");
  if (text.length <= most || words.length < 2) return [text];
  let best = 1;
  const uneven = (cut: number) => Math.abs(words.slice(0, cut).join(" ").length - text.length / 2);
  for (let cut = 2; cut < words.length; cut++) if (uneven(cut) < uneven(best)) best = cut;
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

const meets = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export class Cloud implements View {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 1, 10, 6000);
  private controls: OrbitControls;
  private sheet = document.createElement("canvas");
  private pen = this.sheet.getContext("2d")!;
  private items: Item[];
  private byId: Map<string, Item>;
  private wires: Wire[];
  private specks: Speck[];
  private uniforms = { uTime: { value: 0 }, uDark: { value: 0 }, uNear: { value: 500 }, uFar: { value: 1500 }, uPaper: { value: new THREE.Color() }, uPx: { value: 1 } };
  private ballData: { place: Float32Array; tone: Float32Array; kind: Float32Array };
  private wireData: { a: Float32Array; b: Float32Array; from: Float32Array; to: Float32Array; state: Float32Array };
  private geometries: THREE.InstancedBufferGeometry[] = [];
  private colours = new Map<Group, THREE.Color>();
  private inks = { ink: "", paper: "" };
  private inset: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private shift = { x: 0, y: 0 };
  private goal = { target: new THREE.Vector3(), distance: 1200, on: true };
  private picked: Item | undefined;
  private hovered: Item | undefined;
  private set: Set<Item> | undefined;
  private hidden = new Set<Group>();
  private down: { x: number; y: number } | undefined;
  /** Frames that still have to be drawn at full speed. */
  private busy = 60;
  private drawn = 0;
  private frame = 0;
  private stop = new AbortController();
  private calm = matchMedia("(prefers-reduced-motion: reduce)");
  private reach = { up: 1, wide: 1 };
  /** The cloud is drawn out to the shape of the free part of the window. */
  private stretch = 1;
  private spare = new THREE.Vector3();

  constructor(private box: HTMLElement, data: GraphData, private onPick: (id: string) => void) {
    this.items = this.place(data);
    this.byId = new Map(this.items.map((i) => [i.node.id, i]));
    this.wires = data.links.flatMap((l) => {
      const [a, b] = [this.byId.get(l.source), this.byId.get(l.target)];
      if (!a || !b) return [];
      a.near.add(b);
      b.near.add(a);
      return [{ a, b, alpha: 0, flow: 0 }];
    });
    this.specks = this.dust();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setClearColor(0, 0);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.sheet.className = "names";
    this.sheet.setAttribute("aria-hidden", "true");
    box.append(this.renderer.domElement, this.sheet);
    this.ballData = this.balls();
    this.wireData = this.ribbons();
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.07, enablePan: false, minDistance: 110, maxDistance: 2600, rotateSpeed: 0.7, autoRotate: !this.calm.matches, autoRotateSpeed: 0.35 });
    this.controls.addEventListener("change", () => this.wake(2));
    this.camera.position.copy(this.bestSide());
    this.listen();
    this.paint();
    this.resize();
    this.arrange();
    this.camera.position.setLength(this.goal.distance * (this.calm.matches ? 1 : 1.22));
    this.frame = requestAnimationFrame(this.loop);
  }

  // ---- making the scene ----

  private place(data: GraphData): Item[] {
    const far = data.nodes.map((n) => Math.hypot(n.x, n.y, n.z)).sort((a, b) => a - b);
    const usual = far[Math.floor(far.length * 0.9)] || 1;
    return data.nodes.map((node) => {
      // The finished layout, with the outermost things a little nearer, so that the space is used.
      const home = new THREE.Vector3(node.x, node.y, node.z);
      const d = home.length() || 1;
      home.multiplyScalar(node.group === "person" ? 0 : (usual * (d / usual) ** 0.8) / d);
      return {
        node, near: new Set<Item>(), size: sizeOf(node), home, at: home.clone(), to: home.clone(), shown: 0, lit: 0, grown: 1,
        x: 0, y: 0, r: 0, depth: 0, rows: rowsOf(node.name), widths: new Map(), name: { alpha: 0, dx: 0, dy: 0, side: "under" },
      };
    });
  }

  /** Specks of dust between the nodes give the space some depth. */
  private dust(): Speck[] {
    let seed = 77;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    return Array.from({ length: SPECKS }, () => ({
      home: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize().multiplyScalar(180 + random() * 480), at: new THREE.Vector3(), phase: random() * 60,
      size: 1.6 + random() * 7, shown: 0.06 + random() * 0.15, depth: 0,
    }));
  }

  private mesh(shape: THREE.InstancedBufferGeometry, vertexShader: string, fragmentShader: string, order: number) {
    const material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, uniforms: this.uniforms, side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    shape.boundingSphere = new THREE.Sphere(); // never used, but three.js would work it out from places that are still empty
    const mesh = new THREE.Mesh(shape, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    this.geometries.push(shape);
    this.scene.add(mesh);
  }

  private field(shape: THREE.InstancedBufferGeometry, name: string, count: number, width: number): Float32Array {
    const values = new Float32Array(count * width);
    shape.setAttribute(name, new THREE.InstancedBufferAttribute(values, width).setUsage(THREE.DynamicDrawUsage));
    return values;
  }

  private balls() {
    const shape = new THREE.InstancedBufferGeometry();
    const count = this.items.length + SPECKS;
    shape.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
    shape.setIndex([0, 1, 2, 0, 2, 3]);
    shape.instanceCount = count;
    const data = { place: this.field(shape, "aP", count, 4), tone: this.field(shape, "aC", count, 4), kind: this.field(shape, "aK", count, 2) };
    this.mesh(shape, BALL_VERTEX, BALL_FRAGMENT, 2);
    return data;
  }

  private ribbons() {
    const shape = new THREE.InstancedBufferGeometry();
    const count = this.wires.length;
    const points: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= BEND; i++) points.push(i / BEND, -1, i / BEND, 1);
    for (let i = 0; i < BEND * 2; i += 2) index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    shape.setAttribute("position", new THREE.Float32BufferAttribute(points, 2));
    shape.setIndex(index);
    shape.instanceCount = count;
    const data = {
      a: this.field(shape, "aA", count, 3), b: this.field(shape, "aB", count, 3), from: this.field(shape, "aCa", count, 3),
      to: this.field(shape, "aCb", count, 3), state: this.field(shape, "aS", count, 3),
    };
    this.mesh(shape, WIRE_VERTEX, WIRE_FRAGMENT, 1);
    return data;
  }

  /** The side from which the fewest big things hide one another: the first view should be the best one. */
  private bestSide(): THREE.Vector3 {
    const big = this.items.filter((i) => i.size > 9);
    const [v, right, up, best] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
    let least = Infinity;
    for (let turn = 0; turn < 48; turn++) {
      for (const tilt of [-0.12, 0.06, 0.2, 0.34]) {
        const a = (turn / 24) * Math.PI;
        v.set(Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt));
        right.set(v.z, 0, -v.x).normalize();
        up.crossVectors(v, right);
        const spots = big.map((i) => [i.home.dot(right), i.home.dot(up)] as const);
        let bad = 0;
        spots.forEach(([x, y], i) => {
          for (let j = 0; j < i; j++) {
            const other = spots[j]!;
            bad += Math.max(0, 1 - Math.max(Math.abs(x - other[0]) / 78, Math.abs(y - other[1]) / 40));
          }
          bad += Math.max(0, Math.abs(y) - 230) * 0.01;
        });
        if (bad < least) {
          least = bad;
          best.copy(v);
        }
      }
    }
    return best;
  }

  private listen() {
    const { signal } = this.stop;
    const canvas = this.renderer.domElement;
    const theme = new MutationObserver(() => this.paint());
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    const fit = new ResizeObserver(() => this.resize());
    fit.observe(this.box);
    signal.addEventListener("abort", () => { theme.disconnect(); fit.disconnect(); });
    canvas.addEventListener("pointerdown", (e) => {
      this.down = { x: e.clientX, y: e.clientY };
      this.rest();
    }, { signal });
    canvas.addEventListener("wheel", () => this.rest(), { signal, passive: true });
    addEventListener("pointerup", (e) => {
      const from = this.down;
      this.down = undefined;
      if (!from || e.target !== canvas || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
      this.hovered = undefined;
      this.onPick(this.find(e, e.pointerType === "touch" ? 18 : 8)?.node.id ?? "");
    }, { signal });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || this.down) return;
      this.point(this.find(e, 7));
    }, { signal });
    canvas.addEventListener("pointerleave", () => this.point(undefined), { signal });
  }

  private point(item: Item | undefined) {
    if (item === this.hovered) return;
    this.hovered = item;
    this.box.style.cursor = item ? "pointer" : "";
    this.wake(40);
  }

  /** The visitor takes over: stop turning and stop travelling. */
  private rest() {
    this.controls.autoRotate = false;
    this.goal.on = false;
    this.wake(30);
  }

  private find(e: PointerEvent, slack: number): Item | undefined {
    const area = this.box.getBoundingClientRect();
    const [x, y] = [e.clientX - area.left, e.clientY - area.top];
    let best: Item | undefined;
    for (const i of this.items) {
      if (i.shown > 0.3 && i.depth > 0 && Math.hypot(i.x - x, i.y - y) < Math.max(i.r, slack) && i.depth < (best?.depth ?? Infinity)) best = i;
    }
    return best;
  }

  private wake(frames: number) {
    this.busy = Math.max(this.busy, frames);
  }

  // ---- what the page asks for ----

  cover(inset: Insets) {
    this.inset = inset;
    const { w, h } = this.free();
    this.stretch = Math.min(1.16, Math.max(0.8, (w / h) ** 0.4));
    this.arrange();
  }

  home() {
    this.controls.autoRotate = !this.calm.matches && !this.picked && !this.set;
    this.aim();
  }

  pick(id: string) {
    this.picked = this.byId.get(id);
    this.set = undefined;
    if (this.picked) this.controls.autoRotate = false;
    this.arrange();
  }

  light(ids: string[] | undefined) {
    this.picked = undefined;
    const found = ids?.flatMap((id) => this.byId.get(id) ?? []);
    this.set = found?.length ? new Set(found) : undefined;
    if (this.set) this.controls.autoRotate = false;
    this.arrange();
  }

  show(hidden: Set<Group>) {
    this.hidden = hidden;
    this.hovered = undefined;
    this.arrange();
  }

  close() {
    this.stop.abort();
    cancelAnimationFrame(this.frame);
    this.controls.dispose();
    for (const shape of this.geometries) shape.dispose();
    this.scene.traverse((part) => { if (part instanceof THREE.Mesh) (part.material as THREE.Material).dispose(); });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.sheet.remove();
    this.box.style.cursor = "";
  }

  // ---- arranging ----

  /** A filter hides a node, unless the visitor opened that node. */
  private gone(i: Item): boolean {
    return this.hidden.has(i.node.group) && i !== this.picked;
  }

  private strong(i: Item): boolean {
    if (this.set) return this.set.has(i);
    return !this.picked || i === this.picked || this.picked.near.has(i);
  }

  /** The part of the window that no panel covers. */
  private free() {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    return { w: Math.max(200, w - this.inset.left - this.inset.right), h: Math.max(200, h - this.inset.top - this.inset.bottom) };
  }

  /** How far away the camera must be to see this much on each side of the middle. */
  private away(wide: number, up: number): number {
    const { w, h } = this.free();
    return Math.max(up / TAN * (this.box.clientHeight / h), wide / TAN * (this.box.clientHeight / w));
  }

  private arrange() {
    const [right, up, out] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.camera.updateMatrixWorld();
    this.camera.matrixWorld.extractBasis(right, up, out);
    const { w, h } = this.free();
    const wide = Math.sqrt(Math.min(1.7, Math.max(0.62, (w - 40) / (h - 60))));
    const middle = new THREE.Vector3();
    const put = (i: Item, x: number, y: number, z: number) => i.to.copy(middle).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(out, z);
    for (const i of this.items) i.to.copy(this.rests(i));
    if (this.picked) {
      middle.copy(this.picked.to).multiplyScalar(0.5);
      this.picked.to.copy(middle);
      this.reach = this.rings(this.picked, wide, put);
    } else if (this.set) {
      for (const i of this.set) middle.addScaledVector(i.to, 1 / this.set.size);
      this.reach = this.spread([...this.set].filter((i) => !this.gone(i)), wide, right, up, middle.clone(), put);
    } else {
      const far = (measure: (at: THREE.Vector3) => number) => {
        const all = this.items.map((i) => measure(i.to)).sort((a, b) => a - b);
        return all[Math.floor((all.length - 1) * 0.985)] ?? 0;
      };
      this.reach = { up: far((at) => Math.abs(at.y)) + 40, wide: far((at) => Math.hypot(at.x, at.z)) * 0.94 + 20 };
    }
    this.goal.target.copy(middle);
    // Everything else steps back.
    if (this.picked || this.set) for (const i of this.items) if (!this.strong(i)) i.to.addScaledVector(out, -240).addScaledVector(this.rests(i), 0.25);
    this.aim();
  }

  /** What is linked to the chosen node goes in rings around it. A ring takes as many as leave room for their names. */
  private rings(chosen: Item, wide: number, put: (i: Item, x: number, y: number, z: number) => void) {
    const around = [...chosen.near].filter((i) => !this.gone(i)).sort((a, b) => ORDER.indexOf(a.node.group) - ORDER.indexOf(b.node.group) || b.size - a.size);
    const single = around.length <= 13;
    let radius = single ? Math.max(72, 36 + around.length * 5.6) : 62;
    let room = single ? around.length : 9;
    let reach = { up: 125, wide: 150 };
    for (let from = 0, ring = 0; from < around.length; ring++) {
      const here = around.slice(from, from + room);
      here.forEach((i, k) => {
        const angle = ((k + (ring % 2) / 2) / here.length) * Math.PI * 2 - Math.PI / 2;
        put(i, Math.cos(angle) * radius * wide, (Math.sin(angle) * radius) / wide, (k % 2 ? 14 : -14) - ring * 12);
      });
      reach = { up: Math.max(reach.up, radius / wide + 26), wide: Math.max(reach.wide, radius * wide + 44) };
      from += room;
      room += 8;
      radius += 46;
    }
    return reach;
  }

  /** Spreads a set of nodes out in front of the camera: linked ones stay together, and every name has room. */
  private spread(set: Item[], wide: number, right: THREE.Vector3, up: THREE.Vector3, middle: THREE.Vector3, put: (i: Item, x: number, y: number, z: number) => void) {
    const spots = set.map((i, k) => {
      const from = i.to.clone().sub(middle);
      return { i, x: from.dot(right) + Math.cos(k * 2.4) * 8, y: from.dot(up) + Math.sin(k * 2.4) * 8 };
    });
    for (let round = 0; round < 160; round++) {
      const step = 1 - round / 170;
      spots.forEach((a, k) => {
        for (const b of spots.slice(k + 1)) {
          const [x, y] = [(b.x - a.x) / 1.35, b.y - a.y];
          const d = Math.hypot(x, y) || 1;
          const room = 30 + a.i.size + b.i.size;
          const linked = a.i.near.has(b.i);
          const push = d < room ? (room - d) * 0.32 : linked ? (room - d) * 0.05 : d < room * 2.4 ? (room * 2.4 - d) * 0.012 : 0;
          const [dx, dy] = [(x / d) * push * step, (y / d) * push * step];
          a.x -= dx * 1.35;
          a.y -= dy;
          b.x += dx * 1.35;
          b.y += dy;
        }
        a.x *= 1 - (0.035 / wide) * step;
        a.y *= 1 - 0.035 * wide * step;
      });
    }
    const span = (values: number[]) => ({ low: Math.min(...values), high: Math.max(...values) });
    const [across, along] = [span(spots.map((s) => s.x)), span(spots.map((s) => s.y))];
    spots.forEach((s, k) => put(s.i, s.x - (across.low + across.high) / 2, s.y - (along.low + along.high) / 2, k % 2 ? 10 : -10));
    return { up: Math.max(110, (along.high - along.low) / 2 + 34), wide: Math.max(140, (across.high - across.low) / 2 + 60) };
  }

  /** Where a node stays when nothing is chosen. */
  private rests(i: Item): THREE.Vector3 {
    return this.spare.set(i.home.x * this.stretch, i.home.y / this.stretch, i.home.z * this.stretch);
  }

  /** Send the camera to where all that matters now fits into the free part of the window. */
  private aim() {
    this.goal.distance = Math.min(2500, this.away(this.reach.wide, this.reach.up));
    this.goal.on = true;
    this.wake(90);
  }

  private resize() {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.uniforms.uPx.value = (TAN * 2) / h;
    this.aim();
  }

  /** Colours come from the page's theme. */
  private paint() {
    const style = getComputedStyle(this.box);
    const read = (name: string) => style.getPropertyValue(name).trim() || "#888888";
    for (const group of Object.keys(LOOK) as Group[]) this.colours.set(group, new THREE.Color(read(`--g-${group}`)));
    this.inks = { ink: read("--ink"), paper: read("--paper") };
    this.uniforms.uPaper.value.set(this.inks.paper);
    this.uniforms.uDark.value = document.documentElement.dataset["theme"] === "dark" ? 1 : 0;
    this.wake(20);
  }

  // ---- drawing ----

  private loop = (now: number) => {
    this.frame = requestAnimationFrame(this.loop);
    const turning = this.controls.autoRotate;
    if (this.calm.matches && this.busy <= 0) return;
    // With nothing moving but the light in the links, half the frames are enough.
    if (this.busy <= 0 && !turning && now - this.drawn < 40) return;
    const dt = Math.min(0.1, (now - this.drawn) / 1000 || 0.016);
    this.drawn = now;
    this.busy--;
    this.travel(dt);
    this.fill(dt);
    this.renderer.render(this.scene, this.camera);
    this.write();
  };

  private travel(dt: number) {
    const ease = this.calm.matches ? 1 : 1 - Math.exp(-dt * 5);
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    this.uniforms.uTime.value = this.calm.matches ? 0 : (this.drawn / 1000) % 1000;
    this.shift.x += ((this.inset.left - this.inset.right) / 2 - this.shift.x) * ease;
    this.shift.y += ((this.inset.top - this.inset.bottom) / 2 - this.shift.y) * ease;
    this.camera.setViewOffset(w, h, -this.shift.x, -this.shift.y, w, h);
    const { target } = this.controls;
    if (this.goal.on) {
      const away = this.camera.position.clone().sub(target);
      const now = away.length();
      target.lerp(this.goal.target, ease);
      this.camera.position.copy(target).add(away.setLength(now + (this.goal.distance - now) * ease));
      if (Math.abs(this.goal.distance - now) < 0.5 && target.distanceTo(this.goal.target) < 0.3) this.goal.on = false;
    }
    this.controls.update(dt);
    this.camera.updateMatrixWorld();
    const distance = this.camera.position.distanceTo(target);
    this.uniforms.uNear.value = distance + (this.picked ? 10 : -40);
    this.uniforms.uFar.value = distance + 460;
  }

  /** Works out where everything is on the screen and how visible, and hands it to the graphics card, far things first. */
  private fill(dt: number) {
    const [ease, quick] = this.calm.matches ? [1, 1] : [1 - Math.exp(-dt * 5), 1 - Math.exp(-dt * 9)];
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    const spot = new THREE.Vector3();
    const { picked, hovered } = this;
    const many = (picked?.near.size ?? 0) > 26;
    for (const i of this.items) {
      i.at.lerp(i.to, ease);
      const close = hovered && (i === hovered || hovered.near.has(i));
      const want = this.gone(i) ? 0 : !this.strong(i) && !close ? 0.09 : hovered && !close ? 0.36 : 1;
      i.shown += (want - i.shown) * quick;
      i.lit += ((i === hovered || i === picked ? 1 : 0) - i.lit) * quick;
      const grown = picked && i !== picked && picked.near.has(i) ? (i.node.group === "person" ? 0.75 : many ? 1.05 : 1.25) : i === picked ? Math.max(1.1, 13 / i.size) : 1;
      i.grown += (grown - i.grown) * ease;
      spot.copy(i.at).applyMatrix4(this.camera.matrixWorldInverse);
      i.depth = -spot.z;
      i.r = ((i.size * i.grown * h) / 2 / TAN) / i.depth;
      spot.applyMatrix4(this.camera.projectionMatrix);
      i.x = ((spot.x + 1) / 2) * w;
      i.y = ((1 - spot.y) / 2) * h;
    }
    const time = this.uniforms.uTime.value;
    for (const { home, at, phase } of this.specks) {
      const t = time * 0.16 + phase;
      at.set(home.x + Math.sin(t) * 16, home.y + Math.sin(t * 0.73 + 2) * 20, home.z + Math.cos(t * 0.9) * 16);
    }
    for (const s of this.specks) s.depth = -spot.copy(s.at).applyMatrix4(this.camera.matrixWorldInverse).z;
    const grey = this.colours.get("source")!;
    const { place, tone, kind } = this.ballData;
    [...this.items, ...this.specks].sort((a, b) => b.depth - a.depth).forEach((i, k) => {
      const item = "node" in i ? (i as Item) : undefined;
      const c = item ? this.colours.get(item.node.group)! : grey;
      place.set([i.at.x, i.at.y, i.at.z, item ? item.size * item.grown * (1 + item.lit * 0.12) : i.size], k * 4);
      tone.set([c.r, c.g, c.b, i.shown], k * 4);
      kind.set(item ? [LOOK[item.node.group], item.lit] : [9, 0], k * 2);
    });
    const { a, b, from, to, state } = this.wireData;
    this.wires.forEach((l, k) => {
      const chosen = picked && (l.a === picked || l.b === picked);
      const warm = hovered && (l.a === hovered || l.b === hovered);
      const inside = this.set?.has(l.a) && this.set.has(l.b);
      const gone = this.gone(l.a) || this.gone(l.b);
      const alpha = gone ? 0 : warm ? 0.95 : chosen ? (hovered ? 0.35 : 0.8) : inside ? 0.7 : picked || this.set ? 0.02 : hovered ? 0.06 : 0.24;
      const flow = gone ? 0 : warm || chosen || inside ? 1 : picked || hovered || this.set ? 0 : 0.3;
      l.alpha += (alpha - l.alpha) * quick;
      l.flow += ((this.calm.matches ? 0 : flow) - l.flow) * quick;
      const [ca, cb] = [this.colours.get(l.a.node.group)!, this.colours.get(l.b.node.group)!];
      a.set([l.a.at.x, l.a.at.y, l.a.at.z], k * 3);
      b.set([l.b.at.x, l.b.at.y, l.b.at.z], k * 3);
      from.set([ca.r, ca.g, ca.b], k * 3);
      to.set([cb.r, cb.g, cb.b], k * 3);
      state.set([l.alpha, l.flow, (k * 0.37) % 1], k * 3);
    });
    for (const shape of this.geometries) for (const f of Object.values(shape.attributes)) if (f instanceof THREE.InstancedBufferAttribute) f.needsUpdate = true;
  }

  // ---- names, written on a flat sheet over the scene so that they stay sharp ----

  /** How much a name matters now. Zero means that it isn't written. */
  private weight(i: Item): number {
    const { picked, hovered } = this;
    if (i.shown < 0.35 || i.depth <= 0) return 0;
    if (i === hovered) return 9000;
    if (i === picked) return 8000;
    const close = (picked?.near.has(i) ? 3000 : 0) + (hovered?.near.has(i) ? 2000 : 0) + (this.set?.has(i) ? 1500 : 0);
    const area = i.node.type === "Skill area";
    const known = i.node.group === "person" || i.node.group === "project" || i.node.group === "job" || area || (i.node.group === "skill" && i.node.degree >= 12);
    // Small things get their names as one comes closer.
    if (!close && !known && i.r < 8.5) return 0;
    return 1 + close + (area ? 300 : RANK[i.node.group]) + i.node.degree * 3 + i.r * 6 - i.depth * 0.12 + i.name.alpha * 50;
  }

  private write() {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    const pen = this.pen;
    const sharp = Math.min(devicePixelRatio, 2);
    if (this.sheet.width !== Math.round(w * sharp) || this.sheet.height !== Math.round(h * sharp)) {
      this.sheet.width = Math.round(w * sharp);
      this.sheet.height = Math.round(h * sharp);
    }
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.textAlign = "center";
    pen.lineJoin = "round";
    pen.lineWidth = 4;
    pen.strokeStyle = this.inks.paper;
    pen.fillStyle = this.inks.ink;
    const { left, right, top, bottom } = this.inset;
    const taken: Box[] = [[-1e4, 0, left, h], [w - right, 0, 1e4, h], [0, h - bottom, w, 1e4], [0, -1e4, w, top]];
    const balls = this.items.filter((i) => i.shown > 0.3 && i.r > 4 && i.depth > 0);
    const most = w < 700 ? 18 : 80;
    const ranked = this.items.map((i) => ({ i, weight: this.weight(i) })).sort((a, b) => b.weight - a.weight);
    let count = 0;
    for (const { i, weight } of ranked) {
      const big = i === this.hovered || i === this.picked || i.node.group === "person";
      const px = big ? 16 : i.node.group === "project" ? 14 : 12.5;
      pen.font = `${i.node.group === "skill" || i.node.group === "topic" || i.node.group === "source" ? 500 : 640} ${px}px ${FACE}`;
      if (weight > 0 && count < most) {
        const key = pen.font;
        const width = i.widths.get(key) ?? Math.max(...i.rows.map((row) => pen.measureText(row).width));
        i.widths.set(key, width);
        const found = this.spot(i, width + 8, px * 1.12 * i.rows.length + 3, taken, balls, big ? Infinity : weight > 1400 ? 1.4 : 0.9);
        if (found) {
          count++;
          taken.push(found.box);
          const jump = i.name.alpha === 0 || this.calm.matches;
          i.name.dx = jump ? found.dx : i.name.dx + (found.dx - i.name.dx) * 0.22;
          i.name.dy = jump ? found.dy : i.name.dy + (found.dy - i.name.dy) * 0.22;
          i.name.side = found.side;
          i.name.alpha = this.calm.matches ? 1 : Math.min(1, i.name.alpha + 0.12);
        } else this.fade(i);
      } else this.fade(i);
      if (!i.name.alpha) continue;
      if (i.name.alpha < 1) this.wake(2);
      const fog = THREE.MathUtils.smoothstep(i.depth, this.uniforms.uNear.value, this.uniforms.uFar.value);
      pen.globalAlpha = i.name.alpha * (1 - fog * 0.5) * Math.min(1, i.shown * 1.4);
      const y = i.y + i.name.dy - (px * 1.12 * i.rows.length + 3) / 2 + px;
      i.rows.forEach((row, k) => {
        pen.strokeText(row, i.x + i.name.dx, y + k * px * 1.12);
        pen.fillText(row, i.x + i.name.dx, y + k * px * 1.12);
      });
    }
    pen.globalAlpha = 1;
  }

  private fade(i: Item) {
    i.name.alpha = this.calm.matches ? 0 : Math.max(0, i.name.alpha - 0.16);
  }

  /** The best place for a name beside its ball: never on another name, and covering as little as possible of other balls. */
  private spot(i: Item, width: number, height: number, taken: Box[], balls: Item[], limit: number) {
    let best: { dx: number; dy: number; side: Side; box: Box } | undefined;
    let least = limit;
    const from = this.picked && i !== this.picked ? { x: i.x - this.picked.x, y: i.y - this.picked.y } : undefined;
    // Around a chosen node a name points away from the middle.
    const sides: Side[] = !from ? ["under", "over", "right", "left"] : Math.abs(from.x) > Math.abs(from.y) * 1.5
      ? [from.x < 0 ? "left" : "right", "under", "over"] : [from.y < 0 ? "over" : "under", from.x < 0 ? "left" : "right", from.y < 0 ? "under" : "over"];
    const r = i.r * (1 + i.lit * 0.12) + 3;
    sides.forEach((side, k) => {
      const dx = side === "right" ? r + width / 2 : side === "left" ? -r - width / 2 : 0;
      const dy = side === "under" ? r + height / 2 : side === "over" ? -r - height / 2 : 0;
      const box: Box = [i.x + dx - width / 2, i.y + dy - height / 2, i.x + dx + width / 2, i.y + dy + height / 2];
      if (limit !== Infinity && taken.some((t) => meets(t, box))) return;
      let cost = k * 0.08 - (i.name.alpha > 0 && i.name.side === side ? 0.25 : 0);
      for (const other of balls) {
        if (other === i) continue;
        const [bx, by] = [Math.min(box[2], other.x + other.r) - Math.max(box[0], other.x - other.r), Math.min(box[3], other.y + other.r) - Math.max(box[1], other.y - other.r)];
        if (bx > 0 && by > 0) cost += ((bx * by) / (other.r * other.r * 4)) * other.shown * Math.min(2, other.r / 9);
      }
      if (cost < least) {
        least = cost;
        best = { dx, dy, side, box };
      }
    });
    return best;
  }
}
