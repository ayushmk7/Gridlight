// Screen-space reflections for what the flat street mirror cannot serve: wet roofs and glass walls.
// How the pass knows what is shiny: the scene target's alpha. Opaque things write 1, and anything blended on top pushes it back to 1,
// so facade walls write 1 - gloss there (a two-line addition to their shaders below). Walls and roofs are axis-aligned boxes,
// so their exact normals come from the depth buffer by snapping. Half resolution, then a depth-aware blur added onto the picture.
// Off: ?ssr=off, or __ctx.ssr.off = true at runtime.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { RIPPLE_GLSL, FILL } from './ground.js';
import { CLOUD_GLSL } from './reflection.js';

// Pools on flat roofs: the same idea as the street's, lower near the drains. p: world x, z.
const ROOF_GLSL = `
vec2 roofPool(vec2 p, float edge) { // x: water, y: damp round it. edge: metres from the parapet
  vec2 c = floor(p / 17.0), drain = (c + 0.25 + 0.5 * hash22(c + 3.0)) * 17.0;
  float low = 0.75 * noise2(p * 0.085 + 11.0) + 0.25 * noise2(p * 0.31 + 5.0) + 0.20 * exp(-max(edge - 0.8, 0.0) * 0.6) + 0.30 * exp(-length(p - drain) * 0.35);
  float th = 1.13 - 0.46 * ${FILL} - 0.03 * uRain;
  low += 0.035 * (noise2(p * 1.9) - 0.5);
  return vec2(smoothstep(th, th + 0.022, low), smoothstep(th - 0.16, th + 0.03, low)) * smoothstep(0.05, 0.25, ${FILL}) * (1.0 - smoothstep(0.0, 0.5, uSnow));
}`;

