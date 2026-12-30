// What the grounds of the city share: the shaders of tarmac, paint, puddles, snow and mirror (streets.js draws with them), and the water.
import * as THREE from 'three';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';

export const CURB = 0.15; // sidewalk height
// How full the puddles are, 0..1, for shaders and for scripts. uWet is only the film on everything.
export const FILL = 'uPuddle', fill = U => U.uPuddle.value;

// reflection.js fills ctx.mirror. With the mirror off this is just the sky. n: world normal of the wavy or wet surface.
// blur 0..1 smears the picture down the screen, as rough wet tarmac does.
export const MIRROR_GLSL = `
uniform sampler2D uMirror; uniform mat4 uMirrorMatrix; uniform float uMirrorOn;
uniform sampler2D uStreak; uniform vec4 uMirrorZoom; // xy: size of the screen in the picture, z: contact hardening on, w: 1 while the mirror lies at street height
vec4 mirrorTap(vec2 uv, float lod) { uv = 1.0 - abs(1.0 - abs(uv)); return textureLod(uMirror, uv, lod); } // folded back at the edges: neither black nor a smear
float mirrorLift(vec2 uv) { return mix(1.0, mirrorTap(uv, 2.0).a, uMirrorZoom.z); }
vec3 mirrorColor(vec3 world, vec3 r, vec3 n, float blur) {
  vec3 sky = skyColor(vec3(r.x, abs(r.y), r.z));
  float on = uMirrorOn * uMirrorZoom.w; if (on < 0.01) return sky;
  vec4 q = uMirrorMatrix * vec4(world, 1.0); vec2 uv = q.xy / q.w, size = vec2(textureSize(uMirror, 0)); float lift = mirrorLift(uv);
  uv += n.xz * vec2(0.5, 0.9) * min(1.0, 40.0 / q.w) * mix(0.3, 1.0, lift) * uMirrorZoom.xy;
  vec3 c = vec3(0.0); float rough = clamp(blur * 1.05, 0.0, 1.0); // even, or a puddle gets a bright rim
  if (rough < 1.0) { // where ripples fold more of the picture into one pixel than it can show, average it
    vec2 dx = clamp(dFdx(uv), -0.03, 0.03), dy = clamp(dFdy(uv), -0.03, 0.03), t = (abs(dx) + abs(dy)) * size;
    float lod = clamp(log2(max(max(t.x, t.y), 1.0)) - 0.7, 0.0, 3.5);
    for (int i = 0; i < 4; i++) c += 0.25 * min(mirrorTap(uv + (float(i) - 1.5) * 0.25 * dx + (mod(float(i) * 2.0 + float(i / 2), 4.0) - 1.5) * 0.25 * dy, lod).rgb, 8.0);
  }
  // Rough film: STREAK has the picture drawn out up and down already. Sideways it spreads by the sine of the grazing angle only.
  if (rough > 0.0) {
    uv = 1.0 - abs(1.0 - abs(uv)); float high = textureLod(uStreak, uv, 1.0).a;
    c = mix(c, textureLod(uStreak, uv, log2(max(abs(r.y) * high * 0.12 * float(textureSize(uStreak, 0).x), 1.0))).rgb, rough);
  }
  return mix(sky, c, on);
}
// Waves turn every light into a streak that points at the viewer: about 8 times taller than wide, and longer with distance.
vec3 mirrorWater(vec3 world, vec3 r, vec2 slope, float dist) {
  vec3 sky = skyColor(vec3(r.x, abs(r.y), r.z));
  if (uMirrorOn < 0.01) return sky;
  vec4 q = uMirrorMatrix * vec4(world, 1.0); vec2 uv = q.xy / q.w; float lift = mirrorLift(uv), far = smoothstep(10.0, 220.0, dist), tall = mix(0.04, 0.20, far) * mix(0.15, 1.0, lift), sum = 0.0;
  uv -= slope * vec2(mix(0.4, 0.10, far), mix(0.9, 0.5, far)) * min(1.0, 40.0 / q.w) * mix(0.9, 0.35, far) * mix(0.3, 1.0, lift) * uMirrorZoom.xy; vec3 c = vec3(0.0);
  float j = mix(0.5, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), smoothstep(3.0, 7.0, dist)), lod = clamp(log2(tall * uMirrorZoom.y * float(textureSize(uMirror, 0).y) * 0.22) - 1.0, 0.0, 3.0);
  for (int i = 0; i < 9; i++) {
    float f = (float(i) + j) / 4.5 - 1.0, w = 1.0 - 0.75 * f * f;
    vec3 t = min(mirrorTap(uv + vec2(0.04 * sin(f * 9.0), f) * tall * uMirrorZoom.xy, lod).rgb, mix(2.5, 6.0, uNight)); // by day a glinting car must not smear into a white flame
    w *= 1.0 + 5.0 * min(dot(t, vec3(0.33)), 1.5); sum += w; c += w * t;                                           // a wave shows the brightest thing it finds
  }
  return mix(sky, c / sum, uMirrorOn);
}
`;
// k: 2 pi / length of the longest wave. One crest every two cells of noise, and twice as long as that.
function octaves(name, count, k) {
  let c = `vec2 ${name}(vec2 p, float t, float swell, float ruffle, float px, inout float lost) { vec2 s = vec2(0.0);\n`; const n6 = x => x.toFixed(6);
  for (let n = 0; n < count; n++, k *= 1.95) {
    const turn = (n % 2 - 0.5) * (0.7 + 0.9 * ((n * 0.618 + 0.3) % 1)) + Math.atan2(0.359, 0.933), dx = Math.cos(turn), dz = Math.sin(turn), u = k * 0.32, v = k * 0.15; // neighbours cross
    c += `octave(s, lost, vec2(dot(p, vec2(${n6(dx * u)}, ${n6(dz * u)})) - ${n6(Math.sqrt(9.81 / k + 7.4e-5 * k) * u)} * t, dot(p, vec2(${n6(-dz * v)}, ${n6(dx * v)}))) + ${n6(n * 7.3)}, vec2(${n6(dx)}, ${n6(dz)}), mix(swell, ruffle, ${n6(THREE.MathUtils.smoothstep(k, 0.6, 4))}), ${n6(u)}, px);\n`;
  }
  return c + 'return s; }\n';
}
// Travelling waves. Each octave is a noise of short crests that runs at the speed its length gives it (long ones faster, the smallest pulled by surface
// tension), in its own direction around the wind. What is too fine to draw goes into 'lost', which widens reflections instead.
// The wind's direction is fixed: turning it would swing far waves across the river. ponytail: weather changes only its strength.
export const WAVES_GLSL = `
const vec2 WIND = vec2(0.933, 0.359);
uniform sampler2D uChop;
vec3 chopAt(vec2 p, float px) { // noiseSlope2 from a table, with px in cells: a tenth of the work
  if (px > 0.03) return textureLod(uChop, p / 64.0, log2(max(px * 8.0, 1.0))).xyz;
  vec2 q = p * 8.0 - 0.5, f = fract(q), g = 1.0 - f, a = g * g * g / 6.0, d = f * f * f / 6.0, b = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f), l = a + b, h = 1.0 - l; q += 0.5 - f; // so close that a texel is many pixels wide its straight edges would show as a mesh: cubic
  vec4 e = vec4(q - 1.0 + b / l, q + 1.0 + d / h) / 512.0;
  return l.y * (l.x * textureLod(uChop, e.xy, 0.0).xyz + h.x * textureLod(uChop, e.zy, 0.0).xyz) + h.y * (l.x * textureLod(uChop, e.xw, 0.0).xyz + h.x * textureLod(uChop, e.zw, 0.0).xyz);
}
// Cat's paws: 0 a slick, 1 a ruffled patch. They run down the wind, longer than wide.
float gusts(vec2 p, float t, float size, float px) {
  vec2 g = vec2(dot(p, WIND) - 5.0 * t, dot(p, vec2(-WIND.y, WIND.x))) / size;
  return mix(0.5, smoothstep(0.34, 0.68, 0.62 * chopAt(g * vec2(0.45, 1.0), px / size).x + 0.38 * chopAt(g * vec2(1.3, 2.7) + 9.0, 2.7 * px / size).x), detailFade(px, 2.0 / size));
}
// swell, ruffle: slope of long and short waves. The octaves are written out below, so that nothing about them is worked out per pixel.
void octave(inout vec2 s, inout float lost, vec2 at, vec2 d, float a, float cells, float px) {
  float f = detailFade(px, cells * 0.78); lost += 0.5 * a * a * (1.0 - f * f); if (f <= 0.0) return;
  vec3 h = chopAt(at, px * cells * 0.62); s += (d * h.y + vec2(-d.y, d.x) * h.z * 0.47) * (a * f * 1.3 * (0.5 + h.x)); // crests are sharper than hollows
}
${octaves('riverWaves', 9, 0.17)}${octaves('lakeWaves', 5, 0.9)}
// The river's surface, seen from above here and from below in underwater.js.
vec2 riverSlope(vec2 p, float px, inout float lost) {
  float wind = min(length(uWind), 18.0), paw = gusts(p, uTime, 60.0, px);
  return riverWaves(p, uTime, 0.010 + 0.0045 * wind, (0.028 + 0.0036 * wind) * (0.45 + 1.1 * paw) * (1.0 - 0.3 * uRain), px, lost); // rain beats the small ones down
}
`;
// Rings on water. uHits: what the hero did to it lately, as x, z, start time, strength.
export const RIPPLE_GLSL = `
uniform vec4 uHits[8]; uniform float uHitsUntil; uniform vec2 uBlow; // uBlow: how far the wind has carried the clouds; wind times time would jump whenever the wind changes
// Raindrops: three offset grids of cells, each drop placed afresh every cycle. The packet spreads and its waves lengthen as it runs out.
vec2 ripples(vec2 p, float t) {
  vec2 s = vec2(0.0);
  for (int i = 0; i < 3; i++) {
    float n = float(i); vec2 q = p * (3.4 - 0.8 * n) + n * 7.37, c = floor(q);
    float k = t * (1.5 - 0.25 * n) + hash21(c + n * 31.0), age = fract(k);
    vec2 h = hash22(c + n * 17.0 + mod(floor(k), 64.0) * 1.7), d = fract(q) - 0.5 - (h - 0.5) * 0.4;
    if (fract(h.x * 37.0) > uRain * 1.15) continue;
    float r = length(d), w = r - age * 0.30;
    s += d / (r + 0.01) * sin(w * (95.0 - 45.0 * age)) * exp(-w * w * mix(1100.0, 380.0, age)) * (1.0 - age) * (0.35 + 0.35 * h.y);
  }
  return s;
}
// speed 1.5 m/s, a few crests, gone after 3 s. Returns the slope; foam gets the white of the front.
vec2 hitRings(vec2 p, float t, inout float foam) {
  vec2 s = vec2(0.0); float white = 0.0;
  if (t > uHitsUntil) return s;
  for (int i = 0; i < 8; i++) {
    float age = t - uHits[i].z, k = uHits[i].w; vec2 d = p - uHits[i].xy; float r = length(d);
    if (k <= 0.0 || age < 0.0 || age > 3.0 || r > 7.0) continue;
    float w = r - age * (0.7 + 0.9 * min(k, 1.2)), wide = 0.10 + 0.22 * age * min(k, 1.0), fade = k * (1.0 - age / 3.0) * (1.0 - age / 3.0) / (1.0 + r);
    s += d / (r + 0.02) * sin(w * 14.0 / (0.35 + 0.5 * min(k, 1.0))) * exp(-w * w / (wide * wide)) * fade * 0.8;
    white += exp(-w * w / (wide * wide) * 2.0) * fade * step(0.8, k);
  }
  foam += 1.0 - exp(-white); return s / (1.0 + 1.5 * length(s)); // where rings cross they bend the light more, not brighten it twice
}
`;
// Someone in the water. Water is opaque, but near the hero it lets through what was drawn before it: the hero, and behind them a sheet in the
// colour of deep water (particles.js), so that the edge of the clear patch cannot be seen. uBodyA: head, how much is under water. uBodyB: feet, bubbles.
// uWake: place of the chest and heading. uWakeK: strength, bend of the path in 1/m.
export const SWIM_GLSL = `
uniform vec4 uBodyA, uBodyB, uWake; uniform vec2 uWakeK;
vec3 deepRiver(vec2 p) { return (uSkyColor * 0.09 + uHorizonColor * 0.05) * vec3(0.55, 0.95, 0.85) * (0.85 + 0.3 * noise2(p * 0.01)); }
vec3 deepLake() { return vec3(0.020, 0.034, 0.018) * (uSkyColor * 0.55 + uHorizonColor * 0.55 + uSunColor * 0.22 * max(uSunDir.y, 0.0)); }
// How clearly the hero shows below this point of the surface, seen along v: less with every metre of water in between.
float wayTo(vec3 w, vec3 v, out vec3 at) { // how far along the ray it comes closest to the body
  vec3 ab = uBodyB.xyz - uBodyA.xyz, o = w - uBodyA.xyz; float d = dot(ab, v), l = max(dot(ab, ab), 1e-3);
  at = uBodyA.xyz + ab * clamp((dot(o, ab) - dot(o, v) * d) / max(l - d * d, 1e-3), 0.0, 1.0); return max(dot(at - w, v), 0.0);
}
float clearTo(vec3 w, vec3 v) {
  if (uBodyA.w < 0.01) return 0.0;
  vec3 at; float way = wayTo(w, v, at);
  return uBodyA.w * smoothstep(1.5, 0.9, length(w + v * way - at)) * exp(-0.28 * way);
}
// A swimmer's V: two crests that open behind, short waves across between them, and churned water along the middle. Returns the slope.
vec2 swimWake(vec2 p, float t, inout float foam) {
  if (uBodyB.w > 0.01) { // breath coming up, in two sizes
    vec2 near = p - uBodyA.xz; float m = uBodyB.w * exp(-dot(near, near) * 1.6);
    if (m > 0.02) for (int i = 0; i < 2; i++) {
      vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p * (4.5 + 5.0 * float(i)), c = floor(q), h = hash22(c + 7.0 * float(i)); float age = fract(t * (0.9 + h.x) + h.y);
      foam += m * step(0.45, hash21(c + floor(t * (0.9 + h.x) + h.y))) * smoothstep(0.17 * age, 0.09 * age, length(fract(q) - 0.5 - (h - 0.5) * 0.66)) * (1.0 - age * age) * 1.6;
    }
  }
  if (uWakeK.x < 0.01) return vec2(0.0);
  vec2 d = p - uWake.xy, f = uWake.zw, n = vec2(-f.y, f.x); float back = -dot(d, f), side = dot(d, n) - 0.5 * uWakeK.y * back * back;
  if (back < -1.2 || back > 7.5 || abs(side) > 4.0) return vec2(0.0);
  float torn = 0.45 * noise2(p * 2.9) + 0.33 * noise2(mat2(0.8, 0.6, -0.6, 0.8) * p * 7.7) + 0.22 * noise2(mat2(0.5, 0.866, -0.866, 0.5) * p * 19.0);
  float arm = abs(side) + 0.5 * (torn - 0.5) * min(max(back, 0.0) * 0.5 + 0.3, 1.0) - 0.22 - 0.35 * max(back + 0.6, 0.0), wide = 0.16 + 0.05 * max(back, 0.0), k = uWakeK.x * smoothstep(6.5, 0.5, back) * smoothstep(-1.2, -0.3, back);
  float crest = exp(-arm * arm / (wide * wide)), in_ = smoothstep(0.1, -0.4, arm), churn = exp(-side * side / (0.05 + 0.02 * max(back, 0.0))) * smoothstep(-0.6, 0.4, back) * exp(-0.45 * max(back, 0.0));
  foam += k * (1.1 * churn + 0.45 * crest * exp(-0.7 * max(back, 0.0))) * smoothstep(0.42, 0.78, torn);
  return k * ((n * sign(side) + 0.5 * f) * sin(arm * 9.0 / (0.6 + 0.12 * max(back, 0.0))) * crest * 0.20 * smoothstep(0.25, 0.65, torn) + f * sin(back * 4.6 + 3.0 * torn) * in_ * 0.07);
}
`;
// The same noise and road shape on the CPU: is there a puddle here? 0..1. Used for footsteps and landings.
const fr = v => v - Math.floor(v);
const hash21 = (x, y) => { let a = fr(x * 0.1031), b = fr(y * 0.1031), c = a; const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); };
const table = (x, y) => { // noise2 of streets.js, which reads it from chopTile() below
  const i = Math.floor(x), j = Math.floor(y), e = f => f * f * f * (f * (f * 6 - 15) + 10), u = e(x - i), v = e(y - j), h = (a, b) => hash21((a & 63) + 3, (b & 63) + 5), a = h(i, j), b = h(i + 1, j), c = h(i, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + h(i + 1, j + 1)) * u * v;
};
const low = (x, z, n) => 0.62 * n(x * 0.16, z * 0.16) + 0.38 * n(x * 0.61 + 3.7, z * 0.61 + 3.7), step = THREE.MathUtils.smoothstep;
function puddleFinder(ctx) {
  const U = ctx.uniforms;
  return (x, z) => {
    const full = fill(U); if (full < 0.02) return 0;
    // ponytail: only streets and pavements on the ground, no yards and no bridges
    const k = ctx.streets?.kerbAt(x, z), what = k === undefined ? 0 : ctx.kindAt(x, z); if (what !== 1 && what !== 2) return 0;
    const l = k <= 0 ? low(x, z, table) + 0.34 * Math.exp(k * 1.2) : low(x + 50, z + 50, table) - (k < 0.18 ? 0.25 : 0.05);
    const th = 1.02 - 0.41 * full - 0.03 * U.uRain.value;
    return step(l, th, th + 0.05) * step(full, 0.05, 0.25) * (1 - Math.min(1, U.uSnow.value * 1.5));
  };
}

