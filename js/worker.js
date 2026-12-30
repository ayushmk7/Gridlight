// The one worker of the page (plan/world.md 4, plan/play.md 7.4): fetches, unpacks, decodes and meshes. Messages { id, kind, ... } get { id, ok } or { id, err }.
// Other packages add their kinds ('lanes', 'map', 'route', 'net') to KINDS: async function(message, transfer list) -> plain data. Only typed arrays travel, never copies.
import { cuts, sink } from './tubes.js';
import { clearway, decodeWays } from './clearway.js';
import { again, TILE, SKY_PER, PER, unzip, decodeTile as decodeAny, decodeSky as skyAny, decodeBase, decodeGraph, graphFns, deckMesh, dig, floorOf, heightAt, clip, surroundings } from './worldfile.js';
// Buildings under a bridge whose roof the survey put on the bridge, so that they stood across its lanes: [buildings in the tile, which, top, ground, top under the deck]. A new bake that mends them no longer matches.
const BENEATH = [[381, 236, 19.3, 13.3, 13.3], [361, 256, 25.3, 7.2, 22.4], [26, 25, 8.9, 7.9, 5.4]], near01 = (a, b) => Math.abs(a - b) < 0.01;
// At the two airports the survey's age and use make brick lofts (7) of terminals and hangars: steel and glass (9) there. [x, z, reach] in metres.
const AIRPORTS = [[21090, 2801, 1700], [7175, -6393, 700], [8534, -6117, 520]];
function terminals(b, path, size, per) {
  const [i, j] = path.match(/(-?\d+)_(-?\d+)/).slice(1).map(Number), near = AIRPORTS.filter(([x, z, r]) => Math.abs((i + 0.5) * size - x) < r + size / 2 && Math.abs((j + 0.5) * size - z) < r + size / 2);
  if (near.length) for (let k = 0; k < b.n; k++) { const p = b.pt0[b.ring0[k]] * 2, x = i * size + b.xz[p] / per, z = j * size + b.xz[p + 1] / per; if (b.kind[k] === 7 && near.some(([X, Z, r]) => Math.hypot(x - X, z - Z) < r)) b.kind[k] = 9; }
}
const decodeSky = (b, path) => { const s = skyAny(b); terminals(s, path, 2048, SKY_PER); return s; };
const decodeTile = (b, path) => { const t = decodeAny(b), B = t.buildings; terminals(B, path, TILE, PER); for (const [n, q, top, ground, low] of BENEATH) if (B.n === n && near01(B.top[q], top) && near01(B.ground[q], ground)) B.top[q] = low; if (B.n === 714 && near01(B.top[338], 4.6) && near01(B.ground[338], 15.6)) B.kind[338] = 9; /* the little pavilion on the island at Times Square is of steel and glass, no brick house */ return t; };
import { build } from './tilemesh.js';
import { crownArrays } from './crowns.js';
import { laneKinds, decksOf, lit, decodeKerbs, useKerbs } from './lanes.js';
import { structures, follow, lines } from './crossmesh.js';
import earcut from './earcut.js';
import { tileSolids, skySolids } from './solids.js';
import { green, settle } from './green.js';
import { slopes, streets, lampMap } from './streetmesh.js';
import { useMap, lotCars } from './lots.js';
import { furnish, trackLines } from './furniture.js';
import { mapKinds } from './mapwork.js';
import { walkNet } from './walknet.js';
import { load as loadNet, decodeBus } from './transit.js';
import { stationBoxes } from './stationplan.js';
import { screenJob } from './screens.js';
import { landmarkJob, bare, deckOver } from './landmarks.js';

const DATA = new URL('../data/', import.meta.url), KEEP = 40, held = new Map(); // held: the last unpacked tiles, newest last
const driven = (i, j) => { const X = i * TILE, Z = j * TILE, near = [], out = []; if (roads) for (let k = roads.near(X + TILE / 2, Z + TILE / 2, TILE * 0.75, near); k--;) { const e = near[k]; if (roads.dir[e] && [2, 3, 9].includes(roads.cls[e])) for (let p = roads.p0[e] + 1; p < roads.p0[e + 1]; p++) out.push([roads.px[p - 1] - X, roads.py[p - 1], roads.pz[p - 1] - Z, roads.px[p] - X, roads.py[p], roads.pz[p] - Z]); } return out; }; // highways, bridges and ramps round a tile
let store = null, base = null, roads = null, cutting = [], tubes = null; // roads: the street graph, once it is here
let uses = null; const land = async () => uses ??= await again(new URL('landuse.bin.gz', DATA)).then(async r => { if (!r.ok) throw r.status; const b = await r.arrayBuffer(); return useMap(new Uint8Array(b, 0, 1)[0] === 31 ? await unzip(b) : b); }).catch(() => () => null); // what bare land is for
const bores = () => tubes ??= again(new URL('transit/roadtubes.json', DATA)).then(r => r.ok ? r.json() : null).catch(() => null);

// ---------------------------------------------------------------- files
// decode(bytes, path) throws on a damaged file: then it is neither kept nor believed, and a damaged copy in the cache is thrown away.
async function load(path, decode) {
  const url = new URL(path, DATA).href, open = async r => { const b = await r.arrayBuffer(), u = new Uint8Array(b); return u[0] === 31 && u[1] === 139 ? unzip(b) : b; }; // some hosts unpack .gz on the way
  let raw = held.get(path); if (raw) { held.delete(path); held.set(path, raw); return decode(raw, path); }
  const old = await store?.match(url).catch(() => null);
  if (old) try { raw = await open(old); const d = decode(raw, path); keep(path, raw); return d; } catch { await store.delete(url).catch(() => {}); }
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (r.status === 404) return null; if (!r.ok) throw new Error(`${path}: ${r.status}`);
  const copy = store && r.clone(); raw = await open(r); const d = decode(raw, path); if (copy) store.put(url, copy).catch(() => {}); // no room left: play on without
  keep(path, raw); return d;
}
function keep(path, raw) { if (!path.startsWith('w/')) return; held.set(path, raw); if (held.size > KEEP) held.delete(held.keys().next().value); }

