// The ground of one near tile of the city, as typed arrays: roads, everything beside them 15 cm higher, kerbs, quay walls, ramps, tree pits. For js/worker.js and node; no three.js.
// js/streets.js draws it. Every 16 m cell of the terrain is cut into trapezoids along the edges of roads and special grounds, so a piece lies in one plane and carries the frame of its street:
// how far it is across, and how far to either end. Lane lines, crossings, ruts and patches come from that in the shader and turn with the street.
// Vertex: 12 x int16. x y z (1/64 m, x and z from the middle of the tile), what + 32 * seed, normal x z,
//   c (across, 1/64 m), a, b (to the crossings at both ends, 1/32 m), wide (1/64 m), marks (bits, see spec()), turn (of the paving, 1/16384 of a radian; on walls metres above the road * 1024; 16384 on a deck). A kerb of seed 1 is steel, at a corner; a quay of seed 1 is the edge of a beach
import { TILE, PER, deckMesh, dig, floorOf, heightAt, clip, inRings, trench } from './worldfile.js';

export const CURB = 0.15, SIZE = 512, CELL = 16;
export const slopes = h => (x, z) => { const e = CELL / 2, X = Math.min(Math.max(x, e), TILE - e), Z = Math.min(Math.max(z, e), TILE - e), dx = (heightAt(h, X - e, Z) - heightAt(h, X + e, Z)) / CELL, dz = (heightAt(h, X, Z - e) - heightAt(h, X, Z + e)) / CELL, l = Math.hypot(dx, 1, dz); return [dx / l, dz / l]; }; // of the ground: x and z of the normal
export const WHAT = { land: 0, street: 1, field: 2, play: 3, beach: 4, junction: 5, parking: 6, lake: 7, court: 9, pool: 10, track: 11, vacant: 12, marsh: 13, rail: 14, planks: 15, ramp: 16, pit: 17, kerb: 18, quay: 19, under: 20 };
const FOOT = -4, REACH = 6, AREA = { 1: WHAT.lake, 2: 2, 3: 3, 4: 4, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13 }, DX = 0.0071, DZ = 0.0053; // the nudge keeps corners off the cell borders
const HOLE = 0, WATER = 1, ROAD = 2, LAND = 3; // levels, lowest first
// Height of the terrain, as drawn: every cell is two triangles, cut from its corner 0, 0 to 1, 1.
const F32 = new Float32Array(1), I32 = new Int32Array(F32.buffer), half = v => { F32[0] = v; const b = I32[0], e = (b >> 23 & 255) - 112; return e <= 0 ? 0 : b >> 16 & 0x8000 | e << 10 | b >> 13 & 1023; };

// ---------------------------------------------------------------- streets
// What the shader must know of an edge of the graph. A link too short for two crossings gets none. c is counted from the middle of the driving lanes, to the right of a -> b.
// marks: lanes 0-2, how many of them run b -> a 3-5, crossing at a 6-7 and at b 8-9 (1 bars and stop line, 2 two lines and stop line), line beside the lanes left 10, right 11, bike lane 12 (green 13), yellow line 14
const pinched = (g, e) => [g.a[e], g.b[e]].every(v => { for (let k = g.first[v]; k < g.first[v + 1]; k++) { const f = g.out[k]; if (f !== e && g.name[f] === g.name[e] && g.dir[f] !== 3 && g.lanes[f] > 2) return true; } return false; }); // the data gives two lanes to a piece as wide as three, in an avenue of three and more: 7 Av at 46 St
// Motorways and ramps lie side by side with less than their widths between them: each keeps its share of the way to the other. Metres to the left and the right of e; null: free
function shares(g, e) {
  const W = g.width[e] / 2, S = [W, W], o = {}, l = []; if (g.level[e] === 13) return null;
  for (let s = 3; s < g.len[e]; s += 8) { g.at(e, s, o); for (let k = g.near(o.x, o.z, W + 12, l); k--;) { const f = l[k], w = g.width[f] / 2; if (f === e || !g.dir[f] || ![2, 3, 9].includes(g.cls[f]) || g.level[f] === 13 || [g.a[f], g.b[f]].some(n => n === g.a[e] || n === g.b[e])) continue;
    for (let p = g.p0[f]; p < g.p0[f + 1] - 1; p++) { const X = g.px[p + 1] - g.px[p], Z = g.pz[p + 1] - g.pz[p], m = Math.hypot(X, Z), u = ((o.x - g.px[p]) * X + (o.z - g.pz[p]) * Z) / m; if (m < 0.01 || u < 0 || u > m || Math.abs(X * o.dx + Z * o.dz) < 0.95 * m || Math.abs(g.py[p] + (g.py[p + 1] - g.py[p]) * u / m - o.y) > 2.5) continue;
      const d = (g.px[p] + X * u / m - o.x) * -o.dz + (g.pz[p] + Z * u / m - o.z) * o.dx, i = d > 0 ? 1 : 0; if (Math.abs(d) < W + w && Math.abs(d) > 3) S[i] = Math.min(S[i], Math.abs(d) * W / (W + w)); /* nearer: one road twice in the data */ } } }
  return S[0] + S[1] < 2 * W ? S : null;
}
export function spec(g, e) {
  const dir = g.dir[e], cls = g.cls[e], fast = cls === 2 || cls === 9, S = fast && g.width[e] ? shares(g, e) : null, W = S ? S[0] + S[1] : g.width[e] || 9, small = cls !== 1 && cls !== 3 && !fast; let n = Math.min(Math.max(g.lanes[e], dir === 3 && W > 6.5 ? 2 : 1), 7); if (n === 2 && dir !== 3 && cls === 1 && W >= 15 && pinched(g, e)) n = 3; let P = fast || small ? 0 : g.park[e];
  const bike = !fast && !small && [1, 2, 6, 7, 8, 9, 10].includes(g.bike[e]) && W > 9 ? 1.7 : 0; let p = 2.4; if ((W - bike - P * p) / n < 2.8) p = 2; while (n > (dir === 3 ? 2 : 1) && (W - bike - P * p) / n < 2.6) n--; if ((W - bike - P * p) / n < 2.4) P = 0;
  const back = dir === 2, wide = W - bike - P * p, left = P > 1 || P === 1 && back ? p : 0, right = P > 1 || P === 1 && !back ? p : 0, off = (S ? S[1] - S[0] : left - right) / 2 + (bike ? back ? bike / 2 : -bike / 2 : 0); // the middle of the lanes, to the right of the street's
  const split = dir === 1 ? 0 : back ? n : n >> 1, room = g.len[e] - g.trimA[e] - g.trimB[e] > 12, ends = [g.a[e], g.b[e]].map(q => { const m = mark(g, e, q); if (!room) m.kind = 0; return m; }), line = fast || W > 13 || bike > 0;
  return { e, wide, off, skew: ends.map(m => m.skew), marks: n | split << 3 | ends[0].kind << 6 | ends[1].kind << 8 | (line && (left || fast)) << 10 | (line && (right || fast)) << 11 | (bike > 0) << 12 | (bike > 0 && g.bike[e] === 1) << 13 | (dir === 3 && (W > 8.5 && g.lanes[e] > 1 || W > 11)) << 14 };
}
const way = (g, e, node, far = 14) => { // direction in which an edge leaves a node
  const from = g.a[e] === node, k0 = from ? g.p0[e] : g.p0[e + 1] - 1, s = from ? 1 : -1, n = g.p0[e + 1] - g.p0[e]; let k = k0 + s, l = 0; for (let q = 1; q < n; q++) { k = k0 + s * q; l = Math.hypot(g.px[k] - g.px[k0], g.pz[k] - g.pz[k0]); if (l > far) break; } return [(g.px[k] - g.px[k0]) / (l || 1), (g.pz[k] - g.pz[k0]) / (l || 1)]; };
