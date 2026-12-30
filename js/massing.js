// Stepped massing. Every building becomes a stack of exact boxes inside its lot: base, shoulders, shaft.
//
// Tier rules other modules can rely on:
//   - each tier stands exactly on the one below (y0 === previous y1) and never leaves it, so never leaves the lot
//   - one tier per building has top:true; its y1 is building.height, the main roof (spires and tanks go there)
//   - a stair bulkhead or plant room may stand on that roof as an extra tier: y0 === building.height, top:false.
//     On stone and brick it is always in the west (-x) half of the roof.
// Parapets and cornices are drawn only. They are not tiers.
import { hypot } from './worldfile.js';
import * as THREE from 'three';
import { tileMaterials } from './facade.js';
import { MASONRY } from './limestone.js';
import { OFFICE } from './curtainwall.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { crownMesh } from './spire.js';
import { PART, TILE } from './tilemesh.js';
import { arena, follow } from './arena.js';










// ---------------------------------------------------------------- The city: tiles from tilemesh.js on screen.
// const walls = tileWalls(ctx); const t = walls.add(i, j, build(...)); walls.drop(t). Near and far shaders, close copy, trim and shadows are switched here every frame by distance.
// ctx.city, when there is one, is the parent; ctx.origin {x, z} the floating origin (plan/world.md 3): positions in uniforms are written relative to it.
export function tileWalls(ctx) { // each kind of thing is one draw for all tiles, see arena.js
  const M = tileMaterials(ctx, MASONRY, OFFICE), trimMat = trimMaterial(ctx), tiles = new Set(), P = ctx.camera.position, root = ctx.city, wrap = v => v - 16384 * Math.round(v / 16384);
  const FINE = 170, TRIM = 350; // m: ironwork and brackets, all trim
  const walls = arena(ctx, Int16Array, 16, [['position', 3, 0], ['aG', 1, 3], ['aU', 4, 4], ['aI', 4, 8], ['aT', 4, 12]], 2.4e6, 4e6), trims = arena(ctx, Int16Array, 8, [['position', 3, 0], ['aDir', 1, 3], ['aCol', 2, 4], ['aUV', 2, 6]], 2.4e6, 3.6e6), crowns = arena(ctx, Float32Array, 12, [['position', 3, 0], ['normal', 3, 3], ['color', 3, 6], ['aPart', 3, 9]], 3e5, 3e5);
  const show = (A, mat, name, scale, off, pick, layer = 0, cast = false) => { const o = A.mesh(mat, name, scale, off, pick); o.layers.set(layer); o.castShadow = cast; root.add(o); }, half = (p, k, out) => { out.start = k ? p.masonry : 0; out.count = k ? p.ni - p.masonry : p.masonry; }, whole = (p, out) => { out.start = 0; out.count = p.ni; };
  for (const k of [0, 1]) { show(walls, M.near[k], 'tile walls', 1 / 16, [0, 0, 0], (p, shadow, out) => p.near && half(p, k, out)); if (ctx.quality) show(walls, M.close[k], 'tile walls close', 1 / 16, [0, 0, 0], (p, shadow, out) => p.far < M.CUT + 4 && half(p, k, out), 1); }
  show(walls, M.sky, 'tile skyline', 1 / 16, [0, 0, 0], (p, shadow, out) => (shadow || p.sky) && whole(p, out), 0, true); // casts for the near walls too
  show(trims, trimMat, 'tile trim', 1 / 64, [256, 256, 256], (p, shadow, out) => { if (p.far >= TRIM || shadow && ctx.sun.shadow.tile) return false; out.start = 0; out.count = p.far < FINE ? p.ni : p.coarse; }, 1, true); // only into the fine half of the shadow map
  show(crowns, crownMesh(ctx, []).material, 'tile crowns', 1, [0, 0, 0], (p, shadow, out, cam) => (shadow || cam === ctx.camera || p.far < 1000) && whole(p, out), 0, true); // beyond 1 km not in the mirror: 65,000 triangles nobody can see in ripples
  const add = (i, j, b) => {
    const t = { i, j, x0: i * TILE, z0: j * TILE, box: b.box, parts: [] }, [x0, y0, z0, x1, y1, z1] = b.box, put = (A, d, box, more) => { const p = Object.assign(A.add(d.data, d.index, i, j, box), more); if (d.parts) { const X = i * TILE, Z = j * TILE, n = A === trims ? 9 : 18; p.parts = []; for (let k = 0; k < d.parts.length; k += n) { const [x0, y0, z0, x1, y1, z1, at, ...q] = d.parts.subarray(k, k + n), ni = q.at(-1); p.parts.push({ at: p.at + at, ni, ...(A === trims ? { coarse: q[0] } : { masonry: q[0] ? 0 : ni, turns: q.slice(1) }), box: new THREE.Box3(new THREE.Vector3(x0 + X, y0, z0 + Z), new THREE.Vector3(x1 + X, y1, z1 + Z)) }); } } t.parts.push([A, p]); measure(p); };
    if (b.index.length) put(walls, b, b.box, { masonry: b.masonry }); if (b.trim?.index.length) put(trims, b.trim, [x0 - 6, y0 - 6, z0 - 6, x1 + 6, y1 + 6, z1 + 6], { coarse: b.trim.coarse }); if (b.crown) put(crowns, b.crown, [x0, y0, z0, x1, y1 + 60, z1]);
    tiles.add(t); return t;
  };
  const drop = t => { for (const [A, p] of t.parts) A.drop(p); t.parts.length = 0; tiles.delete(t); }, strip = t => { t.parts = t.parts.filter(([A, p]) => A !== trims || A.drop(p)); }; // strip: the trim goes, the walls stay
  const measure = p => { // nearest and farthest point of its box, over the ground
    const { min, max } = p.box, ax = Math.abs(P.x - (min.x + max.x) / 2), az = Math.abs(P.z - (min.z + max.z) / 2), hx = (max.x - min.x) / 2, hz = (max.z - min.z) / 2, R = M.uRing.value; p.far = hypot(Math.max(ax - hx, 0), Math.max(az - hz, 0));
    p.near = p.far < R.x + R.y / 2 + 4; p.sky = hypot(ax + hx, az + hz) > R.x - R.y / 2 - 4; p.parts?.forEach(measure);
  };
  ctx.onUpdate(() => {
    M.uHour.value = ctx.hour; const O = ctx.origin, c = M.uCut.value; M.uOrigin.value.set(wrap(O.x), wrap(O.z));
    c.set(P.x - O.x, P.y, P.z - O.z, ctx.quality ? M.CUT : 0); follow(P); for (const { pieces } of [walls, trims, crowns]) { for (const p of pieces) measure(p); pieces.sort((a, b) => a.far - b.far); } // near ones first: they hide the rest
  });
  return { add, drop, strip, tiles, materials: M, trim: trimMat, arenas: [walls, trims, crowns] };
}