// ---------------------------------------------------------------- ground of one tile
// Land under the river counts as -3 in the file. Where a tile has a shore, its land is cut out along the shoreline and gets a quay wall; the water sheet of world.js shows between.
const CELL = 16, N = 33, FOOT = -4, LOW = 1.2;
export function landHeights(h) { // water nodes get the height of the land next to them, so the shore does not dip under
  const a = h.map(v => v < -2.5 ? NaN : Math.max(v, LOW)); if (a.every(Number.isNaN)) return a.fill(LOW);
  for (let left = 1; left;) { left = 0; const b = a.slice(); for (let k = 0; k < a.length; k++) if (Number.isNaN(b[k])) { let s = 0, n = 0; for (const q of [k % N ? k - 1 : -1, k % N < N - 1 ? k + 1 : -1, k - N, k + N]) if (b[q] === b[q] && b[q] !== undefined) { s += b[q]; n++; } if (n) a[k] = s / n; else left++; } }
  return a;
}
// Height on the drawn surface: every cell is two triangles, cut from its corner 0, 0 to 1, 1. x, z in metres from the tile's corner. world.js has the same lines.
const rings = (S, i) => Array.from({ length: S.ring0[i + 1] - S.ring0[i] }, (_, k) => S.xz.subarray(S.pt0[S.ring0[i] + k] * 2, S.pt0[S.ring0[i] + k + 1] * 2));

// Vertex: 6 x int16: x y z 1/32 m, what (0 by the raster, 1 road on a deck, 2 quay wall, 3 walk on a deck), normal x and z.
function ground(t, h) {
  const v = [], ix = [], G = 32; let n = 0;
  const slope = slopes(h);
  const put = (x, y, z, what, nx, nz) => { v.push(Math.round(x * G), Math.round(y * G), Math.round(z * G), what, Math.round(nx * 32767), Math.round(nz * 32767)); return n++; };
  const tri = (a, b, c) => { const X = k => v[k * 6], Z = k => v[k * 6 + 2], up = (Z(b) - Z(a)) * (X(c) - X(a)) - (X(b) - X(a)) * (Z(c) - Z(a)); if (up > 0) ix.push(a, b, c); else if (up < 0) ix.push(a, c, b); };
  const on = (x, z) => put(x, heightAt(h, x, z), z, 0, ...slope(x, z));
  if (t.cover === 0) {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) on(i * CELL, j * CELL);
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const k = j * N + i; tri(k, k + N, k + N + 1); tri(k, k + N + 1, k + 1); }
  } else if (t.cover === 1) for (let i = 0; i < t.areas.n; i++) if (t.areas.kind[i] === 8) cutLand(rings(t.areas, i).map(r => Array.from(r, q => q / PER)));
  // Skirts: the coarse ground beside this tile is metres off, so its edge hangs down.
  if (t.cover === 0) for (let s = 0; s < 4; s++) for (let i = 0; i < N - 1; i++) { const at = q => s === 0 ? [q * CELL, 0] : s === 1 ? [TILE, q * CELL] : s === 2 ? [TILE - q * CELL, TILE] : [0, TILE - q * CELL]; wall(...at(i), ...at(i + 1), 0, 12); }
  for (const [S, what] of [[t.roads, 1], [t.walks, 3]]) for (let i = 0; i < S.n; i++) if (S.kind[i] & 16) { // on a bridge: crossings.js draws the bridge
    const from = n, m = deckMesh(S, i, (x, z) => heightAt(h, x / PER, z / PER)); for (const [x, z, y] of m.v) put(x / PER, y, z / PER, what, 0, 0); for (let k = 0; k < m.tri.length; k += 3) tri(from + m.tri[k], from + m.tri[k + 1], from + m.tri[k + 2]);
  }
  function wall(ax, az, bx, bz, what, down) { // seen from the right of a -> b, looking along it with y up
    const l = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.ceil(l / CELL)), nx = l ? (bz - az) / l : 0, nz = l ? (ax - bx) / l : 0; if (l < 0.05) return;
    for (let k = 0; k < m; k++) { const x0 = ax + (bx - ax) * k / m, z0 = az + (bz - az) * k / m, x1 = ax + (bx - ax) * (k + 1) / m, z1 = az + (bz - az) * (k + 1) / m, y0 = heightAt(h, x0, z0), y1 = heightAt(h, x1, z1), sn = what ? [nx, nz] : [0, 0];
      const a = put(x0, down ? y0 - down : FOOT, z0, what, ...sn), b = put(x1, down ? y1 - down : FOOT, z1, what, ...sn), c = put(x1, y1, z1, what, ...sn), d = put(x0, y0, z0, what, ...sn); ix.push(a, c, b, a, d, c); }
  }
  function cutLand(R) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 0; k < R[0].length; k += 2) { x0 = Math.min(x0, R[0][k]); x1 = Math.max(x1, R[0][k]); z0 = Math.min(z0, R[0][k + 1]); z1 = Math.max(z1, R[0][k + 1]); }
    for (let i = Math.floor(x0 / CELL); i * CELL < x1; i++) { const S = []; for (let q of R) { q = clip(q, 0, i * CELL, 1); if (q.length > 4) q = clip(q, 0, (i + 1) * CELL, -1); if (q.length > 4) S.push(q); }
      if (S.length) for (let j = Math.floor(z0 / CELL); j * CELL < z1; j++) { const f = [], holes = [], from = n; for (let q of S) { q = clip(q, 1, j * CELL, 1); if (q.length > 4) q = clip(q, 1, (j + 1) * CELL, -1); if (q.length < 6) continue; if (f.length) holes.push(f.length / 2); for (let k = 0; k < q.length; k += 2) { f.push(q[k], q[k + 1]); on(q[k], q[k + 1]); } }
        const T = f.length ? earcut(f, holes.length ? holes : null) : []; for (let k = 0; k < T.length; k += 3) tri(from + T[k], from + T[k + 1], from + T[k + 2]); } }
    for (const r of R) for (let k = 0; k < r.length; k += 2) { const j = (k + 2) % r.length, edge = a => r[k + a] === r[j + a] && (r[k + a] < 0.1 || r[k + a] > TILE - 0.1); if (edge(0) || edge(1)) wall(r[k], r[k + 1], r[j], r[j + 1], 0, 12); else wall(r[k], r[k + 1], r[j], r[j + 1], 2, 0); }
  }
  return { data: new Int16Array(v), index: n > 65535 ? new Uint32Array(ix) : new Uint16Array(ix) };
}

