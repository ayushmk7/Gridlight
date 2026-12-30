// Roads, pavements and ground of the city's near tiles: the look of what js/streetmesh.js cut out in the worker. One mesh a tile, one program (and one more for tiles with station stairs).
// Asphalt, flags, puddles, snow and worn paint are ground.js's own texts; here they get the frame of each street instead of one grid for the whole town. Lines, crossings and arrows are drawn by the road itself.
//   ctx.streets = { mesh(t, d, pixels), repaint(t, d), drop(street), groundY(x, z) }, called by world.js.  ctx.holes: Vector4[40], pairs [x, z, half x, half z], [cos, sin, 1 if in use, -]: 12 station stairs, then 8 open cuts and portals (underground.js)
import * as THREE from 'three';
import { TILE } from './worldfile.js';
import { SIZE, CURB, WHAT } from './streetmesh.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { ROAD } from './signals.js';
import { DRY_GLSL, HOLES_GLSL, MIRROR_GLSL, RIPPLE_GLSL, WAVES_GLSL, ROAD_GLSL, SURFACE_GLSL, WET_GLSL, WET_LIGHT_GLSL, SNOW_LIGHT_GLSL, PAINT_GLSL, OVERCAST, mirrorUniforms } from './ground.js';
import { TURF_GLSL } from './park.js';

const f = v => v.toFixed(3), is = k => `what == ${WHAT[k]}`;
// The mirror is one plane, laid through the street in view (reflection.js). mirrorHere: how well it fits this very spot; elsewhere ssr.js takes over.
const here = s => s.replace('uniform float uMirrorOn;', '').replaceAll('uMirrorOn', 'mirrorHere');

const VERT = [['#include <common>', 'attribute float aWhat; attribute vec2 aSlope; attribute vec3 aFrame, aSpec; flat varying float vWhat; flat varying vec3 vSpec; varying vec3 vFrame, vAbs; varying vec2 vAt, vTilt; varying float vUp;'],
  ['#include <beginnormal_vertex>', 'objectNormal = vec3(aSlope.x, sqrt(max(1.0 - dot(aSlope, aSlope), 0.0)), aSlope.y);'],
  ['#include <begin_vertex>', `vWhat = aWhat; vSpec = aSpec / vec3(64.0, 1.0, 16384.0); vFrame = aFrame / vec3(64.0, 32.0, 32.0); vUp = aSpec.z / 1024.0; vAt = position.xz / ${f(64 * TILE)} + 0.5; vTilt = objectNormal.y > 0.2 ? aSlope / objectNormal.y : vec2(0.0); vAbs = (modelMatrix * vec4(position, 1.0)).xyz;`]];

