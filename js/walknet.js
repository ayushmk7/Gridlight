// Where people can walk in one tile of the city(plan/world.md W10). For js/worker.js and node; no three.js, no DOM. js/crowd.js puts people on it.
//   walkNet(at, i, j, g, height, blocked, stops) -> typed arrays only. at(i, j) = decodeTile() of a tile or null, g = the street graph with its functions, height(i, j) = drawn heights of a tile,
//   blocked = boxes as for ctx.addSolids: what stands on the pavements (js/furniture.js). stops = [x, z] of the bus stops there. tracks = net.segs of js/transit.js.
// A line runs beside a street (side 0 left of a -> b, 1 right) or along a path (side 2, no cars). Every STEP metres it has a point with a direction across it and the span [lo, hi] along that direction
// that is free from the point before to the point after: so whoever goes straight from one span to the next stays on the pavement. Lines meet at the nodes of the graph: round the corner by a link
// (searched on a grid of 50 cm), over the road by a crossing, which lies where streetmesh.js paints it.
import { deckMesh, TILE, PER, heightAt, random } from './worldfile.js';
import { spec, CURB } from './streetmesh.js';
import { axis, leave, lit } from './lanes.js';

export const STEP = 4, BODY = 0.25, HALF = 1.4; // metres between points; from a person's middle to a wall or kerb; how far from the middle of a crossing people walk
const M = 40, Q = 4, SIZE = (TILE + 2 * M) * Q, WALK = 1, ROAD = 2, HOUSE = 4, THING = 8, MIDDLE = 16, WET = 32, GREEN = 64, RAIL = 128, SAND = GREEN | MIDDLE; // raster: margin, cells a metre; what is there
let GROUND = null, DECK = []; const layer = () => ({ v: new Uint8Array(SIZE * SIZE), y: new Int16Array(SIZE * SIZE) }); // made in walkNet(), as the page imports this file too. DECK: what lies on bridges, up to three floors one above the other, each cell with its height in cm; a floor exists only for a tile that has one
const NEAR = 1.6, laid = (c, y, v) => { for (let k = 0; k < 3; k++) { const D = DECK[k] ??= layer(), h = D.y[c] / 100; if (D.v[c] && Math.abs(h - y) > NEAR) continue; if (!D.v[c] || y > h) D.y[c] = Math.round(y * 100); /* the upper one is seen */ D.v[c] = v === ROAD ? ROAD : D.v[c] | v; return; } }, floorAt = (c, y) => { let best = null, d = NEAR; for (const D of DECK) if (D.v[c] && Math.abs(D.y[c] / 100 - y) < d) { d = Math.abs(D.y[c] / 100 - y); best = D; } return best; };
const lineKey = (e, side) => e * 3 + side;
// What the houses along a street are used for: share of work, by style (plan/world.md 5.2)
const WORK = [0, 0, 0.15, 0, 0.1, 0.1, 0.05, 0.6, 1, 1, 0.6, 1, 1];

function fill(S, p, dx, dz, put) { // even-odd, cells whose middle is inside. dx, dz: metres from the raster's corner to the tile's
  const a = S.pt0[S.ring0[p]], b = S.pt0[S.ring0[p + 1]], X = []; let lo = 1e9, hi = -1e9, w = 1e9, e = -1e9;
  for (let k = a; k < b; k++) { const x = S.xz[k * 2], z = S.xz[k * 2 + 1]; lo = Math.min(lo, z); hi = Math.max(hi, z); w = Math.min(w, x); e = Math.max(e, x); }
  if ((e / PER + dx) * Q < 0 || (w / PER + dx) * Q > SIZE) return; lo = Math.max(0, Math.floor((lo / PER + dz) * Q)); hi = Math.min(SIZE - 1, Math.ceil((hi / PER + dz) * Q));
  for (let j = lo; j <= hi; j++) { const z = ((j + 0.5) / Q - dz) * PER; X.length = 0;
    for (let r = S.ring0[p]; r < S.ring0[p + 1]; r++) for (let k = S.pt0[r], n = S.pt0[r + 1], q = n - 1; k < n; q = k++) { const z0 = S.xz[q * 2 + 1], z1 = S.xz[k * 2 + 1]; if (z0 > z !== z1 > z) X.push(((S.xz[q * 2] + (z - z0) / (z1 - z0) * (S.xz[k * 2] - S.xz[q * 2])) / PER + dx) * Q); }
    X.sort((p, q) => p - q); for (let k = 0; k + 1 < X.length; k += 2) for (let c = Math.max(0, Math.ceil(X[k] - 0.5)), n = Math.min(SIZE - 1, Math.floor(X[k + 1] - 0.5)); c <= n; c++) put(j * SIZE + c); }
}

function deck(S, p, dx, dz, ground, put) { // the same for a surface on a bridge, by its triangles: put(cell, height)
  const a = S.pt0[S.ring0[p]], b = S.pt0[S.ring0[p] + 1]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = a; k < b; k++) { const x = (S.xz[k * 2] / PER + dx) * Q, z = (S.xz[k * 2 + 1] / PER + dz) * Q; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } if (x1 < 0 || z1 < 0 || x0 > SIZE || z0 > SIZE) return;
  const m = deckMesh(S, p, ground), V = m.v.map(([x, z, y]) => [(x / PER + dx) * Q - 0.5, (z / PER + dz) * Q - 0.5, y]);
  for (let k = 0; k < m.tri.length; k += 3) { const A = V[m.tri[k]], B = V[m.tri[k + 1]], C = V[m.tri[k + 2]], d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]); if (Math.abs(d) < 1e-9) continue;
    for (let j = Math.max(0, Math.ceil(Math.min(A[1], B[1], C[1]))), J = Math.min(SIZE - 1, Math.max(A[1], B[1], C[1])); j <= J; j++) for (let i = Math.max(0, Math.ceil(Math.min(A[0], B[0], C[0]))), I = Math.min(SIZE - 1, Math.max(A[0], B[0], C[0])); i <= I; i++) {
      const u = ((B[1] - C[1]) * (i - C[0]) + (C[0] - B[0]) * (j - C[1])) / d, v = ((C[1] - A[1]) * (i - C[0]) + (A[0] - C[0]) * (j - C[1])) / d; if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) put(j * SIZE + i, u * A[2] + v * B[2] + (1 - u - v) * C[2]); } }
}