// What lies where, painted by the browser's own 2-D canvas: red road, green pavement, blue grass, green + blue path, red + blue water, black yard. Edges are smooth, so half of a colour is the line itself.
const GREEN = new Set([0, 2, 5, 6, 12, 13]), sheets = new Map(); // area kinds: grass, field, graves, woods, marsh
const sheet = size => { let g = sheets.get(size); if (!g) sheets.set(size, g = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })); return g; };
function raster(t, small, use) { // painted at twice the size: where two areas share a slanting edge, both cover its pixels in part and it would come out in waves
  const size = small * 2, g = sheet(size), half = sheet(small + 1);
  const k = size / TILE / PER, path = (S, i) => { const p = new Path2D(); for (const r of rings(S, i)) { p.moveTo(r[0] * k, r[1] * k); for (let q = 2; q < r.length; q += 2) p.lineTo(r[q] * k, r[q + 1] * k); p.closePath(); } return p; }, fill = (S, i, c) => { g.fillStyle = c; g.fill(path(S, i), 'evenodd'); };
  const YARD = '#000', ROAD = '#f00', WALK = '#0f0', GRASS = '#00f', PATH = '#0ff', WATER = '#f0f', { buildings: B, roads, walks, areas } = t;
  g.fillStyle = t.cover ? WATER : YARD; g.fillRect(0, 0, size, size);
  for (let i = 0; i < areas.n; i++) if (areas.kind[i] === 8) { fill(areas, i, YARD); g.strokeStyle = YARD; g.lineWidth = 4; g.stroke(path(areas, i)); } // a metre over the shore, or the river shows on the edge of the land
  if (use) { const s = sheet(18), I = s.createImageData(18, 18), m = size / 16; for (let q = 0; q < 324; q++) { I.data[q * 4 + 2] = use[q] === 1 ? 255 : 0; I.data[q * 4 + 3] = 255; } s.putImageData(I, 0, 0); // bare land among detached houses is lawn; its edge is where the blown-up blue passes one half
    g.save(); if (t.cover) { const land = new Path2D(); for (let i = 0; i < areas.n; i++) if (areas.kind[i] === 8) land.addPath(path(areas, i)); g.clip(land); } g.drawImage(s.canvas, -m, -m, size + 2 * m, size + 2 * m); g.restore(); }
  g.strokeStyle = GRASS; g.lineWidth = 14 * size / TILE; g.lineJoin = 'round'; for (let i = 0; i < B.n; i++) if (B.kind[i] === 1) g.stroke(path(B, i)); // lawns round detached houses
  for (let i = 0; i < areas.n; i++) { const a = areas.kind[i]; if (a !== 8) fill(areas, i, a === 1 ? WATER : GREEN.has(a) ? GRASS : PATH); }
  for (let i = 0; i < roads.n; i++) if (!(roads.kind[i] & 16)) fill(roads, i, ROAD);
  for (let i = 0; i < walks.n; i++) if (!(walks.kind[i] & 16)) { const k = walks.kind[i] & 15; fill(walks, i, k === 5 ? GRASS : [2, 3, 6, 7, 8].includes(k) ? PATH : WALK); }
  half.imageSmoothingQuality = 'medium'; half.drawImage(g.canvas, 0, 0, small, small); return new Uint8Array(half.getImageData(0, 0, small, small).data.buffer);
}
const KIND = [0, 3, 2, 5, 1, 4, 1, 2]; // of the bits red 4, green 2, blue 1: 0 yard, 1 road, 2 sidewalk, 3 grass, 4 water, 5 path

