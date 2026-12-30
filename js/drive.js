// Traffic in the city: who drives where. js/lanes.js knows the lanes, junctions, signals and volumes, js/cars.js draws the cars.
// Three rings round the viewer. Within RING metres cars have a driver (makeDrive, runs in node too: tools/check-traffic.mjs); to WIDE they are a formula of the time, worked out by the graphics card
// (FLOW_GLSL), and beyond that only on the wide roads and by night. A lane passes from one ring to the next as a whole, and its cars go on from where the formula has them.
// The driver is the one of traffic.js: IDM with the same spread of tempers, MOBIL for lane changes. New is the junction: a car asks for all arcs it needs at once (grant) and holds them until its tail has left what others cross.
//   ctx.traffic = { cars, bikes, horns, hero, parkedNear, step, hire(type, edge2, s, route, own) -> car (own: { length, wide, roof } of a body that others draw; car.drawn = false), nearestFree(x, z), route(edge2, x, z) -> promise of edge2[], pointAt(path, s, out), square }
//   car.route = { edges, k } (edge2 = edge * 2 + 1 if driven from b to a; it changes lanes for it, car.lost = true if it had to leave it), car.halt = { edge2, s, side = 1.3 }: pulls up there, `side` metres to the right of its lane, then car.onArrive(car); with here: true it stops in whatever lane it is in, hazards on; halt = null: drives on
import { KINDS, START, edge2, lit, sAt, signal, walks } from './lanes.js';
import { DIMS, GATES, OFF, bodyFor, fleet, roofOver, sizeOf } from './cars.js';
import { inCone, viewCone } from './signals.js';
import { TILE } from './worldfile.js';
import { trails } from './trails.js';

export const RING = 420, WIDE = 1800, POOL = 420;
const FAR = 1e9, SLACK = 0.6, HEAD = 1.1, B_SOFT = 2.6, B_STOP = 3.2, B_MAX = 8, SCARE = 3; // as in traffic.js
const BIKES = 40, NEAR = 150, clamp = (v, a, b) => v < a ? a : v > b ? b : v, ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const SHARE = [['cab', 0.36], ['sedan', 0.42], ['suv', 0.42], ['van', 0.12], ['truck', 0.08], ['bus', 0.045]]; // more than the pool, as Manhattan wants cabs and Queens does not
const NONE = [], SWING = 5; // m a long car's tail still swings after a turn

// Do the boxes of two cars overlap? 5 cm of grace
export function hit(a, b) { const X = b.x - a.x, Z = b.z - a.z; if (Math.abs(X) > 16 || Math.abs(Z) > 16 || Math.abs(a.y - b.y) > 2.5) return false; for (let k = 0; k < 4; k++) { const c = k < 2 ? a : b, ux = k & 1 ? -c.dz : c.dx, uz = k & 1 ? c.dx : c.dz; if (Math.abs(X * ux + Z * uz) > (a.length * Math.abs(a.dx * ux + a.dz * uz) + a.wide * Math.abs(a.dx * uz - a.dz * ux) + b.length * Math.abs(b.dx * ux + b.dz * uz) + b.wide * Math.abs(b.dx * uz - b.dz * ux)) / 2 - 0.05) return false; } return true; }

