// Raymarched clouds. Each frame: march one pixel in four of a half-size picture, blend with last frame's reprojected result, then draw
// that picture as a full-screen triangle inside the scene, right after the opaque city. The triangle sits at the far plane, so
// the scene's own depth test hides it behind buildings (with MSAA edges), and rain and lightning still draw over it.
// All geometry is below BASE: from under the layer clouds only cover sky, from above they cover everything.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UNIFORMS_GLSL } from './env.js';

const BASE = 620, THICK = 620, SCALE = 0.5, STEPS = 36, NOISE = 64;
const TILE = 1 / 0.000105; // metres after which the cloud field repeats, used by the shadow picture

// Tileable noise, baked once on the GPU. r: Perlin-Worley shape, g: fine Worley, b: broad Worley heads, a: plain Perlin.
const BAKE = `
varying vec2 vUv; uniform float uSlice;
vec3 h3(vec3 p, float n) { p = mod(p, n); p = fract(p * vec3(0.1031, 0.1030, 0.0973) + 0.013); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float perlin(vec3 p, float n) {
  p *= n; vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float r = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2), w = mix(1.0 - u, u, o);
    r += w.x * w.y * w.z * dot(h3(i + o, n) * 2.0 - 1.0, f - o);
  }
  return r;
}
float worley(vec3 p, float n) {
  p *= n; vec3 i = floor(p), f = fract(p); float d = 1.0;
  for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) {
    vec3 o = vec3(x, y, z), v = o + h3(i + o, n) - f; d = min(d, dot(v, v));
  }
  return 1.0 - sqrt(d);
}
void main() {
  vec3 p = vec3(vUv, uSlice);
  float pf = 0.5 + 0.75 * (perlin(p, 4.0) + 0.5 * perlin(p + 0.31, 8.0) + 0.25 * perlin(p + 0.67, 16.0));
  float w = 0.625 * worley(p, 4.0) + 0.25 * worley(p, 8.0) + 0.125 * worley(p, 16.0);
  float fine = 0.6 * worley(p + 0.5, 5.0) + 0.4 * worley(p + 0.2, 11.0);
  float heads = 0.7 * worley(p + 0.7, 4.0) + 0.3 * worley(p + 0.4, 9.0);
  gl_FragColor = vec4(clamp(pf * 0.55 + w * 0.6 - 0.05, 0.0, 1.0), fine, heads, 0.5 + 0.9 * (perlin(p + 0.13, 5.0) + 0.5 * perlin(p + 0.57, 10.0)));
}`;

// The flat map of where clouds stand, one repeat of the field. r: strength, g: the same without its small lumps.
const MAP = `
precision highp sampler3D; varying vec2 vUv; uniform sampler3D uNoise;
void main() {
  float field = textureLod(uNoise, vec3(vUv, 0.37), 0.0).r - 0.5; // districts of many clouds and of none
  float spot = textureLod(uNoise, vec3(vUv.yx * 3.0, 0.71), 0.0).r - 0.5, puff = textureLod(uNoise, vec3(vUv * 7.0, 0.13), 0.0).r - 0.5;
  gl_FragColor = vec4(field * 1.1 + spot + puff * 0.55, spot + field, 0.0, 1.0);
}`;

const QUAD = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }';