// Cornices, stoops, porches, ironwork: colours and parts from tilemesh.js. Bars, gratings and treads are cut out by the shader, each fading to its average cover.
function trimMaterial(ctx) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aDir; attribute vec2 aCol, aUV; varying vec2 vTUv; varying vec3 vTW; flat varying vec4 vTC;')
      .replace('#include <beginnormal_vertex>', 'float dir = aDir + step(aDir, -0.5) * 65536.0, tilt = mod(dir, 256.0), turn = floor(dir / 256.0) / 128.0 * PI; tilt = (tilt > 127.5 ? tilt - 256.0 : tilt) / 128.0 * PI; vec3 objectNormal = vec3(cos(turn) * cos(tilt), sin(tilt), sin(turn) * cos(tilt));')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTW = (modelMatrix * vec4(position, 1.0)).xyz; vTUv = aUV / 64.0; uvec2 tc = uvec2(aCol + step(aCol, vec2(-0.5)) * 65536.0); vTC = vec4(pow(vec3(tc.x >> 8, tc.x & 255u, tc.y >> 8) / 255.0, vec3(2.2)), float(tc.y & 255u));');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${UNIFORMS_GLSL}${ctx.noiseGLSL}${SKY_GLSL}
      varying vec2 vTUv; varying vec3 vTW; flat varying vec4 vTC;
      float tBand(float x, float w, float fw) { fw = max(fw, 1e-4); float a = x - fw * 0.5, b = x + fw * 0.5; return clamp((floor(b) * w + min(fract(b), w) - floor(a) * w - min(fract(a), w)) / fw, 0.0, 1.0); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { int part = int(vTC.w + 0.5); vec2 px = max(fwidth(vTUv), vec2(1e-4)); float d = distance(vTW, cameraPosition), w = max(px.x, px.y), cover = 1.0, n = noise2(vTUv * 1.7 + vTC.r * 90.0);
        bool iron = part > 1 && part < 5; diffuseColor.rgb = vTC.rgb * (0.82 + 0.3 * n);
        if (part == ${PART.BARS}) cover = max(tBand(vTUv.x / 0.13, 0.17, px.x / 0.13), max(tBand((vTUv.y + 0.01) / 0.85, 0.05, px.y / 0.85), 0.0));
        else if (part == ${PART.GRATE}) cover = max(tBand(vTUv.x / 0.09, 0.4, px.x / 0.09), tBand(vTUv.y / 0.5, 0.1, px.y / 0.5));
        else if (part == ${PART.TREADS}) cover = max(tBand(vTUv.y / 0.26, 0.24, px.y / 0.26), step(vTUv.x, 0.03));
        else if (part == ${PART.STONE}) { // cloudy, with faint runs of rain dirt down from the top, and aggregate near the lens
          float near = 1.0 - smoothstep(0.003, 0.012, w), run = noise2(vec2(vTUv.x * 5.0, vTUv.y * 0.6 + vTC.g * 50.0)) * (0.6 + 0.4 * noise2(vTUv * vec2(17.0, 1.1)));
          diffuseColor.rgb *= 1.0 - 0.16 * smoothstep(0.25, 0.85, run) * (1.0 - smoothstep(0.03, 0.15, w)); roughnessFactor = 0.88;
          if (near > 0.0) diffuseColor.rgb *= 1.0 + near * (0.22 * (noise2(vTUv * 130.0) - 0.5) + 0.12 * (noise2(vTUv * 47.0) - 0.5)); }
        else if (part == ${PART.METAL}) { diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.6, 0.9, noise2(vTUv * vec2(3.0, 0.7))); roughnessFactor = 0.55; }
        else if (part == ${PART.DENTILS}) diffuseColor.rgb *= 0.32 + 0.68 * tBand(vTUv.x / 0.46, 0.52, px.x / 0.46); // the gaps lie in shade
        else if (part == ${PART.SHINGLE}) diffuseColor.rgb *= 1.0 - 0.4 * tBand(vTUv.y / 0.145, 0.12, px.y / 0.145);
        if (iron) { roughnessFactor = 0.6; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.05, 0.02), 0.6 * smoothstep(0.55, 0.85, n)); }
        cover *= 1.0 - smoothstep(230.0, 340.0, d); if (iron) cover *= 1.0 - smoothstep(120.0, 165.0, d);
        if (cover < 0.98 && cover <= fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(floor(uTime * 60.0), 64.0), vec2(0.06711056, 0.00583715))))) discard;
        vec3 up = inverseTransformDirection(normal, viewMatrix); float snow = uSnow * smoothstep(0.4, 0.8, up.y);
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * uWet), vec3(0.82, 0.85, 0.9), snow); roughnessFactor = mix(roughnessFactor * (1.0 - 0.45 * uWet), 0.9, snow);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * 0.3 * uNight * (1.0 - 0.5 * max(up.y, 0.0)) * mix(0.12, 1.0, exp(-max(vTW.y - 12.0, 0.0) / 14.0)); }`); // street light, not up on the cornices
  };
  mat.customProgramCacheKey = () => 'tile trim';
  return mat;
}
