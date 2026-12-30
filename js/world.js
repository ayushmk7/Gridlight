// The real five boroughs, plan/world.md 3, 4 and 10: which tiles are in memory, at what detail, and what the rest of the game may ask of them.
// Rings by distance to the tile: near (under 600 m: full walls, trim, class map, contents), mid (to 3 km: walls and ground; four tiles in one mesh, a block, unless one of the four is near), far (to 14 km: skyline meshes of 4,096 m) and base ground everywhere.
// uCover holds, for each 512 m tile, how far its fine mesh has replaced the coarse one: the coarse shaders fade by it, so a missing tile always shows its coarse self.
//   ctx.world.on('loaded' | 'cleared', fn(tile))  a tile's walls and ground came (near or mid, once) or went; only i, j, x0, z0, height are there
//   ctx.world.on('added' | 'dropped', fn(tile))  a tile gets or loses its near contents: the hook for props, trees, traffic. 'solids' (key, boxes or null) from addSolids and dropSolids; 'origin' (x, z)
//   tile = { i, j, x0, z0, near, buildings, roads, walks, areas, trees, decks, lines (worldfile.js), walls, shops (tilemesh.js), kind (size * size), size, solids: null }
//   ctx.world.ask(kind, message) -> promise: one more job for js/worker.js
import * as THREE from 'three';
import { TILE, SKY, SKY_PER, graphFns, hypot, sturdy } from './worldfile.js';
import { BOX, project } from './geo.js';
import { SMOOTH } from './streets.js';
import { tileWalls } from './massing.js';
import { arena, ZERO } from './arena.js';
import { horizon } from './horizon.js';
import { STYLE, GLASS } from './tilemesh.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';

const NEAR = 600, MID = 3000, FAR = 14000, OUT = 1.1, LEAD = 6, SLOTS = 6, RETRY = [500, 2000, 8000], AGAIN = 30000, FADE = 12; // metres; seconds looked ahead; requests at once; ms; frames
const PAIR = 2 * TILE, WIDE = 2 * SKY, LOW = 7000, ROWS = LOW + 1000, FEW = 4000; // a mesh of the far city; its low houses are left out beyond LOW
const I0 = 24, J0 = 46, NI = 96, NJ = 128, SHEET = 5200, SHIFT = 1536, STEP = 1024; // uCover starts at tile -24, -46
const key = (i, j) => i * 65536 + j, clamp = (v, a, b) => v < a ? a : v > b ? b : v, away = (x0, z0, S, x, z) => hypot(Math.max(x0 - x, 0, x - x0 - S), Math.max(z0 - z, 0, z - z0 - S));

// It opens over the harbour, looking at FACE (lat, lon, y, field of view): the first picture anyone sees. Its tiles up to SHOW metres load before all others. assets/harbour.jpg is that view, shown while it loads: take it again when either changes, see FIXES.md, "The first view".
const SHOW = 1300, FACE = [40.7085, -74.012, 100, 45], TOUR = [[40.699, -74.0205, 30], [40.699, -74.012, 150], [40.7035, -73.999, 110], [40.7065, -73.985, 110], [40.7135, -73.971, 90], [40.735, -73.967, 80], [40.748, -73.963, 120], [40.757, -73.954, 150],
  [40.775, -73.94, 110], [40.79, -73.947, 170], [40.79, -73.964, 220], [40.774, -73.969, 260], [40.762, -73.977, 420], [40.752, -73.985, 480], [40.752, -73.999, 260], [40.758, -74.012, 90], [40.735, -74.017, 80], [40.708, -74.022, 120]];

// ---------------------------------------------------------------- shaders
const COMMON = noise => `${UNIFORMS_GLSL}${noise}${SKY_GLSL}
  uniform vec2 uOrigin; uniform sampler2D uCover;
  float grain() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(floor(uTime * 60.0), 64.0), vec2(0.06711056, 0.00583715)))); }
  vec3 river(vec2 p, vec3 toEye, float dist) {
    float t = uTime, px = dist * 0.0012; vec2 s = noiseSlope2(p * 0.09 + vec2(t * 0.16, t * 0.05)).yz * 0.05 * detailFade(px, 0.09);
    s += noiseSlope2(mat2(0.8, 0.6, -0.6, 0.8) * p * 0.33 - vec2(t * 0.22, 0.0)).yz * 0.045 * detailFade(px, 0.33) + noiseSlope2(mat2(0.6, -0.8, 0.8, 0.6) * p * 1.3 + vec2(0.0, t * 0.5)).yz * 0.04 * detailFade(px, 1.3);
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y)), r = reflect(-toEye, n); r.y = abs(r.y) + 0.02 + 0.10 * smoothstep(100.0, 2500.0, dist); r = normalize(r);
    float f = 0.02 + 0.98 * pow(1.0 - clamp(dot(toEye, n), 0.0, 1.0), 5.0); f = mix(f, min(f, 0.55), smoothstep(200.0, 3000.0, dist)); // far off, the fronts of the waves are seen
    vec3 deep = (uSkyColor * 0.09 + uHorizonColor * 0.05) * vec3(0.55, 0.95, 0.85) * (0.85 + 0.3 * noise2(p * 0.01));
    return mix(deep, skyColor(r), f) + uSunColor * pow(max(dot(r, uSunDir), 0.0), 240.0) * 0.5 * f * (1.0 - uCloud);
  }
  vec3 snowOn(vec3 c, vec2 p, float keep) { return mix(c * (1.0 - 0.35 * uWet), vec3(0.82, 0.85, 0.9), smoothstep(0.0, 0.35, uSnow * 1.4 * keep - 0.4 * noise2(p * 0.35)) * step(0.001, uSnow)); }
  vec3 lawn(vec2 p) { return mix(vec3(0.050, 0.082, 0.022), vec3(0.095, 0.105, 0.040), noise2(p * 0.05) * 0.6 + 0.4 * noise2(p * 0.4)) * mix(vec3(1.0), vec3(1.7, 1.25, 1.1), 0.5 * uSeason.z + 0.7 * uSeason.w); }
`;
const lambert = (name, params, uniforms, vert, frag) => {
  const m = new THREE.MeshLambertMaterial(params); m.name = name; m.customProgramCacheKey = () => name;
  m.onBeforeCompile = s => { Object.assign(s.uniforms, uniforms); for (const [a, b] of vert) s.vertexShader = s.vertexShader.replace(a, `${a}\n${b}`); for (const [a, b] of frag) s.fragmentShader = s.fragmentShader.replace(a, `${a}\n${b}`); }; return m;
};

