// Reads the files that tools/build-world.mjs writes (plan/world.md 4). No three.js, no DOM: for workers, the page and node.
// A file is 'GLW1', a count, then (id, length) and the bytes of each section. In a section one field follows the other for all things in it: plain
// bytes, or varints (zigzag, some as differences). Everything comes back as typed arrays. x and z are whole steps of 1 / `per` metres from the tile's corner.
import earcut from './earcut.js';
import { unproject } from './geo.js';
export const hypot = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z); // Math.hypot makes garbage of its arguments; this one for what runs every frame
/** fetch() that asks again after 0.5, 2 and 8 s when the net or the server fails; not for a file that is not there. For what is asked for once in a visit. `o`: as for fetch(). */
export async function again(url, o) { for (const pause of [500, 2000, 8000]) { const r = await fetch(url, { ...o, signal: AbortSignal.timeout(20000) }).catch(() => null); if (r?.ok || r?.status === 404) return r; await new Promise(f => setTimeout(f, pause)); } return fetch(url, { ...o, signal: AbortSignal.timeout(20000) }); }
/** A module worker that is started again (after 0.5, 2, 8, then every 30 s) if its files could not be loaded; what was posted meanwhile goes to the new one, after the fourth failure lost() may refuse it. Once it has answered, an error in it is only told: it lives on. */
export function sturdy(url, hear, lost = () => {}) {
  let worker, up = false, n = 0, sent = []; const start = () => {
    worker = new Worker(url, { type: 'module' }); worker.onmessage = e => { if (!up) { up = true; sent = []; } hear(e); };
    worker.onerror = e => { if (up) return console.error('worker:', e.message); worker.terminate(); if (n === 3) { console.error('worker: could not be loaded', String(url)); sent = []; lost(); } setTimeout(() => { start(); for (const m of sent) worker.postMessage(m); }, [500, 2000, 8000][n++] ?? 30000); };
  }; start(); return { postMessage(m) { if (!up) sent.push(m); worker.postMessage(m); } };
}
export const TILE = 512, SKY = 2048, PER = 16, SKY_PER = 8, MAGIC = 0x31574c47;
// Shared by all who work on tiles: the ground at a point (33 x 33 heights, 16 m apart, x and z from the tile's corner), a ring cut at a line, a point in rings, random numbers.
export const heightAt = (h, x, z) => { const i = Math.min(Math.max(x / 16 | 0, 0), 31), j = Math.min(Math.max(z / 16 | 0, 0), 31), u = x / 16 - i, v = z / 16 - j, k = j * 33 + i, a = h[k], d = h[k + 34]; return u > v ? a + (h[k + 1] - a) * u + (d - h[k + 1]) * v : a + (h[k + 33] - a) * v + (d - h[k + 33]) * u; };
export const clip = (P, ax, v, s) => { const o = [], n = P.length; for (let i = 0; i < n; i += 2) { const j = (i + 2) % n, da = (P[i + ax] - v) * s, db = (P[j + ax] - v) * s; if (da >= 0) o.push(P[i], P[i + 1]); if (da > 0 && db < 0 || da < 0 && db > 0) { const t = da / (da - db); o.push(P[i] + (P[j] - P[i]) * t, P[i + 1] + (P[j + 1] - P[i + 1]) * t); o[o.length - 2 + ax] = v; } } return o; };
export const inRings = (R, x, z) => { let odd = false; for (const r of R) for (let a = 0, b = r.length - 2; a < r.length; b = a, a += 2) if (r[a + 1] > z !== r[b + 1] > z && x < (r[b] - r[a]) * (z - r[a + 1]) / (r[b + 1] - r[a + 1]) + r[a]) odd = !odd; return odd; };
export const random = s => () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; // 0..1 by a number
const hash = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
export const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; }; // smooth, 0..1 by a place
export const unzip = buf => new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

