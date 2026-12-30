// The rules of the road in the city, pure: for the worker, the page and node. No three.js.
//   signals: signal(g, node, on, t), axis(), late(), lit(), stops()   the same for lamps (things.js), people (crowd.js) and cars (drive.js)
//   lanes:   laneTile(g, flow, i, j, yOf) -> lanes, the arcs over junctions with what each of them crosses, parked cars
//   flow:    flowTile(...) -> cars that need no driver: place and speed are a formula of the time, sAt() here and FLOW_GLSL in drive.js
//   routes:  carRoute(g, edge2, x, z)
// Lanes lie where streetmesh.js paints them: spec(). edge2 = edge * 2 + (1 if driven from b to a). Lane = edge * 8 + number from the left of a -> b, 7 = bike lane.
import { spec } from './streetmesh.js';
import { ROAD } from './signals.js';
import { TILE, PER, deckMesh, deckY } from './worldfile.js';

export const CYCLE = 66, GO = [37, 19], AMBER = 3, SECOND = 43, STILL = 11; // s: a cycle, green of the main road and of the other, yellow, when the other begins; people set out only this long before green ends
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, mod = (a, b) => ((a % b) + b) % b;
export const hash = (a, b = 0) => { let h = Math.imul(a ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul(b + 0x3c6ef372, 0x85ebca6b); h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d); h = Math.imul(h ^ h >>> 12, 0x297a2d39); return ((h ^ h >>> 15) >>> 0) / 4294967296; };
// The data call some ways in parks streets with cars both ways: for people, and since 2018 the drives of Central and Prospect Park
const WALKS = /(PARK|ZOO|RODMANS NECK) PATH$|( |^)(PROMENADE|GREENWAY|BOARDWALK)$|^(ORCHARD BEACH|YANKEE) MALL$|PEDESTRIAN|^CENTRAL PARK (?![NSW]$)/, PARKS = /^(WEST|EAST|CENTER|TERRACE) DR$/;
export const onFoot = (g, e) => { if (!g.onFoot) { const by = g.names.map(n => WALKS.test(n) ? 1 : PARKS.test(n) ? 2 : 0); g.onFoot = Uint8Array.from(g.name, (n, i) => +(g.cls[i] >= 5 && g.cls[i] <= 7 || by[n] === 1 || by[n] === 2 && (g.borough[i] === 1 || g.borough[i] === 3))); } return g.onFoot[e] === 1; };
export const drives = (g, e) => g.dir[e] > 0 && !onFoot(g, e) && g.a[e] !== g.b[e] && (g.cls[e] < 5 || g.cls[e] === 9 || g.cls[e] === 13); // streets, highways, bridges, tunnels, ramps, U-turns; no alleys, driveways, paths
const street = (g, e) => g.level[e] === 13 && g.cls[e] === 1 && g.dir[e] > 0 && g.width[e] >= 4; // what counts as an arm of a crossing, as in furniture.js
// Unit direction in which an edge leaves a node, over the first `far` metres
export function leave(g, e, node, o = {}, far = 12) {
  const fwd = g.a[e] === node, p = fwd ? g.p0[e] : g.p0[e + 1] - 1, s = fwd ? 1 : -1, end = fwd ? g.p0[e + 1] - 1 : g.p0[e]; let q = p + s; while (q !== end && Math.hypot(g.px[q] - g.px[p], g.pz[q] - g.pz[p]) < far) q += s;
  const x = g.px[q] - g.px[p], z = g.pz[q] - g.pz[p], l = Math.hypot(x, z) || 1; o.x = x / l; o.z = z / l; return o;
}
const inner = (g, e) => g.len[e] - g.trimA[e] - g.trimB[e];

// ---------------------------------------------------------------- signals
// Once for a graph: g.lit (1: signals), g.late (s), g.mainX, g.mainZ (direction of the main road). Crossings closer together than a car needs to stand are one: same phase, same main road.
// Along the main road the greens run on from node to node at the speed cars drive (on a one-way road its way, else downtown or east).
const MAIN = new Set([12153, 204850]); // Queens Blvd at Van Dam St and at Queens Plaza: not the widest road there, but the one most cars come by. By hand: the page has no flow where lamps and people ask for the light
function plan(g) {
  if (g.lit) return g; const n = g.n, lit = new Uint8Array(n), top = new Int32Array(n).map((_, i) => i), root = i => { while (top[i] !== i) i = top[i] = top[top[i]]; return i; }, best = new Int32Array(n).fill(-1), mainX = new Float32Array(n), mainZ = new Float32Array(n), when = new Float32Array(n).fill(NaN), o = {};
  for (let i = 0; i < n; i++) if (g.nflag[i] & 1) { let arms = 0; for (let k = g.first[i]; k < g.first[i + 1]; k++) if (street(g, g.out[k])) arms++; if (arms > 2) lit[i] = 1; }
  const wide = e => MAIN.has(g.id[e]) ? 99 : g.width[e], quick = new Uint8Array(n); for (let e = 0; e < g.m; e++) if (drives(g, e) && g.cls[e] > 1 && g.cls[e] < 5) quick[g.a[e]] = quick[g.b[e]] = 1; // no lights on highways
  const tight = e => [...Array(lanesOf(g, e).n).keys()].some(i => lanePath(g, e * 8 + i, () => 0).at(-1)[3] < 8);
  const inside = new Uint8Array(g.m), sig = Uint8Array.from(lit), todo = []; for (let i = 0; i < n; i++) if (lit[i]) todo.push(i);
  while (todo.length) { const i = todo.pop(); for (let k = g.first[i]; k < g.first[i + 1]; k++) { const e = g.out[k]; if (inside[e] || inner(g, e) > 30 || !drives(g, e) || quick[g.a[e]] || quick[g.b[e]] || inner(g, e) > 17 && !tight(e)) continue; inside[e] = 1; top[root(g.a[e])] = root(g.b[e]); for (const v of [g.a[e], g.b[e]]) if (!sig[v]) { sig[v] = 1; todo.push(v); } } }
  // sig: whoever drives into a group of crossings heeds its lights, at every one of its nodes
  for (let i = 0; i < n; i++) if (lit[i]) for (let k = g.first[i], r = root(i); k < g.first[i + 1]; k++) { const e = g.out[k]; if ((street(g, e) || MAIN.has(g.id[e])) && !inside[e] && (best[r] < 0 || wide(e) > wide(best[r]))) best[r] = e; }
  const names = new Map(); for (let e = 0; e < g.m; e++) if (drives(g, e)) { const l = names.get(g.name[e]); if (l) l.push(e); else names.set(g.name[e], [e]); }
  const want = new Set(); for (let i = 0; i < n; i++) if (lit[i] && best[root(i)] >= 0) want.add(g.name[best[root(i)]]);
  for (const name of want) { const l = names.get(name) ?? [], at = new Map(); for (const e of l) for (const v of [g.a[e], g.b[e]]) { const q = at.get(v); if (q) q.push(e); else at.set(v, [e]); }
    const T = new Map(); for (const s of at.keys()) { if (T.has(s)) continue; T.set(s, hash(name, 5) * CYCLE); const todo = [s]; while (todo.length) { const v = todo.pop(); for (const e of at.get(v)) { const w = g.a[e] === v ? g.b[e] : g.a[e]; if (T.has(w)) continue; const up = g.dir[e] === 1 ? 1 : g.dir[e] === 2 ? -1 : (g.pz[g.p0[e + 1] - 1] - g.pz[g.p0[e]]) + 0.3 * (g.px[g.p0[e + 1] - 1] - g.px[g.p0[e]]) > 0 ? 1 : -1; T.set(w, T.get(v) + g.len[e] / (g.speed[e] * 0.447 * 0.95) * up * (g.a[e] === v ? 1 : -1)); todo.push(w); } } }
    for (const [v, s] of T) if (lit[v] && best[root(v)] >= 0 && g.name[best[root(v)]] === name && Number.isNaN(when[root(v)])) when[root(v)] = s; }
  const late = new Uint8Array(n); for (let i = 0; i < n; i++) if (sig[i]) { const r = root(i), e = best[r] >= 0 ? best[r] : g.out[g.first[i]]; leave(g, e, root(g.a[e]) === r ? g.a[e] : g.b[e], o); mainX[i] = o.x; mainZ[i] = o.z; late[i] = Math.round(mod(-(when[r] || 0), CYCLE)) % CYCLE; }
  return Object.assign(g, { lit, late, mainX, mainZ, inside, sig });
}
const heeds = (g, node) => plan(g).sig[node] === 1; // do cars go by signal() here?
export const lit = (g, node) => plan(g).lit[node] === 1, late = (g, node) => plan(g).late[node];
export const axis = (g, node, dx, dz) => Math.abs(dx * plan(g).mainX[node] + dz * g.mainZ[node]) > 0.75 ? 0 : 1; // 0: with the main road. (dx, dz): unit direction of the arm
export function signal(g, node, on, t) { const s = mod(t + plan(g).late[node] - on * SECOND, CYCLE), go = GO[on]; return s < go ? 'green' : s < go + AMBER ? 'yellow' : 'red'; }
export const walks = (g, node, on, t) => mod(t + plan(g).late[node] - on * SECOND, CYCLE) < GO[on] - STILL;
// Does a stop sign stand at this end of edge e? Everybody but the widest road and what runs on from it; as furniture.js puts them.
export function stops(g, node, e) {
  if (lit(g, node) || !street(g, e)) return false; let main = -1, arms = 0; for (let k = g.first[node]; k < g.first[node + 1]; k++) { const q = g.out[k]; if (!street(g, q)) continue; arms++; if (main < 0 || g.width[q] > g.width[main]) main = q; }
  if (arms < 3) return false; const m = leave(g, main, node), d = leave(g, e, node); return g.width[e] < g.width[main] - 0.5 || Math.abs(m.x * d.x + m.z * d.z) <= 0.75;
}

