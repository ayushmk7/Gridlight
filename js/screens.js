// The lit screens of the city: Times Square, smaller sets at Herald Square, Fulton Street, Flushing Main Street and Fordham Road. Every advert, name and shape here is invented.
// Two halves in one file. Pure, no three.js: screenJob() finds places for screens on real walls and builds their mesh, solids and light, in the worker (kind 'screens' of worker.js) and in node.
// On the page: prepare() gives every lit material the light of the screens, install() draws them. All screens share one program, one atlas and one small table of what each shows.
//   ctx.screens = { places, off, stats() }     off = true hides them, for comparing
// Self-check: node js/screens.js
import { TILE, PER, heightAt, random as dice } from './worldfile.js';

// axes: the streets they line, metres in the frame of geo.js; reach: how far from the axis a wall may stand; tall: highest edge above the pavement; share: of the walls that carry one; most: number
const PLACES = [
  { id: 'Times Square', reach: 42, tall: 76, share: 0.95, most: 320, roofs: 12, wide: 34, axes: [[[2, -245], [2, 350]], [[-65, -234], [-47, -153], [-26, -75], [-2, 3], [16, 85], [32, 164], [51, 249], [75, 334]]] },
  { id: 'Herald Square', reach: 38, tall: 34, share: 0.5, most: 26, roofs: 2, wide: 16, axes: [[[273, 790], [273, 1010]], [[226, 806], [257, 890], [295, 975]]] },
  { id: 'Fulton Street', reach: 20, tall: 17, share: 0.4, most: 22, roofs: 3, wide: 10, axes: [[[3460, 6541], [3910, 6531]]] },
  { id: 'Flushing Main Street', reach: 22, tall: 18, share: 0.62, most: 30, roofs: 4, wide: 11, axes: [[[11284, -6598], [11395, -6504], [11518, -6397]], [[11340, -6430], [11395, -6504], [11460, -6573]]] },
  { id: 'Fordham Road', reach: 30, tall: 16, share: 0.45, most: 22, roofs: 3, wide: 10, axes: [[[700, -13636], [762, -13636], [828, -13695], [898, -13751], [1017, -13795]]] },
];
const BACK = 0.35, DEEP = 0.4, FRONT = BACK + DEEP, LOW = 5.2; // m: the box stands on steel off the wall; its face; the lowest edge above the pavement
const KIND = { wall: 0, wrap: 1, ticker: 2, blade: 3, roof: 4 }, PART = { LED: 0, STEEL: 1, GRATE: 2, LETTERS: 3 };
const STRIDE = 12; // position 3, normal 3, metres on the face 2, width, height, number, part
const GRID = 72, HIGH = 10, CELL = 8, CELLS = GRID * GRID * HIGH; // the light grid
const { hypot, min, max, floor, ceil, abs, sin, cos, atan2, PI } = Math, clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const offAxis = (P, x, z) => { let d = 1e9; for (const l of P.axes) for (let k = 1; k < l.length; k++) { const [ax, az] = l[k - 1], dx = l[k][0] - ax, dz = l[k][1] - az, s = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1); d = min(d, hypot(x - ax - dx * s, z - az - dz * s)); } return d; };
const segments = (a, b, c, d) => { // shortest way between a-b and c-d
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]), to = (p, q, r) => { const x = r[0] - q[0], z = r[1] - q[1], s = clamp(((p[0] - q[0]) * x + (p[1] - q[1]) * z) / (x * x + z * z || 1), 0, 1); return hypot(p[0] - q[0] - x * s, p[1] - q[1] - z * s); };
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0 ? 0 : min(to(a, c, d), to(b, c, d), to(c, a, b), to(d, a, b));
};

const pause = () => new Promise(r => setTimeout(r)); let clock = 0; const rest = async () => { if (performance.now() - clock > 20) { await pause(); clock = performance.now(); } }; // other jobs of the worker wait no longer than this
// ---------------------------------------------------------------- the houses round a place
async function town(P, load) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of P.axes.flat()) { x0 = min(x0, x); x1 = max(x1, x); z0 = min(z0, z); z1 = max(z1, z); }
  const M = P.reach + 40, tiles = new Map(), houses = [], cells = new Map(); x0 -= M; x1 += M; z0 -= M; z1 += M;
  for (let i = floor((x0 - 60) / TILE); i <= floor((x1 + 60) / TILE); i++) for (let j = floor((z0 - 60) / TILE); j <= floor((z1 + 60) / TILE); j++) { // a house belongs to the tile of its middle and may stick out
    const t = await load(i, j); if (!t) continue; tiles.set(`${i},${j}`, t.height); const B = t.buildings; let home = null;
    for (let k = 0; k < B.n; k++) {
      if (k % 64 === 0) await rest(); if (!(B.flags[k] & 2) || !home) home = { top: 0, id: (i & 1023) * 1e6 + (j & 1023) * 1e4 + k }; home.top = max(home.top, B.top[k]);
      const r = B.ring0[k], a = B.pt0[r], n = B.pt0[r + 1] - a, V = [], W = [], F = []; let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
      for (let q = a; q < a + n; q++) { const x = B.xz[q * 2] / PER + i * TILE, z = B.xz[q * 2 + 1] / PER + j * TILE; V.push([x, z]); W.push(B.wall[q]); F.push(B.from[q]); bx0 = min(bx0, x); bx1 = max(bx1, x); bz0 = min(bz0, z); bz1 = max(bz1, z); }
      if (bx1 < x0 || bx0 > x1 || bz1 < z0 || bz0 > z1) continue;
      const h = { V, W, F, g: B.ground[k], y1: B.ground[k] + B.top[k], style: B.kind[k], home, n: houses.length, bx0, bx1, bz0, bz1, seen: -1 }; houses.push(h);
      for (let u = floor(bx0 / 16); u <= floor(bx1 / 16); u++) for (let v = floor(bz0 / 16); v <= floor(bz1 / 16); v++) { const c = u * 65536 + v; (cells.get(c) ?? cells.set(c, []).get(c)).push(h); }
    }
  }
  const holds = (V, x, z) => { let odd = false; for (let a = 0, b = V.length - 1; a < V.length; b = a++) if (V[a][1] > z !== V[b][1] > z && x < (V[b][0] - V[a][0]) * (z - V[a][1]) / (V[b][1] - V[a][1]) + V[a][0]) odd = !odd; return odd; };
  return { P, houses, cells, box: [x0, z0, x1, z1],
    inside: (x, z, y) => { for (const h of cells.get(floor(x / 16) * 65536 + floor(z / 16)) ?? []) if (h.y1 > y && x > h.bx0 && x < h.bx1 && z > h.bz0 && z < h.bz1 && holds(h.V, x, z)) return h; return null; }, // a house there that rises above y
    ground: (x, z) => { const i = floor(x / TILE), j = floor(z / TILE), h = tiles.get(`${i},${j}`); return h ? heightAt(h, x - i * TILE, z - j * TILE) + 0.15 : 0; } };
}

// ---------------------------------------------------------------- fronts: stretches of wall along the street, from left to right for who looks at them
async function fronts(T) {
  const { P } = T, out = [];
  for (const h of T.houses) {
    await rest();
    if (h.style > 0 && h.style < 7 && h.home.top < 45 || h.style === 11) continue; // flats and small houses, schools, churches
    const m = h.V.length, use = h.V.map((p, i) => { const q = h.V[(i + 1) % m]; return (h.W[i] === 2 || h.W[i] === 4) && offAxis(P, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2) < P.reach + 60; }); if (!use.includes(true)) continue;
    let s0 = use.indexOf(false); if (s0 < 0) { let far = -1; h.V.forEach((p, i) => { const d = offAxis(P, ...p); if (d > far) { far = d; s0 = i; } }); }
    for (let i = 0; i < m;) {
      const a = (s0 + i) % m; if (!use[a]) { i++; continue; } let n = 1; while (i + n < m && use[(a + n) % m] && h.F[(a + n) % m] === h.F[a]) n++; i += n;
      const pts = Array.from({ length: n + 1 }, (_, k) => h.V[(a + n - k) % m]); // against the ring: left to right
      const keep = [0, n], thin = (u, v) => { let far = 0.3, at = 0; for (let k = u + 1; k < v; k++) { const d = segments(pts[u], pts[v], pts[k], pts[k]); if (d > far) { far = d; at = k; } } if (at) { keep.push(at); thin(u, at); thin(at, v); } }; thin(0, n); keep.sort((x, y) => x - y);
      let Q = keep.map(k => pts[k]).filter((p, k, l) => !k || hypot(p[0] - l[k - 1][0], p[1] - l[k - 1][1]) > 0.2), from = 0; const E = []; for (let k = 1; k < Q.length; k++) { const l = hypot(Q[k][0] - Q[k - 1][0], Q[k][1] - Q[k - 1][1]), tx = (Q[k][0] - Q[k - 1][0]) / l, tz = (Q[k][1] - Q[k - 1][1]) / l; E.push({ p: Q[k - 1], q: Q[k], l, tx, tz, nx: -tz, nz: tx }); }
      for (let k = 1; k <= E.length; k++) if (k === E.length || E[k - 1].nx * E[k].tx + E[k - 1].nz * E[k].tz > 0.12) { const e = E.slice(from, k); from = k; trim(h, e, h.F[a]); } // cut where the wall turns inwards
    }
  }
  function trim(h, E, foot) { // only what lies near the axis
    let s = 0; const at = []; for (const e of E) { e.s = s; s += e.l; } const L = s, on = q => { const e = E.findLast(e => e.s <= q + 1e-6) ?? E[0], d = min(q - e.s, e.l), x = e.p[0] + e.tx * d, z = e.p[1] + e.tz * d; return offAxis(P, x, z) < P.reach && x > T.box[0] + 40 && x < T.box[2] - 40 && z > T.box[1] + 40 && z < T.box[3] - 40; };
    for (let q = 0, a = -1, n = ceil(L); q <= n; q++) { const v = q < n + 0 && on(min(q, L)) || q === n && on(L); if (v && a < 0) a = min(q, L); if (a >= 0 && (!v || q === n)) { const b = v ? L : min(q, L); if (b - a > 1.6) at.push([a, b]); a = -1; } }
    for (const [a, b] of at) { let g = -1e9; for (let q = a; q <= b; q += 3) { const [x, z, nx, nz] = spot(E, q); g = max(g, T.ground(x + nx * 2, z + nz * 2)); } out.push({ h, E, a, b, g, foot: foot ? h.g + foot : -1e9 }); }
  }
  return out;
}
const spot = (E, s) => { const e = E.findLast(e => e.s <= s + 1e-6) ?? E[0], d = clamp(s - e.s, 0, e.l); return [e.p[0] + e.tx * d, e.p[1] + e.tz * d, e.nx, e.nz]; };
// The line `off` metres before the wall from s0 to s1, round its corners in arcs: [x, z, normal x, z of the piece to the next, metres along the face]
function ribbon(E, s0, s1, off) {
  const o = []; const put = (x, z) => { const l = o.at(-1); if (l && hypot(x - l[0], z - l[1]) < 0.02) return; o.push([x, z, 0, 0, 0]); };
  for (let k = 0; k < E.length; k++) { const e = E[k], a = max(s0, e.s), b = min(s1, e.s + e.l); if (b - a < 1e-6) continue; put(e.p[0] + e.tx * (a - e.s) + e.nx * off, e.p[1] + e.tz * (a - e.s) + e.nz * off); put(e.p[0] + e.tx * (b - e.s) + e.nx * off, e.p[1] + e.tz * (b - e.s) + e.nz * off);
    const f = E[k + 1]; if (f && s1 > f.s + 1e-6 && off > 0) { const t0 = atan2(e.nz, e.nx); let t = atan2(f.nz, f.nx) - t0; t -= 2 * PI * Math.round(t / 2 / PI); const n = ceil(abs(t) / 0.27); for (let q = 1; q < n; q++) put(e.q[0] + cos(t0 + t * q / n) * off, e.q[1] + sin(t0 + t * q / n) * off); } }
  for (let k = 0; k + 1 < o.length; k++) { const p = o[k], q = o[k + 1], l = hypot(q[0] - p[0], q[1] - p[1]); p[2] = -(q[1] - p[1]) / l; p[3] = (q[0] - p[0]) / l; q[4] = p[4] + l; } return o;
}