function edge(S, p, dx, dz, put) { // the cells its outline runs through or passes within 4 cm: what is only partly road counts as road
  for (let r = S.ring0[p]; r < S.ring0[p + 1]; r++) for (let k = S.pt0[r], n = S.pt0[r + 1], q = n - 1; k < n; q = k++) { const x0 = (S.xz[q * 2] / PER + dx) * Q, z0 = (S.xz[q * 2 + 1] / PER + dz) * Q, x1 = (S.xz[k * 2] / PER + dx) * Q, z1 = (S.xz[k * 2 + 1] / PER + dz) * Q; if (Math.max(x0, x1) < 0 || Math.max(z0, z1) < 0 || Math.min(x0, x1) > SIZE || Math.min(z0, z1) > SIZE) continue;
    const m = Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 5) || 1; for (let v = 0; v < m; v++) for (let c = 0; c < 4; c++) { const a = Math.floor(x0 + (x1 - x0) * v / m + (c & 1 ? 0.16 : -0.16)), b = Math.floor(z0 + (z1 - z0) * v / m + (c & 2 ? 0.16 : -0.16)); if (a >= 0 && b >= 0 && a < SIZE && b < SIZE) put(b * SIZE + a, S.y ? S.y[q] + (S.y[k] - S.y[q]) * v / m : 0); } }
}

