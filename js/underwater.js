// The world seen by an eye under water: absorption by colour, sun shafts and caustics from the waves of ground.js, the surface from below with its window to the sky,
// the bed with what lies on it, and the depth readout. One pass in place of the fog pass (rays.js), at half and full size; nothing here runs, or is drawn, above water.
// Water level and bed come from ctx.waterY(x, z) (-Infinity: no water) and ctx.bedY(x, z). ctx.under = { on, lake, level }: is the lens under water in this frame?
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { RIPPLE_GLSL, WAVES_GLSL, mirrorUniforms } from './ground.js';

// Light lost per metre along the view, and on its way down; what colour the water scatters; how much steeper than drawn the small waves are that gather the light (they are too fine for the picture). East River: green-brown, one sees 8 m far. Lake: greener and thicker, 6 m.
// ext: lost a metre, by colour. Clearer than the real water, so that hero and line can be read: 60 % or more of the contrast is left at 5 m, in rain too.
const RIVER = { ext: [0.11, 0.08, 0.10], down: [0.17, 0.08, 0.14], tint: [0.62, 0.80, 0.60], focus: 3.5 }, LAKE = { ext: [0.11, 0.08, 0.16], down: [0.20, 0.11, 0.28], tint: [0.60, 0.78, 0.40], focus: 20 };
const DRIP = 0.6, PATCH = 48, CELL = 1, MOVE = 6, TILE = 40; // s the lens drips; m: the bed drawn, its mesh, how far the eye goes before it is laid out again; the caustics

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const WATER_GLSL = `
uniform vec2 uGroundAt; uniform vec3 uExt, uDown, uTint, uSunIn; uniform float uLevel, uLake, uSunK; uniform sampler2D uCaustic; uniform vec4 uCausticAt;
vec2 slopeAt(vec2 p, float px, inout float lost) { p += uGroundAt; // noise is tied to the true place, all else to the floating origin
  if (uLake < 0.5) return riverSlope(p, px, lost);
  float wind = min(length(uWind), 18.0), chop = 0.75 * (0.35 + 1.1 * gusts(p, uTime, 26.0, px)) * (0.45 + 0.11 * wind); return lakeWaves(p, uTime, 0.005 * chop, 0.012 * chop, px, lost);
}
// How the waves gather the sun, for something 'deep' metres down whose light came in at p: 1 on average, 3 and more along the bright lines.
float gather(vec2 p, float deep) {
  vec2 q = (p - uCausticAt.xy) * uCausticAt.z; vec2 c = textureLod(uCaustic, q + 0.5, log2(1.0 + deep * 0.35)).rg; float k = 0.25 * min(deep, 5.0) * uCausticAt.w;
  float g = 1.16 / (0.16 + abs(1.0 + k * c.r + k * k * c.g)); return mix(1.0, min(g, 4.0), smoothstep(0.5, 0.42, max(abs(q.x), abs(q.y))) * exp(-0.06 * deep));
}
vec3 skyIn(float deep) { return (uSkyColor * 0.5 + uHorizonColor * 0.5 + vec3(0.03) + vec3(0.15, 0.14, 0.105) * uNight + uFlash * 0.3) * (1.0 + 0.9 * uCloud) * exp(-uDown * deep); } // the city's lights keep the night from being black, and a closed cloud the hero from being lost in the dark
`;
const DEPTH = `uniform highp sampler2D tDepth; uniform vec2 uNearFar, uTan; uniform mat4 uCamWorld;
float metres(float d) { return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }`;
// Trace and determinant of how far the waves bend neighbouring rays towards each other: with them gather() knows the light at every depth.
const CAUSTIC = `varying vec2 vUv; ${UNIFORMS_GLSL}NOISE${RIPPLE_GLSL}${WAVES_GLSL}${WATER_GLSL}
void main() {
  vec2 p = uCausticAt.xy + (vUv - 0.5) / uCausticAt.z; const float e = 0.09; float lost = 0.0, none = 0.0;
  #define SLOPE(q) (slopeAt(q, 0.05, lost) + hitRings(q, uTime, none) * 0.5)
  vec2 a = SLOPE(p - vec2(e, 0.0)), b = SLOPE(p + vec2(e, 0.0)), c = SLOPE(p - vec2(0.0, e)), d = SLOPE(p + vec2(0.0, e)), x = (b - a) / (2.0 * e), y = (d - c) / (2.0 * e);
  gl_FragColor = vec4(x.x + y.y, x.x * y.y - x.y * y.x, 0.0, 1.0);
}`;
const march = SUN_AT => `varying vec2 vUv; ${UNIFORMS_GLSL}NOISE${RIPPLE_GLSL}${WAVES_GLSL}${WATER_GLSL}${DEPTH}${SUN_AT}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) & 3; float j = (float((c.x * 4 + c.y) * 11 % 16) + 0.5) / 16.0, z = metres(texelFetch(tDepth, min(ivec2(gl_FragCoord.xy) * 2, textureSize(tDepth, 0) - 1), 0).r);
  vec3 v = vec3((vUv * 2.0 - 1.0) * uTan, -1.0); float l = length(v); vec3 d = mat3(uCamWorld) * v / l, eye = uCamWorld[3].xyz;
  float run = min(z * l, 30.0); if (d.y > 1e-4) run = min(run, (uLevel - eye.y) / d.y);
  float s = dot(d, uSunIn), g = 0.75, k = 1.0 + g * g - 2.0 * g * s, phase = 0.22 + 0.55 * (1.0 - g * g) / (k * sqrt(k)), a = 0.0; vec3 sum = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    float t1 = float(i + 1) / 14.0, b = run * t1 * t1, t = mix(a, b, j); vec3 w = eye + d * t; float deep = max(uLevel - w.y, 0.0);
    vec3 at = w + uSunIn * (deep / uSunIn.y); float sun = uSunK > 0.001 ? uSunK * phase * mix(1.0, gather(at.xz, deep), 0.8) * sunAt(at) : 0.0;
    sum += exp(-uExt * t) * (b - a) * (skyIn(deep) * 0.13 + uSunColor * exp(-uDown * deep / uSunIn.y) * sun * 0.20); a = b;
  }
  gl_FragColor = vec4(sum * uExt * uTint, 1.0);
}`;
const look = SUN_AT => `varying vec2 vUv; ${UNIFORMS_GLSL}NOISE${SKY_GLSL}${RIPPLE_GLSL}${WAVES_GLSL}${WATER_GLSL}${DEPTH}${SUN_AT}
#ifdef SCREEN // at low quality the scene comes as the screen shows it, so that it needs no second set of shaders: ACESFilmicToneMapping of three.js and sRGB backwards
vec3 seen(vec3 c) {
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  c = clamp(inverse(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602)) * c, 0.0, 0.97);
  vec3 a = 0.983729 * c - 1.0, b = 0.432951 * c - 0.0245786, d = 0.238081 * c + 0.000090537; c = (-b - sqrt(max(b * b - 4.0 * a * d, 0.0))) / (2.0 * a);
  return max(inverse(mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777)) * c * 0.6 / toneMappingExposure, 0.0);
}
#else
#define seen(c) (c)
#endif
uniform sampler2D tDiffuse, tFog, uAbove; uniform mat4 uAboveAt, uView; uniform float uDrip, uIn, uAboveOn, uBed;
float deepAt(ivec2 p) { return metres(texelFetch(tDepth, clamp(p, ivec2(0), textureSize(tDepth, 0) - 1), 0).r); }
vec3 fogAt(ivec2 p, float z) { // half size to full, not across edges
  ivec2 hi = textureSize(tFog, 0) - 1; vec2 f = fract(vec2(p) * 0.5); vec3 s = vec3(0.0); float n = 0.0;
  for (int i = 0; i < 4; i++) { ivec2 k = ivec2(i & 1, i >> 1), q = min(p / 2 + k, hi); vec2 b = mix(1.0 - f, f, vec2(k)); float w = (b.x * b.y + 0.02) / (0.02 + abs(deepAt(q * 2) - z) / z); s += texelFetch(tFog, q, 0).rgb * w; n += w; }
  return s / n;
}
vec3 far(vec3 p, vec3 d) { float deep = max(uLevel - p.y - d.y, 0.0); return uTint * (skyIn(deep) * 0.13 + uSunColor * uSunK * exp(-uDown * deep / uSunIn.y) * 0.045); } // water without end
vec3 lit(vec3 c, vec3 w, vec3 n) { // light on a thing under water: less with every metre, and drawn into lines by the waves
  float deep = max(uLevel - w.y, 0.0); vec3 at = w + uSunIn * (deep / uSunIn.y); float sun = uSunK * smoothstep(-0.05, 0.35, dot(n, uSunIn));
  if (sun > 0.001) sun *= sunAt(at);
  return c * exp(-uDown * deep) * (1.0 + 1.1 * sun * (gather(at.xz, deep) - 1.0));
}
vec3 surface(vec3 p, vec3 d, float t) { // from below
  float lost = 0.0, foam = 0.0, px = t * 0.0012 * inversesqrt(max(d.y, 0.05)); vec2 s = slopeAt(p.xz, px, lost) + hitRings(p.xz, uTime, foam) * 0.6;
  if (uRain > 0.01) s += ripples(p.xz + uGroundAt, uTime) * 0.9 * detailFade(px, 7.0);
  vec3 n = normalize(vec3(-s.x, 1.0, -s.y)), r = reflect(d, -n), o = refract(d, -n, 1.333); r.y = min(r.y, -0.01);
  float F = 1.0; vec3 up = vec3(0.0);
  if (dot(o, o) > 0.5) { // inside 48.6 degrees: all that is above the water, squeezed into a round window
    float ci = dot(d, n), ct = dot(o, n), a = (1.333 * ci - ct) / (1.333 * ci + ct), b = (ci - 1.333 * ct) / (ci + 1.333 * ct); F = clamp(0.5 * (a * a + b * b), 0.0, 1.0);
    o.y = max(o.y, 0.002); up = skyColor(normalize(o));
    if (uAboveOn > 0.5) { vec4 q = uAboveAt * vec4(p + o * 400.0, 1.0); vec2 e = q.xy / max(q.w, 1e-3) * 2.0 - 1.0; e /= max(1.0, max(abs(e.x), abs(e.y)) / 0.99); up = min(textureLod(uAbove, e * 0.5 + 0.5, 0.0).rgb, 12.0); }
    float open = 1.0 - smoothstep(0.2, 0.6, uCloud), sd = 1.0 - max(dot(o, uSunDir), 0.0); up += uSunColor * open * smoothstep(-0.02, 0.05, uSunDir.y) * (8.0 * exp(-sd * 2600.0) + 0.5 * exp(-sd * 60.0));
  }
  // Outside it a mirror: what the picture holds of the bed, the walls and the hero, found by walking along the reflected ray.
  vec3 back = far(p, r); if (F > 0.03) {
    float run = min((p.y - uBed) / -r.y, 14.0), was = 0.0;
    for (int i = 1; i <= 14; i++) {
      float k = run * float(i) / 14.0 * (0.4 + 0.6 * float(i) / 14.0); vec3 w = p + r * k, q = (uView * vec4(w, 1.0)).xyz; vec2 at = q.xy / (-q.z * uTan) * 0.5 + 0.5; if (q.z > -0.2 || at != clamp(at, 0.0, 1.0)) break;
      ivec2 e = ivec2(at * vec2(textureSize(tDepth, 0))); float gap = -q.z - deepAt(e);
      if (gap > 0.0 && gap < 0.35 + (k - was) * 1.2) { vec2 m = min(at, 1.0 - at); vec3 T = exp(-uExt * k); back = mix(back, lit(seen(texelFetch(tDiffuse, e, 0).rgb), w, vec3(0.0, 1.0, 0.0)) * T + far(p, r) * (1.0 - T), smoothstep(0.0, 0.08, min(m.x, m.y))); break; }
      was = k;
    }
  }
  vec3 c = mix(up, back, F); c = mix(c, skyIn(0.0) * 0.9 + uSunColor * 0.12 * uSunK, min(foam * 0.7, 0.8));
  return c;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec3 c;
  if (uIn > 0.5) {
    float z = metres(texelFetch(tDepth, p, 0).r); vec3 v = vec3((vUv * 2.0 - 1.0) * uTan, -1.0); float l = length(v), t = z * l; vec3 d = mat3(uCamWorld) * v / l, eye = uCamWorld[3].xyz, w = eye + d * t, n = cross(dFdx(w), dFdy(w));
    float top = d.y > 1e-4 ? (uLevel - eye.y) / d.y : 1e9;
    if (top < t) { t = top; c = t < 24.0 ? surface(eye + d * t, d, t) : vec3(0.0); } else c = t < 24.0 ? lit(seen(texelFetch(tDiffuse, p, 0).rgb), w, n / max(length(n), 1e-9)) : vec3(0.0);
    c = c * exp(-uExt * t) * smoothstep(24.0, 13.0, t) + fogAt(p, z); // the bed is laid out 24 m far
  } else { // just out of the water: a film runs down the lens
    vec2 q = vec2(vUv.x * uTan.x / uTan.y, vUv.y) * 5.0, run = vec2(0.0, (1.0 - uDrip) * 5.0); vec3 a = noiseSlope2(q * vec2(1.6, 0.7) + run), b = noiseSlope2(q * vec2(4.0, 1.5) + run * 1.7 + 9.0);
    c = seen(texture2D(tDiffuse, clamp(vUv + (a.yz * 0.030 + b.yz * 0.010) * uDrip * uDrip * smoothstep(0.35, 0.65, a.x + uDrip * 0.4), 0.0, 1.0)).rgb);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// ---- What lies on the bed. One material for all of it, told apart by aKind: 0 the bed, 1 stone, 2 rubber, 3 glass, 4 rusty wire, 5 wood, 6 grass, 7 shell.
const KIND = { stone: 1, rubber: 2, glass: 3, wire: 4, wood: 5, grass: 6, shell: 7 };
const tag = (g, k) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); g.setAttribute('aKind', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(k), 1)); return g; };
const rod = (a, b, r = 0.006) => { const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), g = new THREE.CylinderGeometry(r, r, d.length(), 5, 1, true); return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate(...A.addScaledVector(d, 0.5)); };
const tube = (pts, n, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(q => new THREE.Vector3(...q))), n, r, 7);
function shapes(rand) {
  const r = (a, b) => a + (b - a) * rand(), rock = new THREE.IcosahedronGeometry(0.5, 3), P = rock.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); const k = 1 + 0.16 * Math.sin(v.x * 7 + 1) * Math.sin(v.y * 6 + v.z * 5) + 0.09 * Math.sin(v.z * 13 + v.x * 9); P.setXYZ(i, v.x * k * 1.2, v.y * k * 0.7, v.z * k); }
  const N = rock.attributes.normal; for (let i = 0; i < P.count; i++) { v.set(P.getX(i) / 1.44, P.getY(i) / 0.49, P.getZ(i)).normalize(); N.setXYZ(i, v.x, v.y, v.z); }
  const tyre = mergeGeometries([new THREE.TorusGeometry(0.27, 0.085, 10, 30).scale(1, 1, 1.15), new THREE.CylinderGeometry(0.2, 0.2, 0.15, 26, 1, true).rotateX(Math.PI / 2)]).rotateX(Math.PI / 2);
  const bottle = new THREE.LatheGeometry([[0, 0], [0.035, 0], [0.037, 0.02], [0.037, 0.15], [0.03, 0.18], [0.014, 0.21], [0.013, 0.26], [0.016, 0.262], [0.016, 0.275], [0.011, 0.275]].map(q => new THREE.Vector2(...q)), 12).rotateZ(Math.PI / 2);
  const wires = [], X = 0.28, Z = 0.42, low = 0.35, high = 0.85; // a shopping trolley on its side
  for (let k = 0; k <= 8; k++) { const z = -Z + 2 * Z * k / 8; wires.push(rod([-X * 0.8, low, z], [-X, high, z], 0.0035), rod([X * 0.8, low, z], [X, high, z], 0.0035), rod([-X * 0.8, low, z], [X * 0.8, low, z], 0.0035)); }
  for (let k = 0; k <= 4; k++) { const u = k / 4, x = X * (0.8 + 0.2 * u), y = low + (high - low) * u, e = k % 4 ? 0.0035 : 0.009; for (const s of [-1, 1]) wires.push(rod([s * x, y, -Z], [s * x, y, Z], e), rod([-x, y, s * Z], [x, y, s * Z], e)); }
  for (const x of [-0.2, 0.2]) { wires.push(rod([x, 0.1, -0.36], [x, 0.1, 0.4], 0.012), rod([x, 0.1, 0.4], [x * 1.3, high + 0.1, 0.5], 0.012), rod([x, 0.1, -0.36], [x, low, -0.3], 0.012)); for (const z of [-0.36, 0.4]) wires.push(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 12).rotateZ(Math.PI / 2).translate(x, 0.055, z)); }
  wires.push(rod([-0.27, high + 0.1, 0.5], [0.27, high + 0.1, 0.5], 0.016));
  const blades = Array.from({ length: 11 }, () => { const h = r(0.45, 1), w = r(0.006, 0.011), a = r(0, 6.28), b = r(-0.35, 0.35), g = new THREE.PlaneGeometry(w * 2, h, 1, 7).translate(0, h / 2, 0), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const u = p.getY(i); p.setX(i, p.getX(i) * (1 - 0.7 * u / h)); p.setZ(i, b * u * u); } return g.rotateY(a).translate(Math.cos(a) * r(0, 0.16), -0.03, Math.sin(a) * r(0, 0.16)); });
  const stump = new THREE.CylinderGeometry(0.15, 0.17, 1.2, 14, 8), S = stump.attributes.position; for (let i = 0; i < S.count; i++) if (S.getY(i) > 0.5) S.setY(i, S.getY(i) - 0.16 * Math.abs(Math.sin(Math.atan2(S.getZ(i), S.getX(i)) * 2.4)));
  const root = mergeGeometries([tube([[-0.9, -0.05, 0], [-0.45, 0.12, 0.12], [0, 0.1, -0.05], [0.5, 0.2, 0.1], [1, 0.05, -0.12]], 22, 0.045), tube([[0, 0.1, -0.04], [0.22, 0.28, -0.25], [0.55, 0.32, -0.5]], 12, 0.02)]);
  const shell = mergeGeometries(Array.from({ length: 26 }, (_, i) => { const a = i * 0.52, k = 1 - i / 29; return new THREE.SphereGeometry(0.014 * k + 0.001, 7, 5).translate(Math.cos(a) * 0.017 * k, 0.012 + i * 0.00125, Math.sin(a) * 0.017 * k); })).rotateZ(1.1).translate(0, 0.012, 0);
  // name: [shape, kind, share of the places in the river, in the lake, size from, to, how far it may tilt, how high its middle lies]
  return Object.entries({ stone: [rock, 'stone', 0.30, 0.20, 0.12, 0.55, 0.3, 0.1], boulder: [rock.clone(), 'stone', 0.045, 0.02, 0.9, 1.9, 0.3, 0.1], tyre: [tyre, 'rubber', 0.02, 0, 0.95, 1.15, 0.3, 0.05], bottle: [bottle, 'glass', 0.05, 0.012, 1, 1.1, 0.15, 0.02],
    trolley: [mergeGeometries(wires).rotateZ(1.35).translate(0.35, 0.22, 0), 'wire', 0.005, 0.002, 1, 1, 0.15, 0], stump: [stump, 'wood', 0.018, 0, 0.8, 1.15, 0.12, 0.45], root: [root, 'wood', 0.008, 0.08, 0.7, 1.5, 0.2, 0],
    grass: [mergeGeometries(blades), 'grass', 0.42, 0.34, 0.45, 1, 0.05, 0], shell: [shell, 'shell', 0.05, 0.22, 0.9, 1.5, 0.4, 0] }).map(([name, [g, kind, ...o]]) => [name, tag(g, KIND[kind]), ...o]);
}
const BED_GLSL = `varying vec3 vBedW, vBedN; varying float vKind, vUp; varying vec3 vSeed; uniform float uLake; uniform vec2 uGroundAt;
vec3 bedLook(vec3 w, float kind, out vec2 slope, out float rough) {
  slope = vec2(0.0); rough = 0.95; float px = 0.0012 * distance(w, cameraPosition); w.xz += uGroundAt; vec2 p = w.xz; float a = noise2(p * 0.35), b = noise2(p * 1.7 + 5.0), c = noise2(p * 9.0), f = detailFade(px, 40.0); vec3 g = noiseSlope2(p * 34.0);
  if (kind < 0.5 && uLake < 0.5) { // silt in ripples across the tide, gravel and shell grit where it is washed out
    float bend = dot(p, vec2(0.36, -0.93)) * 21.0 + 5.0 * noise2(p * 0.6) + 2.2 * noise2(p * 2.1), wave = sin(bend), silt = smoothstep(0.62, 0.40, a + 0.35 * (b - 0.5));
    slope = vec2(0.36, -0.93) * cos(bend) * 0.34 * silt * detailFade(px, 7.0) + g.yz * 0.16 * f; vec3 mud = mix(vec3(0.135, 0.118, 0.080), vec3(0.205, 0.180, 0.125), 0.5 + 0.32 * wave * silt + 0.3 * (b - 0.5)) * (0.86 + 0.28 * g.x);
    vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p * 13.0 + 0.9 * vec2(b, c), i = floor(q), h = hash22(i), o = fract(q) - 0.5 - (h - 0.5) * 0.5, e = hash22(i + 31.0); float t = e.x * 6.283, d = length(mat2(cos(t), sin(t), -sin(t), cos(t)) * o * vec2(1.0, 1.0 + 1.2 * h.x)) + 0.12 * (noise2(p * 70.0) - 0.5), size = 0.12 + 0.24 * e.y * e.y, on = smoothstep(size, size - 0.08, d) * step(h.y, 0.85 * (1.0 - silt) + 0.05) * detailFade(px, 13.0);
    slope -= o * 1.6 * on; return mix(mud, mix(vec3(0.10, 0.10, 0.095), vec3(0.38, 0.34, 0.28), e.x * e.x * e.x) * (0.8 + 0.3 * g.x), on);
  }
  if (kind < 0.5) { // dark mud under last year's leaves
    vec3 c0 = mix(vec3(0.070, 0.056, 0.034), vec3(0.120, 0.100, 0.056), b) * (0.8 + 0.4 * g.x); slope = g.yz * 0.14 * f;
    for (int i = 0; i < 3; i++) { vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p * (8.0 + 2.5 * float(i)) + float(i) * 7.3, h = hash22(floor(q)), o = fract(q) - 0.5 - (h - 0.5) * 0.3; float t = h.x * 6.283; o = mat2(cos(t), sin(t), -sin(t), cos(t)) * o;
      float e = abs(o.y) - 0.20 * (1.0 - 6.0 * o.x * o.x), on = smoothstep(0.02, -0.02, e) * step(h.y, 0.35 + 0.5 * a) * detailFade(px, 8.0); c0 = mix(c0, mix(vec3(0.085, 0.052, 0.026), vec3(0.24, 0.150, 0.055), h.x * h.x) * (1.0 - 0.35 * smoothstep(0.03, 0.0, abs(o.y))) * (0.8 + 0.4 * c), on); slope = mix(slope, (h - 0.5) * 0.5, on); }
    return c0;
  }
  vec2 s = vec2(w.x + w.z, w.y) + vSeed.xy * 9.0; float n = noise2(s * 7.0), m = noise2(s * 26.0), algae = smoothstep(0.35, 0.8, n + 0.35 * vBedN.y); vec3 slime = mix(vec3(0.060, 0.075, 0.030), vec3(0.100, 0.110, 0.045), m), k;
  float silted = smoothstep(0.55, 0.95, vBedN.y + 0.25 * (m - 0.5)); vec3 dust = uLake > 0.5 ? vec3(0.095, 0.080, 0.048) : vec3(0.165, 0.145, 0.10);
  if (kind < 1.5) k = mix(vec3(0.16, 0.155, 0.145), vec3(0.27, 0.25, 0.22), m) * (0.7 + 0.6 * vSeed.x); else if (kind < 2.5) { k = vec3(0.030) * (0.8 + 0.5 * m); silted *= 0.8; }
  else if (kind < 3.5) { k = vSeed.x < 0.5 ? vec3(0.035, 0.085, 0.040) : vec3(0.095, 0.050, 0.018); rough = 0.25; algae *= 0.5; silted *= 0.5; } else if (kind < 4.5) { k = mix(vec3(0.19, 0.085, 0.040), vec3(0.32, 0.31, 0.29), step(0.72, n)) * (0.6 + 0.7 * m); algae *= 0.6; }
  else if (kind < 5.5) { // old wood; on a pile a band of barnacles
    k = mix(vec3(0.060, 0.045, 0.032), vec3(0.115, 0.090, 0.062), noise2(vec2(s.x * 40.0, s.y * 3.0))); if (uLake < 0.5) { vec2 q = s * 26.0, h = hash22(floor(q)), o = fract(q) - 0.5 - (h - 0.5) * 0.4; float d = length(o); k = mix(k, vec3(0.46, 0.44, 0.38) * (0.6 + 0.6 * h.x) * smoothstep(0.03, 0.12, d), smoothstep(0.36, 0.30, d) * step(h.y, 0.9 * smoothstep(-0.2, 0.05, vUp) * smoothstep(0.45, 0.3, vUp) + 0.1)); }
  } else if (kind < 6.5) return mix(vec3(0.040, 0.085, 0.022), vec3(0.120, 0.170, 0.050), clamp(vUp, 0.0, 1.0)) * (0.7 + 0.5 * vSeed.x) * (uLake > 0.5 ? vec3(1.1, 1.0, 0.7) : vec3(1.0)) * (1.0 - 0.35 * uSeason.w);
  else return mix(vec3(0.20, 0.135, 0.070), vec3(0.33, 0.27, 0.17), sin(s.x * 260.0) * 0.5 + 0.5) * (0.7 + 0.5 * vSeed.x);
  return mix(mix(k, slime, algae * 0.75), dust * (0.85 + 0.3 * m), silted * 0.85);
}`;
function bed(ctx, uLake) {
  const N = PATCH / CELL, W = N + 1, flat = new THREE.PlaneGeometry(PATCH, PATCH, N, N).rotateX(-Math.PI / 2), group = new THREE.Group(), uBedAt = { value: new THREE.Vector2() }, at = new THREE.Vector3(1e9, 0, 0), most = 700, h = new Float32Array(W * W);
  flat.deleteAttribute('uv'); flat.setAttribute('aKind', new THREE.Float32BufferAttribute(new Float32Array(W * W), 1));
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1, name: 'under water' });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, { uLake, uBedAt, uGroundAt: ctx.mirror.uGroundAt });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aKind; uniform float uTime; uniform vec2 uBedAt; varying vec3 vBedW, vBedN, vSeed; varying float vKind, vUp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 at0 = instanceMatrix[3].xyz + vec3(uBedAt.x, 0.0, uBedAt.y); vKind = aKind; vUp = position.y; vSeed = fract(at0 * vec3(7.13, 3.7, 5.31)); vBedN = normalize(mat3(instanceMatrix) * normal);
        if (aKind > 5.5 && aKind < 6.5) { float b = position.y * position.y; transformed.x += b * (0.16 * sin(uTime * 0.9 + at0.x * 0.8 + position.y * 2.0) + 0.14); transformed.z += b * 0.13 * sin(uTime * 0.7 + at0.z * 0.9 + position.y * 2.6); } // the swell rocks it
        vBedW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${UNIFORMS_GLSL}${ctx.noiseGLSL}${BED_GLSL}`)
      .replace('#include <roughnessmap_fragment>', 'vec2 bedS; float roughnessFactor; diffuseColor.rgb = bedLook(vBedW, floor(vKind + 0.5), bedS, roughnessFactor);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + mat3(viewMatrix) * vec3(-bedS.x, 0.0, -bedS.y));');
  };
  mat.customProgramCacheKey = () => 'under water';
  const make = (g, n, name) => { const m = new THREE.InstancedMesh(g, mat, n); m.name = 'bed ' + name; m.receiveShadow = true; m.frustumCulled = false; m.layers.set(1); group.add(m); return m; };
  const ground = make(flat, 1, 'ground'), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), K = new THREE.Vector3();
  const things = shapes(ctx.rng('river bed')).map(([name, g, river, lake, small, big, tilt, high]) => ({ name, solid: name === 'boulder' || name === 'stump', mesh: make(g, most, name), share: [river, lake], small, big, tilt, high }));
  ground.setMatrixAt(0, M); group.name = 'bed'; group.visible = false; ctx.scene.add(group);
  return { group, follow(eye, lake) {
    if (Math.abs(eye.x - at.x) < MOVE && Math.abs(eye.z - at.z) < MOVE && at.y === +lake) return;
    at.set(Math.round(eye.x), +lake, Math.round(eye.z)); const p = flat.attributes.position, n = flat.attributes.normal, lift = lake ? 0.05 : 0; // the park's own ground lies under it
    for (let i = 0; i < W * W; i++) h[i] = ctx.bedY(at.x - PATCH / 2 + (i % W) * CELL, at.z - PATCH / 2 + Math.floor(i / W) * CELL) + lift;
    for (let i = 0; i < W * W; i++) { const x = i % W, z = Math.floor(i / W); p.setY(i, h[i]); V.set(h[z * W + Math.max(x - 1, 0)] - h[z * W + Math.min(x + 1, N)], 2 * CELL, h[Math.max(z - 1, 0) * W + x] - h[Math.min(z + 1, N) * W + x]).normalize(); n.setXYZ(i, V.x, V.y, V.z); }
    p.needsUpdate = n.needsUpdate = true; group.position.set(at.x, 0, at.z); uBedAt.value.set(at.x, at.z); for (const t of things) t.mesh.count = 0; const solid = [];
    for (let i = -20; i < 20; i++) for (let k = -20; k < 20; k++) { // one place a square metre; what lies there depends on the place alone
      const X = at.x + i, Z = at.z + k, f = (a, b) => { const s = Math.sin(X * a + Z * b) * 43758.5453; return s - Math.floor(s); }, x = X + f(12.99, 78.23), z = Z + f(39.35, 11.14), level = ctx.waterY(x, z); if (level === -Infinity) continue;
      const patch = 0.5 + 0.5 * Math.sin(x * 0.31 + 1.7 * Math.sin(z * 0.23)); let u = f(73.16, 52.24) * 1.4; // grass grows in beds, stones lie in others
      for (const t of things) {
        if ((u -= t.share[+lake] * (t.name === 'grass' ? 2.2 * patch * patch : 1)) >= 0) continue;
        const y = ctx.bedY(x, z) + lift, size = t.small + (t.big - t.small) * f(21.7, 93.1) ** 2; if (t.mesh.count >= most || level - y < 0.5 + size * 0.8) break;
        t.mesh.setMatrixAt(t.mesh.count++, M.compose(V.set(x - at.x, y + t.high * size, z - at.z), Q.setFromEuler(E.set((f(5.3, 9.7) - 0.5) * 2 * t.tilt, f(3.1, 6.7) * 6.28, (f(8.9, 4.3) - 0.5) * 2 * t.tilt)), K.setScalar(size))); if (t.solid && level - y > 1.2 + size) solid.push(x, y + 0.2 * size, z, (t.name === 'stump' ? 0.17 : 0.48) * size, (t.name === 'stump' ? 0.8 : 0.28) * size, 0.48 * size, 1, 0, 64); break; // a post: the hero glides past
      }
    }
    ctx.addSolids?.('bed', new Float32Array(solid)); // only round the eye, where they are drawn
    for (const { mesh } of things) { mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16); mesh.instanceMatrix.needsUpdate = true; mesh.visible = mesh.count > 0; }
  } };
}

