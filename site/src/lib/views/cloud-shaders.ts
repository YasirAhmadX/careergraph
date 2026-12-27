/**
 * Shaders of the glass cloud. Every node is one flat square. Its shader follows a ray of light through a glass ball, a bead,
 * a gem or a block, so edges are smooth at any size and all nodes are drawn in one go. Links are curved ribbons, also drawn
 * in one go.
 */

// Light is added up in linear values and turned into screen colours before anything is made see-through.
const SCREEN = "vec3 screen(vec3 c) { c = max(c, 0.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }";

export const WIRE_VERTEX = `
attribute vec3 aA, aB, aCa, aCb, aS; uniform float uNear, uFar, uPx; varying vec3 vCol; varying float vT, vSide, vA, vFog, vFlow, vSeed;
void main() {
  float t = position.x; vec3 mid = (aA + aB) * .5; vec3 c = mid * .8 + vec3(0., 10., 0.) * sin(aS.z * 40.);
  vec3 p = mix(mix(aA, c, t), mix(c, aB, t), t), d = 2. * mix(c - aA, aB - c, t);
  vec4 v = viewMatrix * vec4(p, 1.); vec3 dv = mat3(viewMatrix) * d;
  float w = clamp(mix(1.5, .55, t) * (1. + aS.y * .4), uPx * -v.z * .55, uPx * -v.z * mix(1.9, 1.1, t));
  vec2 n = normalize(vec2(-dv.y, dv.x) + 1e-5); v.xy += n * position.y * w;
  vCol = mix(aCa, aCb, smoothstep(.1, .9, t)); vT = t; vSide = position.y; vA = aS.x; vFlow = aS.y; vSeed = aS.z;
  vFog = smoothstep(uNear, uFar, -v.z); gl_Position = projectionMatrix * v;
}`;

export const WIRE_FRAGMENT = `
${SCREEN} uniform float uTime, uDark; uniform vec3 uPaper; varying vec3 vCol; varying float vT, vSide, vA, vFog, vFlow, vSeed;
void main() {
  float edge = 1. - smoothstep(.55, 1., abs(vSide));
  float run = fract(vT * .9 - uTime * .22 + vSeed * 7.), pulse = smoothstep(.82, .97, run) * (1. - smoothstep(.97, 1., run));
  float a = edge * vA * (1. - vFog * .75);
  vec3 c = mix(vCol, uPaper, vFog * .5);
  float glow = pulse * vFlow * edge;
  vec3 bright = mix(vCol * .8, vec3(1.), uDark * .75);
  a = min(1., a + glow * .8);
  gl_FragColor = vec4(screen(mix(c, bright, glow)) * a, a * mix(1., .6, uDark * glow));
}`;

export const BALL_VERTEX = `
attribute vec4 aP, aC; attribute vec2 aK; uniform float uNear, uFar; varying vec3 vC, vP; varying vec2 vQ; varying float vR, vFog; varying vec4 vCol; varying vec2 vK;
void main() {
  vec4 c = viewMatrix * vec4(aP.xyz, 1.); vC = c.xyz; vR = aP.w; vQ = position.xy * 2.1; vP = c.xyz + vec3(vQ * vR, 0.);
  vCol = aC; vK = aK; vFog = smoothstep(uNear, uFar, -c.z); gl_Position = projectionMatrix * vec4(vP, 1.);
}`;