// ---------------------------------------------------------------- which screens hang where
async function hang(T) {
  const { P } = T, all = [], ends = P.axes.flat(), mx = ends.reduce((a, e) => a + e[0], 0) / ends.length, mz = ends.reduce((a, e) => a + e[1], 0) / ends.length;
  // The middle of the place first, and narrow towers.
  const rank = f => { const [x, z] = spot(f.E, (f.a + f.b) / 2), L = f.b - f.a, H = min(f.h.y1 - f.g, 60); return L * H * (L < 21 && H > 45 ? 4 : 1) / (1 + (hypot(x - mx, z - mz) / 110) ** 2); }, F = (await fronts(T)).map(f => [rank(f), f]).sort((p, q) => q[0] - p[0]).map(p => p[1]);
  let roofs = 0; const signed = new Set();
  function add(f, kind, s0, s1, y0, y1) {
    if (all.length >= P.most) return null; const E = f.E, blade = kind === KIND.blade, roof = kind === KIND.roof; let line;
    if (blade) { const [x, z, nx, nz] = spot(E, s0); line = [[x + nx * BACK, z + nz * BACK, -nz, nx, 0], [x + nx * s1, z + nz * s1, 0, 0, s1 - BACK]]; } // sticks out of the wall; its face looks to the left
    else line = ribbon(E, s0, s1, roof ? -0.4 : FRONT);
    if (line.length < 2 || line.at(-1)[4] < 0.9) return null; const w = line.at(-1)[4];
    if (y1 > 70 && line.some(p => hypot(p[0] - 15, p[1] + 98.5) < 30)) return null; // the hero starts on the roof there: ROOF in player.js
    if (roof) { for (let s = s0; s <= s1; s += 1) { const [x, z, nx, nz] = spot(E, s); for (const o of [-0.5, -1.6]) { const u = T.inside(x + nx * o, z + nz * o, y0 - 1.6); if (!u || u.y1 > y0 + 0.2) return null; } } }
    else for (let k = 0; k + 1 < line.length; k++) { const [ax, az, nx, nz, u] = line[k], [bx, bz, , , v] = line[k + 1], n = ceil((v - u) / 0.5); for (let q = 0; q <= n; q++) for (const o of blade ? [-0.3, 0, 0.3] : [0.1, 0, -DEEP]) { const x = ax + (bx - ax) * q / n + nx * o, z = az + (bz - az) * q / n + nz * o; if (T.inside(x, z, y0 - 0.3) || y0 < T.ground(x, z) + 4) return null; } }
    for (const o of all) if (y0 < o.y1 + 0.5 && y1 > o.y0 - 0.5) for (let k = 0; k + 1 < line.length; k++) for (let q = 0; q + 1 < o.line.length; q++) if (segments(line[k], line[k + 1], o.line[q], o.line[q + 1]) < 0.55) return null;
    const c = { kind, line, w, y0, y1, h: y1 - y0, f, s0, s1, top: false }; all.push(c); return c;
  }
  for (const f of F) {
    await rest();
    const full = all.length + (P.tall > 60 ? 16 : 9); // no front takes all
    const { h, E, a, b, g, foot } = f, r = dice(Math.imul(h.home.id + floor(a * 7) | 0, 2654435761 | 0)), L = b - a, top = h.y1 - 0.6; let low = max(g + LOW, foot + 1.4); const high = min(top, g + P.tall), big = P.tall > 60;
    const slim = big && L < 21 && top - low > 45 && foot < 0;
    if (L > 6 && top - low < 60 && roofs < P.roofs && !signed.has(h.home) && h.y1 - g > 7 && r() < 0.6) { // open letters on the roof
      const e = E.reduce((p, q) => { const lp = min(p.s + p.l, b) - max(p.s, a), lq = min(q.s + q.l, b) - max(q.s, a); return lq > lp ? q : p; }), s0 = max(e.s, a) + 0.5, room = min(e.s + e.l, b) - 0.5 - s0, w = min(room, big ? 24 : 13); if (w > 5 && add(f, KIND.roof, s0 + (room - w) / 2, s0 + (room + w) / 2, h.y1 + 1.5, h.y1 + 1.5 + w * 0.2)) { roofs++; signed.add(h.home); }
    }
    if (high - low < 2.6 || L < 2) continue;
    if (L > (big ? 16 : 12) && !slim && foot < 0 && r() < (big ? 0.42 : 0.3)) { const y = low + (big ? 1.4 : 1); if (add(f, KIND.ticker, a + 0.3, b - 0.3, low, y)) low = y + 0.9; }
    const turns = E.filter((e, k) => k && e.s > a + 1 && e.s < b - 1 && e.nx * E[k - 1].nx + e.nz * E[k - 1].nz < 0.9).map(e => e.s), cut = [a, ...turns, b], free = []; let from = a + 0.35;
    for (let k = 0; k < turns.length; k++) { const s = turns[k], l = s - max(cut[k], from), m = cut[k + 2] - s, both = l > 5 && m > 5 && (big || l > 6 && m > 6); if (both && r() < (big ? 0.72 : 0.4)) { const u = min(l - 0.35, big ? 8 + 12 * r() : 5), v = min(m - 0.35, big ? 8 + 12 * r() : 5); free.push([from, s - u - 0.8, 0], [s - u, s + v, 1]); from = s + v + 0.8; } else { free.push([from, s - 0.35, 0]); from = s + 0.35; } }
    free.push([from, b - 0.35, 0]);
    const column = async (s0, s1, kind) => {
      const w = s1 - s0; if (w < 2 || r() > P.share) return; const lim = slim ? min(top, g + 96) : big ? min(high, g + (r() < 0.45 ? 76 : 24 + 34 * r())) : min(high, low + 11); let y = low, last = null, n = 0;
      while (await rest(), lim - y > 2.6 && all.length < full && n < (big ? 9 : 1)) { const left = lim - y; let q = w * [0.5, 0.56, 0.75, 1.2, 1.6, 0.62][r() * 6 | 0]; if (kind) q = w * (0.35 + 0.4 * r()); q = clamp(q, 2.8, big ? 35 : 8.5); if (left - q < 4.5) q = min(left, q + 4.5, big ? 35 : 9); q = min(q, left); if (add(f, kind ? KIND.wrap : KIND.wall, s0, s1, y, y + q)) last = all.at(-1); y += q + 0.8 + 1.3 * r() * r(); n++; }
      if (last) last.top = true;
    };
    for (const [s0, s1, kind] of free) {
      if (kind) { await column(s0, s1, 1); continue; } let s = s0, w = s1 - s0; if (w < 1) continue;
      if (w > 5 && r() < (big ? 0.35 : 0.55)) { const y = max(low, g + 6) + 2 * r(), t = min(high, y + (big ? 9 + 9 * r() : 5 + 3 * r())); if (t - y > 3 && add(f, KIND.blade, s + 0.4, big ? 2.6 : 1.9, y, t)) s += 1.3; } // for a blade s1 is how far it sticks out
      while (s1 - s > 2) { const left = s1 - s; let q = left < P.wide * 1.25 ? left : P.wide * (0.45 + 0.55 * r()); if (left - q < 4) q = left; if (q > P.wide * 1.3) q = left / 2 - 0.4; await column(s, s + q, 0); s += q + 0.8 + 1.2 * r(); }
    }
  }
  return all;
}

// ---------------------------------------------------------------- mesh, solids, light
function mesh(all, cx, cz) {
  const v = [], ix = [], solids = [], info = [];
  const quad = (a, b, c, d, n, w, h, id, part, uv = [[0, 0], [1, 0], [1, 1], [0, 1]]) => { const o = v.length / STRIDE; [a, b, c, d].forEach((p, k) => v.push(p[0] - cx, p[1], p[2] - cz, ...n, ...uv[k], w, h, id, part)); ix.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  // A bar or box: middle, half sizes along t, up and n; t, n: unit vectors on the ground
  const box = (x, y, z, t, n, a, b, c, part, sides = 63) => { const p = (i, j, k) => [x + t[0] * a * i + n[0] * c * k, y + b * j, z + t[1] * a * i + n[1] * c * k], A = 2 * a, B = 2 * b, C = 2 * c, u = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
    if (sides & 1) quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), [n[0], 0, n[1]], A, B, 0, part, u(A, B)); if (sides & 2) quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), [-n[0], 0, -n[1]], A, B, 0, part, u(A, B));
    if (sides & 4) quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), [0, 1, 0], A, C, 0, part, u(A, C)); if (sides & 8) quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), [0, -1, 0], A, C, 0, part, u(A, C));
    if (sides & 16) quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), [t[0], 0, t[1]], C, B, 0, part, u(C, B)); if (sides & 32) quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), [-t[0], 0, -t[1]], C, B, 0, part, u(C, B)); };
  all.forEach((s, id) => {
    const { line, w, h, y0, y1, kind } = s, ym = (y0 + y1) / 2, blade = kind === KIND.blade, roof = kind === KIND.roof, deep = blade ? 0.36 : DEEP, S = PART.STEEL; let bx = 0, bz = 0, nx = 0, nz = 0;
    for (let k = 0; k + 1 < line.length; k++) {
      const [ax, az, mx, mz, u] = line[k], [qx, qz, , , e] = line[k + 1], l = e - u, t = [(qx - ax) / l, (qz - az) / l], n = [mx, mz], x = (ax + qx) / 2, z = (az + qz) / 2; bx += x * l; bz += z * l; nx += mx * l; nz += mz * l;
      if (roof) { quad([ax, y0, az], [qx, y0, qz], [qx, y1, qz], [ax, y1, az], [mx, 0, mz], w, h, id, PART.LETTERS, [[u, 0], [e, 0], [e, h], [u, h]]);
        const at = (o, y, a, b, c, part = S, sides = 63) => box(x + mx * o, y, z + mz * o, t, n, a, b, c, part, sides); at(-0.75, y0 - 0.12, l / 2 + 0.3, 0.03, 0.55, PART.GRATE, 12); at(-1.3, y0 + 0.9, l / 2 + 0.3, 0.025, 0.025); for (const y of [y0 - 0.08, ym, y1]) at(-0.12, y, l / 2 + 0.2, 0.05, 0.05);
        for (let q = 0, m = max(1, Math.round(l / 2.6)); q <= m; q++) { const d = (q / m - 0.5) * l, X = x + t[0] * d, Z = z + t[1] * d; box(X - mx * 0.14, (y0 - 1.6 + y1) / 2, Z - mz * 0.14, t, n, 0.06, (y1 - y0 + 1.6) / 2, 0.06, S); box(X - mx * 1.3, (y0 - 1.6 + y0 + 0.95) / 2, Z - mz * 1.3, t, n, 0.04, 1.27, 0.04, S, 51); box(X - mx * 0.72, y0 - 0.2, Z - mz * 0.72, t, n, 0.04, 0.05, 0.6, S, 60);
          const o = v.length / STRIDE; box(X - mx * 0.7, y0 + h * 0.3, Z - mz * 0.7, t, n, 0.035, 0.04, 0.58, S, 60); for (let i = o; i < v.length / STRIDE; i++) { const back = (v[i * STRIDE] + cx - X) * mx + (v[i * STRIDE + 2] + cz - Z) * mz < -0.7; v[i * STRIDE + 1] += back ? -h * 0.3 - 0.1 : h * 0.28; } } // struts that slant down to the back
        solids.push(x - mx * 0.05, ym, z - mz * 0.05, l / 2, h / 2, 0.12, t[0], t[1], 1, x - mx * 0.75, y0 - 0.12, z - mz * 0.75, l / 2, 0.06, 0.55, t[0], t[1], 1); continue; }
      quad([ax, y0, az], [qx, y0, qz], [qx, y1, qz], [ax, y1, az], [mx, 0, mz], w, h, id, PART.LED, [[u, 0], [e, 0], [e, h], [u, h]]);
      if (blade) quad([qx - mx * deep, y0, qz - mz * deep], [ax - mx * deep, y0, az - mz * deep], [ax - mx * deep, y1, az - mz * deep], [qx - mx * deep, y1, qz - mz * deep], [-mx, 0, -mz], w, h, id, PART.LED, [[0, 0], [w, 0], [w, h], [0, h]]);
      box(x - mx * deep / 2, ym, z - mz * deep / 2, t, n, l / 2, h / 2, deep / 2, S, (blade ? 0 : 2) | 12 | (k === 0 ? 32 : 0) | (k + 2 === line.length ? 16 : 0));
      solids.push(x - mx * deep / 2, ym, z - mz * deep / 2, l / 2, h / 2, deep / 2, t[0], t[1], 1); if (l < 1) continue;
      if (blade) { for (const y of [y0 + 0.4, y1 - 0.4]) box(ax - t[0] * 0.2 - mx * deep / 2, y, az - t[1] * 0.2 - mz * deep / 2, t, n, 0.2, 0.07, 0.07, S, 15); continue; }
      for (let q = 0, m = max(1, Math.round(l / 4)); q <= m; q++) { const d = (q / m - 0.5) * (l - 0.4); for (const y of [y0 + 0.25, y1 - 0.25]) box(x + t[0] * d - mx * (DEEP + BACK / 2), y, z + t[1] * d - mz * (DEEP + BACK / 2), t, n, 0.05, 0.07, BACK / 2, S, 60); }
      if (s.top && w > 4) { // a walk on top, for those who mend it
        box(x - mx * (DEEP + BACK / 2), y1 - 0.03, z - mz * (DEEP + BACK / 2), t, n, l / 2, 0.03, BACK / 2, PART.GRATE, 12); solids.push(x - mx * (DEEP + BACK / 2), y1 - 0.03, z - mz * (DEEP + BACK / 2), l / 2, 0.03, BACK / 2, t[0], t[1], 0);
        for (const y of [0.55, 1.05]) box(x - mx * 0.05, y1 + y, z - mz * 0.05, t, n, l / 2, 0.02, 0.02, S, 13); for (let q = 0, m = max(1, Math.round(l / 2)); q <= m; q++) { const d = (q / m - 0.5) * (l - 0.06); box(x + t[0] * d - mx * 0.05, y1 + 0.53, z + t[1] * d - mz * 0.05, t, n, 0.02, 0.53, 0.02, S, 51); }
      }
    }
    const l = hypot(nx, nz) || 1; info.push(bx / w, ym, bz / w, nx / l, nz / l, w, h, kind);
  });
  return { data: new Float32Array(v), index: new Uint32Array(ix), solids: new Float32Array(solids), info: new Float32Array(info) };
}
async function light(T, all, x0, y0, z0) { // what each screen gives to each cell of the grid: cell, strength, direction it comes from
  const cell = [], gift = [], first = [0], spots = new Float32Array(CELLS * 2).fill(NaN); 
  const blind = new Uint8Array(CELLS), place = (i, j, k, c) => { // a cell whose middle is in a house looks from beside it, so that walls are not lit by darkness
    const x = x0 + (i + 0.5) * CELL, z = z0 + (k + 0.5) * CELL, y = y0 + (j + 0.5) * CELL; for (const [u, v] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4], [5, 5], [-5, 5], [5, -5], [-5, -5], [8, 0], [-8, 0], [0, 8], [0, -8]]) if (!T.inside(x + u, z + v, y)) { spots[c * 2] = x + u; spots[c * 2 + 1] = z + v; return; } blind[c] = 1; };
  const free = (x, y, z, X, Y, Z) => { // from cell to screen over the roofs, in steps of 2.5 m
    const n = ceil(hypot(X - x, Z - z) / 2.5); for (let q = 1; q < n; q++) { const s = q / n; if (T.inside(x + (X - x) * s, z + (Z - z) * s, y + (Y - y) * s)) return false; } return true; };
  for (const s of all) {
    const parts = []; for (let k = 0; k + 1 < s.line.length; k++) { const [ax, az, nx, nz, u] = s.line[k], [bx, bz, , , e] = s.line[k + 1], l = e - u; if (l < 0.8) continue; const m = ceil(l / 14), n = ceil(s.h / 14); for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) { const x = ax + (bx - ax) * (i + 0.5) / m, z = az + (bz - az) * (i + 0.5) / m, y = s.y0 + s.h * (j + 0.5) / n, A = l * s.h / m / n; parts.push([x, y, z, nx, nz, A]); if (s.kind === KIND.blade) parts.push([x, y, z, -nx, -nz, A]); } }
    const R = min(46, 12 + 2.2 * Math.sqrt(s.w * s.h)), [mx, , mz] = parts[parts.length >> 1] ?? [0, 0, 0]; if (parts.length) {
      const lo = (v, o, n) => clamp(floor((v - R - o) / CELL), 0, n), hi = (v, o, n) => clamp(floor((v + R - o) / CELL), -1, n - 1), ym = (s.y0 + s.y1) / 2;
      for (let k = lo(mz, z0, GRID); k <= hi(mz, z0, GRID); k++) { await rest(); for (let j = lo(ym, y0, HIGH); j <= hi(ym, y0, HIGH); j++) for (let i = lo(mx, x0, GRID); i <= hi(mx, x0, GRID); i++) {
        const c = (k * HIGH + j) * GRID + i; if (blind[c]) continue; if (spots[c * 2] !== spots[c * 2]) { place(i, j, k, c); if (blind[c]) continue; } const x = spots[c * 2], z = spots[c * 2 + 1], y = y0 + (j + 0.5) * CELL; let W = 0, X = 0, Y = 0, Z = 0;
        for (const [px, py, pz, nx, nz, A] of parts) { const dx = px - x, dy = py - y, dz = pz - z, q = dx * dx + dy * dy + dz * dz, d = Math.sqrt(q), face = -(dx * nx + dz * nz) / d; if (face < 0.03) continue; const w = A * face / (q + A / PI) * clamp(2 - 2 * d / R, 0, 1); W += w; X += w * dx / d; Y += w * dy / d; Z += w * dz / d; }
        if (W < 0.004) continue; const [px, py, pz, nx, nz] = parts[parts.length >> 1]; if (!free(x, y, z, px + nx * 0.6, py, pz + nz * 0.6)) continue; cell.push(c); gift.push(W, X, Y, Z); } } }
    first.push(cell.length);
  }
  return { first: new Uint32Array(first), cell: new Uint32Array(cell), gift: new Float32Array(gift) };
}
// load(i, j) -> a decoded tile with the drawn heights, or null. Gives plain arrays, or null where there is nothing to hang.
export async function screenJob(k, load, keep) {
  const P = PLACES[k], T = await town(P, load); const all = await hang(T); if (!all.length) return null; await pause(); clock = performance.now();
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, g = 1e9; for (const s of all) { g = min(g, s.f.g); for (const [x, z] of s.line) { x0 = min(x0, x); x1 = max(x1, x); z0 = min(z0, z); z1 = max(z1, z); } }
  const cx = Math.round((x0 + x1) / 2), cz = Math.round((z0 + z1) / 2), half = GRID * CELL / 2, at = [cx - half, g - 3, cz - half], m = mesh(all, cx, cz); await rest();
  if (keep) Object.assign(keep, { T, all }); return { cx, cz, at: new Float32Array(at), count: all.length, ...m, ...await light(T, all, ...at) };
}