// ---------------------------------------------------------------- lanes
// The lanes of an edge: the middle of lane i is c[i] to the right of a -> b; the first `split` run b -> a. left, right: metres of parking strip; bike: middle of the bike lane or NaN
const books = new WeakMap();
export function lanesOf(g, e) {
  let book = books.get(g); if (!book) books.set(g, book = new Map()); let r = book.get(e); if (r) return r;
  const q = spec(g, e), W = g.width[e] || 9, back = g.dir[e] === 2, on = q.marks >> 12 & 1, rest = g.cls[e] === 2 || g.cls[e] === 9 ? 0 : Math.max(0, W - q.wide - on * 1.7), lean = 2 * (q.off - (on ? back ? 0.85 : -0.85 : 0)); let n = q.marks & 7, split = q.marks >> 3 & 7, { wide, off } = q, left = rest > 1.5 ? (rest + lean) / 2 : 0, right = rest > 1.5 ? (rest - lean) / 2 : 0;
  if (g.dir[e] === 3 && (split === 0 || split === n)) { n = 2; split = 1; wide = W; off = 0; left = right = 0; } // a narrow street for both ways: no line, nobody parks
  r = { n, split, c: Array.from({ length: n }, (_, i) => off + ((i + 0.5) / n - 0.5) * wide), w: wide / n, left, right, bike: on ? off + (split >= n ? -1 : 1) * (wide / 2 + 0.85) : NaN, skew: q.skew, ends: [q.marks >> 6 & 3, q.marks >> 8 & 3] };
  if (g.dir[e] === 3 && r.c[split] - r.c[split - 1] < 2.95) { const add = (2.95 - r.c[split] + r.c[split - 1]) / 2; r.c = r.c.map((c, i) => c + (i < split ? -add : add)); } // two cars that meet need this much, whatever the paint says
  const K = g.kerbs; if (K && K.room[e * 2] + K.room[e * 2 + 1] < 510) { // data/kerbs.bin.gz: the drawn roadway is narrower here, or lies to one side
    const L = r.L = K.room[e * 2] / 10, R = r.R = K.room[e * 2 + 1] / 10; for (;;) { const lo = Math.min(...r.c.map(c => c - 1.15), r.bike - 0.5 || 0), hi = Math.max(...r.c.map(c => c + 1.15), r.bike + 0.5 || 0); if (hi <= R && -lo <= L) break; if (hi - lo > L + R) { if (!Number.isNaN(r.bike)) { r.bike = NaN; continue; } const f = Math.max((L + R - 2.3) / Math.max(hi - lo - 2.3, 0.1), 0.8), m = (lo + hi) / 2; r.c = r.c.map(c => (R - L) / 2 + (c - m) * f); break; } const by = hi > R ? R - hi : -L - lo; r.c = r.c.map(c => c + by); r.bike += by; break; } }
  book.set(e, r); if (book.size > 20000) book.delete(book.keys().next().value); return r;
}
// Where two roads leave a node side by side, as ramps do, their lanes lie on each other for a while: metres from the end of e to where its lanes are clear of all others there. The junction reaches that far.
const DECK = 13; export const wooden = (g, e) => g.cls[e] === 5 && g.level[e] === 13 && /BOARDWALK|BDWK|PROM|GREENWAY/.test(g.names[g.name[e]]); // half a boardwalk; lanes called one in the data are narrow paths
const flat = (g, e, f) => g.level[e] === 13 && g.level[f] === 13; // both are drawn on the ground, whatever heights the data has
function clear(g, e, end) {
  const q = lanesOf(g, e); if (q.clear?.[end] !== undefined) return q.clear[end]; const node = end ? g.b[e] : g.a[e], o = {}, by = []; let far = g.cls[e] === 4 && g.first[node + 1] - g.first[node] === 1 ? 16 : 0; // a tunnel that leaves the city: a gate stands 14 m before its end
  let dead = false; { let walk = 0, cars = 0; for (let k = g.first[node]; k < g.first[node + 1]; k++) { const f = g.out[k]; if (drives(g, f)) cars++; else if (onFoot(g, f)) walk = Math.max(walk, wooden(g, f) ? DECK : g.width[f] / 2); } dead = cars === 1; if (dead && walk) far = Math.min(g.len[e] * 0.6, walk + 7); } // a dead end at a boardwalk or path: cars turn before it
  for (let k = g.near(g.nx[node], g.nz[node], 30, by); k--;) { const f = by[k], here = g.a[f] === node || g.b[f] === node; if (wooden(g, f)) { const p = {}; for (let s = 0; s < g.len[e] * 0.6 && s < far + 40; s += 2) { g.at(e, end ? g.len[e] - s : s, o); let on = false; for (let u = 0; u <= g.len[f] && !on; u += 4) { g.at(f, u, p); on = Math.hypot(p.x - o.x, p.z - o.z) < DECK + 7; } if (on) far = Math.max(far, s + 2); } continue; }
    if (f === e || !drives(g, f)) continue; const other = !here, c = lanesOf(g, f).c, most = Math.min(g.len[e] * 0.8, here ? 260 : 60);
    for (let s = 0; s < most && s < far + 14; s += 2) { g.at(e, end ? g.len[e] - s : s, o); let near = false; for (const a of q.c) { const x = o.x - o.dz * a, z = o.z + o.dx * a;
      for (let p = g.p0[f]; p < g.p0[f + 1] - 1 && !near; p++) { const X = g.px[p + 1] - g.px[p], Z = g.pz[p + 1] - g.pz[p], l = Math.hypot(X, Z), u = ((x - g.px[p]) * X + (z - g.pz[p]) * Z) / l; if (l < 0.01 || u < 0 || u > l || (other ? !flat(g, e, f) && Math.abs(g.py[p] + (g.py[p + 1] - g.py[p]) * u / l - o.y) > 2.5 : g.level[e] < 13 && g.level[f] >= 13 && Math.abs(g.py[p] + (g.py[p + 1] - g.py[p]) * u / l - o.y) > 0.5 /* a wall stands between a ramp and the street */)) continue; const at = ((z - g.pz[p]) * X - (x - g.px[p]) * Z) / l; for (const b of c) if (Math.abs(at - b) < 2.6) near = true; } }
      if (near) far = Math.max(far, s + (dead ? 8 : 2)); } }
  (q.clear ??= [])[end] = far; return far;
}
// Lanes of an edge2 from the driver's left to right, as lane numbers
export function sideBySide(g, d2) { const e = d2 >> 1, q = lanesOf(g, e), o = []; if (d2 & 1) for (let i = q.split - 1; i >= 0; i--) o.push(e * 8 + i); else for (let i = q.split; i < q.n; i++) o.push(e * 8 + i); return o; }
const bikeWay = (g, e) => { const q = lanesOf(g, e); return q.split >= q.n ? 1 : 0; }, bikeOf = (g, d2) => Number.isNaN(lanesOf(g, d2 >> 1).bike) || bikeWay(g, d2 >> 1) !== (d2 & 1) ? -1 : (d2 >> 1) * 8 + 7;
const from = (g, d2) => d2 & 1 ? g.b[d2 >> 1] : g.a[d2 >> 1], to = (g, d2) => d2 & 1 ? g.a[d2 >> 1] : g.b[d2 >> 1];
export const edge2 = (g, lane) => { const e = lane >> 3, i = lane & 7; return e * 2 + (i === 7 ? bikeWay(g, e) : +(i < lanesOf(g, e).split)); };
// The road as it is drawn at (x, z), near height y of the graph: the deck of edge e, or the ground, also where the data has a cutting that nobody dug. Road tunnels (js/tubes.js: level 9 or class 4) keep the height of the graph.
// yOf(x, z): the ground; yOf.deck(x, z, y): the road deck nearest to y, or NaN
export function top(g, e, x, z, y, yOf, dug) { // dug: in a cutting, where a point beside the road is not up on the rim
  const level = lev(g, e); if (level === 13) return yOf(x, z); if (tube(g, e)) return y;
  const d = yOf.deck ? yOf.deck(x, z, y) : NaN, a = Math.abs(d - y), h = yOf(x, z), b = Math.abs(h - y); return (level > 13 ? a < 4 && !(a > 2 && b < 0.5) : a < 3 && a <= b) ? d : level < 13 && yOf.deck && !(dug && h - y > 0.6) || b < 1.5 ? h : y;
}
// Deck heights of a tile for yOf.deck; h(x, z): its ground, x and z in the tile
export function decksOf(t, h) {
  const S = t.roads, cells = new Map(); for (let k = 0; k < S.n; k++) if (S.kind[k] & 16) { const m = deckMesh(S, k, (x, z) => h(x / PER, z / PER)); for (let q = 0; q < m.tri.length; q += 3) { const [ax, az, ay] = m.v[m.tri[q]], [bx, bz, by] = m.v[m.tri[q + 1]], [ex, ez, ey] = m.v[m.tri[q + 2]], d = (bz - ez) * (ax - ex) + (ex - bx) * (az - ez); if (!d) continue;
    const x0 = Math.min(ax, bx, ex), x1 = Math.max(ax, bx, ex), z0 = Math.min(az, bz, ez), z1 = Math.max(az, bz, ez), u = (x1 - x0) * 0.02, w = (z1 - z0) * 0.02, T = [k, (bz - ez) / d, (ex - bx) / d, (ez - az) / d, (ax - ex) / d, ex, ez, ay, by, ey]; for (let x = x0 - u >> 7; x <= x1 + u >> 7; x++) for (let z = z0 - w >> 7; z <= z1 + w >> 7; z++) { const c = x * 4096 + z, l = cells.get(c); if (l) l.push(T); else cells.set(c, [T]); } } }
  return (x, z, y) => { let d = NaN, had = -1; x *= PER; z *= PER; const l = cells.get((x >> 7) * 4096 + (z >> 7)); if (l) for (const T of l) { if (T[0] === had) continue; const X = x - T[5], Z = z - T[6], u = T[1] * X + T[2] * Z, w = T[3] * X + T[4] * Z; if (u < -0.01 || w < -0.01 || u + w > 1.01) continue; had = T[0]; const q = u * T[7] + w * T[8] + (1 - u - w) * T[9]; if (!(Math.abs(q - y) >= Math.abs(d - y))) d = q; } return d; };
}
function ease(P, most = 0.124, more = 0.003) { // no steeper than that: halfway between the lowest line above and the highest line below
  const n = P.length, a = P.map(p => p[2]), b = a.slice(), l = k => Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]) * most + more; for (let k = 1; k < n; k++) { a[k] = Math.min(a[k], a[k - 1] + l(k)); b[k] = Math.max(b[k], b[k - 1] - l(k)); } for (let k = n - 1; k; k--) { a[k - 1] = Math.min(a[k - 1], a[k] + l(k)); b[k - 1] = Math.max(b[k - 1], b[k] - l(k)); } P.forEach((p, k) => { p[2] = (a[k] + b[k]) / 2; });
}
const lev = (g, e) => g.cls[e] === 3 && g.level[e] === 13 ? 14 : g.level[e]; // a bridge is up on its deck, also at "street level"
const tube = (g, e) => g.level[e] === 9 && g.sunk?.has(e) || g.cls[e] === 4;
// Where the drawn road does not carry a line, it moves over to it, 1 m sideways in 10 m; off: [normal x, z, metres to the road or undefined] for each point. room: how far each point may go
function slid(P, want, room) { const w = want.map(() => 0); for (const way of [1, -1]) { const v = want.map((o, k) => Math.min(room?.[k] ?? 9, Math.max(0, (o ?? 0) * way))), slew = (k, j) => { v[k] = Math.max(v[k], v[j] - 0.1 * Math.hypot(P[k][0] - P[j][0], P[k][1] - P[j][1])); }; for (let k = 1; k < v.length; k++) slew(k, k - 1); for (let k = v.length - 2; k >= 0; k--) slew(k, k + 1); v.forEach((o, k) => { w[k] += Math.min(o, room?.[k] ?? 9) * way; }); } return w; }
const aside = (P, off, w) => P.forEach((p, k) => { p[0] += off[k][0] * w[k]; p[1] += off[k][1] * w[k]; });
const HALF = 1.1; // half a car: it does not hang over the parapet of a deck
const SIDE = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, 3, -3, 4, -4];
const carried = (g, e, yOf) => { const most = lev(g, e) > 13 ? 4 : 1; return (x, z, y) => Math.abs(yOf.deck(x, z, y) - y) < most; };
// The same for a whole road, metres to the right for lane c at s, or null. Where one lane would come too near to the next, that one gives way: 3 m stay, a truck is 2.5 m wide; 2.5 m only where a lane would leave the deck. Either to the right, or to the left, or all lanes move as one, the same for all of the road: what costs least: 30 a lane off the deck, 1 a car over its edge, 2 a narrow place
function sides(g, e, q, yOf) {
  if (q.side?.yOf === yOf) return q.side.at; const has = carried(g, e, yOf), all = [...q.c, ...Number.isNaN(q.bike) ? [] : [q.bike]].sort((a, b) => a - b), L = g.len[e], m = Math.ceil(L / 2), P = [], want = [], bare = []; let some = false, best = null, least = Infinity;
  for (let k = 0; k <= m; k++) { const o = g.at(e, L * k / m, {}); P.push([o.x, o.z, o.dx, o.dz, o.y]); const at = u => has(o.x - o.dz * u, o.z + o.dx * u, o.y); bare.push(all.map(v => SIDE.find(w => at(v + w)) ?? 0)); want.push(all.map((v, i) => { const w = SIDE.find(w => at(v + w) && at(v + w - HALF) && at(v + w + HALF)) ?? bare[k][i]; if (w) some = true; return w; })); }
  if (some) { const on = (k, u) => { const p = P[k], at = h => has(p[0] - p[3] * (u + h), p[1] + p[2] * (u + h), p[4]); return !at(0) ? 30 : at(HALF) && at(-HALF) ? 0 : 1; }, one = slid(P, P.map((_, k) => { let less = Infinity, w = 0; for (const o of SIDE) { const n = all.reduce((n, v) => n + on(k, v + o), 0); if (n < less) { less = n; w = o; } } return w; }));
    for (const T of [want, bare]) { const W = all.map((_, i) => slid(P, T.map(o => o[i]))); for (const [way, gap] of [[1, 3], [-1, 3], [0, 3], [1, 2.5], [-1, 2.5]]) { const Q = way ? W.map(w => w.slice()) : W.map(() => one); let cost = 0; if (way) for (let i = way > 0 ? 1 : all.length - 2; all[i] !== undefined; i += way) { const less = Math.max(0, Math.abs(all[i] - all[i - way]) - gap); Q[i].forEach((v, k) => { const o = Math.max(0, (Q[i - way][k] - v) * way - less) * way; Q[i][k] += o; if (gap < 3 && o) cost += 2; }); } Q.forEach((w, i) => w.forEach((v, k) => { cost += on(k, all[i] + v); })); if (cost < least) { least = cost; best = Q; } } } }
  const at = best && ((c, s) => { const w = best[all.indexOf(c)], f = clamp(s / L * m, 0, m), k = Math.min(f | 0, m - 1); return w[k] + (w[k + 1] - w[k]) * (f - k); }); q.side = { yOf: !yOf.has || P.every(p => yOf.has(p[0], p[1])) ? yOf : null, at }; return at;
}
// Points of a lane from behind the crossing at its start to its stop line: [x, z, y, s] each, in world metres. yOf(x, z): the ground.
export function lanePath(g, lane, yOf) {
  const e = lane >> 3, i = lane & 7, q = lanesOf(g, e), c = i === 7 ? q.bike : q.c[i], back = edge2(g, lane) & 1, L = g.len[e], room = inner(g, e) > 12, at = (end, stop) => Math.max(clear(g, e, end), (end ? g.trimB[e] : g.trimA[e]) + (room && q.ends[end] ? (stop ? ROAD.stop : ROAD.crossFar + 0.6) + (end ? -1 : 1) * q.skew[end] * c : stop ? 1 : 0.5));
  let s0 = at(0, back), s1 = L - at(1, !back); if (s1 - s0 < 1) { const m = clamp((g.trimA[e] + L - g.trimB[e]) / 2, 0.6, Math.max(0.6, L - 0.6)); s0 = Math.max(0.05, m - 0.5); s1 = Math.min(L - 0.05, m + 0.5); if (s1 <= s0) { s0 = L * 0.3; s1 = L * 0.7; } }
  const P = [], off = [], a = g.p0[e], b = g.p0[e + 1] - 1, flat = lev(g, e) === 13, on = !flat && yOf.deck && !tube(g, e), has = on && carried(g, e, yOf), side = on && sides(g, e, q, yOf), put = (x, z, y, nx, nz, s) => { P.push([x + nx * c, z + nz * c, y]); if (on) off.push([nx, nz, side ? side(c, s) : 0, has(x + nx * c, z + nz * c, y)]); }; let l = 0;
  for (let k = a; k < b; k++) {
    const x = g.px[k], z = g.pz[k], dx = g.px[k + 1] - x, dz = g.pz[k + 1] - z, d = Math.hypot(dx, dz); if (d < 0.01) continue; const l0 = l, lo = Math.max(s0, l), hi = Math.min(s1, l + d), ux = dx / d, uz = dz / d, y = s => g.py[k] + (g.py[k + 1] - g.py[k]) * (s - l0) / d;
    if (hi > lo) { if (!P.length) put(x + ux * (lo - l), z + uz * (lo - l), y(lo), -uz, ux, lo);
      const m = Math.ceil((hi - lo) / (flat ? 4 : 2)); for (let j = 1; j < m; j++) { const s = lo + (hi - lo) * j / m; put(x + ux * (s - l), z + uz * (s - l), y(s), -uz, ux, s); }
      let nx = -uz, nz = ux; if (hi < s1 - 1e-6 && k + 1 < b) { const vx = g.px[k + 2] - g.px[k + 1], vz = g.pz[k + 2] - g.pz[k + 1], v = Math.hypot(vx, vz) || 1, mx = nx - vz / v, mz = nz + vx / v, f = 2 / Math.max(mx * mx + mz * mz, 1); nx = mx * f; nz = mz * f; } // on a bend the offset lines meet on the bisector
      put(x + ux * (hi - l), z + uz * (hi - l), y(hi), nx, nz, hi); }
    l += d;
  }
  if (side) aside(P, off, off.map(o => o[2]));
  const n = off.length, held = off.map(o => o[3] || Math.abs(o[2]) > 0.05), first = held.indexOf(true), last = held.lastIndexOf(true);
  P.forEach((p, k) => { p[2] = top(g, e, p[0], p[1], p[2], yOf, n && lev(g, e) < 13 && k >= first - 3 && k <= last + 3 && first >= 0); });
  if (!flat) ease(P); for (let k = P.length - 2; k > 0; k--) { const [p, q, r] = [P[k - 1], P[k], P[k + 1]], X = r[0] - p[0], Z = r[1] - p[1], D = X * X + Z * Z, f = ((q[0] - p[0]) * X + (q[1] - p[1]) * Z) / D; if (D < 3600 && Math.abs((q[0] - p[0]) * Z - (q[1] - p[1]) * X) < 0.01 * Math.sqrt(D) && Math.abs(p[2] + (r[2] - p[2]) * f - q[2]) < 0.02) P.splice(k, 1); } // no more points than it takes
  if (back) P.reverse(); return length(P, 1); // no crumbs: they point anywhere
}
function length(P, least = 0.02) { let s = 0; const o = [[P[0][0], P[0][1], P[0][2], 0]]; for (let k = 1; k < P.length; k++) { let p = o.at(-1); const near = Math.hypot(P[k][0] - p[0], P[k][1] - p[1]); if (near < least) { if (k < P.length - 1) continue; if (o.length > 1) { o.pop(); p = o.at(-1); s = p[3]; } } const d = Math.hypot(P[k][0] - p[0], P[k][1] - p[1]); if (d < 0.02) continue; s += d; o.push([P[k][0], P[k][1], P[k][2], s]); } if (o.length < 2) o.push([P[0][0] + 0.05, P[0][1], P.at(-1)[2], 0.05]); return o; }
const limit = (g, e) => Math.min(g.speed[e] || 25, g.cls[e] === 9 ? 30 : 60) * 0.447;