const VERT = 'void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }';
const DEPTH = `
uniform sampler2D tDepth; uniform vec2 uNearFar;
float invZ(float d) { return mix(1.0 / uNearFar.x, 1.0 / uNearFar.y, d); }        // 1 / view distance: linear across any flat surface
float invAt(ivec2 p) { return invZ(texelFetch(tDepth, clamp(p, ivec2(0), textureSize(tDepth, 0) - 1), 0).r); }
`;
const MARCH = noise => `
precision highp float; precision highp sampler2D;
uniform sampler2D tScene; uniform vec2 uTan; uniform mat4 uCamWorld, uView; uniform float uFrame; uniform vec2 uFrom; // the floating origin
${UNIFORMS_GLSL}${noise}${SKY_GLSL}${CLOUD_GLSL}${RIPPLE_GLSL}${DEPTH}
out vec4 o;                                                                        // rgb: light to add (may be negative), a: 1 / distance
const int STEPS = 22;
vec3 posAt(ivec2 p, float iz) { return vec3(((vec2(p) + 0.5) / vec2(textureSize(tDepth, 0)) * 2.0 - 1.0) * uTan, -1.0) / iz; }
vec3 slope(ivec2 p, ivec2 s, vec3 P, float z) {                                    // from the side that carries the surface on
  float a = invAt(p - s), b = invAt(p + s), a2 = invAt(p - 2 * s), b2 = invAt(p + 2 * s);
  return abs(2.0 * a - a2 - z) < abs(2.0 * b - b2 - z) ? P - posAt(p - s, a) : posAt(p + s, b) - P;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2; vec2 res = vec2(textureSize(tDepth, 0));
  float iz = invAt(p), gloss = 1.0 - texelFetch(tScene, p, 0).a;
  o = vec4(0.0, 0.0, 0.0, iz);                                                       // a below 0: a pool, for BLUR
  if (gloss < 0.03 || iz < 0.0012) return;                                         // dull, or beyond 800 m
  vec3 P = posAt(p, iz), E = normalize(P), N = mat3(uCamWorld) * normalize(cross(slope(p, ivec2(1, 0), P, iz), slope(p, ivec2(0, 1), P, iz)));
  vec3 A = abs(N); float top = max(A.x, max(A.y, A.z));
  
  if (top > 0.995) N = step(top, A) * sign(N); vec3 eye = uCamWorld[3].xyz, W = (uCamWorld * vec4(P, 1.0)).xyz, V = mat3(uCamWorld) * E;
  if (dot(N, V) > 0.0) N = -N; vec2 at = W.xz; W.xz += uFrom;
  bool roof = N.y > 0.5; if (N.y < -0.5) return;
  if (roof) o.a = -iz;
  if (roof) { // rain rings and wind on the pools
    float f = detailFade(1.0 / (iz * res.y) * 2.0 * uTan.y / max(-V.y, 0.15), 6.0), foam = 0.0;
    vec2 s = noiseSlope2(W.xz * 6.0 - uBlow * 0.2).yz * 0.006 * min(length(uWind), 14.0) * smoothstep(2.6, 10.0, length(uWind)); // still in a light wind, as on the street
    if (uRain > 0.01) s += ripples(W.xz, uTime) * 0.35;
    s += hitRings(at, uTime, foam) * 0.4;
    N = normalize(vec3(-s.x * f, 1.0, -s.y * f));
  } else {
    vec2 q = vec2(dot(floor(W.xz / 1.5), vec2(1.5, 85.5)), W.y); q = floor(q / vec2(1.5, 3.9));      // no two panes hang quite true
    vec2 t = (hash22(q + 5.0) - 0.5) * 0.012; N = normalize(N + vec3(-N.z * t.x, t.y, N.x * t.x));
  }
  vec3 R = reflect(V, N); if (roof) R.y = abs(R.y);
  float cosv = clamp(-dot(V, N), 0.0, 1.0), f0 = roof ? 0.03 : 0.22, F = (f0 + (1.0 - f0) * pow(1.0 - cosv, 5.0)) * gloss;
  // What the surface shows already: the open sky, or on glass the invented skyline of curtainwall.js.
  vec3 sky = skyColor(R), was = roof ? sky : mix(uHorizonColor * 0.18 + uSkyColor * 0.1 + uSunColor * 0.03, sky, smoothstep(0.25, 0.7, R.y));
  if (roof) was *= gloss * mix(0.35, 1.0, smoothstep(0.1, 0.5, cosv));                // exactly what shine() below puts there
  vec4 cloud = cloudSheet(eye, R); vec3 miss = mix(roof ? sky : was, cloud.rgb + sky * (1.0 - cloud.a), cloud.a * (roof ? 1.0 : smoothstep(0.25, 0.7, R.y)));

  // March in screen space with 1/z, which is linear along the ray's picture.
  vec3 r = mat3(uView) * R, O = P + mat3(uView) * N * (0.02 + 0.004 / iz);
  float reach = min(roof ? 160.0 : 260.0, 40.0 + 3.0 / iz);
  if (r.z > 0.0) reach = min(reach, (-O.z - uNearFar.x) / r.z * 0.95);             // towards the camera: stop before the lens
  vec3 Q = O + r * reach;
  vec3 a = vec3((O.xy / (uTan * -O.z) * 0.5 + 0.5) * res, -1.0 / O.z), b = vec3((Q.xy / (uTan * -Q.z) * 0.5 + 0.5) * res, -1.0 / Q.z), d = b - a;
  vec2 lim = mix(-a.xy, res - a.xy, step(0.0, d.xy)) / (d.xy + step(abs(d.xy), vec2(1e-4)) * 1e-4); // cut the ray at the screen's edge
  d *= clamp(min(lim.x, lim.y), 0.0, 1.0);
  float len = max(abs(d.x), abs(d.y)), conf = 0.0; vec3 hit = vec3(0.0);
  if (len > 2.0) {
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588 * uFrame, vec2(0.06711056, 0.00583715)))), last = 0.0;
    for (int i = 0; i < STEPS; i++) {
      float t = (float(i) + 0.35 + 0.65 * j) / float(STEPS); t *= t * 0.6 + 0.4;   // short steps first
      vec3 s = a + d * t; float z = 1.0 / s.z, there = 1.0 / invAt(ivec2(s.xy)), thick = 0.6 + abs(z - 1.0 / (a.z + d.z * last)) * 1.3;
      if (z > there + 0.02 * there && z < there + thick + 0.03 * there) {
        float lo = last, hi = t;
        for (int k = 0; k < 5; k++) { float m = 0.5 * (lo + hi); vec3 u = a + d * m; if (1.0 / u.z > 1.01 / invAt(ivec2(u.xy))) hi = m; else lo = m; }
        s = a + d * hi; vec2 uv = s.xy / res, e = smoothstep(vec2(0.0), vec2(0.08), uv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - uv);
        float hz = invAt(ivec2(s.xy));
        if (hz > 0.0002 && abs(1.0 / s.z - 1.0 / hz) < thick) {
          hit = min(texelFetch(tScene, ivec2(s.xy), 0).rgb, 4.0);
          conf = smoothstep(1.0, 0.4, abs(1.0 / s.z - 1.0 / hz) / thick) * e.x * e.y * smoothstep(1.0, 0.7, hi) * (1.0 - smoothstep(0.35, 0.9, r.z));
        }
        break;
      }
      last = t;
    }
  }
  o.rgb = (mix(miss, hit, conf) - was) * F * smoothstep(0.0012, 0.0025, iz);
}`;
const APPLY = `
precision highp float; precision highp sampler2D;
uniform sampler2D tSSR, tScene; ${DEPTH}
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); float gloss = 1.0 - texelFetch(tScene, p, 0).a;
  if (gloss < 0.03) discard;
  float iz = invAt(p), sum = 0.0; ivec2 c = p / 2, hi = textureSize(tSSR, 0) - 1; vec3 l = vec3(0.0);
  for (int y = -2; y <= 3; y++) for (int x = -1; x <= 2; x++) {                    // taller than wide, like any reflection in something not quite flat
    vec4 s = texelFetch(tSSR, clamp(c + ivec2(x, y), ivec2(0), hi), 0); s.a = abs(s.a);
    float w = exp(-abs(s.a - iz) / iz * 40.0) * (x == 0 || x == 1 ? 1.0 : 0.6) / (1.0 + 6.0 * max(abs(s.r), max(abs(s.g), abs(s.b)))); // lone bright hits count less
     l += s.rgb * w; sum += w;
  }
  // A guess at the sky was taken off: never let it eat the picture. All channels shrink together, or a red wall in a blue pool turns purple.
  l /= max(sum, 1e-3); vec3 room = 0.9 * max(texelFetch(tScene, p, 0).rgb, vec3(0.0)) / max(-l, vec3(1e-4));
  o = vec4(l * min(1.0, min(room.r, min(room.g, room.b))), 0.0);
}`;

