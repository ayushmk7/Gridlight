// Fog with a body, in one pass over the finished picture: every second pixel's sight line is marched through drifting banks of fog and through the
// sun's (or moon's) shadow map; then street lamps, shop fronts and headlights near by add their own lit air. That gives shafts, halos and pools of light.
// How thick it is: uFogBody, from seasons.js. What colour it has: airLight() in aerial.js, so both kinds of haze end in the same horizon.
// Absent, and free, in clear air by day. ctx.rays.enabled is the switch, also ?rays=off (aerial.js then adds the street fog as an even layer).
// ctx.rays.on tells whether sun shafts are drawn this frame, ctx.rays.lights = false leaves the lamps out.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UNIFORMS_GLSL } from './env.js';
import { AIR_GLSL, FOG_H } from './aerial.js';
import { install as underWater } from './underwater.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = `
uniform highp sampler2D tDepth; uniform vec2 uNearFar;
float metres(float d) { return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }
`;
// 4 x 4 ordered jitter: the blur averages exactly one tile, so neither pattern nor banding survives it.
const FOG = `
precision highp sampler3D; ${UNIFORMS_GLSL}${DEPTH}
uniform sampler3D uBanks; uniform vec4 uFogBody; uniform vec3 uDrift; uniform mat4 uCamWorld; uniform vec2 uTan;
float jitter() { ivec2 c = ivec2(gl_FragCoord.xy) & 3; return (float((c.x * 4 + c.y) * 11 % 16) + 0.5) / 16.0; }
// the map of the banks near the camera, from ground.js; farther off no mist lies on the water
uniform sampler2D uShore; uniform vec4 uShoreAt;
uniform vec3 uLie; // height of the land under the camera, and how it climbs to the east and south
float over(vec3 w) { vec2 q = w.xz - uCamWorld[3].xz; return w.y - uLie.x - dot(uLie.yz, q * min(1.0, 250.0 / max(length(q), 1.0))); }
float ashore(vec2 p) { vec2 q = (p - uShoreAt.xy) * uShoreAt.z, e = min(q, 1.0 - q); return 25.0 - 68.0 * textureLod(uShore, q, 0.0).r * smoothstep(0.0, 0.2, min(e.x, e.y)); }
float banks(vec3 w) { // 0 in a gap, 1 on average, 2 to 3 in a bank
  vec3 q = (w * vec3(1.0, 2.2, 1.0) - uDrift) / 110.0;
  return max(0.0, 1.0 + (textureLod(uBanks, q, 0.0).r - 0.5) * 3.4 + (textureLod(uBanks, q * 3.3 + 0.37, 0.0).r - 0.5) * 1.5);
}
float fogAt(vec3 w) { // light lost per metre
  if (dot(uFogBody, vec4(1.0)) <= 0.0) return 0.0; // clear
  float y = max(over(w), 0.0), s = uFogBody.x * exp(-y / ${FOG_H.toFixed(1)}) + uFogBody.w * exp(-y / 90.0) + uFogBody.z * exp(-y / 2.5);
  if (uFogBody.y > 0.0) s += uFogBody.y * smoothstep(25.0, -40.0, ashore(w.xz)) * exp(-max(w.y + 2.2, 0.0) / 5.0);
  return s * banks(w);
}`;
const SUN_AT = `
uniform highp sampler2DShadow uShDepth; uniform sampler2D uShClouds;
uniform vec4 uShNear, uShFar, uShCloud, uShR, uShV, uShL;
uniform float uDeep;
float sunAt(vec3 w) { // 1 where the air is lit
  vec3 p = vec3(dot(uShR.xyz, w), dot(uShV.xyz, w), 0.0);
  vec2 n = p.xy * uShNear.xy + uShNear.zw, f = p.xy * uShFar.xy + uShFar.zw;
  bool near = max(abs(n.x - 0.5), abs(n.y - 0.5)) < 0.47;
  if (!near && max(abs(f.x - 0.5), abs(f.y - 0.5)) > 0.5) return 1.0;
  float deep = uDeep - dot(uShL.xyz, w);
  float s = textureLod(uShDepth, vec3((near ? n : f + vec2(1.0, 0.0)) * vec2(0.5, 1.0), (deep - 0.6) / uShL.w), 0.0);
  if (uShCloud.z > 0.01) { vec2 q = w.xz + uShL.xz * (700.0 - w.y) / uShL.y; s *= mix(1.0, textureLod(uShClouds, (q - uShCloud.xy) * uShCloud.w, 0.0).r, uShCloud.z); }
  return s;
}
`; // also for underwater.js
const MARCH = `
varying vec2 vUv; ${FOG}${AIR_GLSL}${SUN_AT}
uniform float uStrength, uBeam, uTop, uGlow; uniform vec2 uSize;
const int STEPS = 20; const float REACH = 650.0;
void main() {
  float z = metres(texelFetch(tDepth, min(ivec2(gl_FragCoord.xy) * ((textureSize(tDepth, 0).x + int(uSize.x) - 1) / int(uSize.x)), textureSize(tDepth, 0) - 1), 0).r);
  vec3 v = vec3((vUv * 2.0 - 1.0) * uTan, -1.0); float l = length(v);
  vec3 d = mat3(uCamWorld) * v / l, eye = uCamWorld[3].xyz;
  float far = min(z * l, 6000.0), from = 0.0, to = far, up = (uTop - eye.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y); // only the part of the line that lies in thick air
  if (eye.y > uTop) from = d.y < 0.0 ? min(up, far) : far; else if (d.y > 0.0) to = min(up, far);
  float end = min(to, from + REACH), run = end - from, a = 0.0, T = 1.0, sun = 0.0, city = 0.0, j = jitter();
  bool body = dot(uFogBody, vec4(1.0)) > 0.0;
  float H = 60.0 + 90.0 * clamp(uRain + uSnowfall + 0.5 * uCloud, 0.0, 1.0);
  if (run > 0.0) for (int i = 0; i < STEPS; i++) { // short steps near the eye
    float t1 = float(i + 1) / float(STEPS), b = run * t1 * t1, t = from + mix(a, b, j); vec3 w = eye + d * t;
    float thick = body ? fogAt(w) : 0.0, y = max(over(w), 0.0), back = uStrength * exp(-y / H - t / 420.0) + uBeam * thick;
    if (back > 1e-7) sun += (b - a) * T * exp(-0.5 * thick * (b - a)) * back * sunAt(w);
    if (uGlow > 0.0 && y < 90.0) city += (b - a) * T * thick * exp(-y / 45.0) * smoothstep(-60.0, 20.0, ashore(w.xz)); // all the street's lights together, for fog too far off to see each lamp in
    T *= exp(-thick * (b - a)); a = b;
  }
  if (to > end) T *= exp(-(to - end) * (uFogBody.x * fogMean(over(eye + d * end), d.y * (to - end), ${FOG_H.toFixed(1)}) + uFogBody.w * fogMean(over(eye + d * end), d.y * (to - end), 90.0))); // the rest as one even layer
  float s = dot(d, uSunDir), g = 0.7, k = 1.0 + g * g - 2.0 * g * s;
  float phase = 0.28 + 0.72 * (1.0 - g * g) / (k * sqrt(k)) * 0.22;
  gl_FragColor = vec4(airLight(d, 1.0 - T) * (1.0 - T) + uSunColor * min(sun * phase, 4.0) + vec3(1.0, 0.62, 0.34) * uGlow * city, T);
}`;
// One light: a square over the ball of air it reaches. Points along the sight line are spread evenly by angle as seen from the light, so six are enough.
const LAMP_VERT = `
attribute vec4 aAt, aWay, aHue; // place and reach; where it points, times how far the ball's middle lies that way; colour and how narrow the beam is
varying vec2 vUv; flat varying vec4 vAt, vWay, vHue; uniform mat4 uView, uProj, uCamWorld; uniform float uBright;
void main() {
  vec3 mid = aAt.xyz + aWay.xyz, c = (uView * vec4(mid, 1.0)).xyz; float R = aAt.w, l = length(c), fade = uBright * smoothstep(260.0, 170.0, l);
  vAt = aAt; vWay = aWay; vHue = vec4(aHue.rgb * fade, aHue.w); gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  if (R > 0.0 && fade > 0.0 && c.z < R) {
    if (l < R * 1.3) gl_Position = vec4(position.xy, 0.0, 1.0);
    else { vec3 n = c / l, x = normalize(cross(vec3(0.0, 1.0, 0.0), n)), y = cross(n, x); gl_Position = uProj * vec4(c + (x * position.x + y * position.y) * R / sqrt(1.0 - R * R / (l * l)), 1.0); gl_Position.z = 0.0; }
  }
}`;
const LAMP = `
flat varying vec4 vAt, vWay, vHue; ${FOG} uniform float uHaze, uShade; uniform int uSteps; uniform vec2 uSize; uniform mat4 uView;
void main() {
  float z = metres(texelFetch(tDepth, min(ivec2(gl_FragCoord.xy) * ((textureSize(tDepth, 0).x + int(uSize.x) - 1) / int(uSize.x)), textureSize(tDepth, 0) - 1), 0).r);
  vec3 v = vec3((gl_FragCoord.xy / uSize * 2.0 - 1.0) * uTan, -1.0); float l = length(v), R = vAt.w;
  vec3 d = mat3(uCamWorld) * v / l, eye = uCamWorld[3].xyz, mid = vAt.xyz + vWay.xyz, o = eye - mid;
  float b = dot(o, d), h = b * b - dot(o, o) + R * R; if (h <= 0.0) discard;
  h = sqrt(h); float t0 = max(-b - h, 0.3), t1 = min(-b + h, z * l); if (t1 <= t0) discard;
  float tc = dot(vAt.xyz - eye, d), D = max(length(eye + d * tc - vAt.xyz), 0.3), a0 = atan((t0 - tc) / D), a1 = atan((t1 - tc) / D), j = jitter(), sum = 0.0, dark = 0.0;
  vec3 way = normalize(vWay.xyz);
  for (int i = 0; i < uSteps; i++) {
    float t = tc + D * tan(mix(a0, a1, (float(i) + j) / float(uSteps))); vec3 w = eye + d * t, q = w - vAt.xyz, m = w - mid;
    float edge = max(1.0 - dot(m, m) / (R * R), 0.0), beam = 0.18 + smoothstep(vHue.w, mix(vHue.w, 1.0, 0.7), dot(q, way) / max(length(q), 0.01));
    float thick = fogAt(w); sum += edge * edge * beam * (thick + uHaze) * exp(-thick * t * 0.6);
  }
  if (uShade > 0.0) { // what stands between the lamp and this air: from the middle of the lit stretch towards the lamp, against the depth picture
    vec3 p = (uView * vec4(eye + d * clamp(tc, t0, t1), 1.0)).xyz, q = (uView * vec4(vAt.xyz, 1.0)).xyz;
    // ponytail: one line for the whole stretch, and only things on screen, taken as a good metre thick. A shadow map per lamp would do it properly.
    for (int i = 0; i < 6; i++) {
      vec3 w = mix(p, q, (float(i) + j) / 6.6); vec2 at = w.xy / (-w.z * uTan) * 0.5 + 0.5; if (w.z > -0.5 || at != clamp(at, 0.0, 1.0)) continue;
      float gap = -w.z - metres(textureLod(tDepth, at, 0.0).r); dark += smoothstep(0.1, 0.5, gap) * smoothstep(1.6, 0.9, gap);
    }
    dark = uShade * min(dark * 0.5, 1.0);
  }
  gl_FragColor = vec4(vHue.rgb * sum * (1.0 - dark) * (a1 - a0) / (float(uSteps) * D), 1.0);
}`;
const NEAREST = `
uniform sampler2D tFog; ${DEPTH}
int coarse() { int n = textureSize(tFog, 0).x; return (textureSize(tDepth, 0).x + n - 1) / n; } // pixels of the picture to one of the fog, along a side: 2, or 4 (quality.js)
float deep(ivec2 p) { return metres(texelFetch(tDepth, min(p * coarse(), textureSize(tDepth, 0) - 1), 0).r); }`;
const BLUR = `${NEAREST}
void main() { // one jitter tile, only across the same depth
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tFog, 0) - 1; float c = deep(p), n = 0.0; vec4 s = vec4(0.0);
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) { ivec2 q = clamp(p + ivec2(x, y), ivec2(0), hi); float w = exp(-abs(deep(q) - c) / (0.06 * c + 0.1)); s += texelFetch(tFog, q, 0) * w; n += w; }
  gl_FragColor = s / n;
}`;
const APPLY = `${NEAREST} uniform sampler2D tDiffuse;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tFog, 0) - 1; float z = metres(texelFetch(tDepth, p, 0).r), n = 0.0; vec4 s = vec4(0.0);
  int K = coarse(); vec2 f = fract(vec2(p) / float(K));
  for (int i = 0; i < 4; i++) { ivec2 k = ivec2(i & 1, i >> 1), q = min(p / K + k, hi); vec2 b = mix(1.0 - f, f, vec2(k)); float w = (b.x * b.y + 0.02) / (0.02 + abs(deep(q) - z) / z); s += texelFetch(tFog, q, 0) * w; n += w; }
  s /= n; vec4 c = texelFetch(tDiffuse, p, 0);
  gl_FragColor = vec4(c.rgb * s.a + s.rgb, c.a);
}`;

// Two octaves of smooth noise that repeat every 32 texels.
function banks(ctx) {
  const N = 32, r = ctx.rng('fog banks'), a = new Float32Array(N ** 3), ease = t => t * t * (3 - 2 * t);
  for (const [cells, share] of [[4, 0.62], [8, 0.38]]) {
    const v = Float32Array.from({ length: cells ** 3 }, () => r()), at = (x, y, z) => v[((z % cells) * cells + y % cells) * cells + x % cells], step = cells / N;
    for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      const X = x * step, Y = y * step, Z = z * step, x0 = X | 0, y0 = Y | 0, z0 = Z | 0, u = ease(X - x0), w = ease(Y - y0), t = ease(Z - z0); let s = 0;
      for (let k = 0; k < 8; k++) { const dx = k & 1, dy = k >> 1 & 1, dz = k >> 2; s += at(x0 + dx, y0 + dy, z0 + dz) * (dx ? u : 1 - u) * (dy ? w : 1 - w) * (dz ? t : 1 - t); }
      a[i] += s * share;
    }
  }
  const mean = a.reduce((s, x) => s + x, 0) / a.length, tex = new THREE.Data3DTexture(Uint8Array.from(a, x => Math.min(255, Math.max(0, 128 + (x - mean) * 400))), N, N, N);
  tex.format = THREE.RedFormat; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping; tex.unpackAlignment = 1; tex.needsUpdate = true;
  return tex;
}

// The lamps within r metres of the camera, in true metres: streets, parks and bridges.
export function lampsNear(ctx, r) {
  const c = ctx.camera.position, out = [];
  for (const t of ctx.world.tiles.values()) { const L = t.near && ctx.props?.lamps?.(t); if (L) for (let i = 0; i < L.length; i += 4) if (Math.hypot(L[i] - c.x, L[i + 2] - c.z) < r) out.push({ x: L[i], y: L[i + 1], z: L[i + 2] }); }
  for (const l of ctx.crossings?.lamps ?? []) if (Math.hypot(l.x - c.x, l.z - c.z) < r) out.push(l);
  return out.sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z));
}
// Street lamps, park lamps and shop fronts stand still: the ones near by are picked again every few metres. Cars hold the first places and move every frame.
const MOST = 640, CARS = 48;
function lights(ctx) {
  const O = ctx.origin, still = [];
  const g = new THREE.InstancedBufferGeometry(), set = [0, 1, 2].map(() => new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(THREE.DynamicDrawUsage)), last = new THREE.Vector3(1e9, 0, 0);
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  ['aAt', 'aWay', 'aHue'].forEach((n, i) => g.setAttribute(n, set[i])); g.instanceCount = CARS;
  const [at, way, hue] = set.map(s => s.array);
  ctx.world.on('origin', () => { last.x = 1e9; });
  return { geometry: g, pick() {
    const c = ctx.camera.position; let n = 0;
    for (const k of ctx.cars) {
      const x = k.x - c.x, z = k.z - c.z; if (n === CARS || x * x + z * z > 14400) continue;
      const i = n++ * 4, nose = (k.length ?? 4.6) / 2; at[i] = k.x + k.dx * nose - O.x; at[i + 1] = (k.y ?? 0) + 0.7; at[i + 2] = k.z + k.dz * nose - O.z; at[i + 3] = 11;
      way[i] = k.dx * 8; way[i + 1] = -0.5; way[i + 2] = k.dz * 8; const e = k.glare ?? 1; hue[i] = 22 * e; hue[i + 1] = 21 * e; hue[i + 2] = 19 * e; hue[i + 3] = 0.8; /* glare: less for each car of an oncoming queue, as its lamps (cars.js) */
    }
    for (; n < CARS; n++) at[n * 4 + 3] = 0;
    if (last.distanceToSquared(c) > 100) {
      last.copy(c); still.length = 0; for (const l of lampsNear(ctx, 270)) still.push([l.x, l.y - 0.1, l.z, 12, 0, -5, 0, 0, 34, 21, 11, 0.0]);
      for (const l of still) { const x = l[0] - c.x, z = l[2] - c.z; if (x * x + z * z > 72900) continue; if (n === MOST) break; for (let j = 0, i = n * 4; j < 4; j++) { at[i + j] = l[j]; way[i + j] = l[4 + j]; hue[i + j] = l[8 + j]; } at[n * 4] -= O.x; at[n * 4 + 2] -= O.z; n++; }
      g.instanceCount = n;
    }
    for (const s of set) s.needsUpdate = true;
  } };
}

class RaysPass extends Pass {
  constructor(ctx, w, h) {
    super();
    this.ctx = ctx;
    const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.a = target(); this.b = target();
    const { uShore, uShoreAt } = ctx.mirror, all = this.all = { ...ctx.uniforms, uShore, uShoreAt, uLie: ctx.uniforms.uLie, tDepth: { value: null }, uNearFar: { value: new THREE.Vector2() }, uCamWorld: { value: ctx.camera.matrixWorld }, uTan: { value: new THREE.Vector2() },
      uBanks: { value: banks(ctx) }, uDrift: { value: new THREE.Vector3() }, 
      uStrength: { value: 0 }, uBeam: { value: 0 }, uGlow: { value: 0 }, uBright: { value: 0 }, uShade: { value: 0.85 }, uTop: { value: 300 }, uDeep: { value: 0 }, uHaze: { value: 0 }, uSteps: { value: 6 }, uSize: { value: new THREE.Vector2() } };
    const make = (fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...extra }), quad = (...o) => new FullScreenQuad(make(...o));
    this.march = quad(MARCH, { ...THREE.UniformsLib.fog, ...all, ...ctx.sun.shadow.uniforms, fogColor: { value: ctx.scene.fog.color } });
    this.blur = quad(BLUR, { ...all, tFog: { value: this.a.texture } });
    this.apply = quad(APPLY, { ...all, tDiffuse: { value: null }, tFog: { value: this.b.texture } });
    this.lamps = make(LAMP, { ...all, uView: { value: ctx.camera.matrixWorldInverse }, uProj: { value: ctx.camera.projectionMatrix } }, { name: 'fog lights', vertexShader: LAMP_VERT, side: THREE.DoubleSide, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }); // alpha holds what the fog lets through
    this.setSize(w, h);
  }
  setSize(w, h) { this.full = [w, h]; const k = this.ctx.rays.coarse; this.all.uSize.value.set(Math.max(1, Math.ceil(w / k)), Math.max(1, Math.ceil(h / k))); for (const t of [this.a, this.b]) t.setSize(this.all.uSize.value.x, this.all.uSize.value.y); }
  render(renderer, write, read) {
    const { camera, sceneTarget, sun, rays } = this.ctx, P = camera.projectionMatrix.elements, u = this.all;
    u.tDepth.value = sceneTarget.depthTexture; u.uNearFar.value.set(camera.near, camera.far);
    u.uTan.value.set(1 / P[0], 1 / P[5]); u.uDeep.value = sun.shadow.matrix.elements[14];
    renderer.setRenderTarget(this.a); this.march.render(renderer);
    if (this.glow === undefined) { // the lamps are placed after this file is installed
      const l = lights(this.ctx), mesh = new THREE.Mesh(l.geometry, this.lamps); mesh.frustumCulled = false; this.glow = l; this.stage = new THREE.Scene().add(mesh); this.stage.matrixWorldAutoUpdate = false; this.eye = new THREE.Camera();
    }
    if (this.glow && rays.lights && (u.uBright.value > 0 || rays.warm)) { this.glow.pick(); renderer.autoClear = false; renderer.render(this.stage, this.eye); } // bloom.js puts autoClear back
    renderer.setRenderTarget(this.b); this.blur.render(renderer);
    this.apply.material.uniforms.tDiffuse.value = read.texture;
    renderer.setRenderTarget(write); this.apply.render(renderer);
  }
}

export function install(ctx) {
  if (ctx.sun?.shadow.uniforms) underWater(ctx, SUN_AT, BLUR);
  if (!ctx.quality || !ctx.sun?.shadow.uniforms) return;
  const U = ctx.uniforms, B = U.uFogBody, { smoothstep } = THREE.MathUtils, rays = ctx.rays = { enabled: new URLSearchParams(location.search).get('rays') !== 'off', on: false, lights: true, coarse: 2, size(k) { if (k !== this.coarse) { this.coarse = k; pass?.setSize(...pass.full); } } }; // size: a pixel of fog for 2 x 2 or 4 x 4 of the picture
  let pass = null; const blown = new THREE.Vector3();
  B.drawn = () => !!pass?.enabled && ctx.renderer.getRenderTarget() === ctx.sceneTarget; // asked by aerial.js for every picture: the mirror gets no pass and keeps its even fog
  ctx.postPasses.push({ order: 20, name: 'rays', make: (c, w, h) => { pass = new RaysPass(c, w, h); pass.enabled = false; rays.shade = pass.all.uShade; return pass; } });
  ctx.onUpdate(dt => {
    if (!pass) return; if (ctx.buried) { pass.enabled = rays.on = false; return; }
    const u = pass.all, b = B.value, night = smoothstep(U.uNight.value, 0.3, 0.9);
    const y = U.uSunDir.value.y, low = (1 - smoothstep(y, 0.2, 0.62)) * smoothstep(y, -0.01, 0.05), mist = Math.min(1, 0.6 * U.uCloud.value + U.uRain.value + U.uSnowfall.value);
    const air = (low * 0.75 + 0.5 * smoothstep(mist, 0.12, 0.7)) * ctx.sun.shadow.intensity * (1 - 0.5 * U.uNight.value), body = b.x + b.y + b.z + b.w;
    u.uStrength.value = air > 0.02 ? 0.0011 * air : 0; u.uBeam.value = 0.35 * ctx.sun.shadow.intensity * smoothstep(y, -0.01, 0.05);
    u.uTop.value = u.uStrength.value ? 600 : b.w > 0 ? 360 : b.x > 0 ? 170 : 24; u.uTop.value += U.uLie.value.x + 250 * Math.hypot(U.uLie.value.y, U.uLie.value.z);
    u.uSteps.value = body > 0 ? 6 : 3 /* clear air is even: half the steps show the same */; u.uHaze.value = 0.0006 + 2 * b.w; u.uBright.value = night; u.uGlow.value = 0.15 * night; // drops throw lamp light about more than they dim the view
    const W = U.uWind.value; blown.x += W.x * dt * 0.7; blown.z += W.y * dt * 0.7; blown.y += dt * 0.25; ctx.rel(blown, u.uDrift.value);
    rays.on = rays.enabled && air > 0.02;
    pass.enabled = !ctx.under?.on && rays.enabled && (air > 0.02 || body > 1e-5 || night > 0);
  });
}