// density(): how much cloud there is at p. Shared by the picture and by the shadows it throws on the city.
// A flat map says where a cloud stands and how strong it is there; strength sets the height of its dome over a level base.
// Worley noise then pushes the dome out into heads, bent by a swirl so no lattice shows, and frays the foot.
const FIELD = `
uniform sampler3D uNoise; uniform sampler2D uMap; uniform vec2 uDrift, uFrom; // uFrom: the floating origin of the city
const float BASE = ${BASE}.0, THICK = ${THICK}.0, F = 0.000105; // every sideways scale is a multiple of F, so the field repeats after 1 / F
float gCover, gOver, gTone, gHead; // gOver: 1 under a closed deck. gTone: light and dark patches in it. gHead: 0 crease .. 1 crown
void weather() {
  gCover = mix(-0.33, 0.62, smoothstep(0.05, 0.75, uCloud)) - 0.5 * smoothstep(0.06, 0.0, uCloud);
  gOver = smoothstep(0.3, 0.75, uCloud);
}
float density(vec3 p, int detail) { // detail 0: dome only, 1: with broad heads, 2: all
  float h = (p.y - BASE) / THICK; gHead = 0.5;
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 q = vec3(p.x + uFrom.x - uDrift.x, p.y, p.z + uFrom.y - uDrift.y);
  vec2 lie = textureLod(uMap, q.xz * F, 0.0).rg;
  float cov = gCover + lie.r;
  if (cov < -0.12) return 0.0;
  float sag = gOver * clamp(0.16 - 0.5 * lie.g, 0.0, 0.3); // the deck hangs lower where it is thick
  if (h <= sag) return 0.0;
  gTone = 1.0 - gOver * clamp(lie.g * 1.65, -0.45, 0.45);
  float d = cov * 2.1 - h * h * 1.5 - h * 0.12;
  if (detail > 0) {
    float soft = mix(1.0, 0.55, gOver) * smoothstep(-0.02, 0.18, cov); // weak spots grow no towers of their own
    if (d < -0.46 * soft) return 0.0; // no head reaches this far
    if (detail > 1) q += (textureLod(uNoise, vec3(q.x * F * 12.0, q.y * 0.0009, q.z * F * 12.0), 0.0).agb - 0.5) * vec3(110.0, 40.0, 110.0);
    float up = smoothstep(0.02, 0.22, h);
    float big = textureLod(uNoise, q * vec3(F * 9.0, 0.0011, F * 9.0), 0.0).b;
    d += (big - 0.52) * mix(0.5, 1.5, up) * soft; gHead = big;
    if (detail > 1 && d > -0.35 && d < 1.2) { // deep inside there are no edges to shape
      float mid = textureLod(uNoise, q * F * 21.0 + 0.2, 0.0).g, small = textureLod(uNoise, q * F * 64.0, 0.0).g;
      float b = mid * 0.62 + small * 0.38 - 0.48;
      d += b * mix(-0.9, 1.05, up) * soft; gHead = 0.45 * big + 0.55 * (b + 0.48); // torn at the foot, rounded above
    }
  }
  return clamp(d * mix(3.5, 10.0, h), 0.0, 1.0) * smoothstep(sag, sag + 0.045, h) * smoothstep(1.0, 0.85, h);
}`;

// Could there be cloud here at all? One look at the map.
const MAYBE = `
bool maybe(vec3 p) { float h = (p.y - BASE) / THICK, cov = gCover + textureLod(uMap, (p.xz + uFrom - uDrift) * F, 0.0).r; return cov > -0.09 && cov * 2.1 + 0.46 * smoothstep(-0.02, 0.18, cov) > h * h * 1.5 + h * 0.12; }`;

