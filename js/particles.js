// Rain, splashes, mist, drips, snow, autumn leaves and spring petals, and what the hero kicks up: spray, snow, leaves, footprints.
// The CPU only sets a few uniforms and fills ring buffers; every particle is placed in the vertex shader.
// A small height map drawn from above (uTop) tells them where roofs, cars, ground and water are.
// Particles sit still in a box that repeats through the world, so flying moves you through them and nothing pops at an edge.
import * as THREE from 'three';
import { uTileBase } from './arena.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { SWIM_GLSL, fill } from './ground.js';
import { sense } from './underwater.js';
import { KIND, WIDE } from './furniture.js';
import { lampsNear } from './rays.js';

const WRAP = 64; // fall offsets repeat after this many boxes: a whole number of boxes for every scale (1, 2, 4) and speed (k/16)

const COMMON = `
uniform highp sampler2D uTop, uCrown; uniform vec2 uBlown; uniform vec3 uTopAt; uniform vec4 uHero; uniform vec3 uHeroVel;
uniform vec3 uFall, uAmbient, uForward, uDrift, uMove; uniform vec4 uLights[16]; uniform vec2 uBeams[16]; uniform float uPixel, uCount, uWeight, uClock, uBase; uniform vec2 uGroundAt, uRest; // ground under the camera, the floating origin, and what of it the box does not divide
attribute vec4 aSeed; varying vec2 vP; varying vec4 vColor;
${UNIFORMS_GLSL}${SKY_GLSL}
float hash1(float n) { return fract(sin(n * 91.345) * 4375.85); }
// Highest surface here and what it is: 0 road, 1 paving or roof, 2 water, 3 grass, 4 car, 5 cloth or a sloping lid.
vec2 topAt(vec2 p) {
  vec2 q = (p - uTopAt.xy) / uTopAt.z * 0.5 + 0.5;
  return q == clamp(q, 0.0, 1.0) ? textureLod(uTop, q, 0.0).rg : vec2(uBase - 50.0, 1.0);
}
// Tree crowns catch most of what falls. True if this one, of random number k, got caught; bare winter twigs let most of it through.
bool caught(vec3 p, float k) {
  vec2 q = (p.xz - uTopAt.xy) / uTopAt.z * 0.5 + 0.5; if (q != clamp(q, 0.0, 1.0)) return false;
  vec2 c = textureLod(uCrown, q, 0.0).rg; return p.y < mix(c.y, c.x, 0.3 + 0.5 * k) && fract(k * 57.31) > mix(0.18, 0.75, uSeason.w);
}
// Rain comes in sheets that travel with the wind. 0..1, half on average.
float sheet(vec2 p) { p -= uBlown; return smoothstep(0.2, 0.8, 0.5 + 0.5 * sin(p.x * 0.31 + 1.3 * sin(p.y * 0.17)) * sin(p.y * 0.27 + 1.1 * sin(p.x * 0.13) + 1.0)); }
// The air round the hero: pushed aside, dragged along and curled round the path of the last half second.
vec3 wake(vec3 p, float seed) {
  if (uHero.w < 0.02) return vec3(0.0);
  vec3 tail = -uHeroVel * 0.5, d = p - uHero.xyz; float h = clamp(dot(d, tail) / max(dot(tail, tail), 0.01), 0.0, 1.0);
  d -= tail * h; float l = length(d), k = uHero.w * exp(-l * l / (0.9 + 2.2 * h)) * (1.0 - 0.6 * h);
  if (k < 0.01) return vec3(0.0);
  vec3 axis = normalize(uHeroVel + vec3(0.0, 0.01, 0.0)); float a = k * (3.0 + 2.0 * seed);
  return d / max(l, 0.05) * 0.5 * k + uHeroVel * 0.05 * k + (d * cos(a) + cross(axis, d) * sin(a) - d) * 0.8;
}
// Later instances appear at higher weights, so rain and snow thicken and thin smoothly.
float ramp() { return smoothstep(0.0, 0.1, uWeight * 1.1 - float(gl_InstanceID) / uCount); }
// Street lamps: warm, low, in pools. ponytail: pools are a pattern, not the real lamp posts.
vec3 lamps(vec3 p) {
  p += vec3(uGroundAt.x, -uBase, uGroundAt.y);
  float pool = 0.5 + 0.5 * sin(p.x * 0.23) * sin(p.z * 0.21);
  return uNight * (vec3(1.0, 0.62, 0.32) * exp(-max(p.y, 0.0) / 9.0) * (0.25 + 1.1 * pool * pool)
    + vec3(0.16, 0.13, 0.11)); // glow of the lit windows, at any height
}
// Light in clear water: faint from the side, because a drop mostly shows what is behind it, and strong when a lamp stands behind it.
// uLights: 8 street lamps, then 8 pairs of headlights: place, strength. uBeams: where the headlights point. glint 0..1: how much of it is lamp light.
vec3 wetLight(vec3 p, out float glint) {
  vec3 view = normalize(p - cameraPosition), side = vec3(0.0), through = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    vec4 L = uLights[i]; if (L.w < 0.01) continue;
    vec3 d = p - L.xyz; float r2 = dot(d, d) + 0.05; vec3 l = d / sqrt(r2), tint = i < 8 ? vec3(1.0, 0.62, 0.32) : vec3(1.0, 0.93, 0.80);
    float k = L.w * (i < 8 ? smoothstep(-0.1, 0.5, -l.y) / (1.0 + r2 / 50.0) : 1.6 * smoothstep(0.86, 0.98, dot(l.xz, uBeams[i])) / (1.0 + r2 / 25.0));
    side += tint * k; through += tint * k * pow(max(-dot(l, view), 0.0), 14.0);
  }
  glint = clamp(dot(through, vec3(1.0)), 0.0, 1.0);
  vec3 sky = (uHorizonColor * 0.8 + uAmbient * 0.4) * mix(1.0, 0.45, uNight);
  return sky + uNight * vec3(0.16, 0.13, 0.11) * 0.6 + side * 0.34 + through * 1.8 + vec3(0.7, 0.8, 1.0) * uFlash * 0.5;
}
// Position relative to the camera inside a repeating box, and its fade towards the box faces.
vec3 boxed(vec3 box, float speed, out float fade) {
  vec3 mid = uForward * box * 0.3, p = aSeed.xyz * box + uFall * speed - cameraPosition - vec3(uRest.x, 0.0, uRest.y) - mid;
  p = mod(p, box) - box * 0.5;
  vec3 e = abs(p) / (box * 0.5);
  fade = 1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)));
  return p + mid;
}
float boxScale() { return aSeed.w < 0.5 ? 1.0 : aSeed.w < 0.75 ? 2.0 : 4.0; }
const vec4 GONE = vec4(0.0, 0.0, 2.0, 1.0);
`;

const RAIN = `
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  float fade, k = hash1(aSeed.w * 50.0 + aSeed.x), scale = boxScale();
  vec3 rel = boxed(BOX * scale, (14.0 + floor(k * 5.0)) / 16.0, fade), world = cameraPosition + rel;
  float dist = length(rel), a = ramp() * fade * smoothstep(0.7, 3.0, dist);
  if (a < 0.004 || world.y < topAt(world.xz).x || caught(world, k)) return;
  a *= 0.75 + 0.5 * sheet(world.xz);
  vec3 v = uDrift; float speed = length(v);                 // fall as the moving camera sees it
  vec3 axis = v / max(speed, 0.01), look = rel / dist;
  vec3 side = cross(axis, look); side /= max(length(side), 0.02);
  float real = 0.0016 * (0.7 + 0.8 * k), wide = max(real, dist * uPixel * 0.55);
  world += axis * position.y * speed * 0.03 + side * position.x * 2.0 * wide;
  a *= pow(real / wide, 0.55) * 0.42;
  float toward = max(dot(look, uSunDir), 0.0);
  float glint; vec3 c = wetLight(world, glint) + uSunColor * 0.12 * pow(toward, 8.0);
  vColor = vec4(c, a);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const RAIN_F = `
