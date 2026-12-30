// Trees and park furniture of one tile of the city, made by js/worker.js from the tile's own data. No three.js, no DOM: node runs it too.
//   green(tile, i, j, height, near) -> { n, data, cell0, low, high, near: { maps, posts, crowns, items: { lamp, bench, ...: { v, at } } } }
// Tree: 4 x uint16: x * 16 | kind << 13, (y + 64) * 16, z * 16 | park << 13, size | seed << 8. Sorted by cell of 128 m, in a cell by seed: a far cell draws only the first of them.
// items: v: x, y, z, seed, kind, turn, scale each, x and z from the tile's corner; at: where each square of 32 m begins in it. lawn: 1 for each 8 m with something green.
import { TILE, PER, dig, floorOf, noise, random } from './worldfile.js'; import { lanesOf, drives } from './lanes.js';
export const CELLS = 4, SQUARES = 16, KERB = 0.15, SHAPE = [[8.2, 3.1, 3.3], [8.8, 2.1, 2.7], [9, 3.3, 3.1], [15, 6, 3.8], [17, 6.8, 5.2], [10.5, 5.2, 2.8]], GIRTH = [1, 1, 1, 2, 1.9, 1.9]; // KERB: land over the terrain (streets.js). SHAPE: top, reach, fork of SHAPES in foliage.js
const stretchOf = seed => 0.92 + 0.18 * (seed * 7 % 256) / 255, sizeOf = b => 0.25 + b / 128; // 0.25 .. 2.24
export const unpack = (d, o, t) => { const s = d[o + 3]; t.x = (d[o] & 8191) / 16; t.kind = d[o] >> 13; t.y = d[o + 1] / 16 - 64; t.z = (d[o + 2] & 8191) / 16; t.park = d[o + 2] >> 13 & 1; t.scale = sizeOf(s & 255); t.seed = (s >> 8) / 256; t.stretch = stretchOf(s >> 8); return t; };
const N = 33, S = TILE, { abs, floor, min, max, hypot, PI } = Math, clamp = (v, a, b) => v < a ? a : v > b ? b : v, smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
export const heightAt = (h, x, z) => { const i = clamp(floor(x / 16), 0, N - 2), j = clamp(floor(z / 16), 0, N - 2), u = clamp(x / 16 - i, 0, 1), v = clamp(z / 16 - j, 0, 1), k = j * N + i, a = h[k], d = h[k + N + 1]; return u > v ? a + (h[k + 1] - a) * u + (d - h[k + 1]) * v : a + (h[k + N] - a) * v + (d - h[k + N]) * u; }; // as in worldfile.js, but held to its rim outside the tile

// What a square metre is: 0 yard, then these.
const PAVED = 1, HOUSE = 2, WET = 3, LAWN = 4, WOOD = 5, FIELD = 6, GRAVES = 7, MARSH = 8, BEACH = 9, WILD = 10, PLAY = 11, COURT = 12;
const OF = { 0: LAWN, 1: WET, 2: FIELD, 3: PLAY, 4: BEACH, 5: GRAVES, 6: WOOD, 8: 0, 9: COURT, 10: PAVED, 11: PAVED, 12: WILD, 13: MARSH }, isGreen = c => c >= LAWN && c <= WILD && c !== BEACH;

function paint(map, P, i, c) { // even-odd, by rows through the middle of each square metre
  const a = P.pt0[P.ring0[i]], b = P.pt0[P.ring0[i + 1]]; let lo = 1e9, hi = -1e9; for (let k = a; k < b; k++) { lo = min(lo, P.xz[k * 2 + 1]); hi = max(hi, P.xz[k * 2 + 1]); }
  const r0 = clamp(floor(lo / PER), 0, S - 1), rows = []; for (let r = r0; r <= clamp(floor(hi / PER), 0, S - 1); r++) rows.push([]);
  for (let r = P.ring0[i]; r < P.ring0[i + 1]; r++) for (let p = P.pt0[r], e = P.pt0[r + 1], q = e - 1; p < e; q = p++) {
    let x0 = P.xz[q * 2] / PER, z0 = P.xz[q * 2 + 1] / PER, x1 = P.xz[p * 2] / PER, z1 = P.xz[p * 2 + 1] / PER; if (z0 > z1) [x0, z0, x1, z1] = [x1, z1, x0, z0];
    for (let r = max(Math.ceil(z0 - 0.5), 0); r + 0.5 < z1 && r < S; r++) rows[r - r0]?.push(x0 + (x1 - x0) * (r + 0.5 - z0) / (z1 - z0));
  }
  for (const [k, list] of rows.entries()) { list.sort((u, v) => u - v); for (let q = 0; q + 1 < list.length; q += 2) map.fill(c, (r0 + k) * S + clamp(Math.ceil(list[q] - 0.5), 0, S), (r0 + k) * S + clamp(Math.ceil(list[q + 1] - 0.5), 0, S)); }
}
// Metres to the nearest edge between what `inside` says yes and no to, below 0 inside; exact up to `band`. Edges inside the union and along the tile's border do not count.
function field(map, inside, sets, band) {
  const f = new Float32Array(S * S).fill(band * band), at = (x, z) => inside(map[clamp(floor(z), 0, S - 1) * S + clamp(floor(x), 0, S - 1)]);
  for (const P of sets) for (let r = 0; r < P.pt0.length - 1; r++) for (let p = P.pt0[r], e = P.pt0[r + 1], q = e - 1; p < e; q = p++) {
    const X = P.xz[q * 2] / PER, Z = P.xz[q * 2 + 1] / PER, dx = P.xz[p * 2] / PER - X, dz = P.xz[p * 2 + 1] / PER - Z, l = hypot(dx, dz), m = Math.ceil(l / 8); if (!l || !dx && (X < 0.1 || X > S - 0.1) || !dz && (Z < 0.1 || Z > S - 0.1)) continue;
    for (let k = 0; k < m; k++) {
      const x0 = X + dx * k / m, z0 = Z + dz * k / m, ux = dx / m, uz = dz / m, mx = x0 + ux / 2, mz = z0 + uz / 2, nx = -dz / l * 1.1, nz = dx / l * 1.1; if (at(mx + nx, mz + nz) === at(mx - nx, mz - nz)) continue;
      const i0 = max(0, floor(min(x0, x0 + ux) - band)), i1 = min(S - 1, floor(max(x0, x0 + ux) + band)), j0 = max(0, floor(min(z0, z0 + uz) - band)), j1 = min(S - 1, floor(max(z0, z0 + uz) + band)), L = ux * ux + uz * uz;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const a = i + 0.5 - x0, b = j + 0.5 - z0, t = clamp((a * ux + b * uz) / L, 0, 1), d = (a - ux * t) ** 2 + (b - uz * t) ** 2, o = j * S + i; if (d < f[o]) f[o] = d; }
    }
  }
  for (let o = 0; o < f.length; o++) f[o] = Math.sqrt(f[o]) * (inside(map[o]) ? -1 : 1);
  return f;
}
const read = (f, x, z) => { x = clamp(x - 0.5, 0, S - 1.001); z = clamp(z - 0.5, 0, S - 1.001); const i = floor(x), j = floor(z), u = x - i, v = z - j, o = j * S + i; return (f[o] * (1 - u) + f[o + 1] * u) * (1 - v) + (f[o + S] * (1 - u) + f[o + S + 1] * u) * v; };