export const BALL_FRAGMENT = `
${SCREEN} uniform float uDark; uniform vec3 uPaper; varying vec3 vC, vP; varying vec2 vQ; varying float vR, vFog; varying vec4 vCol; varying vec2 vK;
const vec3 SUN = vec3(-.42, .78, .46);
float box(vec2 p, vec2 at, vec2 half_, float soft) { vec2 d = abs(p - at) - half_; return (1. - smoothstep(-soft, soft, d.x)) * (1. - smoothstep(-soft, soft, d.y)); }
// The room around the glass: a window overhead, a strip of light at each side.
vec3 room(vec3 d) {
  vec3 day = mix(vec3(.50, .56, .68), vec3(.93, .955, 1.), smoothstep(-.75, .45, d.y));
  vec3 night = mix(vec3(.010, .014, .035), vec3(.075, .105, .20), smoothstep(-.7, .8, d.y));
  vec3 c = mix(day, night, uDark);
  if (d.y > .05) c += box(d.xz / d.y, vec2(-.55, .45), vec2(.52, .40), .10) * mix(1.5, 1.25, uDark);
  float side = smoothstep(.55, .75, abs(d.x)) * (1. - smoothstep(.12, .42, abs(d.y - .1)));
  return c + side * mix(vec3(.18), d.x < 0. ? vec3(.10, .30, .75) : vec3(.60, .16, .48), uDark);
}
float fres(float c) { return .04 + .96 * pow(1. - clamp(c, 0., 1.), 5.); }
vec3 satin(vec3 n, vec3 rd, vec3 col) {
  float l = clamp(dot(n, SUN) * .5 + .5, 0., 1.), f = fres(dot(n, -rd));
  vec3 shade = mix(col * mix(.34, .20, uDark), col * mix(1.22, 1.12, uDark) + mix(.02, .05, uDark), pow(l, 1.4));
  shade += col * pow(1. - max(dot(n, -rd), 0.), 2.5) * mix(.10, .5, uDark);
  return shade + room(reflect(rd, n)) * f * .7 + pow(max(dot(reflect(rd, n), SUN), 0.), 38.) * .5;
}
vec4 glass(vec3 n, vec3 rd, vec3 col, float core) {
  float c = dot(n, -rd), f = fres(c); vec3 q = refract(rd, n, .74);
  float b = dot(n, q), k = b * b - 1. + core * core; vec3 inside; float a;
  vec3 far = n - q * 2. * b, out_ = refract(q, -far, 1.32); if (dot(out_, out_) < .1) out_ = reflect(q, -far);
  float thick = -b; // 1 in the middle, 0 at the rim
  vec3 tint = mix(vec3(1.), col, mix(.34, .55, uDark));
  inside = room(out_) * tint;
  // Light gathers at the bottom of a glass ball.
  inside += col * pow(max(dot(far, vec3(.3, -.85, .35)), 0.), 5.) * mix(.55, .9, uDark);
  a = mix(.36, .30, uDark) + pow(1. - c, 2.2) * .6;
  if (core > 0. && k > 0.) {
    vec3 hit = (n + q * (-b - sqrt(k))) / core;
    float rim = smoothstep(0., .035, k);
    inside = mix(inside, satin(hit, q, col), rim); a = mix(a, 1., rim);
  }
  inside = mix(inside, col * mix(.62, .85, uDark), pow(1. - c, 2.6) * mix(.6, .45, uDark));
  vec3 r = room(reflect(rd, n)); float shine = max(max(r.r, max(r.g, r.b)) - 1., 0.);
  vec3 o = inside * (1. - f) + r * f * 1.1 + shine * .55;
  return vec4(o, clamp(a + f + shine * .6, 0., 1.));
}
mat3 turn() { return mat3(viewMatrix) * mat3(.80, .36, -.48, -.48, .86, -.16, .36, .36, .86); }
// A cube has three pairs of faces and an octahedron four; both are found with the same few lines.
vec4 facets(vec3 rd, vec3 col, bool gem) {
  mat3 m = turn(); vec3 ro = -vC / vR * m, d = rd * m; ro += d * dot(vC, rd) / vR; // start at the point closest to the middle
  vec3 ax[4]; float h; int count = gem ? 4 : 3;
  if (gem) { ax[0] = vec3(.577, .577, .577); ax[1] = vec3(-.577, .577, .577); ax[2] = vec3(.577, -.577, .577); ax[3] = vec3(.577, .577, -.577); h = .66; }
  else { ax[0] = vec3(1, 0, 0); ax[1] = vec3(0, 1, 0); ax[2] = vec3(0, 0, 1); ax[3] = vec3(0); h = .70; }
  float tn = -9., tf = 9.;
  for (int i = 0; i < 4; i++) { if (i >= count) break; float dn = dot(ax[i], d), o = dot(ax[i], ro); dn = abs(dn) < 1e-4 ? 1e-4 : dn; float s = abs(h / dn), mid = -o / dn; tn = max(tn, mid - s); tf = min(tf, mid + s); }
  float cover = step(tn, tf); if (cover < .5) return vec4(0.);
  vec3 p = ro + d * tn, p2 = ro + d * tf, n = vec3(0.), n2 = vec3(0.);
  for (int i = 0; i < 4; i++) { if (i >= count) break; float e = dot(ax[i], p) / h, e2 = dot(ax[i], p2) / h; n += ax[i] * sign(e) * pow(abs(e), 26.); n2 += ax[i] * sign(e2) * pow(abs(e2), 26.); }
  n = m * normalize(n); n2 = m * normalize(n2);
  if (!gem) return vec4(satin(n, rd, col), cover);
  float f = fres(dot(n, -rd)); vec3 back = reflect(refract(rd, n, .66), -n2);
  vec3 o = col * (.35 + .75 * room(back)) + col * .25 * max(dot(n, SUN), 0.) + room(reflect(rd, n)) * (f + .07);
  return vec4(o, cover * .94);
}
void main() {
  vec3 rd = normalize(vP), col = vCol.rgb; float b = dot(vC, rd), d = length(vC - b * rd) / vR;
  float blur = vFog * vFog * .16, px = fwidth(d), show = vCol.a * (1. - vFog * .55); vec4 o = vec4(0.);
  if (vK.x > 8.) {
    // Dust glows by night. By day it is a bright mote with a thin edge of shade, or it would vanish against the light.
    float glow = (1. - smoothstep(.2, 1., d)) * vCol.a, by = min(1., vCol.a * 4.6);
    float white = max(1. - smoothstep(.34, .56, d), (1. - smoothstep(.2, 1., d)) * .5) * by, shade = smoothstep(.36, .6, d) * (1. - smoothstep(.6, 1., d)) * .14 * by * (1. - white);
    gl_FragColor = mix(vec4(vec3(white) + vec3(.36, .45, .70) * shade, white + shade), vec4(screen(col) * glow, 0.), uDark); return;
  }
  if (vK.x > 2.5) { vec3 ax_ = dFdx(vP), ay_ = dFdy(vP); vec4 sum = vec4(0.);
    for (int i = 0; i < 4; i++) { vec2 j = i == 0 ? vec2(-.375, .125) : i == 1 ? vec2(.125, .375) : i == 2 ? vec2(.375, -.125) : vec2(-.125, -.375); vec4 one = facets(normalize(vP + ax_ * j.x + ay_ * j.y), col, vK.x < 3.5); sum += vec4(one.rgb * one.a, one.a); }
    o = vec4(sum.rgb / max(sum.a, 1e-3), sum.a / 4.); }
  else {
    float cover = 1. - smoothstep(1. - px - blur, 1. + px * .4 + blur, d);
    if (cover > 0.) {
      float e = min(d, .9995); vec3 n = normalize((rd * b - vC) / vR / max(d, 1e-4) * e - rd * sqrt(1. - e * e));
      o = vK.x < .5 ? glass(n, rd, col, .56) : vK.x < 1.5 ? vec4(satin(n, rd, col), 1.) : glass(n, rd, col, 0.);
      o.a *= cover;
    }
  }
  o.rgb = mix(o.rgb, uPaper, vFog * .5);
  vec4 done = vec4(screen(o.rgb) * o.a, o.a); vec3 hue = screen(col);
  // A soft shadow below by day, a glow around by night.
  float under = 1. - smoothstep(.45, 1.75, length(vQ - vec2(.12, -.38))), halo = 1. - smoothstep(.7, 2.05, length(vQ));
  float rest = 1. - o.a;
  vec4 day = vec4(mix(hue, vec3(.20, .26, .45), .5), 1.) * under * under * .26;
  vec4 night = vec4(hue * halo * halo * (.20 + vK.y * .35), 0.);
  vec4 light_ = vec4(hue, 1.) * halo * halo * .5 * vK.y;
  done += mix(day + light_ * (1. - day.a), night, uDark) * rest;
  gl_FragColor = done * show;
}`;