function open(buf) {
  const u = new Uint8Array(buf), dv = new DataView(u.buffer, u.byteOffset, u.byteLength), at = new Map(); if (u.length < 5 || dv.getUint32(0, true) !== MAGIC) throw new Error('not a world file');
  let o = 5 + 5 * u[4], p = 0, end = 0; for (let i = 0; i < u[4]; i++) { const n = dv.getUint32(6 + 5 * i, true); at.set(u[5 + 5 * i], [o, o + n]); o += n; } if (o !== u.length) throw new Error('world file cut short');
  const r = {
    section(id) { const s = at.get(id); if (s) [p, end] = s; return !!s; },
    done(x) { if (p !== end) throw new Error('world file: section does not add up'); return x; },
    bytes(n) { if (p + n > end) throw new Error('world file: past the end'); return u.slice(p, p += n); },
    ints(n, delta = false) { const a = new Int32Array(n); for (let i = 0, w = 0; i < n; i++) { let v = 0, s = 0, b; do { b = u[p++]; v |= (b & 127) << s; s += 7; } while (b & 128); v = v >>> 1 ^ -(v & 1); a[i] = delta ? w += v : v; } if (p > end) throw new Error('world file: past the end'); return a; },
    floats(n, step, delta) { const a = r.ints(n, delta), f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = a[i] * step; return f; },
    one: () => r.ints(1)[0],
    text(n) { return new TextDecoder().decode(r.bytes(n)); },
  };
  return r;
}
const CELL = 256, sums = a => { const s = new Uint32Array(a.length + 1); for (let i = 0; i < a.length; i++) s[i + 1] = s[i] + a[i]; return s; };
// Polygon i has rings ring0[i] .. ring0[i + 1], the first its outline (counter-clockwise in x, z), the others holes; ring k has points pt0[k] .. pt0[k + 1].
function polygons(r) {
  const n = r.one(), kind = r.bytes(n), ring0 = sums(r.ints(n)), pt0 = sums(r.ints(ring0[n])), P = pt0[ring0[n]], x = r.ints(P, true), z = r.ints(P, true), xz = new Int32Array(P * 2);
  for (let i = 0; i < P; i++) { xz[i * 2] = x[i]; xz[i * 2 + 1] = z[i]; } return { n, kind, ring0, pt0, xz };
}
// Corners of buildings: steps in a frame along the walls (turn[i] / 128 of a right angle), where one of the two numbers is mostly 0. The turn is three shears of
// whole numbers, so it loses nothing. The first corner of a ring counts from the first
// of the ring before, the fourth of four from the other three.
export const shears = turn => { const t = (turn > 64 ? turn - 128 : turn) / 128 * Math.PI / 2; return [Math.round(Math.tan(t / 2) * 4096), Math.round(-Math.sin(t) * 4096)]; };
function corners(r) {
  const n = r.one(), kind = r.bytes(n), ring0 = sums(r.ints(n)), pt0 = sums(r.ints(ring0[n])), P = pt0[ring0[n]], turn = r.ints(n, true), dx = r.ints(P), dz = r.ints(P), xz = new Int32Array(P * 2); let x = 0, z = 0, fx = 0, fz = 0;
  for (let i = 0; i < n; i++) { const [s, c] = shears(turn[i]); for (let q = ring0[i]; q < ring0[i + 1]; q++) for (let a = pt0[q], e = pt0[q + 1], p = a; p < e; p++) { let u = dx[p], v = dz[p]; const o = a * 2;
    if (p === a + 3 && e === a + 4) { x = xz[o] + xz[o + 4] - xz[o + 2]; z = xz[o + 1] + xz[o + 5] - xz[o + 3]; } else { if (p === a) { x = fx; z = fz; } u -= s * v + 2048 >> 12; v -= c * u + 2048 >> 12; u -= s * v + 2048 >> 12; } xz[p * 2] = x += u; xz[p * 2 + 1] = z += v; if (p === a) { fx = x; fz = z; } } }
  return { n, kind, ring0, pt0, xz };
}
const some = (all, pick, get, none) => { let n = 0; for (let i = 0; i < all; i++) if (pick(i)) n++; const v = get(n), f = new Float32Array(all).fill(none); for (let i = 0, k = 0; i < all; i++) if (pick(i)) f[i] = v[k++]; return f; };

// kind: style. top, from: metres above ground (the datum, metres above the sea). wall, one for the edge from each point to the next: 0 hidden, 1 yard, 2 street,
// 3 blind above a lower neighbour, 4 a setback with windows; 3 and 4 begin at `from`. open: metres to the wall across the street in steps of 4, 252 none within 100.
function buildings(r) {
  const b = corners(r), P = b.xz.length / 2; b.top = r.floats(b.n, 0.1); b.ground = r.floats(b.n, 0.1, true); b.year = Uint16Array.from(r.bytes(b.n), y => y && y + 1775); b.floors = r.bytes(b.n);
  b.flags = Uint16Array.from(r.ints(b.n)); b.wall = r.bytes(P); b.from = some(P, i => b.wall[i] > 2, n => r.floats(n, 0.1), 0); b.open = Uint8Array.from(some(P, i => b.wall[i] === 2, n => r.bytes(n), 0), v => v * 4); return r.done(b);
}
export const FLAG = { garage: 1, upper: 2, historic: 4, shops: 8, gable: 16, guessed: 32, surveyed: 64, podium: 128, tank: 256, hang: 512 };

