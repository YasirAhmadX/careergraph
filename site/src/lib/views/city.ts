/**
 * The graph as a model of a city on an island. A building is something done, and its floors are what it was made with, so
 * "uses" needs no lines at all. Themes are districts, topics are foundations, awards are flags, data sets are tanks, videos
 * and slides are boards, code is a small house beside its project. Every skill area is a pier in the harbour, where all its
 * skills lie as containers, used or not. A model by day, a lit city by night.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { GraphData, Group } from "../graph-types";
import type { Insets, View } from "./view";
import { type Air, Kit, paintMaterial, type Part, Signs, wallMaterial } from "./city-kit";
import { CELL, type Lot, plan, type Plan, type Shape } from "./city-plan";
import { type Block, calm, dice, Free, gather, hash, isDark, type Name, Names, onTheme, type Thing } from "./common";

const FACE = '"Geist Variable", sans-serif';
/** The most used skills get the clearest colours, by day and by night. The same colour always means the same skill. */
const CLEAR = ["#e8b73a", "#4f86d9", "#5fae7a", "#e0714f", "#a779d1", "#45a9b8", "#d9719c", "#8fae3e", "#c98a4b", "#6f77d6", "#3f9b8f", "#c45f5f", "#7fa7c9", "#b0a04a", "#b06fa8", "#6fa86a", "#d08a78", "#5c93b0"];
const QUIET = ["#cfc3ad", "#bcc6cf", "#cbb9b6", "#b9c8b9", "#c5bdd0", "#b7c8c9", "#d3c8a8", "#c3c3c8"];
/** At night the same floors have ordinary lamps, warm or cool. */
const LAMPS = ["#f2cf95", "#c9d8f5", "#f6d9ab", "#dfe6f2", "#f0c78c", "#cfe0ee", "#ffe0a8", "#e6ddcf"];
const DAY: Record<string, string> = {
  card: "#ffffff", land: "#f8f7f4", isle: "#e6e2d9", sea: "#c4dbe6", tree: "#b3c9a2", trunk: "#b7b1a5", mast: "#a9a49a", blank: "#efece6", ink: "#211f1b", dark: "#33363f", crane: "#e2a33d", hull: "#d9705a",
  person: "#25262b", project: "#3d7de2", job: "#e07f2e", topic: "#a493de", award: "#dc3f7c", source: "#8d919b", soft: "#77746c", line: "#1f6fe0",
};
const NIGHT: Record<string, string> = {
  card: "#31416b", land: "#273560", isle: "#1b2648", sea: "#10305c", tree: "#28564b", trunk: "#4a5678", mast: "#5b6a90", blank: "#141d36", ink: "#0b1326", dark: "#c9d6f5", crane: "#c98d35", hull: "#a5574a",
  person: "#ffffff", project: "#4d8ef7", job: "#ff9d4a", topic: "#a98cff", award: "#ff6ba6", source: "#8794bb", soft: "#a3b0d0", line: "#7db4ff",
};
const GROUND = 1.5;
const LIFT = 1.15;
const SIZES: Record<Shape, { wide: number; floor: number }> = { tower: { wide: 11.6, floor: 2.75 }, house: { wide: 4.7, floor: 1.75 }, hall: { wide: 6.8, floor: 3.4 } };

interface Floor { n: Thing | undefined; part: Part; plate: Part; out: number; goal: number }
interface Building {
  n: Thing;
  shape: Shape | "statue";
  x: number;
  z: number;
  wide: number;
  floors: Floor[];
  parts: Part[];
  /** Flags, boards and tanks, which have names of their own. */
  extras: { n: Thing; part: Part; high: number }[];
  top: number;
  host?: Building;
  /** 1 stands, 0 has sunk into the ground. */
  up: number;
  gap: number;
  /** How long it waits before it rises for the first time. */
  wait: number;
  stands: boolean;
}
/** A chosen container is lifted this high, above the cranes. */
const HIGH = 18.5;
interface Crate { n: Thing; part: Part; x: number; y: number; z: number; lift: number; goal: number }
interface Dock { area: Thing; x: number; z: number; long: number; crates: Crate[] }

const box = () => new THREE.BoxGeometry(1, 1, 1);

