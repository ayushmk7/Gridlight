// City buses in the city: the timetable of data/transit/bus-*.bin.gz on the streets, in traffic. js/drive.js drives them, js/cars.js draws them outside and in (sim.aboard), js/ride.js lets the hero stand, walk and sit in them.
// Everything above "The page" is pure and runs in node: tools/check-bus.mjs.
// A bus is out twice: by the timetable, as a place on its way at a time (`due`), and near the viewer as a car hired from the traffic. It keeps to the timetable by waiting only: early it stands longer, late it goes on.
import { again } from './worldfile.js';
import { drives, lanesOf, minHeap, nearestEdge, onward, seconds, signal } from './lanes.js';
import { GATES, SHAPES } from './cars.js';
import { hit } from './drive.js';
import { hit as press } from './minimap.js';
import { attach, decodeBus, nearest, service as kind } from './transit.js';
const { abs, min, max, hypot, floor, round, cos, sin, atan2 } = Math, clamp = (v, a, b) => v < a ? a : v > b ? b : v, DAY = 86400;
const hash = n => { n = sin(n * 127.1 + 311.7) * 43758.5453; return n - floor(n); };

// ---------------------------------------------------------------- the ways
export const FEEDS = ['', 'm', 'bx', 'b', 'q', 'si'], CELL = 512; // by borough; 'x' are the lines of the outer boroughs that the other company runs, and the expresses
const okay = (g, e2) => e2 >= 0 && drives(g, e2 >> 1) && !!(g.dir[e2 >> 1] & (e2 & 1 ? 2 : 1)), leads = (g, a, b) => { let y = false; onward(g, a, q => { if (q === b) y = true; }); return y; };
/** Legal streets from edge2 `a` to the first of `goals` (edge2 -> anything) that is reached: the edges after `a`, or null. */
export function detour(g, a, goals, most = 4000) {
  const D = new Map([[a, 0]]), was = new Map(), open = minHeap(), shut = new Set(); let n = 0; open.push(a, 0);
  while (open.size && n++ < most) { const e = open.pop(), d = D.get(e); if (shut.has(e)) continue; shut.add(e);
    if (e !== a && goals.has(e)) { const r = []; for (let q = e; q !== a; q = was.get(q)) r.push(q); return r.reverse(); }
    onward(g, e, (q, turn) => { const c = d + g.len[q >> 1] / 9 + turn; if (!shut.has(q) && c < (D.get(q) ?? 1e9)) { D.set(q, c); was.set(q, e); open.push(q, c); } }); }
  detour.wide = n > 2000; return null; // wide: a is in no pocket, the goals are
}
/** Streets from which a cab or a bus can come to edge2 `goal` in at most `most` seconds: [{ way: [edge2, ...], time }], quickest first. from: edge2 numbers to try */
export function approaches(g, goal, from, most) { const o = [], to = new Map([[goal, 1]]); for (const e2 of from) { const r = e2 === goal ? null : detour(g, e2, to, 400); if (!r) continue; const time = r.reduce((a, q) => a + seconds(g, q) + 8, 0); if (time < most) o.push({ way: [e2, ...r], time }); } return o.sort((a, b) => a.time - b.time); }
/** Puts a feed (decodeBus) on the graph. book: physicalid -> edge. laying: the same in small steps */
export function lay(F, g, book) { for (const _ of laying(F, g, book)); return F; }
function* laying(F, g, book) {
  const done = new Map(); F.cells = new Map(); F.at = new Map();
  for (const [i, p] of F.pats.entries()) { yield; p.i = i; p.F = F; let w = done.get(p.path); if (!w) { const e2 = p.path.map(v => { const e = book.get(v >> 1); return e === undefined ? -1 : e * 2 + (v & 1); }), cells = new Set(), cum = [0]; for (const e of e2) { const E = e >> 1; cum.push(cum.at(-1) + (e < 0 ? 0 : g.len[E])); if (e >= 0) cells.add(floor((g.nx[g.a[E]] + g.nx[g.b[E]]) / 2 / CELL) * 65536 + floor((g.nz[g.a[E]] + g.nz[g.b[E]]) / 2 / CELL)); } done.set(p.path, w = { e2, cum, cells }); }
    p.raw = w; for (const c of w.cells) { const l = F.cells.get(c); if (l) l.push(p); else F.cells.set(c, [p]); } p.stops.forEach((s, k) => { const l = F.at.get(s); if (l) l.push([p, k]); else F.at.set(s, [[p, k]]); }); }
}
/** The way of a pattern as it can be driven: { e2, cum, stops: [{ i: number in e2, s: metres on that edge, at: metres from the start }] or null, breaks: numbers in e2 after which no way goes on }. Made when first needed. making: the same in small steps */
export function wayOf(g, p) { if (!p.way) for (const _ of making(g, p)); return p.way; }
export function* making(g, p) {
  const { e2: raw, cum } = p.raw, last = raw.length - 1, e2 = [], from = []; let breaks = [];
  for (let i = 0; i <= last; i++) { const e = raw[i]; if (!okay(g, e)) continue; const a = e2.at(-1);
    if (a !== undefined && !leads(g, a, e)) { const goals = new Map(), start = breaks.length ? breaks.at(-1) + 1 : 0, least = max(start, e2.length - 12); for (let k = i; k <= last && k < i + 30; k++) if (okay(g, raw[k]) && !goals.has(raw[k])) goals.set(raw[k], k); let r = null, n = e2.length; while (n > least && !(r = detour(g, e2[n - 1], goals)) && !detour.wide) n--; yield; // out of a pocket of one-way streets backwards
      if (r) { e2.length = from.length = n; for (const q of r) { e2.push(q); from.push(-1); } i = goals.get(r.at(-1)); from[from.length - 1] = i; continue; }
      if (detour.wide) { if (i + 30 > last) break; breaks.push(e2.length - 1); } else if (n > start) breaks.push(e2.length - 1); else e2.length = from.length = n; } // nothing leads into the end of it, or out of its beginning
    e2.push(e); from.push(i); }
  const o = {}, by = (e, S, most) => { let best = null; const E = e >> 1, L = g.len[E]; for (let s = min(3, L / 2); s < L; s += 4) { g.at(E, s, o); const d = hypot(o.x - S.x, o.z - S.z); if (d < (best?.d ?? most)) best = { d, i: 0, s: e & 1 ? L - s : s }; } return best; }, near = (S, i0, i1) => { let best = null; for (let i = i0; i < i1; i++) { const q = by(e2[i], S, best?.d ?? 25); if (q) { best = q; q.i = i; } } return best; };
  const stopAt = k => p.F.stops[p.stops[k]]; let at = 0, m0 = 0; const stops = p.s.map((s, k) => { let i = 0, m = min(s, cum.at(-1) - 0.01); while (i < last && cum[i + 1] <= m) i++; const j = from.indexOf(i, at), S = stopAt(k); const off = q => { g.at(e2[q.i] >> 1, e2[q.i] & 1 ? g.len[e2[q.i] >> 1] - q.s : q.s, o); return hypot(o.x - S.x, o.z - S.z) > 25; }; let q = j >= 0 ? { i: j, s: m - cum[i] } : near(S, at, min(e2.length, at + 40)); if (j >= 0 && off(q)) q = near(S, at, e2.length); /* a street of another length than when the lines were laid: every stop behind it is off */ if (!q || q.i === at && q.s < m0 || off(q)) return null; at = q.i; m0 = q.s; return q; }); // never back
  const long = l => l.reduce((m, e) => m + g.len[e >> 1], 0);
  for (let k = 0; k < stops.length; k++) if (!stops[k]) { // it goes round by a legal kerb near the stop, or the stop moves to the way: a metre to the stop counts as 12 on the way
    const S = stopAt(k), list = [], prev = stops[k - 1], b = stops.findIndex((q, n) => n > k && q), back = new Map(), l = []; let i0 = prev ? prev.i : -1, i1 = b < 0 ? e2.length - 1 : stops[b].i, best = null, found = 0;
    for (let i = max(0, i0); i <= i1; i++) { const q = by(e2[i], S, best?.q.d ?? 300); if (q && !(i === i0 && q.s < prev.s) && !(b >= 0 && i === i1 && q.s > stops[b].s)) { q.i = i; best = { q, cost: 12 * q.d + (g.cls[e2[i] >> 1] === 1 ? 0 : 2000) }; } } if (best && prev) i0 = max(i0, best.q.i - 1);
    for (let i = i0 + 1; i <= i1; i++) if (!back.has(e2[i])) back.set(e2[i], i);
    for (let n = g.near(S.x, S.z, 300, l); n--;) for (const e of [l[n] * 2, l[n] * 2 + 1]) if (okay(g, e) && g.cls[e >> 1] === 1) { const q = by(e, S, 300); if (q) list.push([e, q]); } list.sort((x, y) => x[1].d - y[1].d);
    for (const [e, q] of list.slice(0, 40)) { if (best?.cost <= 12 * q.d || found > 5) break; yield; const to = prev ? detour(g, e2[i0], new Map([[e, 0]])) : [e], on = to && (b < 0 ? [] : detour(g, e, back)); if (!on) continue; found++;
      const i = b < 0 ? e2.length : back.get(on.at(-1)), add = [...to, ...on.slice(0, -1)], cost = long(add) - (prev ? long(e2.slice(i0 + 1, i)) : 0) + 12 * q.d; if (!(best?.cost <= cost)) best = { cost, q, to, add, i }; }
    if (!best) continue; const { q, to, add, i } = best; stops[k] = q; if (!to) continue; const more = i0 + 1 + add.length - i;
    e2.splice(i0 + 1, i - i0 - 1, ...add); for (const t of stops) if (t && t !== q && t.i >= i) t.i += more; breaks = breaks.filter(t => t < i0 || t >= i).map(t => t >= i ? t + more : t); q.i = i0 + to.length; }
  const C = [0]; for (const e of e2) C.push(C.at(-1) + g.len[e >> 1]); p.way = { e2, cum: C, stops: stops.map(q => q && { i: q.i, s: q.s, at: C[q.i] + q.s }), breaks };
}
export function pointOn(g, w, m, o = {}) { let a = 0, b = w.e2.length - 1; while (a < b) { const c = a + b + 1 >> 1; if (w.cum[c] <= m) a = c; else b = c - 1; } const e = w.e2[a], L = g.len[e >> 1], s = clamp(m - w.cum[a], 0, L); g.at(e >> 1, e & 1 ? L - s : s, o); if (e & 1) { o.dx = -o.dx; o.dz = -o.dz; } o.i = a; o.s = s; return o; }