const MARCH = `
precision highp sampler3D; uniform float uCity;
${UNIFORMS_GLSL}
uniform mat4 uCamWorld; uniform vec2 uTan, uPx, uTurn; uniform vec3 uFlashPos; uniform float uFrame;
${FIELD}${MAYBE}
float hg(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (k * sqrt(k)); }
void main() {
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); // premultiplied light, transmittance
  vec3 d = normalize(mat3(uCamWorld) * vec3((((gl_FragCoord.xy - 0.5) * 2.0 + uTurn + 0.5) * uPx * 2.0 - 1.0) * uTan, -1.0)), eye = uCamWorld[3].xyz; // uTurn: which of the four pixels
  if (abs(d.y) < 0.004) d.y = d.y < 0.0 ? -0.004 : 0.004;
  float a = (BASE - eye.y) / d.y, b = (BASE + THICK - eye.y) / d.y, t0 = max(min(a, b), 0.0), t1 = max(a, b);
  weather();
  t1 = min(t1, t0 + 9000.0);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFrame * 0.61803399);

  vec3 L = normalize(vec3(uSunDir.x, max(uSunDir.y, 0.1), uSunDir.z));
  float c = dot(d, normalize(uSunDir)), low = 1.0 - smoothstep(0.1, 0.45, abs(uSunDir.y));
  float phase = 0.72 + 0.10 * hg(c, 0.6) + 0.1 * hg(c, -0.25), rim = min(0.12 * hg(c, 0.88), 5.0); // rim: silver lining, thin edges in front of the sun
  float gloom = 1.0 - 0.22 * smoothstep(0.5, 0.9, uCloud) - 0.30 * uRain;
  vec3 sun = uSunColor * 0.36;
  vec3 under = uSunColor * mix(vec3(1.0, 0.72, 0.62), vec3(0.6, 0.55, 0.95), uBlue) * 0.13 * low * (0.6 + 0.4 * c) + vec3(0.17, 0.11, 0.36) * 0.2 * uBlue * gloom;
  vec3 above = (uSkyColor * 0.55 + uHorizonColor * 0.5) * gloom, below = (uHorizonColor * 0.62 + uSkyColor * 0.12) * gloom;

  vec3 light = vec3(0.0); float od = 0.0; int inside = 0; float T = 1.0, far = 0.0, sum = 0.0;
  // Long strides through clear air, looking only at the domes; on touching one step back and go on in short ones.
  float t = t0, big = clamp((t1 - t0) / 24.0, 36.0, 200.0), stepM = big; bool near = false; int empty = 0;
  t += jitter * big;
  if (t1 > 0.0 && t0 < 12000.0) for (int i = 0; i < ${STEPS}; i++) {
    if (t > t1) break;
    vec3 p = eye + d * t;
    if (!near) {
      if (maybe(p)) { near = true; empty = 0; t -= big * 0.55; } else t += big;
      continue;
    }
    stepM = clamp(t * 0.012, 19.0, 48.0) * (1.0 + 0.6 * gOver);
    float n = density(p, 2), tone = gTone, head = gHead;
    t += stepM;
    if (n <= 0.004) { if (++empty > 4) near = false; continue; }
    empty = 0;
    // Light walks in from the sun: self-shadow, with a second, slower falloff for light that has bounced about inside.
    if ((inside++ & 1) == 0) od = density(p + L * 24.0, 1) * 45.0 + density(p + L * 90.0, 0) * 110.0 + density(p + L * 300.0, 0) * 260.0;
    float direct = exp(-od * 0.026), lit = max(direct, 0.30 * exp(-od * 0.0055));
    float powder = 1.0 - 0.6 * exp(-n * 3.5 - od * 0.02) * (0.65 - 0.35 * c); // creases stay darker than heads, less so against the light
    float h = clamp((p.y - BASE) / (THICK * 0.7), 0.0, 1.0);
    vec3 e = sun * (lit * phase * powder + direct * rim * (1.0 - 0.7 * n)) + mix(below, above, h) * 0.85 * mix(1.0, 0.72, n * (1.0 - h)) + under * (1.0 - h);
    e *= tone * mix(0.70, 1.16, smoothstep(0.30, 0.68, head)); // little sky light reaches the creases between heads
    vec2 city = (p.xz + uFrom) / uCity;
    e += vec3(1.0, 0.56, 0.30) * 0.055 * uNight * (1.0 - h) * exp(-dot(city, city));
    vec3 fp = (p - uFlashPos) / vec3(900.0, 500.0, 900.0);
    e += vec3(0.72, 0.80, 1.0) * uFlash * (0.08 + 1.2 * exp(-dot(fp, fp))) * (0.35 + 0.65 * n);
    float gone = T * (1.0 - exp(-n * 0.045 * stepM));
    light += e * gone; T -= gone; far += t * gone; sum += gone;
    if (T < 0.05) break;
  }
  float keep = 1.0; T = max(T - 0.05, 0.0) / 0.95;
  if (sum > 0.0) {
  far /= sum * mix(5200.0, 3400.0, gOver);
  keep = exp(-pow(far, 1.6)); // the sky dome behind is the haze colour, so thinning out is fading into haze
  }
  light *= keep; T = 1.0 - (T < 0.02 ? 1.0 : 1.0 - T) * keep;
  if (T > 0.05 && d.y > 0.03 && gOver < 0.95) { // cirrus: thin combed ice, far above everything
    vec2 u = (eye.xz + uFrom + d.xz * (4200.0 / d.y) - uDrift * 0.6) * 0.00004; u = mat2(0.86, 0.5, -0.5, 0.86) * u;
    vec4 bend = textureLod(uNoise, vec3(u * 0.6, 0.5), 0.0); u += (bend.ra - 0.5) * 0.07;
    float comb = textureLod(uNoise, vec3(u.x * 1.6, u.y * 9.0, 0.2), 0.0).r * 0.6 + textureLod(uNoise, vec3(u.x * 4.0, u.y * 17.0, 0.6), 0.0).r * 0.4;
    float ice = smoothstep(0.50, 0.95, comb + (textureLod(uNoise, vec3(u.yx * 1.3, 0.85), 0.0).r - 0.5) * 1.1) * 0.34 * smoothstep(0.03, 0.22, d.y) * smoothstep(0.0, 0.08, uCloud);
    light += T * ice * (uSunColor * (0.24 + 0.05 * hg(c, 0.7)) + uSkyColor * 0.30 + uHorizonColor * 0.30); T *= 1.0 - ice;
  }
  gl_FragColor = vec4(light, T);
}`;

