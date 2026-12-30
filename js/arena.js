// The tiles of the city that share a material, in one set of buffers on the graphics card and drawn by one call: massing.js keeps one arena for walls, one for trim, one for crowns.
//   arena(ctx, Type, stride, [[attribute, size, at], ...], vertices, indices) -> { pieces, add, drop, mesh }
//     add(data, index, i, j, box) -> piece     box: [x0, y0, z0, x1, y1, z1] in metres from the corner of tile i, j. index (Uint32Array) is changed; let both arrays go afterwards
//     mesh(material, name, scale, [x, y, z], pick) -> THREE.Mesh     pick(piece, shadow, out, camera) sets out.start and out.count (indices of the piece) or returns false. What is out of view, or by ctx.unseen (world.js) behind houses, is left out here
//     A piece may have parts [{ box, at, ... }] (at: first index): then those are picked and culled, each for itself.
//     A part may have turns, the ends of ten stretches of its index (celled() in worker.js): for a camera, those that face away are left out. For materials with FrontSide only.
// A shader finds the tile of a vertex in aTile: tiled(material), or `#include <tile_pars_vertex>` with the uniform uTileBase, makes `position` count from tile uTileBase, where the mesh stands.
// On things without aTile the same line changes nothing, so one override material serves both.
import * as THREE from 'three';
import { TILE } from './worldfile.js';