// ---------------------------------------------------------------- the light of the screens, for every lit material
// One texture of 8 m cells round the nearest place: below, the square root of the light that arrives; above, the way it comes from. It is read by a line at the head of three's lights_fragment_end, so no other file knows about it.
const MOST = 6, uGrid = { value: null }, uGridAt = { value: null }; // uGridAt: corner of the grid as shaders count it, w: strength, 0 = none
export function prepare(ctx) {
  const { THREE } = ctx, T = uGrid.value = new THREE.Data3DTexture(new Uint8Array(CELLS * 8), GRID, HIGH * 2, GRID), V = uGridAt.value = new THREE.Vector4(), C = THREE.ShaderChunk; T.magFilter = T.minFilter = THREE.LinearFilter; T.needsUpdate = true;
  T.clone = () => T; V.clone = () => V; // three clones the uniforms of each material: these two stay the live ones
  for (const l of [THREE.UniformsLib.lights, ...Object.values(THREE.ShaderLib).map(s => s.uniforms).filter(u => u.ambientLightColor)]) Object.assign(l, { uScreenGrid: uGrid, uScreenAt: uGridAt });
  C.lights_pars_begin += `
uniform highp sampler3D uScreenGrid; uniform vec4 uScreenAt;
vec3 screenLight(vec3 p, vec3 n) {
  vec3 q = (p - uScreenAt.xyz) / vec3(${GRID * CELL}.0, ${HIGH * CELL}.0, ${GRID * CELL}.0); if (q.x < 0.0 || q.x > 1.0 || q.z < 0.0 || q.z > 1.0 || q.y < 0.0 || q.y > 1.5) return vec3(0.0);
  float y = clamp(q.y, 0.06, 0.94) * 0.5; vec3 c = textureLod(uScreenGrid, vec3(q.x, y, q.z), 0.0).rgb, f = textureLod(uScreenGrid, vec3(q.x, y + 0.5, q.z), 0.0).rgb * 2.0 - 1.0; f *= step(0.02, dot(f, f));
  return c * c * ${MOST}.0 * uScreenAt.w * (0.3 * (1.0 - min(length(f), 1.0)) + max(dot(n, f) * 0.9 + 0.1 * length(f), 0.0)) * smoothstep(1.5, 1.0, q.y);
}`;
  C.lights_fragment_end = `#if defined( RE_IndirectDiffuse )
  if (uScreenAt.w > 0.0) irradiance += screenLight(cameraPosition - vViewPosition * mat3(viewMatrix), normalize(geometryNormal * mat3(viewMatrix)));
#endif
` + C.lights_fragment_end;
}