function mark(g, e, node) { // which crossing lies at this end (none where two streets run into one), and how it slants (metres along for each metre across): beside the street that is crossed
  let kind = 0, skew = 0, arms = 0, wide = 0, best = 0, fork = false; const d = way(g, e, node), W = g.width[e];
  for (let k = g.first[node]; k < g.first[node + 1]; k++) { const o = g.out[k]; if (![1, 3, 9].includes(g.cls[o])) continue; arms++; if (o === e) continue; const q = way(g, o, node), across = Math.abs(d[0] * q[1] - d[1] * q[0]); if (d[0] * q[0] + d[1] * q[1] > 0.77) fork = true; if (across < 0.5) continue; wide = Math.max(wide, g.width[o]); if (across * g.width[o] > best) { best = across * g.width[o]; skew = (d[0] * q[0] + d[1] * q[1]) / (d[0] * q[1] - d[1] * q[0]); } }
  if (arms > 2 && best && !fork && (g.cls[e] === 1 || g.cls[e] === 3)) kind = g.nflag[node] & 1 ? 1 : W <= wide + 0.5 ? 2 : 0;
  return { kind, skew: Math.max(-0.8, Math.min(0.8, skew)) };
}
// s along and c across for a point; beyond the ends the first and last piece run on.
function along(g, e, x, z, o) {
  let best = 1e18, l0 = 0; const a = g.p0[e], b = g.p0[e + 1];
  for (let k = a + 1; k < b; k++) { const ax = g.px[k - 1], az = g.pz[k - 1], dx = g.px[k] - ax, dz = g.pz[k] - az, l = Math.hypot(dx, dz); if (!l) continue; const s = ((x - ax) * dx + (z - az) * dz) / l, c = ((z - az) * dx - (x - ax) * dz) / l, q = Math.min(Math.max(s, 0), l), d = (s - q) ** 2 + c * c; if (d < best) { best = d; o.s = l0 + (k === a + 1 && s < 0 || k === b - 1 && s > l ? s : q); o.c = c; } l0 += l; }
  o.len = l0; o.d = best; return o;
}