// No sharp sun glint under an overcast sky; sky and mirror reflections are added elsewhere and stay.
export const OVERCAST = '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 1.0 - smoothstep(0.2, 0.6, uCloud);';

// Road space, shared by tarmac and paint so wear, puddles and snow agree. r: 0 avenue / 1 street / 2 crossing, centre, width, lanes.
export const ROAD_GLSL = `
struct Road { float along, across, lane, edge, track; };
Road roadAt(vec2 p, vec4 r) {
  Road o;
  bool street = r.x > 0.5 && r.x < 1.5;
  o.along = street ? p.x : p.y; o.across = (street ? p.y : p.x) - r.y;
  o.lane = (fract((o.across / r.z + 0.5) * r.w) - 0.5) * r.z / r.w;            // metres from the lane centre
  o.edge = r.x > 1.5 ? 9.0 : max(r.z * 0.5 - abs(o.across), 0.0);              // metres from the curb
  // Where tyres run: most cars in one pair of ruts, some a little beside it. Both wander about 0.2 m over 15 to 30 m, each lane its own way.
  float id = floor((o.across / r.z + 0.5) * r.w) * 7.3 + r.y, k = (abs(o.lane + 0.75 * noise2(vec2(o.along * 0.055, id)) - 0.375) - 0.85) / 0.33;
  float j = (abs(o.lane + 1.3 * noise2(vec2(o.along * 0.04, id + 31.0)) - 0.65) - 0.85) / 0.22;
  o.track = max(exp(-k * k) * (0.78 + 0.3 * noise2(vec2(o.along * 0.12, id + 60.0))), exp(-j * j) * smoothstep(0.35, 0.7, noise2(vec2(o.along * 0.07, id + 90.0))) * 0.8);
  return o;
}
float lowSpot(vec2 p) { return 0.62 * noise2(p * 0.16) + 0.38 * noise2(p * 0.61 + 3.7); }
// Water stands wherever the ground is lower than its level. The level rises with the rain; afterwards pools shrink from their edges,
// and outlast the damp film between them. puddleAt is copied in puddleFinder above.
float poolLevel() { return 1.02 - 0.41 * ${FILL} - 0.03 * uRain; }
float puddleAt(float low) { float th = poolLevel(); return smoothstep(0.05, 0.25, ${FILL}) * smoothstep(th, th + 0.05, low); }
float filmAt(float low) { return max(uWet, ${FILL}) > 0.001 ? max(smoothstep(0.15, 0.75, uWet), 0.8 * smoothstep(0.05, 0.25, ${FILL}) * smoothstep(-0.10, 0.0, low - poolLevel())) : 0.0; }
// keep: how well snow lies here, 0 (driven or walked away) .. 1 (untouched)
// Close up its edge is crumbs of 2 to 5 cm; from afar they average out to a soft one.
float gPx = 0.01;
float snowAt(vec2 p, float keep) {
  float f = detailFade(gPx, 18.0), e = mix(0.13, 0.035, f), crumbs = f > 0.0 ? (0.6 * noise2(p * 23.0) + 0.4 * noise2(p * 47.0) - 0.5) * 0.24 * f : 0.0;
  return smoothstep(0.0, 0.12, uSnow) * smoothstep(0.49 - e, 0.49 + e, uSnow * keep + crumbs
    + 0.36 * (0.45 * noise2(mat2(0.8, 0.6, -0.6, 0.8) * p * 0.55) + 0.3 * noise2(mat2(0.6, 0.8, -0.8, 0.6) * p * 1.9) + 0.25 * noise2(p * 6.7)));
}
// Snow on a crossing: the ruts of both roads, the arcs of turning cars, and what is left between them trodden to slush. x: snow, y: how dirty.
// l: place on the slab, h: its half size, r: its road vector. ponytail: every corner with two arms gets an arc, also where one-way streets allow no turn.
vec2 crossingSnow(vec2 p, vec2 l, vec2 h, vec4 r, float along) {
  float n = r.x - 2.0, lanesS = mod(n, 8.0), arms = floor(n / 8.0), w = mod(arms, 2.0), e = mod(floor(arms / 2.0), 2.0), no = mod(floor(arms / 4.0), 2.0), so = floor(arms / 8.0);
  float ew = l.x < 0.0 ? w : e, ns = l.y < 0.0 ? no : so, a = along * mix(smoothstep(4.0, 0.0, abs(l.y)), 1.0, ns);
  float s = roadAt(p, vec4(1.0, p.y - l.y, h.y * 2.0, lanesS)).track * mix(smoothstep(4.0, 0.0, abs(l.x)), 1.0, ew);
  vec2 c = h - abs(l); float d = length(c), t = c.x / max(c.x + c.y, 0.01), arc = 0.0;               // from the pavement corner; t: 0 at the avenue's kerb line, 1 at the street's
  float lane = mix(h.x / r.w, h.y / lanesS, t) + 0.5 * noise2(p * 0.12) - 0.25, k = (abs(d - lane) - 0.85) / 0.33, k2 = (abs(d - lane - 2.0 * mix(h.y / lanesS, h.x / r.w, t) + 0.6) - 0.85) / 0.30;
  arc = max(exp(-k * k), 0.7 * exp(-k2 * k2)) * ew * ns * smoothstep(0.25, 0.55, noise2(p * 0.17 + 5.0));
  float in_ = smoothstep(0.0, 4.0, min(c.x, c.y)), keep = 0.57 + 0.45 * exp(-d * 0.9) - in_ * (0.05 + 0.42 * smoothstep(0.25, 0.75, 0.65 * noise2(p * 0.38 + 8.0) + 0.35 * noise2(p * 1.3)));
  a *= 1.0 - in_ * (0.35 + 0.5 * noise2(p * 0.33 + 20.0)); s *= 1.0 - in_ * (0.35 + 0.6 * noise2(p * 0.33 + 50.0));   // each car wipes out part of the last one's ruts
  return vec2(snowAt(p, keep - 0.42 * min(1.0, sqrt(a * a + s * s * 0.8 + arc * arc * 0.8))), 0.35 + 0.65 * in_);
}
float roadLow(vec2 p, Road r) { return lowSpot(p) + 0.34 * exp(-r.edge * 1.2) + 0.05 * r.track; }
float roadSnow(vec2 p, Road r) { return snowAt(p, 0.57 + 0.45 * exp(-r.edge * 0.9) - 0.42 * r.track); }
`;