// Everything about the junction at a node: arcs from lane to lane. { from, to, pts, v (m/s), on (phase, -1 none), prio, w (share of who turns so), turn (-1 left, 0, 1 right), bike, hits: [[other, type, out]] }
// hits: type 3 is type 0 for long vehicles only; 0 crosses it (free again once a car's tail is `out` metres along the other), 1 runs into the same lane, 2 leaves from the same lane (apart from `out` on)
export function junction(g, flow, node, path, yOf, ways = false) { // ways: only the arcs, not what they cross
  const ins = [], outs = [], arcs = [], o = {}; for (let k = g.first[node]; k < g.first[node + 1]; k++) { const e = g.out[k]; if (!drives(g, e)) continue; const start = g.a[e] === node; leave(g, e, node, o);
    if (g.dir[e] & (start ? 1 : 2)) outs.push({ d2: e * 2 + (start ? 0 : 1), x: o.x, z: o.z }); if (g.dir[e] & (start ? 2 : 1)) ins.push({ d2: e * 2 + (start ? 1 : 0), x: -o.x, z: -o.z }); }
  const L = new Map(), lanes = d2 => { let l = L.get(d2); if (!l) L.set(d2, l = sideBySide(g, d2)); return l; }, red = heeds(g, node), fast = [...ins, ...outs].some(q => [2, 3, 4, 9].includes(g.cls[q.d2 >> 1]));
  for (const q of ins) { q.all = outs.filter(p => p.d2 >> 1 !== q.d2 >> 1).map(p => ({ p, a: Math.atan2(q.x * p.z - q.z * p.x, q.x * p.x + q.z * p.z) })).filter(r => Math.abs(r.a) < (g.cls[q.d2 >> 1] === 2 ? 1.2 : 2.6) || bend(g, node, q.d2 >> 1)).sort((r, s) => r.a - s.a); q.on = q.all.filter(r => Math.abs(r.a) < 0.7); }
  // Where several roads run together without signals each gets lanes of its own as far as there are enough: the widest first, the others on their side of it.
  const span = (q, r) => { const l = lanes(r.p.d2); if (red || !fast) return l; const all = ins.filter(i => i.on.some(t => t.p === r.p)).map(i => { const n = lanes(i.d2), [x, z] = path(n[n.length >> 1]).at(-1); return { i, side: (z - g.nz[node]) * r.p.x - (x - g.nx[node]) * r.p.z }; }).sort((s, t) => s.side - t.side); /* from left to right as they arrive */ if (all.length < 2) return l;
    const n = t => lanes(t.i.d2).length, sum = all.reduce((s, t) => s + n(t), 0), k = all.findIndex(t => t.i === q); let lo = 0; for (let j = 0; j < k; j++) lo += n(all[j]); if (k < 0) return l; if (sum <= l.length) return l.slice(lo, k === all.length - 1 ? l.length : lo + n(all[k]));
    const main = all.reduce((b, t, j) => n(t) > n(all[b]) ? j : b, 0); return k === main ? l : k < main ? l.slice(0, Math.min(l.length, n(all[k]))) : l.slice(-Math.min(l.length, n(all[k]))); };
  const add = (q, r, a, b, bike = false) => { if (!arcs.some(c => c.from === a && c.to === b)) arcs.push({ from: a, to: b, in: q, out: r.p, sharp: Math.abs(r.a) > 2, turn: r.a < -0.7 ? -1 : r.a > 0.7 ? 1 : 0, bike }); };
  const spread = (q, group) => { const a = lanes(q.d2), b = group.flatMap(r => span(q, r).map(l => [l, r])), n = a.length, M = b.length; if (!M) return; a.forEach((l, i) => { if (M >= n) for (let k = Math.floor(i * M / n); k < Math.floor((i + 1) * M / n); k++) add(q, b[k][1], l, b[k][0]); else { const k = Math.floor(i * M / n); add(q, b[k][1], l, b[k][0]); } }); };
  for (const q of ins) {
    const a = lanes(q.d2); if (!a.length) continue;
    if (!q.all.length) { if ([2, 3, 4, 9].includes(g.cls[q.d2 >> 1])) continue; const p = outs.find(p => p.d2 >> 1 === q.d2 >> 1); if (p) { const b = lanes(p.d2); if (b.length) { add(q, { p, a: -3 }, a[0], b[0]); const c = bikeOf(g, q.d2); if (c >= 0) add(q, { p, a: -3 }, c, b[0], true); } } continue; } // a dead end: turn round. Highways, bridges and tunnels end only at the edge of the city
    if (!q.on.length) spread(q, q.all); else { spread(q, q.on); for (const r of q.all) if (!q.on.includes(r)) { const b = lanes(r.p.d2); if (b.length) r.a < 0 ? add(q, r, a[0], b[0]) : add(q, r, a.at(-1), b.at(-1)); } }
    const cycle = bikeOf(g, q.d2), left = g.dir[q.d2 >> 1] !== 3; for (const r of q.on.length ? q.on : q.all.slice(0, 1)) { const b = bikeOf(g, r.p.d2), l = lanes(r.p.d2); if (cycle >= 0 && l.length) add(q, r, cycle, b >= 0 ? b : left ? l[0] : l.at(-1), true); else if (b >= 0) add(q, r, g.dir[r.p.d2 >> 1] !== 3 ? a[0] : a.at(-1), b, true); } // one-way streets have it on the left
  }
  const stop = new Map(ins.map(q => [q, stops(g, node, q.d2 >> 1)])), many = new Map();
  for (const c of arcs) {
    const A = path(c.from), B = path(c.to), p = A.at(-1), u = A.at(-2), q = B[0], v = B[1], ul = Math.hypot(p[0] - u[0], p[1] - u[1]), vl = Math.hypot(v[0] - q[0], v[1] - q[1]), ux = (p[0] - u[0]) / ul, uz = (p[1] - u[1]) / ul, vx = (v[0] - q[0]) / vl, vz = (v[1] - q[1]) / vl, X = q[0] - p[0], Z = q[1] - p[1], D = Math.hypot(X, Z), den = ux * vz - uz * vx;
    let h = 0.35 * D, k = h; if (Math.abs(den) > 0.2) { const s = (X * vz - Z * vx) / den, t = (X * uz - Z * ux) / den; if (s > 0.5 && t < -0.5) { h = Math.min(0.58 * s, D / 2); k = Math.min(-0.58 * t, D / 2); } } if (ux * vx + uz * vz < -0.8) h = k = Math.max(6, D);
    const on = (x, z, y) => { const h = yOf(x, z); if (lev(g, c.from >> 3) === 13 && lev(g, c.to >> 3) === 13) return h; if ([c.from, c.to].some(l => tube(g, l >> 3))) return y; const d = yOf.deck ? yOf.deck(x, z, y) : NaN, v = Math.abs(d - y) < Math.abs(h - y) ? d : h; return Math.abs(v - y) < 1.5 ? v : y; }; // the deck or the ground, whichever the turn meets
    const line = Math.abs(den) < 0.02 && Math.abs(X * uz - Z * ux) < 0.05, straight = line && [0.25, 0.5, 0.75].every(f => Math.abs(on(p[0] + X * f, p[1] + Z * f, p[2] + (q[2] - p[2]) * f) - p[2] - (q[2] - p[2]) * f) < 0.1), m = straight ? 1 : clamp(Math.ceil(D / 1.6), 3, 24), P = [], flat = lev(g, c.from >> 3) === 13 && lev(g, c.to >> 3) === 13;
    for (let i = 0; i <= m; i++) { const f = i / m, e = 1 - f, a = e * e * e, b = 3 * e * e * f, d = 3 * e * f * f, w = f * f * f, x = a * p[0] + b * (p[0] + ux * h) + d * (q[0] - vx * k) + w * q[0], z = a * p[1] + b * (p[1] + uz * h) + d * (q[1] - vz * k) + w * q[1]; P.push([x, z, i && i < m ? on(x, z, p[2] + (q[2] - p[2]) * f) : p[2] + (q[2] - p[2]) * f]); } if (!flat && !straight && yOf.deck) { const off = P.map((p, k) => { const a = P[Math.max(0, k - 1)], b = P[Math.min(m, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l, y = p[2]; return [nx, nz, Math.abs(yOf(p[0], p[1]) - y) < 0.1 ? 0 : SIDE.find(o => Math.abs(o) < 1 && Math.abs(yOf.deck(p[0] + nx * o, p[1] + nz * o, y) - y) < 0.6)]; }); if (off.some(o => o[2])) { aside(P, off, slid(P, off.map(o => o[2]), P.map((_, k) => 0.25 * Math.min(k, m - k) * D / m))); P.forEach((p, k) => { if (k && k < m) p[2] = on(p[0], p[1], p[2]); }); } }
    if (!flat) ease(P, lev(g, c.from >> 3) === 13 ? 0.35 : 0.124, 0.018);
    c.pts = length(P); let R = 1e9; for (let i = 1, w = Math.max(1, Math.round(2 / (c.pts.at(-1)[3] / c.pts.length))); i + 1 < c.pts.length; i++) { const [a, b, d] = [c.pts[Math.max(0, i - w)], c.pts[i], c.pts[Math.min(c.pts.length - 1, i + w)]], t = Math.abs(Math.atan2((b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]), (b[0] - a[0]) * (d[0] - b[0]) + (b[1] - a[1]) * (d[1] - b[1]))); if (t > 1e-3) R = Math.min(R, (d[3] - a[3]) / 2 / t); }
    if (Math.min(ux * X + uz * Z, vx * X + vz * Z) > 0.7 * D) R = Math.max(R, 12); /* no bend, only a kink in the data */ c.R = R; c.v = clamp(Math.sqrt(2.4 * R), 2.8, Math.max(limit(g, c.from >> 3), limit(g, c.to >> 3))); c.on = red && !g.inside[c.from >> 3] ? axis(g, node, c.in.x, c.in.z) : -1; // whoever is within a crossing already has no more lights before them
    const ramp = g.cls[c.from >> 3] === 9 && g.cls[c.to >> 3] !== 9; c.prio = (red ? c.on < 0 ? 9 : 6 : stop.get(c.in) ? 0 : ramp ? 2 : 6) + (c.turn < 0 ? -1.5 : c.turn > 0 ? -0.5 : 0) + (c.bike ? 0.25 : 0);
    const key = c.from * 2 + c.bike; if (!many.has(key)) many.set(key, []); many.get(key).push(c); c.w = flow ? Math.max(flow[c.out.d2], 4) * (c.turn ? 0.5 : 1) : c.turn ? 0.25 : 1;
  }
  for (const l of many.values()) { const s = l.reduce((a, c) => a + c.w, 0); for (const c of l) c.w /= s; }
  if (ways) return arcs; arcs.forEach((c, i) => { c.hits = []; for (let j = 0; j < arcs.length; j++) { if (j === i) continue; const d = arcs[j], thin = c.bike || d.bike;
    if (c.from === d.from) { const s = apart(c.pts, d.pts, 2.3), w = touch(c.pts, d.pts, thin ? 1.7 : 2.3); c.hits.push(w > s + 1 ? [j, 0, w] : [j, 2, s]); continue; } /* two that fold may meet again */ if (c.to === d.to) { c.hits.push([j, !thin && cross(c.pts, d.pts) ? 0 : 1, d.pts.at(-1)[3]]); continue; } /* one after the other, unless they cross before they meet */
    const beside = c.in === d.in && c.out === d.out; if (beside && !thin && Math.min(c.R, d.R) >= 30) { const w = touch(c.pts, d.pts, 2.8); if (w >= 0) c.hits.push([j, 3, w]); continue; } /* a bus fills more than such a narrow lane */
    const s = touch(c.pts, d.pts, beside ? thin ? 1.4 : 2.3 : thin ? 2.1 : Math.min(c.R, d.R) < 6 ? 3.5 : 2.7); if (s > (c.in === d.in ? 1 : -1)) /* those who only stand side by side at the line do not cross */ c.hits.push([j, !thin && c.out === d.out && !c.turn && !d.turn && !through(c.pts, d.pts) ? 1 : 0, s]); else if (!thin && Math.min(c.R, d.R) < 30) { const w = touch(c.pts, d.pts, 3.5); if (w >= 0) c.hits.push([j, 3, w]); } } }); // type 1 too: a ramp beside the lanes it joins, one after the other as if both came to the same lane
  return arcs;
}
function gapTo(x, z, P) { let best = 1e9; for (let k = 1; k < P.length; k++) { const a = P[k - 1], b = P[k], dx = b[0] - a[0], dz = b[1] - a[1], s = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1), d = (x - a[0] - dx * s) ** 2 + (z - a[1] - dz * s) ** 2; if (d < best) best = d; } return Math.sqrt(best); }
function* along(P, step) { for (let k = 1; k < P.length; k++) { const a = P[k - 1], b = P[k], n = Math.ceil((b[3] - a[3]) / step); for (let i = k > 1 ? 1 : 0; i <= n; i++) yield [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, a[3] + (b[3] - a[3]) * i / n]; } }
const touch = (P, Q, R) => { let out = -1; for (const [x, z, s] of along(Q, 1)) if (gapTo(x, z, P) < R) out = s; return out; }; // how far along Q its last point within R of P lies
const cross = (P, Q) => { const L = P.at(-1)[3], M = Q.at(-1)[3], A = along(P, 1), B = along(Q, 1); return A.some(([x, z, s]) => B.some(([X, Z, t]) => Math.abs(L - s - M + t) > 4 && Math.hypot(X - x, Z - z) < 2)); };
const through = (P, Q) => { const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0; for (let i = 1; i < P.length; i++) for (let k = 1; k < Q.length; k++) { const a = P[i - 1], b = P[i], c = Q[k - 1], d = Q[k]; if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true; } return false; }; // the two lines cut each other
const apart = (P, Q, R) => { for (const [x, z, s] of along(Q, 1)) if (gapTo(x, z, P) > R) return s; return Q.at(-1)[3]; };