// ---------------------------------------------------------------- the far city
// One mesh for 2 x 2 sky files, 4,096 m, to save draws, and one for the low houses there. Vertex: 4 x int16: x y z 1/8 m from its middle, then child tile (8 x 8) | style * 64 | seed * 1024.
// parts: a row of numbers for each cell of 1,024 m: which (x + 4 z), box in 1/8 m, first index, then ends of stretches of the index.
function wide() {
  const v = [], cells = Array.from({ length: 16 }, () => ({ box: [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], list: [] })); let n = 0;
  const put = ({ box: b }, x, y, z, w) => { y = Math.min(y, 32767); v.push(x, y, z, w); if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z; if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z; return n++; };
  const done = stretches => { // stretches(list): lists of triangles in the order of the index, null where an end is noted
    const all = [], parts = []; let at = 0; for (const [c, { box, list }] of cells.entries()) { if (!list.length) continue; let k = 0; parts.push(c, ...box, at); for (const l of stretches(list)) if (l) { all.push(l); k += l.length; } else parts.push(k); at += k; }
    const index = new Uint32Array(at); at = 0; for (const l of all) { index.set(l, at); at += l.length; } return { data: new Int16Array(v), index, parts: new Float64Array(parts) };
  };
  return { cell: c => cells[(c % 8 >> 1) + (c >> 4) * 4], put, done };
}
// The outline from afar, true to 2.5 m, is the fine one with convex corners cut off, so nothing is stored twice. The index of a cell: walls across the cuts (low houses first) | what both outlines share (tall houses first) | the corners and their walls.
// So every view is one stretch: afar the first two, close up the last two, and of the tall houses alone the middle. Ends: walls across of houses up to 20 m, 40 m, 100 m, all; shared of houses over 100 m, 40 m, 20 m, all; corners.
function skyline(four) {
  const { cell, put, done } = wide(), P = SKY_PER;
  for (const [q4, s] of four.entries()) if (s) for (let c = 0; c < 16; c++) for (let i = s.child[c]; i < s.child[c + 1]; i++) {
    const X0 = (q4 % 2 - 1) * 2048 * P, Z0 = ((q4 >> 1) - 1) * 2048 * P, w = c % 4 + q4 % 2 * 4 + ((c >> 2) + (q4 >> 1) * 4) * 8 | Math.min(s.kind[i], 14) << 6 | (Math.imul(i + 1, 0x9e3779b1) >>> 27) << 10, y0 = Math.round((s.ground[i] - 2) * P), y1 = Math.round((s.ground[i] + s.top[i]) * P), r = rings(s, i)[0], q = s.pt0[s.ring0[i]], m = r.length / 2, to = cell(w & 63);
    const few = [], shared = [], across = [], corners = []; let from; for (let k = 0; k < m; k++) { const x = r[k * 2], z = r[k * 2 + 1], a = put(to, x + X0, y0, z + Z0, w); put(to, x + X0, y1, z + Z0, w); if (!k) from = a; few.push([x, z, s.wall[q + k], k]); }
    const wall = (l, k, e) => { const a = from + k * 2, b = from + e * 2; l.push(b, a, a + 1, b, a + 1, b + 1); }, roof = (l, a, b, c) => l.push(from + a[3] * 2 + 1, from + b[3] * 2 + 1, from + c[3] * 2 + 1), side = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); // over 0: p lies inside of a b
    for (let left = -1; left !== few.length && few.length > 4;) { left = few.length; for (let k = 0; k < few.length && few.length > 4;) { const a = few[k ? k - 1 : few.length - 1], b = few[k], c = few[k + 1 < few.length ? k + 1 : 0], x = c[0] - a[0], z = c[1] - a[1], L = Math.sqrt(x * x + z * z), t = side(a, b, c);
      if (t < 0 || (L < 1 ? Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) : t / L) >= 2.5 * P || t && few.some(p => p !== a && p !== b && p !== c && side(a, b, p) >= 0 && side(b, c, p) >= 0 && side(c, a, p) >= 0)) { k++; continue; }
      if (t) roof(corners, a, c, b); a[2] ||= b[2]; few.splice(k, 1); } }
    few.forEach((p, k) => { const e = few[(k + 1) % few.length][3], cut = (p[3] + 1) % m !== e; if (p[2]) wall(cut ? across : shared, p[3], e); if (cut) for (let g = p[3]; g !== e; g = (g + 1) % m) if (s.wall[q + g]) wall(corners, g, (g + 1) % m); });
    const T = earcut(few.flatMap(p => [p[0], p[1]])); for (let k = 0; k < T.length; k += 3) roof(shared, few[T[k]], few[T[k + 2]], few[T[k + 1]]);
    to.list.push([s.top[i], shared, across, corners]);
  }
  return done(list => { list.sort((a, b) => b[0] - a[0]); const over = m => list.filter(l => l[0] > m).length, at = [0, over(100), over(40), over(20), list.length], get = k => q => [...list.slice(at[q], at[q + 1]).map(l => l[k]), null];
    return [...[3, 2, 1, 0].flatMap(get(2)), ...[0, 1, 2, 3].flatMap(get(1)), ...list.map(l => l[3]), null]; });
}
// Style 15: rows of low houses, made up from how much of a 64 m cell is built on. One end: all.
function lowRows(si, sj) {
  const { cell, put, done } = wide(), P = SKY_PER;
  for (let b = 0; b < 64; b++) for (let a = 0; a < 64; a++) {
    const i = si * 64 + a - base.x0 / 64, j = sj * 64 + b - base.z0 / 64, k = j * base.nx + i; if (i < 0 || j < 0 || i >= base.nx || j >= base.nz || base.cover[k] < 12) continue;
    const share = base.cover[k] / 255, c = (a >> 3) + 8 * (b >> 3), turn = i + j & 1, to = cell(c), ix = [];
    for (let q = 0; q < 2; q++) { const seed = Math.imul(k * 2 + q + 1, 0x9e3779b1) >>> 0, w = c | 15 << 6 | seed >>> 27 << 10, deep = Math.max(6, 32 * Math.min(share * 1.25, 0.9)), long = 58, u = 3, d = q * 32 + (32 - deep) / 2, x = (a * 64 + (turn ? d : u) - 2048) * P, z = (b * 64 + (turn ? u : d) - 2048) * P, X = (turn ? deep : long) * P, Z = (turn ? long : deep) * P, g = base.height[k];
      const y0 = Math.round((g - 4) * P), y1 = Math.round((g + base.low[k] * (0.85 + (seed >>> 8 & 255) / 850)) * P), o = put(to, x, y0, z, w); put(to, x, y1, z, w); for (const [px, pz] of [[X, 0], [X, Z], [0, Z]]) { put(to, x + px, y0, z + pz, w); put(to, x + px, y1, z + pz, w); }
      for (let e = 0; e < 4; e++) { const l = o + e * 2, r = o + (e + 1) % 4 * 2; ix.push(r, l, l + 1, r, l + 1, r + 1); } ix.push(o + 1, o + 5, o + 3, o + 1, o + 7, o + 5); }
    to.list.push(ix);
  }
  return done(list => [...list, null]);
}