// ---------------------------------------------------------------- the timetable. t: seconds as in js/transit.js; weekday: of day 0, 0 = Monday
export function times(p, start, sv) { const h = min(4, floor(start / 3600 / 5) % 5), o = sv ? 5 : 0; for (const k of [o + h, ...[0, 1, 2, 3, 4].map(k => o + k), ...p.slots.keys()]) if (p.slots[k]) return p.slots[k]; }
/** Trips of a pattern that are on their way at some moment between a and b: f({ id, p, start, times }) */
export function trips(p, weekday, a, b, f) {
  const most = p.most ??= max(...p.slots.map(l => l?.at(-1) ?? 0)); for (let d = floor((a - most) / DAY); d * DAY <= b; d++) { const sv = kind(weekday, d), l = p.trips[sv]; let i = 0, j = l.length; const lo = (a - most - d * DAY) / 60; while (i < j) { const m = i + j >> 1; if (l[m] < lo) i = m + 1; else j = m; }
    for (; i < l.length && d * DAY + l[i] * 60 <= b; i++) { const start = d * DAY + l[i] * 60, T = times(p, l[i] * 60, sv); if (start + T.at(-1) >= a) f({ id: `${p.F.code}${p.i}:${d}:${i}`, p, start, times: T }); } }
}
export function due(w, trip, t) { // metres along the way at time t, and the stop before it; null: not out
  const u = t - trip.start, T = trip.times, n = T.length - 1; if (u < 0 || u > T[n]) return null; let k = 0; while (k < n - 1 && T[k + 1] <= u) k++; let a = k, b = k + 1; while (a > 0 && !w.stops[a]) a--; while (b < n && !w.stops[b]) b++; const A = w.stops[a], B = w.stops[b]; if (!A || !B) return null;
  return { m: A.at + (B.at - A.at) * clamp((u - T[a]) / max(1, T[b] - T[a]), 0, 1), k };
}
/** Next departures of pattern p from its stop k */
function nextAt(p, k, weekday, t, n = 1) { const o = []; trips(p, weekday, t, t + 3 * 3600, q => { const at = q.start + q.times[k]; if (at >= t) o.push({ ...q, at }); }); return o.sort((a, b) => a.at - b.at).slice(0, n); }

/** Ways with one bus: from a to b ({ x, z }), or from a to a station that `train(entrance number)` goes on from. feeds: laid feeds. Best first: [{ p, on, off, walk, after, wait, ride, then: entrance or null, total }], seconds */
export function planBus(feeds, a, b, { weekday, t, entrances = [], train = null, reach = 450, wait = 40 } = {}) {
  const out = [], close = (F, q, r) => F.stops.flatMap((s, i) => { const d = hypot(s.x - q.x, s.z - q.z); return d < r ? [[i, d]] : []; });
  for (const F of feeds) { const best = new Map(); for (const [s, d] of close(F, a, reach)) for (const [p, k] of F.at.get(s) ?? []) if (!(best.get(p)?.d <= d) && k < p.stops.length - 1) best.set(p, { k, d }); if (!best.size) continue;
    const near = new Map(close(F, b, reach)); for (const [p, { k, d }] of best) {
      const T = times(p, ((t % DAY) + DAY) % DAY, kind(weekday, floor(t / DAY)) ? 1 : 0), put = (j, after, then) => { const walk = d * 1.3 / 1.4, ride = T[j] - T[k]; out.push({ p, on: k, off: j, walk, after, wait, ride, then, total: walk + wait + ride + after }); };
      let j = -1, e = 1e9; for (let q = k + 1; q < p.stops.length; q++) { const c = near.get(p.stops[q]); if (c !== undefined && c < e) { e = c; j = q; } } if (j > 0) put(j, e * 1.3 / 1.4, null);
      if (train) for (let q = k + 2; q < p.stops.length; q++) { const S = F.stops[p.stops[q]]; if (!S.door) { S.door = [160, -1]; for (const n of entrances) { const m = hypot(n.x - S.x, n.z - S.z); if (m < S.door[0] && n.enter) S.door = [m, n.i]; } } if (S.door[1] >= 0) put(q, S.door[0] * 1.3 / 1.4, S.door[1]); } } }
  const direct = out.filter(o => o.then === null), via = new Map(); for (const o of out) if (o.then !== null) { const key = o.then; if (!(via.get(key)?.total <= o.total)) via.set(key, o); }
  if (train) for (const o of [...via.values()].sort((x, y) => x.total + hypot(entrances[x.then].x - b.x, entrances[x.then].z - b.z) / 8 - y.total - hypot(entrances[y.then].x - b.x, entrances[y.then].z - b.z) / 8).slice(0, 5)) { const s = train(o.then, t + o.total); if (s != null) { o.total += s; direct.push(o); } }
  return direct.sort((x, y) => x.total - y.total);
}