// Where the four corners of a body go that is drawn along P as in pose() of drive.js; two more numbers: the middle of its tail
const swept = (P, len) => { const base = Math.min(len * (len > 7 ? 0.7 : 0.6), 8.6), half = len > 7 ? 1.27 : 1.1, o = []; let rx, rz; for (const [x, z] of along(P, 0.7)) { if (rx === undefined) { const l = Math.hypot(P[1][0] - x, P[1][1] - z); rx = x - (P[1][0] - x) / l * base; rz = z - (P[1][1] - z) / l * base; } const d = Math.hypot(x - rx, z - rz) || 1, dx = (x - rx) / d, dz = (z - rz) / d; rx = x - dx * base; rz = z - dz * base; for (const u of [0.2, -0.8]) for (const w of [half, -half]) o.push([x + dx * u * len - dz * w, z + dz * u * len + dx * w, x - dx * 0.8 * len, z - dz * 0.8 * len]); } return o; };
const joined = (c, path, before, after) => { const A = path(c.from), B = path(c.to), a = A.at(-1)[3]; return length([...A.filter(p => p[3] > a - before), ...c.pts.slice(1), ...B.slice(1).filter((p, k) => B[k][3] < after)].map(p => [p[0], p[1], p[2]])); };

const owned = (g, ti, tj, f) => { const x0 = ti * TILE, z0 = tj * TILE, l = [], o = {}; for (let k = g.near(x0 + 256, z0 + 256, 400, l); k--;) { const e = l[k]; if (!drives(g, e)) continue; g.at(e, g.len[e] / 2, o); if (o.x >= x0 && o.x < x0 + TILE && o.z >= z0 && o.z < z0 + TILE) f(e); } }; // an edge belongs to the tile of its middle
export const eachLane = (g, e, f) => { const q = lanesOf(g, e); for (let i = 0; i < q.n; i++) f(e * 8 + i); if (!Number.isNaN(q.bike)) f(e * 8 + 7); };
const pack = list => { const p0 = new Uint32Array(list.length + 1); list.forEach((P, i) => { p0[i + 1] = p0[i] + P.length; }); const pts = new Float64Array(p0[list.length] * 4); list.forEach((P, i) => P.forEach((p, k) => pts.set(p, (p0[i] + k) * 4))); return { p0, pts }; };