// A box round a ground, along its longest side: for the lines of courts, fields and parking lots; also for lots.js.
export function box(R) {
  const r = R[0], H = new Map(); for (let a = 0; a < r.length; a += 2) { const b = (a + 2) % r.length, dx = r[b] - r[a], dz = r[b + 1] - r[a + 1], l = Math.hypot(dx, dz); if (l < 0.5) continue; const q = Math.round((Math.atan2(dz, dx) % (Math.PI / 2) + Math.PI / 2) % (Math.PI / 2) * 60), m = H.get(q) ?? [0, dx / l, dz / l]; m[0] += l; H.set(q, m); }
  const [, c, s] = [...H.values()].sort((a, b) => b[0] - a[0])[0] ?? [0, 1, 0]; let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9; for (let a = 0; a < r.length; a += 2) { const u = r[a] * c + r[a + 1] * s, w = r[a + 1] * c - r[a] * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
  return w1 - w0 > u1 - u0 ? { c: -s, s: c, u: (w0 + w1) / 2, w: -(u0 + u1) / 2, hu: (w1 - w0) / 2, hw: (u1 - u0) / 2 } : { c, s, u: (u0 + u1) / 2, w: (w0 + w1) / 2, hu: (u1 - u0) / 2, hw: (w1 - w0) / 2 }; // u along the long side
}

// ---------------------------------------------------------------- one tile
// t: decodeTile(), h: heights of the land, g: the graph with graphFns(), or null: then there is no paint. t.trees kind 255: no tree.
export function streets(t, ti, tj, h, g, pit = dig(t, h), beside) { // pit: the cuttings, see worldfile.js; beside(side, metre): is the cutting open in the next tile too?
  const X0 = ti * TILE, Z0 = tj * TILE, v = [], ix = [], polys = [], cells = Array.from({ length: 1024 }, () => []), walkCells = Array.from({ length: 1024 }, () => []); let n = 0;
  const kerbs = [], winner = new Int16Array(SIZE * SIZE).fill(-1), at = { s: 0, c: 0, len: 0, d: 0 }, BASE = t.cover ? WATER : LAND;
  // Edges run on 1 m over the tile's border, each in its own direction, so that the neighbour's walls and kerbs meet them on the border itself.
  const side = m => m <= 0 ? -1 : m >= TILE ? 1 : 0, rings = (S, i) => Array.from({ length: S.ring0[i + 1] - S.ring0[i] }, (_, k) => {
    const r = Array.from(S.xz.subarray(S.pt0[S.ring0[i] + k] * 2, S.pt0[S.ring0[i] + k + 1] * 2), q => q / PER), n = r.length;
    return r.map((m, q) => { const a = q & 1, o = q ^ 1, s = side(m), t = side(r[o]), off = a ? DZ : DX; if (s) return m + s + off; if (!t) return m + off; // on this border, or on none; else it slides along the other one
      const N = [n - 2, 2].map(d => (q + d) % n).find(b => side(r[b ^ 1]) !== t); return N === undefined ? m + off : m + off + Math.max(-4, Math.min(4, (m - r[N]) / Math.abs(r[o] - r[N ^ 1]))); });
  });
  function add(R, p, into = cells) { // into every cell it touches
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 0; k < R[0].length; k += 2) { x0 = Math.min(x0, R[0][k]); x1 = Math.max(x1, R[0][k]); z0 = Math.min(z0, R[0][k + 1]); z1 = Math.max(z1, R[0][k + 1]); }
    p.rings = R; if (into === cells) { p.k = polys.length; polys.push(p); }
    for (let i = Math.max(0, Math.floor(x0 / CELL)); i < 32 && i * CELL < x1; i++) { const S = []; for (let q of R) { q = clip(q, 0, i * CELL, 1); if (q.length > 4) q = clip(q, 0, (i + 1) * CELL, -1); if (q.length > 4) S.push(q); }
      if (S.length) for (let j = Math.max(0, Math.floor(z0 / CELL)); j < 32 && j * CELL < z1; j++) { const C = []; for (let q of S) { q = clip(q, 1, j * CELL, 1); if (q.length > 4) q = clip(q, 1, (j + 1) * CELL, -1); if (q.length > 4) C.push(q); } if (C.length && (!p.only || p.only(j * 32 + i))) into[j * 32 + i].push({ p, rings: C }); } }
  }
  const { areas: A, walks: K, roads: S } = t;
  for (let i = 0; i < A.n; i++) if (A.kind[i] === 8) add(rings(A, i), { what: 0, level: LAND });
  for (let i = 0; i < A.n; i++) { const w = AREA[A.kind[i]], lake = w === WHAT.lake; if (!w || lake && !(A.level[i] > 0.5) && t.cover) continue; const R = rings(A, i); if (w === WHAT.pool && ti === 0 && tj === -5 && inRings(R, 206, 374)) continue; /* the basin on the terrace in Central Park: js/park.js builds it, on paving */ add(R, { what: w, level: lake ? WATER : LAND, y: A.level[i], frame: lake ? null : box(R) }); }
  for (let i = 0; i < K.n; i++) if (!(K.kind[i] & 16) && [3, 6, 7].includes(K.kind[i] & 15)) { const R = rings(K, i); add(R, { what: WHAT.planks, level: LAND, frame: box(R) }); }
  const earth = polys.filter(p => p.level === LAND && p.what === 0), spans = Array.from({ length: t.decks?.n ?? 0 }, (_, i) => i).filter(i => (t.decks.kind[i] & 15) === 1).map(i => rings(t.decks, i)); // no ballast over water, nor where a bridge carries the track
  for (let i = 0, L = t.lines; i < L.n; i++) if ([0, 2, 4].includes(L.kind[i])) for (let k = L.pt0[i], s0 = 0; k + 1 < L.pt0[i + 1]; k++) { // ballast, a box for each piece
    const ax = L.xz[k * 2] / PER, az = L.xz[k * 2 + 1] / PER, bx = L.xz[k * 2 + 2] / PER, bz = L.xz[k * 2 + 3] / PER, l = Math.hypot(bx - ax, bz - az); if (l < 0.3) continue; const c = (bx - ax) / l, s = (bz - az) / l, e = 0.25, w = 1.9, mx = (ax + bx) / 2, mz = (az + bz) / 2; if (BASE === WATER && !earth.some(p => inRings(p.rings, mx, mz)) || spans.some(r => inRings(r, mx, mz))) { s0 += l; continue; }
    add([[ax - c * e + s * w, az - s * e - c * w, bx + c * e + s * w, bz + s * e - c * w, bx + c * e - s * w, bz + s * e + c * w, ax - c * e - s * w, az - s * e + c * w]], { what: WHAT.rail, level: LAND, frame: { c, s, u: ax * c + az * s - s0 % 600, w: az * c - ax * s, hu: 0, hw: w } }); s0 += l; }
  if (pit) { const inPit = c => pit.first[c + 1] > pit.first[c]; for (let q = 0; q < pit.tri.length; q += 9) add([Array.from(pit.tri.subarray(q, q + 6), (v, k) => v + (k & 1 ? DZ : DX))], { what: 0, level: HOLE }); for (let i = 0; i < K.n; i++) if (!(K.kind[i] & 16) && [0, 1, 4].includes(K.kind[i] & 15)) add(rings(K, i), { what: 0, level: LAND, only: inPit }); } // the ground is open over a cutting, but for the pavements of the streets that cross it
  const deck = []; for (const kind of [3, 5, 4, 0, 1]) for (let i = 0; i < S.n; i++) if ((S.kind[i] & 15) === kind) if (S.kind[i] & 16) deck.push(i); else { const R = rings(S, i), lot = kind === 3 || kind === 5; add(R, { what: kind === 1 ? WHAT.junction : lot ? WHAT.parking : WHAT.street, level: ROAD, edges: [], tally: new Map(), frame: lot ? box(R) : null }); }
  for (let i = 0; i < K.n; i++) if (!(K.kind[i] & 16) && [0, 1, 4].includes(K.kind[i] & 15)) { const R = rings(K, i), f = box(R); add(R, { turn: Math.atan2(f.s, f.c) }, walkCells); }

  // A strip of plain land beside a beach is sand too: the outlines of land and beach differ by a metre or two.
  const shores = polys.filter(p => p.what === WHAT.beach), sandy = (p, x, z) => { if (shores.length && (p ? p.what === 0 && p.level === LAND : BASE === LAND)) for (const b of shores) for (const r of b.rings) for (let a = 0, q = r.length - 2; a < r.length; q = a, a += 2) { const dx = r[a] - r[q], dz = r[a + 1] - r[q + 1], u = Math.min(Math.max(((x - r[q]) * dx + (z - r[q + 1]) * dz) / (dx * dx + dz * dz || 1), 0), 1); if (Math.hypot(x - r[q] - dx * u, z - r[q + 1] - dz * u) < 4) return b; } return p; };

  // Which edges of the graph run through which piece of road.
  const specs = new Map(), sp = e => { let q = specs.get(e); if (!q) specs.set(e, q = spec(g, e)); return q; }, near = [];
  if (g) { const k = g.near(X0 + 256, Z0 + 256, 380, near); near.length = k; for (let q = k; q--;) if (!g.dir[near[q]] || [4, 5, 6, 7].includes(g.cls[near[q]])) near.splice(q, 1); }
  for (const e of near) for (let p = g.p0[e] + 1; p < g.p0[e + 1]; p++) { const ax = g.px[p - 1] - X0, az = g.pz[p - 1] - Z0, dx = g.px[p] - X0 - ax, dz = g.pz[p] - Z0 - az, m = Math.ceil(Math.hypot(dx, dz) / 4);
    for (let q = 0; q < m; q++) { const x = ax + dx * (q + 0.5) / m, z = az + dz * (q + 0.5) / m; const X = Math.min(Math.max(x, 0.2), TILE - 0.2), Z = Math.min(Math.max(z, 0.2), TILE - 0.2), out = Math.max(Math.abs(X - x), Math.abs(Z - z)); if (out > 0.2 && out > g.width[e] / 2 + 2) continue; // a border may run along a road: the strip of it on this side belongs to the line on the other
      for (const c of cells[(Z / CELL | 0) * 32 + (X / CELL | 0)]) if (c.p.edges && !c.p.frame && inRings(c.rings, X, Z)) c.p.tally.set(e, (c.p.tally.get(e) ?? 0) + (g.level[e] !== 13 ? 0.01 : out > 0.2 ? 0.02 : 1)); } }
  const main = e => g.width[e] * (g.cls[e] === 1 ? 1 : 0.5);
  for (const p of polys) if (p.tally?.size) { const E = [...p.tally.keys()], most = Math.max(...p.tally.values()); p.edges = p.what === WHAT.junction ? [E.reduce((a, b) => main(b) > main(a) ? b : a)] : E.filter(e => p.tally.get(e) >= most * 0.05); }
  // Crossings are pieces of their own, from kerb to kerb whatever the pieces of road under them belong to, and only where there is road (win() in sweep).
  const tarred = (x, z) => { if (x < 0 || z < 0 || x >= TILE || z >= TILE) return true; const L = cells[(z / CELL | 0) * 32 + (x / CELL | 0)]; for (let q = L.length; q--;) if (inRings(L[q].rings, x, z)) return L[q].p.level === ROAD; return false; } /* the last one lies on top */, strips = [];
  for (const e of near) { if (g.level[e] !== 13) continue; const q = sp(e), W = g.width[e] / 2; for (const end of [0, 1]) { if (!(q.marks >> (end ? 8 : 6) & 3)) continue;
    const o = g.at(e, end ? g.len[e] - g.trimB[e] - 2.3 : g.trimA[e] + 2.3, {}), x = o.x - X0, z = o.z - Z0; if (x < -30 || z < -30 || x > TILE + 30 || z > TILE + 30) continue;
    const s = q.skew[end], P = (c, l) => [x - o.dz * c + o.dx * (l + s * c), z + o.dx * c + o.dz * (l + s * c)], C = [-1, 1].map(d => { let c = 0; while (c < W + 8 && tarred(...P(c * d, 0))) c += 0.4; return (c < W + 8 ? c + 0.6 : W) * d; }), l = end ? -1 : 1; strips.push([[...P(C[0], -2.6 * l), ...P(C[1], -2.6 * l), ...P(C[1], 3.3 * l), ...P(C[0], 3.3 * l)], { x, z, dx: o.dx, dz: o.dz, s, end, e }]); } }
  for (const [r, o] of strips) add([r], { what: WHAT.street, level: ROAD, edges: [o.e], strip: o });
  // The six numbers after the normal for one piece of ground, at any corner of it.
  const NONE = [0, 0, 0, 0, 0, 0];
  function frame(p, x, z, turn) {
    const f = p?.frame; if (f) return (x, z) => [(z * f.c - x * f.s - f.w) * 64, (x * f.c + z * f.s - f.u) * 32, f.hu * 32, f.hw * 64, 0, turn];
    if (p?.strip) { const { x: ox, z: oz, dx, dz, s, end, e } = p.strip, q = sp(e), rest = g.len[e] - g.trimA[e] - g.trimB[e]; return (x, z) => { const c = (z - oz) * dx - (x - ox) * dz, l = (x - ox) * dx + (z - oz) * dz - s * c, m = 2.3 + (end ? -l : l); return [(c - q.off) * 64, (end ? rest - m : m) * 32, (end ? m : rest - m) * 32, q.wide * 64, q.marks, 0]; }; } // straight on, also where the street bends
    if (!p?.edges?.length) { const o = [0, 0, 0, 0, 0, p?.level === ROAD ? 0 : turn]; return () => o; }
    let e = p.edges[0], d = 1e18; if (p.edges.length > 1) for (const q of p.edges) { along(g, q, x + X0, z + Z0, at); if (at.d < d) { d = at.d; e = q; } }
    const q = sp(e), tA = g.trimA[e], tB = g.trimB[e]; return (x, z) => { along(g, e, x + X0, z + Z0, at); return [(at.c - q.off) * 64, (at.s - tA - q.skew[0] * at.c) * 32, (at.len - tB + q.skew[1] * at.c - at.s) * 32, q.wide * 64, q.marks, 0]; };
  }
  const slope = slopes(h);
  const fit = q => q > 32767 ? 32767 : q < -32768 ? -32768 : Math.round(q);
  const vert = (x, y, z, what, nx, nz, f) => { v.push(fit((x - 256) * 64), fit(y * 64), fit((z - 256) * 64), what, fit(nx * 32767), fit(nz * 32767), fit(f[0]), fit(f[1]), fit(f[2]), fit(f[3]), fit(f[4]), fit(f[5])); return n++; };
  const wall = (ax, az, bx, bz, ya0, ya1, yb0, yb1, what, nx, nz) => { const a = vert(ax, ya0, az, what, nx, nz, NONE), b = vert(bx, yb0, bz, what, nx, nz, NONE), c = vert(bx, yb1, bz, what, nx, nz, [0, 0, 0, 0, 0, (yb1 - yb0) * 1024]), d = vert(ax, ya1, az, what, nx, nz, [0, 0, 0, 0, 0, (ya1 - ya0) * 1024]); ix.push(a, b, c, a, c, d); }; // seen from the right of a -> b
  const lev = p => p ? p.level : BASE, below = (x, z) => heightAt(h, x, z) - 0.6, top = (p, x, z) => p?.what === WHAT.lake ? p.y : heightAt(h, x, z) + (lev(p) === ROAD ? 0 : CURB);
  function step(ax, az, bx, bz, left, right) { // from a to b, with what lies on either side
    const L = lev(left), R = lev(right); if (L === R) { const d = (left?.y ?? 0) - (right?.y ?? 0); /* a river falls in steps of 0.1 m */ if (L === WATER && left?.y && right?.y && d) d < 0 ? step(bx, bz, ax, az, right, left) : wall(ax, az, bx, bz, right.y, left.y, right.y, left.y, WHAT.lake, 0, 0); return; } if (R > L) return step(bx, bz, ax, az, right, left);
    const l = Math.hypot(bx - ax, bz - az); if (l < 0.004) return; const F = Math.floor((ax + bx) / 2 / CELL) - Math.floor((az + bz) / 2 / CELL), fa = ax - az - F * CELL, fb = bx - bz - F * CELL; // the ground is folded along the diagonal of its cell, so the wall's top is too
    if (fa * fb < 0 && Math.min(Math.abs(fa), Math.abs(fb)) > 0.01) { const u = fa / (fa - fb), x = ax + (bx - ax) * u, z = az + (bz - az) * u; step(ax, az, x, z, left, right); return step(x, z, bx, bz, left, right); }
    const nx = (az - bz) / l, nz = (bx - ax) / l, y0 = heightAt(h, ax, az), y1 = heightAt(h, bx, bz);
    if (R === ROAD && L === LAND && pit && floorOf(pit, (ax + bx) / 2 - nx * 0.4, (az + bz) / 2 - nz * 0.4) > -99) return; // no kerb on the hair of ground between a street and the cutting beside it
    if (R === HOLE) { if (L === WATER || l < 0.03 /* no post where two corners all but meet */ || [ax, az].some((v, k) => Math.abs(v - [bx, bz][k]) < 0.05 && (v < 0.05 || v > TILE - 0.05)) /* a hair of ground on the tile's border: the cutting goes on in the next one */) return; const ex = (bx - ax) / l * 0.04, ez = (bz - az) / l * 0.04; [ax, az, bx, bz] = [ax - ex, az - ez, bx + ex, bz + ez]; // so that no slit stays between two faces
      if (L === LAND && !tarred((ax + bx) / 2 - nx * 0.4, (az + bz) / 2 - nz * 0.4)) kerbs.push(ax, az, bx, bz); const up = L === LAND ? CURB : 0, side = s => floorOf(pit, (ax + bx) / 2 + nx * s, (az + bz) / 2 + nz * s), [sx, sz] = [nx * 0.05, nz * 0.05], f = (x, z, y) => { const v = floorOf(pit, x + sx, z + sz, 0.3); return Math.min(v === v ? v - 0.3 : below(x, z), y); }, hang = side(-0.4) === side(-0.4); /* the edge of a street that crosses; else the wall of the cutting */ wall(ax, az, bx, bz, hang ? below(ax, az) : f(ax, az, y0), y0 + up, hang ? below(bx, bz) : f(bx, bz, y1), y1 + up, WHAT.quay, nx, nz); return; }
    if (R === ROAD) { wall(ax, az, bx, bz, y0, y0 + CURB, y1, y1 + CURB, WHAT.kerb + (right.what === WHAT.junction ? 32 : 0), nx, nz); kerbs.push(ax, az, bx, bz); }
    else { const up = L === LAND ? CURB : 0, lake = right?.what === WHAT.lake, d = lake ? right.y - 0.6 : FOOT, rim = lake ? right.y + 0.06 : -1e3; /* land that lies lower than the lake gets a rim, or one would look under the water */ wall(ax, az, bx, bz, Math.min(d, y0), Math.max(y0 + up, rim), Math.min(d, y1), Math.max(y1 + up, rim), WHAT.quay + (sandy(left, (ax + bx) / 2, (az + bz) / 2)?.what === WHAT.beach ? 32 : lake ? 64 : 0), nx, nz); }
  }

  function sweep(ci, cj) {
    const k = cj * 32 + ci, C = cells[k], x0 = ci * CELL, x1 = x0 + CELL, z0 = cj * CELL, z1 = z0 + CELL, E = [], Z = [z0, z1], flat = [], from = n;
    if (!C.length && BASE === WATER) return;
    let turn = 0, most = -1; for (const w of walkCells[k]) { let a = 0; for (const r of w.rings) for (let q = 0, b = r.length - 2; q < r.length; b = q, q += 2) a += r[b] * r[q + 1] - r[q] * r[b + 1]; if (Math.abs(a) > most) { most = Math.abs(a); turn = w.p.turn; } } turn = Math.round((turn % (Math.PI / 2) + Math.PI / 2) % (Math.PI / 2) * 57.3) / 57.3 * 16384;
    // The triangles of a cutting count as one piece, d: into it or out of it. Edges between two of them fall out
    const hole = C.findIndex(c => lev(c.p) === HOLE); if (hole >= 0) { const M = new Map(); for (const c of C) if (lev(c.p) === HOLE) for (const r of c.rings) for (let a = 0; a < r.length; a += 2) { const b = (a + 2) % r.length, up = r[a + 1] > r[b + 1] || r[a + 1] === r[b + 1] && r[a] > r[b], [p, q] = up ? [b, a] : [a, b], key = ((Math.round((r[p] - x0) * 128) * 4096 + Math.round((r[p + 1] - z0) * 128)) * 4096 + Math.round((r[q] - x0) * 128)) * 4096 + Math.round((r[q + 1] - z0) * 128), o = M.get(key); if (o) o.d += up ? -1 : 1; else M.set(key, { ax: r[p], az: r[p + 1], bx: r[q], bz: r[q + 1], d: up ? -1 : 1 }); }
      for (const { ax, az, bx, bz, d } of M.values()) if (d) { if (az === bz) { if (ax !== bx && az > z0 && az < z1) flat.push(az); continue; } E.push({ ax, az, bz, q: hole, m: (bx - ax) / (bz - az), d }); Z.push(az, bz); } }
    C.forEach((c, q) => { if (lev(c.p) !== HOLE) for (const r of c.rings) for (let a = 0; a < r.length; a += 2) { const b = (a + 2) % r.length; let ax = r[a], az = r[a + 1], bx = r[b], bz = r[b + 1]; if (az === bz) { if (ax !== bx && az > z0 && az < z1) flat.push(az); continue; } if (az > bz) [ax, az, bx, bz] = [bx, bz, ax, az]; E.push({ ax, az, bz, q, m: (bx - ax) / (bz - az) }); Z.push(az, bz); } });
    E.push({ ax: x0, az: z0, bz: z1, q: -1, m: 1 }); // the fold of the terrain
    for (let a = 0; a < E.length; a++) for (let b = a + 1; b < E.length; b++) { const p = E[a], q = E[b], lo = Math.max(p.az, q.az), hi = Math.min(p.bz, q.bz); if (hi - lo < 1e-3) continue; const d0 = p.ax + p.m * (lo - p.az) - q.ax - q.m * (lo - q.az), d1 = p.ax + p.m * (hi - p.az) - q.ax - q.m * (hi - q.az); if (d0 * d1 < 0 && Math.abs(d0) > 2e-3 && Math.abs(d1) > 2e-3) Z.push(lo + (hi - lo) * d0 / (d0 - d1)); }
    Z.sort((a, b) => a - b); const on = []; let open = [], last = null;
    const X = (e, z) => e === -1 ? x0 : e === -2 ? x1 : Math.min(Math.max(E[e].ax + E[e].m * (z - E[e].az), x0), x1), poly = w => w < 0 ? null : C[w].p;
    const close = s => { let p = poly(s.w); if (s.wall) return step(X(s.l, s.z0), s.z0, X(s.l, s.z1), s.z1, p, poly(s.r)); // down the page, the east side is on the left
      for (let r = Math.max(0, Math.ceil(s.z0 - 0.5)); r < SIZE && r + 0.5 < s.z1; r++) { const z = r + 0.5, a = X(s.l, z), b = X(s.r, z); for (let q = Math.max(0, Math.ceil(a - 0.5)); q < SIZE && q + 0.5 < b; q++) winner[r * SIZE + q] = p ? p.k : -1; }
      const lake = p?.what === WHAT.lake; if (lev(p) === WATER && !lake || lev(p) === HOLE) return; const a0 = X(s.l, s.z0), b0 = X(s.r, s.z0), a1 = X(s.l, s.z1), b1 = X(s.r, s.z1);
      p = sandy(p, (a0 + b0 + a1 + b1) / 4, (s.z0 + s.z1) / 2); const f = frame(p, (a0 + b0 + a1 + b1) / 4, (s.z0 + s.z1) / 2, turn), w = (p?.what ?? 0) + 32 * ((p?.edges?.length ? p.edges[0] : p?.k ?? 0) * 37 % 1000), c = (x, z) => vert(x, top(p, x, z), z, w, ...(lake ? [0, 0] : slope(x, z)), f(x, z));
      const wide0 = b0 - a0 > 1e-3, wide1 = b1 - a1 > 1e-3, A = c(a0, s.z0), B = wide0 ? c(b0, s.z0) : A, D = c(a1, s.z1), G = wide1 ? c(b1, s.z1) : D; if (wide0) ix.push(A, D, B); if (wide1) ix.push(B, D, G);
    };
    for (let i = 0; i + 1 < Z.length; i++) {
      const a = Z[i], b = Z[i + 1]; if (b - a < 2e-3) { Z[i + 1] = a; continue; } const m = (a + b) / 2, live = []; E.forEach((e, q) => { if (e.az < m && e.bz > m) live.push([e.ax + e.m * (m - e.az), q]); }); live.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      let spans = [], l = -1, lx = x0, deep = 0; on.length = 0; const flip = q => { const i = on.indexOf(q); if (i < 0) on.push(q); else on.splice(i, 1); }, win = () => { let w = -1, s = -1; for (const q of on) if (C[q].p.strip) { if (s < 0 || C[q].p.k > C[s].p.k) s = q; } else if (w < 0 || C[q].p.k > C[w].p.k) w = q; return s >= 0 && lev(poly(w)) === ROAD ? s : w; };
      const end = (r, x) => { if (x - lx > 2e-3) { spans.push({ l, r, w: win(), z0: a, z1: b, x: lx, X: x }); l = r; lx = x; } };
      for (const [x, e] of live) { end(e, x); const { q, d } = E[e]; if (d) { const was = deep; deep += d; if (!was !== !deep) flip(q); } else if (q >= 0) flip(q); } if (x1 - lx > 2e-3) end(-2, x1); else if (spans.length) spans.at(-1).r = -2; else continue;
      for (let q = 1; q + 1 < spans.length; q++) { const s = spans[q]; if (s.X - s.x < 0.35 && lev(poly(s.w)) === LAND && lev(poly(spans[q - 1].w)) === ROAD && lev(poly(spans[q + 1].w)) === ROAD) s.w = spans[q - 1].w; } // cracks between pieces of road
      const join = []; for (const s of spans) { const o = join.at(-1); if (o && o.w === s.w && E[s.l]?.q !== -1) { o.r = s.r; o.X = s.X; } else join.push(s); } spans = join;
      const all = [...spans]; for (let q = 1; q < spans.length; q++) if (lev(poly(spans[q - 1].w)) !== lev(poly(spans[q].w))) all.push({ wall: true, l: spans[q].l, r: spans[q - 1].w, w: spans[q].w, z0: a, z1: b }); // r: what lies west of it
      if (last && flat.some(z => Math.abs(z - a) < 3e-3)) { const cut = [...new Set([...last, ...spans].flatMap(s => [X(s.l, a), X(s.r, a)]))].sort((p, q) => p - q), who = (L, x) => L.find(s => X(s.l, a) <= x && X(s.r, a) >= x); for (let q = 1; q < cut.length; q++) { const x = (cut[q - 1] + cut[q]) / 2, u = who(last, x), d = who(spans, x); if (u && d && cut[q] - cut[q - 1] > 2e-3) step(cut[q - 1], a, cut[q], a, poly(u.w), poly(d.w)); } }
      const next = []; for (const s of all) { const q = open.findIndex(o => o.l === s.l && o.r === s.r && o.w === s.w && !o.wall === !s.wall); if (q >= 0) { const [o] = open.splice(q, 1); o.z1 = b; next.push(o); } else next.push(s); } open.forEach(close); open = next; last = spans;
    }
    open.forEach(close);
    if (n - from > 8) { // seen through hairline cracks between pieces; beside water and cuttings in strips of 2 m, a metre away from them
      const c = (x, z) => vert(x, heightAt(h, x, z) - 0.12, z, WHAT.under, 0, 0, NONE), lay = (x0, z0, x1, z1) => { const a = c(x0, z0), b = c(x1, z0), d = c(x0, z1), e = c(x1, z1); ix.push(a, d, e, a, e, b); };
      if (BASE === LAND && !C.some(c => lev(c.p) === WATER || lev(c.p) === HOLE)) lay(x0, z0, x1, z1); else {
        const firm = (x, z) => { for (let j = Math.max(z0, z - 1); j < Math.min(z1, z + 3); j++) for (let i = Math.max(x0, x - 1); i < Math.min(x1, x + 3); i++) { const p = winner[j * SIZE + i], l = p < 0 ? BASE : polys[p].level; if (l === WATER || l === HOLE) return false; } return true; };
        for (let z = z0; z < z1; z += 2) for (let x = x0, s = -1; x <= x1; x += 2) { const f = x < x1 && firm(x, z); if (f && s < 0) s = x; else if (!f && s >= 0) { lay(s, z, x, z + 2); s = -1; } }
      }
    }
  }
  const cell = new Uint32Array(1025); for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) { sweep(i, j); cell[j * 32 + i + 1] = ix.length; } // where the triangles of each cell end

  // Skirts: the ground of the tile beside this one may be the coarse one, so the edge hangs down.
  const cw = k => { const p = winner[k]; return p < 0 ? BASE : polys[p].level; }, open_ = l => l === WATER || l === HOLE;
  for (let s = 0; s < 4; s++) for (let i = 0, by = pit ? 1 : CELL; i < TILE / by; i++) { const a = i * by, b = a + by, m = a + by / 2 | 0, l = cw(s === 0 ? m : s === 1 ? m * SIZE + SIZE - 1 : s === 2 ? (SIZE - 1) * SIZE + m : m * SIZE), at = (d, y = s === 0 ? floorOf(pit, m + 0.5, d) : s === 1 ? floorOf(pit, TILE - d, m + 0.5) : s === 2 ? floorOf(pit, m + 0.5, TILE - d) : floorOf(pit, d, m + 0.5)) => y === y, end = pit && beside && at(0.03) && !beside(s, m + 0.5); if (open_(l) && !end) continue; const [ax, az, bx, bz] = s === 0 ? [b, 0, a, 0] : s === 1 ? [TILE, b, TILE, a] : s === 2 ? [a, TILE, b, TILE] : [0, a, 0, b], y0 = heightAt(h, ax, az), y1 = heightAt(h, bx, bz), [ix_, iz_] = end ? [[0, -0.03, 0, 0.03][s], [0.03, 0, -0.03, 0][s]] : [0, 0]; wall(ax + ix_, az + iz_, bx + ix_, bz + iz_, y0 - 12, y0, y1 - 12, y1, ...end ? [WHAT.quay, [0, -1, 0, 1][s], [1, 0, -1, 0][s]] /* it ends at the border: its wall */ : [WHAT.under, 0, 0]); }

  // Roads and pavements on decks have heights of their own; deckMesh() cuts them every 16 m. 16384 in the last number tells the shader: no kerb map here.
  const raised = (S, i, p, up) => { const m = deckMesh(S, i, (x, z) => heightAt(h, x / PER, z / PER)), V = m.v.map(q => [q[0] / PER, q[2] + up, q[1] / PER]), w = p.what + 32 * ((p.edges?.[0] ?? i) * 37 % 1000);
    for (let c = 0; c < m.tri.length; c += 3) { let [A, B, C] = [0, 1, 2].map(q => V[m.tri[c + q]]); const f = frame(p, (A[0] + B[0] + C[0]) / 3, (A[2] + B[2] + C[2]) / 3, 0), put = q => { const e = f(q[0], q[2]).slice(); e[5] = 16384; return vert(q[0], q[1], q[2], w, 0, 0, e); }, a = put(A), b = put(B), d = put(C), D = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]); D > 0 ? ix.push(a, b, d) : ix.push(a, d, b);
      if (up) for (let q = 0; q < 3; q++) if (m.rim[c + q]) { let P = V[m.tri[c + q]], Q = V[m.tri[c + (q + 1) % 3]]; if (D > 0) [P, Q] = [Q, P]; const l = Math.hypot(Q[0] - P[0], Q[2] - P[2]); if (l > 0.01) wall(P[0], P[2], Q[0], Q[2], P[1] - up, P[1], Q[1] - up, Q[1], WHAT.kerb, (P[2] - Q[2]) / l, (Q[0] - P[0]) / l); } } };
  const mid = []; if (deck.length) for (const e of near) for (let k = g.p0[e] + 1; k < g.p0[e + 1]; k++) for (let q = 0.1; q < 1; q += 0.2) mid.push(e, g.px[k - 1] + (g.px[k] - g.px[k - 1]) * q - X0, g.pz[k - 1] + (g.pz[k] - g.pz[k - 1]) * q - Z0);
  for (const i of deck) {
    const p = { edges: [], what: (S.kind[i] & 15) === 1 ? WHAT.junction : WHAT.street, level: ROAD }, F = rings(S, i), seen = new Map(); let most = 0; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 0; k < F[0].length; k += 2) { x0 = Math.min(x0, F[0][k]); x1 = Math.max(x1, F[0][k]); z0 = Math.min(z0, F[0][k + 1]); z1 = Math.max(z1, F[0][k + 1]); }
    for (let k = 0; k < mid.length; k += 3) if (mid[k + 1] >= x0 && mid[k + 1] <= x1 && mid[k + 2] >= z0 && mid[k + 2] <= z1 && inRings(F, mid[k + 1], mid[k + 2])) { const e = mid[k], c = (seen.get(e) ?? 0) + (g.level[e] === 13 ? 0.1 : 1); seen.set(e, c); most = Math.max(most, c); }
    p.edges = [...seen.keys()].filter(e => seen.get(e) > most * 0.2); raised(S, i, p, 0);
  }
  // Behind and under what one sees of a cutting stands a second trench without a gap, in squares of 4 m: outlines leave hairs, walls and ground and neighbouring roads of two heights do not quite meet, and through that one saw the sky.
  if (pit) { const N = 130, F = trench(pit, t.below, h), dark = [0, 0, 0, 0, 0, 16384];
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) { const k = (j + 1) * N + i + 1, y = F[k], x = i * 4, z = j * 4; if (y > 1e8) continue; const a = [[0, 0], [4, 0], [0, 4], [4, 4]].map(([u, w]) => vert(x + u, y, z + w, WHAT.junction, 0, 0, dark)); ix.push(a[0], a[2], a[1], a[1], a[2], a[3]);
      for (const [d, ax, az, bx, bz, nx, nz, rim] of [[-1, 0, 4, 0, 0, 1, 0, !i], [1, 4, 0, 4, 4, -1, 0, i === 127], [-N, 0, 0, 4, 0, 0, 1, !j], [N, 4, 4, 0, 4, 0, -1, j === 127]]) { const A = [x + ax, z + az], B = [x + bx, z + bz], o = F[k + d], up = o > 1e8 ? [heightAt(h, ...A) - 0.05, heightAt(h, ...B) - 0.05] : [o, o];
        if (rim) wall(...B, ...A, y - 12, y, y - 12, y, WHAT.quay, -nx, -nz); /* the next tile may lie lower, or be whole */ if ((!rim || beside && ![0.5, 1.5, 2.5, 3.5].some(m => beside(d === -N ? 0 : d === 1 ? 1 : d === N ? 2 : 3, (d === 1 || d === -1 ? z : x) + m))) && (up[0] > y || up[1] > y)) wall(...A, ...B, y, Math.max(y, up[0]), y, Math.max(y, up[1]), WHAT.quay, nx, nz); } } }
  for (const { R, a, b, d } of pit?.way ?? []) { const q = R.map(([x, z]) => vert(x, a * x + b * z + d - 0.04, z, WHAT.junction, 0, 0, [0, 0, 0, 0, 0, 16384])); for (let k = 2; k < q.length; k++) ix.push(q[0], q[k], q[k - 1]); } // where a lane runs beside the outlines
  for (let i = 0; i < K.n; i++) if (K.kind[i] & 16) raised(K, i, { what: [3, 6, 7].includes(K.kind[i] & 15) ? WHAT.planks : WHAT.land, level: LAND, frame: [3, 6, 7].includes(K.kind[i] & 15) ? box(rings(K, i)) : null }, CURB);

  // ---- metres to the kerb (+ beside the road, - on it) and into the pavement (+ on it, - in yards), exact at the middle of every texel: straight lines stay straight when the card blends them.
  const inWalk = new Uint8Array(SIZE * SIZE), D = new Float32Array(SIZE * SIZE * 2).fill(REACH), cellOf = (x, z) => Math.min(Math.max(z / CELL | 0, 0), 31) * 32 + Math.min(Math.max(x / CELL | 0, 0), 31);
  const walkAt = (x, z) => walkCells[cellOf(x, z)].some(c => inRings(c.rings, x, z)), roadAt = (x, z) => cells[cellOf(x, z)].some(c => c.p.level === ROAD && inRings(c.rings, x, z));
  const stamp = (ax, az, bx, bz, ch) => { const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, q0 = Math.max(0, Math.floor(Math.min(ax, bx) - REACH)), q1 = Math.min(SIZE - 1, Math.max(ax, bx) + REACH), r1 = Math.min(SIZE - 1, Math.max(az, bz) + REACH); for (let r = Math.max(0, Math.floor(Math.min(az, bz) - REACH)); r <= r1; r++) for (let q = q0; q <= q1; q++) { const x = q + 0.5 - ax, z = r + 0.5 - az, s = Math.min(Math.max((x * dx + z * dz) / L, 0), 1), d = Math.sqrt((x - dx * s) ** 2 + (z - dz * s) ** 2), k = (r * SIZE + q) * 2 + ch; if (d < D[k]) D[k] = d; } };
  for (let k = 0; k < kerbs.length; k += 4) stamp(kerbs[k], kerbs[k + 1], kerbs[k + 2], kerbs[k + 3], 0);
  for (const p of new Set(walkCells.flatMap(c => c.map(q => q.p)))) for (const r of p.rings) for (let a = 0; a < r.length; a += 2) {
    const b = (a + 2) % r.length, ax = r[a], az = r[a + 1], bx = r[b], bz = r[b + 1], l = Math.hypot(bx - ax, bz - az); if (l < 0.02) continue; const m = Math.ceil(l / 6), nx = (bz - az) / l, nz = (ax - bx) / l; // out of it
    for (let q = 0; q < m; q++) { const f = (q + 0.5) / m, x = ax + (bx - ax) * f, z = az + (bz - az) * f; if (x < 0 || z < 0 || x > TILE || z > TILE || roadAt(x + nx * 0.7, z + nz * 0.7) || roadAt(x + nx * 0.06, z + nz * 0.06) || walkAt(x + nx * 0.08, z + nz * 0.08)) continue; stamp(ax + (bx - ax) * q / m, az + (bz - az) * q / m, ax + (bx - ax) * (q + 1) / m, az + (bz - az) * (q + 1) / m, 1); }
  }
  for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) { const W = walkCells[j * 32 + i]; if (W.length) for (let r = j * 16; r < j * 16 + 16; r++) for (let q = i * 16; q < i * 16 + 16; q++) if (W.some(c => inRings(c.rings, q + 0.5, r + 0.5))) inWalk[r * SIZE + q] = 1; }
  const kerb = new Uint16Array(SIZE * SIZE * 2), rim = new Int8Array(SIZE * SIZE), kind = new Uint8Array(SIZE * SIZE);
  for (let k = 0; k < SIZE * SIZE; k++) {
    const l = cw(k), road = l === ROAD || l === HOLE, edge = D[k * 2], walk = inWalk[k] || !road && edge < 0.75 && (inWalk[k + 1] || inWalk[k - 1] || inWalk[k + SIZE] || inWalk[k - SIZE]); // a sliver between pavement and kerb belongs to the pavement
    kerb[k * 2] = half(road ? -edge : edge); rim[k] = Math.min(127, Math.round(edge * 32)) * (road ? -1 : 1) || (road ? 0 : 1); kerb[k * 2 + 1] = half(road || walk ? D[k * 2 + 1] : -D[k * 2 + 1]);
    const w = winner[k] < 0 ? 0 : polys[winner[k]].what; kind[k] = road ? 1 : l === WATER ? 4 : walk ? 2 : w === WHAT.field || w === WHAT.marsh ? 3 : w && w !== WHAT.vacant && w !== WHAT.rail ? 5 : 0; // 0: the coloured map of worker.js knows more
  }

  // ---- small things laid 1 cm above the pavement: tree pits, and ramps with their yellow plates where a crossing meets the kerb
  const T = t.trees, LAY = CURB + 0.012;
  for (let i = 0; i < T.n; i++) { const x = T.x[i], z = T.z[i], k = Math.min(511, z | 0) * SIZE + Math.min(511, x | 0); if (T.kind[i] === 255 || !inWalk[k] || cw(k) === ROAD || D[k * 2] < 0.5 || x < 1 || z < 1 || x > 511 || z > 511) continue; const W = walkCells[cellOf(x, z)].find(c => inRings(c.rings, x, z)); if (!W) continue;
    const c = Math.cos(W.p.turn), s = Math.sin(W.p.turn), H = Math.min(0.72, D[k * 2] - 0.08), F = 0.72 / H, q = (u, w) => { const X = x + u * c - w * s, Z = z + u * s + w * c; return vert(X, heightAt(h, X, Z) + LAY, Z, WHAT.pit + 32 * (i * 37 % 1000), ...slope(X, Z), [w * F * 64, u * F * 32, 23, 46, 0, 0]); }, a = q(-H, -H), b = q(H, -H), d = q(-H, H), e = q(H, H); ix.push(a, d, b, b, d, e); }
  let ramps = 0; for (const [e, q] of specs) { along(g, e, 0, 0, at); const len = at.len, wide = g.width[e] / 2; // ponytail: a street that lies in no piece of road of this tile has no ramps here
    for (const end of [0, 1]) { if (!(q.marks >> (end ? 8 : 6) & 3)) continue; const s = end ? len - g.trimB[e] - 2.3 : g.trimA[e] + 2.3, o = {}; if (s < 0 || s > len) continue; g.at(e, s, o); const sx = -o.dz + o.dx * q.skew[end], sz = o.dx + o.dz * q.skew[end], sl = Math.hypot(sx, sz);
      for (const side of [-1, 1]) { const ux = sx / sl * side, uz = sz / sl * side, W = []; // u: over the kerb, w = (-uz, ux): along it
        for (let m = -2; m <= 2; m++) { const px = o.x - X0 - uz * m * 0.62, pz = o.z - Z0 + ux * m * 0.62, on = d => roadAt(px + ux * d, pz + uz * d); let lo = wide * sl - 2, hi = 0; if (!on(lo)) break; for (let d = lo; d < wide * sl + 7; d += 0.5) if (!on(d)) { lo = d - 0.5; hi = d; break; } if (!hi) break; for (let r = 0; r < 7; r++) { const c = (lo + hi) / 2; on(c) ? lo = c : hi = c; } W.push([px + ux * hi, pz + uz * hi, m * 0.62]); }
        if (W.length < 5 || !walkAt(W[2][0] + ux * 1.2, W[2][1] + uz * 1.2) || W.some(p => p[0] < 0 || p[1] < 0 || p[0] > TILE || p[1] > TILE) || Math.abs((W[0][0] - W[4][0]) * ux + (W[0][1] - W[4][1]) * uz) > 1.6) continue;
        const row = (d, k) => W.map(p => { const q = p[2] * (1 - k), x = p[0] + ux * d + uz * q, z = p[1] + uz * d - ux * q; return vert(x, heightAt(h, x, z) + LAY, z, WHAT.ramp, ...slope(x, z), [p[2] * k * 64, d * 32, ux * 16384, 0, 0, uz * 16384]); }), a = row(0.01, 1), b = row(1.5, 0.685); ramps++;
        for (let m = 0; m < 4; m++) ix.push(a[m], a[m + 1], b[m], a[m + 1], b[m + 1], b[m]); } } }
  const lake = [], land = [], at_ = new Uint32Array(1025); for (let k = 0, c = 0; k < ix.length; k += 3) { while (c < 1024 && k >= cell[c + 1]) at_[++c] = land.length; ((v[ix[k] * 12 + 3] & 31) === WHAT.lake ? lake : land).push(ix[k], ix[k + 1], ix[k + 2]); if (k + 3 >= ix.length) while (c < 1024) at_[++c] = land.length; } // lake: from this place in the index on it is lakes
  return { data: new Int16Array(v), index: new (n > 65535 ? Uint32Array : Uint16Array)(land.concat(lake)), lake: land.length, cell: at_, kerb, edge: rim, kind, ramps, painted: !!g };
}
// The pools of light under the street lamps, a map of 256 x 256 for one tile, its outermost points on the tile's edges, so that two tiles meet without a step. L: x and z from the tile's corner, height over the ground; lamps beyond the edge count too.
export function lampMap(L) {
  const S = 256, k = (S - 1) / TILE, R = Math.ceil(22 * k), d = new Float32Array(S * S);
  for (let i = 0; i < L.length; i += 3) { const x = L[i] * k, z = L[i + 1] * k, h = Math.max(L[i + 2], 3) * k; for (let r = Math.max(0, Math.ceil(z - R)); r <= Math.min(S - 1, z + R); r++) for (let q = Math.max(0, Math.ceil(x - R)); q <= Math.min(S - 1, x + R); q++) { const e = (q - x) ** 2 + (r - z) ** 2; d[r * S + q] += Math.max(0, 1 - e / (R * R)) * h ** 3 / (h * h + e) ** 1.5; } }
  return Uint8Array.from(d, v => 255 * (1 - Math.exp(-0.7 * v)));
}