export class City implements View {
  private all: Map<string, Thing>;
  private plan: Plan;
  private halfX: number;
  private halfZ: number;
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(20, 1, 20, 4000);
  private controls: OrbitControls;
  private names = new Names(FACE);
  private signs = new Signs(FACE);
  private air: Air = { uNames: { value: this.signs.texture }, uNight: { value: 0 }, uBlank: { value: new THREE.Color() }, uInk: { value: new THREE.Color() }, uCard: { value: new THREE.Color() } };
  private walls = new Kit(box(), wallMaterial(this.air, "floor"), true);
  private crates = new Kit(box(), wallMaterial(this.air, "crate"), true);
  private boards = new Kit(box(), wallMaterial(this.air, "board"), true);
  private blocks = new Kit(box(), paintMaterial(this.air));
  private roofs = new Kit(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4), paintMaterial(this.air));
  private drums = new Kit(new THREE.CylinderGeometry(0.5, 0.5, 1, 24), paintMaterial(this.air));
  private gems = new Kit(new THREE.OctahedronGeometry(0.5), paintMaterial(this.air, 0.5));
  private globes = new Kit(new THREE.SphereGeometry(0.5, 40, 28), paintMaterial(this.air, 0.8));
  private crowns = new Kit(new THREE.IcosahedronGeometry(0.5, 1), paintMaterial(this.air));
  private kits = [this.walls, this.crates, this.boards, this.blocks, this.roofs, this.drums, this.gems, this.globes, this.crowns];
  private sky = new THREE.HemisphereLight();
  private sun = new THREE.DirectionalLight();
  private flat = new Map<string, THREE.MeshLambertMaterial>();
  private prints: { mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; text: string; ratio: number }[] = [];
  private pools!: THREE.InstancedMesh;
  private buildings: Building[] = [];
  private byThing = new Map<Thing, Building>();
  private docks: Dock[] = [];
  private crateOf = new Map<Thing, Crate>();
  private me: Building | undefined;
  /** Lines from a chosen thing to where it is found, and lit streets. */
  private cords = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
  private hub: THREE.Vector3 | undefined;
  private used: Thing[];

  private free = new Free();
  private hidden = new Set<Group>();
  private picked: Thing | undefined;
  private hot: Thing | undefined;
  private lit: Set<Thing> | undefined;
  private goal = { target: new THREE.Vector3(), from: new THREE.Vector3(), on: false };
  private away = false;
  private frame = 0;
  private last = 0;
  private stir = 2;
  private born = 0;
  private shadows = true;
  private turns = 0;
  private turned = false;
  private slow = 0.016;
  private coarse = false;
  private inks = { ink: "", paper: "" };
  private stop = new AbortController();
  private see = new ResizeObserver(() => this.resize());

  constructor(private box: HTMLElement, data: GraphData, private onPick: (id: string) => void) {
    this.all = gather(data);
    this.plan = plan(this.all, data.themes);
    [this.halfX, this.halfZ] = [(this.plan.cols * CELL) / 2, (this.plan.rows * CELL) / 2];
    const use = (n: Thing) => n.near.filter((x) => !x.out && (x.type === "USES" || x.type === "COVERS")).length;
    this.used = [...this.all.values()].filter((n) => n.group === "skill" && n.type !== "Skill area" && use(n)).sort((a, b) => use(b) - use(a) || a.name.localeCompare(b.name));
    const { renderer, camera } = this;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // the sun stands still, so shadows are only drawn when buildings move
    renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab";
    renderer.domElement.setAttribute("aria-hidden", "true");
    box.append(renderer.domElement, this.names.sheet);
    this.controls = new OrbitControls(camera, renderer.domElement);
    Object.assign(this.controls, { enableDamping: !calm(), dampingFactor: 0.1, minPolarAngle: 0.3, maxPolarAngle: 1.36, minDistance: 70, zoomToCursor: true, screenSpacePanning: false });
    // On a touch screen one finger moves the map, as in any map. Two fingers zoom and turn it.
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.build();
    this.lamps();
    this.theme();
    this.listen();
    this.see.observe(box);
    this.resize();
    this.cords.visible = this.pools.visible = true;
    renderer.compile(this.scene, camera);
    this.cords.visible = false;
    this.pools.visible = isDark();
    if (calm()) this.buildings.forEach((b) => ((b.up = 1), this.settle(b)));
    this.home(0);
    // The names wait for the page's own font.
    void document.fonts.load(`650 40px ${FACE}`).then(() => {
      if (this.stop.signal.aborted) return;
      this.signs.write();
      this.names.fresh();
      this.printAll();
      this.wake();
    });
  }

  // ---- building the model -----------------------------------------------------------------------------------------
  private lambert(name: string) {
    const made = this.flat.get(name) ?? new THREE.MeshLambertMaterial();
    this.flat.set(name, made);
    return made;
  }

  /** The colour of a thing on a wall: its own for much used skills, a quiet one for the rest. */
  private hue(n: Thing): string {
    if (n.group === "topic") return n.type === "Topic" ? "topic" : "model";
    const k = this.used.indexOf(n);
    return k >= 0 && k < CLEAR.length ? `clear${k}` : `quiet${hash(n.near.find((x) => x.type === "INCLUDES")?.n.name ?? n.name) % QUIET.length}`;
  }

  private build() {
    const { plan: p } = this;
    const roll = dice(41);
    // The island, its streets and its pavements.
    const ground = (shape: THREE.BufferGeometry[], name: string, y: number) => {
      const mesh = new THREE.Mesh(mergeGeometries(shape), this.lambert(name));
      shape.forEach((g) => g.dispose());
      mesh.position.y = y;
      mesh.receiveShadow = mesh.castShadow = true;
      this.scene.add(mesh);
    };
    const longest = Math.max(1, ...p.piers.map((q) => Math.ceil(q.skills.length / 4)));
    const reach = 20 + longest * 7.4;
    ground([slab(p.cols * CELL + 36 + reach, p.rows * CELL + 36, 9, 2.4).translate(reach / 2, 0, 0)], "sea", -5);
    ground([slab(p.cols * CELL + 9, p.rows * CELL + 9, 5, 2.2)], "isle", -2.3);
    ground(p.blocks.map((b) => slab(b.w * CELL - 4.4, b.d * CELL - 4.4, 3, GROUND - 0.3).translate(...this.at(b.i + (b.w - 1) / 2, b.j + (b.d - 1) / 2))), "land", 0);
    this.scene.children.forEach((o) => (o.matrixAutoUpdate = false, o.updateMatrix()));

    for (const lot of p.lots) this.raise(lot);
    for (const b of this.buildings) {
      const host = p.lots.find((l) => l.n === b.n)?.host;
      if (host) b.host = this.byThing.get(host)!;
    }
    this.statues();
    this.harbour();

    // Trees along the back of the pavements, and many in the parks.
    for (const b of p.blocks) {
      const [x, , z] = this.at(b.i + (b.w - 1) / 2, b.j + (b.d - 1) / 2);
      const [w, d] = [b.w * CELL - 7.5, b.d * CELL - 7.5];
      const count = b.kind === "park" ? 9 : 2 * (b.w + b.d);
      for (let k = 0; k < count; k++) {
        const along = roll();
        const spot = b.kind === "park" ? [(roll() - 0.5) * w, (roll() - 0.5) * d] : roll() < w / (w + d) ? [(along - 0.5) * w, -d / 2] : [-w / 2, (along - 0.5) * d];
        const size = 1.9 + roll() * 1.7;
        const [tx, tz] = [x + spot[0]!, z + spot[1]!];
        this.fix(this.blocks.add([tx, GROUND + 0.8, tz], [0.28, 1.6, 0.28], "trunk"));
        this.fix(this.crowns.add([tx, GROUND + 1 + size * 0.55, tz], [size, size * 1.1, size], "tree"));
      }
      if (b.name || b.kind === "district") this.print(b.name || "More work", x, z + (b.d * CELL - 4.4) / 2 - 1.6, b.w * CELL - 7);
    }

    for (const kit of this.kits) this.scene.add(kit.make());
    for (const f of this.buildings.flatMap((b) => b.floors)) this.walls.setFace(f.part.i, ...(f.n ? this.signs.cell(f.n.name) : ([0, 0] as [number, number])));
    for (const c of this.crateOf.values()) this.crates.setFace(c.part.i, ...this.signs.cell(c.n.name));
    for (const part of this.boards.parts) {
      const kind = part.n?.type === "Video" ? "Video" : part.n?.type === "Slides" ? "Slides" : "Paper";
      this.boards.setFace(part.i, ...this.signs.cell(`\0${kind}`, PICTURES[kind]));
      this.boards.tone(part.i, kind === "Video" ? 1 : 0, 0);
    }
    this.signs.write();
    for (const kit of this.kits) for (const part of kit.parts) if (!this.owned.has(part)) this.fix(part);
    for (const b of this.buildings) {
      this.settle(b);
      const far = Math.hypot(b.x - p.square.x, b.z - p.square.z);
      b.wait = b.shape === "statue" ? 0 : 0.1 + (far / this.halfX) * 0.75;
    }

    // Light on the ground around each building, seen at night only.
    const glow = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: "varying vec2 vUv; varying vec3 vC; void main() { vUv = uv * 2. - 1.; vC = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }",
      fragmentShader: "varying vec2 vUv; varying vec3 vC; void main() { float d = max(0., 1. - length(vUv)); gl_FragColor = vec4(vC * d * d * .34, 1.); }",
    });
    this.pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glow, this.buildings.length);
    this.pools.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.buildings.length * 3), 3);
    this.pools.frustumCulled = false;
    this.pools.raycast = () => {};
    this.cords.frustumCulled = false;
    this.cords.raycast = () => {};
    this.scene.add(this.pools, this.cords);
  }

  /** The middle of a plot. */
  private at(i: number, j: number): [number, number, number] {
    return [(i - this.plan.cols / 2 + 0.5) * CELL, 0, (j - this.plan.rows / 2 + 0.5) * CELL];
  }
  private owned = new Set<Part>();
  /** Places a part that never moves. */
  private fix(p: Part) {
    if (p.kit.mesh) p.kit.put(p.i, ...p.at, ...p.size, p.turn);
  }

  private raise(lot: Lot) {
    const { wide, floor } = SIZES[lot.shape];
    const n = lot.n;
    const b: Building = { n, shape: lot.shape, x: lot.x, z: lot.z, wide, floors: [], parts: [], extras: [], top: 0, up: 0, gap: 0, wait: 0, stands: true };
    const own = (part: Part) => (this.owned.add(part), b.parts.push(part), part);
    let y = 0.5;
    own(this.blocks.add([0, 0.25, 0], [wide + 1.5, 0.5, wide + 1.5], "card"));
    // A building with nothing to show still needs a wall.
    const list: (Thing | undefined)[] = lot.floors.length ? lot.floors : [undefined];
    list.forEach((s, k) => {
      const base = s?.type === "Topic" ? 0.8 : 0;
      const part = this.walls.add([0, y + (floor - 0.4) / 2, 0], [wide + base, floor - 0.4, wide + base], s ? this.hue(s) : "blank", { n: s ?? n, under: k });
      const plate = this.blocks.add([0, y + floor - 0.2, 0], [wide + base + 0.7, 0.4, wide + base + 0.7], "card", { under: k });
      this.owned.add(part).add(plate);
      b.floors.push({ n: s, part, plate, out: 0, goal: 0 });
      y += floor;
    });
    const over = { n, under: list.length };
    if (lot.shape === "tower") {
      own(this.blocks.add([0, y + 0.35, 0], [wide + 0.7, 0.7, wide + 0.7], "card", over));
      own(this.blocks.add([0, y + 0.75, 0], [wide - 1.5, 0.16, wide - 1.5], n.group, over));
      own(this.blocks.add([-wide * 0.18, y + 1.5, -wide * 0.16], [wide * 0.3, 1.5, wide * 0.32], "card", over));
      y += 0.8;
    } else {
      const high = lot.shape === "hall" ? 2.6 : 2;
      own(this.roofs.add([0, y + high / 2, 0], [wide + 0.9, high, wide + 0.9], n.group, over));
      y += high;
    }
    b.top = y;
    lot.flags.forEach((a, k) => {
      const [sx, sz] = [[0.42, -0.42], [-0.42, 0.42], [-0.42, -0.42], [0.42, 0.42]][k % 4]!;
      const [fx, fz] = [sx! * wide, sz! * wide];
      own(this.blocks.add([fx, y + 3.2, fz], [0.26, 7, 0.26], "mast", over));
      b.extras.push({ n: a, part: own(this.blocks.add([fx + 2.4, y + 5.2, fz], [4.6, 2.7, 0.16], "award", { n: a, under: list.length })), high: 1.8 });
    });
    const small = lot.boards.length > 3;
    lot.boards.forEach((a, k) => {
      const [w, h, step] = small ? [3, 2, 3.1] : [4.6, 2.9, 5];
      const [bx, bz] = [9.6, -7.4 + k * step];
      own(this.blocks.add([bx, 1.2, bz], [0.24, 2.4, 0.24], "mast"));
      b.extras.push({ n: a, part: own(this.boards.add([bx, 2.2 + h / 2, bz], [w, h, 0.4], a.type === "Video" ? "dark" : "card", { n: a, turn: Math.PI / 4 })), high: h / 2 });
    });
    lot.tanks.forEach((a, k) => {
      const [tx, tz] = [9.4 - k * 4.8, 9.4];
      own(this.drums.add([tx, 1.9, tz], [3.7, 3.8, 3.7], "topic", { n: a }));
      b.extras.push({ n: a, part: own(this.drums.add([tx, 3.9, tz], [4.1, 0.4, 4.1], "card", { n: a })), high: 0.4 });
      own(this.drums.add([tx, 1.9, tz], [4, 0.3, 4], "card", { n: a }));
    });
    this.buildings.push(b);
    this.byThing.set(n, b);
  }

  /** On the square: the person as a tall pillar, awards that belong to no project as gems, and the person's own papers. */
  private statues() {
    const { x, z } = this.plan.square;
    const add = (n: Thing, dx: number, dz: number, top: number, wide: number, parts: (own: (p: Part) => void) => void) => {
      const b: Building = { n, shape: "statue", x: x + dx, z: z + dz, wide, floors: [], parts: [], extras: [], top, up: 0, gap: 0, wait: 0, stands: true };
      parts((p) => (this.owned.add(p), b.parts.push(p)));
      this.buildings.push(b);
      this.byThing.set(n, b);
      return b;
    };
    for (const n of this.all.values()) {
      if (n.group !== "person") continue;
      this.me = add(n, 0, 0, 23, 12, (own) => {
        for (let k = 0; k < 3; k++) own(this.drums.add([0, 0.35 + k * 0.7, 0], [15 - k * 3.4, 0.7, 15 - k * 3.4], "card", { n }));
        own(this.drums.add([0, 9, 0], [2.6, 14, 2.6], "card", { n }));
        own(this.globes.add([0, 18.6, 0], [6.4, 6.4, 6.4], "person", { n }));
      });
    }
    const around = [...this.plan.statues, ...this.plan.papers];
    around.forEach((n, k) => {
      const t = Math.PI * (0.25 + (k + 0.5) / around.length * 1) - Math.PI * 0.5;
      const [dx, dz] = [Math.cos(t * 1.55 + 0.4) * 14.5, Math.sin(t * 1.55 + 0.4) * 14.5];
      add(n, dx, dz, n.group === "award" ? 7.6 : 6, 4, (own) => {
        own(this.blocks.add([0, 0.8, 0], [4, 1.6, 4], "card", { n }));
        if (n.group === "award") own(this.gems.add([0, 4.5, 0], [3.6, 5.2, 3.6], "award", { n }));
        else own(this.boards.add([0, 3.7, 0], [4.2, 3.6, 0.4], "card", { n, turn: Math.PI / 4 }));
      });
    });
  }

  /** Every skill area is a pier. All its skills lie there as containers, so none is lost, even if no project uses it. */
  private harbour() {
    const { piers, rows } = this.plan;
    const step = (rows * CELL) / Math.max(1, piers.length);
    const quay = this.halfX + 4;
    piers.forEach(({ area, skills }, k) => {
      const z = -this.halfZ + step * (k + 0.5);
      const stacks = Math.ceil(skills.length / 4);
      const long = 9 + stacks * 7.4;
      this.blocks.add([quay + long / 2, -0.8, z], [long, 1.6, 8.4], "land", { n: area });
      const dock: Dock = { area, x: quay, z, long, crates: [] };
      skills.forEach((n, i) => {
        const [x, y] = [quay + 9 + Math.floor(i / 4) * 7.4, 1.3 + (i % 4) * 2.55];
        const part = this.crates.add([x, y, z - 1.4], [6.8, 2.5, 2.7], this.hue(n), { n });
        this.owned.add(part);
        const crate: Crate = { n, part, x, y, z: z - 1.4, lift: 0, goal: 0 };
        dock.crates.push(crate);
        if (!this.crateOf.has(n)) this.crateOf.set(n, crate);
      });
      this.docks.push(dock);
      this.print(area.name, quay + long / 2 + 0.5, z + 2.3, long - 2, 0.12);
      if (stacks > 3) this.crane(quay + 9 + Math.floor(stacks / 2) * 7.4 + 3.7, z - 1.4);
      if (k % 3 === 1) this.boat(quay + 26 + (k % 2) * 14, z + step / 2);
    });
  }
  private crane(x: number, z: number) {
    for (const [dx, dz] of [[-1.2, -3], [1.2, -3], [-1.2, 3], [1.2, 3]] as const) this.blocks.add([x + dx, 7, z + dz], [0.5, 14, 0.5], "crane");
    this.blocks.add([x, 14.2, z + 1], [3, 0.9, 15], "crane");
    this.blocks.add([x, 13, z - 1], [2, 1.6, 2], "card");
  }
  private boat(x: number, z: number) {
    this.blocks.add([x, -1.6, z], [12, 1.7, 3.2], "hull");
    this.blocks.add([x - 4, 0.3, z], [2.6, 2.4, 2.6], "card");
    for (let k = 0; k < 2; k++) this.blocks.add([x + 0.4 + k * 3.4, 0, z], [3.1, 1.6, 2.4], `quiet${k * 3}`);
  }

  /** A name printed on the pavement. */
  private print(text: string, x: number, z: number, wide: number, size = 0) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    mesh.position.set(x - wide / 2, size ? 0.05 : GROUND + 0.06, z);
    mesh.raycast = () => {};
    this.scene.add(mesh);
    this.prints.push({ mesh, text, ratio: wide });
  }
  private printAll() {
    const colour = this.palette("soft").getStyle();
    for (const p of this.prints) {
      const canvas = document.createElement("canvas");
      const g = canvas.getContext("2d")!;
      const font = `600 54px ${FACE}`;
      g.font = font;
      const width = g.measureText(p.text).width + 8;
      [canvas.width, canvas.height] = [Math.ceil(width), 72];
      g.font = font;
      g.textBaseline = "middle";
      g.fillStyle = colour;
      g.fillText(p.text, 4, 38);
      p.mesh.material.map?.dispose();
      const map = new THREE.CanvasTexture(canvas);
      Object.assign(map, { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
      p.mesh.material.map = map;
      p.mesh.material.needsUpdate = true;
      // As large as the pavement allows, but never larger than a street name should be.
      const high = Math.min(2.6, (p.ratio * 72) / width);
      const left = p.mesh.userData["left"] ??= p.mesh.position.x;
      const wide = (high * width) / 72;
      p.mesh.scale.set(wide, 1, high);
      p.mesh.position.x = left + wide / 2;
    }
  }

  // ---- light and colour -------------------------------------------------------------------------------------------
  private lamps() {
    const { sun } = this;
    sun.position.set(-50, 190, 130);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(2048);
    Object.assign(sun.shadow, { radius: 2, bias: -0.0006, normalBias: 0.4 });
    const reach = Math.hypot(this.halfX, this.halfZ) * 1.2;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 620 });
    this.scene.add(this.sky, sun);
  }
  private palette(name: string): THREE.Color {
    const dark = isDark();
    const colour = new THREE.Color(name.startsWith("clear") ? CLEAR[Number(name.slice(5))] : name.startsWith("quiet") ? (dark ? LAMPS : QUIET)[Number(name.slice(5))] : name === "model" ? (dark ? "#8f7bd8" : "#c6bbea") : (dark ? NIGHT : DAY)[name] ?? "#888888");
    if (dark && name.startsWith("clear")) colour.lerp(new THREE.Color("#ffffff"), 0.06);
    if (dark && name.startsWith("quiet")) colour.multiplyScalar(0.46);
    return colour;
  }
  private theme() {
    const dark = isDark();
    const colour = (name: string) => this.palette(name);
    for (const kit of this.kits) kit.paint(colour);
    for (const [name, material] of this.flat) material.color.copy(colour(name));
    this.air.uNight.value = dark ? 1 : 0;
    this.air.uBlank.value.copy(colour("blank"));
    this.air.uInk.value.copy(colour("ink"));
    this.air.uCard.value.copy(colour("card"));
    this.sky.color.set(dark ? "#7f9be0" : "#ffffff");
    this.sky.groundColor.set(dark ? "#1a2036" : "#e4e1dc");
    this.sky.intensity = dark ? 1.15 : 2.05;
    this.sun.color.set(dark ? "#9db8ff" : "#fffaf3");
    this.sun.intensity = dark ? 0.9 : 1.75;
    this.pools.visible = dark;
    this.buildings.forEach((b, i) => this.pools.setColorAt(i, colour(b.n.group)));
    this.pools.instanceColor!.needsUpdate = true;
    this.box.style.background = dark ? "radial-gradient(90% 80% at 55% 40%, #18223f, #0b1020 75%)" : "radial-gradient(90% 80% at 55% 40%, #ffffff, #eef0f2 85%)";
    this.inks = dark ? { ink: "#f1f4fc", paper: "#0d1428" } : { ink: "#1d1e24", paper: "#ffffff" };
    this.printAll();
    this.paint();
  }

  // ---- what is chosen ---------------------------------------------------------------------------------------------
  /** The buildings where a thing can be found, as a floor, a flag, a board or a tank. */
  private homes(n: Thing): Building[] {
    const own = this.byThing.get(n);
    if (own) return [own];
    return this.buildings.filter((b) => b.floors.some((f) => f.n === n) || b.extras.some((e) => e.n === n));
  }
  /** Buildings linked to this one, such as the employer of a job. */
  private linked(b: Building): Building[] {
    const found = b.n.near.map((x) => this.byThing.get(x.n)).filter((x): x is Building => Boolean(x) && x !== this.me);
    return [...new Set(found)];
  }
  private gone = (n: Thing) => this.hidden.has(n.group) && n !== this.picked;

  /** Decide what stands, what is coloured and what slides out. The frames after this move everything there. */
  private paint() {
    const { picked: at, hot, lit } = this;
    const n = hot ?? at;
    let stand: Set<Building> | undefined;
    if (at && at.group !== "person") {
      const own = this.byThing.get(at);
      const found = own ? [own, ...this.linked(own), ...(own.host ? [own.host] : [])] : this.homes(at);
      if (found.length) stand = new Set(found);
      else if (!this.crateOf.has(at) && at.type !== "Skill area") stand = new Set(at.near.flatMap((x) => this.homes(x.n)));
      if (!stand?.size) stand = undefined;
    } else if (lit) {
      const found = [...lit].map((x) => this.byThing.get(x)).filter((x): x is Building => Boolean(x));
      stand = new Set(found.length ? found : [...lit].flatMap((x) => this.homes(x)));
    }
    // A small house of code stays with the project it belongs to.
    if (stand) for (const b of this.buildings) if (b.host && stand.has(b.host)) stand.add(b);

    const inWalls = n && !this.byThing.has(n) && this.buildings.some((b) => b.floors.some((f) => f.n === n));
    for (const b of this.buildings) {
      b.stands = !this.gone(b.n) && (!stand || stand.has(b));
      for (const f of b.floors) {
        f.goal = inWalls && f.n === n ? 1 : 0;
        const on = f.n && !this.gone(f.n) && (inWalls ? f.n === n : true);
        this.walls.tone(f.part.i, on ? 1 : 0, f.goal);
      }
    }
    for (const dock of this.docks) {
      const chosen = at === dock.area || !at;
      for (const c of dock.crates) {
        const mine = c.n === n;
        c.goal = mine ? 1 : 0;
        const dim = this.gone(c.n) ? 0 : mine || (lit ? lit.has(c.n) || lit.has(dock.area) : chosen && !inWalls) ? 1 : 0;
        this.crates.tone(c.part.i, dim, mine ? 0.7 : 0);
      }
    }
    this.tie(n, stand);
    this.shadows = true;
    this.wake(3);
  }

  /** Cords from a thing that is found in several places to all of them, or lit streets between buildings. */
  private tie(n: Thing | undefined, stand: Set<Building> | undefined) {
    this.cords.geometry.dispose();
    this.cords.geometry = new THREE.BufferGeometry();
    this.hub = undefined;
    const pieces: THREE.BufferGeometry[] = [];
    const material = this.cords.material;
    if (n && !this.byThing.has(n)) {
      const ends = this.homes(n).filter((b) => (!stand || stand.has(b)) && !this.gone(b.n));
      if (ends.length < 2) return void (this.cords.visible = false);
      const mean = ends.reduce((sum, b) => sum.add(new THREE.Vector3(b.x, 0, b.z)), new THREE.Vector3()).divideScalar(ends.length);
      const high = Math.max(...ends.map((b) => b.top));
      const spread = Math.max(...ends.map((b) => Math.hypot(b.x - mean.x, b.z - mean.z)));
      this.hub = mean.setY(high + 16 + spread * 0.12);
      material.color.copy(this.palette(n.group === "award" || n.group === "source" ? n.group : this.hue(n)));
      if (!isDark()) material.color.multiplyScalar(0.92);
      const thick = 0.22 + spread * 0.0016;
      for (const b of ends) {
        const end = this.spotOf(b, n);
        const middle = end.clone().lerp(this.hub, 0.5).setY(this.hub.y - (this.hub.y - end.y) * 0.18);
        middle.x = end.x * 0.72 + this.hub.x * 0.28;
        middle.z = end.z * 0.72 + this.hub.z * 0.28;
        pieces.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(this.hub, middle, end), 24, thick, 6));
      }
    } else if (n && n === this.picked) {
      const from = this.byThing.get(n)!;
      const to = n === this.me?.n ? this.buildings.filter((b) => b !== from && b.shape !== "statue" && b.n.near.some((x) => x.n === n)) : this.linked(from).filter((b) => b.host !== from && from.host !== b);
      material.color.copy(this.palette("line"));
      for (const b of to) if (!this.gone(b.n)) pieces.push(...this.road(from, b));
    }
    this.cords.visible = pieces.length > 0;
    if (!pieces.length) return;
    this.cords.geometry.dispose();
    this.cords.geometry = mergeGeometries(pieces);
    pieces.forEach((g) => g.dispose());
    material.opacity = calm() ? 1 : 0;
  }
  /** Where a thing sits on a building when everything has come to rest. */
  private spotOf(b: Building, n: Thing): THREE.Vector3 {
    const floor = b.floors.find((f) => f.n === n);
    const part = floor?.part ?? b.extras.find((e) => e.n === n)?.part;
    if (!part) return new THREE.Vector3(b.x, GROUND + b.top, b.z);
    const spot = new THREE.Vector3(b.x + part.at[0], GROUND + part.at[1], b.z + part.at[2]);
    if (floor && this.hub) spot.add(new THREE.Vector3(this.hub.x - b.x, 0, this.hub.z - b.z).normalize().multiplyScalar(b.wide / 2 + 1.1));
    return spot;
  }
  /** From one building to another along the streets, which run between the plots. */
  private road(a: Building, b: Building): THREE.BufferGeometry[] {
    const line = (v: number, half: number, up: boolean) => (Math.floor((v + half) / CELL) + (up ? 1 : 0)) * CELL - half;
    const [zs, xs] = [line(a.z, this.halfZ, b.z >= a.z), line(b.x, this.halfX, a.x > b.x)];
    const path = [[a.x, a.z], [a.x, zs], [xs, zs], [xs, b.z], [b.x, b.z]] as const;
    const pieces: THREE.BufferGeometry[] = [];
    path.slice(1).forEach(([x, z], k) => {
      const [px, pz] = path[k]!;
      if (Math.abs(x - px) + Math.abs(z - pz) < 0.1) return;
      pieces.push(new THREE.BoxGeometry(Math.abs(x - px) + 0.9, 0.14, Math.abs(z - pz) + 0.9).translate((x + px) / 2, GROUND + 0.12, (z + pz) / 2));
    });
    return pieces;
  }

  // ---- movement ---------------------------------------------------------------------------------------------------
  /** Put all parts of a building where they belong right now. */
  private settle(b: Building) {
    const up = Math.max(b.up, 0.001);
    const gone = b.up < 0.02 ? 0 : 1;
    const put = (p: Part, sx = p.size[0], sz = p.size[2]) => p.kit.put(p.i, b.x + p.at[0], GROUND + (p.at[1] + p.under * b.gap * LIFT) * up, b.z + p.at[2], sx, p.size[1] * up, sz, p.turn);
    b.parts.forEach((p) => {
      const slim = gone && (up > 0.1 || p.size[1] <= 2) ? 1 : 0; // flags and boards vanish when their building sinks
      put(p, p.size[0] * slim, p.size[2] * slim);
    });
    for (const f of b.floors) {
      const out = f.out * (b.shape === "tower" ? 2 : 1.2);
      const see = up < 0.1 ? 0 : 1;
      put(f.part, (f.part.size[0] + out) * see, (f.part.size[2] + out) * see);
      put(f.plate, (f.plate.size[0] + out * 0.6) * see, (f.plate.size[2] + out * 0.6) * see);
    }
  }

  private wake(frames = 2) {
    this.stir = Math.max(this.stir, frames);
    if (this.frame || this.stop.signal.aborted) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame((now) => this.draw(now));
  }

  private draw(now: number) {
    this.frame = -1; // moving the camera asks for another frame, which must not start a second loop
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    const still = calm();
    const ease = still ? 1 : 1 - Math.exp(-dt * 6);
    let moving = false;
    this.born += dt;
    this.buildings.forEach((b, i) => {
      const goal = this.gone(b.n) ? 0 : b.stands ? 1 : 0.05;
      const gap = this.picked === b.n && b.floors.length > 1 ? 1 : 0;
      if (this.born < b.wait && !still) return void (moving = true);
      const [du, dg] = [goal - b.up, gap - b.gap];
      let slides = false;
      for (const f of b.floors) if (Math.abs(f.goal - f.out) > 0.003) [slides, f.out] = [true, f.out + (f.goal - f.out) * ease];
        else f.out = f.goal;
      if (Math.abs(du) < 0.002 && Math.abs(dg) < 0.002 && !slides) {
        if (b.up !== goal || b.gap !== gap) [b.up, b.gap] = [goal, gap];
        else return;
      } else {
        b.up += du * ease;
        b.gap += dg * ease;
        moving = this.shadows = true;
      }
      this.settle(b);
      this.pools.setMatrixAt(i, new THREE.Matrix4().makeScale(b.wide * 3 * b.up, 1, b.wide * 3 * b.up).setPosition(b.x, GROUND + 0.1, b.z));
      this.pools.instanceMatrix.needsUpdate = true;
    });
    for (const dock of this.docks) {
      for (const c of dock.crates) {
        const away = c.goal - c.lift;
        if (!away && this.crates.parts.length && c.part.under === 1) continue;
        c.lift = Math.abs(away) < 0.003 ? c.goal : c.lift + away * ease;
        if (away) moving = this.shadows = true;
        c.part.under = 1; // placed at least once
        const [w, h, d] = c.part.size;
        const grow = 1 + c.lift * 0.35;
        this.crates.put(c.part.i, c.x, c.y + c.lift * (HIGH - c.y), c.z, w * grow, h * grow, d * grow, 0);
      }
    }
    const cords = this.cords.material;
    if (this.cords.visible && cords.opacity < 1) [cords.opacity, moving] = [Math.min(1, cords.opacity + dt * 2.5), true];

    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    if (this.free.step(ease)) moving = true;
    this.camera.setViewOffset(w, h, -this.free.x, -this.free.y, w, h);
    if (this.goal.on) {
      this.controls.target.lerp(this.goal.target, ease * 0.85);
      this.camera.position.lerp(this.goal.from, ease * 0.85);
      if (this.camera.position.distanceTo(this.goal.from) < 0.25) this.goal.on = false;
      else moving = true;
    }
    this.controls.update();
    this.camera.updateMatrixWorld();
    // Drawing all shadows takes long, so while things move they follow in every fourth frame.
    this.turns++;
    const cast = this.shadows && (!moving || this.turns % 4 === 0);
    this.renderer.shadowMap.needsUpdate = cast;
    if (cast) this.shadows = false;
    this.keepUp(dt, moving);
    this.renderer.render(this.scene, this.camera);
    if (this.write(w, h, still)) moving = true;
    this.stir = moving || this.shadows || this.coarse ? 2 : this.stir - 1;
    this.frame = this.stir > 0 ? requestAnimationFrame((t) => this.draw(t)) : 0;
  }

  /** On a slow computer the picture gets a little coarser while it moves, and sharp again when it stands still. */
  private keepUp(dt: number, moving: boolean) {
    const active = moving || this.turned;
    this.turned = false;
    this.slow = active ? this.slow * 0.8 + dt * 0.2 : 0.016;
    const coarse = active && (this.coarse || this.slow > 0.03);
    if (coarse === this.coarse) return;
    this.coarse = coarse;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75) * (coarse ? 0.62 : 1));
  }

  /** Names of what stands, of what is chosen, and of small things once they are close enough. */
  private write(w: number, h: number, jump: boolean): boolean {
    const { camera, picked: at, hot } = this;
    const unit = h / 2 / Math.tan((camera.fov * Math.PI) / 360) / camera.position.distanceTo(this.controls.target);
    const spot = new THREE.Vector3();
    const see = (x: number, y: number, z: number) => {
      spot.set(x, y, z).project(camera);
      return { x: ((spot.x + 1) / 2) * w, y: ((1 - spot.y) / 2) * h };
    };
    const names: Name[] = [];
    const blocks: Block[] = [];
    const n = hot ?? at;
    const far = unit < 5;
    for (const b of this.buildings) {
      if (b.up < 0.4 || this.gone(b.n)) continue;
      const tower = b.shape === "tower" || b.n.group === "person";
      const top = see(b.x, GROUND + (b.top + b.gap * b.floors.length * LIFT + (b.shape === "statue" ? 0.6 : 1.4)) * b.up, b.z);
      const foot = see(b.x, GROUND, b.z);
      const half = b.wide * 0.7 * unit;
      blocks.push({ id: b.n.id, box: [foot.x - half, top.y, foot.x + half, foot.y + half * 0.4], weight: tower ? 0.6 : 1.2 });
      const main = b.n === at || b.n === hot;
      const close = at && this.byThing.get(at) === b;
      if (tower || main || unit * b.wide > 40 || (this.hub && far === false)) {
        const size = b.n.group === "person" ? 15 : main ? 16 : tower ? (unit > 5 ? 14 : 12.5) : 11.5;
        names.push({ id: b.n.id, text: short(b.n), size, weight: tower || main ? 650 : 500, x: top.x, y: top.y - 1, rank: main ? 900 : b.n.group === "person" ? 300 : tower ? 100 + b.floors.length * 2 : 20 + b.floors.length, limit: main || close ? Infinity : tower ? 1.4 : 0.9, sides: main || tower ? ["over"] : ["over", "right", "left"] });
      }
      // What stands beside or on a building is named when that building is open, or when one is close to it.
      for (const e of b.extras) {
        if (this.gone(e.n) || !(b.n === at || e.n === at || e.n === hot || unit * 4 > 44) || (e.n === n && this.hub)) continue;
        const p = see(b.x + e.part.at[0], GROUND + (e.part.at[1] + e.part.under * b.gap * LIFT + e.high) * b.up, b.z + e.part.at[2]);
        names.push({ id: `${e.n.id}@${b.n.id}`, text: short(e.n), size: 12, weight: 550, ...p, rx: 14, ry: 3, rank: e.n === n ? 800 : 60, sides: ["over", "right", "left"], limit: 2 });
      }
    }
    const areas = !this.gone([...this.crateOf.keys()][0] ?? this.plan.lots[0]!.n);
    for (const d of this.docks) {
      if (!areas) break;
      const p = see(d.x + d.long + 1, 0, d.z + 1);
      const main = d.area === at || d.area === hot;
      if (main || !at || at.group === "person") names.push({ id: d.area.id, text: d.area.name, size: main ? 15 : 12, weight: main ? 650 : 550, x: p.x, y: p.y, rx: 5, rank: main ? 900 : 40, sides: main ? ["right", "under", "over", "left"] : ["right", "under"], limit: main ? Infinity : 0.8, ink: main ? this.inks.ink : isDark() ? "#a9b8dd" : "#5a6472" });
    }
    if (n) {
      const crate = this.crateOf.get(n);
      const plate = this.palette(n.group === "award" || n.group === "source" ? n.group : n.group === "skill" || n.group === "topic" ? this.hue(n) : "card").getStyle();
      const tag = (p: { x: number; y: number }) => names.push({ id: "tag", text: n.name, size: 15, weight: 650, sides: ["over", "under", "right", "left"], ...p, rank: 2000, plate, ink: n.group === "award" ? "#ffffff" : "#17181d" });
      const alone = !this.byThing.has(n) && !this.hub ? this.homes(n)[0] : undefined;
      if (this.hub) tag(see(this.hub.x, this.hub.y, this.hub.z));
      else if (alone && alone.floors.some((f) => f.n === n)) {
        const f = alone.floors.find((x) => x.n === n)!;
        const p = see(alone.x, GROUND + f.part.at[1], alone.z);
        names.push({ id: "tag", text: n.name, size: 15, weight: 650, ...p, rx: alone.wide * 0.86 * unit + 6, ry: 0, rank: 2000, plate, ink: "#17181d", sides: ["right", "left", "over", "under"] });
      } else if (crate && !alone) tag(see(crate.x, crate.y + crate.lift * (HIGH - crate.y) + 2.6, crate.z));
    }
    return this.names.write(w, h, names, blocks, this.inks, jump);
  }

  // ---- the camera -------------------------------------------------------------------------------------------------
  /** Look so that all these points are in the uncovered part of the window. */
  private look(points: THREE.Vector3[], { tilt = 0.6, least = 20, ms = 900, over = 1 }: { tilt?: number; least?: number; ms?: number; over?: number } = {}) {
    if (!points.length) return;
    const [w, h] = [this.box.clientWidth || 1, this.box.clientHeight || 1];
    const free = this.free.size(w, h);
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    // Turn by quarter steps only, so that two walls always face the visitor.
    const now = Math.atan2(this.camera.position.x - this.controls.target.x, this.camera.position.z - this.controls.target.z);
    const quarter = Math.PI / 2;
    const turn = ms ? Math.round((now - quarter / 2) / quarter) * quarter + quarter / 2 : quarter / 2;
    const out = new THREE.Vector3(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt));
    const right = new THREE.Vector3(Math.cos(turn), 0, -Math.sin(turn));
    const up = new THREE.Vector3().crossVectors(out, right);
    const middle = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
    // Half of the uncovered part, as a share of the distance. Some of it stays free for a name above the highest roof.
    const [wide, high] = [(tan * Math.max(1, free.w - 50)) / h, (tan * Math.max(1, free.h - Math.min(70, free.h * 0.18))) / h];
    let dist = 600;
    // What is nearer looks larger, so the best place is found in a few steps.
    for (let step = 0; step < 8; step++) {
      let [l, r, b, t] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const p of points) {
        const away = p.clone().sub(middle);
        const depth = Math.max(40, dist - away.dot(out));
        const [x, y] = [away.dot(right) / depth, away.dot(up) / depth];
        [l, r, b, t] = [Math.min(l, x), Math.max(r, x), Math.min(b, y), Math.max(t, y)];
      }
      middle.addScaledVector(right, ((l + r) / 2) * dist).addScaledVector(up, ((b + t) / 2) * dist);
      dist = Math.max(least / wide, (least * 0.7) / high, dist * Math.max((r - l) / 2 / wide, (t - b) / 2 / high));
    }
    dist /= over;
    this.goal.target.copy(middle);
    this.goal.from.copy(middle).addScaledVector(out, dist);
    this.goal.on = true;
    if (!ms || calm()) {
      this.controls.target.copy(this.goal.target);
      this.camera.position.copy(this.goal.from);
      this.goal.on = false;
    }
    this.wake(3);
  }
  private corners(b: Building, open = false): THREE.Vector3[] {
    const top = GROUND + b.top + (open ? b.floors.length * LIFT : 0) + (b.extras.some((e) => e.n.group === "award") ? 7 : 0);
    const half = b.wide / 2 + (b.extras.length && open ? 5 : 0.5);
    return [[-1, -1], [1, -1], [-1, 1], [1, 1]].flatMap(([sx, sz]) => [new THREE.Vector3(b.x + sx! * half, GROUND, b.z + sz! * half), new THREE.Vector3(b.x + sx! * (b.wide / 2), top, b.z + sz! * (b.wide / 2))]);
  }

  home(ms = 900) {
    this.away = false;
    const narrow = this.box.clientWidth < 700;
    const [ex, ez] = [this.halfX + 5, this.halfZ + 5];
    const points = [new THREE.Vector3(-ex, 0, ez), new THREE.Vector3(ex, 0, ez), new THREE.Vector3(ex, 0, -ez), new THREE.Vector3(-ex, 0, -ez)];
    for (const b of this.buildings) points.push(new THREE.Vector3(b.x, b.top, b.z));
    if (!narrow) for (const d of this.docks) points.push(new THREE.Vector3(d.x + d.long + 9, 0, d.z - 9)); // its name comes after its end
    // A narrow window would show the whole city very small, so it starts nearer and can be moved about.
    this.look(points, { tilt: narrow ? 0.72 : 0.62, ms, over: narrow ? 1.6 : 1 });
    this.controls.maxDistance = Math.max(this.controls.maxDistance === Infinity ? 0 : this.controls.maxDistance, this.goal.from.distanceTo(this.goal.target) * 1.6);
  }

  cover(inset: Insets) {
    const first = !this.free.goal.left && !this.free.goal.right && !this.free.goal.bottom && !this.free.goal.top;
    this.free.goal = this.names.covered = { ...inset };
    if (this.picked || this.lit) this.aim();
    else if (first || !this.away) this.home(this.born > 0.2 ? 700 : 0);
    this.wake(3);
  }

  pick(id: string) {
    const next = this.all.get(id);
    const back = !next && (this.picked || this.lit) && !this.touched;
    this.picked = next;
    this.lit = undefined;
    this.hot = undefined;
    this.paint();
    if (next) this.aim();
    else if (back) this.home();
  }
  light(ids: string[] | undefined) {
    const back = !ids?.length && Boolean(this.lit || this.picked);
    this.picked = this.hot = undefined;
    const found = (ids ?? []).map((id) => this.all.get(id)).filter((n): n is Thing => Boolean(n));
    this.lit = found.length ? new Set(found) : undefined;
    this.paint();
    if (this.lit) this.aim();
    else if (back) this.home();
  }
  show(hidden: Set<Group>) {
    this.hidden = new Set(hidden);
    this.hot = undefined;
    this.paint();
  }

  private touched = false;
  /** Move to what is chosen or lit. */
  private aim() {
    this.away = true;
    this.touched = false;
    const { picked: at, lit } = this;
    if (at?.group === "person") return this.home();
    const own = at && this.byThing.get(at);
    if (own) {
      const near = this.linked(own).filter((b) => b.host === own || own.host === b || Math.hypot(b.x - own.x, b.z - own.z) < CELL * 1.6);
      const tall = own.floors.length > 4;
      return this.look([...this.corners(own, true), ...near.flatMap((b) => this.corners(b))], { tilt: tall ? 0.36 : 0.45, least: own.shape === "tower" ? 15 : 9 });
    }
    const dock = at && this.docks.find((d) => d.area === at);
    if (dock) return this.look([new THREE.Vector3(dock.x, 0, dock.z), new THREE.Vector3(dock.x + dock.long, 0, dock.z), new THREE.Vector3(dock.x + dock.long, 12, dock.z)], { tilt: 0.5, least: 18 });
    const standing = this.buildings.filter((b) => b.stands);
    const sunk = standing.length < this.buildings.length;
    const crate = at && this.crateOf.get(at);
    if (at && crate && !(sunk && this.homes(at).length)) {
      return this.look([new THREE.Vector3(crate.x - 9, 8, crate.z), new THREE.Vector3(crate.x + 9, 8, crate.z), new THREE.Vector3(crate.x, HIGH + 6, crate.z)], { tilt: 0.5, least: 15 });
    }
    if (!sunk || !standing.length) {
      const boxes = [...(lit ?? [])].map((n) => this.crateOf.get(n)).filter((c): c is Crate => Boolean(c));
      if (boxes.length) return this.look(boxes.flatMap((c) => [new THREE.Vector3(c.x, 0, c.z), new THREE.Vector3(c.x, c.y + 4, c.z)]), { least: 20 });
      return this.home();
    }
    const points = standing.flatMap((b) => this.corners(b));
    if (this.hub) points.push(this.hub.clone().setY(this.hub.y + 5));
    this.look(points, { tilt: standing.length < 3 ? 0.42 : 0.56, least: 17 });
  }

  // ---- pointer ----------------------------------------------------------------------------------------------------
  private listen() {
    const { signal } = this.stop;
    const canvas = this.renderer.domElement;
    const ray = new THREE.Raycaster();
    const meshes = [this.walls, this.crates, this.boards, this.blocks, this.roofs, this.drums, this.gems, this.globes];
    /** What is under the pointer: a thing, and the building it is part of. */
    const under = (e: PointerEvent): { n: Thing; b?: Building } | undefined => {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - left) / width) * 2 - 1, 1 - ((e.clientY - top) / height) * 2), this.camera);
      const hit = ray.intersectObjects(meshes.map((k) => k.mesh), false)[0];
      const part = hit && meshes.find((k) => k.mesh === hit.object)?.parts[hit.instanceId ?? -1];
      if (!part?.n) return undefined;
      const b = this.partOf.get(part);
      return { n: part.n, ...(b && { b }) };
    };
    for (const b of this.buildings) for (const p of [...b.parts, ...b.floors.map((f) => f.part)]) this.partOf.set(p, b);
    const point = (n: Thing | undefined) => {
      canvas.style.cursor = n ? "pointer" : "grab";
      if (n === this.hot) return;
      this.hot = n;
      this.paint();
    };
    let down: [number, number] | undefined;
    let waiting: PointerEvent | undefined;
    canvas.addEventListener("pointerdown", (e) => {
      down = [e.clientX, e.clientY];
      this.goal.on = false;
      this.away = this.touched = true;
      canvas.style.cursor = "grabbing";
    }, { signal });
    canvas.addEventListener("wheel", () => {
      this.goal.on = false;
      this.away = this.touched = true;
    }, { signal, passive: true });
    canvas.addEventListener("pointerup", (e) => {
      const still = down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6;
      down = undefined;
      canvas.style.cursor = "grab";
      if (!still) return;
      const found = under(e);
      if (!found) return this.onPick("");
      const { n, b } = found;
      // First the building, then what is in it.
      const inside = !b || this.picked === b.n || (this.picked && !this.byThing.has(this.picked)) || n.group === "award" || n.group === "source" || n.type === "Dataset";
      this.onPick(inside ? n.id : b.n.id);
    }, { signal });
    canvas.addEventListener("pointercancel", () => (down = undefined), { signal });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || down) return;
      if (!waiting) {
        requestAnimationFrame(() => {
          const last = waiting;
          waiting = undefined;
          if (last && !down && !signal.aborted) point(under(last)?.n);
        });
      }
      waiting = e;
    }, { signal });
    canvas.addEventListener("pointerleave", () => ((waiting = undefined), point(undefined)), { signal });
    this.controls.addEventListener("change", () => {
      const t = this.controls.target;
      const [x, z] = [Math.max(-this.halfX * 1.3, Math.min(this.halfX * 1.8, t.x)), Math.max(-this.halfZ * 1.3, Math.min(this.halfZ * 1.3, t.z))];
      if (x !== t.x || z !== t.z) {
        this.camera.position.x += x - t.x;
        this.camera.position.z += z - t.z;
        t.set(x, t.y, z);
      }
      this.turned = true;
      this.wake();
    });
    onTheme(signal, () => this.theme());
    matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", () => (this.controls.enableDamping = !calm()), { signal });
  }
  private partOf = new Map<Part, Building>();

  private resize() {
    const [w, h] = [this.box.clientWidth, this.box.clientHeight];
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.picked || this.lit) this.aim();
    else if (!this.away) this.home(0);
    this.wake(3);
  }

  close() {
    this.stop.abort();
    cancelAnimationFrame(this.frame);
    this.see.disconnect();
    this.controls.dispose();
    for (const kit of this.kits) kit.close();
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      (o.geometry as THREE.BufferGeometry).dispose();
      for (const m of [o.material].flat() as (THREE.Material & { map?: THREE.Texture | null })[]) {
        m.map?.dispose();
        m.dispose();
      }
    });
    this.signs.texture.dispose();
    this.sun.shadow.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.names.sheet.remove();
    this.box.style.background = "";
  }
}