function groundMaterial(U, glsl) { // one for each tile, all with one program
  const uClass = { value: null }, uFit = { value: new THREE.Vector2() }, m = lambert('tile ground', { side: THREE.DoubleSide }, { ...U, uClass, uFit }, [
    ['#include <common>', 'uniform vec2 uFit; attribute float aWhat; attribute vec2 aSlope; varying vec2 vAt; varying vec3 vAbs; varying float vWhat;'],
    ['#include <beginnormal_vertex>', 'objectNormal = vec3(aSlope.x, sqrt(max(1.0 - dot(aSlope, aSlope), 0.0)), aSlope.y);'],
    ['#include <begin_vertex>', `vAt = position.xz * uFit.x + uFit.y; vAbs = (modelMatrix * vec4(position, 1.0)).xyz; vWhat = aWhat;`],
  ], [['#include <common>', `${glsl} uniform sampler2D uClass; varying vec2 vAt; varying vec3 vAbs; varying float vWhat;
${SMOOTH}`],
    ['#include <color_fragment>', `{
      vec2 p = vAbs.xz + uOrigin; vec3 toEye = cameraPosition - vAbs; float dist = length(toEye), px = max(fwidth(p.x), fwidth(p.y)); toEye /= dist;
      vec4 q = mix(smoothClass(vAt), texture2D(uClass, vAt), smoothstep(0.4, 0.8, px)), w = max(fwidth(q), vec4(0.04)), k = clamp((q - 0.5) / w + 0.5, 0.0, 1.0); if (vWhat > 0.5 && vWhat < 1.5) k = vec4(1.0, 0.0, 0.0, 1.0); if (vWhat > 1.5) k = vec4(0.0, step(2.5, vWhat), 0.0, 1.0);
      float wet = min(k.r, k.b), road = k.r - wet, way = min(k.g, k.b), walk = k.g - way, green = max(k.b - wet - way, 0.0), yard = max(1.0 - max(k.r, max(k.g, k.b)), 0.0);
      float fine = noise2(p * 23.0) * detailFade(px, 23.0) + 0.5 * (1.0 - detailFade(px, 23.0)), big = noise2(p * 0.07), mid = noise2(p * 0.6);
      vec2 slab = abs(fract(p / 1.5) - 0.5) * 1.5; float joint = lineCover(0.75 - max(slab.x, slab.y), 0.012, px);
      vec3 c = road * vec3(0.098, 0.098, 0.100) * (0.72 + 0.30 * big + 0.16 * mid + 0.25 * fine) + walk * vec3(0.335, 0.325, 0.305) * (0.78 + 0.16 * big + 0.12 * mid + 0.12 * fine) * (1.0 - 0.45 * joint)
        + way * vec3(0.27, 0.245, 0.21) * (0.8 + 0.2 * mid + 0.2 * fine) + green * lawn(p) * (0.8 + 0.4 * fine) + yard * vec3(0.17, 0.165, 0.15) * (0.6 + 0.5 * big + 0.3 * mid + 0.2 * fine);
      float kerb = clamp(1.0 - abs(q.r - 0.5) / max(0.16, w.r), 0.0, 1.0) * step(0.2, q.g) * (1.0 - smoothstep(0.1, 0.6, px)); c = mix(c, vec3(0.34, 0.335, 0.32), 0.8 * kerb);
      if (vWhat > 1.5 && vWhat < 2.5) c = vec3(0.24, 0.235, 0.22) * (0.75 + 0.3 * noise2(vec2(p.x + p.y, vAbs.y * 1.6) * 0.8)); // quay
      diffuseColor.rgb = snowOn(c, p, 1.0 - 0.5 * road) * (1.0 - wet);
      if (wet > 0.0 && vWhat < 0.5) totalEmissiveRadiance += wet * river(p, toEye, dist);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * 0.5 * uNight * (road + walk) * mix(0.5, 1.0, big); // stands in for street lamps
    }`]]);
  Object.assign(m.userData, { uClass, uFit }); return m;
}

// The far city. aTag: child tile | style * 64 | seed * 1024.
const average = STYLE.map((s, i) => { const c = [0, 1, 2].map(k => s.tints.reduce((a, t) => a + (t[k] / 255) ** 2.2, 0) / s.tints.length); return GLASS(i) ? c.map(v => v * 0.4) : c; });
const skyMaterial = (U, glsl) => lambert('skyline', { flatShading: true }, U, [
  ['#include <common>', 'attribute float aTag; uniform sampler2D uCover; varying vec3 vAbs; flat varying vec3 vTag; varying float vSeen;'],
  ['#include <begin_vertex>', `int tag = int(aTag + 0.5); ivec2 child = ivec2(tag & 7, (tag >> 3) & 7) + ivec2(round(aTile)) + ivec2(${I0 - 4 - ZERO}, ${J0 - 4 - ZERO});
    vSeen = texelFetch(uCover, clamp(child, ivec2(0), ivec2(${NI - 1}, ${NJ - 1})), 0).r; vTag = vec3(float((tag >> 6) & 15), float(tag >> 10) / 32.0, 0.0); vAbs = (modelMatrix * vec4(position, 1.0)).xyz; if (vSeen > 0.998) transformed = vec3(0.0);`],
], [['#include <common>', `${glsl} varying vec3 vAbs; flat varying vec3 vTag; varying float vSeen; const vec3 MEAN[16] = vec3[16](${Array.from({ length: 16 }, (_, i) => `vec3(${(average[i] ?? [0.21, 0.17, 0.14]).map(v => v.toFixed(3))})`)});`],
  ['#include <normal_fragment_maps>', `{ if (vSeen > 0.0 && grain() < vSeen) discard;
    vec3 n = inverseTransformDirection(normal, viewMatrix), toEye = cameraPosition - vAbs; float dist = length(toEye); toEye /= dist; vec2 p = vAbs.xz + uOrigin; float seed = vTag.y; bool low = vTag.x > 14.5, glass = vTag.x > 8.5 && vTag.x < 10.5;
    float up = smoothstep(0.4, 0.8, n.y), along = dot(p, vec2(-n.z, n.x)), px = max(fwidth(along), fwidth(vAbs.y)); vec2 g = vec2(along / 3.0, vAbs.y / 3.4), cell = floor(g), f = fract(g); float seen = detailFade(px, 0.3);
    float pane = mix(0.32, step(0.25, f.x) * step(f.x, 0.75) * step(0.25, f.y) * step(f.y, 0.8), seen); if (glass) pane = 0.8;
    vec2 bay = vec2(along / 12.0, vAbs.y / 13.6); float coarse = low ? 0.0 : detailFade(px, 0.08) * (1.0 - seen), some4 = hash21(floor(bay) + floor(seed * 90.0)); // where single windows are too small: piers or bands of four, some darker. Means stay
    pane += coarse * (glass ? 0.5 : 1.0) * (0.17 * cos(6.2832 * (fract(seed * 5.0) > 0.5 ? bay.x : bay.y)) + 0.2 * (some4 - 0.5));
    vec3 wall = MEAN[int(vTag.x + 0.5)] * (0.75 + 0.5 * seed); if (low) wall = mix(wall, fract(seed * 13.0) < 0.45 ? vec3(0.36, 0.33, 0.28) : fract(seed * 13.0) < 0.7 ? vec3(0.22, 0.09, 0.06) : vec3(0.20, 0.23, 0.26), 0.7); // brick, clapboard, render
    vec3 c = mix(mix(wall, vec3(0.035, 0.04, 0.045), pane), vec3(0.16, 0.155, 0.15) * (0.6 + 0.8 * fract(seed * 7.0)), up);
    if (low) c *= mix(1.0, 0.75 + 0.5 * hash21(floor(p / 9.0)), detailFade(px, 0.06));
    diffuseColor.rgb = mix(c, snowOn(c, p, 1.0), up);
    totalEmissiveRadiance += (1.0 - up) * pane * skyColor(reflect(-toEye, n)) * (glass ? 0.42 : 0.10);
    if (uNight > 0.0) { vec2 on = litCells(vec2(along, vAbs.y), vec2(3.0, 3.4), px, (glass ? 0.10 : 0.14) + 0.22 * fract(seed * 11.0), seed); // sparse and bright, a few of them cold
      totalEmissiveRadiance += (1.0 - up) * pane * on.x * uNight * mix(vec3(1.0, 0.70, 0.40), vec3(0.72, 0.86, 1.0), step(glass ? 0.45 : 0.8, on.y)) * (0.6 + 0.8 * fract(on.y * 7.0)) * (low ? 0.4 : glass ? 0.5 : 0.95); } }`]]);