// noiseSlope2 as a tile of 64 x 64 cells, 8 texels to a cell: value and slope.
function chopTile() {
  const N = 512, C = 64, d = new Uint16Array(N * N * 4), h = Float32Array.from({ length: C * C }, (_, i) => hash21(i % C + 3, Math.floor(i / C) + 5)), half = THREE.DataUtils.toHalfFloat;
  const at = (x, y) => h[(y % C) * C + x % C], ease = Array.from({ length: 8 }, (_, i) => { const f = (i + 0.5) / 8; return [f * f * f * (f * (f * 6 - 15) + 10), 30 * f * f * (f * (f - 2) + 1)]; });
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i >> 3, y = j >> 3, [u, du] = ease[i & 7], [v, dv] = ease[j & 7], a = at(x, y), b = at(x + 1, y) - a, c = at(x, y + 1) - a, k = at(x + 1, y + 1) - a - b - c;
    d.set([half(a + b * u + c * v + k * u * v), half(du * (b + k * v)), half(dv * (c + k * u)), 0], (j * N + i) * 4);
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// What the shaders of puddles and water read, whoever draws them.
export function mirrorUniforms(ctx) {
  if (ctx.mirror.uChop) return;
  ctx.mirror.uChop = { value: chopTile() };
  ctx.mirror.uStreak = { value: null }; ctx.mirror.uMirrorZoom = { value: new THREE.Vector4(1, 1, 1, 1) }; // reflection.js writes these
  ctx.mirror.uAlive = { value: ctx.quality ? 1 : 0 }; // wind on puddles and water running over the road
  ctx.mirror.uHits = { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }; // particles.js writes these two
  ctx.mirror.uHitsUntil = { value: -1 };
  for (const k of ['uBodyA', 'uBodyB', 'uWake']) ctx.mirror[k] = { value: new THREE.Vector4() }; for (const k of ['uWakeK', 'uBlow', 'uGroundAt']) ctx.mirror[k] = { value: new THREE.Vector2() }; // these, too. uGroundAt: the floating origin
  ctx.puddleAt = puddleFinder(ctx); ctx.waterMaterial = realWater(ctx); // for the sheet of world.js and the lakes of streets.js
}


// One function per surface. All sizes in metres; every feature fades before it gets smaller than a pixel.
export const SURFACE_GLSL = `
struct Ground { vec3 color; vec2 slope; float rough, low, snow; };
float gSnow = 0.0, gSpark = 0.0;
// Corner of a pad between two roads. rim: metres from its two kerbs. x: along the kerb from the middle of the nearer crossing, y: depth behind the kerb, z: 1 at such a corner.
vec3 corner(vec2 rim) {
  float bits = vRoad.y, w = mod(bits, 2.0), e = mod(floor(bits / 2.0), 2.0), n = mod(floor(bits / 4.0), 2.0), s = floor(bits / 8.0);
  float is_ = (vL.x < 0.0 ? w : e) * (vL.y < 0.0 ? n : s);
  return rim.x < rim.y ? vec3(rim.y - 2.3, rim.x, is_) : vec3(rim.x - 2.3, rim.y, is_);
}
void wall(inout Ground G) {                                         // granite curb, and the river wall below street level
  float up = max(fwidth(vW.y), 1e-4), along = abs(vN.x) > 0.5 ? vW.z : vW.x;
  G.color = vec3(0.34, 0.335, 0.32) * (0.8 + 0.3 * noise2(vec2(along * 0.7, vW.y * 3.0)));
  if (vW.y > -0.02 && vKind > 0.5 && vKind < 1.5) {
    vec3 k = corner(max(vHalf.xy - abs(vL), 0.0));                   // steel-faced towards the corner, and the lip of the ramp
    G.color = mix(G.color, vec3(0.17, 0.165, 0.155), k.z * step(k.x, 8.0) * smoothstep(0.08 - up, 0.08 + up, vW.y));
    G.color = mix(G.color, vec3(0.27, 0.26, 0.245), k.z * step(abs(k.x), 1.0));
  }
  if (vW.y < -0.02) {
    float course = abs(fract(vW.y / 0.8) - 0.5) * 0.8;
    G.color *= 0.75 * (1.0 - 0.45 * lineCover(0.4 - course, 0.03, up));
    G.color = mix(G.color, vec3(0.045, 0.055, 0.035), smoothstep(-0.9, -1.7, vW.y + 0.5 * noise2(vec2(along * 0.4, 1.0))));
  }
}
float gDirt = 0.0; // trodden, driven-over snow
void tarmac(inout Ground G, vec2 p, float px) {
  Road r = roadAt(p, vRoad);
  float f1 = detailFade(px, 26.0), f2 = detailFade(px, 5.0), big = noise2(p * 0.07), mid = noise2(p * 0.6);
  float tone = 0.80 + 0.30 * big + 0.16 * mid, seam = 0.0;
  if (f2 > 0.0) {
    vec3 a = noiseSlope2(p * 26.0), b = noiseSlope2(p * 5.0);         // stones in the binder, then gentle waviness
    float worn = 1.0 - 0.55 * r.track;
    G.slope = a.yz * 0.30 * f1 * worn + b.yz * 0.035 * f2;
    tone += ((a.x - 0.5) * 0.55 + step(0.86, hash21(floor(p * 60.0))) * 0.35 * detailFade(px, 60.0)) * f1 * worn;
  }
  // Utility cuts: a rectangle in some lane-wide cells, newer and darker or older and paler, sealed with tar.
  float laneW = vRoad.z / vRoad.w;
  vec2 cell = vec2(floor(r.along / 13.0), floor((r.across / vRoad.z + 0.5) * vRoad.w)), h = hash22(cell + floor(vRoad.y));
  if (h.x > 0.84 && vRoad.x < 1.5) {
    vec2 q = vec2((fract(r.along / 13.0) - 0.5) * 13.0 + (h.y - 0.5) * 4.0, r.lane), s = vec2(1.0 + 3.0 * h.y, laneW * (0.22 + 0.24 * fract(h.x * 37.0)));
    vec2 e = abs(q) - s; float d = max(e.x, e.y) + 0.12 * (noise2(p * 1.3 + 3.0) - 0.5) + 0.04 * (noise2(p * 7.0) - 0.5); // cut by hand
    tone *= mix(1.0, (h.y > 0.45 ? 0.84 : 1.1) + 0.1 * (mid - 0.5), clamp(0.5 - d / max(px, 0.03), 0.0, 1.0));
    seam = lineCover(abs(d + 0.03 * mid), 0.022, px);
  }
  // Paving joint between lanes, then cracks along the contour of a noise field: hairlines, and wider ones filled with tar.
  seam = max(seam, 0.7 * lineCover(abs(laneW * 0.5 - abs(r.lane)) + 0.05 * abs(mid - 0.5), 0.02, px) * step(0.35, big));
  float thin = detailFade(px, 7.0);
  if (thin > 0.0) {
    vec2 w = p + 0.35 * vec2(noise2(p * 2.1), noise2(p * 2.1 + 40.0));
    vec3 c = noiseSlope2(w * 0.55);
    float d = abs(c.x - 0.5) / ((length(c.yz) + 0.12) * 0.55), where = noise2(p * 0.11 + 9.0);
    d += 0.05 * abs(noise2(p * 11.0) - 0.5); float torn = smoothstep(0.28, 0.52, noise2(p * 0.8 + 17.0)); // no crack runs on for ever
    seam = max(seam, 0.75 * lineCover(d, 0.012, px) * smoothstep(0.62, 0.72, where) * thin * torn);
    tone *= 1.0 - 0.6 * lineCover(d, 0.007, px) * smoothstep(0.50, 0.42, where) * thin * torn;
  }
  tone *= 1.0 + (0.13 * r.track - 0.17 * exp(-r.lane * r.lane * 4.0) * (0.3 + 0.7 * mid)) * (0.35 + 0.9 * noise2(p * 0.19 + 31.0));   // tyre polish, oil drip line
  G.color = mix(vec3(0.098, 0.098, 0.100) * tone, vec3(0.026), seam);
  G.rough = mix(0.94 - 0.20 * r.track - 0.08 * mid, 0.5, seam);
  G.slope *= 1.0 - 0.7 * seam;
  G.low = roadLow(p, r); G.snow = roadSnow(p, r);
  gDirt = 0.45 * smoothstep(7.0, 0.0, vRoad.x < 0.5 ? vHalf.y - abs(vL.y) : vHalf.x - abs(vL.x));                  // people cross here
  if (vRoad.x > 1.5 && uSnow > 0.0) { vec2 s = crossingSnow(p, vL, vHalf.xy, vRoad, r.track); G.snow = s.x; gDirt = s.y; }
  // Manholes: cast iron, one every few cells in the middle of a lane.
  float m = floor(r.along / 34.0), hm = hash21(vec2(m, cell.y) + floor(vRoad.y));
  if (hm > 0.62 && vRoad.x < 1.5) {
    vec2 q = vec2(r.along - (m + 0.3 + 0.4 * fract(hm * 91.0)) * 34.0, r.lane - 0.25);
    float d = length(q);
    if (d < 0.6) {
      float on = clamp((0.40 - d) / px + 0.5, 0.0, 1.0), ring = max(lineCover(abs(d - 0.40), 0.018, px), lineCover(abs(d - 0.33), 0.010, px));
      vec2 k = sin(q * 62.0); float stud = smoothstep(-0.2, 0.4, k.x * k.y) * step(d, 0.31) * detailFade(px, 10.0);
      G.color = mix(mix(G.color, vec3(0.085, 0.080, 0.075) * (0.75 + 0.6 * stud), on), vec3(0.015), ring);
      G.slope = mix(G.slope, cos(q * 62.0) * k.yx * 0.25 * step(d, 0.31) * detailFade(px, 10.0), on);
      G.rough = mix(G.rough, 0.48, on); G.snow *= 1.0 - on; G.low -= 0.5 * on;
    }
  }
  // Gutter grate, just before each crossing where the water collects.
  if (vRoad.x < 1.5 && r.edge < 0.8) {
    vec2 q = vec2((vRoad.x < 0.5 ? vHalf.y - abs(vL.y) : vHalf.x - abs(vL.x)) - 5.9, r.edge - 0.32); vec2 e = abs(q) - vec2(0.48, 0.24); float d = max(e.x, e.y);
    if (d < 0.1) {
      float on = clamp(0.5 - d / px, 0.0, 1.0), slot = smoothstep(0.012 + px, 0.012, abs(fract(q.x / 0.08) - 0.5) * 0.08) * step(d, -0.03), seen = detailFade(px, 9.0);
      G.color = mix(G.color, mix(vec3(0.045), mix(vec3(0.10, 0.095, 0.09), vec3(0.006), slot), seen), on); G.rough = mix(G.rough, 0.5, on); G.low -= 0.6 * on; G.snow *= 1.0 - on; G.slope *= 1.0 - on;
    }
  }
  // Slush: what tyres leave of the snow.
  float slush = smoothstep(0.35, 0.9, uSnow) * (1.0 - G.snow) * (0.25 + 0.45 * noise2(p * 3.1) + 0.3 * noise2(vec2(r.across * 9.0, r.along * 0.4)));
  G.color = mix(G.color, vec3(0.30, 0.295, 0.29), slush * 0.7); G.rough = mix(G.rough, 0.32, slush);
}
void pavement(inout Ground G, vec2 p, float px) {
  const float S = 1.5;
  vec2 id = floor(p / S), q = (fract(p / S) - 0.5) * S;
  vec2 rim = vHalf.xy - abs(vL); float edge = max(min(rim.x, rim.y), 0.0);        // metres from the curb
  float big = noise2(p * 0.09), mid = noise2(p * 0.8), flag = hash21(id), f1 = detailFade(px, 30.0), f2 = detailFade(px, 1.0);
  float tone = 0.80 + 0.18 * big + 0.12 * mid + 0.16 * (flag - 0.5) * f2;
  float spot = noise2(mat2(0.8, 0.6, -0.6, 0.8) * p * 2.4 + 5.0) + 0.3 * (noise2(p * 9.0) - 0.5);
  tone *= 1.0 - 0.22 * smoothstep(0.55, 0.95, noise2(p * 0.37 + 21.0) + 0.2 * (mid - 0.5)) - 0.13 * smoothstep(0.62, 0.95, spot) * f2; // stains
  tone *= flag > 0.93 ? mix(1.0, 1.16, f2) : 1.0;                                  // a slab relaid last year
  if (f1 > 0.0) {
    vec3 a = noiseSlope2(p * 30.0);
    G.slope += a.yz * 0.10 * f1; tone += (a.x - 0.5) * 0.14 * f1;
    vec2 c = floor(p * 3.0), o = hash22(c);                                        // old gum
    tone *= 1.0 - 0.4 * step(0.80, o.x) * smoothstep(0.035, 0.02, length((fract(p * 3.0) - 0.2 - 0.6 * o.yx) / 3.0)) * f1;
  }
  G.slope += (hash22(id + 3.0) - 0.5) * 0.02 * f2;                                 // slabs never sit quite level
  float d = S * 0.5 - max(abs(q.x), abs(q.y)), joint = lineCover(d, 0.012, px);
  G.slope += (abs(q.x) > abs(q.y) ? vec2(sign(q.x), 0.0) : vec2(0.0, sign(q.y))) * -0.5 * smoothstep(0.03, 0.0, d) * detailFade(px, 20.0);
  G.color = vec3(0.31, 0.30, 0.28) * tone * (1.0 - 0.55 * joint);
  G.rough = 0.90 - 0.10 * mid;
  float kerb = clamp((0.18 - edge) / px + 0.5, 0.0, 1.0);                          // granite curb top
  G.color = mix(G.color, vec3(0.36, 0.355, 0.34) * (0.85 + 0.2 * mid), kerb);
  G.color *= 1.0 - 0.5 * lineCover(abs(edge - 0.18), 0.008, px);
  G.low = lowSpot(p + 50.0) - 0.05 - 0.2 * kerb;
  G.snow = snowAt(p, 0.80 + 0.25 * smoothstep(1.0, 0.3, edge) - 0.45 * smoothstep(1.0, 1.8, edge) * smoothstep(4.6, 3.4, edge)); // shovelled walk
  // Kerb ramps with tactile pads. ponytail: drawn only, the kerb keeps its 15 cm, so nothing that walks has to know.
  vec3 k = corner(max(rim, 0.0));
  if (k.z > 0.5 && k.x < 9.0) {
    G.color = mix(G.color, vec3(0.105, 0.10, 0.095) * (0.8 + 0.4 * mid), clamp((0.03 - k.y) / px + 0.5, 0.0, 1.0));   // steel edge
    float flare = 0.4 * (1.0 - clamp(k.y / 1.5, 0.0, 1.0)), side = abs(k.x) - 0.85, deep = k.y - 1.5;
    float ramp = clamp(0.5 - max(side - flare, deep) / px, 0.0, 1.0), pad = clamp(0.5 - max(abs(k.x) - 0.75, abs(k.y - 0.5) - 0.32) / px, 0.0, 1.0);
    vec2 out_ = rim.x < rim.y ? vec2(sign(vL.x), 0.0) : vec2(0.0, sign(vL.y)), along = out_.yx;
    G.color = mix(G.color, vec3(0.29, 0.28, 0.26) * (0.86 + 0.2 * mid), ramp); G.color *= 1.0 - 0.45 * ramp * max(lineCover(abs(side), 0.008, px), lineCover(abs(deep), 0.008, px));
    G.slope = mix(G.slope, G.slope - (side > 0.0 ? along * sign(k.x) * 0.20 : out_ * -0.09), ramp);
    if (pad > 0.0) {
      vec2 q = fract(vec2(k.x, k.y) / 0.06) - 0.5; float l = length(q), dome = smoothstep(0.30, 0.22, l), near = detailFade(px, 16.0);
      G.color = mix(G.color, vec3(0.50, 0.31, 0.035) * (0.72 + 0.35 * mid) * mix(1.0, 0.86 + 0.3 * dome, near), pad);
      G.slope += (rim.x < rim.y ? vec2(q.y * sign(-vL.x), q.x) : vec2(q.x, q.y * sign(-vL.y))) * smoothstep(0.34, 0.26, l) * smoothstep(0.12, 0.22, l) * 1.4 * near * pad;
      G.rough = mix(G.rough, 0.7, pad);
    }
    G.snow *= 1.0 - 0.8 * ramp * smoothstep(0.62, 0.42, noise2(p * 2.3) + 0.25 * noise2(p * 19.0) - 0.125 + 0.5 * exp(-max(-max(side - flare, deep), 0.0) * 6.0) + 0.1); // trodden, not swept
      G.low -= 0.1 * ramp;
  }
  float slush = smoothstep(0.35, 0.9, uSnow) * (1.0 - G.snow);
  G.color *= 1.0 - 0.35 * slush; G.rough = mix(G.rough, 0.45, slush);
}
void park(inout Ground G, vec2 p, float px) {
  float big = noise2(p * 0.05), mid = noise2(p * 0.5), f1 = detailFade(px, 9.0);
  // foliage.js keeps trees off the same curve: change both together.
  float d = abs(sin(p.x * 0.031 + 1.6 * sin(p.y * 0.017)) + 0.6 * sin(p.y * 0.043 + p.x * 0.01)) + 0.012 * (mid - 0.5);
  float w = max(fwidth(d), 1e-4), path = clamp((0.07 - d) / w + 0.5, 0.0, 1.0);
  vec3 sum = mix(vec3(0.050, 0.095, 0.022), vec3(0.095, 0.135, 0.036), 0.6 * big + 0.4 * mid);
  vec3 grass = sum * (uSeason.y + uSeason.x * vec3(1.05, 1.25, 0.9))
    + uSeason.z * mix(sum, vec3(0.16, 0.125, 0.045), 0.35 + 0.4 * mid) + uSeason.w * mix(vec3(0.125, 0.105, 0.06), vec3(0.10, 0.10, 0.045), big);
  grass = mix(grass, vec3(0.13, 0.10, 0.065), 0.5 * smoothstep(0.14, 0.07, d) * smoothstep(0.35, 0.7, mid));  // trodden verge
  vec3 dirt = vec3(0.25, 0.225, 0.19) * (0.85 + 0.3 * mid);
  float fl = detailFade(px, 5.0);
  if (f1 > 0.0) {
    vec3 a = noiseSlope2(p * vec2(9.0, 7.0)), t = noiseSlope2(p * 31.0); float f3 = detailFade(px, 31.0);
    grass *= 1.0 + (a.x - 0.5) * 0.7 * f1 + (t.x - 0.5) * 0.8 * f3;
    G.slope = (a.yz * 0.35 * f1 + t.yz * 0.35 * f3) * (1.0 - 0.8 * path);
  }
  vec2 k = floor(p * 5.0), h = hash22(k);                                          // fallen leaves, spring daisies
  float spot = length(fract(p * 5.0) - 0.25 - 0.5 * h.yx);
  vec3 leaf = mix(vec3(0.30, 0.16, 0.03), mix(vec3(0.42, 0.13, 0.02), vec3(0.50, 0.32, 0.04), fract(h.x * 57.0)), fl);
  float drop = uSeason.z * mix(0.12, step(0.45, h.x) * smoothstep(0.30, 0.22, spot), fl);
  grass = mix(grass, leaf, drop); dirt = mix(dirt, leaf, drop * 0.6);
  grass = mix(grass, vec3(0.75, 0.72, 0.6), uSeason.x * step(0.93, h.x) * step(0.5, big) * smoothstep(0.17, 0.10, spot) * fl);
  G.color = mix(grass, dirt, path);
  G.rough = 0.95;
  G.snow = snowAt(p, mix(0.95, 0.42, path));
}
`;

// Wet film, puddles, snow and their light, and the look of worn paint: shared by slabs() and paint() below and by the city (streets.js).
export const WET_GLSL = `// Water: a dark film everywhere, standing pools where the ground is low.
        float open = 1.0 - G.snow, soak = vN.y < 0.5 || vKind > 1.5 ? uWet : filmAt(G.low), puddle = vN.y < 0.5 || vKind > 1.5 ? 0.0 : puddleAt(G.low) * open;
        #ifdef LOW
        G.color *= 1.0 - max(soak * 0.45, puddle * 0.62);
        #else
        G.color *= 1.0 - max(soak * 0.40, puddle * 0.55);
        #endif
        G.rough = mix(G.rough, mix(G.rough * 0.5, 0.06, puddle), max(soak, puddle));
        G.slope *= mix(1.0 - 0.45 * soak, 0.0, puddle);
        if (puddle > 0.01) {
          float foam = 0.0, shiver = uAlive * smoothstep(2.6, 10.0, length(uWind)); // still in a light wind
          if (uRain > 0.01) G.slope += ripples(p, uTime) * puddle * detailFade(px, 9.0);
          G.slope += hitRings(vW.xz, uTime, foam) * puddle;
          if (shiver > 0.0) G.slope += (chopAt(vec2(dot(p, WIND) - uTime * 0.7, dot(p, vec2(-WIND.y, WIND.x)) * 0.5) * 3.4, px * 3.4).yz + chopAt(p * 8.3 - vec2(0.5, 0.9) * uTime * 4.0, px * 8.3).yz) * (0.14 * shiver * puddle * smoothstep(0.35, 0.65, chopAt((p - WIND * uTime * 4.0) * 0.11, 0.0).x));
        }
        if (uAlive * uRain * soak > 0.01 && vKind < 0.5 && vRoad.x < 1.5) { // on the road the rain runs off the crown to the gutter, and along the gutter
          vec2 q = vRoad.x > 0.5 ? p : p.yx; q.y -= vRoad.y; float down = q.y < 0.0 ? 1.0 : -1.0; q.y = max(vRoad.z * 0.5 - abs(q.y), 0.0); // along the road, and metres from the kerb
          vec2 a = chopAt(vec2(q.x * 4.5, q.y * 1.5 + uTime * 1.2), px * 4.5).yz * vec2(1.0, 0.33) * detailFade(px, 4.5) + chopAt(vec2(q.x * 11.0 + 3.0, q.y * 4.0 + uTime * 4.0), px * 11.0).yz * vec2(0.8, 0.3) * detailFade(px, 11.0);
          a = a * 0.10 * smoothstep(0.45, 1.0, uRain) * soak * (1.0 - 0.7 * puddle) + chopAt(vec2(q.x * 1.6 - uTime * 1.5, q.y * 7.0), px * 7.0).yz * 0.10 * uRain * exp(-q.y * 2.0) * puddle * detailFade(px, 7.0);
          a.y *= down; G.slope += vRoad.x > 0.5 ? a : a.yx;
        }
        gSpark = 0.0;
        if (G.snow > 0.0) {
          vec3 a = noiseSlope2(p * 1.3), b = noiseSlope2(p * 9.0);
          float bank = vKind < 0.5 ? exp(-roadAt(p, vRoad).edge * 1.6) : 0.0;                       // what the plough pushed to the kerb
          vec3 l = noiseSlope2(p * 3.3);
          G.slope = mix(G.slope, a.yz * 0.10 * detailFade(px, 1.3) + b.yz * 0.12 * detailFade(px, 9.0) + l.yz * 0.55 * bank * detailFade(px, 3.3), G.snow);
          G.color = mix(G.color, mix(vec3(0.72, 0.79, 0.90), vec3(0.80, 0.82, 0.85), smoothstep(0.55, 1.0, G.snow)) * (0.92 + 0.08 * a.x) * (1.0 - 0.18 * bank * l.x), G.snow);
          G.color *= 1.0 - gDirt * G.snow * vec3(0.30, 0.34, 0.40) * (0.4 + 1.2 * noise2(p * 0.9 + 3.0));
          G.rough = mix(G.rough, 0.85, G.snow);
          // Crystals: a few of the 1 cm cells catch the sun, different ones as you move.
          vec2 cell = floor(p * 90.0), h = hash22(cell);
          float turn = dot(normalize(vW - cameraPosition), vec3(h.x - 0.5, 0.6, h.y - 0.5)) * 60.0 + h.x * 40.0;
          gSpark = G.snow * step(0.86, h.y) * pow(max(sin(turn), 0.0), 40.0) * smoothstep(0.5, 0.25, length(fract(p * 90.0) - 0.5)) * detailFade(px, 55.0);
        }
        gSnow = G.snow;`;
export const WET_LIGHT_GLSL = `// Stray light at night, a little more by the curb. The lamps' own pools are in streetlife.js.
        float lamp = vKind > 1.5 ? 0.06 : 0.12 + 0.05 * exp(-(vKind < 0.5 ? roadAt(p, vRoad).edge : 0.0) * 0.35);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * uNight * lamp * (1.0 - 0.7 * G.snow) * (1.0 + 5.0 * gSpark) * (1.0 - 0.5 * soak) * (1.0 - 0.6 * puddle);
        float film = max(soak, puddle) * open * (vKind > 1.5 ? 0.0 : 1.0);
        if (film > 0.01 && vN.y > 0.5) {
          vec3 v = normalize(vW - cameraPosition), rn = vec3(-G.slope.x, 0.0, -G.slope.y) * 0.25;
          float fres = 0.04 + 0.96 * pow(1.0 - clamp(-v.y, 0.0, 1.0), 5.0);
          totalEmissiveRadiance += mirrorColor(vW, reflect(v, vec3(0, 1, 0)), rn, 1.0 - puddle) * fres * mix(0.30, 1.0, puddle) * film
            * mix(mix(0.35, 1.0, smoothstep(0.1, 0.5, -v.y)), 1.0, uMirrorOn * uMirrorZoom.w);  // without the mirror: about as dark as the buildings that would be there
          #ifdef LOW
          { // quality 0 has no mirror: streaks of lit windows from a noise that turns with the view
            float a = atan(v.x, v.z) * 16.0, front = smoothstep(0.45, 0.8, noise2(vec2(a, 3.0) + G.slope * 3.0)) * (0.5 + 0.5 * noise2(vec2(a * 3.0, vW.y - v.y * 30.0)));
            totalEmissiveRadiance += (skyColor(vec3(v.x, -v.y, v.z)) * 0.35 * (1.0 - uNight) + vec3(1.0, 0.76, 0.48) * uNight * 0.5 * front) * (fres + 0.05) * mix(0.35, 1.0, puddle) * film;
          }
          #endif
        }`;
export const SNOW_LIGHT_GLSL = `reflectedLight.directSpecular += reflectedLight.directDiffuse * gSpark * 14.0 * (1.0 - 0.9 * smoothstep(0.3, 0.8, uCloud));                 // in shade there is nothing to catch
        reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.88, 0.97, 1.13), gSnow);              // light that went through snow comes out blue
`;
export const PAINT_GLSL = `// Worn thin under the tyres and chipped down to the stones; far away the chips average out.
        Road r = roadAt(vXZ, vRoad);
        float px = max(max(fwidth(vXZ.x), fwidth(vXZ.y)), 1e-4), f1 = detailFade(px, 14.0); gPx = px;
        float wear = 0.30 * r.track + 0.75 * noise2(vXZ * 0.9) + 0.25 * noise2(vXZ * 4.0);
        float chip = 0.5 * noise2(vXZ * 14.0) + 0.5 * noise2(vXZ * 33.0);
        float cover = 0.95 * mix(1.0 - 0.75 * smoothstep(0.45, 1.15, wear), smoothstep(wear - 0.36, wear - 0.12, chip), f1);
        if (vPD.x > 0.0) {
          float x = vS / vPD.x, w = max(fwidth(x), 1e-4);
          cover *= (painted(x + w * 0.5, vPD.y) - painted(x - w * 0.5, vPD.y)) / w;
        }
        diffuseColor.rgb *= (0.72 + 0.28 * noise2(vXZ * 2.7)) * (1.0 - 0.3 * uWet);
        // Water lies on top of the paint: let the ground's reflection through.
        float puddle = puddleAt(roadLow(vXZ, r)), graze = 1.0 - clamp(dot(normalize(vViewPosition), normalize(vNormal)), 0.0, 1.0);
        diffuseColor.a = cover * (1.0 - roadSnow(vXZ, r)) * (1.0 - max(uWet * 0.3, puddle) * pow(graze, 5.0)) * (1.0 - 0.35 * puddle);`;

// One sheet under everything: it shows round and between the lands.
// Not `transparent`: it stays among the solid things and writes depth. It is drawn after them, see SWIM_GLSL.
const SEE_THROUGH = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
// Openings in the ground: station stairs, cuttings, portals (ctx.holes, see streets.js)
export const HOLES_GLSL = `uniform vec4 uHoles[40];
bool inHole(vec2 p) { for (int i = 0; i < 40; i += 2) { vec4 a = uHoles[i], b = uHoles[i + 1]; vec2 d = p - a.xy; if (b.z > 0.5 && all(lessThan(abs(vec2(d.x * b.x + d.y * b.y, d.y * b.x - d.x * b.y)), a.zw))) return true; } return false; }`;
// The first 200 m of the road tunnels (ctx.dryAt, js/tubes.js), pairs as in ctx.holes: no river there, and no skirt of a tile
export const DRY_GLSL = `uniform vec4 uDry[16];
bool inDry(vec2 p) { for (int i = 0; i < 16; i += 2) { vec4 a = uDry[i], b = uDry[i + 1]; vec2 d = p - a.xy; if (b.z > 0.5 && all(lessThan(abs(vec2(d.x * b.x + d.y * b.y, d.y * b.x - d.x * b.y)), a.zw))) return true; } return false; }`;
function waterMaterial(ctx) {
  return new THREE.ShaderMaterial({
    fog: true, ...SEE_THROUGH,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...ctx.uniforms, ...ctx.mirror, uHoles: { value: ctx.holes ??= Array.from({ length: 40 }, () => new THREE.Vector4()) }, uDry: { value: ctx.dryAt ??= Array.from({ length: 16 }, () => new THREE.Vector4()) } },
    vertexShader: `varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec3 vW; ${UNIFORMS_GLSL}${ctx.noiseGLSL}${SKY_GLSL}float mirrorHere = 0.0;${MIRROR_GLSL.replace('if (uMirrorOn < 0.01)', 'if (mirrorHere < 0.01)').replace('c / sum, uMirrorOn)', 'c / sum, mirrorHere)')}${ROAD_GLSL}${RIPPLE_GLSL}${WAVES_GLSL}${SWIM_GLSL}
      uniform vec2 uGroundAt; ${HOLES_GLSL}${DRY_GLSL}uniform vec3 uMirrorPlane; uniform sampler2D uShore; uniform vec4 uShoreAt;
      #include <fog_pars_fragment>
      void main() {
        vec3 v = vW - cameraPosition; float dist = length(v); v /= dist;
        vec2 p = vW.xz + uGroundAt; if (dist < 500.0) { if (inHole(vW.xz)) discard; if (inDry(vW.xz)) discard; } // no river in a road cutting, nor behind the mouth of a tunnel (ctx.dryAt, js/tubes.js)
        // Pixel size between its short side and its long side: the long one alone would flatten the whole river.
        float px = dist * 0.0012 * inversesqrt(max(-v.y, 0.02));
        float wind = min(length(uWind), 18.0), lost = 0.0004;
        ${SHORES}
        vec2 s = lake ? lakeWaves(p, uTime, 0.005 * chop, 0.012 * chop, px, lost) : lee * riverSlope(p, px, lost);
        float foam = 0.0; s += hitRings(vW.xz, uTime, foam) * 0.6 + swimWake(vW.xz, uTime, foam);
        if (uRain > 0.01) { float f = detailFade(px, 7.0); if (f > 0.0) s += ripples(p, uTime) * 0.9 * f; lost += 0.012 * uRain * (1.0 - f * f); }${BANK}
        vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
        vec3 r = reflect(v, n); r.y = abs(r.y);
        float fres = 0.02 + 0.98 * pow(1.0 - clamp(dot(-v, n), 0.0, 1.0), 5.0) / (1.0 + 9.0 * sqrt(lost));
        fres = clamp(fres * (1.0 + 0.9 * uNight), 0.0, 0.9); float see = clearTo(vW, v) * (1.0 - ice);
        vec3 c = mix(body * (1.0 - see), mirrorWater(vW, r, s, dist), fres);
        // Glitter: the chance that a wave facet of slope variance 'lost' mirrors the sun to the eye.
        vec3 h = normalize(uSunDir - v);
        float hn = max(dot(h, n), 0.0), c2 = max(hn * hn, 1e-3), spread = 0.0012 + lost;
        float glint = exp(-(1.0 - c2) / (c2 * spread)) / (spread * 60.0) * (0.02 + 0.98 * pow(1.0 - clamp(dot(h, uSunDir), 0.0, 1.0), 5.0));
        c += min(uSunColor * glint * smoothstep(-0.02, 0.04, uSunDir.y) * (1.0 - smoothstep(0.2, 0.6, uCloud)), vec3(6.0));
        // Sparks beside that path: small waves steeper than the ones drawn, each a mirror for a moment. Far off only their mean is left.
        vec3 flat_ = normalize(vec3(-0.35 * s.x, 1.0, -0.35 * s.y)); float hf = max(dot(h, flat_), 0.1), wide = exp(-(1.0 - hf * hf) / (hf * hf * (0.010 + 0.0016 * wind))) * smoothstep(0.0, 0.06, uSunDir.y) * (1.0 - smoothstep(0.2, 0.6, uCloud)) * (1.0 - uRain);
        if (wide > 0.004) { float t = uTime, fine = detailFade(px, 4.4), spark = 0.04; if (fine > 0.0) spark = mix(spark, smoothstep(0.64, 0.92, 0.55 * noise2(p * vec2(4.3, 5.1) + vec2(t * 0.9, -t * 0.5)) + 0.45 * noise2(p * vec2(9.9, 8.7) - vec2(t * 1.3, t * 0.8))), fine); c += min(uSunColor * wide * spark * (lake ? 0.25 : 1.0) * (1.0 - ice) * 1.6, vec3(5.0)); }
        // Whitecaps in a storm.
        vec2 wd = vec2(0.933, 0.359), w = vec2(dot(p, wd) - uTime * 1.6, dot(p, vec2(-wd.y, wd.x)));              // along and across the storm wind (always the same way: a turning wind would drag the crests sideways): a crest is 4 times wider than deep
        float froth = mix(0.5, 0.5 * noise2(p * 5.0 - wd * uTime * 2.0) + 0.5 * noise2(p * 15.0), detailFade(px, 5.0));
        float cap = smoothstep(8.0, 14.0, wind) * smoothstep(0.70, 0.90, noise2(w * vec2(0.90, 0.225) + 0.4 * noise2(p * 0.7))) * smoothstep(0.42, 0.62, froth) * detailFade(px, 0.45) * (lake ? 0.0 : lee);
        float white = max(cap * 0.5, min(foam * (0.4 + 0.9 * noise2(p * 5.0)), 0.8));
        c = mix(c, (uHorizonColor + uSunColor * 0.1) * 0.6, white);${ICE}
        gl_FragColor = vec4(c, 1.0 - see * (1.0 - fres) * (1.0 - white));
        #include <fog_fragment>
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// ---- The water: one material for the sea (y = 0) and the lakes (higher up). What it needs of the banks is a small map round the camera.
// shore.x: metres to the land, 40 where nobody knows; counted from the waterline of the sand on a river beach; shore.y: 1 where that land is a beach, 0 at a wall.
const SHORES = `bool lake = vW.y > 0.5; vec2 su = (vW.xz - uShoreAt.xy) * uShoreAt.z, sr = min(su, 1.0 - su), shore = mix(vec2(40.0, 0.0), texture2D(uShore, su).rg * vec2(40.0, 1.0), smoothstep(0.0, 0.06, min(sr.x, sr.y))); if (!lake && shore.x < 0.1) discard; /* an underpass may lie lower than the sea */
        float lee = mix(0.35, 1.0, smoothstep(1.0, 34.0, shore.x)), chop = lee * (0.35 + 1.1 * gusts(p, uTime, 26.0, px)) * (0.45 + 0.11 * wind), ice = lake ? smoothstep(0.4, 0.6, uSeason.w) : 0.0;
        mirrorHere = uMirrorOn * smoothstep(0.35, 0.12, abs(vW.y - dot(uMirrorPlane, vec3(p, 1.0))));`;
// Along the banks: the bottom shows through, waves lap at walls and run up beaches.
const BANK = `
        s *= 1.0 - ice; vec3 body = lake ? deepLake() : deepRiver(p); float beach = lake ? 0.0 : shore.y, near = detailFade(px, 1.2);
        if (shore.x < 14.0) {
          float torn = 0.6 * noise2(p * 1.7 + vec2(uTime * 0.23, 0.0)) + 0.4 * noise2(p * 5.3 - vec2(0.0, uTime * 0.4)), swash = sin(uTime * 1.1 + 5.0 * noise2(p * 0.13)), depth = shore.x * mix(0.55, 0.13, shore.y);
          vec3 light = uSkyColor * 0.55 + uHorizonColor * 0.55 + uSunColor * 0.22 * max(uSunDir.y, 0.0);
          body = mix(body, mix(lake ? vec3(0.085, 0.070, 0.042) : vec3(0.075, 0.072, 0.050), vec3(0.21, 0.18, 0.125), beach) * light * (0.7 + 0.5 * noise2(p * 2.1 + s * 5.0)), exp(-depth * (1.5 + 0.9 / max(-v.y, 0.2))));
          foam += (1.0 - ice) * (0.25 + 0.75 * near) * mix(lake ? 0.12 : 0.55, 0.9, beach) * smoothstep(1.5 + 0.7 * swash, 0.2, shore.x) * smoothstep(0.40, 0.66, torn); // at the foot of a wall
          float k = shore.x + 1.6 * noise2(p * 0.11) + 0.5 * torn, w = fract(k / 6.0 + uTime * 0.16), front = smoothstep(0.0, 0.05, w) * smoothstep(0.34, 0.05, w); // breakers coming in
          foam += beach * front * smoothstep(11.0, 6.0, shore.x) * smoothstep(0.30, 0.62, torn + 0.25 * front) * 1.3;
        }`;
const ICE = `
        if (ice > 0.0) { // a frozen lake, as in park.js
          gPx = px; float f1 = noise2(p * 0.35), f2 = noise2(p * 2.2); vec3 cr = noiseSlope2((p + 1.5 * f1) * 0.22); float crack = lineCover(abs(cr.x - 0.5) / ((length(cr.yz) + 0.08) * 0.22), 0.005, px) + 0.35 * lineCover(abs(f1 - 0.45) * 2.9, 0.004, px), snow = snowAt(p + 70.0, 0.95);
          vec3 slab = mix(mix(vec3(0.17, 0.215, 0.235), vec3(0.42, 0.47, 0.50), 0.55 * f1 + 0.35 * f2) + 0.25 * crack, vec3(0.78, 0.81, 0.86), snow);
          c = mix(c, slab * (uSunColor * 0.32 * max(uSunDir.y, 0.03) + uSkyColor * 0.45 + uHorizonColor * 0.40 + vec3(1.0, 0.62, 0.34) * uNight * 0.05) + mirrorWater(vW, r, s, dist) * fres * 0.6 * (1.0 - snow), ice * 0.96);
        }`;
function realWater(ctx) {
  const N = 256, S = 2, M = ctx.mirror, O = ctx.origin, map = new Uint8Array(N * N * 2), kind = new Uint8Array(N * N), far = new Float32Array(N * N), from = new Int32Array(N * N), deep = new Float32Array(N * N), T = M.uShore = { value: new THREE.DataTexture(map, N, N, THREE.RGFormat) }, at = M.uShoreAt = { value: new THREE.Vector4(1e6, 1e6, 1, 0) };
  T.value.minFilter = T.value.magFilter = THREE.LinearFilter; let x0 = 0, z0 = 0, X = 1e9, Z = 1e9, row = N, stale = true, heard = false; M.uMirrorPlane = { value: new THREE.Vector3(0, 0, -1e3) };
  const place = () => { M.uGroundAt.value.set(O.x, O.z); if (X < 1e9) at.value.set(X - O.x, Z - O.z, 1 / (N * S), 0); };
  ctx.onUpdate(() => {
    if (ctx.buried) return; if (!heard) { heard = true; for (const k of ['added', 'dropped']) ctx.world.on(k, () => { stale = true; }); ctx.world.on('origin', place); } // the origin moves after this
    if (row === N) { const c = ctx.camera.position, x = Math.round(c.x / 64) * 64 - N * S / 2, z = Math.round(c.z / 64) * 64 - N * S / 2; if (c.y < 300 && (stale || x !== X || z !== Z)) { x0 = x; z0 = z; row = 0; stale = false; } }
    if (row === N) return;
    for (const end = row + 32; row < end; row++) for (let i = 0; i < N; i++) { const x = x0 + (i + 0.5) * S, z = z0 + (row + 0.5) * S, k = ctx.kindAt(x, z); kind[row * N + i] = k === 4 ? 0 : k === 5 || ctx.kindAt(x - 6, z) === 5 || ctx.kindAt(x + 6, z) === 5 || ctx.kindAt(x, z - 6) === 5 || ctx.kindAt(x, z + 6) === 5 ? 2 : 1; } // an eighth in each frame. 0 water, 1 land, 2 sand, also behind a narrow strip of something else
    if (row < N) return;
    for (let k = 0; k < N * N; k++) { far[k] = kind[k] ? 0 : 99; from[k] = k; }
    const step = (k, q, d) => { if (far[q] + d < far[k]) { far[k] = far[q] + d; kind[k] = kind[q]; from[k] = from[q]; } }, E = S * Math.SQRT2; // distance and kind of the nearest land, handed on in two sweeps
    for (let j = 1; j < N; j++) for (let i = 1; i < N - 1; i++) { const k = j * N + i; step(k, k - 1, S); step(k, k - N, S); step(k, k - N - 1, E); step(k, k - N + 1, E); }
    for (let j = N - 2; j >= 0; j--) for (let i = N - 2; i > 0; i--) { const k = j * N + i; step(k, k + 1, S); step(k, k + N, S); step(k, k + N + 1, E); step(k, k + N - 1, E); }
    // The sand of slope() in crossmesh.js runs out 16 m under water, from the height of the land to -1.5 m. ponytail: its narrow ends beside a wall are left out.
    const width = {}, y0 = (f, k) => f(x0 + (k % N + 0.5) * S, z0 + (Math.floor(k / N) + 0.5) * S), sand = k => { if (kind[k] !== 2 || !far[k]) return 0; const q = from[k]; if (width[q] === undefined) { const h = Math.max(y0(ctx.terrainY, q), 1.2) + CURB; width[q] = y0(ctx.waterY, k) > 0.5 ? 0 : 16 * h / (h + 1.5); } return width[q]; }; // each stretch of shore once
    for (let k = 0; k < N * N; k++) { map[k * 2] = far[k] && Math.min(255, Math.max(1, (far[k] - S / 2 - sand(k)) / 40 * 255)); /* 0 is land alone */ map[k * 2 + 1] = kind[k] === 2 ? 255 : 0; } T.value.needsUpdate = true; deep.set(far); X = x0; Z = z0; place();
  });
  // Metres that the bed lies deeper out in a river: from 25 m off the land it falls away, 5 m more at 80 m. ctx.bedY (world.js) asks. The circle is Jamaica Bay, which is shallow; beyond the map nobody dives.
  ctx.channel = (x, z) => {
    const i = (x - X) / S - 0.5, j = (z - Z) / S - 0.5, a = Math.floor(i), b = Math.floor(j), u = i - a, v = j - b, k = b * N + a; if (!(a >= 0 && b >= 0 && a < N - 1 && b < N - 1) || Math.hypot(x - 19058, z - 7763) < 5000) return 0;
    return 5 * step((deep[k] * (1 - u) + deep[k + 1] * u) * (1 - v) + (deep[k + N] * (1 - u) + deep[k + N + 1] * u) * v, 25, 80);
  };
  const m = waterMaterial(ctx); m.name = 'river'; m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 8; return m;
}