const PARS = `
flat varying float vWhat; flat varying vec3 vSpec; varying vec3 vFrame, vAbs; varying vec2 vAt, vTilt; varying float vUp;
uniform sampler2D uKerb, uClass, uLamps; uniform highp sampler2D uTop; uniform vec3 uTopAt; uniform vec2 uOrigin; uniform vec3 uMirrorPlane; uniform float uAlive, uMirrorOn;
float mirrorHere = 0.0, gGloss = 0.0, vKind = 0.0, vS = 0.0; vec4 vRoad = vec4(0.0), vHalf = vec4(0.0); vec2 vL = vec2(0.0), vXZ = vec2(0.0), vPD = vec2(0.0); vec3 vW = vec3(0.0), vN = vec3(0.0, 1.0, 0.0); // what ground.js's texts read from their varyings
`;
const GRIT = `vec3 grit(vec2 p, float n) { // two turned layers: one alone shows its squares. Before the lens, where a stone would be a blot of twenty pixels, its own finer grain
  vec3 g = 0.5 * (noiseSlope2(mat2(0.8, 0.6, -0.6, 0.8) * p * n) + noiseSlope2(mat2(0.96, -0.28, 0.28, 0.96) * p * n * 1.7)); float k = 1.0 - smoothstep(0.03, 0.10, gPx * n);
  return k > 0.0 ? mix(g, 0.35 * g + 0.325 * (noiseSlope2(mat2(0.6, 0.8, -0.8, 0.6) * p * n * 4.3) + noiseSlope2(mat2(0.38, -0.925, 0.925, 0.38) * p * n * 7.1)), k) : g; }
`;
export const SMOOTH = `vec4 smoothClass(vec2 uv) { // B-spline in four taps: a slanting edge comes out straight and not in waves
  vec2 size = vec2(textureSize(uClass, 0)), p = uv * size - 0.5, f = fract(p), i = p - f, g = 1.0 - f, w0 = g * g * g / 6.0, w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f), w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3, a = w0 + w1, b = w2 + w3, s = (i - 0.5 + w1 / a) / size, t = (i + 1.5 + w3 / b) / size;
  return (textureLod(uClass, s, 0.0) * a.x + textureLod(uClass, vec2(t.x, s.y), 0.0) * b.x) * a.y + (textureLod(uClass, vec2(s.x, t.y), 0.0) * a.x + textureLod(uClass, t, 0.0) * b.x) * b.y;
}
`;
const LOOKS = `
${SMOOTH}float painted(float x, float d) { return floor(x) * d + min(fract(x), d); }
float dashes(float x, float period, float duty) { x /= period; float w = max(fwidth(x), 1e-4); return (painted(x + w * 0.5, duty) - painted(x - w * 0.5, duty)) / w; }
float band(float x, float lo, float hi, float px) { return clamp(min(x - lo, hi - x) / px + 0.5, 0.0, 1.0) * min(1.0, (hi - lo) / px); }
void stroke(inout vec4 o, vec3 c, float a) { if (a > o.a) o = vec4(c, a); }
const vec3 WHITE = vec3(0.775, 0.755, 0.70), YELLOW = vec3(0.745, 0.362, 0.0116);
// Lines of a street. c: metres from the middle of the lanes, a, b: to the crossings at its ends, edge: to the kerb. The offsets are those of signals.js.
vec4 lines(int bits, float c, float a, float b, float w, float edge, float px) {
  vec4 o = vec4(WHITE, 0.0); float n = float(bits & 7), split = float((bits >> 3) & 7), lane = w / n, q = c / lane + 0.5 * n, i = floor(q + 0.5), d = (q - i) * lane, middle = (split - 0.5 * n) * lane, dash = dashes(a, 12.0, 0.25), bars = dashes(c + 200.0, 1.2, 0.5); int ma = (bits >> 6) & 3, mb = (bits >> 8) & 3;
  float clear_ = (ma > 0 ? clamp((a - ${f(ROAD.stop)}) / px, 0.0, 1.0) : 1.0) * (mb > 0 ? clamp((b - ${f(ROAD.stop)}) / px, 0.0, 1.0) : 1.0); bool both = split > 0.5 && split < n - 0.5;
  if (both && abs(i - split) < 0.5) { if ((bits & 16384) != 0) stroke(o, YELLOW, max(lineCover(abs(d - 0.14), 0.06, px), lineCover(abs(d + 0.14), 0.06, px)) * clear_); }
  else if (i > 0.5 && i < n - 0.5) stroke(o, WHITE, lineCover(abs(d), 0.06, px) * dash * clear_);
  if ((bits & 1024) != 0) stroke(o, WHITE, lineCover(abs(c + 0.5 * w), 0.06, px) * clear_); if ((bits & 2048) != 0) stroke(o, WHITE, lineCover(abs(c - 0.5 * w), 0.06, px) * clear_);
  if ((bits & 4096) != 0) { float side = split > n - 0.5 ? -1.0 : 1.0, k = c * side - 0.5 * w; if ((bits & 8192) != 0) stroke(o, vec3(0.045, 0.21, 0.10), 0.85 * band(k, 0.15, 1.6, px) * clear_); stroke(o, WHITE, max(lineCover(abs(k), 0.075, px), lineCover(abs(k - 1.7), 0.05, px)) * clear_); }
  float over = abs(c) - 0.5 * w - ((bits & (c < 0.0 ? 1024 : 2048)) != 0 ? 2.6 : 0.3), from = c < 0.0 == split > n - 0.5 && (bits & 4096) != 0 ? 1.7 : 0.0; // a road wider than its lanes and parked cars: hatched up to the kerb
  if (over + edge > 1.6 + from && min(a, b) > 9.0) stroke(o, WHITE, 0.8 * band(over - from, 0.0, 50.0, px) * clamp((edge - 0.3) / px + 0.5, 0.0, 1.0) * dashes(a + abs(c), 3.0, 0.08));
  for (int end = 0; end < 2; end++) {
    int m = end == 0 ? ma : mb; float e = end == 0 ? a : b; if (m == 0 || e > 16.0) continue; float in_ = clamp((edge - 0.3) / px + 0.5, 0.0, 1.0);
    if (m != 2) stroke(o, WHITE, band(e, ${f(ROAD.crossNear)}, ${f(ROAD.crossFar)}, px) * bars * in_); else stroke(o, WHITE, max(band(e, 0.6, 0.9, px), band(e, 3.5, 3.8, px)) * in_);
    float lo = end == 0 ? -0.5 * w : middle, hi = end == 0 ? middle : 0.5 * w; if (hi - lo < 0.5) continue; // nobody comes this way
    if (m < 3) stroke(o, WHITE, band(e, ${f(ROAD.stop - 0.225)}, ${f(ROAD.stop + 0.225)}, px) * band(c, lo + 0.2, hi - 0.2, px));
    if (m == 1 && n > 1.5 && c > lo && c < hi) { float x = abs((fract(q) - 0.5) * lane); stroke(o, WHITE, max(band(e, 10.3, 12.6, px) * lineCover(x, 0.07, px), clamp((min((e - 9.0) * 0.30, 10.4 - e) - x) / px + 0.5, 0.0, 1.0) * step(9.0, e) * step(e, 10.5))); } // arrow
  }
  return o;
}
// Lines of play. p: metres from the middle of the ground, h: its half sides.
float court(vec2 p, vec2 h, float px) { // basketball, as many side by side as there is room for
  vec2 M = h.x > 15.0 ? vec2(31.0, 17.5) : h * 1.9, n = max(floor(2.0 * h / M), 1.0), q = p / (2.0 * h) + 0.5; q = abs((fract(q * n) - 0.5) * 2.0 * h / n); vec2 s = min(vec2(14.0, 7.5), h / n - 0.8);
  float o = max(lineCover(abs(q.x - s.x), 0.03, px) * step(q.y, s.y), lineCover(abs(q.y - s.y), 0.03, px) * step(q.x, s.x)), end = s.x - q.x; if (s.x < 8.0) return o;
  o = max(o, max(lineCover(q.x, 0.03, px) * step(q.y, s.y), lineCover(abs(length(q) - 1.8), 0.03, px))); o = max(o, max(lineCover(abs(q.y - 2.45), 0.03, px) * step(0.0, end) * step(end, 5.8), lineCover(abs(end - 5.8), 0.03, px) * step(q.y, 2.45)));
  return max(o, lineCover(abs(length(vec2(end - 1.5, q.y)) - 6.75), 0.03, px) * step(1.5, end) * step(q.y, s.y));
}
float pitch(vec2 p, vec2 h, float px) { // football, where there is room for it
  vec2 s = min(h - 2.5, vec2(52.0, 34.0)), q = abs(p); if (s.x < 24.0 || s.y < 14.0) return 0.0; float o = max(lineCover(abs(q.x - s.x), 0.05, px) * step(q.y, s.y), lineCover(abs(q.y - s.y), 0.05, px) * step(q.x, s.x));
  o = max(o, max(lineCover(q.x, 0.05, px) * step(q.y, s.y), lineCover(abs(length(p) - min(9.15, s.y * 0.35)), 0.05, px))); vec2 b = vec2(0.68 * s.x, 0.6 * s.y); return max(o, max(lineCover(abs(q.x - b.x), 0.05, px) * step(q.y, b.y), lineCover(abs(q.y - b.y), 0.05, px) * step(b.x, q.x) * step(q.x, s.x)));
}
void lawn(inout Ground G, vec2 p, float px, float mown) {
  float f1 = detailFade(px, 9.0), f3 = detailFade(px, 31.0); vec3 a = noiseSlope2(p * vec2(9.0, 7.0)), t = noiseSlope2(p * 31.0);
  G.color = turf(p, mown) * (1.0 + (a.x - 0.5) * 0.34 * f1 + (t.x - 0.5) * 0.6 * f3) * (0.86 + 0.28 * noise2(p * 0.83 + 0.4 * a.yz)); G.slope = a.yz * 0.16 * f1 + t.yz * 0.30 * f3;
  float f2 = detailFade(px, 42.0); if (f2 > 0.0) { vec2 bend = 0.05 * a.yz, r1 = mat2(0.94, 0.34, -0.34, 0.94) * p + bend, r2 = mat2(0.42, -0.91, 0.91, 0.42) * p + bend, r3 = mat2(-0.64, 0.77, -0.77, -0.64) * p - bend; // blades that lie three ways, with dark between them
    float b = max(noise2(r1 * vec2(74.0, 13.0)), max(noise2(r2 * vec2(66.0, 12.0) + 9.0), noise2(r3 * vec2(81.0, 15.0) + 4.0))); G.color *= 1.0 + (b - 0.70) * 1.7 * f2; G.color.rg *= 1.0 + vec2(0.22, 0.10) * smoothstep(0.72, 0.95, b) * f2; } G.rough = 0.95; G.snow = snowAt(p, 0.95);
  vec2 h = hash22(floor(p * 5.0)); float spot = length(fract(p * 5.0) - 0.25 - 0.5 * h.yx), fl = detailFade(px, 5.0);           // fallen leaves
  G.color = mix(G.color, mix(vec3(0.30, 0.16, 0.03), mix(vec3(0.42, 0.13, 0.02), vec3(0.50, 0.32, 0.04), fract(h.x * 57.0)), fl), uSeason.z * mix(0.10, step(0.55, h.x) * smoothstep(0.30, 0.22, spot), fl));
}
void grain(inout Ground G, vec2 p, float px, vec3 c, float stones, float rough) { // one colour with grain
  float f1 = detailFade(px, stones); vec3 a = grit(p, stones); G.color = c * (0.72 + 0.32 * noise2(p * 0.09) + 0.2 * noise2(p * 0.7) + (a.x - 0.5) * 0.5 * f1); G.slope = a.yz * 0.22 * f1; G.rough = rough; G.low = lowSpot(p + 50.0) - 0.08; G.snow = snowAt(p, 0.9);
}
void yard(inout Ground G, vec2 p, float px, vec4 k) { // from the coloured map: green, path, or the bare concrete of yards: slabs, mended here and there, stained, with weeds in the cracks
  float way = min(k.g, k.b), green = max(k.b - way, 0.0), bare = 1.0 - way; vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p, s = p / 4.5, id = floor(s), h = hash22(id), e = (0.5 - abs(fract(s) - 0.5)) * 4.5; // q: turned, so that no two layers of noise share a grid
  float f1 = detailFade(px, 14.0), big = noise2(q * 0.05), mid = noise2(q * 0.31 + 7.0), fine = noise2(p * 1.9 + 3.0), d = min(e.x, e.y); vec3 a = grit(p, 14.0);
  G.color = mix(vec3(0.17, 0.165, 0.15), vec3(0.27, 0.245, 0.21), way) * (0.66 + 0.30 * big + 0.24 * mid + 0.16 * fine + (a.x - 0.5) * 0.4 * f1); G.slope = a.yz * 0.16 * f1; G.rough = 0.93;
  float mended = step(0.80, h.x) * bare * clamp((d - 0.02) / px + 0.5, 0.0, 1.0); G.color = mix(G.color, h.y > 0.35 ? vec3(0.225, 0.218, 0.2) * (0.8 + 0.3 * fine) : vec3(0.115, 0.113, 0.11) * (0.8 + 0.5 * a.x), mended * 0.7); // newer concrete, or tar
  G.color *= (0.90 + 0.2 * h.y) * (1.0 - bare * 0.55 * lineCover(d, 0.008 + 0.022 * fine, px));                                                                             // joints
  if (px < 0.2) { // cracks, and what grows in them
    vec3 c = noiseSlope2(q * 0.23 + 0.12 * a.x); float crack = lineCover(abs(c.x - 0.5) / ((length(c.yz) + 0.1) * 0.23), 0.012 + 0.03 * mid, px) * smoothstep(0.40, 0.55, mid) * bare * (1.0 - mended), weeds = max(crack, lineCover(d, 0.012 + 0.03 * fine, px) * step(0.55, h.y) * bare) * smoothstep(0.50, 0.75, noise2(p * 2.7 + 9.0)) * smoothstep(0.35, 0.6, noise2(p * 13.0));
    G.color *= 1.0 - 0.6 * crack; if (weeds > 0.01) { G.color = mix(G.color, turf(p, 0.0) * vec3(0.95, 0.8, 0.9), 0.75 * weeds); G.slope *= 1.0 - weeds; }
  }
  float spill = 0.75 * noise2(q * 0.9 + 31.0) + 0.25 * noise2(p * 5.3), oil = smoothstep(0.70, 0.92, spill) * smoothstep(0.45, 0.7, mid) * bare, rust = smoothstep(0.24, 0.14, spill) * smoothstep(0.5, 0.7, big) * bare; G.color = mix(G.color * (1.0 - 0.5 * oil), vec3(0.17, 0.085, 0.04), 0.4 * rust); G.rough -= 0.25 * oil;
  G.low = lowSpot(q + 50.0) - 0.05 * way - 0.03; G.snow = snowAt(p, 0.9);
  if (green > 0.0) { Ground L = G; lawn(L, p, px, 0.4); G.color = mix(G.color, L.color, green); G.slope = mix(G.slope, L.slope, green); G.low -= green; G.snow = mix(G.snow, L.snow, green); }
}
void special(inout Ground G, int what, vec2 p, float px, float seed) {
  vec2 u = vec2(vFrame.y, vFrame.x), h = vec2(vFrame.z, vSpec.x); vKind = 1.0; // metres from the middle, along and across; half sides
  if (${is('field')}) { lawn(G, p, px, 1.0); float w = pitch(u, h, px) * (0.5 + 0.5 * noise2(p * 3.0)); G.color = mix(G.color * (1.0 + 0.10 * sin(u.x * 0.9) * detailFade(px, 0.3)), vec3(0.62), w * 0.8); vKind = 2.0; }
  else if (${is('marsh')}) { lawn(G, p, px, 0.0); G.color = mix(G.color, vec3(0.10, 0.085, 0.045), 0.45 * smoothstep(0.4, 0.7, noise2(p * 0.4))); vKind = 2.0; }
  else if (${is('beach')}) { grain(G, p, px, vec3(0.44, 0.37, 0.265), 40.0, 0.96); G.slope += noiseSlope2(p * vec2(1.7, 2.3)).yz * 0.12 * detailFade(px, 2.0); vKind = 2.0;
    float near = detailFade(px, 3.0); if (near > 0.0) { // trodden: soft pits, single grains, bits of shell
      vec3 d = noiseSlope2(p * 3.3 + 0.5 * noise2(p * 1.1)), s = noiseSlope2(p * 170.0); float pit = smoothstep(0.45, 0.90, d.x), f3 = detailFade(px, 150.0); vec2 h = hash22(floor(p * 9.0)), o = fract(p * 9.0) - 0.25 - 0.5 * h;
      G.slope += (d.yz * (0.05 + 0.13 * pit) + s.yz * 0.16 * f3) * near; G.color *= 1.0 - 0.13 * pit * near + (s.x - 0.5) * 0.45 * f3; G.color = mix(G.color, vec3(0.60, 0.55, 0.46), step(0.93, h.x) * smoothstep(0.10, 0.06, length(o * vec2(1.0, 1.0 + h.y))) * detailFade(px, 18.0)); } }
  else if (${is('court')}) { grain(G, p, px, seed < 0.4 ? vec3(0.07, 0.135, 0.095) : seed < 0.7 ? vec3(0.06, 0.10, 0.155) : vec3(0.125, 0.12, 0.118), 30.0, 0.88); G.color = mix(G.color, vec3(0.58), 0.85 * court(u, h, px) * (0.55 + 0.45 * noise2(p * 4.0))); }
  else if (${is('play')}) { float r = noise2(p * 0.16 + seed * 50.0), w = max(fwidth(r), 0.004); grain(G, p, px, mix(vec3(0.10, 0.105, 0.105), seed < 0.5 ? vec3(0.055, 0.14, 0.20) : vec3(0.24, 0.085, 0.05), clamp((r - 0.42) / w, 0.0, 1.0)), 55.0, 0.95); }
  else if (${is('track')}) grain(G, p, px, vec3(0.235, 0.075, 0.045), 60.0, 0.94); // ponytail: no lanes; the file has no middle line of a track
  else if (${is('pool')}) { vec2 s = noiseSlope2(p * 1.6 + vec2(uTime * 0.35, 0.0)).yz + noiseSlope2(p * 3.1 - vec2(0.0, uTime * 0.5)).yz; G.color = vec3(0.03, 0.23, 0.30) * (1.0 + 0.14 * s.x * detailFade(px, 3.0)) * (1.0 - 0.5 * lineCover(abs(fract(u.y / 2.5) - 0.5) * 2.5, 0.12, px)); G.slope = s * 0.03 * detailFade(px, 3.0); G.rough = 0.08; G.snow = snowAt(p, 0.8); vKind = 2.0; }
  else if (${is('vacant')}) { grain(G, p, px, vec3(0.165, 0.14, 0.11), 11.0, 0.97); Ground L = G; lawn(L, p, px, 0.0); G.color = mix(G.color, L.color, smoothstep(0.50, 0.66, noise2(p * 0.23) * 0.7 + noise2(p * 1.4) * 0.3)); }
  else if (${is('planks')}) { float b = u.y / 0.145, i = floor(b), d = (0.5 - abs(fract(b) - 0.5)) * 0.145, end = fract(u.x / 3.66 + hash11(i) * 0.999); grain(G, p, px, vec3(0.215, 0.185, 0.15) * (1.0 + 0.35 * (hash11(i + 7.0) - 0.5) * detailFade(px, 7.0)), 9.0, 0.88); G.color *= 1.0 - 0.75 * max(lineCover(d, 0.004, px), lineCover(min(end, 1.0 - end) * 3.66, 0.003, px)); G.low -= 0.5; }
  else { // rails on ballast
    vec3 a = noiseSlope2(p * 17.0), b = noiseSlope2(p * 41.0); float x = abs(u.y); grain(G, p, px, vec3(0.135, 0.125, 0.115), 17.0, 0.95); G.color *= 1.0 + (b.x - 0.5) * 0.6 * detailFade(px, 41.0); G.slope = a.yz * 0.55 * detailFade(px, 17.0); vKind = 2.0;
    float tie = band(abs(fract(u.x / 0.6) - 0.5) * 0.6, -0.115, 0.115, px) * band(x, -1.28, 1.28, px), rail = lineCover(abs(x - 0.7525), 0.036, px); G.color = mix(mix(G.color, vec3(0.105, 0.085, 0.068) * (0.7 + 0.6 * noise2(p * vec2(5.0, 9.0))), tie), vec3(0.33, 0.30, 0.28), rail); G.slope *= 1.0 - tie; G.rough = mix(G.rough, 0.35, rail); G.snow *= 1.0 - rail; }
}
void ramp(inout Ground G, vec2 p, float px) { // the same ramp as in ground.js's pavement(), in a frame of its own: x along the kerb, y behind it
  vec2 k = vFrame.xy, out_ = normalize(vec2(vFrame.z / 512.0, vSpec.z)), on = vec2(-out_.y, out_.x); float mid = noise2(p * 0.8), side = abs(k.x) - 0.85, pad = clamp(0.5 - max(abs(k.x) - 0.75, abs(k.y - 0.5) - 0.32) / px, 0.0, 1.0);
  G.color = vec3(0.29, 0.28, 0.26) * (0.80 + 0.32 * mid) * (1.0 - 0.45 * max(lineCover(abs(side), 0.008, px), lineCover(abs(k.y - 1.5), 0.012, px))); G.rough = 0.88; G.slope = side > 0.0 ? on * sign(k.x) * 0.20 : out_ * 0.09;
  G.color = mix(G.color, vec3(0.105, 0.10, 0.095) * (0.8 + 0.4 * mid), clamp((0.03 - k.y) / px + 0.5, 0.0, 1.0)); G.low = lowSpot(p + 50.0) - 0.15;
  if (pad > 0.0) { vec2 q = fract(k / 0.06) - 0.5; float l = length(q), dome = smoothstep(0.30, 0.22, l), near = detailFade(px, 16.0); G.color = mix(G.color, vec3(0.50, 0.31, 0.035) * (0.72 + 0.35 * mid) * mix(1.0, 0.86 + 0.3 * dome, near), pad); G.slope += (on * q.x + out_ * q.y) * smoothstep(0.34, 0.26, l) * smoothstep(0.12, 0.22, l) * 1.4 * near * pad; G.rough = mix(G.rough, 0.7, pad); }
  G.snow = snowAt(p, 0.8) * (1.0 - 0.8 * smoothstep(0.62, 0.42, noise2(p * 2.3) + 0.1));
}
`;
const MAIN = `
  int tag = int(vWhat + 0.5), what = tag & 31; float seed = float(tag >> 5) / 1000.0; vec2 p = vAbs.xz + uOrigin, atX = dFdx(vAt), atY = dFdy(vAt); vXZ = p; vW = vAbs;
  #ifdef HOLES
  if (inHole(p)) discard;
  if (${is('under')} && (cameraPosition.y < vAbs.y + 1.0 || inDry(p))) discard; // from below, or before a tunnel, the skirt of a tile is a wall across the way
  #endif
  float px = max(max(fwidth(p.x), fwidth(p.y)), 1e-4), dist = length(vAbs - cameraPosition); gPx = px; vec4 worn = vec4(0.0); vec2 K = vec2(6.0);
  Ground G; G.color = vec3(0.1); G.slope = vec2(0.0); G.rough = 0.92; G.low = 0.0; G.snow = 0.0; gRoad = Road(0.0, 0.0, 0.0, 9.0, 0.0);
  mirrorHere = uMirrorOn * smoothstep(0.35, 0.12, abs(vAbs.y - dot(uMirrorPlane, vec3(p, 1.0))));
  bool shoreStone = what == ${WHAT.quay} && seed > 0.0015; if (what == ${WHAT.quay} && seed > 0.0 && !shoreStone) what = ${WHAT.beach};
  if (what == ${WHAT.kerb} || what == ${WHAT.quay}) {
    vec3 n = abs(cross(dFdx(vAbs), dFdy(vAbs))); vN = n.x > n.z ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    if (what == ${WHAT.kerb}) { vKind = 1.0; vW = vec3(p.x, vUp, p.y); if (seed > 0.0) { vRoad.y = 15.0; vHalf.xy = vec2(0.0, 5.0); } } else vW = vec3(p.x, min(vAbs.y - 1.2, -0.03), p.y);
    wall(G); vW = vAbs;
    if (shoreStone) { // a lake in a park: rock and earth with moss, no quay
      vec2 q = vec2(p.x * 0.8 + p.y * 0.8, vAbs.y * 1.5), i = floor(q * 1.15), g = q * 1.15 - i; float d1 = 9.0, d2 = 9.0, id = 0.0;
      for (int k = 0; k < 9; k++) { vec2 o = vec2(float(k % 3) - 1.0, float(k / 3) - 1.0), h = hash22(i + o), r = o + 0.2 + 0.6 * h - g; float d = dot(r, r); if (d < d1) { d2 = d1; d1 = d; id = h.x; } else d2 = min(d2, d); }
      float gap = smoothstep(0.02, 0.22, sqrt(d2) - sqrt(d1)), grain = noise2(q * 7.0), moss = smoothstep(0.42, 0.72, noise2(q * 0.9 + 5.0) + 0.25 * (1.0 - gap));
      G.color = mix(vec3(0.16, 0.15, 0.135), vec3(0.30, 0.285, 0.255), id) * (0.7 + 0.5 * grain); G.color = mix(vec3(0.035, 0.032, 0.022), G.color, mix(0.6, gap, detailFade(px, 1.6))); G.color = mix(G.color, turf(p, 0.0) * 0.75, 0.75 * moss); G.rough = 0.93; G.slope = vec2(0.0); }
  } else if (what == ${WHAT.under}) { G.color = vec3(0.07, 0.068, 0.065); vKind = 2.0; }
  else if (what == ${WHAT.street} || what == ${WHAT.junction} || what == ${WHAT.parking}) {
    K = textureGrad(uKerb, vAt, atX, atY).rg; int bits = int(vSpec.y + 0.5); float n = float(bits & 7), c = vFrame.x, w = vSpec.x, a = vFrame.y, b = vFrame.z; bool lot = what == ${WHAT.parking} || n < 0.5, cross_ = what == ${WHAT.junction}, deck = vSpec.z > 0.5 && what != ${WHAT.parking}; if (lot) { n = 2.0; w = 6.4; }
    float edge = deck ? max(0.5 * w + 1.2 - abs(c), 0.0) : max(-K.r, 0.0);
    vRoad = vec4(0.0, floor(seed * 400.0), w, n); gRoad = roadIn(vec2(c + vRoad.y, a), vRoad); gRoad.edge = edge; gRoad.track *= lot ? 0.25 : smoothstep(0.5 * w + 0.6, 0.5 * w - 0.2, abs(c)) * (cross_ ? 0.75 : 1.0);
    vHalf.y = lot || cross_ ? 1e3 : min((bits & 192) != 0 ? max(a, 0.0) : 1e3, (bits & 768) != 0 ? max(b, 0.0) : 1e3); tarmac(G, p, px); G.rough = max(G.rough, 0.76); if (cross_) { G.snow = min(G.snow, snowAt(p, 0.62 - 0.35 * noise2(p * 0.33) + 0.4 * exp(-edge * 0.9))); gDirt = 0.7; }
    if (px < 0.9) { if (!lot && !cross_) worn = lines(bits, c, a, b, w, edge, px); else if (what == ${WHAT.parking} && vSpec.x > 7.0) { float y = mod(c + vSpec.x - 0.8, 17.6); worn = vec4(WHITE, lineCover(abs(fract(a / 2.6) - 0.5) * 2.6, 0.05, px) * (y < 5.3 || y > 12.3 ? 1.0 : 0.0) * smoothstep(0.8, 1.0, edge)); } }
    vRoad.x = 2.0; // the water running off is added below, in the street's own frame
  } else if (what == ${WHAT.ramp}) { ramp(G, p, px); vKind = 1.0; }
  else if (what == ${WHAT.pit}) { grain(G, p, px, vec3(0.085, 0.062, 0.045), 24.0, 0.98); vec2 e = 0.72 - abs(vFrame.xy); G.color = mix(G.color, vec3(0.30, 0.295, 0.28) * (0.8 + 0.3 * seed), clamp((0.09 - min(e.x, e.y)) / px + 0.5, 0.0, 1.0)); vKind = 2.0; }
  else {
    bool deck = vSpec.z == 1.0; K = deck ? vec2(3.0) : textureGrad(uKerb, vAt, atX, atY).rg; float walk = clamp(K.g / px + 0.5, 0.0, 1.0); vKind = 1.0;
    if (walk < 1.0) {
      if (what == 0) { vec4 q = mix(smoothClass(vAt), textureGrad(uClass, vAt, atX, atY), smoothstep(0.4, 0.8, px)), k = clamp((q - 0.5) / clamp(px, 0.04, 1.0) + 0.5, 0.0, 1.0); k.b *= clamp(-K.g / 0.3, 0.0, 1.0); yard(G, p, px, k); vKind = k.b > 0.5 && k.g < 0.5 ? 2.0 : 1.0; }
      else special(G, what, p, px, seed);
    }
    if (walk > 0.0) { Ground W = G; W.slope = vec2(0.0); float t = vSpec.z; mat2 turn = mat2(cos(t), -sin(t), sin(t), cos(t)); vL = vec2(0.0); vHalf.xy = vec2(max(K.r, 0.0), 1e3); pavement(W, turn * p, px); W.low = lowSpot(p + 50.0) - (K.r < 0.18 ? 0.25 : 0.05); W.slope = W.slope * turn;
      G.color = mix(G.color, W.color, walk); G.slope = mix(G.slope, W.slope, walk); G.rough = mix(G.rough, W.rough, walk); G.low = mix(G.low, W.low, walk); G.snow = mix(G.snow, W.snow, walk); if (walk > 0.5) vKind = 1.0; }
    else if (K.r < 1.0) { float kerb = clamp((0.18 - K.r) / px + 0.5, 0.0, 1.0); G.color = mix(G.color, vec3(0.36, 0.355, 0.34) * (0.85 + 0.2 * noise2(p * 0.8)), kerb); G.slope *= 1.0 - kerb; }
  }
  float graze = smoothstep(0.03, 0.30, abs(cameraPosition.y - vAbs.y) / dist); G.slope *= graze; // seen flat, grain and tar would glitter against a low sun
  if (uSnow > 0.0) { // none under awnings, sheds and bridges: the height map of particles.js knows what is above, 72 m round the camera
    vec2 q = (vAbs.xz - uTopAt.xy) / uTopAt.z * 0.5 + 0.5, m = abs(q - 0.5); if (max(m.x, m.y) < 0.49) { vec2 t = q * vec2(textureSize(uTop, 0)) - 0.5, c = fract(t); ivec2 i = ivec2(t); float y = vAbs.y + 1.2;
      vec4 h = step(y, vec4(texelFetch(uTop, i, 0).r, texelFetch(uTop, i + ivec2(1, 0), 0).r, texelFetch(uTop, i + ivec2(0, 1), 0).r, texelFetch(uTop, i + 1, 0).r)); G.snow *= 1.0 - mix(mix(h.x, h.y, c.x), mix(h.z, h.w, c.x), c.y); } }
  ${WET_GLSL}
  diffuseColor.rgb = G.color; roughnessFactor = clamp(G.rough, 0.05, 1.0);
  if (worn.a > 0.003) { vec4 keep = diffuseColor; diffuseColor = vec4(worn.rgb, 1.0); { ${PAINT_GLSL} } float a = diffuseColor.a * worn.a; diffuseColor = vec4(mix(keep.rgb, diffuseColor.rgb, a), keep.a); roughnessFactor = mix(roughnessFactor, mix(0.75, 0.3, uWet), a); }
  if (vRoad.x > 1.5 && uAlive * uRain * soak * open > 0.01) { // rain runs off the crown to the gutter, and along the gutter
    vec2 q = vec2(vFrame.y, gRoad.edge), a = chopAt(vec2(q.x * 4.5, q.y * 1.5 + uTime * 1.2), px * 4.5).yz * vec2(1.0, 0.33) * detailFade(px, 4.5) + chopAt(vec2(q.x * 11.0 + 3.0, q.y * 4.0 + uTime * 4.0), px * 11.0).yz * vec2(0.8, 0.3) * detailFade(px, 11.0);
    G.slope += (a * 0.10 * smoothstep(0.45, 1.0, uRain) * soak * (1.0 - 0.7 * puddle) + chopAt(vec2(q.x * 1.6 - uTime * 1.5, q.y * 7.0), px * 7.0).yz * 0.10 * uRain * exp(-q.y * 2.0) * puddle * detailFade(px, 7.0)) * open;
  }
`;