const levelAt = (g, e, x, z) => { let best = 1e9, y = 0; for (let k = g.p0[e] + 1; k < g.p0[e + 1]; k++) { const X = g.px[k - 1], Z = g.pz[k - 1], dx = g.px[k] - X, dz = g.pz[k] - Z, s = clamp(((x - X) * dx + (z - Z) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(X + dx * s - x, Z + dz * s - z); if (d < best) { best = d; y = g.py[k - 1] + (g.py[k] - g.py[k - 1]) * s; } } return y; }; // height in the graph of edge e beside (x, z)
// Which stretch of other lanes an arc comes too close to, where roads lie closer together than they are wide: [lane, from, to, metres along the arc until it is clear, 1: only for long vehicles, 2 and 3: their tail still swings beyond its end, or before its start]
function crossed(g, c, path, all) {
  const P = c.pts, bend = c.R < 25 && P.at(-1)[3] > 3, o = []; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of P) { x0 = Math.min(x0, p[0] - 3.5); x1 = Math.max(x1, p[0] + 3.5); z0 = Math.min(z0, p[1] - 3.5); z1 = Math.max(z1, p[1] + 3.5); } const near = [], a = c.from >> 3, b = c.to >> 3;
  for (let k = g.near((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2 + 12, near); k--;) { const e = near[k]; if (!drives(g, e)) continue; if (g.a[e] !== c.node && g.b[e] !== c.node && (g.level[e] !== g.level[a] || !flat(g, e, a) && Math.abs(levelAt(g, e, P[0][0], P[0][1]) - levelAt(g, a, P[0][0], P[0][1])) > 2.5)) continue; /* one passes under the other in truth, also where both are drawn on the ground */
    const lane = lanesOf(g, e); for (let i = 0; i < 8; i++) { if (i >= lane.n && (i < 7 || Number.isNaN(lane.bike))) continue; const id = e * 8 + i; if (id === c.from || id === c.to) continue; const L = path(id); let s0 = -1, s1 = 0, S0 = -1, S1 = 0, tail = 1; for (let q = 1; q < L.length; q++) { const u = L[q - 1], v = L[q]; if (Math.max(u[0], v[0]) < x0 || Math.min(u[0], v[0]) > x1 || Math.max(u[1], v[1]) < z0 || Math.min(u[1], v[1]) > z1) continue; for (const [x, z, s] of along([u, v], 1)) { const d = gapTo(x, z, P); if (d < (c.bike ? 1.6 : i === 7 ? 2 : c.R < 5 ? 2.8 : c.R < 15 ? 2.6 : 2.3)) { if (s0 < 0) s0 = s; s1 = s; } if (d < (bend ? c.R < 6 ? 4.2 : 3.6 : 2.9) && !c.bike) { if (S0 < 0) S0 = s; S1 = s; } } }
      if (s0 >= 0) o.push([id, s0, s1, touch(L, P, 2.6), 0]); if (S0 >= 0 && e === b && bend) { tail = edge2(g, id) === edge2(g, c.to) ? 2 : 3; } /* the tail of a long one still swings when its nose is through */ if (S0 >= 0 && (s0 < 0 || S0 < s0 || S1 > s1 || tail > 1) && !(c.R >= 30 && [c.from, c.to].some(l => edge2(g, l) === edge2(g, id)))) o.push([id, S0, S1, touch(L, P, 3.4), tail]); } }
  if (bend && !c.bike) { // what a body really sweeps: the tail of a long one beside the lane it comes from, and a car where its lane parts into two that lie closer than two cars need
    const S = swept(joined(c, path, 25, 25), 18), l = lanesOf(g, a); for (let i = 0; i < l.n; i++) { const id = a * 8 + i; if (id === c.from || edge2(g, id) !== edge2(g, c.from)) continue; const L = path(id), n = L.at(-1)[3]; let s0 = -1; for (const [x, z, s] of along(L, 1)) if (s > n - 20 && S.some(p => (p[0] - x) ** 2 + (p[1] - z) ** 2 < 1.96)) { s0 = s; break; } if (s0 >= 0) { const t = o.find(t => t[0] === id && t[4]); if (t) t[1] = Math.min(t[1], s0); else o.push([id, s0, n, P.at(-1)[3], 1]); } }
    const C = swept(joined(c, path, 7, 14), 6); for (const d of all) if (d.from === c.from && d.to !== c.to && !d.bike) { const L = path(d.to), q = d.pts.at(-1); if (Math.hypot(P.at(-1)[0] - q[0], P.at(-1)[1] - q[1]) > 3) continue; const Q = swept(joined(d, path, 7, 14), 6); let s1 = -1; for (let k = 0; k < Q.length; k += 4) { const [, , x, z] = Q[k], s = Math.hypot(x - q[0], z - q[1]) * (gapTo(x, z, d.pts) < gapTo(x, z, L) ? -1 : 1); if (s > s1 && C.some(p => (p[0] - x) ** 2 + (p[1] - z) ** 2 < 1.44)) s1 = s; } if (s1 > 0.5) o.push([d.to, 0, s1, -99, 0]); } } // out -99: only who is on that lane is in the way, one behind the other needs no gap
  if (c.sharp) { const L = path(c.from).at(-1)[3]; o.push([c.from, Math.max(0, L - 5.5), L, P.at(-1)[3], 0]); } // turning back it swings past the next in the queue
  return o;
}
// Lanes and junctions of one tile, for cars with a driver. hits: three numbers each: other arc of the same tile, type, out. parked: x z y dx dz slope seed kind. over: six each: arc, lane it comes too close to, from, to, out, 1 if only for long vehicles
export function laneTile(g, flow, ti, tj, yOf, stops = []) {
  const book = new Map(), path = l => { let p = book.get(l); if (!p) book.set(l, p = lanePath(g, l, yOf)); return p; }, lanes = [], arcs = [], parked = [], halts = []; for (let k = 0; k < stops.length; k += 2) if (Math.abs(stops[k] - (ti + 0.5) * TILE) < TILE && Math.abs(stops[k + 1] - (tj + 0.5) * TILE) < TILE) halts.push(stops[k], stops[k + 1]);
  owned(g, ti, tj, e => { eachLane(g, e, l => lanes.push(l)); kerbside(g, e, yOf, parked, halts); });
  const nodes = new Set(), near = []; for (let k = g.near(ti * TILE + 256, tj * TILE + 256, 400, near); k--;) for (const v of [g.a[near[k]], g.b[near[k]]]) if (Math.floor(g.nx[v] / TILE) === ti && Math.floor(g.nz[v] / TILE) === tj) nodes.add(v);
  for (const v of nodes) { const at = arcs.length; const J = junction(g, flow, v, path, yOf); for (const c of J) { c.node = v; for (const h of c.hits) h[0] += at; c.over = crossed(g, c, path, J); arcs.push(c); } }
  // Junctions close together may lie across each other
  const boxes = arcs.map(c => { const X = c.pts.map(p => p[0]), Z = c.pts.map(p => p[1]); return [Math.min(...X), Math.max(...X), Math.min(...Z), Math.max(...Z)]; }), high = c => [g.level[c.from >> 3], g.level[c.to >> 3]];
  arcs.forEach((c, i) => { for (let j = 0; j < arcs.length; j++) { const d = arcs[j], a = boxes[i], b = boxes[j]; if (c.node === d.node || a[0] > b[1] + 2.7 || b[0] > a[1] + 2.7 || a[2] > b[3] + 2.7 || b[2] > a[3] + 2.7 || !high(d).some(l => high(c).includes(l))) continue; const R = c.bike || d.bike ? 2.1 : Math.min(c.R, d.R) < 3 ? 5 /* a car that turns on the spot stands across */ : 2.6, s = touch(c.pts, d.pts, R); if (s >= 0 && (c.to !== d.from && c.from !== d.to || (c.to === d.from ? s : touch(d.pts, c.pts, R)) > 6 /* a stub between them, and the second one folds back over the first */)) c.hits.push([j, 0, s]); } });
  const f32 = f => Float32Array.from(arcs, f), h0 = new Uint32Array(arcs.length + 1); arcs.forEach((c, i) => { h0[i + 1] = h0[i] + c.hits.length; }); const over = arcs.flatMap((c, i) => c.over.flatMap(o => [i, ...o]));
  return { i: ti, j: tj, id: Uint32Array.from(lanes), v: Float32Array.from(lanes, l => (l & 7) === 7 ? 5.5 : limit(g, l >> 3)), path: pack(lanes.map(path)), from: Uint32Array.from(arcs, c => c.from), to: Uint32Array.from(arcs, c => c.to), node: Uint32Array.from(arcs, c => c.node), av: f32(c => c.v), on: Int8Array.from(arcs, c => c.on), prio: f32(c => c.prio), w: f32(c => c.w), turn: Int8Array.from(arcs, c => c.turn), lw: Float32Array.from(lanes, l => (l & 7) === 7 ? 1.7 : lanesOf(g, l >> 3).w), sharp: Uint8Array.from(arcs, c => c.sharp || c.R < 3 && c.pts.at(-1)[3] > 9), bike: Uint8Array.from(arcs, c => c.bike), R: f32(c => c.R), arc: pack(arcs.map(c => c.pts)), h0, hits: Float32Array.from(arcs.flatMap(c => c.hits.flat())), over: Float32Array.from(over), parked: Float64Array.from(parked) };
}
// ponytail: no hydrants, driveways or bus stops in the row; the city has data for them, when somebody misses them
export function kerbside(g, e, yOf, out, stops, all = false) { // all: with the number of each, for tools/build-kerbs.mjs
  if (g.level[e] !== 13 || g.cls[e] !== 1) return; const q = lanesOf(g, e), W = g.width[e], drop = all ? null : g.kerbs?.drop.get(e), full = [0, 0.86, 0.74, 0.8, 0.72, 0.5][g.borough[e]] ?? 0.6, o = {};
  for (const side of [-1, 1]) { if ((side < 0 ? q.left : q.right) < 1.9) continue; const back = g.dir[e] === 3 ? side < 0 : g.dir[e] === 2, stop = []; for (let k = 0; k < stops.length; k += 2) { const n = g.len[e], X = stops[k], Z = stops[k + 1]; g.at(e, n / 2, o); if (Math.hypot(X - o.x, Z - o.z) > n / 2 + W) continue; let best = W / 2 + 6, at = -1; for (let s = 0; s <= n; s += 2) { g.at(e, s, o); const d = Math.hypot(X - o.x, Z - o.z); if (d < best && ((Z - o.z) * o.dx - (X - o.x) * o.dz) * side > 0) { best = d; at = s; } } if (at >= 0) stop.push(back ? [at - 4, at + 16] : [at - 16, at + 4]); } /* bus stops */ const end = g.len[e] - Math.max(g.trimB[e] + (q.ends[1] ? 9.5 : 4), clear(g, e, 1)); let s = Math.max(g.trimA[e] + (q.ends[0] ? 9.5 : 4), clear(g, e, 0));
    for (let k = side > 0 ? 500 : 0; ; k++) { const u = hash(e * 1000 + k, 1), kind = u < 0.55 ? 0 : u < 0.92 ? 1 : 2, l = [4.8, 4.9, 6.1][kind], w = [1.9, 2, 2.1][kind]; if (s + l > end) break; if (hash(e * 1000 + k, 2) < full && !stop.some(c => s < c[1] && s + l > c[0]) && !drop?.includes(k) && Math.min(W / 2, (side < 0 ? q.L : q.R) ?? 99) - w - 0.35 > Math.max(...q.c.map(c => c * side + 0.95), q.bike * side + 0.3 || 0)) { g.at(e, s + l / 2, o); const c = side * (Math.min(W / 2, (side < 0 ? q.L : q.R) ?? 99) - w / 2 - 0.25), x = o.x - o.dz * c, z = o.z + o.dx * c, d = back ? -1 : 1; out.push(x, z, yOf(x, z), o.dx * d, o.dz * d, (yOf(x + o.dx * d * 1.5, z + o.dz * d * 1.5) - yOf(x - o.dx * d * 1.5, z - o.dz * d * 1.5)) / 3, hash(e * 1000 + k, 3), kind); if (all) out.push(k); } s += l + 0.9 + hash(e * 1000 + k, 4) * 0.8; } }
}

// ---------------------------------------------------------------- cars without a driver
// Every cycle (or two) the same cars pass: each comes in at its lane's start at `at`, runs to its place in the queue `stop` if the light keeps it, and is over the line `last` seconds after it came.
// They set out with the green of the crossing behind them, so a road's cars go on from one lane to the next. cars: lane index, at, last, stop (-1: does not stop), period, rank (there if less than the demand), kind, seed
export const KINDS = ['cab', 'sedan', 'suv', 'van', 'truck', 'bus', 'green'], LONG = [4.9, 4.9, 5, 6.1, 7.6, 12.2, 4.9], START = 1.6; // metres; s from green until the first car is on its way
const AIR = /JFK|KENNEDY|LA ?GUARDIA|AIRPORT|VAN WYCK/; // Yellow cabs work south of 96 St and at the airports, green ones in the rest of the city
function kindFor(g, e, u, bus) { const city = g.borough[e] === 1, core = city && g.nz[g.a[e]] > -3900, truck = g.truck[e] ? 0.09 : 0.012, green = core ? 0 : 0.07, cab = core ? 0.37 : AIR.test(g.names[g.name[e]]) ? 0.25 : city ? 0.1 : 0.03; if (u > 1 - green) return 6; u /= 1 - green; if (g.cls[e] === 1 && g.width[e] > 11 && bus < (city ? 0.05 : 0.03)) return 5; return u < truck ? 4 : u < truck + cab ? 0 : u < truck + cab + (1 - truck - cab) * 0.44 ? 1 : u < 0.94 ? 2 : 3; }
const perCycle = (g, flow, d2) => (flow ? flow[d2] : 200) * CYCLE / 3600;
export const MOST = 1.2; // the highest demand of the day
export function flowTile(g, flow, ti, tj, yOf, main) {
  const paths = [], ids = [], first = [0], cars = [], o = {}, book = new Map(), path = l => { let p = book.get(l); if (!p) book.set(l, p = lanePath(g, l, yOf)); return p; }, nodes = new Map();
  owned(g, ti, tj, e => { if (main && !(g.cls[e] === 2 || g.cls[e] === 3 || g.lanes[e] > 3 || g.cls[e] === 1 && g.width[e] > 15)) return;
    eachLane(g, e, lane => {
      if ((lane & 7) === 7) return; const P = path(lane), L = P.at(-1)[3]; if (L < 9) return; const d2 = edge2(g, lane), n = sideBySide(g, d2).length, a = from(g, d2), b = to(g, d2), at0 = paths.length, more = []; if (!main && !nodes.has(b)) nodes.set(b, junction(g, flow, b, path, yOf, true)); const ways = main ? [] : nodes.get(b).filter(c => c.from === lane && !c.bike) /* lights 2 km off need no turns */, v = limit(g, e) * 0.86, N = Math.floor(perCycle(g, flow, d2) / n * MOST + hash(lane, 9)); let after = -1e9, tail = L, wave = -1;
      if (N) {
        leave(g, e, a, o); const A = heeds(g, a) ? axis(g, a, o.x, o.z) : -1; leave(g, e, b, o); const B = heeds(g, b) ? axis(g, b, o.x, o.z) : -1, over = 2.2 + (g.trimA[e] + g.trimB[e]) / v, base = hash(e, 11) * CYCLE, come = [];
        for (let k = 0; k < N; k++) { const other = A >= 0 && k % 6 === 5, on = other ? 1 - A : A; come.push(A < 0 ? base + (k + 0.6 * hash(lane, k)) * CYCLE / N : on * SECOND - late(g, a) + START + over + (other ? k / 3 : k) * clamp(GO[A] / N, 2.1, 3.4) + 0.5 * hash(lane, k)); }
        come.sort((p, q) => p - q);
        for (let k = 0; k < N; k++) { // one after the other: when is each over its line?
          const kind = lanesOf(g, e).w < 2.7 ? k % 2 + 1 : kindFor(g, e, hash(lane * 64 + k, 1), hash(lane * 64 + k, 2)), long = LONG[kind], at = come[k]; let out = Math.max(at + L / v, after + 2), stop = -1;
          if (B >= 0) { const s = mod(out + late(g, b) - B * SECOND, CYCLE); if (s > GO[B] + 1) { const next = out + CYCLE - s; if (wave !== Math.round(next)) { wave = Math.round(next); tail = L - 0.5; } stop = tail; tail -= long + 2.2; out = Math.max(next + START, after + 2.1); if (tail < long) break; } else { tail = L - 0.5; wave = -1; } }
          after = out; let u = hash(lane * 64 + k, 5), way = ways.findIndex(c => (u -= c.w) < 0), last = out - at; if (last > 100) break; if (way >= 0) { const m = ways[way].pts.at(-1)[3]; last += stop < 0 ? m / v : m / 6.5; } /* it drives on over the junction, to where the next lane begins */ const period = last > CYCLE - 2 ? 2 * CYCLE : CYCLE, rank = hash(lane * 64 + k, 3) * MOST;
          for (let q = 0; q < period; q += CYCLE) cars.push(way < 0 ? at0 : more[way] ??= at0 + 1 + more.reduce(n => n + 1, 0), mod(at + q, period), last, stop, period, rank, kind, hash(lane * 64 + k + q, 4));
        }
      }
      ids.push(lane); paths.push(P); more.forEach((at, i) => { paths[at] = [...P, ...ways[i].pts.slice(1).map(p => [p[0], p[1], p[2], p[3] + L])]; }); first.push(cars.length / 8);
    }); });
  // The same points, evenly spaced, for the graphics card: straight lanes need two
  const even = paths.map(P => { const L = P.at(-1)[3], A = P[0], Z = P.at(-1), bend = Math.max(0, ...P.map(p => { const f = p[3] / L; return Math.hypot(p[0] - A[0] - (Z[0] - A[0]) * f, p[1] - A[1] - (Z[1] - A[1]) * f, p[2] - A[2] - (Z[2] - A[2]) * f); })), m = bend < 0.25 ? 1 : clamp(Math.ceil(L / 8), 2, 60); let k = 1; return Array.from({ length: m + 1 }, (_, i) => { const s = L * i / m; while (k < P.length - 1 && P[k][3] < s) k++; const a = P[k - 1], b = P[k], f = (s - a[3]) / (b[3] - a[3]); return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, L]; }); });
  return { i: ti, j: tj, id: Uint32Array.from(ids), first: Uint32Array.from(first), path: pack(even), cars: Float32Array.from(cars) };
}
// Where such a car is, u seconds after it came in: o.s, o.v. FLOW_GLSL in drive.js has the same lines.
export function sAt(u, last, stop, L, o) {
  if (stop < 0) { o.v = L / last; o.s = u * o.v; return o; }
  const move = START + (L - stop) / 6.5, go = last - move, run = Math.max(Math.min(go, 1.5 * stop / 9), 0.1); // brakes to a stand, waits, sets off again
  if (u < run) { const e = 1 - u / run; o.s = stop * (1 - e * Math.sqrt(e)); o.v = 1.5 * stop / run * Math.sqrt(e); } else if (u < go) { o.s = stop; o.v = 0; } else { const f = clamp((u - go) / move, 0, 1); o.s = stop + (L - stop) * f * Math.sqrt(f); o.v = 1.5 * (L - stop) / move * Math.sqrt(f); } return o;
}

// ---------------------------------------------------------------- routes
export function nearestEdge(g, x, z, ok = drives) { const l = [], o = {}; let best = 1e9, e2 = -1; for (const R of [80, 400, 1500]) { for (let k = g.near(x, z, R, l); k--;) { const e = l[k]; if (!ok(g, e)) continue; for (let s = 2; s < g.len[e]; s += 8) { g.at(e, s, o); const d = Math.hypot(o.x - x, o.z - z); if (d < best) { best = d; e2 = e * 2 + (g.dir[e] === 2 ? 1 : g.dir[e] === 3 && (x - o.x) * -o.dz + (z - o.z) * o.dx < 0 ? 1 : 0); } } } if (e2 >= 0) return e2; } return e2; }
export function minHeap() { const heap = [], key = []; return { get size() { return heap.length; }, clear() { heap.length = key.length = 0; },
  push(e, k) { let i = heap.length; heap.push(e); key.push(k); while (i) { const p = i - 1 >> 1; if (key[p] <= k) break; heap[i] = heap[p]; key[i] = key[p]; i = p; } heap[i] = e; key[i] = k; },
  pop() { const r = heap[0], e = heap.pop(), k = key.pop(), n = heap.length; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && key[c + 1] < key[c]) c++; if (key[c] >= k) break; heap[i] = heap[c]; key[i] = key[c]; i = c; } heap[i] = e; key[i] = k; } return r; } }; }