// ---------------------------------------------------------------- what they show
// [name, line below, pattern of the ground, two colours of the ground, three inks]. Names from the shops of facade.js.
const ADS = [
  ['HOBNAIL', 'BOOTS FOR ROUGH WEATHER', 1, 0xff3b1f, 0xff7a1a, 0xffffff, 0x14181f, 0xffd23a], ['MOTH & MOON', 'A SCENT FOR AFTER DARK', 2, 0x1b0b46, 0x5a22b8, 0xf3c56b, 0xffffff, 0xff7ac8],
  ['BRASSWELL', 'HEAR THE WHOLE ROOM', 3, 0x00a7c4, 0x0a5fd6, 0x10131c, 0xffc400, 0xffffff], ['FENNEL & RYE', 'COFFEE UNTIL MIDNIGHT', 4, 0xf5e6c8, 0xe8b56a, 0xb5321c, 0xffffff, 0x3a1d10],
  ['HARROWGATE BROS', 'CLOCKMAKERS ON THE CORNER', 7, 0x071d2e, 0x0f4a5e, 0xe9d9b0, 0x0b0f14, 0xff5a36], ['EMBEROVEN', 'PIES OUT AT SIX', 2, 0xffb300, 0xff6a00, 0x9c4a14, 0xffe7b0, 0xc21f10],
  ['NINE SISTERS', 'EYEWEAR FOR BRIGHT DAYS', 7, 0xff5fa8, 0xffc2dc, 0xf0b48a, 0x141018, 0x16c2c8], ["CAPTAIN ROOK'S", 'RECORDS OLD AND ODD', 3, 0xffd000, 0xff3d7f, 0x0c0c12, 0xffffff, 0x19b5a5],
  ['YELLOW DOOR', 'COLOUR THAT STAYS', 0, 0xd60f3c, 0x7a0624, 0xf2c14e, 0xff2d55, 0xffffff], ['TWO PEARS', 'ICE CREAM ALL WINTER', 4, 0x9fe8dc, 0x38c6c0, 0xffe9c9, 0xff6f91, 0xc98647],
  ['COPPERPOT', 'KITCHENS WITH A TEMPER', 1, 0x103b2f, 0x1c6b4c, 0xe88a4a, 0xffd9b0, 0xffffff], ['PAPER KESTREL', 'KITES FOR TALL PEOPLE', 5, 0x4fc3ff, 0xd9f3ff, 0xff4a2b, 0xffd23a, 0x1c2f63],
  ['BRAMBLEWICK', 'UMBRELLAS THAT MEAN IT', 6, 0x26336b, 0x6f86d6, 0xffcf33, 0xe8453c, 0xffffff], ['GOOSEFEATHER', 'HATS WITH OPINIONS', 0, 0x12b886, 0x087f5b, 0x8a5136, 0x17202b, 0xffe066],
  ['QUILLFEATHER', 'A BOOK FOR EVERY STOP', 5, 0xfff1d6, 0xffc9a3, 0x2f3e9e, 0xe03131, 0xf5b301], ['LITTLE ANCHOR', 'LAMPS THAT WAIT UP', 7, 0x0b1026, 0x27306e, 0xffd166, 0xf08c4a, 0xffffff],
  ["UNCLE OSK'S", 'NOODLES TILL THE LAST TRAIN', 3, 0xe8290b, 0xff8a00, 0xffffff, 0xffd84d, 0x1f2937], ['ODDWICK', 'CHAIRS FOR LONG TALKS', 6, 0xf4a6c0, 0xc75b8d, 0x1fa3a0, 0xffe3a3, 0x24243a],
];
const BOARD = ADS.length, INKS = [[0x06142b, 0x0d3a66, 0xffffff, 0xffb000, 0x35d0ff], [0x083344, 0x0e7490, 0xffffff, 0xfde047, 0xa5f3fc], [0x0a0a0c, 0x1b1b22, 0xffb000, 0xffffff, 0x39ff88], [0x7a00ff, 0xff0080, 0xffffff, 0xffe600, 0x101010]]; // boards: time, weather, trains, countdown
const AW = 2048, AH = 1376, ART = 341, GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:-+'&!?/%", ROW = 160, ROWS = 8;
// Pictures, 100 x 100, y down: [ink 0, 1 or 2, path, shade from, to, along x or y]. Inks go to red, green and blue, the shading to alpha.
const circle = (x, y, r, q = r) => `M${x - r} ${y}a${r} ${q} 0 1 0 ${2 * r} 0a${r} ${q} 0 1 0 ${-2 * r} 0Z`, HEAD = 'M34 42C33 24 42 14 54 15C67 16 72 27 70 40L74 50C75 53 72 54 70 54L69 63C68 69 62 69 57 68L58 80C70 84 80 90 82 100L16 100C18 90 28 84 38 81L39 66C35 60 34 52 34 42Z';
const PICTURES = [
  [[1, 'M8 74L92 74L92 82C92 85 90 86 87 86L12 86C9 86 8 84 8 81Z', .5, .25], [0, 'M10 74L12 30C20 35 34 35 42 30L48 44C56 52 66 57 78 58C88 59 92 65 92 74Z', .75, .35], [2, 'M43 33L49 45L42 50L37 36ZM52 48L58 53L52 59L46 53ZM62 55L68 58L64 64L57 60Z', .7, .5], [2, 'M10 62L30 62L30 66L10 66Z', .6, .5], [1, 'M16 86L24 86L24 90L16 90ZM34 86L42 86L42 90L34 90ZM54 86L62 86L62 90L54 90ZM72 86L80 86L80 90L72 90Z', .3, .2]],
  [[0, 'M26 44C26 38 32 36 38 36L62 36C68 36 74 38 74 44L74 84C74 90 70 92 64 92L36 92C30 92 26 90 26 84Z', .9, .3, 'x'], [2, 'M31 56L69 56L69 83C69 87 66 88 63 88L37 88C34 88 31 87 31 83Z', .75, .35, 'x'], [1, 'M42 24L58 24L58 36L42 36Z', .8, .3, 'x'], [0, 'M38 8L62 8L62 24L38 24Z', .85, .3, 'x'], [1, 'M58 66A11 11 0 1 0 58 82A9 9 0 1 1 58 66Z', .6, .5]],
  [[0, 'M12 58C8 20 34 8 50 8C66 8 92 20 88 58L80 58C82 28 66 17 50 17C34 17 18 28 20 58Z', .8, .35], [0, 'M10 54C10 48 26 46 30 52L30 84C26 90 10 88 10 82Z', .75, .3, 'x'], [0, 'M90 54C90 48 74 46 70 52L70 84C74 90 90 88 90 82Z', .3, .75, 'x'], [1, 'M28 52C36 52 38 58 38 68C38 78 36 84 28 84Z', .7, .4], [1, 'M72 52C64 52 62 58 62 68C62 78 64 84 72 84Z', .7, .4], [2, circle(18, 68, 5), .7, .5], [2, circle(82, 68, 5), .7, .5]],
  [[0, 'M22 34L74 34L68 88C68 91 66 92 63 92L33 92C30 92 28 91 28 88Z', .85, .35, 'x'], [1, 'M24 50L72 50L69.5 72L26.5 72Z', .75, .45, 'x'], [2, 'M18 26L78 26C80 26 80 34 78 34L18 34C16 34 16 26 18 26Z', .8, .4], [2, 'M24 20L72 20L74 26L22 26Z', .7, .4], [2, circle(48, 61, 7), .6, .5], [1, 'M36 14C32 9 40 7 36 1L40 1C44 7 37 9 40 14ZM54 14C50 9 58 7 54 1L58 1C62 7 55 9 58 14Z', .5, .5]],
  [[1, 'M36 2L64 2L67 26L33 26ZM36 98L64 98L67 74L33 74Z', .6, .3, 'x'], [0, circle(50, 50, 33), .95, .3], [1, circle(50, 50, 26), .55, .45], [0, 'M48.6 28L51.4 28L51.4 52L48.6 52ZM50 48.6L68 58L67 61L49 51.6Z', .7, .7], [2, 'M49.4 50L50.6 50L41 70L39.6 69Z' + circle(50, 50, 3), .6, .6], [0, 'M49 26L51 26L51 30L49 30ZM49 70L51 70L51 74L49 74ZM26 49L30 49L30 51L26 51ZM70 49L74 49L74 51L70 51ZM83 47L88 47L88 53L83 53Z', .6, .6]],
  [[0, 'M10 60C10 34 90 34 90 60Z', .85, .45], [1, 'M6 60C10 54 16 64 22 60C28 54 34 64 40 60C46 54 54 64 60 60C66 54 72 64 78 60C84 54 90 64 94 60L94 66L6 66Z', .8, .5], [2, 'M10 66L90 66L82 82C81 84 79 85 77 85L23 85C21 85 19 84 18 82Z', .75, .35], [1, 'M34 46L38 54L35 55L31 47ZM49 43L51 43L51 53L49 53ZM66 46L69 47L65 55L62 54Z', .6, .6], [1, 'M36 32C30 25 42 21 36 12L41 12C46 21 35 25 41 32ZM56 32C50 25 62 21 56 12L61 12C66 21 55 25 61 32Z', .5, .5]],
  [[0, HEAD, .75, .4, 'x'], [1, 'M30 48C24 30 34 6 56 8C74 9 76 26 70 34C58 36 48 32 44 26C42 36 40 44 38 56C32 58 30 54 30 48Z', .6, .3], [2, 'M42 36L58 36C60 36 60 48 53 49C46 50 42 46 42 36ZM61 36L74 36C76 40 73 48 68 49C62 49 61 44 61 36Z', .85, .4], [1, 'M58 58L68 57C66 61 60 62 58 58Z', .5, .5], [2, 'M16 100C18 90 28 84 38 81C46 90 54 90 58 80C70 84 80 90 82 100Z', .7, .4], [2, circle(37, 62, 3.4), .8, .5]],
  [[0, circle(50, 50, 44), .7, .4], [1, circle(50, 50, 37) + circle(50, 50, 35.6), .5, .5], [1, circle(50, 50, 30) + circle(50, 50, 28.8), .5, .5], [1, circle(50, 50, 23) + circle(50, 50, 22), .5, .5], [2, circle(50, 50, 16), .7, .45], [1, circle(50, 50, 2.4), .5, .5], [1, 'M88 4L94 6L78 46L70 58L66 55L72 44Z', .8, .5]],
  [[0, 'M34 50L66 50L66 94L34 94Z', .95, .25, 'x'], [2, 'M37 42L63 42L63 50L37 50Z', .9, .3, 'x'], [1, 'M39 42L39 20C46 6 58 4 61 6L61 42Z', .85, .35, 'x'], [2, 'M34 60L66 60L66 62.5L34 62.5Z', .7, .4, 'x']],
  [[2, 'M30 48L70 48L51 97C50.5 98 49.5 98 49 97Z', .8, .35, 'x'], [0, 'M35 52L48 86L46 88L33 54ZM50 50L55 74L53 76L47 50Z', .5, .5], [1, circle(39, 36, 15), .85, .4], [0, circle(61, 36, 15), .85, .4], [1, circle(50, 19, 14), .9, .45], [2, circle(50, 5, 4), .7, .4]],
  [[0, 'M22 48C22 38 78 38 78 48L74 80C73 88 27 88 26 80Z', .9, .3, 'x'], [0, 'M76 54L92 40L96 43L80 70Z', .7, .4], [1, 'M22 56C8 50 6 74 25 74L25 69C13 69 14 58 23 61Z', .7, .4], [1, 'M28 41C32 32 68 32 72 41Z', .9, .5], [2, circle(50, 30, 4), .8, .4], [2, 'M34 28C28 20 40 16 34 6L38 6C44 16 33 20 39 28ZM60 28C54 20 66 16 60 6L64 6C70 16 59 20 65 28Z', .5, .5]],
  [[0, 'M50 4L84 36L50 74Z', .85, .55], [1, 'M50 4L16 36L50 74Z', .85, .55], [2, 'M49 4L51 4L51 74L49 74ZM16 35L84 35L84 37L16 37Z', .5, .5], [2, 'M49 74C40 80 62 84 52 90C46 94 50 98 56 99L55 97C50 96 52 94 56 90C62 83 46 80 51 74Z', .5, .5], [0, 'M46 82L54 78L54 86ZM60 90L52 88L58 96Z', .6, .5]],
  [[0, 'M50 8C76 8 94 28 94 50C88 44 80 44 74 50C68 44 58 44 50 50Z', .85, .4], [1, 'M50 8C24 8 6 28 6 50C12 44 20 44 26 50C32 44 42 44 50 50Z', .85, .4], [2, 'M50 8C62 18 74 34 74 50C68 44 58 44 50 50C42 44 32 44 26 50C26 34 38 18 50 8Z', .8, .5], [2, 'M48.6 48L51.4 48L51.4 84C51.4 96 34 96 34 84L37 84C37 92 48.6 92 48.6 84ZM49 2L51 2L51 9L49 9Z', .6, .4]],
  [[0, HEAD, .7, .4, 'x'], [1, 'M12 36C28 28 74 26 92 32C94 36 90 38 84 38C64 36 36 40 20 43C12 44 9 39 12 36Z', .7, .4], [1, 'M32 33C30 14 36 6 50 6C64 5 72 10 73 30C60 29 44 30 32 33Z', .75, .4], [2, 'M32 33C44 30 60 29 73 30L73 24C60 23 44 24 31.5 27Z', .7, .5], [2, 'M68 28C74 14 84 8 92 8C88 18 80 26 70 29Z', .8, .5], [1, 'M57 59L68 57L67 60L58 61Z', .5, .5], [2, 'M16 100C18 90 28 84 38 81L46 100Z', .7, .4], [1, 'M46 100L38 81C46 88 54 88 58 80C70 84 80 90 82 100Z', .6, .3]],
  [[0, 'M12 72L84 72L84 88L12 88C8 88 8 72 12 72Z', .8, .4], [2, 'M18 75L84 75L84 85L18 85Z', .95, .7], [1, 'M20 54L90 54C94 54 94 70 90 70L20 70Z', .8, .4], [2, 'M20 57L86 57C88 60 88 64 86 67L20 67Z', .95, .7], [2, 'M50 48C40 36 24 36 14 42L14 12C24 6 40 6 50 18C60 6 76 6 86 12L86 42C76 36 60 36 50 48Z', .95, .7], [0, 'M50 52C40 40 24 40 10 47L10 43C24 35 40 36 50 48C60 36 76 35 90 43L90 47C76 40 60 40 50 52Z', .6, .4], [0, 'M22 18C30 14 38 15 44 20L44 22C38 18 30 17 22 21ZM22 25C30 21 38 22 44 27L44 29C38 25 30 24 22 28ZM78 18C70 14 62 15 56 20L56 22C62 18 70 17 78 21ZM78 25C70 21 62 22 56 27L56 29C62 25 70 24 78 28Z', .5, .5]],
  [[0, 'M34 10L66 10L84 50L16 50Z', .95, .6], [1, 'M47 50L53 50L53 82L47 82Z', .8, .3, 'x'], [1, 'M30 82C38 78 62 78 70 82L74 92L26 92Z', .8, .35], [2, 'M66 50L68 50L68 64L66 64Z' + circle(67, 66, 2.6), .6, .5], [2, 'M8 66L16 62L17 64L9 68ZM92 66L84 62L83 64L91 68Z', .5, .5]],
  [[0, 'M8 50L92 50C92 74 76 88 62 88L38 88C24 88 8 74 8 50Z', .9, .35], [2, 'M12 58L88 58C87 62 86 65 84 68L16 68C14 65 13 62 12 58Z', .7, .4], [1, 'M12 50C14 40 24 46 28 40C34 34 40 46 48 40C56 34 62 46 70 40C78 36 86 40 88 50Z', .85, .5], [1, 'M56 40C52 30 62 24 57 8L60 8C66 24 56 30 60 40ZM66 40C62 30 72 24 67 8L70 8C76 24 66 30 70 40Z', .7, .5], [2, 'M50 2L54 1L74 42L71 43ZM60 1L64 0L79 42L76 43Z', .8, .5]],
  [[0, 'M28 10C40 4 64 4 72 10L70 52L30 52Z', .85, .4], [0, 'M20 52L80 52C86 52 86 66 80 66L20 66C14 66 14 52 20 52Z', .8, .4], [2, 'M22 66L28 66L22 96L17 96ZM78 66L72 66L78 96L83 96Z', .5, .3], [0, 'M14 36C20 34 22 38 22 44L22 54L14 54C10 46 10 38 14 36ZM86 36C80 34 78 38 78 44L78 54L86 54C90 46 90 38 86 36Z', .8, .4], [1, 'M36 32L64 32L62 50L38 50Z', .9, .5]],
];
function atlas(THREE) {
  const pen = () => { const c = document.createElement('canvas'); c.width = AW; c.height = AH; return c.getContext('2d', { willReadFrequently: true }); }, a = pen(), b = pen(), wide = []; for (const [g, c] of [[a, '#000'], [b, '#808080']]) { g.fillStyle = c; g.fillRect(0, 0, AW, AH); }
  PICTURES.forEach((l, i) => { for (const g of [a, b]) g.setTransform(3.2, 0, 0, 3.2, i % 6 * ART + 10.5, (i / 6 | 0) * ART + 10.5); for (const [ink, d, s, t, way] of l) { const p = new Path2D(d), f = b.createLinearGradient(...way ? [15, 0, 85, 0] : [0, 5, 0, 95]); for (const [k, v] of [[0, s], [1, t]]) f.addColorStop(k, `rgb(${v * 255},${v * 255},${v * 255})`); a.fillStyle = ['#f00', '#0f0', '#00f'][ink]; a.fill(p, 'evenodd'); b.fillStyle = f; b.fill(p, 'evenodd'); } });
  for (const g of [a, b]) g.setTransform(1, 0, 0, 1, 0, 0); a.fillStyle = '#f00'; a.textBaseline = 'middle';
  const faces = ['900 58px "Arial Black", Helvetica, Arial, sans-serif', '700 60px Georgia, serif', 'italic 800 60px Helvetica, Arial, sans-serif', '700 60px "Trebuchet MS", Verdana, sans-serif'], put = (text, x, y, most) => { const w = min(a.measureText(text).width, most); a.fillText(text, x + 4, y, most); return (w + 8) / ART; };
  ADS.forEach(([name, line], i) => { const x = i % 6 * ART, q = i / 6 | 0; a.font = faces[i % 4]; const n = put(name, x, 1024 + q * 64 + 33, 328); a.font = '700 24px Helvetica, Arial, sans-serif'; wide.push([n, put(line, x, 1216 + q * 32 + 17, 328)]); });
  a.font = '700 56px Menlo, Consolas, monospace'; a.textAlign = 'center'; [...GLYPHS].forEach((c, i) => a.fillText(c, i * 32 + 16, 1312 + 34, 30));
  const p = a.getImageData(0, 0, AW, AH).data, q = b.getImageData(0, 0, AW, AH).data; for (const g of [a, b]) g.canvas.width = g.canvas.height = 1; for (let k = 3; k < p.length; k += 4) p[k] = q[k - 3];
  const T = new THREE.DataTexture(new Uint8Array(p.buffer), AW, AH); T.generateMipmaps = true; T.minFilter = THREE.LinearMipmapLinearFilter; T.magFilter = THREE.LinearFilter; T.anisotropy = 8; T.onUpdate = () => { T.image.data = null; }; T.needsUpdate = true; return { T, wide };
}