// kind: 1 the tile has openings or the eye is under ground (only there may a pixel be thrown away, which costs the graphics card its early depth test), 2 the weather is dry: water and snow fall out of the program. No bit: wet or white.
function material(ctx, kind) {
  const holes = kind & 1, clear = kind & 2, own = Array.from({ length: 40 }, () => new THREE.Vector4()), uMany = { value: 0 };
  const uKerb = { value: null }, uClass = { value: null }, uLamps = { value: null }, m = new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide }); m.name = `streets${holes ? ' with stairs' : ''}${clear ? ' dry' : ''}`; m.customProgramCacheKey = () => m.name;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, ctx.mirror, { uKerb, uClass, uLamps, uTop: ctx.tops.uTop, uTopAt: ctx.tops.uTopAt, uOrigin: ctx.mirror.uGroundAt, uHoles: { value: own }, uMany, uDry: { value: ctx.dryAt } });
    for (const [a, b] of VERT) s.vertexShader = s.vertexShader.replace(a, `${a}\n${b}`);
    const swap = (a, b) => { s.fragmentShader = s.fragmentShader.replace(a, () => b); };
    swap('#include <common>', `#include <common>\n${ctx.quality ? '' : '#define LOW\n'}${holes ? `${DRY_GLSL}\n#define HOLES\nuniform int uMany; ${HOLES_GLSL.replace('i < 40', 'i < uMany')}` : ''}${PARS}${UNIFORMS_GLSL}${clear ? '#define uSnow 0.0\n#define uWet 0.0\n#define uRain 0.0\n#define uPuddle 0.0\n' : ''}${ctx.noiseGLSL}${SKY_GLSL}${here(MIRROR_GLSL)}${RIPPLE_GLSL}${WAVES_GLSL}
      // From here on noise is read from the table of chopAt instead of worked out: dozens of them a pixel. It comes back after 64 cells. The card picks the size: far away the table would not fit its cache.
      #define noise2(p) texture(uChop, (p) / 64.0).x
      #define noiseSlope2(p) texture(uChop, (p) / 64.0).xyz
      ${ROAD_GLSL}${clear ? '#define puddleAt(l) 0.0\n#define snowAt(p, k) 0.0\n' : ''}
      Road roadIn(vec2 p, vec4 r) { return roadAt(p, r); }
      Road gRoad; // the texts below ask for a place on a street; it was worked out from the frame already
      #define roadAt(p, r) gRoad
      ${GRIT}${TURF_GLSL}${SURFACE_GLSL.replace('noiseSlope2(p * 26.0)', 'grit(p, 26.0)').replace('noiseSlope2(p * 30.0)', 'grit(p, 30.0)')}${LOOKS}`);
    swap('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${MAIN}`);
    swap('#include <normal_fragment_maps>', 'if (vN.y > 0.5) normal = normalize(mat3(viewMatrix) * vec3(vTilt.x - G.slope.x, 1.0, vTilt.y - G.slope.y));');
    swap('#include <emissivemap_fragment>', `${here(WET_LIGHT_GLSL)}
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * uNight * 2.2 * texture2D(uLamps, vAt * (255.0 / 256.0) + 0.5 / 256.0).r * (1.0 - 0.5 * puddle) * (1.0 + 5.0 * gSpark);
      if (film > 0.01 && uMirrorOn < 0.01 && uNight > 0.0 && vN.y > 0.5) { // Low has no mirror: each lamp's streak from the map of the pools, read where the eye's ray, thrown back, is as high as a lamp; and window light that turns with the view
        vec3 v = normalize(vW - cameraPosition); vec2 to = v.xz / max(-v.y, 0.05) / 512.0; float streak = 0.0, a = atan(v.x, v.z) * 16.0, shine = 0.10 + 0.9 * pow(1.0 - clamp(-v.y, 0.0, 1.0), 4.0);
        for (int i = 0; i < 4; i++) { float r = textureLod(uLamps, vAt + to * (4.0 + 2.8 * float(i)) + G.slope * 0.004, 0.0).r; streak += r * r * r; }
        float front = smoothstep(0.45, 0.8, noise2(vec2(a, 3.0) + G.slope * 3.0)) * (0.5 + 0.5 * noise2(vec2(a * 3.0, vW.y - v.y * 30.0)));
        totalEmissiveRadiance += (vec3(1.0, 0.66, 0.36) * 0.9 * streak + vec3(1.0, 0.76, 0.48) * 0.18 * front) * uNight * shine * mix(0.45, 1.0, puddle) * film;
      }
      gGloss = vN.y > 0.5 ? film * puddle * (1.0 - mirrorHere * uMirrorZoom.w) : 0.0;`);
    swap('#include <lights_fragment_end>', `${OVERCAST}\nreflectedLight.directSpecular = min(reflectedLight.directSpecular * mix(0.2 + 0.8 * graze, 1.0, max(max(soak, puddle), G.snow)), vec3(2.5)); /* the sun in a puddle glitters, but floods nothing */\n${SNOW_LIGHT_GLSL}`);
    swap('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0 - gGloss;'); // for ssr.js
  };
  m.userData = { kind, uKerb, uClass, uLamps, own, uMany }; return m;
}