// Two pieces of one street that meet alone are a bend, however tight: the loop at the end of a road with two carriageways
const bend = (g, node, e) => { let n = 0, f = -1; for (let k = g.first[node]; k < g.first[node + 1]; k++) if (drives(g, g.out[k])) { n++; if (g.out[k] !== e) f = g.out[k]; } return n === 2 && f >= 0 && g.cls[e] === 1 && g.name[f] === g.name[e]; };
// What one may drive onto from the end of edge2 e, with the seconds the turn costs: f(edge2, seconds). U-turns only in dead ends.
export function onward(g, e, f) { const n = to(g, e), a = leave(g, e >> 1, n, onward.a), high = g.cls[e >> 1] === 2; let ways = 0; for (let pass = 0; pass < 2 && !ways; pass++) for (let k = g.first[n]; k < g.first[n + 1]; k++) { const q = g.out[k], start = g.a[q] === n, e2 = q * 2 + (start ? 0 : 1); if (!drives(g, q) || !(g.dir[q] & (start ? 1 : 2)) || (q === e >> 1) !== !!pass) continue; const b = leave(g, q, n, onward.b), dot = a.x * b.x + a.z * b.z; if (!pass && dot > (high ? -0.36 : 0.857) && !bend(g, n, e >> 1)) continue; ways++; f(e2, (dot > -0.75 ? 6 : 0) + (lit(g, n) ? 5 : 0.5)); } }
onward.a = {}; onward.b = {};
export const seconds = (g, e2) => g.len[e2 >> 1] / limit(g, e2 >> 1);
// The quickest way by car as a list of edge2, from edge2 `start` to the street nearest to (x, z); empty if there is none
export function carRoute(g, start, x, z, end = -1, slow = null) { // end: the edge2 it must arrive on; slow: edge2 -> seconds longer than usual (sim.slow)
  const goal = end >= 0 ? end >> 1 : nearestEdge(g, x, z, (h, e) => drives(h, e) && h.cls[e] === 1 && h.level[e] === 13), H = minHeap(), was = new Int32Array(g.m * 2).fill(-1), d = new Float32Array(g.m * 2).fill(1e9), shut = new Uint8Array(g.m * 2); if (goal < 0) return new Uint32Array(0);
  const T = to(g, goal), h = e => Math.hypot(g.nx[to(g, e)] - g.nx[T], g.nz[to(g, e)] - g.nz[T]) / 27; d[start] = 0; H.push(start, h(start));
  while (H.size) { const e = H.pop(); if (shut[e]) continue; shut[e] = 1; if (end < 0 ? e >> 1 === goal >> 1 : e === end) { const r = [e]; for (let q = e; q !== start;) r.push(q = was[q]); return Uint32Array.from(r.reverse()); }
    onward(g, e, (q, turn) => { const { a, b } = onward, c = d[e] + seconds(g, q) + (slow?.get(q) ?? 0) + turn + (e === start && g.len[e >> 1] < 160 && a.x * b.z - a.z * b.x > 0.5 ? 30 : 0); /* from the kerb to the left at once: hardly room to get over */ if (!shut[q] && c < d[q]) { d[q] = c; was[q] = e; H.push(q, c + h(q)); } }); }
  return new Uint32Array(0);
}