const baseMaterial = (U, glsl) => lambert('base ground', { side: THREE.DoubleSide }, U, [
  ['#include <common>', 'attribute vec2 aPatch; uniform sampler2D uHeight; varying vec2 vFlat; varying vec3 vAbs; float tall(ivec2 c) { return texelFetch(uHeight, clamp(c, ivec2(0), textureSize(uHeight, 0) - 1), 0).r; }'],
  ['#include <beginnormal_vertex>', 'ivec2 at_ = ivec2(aPatch) + ivec2(position.xz); objectNormal = normalize(vec3(tall(at_ - ivec2(1, 0)) - tall(at_ + ivec2(1, 0)), 128.0, tall(at_ - ivec2(0, 1)) - tall(at_ + ivec2(0, 1))));'],
  ['#include <begin_vertex>', `vFlat = vec2(at_); transformed = vec3(vFlat.x * 64.0 + ${BOX.x0}.0, tall(at_), vFlat.y * 64.0 + ${BOX.z0}.0); vAbs = (modelMatrix * vec4(transformed, 1.0)).xyz;`],
], [['#include <common>', `${glsl} uniform sampler2D uLook; varying vec2 vFlat; varying vec3 vAbs;`],
  ['#include <color_fragment>', `{ float seen = texelFetch(uCover, clamp(ivec2(floor(vFlat / 8.0)) + ivec2(${I0 + BOX.x0 / TILE}, ${J0 + BOX.z0 / TILE}), ivec2(0), ivec2(${NI - 1}, ${NJ - 1})), 0).r; if (seen > 0.0 && grain() < seen) discard;
    vec2 p = vAbs.xz + uOrigin; vec3 toEye = cameraPosition - vAbs; float dist = length(toEye); toEye /= dist; vec4 l = texture2D(uLook, vFlat / vec2(textureSize(uLook, 0)));
    float wet = smoothstep(0.45, 0.6, l.b), built = smoothstep(0.03, 0.35, l.g), big = noise2(p * 0.02), mid = noise2(p * 0.11);
    vec3 town = mix(vec3(0.13, 0.13, 0.12), vec3(0.17, 0.16, 0.145), mid) * (0.8 + 0.4 * big), c = mix(mix(mix(lawn(p) * 1.2, town, 0.45), town, built), lawn(p) * (0.7 + 0.5 * mid), smoothstep(0.2, 0.7, l.r) * (1.0 - 0.6 * built));
    diffuseColor.rgb = snowOn(c, p, 0.9) * (1.0 - wet); if (wet > 0.0) totalEmissiveRadiance += wet * river(p, toEye, dist);
    totalEmissiveRadiance += (1.0 - wet) * built * uNight * vec3(1.0, 0.70, 0.45) * (0.012 + 0.25 * litCells(p, vec2(9.0), max(fwidth(p.x), fwidth(p.y)), 0.10, 3.0).x); } // windows and lamps too far to be drawn`]]);


// ---------------------------------------------------------------- the world
// Called by main.js before any material exists. The far haze of aerial.js moves out to the new horizon.
export function prepare(ctx) {
  const C = THREE.ShaderChunk, was = 'smoothstep(3500.0, 6000.0, dist)'; if (C.fog_pars_fragment.includes(was)) C.fog_pars_fragment = C.fog_pars_fragment.replace(was, `smoothstep(${(FAR * 0.8).toFixed(1)}, ${(FAR * 1.1).toFixed(1)}, dist)`); else console.warn('world: the haze of aerial.js changed, far tiles end where it ends');
  // three.js asks for the pixel store settings at every partial texture update and texture copy, and each answer waits for all drawing before it (40 to 70 ms). Kept on this side they cost nothing.
  const gl = ctx.renderer.getContext(), kept = new Map(), { getParameter, pixelStorei } = gl, ASKED = new Set([gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES]);
  gl.pixelStorei = (k, v) => { pixelStorei.call(gl, k, v); if (ASKED.has(k)) kept.set(k, v); }; gl.getParameter = k => { if (!ASKED.has(k)) return getParameter.call(gl, k); if (!kept.has(k)) kept.set(k, getParameter.call(gl, k)); return kept.get(k); };
  gl.canvas.addEventListener('webglcontextrestored', () => kept.clear());
  ctx.camera.far = 16000; ctx.origin = { x: 0, z: 0 }; ctx.rel = (v, out) => out.set(v.x - ctx.origin.x, v.y, v.z - ctx.origin.z);
}