// ---------------------------------------------------------------- the room, as js/cars.js draws it (roomShell), in the space of js/ride.js: x ahead, z to the right, floor at 1.12
export const UNDER = 0.735, FLOOR = 1.12, LEAF = 0.65; // the frame's zero under the road; half a doorway
export function room(body) { // [{ x0, x1, fam, boxes }]: one for each stiff part
  const S = SHAPES[body], [z0, gap, cy, sx, rows] = S.inside, gate = GATES[body].at.map(([a, b]) => (a + b) / 2), joint = S.joint !== undefined, near = x => GATES[body].at.some(([a, c]) => x > a - 0.35 && x < c + 0.35), H = S.half;
  return (joint ? [[0.05, H], [-H, 0.05]] : [[-H, H]]).map(([x0, x1], part) => {
    const mid = (x0 + x1) / 2, boxes = [], add = (a, b, z, w, y0, y1) => boxes.push({ x: (a + b) / 2 - mid, z: (z + w) / 2, w: b - a, d: abs(w - z), y0, y1 }), doors = gate.filter(d => d > x0 && d < x1), seats = [], grips = [], people = [], W = 1.265, top = 2.95 + UNDER;
    add(x0, x1, -W, W, 0.85, FLOOR); add(x0, x1, -W, W, top, top + 0.15); add(x0, x1, -W - 0.01, -W + 0.045, 0.95, top); let x = x0;
    for (const d of [...doors].sort((a, b) => a - b)) { add(x, d - LEAF, W - 0.045, W + 0.01, 0.95, top); add(d - LEAF, d + LEAF, W - 0.045, W + 0.01, 2.66 + UNDER, top); boxes.push({ x: d - mid, z: W - 0.02, w: 2 * LEAF, d: 0.055, y0: FLOOR, y1: 2.66 + UNDER - 0.3 }); x = d + LEAF; } add(x, x1, W - 0.045, W + 0.01, 0.95, top);
    if (part === 0) { add(x1 - 0.45, x1, -W, W, FLOOR, top); add(z0 - 0.7, x1, -W, -0.37, FLOOR, 2.4); } if (part === 1 || !joint) add(x0, x0 + 0.1, -W, W, FLOOR, top); // windscreen, driver, back wall. The hero is 0.7 m wide, as the aisle is: seats and the driver's place give 6 cm, and the fare box is only drawn
    for (const z of S.axles) if (z > x0 && z < x1) for (const s of [-1, 1]) add(z - 0.56, z + 0.56, s * W, s * 0.88, FLOOR, 1.08 + UNDER);
    const yes = (r, s) => r % 2 && s === (r % 4 === 1 ? 1 : -1); for (let r = 1; r < rows; r++) { const z = z0 - r * gap; if (joint && abs(z) < 0.95 || z < x0 || z > x1) continue;
      for (const s of [-1, 1]) { if (s < 0 && near(z)) continue; const q = -s; add(z - 0.32, z + 0.23, q * W, q * (sx - 0.36), FLOOR, cy + 0.07 + UNDER); add(z - 0.34, z - 0.2, q * W, q * (sx - 0.36), FLOOR, cy + 0.6 + UNDER);
        for (const u of [sx - 0.22, sx + 0.22]) { const here = yes(r, s) && abs(u - (sx + (r % 3 ? 0.22 : -0.22))) < 0.01; seats.push({ x: z - mid, z: q * u, end: 0, side: q, yaw: 0 }); if (here) people.push({ car: 0, x: z - mid, z: q * u }); } }
      if (r % 2 === 0) for (const s of [-1, 1]) grips.push({ x: z - 0.37 - mid, z: s * (sx - 0.34) }); /* at the corner of the seat back, clear of the aisle; drawn by roomShell of js/cars.js */ }
    for (const [a, c] of GATES[body].at) for (const z of [a - 0.06, c + 0.06]) if (z > x0 && z < x1) grips.push({ x: z - mid, z: 1 });
    return { x0, x1, mid, part, fam: { name: body + part, L: x1 - x0, H: (x1 - x0) / 2, half: W, doors: doors.map(d => d - mid), top: 3, seats, grips }, boxes, people };
  });
}