// ---------------------------------------------------------------- worker
// data/flow.bin.gz (tools/build-flow.mjs): 'FLO', version, then a byte for each edge2: cars an hour at the rush = 1.04 ^ v - 1.
export const FLOW = 1;
// data/kerbs.bin.gz, from tools/build-kerbs.mjs. room: two bytes an edge, decimetres from its line to the pavement on the left and the right, 255: as wide as the graph says; drop: edge -> numbers of the parked cars of kerbside() that have no place there
export function encodeKerbs(room, drop) { const l = [...drop].flatMap(([e, k]) => [e, k.length, ...k]), a = new Uint32Array(1 + l.length); a[0] = room.length; a.set(l, 1); const u = new Uint8Array(a.byteLength + room.length); u.set(new Uint8Array(a.buffer)); u.set(room, a.byteLength); return u; }
export function decodeKerbs(buf) { const n = new Uint32Array(buf, 0, 1)[0], a = new Uint32Array(buf, 0, (buf.byteLength - n) / 4), drop = new Map(); for (let i = 1; i < a.length; i += 2 + a[i + 1]) drop.set(a[i], Array.from(a.subarray(i + 2, i + 2 + a[i + 1]))); return { room: new Uint8Array(buf, a.byteLength, n), drop }; }
export function useKerbs(g, K) { g.kerbs = K; books.delete(g); }
export function decodeFlow(buf) { const u = new Uint8Array(buf); if (u[0] !== 70 || u[1] !== 76 || u[2] !== 79 || u[3] !== FLOW) throw new Error('another flow file'); return Float32Array.from(u.subarray(4), v => 1.04 ** v - 1); }
export function laneKinds({ load, roads, height, lots }) { // height(i, j) -> (x, z in the tile) => y with .deck of decksOf(), or null; lots(i, j, yOf) -> cars in parking lots, as in `parked`
  let flow = null; const asked = () => flow ??= load('flow.bin.gz', b => { try { return decodeFlow(b); } catch { return null; } }).then(f => f?.length === roads().m * 2 ? f : null).catch(e => { flow = null; throw e; }); // refused: whoever asked comes again
  let bus = null; const halts = () => bus ??= load('transit/busstops.bin.gz', b => Float64Array.from(new Int32Array(b), v => v / 10)).then(b => b ?? []).catch(e => { bus = null; throw e; }); // x, z, x, z, ...
  let kerb = null; const kerbs = () => kerb ??= load('kerbs.bin.gz', decodeKerbs).then(K => { if (K?.room.length === roads().m * 2) useKerbs(roads(), K); }).catch(e => { kerb = null; throw e; });
  const h = new Map(); /* tiles by number, the last 150: one yOf for all, so that sides() is worked out once a road */ const at = (x, z, y) => { const a = Math.floor(x / TILE), b = Math.floor(z / TILE), f = h.get(a * 65536 + b), u = x - a * TILE, v = z - b * TILE; return y === undefined ? f ? f(u, v) : 1 : f ? f.deck(u, v, y) : NaN; }, yOf = (x, z) => at(x, z); yOf.deck = at; yOf.has = (x, z) => h.has(Math.floor(x / TILE) * 65536 + Math.floor(z / TILE));
  const grounds = async (g, i, j) => { const need = new Set([-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => (i + a) * 65536 + j + b))), o = {}; owned(g, i, j, e => { for (let s = 0; s < g.len[e] + 50; s += 50) { g.at(e, Math.min(s, g.len[e]), o); need.add(Math.floor(o.x / TILE) * 65536 + Math.floor(o.z / TILE)); } }); // a long road ends further off than the next tile, and would lie on the level of the sea there
    await Promise.all([...need].map(async k => { const b = (k + 32768 & 65535) - 32768, v = h.has(k) ? h.get(k) : await height((k - b) / 65536, b); h.delete(k); h.set(k, v); })); while (h.size > 150) h.delete(h.keys().next().value); return yOf; };
  const sent = (o, list) => { for (const v of Object.values(o)) if (ArrayBuffer.isView(v)) list.push(v.buffer); else if (v?.p0) sent(v, list); return o; };
  return {
    async lanes({ i, j }, list) { const g = roads(); if (!g) return null; await kerbs(); const y = await grounds(g, i, j), T = laneTile(g, await asked(), i, j, y, await halts()), more = await lots(i, j, y); if (more.length) { const all = new Float64Array(T.parked.length + more.length); all.set(T.parked); all.set(more, T.parked.length); T.parked = all; } return sent(T, list); },
    async flow({ i, j, main }, list) { const g = roads(); if (!g) return null; await kerbs(); return sent(flowTile(g, await asked(), i, j, await grounds(g, i, j), main), list); },
    async drive({ start, x, z, end, slow }, list) { const g = roads(); if (!g) return null; const r = carRoute(g, start, x, z, end, slow); list.push(r.buffer); return r; },
  };
}
