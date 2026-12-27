/** The parts the city is built from. All parts of one shape are drawn in one go, whatever their number. */
import * as THREE from "three";
import type { Thing } from "./common";

/** One part. A building places its parts, so that they can sink, rise and slide together. */
export interface Part {
  kit: Kit;
  i: number;
  /** The place of its middle, from the foot of the building it belongs to. */
  at: [number, number, number];
  size: [number, number, number];
  turn: number;
  /** How many floors are below it. They push it up when a building opens. */
  under: number;
  /** What it stands for, if it can be chosen. */
  n?: Thing;
  colour: string;
}

export class Kit {
  readonly parts: Part[] = [];
  mesh!: THREE.InstancedMesh;
  private face?: Float32Array;
  constructor(private geometry: THREE.BufferGeometry, private material: THREE.Material, private faces = false, private shadow = true) {}
  add(at: Part["at"], size: Part["size"], colour: string, more: { n?: Thing; turn?: number; under?: number } = {}): Part {
    const part: Part = { kit: this, i: this.parts.length, at, size, colour, turn: more.turn ?? 0, under: more.under ?? 0, ...(more.n && { n: more.n }) };
    this.parts.push(part);
    return part;
  }
  /** Call once, when all parts are known. */
  make(): THREE.InstancedMesh {
    const count = Math.max(1, this.parts.length);
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, count);
    this.mesh.count = this.parts.length;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = this.shadow;
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); // without this, moving parts stall the graphics chip
    // The pointer needs a rough size only. Asking for it here saves working it out from sunken parts.
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.mesh.boundingBox = new THREE.Box3(new THREE.Vector3(-1e4, -1e4, -1e4), new THREE.Vector3(1e4, 1e4, 1e4));
    if (this.faces) {
      this.face = new Float32Array(count * 4);
      this.mesh.geometry.setAttribute("aFace", new THREE.InstancedBufferAttribute(this.face, 4).setUsage(THREE.DynamicDrawUsage));
    }
    return this.mesh;
  }
  /** Column, row, how strongly it is coloured, and how much it shines. */
  setFace(i: number, column: number, row: number) {
    this.face!.set([column, row], i * 4);
  }
  tone(i: number, on: number, shine: number) {
    if (this.face![i * 4 + 2] === on && this.face![i * 4 + 3] === shine) return;
    this.face!.set([on, shine], i * 4 + 2);
    this.mesh.geometry.getAttribute("aFace")!.needsUpdate = true;
  }
  put(i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, turn: number) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    (this.mesh.instanceMatrix.array as Float32Array).set([c * sx, 0, -s * sx, 0, 0, sy, 0, 0, s * sz, 0, c * sz, 0, x, y, z, 1], i * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  paint(colours: (name: string) => THREE.Color) {
    this.parts.forEach((p, i) => this.mesh.setColorAt(i, colours(p.colour)));
    this.mesh.instanceColor!.needsUpdate = true;
  }
  close() {
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

const COLUMNS = 12;
const ROWS = 32;
/** A cell is five times as wide as high, about the shape of one floor. */
const [WIDE, HIGH] = [340, 64];

/** All names that appear on walls, written once on one sheet. */
export class Signs {
  readonly texture: THREE.CanvasTexture;
  private canvas = document.createElement("canvas");
  private cells = new Map<string, number>();
  private pictures = new Map<string, (g: CanvasRenderingContext2D) => void>();
  constructor(private font: string) {
    this.canvas.width = COLUMNS * WIDE;
    this.canvas.height = ROWS * HIGH;
    this.texture = new THREE.CanvasTexture(this.canvas);
    Object.assign(this.texture, { format: THREE.RedFormat, anisotropy: 8, colorSpace: THREE.NoColorSpace });
  }
  /** The place of a name on the sheet. A new name gets the next free one. */
  cell(text: string, picture?: (g: CanvasRenderingContext2D) => void): [column: number, row: number] {
    let k = this.cells.get(text);
    if (k === undefined) {
      k = this.cells.size < COLUMNS * ROWS ? this.cells.size : 0; // a full sheet leaves the last names off the walls
      this.cells.set(text, k);
      if (picture) this.pictures.set(text, picture);
    }
    return [k % COLUMNS, ROWS - 1 - Math.floor(k / COLUMNS)];
  }
  write() {
    const g = this.canvas.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#000";
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.fillStyle = g.strokeStyle = "#fff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const [text, k] of this.cells) {
      g.setTransform(1, 0, 0, 1, (k % COLUMNS) * WIDE + WIDE / 2, Math.floor(k / COLUMNS) * HIGH + HIGH / 2);
      const picture = this.pictures.get(text);
      if (picture) picture(g);
      else {
        let size = 45;
        do g.font = `650 ${size}px ${this.font}`;
        while (g.measureText(text).width > WIDE - 26 && (size -= 2) > 12);
        g.fillText(text, 0, 3);
      }
    }
    this.texture.needsUpdate = true;
  }
}

export interface Air { uNames: { value: THREE.Texture }; uNight: { value: number }; uBlank: { value: THREE.Color }; uInk: { value: THREE.Color }; uCard: { value: THREE.Color } }

/** Walls, containers and boards: a colour, a name across it, and windows that are lit at night. */
export function wallMaterial(air: Air, kind: "floor" | "crate" | "board"): THREE.Material {
  const material = new THREE.MeshLambertMaterial();
  material.customProgramCacheKey = () => `wall-${kind}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air);
    shader.vertexShader = `attribute vec4 aFace; varying vec4 vFace; varying vec2 vWall; varying vec2 vShape; varying float vRoll;\n${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vFace = aFace; vWall = uv;
      float across = abs(normal.x) > .5 ? length(instanceMatrix[2].xyz) : length(instanceMatrix[0].xyz);
      vShape = vec2(across / max(.01, length(instanceMatrix[1].xyz)), abs(normal.y) < .5 ? 1. : 0.);
      vRoll = fract(sin(dot(instanceMatrix[3].xyz, vec3(12.99, 78.23, 37.72))) * 43758.5);`,
    );
    shader.fragmentShader = `uniform sampler2D uNames; uniform float uNight; uniform vec3 uBlank, uInk, uCard; varying vec4 vFace; varying vec2 vWall; varying vec2 vShape; varying float vRoll;\n${shader.fragmentShader}`.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      vec3 hue = diffuseColor.rgb;
      float tall = 1. / max(fwidth(vWall.y), 1e-4), ratio = vShape.x / ${(WIDE / HIGH).toFixed(3)}, fit = min(ratio, 1.), on = vFace.z;
      vec2 q = (vWall - .5) * vec2(ratio, 1.) / fit * ${kind === "crate" ? "1.12" : kind === "board" ? "1." : "1.05"} + .5;
      vec2 cell = (vFace.xy + clamp(q, .002, .998)) / vec2(${COLUMNS}., ${ROWS}.);
      float inside = step(0., q.x) * step(q.x, 1.) * step(0., q.y) * step(q.y, 1.) * vShape.y;
      // Names appear when they are large enough to read.
      float text = texture2D(uNames, cell).r * inside * ${kind === "board" ? "1." : "smoothstep(6., 10., tall * fit) * step(.5, on)"};
      float bay = fract(vWall.x * floor(vShape.x * 2.6 + .5)), glass = ${
        kind === "floor" ? "smoothstep(.12, .2, bay) * smoothstep(.92, .84, bay) * smoothstep(.12, .2, vWall.y) * smoothstep(.9, .82, vWall.y)" : kind === "crate" ? "smoothstep(.2, .4, bay) * smoothstep(.95, .75, bay)" : "0."
      } * vShape.y;
      glass = mix(.42 * vShape.y, glass, smoothstep(4., 9., tall)); // from far away, windows run together
      vec3 plain = ${kind === "board" ? "hue" : "mix(uBlank, hue, on)"};
      vec3 day = plain * (1. - .09 * glass) * (1. - .12 * vShape.y * smoothstep(.93, .97, vWall.y));
      ${kind === "floor" ? "day = mix(uCard, day, vShape.y);" : ""}
      day = mix(day, ${kind === "board" ? "mix(uInk, vec3(1.), step(.5, on))" : "uInk"}, text * .94);
      vec3 night = mix(uBlank, plain * .2, ${kind === "board" ? "0." : ".4 * on"});
      diffuseColor.rgb = mix(day, night, uNight);`,
    ).replace(
      "#include <emissivemap_fragment>",
      `float window = floor(vWall.x * floor(vShape.x * 2.6 + .5)), lit = .25 + .75 * step(.36, fract(sin(window * 12.9 + vRoll * 91.7) * 4375.5));
      float dim = mix(1., .12, smoothstep(.03, .2, texture2D(uNames, cell, 4.).r * inside * smoothstep(6., 10., tall * fit) * step(.5, on)));
      vec3 glow = ${kind === "floor" ? "hue * glass * mix(.8, lit, smoothstep(4., 9., tall)) * dim * mix(.05, 1.15, on)" : kind === "crate" ? "hue * (.16 + .1 * glass) * mix(.4, 1., on) * vShape.y + hue * .1" : "hue * .85 * vShape.y"};
      glow = mix(glow, ${kind === "board" ? "mix(uCard * .2, vec3(1.), step(.5, on))" : "mix(hue, vec3(1.), .62)"}, text);
      totalEmissiveRadiance += glow * uNight + hue * vFace.w * mix(.22, .5, uNight) * (1. - text);`,
    );
  };
  return material;
}

/** Plain painted parts. At night the coloured ones shine a little. */
export function paintMaterial(air: Air, shine = 0.16): THREE.Material {
  const material = new THREE.MeshLambertMaterial();
  material.customProgramCacheKey = () => `paint-${shine}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms["uNight"] = air.uNight;
    shader.fragmentShader = `uniform float uNight;\n${shader.fragmentShader}`.replace(
      "#include <emissivemap_fragment>",
      `totalEmissiveRadiance += diffuseColor.rgb * uNight * ${shine.toFixed(3)};`,
    );
  };
  return material;
}