// Roads and walks. Kind + 16: on a deck, with y for each point in metres above the sea (else NaN). Kind + 32: outline drawn from the centre line, as the survey does not show it.
const raised = (r, g) => { const P = g.xz.length / 2, on = new Uint8Array(P); for (let i = 0; i < g.n; i++) if (g.kind[i] & 16) on.fill(1, g.pt0[g.ring0[i]], g.pt0[g.ring0[i + 1]]); g.y = some(P, i => on[i], n => r.floats(n, 0.1, true), NaN); return g; };
// The surface of polygon k of roads, walks or decks: points v = [x, z, y] in steps and metres, tri = three of them each, rim[c] = 1 if the side from tri[c] to the next corner
// is on the polygon's outline. It is cut to cells of 16 m first: a long strip would get triangles from end to end, which miss its slope. ground(x, z) gives y where the file has none.
const halfOf = (P, a, v, s) => P.map(R => { const o = []; for (let i = 0; i < R.length; i++) { const p = R[i], q = R[(i + 1) % R.length], d = (p[a] - v) * s, e = (q[a] - v) * s; if (d >= 0) o.push(p); if (d > 0 && e < 0 || d < 0 && e > 0) { const t = d / (d - e); o.push(p.map((c, n) => n === a ? v : c + (q[n] - c) * t)); } } return o; }).filter(R => R.length > 2);
export function deckMesh(S, k, ground) {
  const all = [], v = [], tri = [], rim = [], C = 256; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let r = S.ring0[k]; r < S.ring0[k + 1]; r++) { const R = []; for (let p = S.pt0[r]; p < S.pt0[r + 1]; p++) { const x = S.xz[p * 2], z = S.xz[p * 2 + 1], y = S.y[p]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); R.push([x, z, Number.isFinite(y) ? y : ground(x, z)]); } all.push(R); }
  for (let i = Math.floor(x0 / C); i * C < x1; i++) { const strip = halfOf(halfOf(all, 0, i * C, 1), 0, i * C + C, -1); for (let j = Math.floor(z0 / C); j * C < z1; j++) {
    const P = halfOf(halfOf(strip, 1, j * C, 1), 1, j * C + C, -1); if (!P.length) continue; const from = v.length, holes = [], next = []; for (const R of P) { const o = v.length - from; if (o) holes.push(o); R.forEach((p, m) => { v.push(p); next.push(o + (m + 1) % R.length); }); }
    const T = earcut(v.slice(from).flatMap(p => [p[0], p[1]]), holes.length ? holes : null), cut = (a, b) => [0, 1].some(q => a[q] === b[q] && (a[q] === (q ? j : i) * C || a[q] === (q ? j : i) * C + C));
    for (let c = 0; c < T.length; c++) { const a = T[c], b = T[c % 3 === 2 ? c - 2 : c + 1]; tri.push(from + a); rim.push((next[a] === b || next[b] === a) && !cut(v[from + a], v[from + b]) ? 1 : 0); }
  } }
  return { v, tri, rim };
}
// The height of such a surface at (x, z) in steps, or NaN beside it.
export function deckY(m, x, z) { for (let q = 0; q < m.tri.length; q += 3) { const a = m.v[m.tri[q]], b = m.v[m.tri[q + 1]], e = m.v[m.tri[q + 2]], d = (b[1] - e[1]) * (a[0] - e[0]) + (e[0] - b[0]) * (a[1] - e[1]), u = ((b[1] - e[1]) * (x - e[0]) + (e[0] - b[0]) * (z - e[1])) / d, w = ((e[1] - a[1]) * (x - e[0]) + (a[0] - e[0]) * (z - e[1])) / d; if (u >= -0.01 && w >= -0.01 && u + w <= 1.01) return u * a[2] + w * b[2] + (1 - u - w) * e[2]; } return NaN; }
// Cuttings: where a road with heights of its own lies lower than the ground, the ground is open. Its surface there, cut along the fold of the ground and where it comes up to it, as triangles by cells of 16 m:
// { first: where those of cell j * 32 + i begin, tri: x z x z x z a b c, height = a x + b z + c, in metres from the tile's corner }, or null. h: heights of the ground.
// t.below, if there (js/worker.js): ax az ay bx bz by of pieces of the lanes: the cutting is open there as well, where a strip of ground lies between two outlines of the survey; way lists these pieces: { R: outline, a, b, d }
export function dig(t, h) { if (t.dug?.below !== t.below || !t.dug) t.dug = { below: t.below, D: cutting(t, h) }; return t.dug.D; } // several jobs ask for the same tile: worked out once
function cutting(t, h) {
  const by = new Map(); let n = 0; const half = f => R => { const l = []; for (let k = 0; k < R.length; k++) { const p = R[k], r = R[(k + 1) % R.length], x = f(p), y = f(r); if (x >= 0) l.push(p); if (x > 0 && y < 0 || x < 0 && y > 0) l.push([p[0] + (r[0] - p[0]) * x / (x - y), p[1] + (r[1] - p[1]) * x / (x - y)]); } return l; };
  const open = (P, a, b, d, i, j, over) => { const X = i * 16, Z = j * 16, q = j * 33 + i, o = h[q], z = h[q + 34]; let some = false; for (const s of [1, -1]) { // the convex P in cell i, j, as far as it lies under the ground
    const u = s > 0 ? (h[q + 1] - o) / 16 : (z - h[q + 33]) / 16, v = s > 0 ? (z - h[q + 1]) / 16 : (h[q + 33] - o) / 16, g = o - u * X - v * Z, deep = p => (u - a) * p[0] + (v - b) * p[1] + g - d, F = half(p => s * (p[0] - X - p[1] + Z))(P), W = half(p => deep(p) + 0.155)(F), R = over && !over(half(p => 0.03 - deep(p))(W), a, b, d) ? W : half(p => deep(p) - 0.03)(F); if (R.length < 3) continue;
    const c = j * 32 + i, l = by.get(c) ?? by.set(c, []).get(c); some = true; for (let k = 2; k < R.length; k++) { l.push(R[0][0], R[0][1], R[k - 1][0], R[k - 1][1], R[k][0], R[k][1], a, b, d); n += 9; } } return some; };
  const done = () => { const first = new Uint32Array(1025), tri = new Float32Array(n); for (let c = 0, o = 0; c < 1024; c++) { const l = by.get(c); if (l) { tri.set(l, o); o += l.length; } first[c + 1] = o; } return { first, tri }; };
  const all = []; // the ground is drawn 15 cm over the land (CURB of streetmesh.js) and would come up through a road at the same height: cut there too, up to 15 cm under the road, but not where another road passes below
  for (const S of [t.roads, t.walks]) for (let k = 0; k < S.n; k++) if (S.kind[k] & 16) { const m = deckMesh(S, k, () => NaN); m.box = [0, 1].map(q => m.v.reduce((b, p) => [Math.min(b[0], p[q]), Math.max(b[1], p[q])], [1e9, -1e9])); m.low = m.v.reduce((y, p) => Math.min(y, p[2]), 1e9); all.push(m); }
  const over = (Q, a, b, d) => Q.length > 0 && [Q.reduce((s, p) => [s[0] + p[0] / Q.length, s[1] + p[1] / Q.length], [0, 0]), ...Q].some(([x, z]) => { const y = a * x + b * z + d - 2; return all.some(m => m.low < y && x * PER >= m.box[0][0] && x * PER <= m.box[0][1] && z * PER >= m.box[1][0] && z * PER <= m.box[1][1] && deckY(m, x * PER, z * PER) < y); });
  for (const m of all) { for (let c = 0; c < m.tri.length; c += 3) {
    const P = [0, 1, 2].map(q => { const [x, z, y] = m.v[m.tri[c + q]]; return [x / PER, z / PER, y]; }), [A, B, C] = P, i = Math.min(Math.max(Math.floor((A[0] + B[0] + C[0]) / 48), 0), 31), j = Math.min(Math.max(Math.floor((A[1] + B[1] + C[1]) / 48), 0), 31), e = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); if (Math.abs(e) < 0.01 || !P.some(p => heightAt(h, p[0], p[1]) > p[2] + 0.05)) continue;
    const a = ((B[2] - A[2]) * (C[1] - A[1]) - (C[2] - A[2]) * (B[1] - A[1])) / e, b = ((C[2] - A[2]) * (B[0] - A[0]) - (B[2] - A[2]) * (C[0] - A[0])) / e; open(e > 0 ? P : [A, C, B], a, b, A[2] - a * A[0] - b * A[1], i, j, over); } }
  if (!n) return null; const D = done(), way = []; if (!t.below?.length) return D;
  for (let k = 0; k < t.below.length; k += 6) { const [ax, az, ay, bx, bz, by_] = t.below.subarray(k, k + 6), l = Math.hypot(bx - ax, bz - az), c = (bx - ax) / l, s = (bz - az) / l, x = (ax + bx) / 2, z = (az + bz) / 2, y = (ay + by_) / 2; if (l < 0.05 || heightAt(h, x, z) < y + 0.3) continue;
    const at = u => Math.abs(floorOf(D, x - s * u, z + c * u) - y); if ([-1.2, 0, 1.2].every(u => at(u) < 0.6) || ![-5, -2.5, 0, 2.5, 5].some(u => at(u) < 1.5)) continue; // open already, or no cutting near
    const f = (by_ - ay) / l, a = f * c, b = f * s, d = ay - a * ax - b * az, P = [[-0.1, -1.2], [l + 0.1, -1.2], [l + 0.1, 1.2], [-0.1, 1.2]].map(([u, v]) => [ax + c * u - s * v, az + s * u + c * v]), I = P.map(p => Math.floor(p[0] / 16)), J = P.map(p => Math.floor(p[1] / 16));
    for (let i = Math.max(0, Math.min(...I)); i <= Math.min(31, Math.max(...I)); i++) for (let j = Math.max(0, Math.min(...J)); j <= Math.min(31, Math.max(...J)); j++) { const R = half(p => p[0] - i * 16)(half(p => i * 16 + 16 - p[0])(half(p => p[1] - j * 16)(half(p => j * 16 + 16 - p[1])(P)))); if (R.length > 2 && open(R, a, b, d, i, j)) { way.push({ R, a, b, d }); dig.used?.add(k); } } }
  return way.length ? Object.assign(done(), { way }) : D;
}
// Its floor at (x, z), or NaN beside it; out: how far beside still counts.
export function floorOf(D, x, z, out = 0.01) {
  const { first, tri: T } = D, S = D.side ??= sides(T), c = Math.min(Math.max(z / 16 | 0, 0), 31) * 32 + Math.min(Math.max(x / 16 | 0, 0), 31); let y = NaN;
  for (let q = first[c], e = first[c + 1]; q < e; q += 9) if (S[q] * x + S[q + 1] * z + S[q + 2] >= -out && S[q + 3] * x + S[q + 4] * z + S[q + 5] >= -out && S[q + 6] * x + S[q + 7] * z + S[q + 8] >= -out) { const v = T[q + 6] * x + T[q + 7] * z + T[q + 8]; if (!(y <= v)) y = v; } return y;
}
// The floor of the second trench behind a cutting D (js/streetmesh.js) in squares of 4 m, 130 x 130 with a rim of one: as low as the lowest road that touches the square, and on where a lane of `below` goes on under the ground beside it
export function trench(D, below, h) {
  floorOf(D, 0, 0); const { first, tri: T, side: S } = D, N = 130, F = new Float32Array(N * N).fill(1e9);
  for (let c = 0; c < 1024; c++) for (let q = first[c]; q < first[c + 1]; q += 9) for (let m = 0; m < 16; m++) { const x = (c & 31) * 16 + (m & 3) * 4, z = (c >> 5) * 16 + (m >> 2) * 4;
    if (Math.max(T[q], T[q + 2], T[q + 4]) <= x || Math.min(T[q], T[q + 2], T[q + 4]) >= x + 4 || Math.max(T[q + 1], T[q + 3], T[q + 5]) <= z || Math.min(T[q + 1], T[q + 3], T[q + 5]) >= z + 4 || [0, 3, 6].some(k => S[q + k] * (x + (S[q + k] > 0 ? 4 : 0)) + S[q + k + 1] * (z + (S[q + k + 1] > 0 ? 4 : 0)) + S[q + k + 2] <= 0)) continue;
    const k = (z / 4 + 1) * N + x / 4 + 1, a = T[q + 6], b = T[q + 7], at = p => a * T[q + p] + b * T[q + p + 1], y = Math.max(Math.min(at(0), at(2), at(4)), a * (x + (a < 0 ? 4 : 0)) + b * (z + (b < 0 ? 4 : 0))) + T[q + 8] - 0.4; if (y < F[k]) F[k] = y; }
  for (let far = 0; far < 3; far++) { const more = []; for (let q = 0; q < (below?.length ?? 0); q += 6) { const [ax, az, ay, bx, bz, by] = below.subarray(q, q + 6), l = Math.hypot(bx - ax, bz - az) || 1, c = (bx - ax) / l, s = (bz - az) / l, n = Math.ceil(l);
      for (let u = 0; u <= n; u++) for (const w of [-1.1, 0, 1.1]) { const x = ax + c * l * u / n - s * w, z = az + s * l * u / n + c * w, y = ay + (by - ay) * u / n - 0.4; if (x < 0 || z < 0 || x >= TILE || z >= TILE || heightAt(h, x, z) < y + 0.7) continue; const k = (Math.floor(z / 4) + 1) * N + Math.floor(x / 4) + 1; if (F[k] > y + 0.1 && [1, -1, N, -N].some(d => Math.abs(F[k + d] - y) < 2.5)) { more.push(k, y); dig.used?.add(q); } } }
    for (let q = 0; q < more.length; q += 2) F[more[q]] = Math.min(F[more[q]], more[q + 1]); }
  return F;
}
const sides = T => { const S = new Float64Array(T.length); for (let q = 0; q < T.length; q += 9) for (let e = 0; e < 3; e++) { const a = q + e * 2, b = q + (e + 1) % 3 * 2, dx = T[b] - T[a], dz = T[b + 1] - T[a + 1], l = Math.hypot(dx, dz) || 1; S[q + e * 3] = -dz / l; S[q + e * 3 + 1] = dx / l; S[q + e * 3 + 2] = (dz * T[a] - dx * T[a + 1]) / l; } return S; }; // metres to the left of each side: n x, n z, c
export function decodeTile(buf) {
  const r = open(buf), t = {}, none = () => ({ n: 0, kind: new Uint8Array(0), ring0: new Uint32Array(1), pt0: new Uint32Array(1), xz: new Int32Array(0) });
  t.buildings = r.section(1) ? buildings(r) : { ...none(), top: new Float32Array(0), ground: new Float32Array(0), year: new Uint16Array(0), floors: new Uint8Array(0), flags: new Uint16Array(0), wall: new Uint8Array(0), from: new Float32Array(0), open: new Uint8Array(0) };
  t.roads = none(); if (r.section(2)) { const g = t.roads = polygons(r); g.edge = r.bytes(g.xz.length / 2); r.done(raised(r, g)); }
  t.walks = none(); if (r.section(3)) t.walks = r.done(raised(r, polygons(r)));
  t.areas = none(); t.areas.level = new Float32Array(0); t.cover = 0; if (r.section(4)) { t.cover = r.one(); const a = t.areas = polygons(r); a.level = some(a.n, i => a.kind[i] === 1, n => r.floats(n, 0.1), 0); r.done(); } // cover: 0 all land, 1 land is areas of kind 8, 2 none
  t.height = new Float32Array(33 * 33); if (r.section(5)) { const v = r.ints(1089), h = new Int32Array(1089); for (let k = 0; k < 1089; k++) h[k] = v[k] + (k % 33 ? h[k - 1] + (k > 32 ? h[k - 33] - h[k - 34] : 0) : k ? h[k - 33] : 0); t.height = Float32Array.from(h, q => q / 10); r.done(); }
  t.trees = { n: 0, x: new Float32Array(0), z: new Float32Array(0), kind: new Uint8Array(0), trunk: new Uint8Array(0) };
  if (r.section(6)) { const n = r.one(), x = r.floats(n, 0.25, true), z = r.floats(n, 0.25, true), k = r.bytes(n); t.trees = r.done({ n, x, z, kind: k.map(v => v >> 4), trunk: k.map(v => (v & 15) * 4) }); } // trunk: inches across, 60 = that and more
  t.decks = none(); if (r.section(7)) { const d = t.decks = polygons(r); d.y = r.floats(d.xz.length / 2, 0.1, true); d.edge0 = sums(r.ints(d.n)); d.edges = r.ints(d.edge0[d.n], true); r.done(); }
  t.lines = { n: 0 }; if (r.section(8)) { const n = r.one(), kind = r.bytes(n), pt0 = sums(r.ints(n)), P = pt0[n], x = r.ints(P, true), z = r.ints(P, true), xz = new Int32Array(P * 2); for (let i = 0; i < P; i++) { xz[i * 2] = x[i]; xz[i * 2 + 1] = z[i]; } t.lines = r.done({ n, kind, pt0, xz }); }
  return t;
}
// The far city: child[c] .. child[c + 1] are the buildings of the 512 m tile c = column + 4 * row, so that it can be left out once that tile is drawn.
export function decodeSky(buf) { const r = open(buf); r.section(2); const child = sums(r.done(r.ints(16))); r.section(1); return { child, ...buildings(r) }; }
// Every 64 m: kind 0 not surveyed (outside the city), 1 land, 2 water, 3 park; cover, low: share built on (0..255) and mean height in metres of what is under 15 m.
export function decodeBase(buf) {
  const r = open(buf); r.section(1); const [x0, z0, step, nx, nz] = r.done(r.ints(5)), n = nx * nz, row = v => { for (let k = 0; k < n; k++) if (k % nx) v[k] += v[k - 1]; else if (k) v[k] += v[k - nx]; return v; };
  r.section(2); const height = Float32Array.from(row(r.ints(n)), q => q / 10), kind = r.bytes(n), cover = r.bytes(n), low = Float32Array.from(r.bytes(n), q => q / 5); return r.done({ x0, z0, step, nx, nz, height, kind, cover, low });
}