varying vec2 vP; varying vec4 vColor;
void main() {
  float a = vColor.a * max(1.0 - vP.x * vP.x, 0.0) * (1.0 - smoothstep(0.3, 1.0, abs(vP.y))); // a streak is thinner than a pixel: at its edge vP runs past 1
  gl_FragColor = vec4(vColor.rgb, a);`;

// One drop hitting the highest surface at its place. Seven quads: a ring, a crown, five droplets thrown out on their own arcs.
const SPLASH = `
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  float rate = 2.6 + 1.6 * aSeed.z, life = uClock * rate + aSeed.w * 7.0, id = floor(life), t = life - id;
  float box = aSeed.z < 0.4 ? 12.0 : aSeed.z < 0.7 ? 26.0 : 60.0, part = position.z;
  vec2 mid = cameraPosition.xz + uForward.xz * box * 0.4;
  vec2 q = mod(fract(aSeed.xy + id * vec2(0.7549, 0.5698)) * box - mid - uRest, box) - box * 0.5;
  float fade = 1.0 - smoothstep(0.7, 1.0, max(abs(q.x), abs(q.y)) / (box * 0.5));
  vec3 world = vec3(mid.x + q.x, 0.0, mid.y + q.y); vec2 top = topAt(world.xz);
  world.y = top.x + 0.015;
  float dist = distance(world, cameraPosition), a = ramp() * fade * smoothstep(0.7, 2.0, dist);
  bool water = top.y > 1.5 && top.y < 2.5, grass = top.y > 2.5 && top.y < 3.5;
  if (a < 0.01 || water || (part > 0.5 && water) || (part < 1.5 && grass) || (part < 1.5 && top.y > 4.5) || (part > 1.5 && dist > 16.0)) return;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float k = hash1(aSeed.x * 60.0 + id * 0.37), power = (0.4 + 1.5 * k * k * k) * (grass ? 0.6 : 1.0);
  if (hash1(k * 23.0 + aSeed.y) > 0.36 + 0.6 * sheet(world.xz) || caught(world, hash1(k * 5.0 + aSeed.w))) return; // bunched by the gusts
  if (part < 1.5 && !water) for (int i = 0; i < 4; i++) if (abs(topAt(world.xz + (i < 2 ? vec2(float(i) * 0.4 - 0.2, 0.0) : vec2(0.0, float(i) * 0.4 - 1.0))).x - top.x) > 0.04) return; // none hangs over an edge
  if (part < 0.5) {
    float size = water ? (0.03 + 0.09 * sqrt(t)) * power : (0.012 + 0.036 * sqrt(t)) * clamp(power, 0.75, 1.25), big = max(size, dist * uPixel * 1.2);
    a *= size / big * (1.0 - t) * (water ? 0.11 * (1.0 - uSeason.w) : 0.13);                          // no rings on ice
    world += vec3(position.x, 0.0, position.y) * 2.0 * big;
  } else if (part < 1.5) {
    if (k < 0.62) return;                                                                // only the big ones raise a crown
    float up1 = 0.030 * power * sin(min(t * 1.7, 1.0) * 3.14159) + 0.003, wide = (0.012 + 0.034 * sqrt(t)) * power, big = max(wide, dist * uPixel * 0.9);
    a *= wide / big * 0.42 * smoothstep(0.62, 0.3, t);
    world += right * position.x * 2.0 * big + vec3(0.0, (position.y + 0.5) * max(up1, dist * uPixel), 0.0);
    vP += vec2(10.0, 0.0);
  } else {
    float n = part - 2.0, e = (n + hash1(k * 9.0 + n)) * 1.2566, s = hash1(k * 31.0 + n * 3.1), sec = t / rate;
    vec3 v = vec3(cos(e) * (0.25 + 0.45 * s), 0.8 + 0.9 * hash1(s * 13.0 + n), sin(e) * (0.25 + 0.45 * s)) * sqrt(power);
    vec3 off = v * sec; off.y -= 4.905 * sec * sec;
    if (off.y < 0.0) return;
    v.y -= 9.81 * sec;
    float real = 0.0022 + 0.002 * s, big = max(real, dist * uPixel * 0.6);
    a *= pow(real / big, 0.6) * 0.6 * smoothstep(16.0, 9.0, dist);
    vec2 dir = vec2(dot(v, right), dot(v, up)); dir /= max(length(dir), 0.01);        // drawn out along its own motion
    vec2 c = position.x * 2.0 * big * vec2(dir.y, -dir.x) + position.y * 2.0 * (big + length(v) * 0.006) * dir;
    world += off + right * c.x + up * c.y;
    vP += vec2(20.0, 0.0);
  }
  float glint; vec3 c = wetLight(world, glint); vColor = vec4(c, a * mix(mix(1.0, 0.75, uNight), 1.0, glint));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const SPLASH_F = `
varying vec2 vP; varying vec4 vColor;
void main() {
  float a;
  if (vP.x < 5.0) { float r = length(vP); a = smoothstep(0.72, 0.86, r) * (1.0 - smoothstep(0.86, 1.0, r)); }
  else if (vP.x < 15.0) { // a thin flaring sheet, brighter at its two edges, with a ragged rim
    vec2 p = vec2(vP.x - 10.0, (vP.y + 1.0) * 0.5); float wide = 0.45 + 0.5 * p.y, e = abs(p.x) / wide;
    a = smoothstep(1.0, 0.85, e) * (0.25 + 0.75 * smoothstep(0.4, 0.9, e)) * smoothstep(1.0, 0.65, p.y + 0.18 * sin(p.x * 14.0));
  } else a = smoothstep(1.0, 0.3, length(vec2(vP.x - 20.0, vP.y)));
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);`;

// Fine spray drifting over the ground in heavy rain. Thin and low, so it needs no soft edge where it meets the street.
const MIST = `
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  vec2 mid = cameraPosition.xz + uForward.xz * BOX.x * 0.4, q = mod(aSeed.xy * BOX.x + uFall.xz * (0.5 + aSeed.z) - mid - uRest, BOX.x) - BOX.x * 0.5;
  float fade = 1.0 - smoothstep(0.6, 1.0, max(abs(q.x), abs(q.y)) / (BOX.x * 0.5));
  vec3 world = vec3(mid.x + q.x, 0.0, mid.y + q.y); world.y = topAt(world.xz).x;
  float dist = distance(world, cameraPosition), t = uClock * 0.35 + aSeed.w * 20.0;
  float a = ramp() * fade * smoothstep(3.0, 9.0, dist) * (0.6 + 0.4 * sin(t)) * 0.075;
  if (a < 0.002) return;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  world += right * position.x * (4.0 + 4.0 * aSeed.z) + vec3(0.0, (position.y + 0.42) * (0.7 + 0.7 * aSeed.w), 0.0);
  vP.x += 10.0 * floor(aSeed.z * 9.0);
  float glint; vColor = vec4(wetLight(world, glint), a);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const MIST_F = `
varying vec2 vP; varying vec4 vColor;
void main() {
  float x = clamp(mod(vP.x + 2.0, 10.0) - 2.0, -1.0, 1.0), w = 0.6 + 0.25 * sin(vP.x * 5.0 + vP.y * 2.0) + 0.15 * sin(vP.x * 11.0 - vP.y * 3.0);
  float a = (1.0 - x * x) * (1.0 - x * x) * smoothstep(-1.0, -0.3, vP.y) * smoothstep(1.0, -0.4, vP.y) * w;
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);`;

// Drops gathering under a ledge, an awning's hem or a leaf, and letting go. aLedge: place and how long it takes to fill, in seconds; below 0: a fat drop.
// Two quads: the drop, and the ring where it lands.
const DRIP = `
attribute vec4 aLedge;
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  float fat = step(aLedge.w, 0.0), every = abs(aLedge.w), turn = uClock / every + aSeed.x, t = fract(turn) * every, hang = every * 0.35, sec = max(t - hang, 0.0);
  vec3 world = aLedge.xyz; float swell = smoothstep(0.0, hang, t);
  float glint, ground = -9.0;
  for (int i = 0; i < 4; i++) { float h = topAt(world.xz + vec2(i & 1, i >> 1) * 0.6 - 0.3).x; if (h < world.y - 0.12) ground = max(ground, h); } // what lies below, not the thing it hangs from
  if (ground < -5.0 || hash1(aSeed.y + 0.37 * mod(floor(turn), 97.0)) > 0.3 + 0.7 * uWeight) return; // drier: more drops miss their turn. The rhythm itself never changes, or all would jump
  float landed = sec - sqrt(max(world.y - ground, 0.0) / 4.905);
  if (position.z > 0.5) {
    if (landed < 0.0 || landed > 0.35 || aLedge.y < -50.0) return;
    world.y = ground + 0.015; float near = distance(world, cameraPosition), size = max((0.012 + 0.11 * landed) * (1.0 + 0.2 * fat), near * uPixel * 1.2);
    if (topAt(world.xz).y > 4.5 || abs(topAt(world.xz).x - ground) > 0.04) return;
    world += vec3(position.x, 0.0, position.y) * 2.0 * size;
    vColor = vec4(wetLight(world, glint), 0.35 * (1.0 - landed / 0.35) * smoothstep(24.0, 12.0, near) * step(aSeed.z * (1.0 - 0.6 * fat), uWeight * 1.1));
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0); return;
  }
  vP += vec2(20.0, 0.0);
  world.y -= 4.905 * sec * sec;
  float dist = distance(world, cameraPosition), a = smoothstep(0.7, 2.0, dist) * smoothstep(42.0, 25.0, dist) * step(aSeed.z * (1.0 - 0.6 * fat), uWeight * 1.1);
  if (a < 0.01 || landed > 0.0 || sec > 2.2) return;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  float real = (0.0028 + 0.0022 * fat) * swell, big = max(real, dist * uPixel * 0.55);
  a *= pow(real / big, 0.55) * 0.8;
  world += right * position.x * 2.0 * big + vec3(0.0, position.y * 2.0 * (big * 1.3 + 9.81 * sec * 0.012), 0.0);
  vec3 c = wetLight(world, glint); vColor = vec4(c, a * mix(mix(1.0, 0.65, uNight), 1.0, glint));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const SNOW = `
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  float fade, k = hash1(aSeed.w * 50.0 + aSeed.x), scale = boxScale();
  vec3 rel = boxed(BOX * scale, (11.0 + floor(k * 9.0)) / 16.0, fade);
  float t = uClock * (0.6 + k), ph = aSeed.y * 40.0;
  rel += vec3(sin(t + ph), 0.3 * sin(t * 1.7 + ph), cos(t * 0.8 + ph * 1.3)) * 0.35;
  vec3 world = cameraPosition + rel;
  // Gusts: patches that travel with the wind, where flakes swing round each other in slow rolls.
  vec2 g = world.xz - uBlown; float gust = smoothstep(-0.2, 0.9, sin(g.x * 0.11 + 0.7 * sin(g.y * 0.07)) * sin(g.y * 0.09 + 1.3));
  float wx = world.x + uGroundAt.x; world += vec3(sin(world.y * 0.9 + t * 1.6), 0.6 * cos(wx * 0.7 + t * 1.9), sin(wx * 0.6 - t * 1.4)) * gust * (0.35 + 0.05 * length(uWind));
  world += wake(world, k); rel = world - cameraPosition;
  float dist = length(rel), a = ramp() * fade * smoothstep(0.6, 3.0, dist);
  if (a < 0.004 || world.y < topAt(world.xz).x || k > 0.4 && caught(world, hash1(k * 3.0))) return;
  float s = hash1(k * 17.0 + aSeed.z), real = 0.008 + 0.02 * s * s, big = max(real, dist * uPixel * 1.1);
  a *= pow(real / big, 0.45) * 0.95;
  float toward = max(dot(rel / dist, uSunDir), 0.0);
  vec3 c = uAmbient * 0.95 + uHorizonColor * 0.3 + uSunColor * (0.12 + 0.3 * pow(toward, 6.0)) + lamps(world) * 0.6;
  // Against a bright sky a flake would turn into a dark speck: let the sky behind shine through it, and thin whatever is still darker.
  vec3 behind = skyColor(rel / dist), luma = vec3(0.21, 0.72, 0.07);
  float need = dot(behind, luma) * 1.12, have = dot(c, luma);
  c = mix(c, vec3(need) * 0.6 + behind * 0.45, 0.85 * smoothstep(0.0, 0.35, 1.0 - have / max(need, 1e-4)));
  a *= mix(0.45, 1.0, smoothstep(0.7, 1.0, dot(c, luma) / max(need, 1e-4)));
  c += vec3(0.7, 0.8, 1.0) * uFlash * 0.5;
  vColor = vec4(c, a);
  vec4 mv = viewMatrix * vec4(world, 1.0); mv.xy += position.xy * 2.0 * big;
  gl_Position = projectionMatrix * mv;
}`;
const SNOW_F = `
varying vec2 vP; varying vec4 vColor;
void main() {
  gl_FragColor = vec4(vColor.rgb, vColor.a * (1.0 - smoothstep(0.25, 1.0, length(vP))));`;

// Leaves and petals: creased quads that tumble. Height is measured from the street, not from the camera.
// One program for both: uBox is the box they fall in, w is 1 for petals.
const LEAF = `uniform vec4 uBox;
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  float k = hash1(aSeed.w * 50.0 + aSeed.x), speed = (12.0 + floor(k * 8.0)) / 16.0, t = uClock * (0.8 + k), ph = aSeed.w * 40.0;
  vec3 BOX = uBox.xyz, p = aSeed.xyz * BOX + uFall * speed;
  vec2 q = mod(p.xz - cameraPosition.xz - uRest, BOX.xz) - BOX.xz * 0.5;
  vec3 world = vec3(cameraPosition.x + q.x, 0.16 + mod(p.y, BOX.y), cameraPosition.z + q.y);
  float fade = 1.0 - smoothstep(0.7, 1.0, max(abs(q.x), abs(q.y)) / (BOX.x * 0.5));
  fade *= smoothstep(0.16, 0.4, world.y) * (1.0 - smoothstep(BOX.y * 0.7, BOX.y, world.y));
  world += vec3(sin(t * 1.3 + ph), 0.0, cos(t * 1.1 + ph * 1.7)) * 0.5 * min(world.y, 1.0);
  world += wake(world, k);
  float dist = distance(world, cameraPosition), a = ramp() * fade * smoothstep(0.7, 2.5, dist);
  vec2 low = topAt(world.xz); if (a < 0.01 || low.y > 1.5 && low.y < 2.5) return; world.y += low.x < uBase + 5.0 ? max(low.x, uBase - 8.0) : uBase; // over the ground, which slopes; a house hides its own
  vec3 axis = normalize(vec3(hash1(ph) - 0.5, hash1(ph + 1.0) - 0.5, hash1(ph + 2.0) - 0.5) + 0.01);
  float ang = t * 2.4 + ph, c = cos(ang), s = sin(ang);
  #define TURN(v) ((v) * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c))
  float real = mix(0.055, 0.032, uBox.w) * (0.7 + 0.6 * aSeed.y), big = max(real, dist * uPixel * 1.2);
  a *= real / big;
  world += TURN(position) * 2.0 * big;
  vec3 n = TURN(normal);
  float sun = abs(dot(n, uSunDir)) * smoothstep(-0.02, 0.05, uSunDir.y);
  vec3 tint = uBox.w > 0.5 ? mix(vec3(0.80, 0.30, 0.42), vec3(0.88, 0.62, 0.68), k) : mix(mix(vec3(0.50, 0.10, 0.03), vec3(0.62, 0.27, 0.04), smoothstep(0.0, 0.6, k)), vec3(0.60, 0.43, 0.08), smoothstep(0.6, 1.0, k));
  // ponytail: no shadow lookup, so direct sun counts half.
  vColor = vec4(tint * (uAmbient * 1.1 + uSunColor * 0.16 * (0.3 + sun) + lamps(world) * 0.5 + uFlash * 0.4), a);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const LEAF_F = `