const LOOK = `
uniform sampler2D uAtlas, uText; uniform vec4 uInk[${(ADS.length + 4) * 5}]; uniform vec4 uLevel; uniform float uClock; uniform vec4 uNow; // level: brightness, cap in the mirror, day, -; now: minutes of the day, next train, -, -
flat varying vec4 vShow, vMore; flat varying vec4 vBox; varying vec2 vFace; varying vec3 vAt;
float gFoot = 0.01; vec2 gX = vec2(0.0), gY = vec2(0.0); // metres on the face that one pixel covers
float sh(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float edge(float d, float w) { return clamp(d / max(w, 1e-4) + 0.5, 0.0, 1.0); }
int gWay = 0; mat3 gSpin = mat3(1.0); // the version of an advert: its ground in other colours, another pattern, another layout
vec4 ink(int ad, int k) { vec4 c = uInk[ad * 5 + k]; if (k < 2 && ad < ${BOARD}) c.rgb = clamp(gSpin * c.rgb, 0.0, 1.0); return c; }
// A piece of the atlas. o, s: its corner and size in texels, q: 0..1 over it with y up, m: metres it fills (rotated text: turn)
vec4 tap(vec2 o, vec2 s, vec2 q, vec2 m, bool turn) {
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec4(0.0, 0.0, 0.0, 0.5);
  vec2 k = s / m, a = (turn ? vec2(gX.y, -gX.x) : gX) * k, b = (turn ? vec2(gY.y, -gY.x) : gY) * k; vec4 c = textureGrad(uAtlas, (o + vec2(q.x, 1.0 - q.y) * s) / vec2(${AW}.0, ${AH}.0), vec2(a.x, -a.y) / vec2(${AW}.0, ${AH}.0), vec2(b.x, -b.y) / vec2(${AW}.0, ${AH}.0));
  float sharp = clamp(1.0 / max(max(length(a), length(b)), 1e-3), 1.0, 5.0); c.rgb = clamp((c.rgb - 0.5) * sharp + 0.5, 0.0, 1.0); return c;
}
vec4 art(int ad, vec2 q, float m) { return tap(vec2(float(ad % 6), float(ad / 6)) * ${ART}.0, vec2(${ART}.0), q, vec2(m), false); }
void paint(inout vec3 c, int ad, vec4 t) { float s = 0.45 + 1.1 * t.a; c = mix(c, ink(ad, 2).rgb * s, t.r); c = mix(c, ink(ad, 3).rgb * s, t.g); c = mix(c, ink(ad, 4).rgb * s, t.b); }
float name_(int ad, vec2 q, float w, bool turn) { float n = ink(ad, 2).w; return tap(vec2(float(ad % 6) * ${ART}.0, 1024.0 + float(ad / 6) * 64.0), vec2(n * ${ART}.0, 64.0), q / vec2(w, w * 64.0 / (n * ${ART}.0)) + 0.5, vec2(w, w * 64.0 / (n * ${ART}.0)), turn).r; } // q from its middle, w metres wide
float line_(int ad, vec2 q, float w, bool turn) { float n = ink(ad, 3).w; return tap(vec2(float(ad % 6) * ${ART}.0, 1216.0 + float(ad / 6) * 32.0), vec2(n * ${ART}.0, 32.0), q / vec2(w, w * 32.0 / (n * ${ART}.0)) + 0.5, vec2(w, w * 32.0 / (n * ${ART}.0)), turn).r; }
float glyph(float g, vec2 q, float h) { return tap(vec2(g * 32.0, 1312.0), vec2(32.0, 64.0), q, vec2(h * 0.5, h), false).r; }
float letters(int row, vec2 q, float h) { float x = q.x / (h * 0.5), i = floor(x); if (i < 0.0 || i >= ${ROW}.0 || q.y < 0.0 || q.y > h) return 0.0; float g = floor(texelFetch(uText, ivec2(int(i), row), 0).r * 255.0 + 0.5); return glyph(g, vec2(fract(x), q.y / h), h); } // q from the lower left of the line
vec3 field(int ad, vec2 p, vec2 S, float t, float v) { // the ground of an advert
  vec3 a = ink(ad, 0).rgb, b = ink(ad, 1).rgb, c = ink(ad, 4).rgb; int kind = (int(ink(ad, 0).w + 0.5) + gWay * 3) % 8; float m = min(S.x, S.y), w = gFoot * 1.5; vec2 q = p - S * vec2(0.5, 0.55); vec3 base = mix(a, b, p.y / S.y);
  if (kind == 1) { float s = m * 0.32, x = (p.x + p.y * 0.6 - t * m * 0.07) / s; return mix(a, b, edge(abs(fract(x) - 0.5) * s - s * 0.25, w)); }
  if (kind == 2) { float n = 14.0, x = atan(q.y, q.x) / 6.2832 * n + t * 0.25, r = length(q); return mix(a, b, edge((abs(fract(x) - 0.5) - 0.25) * r * 6.2832 / n, w) * (0.35 + 0.65 * smoothstep(0.0, m, r))); }
  if (kind == 3) { float s = m * 0.24, r = length(q) - t * m * 0.10; return mix(a, b, edge(abs(fract(r / s) - 0.5) * s - s * 0.25, w)); }
  if (kind == 4) { float s = m * 0.085; vec2 g = mat2(0.8, 0.6, -0.6, 0.8) * p / s, f = fract(g) - 0.5; float r = 0.10 + 0.42 * smoothstep(-0.1, 1.0, p.y / S.y + 0.15 * sin(t * 0.8 + p.x / m * 3.0)); return mix(a, b, edge((r - length(f)) * s, w)); }
  if (kind == 5) { vec3 o = base; for (int i = 0; i < 3; i++) { float k = float(i), h = S.y * (0.42 - 0.13 * k) + m * 0.06 * sin(p.x / m * (4.0 + k) + t * (0.25 + 0.3 * k) + k * 2.0); o = mix(o, mix(b, c, 0.25 + 0.3 * k), edge(h - p.y, w)); } return o; }
  if (kind == 6) { vec3 o = base; for (int i = 0; i < 3; i++) { float k = float(i), s = m * (0.13 + 0.05 * k), x = (p.x + t * m * (0.015 + 0.03 * k)) / s, h = S.y * (0.24 + 0.34 * sh(floor(x) + k * 31.0)) * (1.1 - 0.28 * k); o = mix(o, a * (0.75 - 0.24 * k), edge(h - p.y, w)); vec2 g = vec2(fract(x) * 5.0, p.y / s * 5.0), f = fract(g); o += ink(ad, 2).rgb * 0.8 * step(p.y, h - s * 0.2) * step(0.62, sh(dot(floor(g), vec2(3.1, 7.7)) + floor(x) * 5.0 + k)) * step(0.3, f.x) * step(0.4, f.y) * smoothstep(0.12, 0.05, w / s); } return o; }
  if (kind == 7) return mix(base, b * 1.25, edge(m * (0.40 + 0.015 * sin(t * 1.3)) - length(q), w));
  return base;
}
vec3 poster(int ad, vec2 p, vec2 S, float t, float seed) {
  float a = S.x / S.y, in_ = 1.0 - exp(-t * 3.0), v = fract(seed * 7.31), n = ink(ad, 2).w; vec3 c = field(ad, p, S, t, v);
  if (a > 4.5) { // a long band: name, picture, name ...
    float h = S.y * 0.62, w = h * n * ${ART}.0 / 64.0, step_ = w + S.y * 1.9, x = mod(p.x + t * S.y * 0.55, step_); float s = S.y * 0.94; paint(c, ad, art(ad, vec2(x - w - S.y * 0.45, p.y - S.y * 0.03) / s, s)); return mix(c, ink(ad, 4).rgb, name_(ad, vec2(x - w * 0.5, p.y - S.y * 0.5), w, false));
  }
  if (gWay == 1 && a > 0.4) { // the name in rows that run against each other, the picture over them
    float h = min(S.y / 5.0, S.x / 3.0), i = floor(p.y / h), w = h * 0.8 * n * ${ART}.0 / 64.0, x = mod(p.x + (mod(i, 2.0) * 2.0 - 1.0) * t * h * 0.35 + i * 2.7, w * 1.12) - w * 0.56; c = mix(c, mod(i, 3.0) < 1.0 ? ink(ad, 4).rgb : ink(ad, 1).rgb * 0.45, name_(ad, vec2(x, (fract(p.y / h) - 0.5) * h), w, false));
    float s = min(S.x, S.y) * (0.78 + 0.04 * sin(t * 0.9)); paint(c, ad, art(ad, (p - S * 0.5) / s + 0.5, s)); return c;
  }
  if (v < 0.07 && a > 0.6 && a < 3.0) { // the picture many times, every other one in other colours
    float s = min(S.x, S.y) / 2.0; vec2 g = (p + vec2(0.0, 0.25 * s)) / s, i = floor(g); bool odd = mod(i.x + i.y, 2.0) > 0.5; c = odd ? ink(ad, 1).rgb : ink(ad, 0).rgb; vec4 q = art(ad, (fract(g) - 0.5) / (0.9 + 0.05 * sin(t * 2.0 + i.x + i.y)) + 0.5, s); if (odd) q.rgb = q.gbr; paint(c, ad, q);
    float w = min(S.x * 0.8, S.y * 0.22 * n * ${ART}.0 / 64.0), h = w * 64.0 / (n * ${ART}.0); vec2 d = abs(p - vec2(S.x * 0.5, S.y * 0.14)) - vec2(w * 0.56, h * 0.62); c = mix(c, ink(ad, 0).rgb * 0.35, edge(-max(d.x, d.y), gFoot)); return mix(c, ink(ad, 4).rgb, name_(ad, p - vec2(S.x * 0.5, S.y * 0.14), w, false));
  }
  if (gWay == 2 && a > 0.42) { // the picture close up, cut by the edge, the name on a strip below
    float s = max(S.x, S.y) * (1.2 + 0.012 * t), w = min(S.x * 0.86, S.y * 0.17 * n * ${ART}.0 / 64.0), h = w * 64.0 / (n * ${ART}.0); paint(c, ad, art(ad, (p - S * vec2(v < 0.5 ? 0.34 : 0.66, 0.56)) / s + 0.5, s));
    c = mix(c, vec3(0.05, 0.05, 0.08), edge(h * 1.5 - p.y, gFoot)); return mix(c, vec3(1.0), name_(ad, p - vec2(S.x * 0.5, h * 0.75), w, false));
  }
  float s, w; vec2 at, tx; bool turn = a < 0.42;
  if (turn) { s = S.x * 0.98; at = vec2(0.5 * S.x, S.y - s * 0.56); tx = vec2(0.5 * S.x, (S.y - s * 1.1) * 0.5); w = min((S.y - s * 1.15) * 0.92, S.x * 0.62 * n * ${ART}.0 / 64.0); }
  else if (a > 1.25) { float side = v < 0.5 ? -1.0 : 1.0; s = min(S.y * 0.94, S.x * 0.5); at = vec2(0.5 * S.x + side * (0.5 * S.x - s * 0.56), 0.5 * S.y); tx = vec2(0.5 * S.x - side * s * 0.54, 0.54 * S.y); w = min((S.x - s * 1.12) * 0.94, S.y * 0.42 * n * ${ART}.0 / 64.0); }
  else { s = min(S.x * 0.94, S.y * 0.66); at = vec2(0.5 * S.x, S.y - s * 0.55); tx = vec2(0.5 * S.x, (S.y - s * 1.08) * 0.6); w = min(S.x * 0.90, (S.y - s) * 0.5 * n * ${ART}.0 / 64.0); }
  at += vec2(sin(t * 0.5 + seed * 9.0) * 0.015, 0.02 * sin(t * 1.1)) * s + (1.0 - in_) * vec2(fract(seed * 3.7) < 0.5 ? S.x : 0.0, fract(seed * 3.7) < 0.5 ? 0.0 : -S.y); float z = s * (0.94 + 0.05 * in_ + 0.006 * t);
  vec4 back = art(ad, (p - at - vec2(0.03, -0.035) * s) / z + 0.5, z); c *= 1.0 - 0.35 * max(back.r, max(back.g, back.b)); paint(c, ad, art(ad, (p - at) / z + 0.5, z)); // its shadow, then itself
  vec2 q = p - tx; if (turn) q = vec2(q.y, -q.x); float later = 1.0 - exp(-max(t - 0.35, 0.0) * 5.0); q.x += (1.0 - later) * w; vec3 word = dot(ink(ad, 0).rgb + ink(ad, 1).rgb, vec3(0.5)) > 1.1 ? ink(ad, 3).rgb * 0.8 : vec3(1.0);
  if (dot(ink(ad, 0).rgb + ink(ad, 1).rgb, vec3(0.5)) > 1.1 && dot(word, vec3(0.33)) > 0.4) word = vec3(0.05, 0.05, 0.09);
  c = mix(c, word, name_(ad, q, w, turn)); float h = w * 64.0 / (n * ${ART}.0), u = min(w, h * 0.42 * ink(ad, 3).w * ${ART}.0 / 32.0); return mix(c, word, line_(ad, q + vec2(0.0, h * 0.78), u, turn) * step(q.x, u * (min(t * 0.7, 2.0) - 0.5)));
}
float words(int row, float n, vec2 p, vec2 at, float w) { float h = w / n * 2.0; return letters(row, p - at + vec2(w * 0.5, h * 0.5), h); } // n letters of a row, w metres wide, about the point at
vec3 board(int k, vec2 p, vec2 S, float t, float seed) { // facts of this city
  int ad = ${BOARD} + k; float a = S.x / S.y, w = gFoot * 1.5; vec3 c = mix(ink(ad, 0).rgb, ink(ad, 1).rgb, p.y / S.y), A = ink(ad, 2).rgb, B = ink(ad, 3).rgb, C = ink(ad, 4).rgb; vec2 M = S * 0.5;
  if (a > 4.5) return mix(c * 0.4, B, letters(${6}, vec2(p.x + t * S.y * 0.9 - S.x * 0.6, p.y - S.y * 0.14), S.y * 0.72));
  if (k == 0) { // a clock with hands, and the time
    float m = min(S.x, S.y) * (a > 1.3 ? 0.44 : 0.36); vec2 o = a > 1.3 ? vec2(m * 1.2, M.y) : vec2(M.x, S.y - m * 1.2), q = p - o; float r = length(q), f = atan(q.x, q.y) / 6.2832, tick = abs(fract(f * 12.0) - 0.5); c = mix(c, C * 0.35, edge(m - r, w)); c = mix(c, vec3(0.95), edge(m * 0.93 - r, w)); c = mix(c, vec3(0.02), edge(r - m * 0.76, w) * edge(m * 0.88 - r, w) * edge((tick - 0.44) * r * 0.52, w));
    for (int i = 0; i < 3; i++) { float g = (i == 0 ? uNow.x / 720.0 : i == 1 ? uNow.x / 60.0 : floor(uClock) / 60.0) * 6.2832; vec2 d = vec2(sin(g), cos(g)); float l = dot(q, d), len = m * (i == 0 ? 0.5 : i == 1 ? 0.74 : 0.8), th = m * (i == 0 ? 0.05 : i == 1 ? 0.034 : 0.014); c = mix(c, i == 2 ? vec3(0.9, 0.05, 0.03) : vec3(0.02), edge(th - abs(dot(q, vec2(d.y, -d.x))), w) * edge(min(l + m * 0.12, len - l), w)); }
    vec2 u = a > 1.3 ? vec2((S.x + m * 2.3) * 0.5, S.y * 0.56) : vec2(M.x, (S.y - m * 2.3) * 0.56); float W = a > 1.3 ? (S.x - m * 2.5) * 0.95 : S.x * 0.86; c = mix(c, A, words(0, 5.0, p, u, min(W, S.y * 0.9))); return mix(c, B, words(1, 14.0, p, u - vec2(0.0, min(W, S.y * 0.9) * 0.32), W));
  }
  if (k == 1) { // the weather
    float m = min(S.x, S.y) * 0.3; vec2 q = p - vec2(M.x, S.y * 0.68); float r = length(q), f = atan(q.y, q.x) + t * 0.2; bool wet = uNow.z > 0.5, snow = uNow.z > 1.5, dim = wet || uNow.w > 0.5;
    if (uNow.y > 0.5) { c *= 0.45; vec2 g = p / (m * 0.42), i = floor(g), o = vec2(sh(dot(i, vec2(3.7, 9.1))), sh(dot(i, vec2(8.3, 2.9)))) * 0.7 + 0.15; if (!dim) c = mix(c, A, edge(m * 0.022 * (0.6 + 0.8 * sh(i.x + i.y * 7.0)) - length(fract(g) - o) * m * 0.42, w) * step(0.45, sh(dot(i, vec2(5.1, 1.7)))) * (0.6 + 0.4 * sin(t * 2.0 + i.x * 3.0 + i.y))); c = mix(c, vec3(0.98, 0.94, 0.78), edge(m * 0.68 - r, w) * edge(length(q - vec2(0.3, 0.16) * m) - m * 0.6, w) * (dim ? 0.4 : 1.0)); } // the moon among stars
    else c = mix(c, B, edge(m * (0.62 + 0.16 * step(0.5, fract(f / 6.2832 * 12.0)) * step(m * 0.5, r)) - r, w) * (wet ? 0.35 : 1.0));
    if (dim) { float d = min(min(length(q + vec2(m * 0.5, m * 0.25)) - m * 0.36, length(q + vec2(-m * 0.05, m * 0.05)) - m * 0.48), length(q + vec2(-m * 0.55, m * 0.28)) - m * 0.34); c = mix(c, A * 0.8, edge(-d, w)); }
    if (snow) { vec2 g = vec2(p.x + 0.1 * m * sin(t + p.y / m), p.y + t * m * 0.5) / (m * 0.3), i = floor(g); c = mix(c, A, step(p.y, S.y * 0.6) * step(0.45, sh(dot(i, vec2(3.3, 1.9)))) * edge((0.2 - length(fract(g) - 0.5)) * m * 0.3, w)); }
    else if (wet) { vec2 g = vec2(p.x + p.y * 0.2, p.y + t * m * 2.4) / (m * vec2(0.26, 0.6)); c = mix(c, C, step(p.y, S.y * 0.6) * step(0.45, sh(floor(g.x) * 3.3 + floor(g.y))) * edge((0.09 - abs(fract(g.x) - 0.5)) * m * 0.26, w) * step(0.35, fract(g.y))); }
    c = mix(c, A, words(2, 10.0, p, vec2(M.x, S.y * 0.29), min(S.x * 0.92, S.y * 1.5))); return mix(c, B, words(1, 14.0, p, vec2(M.x, S.y * 0.11), min(S.x * 0.86, S.y * 1.2)));
  }
  if (k == 2) { // the next trains under this place
    float n = 22.0, W = S.x * 0.95, h = min(W / n * 2.0, S.y * 0.2), y = S.y - h * 1.5; if (a < 0.8) h = W / n * 2.0; c = mix(c, C * 0.25, edge(p.y - (S.y - h * 1.9), w)); vec2 o = vec2(M.x - h * 0.25 * n, 0.0); c = mix(c, A, letters(3, p - o - vec2(0.0, y), h)); for (int i = 0; i < 2; i++) c = mix(c, i == 0 ? B : A, letters(4 + i, p - o - vec2(0.0, y - h * 1.5 * float(i + 1)), h)); float r = S.y * 0.09; vec2 q = vec2(mod(p.x + t * S.x * 0.12, S.x * 1.6) - S.x * 0.3, p.y - r * 1.2); // a train runs along the foot
    vec2 d = abs(q) - vec2(S.x * 0.28, r); c = mix(c, vec3(0.75, 0.78, 0.8), edge(-max(d.x, d.y), w)); return mix(c, vec3(0.05, 0.09, 0.14), edge(-max(abs(fract(q.x / r / 1.6) - 0.5) * 1.6 * r - 0.5 * r, abs(q.y - r * 0.25) - 0.4 * r), w) * step(d.x, -r * 0.3));
  }
  float left = 9.0 - floor(mod(t, 10.0)), f = fract(t), m = min(S.x, S.y); vec2 q = p - M; c = mix(ink(ad, 0).rgb, ink(ad, 1).rgb, edge(fract(atan(q.x, q.y) / 6.2832 + 1.0) * 6.2832 * length(q) - f * 6.2832 * length(q), w)); c = mix(c, C, edge(m * 0.36 - length(q), w)); c = mix(c, B, edge(m * 0.36 - length(q), w) * edge(length(q) - m * 0.33, w)); // counting down
  float h = m * (0.62 - 0.1 * f); return mix(c, A, glyph(26.0 + left, q / vec2(h * 0.5, h) + 0.5, h));
}
vec3 show(int code, vec2 p, vec2 S, float t, float seed) {
  int ad = code % 64; gWay = code / 64; float g = gWay == 0 ? 0.0 : gWay == 1 ? 1.0 : gWay == 2 ? -1.0 : 2.6, c = cos(g), u = (1.0 - c) / 3.0, s = sin(g) * 0.57735; gSpin = mat3(c + u, u + s, u - s, u - s, c + u, u + s, u + s, u - s, c + u); return ad < ${BOARD} ? poster(ad, p, S, t, seed) : board(ad - ${BOARD}, p, S, t, seed); }
vec3 picture(vec2 p, vec2 S) { // vShow: before, now, moment of the change, seed
  float t = uClock - vShow.z, k = clamp(t / 0.9, 0.0, 1.0), way = floor(vMore.x), seed = vShow.w, x = p.x / S.x, y = p.y / S.y; bool now = true; vec2 q = p;
  if (t < 0.0) now = false; else if (k < 1.0) { float s = k * k * (3.0 - 2.0 * k);
    if (way < 1.0) now = x < s; else if (way < 2.0) now = fract(y * 8.0) < s; else if (way < 3.0) now = sh(dot(floor(p / max(min(S.x, S.y) / 9.0, 0.3)), vec2(7.7, 3.1))) < s; else if (way < 4.0) { now = y < s; q.y = now ? p.y + S.y * (1.0 - s) : p.y - S.y * s; } else now = length(p - S * 0.5) < s * length(S) * 0.52; }
  return show(int((now ? vShow.y : vShow.x) + 0.5), clamp(q, vec2(0.0), S), S, now ? t : t + 8.0, seed + (now ? floor(vShow.z) * 0.137 : vMore.y)) * (now ? vMore.w : vMore.z);
}
`;
const PAINT = `{
  int part = int(vBox.w + 0.5); vec2 p = vFace, S = vBox.xy; gX = dFdx(p); gY = dFdy(p); float px = max(length(gX), length(gY)); gFoot = max(px, 1e-4); vec3 lit = vec3(0.0); float day = uLevel.z;
  if (part == ${PART.LED}) {
    float rim = min(min(p.x, S.x - p.x), min(p.y, S.y - p.y)), frame = edge(0.11 - rim, px);
    float P = S.y < 1.6 ? 0.03 : 0.02, near = smoothstep(0.55, 0.22, px / P); vec2 lamp = p / P, c = (floor(lamp) + 0.5) * P; // the lamps of the wall, one every 20 mm
    vec3 I = picture(mix(p, c, step(0.02, near)), S); I = clamp(I, 0.0, 1.0); I *= I * (0.55 + 0.45 * I) + 0.02; I *= 1.0 - 0.45 * (1.0 - day) * smoothstep(0.25, 0.8, min(I.r, min(I.g, I.b))); // from paint to light: a deeper curve
    vec2 f = fract(lamp) - 0.5; float sub = smoothstep(0.16, 0.07, px / P); vec3 r = vec3(length(f - vec2(-0.23, 0.12)), length(f - vec2(0.0, -0.2)), length(f - vec2(0.23, 0.12))); float one = smoothstep(0.42, 0.26, length(f)) / 0.37; // each lamp is three points when you stand before it
    I *= mix(vec3(1.0), mix(vec3(one), smoothstep(vec3(0.17), vec3(0.09), r) / 0.055 * 0.75, sub), near);
    vec2 cab = abs(fract(p / 0.96) - 0.5) * 0.96; float seam = clamp(0.5 - (0.48 - max(cab.x, cab.y) - 0.004) / px, 0.0, 1.0) * min(1.0, 0.012 / px), cell = sh(dot(floor(p / 0.96), vec2(1.7, 9.1)) + vMore.y * 50.0); I *= (1.0 - 0.75 * seam) * (0.965 + 0.07 * cell) * (cell > 0.9985 ? 0.12 : 1.0); // cabinets; now and then one is dead
    vec3 V = normalize(vViewPosition); float turn = abs(dot(V, normalize(vNormal))); I *= mix(0.42, 1.0, smoothstep(0.0, 0.75, turn));
    float slat = mix(0.5, smoothstep(0.1, 0.5, fract(lamp.y)), near); diffuseColor.rgb = vec3(0.022, 0.023, 0.026) * (0.55 + 0.9 * slat) * (1.0 - 0.5 * seam); roughnessFactor = 0.5; // black louvres
    lit = I * uLevel.x; lit *= min(1.0, uLevel.y / max(max(lit.r, max(lit.g, lit.b)), 1e-4)); lit *= 1.0 - frame; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.052, 0.056), frame); roughnessFactor = mix(roughnessFactor, 0.45, frame);
  } else if (part == ${PART.LETTERS}) {
    int ad = int(vShow.y + 0.5) % 64 % ${BOARD}; float n = ink(ad, 2).w, w = min(S.x * 0.98, S.y * 0.98 * n * ${ART}.0 / 64.0); vec2 q = p - S * 0.5; float m = name_(ad, q, w, false); if (m < 0.5) discard; float run = (p.x / S.x) * 1.25, t = mod(uClock * 0.35 + vShow.w * 9.0, 3.0), on = t < 1.25 ? step(run, t) : t > 2.8 ? step(0.5, fract(t * 20.0)) : 1.0;
    vec3 c = ink(ad, 4).rgb; if (dot(c, vec3(0.33)) < 0.35) c = vec3(1.0, 0.75, 0.3); diffuseColor.rgb = c * 0.35; roughnessFactor = 0.4; float bulb = smoothstep(0.4, 0.2, length(fract(p / 0.16) - 0.5)), near = smoothstep(0.5, 0.2, px / 0.16); lit = c * c * uLevel.x * 1.2 * on * mix(1.0, 0.45 + 2.2 * bulb, near); lit *= min(1.0, uLevel.y / max(max(lit.r, max(lit.g, lit.b)), 1e-4)); if (!gl_FrontFacing) { lit = vec3(0.0); diffuseColor.rgb = vec3(0.05); }
  } else if (part == ${PART.GRATE}) { vec2 g = vec2(p.x / 0.09, p.y / 0.5), w = vec2(px) / vec2(0.09, 0.5); float bar = mix(max(step(fract(g.x), 0.35), step(fract(g.y), 0.08)), 0.42, smoothstep(0.3, 0.8, w.x)); if (bar < 0.3) discard; diffuseColor.rgb = vec3(0.12, 0.125, 0.13) * (0.4 + 0.6 * bar); roughnessFactor = 0.6; }
  else { float n = noise2(vec2(p.x + vAt.x, p.y + vAt.y) * 1.3), rib = abs(fract(p.x / 0.96) - 0.5); diffuseColor.rgb = vec3(0.10, 0.105, 0.11) * (0.7 + 0.5 * n) * (1.0 - 0.5 * clamp(0.5 - (0.485 - rib) * 0.96 / px, 0.0, 1.0) * min(1.0, 0.03 / px)); roughnessFactor = 0.55; }
  vec3 up = inverseTransformDirection(normal, viewMatrix); diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * uWet), vec3(0.82, 0.85, 0.9), uSnow * smoothstep(0.5, 0.9, up.y)); roughnessFactor *= 1.0 - 0.4 * uWet;
  totalEmissiveRadiance += lit;
}`;

