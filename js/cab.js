// Cabs: G calls one to the kerb, the place card of the map (M) says where to, js/drive.js drives there in the traffic, js/ride.js holds the seat. The fare is shown and never charged.
// Whatever goes wrong ends in a cab that stands at a kerb with an open door: one that is late, lost or stuck is replaced (tools/check-cab.mjs).
import { GATES, SHAPES } from './cars.js';
import { approaches, cabin, pullUp, spareCar, standAt, takeOver } from './bus.js';
import { drives, nearestEdge } from './lanes.js';
import { hit as press } from './minimap.js';
const { min, max, hypot, round, cos, sin, atan2 } = Math, HALF = SHAPES.cab.wide, DOOR = (GATES.cab.at[0][0] + GATES.cab.at[0][1]) / 2;
export const LATE = 40, SOON = 48, STUCK = 150, FAR = 230, CLOSE = 70, WALK = 35; // seconds without coming closer until another cab is sent, after which one stands at the kerb, until the hero hears that nothing moves (never moved on unasked); metres from which one is called; within which it is never replaced; within which the hero may walk to one that is held up (or up to CLOSE, if it is held up for long)
/** Where a cab may stop: plain streets on the ground. No highway, bridge, tunnel or ramp */
export const kerbside = (g, e) => drives(g, e) && g.cls[e] === 1 && g.level[e] === 13 && g.len[e] > 24;
export const fare = (metres, time) => 4 + 0.0022 * metres + 0.012 * time; // dollars
/** The place in edge2 `e2` beside (x, z), as a point well clear of both corners */
export function beside(g, e2, x, z) { const e = e2 >> 1, L = g.len[e], o = {}; let best = null; for (let s = min(12, L / 2); s <= max(L - 12, L / 2); s += 2) { g.at(e, s, o); const d = hypot(o.x - x, o.z - z); if (!best || d < best.d) best = { x: o.x, z: o.z, s: e2 & 1 ? L - s : s, d }; } return best; }