uniform vec4 uBox; varying vec2 vP; varying vec4 vColor;
void main() {
  float y = 1.0 - vP.y * vP.y, wide = uBox.w > 0.5 ? 0.8 * sqrt(max(y, 0.0)) : 0.62 * y * (1.0 + 0.25 * sin(vP.y * 14.0)), r = abs(vP.x) / max(wide, 0.01) + 0.15 * vP.y * vP.y, w = max(fwidth(r), 0.02);
  float vein = 1.0 - 0.25 * (1.0 - uBox.w) * (1.0 - smoothstep(0.0, 0.12, abs(vP.x)));
  gl_FragColor = vec4(vColor.rgb * vein, vColor.a * (1.0 - smoothstep(1.0 - w, 1.0 + w, r)) * step(abs(vP.y), 0.97));`;

// What the hero and the cars throw up. aFrom: place, start time. aKick: velocity, kind (0 drop, 1 spray, 2 snow, 3 leaf, 4 foam ring, 5 bubble, 6 silt; the last two under water). aLook: size, life, seed, drag.
const KICK = `
attribute vec4 aFrom, aKick, aLook; uniform float uSunk;
void main() {
  vP = uv * 2.0 - 1.0; vColor = vec4(0.0); gl_Position = GONE;
  float t = uTime - aFrom.w, kind = aKick.w, life = aLook.y, drag = aLook.w, seed = aLook.z;
  if (t < 0.0 || t > life || life <= 0.0) return;
  float g = kind < 0.5 ? 9.81 : kind < 1.5 ? 0.6 : kind < 2.5 ? 3.2 * step(seed, 0.6) + 0.5 : 1.1, run = (1.0 - exp(-drag * t)) / drag, q = t / life;
  vec3 v = aKick.xyz * exp(-drag * t) - vec3(0.0, g * run, 0.0), world = aFrom.xyz + aKick.xyz * run;
  world.y -= g * (t - run) / drag;
  if (kind > 4.5) world = aFrom.xyz + aKick.xyz * t + (kind < 5.5 ? vec3(sin(t * 7.0 + seed * 40.0), 0.0, cos(t * 6.1 + seed * 70.0)) * 0.03 : vec3(sin(t * 0.7 + seed * 40.0), cos(t * 0.5 + seed * 90.0), sin(t * 0.6 + seed * 70.0)) * 0.12);
  if (kind > 0.5 && kind < 3.5) world.xz += uWind * 0.35 * (t - run);
  if (kind > 2.5 && kind < 3.5) world.xz += vec2(sin(t * 5.0 + seed * 40.0), cos(t * 4.3 + seed * 70.0)) * 0.25 * min(t, 1.0);
  float ground = topAt(world.xz).x, dist = distance(world, cameraPosition), a = smoothstep(0.4, 1.2, dist);
  if (kind < 4.5 && world.y < uSunk) return; // no drops, dust or leaves under water
  if (kind < 3.5 && world.y < min(ground, aFrom.y) - 0.02) { if (kind < 0.5) return; world.y = min(ground, aFrom.y) + 0.02; }
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float glint; vec3 c = wetLight(world, glint) + uSunColor * 0.05;
  float real = aLook.x;
  if (kind < 0.5) {
    float big = max(real, dist * uPixel * 0.7); a *= pow(real / big, 0.6) * 0.85 * (1.0 - q * q);
    v -= uMove; vec2 dir = vec2(dot(v, right), dot(v, up)); float smear = length(dir) * 0.007; dir /= max(length(dir), 0.01); // blurred by how it moves across the picture
    a *= pow(big / (big + smear), 0.5) * mix(mix(1.0, 0.75, uNight), 1.0, glint); big *= 1.35;                               // the same light over a longer, softer streak
    vec2 o = position.x * 2.0 * big * vec2(dir.y, -dir.x) + position.y * 2.0 * (big + smear) * dir;
    world += right * o.x + up * o.y; vP += vec2(20.0, 0.0);
  } else if (kind < 2.5) {
    float grow = kind < 1.5 ? 1.0 + 3.5 * sqrt(q) : seed < 0.6 ? 1.0 : 6.0 + 14.0 * sqrt(q), big = max(real * grow, dist * uPixel * 0.7);
    a *= kind < 1.5 ? 0.13 * (1.0 - q) * smoothstep(0.0, 0.08, q) : seed < 0.6 ? 0.95 * (1.0 - q * q) : 0.34 * (1.0 - q);
    if (kind > 1.5) c = uAmbient * 0.95 + uHorizonColor * 0.25 + uSunColor * 0.2 + lamps(world) * 0.7;
    if (kind < 1.5 || seed > 0.6) world.y = max(world.y, min(ground, aFrom.y) + 0.7 * big); // a wisp rolls over the ground, it is not cut by it
    world += (right * position.x + up * position.y) * 2.0 * big;
    vP += vec2(kind < 1.5 || seed > 0.6 ? 40.0 + 10.0 * floor(seed * 7.0) : 20.0, 0.0);
  } else if (kind < 3.5) {
    float r = t * 6.0 + seed * 40.0; vec3 n = normalize(vec3(cos(r), 0.7 + sin(r * 0.7), sin(r))), s = normalize(cross(n, vec3(0.3, 0.2, 1.0)));
    world += (s * position.x + cross(n, s) * position.y) * 2.0 * max(real, dist * uPixel);
    a *= 1.0 - smoothstep(0.8, 1.0, q);
    c = mix(uSeason.x > 0.5 ? vec3(0.84, 0.5, 0.58) : vec3(0.55, 0.12, 0.03), uSeason.x > 0.5 ? vec3(0.88, 0.62, 0.68) : vec3(0.60, 0.38, 0.06), seed) * (uAmbient * 1.1 + uSunColor * 0.12 + lamps(world) * 0.5);
    vP += vec2(30.0, 0.0);
  } else if (kind > 4.5) {
    float big = max(real * (1.0 + 0.25 * q), dist * uPixel * 0.8); a = smoothstep(0.12, 0.4, dist) * smoothstep(0.0, kind < 5.5 ? 0.03 : 0.2, q) * smoothstep(1.0, kind < 5.5 ? 0.97 : 0.8, q) * (kind < 5.5 ? 0.9 : 0.55) * min(1.0, real / big * 1.6);
    c = uAmbient * 0.8 + uHorizonColor * 0.4 + uSunColor * 0.12 + 0.03 * uNight; if (kind > 5.5) c *= vec3(0.55, 0.52, 0.40);
    world += (right * position.x + up * position.y * (kind < 5.5 ? 0.8 : 1.0)) * 2.0 * big; vP += vec2(kind < 5.5 ? 110.0 : 120.0, 0.0);
  } else {
    world.y = aFrom.y + 0.03; float size = real * (0.25 + sqrt(q)); a *= 0.36 * (1.0 - q) * (1.0 - q) * smoothstep(0.5, 1.5, dist) * step(aFrom.y, cameraPosition.y); float w = seed * 6.2832;
    world += vec3(position.x * cos(w) - position.y * sin(w), 0.0, position.x * sin(w) + position.y * cos(w)) * 2.0 * size;
  }
  vColor = vec4(c + uFlash * 0.3, a);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const KICK_F = `
varying vec2 vP; varying vec4 vColor;
float bubbles(vec2 p) { // 1 in the middle of the nearest of scattered points, 0 far from all of them
  vec2 c = floor(p), f = p - c; float d = 1.0;
  for (int i = 0; i < 9; i++) { vec2 g = vec2(i % 3, i / 3) - 1.0, h = fract(sin(vec2(dot(c + g, vec2(127.1, 311.7)), dot(c + g, vec2(269.5, 183.3)))) * 43758.5453), o = g + h - f; d = min(d, dot(o, o)); }
  return 1.0 - sqrt(d);
}
void main() {
  float a;
  if (vP.x < 10.0) { float r = length(vP), w = atan(vP.y, vP.x); a = smoothstep(0.15, 0.80 + 0.08 * sin(w * 5.0), r) * smoothstep(1.0, 0.70, r + 0.05 * sin(w * 9.0 + 2.0 * sin(w * 4.0)));
    float left = sqrt(clamp(vColor.a / 0.36, 0.0, 1.0)), film = 0.62 * bubbles(vP * 5.0) + 0.38 * bubbles(vP * 12.0 + 7.3); // patches first, single dots as it thins
    a = smoothstep(0.0, 0.3, film - 0.86 + 0.42 * a * (0.3 + 0.7 * left) + 0.12 * smoothstep(0.6, 0.85, r) * a) * smoothstep(0.0, 0.25, a) * (0.6 + 0.4 * smoothstep(0.45, 0.85, r)); }
  else if (vP.x > 115.0) { a = smoothstep(1.0, 0.5, length(vec2(vP.x - 120.0, vP.y))); if (a < 0.2) discard; } // these write depth
  else if (vP.x > 100.0) { vec2 p = vec2(vP.x - 110.0, vP.y); float l = length(p); a = smoothstep(1.0, 0.92, l) * (0.10 + 0.75 * smoothstep(0.55, 0.95, l) + smoothstep(0.30, 0.12, length(p - vec2(-0.3, 0.45)))); if (a < 0.05) discard; } // a bright rim and a glint
  else if (vP.x < 25.0) a = smoothstep(1.0, 0.1, length(vec2(vP.x - 20.0, vP.y)));
  else if (vP.x > 35.0) { // a torn wisp, not a ball
    float n = floor((vP.x - 35.0) / 10.0); vec2 p = vec2(vP.x - 40.0 - n * 10.0, vP.y); float w = atan(p.y, p.x), l = length(p);
    a = smoothstep(1.0, 0.0, l * (1.25 + 0.22 * sin(w * 3.0 + n * 2.0) + 0.14 * sin(w * 7.0 - n))) * (0.65 + 0.35 * sin(p.x * 6.0 + n) * sin(p.y * 5.0 - n * 1.7));
  } else a = step(abs(vP.x - 30.0), 0.62 * (1.0 - vP.y * vP.y));
  if (vColor.a * a < 0.02) discard; // seen from under water these write depth: no clear box round a drop
  #ifdef TONE_MAPPING // at low quality bubbles and motes are laid over the dark water as the screen shows it (underwater.js), where a thin film counts for less
    if (vP.x > 100.0) { gl_FragColor = vec4(vColor.rgb * 1.5, pow(vColor.a * a, 0.45)); } else
  #endif
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);`;

// Footprints multiply whatever snow lies below, so they are right in any light. aPrint: place, turn. aInfo: snow fallen before it, depth, foot.
const PRINT = `
attribute vec4 aPrint; attribute vec3 aInfo; uniform float uFallen; varying vec3 vMark; flat varying float vWater;
void main() {
  vP = uv * 2.0 - 1.0; vP.x *= sign(aInfo.z); gl_Position = GONE; vWater = abs(aInfo.z) - 1.0; // 0 in snow, 1 a wet sole, 2 spots of water
  float left = vWater > 0.5 ? aInfo.y * smoothstep(20.0, 6.0, uTime - aInfo.x) * (1.0 - uWet) : aInfo.y * (1.0 - smoothstep(0.0, 1.0, uFallen - aInfo.x)) * smoothstep(0.1, 0.3, uSnow);
  vec3 world = aPrint.xyz; float dist = distance(world, cameraPosition); left *= smoothstep(60.0, 35.0, dist);
  if (left < 0.01) return;
  float s = sin(aPrint.w), c = cos(aPrint.w);
  world += vec3(c * position.x * 0.17 + s * position.y * 0.36, 0.012, -s * position.x * 0.17 + c * position.y * 0.36);
  vMark = vec3(left, dot(uSunDir.xz, vec2(c, -s)) * aInfo.z, dot(uSunDir.xz, vec2(s, c)));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const PRINT_F = `
varying vec2 vP; varying vec3 vMark; flat varying float vWater;
float hole(vec2 p) { // signed distance, about: sole and heel
  float sole = length((p - vec2(0.06, 0.30)) / vec2(0.56, 0.58)) - 1.0, heel = length((p - vec2(0.0, -0.56)) / vec2(0.44, 0.30)) - 1.0;
  return min(sole * 0.5, heel * 0.35);
}
void main() {
  if (vWater > 0.5) { // dries from the edge inwards
    float d = hole(vP) * 2.0; if (vWater > 1.5) { d = 1.0; for (int i = 0; i < 4; i++) { float n = float(i); d = min(d, length((vP - vec2(sin(n * 2.4 + vMark.y * 9.0), cos(n * 2.9 + vMark.z * 7.0)) * 0.62) * vec2(1.0, 2.0)) - 0.10 - 0.07 * n); } }
    gl_FragColor = vec4(vec3(1.0 - 0.5 * min(vMark.x * 1.6, 1.0) * smoothstep(0.02, -0.10, d + 0.30 * (1.0 - vMark.x))), 1.0); return;
  }
  float d = hole(vP), w = max(fwidth(d), 0.02), in_ = smoothstep(w, -w - 0.05, d), rim = smoothstep(0.16, 0.05, d) * (1.0 - in_);
  vec2 g = vec2(hole(vP + vec2(0.05, 0.0)) - d, hole(vP + vec2(0.0, 0.05)) - d) * 20.0;
  float lit = clamp(dot(g, vMark.yz), -1.0, 1.0);                                       // the far wall catches the sun
  vec3 m = mix(vec3(1.0), vec3(0.68, 0.70, 0.745) * (1.0 + 0.07 * sin(vP.y * 38.0)) + 0.16 * lit * smoothstep(-0.3, 0.0, d), in_);
  m *= 1.0 + rim * (0.10 - 0.16 * lit);                                                  // and the raised rim, on its other side
  gl_FragColor = vec4(mix(vec3(1.0), m, vMark.x), 1.0);
  return;`;

// Deep water behind a swimmer: drawn after the hero and before the water, which is clear near them. See SWIM_GLSL.
function deepSheet(ctx, uSurface) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.ShaderMaterial({ name: 'deep water', uniforms: { ...ctx.uniforms, ...ctx.mirror, uSurface }, side: THREE.DoubleSide,
    vertexShader: `uniform vec4 uBodyA, uBodyB; varying vec3 vW; void main() {
      vec3 mid = 0.5 * (uBodyA.xyz + uBodyB.xyz), dir = normalize(mid - cameraPosition), h = 0.5 * (uBodyA.xyz - uBodyB.xyz);
      vW = mid + dir * (abs(dot(h, dir)) + 2.2) + // behind all of the clear patch: nearer, the sky would show past its top edge
         vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * position.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * position.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
    fragmentShader: `varying vec3 vW; uniform float uSurface; uniform vec2 uGroundAt; uniform mat4 projectionMatrix; ${UNIFORMS_GLSL}${ctx.noiseGLSL}${SWIM_GLSL} void main() {
      if (vW.y > uSurface) discard;
      vec3 r = normalize(vW - cameraPosition), at; float t = max(wayTo(cameraPosition, r, at) + 0.4, (uSurface - 0.04 - cameraPosition.y) / min(r.y, -1e-4)); // close behind the hero, but always 4 cm under the surface: 5 cm along a flat ray is one pixel of depth
      vec4 q = projectionMatrix * viewMatrix * vec4(cameraPosition + r * t, 1.0); gl_FragDepth = 0.5 + 0.5 * q.z / q.w; // so it hides the bed of the lake and the quay below the water
      gl_FragColor = vec4(uSurface > 0.5 ? deepLake() : deepRiver(vW.xz + uGroundAt), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` }));
  mesh.name = 'deep water'; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 4.5; mesh.layers.set(1); ctx.scene.add(mesh);
  return mesh;
}
const flat = () => new THREE.PlaneGeometry(1, 1);
function stack(n) { // n flat quads, numbered in z
  const g = new THREE.BufferGeometry(), p = [], t = [], ix = [];
  for (let k = 0; k < n; k++) { p.push(-0.5, 0.5, k, 0.5, 0.5, k, -0.5, -0.5, k, 0.5, -0.5, k); t.push(0, 1, 1, 1, 0, 0, 1, 0); ix.push(...[0, 2, 1, 2, 3, 1].map(i => i + k * 4)); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2)); g.setIndex(ix);
  return g;
}
function creased() {
  const g = new THREE.PlaneGeometry(1, 1, 2, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.abs(p.getX(i)) * 0.4);
  g.computeVertexNormals();
  return g;
}

