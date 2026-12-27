/** What the star chart is drawn with. Everything of one kind is one call to the graphics chip, and all sizes are in pixels. */
import * as THREE from "three";

export type Vec4 = [number, number, number, number];
/** Shared by all layers: the camera, the window and the colours. */
export interface Ink {
  [name: string]: THREE.IUniform;
  /** The middle of the chart in pixels, its radius, and the size of a figure. */
  uCam: { value: THREE.Vector4 };
  uWin: { value: THREE.Vector2 };
  uAngle: { value: number };
  uNight: { value: number };
  uDisc: { value: THREE.Vector3 };
  uInk: { value: THREE.Vector3 };
  uLine: { value: THREE.Vector3 };
  uAccent: { value: THREE.Vector3 };
  uWash: { value: THREE.Vector3 };
  uShade: { value: THREE.Vector4 };
  /** How much larger stars and strokes are than at rest. */
  uMag: { value: number };
  uPen: { value: number };
  /** How far the lines of a new choice have grown. */
  uGrow: { value: number };
  /** A lens over the chosen figure: its place, how much larger it makes the figure, and how far it reaches. */
  uLens: { value: THREE.Vector4 };
  /** How far the lens moves the figure, so that it stays inside the rim. */
  uShift: { value: THREE.Vector2 };
}
/** Nothing is pushed further out than this. */
export const EDGE = 0.9;
export const ink = (): Ink => ({
  uCam: { value: new THREE.Vector4() }, uWin: { value: new THREE.Vector2(1, 1) }, uAngle: { value: 0 }, uNight: { value: 0 }, uDisc: { value: new THREE.Vector3() }, uInk: { value: new THREE.Vector3() }, uLine: { value: new THREE.Vector3() },
  uAccent: { value: new THREE.Vector3() }, uWash: { value: new THREE.Vector3() }, uShade: { value: new THREE.Vector4() }, uMag: { value: 1 }, uPen: { value: 1 }, uGrow: { value: 1 }, uLens: { value: new THREE.Vector4(0, 0, 0, 1) }, uShift: { value: new THREE.Vector2() },
});
/** Colours are used as they are written, without any light. */
export function rgb(hex: string): THREE.Vector3 {
  const v = parseInt(hex.slice(1), 16);
  return new THREE.Vector3((v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}

/** A place is a point that turns with the chart, and a step from there in figure sizes that stays upright. */
const HEAD = `precision highp float;
uniform vec4 uCam; uniform vec2 uWin; uniform float uAngle, uNight, uMag, uPen, uGrow; uniform vec3 uDisc, uInk, uLine, uAccent, uWash; uniform vec4 uShade, uLens; uniform vec2 uShift;`;
// `lens` in sky.ts works out the same for names and clicks.
const PLACE = `${HEAD}
vec4 lens(vec4 p) {
  vec2 v = p.xy - uLens.xy; float d = dot(v, v); vec2 q = p.xy + (v * uLens.z + uShift) * exp(-d / (uLens.w * uLens.w));
  return vec4(q * min(1., max(length(p.xy), ${EDGE}) / max(length(q), .001)), p.zw * (d < 1e-9 ? 1. + uLens.z : 1.));
}
vec2 spot(vec4 o) { vec4 p = lens(o); float c = cos(uAngle), s = sin(uAngle); return uCam.xy + vec2(p.x * c - p.y * s, p.x * s + p.y * c) * uCam.z + p.zw * uCam.w; }
vec4 show(vec2 s) { return vec4(s.x / uWin.x * 2. - 1., 1. - s.y / uWin.y * 2., 0., 1.); }`;

/** One kind of thing, drawn many times. The numbers of each one can change at any moment. */
export class Layer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private data = new Map<string, THREE.InstancedBufferAttribute>();
  constructor(shape: THREE.BufferGeometry, readonly count: number, sizes: Record<string, number>, uniforms: Ink, vertex: string, fragment: string, order: number) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    geometry.setAttribute("position", shape.getAttribute("position"));
    geometry.instanceCount = count;
    let head = "";
    for (const [name, size] of Object.entries(sizes)) {
      const made = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * size), size).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, made);
      this.data.set(name, made);
      head += `attribute ${size === 1 ? "float" : `vec${size}`} ${name};\n`;
    }
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: `${PLACE}\n${head}${vertex}`, fragmentShader: `${HEAD}\n${fragment}`, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }
  set(name: string, i: number, ...values: number[]) {
    this.many(name, i, 1, values);
  }
  /** The same numbers for several in a row. */
  many(name: string, from: number, count: number, values: number[]) {
    const a = this.data.get(name)!;
    for (let k = from * a.itemSize, end = (from + count) * a.itemSize; k < end; k += a.itemSize) for (let j = 0; j < a.itemSize; j++) a.array[k + j] = values[j]!;
    a.needsUpdate = true;
  }
  close() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** A strip from 0 to 1 along x, and from -1 to 1 across. */