/** Long names lose what comes after the first comma. The details panel has the full name. */
const short = (n: Thing) => {
  const text = n.type === "Job" || n.type === "Education" || n.type === "Organization" ? (n.name.split(",")[0] ?? n.name) : n.name;
  return text.length > 36 ? `${text.slice(0, 34).trimEnd()}…` : text;
};

/** A flat block with round corners. */
function slab(w: number, d: number, r: number, high: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const [x, y] = [w / 2, d / 2];
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y);
  s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - r);
  s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y);
  s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r);
  s.quadraticCurveTo(-x, -y, -x + r, -y);
  const g = new THREE.ExtrudeGeometry(s, { depth: high, bevelSize: 0.3, bevelThickness: 0.3, bevelSegments: 2, curveSegments: 8 });
  return g.rotateX(-Math.PI / 2);
}

/** What the boards show, drawn in the middle of a cell. */
const PICTURES: Record<"Video" | "Slides" | "Paper", (g: CanvasRenderingContext2D) => void> = {
  Video: (g) => {
    g.beginPath();
    g.moveTo(-26, -20);
    g.lineTo(34, 0);
    g.lineTo(-26, 20);
    g.fill();
  },
  Slides: (g) => {
    g.fillRect(-120, -24, 110, 8);
    [[20, 14], [50, 28], [80, 40], [110, 22]].forEach(([x, high]) => g.fillRect(x!, 22 - high!, 20, high!));
    [-6, 6, 18].forEach((y, k) => g.fillRect(-120, y, 90 - k * 18, 4));
  },
  Paper: (g) => [-22, -10, 2, 14].forEach((y, k) => g.fillRect(-90, y, k === 3 ? 100 : 180, 5)),
};