// ---------------------------------------------------------------- one tile, and four in one
function shape(t, i, j, near, size, paved = false) { const water = t.height, height = t.cover === 1 ? landHeights(water) : water; return { walls: build(t.buildings, i, j, near), ground: paved || t.cover === 2 && !t.roads.n ? null : ground(t, height), pixels: raster(t, size, uses?.(i, j)), height, bed: t.cover ? water : null, cover: t.cover }; }
// The walls in cells of 256 m, stone and glass apart, and in each by where they face, so that arena.js leaves out what is out of view or turned away.
// parts: rows of 18: box in metres, first index, 1 for glass, then the ends of ten stretches: walls facing x to z in eighths of a turn, flat roofs, the rest
function celled(w) {
  const { data: D, index: I, masonry } = w, cells = new Map();
  for (let k = 0; k < I.length; k += 3) { const a = I[k] * 16, b = I[k + 1] * 16, c = I[k + 2] * 16, ux = D[b] - D[a], uy = D[b + 1] - D[a + 1], uz = D[b + 2] - D[a + 2], vx = D[c] - D[a], vy = D[c + 1] - D[a + 1], vz = D[c + 2] - D[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
    const id = (Math.floor(D[a] / 4096) * 64 + Math.floor(D[a + 2] / 4096)) * 2 + +(k >= masonry); let g = cells.get(id); if (!g) cells.set(id, g = Array.from({ length: 10 }, () => []));
    g[Math.abs(y) < 1e-3 * l ? Math.floor(Math.atan2(z, x) / Math.PI * 4 + 8) % 8 : y > 0.9999 * l ? 8 : 9].push(k); }
  const out = new Uint32Array(I.length), parts = new Float64Array(cells.size * 18); let at = 0, r = 0;
  for (const [id, g] of cells) { const from = at, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], ends = g.map(l => { for (const k of l) for (let q = 0; q < 3; q++) { const v = out[at++] = I[k + q]; for (let e = 0; e < 3; e++) { const x = D[v * 16 + e] / 16; if (x < b[e]) b[e] = x; if (x > b[e + 3]) b[e + 3] = x; } } return at - from; }); parts.set([...b, from, id & 1, ...ends], r); r += 18; }
  w.index = out; w.parts = parts;
}
// The trim in cells of 128 m. parts: rows of 9: box in metres, first index, then the ends of what shows from afar and of all
function edged(t) {
  const { data: D, index: I, coarse } = t, cells = new Map(), out = new Uint32Array(I.length); let at = 0, r = 0;
  for (let k = 0; k < I.length; k += 3) { const v = I[k] * 8, id = (D[v] >> 13) * 64 + (D[v + 2] >> 13); let g = cells.get(id); if (!g) cells.set(id, g = [[], []]); g[+(k >= coarse)].push(k); }
  t.parts = new Float64Array(cells.size * 9); t.index = out;
  for (const g of cells.values()) { const from = at, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], ends = g.map(l => { for (const k of l) for (let q = 0; q < 3; q++) { const v = out[at++] = I[k + q]; for (let e = 0; e < 3; e++) { const x = D[v * 8 + e] / 64 + 256; if (x < b[e]) b[e] = x; if (x > b[e + 3]) b[e + 3] = x; } } return at - from; }); t.parts.set([...b, from, ...ends], r); r += 9; }
}
// Viaducts in cells of 128 m, broad triangles first. parts: rows of 13: box in metres, first index, then how many are at least 1.6, 0.8, 0.4, 0.2, 0.1 m high over their longest side, and all
function sized(o) {
  const { pos: P, index: I } = o, cells = new Map(), T = [1.6, 0.8, 0.4, 0.2, 0.1, 0];
  for (let k = 0; k < I.length; k += 3) { const a = I[k] * 4, b = I[k + 1] * 4, c = I[k + 2] * 4, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], h = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz), 1) / 32;
    const id = Math.floor(P[a] / 4096) * 64 + Math.floor(P[a + 2] / 4096); let g = cells.get(id); if (!g) cells.set(id, g = T.map(() => [])); g[T.findIndex(t => h >= t)].push(k); }
  const out = new Uint32Array(I.length), parts = new Float64Array(cells.size * 13); let at = 0, r = 0;
  for (const g of cells.values()) { const from = at, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], ends = g.map(l => { for (const k of l) for (let q = 0; q < 3; q++) { const v = out[at++] = I[k + q]; for (let e = 0; e < 3; e++) { const x = P[v * 4 + e] / 32; if (x < b[e]) b[e] = x; if (x > b[e + 3]) b[e + 3] = x; } } return at - from; }); parts.set([...b, from, ...ends], r); r += 13; }
  o.index = out; o.parts = parts; return o;
}
function crowned(o) { const { walls: w } = o; if (w.index.length) celled(w); if (w.trim?.index.length) edged(w.trim); if (w.crowns.length) { const a = Object.values(crownArrays(w.crowns)), n = a[0].length / 3, data = new Float32Array(n * 12); for (let k = 0; k < n; k++) for (let q = 0; q < 12; q++) data[k * 12 + q] = a[q / 3 | 0][k * 3 + q % 3]; w.crown = { data, index: new Uint32Array(n).map((_, k) => k) }; } delete w.crowns; return o; } // position, normal, color, aPart
function merge(four) { // walls count from the corner of the block, the ground from its middle (1/32 m would not fit otherwise)
  const X = q => q % 2 * TILE, Z = q => (q >> 1) * TILE, join = (parts, stride, unit, mid) => { const data = new Int16Array(parts.reduce((n, p) => n + (p?.data.length ?? 0), 0)), index = new Uint32Array(parts.reduce((n, p) => n + (p?.index.length ?? 0), 0)), first = []; let v = 0;
    parts.forEach((p, q) => { first.push(v / stride); if (!p) return; data.set(p.data, v); const dx = (X(q) - mid) * unit, dz = (Z(q) - mid) * unit; for (let a = v; a < v + p.data.length; a += stride) { data[a] += dx; data[a + 2] += dz; } v += p.data.length; }); return { data, index, first }; };
  const W = four.map(t => t?.walls.index.length ? t.walls : null), w = join(W, 16, 16, 0), box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], crowns = []; let k = 0, masonry = 0;
  for (const glass of [false, true]) { W.forEach((p, q) => { if (p) for (let a = glass ? p.masonry : 0; a < (glass ? p.index.length : p.masonry); a++) w.index[k++] = p.index[a] + w.first[q]; }); if (!glass) masonry = k; }
  W.forEach((p, q) => { if (!p) return; const d = [X(q), 0, Z(q)]; for (let a = 0; a < 3; a++) { box[a] = Math.min(box[a], p.box[a] + d[a]); box[a + 3] = Math.max(box[a + 3], p.box[a + 3] + d[a]); } for (const c of p.crowns) crowns.push({ ...c, x: c.x + X(q), z: c.z + Z(q) }); });
  const G = four.map(t => t?.ground), g = join(G, 6, 32, TILE); k = 0; G.forEach((p, q) => { if (p) for (let a = 0; a < p.index.length; a++) g.index[k++] = p.index[a] + g.first[q]; });
  const S = 256, pixels = new Uint8Array(S * S * 16), parts = {}; four.forEach((t, q) => { if (!t) return; for (let y = 0; y < S; y++) pixels.set(t.pixels.subarray(y * S * 4, (y + 1) * S * 4), ((y + (q >> 1) * S) * S * 2 + q % 2 * S) * 4); parts[q] = { height: t.height, bed: t.bed, cover: t.cover }; });
  return { walls: { data: w.data, index: w.index, masonry, box: w.index.length ? box : [0, 0, 0, 0, 0, 0], trim: null, crowns }, ground: k ? { data: g.data, index: g.index } : null, pixels, size: S * 2, parts };
}

