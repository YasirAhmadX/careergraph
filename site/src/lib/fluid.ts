/**
 * Colours that flow behind the pointer.
 * Adapted from WebGL Fluid Simulation by Pavel Dobryakov (MIT, see THIRD_PARTY.md).
 * It stops drawing when the pointer rests, so an idle page costs nothing.
 */

const SIM_SIZE = 128;
const DYE_SIZE = 640;
const PRESSURE_STEPS = 16;
const REST_AFTER = 8000;
/** Blue, violet, pink, orange, mint. Kept faint so text stays readable on top. */
const COLOURS = [[0.04, 0.2, 0.44], [0.24, 0.1, 0.44], [0.38, 0.1, 0.22], [0.46, 0.21, 0.05], [0.05, 0.33, 0.22]] as const;

const VERTEX = `
precision highp float;
attribute vec2 position;
uniform vec2 texel;
varying vec2 uv, l, r, t, b;
void main() {
  uv = position * 0.5 + 0.5;
  l = uv - vec2(texel.x, 0.0); r = uv + vec2(texel.x, 0.0);
  t = uv + vec2(0.0, texel.y); b = uv - vec2(0.0, texel.y);
  gl_Position = vec4(position, 0.0, 1.0);
}`;
const HEAD = "precision highp float; varying vec2 uv, l, r, t, b;";
const SHADERS = {
  splat: `uniform sampler2D target; uniform float aspect, radius; uniform vec3 colour; uniform vec2 point;
    void main() { vec2 p = uv - point; p.x *= aspect;
      gl_FragColor = vec4(texture2D(target, uv).xyz + exp(-dot(p, p) / radius) * colour, 1.0); }`,
  advect: `uniform sampler2D velocity, source; uniform vec2 texel2; uniform float dt, fade;
    void main() { vec2 from = uv - dt * texture2D(velocity, uv).xy * texel2;
      gl_FragColor = texture2D(source, from) / (1.0 + fade * dt); }`,
  divergence: `uniform sampler2D velocity;
    void main() { float L = texture2D(velocity, l).x, R = texture2D(velocity, r).x, T = texture2D(velocity, t).y, B = texture2D(velocity, b).y;
      vec2 C = texture2D(velocity, uv).xy;
      if (l.x < 0.0) L = -C.x; if (r.x > 1.0) R = -C.x; if (t.y > 1.0) T = -C.y; if (b.y < 0.0) B = -C.y;
      gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0); }`,
  curl: `uniform sampler2D velocity;
    void main() { gl_FragColor = vec4(0.5 * (texture2D(velocity, r).y - texture2D(velocity, l).y - texture2D(velocity, t).x + texture2D(velocity, b).x), 0.0, 0.0, 1.0); }`,
  vorticity: `uniform sampler2D velocity, curl; uniform float strength, dt;
    void main() { float L = texture2D(curl, l).x, R = texture2D(curl, r).x, T = texture2D(curl, t).x, B = texture2D(curl, b).x, C = texture2D(curl, uv).x;
      vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
      force = force / (length(force) + 0.0001) * strength * C; force.y *= -1.0;
      gl_FragColor = vec4(clamp(texture2D(velocity, uv).xy + force * dt, -1000.0, 1000.0), 0.0, 1.0); }`,
  pressure: `uniform sampler2D pressure, divergence;
    void main() { gl_FragColor = vec4((texture2D(pressure, l).x + texture2D(pressure, r).x + texture2D(pressure, b).x + texture2D(pressure, t).x - texture2D(divergence, uv).x) * 0.25, 0.0, 0.0, 1.0); }`,
  project: `uniform sampler2D pressure, velocity;
    void main() { vec2 v = texture2D(velocity, uv).xy - vec2(texture2D(pressure, r).x - texture2D(pressure, l).x, texture2D(pressure, t).x - texture2D(pressure, b).x);
      gl_FragColor = vec4(v, 0.0, 1.0); }`,
  scale: `uniform sampler2D target; uniform float value; void main() { gl_FragColor = value * texture2D(target, uv); }`,
  show: `uniform sampler2D dye; void main() { vec3 c = min(texture2D(dye, uv).rgb, 0.42); gl_FragColor = vec4(c, max(c.r, max(c.g, c.b))); }`,
};
type Name = keyof typeof SHADERS;

interface Target { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }
interface Pair { read: Target; write: Target; swap(): void }