export function install(ctx) {
  mirrorUniforms(ctx); const M = ctx.mirror; M.uAlive ??= { value: ctx.quality ? 1 : 0 }; ctx.holes ??= Array.from({ length: 40 }, () => new THREE.Vector4()); ctx.dryAt ??= Array.from({ length: 16 }, () => new THREE.Vector4());
  const pools = [[], [], [], []], tiles = new Set(), letGo = function () { this.array = new this.array.constructor(0); }, dark = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat); dark.needsUpdate = true;
  const over = (t, a, b) => { const R = a.z + a.w; return b.z > 0.5 && a.x > t.x0 - R && a.x < t.x0 + TILE + R && a.y > t.z0 - R && a.y < t.z0 + TILE + R; }, U = ctx.uniforms; let below = 0, clear = 0;
  const rest = m => { const u = m.userData; u.uKerb.value = u.uClass.value = u.uLamps.value = dark; pools[u.kind].push(m); }; // and holds on to no tile
  // A program that can throw pixels away is dear, so it draws only the cells of the ground that have an opening in them: group 1 of the mesh, moved to the end of its index. Near a tunnel or with the eye under ground it draws the whole tile.
  const dress = t => {
    const s = t.street, g = s.mesh.geometry, L = []; let whole = below; for (let q = 0; q < 40; q += 2) { if (over(t, ctx.holes[q], ctx.holes[q + 1])) L.push(ctx.holes[q], ctx.holes[q + 1]); if (q < 16 && over(t, ctx.dryAt[q], ctx.dryAt[q + 1])) whole = 1; }
    const key = `${clear} ${whole} ${L.map(v => `${v.x},${v.y},${v.z},${v.w}`)}`; if (key === s.key && s.cut === g) return; s.key = key; s.cut = g; s.mats.forEach(rest); s.mats = [];
    const take = k => { const m = pools[k].pop() ?? material(ctx, k), u = m.userData; u.uKerb.value = s.kerb; u.uClass.value = s.look; u.uLamps.value = s.lamps ?? dark; s.mats.push(m); return m; }; g.clearGroups();
    if (!whole) take(clear); if (whole || L.length) { const u = take(clear | 1).userData; L.forEach((v, i) => u.own[i].copy(v)); u.uMany.value = L.length; } if (s.mats.length < 2) { s.mesh.material = s.mats[0]; return; }
    const hit = new Uint8Array(1024); for (let q = 0; q < L.length; q += 2) { const a = L[q], R = Math.hypot(a.z, a.w) + 0.5, lo = v => Math.max(0, Math.floor((v - R) / 16)), hi = v => Math.min(31, Math.floor((v + R) / 16)); for (let j = lo(a.y - t.z0); j <= hi(a.y - t.z0); j++) for (let i = lo(a.x - t.x0); i <= hi(a.x - t.x0); i++) hit[j * 32 + i] = 1; }
    const all = g.userData.all ??= g.index.array, now = new all.constructor(all.length); let n = 0, open = 0; // two draws: first the cells without an opening, then those with one and what is laid on top, ramps and tree pits
    for (let k = 0; k < 2; k++) { for (let c = 0, from = 0; c < 1024; c++) if (c === 1023 || hit[c] !== hit[c + 1]) { if (hit[c] === k) { now.set(all.subarray(s.cell[from], s.cell[c + 1]), n); n += s.cell[c + 1] - s.cell[from]; } from = c + 1; } if (!k) open = n; }
    now.set(all.subarray(n), n); g.index.array = now; g.index.onUpload(letGo); g.index.needsUpdate = true; g.addGroup(0, open, 0); g.addGroup(open, s.lake - open, 1); s.mesh.material = s.mats;
  };
  function light(t) { // the pools under the street lamps, as a small map of the tile, from the worker; again when the lamps of a neighbour have come, for they shine 22 m over the edge. True: asked
    let have = 0; const s = t.street, was = s.lit | 0, L = [], lists = Array.from({ length: 9 }, (_, k) => ctx.props?.lamps?.({ i: t.i + k % 3 - 1, j: t.j + (k / 3 | 0) - 1 })); let more = false; lists.forEach((l, k) => { if (l) have |= 1 << k; }); if (!(have & 16) || !(have & ~was)) return false;
    for (let k = 0; k < 9; k++) { const l = lists[k]; if (!l) continue; for (let i = 0; i < l.length; i += 4) if (k === 4 || Math.max(Math.abs(l[i] - t.x0 - 256), Math.abs(l[i + 2] - t.z0 - 256)) < 279) { L.push(l[i], l[i + 1], l[i + 2], l[i + 3]); more ||= !(was >> k & 1); } }
    s.lit = was | have; if (!more) return false; // x, y, z, reach of each
    const P = new Float32Array(L.length / 4 * 3); for (let i = 0; i < L.length / 4; i++) P.set([L[i * 4] - t.x0, L[i * 4 + 2] - t.z0, L[i * 4 + 1] - ctx.terrainY(L[i * 4], L[i * 4 + 2])], i * 3);
    ctx.world.ask('lamps', { L: P }).then(d => { if (t.street !== s) return; const S = Math.sqrt(d.map.length), T = new THREE.DataTexture(d.map, S, S, THREE.RedFormat); T.magFilter = T.minFilter = THREE.LinearFilter; T.needsUpdate = true; T.onUpdate = () => { T.image.data = null; }; s.lamps?.dispose(); s.lamps = T; for (const m of s.mats) m.userData.uLamps.value = T; }, () => { s.lit = 0; }); return true;
  }
  const follow = () => { // every frame, and after all who move the openings: not one frame with a road over a stair
    const P = ctx.camera.position; clear = Math.max(U.uWet.value, U.uPuddle.value, U.uSnow.value, U.uRain.value) < 0.002 ? 2 : 0; below = +(P.y < ctx.terrainY(P.x, P.z) + 1);
    for (const t of tiles) dress(t);
  };
  let tick = 0; ctx.onUpdate(() => {
    if (!tick) ctx.onUpdate(follow); if (tick++ % 15) return;
    for (const t of tiles) { // one thing at a time
      const s = t.street; if (!t.near) continue; if (light(t)) break;
      if (!s.painted && !s.asked && ctx.graph) { s.asked = true; ctx.world.ask('streets', { i: t.i, j: t.j }).then(d => { if (d?.painted && t.street === s) { s.mesh.geometry.dispose(); s.mesh.geometry = geometry(d); s.cell = d.cell; s.lake = d.lake; pond(s.mesh, d); dress(t); s.painted = true; } }, () => { s.asked = false; }); break; } // the graph came later than the tile
    }
  });
  const geometry = d => { const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(d.data, 12); ib.onUpload(letGo); for (const [name, size, at, unit] of [['position', 3, 0], ['aWhat', 1, 3], ['aSlope', 2, 4, true], ['aFrame', 3, 6], ['aSpec', 3, 9]]) g.setAttribute(name, new THREE.InterleavedBufferAttribute(ib, size, at, unit)); g.setIndex(new THREE.BufferAttribute(d.index, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 800 * 64); return g; };
  // Lakes and ponds: the same vertices, the last part of the index (d.lake), in the material of ground.js, which is drawn after the hero.
  const pond = (mesh, d) => {
    const was = mesh.children[0]?.geometry; if (was) { was.index = null; was.attributes = {}; was.dispose(); } /* its buffers are the tile's own */ mesh.clear(); const all = d.index.length; mesh.geometry.setDrawRange(0, d.lake); if (d.lake === all) return;
    const g = new THREE.BufferGeometry(); g.boundingSphere = mesh.geometry.boundingSphere; for (const k in mesh.geometry.attributes) g.setAttribute(k, mesh.geometry.attributes[k]); g.setIndex(mesh.geometry.index); g.setDrawRange(d.lake, all - d.lake);
    const o = new THREE.Mesh(g, ctx.waterMaterial); o.name = 'lake'; o.layers.set(1); o.renderOrder = 5; mesh.add(o);
  };
  for (let k = 0; k < 4; k++) { // most of these come later: one unseen sample each, so that main.js compiles them before the picture opens
    const m = material(ctx, k), o = new THREE.Mesh(geometry({ data: new Int16Array(36), index: new Uint16Array([0, 1, 2]) }), m); for (const u of ['uKerb', 'uClass', 'uLamps']) m.userData[u].value = dark;
    o.name = m.name; o.visible = false; o.receiveShadow = true; o.layers.set(1); ctx.scene.add(o); pools[k].push(m);
  }
  ctx.streets = {
    // d: what streets() of streetmesh.js gave. pixels: the coloured map of worker.js. Gives the mesh; world.js places and culls it.
    mesh(t, d, pixels) {
      const kerb = new THREE.DataTexture(d.kerb, SIZE, SIZE, THREE.RGFormat, THREE.HalfFloatType), look = new THREE.DataTexture(pixels, SIZE, SIZE); for (const T of [kerb, look]) { T.onUpdate = () => { T.image.data = null; }; T.magFilter = THREE.LinearFilter; T.minFilter = THREE.LinearMipmapLinearFilter; T.generateMipmaps = true; T.needsUpdate = true; } look.anisotropy = 4;
      const mesh = new THREE.Mesh(geometry(d)); pond(mesh, d); t.street = { mesh, kerb, look, lamps: null, edge: d.edge, painted: d.painted, cell: d.cell, lake: d.lake, mats: [] }; tiles.add(t); dress(t); mesh.scale.setScalar(1 / 64); mesh.position.set(t.x0 + TILE / 2, 0, t.z0 + TILE / 2); mesh.receiveShadow = true; mesh.renderOrder = 0.5;
      const lend = on => (r, s, c, g, m) => { if (!m.uniforms?.uClass) return; m.uniforms.uClass.value = on ? look : dark; m.uniforms.uKerb.value = on ? kerb : dark; m.uniformsNeedUpdate = true; }; mesh.onBeforeRender = lend(true); mesh.onAfterRender = lend(false); /* the height map of particles.js asks where lawns are */ return mesh; // after the buildings, which hide much of it
    },
    drop(s) { for (const t of tiles) if (t.street === s) { tiles.delete(t); t.street = null; } s.mesh.removeFromParent(); s.mesh.geometry.dispose(); s.mesh.children[0]?.geometry.dispose(); s.kerb.dispose(); s.look.dispose(); s.lamps?.dispose(); s.mats.forEach(rest); },
    // The drawn surface: the terrain, and beside the roads a kerb more.
    groundY(x, z) { const y = ctx.terrainY(x, z), k = ctx.streets.kerbAt(x, z); return k > 0 && !(ctx.world.at(x, z).near && ctx.kindAt(x, z) === 4) ? y + CURB : y; },
    // Metres to the kerb, 4 at most, less than 0 on a road, as the card reads it; undefined where no tile is loaded.
    kerbAt(x, z) {
      const t = ctx.world.at(x, z), e = t?.street?.edge; if (!e) return;
      const X = Math.min(Math.max(x - t.x0 - 0.5, 0), SIZE - 1.001), Z = Math.min(Math.max(z - t.z0 - 0.5, 0), SIZE - 1.001), i = X | 0, j = Z | 0, u = X - i, v = Z - j, k = j * SIZE + i; return ((e[k] * (1 - u) + e[k + 1] * u) * (1 - v) + (e[k + SIZE] * (1 - u) + e[k + SIZE + 1] * u) * v) / 32;
    },
  };
}