// Rain breaks a pool's picture into specks, each a single lucky ray. Averaged over a wide area, along the plane the pool lies in: 1 / distance is linear on it.
const BLUR = `
precision highp float; precision highp sampler2D;
uniform sampler2D tSSR; uniform vec2 uStep; out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tSSR, 0) - 1; o = texelFetch(tSSR, p, 0);
  if (o.a >= 0.0) return;
  ivec2 d = ivec2(uStep); float a = texelFetch(tSSR, clamp(p - d, ivec2(0), hi), 0).a, b = texelFetch(tSSR, clamp(p + d, ivec2(0), hi), 0).a, l = o.a - a, r = b - o.a, g = abs(l) < abs(r) ? l : r, sum = 0.0; vec3 c = vec3(0.0);
  for (int i = -5; i <= 5; i++) {
    vec4 s = texelFetch(tSSR, clamp(p + i * d, ivec2(0), hi), 0); if (s.a >= 0.0) continue;
    float w = exp(-abs(s.a - o.a - g * float(i)) / -o.a * 60.0 - float(i * i) * 0.08) / (1.0 + 3.0 * max(abs(s.r), max(abs(s.g), abs(s.b))));
    c += s.rgb * w; sum += w;
  }
  o.rgb = c / max(sum, 1e-3);
}`;