// How much sun gets through the layer, by where the light ray crosses it. shadows.js reads this tile for every lit surface.
const SHADE = `
precision highp sampler3D; varying vec2 vUv; ${UNIFORMS_GLSL}
${FIELD}
void main() {
  weather(); float od = 0.0; vec2 slant = vec2(uSunDir.x, uSunDir.z) / max(uSunDir.y, 0.25);
  for (int i = 0; i < 7; i++) { float y = (float(i) + 0.5) * 60.0; od += density(vec3(vUv.x * ${TILE.toFixed(3)} + uDrift.x, BASE + y, vUv.y * ${TILE.toFixed(3)} + uDrift.y) + vec3(slant.x, 0.0, slant.y) * y, i < 4 ? 1 : 0) * 60.0; }
  gl_FragColor = vec4(exp(-od * 0.016));
}`;

const RESOLVE = `
varying vec2 vUv; uniform sampler2D uNow, uOld; uniform vec2 uTan, uShift, uTurn; uniform mat4 uCamWorld, uOldView; uniform float uBlend;
void main() {
  vec2 cell = 1.0 / vec2(textureSize(uNow, 0)), at = gl_FragCoord.xy - 0.5, uv = ((at - uTurn) * 0.5 + 0.5) * cell;
  vec4 now = texture2D(uNow, uv), m = now, v = now * now;
  for (int i = 0; i < 4; i++) { vec4 s = texture2D(uNow, uv + vec2(i & 1, i >> 1) * 2.0 * cell - cell); m += s; v += s * s; }
  m /= 5.0; v = sqrt(max(v / 5.0 - m * m, 0.0)) * 1.8 + 0.006;
  bool own = mod(at, 2.0) == uTurn; // marched this very frame
  vec3 d = normalize(mat3(uCamWorld) * vec3((vUv * 2.0 - 1.0) * uTan, -1.0)), eye = uCamWorld[3].xyz;
  float dy = abs(d.y) < 0.02 ? 0.02 : d.y, t = (${(BASE + THICK * 0.25).toFixed(1)} - eye.y) / dy;
  vec3 p = eye + d * (t > 0.0 ? clamp(t, 300.0, 9000.0) : 600.0); p.xz -= uShift;
  vec4 c = uOldView * vec4(p, 1.0);
  vec2 q = c.xy / (max(-c.z, 0.01) * uTan) * 0.5 + 0.5;
  float k = c.z > -1.0 || q != clamp(q, 0.0, 1.0) ? 1.0 : max(uBlend, own ? 0.22 : 0.025);
  gl_FragColor = mix(clamp(texture2D(uOld, q), m - v, m + v), now, k);
}`;