export function makeDrive(g, { rand = Math.random, pool = POOL, crossing = null, inView = () => false } = {}) { // crossing(node, edge): people on that crossing; inView(x, z): may the viewer see it
  const lanes = new Map(), arcsFrom = new Map(), arcsTo = new Map(), tiles = new Map(), flows = new Map(), list = [], live = [], turning = [], cars = [], bikes = [], zones = new Map();
  const sim = { cars, bikes, grip: 1, demand: 1, eye: { x: 0, y: 0, z: 0 }, horns: Array.from({ length: 8 }, () => ({ x: 0, y: 0, z: 0, t: -1e9 })), hero: { on: false, x: 0, y: 1e9, z: 0, vy: 0, fell: 0, car: -1 }, lanes, square: { x0: -1e9, x1: 1e9, z0: -1e9, z1: 1e9 }, onSwitch: null, crossing, inView, short: 0, ring: RING };
  const hero = sim.hero, idle = {}; let horn = 0, turnsN = 0, look = 0;
  const kinds = SHARE.flatMap(([k, s]) => Array(Math.round(s * pool)).fill(k)), extra = kinds.length;
  const make = (kind, id, body) => {
    const type = kind === 'truck' ? 'van' : kind, bike = kind === 'bike', [length, wide] = bike ? [1.8, 0.6] : sizeOf(body), D = bike ? [0, 0, 0, 1.1, 1] : DIMS[type], mood = rand(); // 0 calm, 1 pushy
    return { id, kind, type, body, drawn: true, size: kind === 'truck' ? 1.25 : 1, length, wide, roof: bike ? 1.7 : roofOver(body), bike, x: OFF, z: OFF, y: 0, slope: 0, dx: 0, dz: 1, speed: 0, accel: 0, rpm: 750, braking: false, reverse: false, signal: 0, roll: rand() * 9, trip: 0, doors: null, gates: GATES[body]?.at.map(() => ({ open: 0 })) ?? null, ajar: 0,
      space: bike ? 1 : 1.3 + 2.2 * rand() ** 1.5, shy: rand() < 0.08 ? 2.2 + 1.3 * rand() : 0.3 + 1.9 * rand(), wake: 0.3 + 1.1 * rand(), nod: 0, acc: (kind === 'truck' ? 0.8 : 1) * D[3] * (0.85 + 0.3 * mood), fast: D[4] * (0.87 + 0.21 * mood), mood, head: HEAD * (1.3 - 0.5 * mood), grow: 1, keen: rand(),
      path: null, moved: -1, s: 0, seg: 0, odo: 0, back: [null, null, null], plan: [], held: [], go: false, due: null, stay: 0, rest: 0, stall: 0, wait: 0, still: 0, full: false, folk: -9, folk0: -9, honked: -9, gap: FAR, ahead: FAR, carry: 0, owed: 0, idle: 0, want: null, asked: 0, from: null, lead: null, cs: 0, cd: 1, lat0: 0, gs: 0, lat: 0, pull: 0, route: null, lost: false, astray: false, halt: null, onArrive: null, arrived: false, hired: false, urge: 0, by: null, bar: null, cut: null, front: null, cutA: null, cutB: null, pastO: null, pastA: null, pastT: 0, passes: false, lets: null, letsTill: 0, tired: null, under: null, via: null,
      rx: 0, rz: 0, ox: OFF, oz: OFF, odx: 0, odz: 1, vx: 0, vz: 0, yawRate: 0, amp: 0, swing: 0 };
  };
  kinds.forEach((k, i) => { cars.push(make(k, i, bodyFor(k, (i * 0.618034) % 1))); (idle[k] ??= []).push(i); }); idle.bike = []; for (let i = 0; i < BIKES; i++) { bikes.push(make('bike', extra + i, null)); idle.bike.push(extra + i); }
  const all = [...cars, ...bikes], honk = (c, t) => { if (t - c.honked > 3 + c.mood * 3 && !c.bike) { const h = sim.horns[horn++ % 8]; h.x = c.x; h.y = c.y; h.z = c.z; h.t = c.honked = t; } };

  // ---------------------------------------------------------------- the net, tile by tile
  const key = (i, j) => i * 65536 + j, put = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }, cut = (m, k, v) => { const l = m.get(k); if (!l) return; l.splice(l.indexOf(v), 1); if (!l.length) m.delete(k); };
  sim.addTile = T => {
    const own = [], arcs = [], sub = (p, i) => p.pts.subarray(p.p0[i] * 4, p.p0[i + 1] * 4), end = P => P[P.length - 1];
    for (let i = 0; i < T.id.length; i++) { const P = sub(T.path, i), id = T.id[i], bike = (id & 7) === 7, l = { id, e2: edge2(g, id), P, len: end(P), v: T.v[i], w: T.lw[i], beside: T.lw[i], bike, x: (P[0] + P[P.length - 4]) / 2, z: (P[1] + P[P.length - 3]) / 2, q: new Int16Array(Math.max(64, Math.ceil(end(P) / 5) + 16)), n: 0, on: false, out: arcsFrom.get(id) ?? [], in: arcsTo.get(id) ?? [], left: null, right: null, zones: zones.get(id) ?? NONE, ghost: null, due: 0, wish: null, heir: null, until: 0, calm: 0, owed: 0, shift: id % 3, took: 8, went: 0, flow: null, k0: 0, k1: 0, next: 0, back: 0, lane: true, off: 0, tile: key(T.i, T.j) }; l.x0 = l.z0 = 1e9; l.x1 = l.z1 = -1e9; for (let k = 0; k < P.length; k += 4) { l.x0 = Math.min(l.x0, P[k]); l.x1 = Math.max(l.x1, P[k]); l.z0 = Math.min(l.z0, P[k + 1]); l.z1 = Math.max(l.z1, P[k + 1]); } if (!arcsFrom.has(id)) arcsFrom.set(id, l.out); if (!arcsTo.has(id)) arcsTo.set(id, l.in); lanes.set(id, l); own.push(l); list.push(l); for (const a of l.in) a.lane2 = l; for (const a of l.out) a.lane1 = l; }
    for (const l of own) if (!l.bike) { const i = l.id & 7, s = l.e2 & 1 ? -1 : 1; for (const [d, k] of [[-s, 'left'], [s, 'right']]) { const m = i + d >= 0 && i + d < 7 ? lanes.get(l.id + d) : null; if (m && m.e2 === l.e2) { l[k] = m; l.beside = Math.min(l.beside, Math.hypot(m.P[0] - l.P[0], m.P[1] - l.P[1]), Math.hypot(m.P.at(-4) - l.P.at(-4), m.P.at(-3) - l.P.at(-3))); } } }
    for (let i = 0; i < T.from.length; i++) { const P = sub(T.arc, i), node = T.node[i]; const L = end(P), w1 = pointAt(P, Math.min(3, L / 2), {}), w2 = pointAt(P, Math.max(L - 3, L / 2), {}); arcs.push({ x1: w1.x, z1: w1.z, x2: w2.x, z2: w2.z, /* on the crosswalks */ P, len: L, v: T.av[i], from: T.from[i], to: T.to[i], lane1: lanes.get(T.from[i]) ?? null, lane2: lanes.get(T.to[i]) ?? null, node, on: T.on[i], prio: T.prio[i], w: T.w[i], turn: T.turn[i], bike: !!T.bike[i], sharp: !!T.sharp[i], R: T.R[i], hits: null, over: [], hard: !!T.sharp[i], hold: [], at: [], lane: false, e1: T.from[i] >> 3, e2: edge2(g, T.to[i]) }); }
    arcs.forEach((a, i) => { a.hits = []; for (let k = T.h0[i]; k < T.h0[i + 1]; k++) { const h = { a: arcs[T.hits[k * 3]], type: T.hits[k * 3 + 1], out: T.hits[k * 3 + 2] }; a.hits.push(h); if (h.type !== 2) a.hard = true; } if (!arcsFrom.has(a.from)) arcsFrom.set(a.from, []); if (!arcsTo.has(a.to)) arcsTo.set(a.to, []); arcsFrom.get(a.from).push(a); arcsTo.get(a.to).push(a); });
    for (let k = 0; k < T.over.length; k += 6) { const z = { a: arcs[T.over[k]], id: T.over[k + 1], s0: T.over[k + 2], s1: T.over[k + 3], out: T.over[k + 4], big: T.over[k + 5] > 0 }; if (T.over[k + 5] === 2) z.s1 += SWING; if (T.over[k + 5] === 3) z.s0 = Math.max(0, z.s0 - SWING); z.a.over.push(z); z.a.hard ||= !z.big; if (!zones.has(z.id)) { zones.set(z.id, []); const l = lanes.get(z.id); if (l) l.zones = zones.get(z.id); } zones.get(z.id).push(z); }
    for (const l of own) line(l); for (let k = 1; k < T.over.length; k += 6) { const l = lanes.get(T.over[k]); if (l) line(l); }
    tiles.set(key(T.i, T.j), { own, arcs }); link(key(T.i, T.j));
  };
  // Whoever waits at the end of a lane keeps out of the way of those who drive past there: l.back metres before its end, as far as others only touch the end of it
  function line(l) { const P = l.P, n = P.length, dx = P[n - 4] - P[n - 8], dz = P[n - 3] - P[n - 7], k = P[n - 1] - P[n - 5]; l.back = 0; if (n > 8 && k < 3 && dx * (P[n - 8] - P[n - 12]) + dz * (P[n - 7] - P[n - 11]) < 0.97 * k * (P[n - 5] - P[n - 9])) l.back = k + 0.5; /* nor round a kink */ for (const z of l.zones) { const b = l.len - z.s0 + 0.5; if (z.a.from !== l.id && z.s1 > l.len - 1 && b < 3) l.back = Math.max(l.back, b); } }
  sim.dropTile = (i, j) => { const T = tiles.get(key(i, j)); if (!T) return; tiles.delete(key(i, j)); for (const c of all) if (c.path && (T.own.includes(c.path) || T.arcs.includes(c.path) || c.held.some(a => T.arcs.includes(a)) || c.plan.some(a => T.arcs.includes(a)))) drop(c);
    for (const l of T.own) { if (l.on) shut(l); lanes.delete(l.id); list.splice(list.indexOf(l), 1); for (const a of l.in) a.lane2 = null; for (const a of l.out) a.lane1 = null; if (l.left) l.left.right = null; if (l.right) l.right.left = null; if (!l.out.length) arcsFrom.delete(l.id); if (!l.in.length) arcsTo.delete(l.id); }
    for (const a of T.arcs) { for (const z of a.over) cut(zones, z.id, z); for (const [m, k] of [[arcsFrom, a.from], [arcsTo, a.to]]) { const l = m.get(k); if (!l) continue; l.splice(l.indexOf(a), 1); if (!l.length && !lanes.has(k)) m.delete(k); } } };
  // The formula's cars: a lane goes over to drivers only when those of its tile are known
  sim.addFlow = F => { flows.set(key(F.i, F.j), F); F.book = new Map(); for (let k = 0; k < F.id.length; k++) F.book.set(F.id[k], k); link(key(F.i, F.j)); };
  sim.dropFlow = (i, j) => { const F = flows.get(key(i, j)); if (!F) return; flows.delete(key(i, j)); for (const l of tiles.get(key(i, j))?.own ?? NONE) l.flow = null; };
  function link(k) { const T = tiles.get(k), F = flows.get(k); if (T && F) for (const l of T.own) { const q = F.book.get(l.id); l.flow = F; l.k0 = q === undefined ? 0 : F.first[q]; l.k1 = q === undefined ? 0 : F.first[q + 1]; } }

  // ---------------------------------------------------------------- cars come and go
  function take(kind, body) { let l = idle[kind]; if (!l.length) { if (kind === 'bike') return null; for (const k of ['suv', 'sedan', 'cab', 'van']) if (idle[k].length) { l = idle[k]; break; } if (!l.length) { sim.short++; return null; } } const i = body ? l.findIndex(k => all[k].body === body) : Math.floor(rand() * l.length), c = all[l[i]]; l[i] = l[l.length - 1]; l.length--;
    c.trip++; if (!c.drawn) { c.drawn = true; [c.length, c.wide] = sizeOf(c.body); c.roof = roofOver(c.body); } c.accel = c.stall = c.wait = c.still = c.carry = c.owed = c.lat0 = c.lat = c.pull = c.swing = c.signal = c.nod = c.odo = c.ajar = c.amp = 0; c.go = c.braking = c.reverse = c.lost = c.astray = c.arrived = c.hired = false; c.pastO = c.bar = c.cut = c.front = c.route = c.halt = c.onArrive = c.want = c.from = c.lead = c.due = c.doors = null; c.plan.length = c.held.length = 0; c.back[0] = c.back[1] = c.back[2] = null; c.gap = c.ahead = FAR; c.ox = OFF; c.idle = rand() * 3; live.push(c); return c; }
  function letGo(c, all = false) { for (let k = 0; k < c.held.length; k++) { const a = c.held[k]; if (!all && a.at[a.hold.indexOf(c)] < c.odo) continue; /* its tail is still there */ release(a, c); c.held.splice(k--, 1); } if (c.due) { c.due.due -= c.length + c.space; c.due = null; } c.go = false; }
  const release = (a, c) => { const i = a.hold.indexOf(c); if (i < 0) return; const n = a.hold.length - 1; a.hold[i] = a.hold[n]; a.at[i] = a.at[n]; a.hold.length = a.at.length = n; };
  const unqueue = (l, c) => { for (let i = 0; i < l.n; i++) if (l.q[i] === c.id) { l.q.copyWithin(i, i + 1, l.n--); return; } };
  const unghost = c => { const l = c.from; if (!l) return; let p = null, q = l.ghost; while (q && q !== c) { p = q; q = q.under; } if (q) { if (p) p.under = c.under; else l.ghost = c.under; } c.from = c.under = null; }; // out of the lane it left; l.ghost is the last of those still half in it, under = the next one before it
  function drop(c) { // off the map
    if (!c.path) return; letGo(c, true); if (c.path.lane) unqueue(c.path, c); else turning.splice(turning.indexOf(c), 1); unghost(c); for (let i = 0; i < live.length; i++) if (live[i].lead === c) live[i].lead = null; const u = urgent.indexOf(c); if (u >= 0) urgent.splice(u, 1);
    c.path = c.lead = null; const i = live.indexOf(c); live[i] = live[live.length - 1]; live.length--; c.x = c.z = OFF; c.y = c.slope = c.speed = c.accel = 0; c.braking = false; c.signal = 0; c.vx = c.vz = c.yawRate = 0; c.plan.length = 0; if (c.hired) { c.hired = false; c.lost = true; } idle[c.kind].push(c.id);
  }
  // Into lane l with its front at s. false: another one is in the way, and it is gone again
  function enter(l, c, s, v) {
    let at = l.n; while (at > 0 && all[l.q[at - 1]].s < s) at--; l.q.copyWithin(at + 1, at, l.n++); l.q[at] = c.id; c.path = l; c.s = c.stay = c.rest = s; c.speed = v; c.seg = 0; pointAt(l.P, Math.max(0, s - c.length * 0.2), pt, 0); c.dx = pt.dx; c.dz = pt.dz; const b = axle(c); c.rx = pt.x - pt.dx * b; c.rz = pt.z - pt.dz * b; plan(c); pose(c, 0); for (let i = 0; i < live.length; i++) if (live[i] !== c && live[i].path && hit(c, live[i])) { drop(c); return false; } return true;
  }
  const free = (l, s, length, more = 2) => { for (let i = 0; i < l.n; i++) { const b = all[l.q[i]]; if (b.s - b.length < s + more && s - length < b.s + more) return false; } return l.n < l.q.length - 4; };
  const at = {}, kindAt = (F, k) => { const kind = KINDS[F.cars[k * 8 + 6]]; return kind === 'green' ? 'cab' : sim.ownBuses && kind === 'bus' ? 'van' : kind; };
  function born(l, k, t) { // car k of the formula, where it is now; null if it is not out
    const C = l.flow.cars, o = k * 8; if (C[o + 5] >= sim.demand) return null; const u = ((t - C[o + 1]) % C[o + 4] + C[o + 4]) % C[o + 4]; if (u > C[o + 2]) return null; sAt(u, C[o + 2], C[o + 3], l.flow.path.pts[l.flow.path.p0[C[o]] * 4 + 3], at); at.u = u; return at;
  }
  function open(l, t) { // from now on its cars have drivers
    l.on = true; l.next = t + rand() * 20; l.due = 0; if (l.bike) { if (l.len > 30 && rand() < 0.4 * sim.demand && bikeWeather()) { const c = take('bike'); if (c) enter(l, c, l.len * (0.2 + 0.5 * rand()), 4); } return; }
    for (let k = l.k0; k < l.k1; k++) { const o = born(l, k, t); if (!o || o.s > l.len - 0.3) continue; const s = Math.min(o.s, l.len - l.back - 0.3), v = o.v; if (!l.flow || !free(l, s, 5, 1.2) || s < 7 && (held(l.in) || l.in.some(a => a.hard))) continue; /* nobody begins with the tail on a junction */ const c = take(kindAt(l.flow, k)); if (!c) break; if (!free(l, s, c.length, 1)) { live.length--; idle[c.kind].push(c.id); continue; } paint(c, l.flow, k); enter(l, c, s, v); }
    sim.onSwitch?.(l, true, t);
  }
  const paint = (c, F, k) => { sim.paint?.(c, F.cars[k * 8 + 6], F.cars[k * 8 + 7]); }, bikeWeather = () => sim.grip > 0.8;
  function shut(l, t = 0) { while (l.n) drop(all[l.q[l.n - 1]]); if (l.ghost) drop(l.ghost); l.on = false; sim.onSwitch?.(l, false, t); }
  let jam = 0; // ten times the number of those who have waited for more than a light: then fewer drive into this part of the city
  function feed(l, dt, t) { // cars that come out of lanes without drivers, when the formula has them come
    if (l.bike) { if (t > l.next && l.in.every(a => !a.lane1?.on)) { l.next = t + 14 + 40 * rand(); if (rand() < sim.demand && bikeWeather() && free(l, 0, 2) && !sim.inView(l.P[0], l.P[1]) && !sim.inView(pointAt(l.P, -1, pt).x, pt.z)) { const c = take('bike'); if (c) enter(l, c, 0, 4); } } return; }
    let sum = 0, off = 0; for (let k = 0; k < l.in.length; k++) { const a = l.in[k]; if (a.bike) continue; sum += a.turn ? 0.3 : 1; if (!a.lane1?.on) off += a.turn ? 0.3 : 1; } if (sum ? !off : g.cls[l.id >> 3] !== 4 && sim.inView(l.P[0], l.P[1])) return; const share = sum ? off / sum : 1, C = l.flow.cars;
    for (let k = l.k0; k < l.k1; k++) { const o = k * 8, u = ((t - C[o + 1]) % C[o + 4] + C[o + 4]) % C[o + 4]; if (u >= dt || C[o + 5] >= sim.demand * clamp(1.1 - jam / 35, 0.1, 1) || C[o + 7] > share) continue; if (l.n > l.q.length - 5) return; if (l.n > 1 && all[l.q[0]].still > 5 && (all[l.q[0]].full || all[l.q[l.n - 1]].s < l.len * 0.5)) continue; const last = l.n ? all[l.q[l.n - 1]] : null, room = last ? last.s - last.length : FAR; if (room < (l.in.some(a => a.hard) ? 9 : 2.5) || l.due > 0.1 || l.zones.length && busy(l, 0, 14, null) || held(l.in)) continue;
      const kind = kindAt(l.flow, k); if ((kind === 'bus' || kind === 'truck') && room < 26 && l.in.some(a => a.hard)) continue; /* else its tail stands on the junction */ const c = take(kind); if (!c) return; paint(c, l.flow, k); enter(l, c, 0.01, Math.min(l.v * 0.86, last ? Math.max(last.speed, 0) + Math.sqrt(3 * Math.max(0, room - 2.5)) : FAR)); }
  }
  const held = A => { for (let i = 0; i < A.length; i++) { if (A[i].hold.length) return true; for (let k = 0; k < A[i].hits.length; k++) if (!A[i].hits[k].type && A[i].hits[k].a.hold.length) return true; } return false; }; // is somebody driving where a car that comes from there has its tail?
  // Which lanes are near enough for drivers: an eighth of them each step
  function survey(t) {
    const E = sim.eye, n = list.length, R = sim.ring = clamp(sim.ring + (live.length > pool - 15 ? -1 : live.length < pool - 50 ? 0.2 : 0), 200, RING), m = Math.ceil(n / 8); for (let i = 0; i < m; i++) { const l = list[look++ % n]; if (!l) break; const d = away(l);
      if (!l.on) { if (d < R && l.flow) open(l, t); } else if (d > R + 40 && (d > R + 200 || !inViewLane(l)) && !carries(l)) shut(l, t); }
  }
  const has = l => { for (let i = 0; i < l.n; i++) if (all[l.q[i]].hired) return true; return false; }, carries = l => { for (let m = l; m; m = m.left) if (has(m)) return true; for (let m = l.right; m; m = m.right) if (has(m)) return true; return false; }; // a hired car keeps its road, however far it goes
  const wake = (l, t) => { for (let m = l; m; m = m.left) if (!m.on && m.flow) open(m, t); for (let m = l.right; m; m = m.right) if (!m.on && m.flow) open(m, t); }; // it needs the lanes beside its own as well
  const away = l => Math.hypot(Math.max(l.x0 - sim.eye.x, 0, sim.eye.x - l.x1), Math.max(l.z0 - sim.eye.z, 0, sim.eye.z - l.z1)); // metres from the viewer to the box round a lane
  const inViewLane = l => sim.inView(l.P[0], l.P[1]) || sim.inView(l.P[l.P.length - 4], l.P[l.P.length - 3]) || sim.inView(l.x, l.z);
  sim.fill = t => { for (const l of list) if (!l.on && l.flow && away(l) < RING) open(l, t); };

  // ---------------------------------------------------------------- the way
  const long = c => c.length > 7, wide = l => { for (let i = 0; i < l.out.length; i++) if (!l.out[i].bike && l.out[i].R >= 9) return true; return false; }; // room for a bus to turn at its end?
  const stray = c => { if (sim.onLost && c.halt) c.astray = true; else c.lost = true; }; // off its way: onLost finds another
  function pick(l, c) { // the arc a car takes at the end of lane l
    const O = l.out; let sum = 0, best = null;
    if (c.route) { const r = c.route, k = r.edges.indexOf(l.e2, r.k); if (k >= 0) { if (k + 1 < r.edges.length) { let to = null, most = -1; for (let i = 0; i < O.length; i++) { const m = O[i].lane2; if (O[i].e2 !== r.edges[k + 1] || O[i].bike) continue; const p = m ? 2 * reach(m, r.edges, k + 1, 3) + (!m.right && (c.type === 'bus' || c.halt?.edge2 === m.e2) ? 1 : 0) : 0; /* the lane that serves the turns after it too */ if (p > most) { most = p; to = O[i]; } } if (to) return to; if (!beside(l, r.edges[k + 1])) stray(c); } } else stray(c); }
    for (let pass = 0; pass < 2 && !sum; pass++) for (let i = 0; i < O.length; i++) { const a = O[i]; if (a.bike !== (c.bike && !pass) && !(c.bike && pass) || !c.bike && a.bike || !pass && a.R < 1 /* a hairpin over the kerb */ || !pass && long(c) && (a.R < 9 || a.lane2?.out.length && !wide(a.lane2)) || !pass && c.wide > 2.05 && a.lane2?.w < 2.7) continue; const m = a.lane2, b = m?.n ? all[m.q[m.n - 1]] : null, w = b && b.speed < 1 ? a.w * clamp((b.s - b.length) / 60, 0.02, 1) : a.w; /* few turn into a street that is full */ sum += w; if (rand() * sum < w) best = a; }
    return best;
  }
  const leads = (l, e2) => { for (let i = 0; i < l.out.length; i++) if (l.out[i].e2 === e2 && !l.out[i].bike) return true; return false; };
  let hops = 1; const beside = (l, e2) => { hops = 1; for (let m = l.left; m; m = m.left, hops++) if (leads(m, e2)) return l.left; hops = 1; for (let m = l.right; m; m = m.right, hops++) if (leads(m, e2)) return l.right; return null; }; // the way to the lane from which one can get there
  const needs = (c, l) => { const r = c.route, e = r?.edges[r.k + 1]; return e !== undefined && r.edges[r.k] === l.e2 && !leads(l, e) ? beside(l, e) : null; }; // the lane beside, if its turn is not possible from here
  const reach = (l, E, k, d) => { const e = E[k + 1]; if (e === undefined) return l.right ? 0 : 1; let best = 0; if (d) for (let i = 0; i < l.out.length; i++) { const a = l.out[i]; if (a.e2 === e && !a.bike && a.lane2) best = Math.max(best, 1 + reach(a.lane2, E, k + 1, d - 1)); } return best; }; // how many streets of the way it gets along without another lane
  const early = (c, l) => { const { edges: E, k } = c.route; let most = reach(l, E, k, 4), to = null; for (let m = l.left; m; m = m.left) { const n = reach(m, E, k, 4); if (n > most) { most = n; to = l.left; } } for (let m = l.right; m; m = m.right) { const n = reach(m, E, k, 4); if (n > most) { most = n; to = l.right; } } return to; }; // one street is often too short to get over
  // One who has waited for people through a whole light goes first at the next one: for WAVE seconds nobody steps off that kerb (crowd.js asks), then not again for a cycle and a half, without a light for as long
  const waves = new Map(), late = new Map(), WAVE = 15, hold = (k, t, rest = 100) => { const w = waves.get(k); if (w === undefined || t < w || t - w > rest) waves.set(k, t); }, wave = (a, t) => { const rest = a.on < 0 ? 30 : 100; hold(a.node * 262144 + a.e1, t, rest); hold(a.node * 262144 + (a.e2 >> 1), t, rest); };
  sim.waved = (node, edge, t) => { const w = waves.get(node * 262144 + edge); return w !== undefined && t >= w && t - w < WAVE || late.get(node * 262144 + edge) > t; };
  function plan(c) { c.plan.length = 0; const a = pick(c.path, c); if (a) c.plan.push(a); }
  function further(c, k) { while (c.plan.length <= k) { const l = c.plan[c.plan.length - 1]?.lane2, a = l ? pick(l, c) : null; if (!a) return null; c.plan.push(a); } return c.plan[k]; }

  // ---------------------------------------------------------------- junctions
  const eta = (v, top, a, d) => { const d1 = v < top ? (top * top - v * v) / (2 * a) : 0; return d < d1 ? (Math.sqrt(v * v + 2 * a * d) - v) / a : (v < top ? (top - v) / a + (d - d1) / top : d / Math.max(v, top)); };
  const colour = (a, t) => a.on < 0 ? 'green' : signal(g, a.node, a.on, t);
  // May car c, `d` metres before the line, drive over the arcs of its plan up to the first lane it can stand in?
  const claims = (l, c, t) => c && t < l.until && c.path?.lane && c.plan.some(leadsTo, l); // c waits for the next free place on lane l
  function ask(c, d, t) {
    let n = 0, way = d, a = c.plan[0], l; c.full = false; c.bar = null; if (c.path.zones.length && busy(c.path, c.s, c.path.len, c)) return false; /* others drive over the end of its lane */ c.by = null; const need0 = eta(c.speed, a.v, c.acc * sim.grip * 0.8, d) + (c.speed < 0.05 ? c.wake : 0), pushy = c.stall > 9 + 6 * (1 - c.mood), inside = c.held.length > 0; /* its tail stands in the junction behind: whoever has claimed a place waits for that very tail */ let due = need0;
    for (; ; n++) {
      if (n && (a = further(c, n)) === null) { n--; break; }
      if (!inside && urgent.length && yields(c, a)) return false;
      const light = colour(a, t); if (light === 'red' || light === 'yellow' && !(a.turn < 0 && d < 3 && !n) || a.on >= 0 && colour(a, t + (n ? due * 1.3 + 1.5 : need0 + 0.4)) === 'red') { c.full = n > 0; return false; } // nor when it gets there
      if (a.sharp && a.hold.some(o => o !== c && !behind(o, c))) return false; // it folds back on itself: one at a time
      if (sim.crossing) { const soon = t - c.folk < 1 && t - c.folk0 > 6 && (c.x - sim.eye.x) ** 2 + (c.z - sim.eye.z) ** 2 > 6400 ? 1 : 2.5; if (sim.crossing(a.node, a.e1, a.x1, a.z1, soon) > 0 || sim.crossing(a.node, a.e2 >> 1, a.x2, a.z2, Math.max(soon, 1.7)) > 0) { if (t - c.folk > 1) c.folk0 = t; c.folk = t; if (c.stall > (c.hired ? 6 : 45)) wave(a, t); return false; } } // people first; after 6 s the first real gap will do, where nobody sees how narrow it was
      if (a.hard) for (let k = 0; k < a.hits.length; k++) { const h = a.hits[k], b = h.a; if (h.type === 2) continue;
        for (let i = 0; i < b.hold.length; i++) { const o = b.hold[i], p = o.odo - b.at[i]; if (o === c || h.type === 3 && Math.max(c.length, o.length) < (Math.min(a.R, b.R) < 15 ? 5.5 : 7) || p < 0 && behind(o, c) && (h.type === 1 || before(c, a, o, b, -p, -FAR) || way < -p - 3) || c.stall > 60 && p < 0 && o.speed < 0.1 && waitsFor(o, c)) continue; /* it comes behind c, but perhaps by a shorter or quicker way: then it waits. Or it stands in a queue that waits for c itself */ if (h.type !== 1) { if (!(inside && !o.go && o.speed < 0.1 && past(c, a, o, way, t)) && /* two that stand with their tails in the same junction: the one that has room goes */ p - o.length < h.out + 0.6 + (long(o) ? 1.5 : 0) && (h.type === 3 || !before(c, a, o, b, -p, need0 + eta(Math.min(c.speed, a.v), a.v, c.acc * 0.8, way - d + a.len + c.length)))) { c.bar = o; return false; } } else if (!zip(c, way + a.len, o, b.len - p, pushy)) { if (c.stall > 30 && a.lane2 && !(a.lane2.wish !== c && t < a.lane2.until && a.lane2.wish?.stall > c.stall)) { a.lane2.wish = c; a.lane2.until = t + 15; } return false; } }
        if (h.type < 3 && b.prio > a.prio && !pushy && b.lane1?.on && b.lane1 !== a.lane1) { const m = b.lane1, need = need0 + eta(Math.min(c.speed, a.v), a.v, c.acc * 0.8, a.len + c.length) + 1 - c.mood * 0.6; for (let i = 0; i < m.n && i < 3; i++) { const o = all[m.q[i]]; if (o.plan[0] !== b || o.held.length) continue; if (h.type) { if (colour(b, t) !== 'red' && (o.speed > 0.3 || o.stall < 1) && m.len - o.s + b.len > way + a.len - 1 && !zip(c, way + a.len, o, m.len - o.s + b.len, false)) return false; continue; } if (colour(b, t) === 'red' || o.speed < 0.3 && o.stall > 1) break; if ((m.len - o.s) / Math.max(o.speed, 3) < need) return false; } } }
      for (let k = 0; k < a.over.length; k++) { const z = a.over[k], m = lanes.get(z.id); if (!m?.on || m === a.lane1) continue; const slim = z.big && !long(c); if (z.s0 < 8 && (m.due > 0.1 && !slim || !inside && t < m.calm && m.wish !== c && m.wish.stall > c.stall && (!z.big || long(c) || long(m.wish)))) return false; // a lane this way runs too close to, and somebody on the way into it
        for (let i = 0; i < m.n; i++) { const o = all[m.q[i]], left = z.s0 - o.s; if (o === c || o.s - o.length > z.s1 + 0.5 || slim && !long(o) || z.big && o.speed < 0.1 && past(c, a, o, way, t)) continue; if (left < 1) { if (z.s0 < 8 && c.stall > 30 && (c.plan[0].on >= 0 || c.stall % 20 < 8)) { m.calm = t + 1; m.wish = c; } c.by = m; return false; } const v = o.speed; if (pushy ? left < v * v / 5 + 0.5 : left / Math.max(v, 2) < need0 + 3 + (way - d + a.len) / Math.max(a.v, 3)) return false; break; } }
      l = a.lane2; if (c.hired && l) wake(l, t); if (!l || !l.on) { if (c.hired) return false; break; } /* the tile there comes: it waits */ if (!inside && t < l.calm && l.wish !== c && l.wish.stall > c.stall) return false; if (l.zones.length && busy(l, 0, c.length + 3, c)) { if (c.stall > 30 && (c.plan[0].on >= 0 || c.stall % 20 < 8)) { l.calm = t + 1; l.wish = c; l.until = t + 1; } return false; } /* now and then those who only pass this place let it in */ way += a.len + l.len; due += (a.len + l.len) / Math.max(2, Math.min(a.v, 0.7 * Math.sqrt(2 * c.acc * way))); if (l.len - l.back >= c.length + 1.5 || n > 6 || c.stall > 60 && further(c, n + 1)?.on >= 0 && colour(c.plan[n + 1], t) === 'red' && !held(c.plan.slice(n + 1, n + 2))) break; /* two lights with a street too short for it between them, and never green at once: then it waits with its tail in the junction */
    }
    const last = c.plan[n]; l = last.lane2; let hard = false; for (let k = 0; k <= n; k++) hard ||= c.plan[k].hard;
    if (l?.on && hard) { const b = l.n ? all[l.q[l.n - 1]] : null; c.full = true; if (!claims(l, l.wish, t) && l.heir) { l.wish = l.heir; l.until = t + 60; l.heir = null; } /* the next in line, though its light may be red by now */ if (!inside && l.wish !== c && claims(l, l.wish, t) && l.wish.stall >= c.stall) { if (c.stall > 30 && !(l.heir?.stall > c.stall)) l.heir = c; return false; } if ((b ? b.stay - b.length - c.space - SLACK : l.len - l.back - 0.3) - l.due + after(c, l) < Math.min(c.length + 0.4, l.len - l.back - 0.5)) { if (c.stall > 30) { l.wish = c; l.until = t + 60; } return false; } c.full = false; if (l.ghost && l.ghost.s + l.ghost.gs - l.ghost.length < c.length + 3) return false; } // somebody else has waited for this place for long
    let on = c.odo + d; for (let k = 0; k <= n; k++) { const b = c.plan[k]; b.hold.push(c); b.at.push(on); c.held.push(b); on += b.len + (b.lane2?.len ?? 0); }
    if (l?.on) { c.due = l; l.due += c.length + c.space; } return c.go = true;
  }
  // o has its place on arc b, but is still `far` metres off: c crosses before it if o could stop, for o then waits for it (drive), and is through in `time` seconds, or has stood for long, or has the green
  function before(c, a, o, b, far, time) { if (c.cut === o || o.cut && o.cut !== c || far < o.speed * o.speed / (2 * B_SOFT) + 6 || (c.stall < 15 || c.stall < o.stall) && !(a.on >= 0 && far > 15 && o.path.lane) && far / Math.max(o.speed, 6) < time + 1) return false; if (o.cut !== c || !o.cutB.hold.includes(o) || o.cutB.at[o.cutB.hold.indexOf(o)] - o.odo > far) o.cutB = b; o.cut = c; o.cutA = a; return true; }
  // Does o, which stands there, leave room for c, which has `way` metres to go to arc a and then drives over it? c is driven there as in pose(). Asked again only after a second
  const wt = { x: 0, z: 0, y: 0, dx: 0, dz: 1, grade: 0, seg: 0 }, G = { x: 0, z: 0, y: 0, dx: 0, dz: 1, length: 0, wide: 0 };
  const ahead = (c, u) => { let s = c.s + u, p = c.path; for (let k = 0; s > p.len && k < c.plan.length * 2; k++) { const q = k & 1 ? p.lane2 : c.plan[k >> 1]; if (!q) break; s -= p.len; p = q; } return s < 0 ? onPath(c, s, wt) : pointAt(p.P, s, wt); }; // the place u metres on from its front
  function past(c, a, o, way, t) { if (c.pastO !== o || c.pastA !== a || t > c.pastT) { c.pastO = o; c.pastA = a; c.pastT = t + 1; c.passes = passes(c, a, o, way); } return c.passes; }
  function passes(c, a, o, way) {
    const base = axle(c), mid = c.length * 0.3; let u = -c.length * 0.2, rx = c.rx, rz = c.rz, sw = c.swing; if (way - 2 * base > u) { u = way - 2 * base; ahead(c, u); rx = wt.x - wt.dx * base; rz = wt.z - wt.dz * base; sw = 0; }
    G.y = o.y; G.length = c.length; G.wide = c.wide + 0.2; for (const last = way + a.len + Math.min(c.length, a.lane2?.len ?? 0); u < last; u += 0.7) { ahead(c, u);
      const x = wt.x - wt.dz * sw, z = wt.z + wt.dx * sw, ex = x - rx, ez = z - rz, d = Math.hypot(ex, ez) || 1; G.dx = ex / d; G.dz = ez / d; rx = x - G.dx * base; rz = z - G.dz * base; G.x = x - G.dx * mid; G.z = z - G.dz * mid; if (hit(G, o)) return false;
      if (long(c)) { ahead(c, u - base); sw = clamp(((rx - wt.x) * wt.dz - (rz - wt.z) * wt.dx) * 0.6, 0, a.lane2?.right ? 0.4 : 1.2); } }
    return true;
  }
  // Two ways become one: c has x metres to go to there, o has y. Is there room for c behind o, or before it?
  const zip = (c, x, o, y, pushy) => x > y ? x - y - o.length >= c.space + 1 + Math.max(0, c.speed * c.speed - o.speed * o.speed) / 4.4 + c.speed * 0.4 : y - x - c.length >= o.space + 1 + Math.max(0, o.speed * o.speed - c.speed * c.speed) / (pushy ? 14 : 9);
  const busy = (l, from, to, c) => { for (let k = 0; k < l.zones.length; k++) { const z = l.zones[k]; if (z.s0 < from || z.s0 > to) continue; if (!c?.go && !c?.held.length) for (let i = 0; i < urgent.length; i++) { const w = urgent[i]; if (w !== c && !w.go && !(c && (c.stall >= w.stall || w.by === c.path)) && (!z.big || long(w)) && w.plan.includes(z.a)) { zoneAt = z.s0; return true; } } /* somebody waits for this very place */ for (let i = 0; i < z.a.hold.length; i++) { const o = z.a.hold[i], p = o.odo - z.a.at[i]; if (o !== c && (!z.big || long(o)) && p - o.length < z.out + 0.6 && !(c && (c.speed < 1 && -p > 15 + 6 * o.speed /* more than six seconds off */ || p < 0 && (c.go || behind(o, c))))) { zoneAt = z.s0; return true; } } } return false; }; let zoneAt = 0, clock = 0;
  const behind = (o, c) => { if (o.path === c.path) return o.s < c.s; if (o.from && o.from === c.path) return o.s + o.gs < c.s; /* still half in that lane */ for (let k = 0; k < o.held.length; k++) if (o.held[k].lane2 === c.path) return true; return false; }; // it holds a place further on, but comes by the lane that c stands in: c goes first
  const after = (c, l) => { let d = 0; for (const a of c.path.in ?? []) for (let i = 0; i < a.hold.length; i++) { const o = a.hold[i]; if (o !== c && o.due === l && o.path !== c.path) d += o.length + o.space; } return d; }; // room in l kept for cars that still have to come through the lane c stands in
  const waitsFor = (o, c) => { for (let k = 0; k < 9 && o && o.speed < 0.1; k++) if ((o = o.cut ?? (o.ahead < 9 ? o.front : null) ?? o.bar) === c) return true; return false; }; // a ring: o stands for one that crosses before it, or behind another, or for one that has its place on the junction (bar), and so on back to c
  const swap = (c, o) => { let A = -1, B = null; for (const b of o.held) if (b.at[b.hold.indexOf(o)] > o.odo) for (let k = 0; k < c.held.length; k++) if (crosses(c.held[k], b, long(c) || long(o))) { A = Math.max(A, k); B ??= b; } if (B) { o.cut = c; o.cutA = c.held[A]; o.cutB = B; } c.cut = null; }; // the other way round: now o waits, before the first arc that crosses the way of c, until c has left the last
  function leadsTo(a) { return a.lane2 === this; }
  // Those who have waited longest at their line come first: whoever has waited less does not cross their way (yields) and does not stop on it (busy)
  const urgent = [], yields = (c, a) => { for (let i = 0; i < urgent.length; i++) { const u = urgent[i]; if (u !== c && !u.go && u.stall > c.stall && u.by !== c.path) /* not those who are in its way themselves */ for (let k = 0; k < u.plan.length; k++) if (crosses(a, u.plan[k], long(u))) return true; } return false; };
  const crosses = (a, b, big) => { for (let k = 0; k < a.hits.length; k++) if (a.hits[k].a === b && (a.hits[k].type < 2 || big && a.hits[k].type === 3)) return true; return false; };

  // Intelligent driver model: braking share for a gap to something moving at speed vl
  const press = (c, gap, vl, s0, head = c.head) => { const v = c.speed, r = (s0 + Math.max(0, (v * head) / sim.grip + (v * (v - vl)) / (2 * Math.sqrt(c.acc * B_SOFT)))) / Math.max(gap, 0.05); return r * r; };
  let wall = 0, brake = 0, vmax = 0, front = null, frontGap = 0;
  const follow = (c, gap, o) => { wall = Math.min(wall, gap - 0.6); brake = Math.max(brake, press(c, gap, o.speed, c.space)); if (gap < frontGap) { frontGap = gap; front = o; } };
  const flank = (c, l, s) => { for (let side = 0; side < 2; side++) { const m = side ? l.right : l.left; if (m) for (let i = m.n - 1; i >= 0; i--) { const o = all[m.q[i]], gap = o.s - o.length - s; if (gap > -1 && o.wide > 2.3 && !(o.speed < 0.1 && (c.wide + o.wide) / 2 + 0.15 < l.beside)) { follow(c, Math.max(gap, 0.6), o); break; } } } }; // two trucks do not fit beside each other in narrow lanes
  const tight = (a, o) => a.sharp || a.R < (o.length > 6 ? 6 : 3) ? 3 : o.bike ? 2 : 0; // in a bend the car ahead is nearer than along the way
  // What lies ahead beyond the end of its own path, `d` metres on: arcs k, k + 1, ... of the plan
  function onwards(c, d, k, own) {
    for (let n = 0; d < 90 && n < 8; n++, k++) {
      const a = k < 0 ? c.path : n && !c.held.includes(c.plan[k]) && c.plan.length <= k ? null : c.plan[k]; if (!a) return; const mine = k < 0 ? c.s : -d; // metres along the arc
      vmax = Math.min(vmax, Math.sqrt(a.v * a.v + 3.6 * Math.max(0, -mine))); 
      for (let i = 0; i < a.hold.length; i++) { const o = a.hold[i], p = o.odo - a.at[i]; if (o !== c && p > mine && p >= 0) follow(c, p - o.length - mine - tight(a, o), o); }
      for (let q = 0; q < a.hits.length; q++) { const h = a.hits[q], b = h.a; if (!h.type || h.type === 3 || !b.hold.length || h.type === 1 && !c.go && k >= 0) continue;
        for (let i = 0; i < b.hold.length; i++) { const o = b.hold[i], p = o.odo - b.at[i]; if (o === c || h.type === 1 && p < 0 && o.speed < 0.1 && o.still > 3) continue; /* who stands before the place where two ways become one is not waited for */ if (h.type === 2) { if (p >= 0 && p > mine && p - o.length < h.out + (long(o) || long(c) ? 3 : 0)) follow(c, p - o.length - mine - tight(b, o), o); } else { const gap = a.len - mine - (b.len - p) - o.length; if (gap > -o.length * 0.5 && (gap > 0 || b.len - p < a.len - mine)) follow(c, gap, o); } } }
      const l = a.lane2, rest = k < 0 ? a.len - c.s : d + a.len; if (!l || !l.on) return; vmax = Math.min(vmax, Math.sqrt(l.v * l.v * c.fast * c.fast + 3 * Math.max(0, rest)));
      if (c.wide > 2.3 && l.beside < 3.1) flank(c, l, -rest); if (l.ghost && l.ghost !== c) follow(c, rest + l.ghost.s + l.ghost.gs - l.ghost.length, l.ghost);
      if (l.n) { const o = all[l.q[l.n - 1]]; if (o !== c) follow(c, rest + o.s - o.length, o); return; }
      d = rest + l.len; if (own && !c.go) return;
    }
  }

  // ---------------------------------------------------------------- one step
  sim.step = (dt, t) => {
    clock = t; turnsN++; jam -= jam * dt / 10; survey(t); for (let i = urgent.length; i--;) if (t - urgent[i].urge > 0.2) { urgent[i] = urgent[urgent.length - 1]; urgent.length--; } const E = sim.eye, third = dt < 0.0175;
    for (let i = 0; i < list.length; i++) { const l = list[i]; if (!l.on) continue; if (third && (l.shift + turnsN) % 3 && (l.x - E.x) ** 2 + (l.z - E.z) ** 2 > NEAR * NEAR) { l.owed += dt; for (let k = 0; k < l.n; k++) glide(all[l.q[k]], dt); continue; }
      const h = dt + l.owed; l.owed = 0; for (let k = 0; k < l.n; k++) { const c = all[l.q[k]], n = l.n; drive(c, h, t, k ? all[l.q[k - 1]] : null, l); if (l.n < n) k--; } if (l.flow) feed(l, h, t); }
    for (let i = 0; i < turning.length; i++) { const c = turning[i]; if (c.moved === turnsN) continue; /* came from its lane in this very step */ if (third && (c.id + turnsN) % 3 && (c.x - E.x) ** 2 + (c.z - E.z) ** 2 > NEAR * NEAR) { c.owed += dt; glide(c, dt); continue; } const n = turning.length; drive(c, dt + c.owed, t, null, null); c.owed = 0; if (turning.length < n) i--; }
  };
  const glide = (c, dt) => { const d = c.speed * dt; c.x += c.dx * d; c.z += c.dz * d; c.y += c.slope * d; };

  function drive(c, dt, t, prev, l) {
    const v = c.speed, end = c.path.len - c.s; let stopAt = FAR; wall = FAR; brake = 0; front = null; frontGap = FAR; vmax = c.path.v * (l ? c.fast * sim.grip : 1);
    if (c.bike) vmax = Math.min(vmax, 4 + 2 * c.keen);
    if (l) {
      if (prev) { follow(c, prev.s - prev.length - c.s, prev); if (end < 60 && c.plan[0]) vmax = Math.min(vmax, Math.sqrt(c.plan[0].v ** 2 + 3.6 * Math.max(0, end))); } else if (c.plan[0]) onwards(c, end, 0, true);
      for (let o = l.ghost; o; o = o.under) { const gap = o.s + o.gs - o.length - c.s; if (o !== c && o.s + o.gs > c.s && gap > -o.length) { follow(c, gap, o); break; } }
      if (c.wide > 2.3 && l.beside < 3.1) flank(c, l, c.s);
      if (c.letsTill > t && !c.go && c.lets.path && (c.lets.path === l.left || c.lets.path === l.right)) { const o = c.lets, gap = o.s + l.len - o.path.len - o.length - c.s; if (gap > c.space - 0.5) brake = Math.max(brake, Math.min(1.8, press(c, Math.max(gap, 0.5), o.speed, c.space))); }
      if (c.from && c.lead && c.lead.path === c.from) { const o = c.lead, gap = o.s - o.length - (c.s + c.gs); if (gap > 0) follow(c, gap, o); }
      if (l.zones.length && busy(l, c.s + v * v / (2 * B_STOP), c.s + v * v / 4.4 + 10, c)) { const d = zoneAt - c.s - 1; if (d > 0) { wall = Math.min(wall, d); brake = Math.max(brake, press(c, d, 0, 0.5, 0.3)); } }
      if (c.hired && !c.plan.length) { wall = Math.min(wall, end - 0.05); brake = Math.max(brake, press(c, Math.max(end, 0.05), 0, c.shy, 0.3)); plan(c); }
      const a = c.plan[0], to = c.route && !c.go && c.tired !== l && !c.halt?.here ? c.halt?.edge2 === l.e2 ? (hops = 1, l.right) : needs(c, l) : null, last = Math.max(l.len - c.length * 0.8 - (to ? hops : 1) * 14, Math.min(c.length + 6, l.len - c.length * 0.8 - 14)), off = to && c.s < l.len - c.length * 0.8 - 13.5 && !(c.from && c.cs + c.cd + c.length * 0.8 > l.len - c.length * 0.8 - 14) && last > c.length + 5 && to; if (off) { const d = Math.max(last - c.s, c.from ? c.cs + c.cd + c.length * 0.8 + 0.2 - c.s : 0, 0.05); vmax = Math.min(vmax, hops > 1 ? 5 : 7); wall = Math.min(wall, d); brake = Math.max(brake, press(c, d, 0, 0.3, 0.3)); if (c.still > 70) c.tired = l; if (c.want !== off) { c.want = off; c.asked = l.len < 80 ? t - 0.5 : t; } } // slowly, and it waits for a gap where there is still room to change
      else if (a) { const wish = c.hired && c.want && !c.go && end > v * v / 4.4 + 9 && end > 24; if (wish) vmax = Math.min(vmax, 7.5); /* first over, then the light: who has its green stays in its lane */ if ((!prev || c.go) && !wish) {
        if (c.go && colour(a, t) !== 'green' && a.on >= 0 && end > v * v / (2 * B_STOP) + 0.15 && !(a.turn < 0 && colour(a, t) === 'yellow' && end < 3)) letGo(c); // it can still stop
        if (c.go && v < 0.3 && (c.wait += dt) > 4) { c.wait = 0; letGo(c); } else if (v > 1) c.wait = 0;
        if (!c.go && end < v * v / 4.4 + 8 + v) { if (!ask(c, end, t)) { const d = Math.max(end - l.back, 0.05); wall = Math.min(wall, d - 0.05); brake = Math.max(brake, press(c, d, 0, c.shy, 0.3)); stopAt = d; } }
      } else if (end < v * v / 4.4 + 8) { wall = Math.min(wall, end - 0.05); brake = Math.max(brake, press(c, end, 0, c.shy, 0.3)); } }
    } else onwards(c, 0, -1, false);
    // People on the crossing a turning car comes to; and for a car that turned off it, the kerb where it is to stop
    { const p = l ? c.s < c.length + 1 ? c.back[0] : null : c.path.len - c.s < 14 ? c.path : null; if (p?.on >= 0 && !p.lane && v > 0.3 && colour(p, t) !== 'green') late.set(p.node * 262144 + (p.e2 >> 1), t + 1.5); } // it was held up on the junction and leaves it late: nobody walks into its side
    if (!l && sim.crossing && c.path.len - 5.2 - c.s > v * v / 12 && c.path.len > 8 && sim.crossing(c.path.node, c.path.e2 >> 1, c.path.x2, c.path.z2, Math.min(4, 0.5 + (c.path.len - c.s + c.length) / Math.max(v, 2.5))) > 0) { if (c.still > 1.5) hold(c.path.node * 262144 + (c.path.e2 >> 1), t); const d = c.path.len - 5.1 - c.s; wall = Math.min(wall, d); brake = Math.max(brake, press(c, d, 0, 0.3, 0.3)); }
    if (c.halt && l && l.e2 === c.halt.edge2) { if (c.from && !l.right && c.type === 'cab' && !c.halt.here) c.halt.s = Math.max(c.halt.s, Math.min(l.len - 0.5, c.cs + c.cd + c.length * 0.8 + 1)); /* over to the kerb only now: it stops where it gets there */ const d = c.halt.s - c.s; if (d > -3 && (!l.right || c.halt.here)) { wall = Math.min(wall, Math.max(d, 0)); brake = Math.max(brake, press(c, Math.max(d, 0.05), 0, 0.2, 0.3)); if (v < 0.05 && d < 0.6 && !c.arrived) { c.arrived = true; c.onArrive?.(c); } } } else if (!c.halt) c.arrived = false;
    c.gap = FAR; if (hero.on && hero.car !== c.id && Math.abs(hero.x - c.x) + Math.abs(hero.z - c.z) < 70 && Math.abs(hero.y - c.y) < 1.3) { const x = hero.x - c.x, z = hero.z - c.z, d = x * c.dx + z * c.dz - c.length / 2; if (d > -1 && Math.abs(x * c.dz - z * c.dx) < c.wide / 2 + (hero.y - c.y > 0.08 || c.halt && c.halt.edge2 === c.path.e2 ? 0.15 : 0.7)) { c.gap = Math.max(d - 0.4, 0.05); brake = Math.max(brake, press(c, c.gap, 0, 2, 0.6)); } } // brakes for the hero as hard as it takes
    if (c.cut && behind(c.cut, c)) c.cut = null; /* it comes by the same lane, behind it: nothing to wait for */ if (c.cut) { const o = c.cut, k = c.cutB.hold.indexOf(c), m = c.cutA.hold.indexOf(o), d = k < 0 || m < 0 ? -9 : c.cutB.at[k] - c.odo - 1; if (d >= -1 && v < 0.1 && !o.cut && waitsFor(o, c) && (o.front === c || past(c, c.cutB, o, d + 1, t))) swap(c, o); else if (d < -1) c.cut = null; else { wall = Math.min(wall, Math.max(d, 0)); brake = Math.max(brake, press(c, Math.max(d, 0.05), 0, 0.5, 0.3)); } } // somebody crosses before it
    const rode = c.carry; c.carry = hero.car === c.id ? rode + dt : 0; const scared = c.carry > 0 && c.carry < SCARE && l && !c.go; if (scared) vmax = Math.min(vmax, 8); if (rode <= 0.4 && c.carry > 0.4) honk(c, t); // somebody on the roof
    const f = v / Math.max(vmax, 0.5); let a = Math.max(-B_MAX, c.acc * sim.grip * (Math.max(1 - f * f * f * f, -1.4) - brake)); if (scared && v > 8.1) a = Math.min(a, -3);
    if (v < 0.05 && a > 0) { if (a < 0.15 * c.acc * sim.grip || (c.nod += dt) < c.wake) a = -v / Math.max(dt, 1e-3); } else c.nod = 0;
    let nv = Math.max(0, v + a * dt), step = nv * dt; if (step > wall) { step = Math.max(0, wall); if (dt > 0) nv = Math.min(nv, step / dt); }
    if (c.gap < 25) { if (a < -6.5) honk(c, t); if (nv < 0.2 && (c.still > 1.5)) honk(c, t); }
    c.still = nv < 0.1 ? c.still + dt : 0; c.braking = a < -0.7 || nv < 0.15;
    if (dt > 0) { c.accel += ((nv - v) / dt - c.accel) * Math.min(1, dt * 12); const top = nv < 4.5 ? 4.5 : nv < 8.5 ? 8.5 : 14.5, big = long(c) ? 0.62 : 1; c.rpm += ((750 + Math.min(nv / top, 1) * 2100 + Math.max(0, c.accel) * 220) * big - c.rpm) * Math.min(1, dt * 7); }
    c.s += step; c.odo += step; c.roll += step; c.speed = nv; c.ahead = front ? Math.max(0, frontGap - step) : FAR; c.front = front;
    if (l) { const stop = c.go ? l.len : l.len - l.back - 1.1 * c.shy; c.stay = nv < 0.1 ? c.s : Math.max(c.s, Math.min(stop, prev ? prev.stay - prev.length - c.space - SLACK : FAR)); }
    // Nobody waits for ever: at its line it takes another way after a while, and claims the junction from those who only pass
    if (l && !prev && stopAt < 5 && nv < 0.1) { c.stall += dt; if (c.stall > 70) jam += dt; const p = c.plan[0]; if (p?.on >= 0 && c.stall > (c.hired ? 6 : 45) && t - c.folk < 70 && colour(p, t) !== 'green' && colour(p, t + 1) === 'green') wave(p, t); if (p && !c.full && t - c.folk > 1 && (p.on < 0 ? c.stall > 14 && (c.stall - 14) % 37 < 25 : c.stall > (c.bike ? 70 : 25) && colour(p, t + 4) === 'green' && colour(p, t - 14) !== 'green') /* in between the others get on, who may be what it waits for */) { for (let k = 0; k < 6 && c.plan[k]?.lane2?.len < c.length + 1.5; k++) further(c, k + 1); /* all of its way, over short lanes too */ if (!urgent.includes(c)) urgent.push(c); c.urge = t; } if (!c.route && (c.stall > (c.full ? 5 : 45) && (c.stall % (c.full ? 5 : 15)) < dt || p?.turn && t - c.folk < 1 && c.stall > 4 && c.stall < 20 /* then it stays with one way, for which the people wait (wave) */ && (c.stall % 2) < dt || p?.turn < 0 && l.n > 1 && t - c.folk > 1 && c.stall > 4 && (c.stall % 2) < dt && colour(p, t) === 'green')) plan(c); /* people for ever where it wants to turn: straight on, then */ } else if (nv > 1) c.stall = 0;
    if (c.still > 120 && !c.halt && !c.hired && !sim.inView(c.x, c.z) && (c.x - sim.eye.x) ** 2 + (c.z - sim.eye.z) ** 2 > 6400) { drop(c); return; } // stuck: gone while nobody looks
    for (let k = 0; k < c.held.length; k++) { const b = c.held[k], i = b.hold.indexOf(c); if (c.odo - b.at[i] - c.length > b.len) { release(b, c); c.held.splice(k--, 1); } }
    while (c.s >= c.path.len) { // on to the next path
      const p = c.path, next = p.lane ? c.plan[0] : p.lane2; if (c.hired && next?.lane) wake(next, t); if (!next || next.lane && !next.on || p.lane && !c.go) { if (p.lane && next || c.hired) { c.s = p.len - 1e-4; if (c.hired) c.speed = 0; break; } drop(c); return; }
      c.back[2] = c.back[1]; c.back[1] = c.back[0]; c.back[0] = p; c.s -= p.len; c.seg = 0;
      if (p.lane) { unqueue(p, c); if (p.n && t - c.urge < 6 && next.turn < 0 && next.on >= 0) { const o = all[p.q[0]]; if (o.plan[0]?.turn < 0) o.stall = Math.max(o.stall, 26); } if (p.went) p.took += (Math.min(t - p.went, 90) - p.took) * 0.3; p.went = p.n ? t : 0; if (c.from) { unghost(c); c.lead = null; c.lat0 = 0; } c.plan.shift(); turning.push(c); c.moved = turnsN; c.path = next; c.want = null; const i = next.hold.indexOf(c); if (i >= 0) next.at[i] = c.odo - c.s; }
      else { turning.splice(turning.indexOf(c), 1); let at = next.n; while (at > 0 && all[next.q[at - 1]].s < c.s) at--; next.q.copyWithin(at + 1, at, next.n++); next.q[at] = c.id; c.path = next; c.stay = c.s; if (c.due === next) { next.due -= c.length + c.space; c.due = null; c.go = false; } if (c.route) c.route.k = Math.max(c.route.k, c.route.edges.indexOf(next.e2, c.route.k)); if (!c.plan.length) { if (c.go) letGo(c); plan(c); } if (c.halt && !c.halt.here && c.type === 'cab' && p.lane1?.e2 === c.halt.edge2 && next.len > 45 && next.e2 !== c.halt.edge2 && c.route?.edges.at(-1) === c.halt.edge2) { c.halt = { ...c.halt, edge2: next.e2, s: 16 }; c.route.edges.push(next.e2); c.route.k = c.route.edges.length - 1; c.astray = false; } /* it did not get over to the kerb: a block further, not once round */ if (c.astray && c.halt && c.plan[0]) { further(c, 2); c.via = [next.e2, ...c.plan.slice(0, -1).map(a => a.e2)]; sim.onLost(c, next.e2, c.plan.at(-1).e2); } /* from the second street after the next one: some blocks to get into the lane for a turn */ }
    }
    if (c.from && c.s - c.length * 0.8 > c.cs + c.cd) { unghost(c); c.lead = null; c.lat0 = 0; c.idle = t + 6 - 4 * c.mood; }
    if (c.path.lane) blink(c, t, prev); pose(c, dt);
  }
  // Indicators, and the wish to be in another lane
  function blink(c, t, prev) {
    const l = c.path, a = c.plan[0], turn = a && l.len - c.s < 40 ? a.turn : 0; if (c.bike) return; if (c.halt?.here && l.e2 === c.halt.edge2) { c.want = null; c.signal = c.arrived ? 2 : 1; return; }
    if (c.from) { c.signal = c.lat0 < 0 ? 1 : -1; return; } if (c.halt && l.e2 === c.halt.edge2 && c.halt.s - c.s < 45) c.signal = c.arrived ? 2 : 1; else if (c.carry > 0 && c.carry < SCARE) c.signal = 2; else c.signal = turn || (c.want ? c.want === l.right ? 1 : -1 : 0);
    if (c.want) { if (t - c.asked > 9 || c.want !== l.left && c.want !== l.right) { c.want = null; c.idle = t + 2; } else if (t - c.asked > (c.route ? 0.6 : 1.2) && change(c, c.want)) c.want = null; return; }
    if (t < c.idle || c.go) return; c.idle = t + 0.8 + rand() * 0.6; let m = null; if (c.halt && l.e2 === c.halt.edge2) m = l.right; else if (c.route) { const e = c.route.edges[c.route.k + 1]; if (e !== undefined && c.route.edges[c.route.k] === l.e2) { if (!leads(l, e)) m = needs(c, l); else if (c.type === 'bus' && l.right && leads(l.right, e)) m = l.right; /* stops lie at the kerb */ else { m = early(c, l); if (!m) return; } } }
    if (!m && !c.route && c.speed > 4 && c.type !== 'bus' && prev) m = better(c, l, prev); if (m) { c.want = m; c.asked = t; }
  }
  const pull = (c, gap, vl) => { const f = c.speed / Math.max(1, c.path.v * c.fast * sim.grip); return c.acc * (1 - f * f * f * f - Math.min(6, gap < FAR ? press(c, gap, vl, c.space) : 0)); };
  function better(c, l, prev) { // MOBIL
    const now = pull(c, prev.s - prev.length - c.s, prev.speed); let best = null, most = 0.35 - 0.2 * c.mood; for (let side = 0; side < 2; side++) { const m = side ? l.right : l.left; if (!m?.on) continue; const s = c.s + m.len - l.len; let i = 0; while (i < m.n && all[m.q[i]].s >= s) i++; const a = i ? all[m.q[i - 1]] : null, b = i < m.n ? all[m.q[i]] : null; let gain = pull(c, a ? a.s - a.length - s : FAR, a ? a.speed : 0) - now;
      if (b) gain += 0.3 * Math.min(0, pull(b, s - c.length - b.s, c.speed) - pull(b, a ? a.s - a.length - b.s : FAR, a ? a.speed : 0)); if (gain > most) { most = gain; best = m; } } return best;
  }
  function change(c, m) {
    const l = c.path, v = c.speed, must = !!c.route || !!c.halt, D = must ? clamp(v * 1.8, 10, 24) : clamp(v * 2.4, 18, 40); if (!m.on || c.go || c.held.length || c.from || l.ghost && !must || m.ghost && !(must && Math.abs(m.ghost.s + m.ghost.gs - c.s) > D + 14) || m.n > m.q.length - 5 || m.due > 0.1 && !(must && c.s - c.length - 5 > m.due) || c.s < c.length + (must ? 5 : 9) || /* else it stands across the way in for a whole red */ v < (must ? 0 : 4) || l.len - c.s < D + c.length * 0.8 + (must ? 3 : 6)) return false;
    pointAt(l.P, c.s, pt, c.seg); const s = project(m.P, pt.x, pt.z, pt); if (s < c.length || s > m.len - D - 5) return false; const lat = pt.lat; let i = 0; while (i < m.n && all[m.q[i]].s >= s) i++; const a = i ? all[m.q[i - 1]] : null, b = i < m.n ? all[m.q[i]] : null;
    if (must && b) { b.lets = c; b.letsTill = clock + 1.5; } // it signals: the one behind leaves room
    if (a && a.s - a.length - s < 3 + v * 0.8 + Math.max(0, v - a.speed) * 2 || b && s - c.length - b.s < (b.lets === c && must ? b.space - 0.4 : 3) + b.speed * 0.8 + Math.max(0, b.speed - v) * 2.5 || b?.go) return false; if (a && a.stay - a.length < s + D) return false;
    for (let k = 0; k < l.n; k++) if (l.q[k] === c.id) c.lead = k ? all[l.q[k - 1]] : null; unqueue(l, c); m.q.copyWithin(i + 1, i, m.n++); m.q[i] = c.id; { let p = null, q = l.ghost; while (q && q.s + q.gs < c.s) { p = q; q = q.under; } c.under = q; if (p) p.under = c; else l.ghost = c; } c.from = l; c.gs = c.s - s; c.path = m; c.s = c.stay = s; c.seg = 0; c.cs = s - c.length * 0.2; c.cd = D; c.lat0 = lat; c.back[0] = null; plan(c); return true;
  }

  // ---------------------------------------------------------------- places
  const pt = { x: 0, z: 0, y: 0, dx: 0, dz: 1, grade: 0, seg: 0, lat: 0 }, qt = { ...pt };
  function pointAt(P, s, o, k = 0) { const last = P.length / 4 - 2; k = clamp(k, 0, last); while (k < last && s > P[k * 4 + 7]) k++; while (k > 0 && s < P[k * 4 + 3]) k--; const i = k * 4, l = P[i + 7] - P[i + 3], f = (s - P[i + 3]) / l, x = P[i + 4] - P[i], z = P[i + 5] - P[i + 1], y = P[i + 6] - P[i + 2]; o.x = P[i] + x * f; o.z = P[i + 1] + z * f; o.y = P[i + 2] + y * f; o.dx = x / l; o.dz = z / l; o.grade = y / l; o.seg = k; return o; }
  function project(P, x, z, o) { let best = 1e9, s = 0; for (let i = 0; i + 4 < P.length; i += 4) { const dx = P[i + 4] - P[i], dz = P[i + 5] - P[i + 1], l = Math.hypot(dx, dz), u = clamp(((x - P[i]) * dx + (z - P[i + 1]) * dz) / l, 0, l), c = ((z - P[i + 1]) * dx - (x - P[i]) * dz) / l, d = (x - P[i] - dx * u / l) ** 2 + (z - P[i + 1] - dz * u / l) ** 2; if (d < best) { best = d; s = P[i + 3] + u; o.lat = c; } } return s; }
  const axle = c => Math.min(c.length * (long(c) ? 0.7 : 0.6), 8.6); // metres from the front to the rear axle; an articulated bus bends, and its tail follows like that of a single one
  const onPath = (c, s, o) => { let p = c.path, k = 0; while (s < 0 && k < 3 && c.back[k]) { p = c.back[k++]; s += p.len; } return pointAt(p.P, s, o, k ? 1e6 : c.seg); };
  // The front axle follows the path, the rear axle is pulled along behind it (a tractrix), as in traffic.js. vx, vz, yawRate: for whoever stands on it
  function pose(c, dt) {
    const base = axle(c), mid = c.length * 0.3, nose = c.s - c.length * 0.2; onPath(c, nose, pt); if (nose >= 0) c.seg = pt.seg; let lat = c.lat0 ? c.lat0 * (1 - ease((nose - c.cs) / c.cd)) : 0;
    const l = c.path.lane, u = c.halt && l && c.path.e2 === c.halt.edge2 && !c.path.right ? c.halt.s - c.s : FAR, near = c.halt ? Math.max(14, (c.halt.side ?? 1.3) * 8) : 14, to = u < near ? (c.halt.side ?? 1.3) * ease(1 - u / near) : 0; c.pull += clamp(to - c.pull, -c.speed * dt * 0.2, c.speed * dt * 0.2); lat += c.pull + c.swing; // over to the kerb and back; a long one takes a left bend wide, for its rear cuts the corner
    if (!c.bike) { c.amp += ((l && !c.from && !c.halt && !long(c) && !(c.path.w < 3) && c.path.len - c.s > 25 ? 0.14 : 0) - c.amp) * Math.min(1, c.speed * dt / 10); lat += c.amp * Math.sin(c.roll / (9 + 5 * c.mood)); } // nobody holds a lane to the centimetre
    const x = pt.x - pt.dz * lat, z = pt.z + pt.dx * lat, ex = x - c.rx, ez = z - c.rz, d = Math.hypot(ex, ez), dx = d > 0.01 ? ex / d : pt.dx, dz = d > 0.01 ? ez / d : pt.dz; c.rx = x - dx * base; c.rz = z - dz * base; const y = pt.y; onPath(c, nose - base, qt); if (long(c)) c.swing = clamp(((c.rx - qt.x) * qt.dz - (c.rz - qt.z) * qt.dx) * 0.6, 0, (l ? c.path : c.path.lane2)?.right ? 0.4 : 1.2);
    c.dx = dx; c.dz = dz; c.x = x - dx * mid; c.z = z - dz * mid; c.y = (y + qt.y) / 2; c.slope = (y - qt.y) / base;
    if (dt > 0) { if (c.ox !== OFF) { const h = 1 / dt; c.vx = (c.x - c.ox) * h; c.vz = (c.z - c.oz) * h; c.yawRate = (dx * c.odz - dz * c.odx) * h; } else { c.vx = dx * c.speed; c.vz = dz * c.speed; } c.ox = c.x; c.oz = c.z; c.odx = dx; c.odz = dz; }
  }

  // ---------------------------------------------------------------- for buses and cabs
  sim.start = graph => { g = graph; }; sim.drop = drop; sim.ownBuses = false; // true: somebody else runs the buses (js/bus.js), none come by themselves
  // n points of the car's way (x, y, z, 0 each) into out from `at` on, evenly from its bumper to d metres before its nose, d < 0: behind its tail. Returns how far the way is known, at most |d|
  sim.ways = (c, d, n, out, at) => {
    const e = c.length / 2, sign = d < 0 ? -1 : 1, s0 = d < 0 ? c.s - c.length : c.s; let have = d < 0 ? s0 : c.path.len - s0; for (const p of d < 0 ? c.back : c.plan) { if (!p) break; have += p.len; }
    const far = Math.max(0, Math.min(have, Math.abs(d))); let ox = 0, oz = 0;
    for (let i = 0; i < n; i++) {
      const s = s0 + sign * far * i / (n - 1); if (s <= c.path.len) onPath(c, s, qt); else { let p = c.path, k = 0, r = s; while (r > p.len && c.plan[k]) { r -= p.len; p = c.plan[k++]; } pointAt(p.P, r, qt); }
      if (!i) { ox = c.x + c.dx * e * sign - qt.x; oz = c.z + c.dz * e * sign - qt.z; } // it may stand beside its lane
      const o = at + i * 4; out[o] = qt.x + ox; out[o + 1] = qt.y; out[o + 2] = qt.z + oz;
    }
    return far;
  };
  sim.pointAt = (path, s, o) => pointAt(path.P, s, o); sim.live = live; sim.tiles = tiles; sim.flows = flows; sim.list = list; sim.all = all;
  sim.laneOn = e2 => { for (let i = 6; i >= 0; i--) { const l = lanes.get((e2 >> 1) * 8 + i); if (l?.e2 === e2 && !l.right) return l; } return null; }; // the lane at the kerb
  const brisk = c => { if (c.type === 'cab') Object.assign(c, { mood: 1, acc: 2.6, fast: 1.15, shy: 0.4, wake: 0.3, space: 1.5, head: HEAD * 0.8 }); }; // whoever drives a guest is in a hurry
  sim.hire = (type, e2, s, route = null, own = null, body = null) => { const fits = k => !body || all[k].body === body; // body: only a car of that body ('artic')
    let l = sim.laneOn(e2); if (l && route && !own && type === 'cab') { let most = reach(l, route, 0, 4); for (let m = l.left; m; m = m.left) { const n = m.on && !m.bike ? reach(m, route, 0, 4) : 0; if (n > most) { most = n; l = m; } } } /* out of sight: at once in the lane for its turns */ if (!l?.on || !free(l, s, own?.length ?? DIMS[type][0], 4)) return null;
    if (!idle[type].some(fits)) { let far = null, most = 0; for (const c of live) { const d = Math.hypot(c.x - sim.eye.x, c.z - sim.eye.z); if (c.kind === type && fits(c.id) && !c.hired && d > most && !sim.inView(c.x, c.z)) { most = d; far = c; } } if (far) drop(far); } if (!idle[type].some(fits)) return null;
    const c = take(type, body); c.hired = true; brisk(c); if (own) { Object.assign(c, own); c.drawn = false; } if (route) c.route = { edges: Array.from(route), k: 0 }; return enter(l, c, s, 0) ? c : null; };
  sim.nearestFree = (x, z) => { let best = null, most = 1e9; for (const c of live) { if (c.type !== 'cab' || c.hired || c.sprung && c.sprung.sign !== 2) continue; const d = Math.hypot(c.x - x, c.z - z); if (d < most) { most = d; best = c; } } return best; };
  sim.mend = (c, on, way) => { const E = c.route?.edges, i = E ? E.indexOf(c.halt?.edge2, c.route.k) : -1; if (!c.astray || !c.path || i < 0) return; if (way?.length) sim.send(c, [...c.via, ...way, ...E.slice(i + 1)]); else c.lost = true; }; // it had to leave its way: a new one to its halt, then on as before
  sim.slow = () => { const m = new Map(); for (const l of list) if (l.on && l.n && !l.bike) { let w = all[l.q[0]].still / 2; for (let k = 0; k < l.n; k++) if (all[l.q[k]].speed < 0.5) w += Math.max(8, k && l.took); if (w > (m.get(l.e2) ?? 15)) m.set(l.e2, w); } return m; }; // edge2 -> seconds one waits there now, for the way of a cab
  sim.send = (c, route) => { brisk(c); c.hired = true; c.lost = c.astray = false; c.route = { edges: Array.from(route), k: 0 }; let n = 0; if (!c.path.lane || c.go) while (n < c.plan.length && c.held.includes(c.plan[n])) n++; c.plan.length = n; if (c.path.lane && !n) { if (c.go) letGo(c); plan(c); } }; // a car that is out already gets a way
  return sim;
}