// Outside the city there is no survey: water near the city's own water and in the bays, elsewhere made-up hills and towns (New Jersey, Westchester, Nassau).
// Where the city ends on land the bake has given the cells beyond it the height of the city's edge (kind 0, height over 0) and taken the shores from the census: that land goes over into the made-up hills within 400 m.
// tools/build-world.mjs takes the ground of the tiles beyond the limit from here too, so both are one surface.
export function surroundings(b) {
  const { nx, nz, kind } = b, n = nx * nz, far = (from) => { const d = new Float32Array(n).fill(1e6); for (let k = 0; k < n; k++) if (from(kind[k])) d[k] = 0; const go = (k, q, w) => { if (d[q] + w < d[k]) d[k] = d[q] + w; };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (i) go(k, k - 1, 64); if (j) go(k, k - nx, 64); if (i && j) go(k, k - nx - 1, 90); if (j && i < nx - 1) go(k, k - nx + 1, 90); }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; if (i < nx - 1) go(k, k + 1, 64); if (j < nz - 1) go(k, k + nx, 64); if (i < nx - 1 && j < nz - 1) go(k, k + nx + 1, 90); if (j < nz - 1 && i) go(k, k + nx - 1, 90); } return d; };
  const wet = far(k => k === 2), dry = far(k => k === 1 || k === 3), out = new Uint8Array(n);
  for (let k = 0; k < n; k++) { if (kind[k]) continue; const i = k % nx, j = (k - i) / nx, x = b.x0 + i * 64 + 32, z = b.z0 + j * 64 + 32, { lat, lon } = unproject(x, z), sea = lat < 40.585 && lon > -73.99 || lat < 40.5 && lat > 40.455 && lon > -74.24, sound = lat > 40.8 && lon > -73.78 && wet[k] < 2200;
    const edge = b.height[k], on = edge > 0; if (!on && (sea || sound || wet[k] < dry[k] && wet[k] < 750)) { kind[k] = 2; continue; }
    const d = Math.min(on ? wet[k] : wet[k] - 750, dry[k]), rise = Math.min(Math.max(d, 0) / 500, 1), f = 0.6 * noise(i / 28, j / 28) + 0.3 * noise(i / 11 + 9, j / 11) + 0.1 * noise(i / 4, j / 4 + 5); out[k] = 1;
    const y = 3 + rise * (8 + 95 * f * f), t = Math.min(dry[k] / 400, 1), most = 8 * t + 0.06 * Math.max(dry[k] - 400, 0); b.height[k] = on ? edge + Math.max(-most, Math.min(most, (y - edge) * t * t * (3 - 2 * t))) : y; if (on) b.height[k] = Math.min(b.height[k], Math.max(1.5 + 0.08 * wet[k], edge - 0.25 * dry[k])); /* low by the water */ if (on && dry[k] < 500) continue; const town = noise(i / 9 + 40, j / 9) + 0.35 * hash(i, j); if (town > 0.55) { b.cover[k] = Math.min(60 + 110 * (town - 0.55), 120); b.low[k] = 6 + 5 * hash(j, i); }
  }
  for (let k = 0; k < n; k++) if (kind[k] === 2) b.height[k] = -3;
  // Heights at the corners of the cells, and what the shader reads: r park, g built on, b water, a surveyed.
  const corner = new Float32Array((nx + 1) * (nz + 1)), look = new Uint8Array(n * 4), at = (i, j) => b.height[Math.min(Math.max(j, 0), nz - 1) * nx + Math.min(Math.max(i, 0), nx - 1)];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) corner[j * (nx + 1) + i] = (at(i, j) + at(i - 1, j) + at(i, j - 1) + at(i - 1, j - 1)) / 4;
  for (let k = 0; k < n; k++) look.set([kind[k] === 3 ? 255 : out[k] ? 150 : 0, b.cover[k], kind[k] === 2 ? 255 : 0, out[k] ? 0 : 255], k * 4);
  return { corner, look };
}