// ---------------------------------------------------------------- what a bus and a cab (js/cab.js) have in common
const kerbOf = (g, e2) => { const e = e2 >> 1, q = lanesOf(g, e), c = q.c[e2 & 1 ? 0 : q.n - 1]; return (g.width[e] || 9) / 2 - (e2 & 1 ? -c : c); }; // metres from the middle of the lane at the kerb to the kerb
function alongLane(l, x, z) { const P = l.P; let best = 1e9, s = 0; for (let i = 0; i + 4 < P.length; i += 4) { const dx = P[i + 4] - P[i], dz = P[i + 5] - P[i + 1], n = hypot(dx, dz), u = clamp(((x - P[i]) * dx + (z - P[i + 1]) * dz) / n, 0, n), d = hypot(P[i] + dx * u / n - x, P[i + 1] + dz * u / n - z); if (d < best) { best = d; s = P[i + 3] + u; } } return s; }
/** Where to pull up beside (x, z) in edge2 e2, `past` metres on, 25 cm from the kerb: a halt for js/drive.js, or null while that lane is not there */
export function pullUp(sim, g, e2, x, z, half, past = 1) { const l = sim.laneOn(e2); return l && { edge2: e2, s: clamp(alongLane(l, x, z) + past, min(l.len - 0.4, 3), l.len - 0.4), side: clamp(kerbOf(g, e2) - half - 0.25, 0, 5), l }; }
export const doorAt = (c, p) => GATES[c.body].at.map(([a, b]) => { const m = (a + b) / 2, w = SHAPES[c.body].wide; return { x: c.x + c.dx * m - c.dz * w, z: c.z + c.dz * m + c.dx * w }; }).sort((a, b) => hypot(a.x - p.x, a.z - p.z) - hypot(b.x - p.x, b.z - p.z))[0]; // the nearer open door of a bus that stands
export const SHIFT = [4, 8, 12, 16, 20, 24].flatMap(d => [-d, d]), doorFree = (p, body, fits) => GATES[body].at.some(([a, b]) => [1.8, 2.5].every(u => fits(p.x + p.dx * (a + b) / 2 - p.dz * u, p.z + p.dz * (a + b) / 2 + p.dx * u))); // room for the hero at a door of a bus that stands at p: at the kerb and a step from it
export function standAt(sim, h, length, to) { const o = sim.pointAt(h.l, max(0, h.s - length / 2), {}); to.x = o.x - o.dz * h.side; to.z = o.z + o.dx * h.side; to.y = o.y; to.slope = o.grade; to.dx = o.dx; to.dz = o.dz; return h; }
/** A car of our own, in no lane: it stands in for a hired one where no lane is on yet, after a skip */
export function spareCar(sim, body) { const c = sim.cars.find(c => c.body === body), own = { ...c, id: -9, x: 1e5, z: 1e5, sprung: { ...c.sprung }, held: [], plan: [], back: [null, null, null], path: null, signal: 0, hired: true }; sim.cars.push(own); return own; }
/** A hired car takes the place of `was` at halt h, looking the same. null: not yet */
export function takeOver(sim, h, was, route) {
  if (!h?.l.on) return null; for (const c of [...sim.live]) if (!c.hired && (c.path === h.l && c.s > h.s - was.length - 5 && c.s - c.length < h.s + 5 || hit(was, c))) sim.drop(c); // the traffic did not know that somebody stands here
  const c = sim.hire(was.type, h.edge2, h.s, route, null, was.body); if (!c) return null; c.lost = false; const x = -c.dz * h.side, z = c.dx * h.side;
  c.pull = h.side; c.rx += x; c.rz += z; c.x += x; c.z += z; c.ox = 1e5; Object.assign(c.sprung, was.sprung); c.doors = was.doors; was.x = was.z = 1e5; c.halt = { edge2: h.edge2, s: h.s, side: h.side }; c.arrived = true; return c;
}
/** The room of car c as guests of js/ride.js. The hero is carried to where the car stood at the end of the last picture, and there it is drawn, one picture late: nothing slides under the feet. */
export function cabin(ctx, c, rooms, body, under) {
  const R = ctx.ride, pos = { phase: 1, v: 0, a: 0, door: 0, left: 99, stop: 0 }; let kept = -1, shown = null; body.pos = pos; body.trip = null;
  const hide = () => { kept = ctx.cars.indexOf(c); if (kept >= 0) ctx.cars[kept] = Object.create(c, { wide: { value: 0 }, length: { value: 0 }, roof: { value: -9 } }); }, unhide = () => { if (kept >= 0) ctx.cars[kept] = c; kept = -1; }; // no box for whoever is inside; its sound stays
  const K = { pos, parts: rooms.map((q, k) => ({ k, fam: q.fam, part: q, x: 0, y: 0, z: 0, yaw: 0, yawRate: 0, left: 0, right: 0, front: k === 0, back: k === rooms.length - 1, m: new ctx.THREE.Matrix4(), solid: true, shape: () => q.boxes, body })),
    get car() { return c; }, set car(n) { unhide(); c = n; hide(); }, has: f => K.parts.includes(f), close() { if (K.has(R.frame)) return false; R.guests = R.guests.filter(f => !K.has(f)); pos.phase = 0; unhide(); return true; },
    pose(stands, door, low = 0, now = false) { const t = { x: c.x, y: c.y - low, z: c.z, dx: c.dx, dz: c.dz, slope: c.slope }; if (shown && !now) Object.assign(c, shown); else c.y = t.y; shown = t; pos.phase = stands ? 1 : 2;
      const a = c.sprung ?? {}, f = 1 / Math.sqrt(1 + t.slope * t.slope), bend = clamp((a.bend ?? 0) * 7, -0.5, 0.5), lean = a.lean ?? 0, pitch = a.pitch ?? 0;
      K.parts.forEach((q, k) => { const w = k ? bend : 0, fx = cos(w) * t.dx - sin(w) * t.dz, fz = cos(w) * t.dz + sin(w) * t.dx, e = q.m.elements, ux = -t.dx * t.slope * f - lean * t.dz - pitch * t.dx * f, uy = f - pitch * t.slope * f, uz = -t.dz * t.slope * f + lean * t.dx - pitch * t.dz * f; q.yaw = atan2(fz, fx); q.x = t.x + fx * q.part.mid; q.z = t.z + fz * q.part.mid; e[4] = ux; e[5] = uy; e[6] = uz; q.y = t.y + (a.dip ?? 0) - under - (ux * (q.x - t.x) + uz * (q.z - t.z)) / uy; q.right = door; }); } };
  hide(); R.guests.push(...K.parts); return K;
}