export function walkNet(at, ti, tj, g, height, blocked = [], stops = [], tracks = [], ways = [], over = null) { // over(x, z): height of a deck of landmarks.js, such as the boardwalk; // ways: footpaths of bridges that the graph has on the ground, crowd.js: { w, len, pts: x, z, height, metres along, 1 with a floor of its own (else it runs on the roadway's deck) }
  const X0 = ti * TILE - M, Z0 = tj * TILE - M, tiles = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const t = at(ti + a, tj + b); if (t) tiles.push([t, a * TILE + M, b * TILE + M]); }
  GROUND ??= new Uint8Array(SIZE * SIZE); GROUND.fill(0); DECK = []; const flat = () => -99; // a point without a height: no floor there
  const homes = new Float32Array(37 * 37), work = homes.slice(), shops = homes.slice(); // floors over 16 m cells, in the tile and two and a half cells beside it
  for (const [{ areas: A, walks: K, decks: D }, dx, dz] of tiles) {
    for (let p = 0; p < A.n; p++) { const k = A.kind[p]; if (k === 1 || k === 10 || k === 13) fill(A, p, dx, dz, c => { GROUND[c] = WET; }); else if (k === 0 || k === 6) fill(A, p, dx, dz, c => { GROUND[c] = GREEN; }); else if (k === 4) fill(A, p, dx, dz, c => { GROUND[c] = SAND; }); }
    for (let p = 0; p < K.n; p++) { const k = K.kind[p] & 15; if (K.kind[p] & 16 && (k === 5 || k > 6)) continue; /* a barrier is no floor */ if (K.kind[p] & 16) deck(K, p, dx, dz, flat, (c, y) => laid(c, y, WALK)); else if (k === 4) fill(K, p, dx, dz, c => { GROUND[c] = WALK | MIDDLE; }); else if (k < 4 || k === 6) fill(K, p, dx, dz, c => { GROUND[c] = WALK; }); }
    for (let p = 0; p < (D?.n || 0); p++) if ((D.kind[p] & 15) === 2) deck(D, p, dx, dz, flat, (c, y) => laid(c, y, WALK));
  }
  for (const [{ roads: R }, dx, dz] of tiles) for (let p = 0; p < R.n; p++) if ((R.kind[p] & 15) !== 5) { const put = R.kind[p] & 16 ? (c, y) => laid(c, y, ROAD) : c => { GROUND[c] = GROUND[c] & ~(WALK | MIDDLE) | ROAD; }; if (R.kind[p] & 16) deck(R, p, dx, dz, flat, put); else fill(R, p, dx, dz, put); edge(R, p, dx, dz, put); }
  const hs = new Map(), hOf = (a, b) => { const k = a * 65536 + b; let h = hs.get(k); if (h === undefined) hs.set(k, h = height(a, b)); return h; }, terrain = (x, z) => { const a = Math.floor(x / TILE), b = Math.floor(z / TILE), h = hOf(a, b), y = h ? heightAt(h, x - a * TILE, z - b * TILE) : 0; return over ? Math.max(y, over(x, z) - CURB) : y; };
  const wayAt = (W, s, o) => { const P = W.pts; let k = 0; while (k + 10 < P.length && P[k + 8] < s) k += 5; const l = P[k + 8] - P[k + 3], u = (s - P[k + 3]) / l; o.x = P[k] + (P[k + 5] - P[k]) * u; o.z = P[k + 1] + (P[k + 6] - P[k + 1]) * u; o.y = P[k + 2] + (P[k + 7] - P[k + 2]) * u; o.own = P[k + 4]; o.dx = (P[k + 5] - P[k]) / l; o.dz = (P[k + 6] - P[k + 1]) / l; return o; }, close = [], w = {}, under = new Map();
  ways.forEach((W, i) => { let any = false; for (let s = 0; s < W.len; s += 0.12) { wayAt(W, s, w); const x = w.x - X0, z = w.z - Z0; if (x < -4 || z < -4 || x > SIZE / Q + 4 || z > SIZE / Q + 4) { s += Math.max(0, Math.max(-x, -z, x - SIZE / Q, z - SIZE / Q) - 5); continue; } any = true;
    for (let t = 0.1 - W.w / 2; t <= W.w / 2 - 0.1; t += 0.1) { const a = Math.floor((x - w.dz * t) * Q), b = Math.floor((z + w.dx * t) * Q); if (a < 0 || b < 0 || a >= SIZE || b >= SIZE) continue; const c = b * SIZE + a; if (terrain(w.x - w.dz * t, w.z + w.dx * t) > w.y + (w.own ? 0.3 : -1)) continue; /* under a hill */ if (w.own) laid(c, w.y, WALK); else under.set(c, w.y); const D = floorAt(c, w.y); if (D) D.v[c] = WALK | GREEN; /* GREEN on a deck: only for that path, not a pavement of the road beside it */ } } if (any) close.push(i); });
  if (under.size) for (const [{ decks: S }, dx, dz] of tiles) for (let p = 0; p < (S?.n || 0); p++) if ((S.kind[p] & 15) === 0) deck(S, p, dx, dz, flat, (c, y) => { const h = under.get(c); if (h === undefined || Math.abs(h - y) > NEAR) return; laid(c, h, WALK); const D = floorAt(c, h); if (D) D.v[c] = WALK | GREEN; }); // the slab beside the lanes: elsewhere nobody walks on it
  for (const [{ buildings: B }, dx, dz] of tiles) for (let p = 0; p < B.n; p++) { let x = 0, z = 0, area = 0; const a = B.pt0[B.ring0[p]], b = B.pt0[B.ring0[p] + 1], n = b - a;
    for (let k = a; k < b; k++) { const q = k + 1 < b ? k + 1 : a; x += B.xz[k * 2]; z += B.xz[k * 2 + 1]; area += B.xz[k * 2] * B.xz[q * 2 + 1] - B.xz[q * 2] * B.xz[k * 2 + 1]; }
    const put = c => { GROUND[c] |= HOUSE; }; fill(B, p, dx, dz, put); edge(B, p, dx, dz, put); const u = Math.floor((x / n / PER + dx) / 16), v = Math.floor((z / n / PER + dz) / 16); if (u < 0 || v < 0 || u > 36 || v > 36) continue;
    const c = v * 37 + u, floor = Math.abs(area) / 2 / PER / PER / 256, m = floor * Math.max(1, (B.top[p] - B.ground[p]) / 3.6 || 1), w = WORK[B.kind[p]] ?? 0; homes[c] += m * (1 - w); work[c] += m * w; if (B.flags[p] & 8) shops[c] += floor; }
  function disc(x, z, r, bit = THING) { r = r * Q + 0.5; x *= Q; z *= Q; for (let b = Math.max(0, Math.floor(z - r)); b <= Math.min(SIZE - 1, z + r); b++) for (let a = Math.max(0, Math.floor(x - r)); a <= Math.min(SIZE - 1, x + r); a++) if ((a + 0.5 - x) ** 2 + (b + 0.5 - z) ** 2 < r * r) GROUND[b * SIZE + a] |= bit; }
  for (const [{ trees: T }, dx, dz] of tiles) for (let k = 0; k < T.n; k++) if (T.kind[k] !== 255) disc(T.x[k] + dx, T.z[k] + dz, 0.12 + T.trunk[k] * 0.0127);
  for (let k = 0; k < blocked.length; k += 9) { // what stands on the ground and is lower than a head
    const x = blocked[k], z = blocked[k + 2], hx = blocked[k + 3], hy = blocked[k + 4], hz = blocked[k + 5], c = blocked[k + 6], s = blocked[k + 7], y = terrain(x, z) + CURB; if (blocked[k + 1] - hy > y + 2 || blocked[k + 1] + hy < y + 0.1) continue;
    if (blocked[k + 8] & 64) disc(x - X0, z - Z0, hx); else for (let u = -hx; ; u = Math.min(hx, u + 0.2)) { for (let v = -hz; ; v = Math.min(hz, v + 0.2)) { disc(x - X0 + u * c - v * s, z - Z0 + u * s + v * c, 0.05); if (v >= hz) break; } if (u >= hx) break; }
  }
  // Tracks that a train runs on within 3 m of the ground, or below it in the open: nobody walks there. Survey: 0 surface, 2 bank, 4 open cut, 5 code 2450; the elevated ones (1, 3) only where the timetable's track says it is low
  const rail = (x0, z0, x1, z1, r, low = null) => { const m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0))); for (let k = 0; k <= m; k++) { const x = x0 + (x1 - x0) * k / m, z = z0 + (z1 - z0) * k / m; if (x > -r && z > -r && x < TILE + 2 * M + r && z < TILE + 2 * M + r && (!low || low(k / m, x + X0, z + Z0))) disc(x, z, r, RAIL); } };
  for (const [{ lines: L }, dx, dz] of tiles) for (let p = 0; p < (L?.n || 0); p++) if ([0, 2, 4, 5].includes(L.kind[p])) for (let k = L.pt0[p]; k + 1 < L.pt0[p + 1]; k++) rail(L.xz[k * 2] / PER + dx, L.xz[k * 2 + 1] / PER + dz, L.xz[k * 2 + 2] / PER + dx, L.xz[k * 2 + 3] / PER + dz, 2.5);
  for (const s of tracks) for (let k = 1; k < s.pts.length; k++) { const [x0, z0, y0] = s.pts[k - 1], [x1, z1, y1] = s.pts[k]; if (s.kind[k] < 2 || Math.max(x0, x1) < X0 - 9 || Math.max(z0, z1) < Z0 - 9 || Math.min(x0, x1) > X0 + TILE + 2 * M + 9 || Math.min(z0, z1) > Z0 + TILE + 2 * M + 9) continue;
    rail(x0 - X0, z0 - Z0, x1 - X0, z1 - Z0, (s.tracks - 1) * 1.95 + 2.5, (u, x, z) => y0 + (y1 - y0) * u - terrain(x, z) < 3); }
  const cell = (x, z) => { const a = Math.floor((x - X0) * Q), b = Math.floor((z - Z0) * Q); return a < 0 || b < 0 || a >= SIZE || b >= SIZE ? -1 : b * SIZE + a; };
  const floorY = (x, z, y) => { const c = cell(x, z), D = c >= 0 && floorAt(c, y); return D ? D.y[c] / 100 : terrain(x, z) + CURB; }; // of a line on a bridge or a ramp
  // What a line on this level finds at a point: WALK alone is good
  const look = (x, z, up, y) => { const c = cell(x, z); if (c < 0) return HOUSE; if (up) { const D = floorAt(c, y); if (up === 2) return D && D.v[c] & GREEN ? WALK : HOUSE; /* a footpath of a bridge never goes over to the ground */ if (D) return D.v[c]; if (Math.abs(terrain(x, z) - y) > 1.5) return HOUSE; } return GROUND[c] & ~GREEN; }, good = v => (v & ~MIDDLE) === WALK;
  const open = (x0, z0, x1, z1, up, y, ok = good) => { const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.12)); for (let k = 0; k <= n; k++) if (!ok(look(x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n, up, y))) return false; return true; };

  const seen = new Set(), edges = [], [bx, bz, bw, bh] = g.box;
  for (let a = ti * 2 - 1; a <= ti * 2 + 2; a++) for (let b = tj * 2 - 1; b <= tj * 2 + 2; b++) if (a >= bx && b >= bz && a < bx + bw && b < bz + bh) { const c = (a - bx) * bh + b - bz; for (let k = g.cell0[c]; k < g.cell0[c + 1]; k++) { const e = g.item[k]; if (!seen.has(e)) { seen.add(e); edges.push(e); } } }
  const inside = (x, z) => x >= X0 + M && z >= Z0 + M && x < X0 + M + TILE && z < Z0 + M + TILE, made = new Map(), o = {};
  const kindOf = e => g.dir[e] ? ([1, 3].includes(g.cls[e]) ? 1 : 0) : [1, 3, 5, 6, 7, 10].includes(g.cls[e]) ? 2 : 0; // 1: pavements on both sides, 2: a path
  const LOTS = 56, row = new Uint8Array(LOTS); // cells of 25 cm across
  function line(e, side) {
    const key = lineKey(e, side); let L = made.get(key); if (L) return L;
    const way = ways[e - g.m], path = side === 2, q = path ? null : spec(g, e), len = way ? way.len : g.len[e], up = way ? 2 : g.level[e] !== 13, sA = path ? 0.5 : g.trimA[e] + 1.8, sB = path ? len - 0.5 : len - g.trimB[e] - 1.8, short = sB - sA < 2, s0 = short ? len / 2 : sA, s1 = short ? len / 2 : sB, n = short ? 0 : Math.max(1, Math.ceil((s1 - s0) / STEP));
    const W = g.width[e] || 9, c0 = path ? -LOTS / 8 : Math.max(1, W / 2 - 2.5), sign = side ? 1 : -1, rows = new Map(), f = {}; L = { key, e, side, n, up, short, pts: [] }; made.set(key, L);
    const frame = s => { const u = Math.min(Math.max(s, 0), len); if (way) wayAt(way, u, o); else g.at(e, u, o); let k = 0; if (!path && !short) { const a = Math.max(0, 1 - Math.abs(s - sA) / 12), b = Math.max(0, 1 - Math.abs(s - sB) / 12); k = q.skew[0] * a + q.skew[1] * b; } const over = s < 0 ? s : s > len ? s - len : 0;
      f.x = o.x + o.dx * over; f.z = o.z + o.dz * over; f.y = o.y; f.dx = o.dx; f.dz = o.dz; f.nx = (-o.dz + o.dx * k) * sign; f.nz = (o.dx + o.dz * k) * sign; };
    const free = r => { let m = rows.get(r); if (m) return m; m = new Uint8Array(LOTS); frame(s0 + r * 0.5); for (let c = 0; c < LOTS; c++) { const v = c0 + (c + 0.5) / 4; m[c] = good(look(f.x + f.nx * v, f.z + f.nz * v, up, f.y)) ? 1 : 0; } rows.set(r, m); return m; };
    const reach = n ? Math.ceil((s1 - s0) / n * 2) : 2; let last = -1;
    for (let k = 0; k <= n; k++) {
      const s = n ? s0 + (s1 - s0) * k / n : s0, r0 = Math.round((s - s0) * 2); frame(s); const F = { ...f }, p = { x: f.x, z: f.z, y: 0, nx: f.nx, nz: f.nz, dx: f.dx, dz: f.dz, lo: 0, hi: 0, ok: 0, middle: 0 }; L.pts.push(p); if (cell(p.x, p.z) < 0) { last = -1; continue; }
      row.fill(1); for (let r = r0 - (k || short ? reach : 0); r <= r0 + (k < n || short ? reach : 0); r++) { const m = free(r); for (let c = 0; c < LOTS; c++) row[c] &= m[c]; }
      if (n) { const m = free((s - s0) * 2); for (let c = 0; c < LOTS; c++) row[c] &= m[c]; } // and right here
      let best = 0, a_ = 0, b_ = 0; for (let c = 0; c < LOTS; c++) if (row[c]) { let b = c; while (b + 1 < LOTS && row[b + 1]) b++; const wide = (b - c + 1) / 4, score = Math.min(wide, 6) - (path ? Math.max(0, c - LOTS / 2, LOTS / 2 - b) : c) * 0.05 - (last >= 0 && (c > last || b < last) ? 2 : 0) + 3; if (wide >= 0.75 && score > best) { best = score; a_ = c; b_ = b; } c = b; }
      if (!best) { last = -1; continue; } last = (a_ + b_) / 2; p.lo = c0 + a_ / 4 + BODY; p.hi = c0 + (b_ + 1) / 4 - BODY; p.ok = 1; const mx = p.x + p.nx * (p.lo + p.hi) / 2, mz = p.z + p.nz * (p.lo + p.hi) / 2, c = cell(mx, mz);
      p.middle = !up && c >= 0 && GROUND[c] & MIDDLE ? 1 : 0; p.y = up && c >= 0 && floorAt(c, F.y) ? floorAt(c, F.y).y[c] / 100 + (path ? 0 : CURB) : terrain(mx, mz) + CURB;
    }
    // Straight from each span to the next nothing may be in the way
    const at = (p, u) => { const c = p.lo + (p.hi - p.lo) * u; return [p.x + p.nx * c, p.z + p.nz * c]; }, US = [0, 0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 1];
    for (let k = 0; k < n; k++) { const p = L.pts[k], q = L.pts[k + 1]; if (!p.ok || !q.ok) continue; const clear = (u, v = u) => open(...at(p, u), ...at(q, v), up, p.y), all = () => US.every(u => clear(u)) && clear(0, 1) && clear(1, 0); if (all()) continue;
      for (let turn = 0; turn < 60 && !all(); turn++) { // narrower, only on the side where something is in the way
        const low = !clear(0) || !clear(0.12) || !clear(0.25), high = !clear(1) || !clear(0.88) || !clear(0.75), both = low === high; let less = 0; for (const r of [p, q]) { const w = Math.min(0.25, r.hi - r.lo - 0.5); if (w <= 0) continue; less = 1; if (low || both) r.lo += both ? w / 2 : w; if (high || both) r.hi -= both ? w / 2 : w; } if (!less) break; }
      if (!all()) p.cut = 1; }
    for (let k = 0; k < n; k++) { const p = L.pts[k], q = L.pts[k + 1]; if (p.ok && q.ok && !p.cut && !US.every(u => open(...at(p, u), ...at(q, u), up, p.y))) p.cut = 1; } // a span that was narrowed for its other neighbour
    if (up) for (let k = 0; k < n; k++) { const p = L.pts[k], q = L.pts[k + 1]; if (!p.ok || !q.ok || p.cut) continue; // nor where the floor of the bridge is not as high as the line: two surfaces side by side with a step between them
      for (let t = 0; t <= 8 && !p.cut; t++) for (const u of [0, 0.5, 1]) { const a = at(p, u), b = at(q, u), y = p.y + (q.y - p.y) * t / 8; if (Math.abs(floorY(a[0] + (b[0] - a[0]) * t / 8, a[1] + (b[1] - a[1]) * t / 8, y) - y) > 0.8) { p.cut = 1; break; } } }
    return L;
  }
  const near = new Set(); for (const e of edges) { const kind = kindOf(e); if (!kind) continue; for (const side of kind === 2 ? [2] : [0, 1]) line(e, side); for (const n of [g.a[e], g.b[e]]) if (inside(g.nx[n], g.nz[n])) near.add(n); } for (const i of close) line(g.m + i, 2); // ponytail: joined to no street, whoever is on it turns round at its ends

  // ---- round the corners. An end: the first good point of a line from that side, at most 20 m in
  const endOf = (L, end) => { for (let q = 0; q <= Math.min(5, L.n); q++) { const k = end ? L.n - q : q; if (L.pts[k].ok) return k; } return -1; };
  const G = 160, cost = new Float32Array(G * G), from = new Int32Array(G * G), heap = [];
  const push = v => { let k = heap.push(v) - 1; while (k) { const p = k - 1 >> 1; if (heap[p][0] <= v[0]) break; heap[k] = heap[p]; k = p; } heap[k] = v; };
  const pop = () => { const top = heap[0], v = heap.pop(); if (heap.length) { let k = 0; for (;;) { let c = k * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= v[0]) break; heap[k] = heap[c]; k = c; } heap[k] = v; } return top; };
  const safe = (x, z, up, y) => good(look(x, z, up, y)) && good(look(x + 0.25, z, up, y)) && good(look(x - 0.25, z, up, y)) && good(look(x, z + 0.25, up, y)) && good(look(x, z - 0.25, up, y));
  const wideOpen = (p, q, up, y) => { if (!open(p[0], p[1], q[0], q[1], up, y)) return false; const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.5); for (let k = 1; k < n; k++) if (!safe(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n, up, y)) return false; return true; };
  function search(ax, az, bx, bz, up, y) { // way over the pavement in cells of 50 cm, as a list of corners
    const d = Math.hypot(bx - ax, bz - az); if (d > 45) return null; if (wideOpen([ax, az], [bx, bz], up, y)) return [[ax, az], [bx, bz]];
    const ox = (ax + bx) / 2 - G / 4, oz = (az + bz) / 2 - G / 4, id = (x, z) => Math.round((z - oz) * 2) * G + Math.round((x - ox) * 2), xOf = c => ox + c % G / 2, zOf = c => oz + Math.floor(c / G) / 2, goal = id(bx, bz), start = id(ax, az), most = d * 2.5 + 15;
    cost.fill(1e9); heap.length = 0; cost[start] = 0; from[start] = -1; push([d, start]); let hit = false;
    while (heap.length) { const [, c] = pop(); if (c === goal) { hit = true; break; } const u = c % G, v = Math.floor(c / G); if (u < 1 || v < 1 || u > G - 2 || v > G - 2) continue;
      for (let q = 0; q < 9; q++) { if (q === 4) continue; const a = q % 3 - 1, b = (q / 3 | 0) - 1, m = c + b * G + a, w = cost[c] + (a && b ? 0.7071 : 0.5); if (w >= cost[m] || w > most) continue; const x = xOf(m), z = zOf(m); if (m !== goal && !safe(x, z, up, y)) continue; cost[m] = w; from[m] = c; push([w + Math.hypot(x - bx, z - bz), m]); } }
    if (!hit) return null; const way = [[bx, bz]]; for (let c = from[goal]; c >= 0 && c !== start; c = from[c]) way.push([xOf(c), zOf(c)]); way.push([ax, az]); way.reverse();
    const out = [way[0]]; for (let k = 0; k < way.length - 1;) { let m = way.length - 1; while (m > k + 1 && !wideOpen(way[k], way[m], up, y)) m--; if (m === k + 1 && !open(...way[k], ...way[m], up, y)) return null; out.push(way[m]); k = m; } return out;
  }
  const mid = p => { const q = p.L.pts[p.k], c = (q.lo + q.hi) / 2; return [q.x + q.nx * c, q.z + q.nz * c, q]; }, links = [], lp = [], cross = [];
  function link(p, q, n) {
    const [ax, az, A] = mid(p), [bx, bz, B] = mid(q), up = p.L.up || q.L.up, way = search(ax, az, bx, bz, up, A.y); if (!way) return false; const line = []; // points every STEP metres, and how wide the way is there
    for (let k = 0; k < way.length - 1; k++) { const [x0, z0] = way[k], [x1, z1] = way[k + 1], m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / STEP)); for (let v = k ? 1 : 0; v <= m; v++) line.push([x0 + (x1 - x0) * v / m, z0 + (z1 - z0) * v / m]); }
    const T = line.map(([x, z], k) => { const a = line[Math.max(0, k - 1)], b = line[Math.min(line.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { x, z, y: up ? A.y + (B.y - A.y) * k / (line.length - 1) : terrain(x, z) + CURB, nx: -(b[1] - a[1]) / l, nz: (b[0] - a[0]) / l, r: !k ? Math.min(1, (A.hi - A.lo) / 2) : k === line.length - 1 ? Math.min(1, (B.hi - B.lo) / 2) : 2.4 }; }); // at its ends not wider than the line it joins
    for (let k = 1; k + 1 < T.length; k++) { const p = T[k], side = s => { let r = 0; while (r < 2.6 && good(look(p.x + p.nx * s * (r + 0.2), p.z + p.nz * s * (r + 0.2), up, p.y))) r += 0.2; return r; }, a = side(-1), b = side(1), m = (b - a) / 2; if (a + b < 0.6) continue; // to the middle of what is free: the shortest way hugs the corners
      const x = p.x + p.nx * m, z = p.z + p.nz * m; if (!open(T[k - 1].x, T[k - 1].z, x, z, up, p.y) || !open(x, z, T[k + 1].x, T[k + 1].z, up, p.y)) continue; p.x = x; p.z = z; if (!up) p.y = terrain(x, z) + CURB; }
    for (const p of T) while (p.r > 0 && !open(p.x - p.nx * (p.r + BODY), p.z - p.nz * (p.r + BODY), p.x + p.nx * (p.r + BODY), p.z + p.nz * (p.r + BODY), up, p.y)) p.r = p.r > 0.2 ? p.r - 0.2 : 0;
    for (let turn = 0; turn < 3; turn++) for (let k = 0; k + 1 < T.length; k++) { const p = T[k], q = T[k + 1]; for (const [u, v] of [[-1, -1], [-0.5, -0.5], [0.5, 0.5], [1, 1], [-1, 1], [1, -1]]) while (p.r + q.r > 0 && !open(p.x + p.nx * p.r * u, p.z + p.nz * p.r * u, q.x + q.nx * q.r * v, q.z + q.nz * q.r * v, up, p.y)) { p.r = Math.max(0, p.r - 0.15); q.r = Math.max(0, q.r - 0.15); } }
    links.push({ p, q, n, first: lp.length / 6, count: T.length, up: up ? 1 : 0 }); for (const p of T) lp.push(p.x, p.z, p.y, p.nx, p.nz, p.r); return true;
  }
  function band(p, q, n, e, kind, axis = 0) { // five lines, 0.7 m apart: which are free from pavement to pavement. kind 1 with a signal, 2 without, 3 a path over a road
    const A = p.L.pts[p.k], B = q.L.pts[q.k], ok = v => (v & (HOUSE | THING | WET | RAIL)) === 0 && (v & (WALK | ROAD)) > 0; let ax = A.x + A.nx * A.lo, az = A.z + A.nz * A.lo, bx = B.x + B.nx * B.lo, bz = B.z + B.nz * B.lo; if (kind === 3) { [ax, az] = mid(p); [bx, bz] = mid(q); }
    const l = Math.hypot(bx - ax, bz - az), up = p.L.up, dx = (bx - ax) / l, dz = (bz - az) / l; if (l < 2 || l > (kind === 3 ? 26 : 60)) return; if (up) for (let s = 0; s <= l; s++) { const y = A.y + (B.y - A.y) * s / l; if (Math.abs(floorY(ax + dx * s, az + dz * s, y) - y) > 0.8) return; } let mask = 0, wide = 0, first = 1e9, last = -1e9, backA = 3.9, backB = 3.9; const vx = kind === 3 ? -dz : A.dx, vz = kind === 3 ? dx : A.dz;
    for (let k = 0; k < 5; k++) { if (kind === 3 && k !== 2) continue; const c = (k - 2) * HALF / 2, x0 = ax + vx * c, z0 = az + vz * c, x1 = bx + vx * c, z1 = bz + vz * c; if (!good(look(x0, z0, up, A.y)) || !good(look(x1, z1, up, B.y)) || !open(x0, z0, x1, z1, up, A.y, ok)) continue;
      let a = 0, b = l; while (a < l && good(look(x0 + dx * a, z0 + dz * a, up, A.y))) a += 0.1; while (b > 0 && good(look(x0 + dx * b, z0 + dz * b, up, A.y))) b -= 0.1; if (a >= b) continue; mask |= 1 << k; if ([-0.35, 0.35].every(q => open(x0 + vx * q, z0 + vz * q, x1 + vx * q, z1 + vz * q, up, A.y, v => !(v & THING)))) wide |= 1 << k; first = Math.min(first, a); last = Math.max(last, b); // and how far back from the kerb one can stand
      for (let u = 0; u < backA; u += 0.3) if (!safe(x0 - dx * u, z0 - dz * u, up, A.y)) backA = Math.max(0, u - 0.3); for (let u = 0; u < backB; u += 0.3) if (!safe(x1 + dx * u, z1 + dz * u, up, B.y)) backB = Math.max(0, u - 0.3); }
    if (mask) cross.push(n, e, kind, p.L.key, p.k, p.end, q.L.key, q.k, q.end, wide || mask, // rather the lanes where no bin or pole is in the way of a shoulder
      ax, az, bx, bz, vx, vz, first, last, up ? A.y : terrain(ax, az) + CURB, up ? B.y : terrain(bx, bz) + CURB, axis, backA, backB);
  }
  for (const n of near) {
    const arms = []; for (let k = g.first[n]; k < g.first[n + 1]; k++) { const e = g.out[k], kind = kindOf(e); if (!kind || !seen.has(e)) continue; const out = g.a[e] === n, i0 = out ? g.p0[e] : g.p0[e + 1] - 1, st = out ? 1 : -1, last = out ? g.p0[e + 1] - 1 : g.p0[e]; let q = i0 + st; while (q !== last && Math.hypot(g.px[q] - g.px[i0], g.pz[q] - g.pz[i0]) < 10) q += st;
      arms.push({ e, kind, w: g.level[e] === 13 && g.cls[e] === 1 && kind === 1 ? g.width[e] : 0, end: out ? 0 : 1, a: Math.atan2(g.pz[q] - g.pz[i0], g.px[q] - g.px[i0]) }); } // the angle grows from +x to +z: to the right, seen from above
    arms.sort((p, q) => p.a - q.a); const tip = (A, right) => { const L = line(A.e, A.kind === 2 ? 2 : right === !A.end ? 1 : 0), k = endOf(L, A.end); return k < 0 ? null : { L, k, end: A.end }; }; // right: seen from the node
    for (let k = 0; k < arms.length; k++) { const p = tip(arms[k], true), q = tip(arms[(k + 1) % arms.length], false); if (p && q && p.L !== q.L && !links.some(l => l.n === n && l.p.L === q.L && l.q.L === p.L)) link(p, q, n); }
    for (const A of arms) if (A.kind === 1) { const p = tip(A, false), q = tip(A, true), m = spec(g, A.e).marks >> (A.end ? 8 : 6) & 3; if (p && q && m && !p.L.short && p.k === (A.end ? p.L.n : 0) && q.k === (A.end ? q.L.n : 0)) band(p, q, n, A.e, lit(g, n) ? 1 : 2, lit(g, n) ? (leave(g, A.e, n, o), axis(g, n, o.x, o.z)) : 0); }
    const paths = arms.filter(a => a.kind === 2).map(a => tip(a, true)).filter(Boolean); // paths that a drive in a park parts: straight over, minding the cars. Between two squares nothing is painted: nobody crosses there
    const lawns = p => { const [x, z] = mid(p); for (let a = 0; a < 16; a++) for (const r of [3, 6, 9]) { const c = cell(x + Math.cos(a * Math.PI / 8) * r, z + Math.sin(a * Math.PI / 8) * r); if (c >= 0 && GROUND[c] & GREEN) return true; } return false; };
    for (let a = 0; a < paths.length; a++) for (let b = a + 1; b < paths.length; b++) if (!links.some(l => l.n === n && (l.p.L === paths[a].L && l.q.L === paths[b].L || l.q.L === paths[a].L && l.p.L === paths[b].L)) && lawns(paths[a]) && lawns(paths[b])) band(paths[a], paths[b], n, paths[a].L.e, 3);
  }

  // ---- what there is along each line: floors around, by use
  const field = (F, x, z) => { let s = 0, w = 0; const u = Math.round((x - X0) / 16 - 0.5), v = Math.round((z - Z0) / 16 - 0.5); for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const i = u + a, j = v + b; if (i < 0 || j < 0 || i > 36 || j > 36) continue; const k = 1 / (1 + (a * a + b * b) / 4); s += F[j * 37 + i] * k; w += k; } return w ? s / w : 0; };
  const own = [], info = [], pts = []; // of each line with points in this tile: key, last number, points here, first of them. Of each point: x, z, y, across x, z, lo, hi, 1 good + 2 no way on + 4 a median, number
  for (const L of made.values()) { const has = []; for (let k = 0; k <= L.n; k++) if (inside(L.pts[k].x, L.pts[k].z)) has.push(k); if (!has.some(k => L.pts[k].ok)) continue;
    own.push(L.key, L.n, has.length, pts.length / 9); let h = 0, w = 0, s = 0, m = 0, green = 0;
    for (const k of has) { const p = L.pts[k]; pts.push(p.x, p.z, p.y, p.nx, p.nz, p.lo, p.hi, p.ok ? 1 + (p.cut ? 2 : 0) + (p.middle ? 4 : 0) : 0, k); if (p.ok && (k % 4 === 0 || has.length < 4)) { const x = p.x + p.nx * p.hi, z = p.z + p.nz * p.hi, c = cell(x + p.nx * 3, z + p.nz * 3); h += field(homes, x, z); w += field(work, x, z); s += field(shops, x, z); m++; if (c >= 0 && GROUND[c] & GREEN) green++; } }
    m ||= 1; info.push(h / m, w / m, s / m, green / m, L.up ? 1 : 0, g.width[L.e] || 0); }

  // ---- places to stand or sit: x, z, y, yaw, type, 0..1 (the lower, the sooner somebody is there), homes, work, shops around, how many, and for 3 and 4 the line and point beside it
  // 0 a square, 1 a lawn, 2 a bus stop, 3 by a wall, alone, 4 by a wall, talking, 7 a beach
  const spots = [], taken = new Set(); const rnd = random(Math.imul(ti * 7919 + tj, 0x9e3779b1) | 0);
  const clear = (x, z, want, r) => { for (let a = 0; a < 9; a++) { const c = cell(x + (a && Math.cos(a * Math.PI / 4) * r), z + (a && Math.sin(a * Math.PI / 4) * r)); if (c < 0 || GROUND[c] !== want) return false; } return true; };
  const spot = (x, z, yaw, type, r, n = 1, key = -1, k = 0) => { taken.add(Math.floor(x / 5) * 65536 + Math.floor(z / 5)); spots.push(x, z, terrain(x, z) + CURB, yaw, type, r, field(homes, x, z), field(work, x, z), field(shops, x, z), n, key, k); }, some = () => { const r = rnd(); return r < 0.45 ? 1 : r < 0.85 ? 2 : 3; };
  for (let k = 0; k < stops.length; k += 2) { const x = stops[k], z = stops[k + 1]; if (!inside(x, z)) continue; let yaw = 0, best = 9; for (let a = 0; a < 16; a++) for (let q = 0.25; q < best; q += 0.25) { const c = cell(x + Math.sin(a * Math.PI / 8) * q, z + Math.cos(a * Math.PI / 8) * q); if (c >= 0 && GROUND[c] & ROAD) { best = q; yaw = a * Math.PI / 8; } }
    const got = []; for (let q = 0; q < 60 && got.length < 7; q++) { const u = x + (rnd() - 0.5) * (4 + q / 6), v = z + (rnd() - 0.5) * (4 + q / 6); if (!clear(u, v, WALK, 0.4) || got.some(p => Math.hypot(p[0] - u, p[1] - v) < 0.75)) continue; got.push([u, v]); spot(u, v, yaw + (rnd() - 0.5) * 1.4, 2, (got.length - rnd()) / 7); } }
  for (const L of made.values()) if (L.side !== 2 && !L.up) for (let k = 1; k < L.n; k++) { const p = L.pts[k]; if (!p.ok || p.hi - p.lo < 2.6 || p.hi > g.width[L.e] / 2 + 9 || !inside(p.x, p.z) || rnd() > 0.4) continue; const talk = p.hi - p.lo > 4.2 && rnd() < 0.5, c = p.hi - (talk ? 0.75 : 0.05), x = p.x + p.nx * c, z = p.z + p.nz * c; if (clear(x, z, WALK, talk ? 0.9 : 0.25)) spot(x, z, talk ? rnd() * 6.283 : Math.atan2(-p.nx, -p.nz) + (rnd() - 0.5), talk ? 4 : 3, rnd(), talk ? (rnd() < 0.7 ? 2 : 3) : 1, L.key, k); }
  // Grass is open to people where a path of a park is near and no track: the rest is verges, yards and fenced ground
  const paths = new Set(); for (const L of made.values()) if (L.side === 2 && L.up !== 2) for (const p of L.pts) if (p.ok) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) paths.add((Math.floor(p.x / 20) + a) * 65536 + Math.floor(p.z / 20) + b);
  const lawn = (x, z) => { if (!paths.has(Math.floor(x / 20) * 65536 + Math.floor(z / 20))) return false; for (let a = 0; a < 16; a++) for (const r of [6, 12, 18]) { const c = cell(x + Math.cos(a * Math.PI / 8) * r, z + Math.sin(a * Math.PI / 8) * r); if (c >= 0 && GROUND[c] & RAIL) return false; } return true; };
  const here = at(ti, tj); if (here) for (const [S, kinds, want, type, each] of [[here.walks, [1, 3, 6], WALK, 0, 90], [here.areas, [0], GREEN, 1, 260], [here.areas, [4], SAND, 7, 35]]) for (let p = 0; p < S.n; p++) if (kinds.includes(S.kind[p])) {
    const a = S.pt0[S.ring0[p]], b = S.pt0[S.ring0[p] + 1]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = a; k < b; k++) { x0 = Math.min(x0, S.xz[k * 2]); x1 = Math.max(x1, S.xz[k * 2]); z0 = Math.min(z0, S.xz[k * 2 + 1]); z1 = Math.max(z1, S.xz[k * 2 + 1]); }
    for (let n = Math.min(type === 7 ? 1500 : 400, (x1 - x0) * (z1 - z0) / PER / PER / each); n > 0 && spots.length < 12 * 900; n--) { const x = X0 + M + (x0 + (x1 - x0) * rnd()) / PER, z = Z0 + M + (z0 + (z1 - z0) * rnd()) / PER; if (inside(x, z) && !taken.has(Math.floor(x / 5) * 65536 + Math.floor(z / 5)) && clear(x, z, want, 1.3) && (type !== 1 || lawn(x, z))) spot(x, z, rnd() * 6.283, type, rnd(), some()); } }
  const stop = new Uint8Array(TILE * TILE * Q * Q / 8); for (let b = 0, k = 0; b < TILE * Q; b++) for (let a = 0, c = (b + M * Q) * SIZE + M * Q; a < TILE * Q; a++, c++, k++) if (GROUND[c] & (ROAD | HOUSE | WET | RAIL)) stop[k >> 3] |= 1 << (k & 7); // one bit for 25 cm: not for people on foot
  DECK = []; return { i: ti, j: tj, stop, own: Uint32Array.from(own), info: Float32Array.from(info), pts: Float64Array.from(pts), links: Uint32Array.from(links.flatMap(l => [l.p.L.key, l.p.k, l.p.end, l.q.L.key, l.q.k, l.q.end, l.first, l.count, l.up])), linkPts: Float64Array.from(lp), cross: Float64Array.from(cross), spots: Float64Array.from(spots) };
}