// ---------------------------------------------------------------- on the page
export function install(ctx) {
  const { THREE, uniforms: U } = ctx, P = ctx.camera.position, O = ctx.origin, SLOTS = 440;
  const { T: uAtlas, wide } = atlas(THREE), hex = [...ADS.map(a => a.slice(3)), ...INKS], inks = hex.flatMap((l, i) => l.map((h, k) => { const [r, g, b] = [h >> 16, h >> 8 & 255, h & 255].map(v => v / 255); return new THREE.Vector4(r, g, b, k === 0 ? ADS[i]?.[2] ?? 0 : k === 2 ? wide[i]?.[0] ?? 1 : k === 3 ? wide[i]?.[1] ?? 1 : 0); }));
  const table = new Float32Array(SLOTS * 8).fill(-1), uTable = new THREE.DataTexture(table, 2, SLOTS, THREE.RGBAFormat, THREE.FloatType), text = new Uint8Array(ROW * ROWS).fill(36), uText = new THREE.DataTexture(text, ROW, ROWS, THREE.RedFormat), uLevel = new THREE.Vector4(1, 50, 0, 0), uNow = new THREE.Vector4(), uClock = { value: 0 }; uTable.needsUpdate = uText.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }); mat.name = 'screens'; mat.customProgramCacheKey = () => 'screens';
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { uAtlas: { value: uAtlas }, uText: { value: uText }, uTable: { value: uTable }, uInk: { value: inks }, uLevel: { value: uLevel }, uNow: { value: uNow }, uClock });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aFace; attribute vec4 aBox; uniform sampler2D uTable; flat varying vec4 vShow, vMore; flat varying vec4 vBox; varying vec2 vFace; varying vec3 vAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = aFace; vBox = aBox; vAt = position; ivec2 row = ivec2(0, int(aBox.z + 0.5)); vShow = texelFetch(uTable, row, 0); vMore = texelFetch(uTable, row + ivec2(1, 0), 0);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uWet, uSnow;${ctx.noiseGLSL}${LOOK}`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${PAINT}`);
  };
  const geometry = d => { const g = new THREE.BufferGeometry(), b = new THREE.InterleavedBuffer(d.data, STRIDE); for (const [n, s, at] of [['position', 3, 0], ['normal', 3, 3], ['aFace', 2, 6], ['aBox', 4, 8]]) g.setAttribute(n, new THREE.InterleavedBufferAttribute(b, s, at)); g.setIndex(new THREE.BufferAttribute(d.index, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, d.at ? d.at[1] + 60 : 0, 0), d.at ? d.reach : 1); return g; };
  const add = (d, name) => { const o = new THREE.Mesh(geometry(d), mat); o.name = name; o.receiveShadow = true; o.matrixAutoUpdate = false; o.onBeforeRender = (r, s, cam) => { const eye = cam === ctx.camera; uLevel.x = eye ? shine0 : shine0 * (1 + 0.45 * U.uNight.value * U.uWet.value); uLevel.y = eye ? 50 : 1.25; }; (ctx.city ?? ctx.scene).add(o); return o; }; // in the mirror a cap, as reflection.js makes streaks of what is brighter; on a wet road at night more, or the street light drowns them
  const sample = add({ data: new Float32Array(STRIDE * 3), index: new Uint16Array([0, 1, 2]) }, 'screens'); sample.visible = false; // for the warm-up of main.js
  const places = PLACES.map((p, k) => { let x = 0, z = 0, n = 0; for (const q of p.axes.flat()) { x += q[0]; z += q[1]; n++; } return { k, id: p.id, x: x / n, z: z / n, d: null, again: 0, tries: 0, busy: false, solid: false, mesh: null, first: 0 }; });
  let shine0 = 1, rows = 0, lit = null, tick = 0, words = -1, stale = false; const roll = dice(20261), now = new Float32Array(SLOTS * 3), goal = new Float32Array(SLOTS * 3), next = new Float64Array(SLOTS), bytes = uGrid.value?.image.data, sum = bytes && new Float32Array(CELLS * 6); // bytes: none without the light
  // The mean light of an advert, from its colours; a board is darker.
  const WAYS = [0, 1, -1, 2.6], mean = hex.flatMap((l, i) => WAYS.map(g => { const c = l.map((h, k) => { let q = [h >> 16, h >> 8 & 255, h & 255].map(v => v / 255); if (k < 2 && i < BOARD) { const C = cos(g), u = (q[0] + q[1] + q[2]) * (1 - C) / 3, s = sin(g) * 0.57735, [r, y, b] = q; q = [r * C + u + s * (b - y), y * C + u + s * (r - b), b * C + u + s * (y - r)].map(v => clamp(v, 0, 1)); } return q.map(v => v ** 2.2); }), w = i < BOARD ? [0.34, 0.3, 0.16, 0.1, 0.1] : [0.4, 0.4, 0.12, 0.05, 0.03];
    const m = [0, 1, 2].map(k => c.reduce((a, q, j) => a + q[k] * w[j], 0)), Y = m[0] * 0.25 + m[1] * 0.6 + m[2] * 0.15; return Object.assign(m.map((v, k) => 0.4 * v + 0.6 * Y * [1.12, 0.98, 0.76][k]), { Y }); })); // a third of its colour, the rest warm white: one screen must not dye the street
  // What a screen shows next: the advert, and the version of it, that hangs least near by. A code is the number + 64 x version.
  const cost = new Float64Array(hex.length * 4), choose = (p, i, old, kind) => {
    const I = p.d.info, x = I[i * 8], y = I[i * 8 + 1], z = I[i * 8 + 2], sign = kind === KIND.blade || kind === KIND.roof, v = roll(), board = kind === KIND.ticker ? v < 0.7 : !sign && v > 0.93; cost.fill(0); if (old >= 0) for (let w = 0; w < 4; w++) cost[old % 64 * 4 + w] = 1;
    for (let j = 0; j < p.d.count; j++) { const code = table[(p.first + j) * 8 + 1]; if (j === i || code < 0) continue; const a = code % 64 * 4, dx = I[j * 8] - x, dy = I[j * 8 + 1] - y, dz = I[j * 8 + 2] - z, s = 1 / (dx * dx + dy * dy + dz * dz + 30); for (let w = 0; w < 4; w++) cost[a + w] += s; cost[a + (code >> 6)] += 5 * s; }
    let best = 1e9, pick = 0; for (let k = board ? BOARD * 4 : 0, e = board ? cost.length : BOARD * 4; k < e; k += board ? 4 : 1) { const c = cost[k] * (1 + 0.25 * roll()) + 1e-5 * roll(); if (c < best) { best = c; pick = k; } } return (pick >> 2) + 64 * (pick & 3); };
  function turn(p, i, kind, t) { // the next picture, a moment ahead so that several share one upload
    const id = p.first + i, o = id * 8, was = table[o + 1], a = choose(p, i, was, kind), m = mean[(a % 64) * 4 + (a >> 6)], gain = Math.sqrt(clamp(0.5 / (0.2 + m.Y), 0.55, 1.3)); // a pale picture is run darker, as real walls are
    table[o] = was; table[o + 6] = table[o + 7]; table[o + 7] = gain; table[o + 5] = (table[o + 3] + Math.floor(table[o + 2]) * 0.137) % 1; table[o + 1] = a; table[o + 2] = t + 0.3; table[o + 4] = roll() * 5; next[id] = t + (kind === KIND.roof ? 1e9 : kind === KIND.ticker ? 25 + 15 * roll() : 6 + 9 * roll()); for (let k = 0; k < 3; k++) goal[id * 3 + k] = m[k] * gain; stale = true;
  }
  function open(p, d) {
    p.d = d; d.reach = 90; for (let k = 0; k < d.info.length; k += 8) d.reach = max(d.reach, 90 + hypot(d.info[k], d.info[k + 2])); p.first = rows; rows += d.count; p.full = 0; const D = d.data; for (let k = 10; k < D.length; k += STRIDE) D[k] += p.first; p.mesh = add(d, 'screens ' + p.id); p.mesh.position.set(d.cx, 0, d.cz); p.mesh.updateMatrix(); p.x = d.cx; p.z = d.cz; d.data = d.index = null;
  }
  function fill(p) { // the first pictures, some each frame
    const { d } = p, e = min(d.count, p.full + 30); for (let i = p.full; i < e; i++) { const id = p.first + i, o = id * 8, kind = d.info[i * 8 + 7]; table[o + 3] = roll(); table[o + 7] = 1; turn(p, i, kind, uClock.value - 9); next[id] = uClock.value + 12 * roll() * (kind === KIND.roof ? 1e8 : 1); now.set(goal.subarray(id * 3, id * 3 + 3), id * 3); } p.full = e;
  }
  async function fetch_(p) { p.busy = true; try { const d = await ctx.world.ask('screens', { place: p.k }); if (d) p.ready = d; else p.none = true; } catch (e) { p.again = performance.now() + [1000, 4000, 15000][p.tries++] || Infinity; if (p.tries > 3) console.error('screens.js:', p.id, e); } p.busy = false; }
  // ---- light: what changes is added to the sums of the cells it reaches
  const LUM = [0.25, 0.6, 0.15], encode = c => { const o = c * 6, W = max(sum[o] * LUM[0] + sum[o + 1] * LUM[1] + sum[o + 2] * LUM[2], 1e-5), i = c % GRID, r = c / GRID | 0, j = r % HIGH, k = r / HIGH | 0, a = ((k * HIGH * 2 + j) * GRID + i) * 4, b = a + HIGH * GRID * 4; for (let q = 0; q < 3; q++) { bytes[a + q] = 255 * Math.sqrt(clamp(sum[o + q] / MOST, 0, 1)); bytes[b + q] = 127.5 + 127.5 * clamp(sum[o + 3 + q] / W, -1, 1); } };
  function shine(p, i, r, g, b, all) { const { first, cell, gift } = p.d, l = r * LUM[0] + g * LUM[1] + b * LUM[2]; for (let k = first[i]; k < first[i + 1]; k++) { const o = cell[k] * 6, w = gift[k * 4]; sum[o] += r * w; sum[o + 1] += g * w; sum[o + 2] += b * w; sum[o + 3] += l * gift[k * 4 + 1]; sum[o + 4] += l * gift[k * 4 + 2]; sum[o + 5] += l * gift[k * 4 + 3]; if (!all) encode(cell[k]); } }
  function relight(p) { lit = p; sum.fill(0); for (let k = 0; k < GRID * 2; k++) bytes.fill(k & 1 ? 128 : 0, k * HIGH * GRID * 4, (k + 1) * HIGH * GRID * 4); if (p) for (let i = 0; i < p.d.count; i++) { const o = (p.first + i) * 3; shine(p, i, now[o], now[o + 1], now[o + 2], true); } for (let c = 0; c < CELLS; c++) if (sum[c * 6]) encode(c); uGrid.value.needsUpdate = true; }
  // ---- words
  const write = (row, s) => { const o = row * ROW; for (let i = 0; i < ROW; i++) { const g = i < s.length ? GLYPHS.indexOf(s[i]) : 36; text[o + i] = g < 0 ? 36 : g; } }, mid = (s, n) => ' '.repeat(max(0, (n - s.length) >> 1)) + s, two = v => String(v).padStart(2, '0');
  let station = -1; function tell(p) {
    const m = floor(ctx.hour * 60) % 1440, sky = { clear: 'CLEAR SKY', cloudy: 'CLOUDY', fog: 'FOG', rain: 'RAIN', storm: 'STORM', snow: 'SNOW' }[ctx.weather] ?? 'CLEAR SKY', place = p.id.toUpperCase(), clock = `${two(m / 60 | 0)}:${two(m % 60)}`, T = ctx.transit, L = [];
    if (T) { if (station !== p.k) { station = p.k; let best = 1e9; T.net.stations.forEach((s, i) => { const d = hypot(s.x - p.x, s.z - p.z) - 4 * s.calls.length; if (d < best) { best = d; p.station = i; } }); } if (ctx.transitBoard && p.station !== undefined) for (const q of ctx.transitBoard(T.net, p.station, T.clock, T.weekday, 6, T.gone, T.moved)) { const to = `${T.net.lines[q.line].name ?? ''} ${T.net.stations[q.last].name}`.toUpperCase(), wait = `${min(99, Math.round((q.dep - T.clock) / 60))} MIN`; L.next ??= `${to} ${wait}`; L.push((to.length > 16 ? to.slice(0, 17).replace(/[ -][^ -]*$/, '') : to).slice(0, 16).padEnd(17) + wait.padStart(5)); } /* a long name ends at a word */ }
    write(0, clock); write(1, mid(place.slice(0, 14), 14)); write(2, mid(sky, 10)); write(3, L.length ? 'NEXT TRAINS' : mid('TRAINS BELOW', 22)); write(4, L[0] ?? mid('MIND THE STEP', 22)); write(5, L[1] ?? ''); write(6, `${clock}  -  ${sky} IN ${place}  -  ${L.length ? 'NEXT TRAIN ' + L.next.replace(/ +/g, ' ') + '  -  ' : ''}KEEP TO THE RIGHT, LOOK UP, GO SLOW  -  UNCLE OSK'S NOODLES TILL THE LAST TRAIN`); uText.needsUpdate = true; uNow.set(m, +(U.uNight.value > 0.5), ctx.weather === 'snow' ? 2 : +['rain', 'storm'].includes(ctx.weather), +['cloudy', 'fog'].includes(ctx.weather));
  }
  import('./transit.js').then(m => { ctx.transitBoard = m.board; }, () => {});
  const api = ctx.screens = { places, off: false, stats: () => ({ rows, lit: lit?.id, strength: uGridAt.value?.w ?? 0, took: api.took, worst: api.worst }), took: 0, worst: 0, level: uLevel, table: () => table };
  ctx.onUpdate((dt, t) => {
    const t0 = performance.now(), night = U.uNight.value; uClock.value = t; let near = null, best = 1e9;
    for (const p of places) {
      const d = hypot(P.x - p.x, P.z - p.z); if (!p.d) { if (p.ready) { open(p, p.ready); p.ready = null; break; } if (d < 3000 && !p.busy && !p.none && p.again < t0 && ctx.world.at(p.x, p.z)) fetch_(p); continue; } // built once and kept: a few hundred kB
      if (p.full < p.d.count) { p.mesh.visible = false; fill(p); continue; }
      p.mesh.visible = !api.off && d < 3200 && !!ctx.world.at(p.x, p.z); if (d < best) { best = d; near = p; }
      const solid = !api.off && d < 850; if (solid !== p.solid) { p.solid = solid; if (solid) ctx.addSolids('screens ' + p.id, p.d.solids); else ctx.dropSolids('screens ' + p.id); }
    }
    if (near && best > 900) near = null; if (bytes && near !== lit) relight(near);
    shine0 = THREE.MathUtils.lerp(4.6 - 1.8 * U.uCloud.value, 1.1, Math.min(1, night * 2.5)); uLevel.z = 1 - night;
    const G = uGridAt.value; if (!G) ; else if (lit) { const [x, y, z] = lit.d.at; G.set(x - O.x, y, z - O.z, ctx.buried || api.off ? 0 : 6.5 * clamp(night * 1.4, 0, 1) * (1 - 0.5 * U.uWet.value)); } else G.w = 0;
    if (++tick % 6 === 0) { // ten times a second
      for (const p of places) if (p.mesh?.visible) for (let i = 0; i < p.d.count; i++) { const id = p.first + i; if (next[id] < t) turn(p, i, p.d.info[i * 8 + 7], t); if (p !== lit || G.w <= 0) continue; const o = id * 3, r = goal[o] - now[o], g = goal[o + 1] - now[o + 1], b = goal[o + 2] - now[o + 2]; if (abs(r) + abs(g) + abs(b) < 0.004) continue; const f = 0.3; now[o] += r * f; now[o + 1] += g * f; now[o + 2] += b * f; shine(p, i, r * f, g * f, b * f); uGrid.value.needsUpdate = true; }
      if (stale) { stale = false; uTable.needsUpdate = true; } const w = floor(t); if (near && w !== words && w % 2 === 0) { words = w; tell(near); }
    }
    api.took = performance.now() - t0; api.worst = max(api.worst, api.took);
  });
}