// Heights from above, 144 m square round the camera, 28 cm a texel, drawn from the city's own meshes: roofs, streets with kerbs and slopes, lakes, bridges and viaducts. r: height, g: kind (see topAt).
// Drawn again when the camera has gone 8 m or a tile came. Tree crowns let some through, so they have a coarse map of their own: r top, g underside.
// ponytail: cornices, signs and lamp posts let the rain through: they are thinner than a texel.
function heights(ctx) {
  const SIZE = 512, HALF = 72, O = ctx.origin, L = 7, STEP = 8, SHOWN = /^(tile (walls|crowns|trim)|streets( .+)?|lake|crossings? .+|viaducts|landmarks)$/, MOST = 1024, BOXES = 4096, HIGH = 700, R = ctx.renderer, uTopAt = { value: new THREE.Vector3(1e6, 1e6, HALF) };
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.FloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), crown = new THREE.WebGLRenderTarget(SIZE / 2, SIZE / 2, { type: THREE.HalfFloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const eye = new THREE.OrthographicCamera(-HALF, HALF, -HALF, HALF, 1, HIGH + 40); eye.rotation.x = -Math.PI / 2; eye.layers.set(L);
  const mat = new THREE.ShaderMaterial({ name: 'heights', uniforms: { uTileBase, uClass: { value: null }, uKerb: { value: null } }, side: THREE.DoubleSide, blending: THREE.NoBlending, toneMapped: false, // uClass, uKerb: from the tile that is drawn, see streets.js
    vertexShader: `#include <tile_pars_vertex>
attribute float aWhat; attribute vec2 aCol; varying vec3 vW; varying vec2 vAt; flat varying int vWhat;
#include <common>
#include <batching_pars_vertex>
void main() { vec4 p = vec4(position, 1.0); vAt = position.xz / 32768.0 + 0.5; // as streets.js
#include <batching_vertex>
#ifdef USE_BATCHING
p = batchingMatrix * p;
#endif
#ifdef USE_INSTANCING
p = instanceMatrix * p;
#endif
p = modelMatrix * p; vW = p.xyz; vWhat = int(aWhat + 0.5) & 31; gl_Position = projectionMatrix * viewMatrix * p;
uint part = uint(aCol.y + step(aCol.y, -0.5) * 65536.0) & 255u; if (part > 1u && part < 5u) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); } // rain falls through the gratings of fire escapes`,
    fragmentShader: `varying vec3 vW; varying vec2 vAt; flat varying int vWhat; uniform sampler2D uClass, uKerb; void main() { vec4 k = texture2D(uClass, vAt); bool lawn = vWhat == 0 && k.b > 0.5 && k.g < 0.5 && texture2D(uKerb, vAt).g < -0.15; float steep = length(vec2(dFdx(vW.y), dFdy(vW.y))) / ${(2 * HALF / SIZE).toFixed(5)}; if (steep > 8.0) discard; // walls, seen edge on
      gl_FragColor = vec4(vW.y, vWhat == 7 || vWhat == 10 ? 2.0 : steep > 0.3 ? 5.0 : vWhat == 1 || vWhat == 5 || vWhat == 6 ? 0.0 : lawn || vWhat == 2 || vWhat == 4 || vWhat == 13 ? 3.0 : 1.0, 0.0, 1.0); }` });
  const g = new THREE.InstancedBufferGeometry(), disc = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3), span = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 2), 2); g.index = flat().index; g.setAttribute('position', flat().attributes.position); g.setAttribute('aDisc', disc); g.setAttribute('aSpan', span);
  const green = new THREE.Mesh(g, crownMaterial(uTopAt)); green.frustumCulled = false; const wood = new THREE.Scene().add(green), clear = new THREE.Color(), sea = new THREE.Color(0, 2, 0), none = new THREE.Color(-99, -99, 0), crowns = []; wood.matrixWorldAutoUpdate = false;
  // What the player can stand on also keeps the rain off: sheds, canopies, screens, stations, bridges. Awnings are not solid and come from the list of things, with the hems that drip.
  const solid = new Map(), hems = [], V = [0, 1, 2].map(() => new THREE.Vector3()), M4 = new THREE.Matrix4(), boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), mat, BOXES); boxes.name = 'rain boxes'; boxes.setColorAt(0, new THREE.Color()); boxes.frustumCulled = false; boxes.layers.set(L); ctx.scene.add(boxes); // with colours like the crossings: one program for both
  ctx.world.on('solids', (k, a) => { if (!a || a.e0) return void solid.delete(k); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < a.length; i += 9) { const r = a[i + 3] + a[i + 5]; x0 = Math.min(x0, a[i] - r); x1 = Math.max(x1, a[i] + r); z0 = Math.min(z0, a[i + 2] - r); z1 = Math.max(z1, a[i + 2] + r); } solid.set(k, { a, x0, x1, z0, z1 }); });
  function roofs(x, z) {
    let n = 0; hems.length = 0; const put = (px, py, pz, hx, hy, hz, c, s, drop) => { if (n < BOXES) boxes.setMatrixAt(n++, M4.makeBasis(V[0].set(c * hx, 0, s * hx), V[1].set(0, hy, 0), V[2].set(-s * hz, -drop, c * hz)).setPosition(px, py, pz)); };
    for (const q of solid.values()) if (q.x0 < x + HALF && q.x1 > x - HALF && q.z0 < z + HALF && q.z1 > z - HALF) for (let i = 0, a = q.a; i < a.length; i += 9) if (Math.abs(a[i] - x) < HALF + a[i + 3] + a[i + 5] && Math.abs(a[i + 2] - z) < HALF + a[i + 3] + a[i + 5]) put(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5], a[i + 6], a[i + 7], 0);
    const rows = ctx.tileShops?.data; for (const { t, n: m, kind, data } of ctx.props?.tiles.values() ?? []) if (m && t.x0 < x + HALF && t.x0 + 512 > x - HALF && t.z0 < z + HALF && t.z0 + 512 > z - HALF) for (let i = 0, o = 0; i < m; i++, o += WIDE) {
      if (kind[i] !== KIND.awning || Math.abs(data[o] + t.x0 - x) > HALF || Math.abs(data[o + 2] + t.z0 - z) > HALF || rows && rows[(data[o + 10] | 0) * 4 + 2] < 115) continue; // as in things.js
      const c = Math.cos(data[o + 3]), s = Math.sin(data[o + 3]), w = data[o + 4] / 2, ax = data[o] + t.x0, y = data[o + 1], az = data[o + 2] + t.z0; put(ax + s * 0.66, y + 2.9, az + c * 0.66, w, 0.03, 0.64, c, -s, 0.31); hems.push([ax + s * 1.32 - c * w, az + c * 1.32 + s * w, c, -s, 2 * w, y + 2.36]);
    }
    boxes.count = n; boxes.instanceMatrix.clearUpdateRanges(); boxes.instanceMatrix.addUpdateRange(0, n * 16); boxes.instanceMatrix.needsUpdate = true;
  }
  let X = 1e9, Z = 1e9, last = 0, stale = true; for (const k of ['added', 'dropped', 'solids', 'origin']) ctx.world.on(k, () => { stale = true; });
  return { uTop: { value: target.texture }, uCrown: { value: crown.texture }, uTopAt, hems, crowns, draw() {
    const p = ctx.camera.position, F = ctx.camera.matrixWorld.elements, x = Math.round((p.x - F[8] * HALF * 0.35) / STEP) * STEP, z = Math.round((p.z - F[10] * HALF * 0.35) / STEP) * STEP; const now = performance.now(); if (x === X && z === Z && !stale && now - last < 2000) return; last = now; // now and then anyway: some meshes come a while after their solids
    X = x; Z = z; stale = false; uTopAt.value.set(x - O.x, z - O.z, HALF); eye.position.set(x - O.x, HIGH, z - O.z); eye.updateMatrixWorld(); roofs(x, z); crowns.length = 0;
    for (let i = Math.floor((x - HALF - 10) / 512); i <= Math.floor((x + HALF + 10) / 512); i++) for (let j = Math.floor((z - HALF - 10) / 512); j <= Math.floor((z + HALF + 10) / 512); j++) { const C = ctx.green?.at(i * 512 + 1, j * 512 + 1)?.near?.crowns; if (C) for (let k = 0; k < C.length && crowns.length < MOST; k += 5) if (Math.abs(C[k] - x) < HALF + 8 && Math.abs(C[k + 2] - z) < HALF + 8) crowns.push({ x: C[k], z: C[k + 2], r: C[k + 3], low: C[k + 1] - 0.5 * C[k + 3], top: C[k + 1] + 0.9 * C[k + 3] }); }
    crowns.forEach((c, i) => { disc.setXYZ(i, c.x - O.x, c.z - O.z, c.r); span.setXY(i, c.top, c.low); }); g.instanceCount = crowns.length; disc.needsUpdate = span.needsUpdate = true;
    ctx.scene.traverse(o => { if (o.isLight || o.isMesh && SHOWN.test(o.name)) o.layers.enable(L); }); // the lights too: with none in view three would compile the next shadows anew
    const S = ctx.scene, M = R.shadowMap, old = R.getRenderTarget(), alpha = R.getClearAlpha(), auto = R.autoClear, { autoUpdate, needsUpdate } = M, fog = S.fog; R.getClearColor(clear); M.autoUpdate = M.needsUpdate = false;
    R.setRenderTarget(target); R.setClearColor(sea, 1); R.autoClear = true; S.overrideMaterial = mat; S.fog = null;
    try { R.render(S, eye); } finally { S.overrideMaterial = null; S.fog = fog; M.autoUpdate = autoUpdate; M.needsUpdate = needsUpdate; }
    R.setRenderTarget(crown); R.setClearColor(none, 1); R.render(wood, eye); R.setRenderTarget(old); R.setClearColor(clear, alpha); R.autoClear = auto;
  } };
}
const crownMaterial = uTopAt => new THREE.ShaderMaterial({ name: 'heights', uniforms: { uTopAt }, side: THREE.DoubleSide, blending: THREE.NoBlending, toneMapped: false,
  vertexShader: 'attribute vec3 aDisc; attribute vec2 aSpan; uniform vec3 uTopAt; varying vec2 vOn; flat varying vec2 vSpan; void main() { vOn = position.xy * 2.0; vSpan = aSpan; gl_Position = vec4((aDisc.xy + vOn * aDisc.z - uTopAt.xy) / uTopAt.z, 0.9 - (aSpan.x + 10.0) / 400.0, 1.0); }',
  fragmentShader: 'varying vec2 vOn; flat varying vec2 vSpan; void main() { float r = dot(vOn, vOn); if (r > 1.0) discard; gl_FragColor = vec4(mix(vSpan.y, vSpan.x, sqrt(1.0 - r)), vSpan.y, 0.0, 1.0); }' });