// Streets or viaducts of a tile with the lanes kept clear, js/clearway.js
const freed = (t, o) => { const W = t.free; if (!W) return o; if (o.data) { const c = W.faces([[o.data, 12]], 64, 256, o.index, [...o.cell, o.lake]); if (c) { o.data = c.D[0]; o.index = c.index; o.lake = c.marks.pop(); o.cell = Uint32Array.from(c.marks); } }
  else { const c = W.faces([[o.pos, 4], [o.nor, 4], [o.mat, 4]], 32, 0, o.index); if (c) { [o.pos, o.nor, o.mat] = c.D; o.index = c.index; } o.solids = W.boxes(o.solids); } return o; };
// ---------------------------------------------------------------- messages
const buffers = (o, list) => { for (const v of Object.values(o ?? {})) if (ArrayBuffer.isView(v)) { if (v.byteLength && !list.includes(v.buffer)) list.push(v.buffer); } else if (v && typeof v === 'object' && !Array.isArray(v)) buffers(v, list); return o; };
const foot = new Map(); let stops = null; const busStops = async (x, z) => (await (stops ??= Promise.all(['m', 'b', 'bx', 'q', 'si', 'x'].map(k => again(new URL(`transit/bus-${k}.bin.gz`, DATA)).then(async r => (r.ok ? (await decodeBus(await r.arrayBuffer())).stops : [])).catch(() => []))).then(l => l.flat()))).filter(s => s.x >= x && s.z >= z && s.x < x + TILE && s.z < z + TILE).flatMap(s => [s.x, s.z]); // the real bus stops of a tile
let doors = null; // decoded tiles, bus stops and station entrances, for people
const halls = () => again(new URL('crossings.json', DATA)).then(r => r.json()).then(d => { const rooms = [...d.rooms, [4746.9, 6519.2, 9, 3, 3.124, 16.5, 19.5]] /* Lafayette Av: the street dips to the roof of the hall */; return { // what stations take up over a street: no lamp or tree grows through a floor
  low: rooms.filter(r => r[6] - r[5] > 2.5 && r[6] - r[5] < 3.4).map(([x, z, hx, hz, yaw, y0]) => ({ x, z, hx, hz, yaw, y0: y0 - 9 })), // halls and corridors, for js/green.js, which adds 4 m
  all: rooms.filter(r => r[6] - r[5] < 9).flatMap(([x, z, a, b, yaw, y0, y1]) => { const w = Math.min(a, b), L = Math.max(a, b), t = yaw + (b > a ? Math.PI / 2 : 0), c = Math.cos(t), s = Math.sin(t), n = Math.ceil(w / 2), h = w / n; /* strips side by side: one round-ended path as wide as the room would leave its corners free */ return Array.from({ length: n }, (_, k) => { const v = (2 * k + 1) * h - w, X = x - s * v, Z = z + c * v; return [X - c * L, y0 + 0.3, Z - s * L, X + c * L, y0 + 0.3, Z + s * L, h]; }); }) }; }).catch(() => { setTimeout(() => doors = null, 30000); return { low: [], all: [] }; }); // asked for again in 30 s; as the paths of js/furniture.js: only what is tall stays away