class SSRPass extends Pass {
  constructor(ctx, w, h) {
    super();
    this.ctx = ctx; this.needsSwap = false; this.off = false;
    this.half = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.spare = this.half.clone();
    const own = this.u = { tDepth: { value: null }, tScene: { value: null }, tSSR: { value: this.half.texture }, uNearFar: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() },
      uCamWorld: { value: ctx.camera.matrixWorld }, uView: { value: ctx.camera.matrixWorldInverse }, uFrame: { value: 0 }, uFrom: { value: new THREE.Vector2() }, uStep: { value: new THREE.Vector2() } };
    const drift = ctx.cloudDrift ?? (this.still = { value: new THREE.Vector2() });
    const quad = (fragmentShader, extra = {}) => new FullScreenQuad(new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { ...ctx.uniforms, ...ctx.mirror, uCloudDrift: drift, ...own }, ...extra }));
    this.march = quad(MARCH(ctx.noiseGLSL), { blending: THREE.NoBlending });
    this.blur = quad(BLUR, { blending: THREE.NoBlending });
    this.apply = quad(APPLY, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.setSize(w, h);
  }
  setSize(w, h) { for (const t of [this.half, this.spare]) t.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }
  render(renderer, write, read) {
    const { camera, sceneTarget } = this.ctx, u = this.u, e = camera.projectionMatrix.elements;
    u.tDepth.value = sceneTarget.depthTexture; u.tScene.value = sceneTarget.texture;
    const O = this.ctx.origin; u.uFrom.value.set(O.x, O.z); this.still?.value.set(-O.x, -O.z);
    u.uNearFar.value.set(camera.near, camera.far); u.uTan.value.set(1 / e[0], 1 / e[5]);
    if (this.ctx.taa?.enabled) u.uFrame.value = (u.uFrame.value + 1) % 64; // only something that averages frames may see the noise move
    renderer.autoClear = false;
    renderer.setRenderTarget(this.half); this.march.render(renderer);
    if (this.ctx.uniforms.uRain.value > 0.02) { // up and down first, twice as far as sideways
      u.uStep.value.set(0, 2); renderer.setRenderTarget(this.spare); this.blur.render(renderer);
      u.uStep.value.set(1, 0); u.tSSR.value = this.spare.texture; renderer.setRenderTarget(this.half); this.blur.render(renderer);
      u.tSSR.value = this.half.texture;
    }
    renderer.setRenderTarget(read); this.apply.render(renderer);
  }
}

// Adds the gloss output to a facade material. Works on the finished shader, whatever facade.js puts in it.
// The roofs of glass towers get their pools from roofPool.
function shine(material) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (s, r) => {
    before.call(material, s, r);
    const at = '#include <lights_physical_fragment>', end = '#include <dithering_fragment>';
    if (!s.fragmentShader.includes(at) || !s.fragmentShader.includes('vFWorld') || !s.fragmentShader.includes('roughVary')) return console.warn('ssr: facade shader changed, no reflections on it');
    s.fragmentShader = s.fragmentShader.replace('void main() {', `${ROOF_GLSL}\nvoid main() {\nfloat gGloss = 0.0;`)
      .replace(at, `gGloss = metalnessFactor > 0.6 ? 0.0 : 1.0 - smoothstep(0.13, vFN.y > 0.5 ? 0.6 : 0.28, roughnessFactor / mix(1.0, 0.45, uWet)); // as facade.js dulls it
        if (vFN.y > 0.5) { gGloss = 0.0;
          if (${FILL} > 0.05) { float rim = min(min(vFUv.x, vFSize.x - vFUv.x), min(vFUv.y, vFSize.y - vFUv.y)); vec2 pool = roofPool(vFWorld.xz + uOrigin, rim) * smoothstep(0.5, 0.9, rim); gGloss = pool.x;
            diffuseColor.rgb *= 1.0 - 0.45 * pool.y; roughnessFactor = mix(roughnessFactor, 0.12, gGloss);
            vec3 e = normalize(vFWorld - cameraPosition); normal = normalize(mix(normal, mat3(viewMatrix) * vec3(0.0, 1.0, 0.0), gGloss));
            totalEmissiveRadiance += skyColor(reflect(e, vec3(0.0, 1.0, 0.0))) * (0.03 + 0.97 * pow(1.0 - clamp(-e.y, 0.0, 1.0), 5.0)) * gGloss * gGloss * mix(0.35, 1.0, smoothstep(0.1, 0.5, -e.y)); } }
        ${at}`)
      .replace(end, `${end}\ngl_FragColor.a = 1.0 - gGloss;`);
  };
  material.customProgramCacheKey = () => key() + 'shine';
}

export function install(ctx) {
  if (!ctx.quality) return;
  const { near, close } = ctx.world.walls.materials; for (const m of [near[1], close[1]]) if (m) shine(m); // the offices: glass, and what goes with it
  const off = new URLSearchParams(location.search).get('ssr') === 'off';
  ctx.postPasses.push({ order: 5, name: 'ssr', make: (c, w, h) => ctx.ssr = new SSRPass(c, w, h) });
  let failed = false;
  ctx.onUpdate(() => {
    const pass = ctx.ssr; if (!pass || failed) return;
    if (pass.wanted && !pass.enabled) { failed = true; return; } // bloom.js switched it off after an error: leave it off
    pass.enabled = pass.wanted = !off && !pass.off;
  });
}