export function install(ctx) {
  sense(ctx); // under water or not is settled before this frame's particles
  ctx.uniforms.uLie ??= { value: new THREE.Vector3() };
  const lie = new THREE.Vector3(), { camera, uniforms: U } = ctx, O = ctx.origin, street = ctx.terrainY, LAKE = 0.5; // everything handed to a shader is written less O
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), above = ctx.tops = heights(ctx);
  const shared = {
    uTop: above.uTop, uCrown: above.uCrown, uBlown: { value: new THREE.Vector2() }, uTopAt: above.uTopAt, uHero: { value: new THREE.Vector4() }, uHeroVel: { value: new THREE.Vector3() }, uFallen: { value: 0 }, uBase: { value: 0 }, uSunk: { value: -1e4 }, uGroundAt: ctx.mirror.uGroundAt ?? { value: new THREE.Vector2() },
    uAmbient: { value: new THREE.Color() }, uForward: { value: new THREE.Vector3() }, uPixel: { value: 0.001 }, uClock: { value: 0 },
    uDrift: { value: new THREE.Vector3() }, uMove: { value: new THREE.Vector3() },
    uLights: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uBeams: { value: Array.from({ length: 16 }, () => new THREE.Vector2()) },
  };

  const kind = (name, count, box, geometry, vertex, fragment, velocity, weight, attributes = {}, params = {}) => {
    const g = new THREE.InstancedBufferGeometry(), r = ctx.rng('particles ' + name);
    g.index = geometry.index;
    Object.assign(g.attributes, geometry.attributes);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, r), 4));
    for (const k in attributes) g.setAttribute(k, attributes[k]);
    const own = { uRest: { value: new THREE.Vector2() }, uFall: { value: new THREE.Vector3() }, uWeight: { value: 0 }, uCount: { value: count }, uBox: { value: new THREE.Vector4(...box, +(name === 'spring petals')) } };
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      name, uniforms: { ...U, ...shared, ...own }, defines: vertex === LEAF ? {} : { BOX: `vec3(${box.map(v => v.toFixed(1))})` },
      vertexShader: COMMON + vertex,
      fragmentShader: fragment + '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, // everything is within 200 m and already fades out
      ...params,
    }));
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    mesh.visible = false;
    mesh.layers.set(1);
    ctx.scene.add(mesh);
    return { mesh, g, own, count, box, velocity, weight };
  };

  // velocity: [share of the wind, fall speed]. weight: how much of it is in the air now.
  const rain = () => U.uRain.value, wet = () => 1 - 0.6 * U.uRain.value, dry = () => 1 - U.uSnowfall.value;
  const low = y => camera.position.y - shared.uBase.value < y;
  const DRIPS = ctx.quality ? 3200 : 800, aLedge = new THREE.InstancedBufferAttribute(new Float32Array(DRIPS * 4), 4), dripAt = new THREE.Vector3(1e9, 0, 0), roll = ctx.rng('drips');
  const kinds = [
    kind('rain', 24000, [22, 16, 22], flat(), RAIN, RAIN_F, [0.55, 9], rain),
    kind('splashes', 8000, [1, 1, 1], stack(7), SPLASH, SPLASH_F, [0, 0], rain),
    kind('rain mist', 90, [46, 1, 46], flat(), MIST, MIST_F, [0.25, 0], () => 0.35 * rain() + 0.65 * Math.max(0, rain() * 2.5 - 1.5)),
    kind('drips', DRIPS, [1, 1, 1], stack(2), DRIP, SPLASH_F, [0, 0], () => Math.sqrt(U.uWet.value) * (1 - U.uSnow.value), { aLedge }),
    kind('snow', 32000, [18, 14, 18], flat(), SNOW, SNOW_F, [0.6, 1.3], () => U.uSnowfall.value),
    kind('autumn leaves', 700, [70, 15, 70], creased(), LEAF, LEAF_F, [0.6, 0.9], () => low(70) ? U.uSeason.value.z * wet() * dry() : 0),
    kind('spring petals', 900, [60, 13, 60], creased(), LEAF, LEAF_F, [0.7, 0.55], () => low(70) ? U.uSeason.value.x * wet() * dry() : 0),
  ];

  // The 8 street lamps and the 8 pairs of headlights that matter most here. Strength falls to nothing at the ninth, so a swap never shows.
  let posts = []; const best = Array.from({ length: 9 }, () => ({ o: null, d: 0 }));
  const postsAt = new THREE.Vector3(1e9, 0, 0);
  function lights() {
    const c = camera.position, high = c.y - shared.uBase.value; if (postsAt.distanceToSquared(c) > 64) { postsAt.copy(c); posts = lampsNear(ctx, 75); }
    const f = shared.uForward.value, L = shared.uLights.value, night = U.uNight.value, cx = c.x + f.x * 8, cz = c.z + f.z * 8;
    const nearest = (list, from, level, height, ahead) => {
      for (const b of best) { b.o = null; b.d = 3600; }
      if (level > 0.01 && high < 60) for (const o of list) {
        const x = o.x + (o.dx ?? 0) * ahead - cx, z = o.z + (o.dz ?? 0) * ahead - cz, d = x * x + z * z; if (d >= best[8].d) continue;
        let k = 8; while (k && best[k - 1].d > d) { best[k].o = best[k - 1].o; best[k].d = best[k - 1].d; k--; } best[k].o = o; best[k].d = d;
      }
      const edge = Math.sqrt(best[8].d);
      for (let i = 0; i < 8; i++) {
        const { o, d } = best[i], at = L[from + i]; if (!o) { at.w = 0; continue; }
        const nose = o.length ? o.length / 2 : 0; at.set(o.x + (o.dx ?? 0) * nose - O.x, o.y ?? height + street(o.x, o.z), o.z + (o.dz ?? 0) * nose - O.z, level * (1 - THREE.MathUtils.smoothstep(Math.sqrt(d) / edge, 0.7, 1)));
        if (nose) shared.uBeams.value[from + i].set(o.dx, o.dz);
      }
    };
    nearest(posts, 0, night, 8.7, 0); nearest(ctx.cars, 8, Math.max(night, 0.3 * U.uRain.value), 0.7, 6);
  }

  const away = i => { aLedge.array[i * 4] -= O.x; aLedge.array[i * 4 + 2] -= O.z; };
  // The tops of the walls round here, from the solids of the tiles. Tops far over or under the eye are left out.
  function edges(c) {
    const out = []; for (const t of ctx.world.tiles.values()) { const s = t.near && t.solids; if (!s?.E || Math.max(t.x0 - c.x, c.x - t.x0 - 512, t.z0 - c.z, c.z - t.z0 - 512) > 34) continue; const { B, E } = s;
      for (let q = 0, o = 0; q < s.n; q++, o += 6) { if (B[o] > c.x + 34 || B[o + 3] < c.x - 34 || B[o + 2] > c.z + 34 || B[o + 5] < c.z - 34 || B[o + 4] < c.y - 14 || B[o + 4] > c.y + 40 || B[o + 4] - B[o + 1] < 2) continue;
        for (let a = s.e0[q], f = s.e0[q + 1], e = a; e < f; e++) { if (!s.bit[e]) continue; const p = e * 4, r = (e + 1 < f ? e + 1 : a) * 4; out.push({ x: E[p] + E[p + 2] * 0.16, z: E[p + 1] + E[p + 3] * 0.16, dx: E[r] - E[p], dz: E[r + 1] - E[p + 1], y: B[o + 4], low: B[o + 1] }); } } }
    return out;
  }
  // Ledges near the camera: roof edges and window sills. Several drops share one spot, so some places run and others only drip.
  function findLedges() {
    const c = camera.position; if (dripAt.distanceToSquared(c) < 100) return;
    dripAt.copy(c);
    const eaves = edges(c), a = aLedge.array;
    let x = 0, y = -99, z = 0, every = 1;
    // Trees first, as they drip longest after the rain (late on only the first instances are drawn), then awnings: a place every hand's width along the hem.
    const { hems, crowns } = above, H = hems.filter(h => Math.abs(h[0] - c.x) < 18 && Math.abs(h[1] - c.z) < 18 && c.y - h[5] < 28), T = c.y - shared.uBase.value < 40 ? crowns.filter(t => Math.abs(t.x - c.x) < 18 && Math.abs(t.z - c.z) < 18) : [];
    const long = H.reduce((s, h) => s + h[4], 0), nt = Math.min(DRIPS * 0.35, T.length * 220) | 0, nh = nt + (Math.min(DRIPS * 0.3, long * 9) | 0);
    for (let i = 0; i < nt; i++) {
      const t = T[Math.floor(roll() * T.length)], e = roll() * 6.2832, r = t.r * 0.95 * Math.sqrt(roll()); a.set([t.x + Math.cos(e) * r, t.low + (t.top - t.low) * 0.25 * roll(), t.z + Math.sin(e) * r, -0.7 - 1.6 * roll()], i * 4); away(i);
    }
    for (let i = nt, k = 0, run = 0; i < nh; i++) {
      const d = (i - nt + 0.5) / (nh - nt) * long; while (d - run > H[k][4] && k < H.length - 1) run += H[k++][4];
      const h = H[k], u = d - run + (roll() - 0.5) * 0.12; a.set([h[0] + h[2] * u, h[5], h[1] + h[3] * u, -0.45 - 1.6 * roll() ** 2], i * 4); away(i);
    }
    for (let i = nh, left = 0; i < DRIPS; i++) {
      if (!left--) {
        left = Math.floor(roll() ** 3 * 9); y = -99; every = 0.6 + 2.6 * roll();
        if (eaves.length) { const q = eaves[Math.floor(roll() * eaves.length)], u = roll(), sill = q.y - 3.6 * Math.floor(roll() * 6) - 0.9; x = q.x + q.dx * u; z = q.z + q.dz * u; y = roll() < 0.6 || sill < q.low + 3 ? q.y - 0.06 : sill; }
      }
      a[i * 4] = x + (roll() - 0.5) * 0.04; a[i * 4 + 1] = y; a[i * 4 + 2] = z + (roll() - 0.5) * 0.04; a[i * 4 + 3] = every; away(i);
    }
    aLedge.needsUpdate = true;
  }

  // ---- What the hero and the cars throw up: two ring buffers, written only when something happens
  const KICKS = ctx.quality ? 2400 : 500, PRINTS = 240, data = n => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  const aFrom = data(KICKS), aKick = data(KICKS), aLook = data(KICKS), aPrint = data(PRINTS), aInfo = new THREE.InstancedBufferAttribute(new Float32Array(PRINTS * 3), 3);
  const lastPrint = { x: 1e9, z: 0 };
  let kickAt = 0, kickNew = 0, kickEnd = -1, printAt = 0, printsLeft = -1, hitAt = 0;
  const kicks = kind('kicked up', KICKS, [1, 1, 1], flat(), KICK, KICK_F, [0, 0], null, { aFrom, aKick, aLook });
  const prints = kind('footprints', PRINTS, [1, 1, 1], flat(), PRINT, PRINT_F, [0, 0], null, { aPrint, aInfo },
    { blending: THREE.MultiplyBlending, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  prints.mesh.renderOrder = 1; prints.g.instanceCount = PRINTS; kicks.g.instanceCount = KICKS;
  const DROP = 0, SPRAY = 1, SNOWY = 2, LEAFY = 3, FOAM = 4, BUBBLE = 5, SILT = 6, rnd = ctx.rng('kicks'), hits = ctx.mirror.uHits?.value;
  const emit = (kind, x, y, z, vx, vy, vz, size, life, drag, wait = 0) => {
    const i = kickAt * 4, t = U.uTime.value + wait; kickAt = (kickAt + 1) % KICKS; kickNew++;
    aFrom.array[i] = x - O.x; aFrom.array[i + 1] = y; aFrom.array[i + 2] = z - O.z; aFrom.array[i + 3] = t;
    aKick.array[i] = vx; aKick.array[i + 1] = vy; aKick.array[i + 2] = vz; aKick.array[i + 3] = kind;
    aLook.array[i] = size; aLook.array[i + 1] = life; aLook.array[i + 2] = rnd(); aLook.array[i + 3] = drag;
    kickEnd = Math.max(kickEnd, t + life);
  };
  ctx.throwWater = (x, y, z, vx, vy, vz, fine) => emit(fine ? SPRAY : DROP, x, y, z, vx, vy, vz, fine ? 0.26 : 0.045, 1.1, fine ? 1.2 : 0.3); // true metres, js/crowd.js
  // n pieces thrown outwards from a point: out and up in m/s, plus a push along the way of travel.
  const burst = (kind, n, x, y, z, out, up, size, life, drag, px = 0, pz = 0, r = 0.12, wait = 0) => {
    n = Math.ceil(n * (calm.matches ? 0.35 : 1));
    for (let i = 0; i < n; i++) {
      const e = rnd() * 6.2832, k = 0.35 + 0.65 * rnd(), c = Math.cos(e), s = Math.sin(e);
      emit(kind, x + c * r, y + 0.03, z + s * r, c * out * k + px, up * (0.4 + 0.6 * rnd()), s * out * k + pz, size * (0.6 + 0.8 * rnd()), life * (0.6 + 0.4 * rnd()), drag, wait);
    }
  };
  const ring = (x, z, strength, wait = 0) => { // read by the puddle and river shaders
    if (!hits) return;
    const t = U.uTime.value + wait; hits[hitAt].set(x - O.x, z - O.z, t, strength); hitAt = (hitAt + 1) % 8;
    ctx.mirror.uHitsUntil.value = Math.max(ctx.mirror.uHitsUntil.value, t + 3);
  };
  const flush = (attributes, from, count, total) => {
    for (const a of attributes) {
      const n = a.itemSize; a.clearUpdateRanges();
      if (count < total) { a.addUpdateRange(from * n, Math.min(count, total - from) * n); if (from + count > total) a.addUpdateRange(0, (from + count - total) * n); }
      a.needsUpdate = true;
    }
  };
  const mark = (x, y, z, yaw, since, strength, foot) => { // foot: left below 0; 1 in snow, 2 a wet sole, 3 spots of water
    const i = printAt; printAt = (printAt + 1) % PRINTS; aPrint.array.set([x - O.x, y, z - O.z, yaw], i * 4); aInfo.array.set([since, strength, foot], i * 3);
    aPrint.needsUpdate = aInfo.needsUpdate = true; // 7 kB, a few times a second
  };
  let soaked = 0, wetPrints = -1; // how much water the hero still carries, 0..1
  const wetMark = (x, y, z, yaw, strength, foot) => { if (U.uWet.value > 0.5) return; mark(x, y, z, yaw, U.uTime.value, strength, foot); wetPrints = U.uTime.value + 20; };
  const snowy = info => U.uSnow.value > 0.3 && info?.surface !== 'wall', loose = () => U.uSeason.value.z * (1 - U.uSnow.value); // leaves lie about in autumn
  const pool = (x, y, z, info) => y - street(x, z) < 0.4 ? ctx.puddleAt?.(x, z) ?? 0 : info?.surface === 'roof' ? 0.5 * fill(U) : 0;
  ctx.onPlay?.((type, strength, x, y, z, info) => {
    if (!ctx.player || ctx.player.state === 'off') return;
    const v = ctx.player.vel, k = Math.min(1, Math.max(0, strength || 0)), wet = U.uWet.value * (1 - U.uSnow.value), vx = v?.x ?? 0, vz = v?.z ?? 0, sp = Math.hypot(vx, vz);
    if (type === 'step') {
      if (info?.surface === 'wall') return;
      if (snowy(info)) {
        const fresh = Math.hypot(x - lastPrint.x, z - lastPrint.z) > 0.35; if (!fresh) return; lastPrint.x = x; lastPrint.z = z; // feet that shuffle on the spot tread their old prints
        mark(x, y, z, sp > 0.3 ? Math.atan2(vx, vz) : ctx.player.rig?.yaw ?? 0, shared.uFallen.value, 0.75 + 0.25 * k, info?.foot === 'L' ? -1 : 1); printsLeft = shared.uFallen.value + 1;
        burst(SNOWY, 2 + 7 * k, x, y, z, 0.5 + k, 0.7 + 1.1 * k, 0.012, 0.6, 2.2, vx * 0.35, vz * 0.35);
      } else if (wet > 0.15 || info?.surface === 'puddle') {
        const deep = pool(x, y, z, info);
        if (deep > 0.3) { ring(x, z, 0.35 + 0.4 * k); burst(DROP, 16 + 64 * k, x, y, z, 0.9 + 2.2 * k, 1.1 + 2.4 * k, 0.0065, 0.8, 0.6, vx * 0.35, vz * 0.35); burst(SPRAY, 1 + 6 * k, x, y, z, 0.8, 0.5 + 0.6 * k, 0.09, 0.5, 2.5, vx * 0.3, vz * 0.3); }
        else if (sp > 2) { burst(DROP, 4 + 26 * k * wet, x, y, z, 0.5 + 0.7 * k, 0.9 + 1.4 * k, 0.005, 0.55, 0.8, vx * 0.35, vz * 0.35); if (sp > 4) burst(SPRAY, 3 * k * wet, x, y, z, 0.5, 0.5, 0.07, 0.4, 2.5, vx * 0.3, vz * 0.3); }
      } else if (soaked > 0.1) wetMark(x, y, z, sp > 0.3 ? Math.atan2(vx, vz) : ctx.player.rig?.yaw ?? 0, Math.min(1, 0.3 + soaked), info?.foot === 'L' ? -2 : 2);
      else if (loose() > 0.5 && y - street(x, z) < 0.4 && rnd() < 0.3 + k * 0.5) burst(LEAFY, 1 + 2 * k, x, y, z, 0.6, 0.8, 0.045, 1.4, 1.6, vx * 0.2, vz * 0.2);
    } else if (type === 'land' || type === 'roll') {
      const s = 0.25 + 0.75 * k;
      if (snowy(info)) { burst(SNOWY, 30 + 110 * s, x, y, z, 1.2 + 3.6 * s, 1 + 3.2 * s, 0.022, 1.3, 1.7, vx * 0.2, vz * 0.2, 0.25); }
      else if (wet > 0.15) {
        const deep = pool(x, y, z, info); ring(x, z, 0.5 + 0.7 * s); ring(x, z, 0.4 * s, 0.22);
        burst(DROP, (14 + 70 * s) * (0.35 + 0.65 * deep), x, y, z, 1 + 3.4 * s, 1 + 2.8 * s, 0.006, 0.9, 0.5, vx * 0.2, vz * 0.2, 0.25);
        burst(SPRAY, 3 + 9 * s, x, y, z, 1 + 1.6 * s, 0.5 + 0.6 * s, 0.10, 0.6, 2.5, vx * 0.15, vz * 0.15, 0.25);
      }
      if (loose() > 0.5 && y - street(x, z) < 0.4) burst(LEAFY, 4 + 14 * s, x, y, z, 0.8 + 1.8 * s, 0.8 + 1.6 * s, 0.045, 2.4, 1.4, 0, 0, 0.5);
    } else if (type === 'splash') {
      const s = 0.4 + 0.7 * k, foot = y; // y: the water's surface
      ring(x, z, 1.2 * s); ring(x, z, 1.0 * s, 0.35); ring(x, z, 0.8 * s, 0.8);
      burst(DROP, 170 * s, x, foot, z, 3.2 * s, 5 * s, 0.022, 1.5, 0.35, vx * 0.12, vz * 0.12, 0.45);                          // the crown
      burst(DROP, 130 * s, x, foot, z, 0.8, 9.5 * s, 0.028, 2.1, 0.3, 0, 0, 0.14, 0.14);                                       // the column, as the hole closes
      burst(SPRAY, 34 * s, x, foot, z, 1.6, 4 * s, 0.24, 1.1, 1.8, 0, 0, 0.4); burst(SPRAY, 26 * s, x, foot, z, 0.4, 9 * s, 0.17, 1.4, 1.5, 0, 0, 0.1, 0.14);
      for (let i = 0; i < 22 * s; i++) { const e = rnd() * 6.2832, r = (0.4 + 2.6 * rnd()) * s; burst(DROP, 3, x + Math.cos(e) * r, foot, z + Math.sin(e) * r, 0.4, 1.3, 0.006, 0.4, 0.6, 0, 0, 0.02, (0.7 + 1.1 * rnd()) * Math.sqrt(s)); } // what falls back
      for (let i = 0; i < 4; i++) emit(FOAM, x + (rnd() - 0.5) * 0.8, foot, z + (rnd() - 0.5) * 0.8, 0, 0, 0, 0.9 + 0.55 * i, 1.3 + 0.5 * i, 1, i * 0.15);
      gasp = 1.6 * s;
    } else if (type === 'stroke') { // the hand goes in: a ring, a handful of drops, a patch of foam
      const s = 0.4 + 0.6 * k; ring(x, z, 0.55 * s + 0.1);
      burst(DROP, 22 * s, x, y, z, 0.9 * s, 1.7 * s, 0.007, 0.6, 0.6, vx * 0.5, vz * 0.5, 0.1); burst(SPRAY, 3 * s, x, y, z, 0.4, 0.5, 0.08, 0.5, 2, vx * 0.4, vz * 0.4); emit(FOAM, x, y, z, 0, 0, 0, 0.45 * s, 1.4, 1);
    } else if (type === 'surface') {
      const s = 0.5 + 0.5 * k; ring(x, z, 0.9 * s); ring(x, z, 0.5 * s, 0.3); emit(FOAM, x, y, z, 0, 0, 0, 0.9 * s, 1.8, 1);
      burst(DROP, 70 * s, x, y, z, 1.5 * s, 2.8 * s, 0.009, 0.9, 0.5, vx * 0.4, vz * 0.4, 0.2); burst(SPRAY, 8 * s, x, y, z, 0.8, 1.2, 0.12, 0.7, 2, 0, 0, 0.2);
    } else if (type === 'exit') { ring(x, z, 0.7); burst(DROP, 60, x, y + 0.6, z, 0.7, 0.6, 0.007, 0.9, 0.4, vx * 0.6, vz * 0.6, 0.25); }
  });

  // Every frame: the hero's wake, and what a fast pass close to the ground, or a car's tyres, pull off the street.
  let owed = 0, carOwed = 0, look = 0; const around = [];
  function disturb(dt) {
    const P = ctx.player, on = !!P && P.state !== 'off' && P.pos, H = shared.uHero.value, V = shared.uHeroVel.value, wet = U.uWet.value * (1 - U.uSnow.value), snow = U.uSnow.value;
    if (on) {
      const { pos: p, vel: v } = P, sp = Math.hypot(v.x, v.y, v.z);
      H.set(p.x - O.x, p.y + 0.9, p.z - O.z, calm.matches ? 0 : THREE.MathUtils.smoothstep(sp, 1.5, 16)); V.lerp(v, 1 - Math.exp(-dt * 6));
      if (sp > 9 && !P.grounded && P.state !== 'climb' && !calm.matches) {
        const over = P.world?.water?.(p.x, p.z) ?? -Infinity, floor = Math.max(over, P.world?.floor?.(p.x, p.z, p.y + 0.1) ?? street(p.x, p.z)), h = p.y - floor;
        if (h < 5) {
          const n = (owed += dt * (snow > 0.3 ? 800 : 420) * Math.min(1, (sp - 9) / 22) * (1 - h / 5)) | 0; owed -= n;
          const what = over > -100 ? DROP : snow > 0.3 ? SNOWY : wet > 0.3 ? DROP : loose() > 0.5 && floor - street(p.x, p.z) < 0.4 ? LEAFY : -1;
          if (what >= 0) for (let i = 0; i < n; i++) {
            const back = rnd() * dt, x = p.x - v.x * back + (rnd() - 0.5) * 1.4, z = p.z - v.z * back + (rnd() - 0.5) * 1.4, pull = 0.35 + 0.45 * rnd(), up = 0.8 + 3 * rnd() * (1 - h / 6);
            if (what === DROP) { emit(DROP, x, floor + 0.03, z, v.x * pull, up, v.z * pull, 0.005, 0.8, 0.7); if (i % 2 === 0) emit(SPRAY, x, floor + 0.05, z, v.x * pull, up * 0.5, v.z * pull, 0.18, 0.8, 1.8); }
            else if (what === SNOWY) emit(SNOWY, x, floor + 0.03, z, v.x * pull, up * 1.4, v.z * pull, 0.03 + 0.03 * rnd(), 1.5, 1.4);
            else if (i % 5 === 0) emit(LEAFY, x, floor + 0.05, z, v.x * pull, up, v.z * pull, 0.045, 2.6, 1.1);
          }
        }
      }
    } else H.w = 0;
    if ((wet > 0.4 || snow > 0.4) && camera.position.y - shared.uBase.value < 25 && ctx.cars.length) {
      const c = camera.position;
      if ((look -= dt) < 0) { look = 0.3; around.length = 0; for (const k of ctx.cars) if (Math.abs(k.x - c.x) < 45 && Math.abs(k.z - c.z) < 45) around.push(k); }
      const n = (carOwed += dt * 45 * Math.min(around.length, 12) * (calm.matches ? 0.3 : 1)) | 0; carOwed -= n;
      for (let i = 0; i < n; i++) {
        const k = around[Math.floor(rnd() * around.length)];
        if (k.speed < 4) continue;
        const side = rnd() < 0.5 ? 0.78 : -0.78, b = k.length * 0.32, x = k.x - k.dx * b - k.dz * side, z = k.z - k.dz * b + k.dx * side, f = k.speed * 0.45, y = k.y, deep = wet > 0.4 ? 0.35 + 1.2 * (ctx.puddleAt?.(x, z) ?? 0) : 0;
        if (deep) { for (let j = 0; j < 1 + 5 * deep; j++) emit(DROP, x, y + 0.06, z, k.dx * f - k.dz * side * (0.5 + 1.6 * rnd() * deep), 0.6 + 1.7 * rnd() * (0.6 + deep), k.dz * f + k.dx * side * (0.5 + 1.6 * rnd() * deep), 0.005, 0.7, 0.8);
          emit(SPRAY, x, y + 0.2, z, k.dx * f, 0.5, k.dz * f, 0.14, 0.9, 1.6); }
        else emit(SNOWY, x, y + 0.06, z, k.dx * f, 0.5 + rnd(), k.dz * f, 0.018, 1, 1.8);
      }
    }
  }

  // Rain bursting on the hero: head, shoulders, arms, the back and the thighs, on the side the rain comes from.
  const BODY = [['head', null, 0.11, 2], ['shoulderL', 'upperarmL', 0.09, 2], ['shoulderR', 'upperarmR', 0.09, 2], ['upperarmL', 'forearmL', 0.06, 2], ['upperarmR', 'forearmR', 0.06, 2], ['forearmL', 'handL', 0.05, 2],
    ['forearmR', 'handR', 0.05, 2], ['chest', 'hips', 0.16, 1.5], ['thighL', 'shinL', 0.09, 1], ['thighR', 'shinR', 0.09, 1]]; // from, to, radius, share
  const body = { of: null, bones: {}, owed: 0, look: 0, open: 1 }, p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), lag = new THREE.Vector3();
  const bones = man => { if (body.of !== man) { body.of = man; body.bones = {}; man.traverse(o => { if (o.isBone) body.bones[o.name] = o; }); } return body.bones; };
  // In the water and just out of it: tells the water shaders where the body is and how it moves, and lets it run dry afterwards.
  const uSurface = { value: -2.2 }, deep = deepSheet(ctx, uSurface), W = ctx.mirror, A0 = W.uBodyA.value, pa = new THREE.Vector3(), pb = new THREE.Vector3(); let runs = 0, kickFoam = 0, spot = 0, breath = 2, gasp = 0, stir = 0; // gasp: s for which air still streams off someone who fell in
  const RUNS = ['head', 'chest', 'hips', 'forearmL', 'forearmR', 'handL', 'handR', 'shinL', 'shinR'];
  function swim(dt) {
    const P = ctx.player, man = ctx.avatar?.object3D, on = !!P && P.state !== 'off' && !!P.pos && man?.visible, A = W.uBodyA.value, Z = W.uBodyB.value, K = W.uWakeK.value, H = W.uWake.value, ease = 1 - Math.exp(-dt * 8);
    let under = 0, air = 0, pull = 0;
    if (on) {
      const b = bones(man), p = P.pos, v = P.vel, level = P.world?.water?.(p.x, p.z) ?? -Infinity;
      if (b.head && level > -100 && !(level > LAKE && U.uSeason.value.w > 0.5) || soaked > 0) lag.setFromMatrixPosition(man.matrixWorld).sub(man.position).negate(); // the bones are where the last picture had them
      if (b.head && level > -100 && !(level > LAKE && U.uSeason.value.w > 0.5)) {
        pa.setFromMatrixPosition(b.head.matrixWorld).add(lag); pb.setFromMatrixPosition(b.footL.matrixWorld).add(p1.setFromMatrixPosition(b.footR.matrixWorld)).multiplyScalar(0.5).add(lag);
        under = THREE.MathUtils.smoothstep(level - Math.min(pa.y, pb.y), 0, 0.25);
        if (under) {
          uSurface.value = level; air = THREE.MathUtils.smoothstep(level - pa.y, 0.15, 0.6);
          p1.subVectors(pa, pb).normalize(); pa.addScaledVector(p1, 0.45); pb.addScaledVector(p1, -0.2); A.set(pa.x - O.x, pa.y, pa.z - O.z, A.w); Z.set(pb.x - O.x, pb.y, pb.z - O.z, Z.w);
          const sp = Math.hypot(v.x, v.z), near = 1 - THREE.MathUtils.smoothstep(level - Math.max(pa.y, p.y + 0.9), 0.3, 1.3);
          if (sp > 0.3) {
            const x = v.x / sp, z = v.z / sp, turn = K.x < 0.02 || !dt ? 0 : THREE.MathUtils.clamp((H.z * z - H.w * x) / dt / sp, -0.3, 0.3);
            K.y += (turn - K.y) * (1 - Math.exp(-dt * 3)); H.set(0, 0, x, z); pull = THREE.MathUtils.smoothstep(sp, 0.3, 2.6) * near;
            if (near > 0.4 && sp > 1 && P.state === 'swim' && (kickFoam += dt * 7) > 1) { kickFoam = 0; burst(DROP, 5, pb.x, level, pb.z, 0.5, 1.2, 0.006, 0.5, 0.6, v.x * 0.4, v.z * 0.4); if (rnd() < 0.4) emit(FOAM, pb.x, level, pb.z, 0, 0, 0, 0.35, 1.3, 1); } // the feet
          }
          H.x = p.x - O.x; H.y = p.z - O.z; soaked = Math.max(soaked, under);
        }
      }
      if (!under && soaked > 0 && !ctx.under?.on) {
        soaked = Math.max(0, soaked - dt / 12);
        const n = (runs += dt * (ctx.quality ? 130 : 40) * soaked * soaked * (calm.matches ? 0.4 : 1)) | 0; runs -= n;
        for (let i = 0; i < n; i++) { const o = b[RUNS[Math.floor(rnd() * RUNS.length)]]; if (!o) continue; p0.setFromMatrixPosition(o.matrixWorld).add(lag); emit(DROP, p0.x + (rnd() - 0.5) * 0.16, p0.y - 0.05, p0.z + (rnd() - 0.5) * 0.16, v.x * 0.9, v.y * 0.9 - 0.2, v.z * 0.9, 0.0035 + 0.002 * rnd(), 0.9, 0.3); }
        const { x, y, z } = p; if (P.grounded && soaked > 0.1 && U.uSnow.value < 0.3 && (spot += dt * (1 + Math.hypot(v.x, v.z)) * soaked) > 0.35) { spot = 0; wetMark(x + (rnd() - 0.5) * 0.5, y, z + (rnd() - 0.5) * 0.5, rnd() * 6.28, 0.5 + 0.5 * soaked, 3); }
      }
    } else soaked = 0;
    A.w += (under - A.w) * ease; Z.w += (air - Z.w) * ease; K.x += (pull - K.x) * (1 - Math.exp(-dt * (pull > K.x ? 3 : 1.2)));
    if (A.w < 0.005) A.w = 0; if (K.x < 0.005) K.x = 0; deep.visible = A.w > 0.01 && !ctx.under?.on; // seen from below there is real water behind them
  }
  // Under water: breath every 2 to 4 s, the air a dive carried down, and motes hanging in front of the lens.
  const bubble = (o, n, wide, level, wait) => { for (let i = 0; i < n; i++) { p0.setFromMatrixPosition(o.matrixWorld); const up = 0.28 + 0.22 * rnd(), y = p0.y + 0.05 + (rnd() - 0.5) * wide; if (y < level - 0.05) emit(BUBBLE, p0.x + O.x + (rnd() - 0.5) * wide, y, p0.z + O.z + (rnd() - 0.5) * wide, 0, up, 0, 0.004 + 0.013 * rnd() ** 2, Math.min((level - y) / up, 9), 1, wait * rnd()); } };
  function submerged(dt) {
    const P = ctx.player, man = ctx.avatar?.object3D, on = P?.state === 'swim' && man?.visible, sunk = !!ctx.under?.on; gasp = on ? Math.max(0, gasp - dt) : 0;
    if (on && P.depth > 0.7) {
      const b = bones(man), level = uSurface.value; if (gasp > 0) for (const n of ['chest', 'hips', 'handL', 'handR', 'footL', 'footR']) if (b[n] && rnd() < dt * 26 * gasp) bubble(b[n], 2, 0.3, level, 0.05);
      if ((breath -= dt) < 0) { breath = 2 + 2 * rnd(); if (b.head) bubble(b.head, 7 + 7 * rnd(), 0.09, level, 0.6); }
    }
    shared.uSunk.value = sunk ? ctx.under.level - 0.05 : -1e4;
    kicks.mesh.material.depthWrite = sunk; // the water pass dims everything by its depth, so these need one
    if (sunk) for (stir += dt * (calm.matches ? 20 : 70); stir > 1; stir--) { const c = camera.position, f = shared.uForward.value, y = c.y + f.y * 2 + (rnd() - 0.5) * 3; if (y < ctx.under.level - 0.1) emit(SILT, c.x + f.x * 2 + (rnd() - 0.5) * 5, y, c.z + f.z * 2 + (rnd() - 0.5) * 5, 0.05 * U.uWind.value.x * 0.3, -0.015, 0.05 * U.uWind.value.y * 0.3, 0.0012 + 0.0022 * rnd(), 5 + 3 * rnd(), 1); }
  }
  function patter(dt) {
    const P = ctx.player, man = ctx.avatar?.object3D, r = U.uRain.value; if (r < 0.03 || !man?.visible || camera.position.distanceToSquared(man.position) > 400) return;
    bones(man);
    const m = man.position, s = man.scale.x;
    if ((body.look -= dt) < 0) { // under cover?
      body.look = 0.2; body.open = m.y < street(m.x, m.z) - 2 || P?.world?.ray?.(m.x, m.y + 2, m.z, m.x, m.y + 60, m.z) <= 1 ? 0 : 1;
      for (const t of above.crowns) if (m.y < t.low && (t.x - m.x) ** 2 + (t.z - m.z) ** 2 < t.r * t.r) body.open = 0.25;
    }
    const v = P && P.state !== 'off' && P.vel || lag.set(0, 0, 0), vx = v.x, vy = v.y, vz = v.z, fast = Math.hypot(vx, vy + 9, vz) / 9; // moving into the rain meets more of it
    const n = (body.owed += Math.min(dt, 0.05) * r * body.open * (ctx.quality ? 170 : 35) * Math.min(fast, 3) * (calm.matches ? 0.35 : 1)) | 0; body.owed -= n; if (!n) return;
    lag.setFromMatrixPosition(man.matrixWorld).sub(m).negate();                                           // the bones may still be where the last picture had them
    let ix = vx - U.uWind.value.x * 0.55, iy = vy + 9, iz = vz - U.uWind.value.y * 0.55; const l = Math.hypot(ix, iy, iz) || 1; ix /= l; iy /= l; iz /= l; // towards the rain, as the hero meets it
    for (let i = 0; i < n; i++) {
      let pick = rnd() * 17.5, k = 0; while (k < BODY.length - 1 && (pick -= BODY[k][3]) > 0) k++;
      const [from, to, rad] = BODY[k], A = body.bones[from], B = body.bones[to]; if (!A) continue;
      p0.setFromMatrixPosition(A.matrixWorld); if (B) p0.lerp(p1.setFromMatrixPosition(B.matrixWorld), rnd()); else p0.y += 0.1 * s;
      let nx = ix + (rnd() - 0.5) * 1.3, ny = iy + (rnd() - 0.5) * 1.3, nz = iz + (rnd() - 0.5) * 1.3; const q = Math.hypot(nx, ny, nz) || 1; nx /= q; ny /= q; nz /= q;
      const x = p0.x + lag.x + nx * rad * s, y = p0.y + lag.y + ny * rad * s, z = p0.z + lag.z + nz * rad * s;
      if (A0.w > 0.01 && y < uSurface.value) continue;
      for (let j = 0; j < 3; j++) emit(DROP, x, y, z, vx + (nx + (rnd() - 0.5) * 1.6) * 0.8, vy + ny * 0.8 + 0.5 * rnd(), vz + (nz + (rnd() - 0.5) * 1.6) * 0.8, 0.003 + 0.0025 * rnd(), 0.16 + 0.12 * rnd(), 0.5);
      if (rnd() < 0.6) emit(SPRAY, x, y, z, vx + nx * 0.3, vy + 0.2, vz + nz * 0.3, 0.022, 0.2, 2);
    }
  }

  ctx.world.on('origin', () => { // what is in the air or on the ground stays where it is
    const x = was.x - O.x, z = was.z - O.z; was.x = O.x; was.z = O.z; for (const a of [aFrom, aPrint, aLedge]) { const v = a.array; for (let i = 0; i < v.length; i += 4) { v[i] += x; v[i + 2] += z; } a.needsUpdate = true; } kickNew = KICKS; // all of it goes to the card
    for (const h of [...hits ?? [], W.uWake.value]) { h.x += x; h.y += z; } for (const b of [W.uBodyA.value, W.uBodyB.value]) { b.x += x; b.z += z; }
  });
  const was = { ...O }, blown = new THREE.Vector2(), inBox = (v, n) => v - n * Math.floor(v / n);
  const last = camera.position.clone(), step = new THREE.Vector3(), move = new THREE.Vector3(), size = new THREE.Vector2();
  ctx.onUpdate(dt => {
    if (ctx.buried) { last.copy(camera.position); for (const o of [...kinds.map(k => k.mesh), kicks.mesh, prints.mesh, deep]) o.visible = false; return; } // under ground there is no weather
    {
      const { x, z } = camera.position, y = ctx.terrainY(x, z), b = shared.uBase; b.value = Math.abs(y - b.value) > 30 ? y : THREE.MathUtils.damp(b.value, y, 2, dt);
      const R = 150, e = ctx.terrainY(x + R, z), w = ctx.terrainY(x - R, z), s = ctx.terrainY(x, z + R), n = ctx.terrainY(x, z - R), mid = (2 * y + e + w + s + n) / 6; // the lie of the land, as a plane: fog keeps to it (rays.js, aerial.js)
      lie.set(mid, THREE.MathUtils.clamp((e - w) / (2 * R), -0.2, 0.2), THREE.MathUtils.clamp((s - n) / (2 * R), -0.2, 0.2)); const L = U.uLie.value; L.lerp(lie, Math.abs(mid - L.x) > 30 ? 1 : 1 - Math.exp(-dt));
    }
    const pace = calm.matches ? 0.5 : 1, share = (ctx.quality ? 1 : 0.45) * (calm.matches ? 0.35 : 1), wind = U.uWind.value;
    // Smoothed camera speed, for the slant of the rain. A jump cut is not motion.
    step.subVectors(camera.position, last); last.copy(camera.position);
    if (dt > 0) {
      step.divideScalar(dt);
      if (step.lengthSq() > 200 * 200) step.set(0, 0, 0);
      move.lerp(step.clampLength(0, 40), 1 - Math.exp(-dt * 8));
    }
    shared.uClock.value += dt * pace; blown.addScaledVector(wind, dt * pace * 1.2); shared.uBlown.value.set(blown.x - O.x, blown.y - O.z);
    camera.getWorldDirection(shared.uForward.value);
    shared.uPixel.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, ctx.renderer.getDrawingBufferSize(size).y);
    shared.uAmbient.value.copy(ctx.hemi.color).multiplyScalar(ctx.hemi.intensity / Math.PI);
    shared.uDrift.value.set(wind.x * 0.55, -9, wind.y * 0.55).multiplyScalar(pace).sub(move);
    if (rain() > 0.002 || U.uSnowfall.value > 0.002 || U.uWet.value > 0.02 || U.uSnow.value > 0.002 || U.uTime.value < kickEnd || ctx.quiet) above.draw(); // quiet: loading, see main.js
    if (U.uWet.value > 0.02) findLedges();
    disturb(dt); swim(dt); submerged(dt); patter(dt); shared.uMove.value.copy(move);
    if (U.uRain.value > 0.002 || U.uWet.value > 0.02 || U.uTime.value < kickEnd) lights();
    shared.uFallen.value += dt * U.uSnowfall.value / 45 + dt * (U.uSnow.value < 0.3 ? 0.1 : 0); // a print is full after 45 s of snow, or thaws
    prints.mesh.visible = shared.uFallen.value < printsLeft || U.uTime.value < wetPrints;
    if (kickNew) flush([aFrom, aKick, aLook], (kickAt - kickNew % KICKS + KICKS) % KICKS, kickNew, KICKS);
    kickNew = 0; kicks.mesh.visible = U.uTime.value < kickEnd;
    for (const k of kinds) {
      const w = k.weight(), f = k.own.uFall.value, [blow, fall] = k.velocity;
      k.mesh.visible = w > 0.002 && !ctx.under?.on;
      if (!k.mesh.visible) continue;
      const n = Math.ceil(k.count * share);
      const R = k.mesh.name === 'splashes' ? 780 : k.box[0] * 4; k.own.uRest.value.set(inBox(O.x, R), inBox(O.z, R)); // 780: a whole number of each of its boxes
      k.own.uWeight.value = w; k.own.uCount.value = n;
      k.g.instanceCount = Math.min(n, Math.ceil(n * w * 1.1));
      f.x = (f.x + wind.x * blow * dt * pace) % (k.box[0] * WRAP); // summed here, so a change of wind never makes them jump
      f.y = (f.y - fall * dt * pace) % (k.box[1] * WRAP);
      f.z = (f.z + wind.y * blow * dt * pace) % (k.box[2] * WRAP);
    }
  });
}