function strip(steps: number): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 2, steps, 1).translate(0.5, 0, 0);
}

/** Straight strokes: the figures, the net of circles and the scale on the rim. */
export const strokes = (count: number, uniforms: Ink, order: number, solid: boolean) =>
  new Layer(strip(1), count, { aA: 4, aB: 4, aPen: 2 }, uniforms, `
    varying float vSide, vHalf; varying vec2 vPen;
    void main() {
      vec2 a = spot(aA), b = spot(aB), along = b - a; float len = max(length(along), .001); along /= len;
      vHalf = aPen.y * uPen * .5; vPen = aPen; vSide = position.y * (vHalf + 1.);
      vec2 end = along * ${solid ? "vHalf * .8" : "0."} * (position.x * 2. - 1.);
      gl_Position = show(mix(a, b, position.x) + end + vec2(-along.y, along.x) * vSide);
      if (aPen.x < .004) gl_Position = vec4(2., 2., 2., 1.);
    }`, `
    varying float vSide, vHalf; varying vec2 vPen;
    void main() {
      float edge = clamp(vHalf + .5 - abs(vSide), 0., 1.) * min(1., vHalf * 2.);
      gl_FragColor = ${solid ? "vec4(mix(uDisc, uLine, vPen.x), edge)" : "vec4(uInk, vPen.x * edge)"};
    }`, order);

/** Links bend a little towards the middle, as on old charts. */
export const links = (count: number, uniforms: Ink, order: number) =>
  new Layer(strip(16), count, { aA: 4, aB: 4, aLine: 3 }, uniforms, `
    varying float vSide, vHalf, vAt; varying vec3 vLine;
    void main() {
      vec2 a = spot(aA), b = spot(aB), c = mix((a + b) * .5, uCam.xy, .14); float t = position.x, u = 1. - t;
      vec2 p = u * u * a + 2. * u * t * c + t * t * b, along = normalize(mix(c - a, b - c, t) + vec2(.0001));
      vHalf = mix(.36, .85, aLine.y) * uPen; vSide = position.y * (vHalf + 1.); vLine = aLine; vAt = aLine.z > .5 ? 1. - t : t;
      gl_Position = show(p + vec2(-along.y, along.x) * vSide);
      if (aLine.x < .004) gl_Position = vec4(2., 2., 2., 1.);
    }`, `
    varying float vSide, vHalf, vAt; varying vec3 vLine;
    void main() {
      if (vLine.y > .5 && vAt > uGrow) discard;
      float edge = clamp(vHalf + .5 - abs(vSide), 0., 1.) * min(1., vHalf * 2.);
      gl_FragColor = vec4(mix(uInk, uAccent, vLine.y), vLine.x * edge);
    }`, order);