// ---------------------------------------------------------------- in the page: tiles, cars of the formula, parked cars
const HOURS = [[0, 0.45], [3, 0.18], [5, 0.25], [7.5, 0.95], [8.7, 1.15], [10.5, 0.8], [15, 0.85], [17.5, 1.2], [19.5, 0.9], [24, 0.45]]; // as in traffic.js
const demandAt = h => { let i = 1; while (i < HOURS.length - 1 && HOURS[i][0] < h) i++; const [a, u] = HOURS[i - 1], [b, v] = HOURS[i]; return u + (v - u) * clamp((h - a) / (b - a), 0, 1); };
const COLOURS = ['#0b0c0e', '#111317', '#e4e4e0', '#d8d8d4', '#8d9196', '#9ea2a6', '#5a5e63', '#3c4045', '#2a2d31', '#1a2a47', '#24395c', '#7a1a1a', '#1f3329', '#8a7d68'], TAXI = '#e8a60c', GREEN = '#6f9f2e', BUS = '#cfd6dc';
const WALL = 700, LIGHTS = 3000, KERB = 1300, MANY = 131072, BOXES = 49152, BOXY = 600, WIDTH = 1024, ROWS = 224; // metres to which tiles have lanes and parked cars, to which the wide roads have lights at night; parked cars drawn by cars.js; room for cars and for points of lanes