export const ZERO = 1000; // aTile = tile + ZERO, so 0 means none
export const uTileBase = { value: new THREE.Vector2() };
THREE.ShaderChunk.tile_pars_vertex = `attribute vec2 aTile; uniform vec2 uTileBase;
#define position (position + vec3(aTile.x - uTileBase.x, 0.0, aTile.y - uTileBase.y) * (step(0.5, aTile.x) * ${TILE}.0 / modelMatrix[0][0]))`;
function tiled(m) {
  const f = m.onBeforeCompile, id = m.customProgramCacheKey() + ' tiled'; m.customProgramCacheKey = () => id;
  m.onBeforeCompile = (s, r) => { f.call(m, s, r); s.uniforms.uTileBase = uTileBase; s.vertexShader = '#include <tile_pars_vertex>\n' + s.vertexShader; }; return m;
}
const depth = tiled(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
const COMPASS = Array.from({ length: 8 }, (_, q) => [Math.cos(q * Math.PI / 4), Math.sin(q * Math.PI / 4)]), ahead = new Array(8);
const meshes = []; // of all arenas: they stand at the camera's tile, so the numbers in the shaders stay small
export function follow(P) { const i = Math.floor(P.x / TILE), j = Math.floor(P.z / TILE); uTileBase.value.set(i + ZERO, j + ZERO); for (const [o, [x, y, z]] of meshes) { o.position.set(i * TILE + x, y, j * TILE + z); o.updateMatrix(); } }

export function arena(ctx, Type, stride, list, vertices, indices) {
  const { renderer } = ctx, gl = renderer.getContext(), multi = gl.getExtension('WEBGL_multi_draw'), O = ctx.origin, pieces = [], geos = [], B = Type.BYTES_PER_ELEMENT, W = gl.COPY_WRITE_BUFFER, R = gl.COPY_READ_BUFFER;
  const buffer = (size, index) => { const b = gl.createBuffer(); if (index) { const was = gl.getParameter(gl.VERTEX_ARRAY_BINDING); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bindVertexArray(was); } gl.bindBuffer(W, b); // a buffer is for indices only if it was bound as such first
    gl.bufferData(W, size, gl.STATIC_DRAW); return b; };
  // free: stretches [from, to] in order. The first three vertices and indices stay zero: a triangle nobody sees.
  const store = (cap, sizes) => ({ cap, sizes, free: [[3, cap]], bufs: sizes.map(s => buffer(cap * s, sizes.length === 1)) }), V = store(vertices, [stride * B, 4]), I = store(indices, [4]);
  function dress(g) { // what three.js is told about the buffers
    const own = (buffer, type, elementSize, more) => ({ isGLBufferAttribute: true, buffer, type, elementSize, version: 1, ...more }), data = own(V.bufs[0], Type === Float32Array ? gl.FLOAT : gl.SHORT, B, { stride, count: V.cap, array: new Type(0) });
    for (const [name, size, at] of list) g.setAttribute(name, new THREE.InterleavedBufferAttribute(data, size, at));
    g.setAttribute('aTile', new THREE.InterleavedBufferAttribute(own(V.bufs[1], gl.SHORT, 2, { stride: 2, count: V.cap, array: new Int16Array(0) }), 2, 0)); g.index = own(I.bufs[0], gl.UNSIGNED_INT, 4, { count: I.cap, array: new Uint32Array(0) });
  }
  function take(S, n) {
    let k = S.free.findIndex(([a, b]) => b - a >= n);
    if (k < 0) { // half as much again, copied on the card
      const cap = Math.ceil(Math.max(S.cap * 1.5, S.cap + n)); S.bufs = S.bufs.map((old, q) => { const b = buffer(cap * S.sizes[q], S === I); gl.bindBuffer(R, old); gl.copyBufferSubData(R, W, 0, 0, S.cap * S.sizes[q]); gl.bindBuffer(R, null); gl.deleteBuffer(old); return b; });
      give(S, S.cap, cap); S.cap = cap; for (const g of geos) { g.index = null; g.attributes = {}; g.dispose(); dress(g); } /* dispose: three.js' vertex arrays, which would keep the old buffers alive */ k = S.free.length - 1;
    }
    const f = S.free[k], at = f[0]; f[0] += n; if (f[0] === f[1]) S.free.splice(k, 1); return at;
  }
  function give(S, a, b) { let k = S.free.findIndex(f => f[0] > a); if (k < 0) k = S.free.length; const l = S.free[k - 1], r = S.free[k]; if (l?.[1] === a) { l[1] = b; if (r?.[0] === b) { l[1] = r[1]; S.free.splice(k, 1); } } else if (r?.[0] === b) r[0] = a; else S.free.splice(k, 0, [a, b]); }
  const put = (b, at, data) => { gl.bindBuffer(W, b); gl.bufferSubData(W, at, data); }, step = buffer(4);
  const lay = (b, at, data) => { gl.bindBuffer(R, step); gl.bufferData(R, data, gl.STREAM_DRAW); gl.bindBuffer(W, b); gl.copyBufferSubData(R, W, 0, at, data.byteLength); gl.bindBuffer(R, null); }; // for vertices: written directly while the card draws from it, Metal keeps a second copy of the whole buffer (measured in Chrome)
  put(I.bufs[0], 0, new Uint32Array([0, 1, 2])); gl.bindBuffer(W, null);
  function add(data, index, i, j, [x0, y0, z0, x1, y1, z1]) {
    const nv = data.length / stride, ni = index.length, v = take(V, nv), at = take(I, ni), tile = new Int32Array(nv).fill(i + ZERO & 0xffff | j + ZERO << 16); for (let k = 0; k < ni; k++) index[k] += v; // two int16
    lay(V.bufs[0], v * stride * B, data); lay(V.bufs[1], v * 4, tile); put(I.bufs[0], at * 4, index); gl.bindBuffer(W, null);
    const X = i * TILE, Z = j * TILE, p = { v, nv, at, ni, far: 0, box: new THREE.Box3(new THREE.Vector3(x0 + X, y0, z0 + Z), new THREE.Vector3(x1 + X, y1, z1 + Z)) }; pieces.push(p); return p;
  }
  function drop(p) { pieces.splice(pieces.indexOf(p), 1); give(V, p.v, p.v + p.nv); give(I, p.at, p.at + p.ni); }
  const view = new THREE.Frustum(), M = new THREE.Matrix4(), out = { start: 0, count: 0 }, crate = new THREE.Box3(); let counts = new Int32Array(256), from = new Int32Array(256);
  function mesh(material, name, scale, off, pick) {
    const g = new THREE.BufferGeometry(); dress(g); geos.push(g); g.setDrawRange(0, 3); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    const o = new THREE.Mesh(g, tiled(material)); Object.assign(o, { name, frustumCulled: false, matrixAutoUpdate: false, receiveShadow: true, customDepthMaterial: depth }); o.scale.setScalar(scale); meshes.push([o, off]); let calls = 0, n = 0, all = 0;
    const before = (cam, shadow) => { // three.js draws the hidden triangle and with it sets up everything; the pieces follow in `after`
      calls = renderer.info.render.calls; n = all = 0; view.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); let most = 0; for (const p of pieces) most += (p.parts?.length ?? 1) * 6; if (counts.length < most) { counts = new Int32Array(most * 2); from = new Int32Array(most * 2); }
      for (const o of pieces) if (o.parts) o.parts.forEach(one); else one(o);
      function one(p) { if (pick(p, shadow, out, cam) === false || !out.count) return; crate.copy(p.box); crate.min.x -= O.x; crate.max.x -= O.x; crate.min.z -= O.z; crate.max.z -= O.z; if (!view.intersectsBox(crate) || !shadow && (ctx.unseen?.(p.box, cam) || cam !== ctx.camera && ctx.unmirrored?.(p.box))) return; if (shadow || !cam.isPerspectiveCamera || out.count !== p.turns?.[9]) { from[n] = (p.at + out.start) * 4; counts[n++] = out.count; all += out.count; return; }
        const { min, max } = p.box, x = cam.matrixWorld.elements[12] + O.x, y = cam.matrixWorld.elements[13], z = cam.matrixWorld.elements[14] + O.z; for (let q = 0; q < 8; q++) { const a = COMPASS[q][0], b = COMPASS[q][1]; ahead[q] = a * (x - (a > 0 ? min.x : max.x)) + b * (z - (b > 0 ? min.z : max.z)) > -0.2; } // is the camera in front of any wall that faces this way?
        for (let q = 0, a = 0, open = false; q < 10; q++) { const e = p.turns[q], on = q < 8 ? ahead[q] || ahead[(q + 1) % 8] : q > 8 || y > min.y; if (on && e > a) { if (open) counts[n - 1] += e - a; else { from[n] = (p.at + a) * 4; counts[n++] = e - a; open = true; } all += e - a; } else if (e > a) open = false; a = e; } }
    };
    const after = () => { // main.js also runs a frame without drawing, to learn which shaders it needs
      if (!n || renderer.info.render.calls === calls) return; if (multi) multi.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 0, gl.UNSIGNED_INT, from, 0, n); else for (let k = 0; k < n; k++) gl.drawElements(gl.TRIANGLES, counts[k], gl.UNSIGNED_INT, from[k]);
      renderer.info.render.calls += multi ? 1 : n; renderer.info.render.triangles += all / 3;
    };
    o.onBeforeRender = (r, s, cam) => before(cam, false); o.onAfterRender = after; o.onBeforeShadow = (r, q, c, cam) => before(cam, true); o.onAfterShadow = after; return o;
  }
  return { pieces, add, drop, mesh, stores: [V, I] };
}