// ---------------------------------------------------------------- The page
const MOST = 12, SOON = 34, NEAR = 400, KNEEL = 0.07, ROWS = 16;
export async function install(ctx) {
  const T = await attach(ctx); if (!T) return;
  const { THREE, scene, camera } = ctx, { net } = T, feeds = new Map(), buses = [], used = new Set(), E = camera.position, o = {}, r = {}; let sim = null, g = null, book = null, near = { x: 1e9, z: 0, n: 0, l: [] }, beat = 0, slow = 0, jumped = 0, trip = null, active = null, own = null, asked = null, time_ = 0;
  const hero = () => ctx.player?.body, rest = () => new Promise(f => setTimeout(f)), stopOf = (p, k) => p.F.stops[p.stops[k]], nameOf = (p, k) => p.F.names[stopOf(p, k).name], show = p => p.F.routes[p.route].show, towards = p => p.F.heads[p.head];
  const until = t => t < 20 ? 'now' : t < 90 ? `in ${round(t / 10) * 10} s` : `in ${round(t / 60)} min`;
  const feed = code => { let f = feeds.get(code); if (!f) feeds.set(code, f = (async () => { if (!book) { book = new Map(); for (let e = 0; e < g.m; e++) { book.set(g.id[e], e); if (e % 20000 === 19999) await rest(); } } const d = await again(new URL(`../data/transit/bus-${code}.bin.gz`, import.meta.url)).then(q => { if (!q.ok) throw new Error(q.status); return q.arrayBuffer(); }).then(decodeBus); await rest(); d.code = code; let t0 = performance.now(); for (const _ of laying(d, g, book)) if (performance.now() - t0 > 2) { await rest(); t0 = performance.now(); } f.data = d; near.x = 1e9; return d; })().catch(e => { console.warn('buses:', e); f.failed = true; return null; })); return f; };
  const ready = () => [...feeds.values()].flatMap(f => f.data ?? []);

  // ---- places. A bus stands with its nose a metre past the post
  // Where stairs or a wall stand before every door it stops up to 24 m farther on or back, at the first place where the hero gets in: there is room at a door, at the kerb and a step from it
  const spot = {}, fits = (x, z) => !ctx.player?.world?.depth || ctx.player.world.depth(x, ctx.groundY(x, z) + 0.05, z) < 0.05, roomy = (h, c) => { standAt(sim, h, c.length, spot); return doorFree(spot, c.body, fits); };
  const halt = (b, k) => { const q = b.w.stops[k]; pointOn(g, b.w, q.at, o); const { x, z } = o, at = m => pullUp(sim, g, b.w.e2[q.i], x, z, 1.27, 1 + m), h = at(0); if (h && hypot(x - E.x, z - E.z) < 120 && !roomy(h, b.c)) for (const m of SHIFT) { const n = at(m); if (n.s > b.c.length + 1 && roomy(n, b.c)) return n; } return h; }; // null: that lane is not there yet
  function poseAt(b, k, length, to) { // closed form of the same place
    const h = halt(b, k); if (h) return standAt(sim, h, length, to);
    const q = b.w.stops[k], e2 = b.w.e2[q.i]; pointOn(g, b.w, max(0, q.at + 1 - length / 2), o); const e = e2 >> 1, L = lanesOf(g, e), c = L.c[e2 & 1 ? 0 : L.n - 1], off = (e2 & 1 ? -c : c) + clamp(kerbOf(g, e2) - 1.52, 0, 5); to.x = o.x - o.dz * off; to.z = o.z + o.dx * off; to.y = ctx.terrainY(to.x, to.z); to.slope = 0; to.dx = o.dx; to.dz = o.dz; return null;
  }
  function kerb(p, k) { const w = wayOf(g, p), q = w.stops[k], W = (g.width[w.e2[q.i] >> 1] || 9) / 2 + 1.6, put = m => { pointOn(g, w, q.at - 1.5 + m, o); x = o.x - o.dz * W; z = o.z + o.dx * W; return fits(x, z); }; let x, z; if (!put(0) && !SHIFT.some(put)) put(0); return { x, y: ctx.groundY(x, z) + 0.05, z }; }

  // ---- buses out and in
  const breakAfter = (w, i) => w.breaks.find(q => q >= i) ?? w.e2.length - 1, nextStop = (w, at) => { const k = w.stops.findIndex(q => q && q.at > at); return k; };
  function put(p, tr, m, body = null, at = null) { // hires a bus for trip tr, its nose m metres along the way, or at a halt
    const w = wayOf(g, p); pointOn(g, w, m, o); const i = o.i, e2 = w.e2[i], l = sim.laneOn(e2); if (!l?.on) return null; const s = at ? at.s : clamp(alongLane(l, o.x, o.z), 1, l.len - 1), end = breakAfter(w, i), k = nextStop(w, m + 12); if (!at && k < 0) return null;
    const c = sim.hire('bus', e2, s, w.e2.slice(i, end + 1), null, body); if (!c) return null; c.lost = false; used.add(tr.id);
    return { c, p, w, trip: tr, i0: i, end, k: max(0, k), m, state: 'go', t: 0, door: 0, kneel: 0, req: false, want: null, slot: -1, own: false, slowT: 0 };
  }
  const setHalt = (b, h) => { b.c.halt = h && { edge2: h.edge2, s: h.s, side: h.side }; b.c.arrived = false; };
  function remove(b) { const i = buses.indexOf(b); if (i >= 0) buses.splice(i, 1); if (b.own) b.c.x = b.c.z = 1e5; else if (b.c.path && b.c.hired) { b.c.doors = null; b.c.halt = null; if (sim.inView(b.c.x, b.c.z)) { b.c.hired = false; b.c.route = null; } else sim.drop(b.c); } if (active?.b === b) shutRoom(); }
  const mine = b => active?.b === b && ctx.ride?.inside && active.parts.includes(ctx.ride.frame), riding = () => active && mine(active.b) ? active.b : null;
  function census(t) {
    if (hypot(E.x - near.x, E.z - near.z) > 100) { if (hypot(E.x - near.x, E.z - near.z) > 300) jumped = t; near = { x: E.x, z: E.z, l: [] }; const s = new Set(); for (const d of ready()) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const p of d.cells.get((floor(E.x / CELL) + a) * 65536 + floor(E.z / CELL) + b) ?? []) s.add(p); near.l = [...s]; }
    if (buses.length >= MOST) return; let hired = 0; const now = T.clock, t0 = performance.now();
    for (const p of near.l) { if (hired > 1 || buses.length >= MOST) return; if (!p.way) { p.making ??= making(g, p); while (!p.way && performance.now() - t0 < 1) p.making.next(); if (!p.way) continue; p.making = null; } const w = p.way;
      trips(p, T.weekday, now, now, q => { if (hired > 1 || used.has(q.id)) return; const d = due(w, q, now); if (!d) return; pointOn(g, w, d.m, o); const x = o.x, z = o.z, far = hypot(x - E.x, z - E.z); if (far > NEAR || t - jumped > 4 && far < 330 && (far < 60 || sim.inView(x, z) || sim.inView(x - o.dx * 14, z - o.dz * 14))) return; if (buses.some(b => hypot(b.c.x - x, b.c.z - z) < 40)) return; const b = put(p, q, d.m); if (b) { hired++; buses.push(b); } }); }
  }
  /** A bus of pattern p comes to its stop k soon, whatever the timetable says: { b, how } or null */
  const seen = o => { const w = ctx.player?.world; return sim.inView(o.x, o.z) && !(w && [-1.3, 1.3].every(b => w.ray(E.x, E.y, E.z, o.x - o.dz * b, o.y + 3.2, o.z + o.dx * b) <= 1)); }; // nor behind a house
  const arrive = (way, m, last, slow) => way.reduce((t, e, i) => { t += (slow.get(e) ?? 0) / 2 + (i ? i === way.length - 1 ? last : g.len[e >> 1] : m) / 7 + 2; const a = i < way.length - 1 && sim.laneOn(e)?.out[0]; if (a && a.on >= 0) while (t < 120 && signal(g, a.node, a.on, time_ + t) !== 'green') t++; return t; }, 0); // seconds along a way with the lights as they will be
  function come(p, k) {
    const w = wayOf(g, p), q = w.stops[k]; if (!q) return null; const old = buses.find(b => b.p === p && !b.own && (b.state === 'go' ? b.k <= k && b.m < q.at + 1 && q.at - b.m < 110 : b.k === k && b.t < 8)); if (old) { old.call = k; return { b: old, how: 'soon' }; }
    const e2 = w.e2[q.i], from = new Map(); pointOn(g, w, q.at, o); const X = o.x, Z = o.z, far = l => hypot(l.x - X, l.z - Z); for (const l of sim.lanes.values()) if (l.on && !l.bike && !l.right && l.len > 20 && l.e2 !== e2 && far(l) < 230) from.set(l.e2, l);
    const slow = sim.slow(), list = approaches(g, e2, [...from.keys()].sort((a, b) => far(from.get(a)) - far(from.get(b))).slice(0, 36), 60).map(({ way }) => { const l = from.get(way[0]), s = max(14, l.len / 2); return { way, l, s, time: arrive(way, l.len - s, q.s, slow) }; }).sort((a, b) => a.time - b.time); if (!list.length) return null; const tr = nextAt(p, k, T.weekday, T.clock)[0], T_ = tr?.times ?? times(p, T.clock % DAY, 0), end = breakAfter(w, q.i);
    if (buses.length >= MOST + 3) { const l = buses.filter(b => !mine(b) && !sim.inView(b.c.x, b.c.z)).sort((a, b) => hypot(b.c.x - E.x, b.c.z - E.z) - hypot(a.c.x - E.x, a.c.z - E.z))[0]; if (l) remove(l); }
    for (const { way, l, s, time } of list) { if (time > 40) break; if ([s, s - 6, s - 13].some(s => { sim.pointAt(l, s, o); return seen(o) || hypot(o.x - E.x, o.z - E.z) < 35; })) continue; // out of sight only
      const c = sim.hire('bus', way[0], s, [...way, ...w.e2.slice(q.i + 1, end + 1)]); if (!c) continue; c.lost = false; const id = tr?.id ?? `x${p.F.code}${p.i}:${round(T.clock)}`; used.add(id);
      const b = { c, p, w, trip: { id, p, times: T_, start: T.clock + time - T_[k] }, i0: q.i, end, k, m: q.at - (way.reduce((m, e) => m + g.len[e >> 1], 0) - g.len[e2 >> 1] + q.s - s), state: 'go', t: 0, door: 0, kneel: 0, req: false, want: null, slot: -1, own: false, slowT: 0, call: k }; buses.push(b); return { b, how: 'moved' }; }
    return null;
  }
  function place(p, k, old) { // none could make it in time: one stands at the stop after a short dark, as a cab does
    const w = wayOf(g, p), q = w.stops[k], R = ctx.ride; if (!q || R.busy || !sim.laneOn(w.e2[q.i])?.on || buses.some(b => b.own)) return; B.placed++;
    R.fade(() => { if (old && buses.includes(old)) remove(old); const c = own.bus, t = times(p, T.clock % DAY, 0), b = { c, p, w, trip: { id: `p${p.F.code}${p.i}:${round(T.clock)}`, p, times: t, start: T.clock - t[k] }, i0: q.i, i: q.i, end: breakAfter(w, q.i), k, m: q.at, state: 'stand', t: 0, door: 0, kneel: 0, req: false, want: null, slot: -1, own: true, tried: 0, slowT: 0, call: k, due: T.clock }; c.speed = 0; c.doors = null; poseAt(b, k, c.length, c); buses.push(b); asked_ = { ...asked_, c: { b, how: 'placed' }, t: T.clock }; }, 0.35);
  }

  // ---- one bus, one step
  const want = (b, k) => { const s = stopOf(b.p, k), h = hero(), last = k === b.p.stops.length - 1; return last || b.req || b.call === k || b.off === k || h && !ctx.ride?.frame && hypot(h.p.x - s.x, h.p.z - s.z) < 14 || hash(b.p.i * 7 + k + b.trip.start / 60) < 0.5; };
  const inDoor = b => { if (!mine(b) && active?.b !== b) return false; const h = hero(); return !!h && active.parts.some(c => { const x = h.p.x - c.x, z = h.p.z - c.z, C = cos(c.yaw), S = sin(c.yaw), a = x * C + z * S, s = z * C - x * S; return c.fam.doors.some(d => abs(a - d) < 0.95) && s > 0.7 && s < 2.2; }); };
  function step(b, dt) {
    const c = b.c; b.t += dt; if (b.own) { poseAt(b, b.k, c.length, c); } else if (!c.path || c.lost) { if (mine(b)) return jump(b, null, c.path ? 'lost' : 'gone'); if (c.path) { c.lost = false; } return remove(b); }
    if (b.own && (b.tried -= dt) < 0) { b.tried = 0.3; swap(b); }
    if (b.state === 'go') {
      if (c.path.lane) { const j = b.w.e2.indexOf(c.path.e2, b.i ?? b.i0); if (j >= 0 && j < (b.i ?? b.i0) + 12) b.i = j; if (b.i !== undefined) b.m = b.w.cum[b.i] + (b.lane === c.path.id ? b.trim : (sim.pointAt(c.path, 0, o), b.lane = c.path.id, b.trim = trimOf(b, o))) + c.s; else if (b.i === undefined) b.m = min(b.m + c.speed * dt, b.w.stops[b.k]?.at - 15); }
      while (b.k < b.w.stops.length && (!b.w.stops[b.k] || b.m > b.w.stops[b.k].at + 6 && !c.arrived)) { if (b.off === b.k) b.off = min(b.k + 1, b.w.stops.length - 1); b.k++; b.want = null; b.at = null; setHalt(b, null); }
      if (b.k >= b.w.stops.length) return mine(b) ? jump(b, b.w.stops.findLastIndex(q => q), 'end') : remove(b);
      const q = b.w.stops[b.k]; if (q.i > b.end) { if (c.path.lane && b.i >= b.end && c.path.len - c.s < 25 || b.i > b.end) return mine(b) ? jump(b, b.k, 'break') : remove(b); } // the way of the data has a hole here
      else { const d = q.at - b.m, brakes = c.speed * c.speed / 4 + 8; if (!b.at) { b.at = halt(b, b.k); if (b.at && d > 45) setHalt(b, b.at); } if (b.at && d < 45 && d > brakes || b.want === null) { const y = want(b, b.k); if (y !== b.want && (d > brakes || !y)) { b.want = y; setHalt(b, y ? b.at : null); } } }
      if (c.arrived) { b.state = 'stand'; b.t = 0; b.due = b.trip.start + b.trip.times[b.k]; }
      if (c.still > 1 && !c.arrived) b.slowT += dt; else if (c.speed > 2) b.slowT = 0; if (b.slowT > 90) return mine(b) ? jump(b, null, 'stuck') : remove(b);
    } else {
      const last = b.k === b.p.stops.length - 1, stay = last ? 14 : max(6, min(22, b.due - T.clock + b.t)), h = hero(), close = h && !ctx.ride?.frame && hypot(h.p.x - c.x, h.p.z - c.z) < c.length / 2 + 4, hold = inDoor(b) && b.t < 90 || (b.call === b.k || b.own) && !mine(b) && close && b.t < 40 || mine(b) && b.off === b.k && b.t < 25;
      if (!b.shut && b.t > stay && !hold) { if (last && mine(b)) return off(b); b.shut = b.t; }
      const open = b.shut ? 0 : b.t > 0.5 ? 1 : 0; b.door = clamp(b.door + (open - b.door > 0 ? 1 : -1) * dt / 1.1, 0, 1); const low = b.shut && b.door < 0.05 ? 0 : 1; b.kneel = clamp(b.kneel + (low ? 1 : -1) * dt / 1.4, 0, 1); if (!c.doors) c.doors = GATES[c.body].at.map(() => ({ open: 0 })); for (const d of c.doors) d.open = b.door;
      if (b.shut && b.door === 0 && b.kneel === 0) { if (b.own) { if (b.t - b.shut > 20) return mine(b) ? jump(b, null, 'no room') : remove(b); } else if (last) return remove(b); else { c.doors = null; b.state = 'go'; b.shut = 0; b.k++; b.want = b.at = null; b.req = false; b.call = b.off === b.k - 1 ? undefined : b.call; if (b.off < b.k) b.off = undefined; setHalt(b, null); } }
    }
  }
  const trimOf = (b, a) => { const e2 = b.w.e2[b.i], L = g.len[e2 >> 1]; let best = 1e9, s = 0; for (let u = 0; u < min(L, 80); u += 1) { g.at(e2 >> 1, e2 & 1 ? L - u : u, r); const d = hypot(r.x - a.x, r.z - a.z); if (d < best) { best = d; s = u; } } return s; };
  // A bus of our own stands at a stop where no lane is on yet: after a skip. As soon as the lane is on a hired one takes its place
  function swap(b) { const q = b.w.stops[b.k], end = breakAfter(b.w, q.i), c = takeOver(sim, halt(b, b.k), b.c, b.w.e2.slice(q.i, end + 1)); if (!c) return; b.c = c; b.own = false; b.i0 = b.i = q.i; b.end = end; b.m = q.at; b.lane = null; if (active?.b === b) active.room.car = c; }
  function jump(b, k, why) { // on to stop k in the dark. Also the way out of every fault: the hero is never left in a bus that cannot go on
    const R = ctx.ride; if (!R || R.busy) return false; if (k === null) { k = b.state === 'stand' ? b.k + 1 : b.k; } while (k < b.w.stops.length && !b.w.stops[k]) k++; if (k >= b.w.stops.length) k = b.w.stops.findLastIndex(q => q); B.jumps[why] = (B.jumps[why] ?? 0) + 1;
    R.fade(() => { const body = b.c.body, sprung = { ...b.c.sprung }; const was = b.c; b.c = own[body]; active.room.car = b.c; if (was !== b.c) { was.doors = null; was.halt = null; if (was.path) sim.drop(was); } T.clock = max(T.clock, b.trip.start + b.trip.times[k] - 2, T.clock + max(0, b.trip.times[k] - b.trip.times[max(0, b.k - (b.state === 'go' ? 1 : 0))]) * 0.8); b.trip = { ...b.trip, start: T.clock - b.trip.times[k] }; for (const q of [...buses]) if (q !== b) remove(q); // the others stay behind
      b.own = true; b.k = k; b.state = 'stand'; b.t = 0; b.shut = 0; b.due = T.clock; b.door = 1; b.kneel = 1; b.req = false; b.tried = 0; b.slowT = 0; if (b.off === undefined || b.off < k) b.off = undefined; poseAt(b, k, b.c.length, b.c); b.c.sprung = sprung; b.c.doors = GATES[body].at.map(() => ({ open: 1 })); pose(true); near.x = 1e9; }, 0.4); return true;
  }
  function off(b) { const R = ctx.ride; if (R.busy) return; R.fade(() => { const a = kerb(b.p, b.k); active.room.pos.phase = 1; hero().place(a.x, a.y, a.z); b.shut = b.t; }, 0.4); }

  // ---- the room of the bus the hero is in or beside, for js/ride.js
  const pose = now => active?.room.pose(active.b.state === 'stand', active.b.door, KNEEL * active.b.kneel, now);
  function openRoom(b) {
    const parts = own[b.c.body].room ??= room(b.c.body); active = { b, room: null, get parts() { return this.room.parts; } };
    const body = { get fam() { return (active?.room?.parts.find(c => c === ctx.ride.frame) ?? parts[0]).fam; }, crew: { people: parts.flatMap((q, k) => q.people.map(p => ({ ...p, car: k }))) }, tell: () => tell(b), skip: () => jump(b, b.off ?? null, 'skip'), get skipText() { const k = b.off ?? (b.state === 'stand' ? b.k + 1 : b.k); return `held: on to ${k < b.p.stops.length ? nameOf(b.p, k) : 'the last stop'}`; } }; // both halves of a long bus are one vehicle; what one can do depends on the half
    active.room = cabin(ctx, b.c, parts, body, UNDER);
  }
  function shutRoom() { if (active?.room.close()) { active = null; sim.aboard = null; } }
  const toDoor = (c, p) => min(...GATES[c.body].at.map(([a, b]) => hypot(c.x + c.dx * (a + b) / 2 - c.dz * 1.3 - p.x, c.z + c.dz * (a + b) / 2 + c.dx * 1.3 - p.z))); // ponytail: one room at a time, that of the nearest door
  function rooms() {
    const R = ctx.ride, h = hero(); if (!R || !h) return; if (R.frame && R.inside && !active?.parts.includes(R.frame)) return shutRoom(); /* in a cab or a train: a bus beside it must not take the hero over */ if (!active || !active.parts.includes(R.frame)) { let best = null, d = 18; for (const b of buses) if (b.state === 'stand') { const e = toDoor(b.c, h.p) - (active?.b === b ? 1 : 0); if (e < d) { d = e; best = b; } } if (active?.b !== best) { shutRoom(); if (best) openRoom(best); } }
    const on = riding(); if (on) sim.aboard = on.c; else if (GATES[sim.aboard?.body]?.at.length === 2) sim.aboard = null; pose();
  }

  // ---- words, the B key, trips
  function tell(b) { const k = b.state === 'stand' ? b.k : b.k, last = b.p.stops.length - 1, n = b.off === undefined ? -1 : b.off - k, at = b.state === 'stand', head = at ? (n === 0 ? `Get off here: ${nameOf(b.p, k)}` : k === last ? `${nameOf(b.p, k)}. This is where the line ends` : nameOf(b.p, k)) : n > 0 ? `Stay on for ${n + 1} stops, to ${nameOf(b.p, b.off)}` : n === 0 ? `Next stop is yours: ${nameOf(b.p, k)}` : `Next: ${nameOf(b.p, k)}`; return { head, sub: b.req || n === 0 && !at ? 'Stop requested' : at ? `${show(b.p)} towards ${towards(b.p)}` : `${show(b.p)} towards ${towards(b.p)}. B: request the stop`, goal: null }; }
  addEventListener('keydown', e => { const b = riding(); if (b && ctx.view.mode === 'play' && !document.querySelector('dialog[open]') && press(ctx, e, 'stop', 'b')) { e.preventDefault(); B.request(); } });
  async function go(w) { // the bus button on the place card of the map
    const h = hero(), R = ctx.ride; if (!h || !R || !g) return null; const codes = new Set(['x']); for (const q of [h.p, w]) { const e = nearestEdge(g, q.x, q.z); if (e >= 0) codes.add(FEEDS[g.borough[e >> 1]]); } const list = (await Promise.all([...codes].filter(Boolean).map(feed))).filter(Boolean), goal = nearest(net, w.x, w.z, 1)[0], to = goal && net.complexes.find(l => l.includes(goal.station));
    const found = planBus(list, h.p, w, { weekday: T.weekday, t: T.clock, entrances: net.entrances, train: to && (i => { const q = T.plan([net.entrances[i].station], to); return q ? q.arrive - T.clock + 60 + goalWalk(goal, w) : null; }) }).filter(q => wayOf(g, q.p).stops[q.on] && wayOf(g, q.p).stops[q.off]); if (!found.length) { asked = { head: 'No bus from here to there', sub: '', t: 6 }; return null; }
    trip = { ...found[0], goal: w, to, state: 'walk', name: w.name ?? ctx.cityMap?.placeName(w.x, w.z) ?? 'your place' }; R.cancel(); ctx.bigmap?.close(); return trip;
  }
  const goalWalk = (e, w) => hypot(net.entrances[e.entrance].x - w.x, net.entrances[e.entrance].z - w.z) * 1.3 / 1.4;
  function guide() { // four times a second
    const R = ctx.ride, h = hero(); if (!R || !h || R.lead?.cab) return; let lead = null; const b = riding();
    if (trip) { const { p, on, off: end } = trip;
      if (b) { if (trip.state === 'walk') { const k = b.p.stops.indexOf(p.stops[end], b.k); if (k >= 0) { b.off = k; trip.state = 'ride'; trip.b = b; } } }
      else if (trip.state === 'ride') { if (R.frame) return; const s = stopOf(p, end); if (hypot(h.p.x - s.x, h.p.z - s.z) < 90) { const q = trip; trip = null; if (q.then !== null) R.call(q.to, { name: q.name, x: q.goal.x, z: q.goal.z }); else if (ctx.bigmap) ctx.bigmap.waypoint = { x: q.goal.x, z: q.goal.z, name: q.name }; R.lead = null; return; } trip.state = 'walk'; const again = trip.goal; trip = null; go(again); return; } // off too early: anew from here
      else { const s = kerb(p, on), d = hypot(s.x - h.p.x, s.z - h.p.z), c = d < 40 ? call(p, on) : null; lead = { head: `${show(p)} towards ${towards(p)}`, sub: d < 25 ? c ? c.b.state === 'stand' ? 'The bus is here: walk on board' : `It comes ${until(max(0, wayOf(g, p).stops[on].at - c.b.m) / 6)}` : 'One moment, a bus is on its way' : `Stop ${nameOf(p, on)}, ${round(d / 5) * 5} m`, goal: c?.b.state === 'stand' ? { ...s, ...doorAt(c.b.c, h.p) } : s }; } }
    else if (!R.frame && !R.aim && R.station === null && h.state === 'ground') { // standing at a stop: the next bus of the timetable, and it does come
      let best = null, d = 9; for (const f of ready()) for (const [s] of f.at) { const q = f.stops[s], e = abs(q.x - h.p.x) < 9 ? hypot(q.x - h.p.x, q.z - h.p.z) : 99; if (e < d) { d = e; best = [f, s]; } }
      if (best) { const l = best[0].at.get(best[1]).filter(([p, k]) => k < p.stops.length - 1 && wayOf(g, p).stops[k]), n = l.map(([p, k]) => ({ p, k, at: nextAt(p, k, T.weekday, T.clock)[0]?.at ?? 1e12 })).sort((a, b) => a.at - b.at)[0]; if (n) { const c = call(n.p, n.k); lead = { head: `${show(n.p)} towards ${towards(n.p)}`, sub: `${nameOf(n.p, n.k)}. ${c ? c.b.state === 'stand' ? 'The bus is here' : `Bus ${until(max(0, wayOf(g, n.p).stops[n.k].at - c.b.m) / 6)}` : n.at < 1e12 ? `Bus ${until(n.at - T.clock)}` : 'No bus in the next hours'}`, goal: null }; } } else asked_ = null; }
    if (asked && (asked.t -= 0.25) > 0) lead ??= { ...asked, goal: null }; else asked = null; if (lead || R.lead?.bus) R.lead = lead && { ...lead, bus: true };
  }
  let asked_ = null; function call(p, k) { // `since`: the hero has waited for this bus since then
    const a = asked_?.p === p && asked_.k === k ? asked_ : null, b = a?.c && buses.includes(a.c.b) && a.c.b.k <= k ? a.c.b : null, waits = a ? T.clock - a.since : 0; if (a && b?.state !== 'stand' && (waits > (b ? SOON : 12) && !(b && wayOf(g, p).stops[k].at - b.m < 50) || waits > SOON + 12) && waits < 300) place(p, k, b);
    if (b) return a.c; if (a && !a.c && T.clock - a.t < 1.5) return null; const c = come(p, k); asked_ = { p, k, c, t: T.clock, since: a?.since ?? T.clock }; return c;
  }

  // ---- the blinds: in front, beside the door, and the sign inside. One mesh, words in one picture
  const cv = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 }), pen = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv), P = new Float32Array(ROWS * 36), UV = new Float32Array(ROWS * 24), geo = new THREE.BufferGeometry(), idx = [], slots = Array(ROWS).fill(null), words = Array(ROWS).fill('');
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; pen.fillStyle = '#050403'; pen.fillRect(0, 0, 1024, 1024); for (let i = 0; i < ROWS; i++) for (let q = 0; q < 3; q++) { const u0 = q === 2 ? 0.502 : 0.002, u1 = q === 2 ? 0.998 : 0.498, v1 = 1 - i / ROWS - 0.002, v0 = v1 + 0.004 - 1 / ROWS; UV.set([u0, v0, u1, v0, u1, v1, u0, v1], (i * 3 + q) * 8); const a = (i * 3 + q) * 4; idx.push(a, a + 1, a + 2, a, a + 2, a + 3); }
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2)); geo.setIndex(idx); const mat = new THREE.MeshBasicMaterial({ map: tex, blending: THREE.NoBlending }), blinds = new THREE.Mesh(geo, mat); blinds.name = 'bus blinds'; blinds.frustumCulled = false; blinds.matrixAutoUpdate = true; scene.add(blinds);
  const write = (i, x, a, b, on) => { const y = i * 64; pen.fillStyle = on ? '#2a1204' : '#050403'; pen.fillRect(x, y, 512, 64); pen.fillStyle = '#ffb02e'; pen.textBaseline = 'middle'; pen.textAlign = 'left'; pen.font = '700 46px system-ui, sans-serif'; const w = a ? min(170, pen.measureText(a).width) : 0; if (a) pen.fillText(a, x + 12, y + 34, 170); pen.font = '600 34px system-ui, sans-serif'; pen.fillText(b, x + (a ? w + 32 : 12), y + 34, 512 - (a ? w + 44 : 24)); };
  function signs() {
    const x0 = blinds.position.x = round(E.x), z0 = blinds.position.z = round(E.z); for (let i = 0; i < ROWS; i++) if (slots[i] && !buses.includes(slots[i])) { slots[i] = null; P.fill(0, i * 36, i * 36 + 36); }
    for (const b of buses) { if (b.slot < 0 || slots[b.slot] !== b) { b.slot = slots.indexOf(null); if (b.slot < 0) continue; slots[b.slot] = b; words[b.slot] = ''; }
      const i = b.slot, c = b.c, me = mine(b), next = me ? b.req ? 'Stop requested' : nameOf(b.p, min(b.k, b.p.stops.length - 1)) : '', s = `${show(b.p)}|${towards(b.p)}|${next}`; if (words[i] !== s) { words[i] = s; write(i, 0, show(b.p), towards(b.p)); write(i, 512, '', next, b.req); tex.needsUpdate = true; }
      const a = c.sprung ?? {}, H = c.length / 2, f = 1 / Math.sqrt(1 + c.slope * c.slope), sg = c.slope * f, [d0] = SHAPES[c.body].inside, A = GATES[c.body].at[0][0]; let n = i * 36; const at = (x, y, z) => { const lean = a.lean ?? 0, pitch = a.pitch ?? 0, Y = y + x * lean + z * pitch, X = x - y * lean, Z = z - y * pitch; P[n++] = c.x + c.dz * X + c.dx * (f * Z - sg * Y) - x0; P[n++] = c.y + (a.dip ?? 0) + f * Y + sg * Z; P[n++] = c.z - c.dx * X + c.dz * (f * Z - sg * Y) - z0; };
      at(-0.92, 2.7, H - 0.045); at(0.92, 2.7, H - 0.045); at(0.92, 2.92, H - 0.07); at(-0.92, 2.92, H - 0.07); // each from the left to the right of whoever reads it
      at(-1.232, 2.72, A - 1.62); at(-1.232, 2.72, A - 0.18); at(-1.222, 2.9, A - 0.18); at(-1.222, 2.9, A - 1.62);
      if (me) { const z = d0 - 0.785; at(0.44, 2.7, z); at(-0.44, 2.7, z); at(-0.44, 2.86, z); at(0.44, 2.86, z); } else P.fill(0, n, n + 12); }
    geo.attributes.position.needsUpdate = true; blinds.visible = buses.length > 0; mat.color.setScalar(0.85 + 0.35 * (ctx.uniforms.uNight?.value ?? 0));
  }

  const B = ctx.bus = { buses, feeds, jumps: {}, placed: 0, get riding() { return riding(); }, get trip() { return trip; }, get active() { return active; }, feed, go, come, jump, kerb, cost: 0,
    request() { const b = riding(); if (!b || b.state === 'stand' || b.req) return false; b.req = true; b.want = null; return true; }, cancel() { trip = null; if (ctx.ride) ctx.ride.lead = null; } };
  ctx.bigmap?.action('bus', w => { go(w).then(t => { if (!t) ctx.bigmap.close(); }); });
  ctx.onUpdate((dt, t) => {
    time_ = t; sim = ctx.traffic; g = ctx.graph; if (!sim || !g) return; const t0 = performance.now();
    if (!own) { sim.ownBuses = true; own = {}; for (const body of ['bus', 'artic']) own[body] = spareCar(sim, body); }
    if ((slow -= dt) < 0) { slow = 2; const p = hero()?.p ?? E, e = nearestEdge(g, p.x, p.z), c = e >= 0 && FEEDS[g.borough[e >> 1]]; if (c) { feed(c); feed('x'); } }
    for (let i = buses.length; i--;) if (buses[i]) step(buses[i], dt); if ((beat += dt) > 0.25) { beat = 0; census(t); guide(); } rooms(); signs(); B.cost += (performance.now() - t0 - B.cost) * 0.05;
  });
}