// Three vertices at the origin placed by index: nothing to draw if some pass swaps in another material.
const VERT = `varying vec3 vDir; varying vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  vDir = vec3(p.x / projectionMatrix[0][0], p.y / projectionMatrix[1][1], -1.0) * mat3(viewMatrix);
  gl_Position = vec4(p, 1.0, 1.0);
}`;
const TAIL = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
const DRAW = `varying vec3 vDir; varying vec2 vUv; uniform sampler2D uClouds; uniform vec2 uPx; uniform float uAbove;
void main() {
  if (uAbove < 0.5 && vDir.y <= 0.0) discard;
  // Smooth (B-spline) enlargement in four taps.
  vec2 s = vUv / uPx - 0.5, i = floor(s), f = s - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (i - 0.5 + w1 / g0) * uPx, b = (i + 1.5 + w3 / g1) * uPx;
  vec4 c = (texture2D(uClouds, a) * g0.x + texture2D(uClouds, vec2(b.x, a.y)) * g1.x) * g0.y
         + (texture2D(uClouds, vec2(a.x, b.y)) * g0.x + texture2D(uClouds, b) * g1.x) * g1.y;
  c.rgb *= 1.0 + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.012; // against 8-bit banding
  gl_FragColor = vec4(c.rgb, 1.0 - c.a);${TAIL}
}`;
const flat = noise => `varying vec3 vDir; ${UNIFORMS_GLSL} ${noise} uniform vec2 uDrift, uFrom;
void main() { // quality 0: one flat sheet of noise, two samples
  vec3 d = normalize(vDir);
  if (d.y < 0.02) discard;
  float t = (${BASE}.0 - min(cameraPosition.y, ${BASE - 50}.0)) / d.y, cover = mix(0.33, 1.0, smoothstep(0.0, 0.8, uCloud)) * smoothstep(0.0, 0.06, uCloud);
  vec2 p = (cameraPosition.xz + uFrom + d.xz * t - uDrift) * 0.0016;
  float n = fbm2(p), a = smoothstep(1.0 - cover, 1.25 - cover, n + 0.05), s = fbm2(p + uSunDir.xz * 0.22);
  float gloom = 1.0 - 0.22 * smoothstep(0.5, 0.9, uCloud) - 0.38 * uRain;
  vec3 c = (uHorizonColor * 0.75 + uSkyColor * 0.3) * gloom + uSunColor * 0.2 * clamp(0.6 + (n - s) * 2.5, 0.1, 1.3)
    + vec3(1.0, 0.56, 0.30) * 0.04 * uNight + vec3(0.30, 0.13, 0.36) * 0.15 * uBlue + vec3(0.72, 0.80, 1.0) * uFlash * 0.4;
  a *= exp(-t * t / 2.7e7);
  gl_FragColor = vec4(c * a, a);${TAIL}
}`;