// Only the changed texels go to the graphics card, a range for each row: three takes one for a single row
export const rows = (t, at, n) => { for (const end = at + n; at < end;) { const m = Math.min(end, (Math.floor(at / WIDTH) + 1) * WIDTH); t.addUpdateRange(at * 4, (m - at) * 4); at = m; } t.needsUpdate = true; };

// Where a car of the formula is: the lines of sAt() in lanes.js
const FLOW_GLSL = `
  float sAt(float u, float last, float stop, float L) {
    if (stop < 0.0) return u * L / last;
    float move = ${START.toFixed(2)} + (L - stop) / 6.5, go = last - move, run = max(min(go, 1.5 * stop / 9.0), 0.1);
    if (u < run) { float e = 1.0 - u / run; return stop * (1.0 - e * sqrt(e)); }
    if (u < go) return stop;
    float f = clamp((u - go) / move, 0.0, 1.0); return stop + (L - stop) * f * sqrt(f); }
  vec4 pointOf(float i) { return texelFetch(uPoints, ivec2(int(i) % ${WIDTH}, int(i) / ${WIDTH}), 0); }
  vec4 carAt(int i) { return texelFetch(uCars, ivec2(i % ${WIDTH}, i / ${WIDTH}), 0); }`; // needs uPoints and uCars