class WaterPass extends Pass {
  constructor(ctx, SUN_AT, BLUR, screen) {
    super(); this.ctx = ctx;
    const target = (w = 1, o) => new THREE.WebGLRenderTarget(w, w, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, ...o }), v3 = () => ({ value: new THREE.Vector3() }), v2 = () => ({ value: new THREE.Vector2() }), num = (value = 0) => ({ value });
    this.a = target(); this.b = target(); this.light = target(512, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
    const { uGroundAt, uHits, uHitsUntil, uBlow, uChop, uMirror, uMirrorMatrix } = ctx.mirror, u = this.u = { ...ctx.uniforms, ...ctx.sun.shadow.uniforms, uGroundAt, uHits, uHitsUntil, uBlow, uChop, uAbove: uMirror, uAboveAt: uMirrorMatrix, uAboveOn: num(), uExt: v3(), uDown: v3(), uTint: v3(), uSunIn: v3(), uDeep: num(),
      uLevel: num(), uLake: ctx.under.uLake, uSunK: num(), uBed: num(), uCaustic: { value: null }, uCausticAt: { value: new THREE.Vector4(0, 0, 1 / TILE, 1) }, tDepth: num(null), uNearFar: v2(), uTan: v2(), uCamWorld: { value: ctx.camera.matrixWorld }, uView: { value: ctx.camera.matrixWorldInverse },
      tDiffuse: num(null), uDrip: num(), uIn: num(1) };
    const quad = (name, fragmentShader, uniforms, toneMapped = false) => new FullScreenQuad(new THREE.ShaderMaterial({ name, defines: toneMapped ? { SCREEN: 1 } : {}, vertexShader: VERT, fragmentShader: fragmentShader.replace('NOISE', ctx.noiseGLSL), uniforms, depthTest: false, depthWrite: false, toneMapped, blending: THREE.NoBlending }));
    this.caustic = quad('caustics', CAUSTIC, { ...u, uCaustic: num(null) }); u.uCaustic.value = this.light.texture;
    this.march = quad('water light', march(SUN_AT), u); this.blur = quad('water blur', BLUR, { ...u, tFog: { value: this.a.texture } }); this.last = quad('water', look(SUN_AT), { ...u, tFog: { value: this.b.texture } }, screen);
  }
  setSize(w, h) { this.size = [w, h]; if (this.near) this.fit(); }
  fit() { for (const t of [this.a, this.b]) { t.setSize(...this.size.map(v => Math.max(1, Math.ceil(v / 2)))); this.ctx.renderer.initRenderTarget(t); } }
  render(renderer, write, read) {
    const cold = !this.ctx.ready, all = this.ctx.under.on || cold /* the warm-up before Play draws each shader once: the first draw is what costs */, { camera, sun, sceneTarget } = this.ctx, P = camera.projectionMatrix.elements, u = this.u, to = (t, q) => { renderer.setRenderTarget(t); q.render(renderer); };
    u.tDepth.value = (sceneTarget ?? read).depthTexture; u.uNearFar.value.set(camera.near, camera.far); u.uTan.value.set(1 / P[0], 1 / P[5]); u.uDeep.value = sun.shadow.matrix.elements[14]; u.tDiffuse.value = read.texture; u.uIn.value = +all;
    if (all) { if (this.odd || cold) to(this.light, this.caustic); to(this.a, this.march); to(this.b, this.blur); }
    to(write, this.last);
  }
}