/** Between which seconds a ride of `eta` ends: queues make single rides at 17:30 that uncertain (node tools/check-cab.mjs rides) */
export const between = eta => [eta * 0.6, eta * 1.65];
const span = eta => { const [a, b] = between(eta), lo = max(1, Math.floor(a / 60)), hi = Math.ceil(b / 60); return hi <= lo + 1 && lo === 1 ? 'a minute or two' : `${lo} to ${hi} min`; };
export function install(ctx) {
  if (!ctx.origin) return; const E = ctx.camera.position, o = {}; let sim = null, g = null, own = null, cab = null, beat = 0, said = null, prompt = 0, asks = '', busy = 0, asked = 0, goalNext = null;
  const hero = () => ctx.player?.body, clear = () => { ctx.prompt?.clear(prompt); prompt = 0; asks = ''; }, note = (head, sub = '') => { said = { head, sub, goal: null, cab: true, t: 5 }; }, ask = (text, fn) => { if (text === asks) return; clear(); asks = text; if (text) prompt = ctx.prompt(text, 'use', fn, 0); };
  const seat = { x: -SHAPES.cab.inside[1] + SHAPES.cab.inside[0], z: SHAPES.cab.inside[3], side: 1, end: 0, yaw: 0 }, fam = { name: 'cab', L: SHAPES.cab.half * 2, H: SHAPES.cab.half, half: HALF, top: 3, seats: [seat], grips: [] }; // the back seat at the kerb
  const room = [{ fam, mid: 0, boxes: [{ x: 0, z: 0, w: fam.L, d: 2 * HALF, y0: 0.9, y1: 1.12 }] }], UNDER = 1.12 - 0.06; // the hero's eyes are 2.29 over the zero of js/ride.js: 1.2 m over the road
  const inside = () => !!cab?.room && ctx.ride.inside && cab.room.has(ctx.ride.frame), doorAt = c => ({ x: c.x + c.dx * DOOR - c.dz * (HALF + 0.75), z: c.z + c.dz * DOOR + c.dx * (HALF + 0.75) }), dollars = () => `Fare $${fare(cab.metres, cab.time).toFixed(2)}, nothing to pay`;

  // ---- a cab to the kerb
  function letGo(k, seen = true) { if (!k) return; const c = k.c; if (k.room) { if (!k.room.close()) return; k.room = null; } if (sim.aboard === c) sim.aboard = null; c.doors = null; c.halt = null; if (c === own) c.x = c.z = 1e5; else if (c.path && k.hired !== false) { if (c.sprung) c.sprung.sign = 2; c.onArrive = null; if (seen || sim.inView(c.x, c.z)) { c.hired = false; c.route = null; c.lost = false; } else sim.drop(c); } if (cab === k) { cab = null; clear(); } }
  const begin = (c, spot, way) => { c.lost = false; if (c.sprung) c.sprung.sign = 1; return { c, spot, way, i: 0, state: 'come', t: 0, stood: 0, door: 0, metres: 0, time: 0, goal: null, room: null, halt: null }; };
  function find(spot) { // the nearest free one if it is quick, else one from out of sight, else from afar
    const free = sim.nearestFree(spot.x, spot.z), start = c => c.held?.at(-1)?.e2 ?? c.path.e2, near = free && free.path && hypot(free.x - spot.x, free.z - spot.z) < FAR && approaches(g, spot.e2, [start(free)], 40)[0]; if (near && hypot(free.x - spot.x, free.z - spot.z) > 25) { sim.send(free, near.way); return begin(free, spot, near.way); }
    const from = new Map(); for (const l of sim.lanes.values()) if (l.on && !l.bike && !l.right && l.len > 12 && l.e2 !== spot.e2 && hypot(l.x - spot.x, l.z - spot.z) < FAR) from.set(l.e2, l); const list = approaches(g, spot.e2, [...from.keys()].sort((a, b) => hypot(from.get(a).x - spot.x, from.get(a).z - spot.z) - hypot(from.get(b).x - spot.x, from.get(b).z - spot.z)).slice(0, 24), 60);
    for (const seen of [false, true]) for (const { way } of list) { const l = from.get(way[0]); sim.pointAt(l, l.len / 2, o); if (!seen && sim.inView(o.x, o.z) || seen && hypot(o.x - E.x, o.z - E.z) < 90) continue; const c = sim.hire('cab', way[0], max(6, l.len / 2), way); if (c) return begin(c, spot, way); }
    return null;
  }
  const parkedAt = (x, z, dx, dz, l, w) => sim.parkedNear.some(c => { const a = c.x - x, b = c.z - z; return Math.abs(a * dx + b * dz) < (l + c.length) / 2 && Math.abs(b * dx - a * dz) < (w + c.wide) / 2; }), taken = h => { standAt(sim, h, fam.L, o); return parkedAt(o.x, o.z, o.dx, o.dz, fam.L + 0.6, 2 * HALF); };
  const pull = (e2, x, z, past) => { const h = pullUp(sim, g, e2, x, z, HALF, past); if (h) while (h.side > 0 && taken(h)) h.side = max(0, h.side - 0.4); return h; }; // beside parked cars, not in them
  function unparked(e2, q) { // the nearest place along that street where no parked car stands; none within 40 m: as asked, beside one
    const e = e2 >> 1, L = g.len[e]; for (let k = 0; k < 21; k++) { const s = q.s + (k % 2 ? 2 : -2) * Math.ceil(k / 2); if (k && (s < 12 || s > L - 12)) continue; g.at(e, e2 & 1 ? L - s : s, o); const { x, z } = o; if ([1, 2.4].every(past => { const h = pullUp(sim, g, e2, x, z, HALF, past); return h && !taken(h); })) return { ...q, x, z, s, e2 }; }
    return { ...q, e2 };
  }
  function spotFor(x, z) { const e2 = nearestEdge(g, x, z, kerbside); return e2 < 0 ? null : unparked(e2, beside(g, e2, x, z)); }
  function hail(goal = null) {
    const h = hero(), R = ctx.ride; if (!sim || !h || !R || R.busy) return false; if (goal) goalNext = goal; if (cab && (cab.state !== 'left')) { if (inside() && goal) drive(goal); return true; } if (R.frame || R.station !== null || h.p.y - ctx.groundY(h.p.x, h.p.z) > 3) { note('No cab comes here', 'Go down to a street'); return false; }
    const spot = spotFor(h.p.x, h.p.z); if (!spot || spot.d > 60) { note('No street for a cab near here', 'Walk to the next street'); return false; } cab = find(spot) ?? { ...begin({ path: null }, spot, []), hired: false }; cab.tries = 1; cab.since = 0; return true;
  }
  function another() { const k = cab, spot = k.spot, tries = k.tries + 1, since = k.since; C.sent++; letGo(k, false); cab = tries <= 2 && since < LATE ? find(spot) : null; /* after the first long wait the hero does not wait for a second one */ if (cab) { cab.tries = tries; cab.since = since; } else place(spot, tries, since); }
  function place(spot, tries, since) { // no cab could make it: one stands at the kerb after a short dark
    const h = sim.laneOn(spot.e2); cab = { ...begin({ path: null }, spot, []), hired: false, tries, since }; if (!h || ctx.ride.busy) return; C.placed++; ctx.ride.fade(() => { Object.assign(own, { speed: 0, signal: 2 }); own.sprung.sign = 1; standAt(sim, pull(spot.e2, spot.x, spot.z), own.length, own); cab = { ...begin(own, spot, [spot.e2]), tries, since }; stand(cab); }, 0.35);
  }
  const away = (k, x, z) => { const h = hero(); return min(hypot(k.spot.x - x, k.spot.z - z), h ? hypot(h.p.x - x, h.p.z - z) : 1e9); };
  function here(k) { const c = k.c, l = c.path; C.held++; k.halt = c.halt = { edge2: l.e2, s: min(l.len - 0.4, c.s + c.speed * c.speed / 4.4 + 0.2), side: 0, here: true }; c.arrived = false; c.want = null; } // stops in the lane it is in, and the others wait
  async function again(k) { // it had to leave its way: another way to the same kerb
    const c = k.c; k.seek = true; k.halt = c.halt = null; C.lost++; const way = await sim.route(c.held?.at(-1)?.e2 ?? c.path.e2, k.spot.x, k.spot.z).catch(() => null); if (cab !== k || k.state !== 'come' || !c.path) return; if (!way?.length) return another();
    k.seek = false; k.way = Array.from(way); k.i = max(0, k.way.indexOf(c.path.e2)); sim.send(c, k.way.slice(k.i));
  }
  function stand(k) { k.state = 'stand'; k.stood = 0; k.c.doors ??= [{ open: 0 }]; }

  // ---- the ride
  function getIn() { const k = cab, R = ctx.ride, h = hero(); if (!k || k.state !== 'stand' || k.door < 0.6 || R.busy || R.frame) return; R.fade(() => { if (cab !== k || k.state !== 'stand') return; k.room ??= cabin(ctx, k.c, room, { fam, crew: { people: [] }, tell, get skip() { return k.goal && !k.there ? () => jump('skip') : undefined; }, skipText: 'held: on to the end of the ride' }, UNDER); k.room.pose(true, k.door); R.putIn(k.room.parts[0], seat.x); sit(true); h.v.x = h.v.y = h.v.z = 0; k.since = 0; clear(); const w = goalNext ?? ctx.bigmap?.waypoint; if (w) drive(w); }); } // in the dark for a moment, as out of a bus: nobody sees the hero and the lens change places
  function sit(first) { const R = ctx.ride, P = R.pose; if (!R.seat) { R.seat = { kind: 'seat', x: seat.x, z: seat.z - 0.3, side: 1, at: seat, car: R.frame, sat: 0 }; if (first && P) { ctx.player.cam.yaw = atan2(-cos(P.yaw), -sin(P.yaw)); ctx.player.cam.pitch = 0; } } R.seat.sat = 0; } // only the door leads out: walking keys do not stand one up in a cab
  function getOut() { const k = cab, R = ctx.ride; if (!inside() || k.state !== 'stand' || k.door < 0.6 || R.busy) return; R.fade(() => { if (cab !== k || !inside()) return; const d = doorAt(k.c), { dx, dz } = k.c; if (parkedAt(d.x, d.z, dx, dz, 0.7, 0.7)) { d.x -= dz * 2; d.z += dx * 2; } /* over the parked car, on to the pavement */ k.room.pos.phase = 1; R.seat = null; hero().place(d.x, ctx.groundY(d.x, d.z) + 0.05, d.z); const w = ctx.bigmap?.waypoint; if (k.there && w && hypot(w.x - k.goal.x, w.z - k.goal.z) < 1) ctx.bigmap.waypoint = null; k.state = 'left'; k.stood = 0; goalNext = null; clear(); C.rides++; }); }
  function onward(k) { k.stop = null; k.halt = null; k.c.halt = null; if (k.state === 'stand') k.go = true; else { k.c.arrived = false; if (k.c.path) sim.send(k.c, k.way.slice(k.i)); } } // on the way, or on the new way
  // It stands near a corner, and short streets give no room to change lanes: the quickest of the ways its own lane leads to, not a wrong turn soon after
  async function first(k, e2, spot, way) {
    const c = k.c, l = c.path?.lane && c.path.e2 === e2 ? c.path : sim.laneOn(e2), ends = new Map(); if (!way || way.length < 6 || !l || c.go || l.len - (c.path === l ? c.s : k.spot.s) > 60) return way;
    const dig = (l, p) => { for (const a of l.out) { if (a.bike) continue; const q = [...p, a.e2], m = a.lane2; if (!m || m.len > 60 || q.length > 4 || !m.out.length) ends.has(a.e2) || ends.set(a.e2, q); else dig(m, q); } }; dig(l, [e2]);
    const ways = await Promise.all([...ends].slice(0, 8).map(([e, q]) => sim.route(e, spot.x, spot.z).then(w => w?.length ? [...q, ...Array.from(w).slice(1)] : null))); return ways.filter(w => w).sort((a, b) => takes(a) - takes(b))[0] ?? way;
  }
  async function drive(w) { // where to; also a new way after a wrong turn
    const k = cab; if (!k) return false; const spot = spotFor(w.x, w.z); if (!spot) { note('No street near there'); return false; } const n = busy = ++asked, e2 = k.e2 ?? k.c.path?.e2 ?? k.spot.e2;
    try { const way = await first(k, e2, spot, await sim.route(e2, spot.x, spot.z)); if (cab !== k || !inside() || n !== asked) return false; if (!way?.length) { note('No way there by car'); return false; } const last = way.at(-1), end = beside(g, last, w.x, w.z); k.goal = { x: w.x, z: w.z, name: w.name ?? ctx.cityMap?.placeName(w.x, w.z) ?? 'your place', e2: last, end, metres: Array.from(way).reduce((a, q) => a + g.len[q >> 1], 0) }; k.way = Array.from(way); k.i = max(0, k.way.indexOf(k.e2)); reckon(k); onward(k); goalNext = null; if (ctx.bigmap) ctx.bigmap.waypoint = { x: w.x, z: w.z, name: k.goal.name }; return true; } catch (e) { console.warn('cab:', e); note('No way there by car'); return false; } finally { if (n === asked) busy = 0; }
  }
  const takes = (way, slow = sim.slow?.()) => way.reduce((s, e) => s + g.len[e >> 1] / 9 + 10 /* the corner, its light and the people who cross: the middle of 56 rides at 17:30 */ + (slow?.get(e) ?? 0), 0), reckon = k => { k.eta = takes(k.way.slice(k.i)); }; // seconds to the goal, with the queues that stand on the way now
  async function rethink(k) { // the streets ahead are full: is there a quicker way from the end of the next one?
    const at = k.way[k.i + 1], n = asked, way = await sim.route(at, k.goal.x, k.goal.z).catch(() => null), i = k.way.indexOf(at, k.i); if (cab !== k || n !== asked || k.state !== 'drive' || k.stop || k.halt || k.c.go || i <= k.i || way?.at(-1) !== k.goal.e2 || !k.c.path?.lane || way.some(e => k.way.lastIndexOf(e, k.i) >= 0)) return;
    if (takes(Array.from(way)) < 0.8 * takes(k.way.slice(i))) { /* clearly quicker: nobody knows the queues further on */ k.way = [...k.way.slice(0, i), ...way]; k.goal.metres = k.metres + k.way.slice(k.i).reduce((a, q) => a + g.len[q >> 1], 0); C.changed++; sim.send(k.c, k.way.slice(k.i)); }
  }
  function jump(why) { // to the goal in the dark
    const k = cab, R = ctx.ride, q = k.goal; if (!q || R.busy) return false; asked++; busy = 0; k.go = false; k.stop = null; k.halt = null; C.jumps[why] = (C.jumps[why] ?? 0) + 1;
    R.fade(() => { const was = k.c, rest = max(0, q.metres - k.metres); if (was !== own) { Object.assign(own.sprung, was.sprung); own.doors = null; } k.c = own; k.room.car = own; if (was !== own) { was.doors = null; was.halt = null; if (was.path) sim.drop(was); } k.metres = max(k.metres, q.metres); k.time += rest / 8; if (ctx.transit) ctx.transit.clock += rest / 8; k.spot = { ...q.end, e2: q.e2 }; k.there = true; k.door = 1; own.doors = [{ open: 1 }]; stand(k); settle(k); k.room.pose(true, 1, 0, true); }, 0.4); return true;
  }
  function settle(k) { // our own car stands beside k.spot
    const s = k.spot, h = pull(s.e2, s.x, s.z); if (h) return standAt(sim, h, own.length, own); const e = s.e2 >> 1, L = g.len[e], r = s.e2 & 1 ? -1 : 1; g.at(e, s.e2 & 1 ? L - s.s : s.s, o); const w = (g.width[e] || 9) / 2 - HALF - 0.3; Object.assign(own, { dx: o.dx * r, dz: o.dz * r, slope: 0 }); own.x = o.x - own.dz * w; own.z = o.z + own.dx * w; own.y = ctx.terrainY(own.x, own.z); return null;
  }
  const words = () => ({ sub: cab.goal ? dollars() : 'M: open the map, choose a place, then the cab button' });
  function tell() { const k = cab; if (!k) return {}; if (said) return said; const left = k.goal ? max(0, k.goal.metres - k.metres) : 0, far = left > 1000 ? `${(left / 1000).toFixed(1)} km` : `${round(left / 10) * 10} m`; return { head: k.there ? `You are there: ${k.goal.name}` : busy ? 'One moment, looking for the way' : !k.goal ? 'Where to?' : k.stop || k.state === 'stand' ? `Stop on the way to ${k.goal.name}` : `To ${k.goal.name}, ${far}, ${span(k.eta ?? 0)}`, goal: null, ...words() }; }
  function stopHere() { const k = cab; if (!inside() || k.there) return; if (k.state === 'stand' || k.stop) { if (k.goal) onward(k); return; } k.stop = 'soon'; k.halt = null; k.c.halt = null; }

  function step(k, dt, t) {
    const c = k.c, R = ctx.ride, h = hero(), inn = inside(); k.t += dt; if (!inn) k.since += dt; if (inn) sit();
    if (c === own) { settle(k); if (!R.busy && (k.tried = (k.tried ?? 0) - dt) < 0) { k.tried = 0.3; const s = k.spot, n = takeOver(sim, pull(s.e2, s.x, s.z), own, [s.e2]); if (n) { k.c = n; k.e2 = s.e2; if (k.room) k.room.car = n; } } }
    else if (!c.path || c.lost) { // off its way, or off the map
      if (!inn) { if (k.state === 'left') return letGo(k); if (R.busy) return; if (k.hired === false && (k.t < 1 || !sim.laneOn(k.spot.e2) && k.since < 15)) return; if (!c.path || k.state !== 'come') return another(); if (k.seek) return; const d = away(k, c.x, c.z); if (d < WALK && c.path.lane) { c.lost = false; here(k); } else if (d > CLOSE && !sim.inView(c.x, c.z)) another(); else again(k); return; } if (!c.path) { if (k.goal) jump('gone'); else { k.goal = { ...k.spot, name: 'the kerb', e2: k.spot.e2, end: k.spot, metres: 0 }; if (jump('gone')) k.goal = null; } return; } if (!busy) { c.lost = false; k.e2 = c.held.at(-1)?.e2 ?? c.path.e2; C.lost++; if (k.goal) { const m = k.metres; drive(k.goal).then(() => { if (k.goal) k.goal.metres += m; }); } } return; }
    if (c.path?.lane) { const j = k.way.indexOf(c.path.e2, k.i); if (j >= 0 && j < k.i + 12) k.i = j; k.e2 = c.path.e2; }
    if (k.state === 'come' || k.state === 'drive') {
      if (inn) { k.metres += c.speed * dt; k.time += dt; if (k.goal && !busy) { if ((k.due = (k.due ?? 0) + dt) > 10) { k.due = 0; reckon(k); } if (k.way.length - k.i > 4 && (k.think = (k.think ?? 0) + dt) > 10 && c.path.lane && !c.go && c.still > 3) { k.think = 0; rethink(k); } } } const aim = k.state === 'come' ? { e2: k.spot.e2, end: k.spot } : k.goal && { e2: k.goal.e2, end: k.goal.end };
      if (k.stop === 'soon') { const l = c.path, room = l.lane ? l.len - c.s : 0; if (l.lane && kerbside(g, l.e2 >> 1) && !l.right && room > c.speed * c.speed / 4 + 18) { sim.pointAt(l, c.s + c.speed * c.speed / 4 + 12, o); k.halt = pull(l.e2, o.x, o.z, 0); } else for (let i = k.i + 1; i < min(k.i + 4, k.way.length); i++) { const e2 = k.way[i], n = kerbside(g, e2 >> 1) && sim.laneOn(e2); if (n && n.len > 20) { const e = e2 >> 1; g.at(e, g.len[e] / 2, o); k.halt = pull(e2, o.x, o.z); break; } } if (k.halt) { k.stop = 'set'; c.halt = k.halt; c.arrived = false; } }
      else if (!k.stop && !k.halt && aim && k.way.length - k.i < 5) { const q = k.state === 'come' ? aim.end : unparked(aim.e2, aim.end); k.halt = pull(aim.e2, q.x, q.z, 2.4); if (k.halt) { c.halt = k.halt; c.arrived = false; } }
      if (c.arrived) { if (k.state === 'drive' && !k.stop) k.there = true; stand(k); k.spot = { x: c.x, z: c.z, e2: c.halt.edge2, s: 0, d: 0 }; const q = beside(g, k.spot.e2, c.x, c.z); k.spot.s = q.s; return; }
      if (inn && !k.stop && k.halt && c.halt && c.halt !== k.halt) { k.halt = c.halt; C.missed++; } // js/drive.js could not get to the kerb at the goal: it stops a street further
      if (k.stop === 'set' && k.halt.edge2 !== c.path.e2 && k.way.indexOf(k.halt.edge2) < k.i || k.halt && c.path.e2 === k.halt.edge2 && c.path.lane && c.s > k.halt.s + 4 && (k.stop || !inn)) { k.halt = null; c.halt = null; if (k.stop) k.stop = 'soon'; else { C.missed++; here(k); } } // the kerb was not free: here, then
      k.still = c.still > 1 ? (k.still ?? 0) + dt : 0; if (inn) { const m = k.goal ? hypot(c.x - k.goal.x, c.z - k.goal.z) : 1e9; if (!k.stop && c.still > 45 && c.path.lane && m < 60) { here(k); k.stop = 'set'; note('Nothing moves here', `The last ${round(m / 10) * 10} m are quicker on foot`); } /* nearly there; while it moves it goes on */ if (k.still > STUCK) { k.still = 0; note('Nothing moves here', 'Wait, get out, or go on to the end of the ride'); } } else { // one that is nearly here is never taken away: held up in reach of the hero, or beside the place but not in the lane at the kerb, it waits where it is
        const d = away(k, c.x, c.z); if (k.since > SOON && d > WALK && !R.busy) return another(); if (d < CLOSE || d < (k.best ?? 1e9) - 2) { k.best = max(d, CLOSE); k.slow = 0; } else k.slow = (k.slow ?? 0) + dt;
        if (c.path.lane && !(c.halt?.here && c.halt.edge2 === c.path.e2) && (d < CLOSE && c.still > 15 || d < WALK && (c.still > 6 || c.halt?.here || k.halt && c.path.e2 === k.halt.edge2 && c.path.right && c.s + c.speed * c.speed / 4.4 > k.halt.s))) here(k);
        else if ((d > CLOSE ? c.astray || k.slow > LATE : k.t > 150) && !sim.inView(c.x, c.z)) return another();
      }
      return;
    }
    k.stood += dt; const near = h && (d => hypot(d.x - h.p.x, d.z - h.p.z))(doorAt(c)), open = inn ? !k.go && (k.there || k.stop || !k.goal) ? 1 : 0 : k.state === 'stand' && near < 9 ? 1 : 0; // the door
    k.door = min(1, max(0, k.door + (open > k.door ? dt : -dt) / 0.8 * (open === k.door ? 0 : 1))); if (c.doors) c.doors[0].open = k.door;
    if (k.state === 'left') { if (k.room) { if (R.frame && k.room.has(R.frame)) return; k.room.close(); k.room = null; if (sim.aboard === c) sim.aboard = null; } if (k.door === 0 && k.stood > 1.5 && c !== own || k.stood > 20) letGo(k); return; }
    if (!inn) { if (h && hypot(k.spot.x - h.p.x, k.spot.z - h.p.z) > 90 || k.stood > 75) letGo(k); return; } // by the kerb: a car hired just now has no place yet
    if (k.go && k.door === 0 && c !== own) { k.go = false; k.there = false; k.stop = null; k.halt = null; k.state = 'drive'; k.still = 0; sim.send(c, k.way.slice(k.i)); c.halt = null; c.arrived = false; c.doors = null; }
  }
  function lead() { const R = ctx.ride, k = cab, h = hero(); if (said && (said.t -= 0.25) <= 0) said = null; if (!R || !h) return; let l = said;
    if (k && !inside() && k.state !== 'left') { const c = k.c, d = c.path || c === own ? hypot(c.x - h.p.x, c.z - h.p.z) : 1e9, at = k.state === 'stand' ? doorAt(c) : k.spot; l ??= { head: k.state === 'stand' ? 'Your cab is here' : 'A cab is on its way', sub: k.state === 'stand' ? 'Go to the back door' : d < 1e4 ? `${round(d / 10) * 10} m away` : 'One moment', goal: { x: at.x, y: ctx.groundY(at.x, at.z), z: at.z } }; }
    if (l) R.lead = { ...l, cab: true }; else if (R.lead?.cab) R.lead = null;
    const d = k?.state === 'stand' && !R.frame ? doorAt(k.c) : null; if (d && k.door > 0.6 && !R.busy && hypot(d.x - h.p.x, d.z - h.p.z) < 2.2) ask('Get in', getIn); else if (inside() && !R.busy) { if (k.state === 'stand' && k.door > 0.6) ask('Get out', getOut); else if (k.state === 'drive' && !k.stop) ask('Ask the driver to stop', stopHere); else if (k.stop) ask('Drive on', stopHere); else ask(''); } else ask(''); }

  const C = ctx.cab = { get now() { return cab; }, get inside() { return inside(); }, hail, drive, stopHere, getIn, getOut, jump, sent: 0, placed: 0, held: 0, changed: 0, lost: 0, missed: 0, rides: 0, jumps: {}, cost: 0, cancel() { if (!inside()) letGo(cab); } };
  ctx.bigmap?.action('cab', w => { ctx.bigmap.close(); if (inside()) drive(w); else hail(w); });
  addEventListener('keydown', e => { if (ctx.view.mode !== 'play' || document.querySelector('dialog[open]')) return; if (press(ctx, e, 'hail', 'g')) { e.preventDefault(); if (cab && !inside() && cab.state !== 'left') C.cancel(); else hail(); } else if (inside() && press(ctx, e, 'stop', 'b')) { e.preventDefault(); stopHere(); } });
  ctx.onUpdate((dt, t) => { sim = ctx.traffic; g = ctx.graph; if (!sim || !g) return; const t0 = performance.now(); own ??= spareCar(sim, 'cab'); if (cab && dt) step(cab, dt, t); if (cab?.room) cab.room.pose(cab.state !== 'drive', cab.door); if (inside()) sim.aboard = cab.c; if ((beat += dt) > 0.25) { beat = 0; lead(); } C.cost += (performance.now() - t0 - C.cost) * 0.05; });
}