/** Starts the effect and returns a function that stops it. Does nothing without WebGL 2. */
export function startFluid(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext("webgl2", { alpha: true, depth: false, stencil: false, antialias: false });
  if (!context?.getExtension("EXT_color_buffer_float")) return () => undefined;
  const gl = context;

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const programs = new Map<Name, { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }>();
  for (const [name, source] of Object.entries(SHADERS) as [Name, string][]) {
    const program = gl.createProgram()!;
    gl.attachShader(program, vertex);
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, HEAD + source));
    gl.bindAttribLocation(program, 0, "position");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return () => undefined;
    const known = new Map<string, WebGLUniformLocation | null>();
    const at = (key: string) => {
      if (!known.has(key)) known.set(key, gl.getUniformLocation(program, key));
      return known.get(key) ?? null;
    };
    programs.set(name, { program, at });
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  const size = () => {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
  };
  size();
  const fit = (short: number): [number, number] => {
    const ratio = canvas.width / Math.max(1, canvas.height);
    return ratio > 1 ? [Math.round(short * ratio), short] : [short, Math.round(short / ratio)];
  };
  const target = ([width, height]: [number, number], internal: number, format: number): Target => {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, gl.HALF_FLOAT, null);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, width, height };
  };
  const pair = (at: [number, number], internal: number, format: number): Pair => {
    const p: Pair = { read: target(at, internal, format), write: target(at, internal, format), swap() { [p.read, p.write] = [p.write, p.read]; } };
    return p;
  };
  const dye = pair(fit(DYE_SIZE), gl.RGBA16F, gl.RGBA);
  const velocity = pair(fit(SIM_SIZE), gl.RG16F, gl.RG);
  const pressure = pair(fit(SIM_SIZE), gl.R16F, gl.RED);
  const divergence = target(fit(SIM_SIZE), gl.R16F, gl.RED);
  const curl = target(fit(SIM_SIZE), gl.R16F, gl.RED);

  /** Runs one shader. Numbers, vectors and textures are passed by uniform name. */
  function draw(name: Name, to: Target | null, values: Record<string, number | readonly number[] | Target>) {
    const { program, at } = programs.get(name)!;
    gl.useProgram(program);
    let unit = 0;
    const from = Object.values(values).find((v): v is Target => typeof v === "object" && "texture" in v);
    if (from) gl.uniform2f(at("texel"), 1 / from.width, 1 / from.height);
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === "number") gl.uniform1f(at(key), value);
      else if ("texture" in value) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value.texture);
        gl.uniform1i(at(key), unit++);
      } else if (value.length === 2) gl.uniform2fv(at(key), [...value]);
      else gl.uniform3fv(at(key), [...value]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.buffer ?? null);
    gl.viewport(0, 0, to?.width ?? canvas.width, to?.height ?? canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function splat(x: number, y: number, dx: number, dy: number, colour: readonly number[], radius = 0.0022) {
    const shape = { aspect: canvas.width / canvas.height, point: [x, y], radius };
    draw("splat", velocity.write, { target: velocity.read, ...shape, colour: [dx, dy, 0] });
    velocity.swap();
    draw("splat", dye.write, { target: dye.read, ...shape, colour });
    dye.swap();
  }

  function step(dt: number) {
    draw("curl", curl, { velocity: velocity.read });
    draw("vorticity", velocity.write, { velocity: velocity.read, curl, strength: 4, dt });
    velocity.swap();
    draw("divergence", divergence, { velocity: velocity.read });
    draw("scale", pressure.write, { target: pressure.read, value: 0.2 });
    pressure.swap();
    for (let i = 0; i < PRESSURE_STEPS; i++) {
      draw("pressure", pressure.write, { pressure: pressure.read, divergence });
      pressure.swap();
    }
    draw("project", velocity.write, { pressure: pressure.read, velocity: velocity.read });
    velocity.swap();
    const texel2 = [1 / velocity.read.width, 1 / velocity.read.height];
    draw("advect", velocity.write, { velocity: velocity.read, source: velocity.read, texel2, dt, fade: 0.9 });
    velocity.swap();
    draw("advect", dye.write, { velocity: velocity.read, source: dye.read, texel2, dt, fade: 0.6 });
    dye.swap();
    draw("show", null, { dye: dye.read });
  }

  let frame = 0;
  let before = 0;
  let touched = 0;
  const loop = (now: number) => {
    step(Math.min((now - before) / 1000, 0.033));
    before = now;
    if (now - touched < REST_AFTER) frame = requestAnimationFrame(loop);
    else {
      frame = 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  };
  const wake = () => {
    touched = performance.now();
    if (!frame) {
      before = touched;
      frame = requestAnimationFrame(loop);
    }
  };

  let last: { x: number; y: number } | undefined;
  let turn = 0;
  const colour = () => COLOURS[Math.floor(turn++ / 14) % COLOURS.length]!;
  const move = (event: PointerEvent) => {
    const x = event.clientX / canvas.clientWidth;
    const y = 1 - event.clientY / canvas.clientHeight;
    if (last) splat(x, y, (x - last.x) * 5000, (y - last.y) * 5000, colour());
    last = { x, y };
    wake();
  };
  // A few swirls to open with, so the page has colour before anyone moves.
  COLOURS.forEach((c, i) => {
    const angle = (i / COLOURS.length) * Math.PI * 2 + 0.6;
    const [x, y] = [0.5 + Math.cos(angle) * 0.2, 0.52 + Math.sin(angle) * 0.26];
    splat(x, y, Math.sin(angle) * 900, -Math.cos(angle) * 900, c.map((v) => v * 2.6), 0.014);
  });
  wake();

  addEventListener("pointermove", move, { passive: true });
  addEventListener("resize", size);
  return () => {
    cancelAnimationFrame(frame);
    removeEventListener("pointermove", move);
    removeEventListener("resize", size);
  };
}