const within = (P, i, x, z) => { x *= PER; z *= PER; let odd = false; for (let k = P.ring0[i]; k < P.ring0[i + 1]; k++) for (let r = P.pt0[k], e = P.pt0[k + 1], q = e - 1; r < e; q = r++) { const z0 = P.xz[r * 2 + 1], z1 = P.xz[q * 2 + 1]; if (z0 > z !== z1 > z && x < (P.xz[q * 2] - P.xz[r * 2]) * (z - z0) / (z1 - z0) + P.xz[r * 2]) odd = !odd; } return odd; };
// Moves the census trees (a third of them, mostly by less than a metre) off the carriageway and out of walls, where the two surveys disagree: t.trees.x and z change. What finds no place gets kind 255. A second call changes nothing.
export function settle(t) {
  const { roads: R, buildings: B, trees: T } = t; if (!T.n) return null;
  const street = new Uint8Array(S * S), walls = new Uint8Array(S * S); for (let i = 0; i < R.n; i++) if (!(R.kind[i] & 16)) paint(street, R, i, 1); for (let i = 0; i < B.n; i++) paint(walls, B, i, 1);
  const kerb = field(street, c => c === 1, [R], 5), house = field(walls, c => c === 1, [B], 9);
  const roads = []; for (let i = 0; i < R.n; i++) if (!(R.kind[i] & 16)) roads.push(i); // slivers thinner than a metre are not in the field
  for (let i = 0; i < T.n; i++) {
    let x = T.x[i], z = T.z[i], ok = false;
    for (let k = 0; k < 6; k++) { const a = read(kerb, x, z) - 0.55, b = read(house, x, z) - 0.8; if (ok = a >= -0.05 && b >= -0.05) break; const f = a < b ? kerb : house, gx = read(f, x + 0.5, z) - read(f, x - 0.5, z), gz = read(f, x, z + 0.5) - read(f, x, z - 0.5), l = hypot(gx, gz); if (!l) break; x = clamp(x - gx / l * (min(a, b) - 0.1), 0.1, S - 0.1); z = clamp(z - gz / l * (min(a, b) - 0.1), 0.1, S - 0.1); }
    if (ok && !roads.some(q => within(R, q, min(Math.round(x * 16), 8191) / 16, min(Math.round(z * 16), 8191) / 16))) { T.x[i] = x; T.z[i] = z; } else T.kind[i] = 255;
  }
  return house;
}