const rails = () => doors ??= Promise.race([loadNet(new URL('transit/net.bin.gz', DATA)), new Promise((_, no) => setTimeout(no, 4000))]).then(async net => { const { low, all } = await halls(); return { list: net.entrances.filter(e => e.type !== 4), tracks: net.segs, ways: trackLines(net), floors: lines(net), boxes: stationBoxes(net), low, rooms: all }; }).catch(() => { setTimeout(() => doors = null, 30000); return { list: [], tracks: [], ways: [], floors: [], boxes: [], low: [], rooms: [] }; }); // the lines and their stations. The ground waits for them, but not for long; after a failure they are asked for again in 30 s
let here, over; const graphed = new Promise(ok => here = ok); // the graph has come
const traffic = async (i, j) => { await graphed; const [n, o] = await Promise.all([rails(), over ??= load('overhang.json.gz', b => JSON.parse(new TextDecoder().decode(b))).catch(e => { over = null; throw e; })]); if (!n.tracks.length) throw new Error('no railways yet'); if (!roads.kerbs) { const K = await load('kerbs.bin.gz', decodeKerbs); if (K?.room.length === roads.m * 2 && !roads.kerbs) useKerbs(roads, K); } return { ways: n.ways, boxes: [...n.boxes, ...n.low], g: roads, over: o?.[`${i}_${j}`] }; }; // what trees keep clear of. All of it or none: a tile's trees are the same near and far
// Is a cutting that comes to side s of a tile (z = 0, x = 512, z = 512, x = 0) open in the next tile as well, m metres along? Tiles are cut out of the survey one by one, so now and then it is not.
const along = (p, s, m, d) => { const y = p ? s & 1 ? floorOf(p, s === 1 ? 512 - d : d, m) : floorOf(p, m, s === 2 ? 512 - d : d) : NaN; return y === y; };
// A tile with the lanes that run through its cuttings and past its viaducts, for dig() and js/clearway.js: worked out once by tools/build-ways.mjs, so no picture waits for the street graph
let ways = null; const tileOf = async (i, j) => { const [t, W] = await Promise.all([load(`w/${i}_${j}.bin.gz`, decodeTile), ways ??= load('ways.bin.gz', decodeWays).catch(e => { ways = null; throw e; })]), w = W?.get(`${i}_${j}`); if (t && w && !t.below) { t.below = w.below; t.free = w.free.length ? clearway(w.free) : null; } return t; };
const beside = async (pit, i, j) => { const N = await Promise.all([[0, -1], [1, 0], [0, 1], [-1, 0]].map(async ([a, b], s) => { let any = false; for (let m = 0.5; m < 512 && !any; m++) any = along(pit, s, m, 0.5); const t = any && await tileOf(i + a, j + b); return t ? dig(t, t.cover === 1 ? landHeights(t.height) : t.height) : null; })); return (s, m) => along(N[s], s ^ 2, m, 0.03); };
const KINDS = {
  async landmark({ name, D }, list) { return buffers(await landmarkJob(name, D), list); }, // landmarks.js: a place at one of three levels of detail
  async open() { // which files there are, and the name of the cache. Without the list a missing file is found out by asking for it.
    let index = null; try { const r = await again(new URL('index.json', DATA), { cache: 'no-cache' }); if (r.ok) index = await r.json(); } catch {}
    if (!(typeof index?.version === 'string' && Array.isArray(index.w) && Array.isArray(index.sky))) index = null;
    try { const all = (await caches.keys()).filter(k => k.startsWith('gridlight-world-')), name = index ? 'gridlight-world-' + index.version : all[0]; if (index) for (const k of all) if (k !== name) await caches.delete(k); if (name) store = await caches.open(name); } catch {} // no cache on plain http or in a private window
    return index;
  },
  async base(_, list) { const b = await load('base.bin.gz', decodeBase); if (!b) throw new Error('no base file'); const s = surroundings(b); base = b; return buffers({ x0: b.x0, z0: b.z0, step: b.step, nx: b.nx, nz: b.nz, kind: b.kind.slice(), towns: Uint8Array.from(b.cover, v => v >= 12), ...s }, list); },
  async sky({ i, j, files, low }, list) { const s = skyline(await Promise.all([0, 1, 2, 3].map(q => files[q] ? load(`sky/${i * 2 + q % 2}_${j * 2 + (q >> 1)}.bin.gz`, decodeSky) : null))); return buffers({ ...s, low: low && base ? lowRows(i, j) : null }, list); },
  async rows({ i, j }, list) { return buffers(lowRows(i, j), list); }, // the low houses of a sheet that has come near
  async tile({ i, j, near, size, paved }, list) { // paved: the ground comes from streetmesh.js, for streets.js
    await land(); const t = await tileOf(i, j); if (!t) return null;
    const o = { ...shape(t, i, j, near, size, paved), size }, { pixels } = o; const pit = paved || near ? dig(t, o.height) : null, next = pit && await beside(pit, i, j); if (paved) { settle(t); o.street = freed(t, streets(t, i, j, o.height, roads, pit, next)); }
    if (near) { o.pit = pit && { first: pit.first.slice(), tri: pit.tri.slice(), side: pit.side?.slice() }; /* this one goes away with the answer */ follow(t, i, j, (await rails()).floors); /* railway floors at the height of the rails, as crossings.js draws them */ o.solids = tileSolids(t, i, j, o.height, o.walls.rails, pit, next); const kind = new Uint8Array(size * size); for (let k = 0; k < kind.length; k++) kind[k] = KIND[(pixels[k * 4] > 127) << 2 | (pixels[k * 4 + 1] > 127) << 1 | pixels[k * 4 + 2] > 127]; if (paved) { const sharp = o.street.kind; for (let k = 0; k < kind.length; k++) kind[k] = sharp[k] || ([1, 2, 4].includes(kind[k]) ? 0 : kind[k]); delete o.street.kind; } Object.assign(o, { kind, buildings: t.buildings, roads: t.roads, walks: t.walks, areas: t.areas, trees: t.trees, decks: t.decks, lines: t.lines }); }
    return buffers(crowned(o), list);
  },
  async streets({ i, j }, list) { const t = roads && await tileOf(i, j); if (!t) return null; settle(t); const { data, index, lake, cell, painted } = await (async h => { const pit = dig(t, h); return freed(t, streets(t, i, j, h, roads, pit, pit && await beside(pit, i, j))); })(t.cover === 1 ? landHeights(t.height) : t.height); return buffers({ data, index, lake, cell, painted }, list); }, // once more, when the graph came after the tile
  async lamps({ L }, list) { return buffers({ map: lampMap(L) }, list); }, // the pools of light under a tile's street lamps
  // Four tiles as one, for the ring between the near one and the far city: a quarter of the draws. have: which of the four have a file.
  async block({ i, j, have }, list) {
    await land(); const four = await Promise.all([0, 1, 2, 3].map(q => have[q] ? load(`w/${i * 2 + q % 2}_${j * 2 + (q >> 1)}.bin.gz`, decodeTile) : null)); return buffers(crowned(merge(four.map((t, q) => t && shape(t, i * 2 + q % 2, j * 2 + (q >> 1), false, 256)))), list);
  },
  async green({ i, j, near }, list) { await land(); const D = await bores(), net = await traffic(i, j), t = await tileOf(i, j); return t && buffers(green(t, i, j, t.cover === 1 ? landHeights(t.height) : t.height, near, D ? cuts(D) : [], uses?.(i, j), bare(i, j), net), list); }, // trees and parks, for park.js
  async things({ i, j, blocked, shelters, paths }, list) { const t = roads && await tileOf(i, j); if (!t) return null; settle(t); if (t.cover === 1) t.height = landHeights(t.height); for (let k = 0; k < cutting.length; k += 9) blocked.push([cutting[k], cutting[k + 2], cutting[k + 5] + 1]); blocked.push([1105.4, -1198.4, 11]); /* Lexington Av/59 St: the street dips below the roof of the hall */ await land(); const { ways: tracks, boxes, rooms } = await rails(); return buffers(furnish(t, i, j, roads, { walls: build(t.buildings, i, j, true), blocked, shelters, tracks, boxes, use: uses(i, j), buses: await busStops(i * TILE, j * TILE), paths: [...paths ?? [], ...rooms] }), list); }, // what stands on streets, yards and roofs, for things.js; needs the graph
  async walks({ i, j, blocked: stand, ways }, out) { const blocked = Float64Array.from([...stand, ...cutting]); // where people can walk, for crowd.js; needs the graph
    if (!roads) return null; for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) { const k = `${a}_${b}`; let t = foot.get(k); if (t === undefined) { t = await load(`w/${k}.bin.gz`, decodeTile); if (t) { settle(t); if (t.cover === 1) t.height = landHeights(t.height); } } foot.delete(k); foot.set(k, t); } while (foot.size > 36) foot.delete(foot.keys().next().value);
    const x = i * TILE, z = j * TILE, { list, tracks } = await rails(), D = list.filter(e => e.x > x - 40 && e.z > z - 40 && e.x < x + 552 && e.z < z + 552), all = new Float64Array(blocked.length + D.length * 9); all.set(blocked); D.forEach((e, k) => { const a = Math.floor(e.x / TILE), b = Math.floor(e.z / TILE), h = foot.get(`${a}_${b}`)?.height; all.set([e.x, h ? heightAt(h, e.x - a * TILE, e.z - b * TILE) + 0.5 : 0.5, e.z, e.length / 2 + 0.2, 1, e.width / 2 + 0.2, Math.cos(e.yaw), Math.sin(e.yaw), 0], blocked.length + k * 9); });
    const S = await busStops(x, z);
    return foot.get(`${i}_${j}`) ? buffers(walkNet((a, b) => foot.get(`${a}_${b}`), i, j, roads, (a, b) => foot.get(`${a}_${b}`)?.height, all, S, tracks, ways, deckOver(i, j)), out) : null;
  },
  async solids({ i, j }, list) { const s = await load(`sky/${i >> 2}_${j >> 2}.bin.gz`, decodeSky); return s && buffers(skySolids(s, i, j), list); }, // the big houses of one tile, for collide.js while its own file is missing
  async decks({ i, j, great, skip, stations, rooms }, list) { const t = await tileOf(i, j); if (!t) return null; const rise = follow(t, i, j, (await rails()).floors); return buffers(sized(freed(t, structures(t, t.cover === 1 ? landHeights(t.height) : t.height, great, skip, stations, rooms, rise, undefined, driven(i, j), Array.from({ length: cutting.length / 9 }, (_, k) => { const q = cutting.slice(k * 9, k * 9 + 9); q[0] -= i * TILE; q[2] -= j * TILE; return q; }).filter(q => Math.hypot(q[0] - 256, q[2] - 256) < 400)))), list); }, // viaducts and shore, for crossings.js
  async screens({ place }, list) { return buffers(await screenJob(place, async (i, j) => { const t = await load(`w/${i}_${j}.bin.gz`, decodeTile); if (t?.cover === 1) t.height = landHeights(t.height); return t; }), list); }, // walls for the lit screens of one place, for screens.js
  async graph(_, list) { const tubes = await bores(), g = await load('graph.bin.gz', b => decodeGraph(b, tubes && (g => sink(g, tubes)))); if (!g) throw new Error('no graph file'); if (tubes) cutting = cuts(tubes); for (const k in g) if (typeof g[k] === 'function') delete g[k]; roads = graphFns({ ...g }); lit(roads, 0); here(); for (const k of ['lit', 'late', 'mainX', 'mainZ']) g[k] = roads[k]; /* the signals of all crossings, about half a second: here and not on the page */ for (const k in g) if (ArrayBuffer.isView(g[k])) g[k] = g[k].slice(); return buffers(g, list); },
};
Object.assign(KINDS, mapKinds({ load, base: () => base, roads: () => roads })); // the maps
const low = new Map(); Object.assign(KINDS, laneKinds({ load, roads: () => roads, async height(i, j) { const k = `${i}_${j}`; let h = low.get(k); if (h === undefined) { const t = await load(`w/${k}.bin.gz`, decodeTile); h = null; if (t) { const H = t.cover === 1 ? landHeights(t.height) : t.height; h = (x, z) => heightAt(H, x, z); h.deck = decksOf(t, h); } } low.delete(k); low.set(k, h); if (low.size > 300) low.delete(low.keys().next().value); return h; }, async lots(i, j, yOf) { const t = await load(`w/${i}_${j}.bin.gz`, decodeTile); return t ? lotCars(t, i, j, yOf) : []; } })); // lanes, cars, ways by road, for drive.js
onmessage = async ({ data: { id, kind, ...m } }) => {
  const list = [];
  try { const ok = await KINDS[kind](m, list); postMessage({ id, ok }, list); } catch (e) { postMessage({ id, err: String(e?.message ?? e) }); }
};