/** What a star looks like. Numbers above 2 are its points. */
export const LOOK = { topic: 0, dot: 1, cluster: 2 } as const;
export const starLayer = (count: number, uniforms: Ink, order: number) =>
  new Layer(new THREE.PlaneGeometry(2, 2), count, { aAt: 4, aTint: 3, aLook: 4 }, uniforms, `
    varying vec2 vP; varying vec3 vTint; varying vec4 vLook; varying float vSize;
    void main() {
      float reach = mix(1.5, aLook.y > 6. ? 4.6 : 3.4, uNight); vSize = max(.9, aLook.x * uMag * (1. + aLook.w * .3)); vP = position.xy * reach * vec2(1., -1.); vTint = aTint; vLook = aLook;
      gl_Position = show(spot(aAt) + position.xy * vec2(1., -1.) * reach * vSize);
      if (aLook.z < .004) gl_Position = vec4(2., 2., 2., 1.);
    }`, `
    varying vec2 vP; varying vec3 vTint; varying vec4 vLook; varying float vSize;
    /** How far a point is outside a star with n tips. */
    float star(vec2 p, float n, float inner) {
      float a = 3.14159265 / n, t = abs(mod(atan(p.x, -p.y) + a, 2. * a) - a); vec2 f = length(p) * vec2(cos(t), sin(t)), e = inner * vec2(cos(a), sin(a)) - vec2(1., 0.);
      return (e.y * (f.x - 1.) - e.x * f.y) / length(e);
    }
    float fill(float d) { return clamp(.5 - d * vSize, 0., 1.); }
    void main() {
      float len = length(vP), n = vLook.y, a; vec3 colour = vTint;
      if (n < .5) a = max(fill(len - .62), fill(abs(len - 1.08) - .09)); // a topic: a dot in a ring
      else if (n < 1.5) a = fill(len - .8);
      else if (n < 2.5) { float t = fract(atan(vP.y, vP.x) / 6.2831853 * 12.) - .5; a = max(fill(len - .34), fill(length(vec2(t * .5236 * len, len - 1.05)) - .15)); } // a cluster: a ring of dots
      else a = fill(star(vP / 1.2, n, n > 12. ? .62 : n > 6.5 ? .5 : .42) * 1.2);
      if (n > 6.5) colour = mix(colour, uDisc, fill(len - .27));
      if (uNight > .5) {
        float glow = exp(-len * 1.55) * .62 * smoothstep(${"4.6"}, 1.5, len);
        if (n > 2.5 && n != 5.) {
          float ray = max(fill(star(vP / (n > 6.5 ? 3.1 : 2.), 4., .1) * (n > 6.5 ? 3.1 : 2.)), fill(star(vec2(vP.x + vP.y, vP.y - vP.x) * .7071 / 1.5, 4., .2) * 1.5)); a = max(ray, fill(len - .62)); colour = mix(vTint, vec3(1., .995, .96), max(fill(len - .5), smoothstep(1.4, .3, len) * .7));
        } else if (n == 1. || n == 5.) colour = mix(vTint, vec3(1.), smoothstep(.9, .1, len) * .75);
        a = max(a, glow);
      }
      gl_FragColor = vec4(colour, a * vLook.z);
    }`, order);

/** The bodies of the figures, taken from one sheet. */
export const fills = (count: number, uniforms: Ink, sheet: THREE.Texture, columns: number, rows: number, order: number) =>
  new Layer(new THREE.PlaneGeometry(1, 1), count, { aAt: 4, aCell: 3 }, { ...uniforms, uSheet: { value: sheet } }, `
    varying vec2 vUv; varying float vOn;
    void main() { vUv = (aCell.xy + position.xy + .5) / vec2(${columns}., ${rows}.); vOn = aCell.z; gl_Position = show(spot(aAt + vec4(0., 0., position.x, -position.y))); }`, `
    uniform sampler2D uSheet; varying vec2 vUv; varying float vOn;
    void main() { gl_FragColor = vec4(uWash, texture2D(uSheet, vUv).r * vOn); }`, order);

/** Names of the themes, bent along the rim. In the lower half they run the other way, so they are never upside down. */
export const ribbons = (count: number, uniforms: Ink, sheet: THREE.Texture, order: number) =>
  new Layer(strip(24), count, { aArc: 4, aCell: 4 }, { ...uniforms, uSheet: { value: sheet } }, `
    varying vec2 vUv; varying float vOn;
    void main() {
      float flip = sin(aArc.x + uAngle) > .12 ? -1. : 1., t = aArc.x + uAngle + (position.x - .5) * 2. * aArc.y * flip, r = aArc.z + position.y * aArc.w * flip;
      vUv = vec2(position.x * aCell.x, mix(aCell.y, aCell.z, position.y * .5 + .5)); vOn = aCell.w;
      gl_Position = show(uCam.xy + vec2(cos(t), sin(t)) * r * uCam.z);
    }`, `
    uniform sampler2D uSheet; varying vec2 vUv; varying float vOn;
    void main() { gl_FragColor = vec4(uInk, texture2D(uSheet, vUv).r * vOn); }`, order);

/** The disc itself, with a soft shadow around it. */
export const disc = (uniforms: Ink, sheet: THREE.Texture) =>
  new Layer(new THREE.PlaneGeometry(2, 2), 1, { aOne: 1 }, { ...uniforms, uSheet: { value: sheet } }, `
    varying vec2 vP;
    void main() { vP = position.xy * (1.2 + aOne * 0.); gl_Position = show(spot(vec4(vP, 0., 0.))); }`, `
    uniform sampler2D uSheet; varying vec2 vP;
    void main() {
      float d = length(vP), edge = clamp((1. - d) * uCam.z + .5, 0., 1.), away = max(0., d - .985);
      vec4 shade = vec4(uShade.rgb, uShade.a * exp(-away * away * 420.));
      gl_FragColor = mix(shade, vec4(texture2D(uSheet, vP * vec2(.5, -.5) + .5).rgb, 1.), edge);
    }`, 0);