// The street graph, fields as in plan/world.md 4.2. est: which numbers are a rule and not data: 1 width, 2 height, 4 trimA, 8 lanes, 16 trimB, 32 speed (25 mph).
export function decodeGraph(buf, fix) { // fix: sink() of tubes.js, the road tunnels at their true height
  const r = open(buf); r.section(1); const [n, m, P, letters] = r.ints(4), g = { n, m }; r.done(); r.section(2);
  g.nx = r.floats(n, 1 / 8, true); g.nz = r.floats(n, 1 / 8, true); g.ny = r.floats(n, 0.1, true); g.nflag = r.bytes(n); r.done(); r.section(3);
  g.a = Uint32Array.from(r.ints(m, true)); const db = r.ints(m); g.b = g.a.map((a, i) => a + db[i]); g.id = Uint32Array.from(r.ints(m, true)); g.p0 = sums(r.ints(m));
  g.px = r.floats(P, 1 / 8, true); g.pz = r.floats(P, 1 / 8, true); g.py = r.floats(P, 0.1, true); g.width = r.floats(m, 0.1);
  for (const k of ['lanes', 'park', 'dir', 'level', 'cls', 'speed', 'borough', 'truck', 'bike', 'est']) g[k] = r.bytes(m);
  g.trimA = r.floats(m, 0.1); g.trimB = r.floats(m, 0.1); g.name = Uint16Array.from(r.ints(m)); r.done(); r.section(4); g.names = r.done(r.text(letters)).split('\n');
  fix?.(g); const deg = new Uint32Array(n); for (let e = 0; e < m; e++) { deg[g.a[e]]++; deg[g.b[e]]++; } g.first = sums(deg); const fill = g.first.slice(), out = g.out = new Uint32Array(2 * m); for (let e = 0; e < m; e++) { out[fill[g.a[e]]++] = e; out[fill[g.b[e]]++] = e; }
  g.len = new Float32Array(m); for (let e = 0; e < m; e++) for (let i = g.p0[e] + 1; i < g.p0[e + 1]; i++) g.len[e] += Math.hypot(g.px[i] - g.px[i - 1], g.pz[i] - g.pz[i - 1]);
  // Which edges touch a 256 m cell: cell c = column * rows + row has item[cell0[c]] .. item[cell0[c + 1]]. box: first column, first row, columns, rows.
  const lo = new Int32Array(m * 2), hi = new Int32Array(m * 2), box = g.box = Int32Array.of(1e9, 1e9, -1e9, -1e9);
  for (let e = 0; e < m; e++) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = g.p0[e]; i < g.p0[e + 1]; i++) { x0 = Math.min(x0, g.px[i]); x1 = Math.max(x1, g.px[i]); z0 = Math.min(z0, g.pz[i]); z1 = Math.max(z1, g.pz[i]); }
    lo[e * 2] = Math.floor(x0 / CELL); lo[e * 2 + 1] = Math.floor(z0 / CELL); hi[e * 2] = Math.floor(x1 / CELL); hi[e * 2 + 1] = Math.floor(z1 / CELL); for (const k of [0, 1]) { box[k] = Math.min(box[k], lo[e * 2 + k]); box[2 + k] = Math.max(box[2 + k], hi[e * 2 + k]); } }
  box[2] += 1 - box[0]; box[3] += 1 - box[1]; const each = f => { for (let e = 0; e < m; e++) for (let i = lo[e * 2]; i <= hi[e * 2]; i++) for (let j = lo[e * 2 + 1]; j <= hi[e * 2 + 1]; j++) f((i - box[0]) * box[3] + j - box[1], e); }, count = new Uint32Array(box[2] * box[3]);
  each(c => count[c]++); g.cell0 = sums(count); g.item = new Uint32Array(g.cell0[count.length]); const next = g.cell0.slice(); each((c, e) => { g.item[next[c]++] = e; }); return g;
}
// decodeGraph gives only numbers, typed arrays and the names, so a worker can transfer it. This adds the two functions, on the side that uses it.
export function graphFns(g) {
  // Edges whose 256 m cells come within R of a point, into list. Returns how many.
  const seen = new Uint32Array(g.m), [bx, bz, bw, bh] = g.box; let mark = 0;
  g.near = (x, z, R, list) => { let k = 0; mark++; for (let i = Math.max(bx, Math.floor((x - R) / CELL)), i1 = Math.min(bx + bw - 1, Math.floor((x + R) / CELL)); i <= i1; i++) for (let j = Math.max(bz, Math.floor((z - R) / CELL)), j1 = Math.min(bz + bh - 1, Math.floor((z + R) / CELL)); j <= j1; j++) { const c = (i - bx) * bh + j - bz; for (let q = g.cell0[c]; q < g.cell0[c + 1]; q++) { const e = g.item[q]; if (seen[e] !== mark) { seen[e] = mark; list[k++] = e; } } } return k; };
  // The point s metres along an edge, with the unit direction and the climb in metres per metre.
  g.at = (e, s, o) => { let i = g.p0[e] + 1, l = 0; const last = g.p0[e + 1] - 1; for (; ; i++) { l = Math.hypot(g.px[i] - g.px[i - 1], g.pz[i] - g.pz[i - 1]); if (s <= l || i === last) break; s -= l; }
    o.dx = (g.px[i] - g.px[i - 1]) / l; o.dz = (g.pz[i] - g.pz[i - 1]) / l; o.grade = (g.py[i] - g.py[i - 1]) / l; o.x = g.px[i - 1] + o.dx * s; o.z = g.pz[i - 1] + o.dz * s; o.y = g.py[i - 1] + o.grade * s; return o; };
  return g;
}