export function install(ctx) {
  const { scene, camera } = ctx, P = camera.position, O = ctx.origin, fns = { loaded: [], cleared: [], added: [], dropped: [], solids: [], origin: [] }, emit = (k, ...a) => { for (const f of fns[k]) try { f(...a); } catch (e) { console.error(`world ${k}:`, e); } };
  const jobs = new Map(); let n = 0; const worker = sturdy(new URL('./worker.js', import.meta.url), ({ data: { id, ok, err } }) => { const j = jobs.get(id); jobs.delete(id); err === undefined ? j.ok(ok) : j.no(new Error(err)); },
    () => { for (const j of jobs.values()) j.no(new Error('the worker could not be loaded')); jobs.clear(); }); // every question is answered by worker.js, or refused here: whoever asked comes again
  // The worker takes its messages in order. The city itself goes straight in, everything else one at a time, so a tile never waits for more than one of those.
  const FIRST = new Set(['open', 'base', 'graph', 'sky', 'rows', 'tile', 'block', 'solids']), later = []; let rest = false;
  const post = (kind, m) => new Promise((ok, no) => { jobs.set(++n, { ok, no }); worker.postMessage({ ...m, id: n, kind }); });
  const next = () => { if (rest || !later.length) return; rest = true; const [ok, ...job] = later.shift(), p = post(...job), on = () => { rest = false; next(); }; ok(p); p.then(on, on); };
  const ask = (kind, m) => FIRST.has(kind) ? post(kind, m) : new Promise(ok => { later.push([ok, kind, m]); next(); });

  // ---- floating origin: the scene moves, everything in it keeps true coordinates. Runs before the walls write their uniforms.
  // ponytail: only with ?origin=1, nobody has needed it: positions in shaders are still true to 2 mm at 30 km.
  scene.add(camera); const shifting = new URLSearchParams(location.search).has('origin'), uTrue = { value: new THREE.Vector2() };
  ctx.onUpdate(() => {
    if (!shifting || Math.max(Math.abs(P.x - O.x), Math.abs(P.z - O.z)) < SHIFT) return;
    O.x = Math.round(P.x / STEP) * STEP; O.z = Math.round(P.z / STEP) * STEP; scene.position.set(-O.x, 0, -O.z); uTrue.value.set(O.x, O.z); scene.updateMatrixWorld(true); emit('origin', O.x, O.z);
  });

  const city = ctx.city = new THREE.Group(); city.name = 'city'; scene.add(city);
  const walls = tileWalls(ctx), cover = new Uint8Array(NI * NJ), uCover = { value: new THREE.DataTexture(cover, NI, NJ, THREE.RedFormat) }, slot = (i, j) => (j + J0) * NI + i + I0; uCover.value.needsUpdate = true;
  const U = { ...ctx.uniforms, uOrigin: walls.materials.uOrigin, uTrue, uCover, uHeight: { value: null }, uLook: { value: null } }, glsl = COMMON(ctx.noiseGLSL), pool = [], skyMat = skyMaterial(U, glsl);
  const still = (o, name, layer = 0) => { o.name = name; o.matrixAutoUpdate = false; o.updateMatrix(); o.layers.set(layer); city.add(o); return o; };
  const sea = still(new THREE.Mesh(new THREE.CircleGeometry(SHEET, 48).rotateX(-Math.PI / 2), ctx.waterMaterial), 'river', 1); sea.frustumCulled = false; sea.renderOrder = 5; // ground.js; after the hero, who shows through

  // ---- base ground: one draw of 2,048 m patches, heights from a texture
  let base = null, files = null, ground = null, ready = false; const PATCH = SKY / 64, patches = new THREE.InstancedBufferAttribute(new Float32Array(600), 2), ball = new THREE.Sphere(new THREE.Vector3(), 1560), view = new THREE.Frustum(), crate = new THREE.Box3(), M4 = new THREE.Matrix4();
  function lay(b) {
    base = b; const T = U.uHeight.value = new THREE.DataTexture(b.corner, b.nx + 1, b.nz + 1, THREE.RedFormat, THREE.FloatType); T.needsUpdate = true;
    const L = U.uLook.value = new THREE.DataTexture(b.look, b.nx, b.nz); L.magFilter = THREE.LinearFilter; L.minFilter = THREE.LinearMipmapLinearFilter; L.generateMipmaps = true; L.needsUpdate = true;
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(PATCH, PATCH, PATCH, PATCH).rotateX(-Math.PI / 2).translate(PATCH / 2, 0, PATCH / 2); g.setIndex(q.index); g.setAttribute('position', q.attributes.position); g.setAttribute('aPatch', patches); g.instanceCount = 0;
    ground = still(new THREE.Mesh(g, baseMaterial(U, glsl)), 'base ground', 1); ground.frustumCulled = false;
  }
  const inCover = (i, j) => i >= -I0 && j >= -J0 && i < NI - I0 && j < NJ - J0, hidden = (si, sj, n = 4) => { for (let k = 0; k < n * n; k++) { const i = si * n + k % n, j = sj * n + (k / n | 0); if (!inCover(i, j) || cover[slot(i, j)] < 255) return false; } return true; };
  const houses = horizon(), way = new THREE.Vector3(), lid = new THREE.Vector3(); // which boxes the houses near by hide from a camera
  ctx.unseen = (box, cam) => { const e = cam.matrixWorld.elements; return cam.isPerspectiveCamera && houses.hides(box, e[12] + O.x, e[13], e[14] + O.z, Math.atan2(-e[10], -e[8]), cam); };
  const drawBase = () => { // patches in view that are not wholly under fine tiles
    if (!ground) return; view.setFromProjectionMatrix(M4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); let k = 0; const a = patches.array, si = Math.floor(P.x / SKY), sj = Math.floor(P.z / SKY), R = 8;
    for (let j = sj - R; j <= sj + R; j++) for (let i = si - R; i <= si + R; i++) { ball.center.set((i + 0.5) * SKY - O.x, 60, (j + 0.5) * SKY - O.z); if (view.intersectsSphere(ball) && !hidden(i, j) && !ctx.unseen(crate.set(way.set(i * SKY, -10, j * SKY), lid.set((i + 1) * SKY, 130, (j + 1) * SKY)), camera)) { a[k * 2] = (i * SKY - base.x0) / 64; a[k * 2 + 1] = (j * SKY - base.z0) / 64; k++; } }
    for (const [map, S] of [[tiles, TILE], [blocks, PAIR]]) for (const t of map.values()) { // boxes: a ball round a flat tile lets through a fifth too many
      const X = t.x0 - O.x, Z = t.z0 - O.z; if (t.ground && !forced.includes(t.ground)) { crate.min.set(X, t.low - 15, Z); crate.max.set(X + S, t.high + 40, Z + S); t.ground.visible = view.intersectsBox(crate); }
    }
    city.visible = !ctx.buried || forced.length > 0; // under ground nothing of this is drawn, but for the frame in which a new tile goes to the graphics card
    ground.geometry.instanceCount = k; patches.clearUpdateRanges(); patches.addUpdateRange(0, k * 2); patches.needsUpdate = true;
  };

  // ---- tiles on this side: { near, loaded, busy, tries, again (when it may be asked for once more), fade, goal, and the meshes }. A tile shows its own meshes (own) or is part of a block. Arrays are let go once the graphics card has them.
  const tiles = new Map(), blocks = new Map(), skies = new Map(), done = [], forced = [], fading = new Set(), pins = [], stats = { failed: 0, uploads: 0 }; let busy = 0, full = false;
  const letGo = function () { this.array = new this.array.constructor(0); }, free = g => { for (const a of [...Object.values(g.attributes), g.index]) (a?.data ?? a)?.onUpload(letGo); }, force = o => { if (o) { o.visible = true; o.frustumCulled = false; forced.push(o); } }; // force: drawn in this frame wherever it is, so that it is on the card before it is needed
  const geometry = (data, stride, index, list, mid, y, r) => { const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(data, stride); for (const [name, size, at, unit] of list) g.setAttribute(name, new THREE.InterleavedBufferAttribute(ib, size, at, unit)); g.setIndex(new THREE.BufferAttribute(index, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(mid, y, mid), r); free(g); return g; };
  const clear = t => { if (t.wall) walls.drop(t.wall); if (t.ground) { t.ground.removeFromParent(); t.ground.geometry.dispose(); if (t.paving) ctx.streets.drop(t.paving); else { t.tex.dispose(); pool.push(t.ground.material); } } t.wall = t.ground = t.tex = t.paving = null; };
  const block = t => blocks.get(key(t.i >> 1, t.j >> 1)), kids = b => [0, 1, 2, 3].map(q => tiles.get(key(b.i * 2 + q % 2, b.j * 2 + (q >> 1)))).filter(Boolean);
  function dress(t, d, n) { // new meshes of a tile (n = 1) or a block (n = 2) in, old ones out, in one frame
    const old = { wall: t.wall, ground: t.ground, tex: t.tex, paving: t.paving }; t.wall = walls.add(t.i * n, t.j * n, d.walls); t.ground = t.tex = t.paving = null;
    if (d.street?.index.length) { t.ground = ctx.streets.mesh(t, d.street, d.pixels); t.paving = t.street; force(still(t.ground, 'streets', 1)); } else if (d.ground?.index.length) {
      const T = t.tex = new THREE.DataTexture(d.pixels, d.size, d.size), m = pool.pop() ?? groundMaterial(U, glsl); T.magFilter = THREE.LinearFilter; T.minFilter = THREE.LinearMipmapLinearFilter; T.generateMipmaps = true; T.anisotropy = 4; T.onUpdate = () => { T.image.data = null; }; T.needsUpdate = true; m.userData.uClass.value = T; m.userData.uFit.value.set(1 / (TILE * 32 * n), n > 1 ? 0.5 : 0);
      const mid = n > 1 ? TILE : 0, o = t.ground = new THREE.Mesh(geometry(d.ground.data, 6, d.ground.index, [['position', 3, 0], ['aWhat', 1, 3], ['aSlope', 2, 4, true]], n > 1 ? 0 : TILE * 16, 0, 800 * 32), m); o.scale.setScalar(1 / 32); o.position.set(t.x0 + mid, 0, t.z0 + mid); o.receiveShadow = true; force(still(o, 'tile ground', 1)); // drawBase culls it by its box
    }
    clear(old); t.tries = 0; stats.uploads++;
  }
  function here(t, { height, bed, cover: only }) { const first = !t.loaded; Object.assign(t, { height, bed, river: only === 2, low: Math.min(...height), high: Math.max(...height), loaded: true, tries: 0, goal: 1 }); fading.add(t); if (first) emit('loaded', t); }
  function put(t, d) {
    dress(t, d, 1); t.own = true; here(t, d); const b = block(t); if (b?.loaded && kids(b).every(k => k.own || k.none)) { clear(b); b.loaded = false; } // all four stand alone now
    if (d.kind && !t.near) { t.contents = { near: true, kind: d.kind, size: d.size, buildings: d.buildings, roads: d.roads, walks: d.walks, areas: d.areas, trees: d.trees, decks: d.decks, lines: d.lines, walls: d.walls.walls, shops: d.walls.shops, solids: d.solids ?? null, pit: d.pit ?? null }; Object.assign(t, t.contents); houses.add(key(t.i, t.j), t.buildings, t.x0, t.z0); emit('added', t); }
  }
  function putBlock(b, d) {
    if (kids(b).some(t => t.near)) return; dress(b, d, 2); b.loaded = true; b.low = 1e9; b.high = -1e9;
    for (let q = 0; q < 4; q++) { const i = b.i * 2 + q % 2, j = b.j * 2 + (q >> 1); if (!d.parts[q]) { const t = tiles.get(key(i, j)); if (t) t.none = true; continue; } const t = make(tiles, TILE, i, j); if (t.own) { clear(t); t.own = false; } here(t, d.parts[q]); b.low = Math.min(b.low, t.low); b.high = Math.max(b.high, t.high); }
  }
  function strip(t) { // near contents go, the walls stay
    if (!t.near) return; houses.drop(key(t.i, t.j)); emit('dropped', t); for (const k in t.contents) t[k] = null; t.contents = null; if (t.wall) walls.strip(t.wall);
  }
  function putSky(s, d) {
    s.piece = cells(s, d); if (d.low) s.rows = cells(s, d.low, true); far.version++; s.loaded = true; s.tries = 0; stats.uploads++;
  }
  function cells(s, d, low) { // low: the rows of low houses, a piece of their own that is there only near by
    if (!d.index.length) return null; const M = v => v / SKY_PER, W = low ? 9 : 17, p = far.add(d.data, d.index, s.i * 8 + 4, s.j * 8 + 4, [-2048, -50, -2048, 2048, 600, 2048]), X = (s.i + 0.5) * WIDE, Z = (s.j + 0.5) * WIDE; p.parts = [];
    for (let k = 0; k < d.parts.length; k += W) { const [c, x0, y0, z0, x1, y1, z1, at, ...ends] = d.parts.subarray(k, k + W), i = s.i * 4 + c % 4, j = s.j * 4 + (c >> 2); p.parts.push({ i, j, low, at: p.at + at, ends, box: new THREE.Box3(new THREE.Vector3(M(x0) + X, M(y0), M(z0) + Z), new THREE.Vector3(M(x1) + X, M(y1), M(z1) + Z)) }); } return p;
  }
  { // at the start there are only near tiles: one unseen sample each, so that main.js compiles these two before the picture opens and not on the way
    const m = groundMaterial(U, glsl), one = (list, mat, name, layer) => { const n = list.reduce((a, l) => a + l[1], 0), g = geometry(new Int16Array(n * 3), n, new Uint16Array([0, 1, 2]), list, 0, 0, 1), o = still(new THREE.Mesh(g, mat), name, layer); o.visible = false; return o; };
    const T = m.userData.uClass.value = new THREE.DataTexture(new Uint8Array(4), 1, 1); T.needsUpdate = true; one([['position', 3, 0], ['aWhat', 1, 3], ['aSlope', 2, 4, true]], m, 'tile ground', 1).receiveShadow = true;
  }
  // The far city: one draw in each pass. Left out are cells under fine tiles or behind houses, low rows far away, and in the mirror (a small picture, blurred by ripples) houses under 40 m beyond 2.5 km and under 100 m beyond 5 km. Beyond FEW outlines are true to a pixel; houses up to 20 m go where they are under 2 pixels high, and all in full haze. worker.js says what the ends of a cell are.
  const far = arena(ctx, Int16Array, 4, [['position', 3, 0], ['aTag', 1, 3]], 2.8e6, 1.05e7); far.version = 0; // the most at one place: 2.62 and 9.8 million
  { const o = far.mesh(skyMat, 'skyline', 1 / SKY_PER, [0, 0, 0], (p, shadow, out, cam) => { if (!p.box || hidden(p.i, p.j, 2)) return false; const d = hypot(Math.max(p.box.min.x - P.x, P.x - p.box.max.x, 0), Math.max(p.box.min.z - P.z, P.z - p.box.max.z, 0)); if (d > FAR * OUT) return false; const mirror = cam !== camera, e = p.ends; /* a20, a40, a100, across, s100, s40, s20, shared, all */
    if (p.low) { out.start = 0; out.count = mirror || d >= LOW ? 0 : e[0]; return; } const k = mirror && d > 5000 ? 2 : mirror && d > 2500 ? 1 : mirror || d < FEW ? 3 : d > ctx.renderer.domElement.height * 5 / Math.tan(camera.fov * Math.PI / 360) ? 0 : 4; out.start = k < 4 ? e[k] : 0; out.count = e[k === 3 ? 8 : k < 3 ? 6 - k : 7] - out.start; }); o.receiveShadow = false; o.renderOrder = 1; city.add(o); }
  const vel = new THREE.Vector3(), last = new THREE.Vector3().copy(P), F = new THREE.Vector3(), make = (map, S, i, j) => { const k = key(i, j); let t = map.get(k); if (!t) map.set(k, t = { i, j, x0: i * S, z0: j * S, near: false, loaded: false, busy: false, tries: 0, again: 0, fade: 0, goal: 0 }); return t; };
  const fail = (t, e) => { stats.failed++; const now = performance.now(); t.again = now + (RETRY[t.tries] ?? AGAIN) * (now - t.close < 1000 ? 0.2 : 1); /* a near tile has 6 s in all */ if (t.tries++ === RETRY.length) console.info(`world: tile ${t.i}, ${t.j} stays coarse for now (${e.message})`); };
  const send = (t, kind, m, then) => { t.busy = true; busy++; ask(kind, m).then(d => { busy--; done.push([t, d, then]); }, e => { busy--; t.busy = false; fail(t, e); }); };

  let ahead, opening = false; // ahead: is a cell of the far city in the picture, or nearly? opening: at the first picture
  const shown = t => { const x = t.x0 + TILE / 2 - P.x, z = t.z0 + TILE / 2 - P.z; return away(t.x0, t.z0, TILE, P.x, P.z) < SHOW && x * F.x + z * F.z > 0.5 * hypot(x, z); };
  function choose() { // which tiles are wanted now, and the most urgent of those that are missing
    if (!files) return; const now = performance.now(), px = P.x + vel.x * LEAD, pz = P.z + vel.z * LEAD, list = []; camera.getWorldDirection(F); const flat = hypot(F.x, F.z) || 1;
    const facing = (t, S) => { const x = t.x0 + S / 2 - P.x, z = t.z0 + S / 2 - P.z; return (x * F.x + z * F.z) / flat / (hypot(x, z) || 1); };
    ahead = t => { const d = away(t.x0, t.z0, WIDE, P.x, P.z); return d < 1500 || d < 9000 && facing(t, WIDE) > 0.5; };
    const hero = ctx.view?.mode === 'play' && ctx.player?.body?.p; // the camera may be elsewhere
    for (let k = pins.length; k--;) if (pins[k].until < now) pins.splice(k, 1);
    for (const [x, z, R] of [[P.x, P.z, full ? MID : opening ? SHOW : NEAR], [px, pz, full ? MID : NEAR], ...pins.map(p => [p.x, p.z, NEAR]), ...(hero ? [[hero.x, hero.z, NEAR]] : [])])
      for (let i = Math.floor((x - R) / TILE); i <= Math.floor((x + R) / TILE); i++) for (let j = Math.floor((z - R) / TILE); j <= Math.floor((z + R) / TILE); j++) { const d = away(i * TILE, j * TILE, TILE, x, z); if (d > R || !(files.w ? files.w.has(key(i, j)) : inCover(i, j))) continue; const t = make(tiles, TILE, i, j); t.seen = now; if (d < NEAR) t.close = now; const b = make(blocks, PAIR, i >> 1, j >> 1); b.seen = now; if (d < NEAR || t.near) b.split = now; }
    for (const [k, t] of tiles) { const d = away(t.x0, t.z0, TILE, P.x, P.z), b = make(blocks, PAIR, t.i >> 1, t.j >> 1), stay = b.seen === now;
      if (t.near && t.close !== now && d > NEAR * 1.4) strip(t);
      if (!stay && away(b.x0, b.z0, PAIR, P.x, P.z) > MID * OUT) { if (t.loaded) { t.goal = 0; fading.add(t); } else if (!t.busy) tiles.delete(k); continue; }
      if (!stay || t.none) continue; const urgent = d < NEAR ? d - 1e5 : full && t.close === now ? d - 5e4 /* where the hero will be */ : Math.min(d, away(t.x0, t.z0, TILE, px, pz)) - 300 * facing(t, TILE);
      if (b.split === now) { if (!t.busy && t.again <= now && (!t.own || t.close === now && !t.near)) list.push([urgent, t, 1]); }
      else if (!t.near && (!t.loaded || t.own)) { if (b.asked !== now) { b.asked = now; b.rush = 1e9; if (!b.busy && b.again <= now) list.push([0, b, 2]); } b.rush = Math.min(b.rush, urgent + (t.loaded ? 4000 : 0)); } } // four that stand alone become a block again when nothing else is to do
    for (const l of list) if (l[2] === 2) l[0] = l[1].rush; for (const [k, b] of blocks) if (b.seen !== now && !b.busy && !kids(b).length) { clear(b); blocks.delete(k); }
    const S = Math.ceil(FAR / WIDE), si = Math.floor(P.x / WIDE), sj = Math.floor(P.z / WIDE); for (let i = si - S; i <= si + S; i++) for (let j = sj - S; j <= sj + S; j++) if (files.sky.has(key(i, j)) && away(i * WIDE, j * WIDE, WIDE, P.x, P.z) < FAR) { const t = make(skies, WIDE, i, j); if (!t.loaded && !t.busy && t.again <= now) list.push([away(t.x0, t.z0, WIDE, P.x, P.z) * 0.35 - 300 * facing(t, WIDE) - (!full && ahead(t) ? 2e5 : 500), t, 0]); } // before all else: the first picture
    for (const [k, t] of skies) if (!t.busy && away(t.x0, t.z0, WIDE, P.x, P.z) > FAR * OUT) { if (t.piece) { far.drop(t.piece); far.version++; } if (t.rows?.parts) far.drop(t.rows); skies.delete(k); }
    for (const t of skies.values()) { const d = away(t.x0, t.z0, WIDE, P.x, P.z); if (!t.loaded) continue; if (d > ROWS * OUT && t.rows?.parts) { far.drop(t.rows); t.rows = undefined; }
      else if (d < ROWS && t.rows === undefined) { t.rows = 1; ask('rows', { i: t.i, j: t.j }).then(r => { if (skies.get(key(t.i, t.j)) === t) t.rows = cells(t, r, true); }, () => setTimeout(() => { t.rows = undefined; }, 2000)); } }
    list.sort((a, b) => a[0] - b[0]);
    const has = (i, j) => !files.w || files.w.has(key(i, j)); for (const [, t, n] of list) { if (busy + done.length >= SLOTS) break;
      if (n === 2) send(t, 'block', { i: t.i, j: t.j, have: [0, 1, 2, 3].map(q => has(t.i * 2 + q % 2, t.j * 2 + (q >> 1))) }, putBlock);
      else if (!n) send(t, 'sky', { i: t.i, j: t.j, files: [0, 1, 2, 3].map(q => files.list.has(key(t.i * 2 + q % 2, t.j * 2 + (q >> 1)))), low: away(t.x0, t.z0, WIDE, P.x, P.z) < ROWS }, putSky);
      else { const near = t.close === now; send(t, 'tile', { i: t.i, j: t.j, near, paved: near && !!ctx.streets, size: near ? 512 : 256 }, (q, d) => { if (d) put(q, d); else if (files.w) throw new Error('listed but not there'); else q.none = true; }); } } // while new data are written a file may be away for some seconds
  }
  function pump(most) { // finished tiles, one a frame: the upload is the only part that costs this thread anything
    while (most-- > 0 && done.length) { const [t, d, then] = done.shift(), k = key(t.i, t.j); t.busy = false; if (tiles.get(k) === t || blocks.get(k) === t || skies.get(k) === t) try { then(t, d); } catch (e) { fail(t, e); } }
    if (!fading.size) return;
    for (const t of fading) { t.fade = clamp(t.fade + (t.goal ? 1 : -1) / FADE, 0, 1); if (inCover(t.i, t.j)) cover[slot(t.i, t.j)] = Math.round(t.fade * 255); if (t.fade !== t.goal) continue; fading.delete(t); if (!t.goal) { strip(t); clear(t); emit('cleared', t); tiles.delete(key(t.i, t.j)); const b = block(t); if (b?.loaded && !kids(b).some(k => k.loaded && !k.own)) { clear(b); b.loaded = false; } } }
    uCover.value.needsUpdate = true;
  }
  let tick = 0; ctx.onUpdate(dt => {
    while (forced.length) forced.pop().frustumCulled = true;
    if (dt > 0) { F.copy(P).sub(last).divideScalar(dt); if (F.length() < 300) vel.lerp(F, Math.min(1, dt * 3)); else vel.set(0, 0, 0); last.copy(P); }
    if (tick++ % 6 === 0) choose(); houses.choose(P.x, P.y, P.z, tick % 12, 12); pump(1);
    sea.position.set(P.x, 0, P.z); sea.updateMatrix(); sea.updateMatrixWorld(true);
    if (ctx.view?.mode === 'fly') { const y = ctx.groundY(P.x, P.z) + 1.7; if (P.y < y) { P.y = y; camera.updateMatrixWorld(); } } drawBase();
  });

  // ---- what others ask (plan/world.md 10)
  const at = (x, z) => { const t = tiles.get(key(Math.floor(x / TILE), Math.floor(z / TILE))); return t?.loaded ? t : null; };
  const grid = (h, w, d, x, z) => { const i = clamp(Math.floor(x), 0, w - 2), j = clamp(Math.floor(z), 0, d - 2), u = clamp(x - i, 0, 1), v = clamp(z - j, 0, 1), k = j * w + i, a = h[k], e = h[k + w + 1]; return u > v ? a + (h[k + 1] - a) * u + (e - h[k + 1]) * v : a + (h[k + w] - a) * v + (e - h[k + w]) * u; }; // as worker.js cuts its cells
  const wide = (x, z) => base ? grid(base.corner, base.nx + 1, base.nz + 1, (x - base.x0) / 64, (z - base.z0) / 64) : 0, cell = (x, z) => { const i = Math.floor((x - BOX.x0) / 64), j = Math.floor((z - BOX.z0) / 64); return !base || i < 0 || j < 0 || i >= base.nx || j >= base.nz ? 0 : [0, 0, 4, 3][base.kind[j * base.nx + i]]; };
  const lake = (t, x, z) => { const A = t.areas, X = (x - t.x0) * 16, Z = (z - t.z0) * 16; for (let i = A.n; i--;) { if (A.kind[i] !== 1) continue; let odd = false; for (let r = A.ring0[i]; r < A.ring0[i + 1]; r++) for (let a = A.pt0[r], b = A.pt0[r + 1], q = b - 1; a < b; q = a++) { const x0 = A.xz[a * 2], z0 = A.xz[a * 2 + 1], x1 = A.xz[q * 2], z1 = A.xz[q * 2 + 1]; if (z0 > Z !== z1 > Z && X < (x1 - x0) * (Z - z0) / (z1 - z0) + x0) odd = !odd; } if (odd) return A.level[i]; } if (!t.bed) return -Infinity; const k = clamp(Math.floor(Z / 256), 0, 31) * 33 + clamp(Math.floor(X / 256), 0, 31), low = Math.min(t.bed[k], t.bed[k + 1], t.bed[k + 33], t.bed[k + 34]); return low < 0.5 ? 0 : -Infinity; }; // no lake here: the river, or the rim of a lake, where the map reaches a little past its outline
  ctx.kindAt = (x, z) => { const t = at(x, z); if (!t?.near) return cell(x, z); const s = t.size; return t.kind[clamp(Math.floor((z - t.z0) / TILE * s), 0, s - 1) * s + clamp(Math.floor((x - t.x0) / TILE * s), 0, s - 1)]; };
  // terrainY is the drawn ground. waterY: -Infinity where there is no water. bedY: the bottom under water, elsewhere the ground.
  ctx.terrainY = (x, z) => { const t = at(x, z); return t ? grid(t.bed && t.near && ctx.kindAt(x, z) === 4 ? t.bed : t.height, 33, 33, (x - t.x0) / 16, (z - t.z0) / 16) : wide(x, z); };
  ctx.groundY = ctx.streets?.groundY ?? ctx.terrainY; // streets.js: all land beside the roads lies a kerb higher
  ctx.waterY = (x, z) => { if (ctx.kindAt(x, z) !== 4) return -Infinity; const t = at(x, z); return t?.near ? lake(t, x, z) : 0; };
  ctx.bedY = (x, z) => { const y = ctx.waterY(x, z), g = ctx.terrainY(x, z); return y === -Infinity ? g : y > 0.5 ? y - 2.5 : (at(x, z)?.river ? -8 : clamp(g * 8 / 3, -8, -2.5)) - (ctx.channel?.(x, z) ?? 0); }; // a tile that is all river has 0 for its heights
  const near = [], pt = {}; ctx.canyonAt = (x, z, out = {}) => { // from the nearest street and the walls along it
    out.width = 60; out.height = 0; out.yaw = 0; let best = 1600; const g = ctx.graph, t = at(x, z); if (g) for (let k = g.near(x, z, 40, near); k--;) { const e = near[k]; for (let p = g.p0[e] + 1; p < g.p0[e + 1]; p++) { const ax = g.px[p - 1], az = g.pz[p - 1], dx = g.px[p] - ax, dz = g.pz[p] - az, s = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = (x - ax - dx * s) ** 2 + (z - az - dz * s) ** 2; if (d < best) { best = d; out.yaw = Math.atan2(dz, dx); pt.x = ax + dx * s; pt.z = az + dz * s; } } }
    if (!t?.near || best === 1600) return out; const W = t.walls, c = Math.cos(out.yaw), s = Math.sin(out.yaw), y = ctx.terrainY(x, z); let h = 0, l = 0, w = 0;
    for (let k = 0; k < W.length; k += 8) { const dx = W[k] + t.x0 - pt.x, dz = W[k + 1] + t.z0 - pt.z, off = Math.abs(dz * c - dx * s), r = W[k + 3]; if (!(W[k + 7] & 1) || off > 35 || Math.abs(dx * c + dz * s) > 45 || Math.abs(Math.cos(W[k + 2]) * c + Math.sin(W[k + 2]) * s) > 0.5) continue; h += r * (W[k + 5] - y); w += r * off * 2; l += r; }
    if (l) { out.width = w / l; out.height = Math.max(0, h / l); } return out;
  };
  const solids = new Map(); ctx.addSolids = (k, boxes) => { solids.set(k, boxes); emit('solids', k, boxes); }; ctx.dropSolids = k => { if (solids.delete(k)) emit('solids', k, null); }; // boxes: [cx, cy, cz, hx, hy, hz, cos, sin, flags] each; physics.js listens

  let asked = 0; // times the base ground was asked for: play begins without it after the third
  const again = async (f, what) => { for (let k = 0; ; k++) try { return await f(); } catch (e) { if (k === RETRY.length) console.info(`world: ${what} is missing for now (${e.message})`); await new Promise(r => setTimeout(r, RETRY[k] ?? AGAIN)); } };
  ctx.world = {
    tiles, blocks, skies, far, stats, walls, ask, at, cover, vel,
    ready: (x, z) => { const k = key(Math.floor(x / TILE), Math.floor(z / TILE)), t = tiles.get(k); return !!(files && (t?.near || t?.none || files.w && !files.w.has(k))); }, // nothing to load counts as ready
    around: (x, z) => [-450, 0, 450].every(a => [-450, 0, 450].every(b => ctx.world.ready(x + a, z + b) && (at(x + a, z + b)?.fade ?? 1) === 1)) /* and seen in full */,
    want: (x, z, seconds = 60) => { pins.push({ x, z, until: performance.now() + seconds * 1000 }); if (pins.length > 4) pins.shift(); tick = 0; }, // loads the near ring round a place; ask ready() when it is there
    on: (k, f) => { fns[k].push(f); if (k === 'added' || k === 'loaded') for (const t of tiles.values()) if (k === 'added' ? t.near : t.loaded) f(t); if (k === 'solids') for (const [a, b] of solids) f(a, b); },
    get waiting() { return busy + done.length; },
    async begin(tell = () => {}) { // for the loading screen: base and near ring, or what the first picture shows, or as much of them as came in 20 s. The rest streams in once the page plays
      if (ctx.view?.path) { tour(); const p = project(FACE[0], FACE[1]); if (!new URLSearchParams(location.search).has('cam')) { ctx.view.open(new THREE.Vector3(p.x, FACE[2], p.z), FACE[3]); opening = true; } last.copy(P); } const hero = ctx.player?.body?.p; if (hero) ctx.world.want(hero.x, hero.z, 300); // where the tour and the game begin
      let was = -1, since = 0; for (const end = performance.now() + 20000; performance.now() < end;) { choose(); pump(4); const now = performance.now(), all = [...tiles.values()].filter(t => opening ? shown(t) : t.close >= now - 100), ok = all.filter(t => t.near || t.none || t.tries > 1 || t.loaded && !(t.close >= now - 100)).length; if ((ready || asked > 2) && ok === all.length && [...skies.values()].every(t => t.loaded || t.tries || !ahead(t))) break; const k = all.length ? ok / all.length : 0; if (k !== was) { was = k; since = now; } if (now - since < 5000) tell(k); else document.getElementById('msg').textContent = 'The city is slow to arrive. Still trying; check your connection if this lasts.'; await new Promise(r => setTimeout(r, 15)); }
      full = true; choose(); again(() => ask('graph'), 'the street graph').then(g => { ctx.graph = graphFns(g); });
    },
  };
  (async () => {
    const index = await ask('open').catch(() => null), set = l => new Set(l.map(s => key(...s.split('_').map(Number)))); files = { w: index && set(index.w), sky: new Set(), list: new Set(index ? set(index.sky) : []) };
    const b = await again(() => (asked++, ask('base')), 'the base ground'); lay(b); if (index) for (const k of index.sky) { const [i, j] = k.split('_').map(Number); files.sky.add(key(i >> 1, j >> 1)); }
    for (let k = 0; k < b.towns.length; k++) if (b.towns[k]) { const i = k % b.nx, j = (k - i) / b.nx, si = Math.floor((i * 64 + b.x0) / SKY), sj = Math.floor((j * 64 + b.z0) / SKY); files.sky.add(key(si >> 1, sj >> 1)); if (!index) files.list.add(key(si, sj)); }
    ready = true;
  })();

  const tour = () => { // the points of camera.js, laid on a way through the city
    const path = ctx.view.path, way = new THREE.CatmullRomCurve3(TOUR.map(([a, b, y]) => { const p = project(a, b); return new THREE.Vector3(p.x, y, p.z); }), true).getSpacedPoints(path.length); path.forEach((p, k) => p.copy(way[k])); return path;
  };
}