// ---------------------------------------------------------------- self-check on the baked tiles: node js/screens.js
if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('screens.js')) {
  const { readFile } = await import('node:fs/promises'), { default: assert } = await import('node:assert/strict'), { decodeTile, unzip } = await import('./worldfile.js');
  const load = async (i, j) => { const b = await readFile(new URL(`../data/w/${i}_${j}.bin.gz`, import.meta.url)).catch(() => null); return b && decodeTile(await unzip(b)); };
  for (let k = 0; k < PLACES.length; k++) {
    const keep = {}, d = await screenJob(k, load, keep), { T, all } = keep, n = [0, 0, 0, 0, 0]; let worst = 0, lowest = 1e9, area = 0;
    const wall = (h, x, z) => { let m = 1e9; h.V.forEach((p, i) => { m = min(m, segments(p, h.V[(i + 1) % h.V.length], [x, z], [x, z])); }); return m; };
    const within = (x, z, y) => T.houses.some(h => { if (h.y1 <= y) return false; let turn = 0; h.V.forEach(([ax, az], i) => { const [bx, bz] = h.V[(i + 1) % h.V.length]; turn += atan2((ax - x) * (bz - z) - (az - z) * (bx - x), (ax - x) * (bx - x) + (az - z) * (bz - z)); }); return abs(turn) > 3; }); // by winding, not by the code above
    for (const s of all) {
      n[s.kind]++; area += s.w * s.h; const blade = s.kind === KIND.blade, roof = s.kind === KIND.roof;
      for (let q = 0; q + 1 < s.line.length; q++) { const [ax, az, nx, nz] = s.line[q], [bx, bz] = s.line[q + 1], m = blade ? 4 : ceil(hypot(bx - ax, bz - az) / 0.7); for (let i = 0; i <= m; i++) {
        const x = ax + (bx - ax) * i / m, z = az + (bz - az) * i / m; if (!blade || !i) worst = max(worst, wall(s.f.h, x - nx * (blade || roof ? 0 : DEEP), z - nz * (blade || roof ? 0 : DEEP)));
        if (roof) assert(abs(s.y0 - s.f.h.y1) < 2, 'letters stand on their roof'); else { assert(!within(x, z, s.y0), `${T.P.id}: a screen in a house at ${x}, ${z}`); assert(!within(x - nx * 0.38, z - nz * 0.38, s.y0), `${T.P.id}: a box in a house at ${x}, ${z}`); lowest = min(lowest, s.y0 - T.ground(x, z)); } } }
      if (!roof) assert(s.y1 <= s.f.h.y1 + 0.01, 'no higher than its wall');
      for (const o of all) if (o !== s && o.y0 < s.y1 && o.y1 > s.y0) for (let q = 0; q + 1 < s.line.length; q++) for (let i = 0; i + 1 < o.line.length; i++) assert(segments(s.line[q], s.line[q + 1], o.line[i], o.line[i + 1]) > 0.5, `${T.P.id}: two screens in one place`);
    }
    for (const s of all) for (const [x, z] of s.line) { // the hero starts on the roof at 15, -98.5 (ROOF in player.js) and hooks the first line at 32, 77, -17
      assert(!(s.y1 > 70 && hypot(x - 15, z + 98.5) < 30), 'a screen before the first view'); assert(!((s.kind === KIND.blade || s.kind === KIND.roof) && s.y1 > 70 && s.y0 < 84 && hypot(x - 32, z + 17) < 8), 'a sign before the first hook'); }
    assert(worst <= 0.8, `${T.P.id}: ${worst} m off its wall`); assert(lowest >= 4, `${T.P.id}: ${lowest} m above the pavement`); assert(all.length >= (k ? 12 : 100) && all.length <= PLACES[k].most); assert(d.index.length / 3 < 60000); assert([...d.data].every(Number.isFinite) && [...d.gift].every(Number.isFinite));
    console.log(`${T.P.id}: ${all.length} screens (wall ${n[0]}, corner ${n[1]}, ticker ${n[2]}, blade ${n[3]}, roof ${n[4]}), ${Math.round(area)} m2, ${d.index.length / 3} triangles, ${d.solids.length / 9} solids; at most ${worst.toFixed(2)} m off a wall, at least ${lowest.toFixed(1)} m above the pavement`);
  }
  assert(PICTURES.length === ADS.length); console.log('screens ok');
}