// Is the lens under water? Installed by the first module that asks (particles.js, reflection.js, rays.js).
export function sense(ctx) {
  if (ctx.under) return ctx.under;
  const c = ctx.camera, under = ctx.under = { on: false, lake: false, level: 0, drip: 0, above: false, uLake: { value: 0 } }; // above: the mirror holds what stands over the water
  ctx.onUpdate(dt => {
    const { x, y, z } = c.position, level = y < 80 && !ctx.dry ? ctx.waterY(x, z) : -Infinity, on = y < level && y > ctx.bedY(x, z) - 0.5;
    if (on) { under.level = level; under.lake = level > 0.5; /* the sea is at 0 */ under.uLake.value = +under.lake; }
    under.drip = on ? 1 : Math.max(0, under.drip - dt / DRIP); under.on = on; if (!on) under.above = false;
  });
  return under;
}

export function install(ctx, SUN_AT, BLUR) {
  mirrorUniforms(ctx);
  const O = ctx.origin, under = sense(ctx), U = ctx.uniforms, C = ctx.camera, dir = new THREE.Vector3(), { smoothstep } = THREE.MathUtils, still = matchMedia('(prefers-reduced-motion: reduce)'), floor = bed(ctx, under.uLake); let pass = null;
  if (ctx.quality) ctx.postPasses.push({ order: 21, name: 'water', make: c => { pass = new WaterPass(c, SUN_AT, BLUR, false); pass.enabled = false; return pass; } });
  else { // no chain of passes: one target with depth, and the water pass draws to the screen
    pass = new WaterPass(ctx, SUN_AT, BLUR, true); pass.enabled = false; pass.size = [1, 1]; const own = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) }), { render } = ctx, size = new THREE.Vector2(); own.isXRRenderTarget = true; own.texture.colorSpace = THREE.SRGBColorSpace; // three.js then draws into it with the programs of the screen
    ctx.render = () => {
      const R = ctx.renderer; if (pass.near) { R.getDrawingBufferSize(size); if (own.width !== size.x || own.height !== size.y) { own.setSize(size.x, size.y); R.initRenderTarget(own); pass.setSize(size.x, size.y); } } if (!ctx.ready) { /* the warm-up: the first draw is what costs, at any size */ R.setRenderTarget(own); R.render(ctx.scene, C); pass.render(R, null, own); } if (!pass.enabled) return render();
      R.setRenderTarget(own); R.render(ctx.scene, C); pass.render(R, null, own);
    };
  }
  const box = document.getElementById('depth'), out = box?.querySelector('output'), mark = box?.querySelector('i'); let told = '', turn = 0; const close = () => ctx.view?.mode !== 'tour' && C.position.y < 100 && [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => ctx.waterY?.(C.position.x + x * 60, C.position.z + z * 60) > -Infinity); // pictures of full size only from the first time water is near
  ctx.onUpdate(() => {
    const P = ctx.player, deep = under.on && P?.state === 'swim' ? P.depth : 0, text = deep ? deep.toFixed(1) + ' m' : '';
    if (box && text !== told) { told = text; box.hidden = !text; if (text) { out.textContent = text; mark.style.top = `${Math.min(100, 100 * deep / Math.max(under.level - ctx.bedY(P.pos.x, P.pos.z), 0.1)).toFixed(0)}%`; } }
    const drip = under.on || still.matches ? 0 : under.drip; floor.group.visible = under.on; ctx.waterMaterial.visible = !under.on; if (!pass) return; if (!pass.near && pass.size && (under.on || turn++ % 15 === 0 && close())) { pass.near = true; pass.fit(); } pass.enabled = under.on || drip > 0; const u = pass.u; u.uDrip.value = drip; if (!under.on) return;
    const W = under.lake ? LAKE : RIVER, thick = 1 + 0.1 * U.uRain.value, S = ctx.lightDir, k = 1 / 1.333; // rain stirs it up
    u.uExt.value.set(...W.ext).multiplyScalar(thick); u.uDown.value.set(...W.down).multiplyScalar(thick); u.uTint.value.set(...W.tint); u.uLevel.value = under.level; u.uBed.value = ctx.bedY(C.position.x, C.position.z);
    dir.copy(S).multiplyScalar(k); dir.y = Math.sqrt(1 - k * k * (1 - S.y * S.y)); u.uSunIn.value.copy(dir); // bent towards the vertical
    u.uSunK.value = (1 - smoothstep(U.uCloud.value, 0.2, 0.75)) * smoothstep(S.y, 0.03, 0.35) * (1 - 0.4 * U.uNight.value); u.uAboveOn.value = +under.above;
    if (pass.odd = !pass.odd) { const e = TILE / 512; u.uCausticAt.value.set(Math.round((C.position.x + S.x * 2) / e) * e - O.x, Math.round((C.position.z + S.z * 2) / e) * e - O.z, 1 / TILE, W.focus); } // every other frame; in whole texels, so that it does not swim along
    floor.follow(C.position, under.lake);
  });
}