export function install(ctx) {
  const { THREE, scene, camera } = ctx, U = ctx.uniforms, P = camera.position, rand = ctx.rng('traffic'), cone = {}, F = new THREE.Vector3(), col = new THREE.Color(), linear = COLOURS.map(c => new THREE.Color(c)), green = new THREE.Color(GREEN), key = (i, j) => i * 65536 + j;
  const glsl = c => { col.set(c); return `vec3(${col.r.toFixed(4)}, ${col.g.toFixed(4)}, ${col.b.toFixed(4)})`; };
  let g = null, now = 0, busy = 0, wait = 0, late = false; const lots = new Map(), wide = new Map(); // tiles with lanes and parked cars; tiles in the arena

  // ---- the cars of the formula, and parked ones too far for cars.js: one mesh. Everything about a car lies in three texels, the lanes in a second texture.
  // An instance is one box of a car: 4 * car + 0 body, 1 cabin, 2 lamps, 3 all of a far car. Which ones: list(), four times a second and when the view turns
  const cars = new Float32Array(MANY * 12), points = new Float32Array(WIDTH * ROWS * 4), data = (a, w, h) => { const t = new THREE.DataTexture(a, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; }, tex = data(points, WIDTH, ROWS), carTex = data(cars, WIDTH, MANY * 3 / WIDTH);
  const geo = new THREE.InstancedBufferGeometry(), v = [], q = [], ids = new Float32Array(BOXES), rest = new Float32Array(BOXES); { // five faces of a box: x across, y up, z along; front, back, sides, top
    const A = [-1, 0, -1], B = [1, 0, -1], C = [1, 0, 1], D = [-1, 0, 1], E = [-1, 1, -1], H = [1, 1, -1], I = [1, 1, 1], J = [-1, 1, 1]; [[D, C, I, J], [B, A, E, H], [C, B, H, I], [A, D, J, E], [J, I, H, E]].forEach(([a, b, c, d], f) => { for (const p of [a, b, c, a, c, d]) { v.push(...p); q.push(f); } }); }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); geo.setAttribute('aFace', new THREE.Float32BufferAttribute(q, 1)); geo.instanceCount = 0;
  const idAttr = new THREE.InstancedBufferAttribute(ids, 1).setUsage(THREE.DynamicDrawUsage), own = { uPoints: { value: tex }, uCars: { value: carTex }, uClose: { value: new THREE.Vector3() }, uPixel: { value: 0.001 } }, mat = new THREE.MeshLambertMaterial({ flatShading: true }); geo.setAttribute('aId', idAttr);
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, own, { uTime: U.uTime, uNight: U.uNight });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float aFace, aId; uniform highp sampler2D uPoints, uCars; uniform float uTime, uNight, uPixel; uniform vec3 uClose; varying vec3 vPaint, vGlow; vec3 cAt, cX, cY, cZ, cSize; bool cOut, cParked; int cPart; ${FLOW_GLSL}
      void place() { // first texel: at, last, stop, period (0: parked, then x, y, z). Second: first point, pieces, rank, kind + seed. Third: parked: dx, dz, slope
        int id = int(aId + 0.5), car = id / 4; cPart = id % 4; vec4 aCar0 = carAt(car * 3), aCar1 = carAt(car * 3 + 1), aCar2 = carAt(car * 3 + 2); cParked = aCar0.w == 0.0;
        float kind = floor(aCar1.w), seed = fract(aCar1.w); cSize = kind < 2.0 || kind > 5.0 ? vec3(1.9, 1.48, 4.9) : kind < 3.0 ? vec3(1.98, 1.75, 5.0) : kind < 4.0 ? vec3(2.05, 2.4, 6.0) : kind < 5.0 ? vec3(2.4, 3.1, 7.6) : vec3(2.55, 3.1, 12.2); vec3 d; vGlow = vec3(0.0);
        if (cParked) { cAt = aCar0.xyz; d = vec3(aCar2.x, aCar2.z, aCar2.y); cOut = distance(cAt.xz, uClose.xy) > uClose.z; }
        else { float u = mod(uTime - aCar0.x, aCar0.w); vec4 a = pointOf(aCar1.x); float L = a.w, s = sAt(u, aCar0.y, aCar0.z, L), f = min(max(s - cSize.z * 0.5, 0.0) / L * aCar1.y, aCar1.y - 0.001), i = floor(f); if (i > 0.0) a = pointOf(aCar1.x + i); vec3 b = pointOf(aCar1.x + i + 1.0).xyz; cAt = mix(a.xyz, b, f - i).xzy; d = (b - a.xyz).xzy; cOut = u < aCar0.y; }
        cZ = normalize(d); cX = normalize(vec3(cZ.z, 0.0, -cZ.x)); cY = cross(cZ, cX); int n = int(seed * ${COLOURS.length}.0);
        vec3 list[${COLOURS.length}] = vec3[${COLOURS.length}](${COLOURS.map(glsl).join(', ')}); vPaint = kind < 1.0 ? ${glsl(TAXI)} : kind > 5.0 ? ${glsl(GREEN)} : kind > 4.0 ? ${glsl(BUS)} : list[n]; if (cPart == 1 && aFace < 3.5 && (kind <= 2.0 || kind >= 5.0)) vPaint = vec3(0.02, 0.024, 0.03); }`)
      .replace('#include <beginnormal_vertex>', 'place(); vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', `float up1 = position.y; vec3 box = cPart == 1 ? vec3(mix(0.46, 0.38, up1) * position.x, mix(0.58, 1.0, up1), position.z < 0.0 ? mix(-0.42, -0.3, up1) : mix(0.24, 0.08, up1)) : cPart == 3 ? vec3(mix(0.5, 0.42, up1) * position.x, mix(0.12, 0.92, up1), mix(0.5, 0.36, up1) * position.z) : vec3(mix(0.5, 0.48, up1) * position.x, mix(0.12, 0.58, up1), mix(0.5, 0.485, up1) * position.z);
        vec3 transformed = cAt + mat3(cX, cY, cZ) * (box * cSize);
        if (cPart == 2) { // lamps: a spot that faces the viewer and never gets smaller than a pixel, but fainter
          float to = mod(aFace, 2.0) < 0.5 ? 1.0 : -1.0, across = aFace < 1.5 ? position.x * to : -position.z * to; vec3 lamp = cAt + cY * 0.7 + cX * cSize.x * (aFace < 1.5 ? 0.36 : -0.36) + cZ * cSize.z * 0.51 * to, // faces 0 and 2 are the two front lamps, 1 and 3 the rear ones
            eye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz - lamp; float far = length(eye), size = max(0.1, far * uPixel), face = dot(eye / far, cZ * to); vec3 e = eye / far, side = normalize(vec3(e.z, 0.0, -e.x)), up = cross(e, side);
          transformed = lamp + e * 0.1 + (side * across * size + up * (position.y * 2.0 - 1.0) * size); vPaint = vec3(0.0); vGlow = (to > 0.0 ? vec3(1.0, 0.86, 0.66) * 5.0 : vec3(1.0, 0.05, 0.03) * 1.6) * uNight * smoothstep(0.0, 0.35, face) * min(1.0, 0.32 / size + 0.12); if (aFace > 3.5 || uNight < 0.05 || face < 0.0 || cParked) cOut = false; }
        if (!cOut) transformed = vec3(0.0, -1e4, 0.0);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n varying vec3 vPaint, vGlow;').replace('#include <color_fragment>', 'diffuseColor.rgb = vPaint;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow;');
  };
  const mesh = new THREE.Mesh(geo, mat), recs = [], seen = {}, look = { x: 1e9, y: 0, z: 0, fx: 0, fy: 0, fz: 1, t: -1e9 }, spot = {}; mesh.name = 'traffic flow'; mesh.frustumCulled = false; scene.add(mesh);
  let near = 0, count = 0, stale = true; mesh.onBeforeRender = (r, s, cam) => { geo.instanceCount = cam === camera ? count : near; }; // a mirror shows those close by
  function list(t) {
    if (!stale && t - look.t < 0.25 && t >= look.t && Math.hypot(P.x - look.x, P.y - look.y, P.z - look.z) < 6 && F.x * look.fx + F.y * look.fy + F.z * look.fz > 0.9986) return; // 3 degrees
    stale = false; look.x = P.x; look.y = P.y; look.z = P.z; look.fx = F.x; look.fy = F.y; look.fz = F.z; look.t = t; viewCone(camera, F, 22, 0.08, seen);
    const dark = U.uNight.value > 0.05, D = sim.demand, close = own.uClose.value; let n = 0, m = 0, q = 0; const put = (o, d, lamps) => { const id = o / 3; if (n + m > BOXES - 4) return; if (d < BOXY) { ids[n++] = id; ids[n++] = id + 1; if (lamps) ids[n++] = id + 2; } else { if (!lamps || d < 1200) rest[m++] = id + 3; if (lamps) rest[m++] = id + 2; } };
    for (let k = 0; k < recs.length; k++) { const r = recs[k]; for (let o = r.at * 12, end = (r.at + r.n) * 12; o < end; o += 12) {
      let x = cars[o], y = cars[o + 1], z = cars[o + 2]; const T = cars[o + 3]; if (T === 0) { if (Math.hypot(x - close.x, z - close.y) < close.z - 25) continue; }
      else { if (cars[o + 6] >= D) continue; const u = ((t - x) % T + T) % T, on = u < y; if (!on && u < T - 0.4) continue; const p = cars[o + 4], L = points[p * 4 + 3], i = (p + Math.min(Math.floor((on ? sAt(u, y, z, L, spot).s : 0) / L * cars[o + 5]), cars[o + 5] - 1)) * 4; x = points[i]; z = points[i + 1]; y = points[i + 2]; }
      if (T > 0 && (x - P.x) ** 2 + (y - P.y) ** 2 + (z - P.z) ** 2 < 2025) continue; // for the seconds after a jump across the city, until the lanes here wake: a street without cars, not boxes with square lamps beside the hero
      if (dark && T > 0 && q < streaks.far.length && inCone(seen, x, y, z)) { streaks.far[q++] = o / 12; streaks.far[q++] = 5; } if (inCone(seen, x, y, z)) put(o, Math.hypot(x - P.x, y - P.y, z - P.z), dark && T > 0); } }
    near = n; for (let k = 0; k < m; k++) ids[n + k] = rest[k]; count = n + m; streaks.distant = q / 2; idAttr.addUpdateRange(0, count); idAttr.needsUpdate = true; mesh.visible = count > 0;
  }
  // Room in the arena: the first gap that is large enough
  const gaps = (size) => { const free = [[0, size]]; return { take(n) { for (const f of free) if (f[1] >= n) { const at = f[0]; f[0] += n; f[1] -= n; return at; } return -1; }, give(at, n) { if (!n) return; let i = 0; while (i < free.length && free[i][0] < at) i++; free.splice(i, 0, [at, n]); for (i = Math.max(1, i); i <= i + 1 && i < free.length;) if (free[i - 1][0] + free[i - 1][1] === free[i][0]) { free[i - 1][1] += free[i][1]; free.splice(i, 1); } else if (++i > free.length) break; } }; };
  const cells = gaps(MANY), room = gaps(WIDTH * ROWS), sent = (at, n) => { rows(carTex, at * 3, n * 3); stale = true; };
  const lay = (n, m, fill) => { const at = cells.take(n), p = at < 0 ? -1 : m ? room.take(m) : 0; if (p < 0) { if (at >= 0) cells.give(at, n); console.warn('traffic: no room for a tile'); return null; } fill(at, p); sent(at, n); if (m) rows(tex, p, m); const r = { at, n, p, m }; recs.push(r); return r; };
  const wipe = r => { if (!r) return; recs.splice(recs.indexOf(r), 1); stale = true; cells.give(r.at, r.n); if (r.m) room.give(r.p, r.m); };
  const layFlow = D => lay(D.cars.length / 8, D.path.p0[D.path.p0.length - 1], (at, p) => { points.set(D.path.pts, p * 4); const C = D.cars; for (let k = 0; k < C.length / 8; k++) { const o = k * 8, i = (at + k) * 12, l = C[o]; cars[i] = C[o + 1]; cars[i + 1] = C[o + 2]; cars[i + 2] = C[o + 3]; cars[i + 3] = C[o + 4]; cars[i + 4] = p + D.path.p0[l]; cars[i + 5] = D.path.p0[l + 1] - D.path.p0[l] - 1; cars[i + 6] = C[o + 5]; cars[i + 7] = (sim.ownBuses && KINDS[C[o + 6]] === 'bus' ? KINDS.indexOf('van') : C[o + 6]) + C[o + 7] * 0.999; } });
  const layParked = A => lay(A.length / 8, 0, at => { for (let k = 0; k < A.length / 8; k++) { const o = k * 8, i = (at + k) * 12; cars[i] = A[o]; cars[i + 1] = A[o + 2]; cars[i + 2] = A[o + 1]; cars[i + 3] = 0; cars[i + 7] = A[o + 7] + 1 + A[o + 6] * 0.999; cars[i + 8] = A[o + 3]; cars[i + 9] = A[o + 4]; cars[i + 10] = A[o + 5]; } });
  const onSwitch = (l, on) => { const w = wide.get(l.tile); if (!w?.r || w.D !== l.flow || l.k1 === l.k0) return; const at = w.r.at + l.k0; for (let k = 0; k < l.k1 - l.k0; k++) cars[(at + k) * 12 + 6] = w.D.cars[(l.k0 + k) * 8 + 5] + (on ? 10 : 0); stale = true; }; // only list() reads the rank

  // ---- which tiles: lanes with parked cars close by, the formula to WIDE, by night the wide roads to LIGHTS. One question to the worker at a time, the nearest first
  const away = (i, j) => Math.hypot(Math.max(i * TILE - P.x, 0, P.x - (i + 1) * TILE), Math.max(j * TILE - P.z, 0, P.z - (j + 1) * TILE));
  function drop(k) { const w = wide.get(k); wide.delete(k); if (!w) return; if (!w.main) sim.dropFlow(w.i, w.j); wipe(w.r); }
  function tiles() {
    const night = U.uNight.value > 0.05, out = night ? LIGHTS : WIDE;
    for (const [k, l] of lots) if (away(l.i, l.j) > WALL * 1.2 && !sim.live.some(c => c.hired && c.type === 'cab' && key(Math.floor(c.x / TILE), Math.floor(c.z / TILE)) === k)) { // a cab somebody called keeps its ground
      lots.delete(k); sim.dropTile(l.i, l.j); wipe(l.r); closeBy.x = 1e9; } for (const [k, w] of wide) if (away(w.i, w.j) > (w.main ? out : WIDE) * 1.2 && !(night && w.main && away(w.i, w.j) < LIGHTS * 1.2)) drop(k);
    if (busy > 1) return; let best = 1e9, I = 0, J = 0, kind = null; const n = Math.ceil(out / TILE), ci = Math.floor(P.x / TILE), cj = Math.floor(P.z / TILE);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) { const d = away(i, j), k = key(i, j); if (d >= best || d > out) continue; const w = wide.get(k); if (d < WALL && !lots.has(k)) { best = d; I = i; J = j; kind = 'lanes'; } else if (!w || w.main && d < WIDE) { best = d; I = i; J = j; kind = 'flow'; } }
    if (!kind) return; const k = key(I, J), main = kind === 'flow' && best > WIDE; busy++; if (kind === 'lanes') lots.set(k, { i: I, j: J, r: null, parked: null, cars: [] }); else { drop(k); wide.set(k, { i: I, j: J, main, r: null, D: null }); }
    ctx.world.ask(kind, { i: I, j: J, main }).then(D => { busy--; if (!D) return;
      if (kind === 'lanes') { const l = lots.get(k); if (!l || l.parked) return; sim.addTile(D); l.parked = D.parked; l.r = D.parked.length ? layParked(D.parked) : null; closeBy.x = 1e9; } else { const w = wide.get(k); if (!w || w.D || w.main !== main) return; w.D = D; w.r = D.cars.length ? layFlow(D) : null; if (!main) sim.addFlow(D); } }, e => { setTimeout(() => busy--, 3000); (kind === 'lanes' ? lots : wide).delete(k); console.info(`traffic: tile ${I}, ${J} comes later (${e.message})`); });
  }

  // ---- the parked cars near the viewer, for cars.js and for whoever runs into them. The mesh above draws those outside uClose
  const closeBy = { x: 1e9, z: 0 }, found = [], TYPE = ['sedan', 'suv', 'van'];
  function kerb() {
    if (Math.hypot(P.x - closeBy.x, P.z - closeBy.z) < 20) return; closeBy.x = P.x; closeBy.z = P.z; found.length = 0;
    for (const l of lots.values()) { const A = l.parked; if (!A || away(l.i, l.j) > 400) continue; for (let k = 0; k < A.length / 8; k++) { const o = k * 8, d = Math.hypot(A[o] - P.x, A[o + 1] - P.z); if (d > 400) continue; let c = l.cars[k]; if (!c) { const type = TYPE[A[o + 7]], body = bodyFor(type, A[o + 6]), [length, w] = sizeOf(body); c = l.cars[k] = { id: -1, kind: type, type, body, size: 1, length, wide: w, roof: roofOver(body), x: A[o], z: A[o + 1], y: A[o + 2], dx: A[o + 3], dz: A[o + 4], slope: A[o + 5], speed: 0, accel: 0, vx: 0, vz: 0, yawRate: 0, roll: A[o + 6] * 9, braking: false, reverse: false, signal: 0, doors: null, d: 0 }; } c.d = d; found.push(c); } }
    let R = 400; if (found.length > KERB) { found.sort((a, b) => a.d - b.d); R = found[KERB].d; } parkedNear.length = 0; for (const c of found) if (c.d < R) parkedNear.push(c); own.uClose.value.set(P.x, P.z, R);
  }

  // ---- the hero as drivers see them: where they stand, or where they are about to land
  function watch() {
    const H = sim.hero, h = ctx.player, p = h && h.state !== 'off' ? h.pos : null, v = p && h.vel; H.on = false; H.car = -1; H.fell = H.vy ?? 0; H.vy = 0; H.y = 1e9; if (!p || sim.aboard) return; /* aboard: rides in a bus or cab */
    H.vy = v?.y ?? 0; const up = p.y - ctx.terrainY(p.x, p.z), s = H.vy < -3 && up > 0 && up < 12 ? up / -H.vy : 0; H.x = p.x + (v?.x ?? 0) * s; H.z = p.z + (v?.z ?? 0) * s; H.y = s > 0 ? p.y - up : p.y; H.on = s < 1.2 && H.vy < 3;
  }
  const signals = { on0: '', on1: '', walk0: false, walk1: false };
  ctx.signalAt = (node, t) => { if (!g || !lit(g, node)) return null; signals.on0 = signal(g, node, 0, t); signals.on1 = signal(g, node, 1, t); signals.walk0 = walks(g, node, 0, t); signals.walk1 = walks(g, node, 1, t); return signals; }; // on0: cars of the main road, walk0: people along it. Always the same object

  // The bodies stand in the scene from the start, unseen, so that their shaders are ready before the picture opens; who drives where waits for the graph
  const parkedNear = [], sim = makeDrive(null, { rand, pool: ctx.quality ? POOL : 220, inView: (x, z) => inCone(cone, x, P.y - 5, z) || inCone(cone, x, 5, z) }); sim.eye = P; sim.parkedNear = parkedNear; const bodies = fleet(ctx, sim, rand), streaks = trails(ctx, sim, { ...own, glsl: FLOW_GLSL, WIDTH, rows });
  function begin() {
    g = ctx.graph; sim.start(g); sim.onSwitch = onSwitch;
    sim.paint = (c, kind, seed) => { const a = c.sprung; if (kind > 3 && kind < 6 || !a) return; if (c.kind === 'cab') c.yellow ??= { r: a.r, g: a.g, b: a.b }; const q = kind === 6 ? green : c.yellow ?? linear[Math.floor(seed * 0.999 * COLOURS.length)]; c.sprung.r = q.r; c.sprung.g = q.g; c.sprung.b = q.b; };
    sim.onLost = (c, on, start) => ctx.world.ask('drive', { start, end: c.halt.edge2 }).then(r => sim.mend(c, on, r));
    sim.route = (e2, x, z) => ctx.world.ask('drive', { start: e2, x, z, slow: sim.slow() }); ctx.cars ??= []; ctx.cars.length = 0; for (const c of sim.cars) ctx.cars.push(c); ctx.traffic = sim;
  }
  ctx.onUpdate((dt, t) => {
    if (!g) { if (!ctx.graph) return; begin(); } if (!late) { late = true; ctx.onUpdate(d => { bodies.draw(d); streaks.draw(d); }); } // at the end of the list: after whatever moves the camera
    now = t; bodies.tick(); watch(); if (!sim.crossing && ctx.crowd?.crossing) sim.crossing = ctx.crowd.crossing;
    sim.grip = 1 - Math.max(0.15 * U.uWet.value, 0.3 * U.uSnow.value); sim.demand = demandAt(ctx.hour) * (0.35 + 0.65 * sim.grip) * (own.share ??= ctx.knobs?.cars ?? 1); /* share: kept for the visit, as a change would take far cars out of view */ own.uPixel.value = 0.8 * Math.tan(camera.fov * Math.PI / 360) / (innerHeight || 900) * 2;
    camera.getWorldDirection(F); viewCone(camera, F, 12, 0.1, cone); if ((wait -= dt) < 0) { wait = 0.1; tiles(); } kerb(); sim.step(dt, t); list(t);
  });
}