export function install(ctx) {
  const { renderer, camera, uniforms: U } = ctx, high = ctx.quality > 0;
  const O = ctx.origin, from = { value: new THREE.Vector2() }, past = new THREE.Vector2(), drift = { value: new THREE.Vector2() }, px = { value: new THREE.Vector2(1, 1) }, tan = { value: new THREE.Vector2(1, 1) };
  const shown = { value: null }, above = { value: 0 }, camWorld = { value: camera.matrixWorld };

  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: high ? { uClouds: shown, uPx: px, uAbove: above } : { ...U, uDrift: drift, uFrom: from },
    vertexShader: VERT, fragmentShader: high ? DRAW : flat(ctx.noiseGLSL),
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.name = 'clouds';
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  mesh.layers.set(1); // the mirror has its own view, this picture does not fit it
  ctx.scene.add(mesh);
  const blow = dt => { from.value.set(O.x, O.z); drift.value.x += U.uWind.value.x * 2.5 * dt; drift.value.y += U.uWind.value.y * 2.5 * dt; }; // faster aloft
  if (!high) { ctx.onUpdate(dt => { blow(dt); mesh.visible = U.uCloud.value > 0.001; }); return; }

  const pass = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: QUAD, fragmentShader, uniforms, depthTest: false, depthWrite: false }));
  const noise = new THREE.WebGL3DRenderTarget(NOISE, NOISE, NOISE, { format: THREE.RGBAFormat, depthBuffer: false });
  const tex = noise.texture;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  const slice = { value: 0 }, bake = pass(BAKE, { uSlice: slice });
  for (let i = 0; i < NOISE; i++) { slice.value = (i + 0.5) / NOISE; renderer.setRenderTarget(noise, i); bake.render(renderer); }
  const map = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping }), lay = pass(MAP, { uNoise: { value: tex } });
  renderer.setRenderTarget(map); lay.render(renderer);
  renderer.setRenderTarget(null);
  bake.material.dispose(); lay.material.dispose();

  const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const now = target(); let old = target(), next = target();
  const turn = { value: new THREE.Vector2() }, frame = { value: 0 }, flashPos = { value: new THREE.Vector3(0, BASE + 180, 0) };
  const oldTex = { value: null }, oldView = { value: new THREE.Matrix4() }, shift = { value: new THREE.Vector2() }, blend = { value: 1 };
  const march = pass(MARCH, { ...U, uNoise: { value: tex }, uMap: { value: map.texture }, uCamWorld: camWorld, uTan: tan, uPx: px, uTurn: turn, uDrift: drift, uFrom: from, uCity: { value: 14000 }, uFlashPos: flashPos, uFrame: frame });
  const resolve = pass(RESOLVE, { uNow: { value: now.texture }, uOld: oldTex, uTan: tan, uShift: shift, uTurn: turn, uCamWorld: camWorld, uOldView: oldView, uBlend: blend });

  // Is any sky on screen? Ask the GPU how much of the triangle survived the depth test, and stop marching when none did.
  const gl = renderer.getContext(), query = gl.createQuery();
  let asking = false, open = false, seen = true, fresh = true, idle = 0;
  mesh.onBeforeRender = (r, s, cam, g, material) => {
    if (material !== mesh.material || asking || open) return;
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, query); open = true;
  };
  mesh.onAfterRender = () => { if (open) { gl.endQuery(gl.ANY_SAMPLES_PASSED); open = false; asking = true; } };

  // Cloud shadows: redrawn only when cover or sun have moved; the drift just slides the picture along.
  const C = ctx.sun?.shadow.clouds, shade = C && pass(SHADE, { ...U, uNoise: { value: tex }, uMap: { value: map.texture }, uDrift: { value: new THREE.Vector2() }, uFrom: { value: new THREE.Vector2() } }), last = [9, 9, 9, 9];
  ctx.clouds = { shadows: true, on: true }; // on: the switch
  const cast = () => {
    const k = THREE.MathUtils, u = U.uSunDir.value;
    C.info.x = drift.value.x - O.x; C.info.y = drift.value.y - O.z; C.info.w = 1 / TILE;
    C.info.z = ctx.clouds.shadows && mesh.visible ? 0.72 * k.smoothstep(ctx.lightDir.y, 0.06, 0.22) * (1 - U.uNight.value) : 0; // a sun near the horizon lights the clouds from below instead
    if (!C.info.z || Math.hypot(last[0] - U.uCloud.value * 4, last[1] - u.x, last[2] - u.y, last[3] - u.z) < 0.02) return;
    last[0] = U.uCloud.value * 4; last[1] = u.x; last[2] = u.y; last[3] = u.z;
    renderer.setRenderTarget(C.target); shade.render(renderer); renderer.setRenderTarget(null);
  };

  const size = new THREE.Vector2();
  let lastFlash = 0;
  ctx.onUpdate(dt => {
    const dx = drift.value.x, dy = drift.value.y;
    blow(dt);
    shift.value.x += drift.value.x - dx; shift.value.y += drift.value.y - dy;
    shift.value.sub(from.value).add(past); past.copy(from.value); // the last picture counts from the old origin
    if (asking && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) { seen = !!gl.getQueryParameter(query, gl.QUERY_RESULT); asking = false; }
    mesh.visible = U.uCloud.value > 0.001 && ctx.clouds.on;
    if (C) cast();
    if (!mesh.visible) { fresh = true; return; }
    if (!seen && ++idle % 8) { fresh = true; return; } // still refreshed now and then, so sky that reappears is never far out of date

    renderer.getDrawingBufferSize(size); size.multiplyScalar(Math.min(SCALE, (ctx.knobs?.clouds ?? 800) / size.x)).ceil(); // soft things: no finer on dense screens
    if (size.x !== old.width || size.y !== old.height) { for (const t of [old, next]) t.setSize(size.x, size.y); now.setSize(Math.ceil(size.x / 2), Math.ceil(size.y / 2)); px.value.set(1 / size.x, 1 / size.y); fresh = true; }
    tan.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
    const over = camera.position.y > BASE;
    above.value = over ? 1 : 0;
    mesh.material.depthTest = !over;
    mesh.renderOrder = over ? 1000 : -9;

    const flash = U.uFlash.value;
    if (ctx.strikeAt) flashPos.value.set(ctx.strikeAt.x - O.x, BASE + 180, ctx.strikeAt.z - O.z); // glow where the bolt leaves; it only moves in the dark
    blend.value = fresh ? 1 : Math.abs(flash - lastFlash) > 0.01 ? 0.6 : 0;
    lastFlash = flash;
    frame.value = (frame.value + 1) % 1024; turn.value.set(frame.value & 1, (frame.value ^ frame.value >> 1) & 1); // all four pixels in four frames

    renderer.setRenderTarget(now); march.render(renderer);
    oldTex.value = old.texture;
    renderer.setRenderTarget(next); resolve.render(renderer);
    renderer.setRenderTarget(null);
    [old, next] = [next, old];
    shown.value = old.texture;
    oldView.value.copy(camera.matrixWorld).invert();
    shift.value.set(0, 0);
    fresh = false;
  });
}