// Four maps of 512 x 512 bytes, one after the other in squares of 8 x 8: a square of one value only is its number, - value - 1, another its place in data. Most are: a tile is 0.2 MB, not 1.
function pack(m) {
  const at = new Int32Array(4 * 4096), data = []; for (let c = 0; c < 4; c++) for (let b = 0; b < 4096; b++) { const o = ((b >> 6) * 8 * S + (b & 63) * 8) * 4 + c, v = m[o]; let same = true; for (let k = 1; k < 64 && same; k++) same = m[o + ((k >> 3) * S + (k & 7)) * 4] === v; if (same) at[c * 4096 + b] = -v - 1; else { at[c * 4096 + b] = data.length; for (let k = 0; k < 64; k++) data.push(m[o + ((k >> 3) * S + (k & 7)) * 4]); } }
  return { at, data: Uint8Array.from(data) };
}
export const peek = (P, x, z, c) => { const v = P.at[c * 4096 + (z >> 3) * 64 + (x >> 3)]; return v < 0 ? -v - 1 : P.data[v + (z & 7) * 8 + (x & 7)]; };
// Polygons with the box round each: [set, index, x0, x1, z0, z1].
const boxed = sets => { const thin = []; for (const [P, ok] of sets) for (let i = 0; i < P.n; i++) if (!P.kind || ok(P.kind[i])) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = P.pt0[P.ring0[i]]; k < P.pt0[P.ring0[i + 1]]; k++) { const x = P.xz[k * 2] / PER, z = P.xz[k * 2 + 1] / PER; x0 = min(x0, x); x1 = max(x1, x); z0 = min(z0, z); z1 = max(z1, z); } thin.push([P, i, x0, x1, z0, z1]); } return thin; };
// Trees of gardens (use 1), back yards (2) and, now and then, works (3): [x, z, kind, scale], the same at every call. use: 18 x 18 cells of 32 m with a rim, js/lots.js. Two metres from walls, roads and pavements; settle(t) first.
export function gardens(t, ti, tj, use) {
  const { areas: A, walks: W, roads: R, buildings: B, trees: T } = t, out = []; if (!use?.some(u => u > 0 && u < 4)) return out;
  const mask = new Uint8Array(S * S).fill(t.cover ? 1 : 0), rand = random(Math.imul(ti, 40503) ^ Math.imul(tj, 73856093) ^ 77); for (let i = 0; i < A.n; i++) if (A.kind[i] === 8) paint(mask, A, i, 0);
  for (const [P, ok] of [[A, k => k !== 8], [R, k => !(k & 16)], [W, () => true], [B, () => true]]) for (let i = 0; i < P.n; i++) if (ok(P.kind?.[i])) paint(mask, P, i, 1);
  const room = field(mask, c => c === 1, [A, R, W, B], 9), thin = boxed([[A, k => k === 1], [R, k => !(k & 16)], [W, () => true], [B, () => true]]), D = 8;
  for (let j = 0; j < S / D; j++) for (let i = 0; i < S / D; i++) {
    const x = Math.round((i + 0.05 + 0.9 * rand()) * D * 16) / 16, z = Math.round((j + 0.05 + 0.9 * rand()) * D * 16) / 16, r = rand(), v = rand(), s = rand(); if (x > S - 1.3 || z > S - 1.3 || x < 1.3 || z < 1.3) continue;
    const u = use[(floor(z / 32) + 1) * 18 + floor(x / 32) + 1], d = read(room, x, z); if (!(u > 0 && u < 4) || d < 2 || r > (u === 1 ? 0.4 : u === 2 ? 0.3 : d < 4 ? 0.10 : 0)) continue;
    if (thin.some(([P, k, x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1 && within(P, k, x, z))) continue; let near = false; for (let k = 0; k < T.n && !near; k++) near = T.kind[k] !== 255 && hypot(T.x[k] - x, T.z[k] - z) < 4; if (near) continue;
    out.push([x, z, u === 3 ? 0 : d > 4.5 && v < 0.3 ? 3 : v < 0.5 ? 1 : v < 0.78 ? 2 : 0, (u === 3 ? 0.5 : 0.62) + 0.4 * s]);
  }
  return out;
}

// Where cars and trains go in one tile. room: metres to the nearest track centre line, station in the open or raised road (less 1.3), up to 19; lane: 1 for each half metre of a driving lane at grade.
// net: { ways: trackLines() of furniture.js, boxes: stationBoxes(), g: the graph, over: parts of the houses of other tiles in this one, tools/overhang.mjs }
function traffic(t, X0, Z0, h, { ways, boxes, g }) {
  const F = 19, room = new Float32Array(S * S).fill(F), lane = new Uint8Array(S * S * 4), ends = v => v < 0.1 || v > S - 0.1;
  const put = (ax, az, bx, bz, w) => { // w: half width, taken off the distance
    const r = F + w, dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1; if (max(ax, bx) < -r || max(az, bz) < -r || min(ax, bx) > S + r || min(az, bz) > S + r) return;
    for (let j = max(0, floor(min(az, bz) - r)); j < min(S, max(az, bz) + r); j++) for (let i = max(0, floor(min(ax, bx) - r)); i < min(S, max(ax, bx) + r); i++) { const a = i + 0.5 - ax, b = j + 0.5 - az, u = clamp((a * dx + b * dz) / L, 0, 1), d = hypot(a - dx * u, b - dz * u) - w; if (d < room[j * S + i]) room[j * S + i] = d; } };
  const seen = (y, x, z) => y > -4 && y < heightAt(h, clamp(x, 0, S), clamp(z, 0, S)) + 22; // higher, and trees fit below
  for (let i = 0, L = t.lines; i < L.n; i++) if ([0, 2, 4].includes(L.kind[i])) for (let k = L.pt0[i] + 1; k < L.pt0[i + 1]; k++) { let ax = L.xz[k * 2 - 2] / PER, az = L.xz[k * 2 - 1] / PER, bx = L.xz[k * 2] / PER, bz = L.xz[k * 2 + 1] / PER; const l = hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / l * F, uz = (bz - az) / l * F; if (ends(ax) || ends(az)) { ax -= ux; az -= uz; } if (ends(bx) || ends(bz)) { bx += ux; bz += uz; } put(ax, az, bx, bz, 0); } // tracks as drawn; the next tile has the rest
  for (const s of ways) for (let k = 1; k < s.pts.length; k++) if (s.kind[k - 1] > 1) { const [ax, az, y] = s.pts[k - 1], [bx, bz] = s.pts[k]; if (max(ax, bx) > X0 - 40 && min(ax, bx) < X0 + S + 40 && max(az, bz) > Z0 - 40 && min(az, bz) < Z0 + S + 40 && seen(y, ax - X0, az - Z0)) put(ax - X0, az - Z0, bx - X0, bz - Z0, (s.tracks - 1) * 1.95); }
  for (const b of boxes) { const c = Math.cos(b.yaw), s = Math.sin(b.yaw), x = b.x - X0, z = b.z - Z0, r = b.hx + b.hz + F; if (x > -r && z > -r && x < S + r && z < S + r && seen(b.y0 + 4, x, z)) for (let j = max(0, floor(z - r)); j < min(S, z + r); j++) for (let i = max(0, floor(x - r)); i < min(S, x + r); i++) { const p = i + 0.5 - x, q = j + 0.5 - z, d = hypot(max(abs(p * c + q * s) - b.hx, 0), max(abs(q * c - p * s) - b.hz, 0)); if (d < room[j * S + i]) room[j * S + i] = d; } }
  const list = []; for (let k = g.near(X0 + S / 2, Z0 + S / 2, S / 2 + 30, list); k--;) { const e = list[k]; if (!drives(g, e) && g.level[e] === 13) continue;
    const go = drives(g, e), from = g.trimA[e], to = g.len[e] - g.trimB[e]; let at = 0;
    for (let p = g.p0[e] + 1; p < g.p0[e + 1]; p++) {
      const ax = g.px[p - 1] - X0, az = g.pz[p - 1] - Z0, bx = g.px[p] - X0, bz = g.pz[p] - Z0, l = hypot(bx - ax, bz - az), ux = (bx - ax) / l, uz = (bz - az) / l, first = at; at += l; if (!l || max(ax, bx) < -40 || max(az, bz) < -40 || min(ax, bx) > S + 40 || min(az, bz) > S + 40) continue;
      const floorAt = (x, z) => heightAt(h, clamp(x, 0, S), clamp(z, 0, S)), up = (g.py[p - 1] + g.py[p]) / 2 - floorAt((ax + bx) / 2, (az + bz) / 2); if (up > 2 && up < 22) put(ax, az, bx, bz, g.width[e] / 2 - 1.3); if (!go) continue;
      const D = lanesOf(g, e).c.flatMap(c => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k => c + k * 0.28 - 1.4));
      for (let s = max(0, from - first) - 1.2; s < min(l, to - first) + 1.2; s += 0.3) { const cx = ax + ux * s, cz = az + uz * s; if (cx < -30 || cz < -30 || cx > S + 30 || cz > S + 30 || abs(g.py[p - 1] + (g.py[p] - g.py[p - 1]) * s / l - floorAt(cx, cz)) > 4) continue; for (const c of D) { const x = cx - uz * c, z = cz + ux * c; if (x >= 0 && z >= 0 && x < S && z < S) lane[floor(z * 2) * 2 * S + floor(x * 2)] = 1; } }
    } }
  return { room, lane };
}

export function green(t, ti, tj, h, near, cuts = [], use = null, off = null, net = null) { // net: see traffic // off(x, z): inside a stadium or the like (landmarks.js), nothing grows
  // use: see gardens. cuts: open cuttings of js/tubes.js, 9 numbers each: nothing grows or stands over them
  const housed = settle(t), { areas: A, walks: W, roads: R, buildings: B, trees: T } = t, rand = random(Math.imul(ti, 73856093) ^ Math.imul(tj, 19349663)), X0 = ti * S, Z0 = tj * S, map = new Uint8Array(S * S).fill(t.cover ? WET : 0), id = near ? new Int16Array(S * S).fill(-1) : null;
  for (let i = 0; i < A.n; i++) if (A.kind[i] === 8) paint(map, A, i, 0);
  for (let i = 0; i < A.n; i++) if (A.kind[i] !== 8) { paint(map, A, i, OF[A.kind[i]] ?? 0); if (id) paint(id, A, i, i); }
  for (let i = 0; i < R.n; i++) if (!(R.kind[i] & 16)) paint(map, R, i, PAVED);
  for (let i = 0; i < W.n; i++) paint(map, W, i, W.kind[i] === 5 ? 0 : PAVED);
  for (let i = 0; i < B.n; i++) paint(map, B, i, HOUSE);
  const cut = new Set(); for (let k = 0; k < cuts.length; k += 9) { const [x, , z, l, , w, c, s] = cuts.slice(k, k + 8), r = l + w; if (x < X0 - r || z < Z0 - r || x > X0 + S + r || z > Z0 + S + r) continue; for (let j = max(0, floor(z - Z0 - r)); j < min(S, z - Z0 + r); j++) for (let i = max(0, floor(x - X0 - r)); i < min(S, x - X0 + r); i++) { const dx = X0 + i + 0.5 - x, dz = Z0 + j + 0.5 - z; if (abs(dx * c + dz * s) < l + 0.7 && abs(dz * c - dx * s) < w + 0.7) { map[j * S + i] = PAVED; cut.add(j * S + i); } } }
  const pit = dig(t, h); if (pit) for (let c = 0; c < 1024; c++) if (pit.first[c + 1] > pit.first[c]) for (let k = 0; k < 256; k++) { const i = (c & 31) * 16 + (k & 15), j = (c >> 5) * 16 + (k >> 4); if (floorOf(pit, i + 0.5, j + 0.5, 0.7) === floorOf(pit, i + 0.5, j + 0.5, 0.7)) { map[j * S + i] = PAVED; cut.add(j * S + i); } } // nor in a cutting
  if (off) for (let k = 0; k < S * S; k++) if (off(k % S + 0.5, floor(k / S) + 0.5)) { map[k] = PAVED; cut.add(k); }
  const some = new Uint8Array(16); for (const c of map) some[c] = 1;
  const lush = some[LAWN] || some[WOOD] || some[GRAVES] || some[MARSH] || some[WILD] || some[FIELD], out = [], ground = (x, z) => heightAt(h, x, z) + KERB;
  const yards = gardens(t, ti, tj, use); if (!T.n && !lush && !near && !yards.length) return { n: 0, data: new Uint16Array(0), cell0: new Uint16Array(CELLS * CELLS + 1), low: 0, high: 0, near: null };
  const house = housed ?? field(map, c => c === HOUSE, [B], 9), hard = lush ? field(map, c => c === PAVED || c === HOUSE || c === PLAY || c === COURT || c === BEACH || c === FIELD, [R, W, B, A], 9) : null, wet = lush && some[WET] ? field(map, c => c === WET, [A], 12) : null;
  const taken = new Map(), spot = (x, z) => floor(x / 5) * 128 + floor(z / 5), crowded = (x, z, r, own = 1) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const [a, b, q] of taken.get(spot(x + i * 5, z + j * 5)) ?? []) if (hypot(a - x, b - z) < max(q * own, r)) return true; return false; };
  const way = net && traffic(t, X0, Z0, h, net), inHouse = (x, z, X = x * 4, Z = z * 4) => !!net?.over?.some(r => { let odd = false; for (let a = 0, b = r.length - 2; a < r.length; b = a, a += 2) if (r[a + 1] > Z !== r[b + 1] > Z && X < (r[b] - r[a]) * (Z - r[a + 1]) / (r[b + 1] - r[a + 1]) + r[a]) odd = !odd; return odd; });
  const plant = (x, z, kind, scale, park, gap) => {
    x = min(Math.round(x * 16), 8191) / 16; z = min(Math.round(z * 16), 8191) / 16; let most = 9; if (way) { const d = read(way.room, x, z); most = d > 18.8 ? 9 : (d - 1.6) / SHAPE[kind][1]; if (most < 0.42 || d < 4 || way.lane[floor(z * 2) * 2 * S + floor(x * 2)] || inHouse(x, z)) return; } // crown and 1.5 m clear of trains; nothing between the tracks of a yard
    scale = min(clamp(min(scale, (read(house, x, z) + 0.6) / SHAPE[kind][1]), 0.42, 2.2), most); out.push([x, ground(x, z), z, kind, scale, park, floor(rand() * 256)]); const k = spot(x, z); (taken.get(k) ?? taken.set(k, []).get(k)).push([x, z, gap]); };

  const what = (x, z) => map[clamp(floor(z), 0, S - 1) * S + clamp(floor(x), 0, S - 1)];
  const thin = boxed([[A, k => k === 1], [R, k => !(k & 16)], [W, k => k !== 5], [B, () => true]]);
  const under = (x, z, pond = false) => { x = Math.round(x * 16) / 16; z = Math.round(z * 16) / 16; return thin.some(([P, i, x0, x1, z0, z1]) => (!pond || P === A) && x >= x0 && x <= x1 && z >= z0 && z <= z1 && within(P, i, x, z) && (P !== A || what(x, z) === WET || !A.kind.some((k, q) => q > i && k !== 1 && within(A, q, x, z)))); }; // slivers thinner than a metre are not in the map
  for (let i = 0; i < T.n; i++) { // the street trees of the census
    const x = T.x[i], z = T.z[i], inch = max(T.trunk[i], 2) + 3 * rand(), r = rand(), s = rand();
    if (T.kind[i] === 255 || cut.has(floor(z) * S + floor(x)) || map[floor(z) * S + floor(x)] === WET || under(x, z, true) || crowded(x, z, 1.5, 0)) continue;
    let k = T.kind[i], tall = 4.2 + 0.72 * inch - 0.0055 * inch * inch; if (k === 1) tall = 3.6 + 0.5 * inch; else if (k === 2 && inch > 15) k = 3; else if (k === 0 && inch > 26 && r < 0.3) k = 4;
    plant(x, z, k, clamp(tall, 4, 26) / SHAPE[k][0] * (0.92 + 0.16 * s), 0, 4);
  }
  for (const [x, z, kind, scale] of yards) if (!cut.has(floor(z) * S + floor(x)) && !crowded(x, z, 3.5)) plant(x, z, kind, scale, 1, 3.5);

  // Woods, groves, trees along paths and on banks. A jittered grid: even cover without a pattern, and the same from any side.
  const clear = (x, z, r) => x > 1.3 && z > 1.3 && x < S - 1.3 && z < S - 1.3 && read(hard, x, z) > r && read(house, x, z) > r + 0.5 && (!wet || read(wet, x, z) > r * 0.6);
  const open = (x, z) => smooth(0.55, 0.66, noise((X0 + x) / 95 + 7, (Z0 + z) / 95 + 3)); // a meadow
  if (lush) for (const [D, pass] of [[6.6, 0], [9, 1]]) for (let j = 0; j < S / D; j++) for (let i = 0; i < S / D; i++) {
    const x = (i + 0.08 + 0.84 * rand()) * D, z = (j + 0.08 + 0.84 * rand()) * D, r = rand(), s = rand(), v = rand(), c = x < S && z < S ? what(x, z) : 0; if (!isGreen(c) || (c === WOOD) !== (pass === 0) || !clear(x, z, 1.1)) continue;
    const wx = X0 + x, wz = Z0 + z, path = read(hard, x, z), bank = wet ? read(wet, x, z) : 99, grove = noise(wx / 38 + 40, wz / 38), stand = noise(wx / 60, wz / 60 + 70);
    const chance = c === WOOD ? 0.93 - 0.5 * smooth(0.72, 0.85, noise(wx / 24, wz / 24)) : c === FIELD ? 0 : c === GRAVES ? 0.13 + 0.25 * smooth(0.6, 0.8, grove) : c === MARSH ? 0.02 : c === WILD ? 0.3 : (1 - open(x, z)) * (0.24 + 0.72 * smooth(0.40, 0.56, grove)) + 0.58 * smooth(6.5, 2.5, path) + 0.3 * smooth(11, 4, bank);
    if (r > chance || crowded(x, z, pass ? 5.5 : 3.6) || under(x, z)) continue;
    const kind = bank < 7 && v < 0.45 ? 5 : c === WOOD ? (v < 0.62 ? 3 : v < 0.78 ? 4 : v < 0.93 ? 2 : 1) : c === WILD ? (v < 0.6 ? 0 : 2) : stand > 0.6 ? (v < 0.75 ? 4 : 3) : stand < 0.36 ? (v < 0.4 ? 1 : v < 0.7 ? 2 : 3) : v < 0.55 ? 3 : v < 0.8 ? 4 : v < 0.9 ? 0 : 1;
    plant(x, z, kind, (kind > 2 ? 0.72 + 0.5 * s : 0.85 + 0.55 * s) * (c === WILD ? 0.75 : 1), 1, pass ? 5 : 3.6);
  }
  const cell = p => floor(min(p[2], S - 0.01) / 128) * CELLS + floor(min(p[0], S - 0.01) / 128); out.sort((a, b) => cell(a) - cell(b) || a[6] - b[6]);
  const n = out.length, data = new Uint16Array(n * 4), cell0 = new Uint16Array(CELLS * CELLS + 1); let low = 1e4, high = -1e4; out.forEach((p, k) => { data.set([min(Math.round(p[0] * 16), 8191) | p[3] << 13, Math.round((p[1] + 64) * 16), min(Math.round(p[2] * 16), 8191) | p[5] << 13, clamp(Math.round((p[4] - 0.25) * 128), 0, 255) | p[6] << 8], k * 4); cell0[cell(p) + 1]++; low = min(low, p[1]); high = max(high, p[1]); });
  for (let k = 0; k < cell0.length - 1; k++) cell0[k + 1] += cell0[k];
  const o = { n, data, cell0, low, high, near: null }; if (!near) return o;

  // ---- close by: trunks and crowns to touch, furniture and planting
  const posts = new Float32Array(n * 5), crowns = new Float32Array(n * 5), p = {}; for (let k = 0; k < n; k++) { unpack(data, k * 4, p); const [top, reach, fork] = SHAPE[p.kind], s = p.scale, u = s * p.stretch; posts.set([X0 + p.x, Z0 + p.z, 0.18 * GIRTH[p.kind] * s, p.y - 0.2, p.y + (fork + 0.6) * u], k * 5); crowns.set([X0 + p.x, p.y + (fork + top) / 2 * u, Z0 + p.z, s * min(reach, (top - fork) / 2 * p.stretch + 0.8), p.kind], k * 5); }
  o.near = { posts, crowns, maps: null, items: {} }; if (!lush && !some[PLAY] && !some[COURT]) return o;
  const items = {}, add = (k, x, z, kind = 0, turn = rand() * 6.283, scale = 1, y = ground(x, z)) => (items[k] ??= []).push(x, y, z, rand(), kind, turn, scale), H = hard ?? field(map, c => c === PAVED || c === HOUSE, [R, W, B], 9);
  const bad = (x, z) => under(x, z) || way && (read(way.room, x, z) < 3 || way.lane[floor(clamp(z, 0, S - 0.1) * 2) * 2 * S + floor(clamp(x, 0, S - 0.1) * 2)] === 1) || inHouse(x, z), put = (k, x, z, ...a) => bad(x, z) || add(k, x, z, ...a);
  const level = (x, z) => { const i = id[clamp(floor(z), 0, S - 1) * S + clamp(floor(x), 0, S - 1)]; return i >= 0 && A.kind[i] === 1 ? A.level[i] : NaN; };
  // Lamps, benches and bins along the edges of real park paths.
  const lamps = [], seats = [], apart = (l, x, z, d) => l.every(q => hypot(q[0] - x, q[1] - z) > d);
  for (let i = 0; i < W.n; i++) if (W.kind[i] === 2 || W.kind[i] === 6 || W.kind[i] === 1) for (let r = W.ring0[i]; r < W.ring0[i + 1]; r++) for (let a = W.pt0[r], e = W.pt0[r + 1], b = e - 1; a < e; b = a++) {
    const x0 = W.xz[b * 2] / PER, z0 = W.xz[b * 2 + 1] / PER, dx = W.xz[a * 2] / PER - x0, dz = W.xz[a * 2 + 1] / PER - z0, l = hypot(dx, dz); if (l < 0.3) continue;
    for (let s = 3 * rand(); s < l; s += 5) { let nx = -dz / l, nz = dx / l; const x = x0 + dx * s / l, z = z0 + dz * s / l; if (read(H, x + nx * 0.8, z + nz * 0.8) < read(H, x - nx * 0.8, z - nz * 0.8)) { nx = -nx; nz = -nz; }
      const fits = (d, r) => { const u = Math.round((x + nx * d) * 16) / 16, v = Math.round((z + nz * d) * 16) / 16; return u > 1 && v > 1 && u < S - 1 && v < S - 1 && read(H, u, v) > r && isGreen(what(u, v)) && !(wet && read(wet, u, v) < 1) && !crowded(u, v, 1.1, 0) && !bad(u, v) && !(r > 0.45 && (bad(u + dx / l * 0.9, v + dz / l * 0.9) || bad(u - dx / l * 0.9, v - dz / l * 0.9))); }; // a bench by both its ends
      if (fits(0.75, 0.45) && apart(lamps, x, z, 27)) { lamps.push([x, z]); add('lamp', Math.round((x + nx * 0.75) * 16) / 16, Math.round((z + nz * 0.75) * 16) / 16, 0, 0); }
      else if (fits(1, 0.5) && apart(seats, x, z, 13) && apart(lamps, x, z, 2.5)) { seats.push([x, z]); if (seats.length % 9 === 4) add('bin', x + nx, z + nz); else add('bench', x + nx, z + nz, 0, Math.atan2(-nx, -nz)); } }
  }
  // The stone wall round Central Park, a piece every 2.4 m where its lawn meets the pavement outside; paths leave gaps, which are its gates.
  if (X0 < 640 && X0 + S > -320 && Z0 < -1080 && Z0 + S > -5310) for (let i = 0; i < W.n; i++) if (W.kind[i] < 2) for (let q = W.ring0[i]; q < W.ring0[i + 1]; q++) { let left = 1.2; for (let a = W.pt0[q], e = W.pt0[q + 1], b = e - 1; a < e; b = a++) {
    const x0 = W.xz[b * 2] / PER, z0 = W.xz[b * 2 + 1] / PER, dx = W.xz[a * 2] / PER - x0, dz = W.xz[a * 2 + 1] / PER - z0, l = hypot(dx, dz); if (l < 0.1) continue;
    for (; left < l; left += 2.4) { const x = x0 + dx * left / l, z = z0 + dz * left / l, wx = X0 + x, wz = Z0 + z, out = min(wx + 266, 577 - wx, wz + 5250, -1137 - wz); if (out > 14 || out < -20) continue;
      for (const e of [-1, 1]) { const u = x - dz / l * e * 0.35, v = z + dx / l * e * 0.35, u2 = x - dz / l * e * 1.5, v2 = z + dx / l * e * 1.5; if (u2 > 0 && v2 > 0 && u2 < S && v2 < S && isGreen(what(u2, v2)) && !crowded(u, v, 0.8, 0)) add('wall', u, v, 0, -Math.atan2(dz, dx), 1); } }
    left -= l; } }
  // Beds and hedges round the fountain of the terrace.
  if (ti === 0 && tj === -5) for (let b = 0; b < 8; b++) { const a = (b + 0.5) / 8 * 2 * PI, bx = 206.2 + 15 * Math.cos(a), bz = -2186.4 - Z0 + 15 * Math.sin(a); for (let k = 0; k < 40; k++) { const d = 1.25 * Math.sqrt((k + 0.5) / 40); add('flower', bx + Math.cos(k * 2.4) * d, bz + Math.sin(k * 2.4) * d, 0, k, 0.85 + 0.35 * rand()); } for (let k = 0; k < 11; k++) { const g = k / 11 * 2 * PI; add('shrub', bx + 1.7 * Math.cos(g), bz + 1.7 * Math.sin(g), 2, -g, 0.62); } }
  // Undergrowth: thickets in the woods and along their edge, ferns, wild flowers, reeds in the shallows.
  if (lush) for (let j = 0; j < S; j += 3) for (let i = 0; i < S; i += 3) {
    const x = min(i + 3 * rand(), S - 0.01), z = min(j + 3 * rand(), S - 0.01), r = rand(), v = rand(), s = rand(), c = what(x, z), wx = X0 + x, wz = Z0 + z, bank = wet ? read(wet, x, z) : 99;
    if (c === WET && bank < -0.2 && bank > -3 && noise(wx * 0.075 + 60, wz * 0.075) > 0.5) { const y = level(x, z); if (y === y && r < 0.8) add('reed', x, z, 0, rand() * 6.283, 0.75 + 0.6 * s, y - 0.45); continue; }
    if (!isGreen(c) || !clear(x, z, 0.35) || c === FIELD) continue;
    if (c === MARSH) { if (r < 0.75) add('reed', x, z, 0, rand() * 6.283, 0.9 + 0.7 * s); continue; }
    const k = noise(wx * 0.06 + 40, wz * 0.06), kind = k < 0.32 ? (v < 0.75 ? 1 : 0) : k > 0.68 ? (v < 0.7 ? 3 : 0) : v < 0.12 ? 4 : v < 0.24 ? 3 : 0, path = read(hard, x, z), grove = smooth(0.40, 0.56, noise(wx / 38 + 40, wz / 38)) * (1 - open(x, z));
    const bush = c === WOOD ? 0.16 : c === WILD ? 0.12 : c === GRAVES ? 0.01 : 0.10 * grove + 0.10 * smooth(8, 3, bank) * k + (k > 0.6 ? 0.05 * smooth(4, 1.5, path) : 0);
    if (r < bush && path > 0.9) put('shrub', x, z, kind, rand() * 6.283, 0.55 + 0.75 * s * s + (c === WOOD ? 0.3 : 0), ground(x, z) - 0.04);
    else if (c === WOOD && r < 0.42) add('fern', x, z, 0, rand() * 6.283, 0.6 + 0.6 * s, ground(x, z) - 0.04);
    else if (c !== WOOD && c !== GRAVES && r > 0.55) { const m = 1 + floor(v * 3); if (noise(wx * 0.07 + m * 17, wz * 0.07) > 0.68) add('flower', x, z, m, rand() * 6.283, 0.8 + 0.4 * s); }
  }
  if (wet) for (let k = 0; k < 90; k++) { const x = rand() * S, z = rand() * S, d = -read(wet, x, z), y = level(x, z); if (d > 10.5 && y > 1.5) add('duck', x, z, 0, 0, min(6, d - 7), y - 0.015); }
  // Rocks where the ground is steep.
  if (lush) for (let k = 0; k < 150; k++) { const x = 6 + rand() * (S - 12), z = 6 + rand() * (S - 12), c = what(x, z), slope = hypot(heightAt(h, x + 6, z) - heightAt(h, x - 6, z), heightAt(h, x, z + 6) - heightAt(h, x, z - 6)) / 12, r = 0.7 + 2.6 * rand() ** 2; if ((c === WOOD || c === LAWN) && rand() < 4 * (slope - 0.07) && clear(x, z, r + 0.5) && !crowded(x, z, r + 0.6, 0)) put('rock', x, z, 0, rand() * 6.283, r); }
  // Graves in rows; swings, slides and climbing frames; goals and hoops, turned as their field lies.
  for (let i = 0; i < A.n; i++) { const c = OF[A.kind[i]]; if (![FIELD, GRAVES, PLAY, COURT].includes(c)) continue;
    let best = 0, turn = 0; const a = A.pt0[A.ring0[i]], e = A.pt0[A.ring0[i] + 1]; for (let k = a, q = e - 1; k < e; q = k++) { const dx = A.xz[k * 2] - A.xz[q * 2], dz = A.xz[k * 2 + 1] - A.xz[q * 2 + 1], l = hypot(dx, dz); if (l > best) { best = l; turn = Math.atan2(dz, dx); } }
    const C = Math.cos(turn), D = Math.sin(turn); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (let k = a; k < e; k++) { const x = A.xz[k * 2] / PER, z = A.xz[k * 2 + 1] / PER, u = x * C + z * D, v = z * C - x * D; u0 = min(u0, u); u1 = max(u1, u); v0 = min(v0, v); v1 = max(v1, v); }
    const at = (u, v) => [u * C - v * D, u * D + v * C], inside = (x, z) => x > 1 && z > 1 && x < S - 1 && z < S - 1 && id[floor(z) * S + floor(x)] === i && map[floor(z) * S + floor(x)] === c, L = u1 - u0, Q = v1 - v0;
    if (c === GRAVES) for (let v = v0 + 2; v < v1; v += 3.6) for (let u = u0 + 1; u < u1; u += 1.9) { const [x, z] = at(u + 0.3 * rand(), v), r = rand(); if (inside(x, z) && r > 0.25 + 0.5 * noise((X0 + x) / 20, (Z0 + z) / 20) && read(hard, x, z) > 0.8 && !crowded(x, z, 0.9, 0)) put('grave', x, z, floor(r * 37) % 3, -turn, 0.75 + 0.5 * rand()); }
    if (c === PLAY && L * Q > 80) for (let v = v0 + 5; v < v1 - 3; v += 9.5) for (let u = u0 + 5; u < u1 - 3; u += 10.5) { const [x, z] = at(u, v); if ([[0, 0], [3, 2], [-3, 2], [3, -2], [-3, -2]].every(([p, q]) => inside(...at(u + p, v + q))) && !crowded(x, z, 3.5, 0)) put('play', x, z, floor(rand() * 3), -turn + (rand() < 0.5 ? PI : 0)); }
    if ((c === FIELD && min(L, Q) > 32 && L * Q < 16000) || (c === COURT && min(L, Q) > 11 && L * Q < 4000)) { const along = L >= Q, m = (u0 + u1) / 2, w = (v0 + v1) / 2; for (const s of [-1, 1]) { const off = s * ((along ? L : Q) / 2 - (c === FIELD ? 4 : 1.8)), [x, z] = along ? at(m + off, w) : at(m, w + off); if (inside(x, z) && !crowded(x, z, 3, 0)) put(c === FIELD ? 'goal' : 'hoop', x, z, 0, -turn + (along ? -s * PI / 2 : s < 0 ? 0 : PI)); } } // its front is +z before the turn
  }
  for (const k in items) { // by squares of 32 m, for culling
    const a = items[k], cells = Array.from({ length: SQUARES * SQUARES }, () => []), at = new Uint16Array(SQUARES * SQUARES + 1), v = new Float32Array(a.length); let n = 0;
    for (let i = 0; i < a.length; i += 7) cells[floor(a[i + 2] / 32) * SQUARES + floor(a[i] / 32)].push(i); cells.forEach((list, c) => { for (const i of list) { for (let q = 0; q < 7; q++) v[n * 7 + q] = a[i + q]; n++; } at[c + 1] = n; }); o.near.items[k] = { v, at };
  }
  // For the shaders, four bytes a square metre: metres from the green's edge (* 16) and from water (* 8), wood, mown.
  if (lush) { const m = new Uint8Array(S * S * 4), edge = field(map, c => !isGreen(c), [A, R, W, B], 6); for (let k = 0; k < S * S; k++) { const c = map[k], x = k % S, z = floor(k / S); m[k * 4] = clamp(edge[k] * 16 + 128, 0, 255); m[k * 4 + 1] = clamp((wet ? wet[k] : 12) * 8 + 128, 0, 255); if (!isGreen(c)) continue; const o1 = c === LAWN || c === WILD ? open(x, z) : 0; m[k * 4 + 2] = c === WOOD ? 255 : c === LAWN || c === WILD ? 150 * (1 - o1) * smooth(0.40, 0.56, noise((X0 + x) / 38 + 40, (Z0 + z) / 38)) : 0; m[k * 4 + 3] = c === FIELD || c === GRAVES ? 255 : 255 * (c === LAWN ? Math.max(o1, 0.75) : o1); } // a lawn is mown in the shade too, only wild ground grows high
    const lawn = o.near.lawn = new Uint8Array(4096); for (let k = 0; k < S * S; k++) if (m[k * 4] > 128) lawn[(k >> 12) * 64 + (k % S >> 3)] = 1; o.near.maps = pack(m); }
  return o;
}
