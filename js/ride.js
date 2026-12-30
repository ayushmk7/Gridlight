// Riding: the hero in, on and off things that move, a train on the way whenever one is wanted, the way to a destination step by step, and a way out of every trouble. Plan: plan/transit.md 5.
// makeRide is pure (no three.js, no DOM) and runs in node too: tools/check-ride.mjs. install() adds keys, prompts, the panel, the words on the screen, the seat and the hand on the pole.
//
// A moving frame: the hero stays in city coordinates. Before the physics of a picture, the hero, the lens and the planted feet are moved rigidly with the car, from its last place to the one it is drawn at now, and
// the car's boxes are put there. Then the steps run against a car that stands still: `body.v` is the speed over its floor. So nothing jumps when a frame is entered or left; only the speed changes its meaning.
// A car is anything with { x, y, z, yaw, yawRate, m: { elements }, body: { fam: { L, H, half }, pos: { v, a, phase, door } } }, as trains.js makes them; others (bus, cab, boat, lift) go into ride.guests with shape() -> [{ x, z, w, d, y0, y1 }].
import { attach, find, nearest, posOf, legs, carAt, way } from './transit.js';
import { solids, doorMarks, benches } from './trains.js';
import { toStation, toCity, stairAt, along, beside } from './stationplan.js';
import { floorOf } from './worldfile.js';

const { abs, min, max, hypot, floor, ceil, cos, sin, sign, atan2, round } = Math, clamp = (v, a, b) => v < a ? a : v > b ? b : v, wrap = a => atan2(sin(a), cos(a));
const FLOOR = 1.12, CEIL = 3.2, TOP = 3.48, DECK = 1.1, CELL = 16, LEAF = 0.65;

// ---- The boxes of a car as one set of collide.js that is moved in place. Every cell of its grid lists all of them, the tallest first.
function shell(c) {
  const f = c.body.fam, all = c.shape ? c.shape() : (q => [...q.inside.map(b => b.y0 === FLOOR && b.y1 === CEIL && b.w < 0.5 ? { ...b, z: sign(b.z) * (0.75 + f.half) / 2, d: f.half - 0.75 } : abs(b.y1 - FLOOR - 0.45) < 0.01 ? { ...b, y1: b.y1 - 0.02, soft: 1 } : b), ...q.roof])(solids(f, { ...c, left: 0, right: 0 })); // gangways a little wider than drawn: on a bend the next car is set over to one side
  const cells = 2 * max(1, ceil(f.L / 2 / CELL)) + 1, N = cells * cells, list = all.map(b => Object.assign(c.shape ? b : { ...b } /* boxes of a guest stay theirs: the ferry's chains go up and down */, { door: b.y0 === FLOOR && abs(b.w - 2 * LEAF) < 0.01 && b.y1 < CEIL ? sign(b.z) : 0 })).sort((a, b) => b.y1 - a.y1), n = list.length, items = new Uint32Array(n * N), start = new Uint32Array(N + 1); for (let k = 0; k < N; k++) { start[k + 1] = (k + 1) * n; for (let i = 0; i < n; i++) items[k * n + i] = i; }
  return { list, n, x0: 0, x1: 0, z0: 0, z1: 0, cx: 0, cz: 0, nx: cells, nz: cells, start, items, coast: new Uint8Array(N), B: new Float64Array(n * 6), E: new Float64Array(n * 16), e0: Uint32Array.from({ length: n + 1 }, (_, i) => i * 4), bit: new Uint8Array(n * 4).fill(2), hook: new Uint8Array(n), glass: new Uint8Array(n), soft: Uint8Array.from(list, b => b.soft ?? 0), plane: new Float64Array(n * 4), small: true };
}
const U = [-1, 1, 1, -1], V = [-1, -1, 1, 1];
function moveShell(s, world, P, left, right, L) { // P: pose; left, right: how far the doors are open
  const { c, s: e, gx, gz } = P, lean = hypot(gx, gz) * L / 2; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < s.n; i++) {
    const b = s.list[i], X = b.x + (b.door && (b.door < 0 ? left : right) >= 0.9 ? 2 * LEAF : 0), o = (s.base + i) * 6, q = i * 16, W = world.B; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9; // an open door has slid into the wall
    for (let k = 0; k < 4; k++) { const u = X + U[k] * b.w / 2, v = b.z + V[k] * b.d / 2, x = P.x + u * c - v * e, z = P.z + u * e + v * c, nu = k === 1 ? 1 : k === 3 ? -1 : 0, nv = k === 0 ? -1 : k === 2 ? 1 : 0; s.E[q + k * 4] = x; s.E[q + k * 4 + 1] = z; s.E[q + k * 4 + 2] = nu * c - nv * e; s.E[q + k * 4 + 3] = nu * e + nv * c; a0 = min(a0, x); a1 = max(a1, x); b0 = min(b0, z); b1 = max(b1, z); }
    W[o] = a0; W[o + 1] = P.y + b.y0 - lean; W[o + 2] = b0; W[o + 3] = a1; W[o + 4] = P.y + b.y1 + lean; W[o + 5] = b1; x0 = min(x0, a0); x1 = max(x1, a1); z0 = min(z0, b0); z1 = max(z1, b1);
    s.plane[i * 4] = gx; s.plane[i * 4 + 1] = gz; s.plane[i * 4 + 2] = P.y + b.y1 - gx * P.x - gz * P.z; s.plane[i * 4 + 3] = b.y1 - b.y0;
  }
  s.x0 = x0; s.x1 = x1; s.z0 = z0; s.z1 = z1; s.cx = floor(P.x / CELL) - (s.nx >> 1); s.cz = floor(P.z / CELL) - (s.nz >> 1);
}
// Car space: along, over the rail top measured square to the city's ground, right. The hero stays upright in it.
export const toLocal = (P, p, o = {}) => { const x = p.x - P.x, z = p.z - P.z; o.x = x * P.c + z * P.s; o.z = z * P.c - x * P.s; o.y = p.y - P.y - P.gx * x - P.gz * z; return o; };
export const toWorld = (P, l, o = {}) => { const { x, y, z } = l, X = x * P.c - z * P.s, Z = x * P.s + z * P.c; o.x = P.x + X; o.z = P.z + Z; o.y = P.y + y + P.gx * X + P.gz * Z; return o; };
function poseOf(c, dt, o) { // where it will be drawn in this picture: its owner steps it after the hero
  const { v, a, phase } = c.body.pos, V = phase === 1 ? 0 : v + a * dt / 2, e = c.m.elements, gx = -e[4] / e[5], gz = -e[6] / e[5], dx = cos(c.yaw) * V * dt, dz = sin(c.yaw) * V * dt, yaw = c.yaw + (abs(c.yawRate) < 0.8 ? c.yawRate * dt : 0);
  o.x = c.x + dx; o.z = c.z + dz; o.y = c.y + gx * dx + gz * dz; o.gx = gx; o.gz = gz; o.yaw = yaw; o.c = cos(yaw); o.s = sin(yaw); return o;
}

// Which rooms of a station hang together: many have a hall for each side, and the way from one to the other is the street. of(x, y, z) in the station's frame: a number, or -1
const halls = new WeakMap(); function partsOf(P) {
  let g = halls.get(P); if (g) return g; const R = P.rects, up = R.map((_, i) => i), top = i => up[i] === i ? i : up[i] = top(up[i]), join = (a, b) => { if (a >= 0 && b >= 0) up[top(a)] = top(b); }, m = 0.35;
  const at = (x, y, z) => { let b = -1, d = 0.9; R.forEach((r, i) => { if (x < r.x0 - m || x > r.x1 + m || z < r.z0 - m || z > r.z1 + m) return; const e = abs(y - r.y); if (e < d) { d = e; b = i; } }); return b; };
  for (let i = 0; i < R.length; i++) for (let j = 0; j < i; j++) { const a = R[i], b = R[j]; if (abs(a.y - b.y) < 0.3 && a.x0 < b.x1 + m && a.x1 > b.x0 - m && a.z0 < b.z1 + m && a.z1 > b.z0 - m) join(i, j); }
  const ends = f => [at(f.x - f.ux * 0.5, f.y0, f.z - f.uz * 0.5), at(f.x + f.ux * (f.L + 0.5), f.y1, f.z + f.uz * (f.L + 0.5))]; for (const f of P.flights) if (!f.e) join(...ends(f));
  const of = (x, y, z) => { let i = at(x, y, z); if (i < 0) { const f = P.flights.find(f => { const s = along(f, x, z); return s > -0.3 && s < f.L + 0.3 && abs(beside(f, x, z)) < f.w / 2 + 0.2 && y > min(f.y0, f.y1) - 0.5 && y < max(f.y0, f.y1) + 0.5; }); if (f) i = max(...ends(f)); } return i < 0 ? -1 : top(i); };
  const doors = new Map(); for (const e of P.ents) { const l = P.lifts.find(l => l.e === e), f = P.flights.find(f => f.e === e), w = P.doors?.find(w => w.e === e), i = w ? of(w.x, P.yh, w.z) : l ? of(l.at.x, l.at.y, l.at.z) : f && e.ok ? of(f.x + f.ux * (f.L + 0.5), f.y1, f.z + f.uz * (f.L + 0.5)) : null; if (i !== null) doors.set(e.k, i); }
  g = { of, doors, plats: P.plats.map(p => { const z = (p.z0 + p.z1) / 2; for (const x of [0, 8, -8, 20, -20]) { const i = of(x, p.y, z); if (i >= 0) return i; } return -1; }) }; halls.set(P, g); return g;
}
/** o = { ctx, T: makeTransit, world, body, input, list(): trains, plan(i): station plan if its boxes are there, near: { cam, camera, rig } or empty, say(kind, text), dark(on), event(type, k, info) } */
const polesOf = f => f.grips ??= f.doors ? solids(f, {}).posts : [];
export function makeRide(o) {
  const { ctx, T, world, body } = o, { net } = T, { p, v, prev } = body, slots = new Map(), spare = new Map(), q = {}, r = {}, m = {}, own = ctx.below, twin = net.stations.map(s => net.stations.find(o => o.x === s.x && o.z === s.z && o.y === s.y).i), here0 = world.here, say = o.say ?? (() => {}), dark = o.dark ?? (() => {}), event = o.event ?? (() => {});
  let sunk = false, F = null, inside = false, told = null, good = null, fade = null, wait = null, bad = 0, pin = 0, lost = 0, tick = 0, since = 0, station = null, plat = -1, mine = null, aim = null, plan = null, arrived = false, asked = {}, jam = null, last = null, fresh = 0;
  const R = {
    guests: [], lead: null, reached: null, rescues: {}, swept: {}, log: [], tell: { head: '', sub: '', goal: null }, seat: null, cost: 0,
    get frame() { return F; }, get pose() { return F && slots.get(F).P; }, get inside() { return inside; }, get trip() { return F && inside ? F.body.trip : null; }, get station() { return station; }, get platform() { return plat; }, get plan() { return plan; }, get aim() { return aim; }, get arrived() { return arrived; }, get coming() { return mine; }, get busy() { return !!(fade || wait); },
  };

  // ---- cars near the hero are solid
  const speedAt = (S, x, z, out) => { const { v: V, a, phase } = S.car.body.pos, w = abs(S.car.yawRate) < 0.8 ? S.car.yawRate : 0, s = phase === 1 ? 0 : V; out.x = S.P.c * s - (z - S.P.z) * w; out.z = S.P.s * s + (x - S.P.x) * w; out.y = (S.P.gx * S.P.c + S.P.gz * S.P.s) * s; return out; };
  function take(c) { // a set of boxes for a car
    let S = slots.get(c); if (S) return S; const f = c.body.fam, key = `${f.name}${+c.front}${+c.back}`, l = spare.get(key), set = !c.shape && l?.pop() || shell(c); S = { car: c, set, key, P: {}, was: {}, name: `ride ${++tick}` }; world.add(S.name, set); poseOf(c, 0, S.P); slots.set(c, S); return S;
  }
  function give(c) { const S = slots.get(c); if (!S) return; world.drop(S.name); slots.delete(c); if (!c.shape) { if (!spare.has(S.key)) spare.set(S.key, []); spare.get(S.key).push(S.set); } }
  const topOf = c => c.shape && c.body.fam.top; // under what height one is in it; trains (whose fam.top is the roof): under the ceiling
  const close = c => { const x = c.x - p.x, z = c.z - p.z, l = c.body.fam.L / 2 + 5; return abs(c.y + 2 - p.y) < (topOf(c) || 9) && x * x + z * z < l * l; }, runs = b => b.pos.phase === 1 || b.pos.phase === 2;
  const mayMeet = b => F && inside && !F.body.fam.open ? b === F.body : !b.trip || station === null || net.pats[b.trip.p].via.some(q => twin[q.station] === station); // ponytail: some halls of the data lie in the tunnel of another line; its trains go through them like ghosts
  let met = null; // a car that was not there and now stands where the hero is: a new train at its first stop
  function cars(dt) {
    met = null; const list = o.list(), old = new Set(slots.keys()); for (const [c, S] of slots) if (c !== F && (!close(c) || !runs(c.body) || !mayMeet(c.body) || !list.includes(c.body) && !R.guests.includes(c))) give(c); // a train that was taken away must not stay as an unseen wall
    for (const b of list) { if (!runs(b) || !mayMeet(b)) continue; const c = b.cars[0], e = b.cars[b.n - 1], d = min(hypot(c.x - p.x, c.z - p.z), hypot(e.x - p.x, e.z - p.z)); if (d > b.n * b.fam.L) continue; for (const c of b.cars) if (close(c)) take(c); }
    for (const c of R.guests) if (close(c)) take(c);
    for (const S of slots.values()) { Object.assign(S.was, S.P); poseOf(S.car, dt, S.P); if (!F && !old.has(S.car) && S.car.body.fam.doors) { const l = toLocal(S.P, p, q), f = S.car.body.fam; if (l.y > -1.9 && l.y < 3.3 && abs(l.z) < f.half + 0.3 && abs(l.x) < f.L / 2 + 0.3) met = S; } }
  }

  // ---- frames
  function enter(c, isIn) {
    const S = take(c); if (F !== c) { const s = speedAt(S, p.x, p.z, r); if (F) { const w = speedAt(slots.get(F), p.x, p.z, m); v.x += w.x - s.x; v.z += w.z - s.z; } else { v.x -= s.x; v.z -= s.z; if (body.state === 'air') v.y -= s.y; } }
    const was = inside && F?.body === c.body; F = c; inside = isIn; if (isIn && !was) board();
  }
  function leave() { const s = speedAt(slots.get(F), p.x, p.z, r), fast = hypot(s.x, s.z); v.x += s.x; v.z += s.z; if (body.state !== 'ground') v.y += s.y; if (fast > 2) body.flown = true; const b = F.body; F = null; if (inside) alight(b); inside = false; }
  function carry(dt) {
    const S = slots.get(F), A = S.was, B = S.P, d = wrap(B.yaw - A.yaw), c = cos(d), s = sin(d), move = a => toWorld(B, toLocal(A, a, q), a); move(p); move(prev);
    const x = v.x; v.x = x * c - v.z * s; v.z = x * s + v.z * c; const w = body.wall, y = w.x; w.x = y * c - w.z * s; w.z = y * s + w.z * c;
    const { cam, camera, rig } = o.near ?? {}; if (camera) move(camera.position); if (cam) cam.yaw = wrap(cam.yaw - d); rig?.carry(B, { x: dt ? (B.x - A.x) / dt : 0, z: dt ? (B.z - A.z) / dt : 0, cx: A.x, cz: A.z }, c, -s);
  }
  // The train's way in this frame. Whoever comes aboard has not had it yet; whoever lets go has, and now goes it by themselves: a train at 20 m/s threw them 0.4 m on.
  function along(S, dt, over = false) { // over: on to another train next, so where this one's way back ends does not matter
    const [A, B] = dt < 0 ? [S.P, S.was] : [S.was, S.P], go = (a, o) => toWorld(B, toLocal(A, a, q), o), h = go(p, {}); if (hypot(h.x - p.x, h.z - p.z) < 0.5 * abs(dt) || dt < 0 && !over && world.depth(h.x, h.y + 0.05, h.z) > 0.01) return; // not back into its nose
    for (const a of [p, prev, o.near?.camera?.position]) if (a) go(a, a); // each its own way: in a curve the lens, 3 m aside, goes 9 mm further than the hero
  }
  const holds = (P, l, f) => { const { x, z } = body.wall; return (z * P.c - x * P.s) * sign(l.z) > 0.5 || abs(l.x) > f.L / 2 - 1 && (x * P.c + z * P.s) * sign(l.x) > 0.5; }; // the wall that is held faces away from the car: else it is one beside the track, and the train only passes
  // In which car, or on which: the hull with its gangways, the air 2.5 m over a roof, and the wall that is held.
  function which() {
    let best = null, isIn = false, d = 1e9;
    for (const S of slots.values()) { const f = S.car.body.fam, l = toLocal(S.P, p, q), e = abs(l.x) - f.L / 2; if (e > (S.car === F && inside ? 1 : 0.3) || S.car.shape && !S.car.solid) continue; const hull = l.y > 0.7 && l.y < (topOf(S.car) || CEIL - 0.3) && abs(l.z) < f.half + 0.02 && (inside && F.body === S.car.body || body.state === 'ground' && e < 0 && (S.car.shape || abs(l.y - FLOOR) < 0.5 && abs(S.car.body.pos.v) < 3)) /* on its floor: whoever only climbs past the nose, or is brushed by a train that runs through, is not in it */, roof = !f.open && l.y >= CEIL - 0.3 && l.y < TOP + 2.5 && (F === S.car ? abs(l.z) < f.half + 0.9 : abs(l.z) < f.half + 0.3 && abs(world.floor(p.x, p.z, p.y + 0.3) - p.y + l.y - TOP) < 0.35), held = body.state === 'grip' && abs(l.z) < f.half + 0.7 && l.y > -1 && l.y < TOP && holds(S.P, l, f); if (!(hull || roof || held)) continue; const k = e + (S.car === F ? -0.4 : 0); if (k < d) { d = k; best = S.car; isIn = hull; } }
    if (best && body.pinCount && body.taut && !isIn) best = null; // a tight line to the city
    return [best, isIn];
  }
  function putIn(c, x = null) { // into the car, on its feet
    const S = take(c), f = c.body.fam, end = f.doors ? f.doors.at(-1) : f.L / 2 - 2, l = toLocal(S.P, p, q); toWorld(S.P, { x: clamp(x ?? l.x, -end, end), y: FLOOR + 0.01, z: 0 }, r); set(r.x, r.y, r.z); const was = inside && F?.body === c.body; /* out of one train into another is boarding too */ F = c; inside = true; if (!was) board(); good = null; poles(0);
  }
  const settle = a => { set(a.x, a.y, a.z); below.deep = true; }; // on a platform: the houses that the map has over it do not count, from the first step on (js/underground.js says so only after it)
  const set = (x, y, z) => { body.place(x, y, z); body.flown = false; o.near?.cam && (o.near.cut = true); };

  // ---- trouble. A rescue is a fault of ours, with its reason; `swept` is the way of the world: a train came, a tunnel was too low, the line ended.
  const count = (l, why, how) => { l[why] = (l[why] ?? 0) + 1; R.log.push({ why, how, sweep: l === R.swept, t: T.clock, x: p.x, y: p.y, z: p.z, station, car: F?.k }); if (R.log.length > 500) R.log.shift(); };
  const dim = (fn, t = 0.35) => { if (fade) return; dark(true); fade = { t, fn }; };
  function spot(i, x, z, free = true) { // room to stand on a platform of station i, nearest to (x, z)
    const S = net.stations[i], a = toStation(S, x, z, {}), { deep } = below; let best = null; below.deep = true;
    for (const w of S.platforms) for (let k = 0; k < 40; k++) { const u = clamp(a.x, 6 - S.half, S.half - 6) + (k % 2 ? 1 : -1) * ceil(k / 2) * 1.5; if (abs(u) > S.half - 3) continue; const c = clamp(a.z, w.z0 + 1.1, w.z1 - 1.1), b = toCity(S, u, c, {}), y = S.y + w.dy + DECK + 0.02; if (free && (world.depth(b.x, y, b.z) > 0.01 || world.floor(b.x, b.z, y + 0.3) < y - 0.4)) continue; const d = hypot(u - a.x, c - a.z) + abs(y - p.y); if (!best || d < best.d) best = { x: b.x, y, z: b.z, d, i }; break; }
    below.deep = deep; return best;
  }
  const byWay = () => net.stations.filter(s => s.platforms.length).map(s => [hypot(s.x - p.x, s.z - p.z) + abs(s.y - p.y) * 2, s.i]).sort((a, b) => a[0] - b[0]);
  function toPlatform(i = byWay()[0][1]) { // its boxes may still be on the way: then the hero waits in the dark for them
    if (F) { F = null; inside = false; T.riding = null; } const S = net.stations[i], a = spot(i, p.x, p.z, !!o.plan(i)) ?? spot(i, p.x, p.z, false); settle(a); good = null; last = null;
    if (!o.plan(i)) { dark(true); wait = { i, t: 0, at: a }; } station = null; plat = -1; plan = mine = told = null; return a;
  }
  function toStreet() { const e = nearest(net, p.x, p.z, 1)[0], a = net.entrances[e.entrance], x = a.x - cos(a.yaw) * (a.length / 2 + 2.5), z = a.z - sin(a.yaw) * (a.length / 2 + 2.5); set(x, ctx.groundY(x, z) + 0.3, z); F = null; inside = false; good = null; }
  function rescue(why) { // back to the last good place; twice in 6 s, or at one place: the nearest platform; three times: the street
    const again = last && (T.clock - last.t < 6 || T.clock - last.t < 60 && hypot(p.x - last.x, p.y - last.y, p.z - last.z) < 5 /* the same trouble again */) ? last.n + 1 : 0; last = { t: T.clock, n: again, x: p.x, y: p.y, z: p.z }; let how;
    if (F && inside && !again && why !== 'gone') { how = 'car'; putIn(F, good?.F === F ? good.x : null); }
    else if (good && !good.F && !again && !(under(good) && own?.(good.x, good.z, good.y) === undefined) /* its station is gone */) { how = 'back'; set(good.x, good.y, good.z); if (F) { F = null; inside = false; T.riding = null; } }
    else if (again < 2) { how = 'platform'; const l = { ...last }; toPlatform(); last = l; } else { how = 'street'; toStreet(); }
    if (how !== 'car') { dark(true); fade ??= { t: 0.12, fn() {} }; } count(R.rescues, why, how); event('rescue', 1, { reason: why, how }); say('note', { fell: 'You climbed back up', wall: 'You found your way out', gone: 'That train is out of service. Here is a platform', hull: 'Back in the car', lost: 'You found your way back' }[why] ?? 'Back on your feet'); bad = 0;
  }
  R.fade = dim; R.goIn = i => dim(() => { toPlatform(twin[i]); count(R.rescues, 'entrance', 'platform'); }); // an entrance that something of the street blocks
  body.far = (x, y, z) => { if (fade || wait || back) return; dim(() => set(x, y, z), 0.3); count(R.rescues, 'wedge', 'near'); event('rescue', 1, { reason: 'wedge', how: 'near' }); }; // js/physics.js: wedged, and no room within 1 m
  function sweep(why, fn, text) { count(R.swept, why, ''); fn(); dark(true); fade ??= { t: 0.12, fn() {} }; event('sweep', 1, { reason: why }); if (text) say('note', text); }

  function safety(dt) {
    if (F && !(runs(F.body) && o.list().includes(F.body)) && !R.guests.includes(F)) { const was = inside; if (was && F.body.pos.phase === 3) return sweep('end', () => toPlatform(F.body.p?.stops.at(-1)), 'Last stop. Everybody off'); T.riding = null; if (was) return rescue('gone'); F = null; return; }
    if (F && inside) { const l = toLocal(slots.get(F).P, p, q), f = F.body.fam; if (l.y < 0.75 || abs(l.z) > f.half + 0.05 && F.body.pos.phase !== 1) return rescue('hull'); }
    const land = ctx.groundY(p.x, p.z), room = !!F || own?.(p.x, p.z, p.y) !== undefined;
    if (!F && good && !good.F && (room || land - p.y > 2.5) && p.y < good.y - 9 && v.y < -14) return rescue('fell');
    if (!F && p.y < min(land, 0) - 70) return rescue('fell'); // through a gap, with no good place yet
    if (!F && p.y < land - 4 && !room && !(world.water(p.x, p.z, p.y) > p.y - 1) /* nor at the foot of a quay */) { if ((lost += body.state === 'ground' ? dt / 6 : dt) > 0.5) { lost = 0; return rescue('lost'); } } else lost = 0;
    const deepIn = body.state === 'climb' ? 0 : jam ?? world.depth(p.x, p.y, p.z); pin = !F && deepIn > 0.1 ? pin + dt : 0; if (deepIn > 0.3) { if ((bad += dt) > 0.5) return rescue('wall'); } else bad = 0;
    if ((since += dt) > 0.5 && body.state === 'ground' && !bad) { since = 0; if (F) { if (inside) { const l = toLocal(slots.get(F).P, p, {}); good = { F, x: l.x, y: l.y, z: l.z }; } } else if (!room || world.floor(p.x, p.z, p.y + 0.3) > p.y - 0.3) good = { x: p.x, y: p.y, z: p.z }; }
    // On a roof: what comes in the next third of a second and is lower than the hero
    if (F && !inside) { const s = speedAt(slots.get(F), p.x, p.z, r), l = hypot(s.x, s.z); if (world.depth(p.x, p.y, p.z) > 0.3 /* a station that was late: its ceiling runs through the hero */ || l > 2 && [0.35, 0.95, 1.7].some(h => world.ray(p.x, p.y + h, p.z, p.x + s.x * 0.35, p.y + h + s.y * 0.35, p.z + s.z * 0.35) <= 1)) { const c = F; return sweep('low', () => putIn(c), 'Low roof: in through the hatch'); } }
    // On the tracks: a train that cannot stop any more
    if (!F) for (const S of slots.values()) { const b = S.car.body, V = b.pos.v; const l = toLocal(S.P, p, q), f = b.fam, held = pin > 0.5 && f.doors && abs(l.x) < f.L / 2 + 0.35 && abs(l.z) < f.half + 0.4 && l.y > -1.8 && l.y < TOP; /* between its side and the tunnel wall, 0.45 m: no way out by oneself, and the next train may stop there */ if (S !== met && !held && (abs(V) < 1 || !f.doors)) continue; const ahead = l.x * sign(V) - f.L / 2; if (S === met || held || l.y > -1.5 && l.y < 0.9 && abs(l.z) < f.half + 0.3 && ahead > -f.L && ahead < max(1.2, abs(V) * 0.45)) { const at = net.stations.find(s => s.platforms.length && hypot(s.x - p.x, s.z - p.z) < s.half + 25 && abs(s.y - p.y) < 4), a = at && toStation(at, p.x, p.z, {}), c = S.car; if (at && abs(a.x) < at.half + 4) sweep('track', () => toPlatform(at.i), 'A train! You rolled up on to the platform'); else sweep('tunnel', () => putIn(c), 'Someone pulled you in through the cab'); return; } }
  }

  // ---- aboard
  const stops = () => net.pats[F.body.trip.p].stops, name = i => net.stations[i].name;
  function board() { const b = F.body; if (!b.trip) return; arrived = false; told = null; T.riding = b.trip.id; mine = null; station = null; plat = -1; event('board', 1, { trip: b.trip.id }); again(); }
  function alight(b) { if (!b.trip) return; if (b.fam.open && b.pos.phase === 1 && aim?.to.includes(net.pats[b.trip.p].stops[b.pos.stop])) { R.reached = aim; aim = plan = null; } T.riding = null; told = null; R.seat = null; event('alight', 1, {}); locate(); if (aim) { if (plat >= 0 && atGoal()) { arrived = true; plan = null; } else again(); } }
  const atGoal = () => station !== null && aim.to.some(i => twin[i] === station);
  const next = b => b.pos.phase === 1 && !(b.pos.empty) ? b.pos.stop : b.pos.empty && b.pos.stop === 0 ? 0 : b.pos.stop + 1; // the stop to come, or the one it stands at
  function again() { // the way from here
    if (!aim) { plan = null; return; } asked = {};
    if (F && inside) { const b = F.body, k = next(b), end = stops().length - 1; plan = k > end ? null : T.plan([], aim.to, { aboard: { trip: b.trip, next: k }, few: aim.few }); }
    else { const from = station != null ? net.stations.filter(s => twin[s.i] === station).map(s => s.i) : nearest(net, p.x, p.z, 1).map(e => e.station); plan = T.plan(from, aim.to, { few: aim.few }); }
    if (plan && F && inside && plan.legs[0]?.aboard && plan.legs[0].off === next(F.body) && F.body.pos.phase === 1) arrived = false;
  }
  const leg = () => plan?.legs.find(l => !l.walk) ?? null, offAt = () => { const l = plan?.legs[0]; return F && inside && l?.aboard ? l.off : -1; };
  function aboard() {
    const b = F.body, { pos, trip } = b; if (!trip) return; const l = stops(), key = pos.stop * 2 + (pos.phase === 1 ? 1 : 0), end = l.length - 1;
    if (key !== told) { const first = told === null; told = key;
      if (pos.phase === 1) { T.aboard(trip, pos.stop); if (!first) { say('stop', pos.stop === end ? `${name(l[end])}. This is where the line ends` : `${name(l[pos.stop])}`); event('arrive', 1, { station: l[pos.stop] }); } if (aim && offAt() < pos.stop) again(); }
      else if (!pos.empty && pos.stop < end) { if (first) T.aboard(trip, pos.stop + 1); const n = l[pos.stop + 1], S = net.stations[n], more = net.complexes[0] && [...new Set(net.stations.filter(s => s.complex === S.complex).flatMap(s => s.lines))].filter(x => x !== b.line).map(x => net.lines[x].show); say('stop', `Coming up: ${name(n)}${more.length ? `. Other lines here: ${[...new Set(more)].join(' ')}` : ''}`); event('depart', 1, {}); if (aim && offAt() <= pos.stop) again(); } }
    if (pos.phase === 1 && pos.left < 3 && !b.fam.open) { const f = b.fam, a = toLocal(slots.get(F).P, p, q), way = abs(a.z) > f.half - 0.55; if (way || pos.stop === end || offAt() === pos.stop || noStation(b)) T.hold(trip, pos.stop, 5); if (pos.stop === end && pos.left < 1.4) sweep('end', () => toPlatform(l[end]), 'Last stop. Everybody off'); }
  }
  R.skip = () => { // to the next stop, or where the plan says to get off
    if (F && inside && !fade && F.body.skip) return F.body.skip() !== false;
    if (!F || !inside || fade || !F.body.trip) return false; const b = F.body, l = stops(), k0 = b.pos.phase === 1 || b.pos.phase === 2 ? b.pos.stop + 1 : 0, off = offAt(), k = off >= k0 ? off : k0; if (k > l.length - 1) return false;
    if (T.trains && (b.trip.start + legs(net, net.pats[b.trip.p], b.trip.r).arr[k]) - T.clock < 14) return false; T.aboard(b.trip, k0); dim(() => { T.skip(b.trip, k); fresh = 2; event('skip', 1, {}); }, 0.4); return true;
  };

  // ---- where the hero is, and the train that comes
  const atTop = (P, x, Y, z) => P.ents.some(e => { const f = P.flights.find(f => f.e === e), k = f ? 0.8 : 0; return abs(Y - e.y) < 0.4 && hypot(x - (f ? f.x - f.ux * k : e.x), z - (f ? f.z - f.uz * k : e.z)) < 0.9; }); // outside, at the head of the stairs
  let between = false, ends = new Set(); // out in a tunnel, away from the station that they are still counted in; the stations at the ends of its tunnels
  let hall = false; // in a passage or on stairs, away from every track
  function locate() {
    hall = false; let i = null, k = -1, off = 1e9; const first = net.stations[station]; for (const S of first ? [first, ...net.stations] : net.stations) { if (i !== null && i === station && (k < 0 || off < 0)) break; // whoever is in one stays in it, even where another lies across
      if (!S.platforms.length || twin[S.i] !== S.i || abs(S.x - p.x) > 260 || abs(S.z - p.z) > 260) continue; const P = o.plan(S.i); if (!P) continue; const a = toStation(S, p.x, p.z, q), Y = p.y - S.y;
      S.platforms.forEach((w, n) => { const d = abs(Y - w.dy - DECK) - (S.i === station ? 0.6 : 0); if (d < off && abs(a.x) < S.half + 1 && a.z > w.z0 - 0.7 && a.z < w.z1 + 0.7 && Y > w.dy + 0.5 && Y < w.dy + 4) { off = d; i = S.i; k = n; } }); // two stations over each other: the floor under the feet decides
      if (i === null) { const h = P.rects.some(t => Y > t.y - 0.4 && Y < t.y + t.h && a.x > t.x0 && a.x < t.x1 && a.z > t.z0 && a.z < t.z1) || abs((stairAt(P.flights, a.x, a.z, Y) ?? 1e9) - Y) < 1.5; if (h && atTop(P, a.x, Y, a.z)) continue; if (h || abs(a.x) < S.half && a.z > P.Z0 && a.z < P.Z1 && Y > -0.8 && Y < 4) { i = S.i; hall = h; } } }
    if (i !== null && station !== null && i !== station && !put && world.depth(p.x, p.y, p.z) > 0.3) i = station; // some stations of the data lie through each other: a slab of the next one must not push whoever is in this one
    between = i === null && station !== null && !F && p.y < ctx.groundY(p.x, p.z) - 2; if (between) i = station; // between two rooms, or where the plan has a gap
    if (i !== station) { if (i !== null) { event('enterStation', 1, { station: i }); say('place', name(i)); asked = {}; const from = station; station = i; if (aim && !arrived && !(plan && twin[leg()?.from] === i && from === null && !plan.legs[0].aboard)) again(); } else { event('leaveStation', 1, {}); station = null; if (arrived) { arrived = false; R.reached = aim; aim = null; say('note', 'You are there'); } } } plat = k;
  }
  const sides = net.stations.map(() => null), serves = i => sides[i] ??= net.stations.filter(s => twin[s.i] === i).flatMap(S => { const out = []; for (const [pi, k] of S.calls) { const x = net.pats[pi], t = x.via[x.at[k]].track, z = S.tracks[t]; if (!z || k === x.stops.length - 1) continue; S.platforms.forEach((w, n) => { if (min(abs(w.z0 - z.z), abs(w.z1 - z.z)) < 2.3 && abs(w.dy - z.dy) < 0.6 && !out.some(e => e.n === n && e.dir === x.dir && e.track === t && e.line === x.line)) out.push({ n, dir: x.dir, track: t, line: x.line, at: S.i }); }); } return out; });
  R.serves = serves;
  const comes = (i, dir, track) => T.calls(i, dir, T.clock - 5, T.clock + 45, track).some(c => { const x = net.pats[c.trip.p]; return c.k < x.stops.length - 1 && (c.arr > T.clock || c.dep > T.clock + 4); });
  function order() { // once a second in a station: a real train is on its way, whatever the timetable says
    const l = leg();
    if (l && !arrived && !plan.legs[0].aboard) { const S = net.stations[l.from]; if (twin[S.i] !== station && S.complex !== net.stations[station].complex) return;
      if (mine && mine.trip) { const t = T.moved.get(mine.trip.id) ?? mine.trip, a = posOf(net, t, T.clock, m); mine.trip = t; const dep = t.start + legs(net, net.pats[t.p], t.r).dep[mine.k]; if (T.clock < dep && a.phase !== 3) { if (a.phase === 1 && a.stop === mine.k && a.left < 3) T.hold(t, mine.k, 8); return; } }
      const g = T.ready(l.from, l.dir, l.line, l.to); mine = g.trip ? { ...g, station: twin[l.from], from: l.from } : null; if (g.trip) event('call', 1, { how: g.how }); else if (g.how === 'end') again(); else say('note', g.why); return; }
    if (arrived) return; const l2 = serves(station).filter(e => plat < 0 || e.n === plat); for (const e of l2) { const k = `${e.at} ${e.dir} ${e.track}`, w = asked[k] - T.clock; if (plat < 0 ? w === w : w > 0 && w < 200) continue; asked[k] = T.clock + 5; if (!comes(e.at, e.dir, e.track)) { asked[k] = max(T.clock + 10, T.ready(e.at, e.dir, e.line, null, e.track).arrive ?? 0); return; } } // one call a second at most: it can take some milliseconds
  }
  /** Call a train: to = station numbers (a complex), more: { name, x, z, few }. Gives the plan or null. */
  R.call = (to, more = {}) => {
    locate(); mine = null; arrived = false; aim = { to, name: more.name ?? name(to[0]), few: !!more.few, x: more.x, z: more.z }; again(); if (!plan) { aim = null; say('note', 'No way there by train'); return null; }
    if (!leg()) { if (atGoal()) { say('note', 'You are there already'); aim = plan = null; return null; } arrived = false; } if (station !== null && !F) order(); guide(); return plan;
  };
  R.cancel = () => { aim = plan = mine = null; arrived = false; guide(); };

  // ---- what to do now: head and sub are words, goal is a place in the city
  const towards = l => name(net.pats[l.trip.p].stops.at(-1)), secs = t => t < 8 ? 'now' : t < 90 ? `in ${round(t / 5) * 5} s` : `in ${round(t / 60)} min`;
  const doorOf = (i, track, line) => { const S = net.stations[i], a = toStation(S, p.x, p.z, {}); let b = null, d = 1e9; for (const w of doorMarks(net, i, track, line)) { const e = hypot(w.x - a.x, w.z - a.z); if (e < d) { d = e; b = w; } } if (!b) return null; const t = toCity(S, b.x, b.z + b.side * 1.1, {}); return { x: t.x, y: S.y + S.tracks[track].dy + DECK, z: t.z, station: i, side: b.side, mark: b }; };
  R.doorOf = doorOf;
  const ways = (i, k, hall = -1) => { const P = o.plan(i); if (!P) return true; const d = partsOf(P).doors.get(k); return d !== undefined && (hall < 0 || d < 0 || d === hall); }; // can this entrance be walked through, to this hall? Before its plan is there: yes
  const hallHere = () => { const P = station !== null && o.plan(station); if (!P) return -1; const a = toStation(P.frame, p.x, p.z, {}); return partsOf(P).of(a.x, p.y - P.frame.y, a.z); };
  const hallOf = (i, track) => { const P = o.plan(i), n = P ? serves(twin[i]).find(e => e.track === track && e.at === i)?.n : undefined, y = n === undefined ? null : net.stations[twin[i]].platforms[n], k = y ? P.plats.findIndex(q => abs((q.z0 + q.z1 - y.z0 - y.z1) / 2) < 1.5 && abs(q.y - y.dy - DECK) < 0.6) : -1; return k < 0 ? -1 : partsOf(P).plats[k]; };
  const door = (i, g, hall, all) => { let b = null, d = 1e9; for (const j of net.stations) if (twin[j.i] === twin[i]) for (const k of j.entrances) { const e = net.entrances[k], c = hypot(e.x - g.x, e.z - g.z); if ((all || e.enter) && c < d && ways(i, k, hall)) { d = c; b = e; } } return b && { x: b.x, y: ctx.groundY(b.x, b.z), z: b.z, entrance: b.i }; };
  const exitOf = (i, g = aim?.x !== undefined ? aim : p) => door(i, g, hallHere(), true) ?? door(i, g, -1, true); // nearest to where the player wants to go
  const entryOf = (i, track) => { const h = hallOf(i, track); return door(i, p, h) ?? door(i, p, -1) ?? net.stations.filter(s => s.complex === net.stations[i].complex && s.i !== i).map(s => door(s.i, p, -1)).filter(Boolean).sort((a, b) => hypot(a.x - p.x, a.z - p.z) - hypot(b.x - p.x, b.z - p.z))[0] ?? null; }; // no entrance of its own: through its neighbour in the same house
  function guide() {
    const t = R.tell; t.head = t.sub = ''; t.goal = null; t.line = null;
    if (F && inside && F.body.tell) return void Object.assign(t, F.body.tell()); if (R.lead && !F) return void Object.assign(t, R.lead); // bus and cab: their own words
    if (F && inside && F.body.trip) { const b = F.body, l = stops(), k = next(b), end = l.length - 1; t.line = b.line; if (k > end) return; const eta = b.trip.start + legs(net, net.pats[b.trip.p], b.trip.r).arr[k] - T.clock, off = offAt();
      if (off >= 0) { const n = off - k, change = plan.legs.slice(1).find(q => !q.walk); t.head = n > 0 ? (m => `Stay on for ${m} ${m > 1 ? 'stops' : 'stop'}, to ${name(l[off])}`)(n + (b.pos.phase === 1 ? 0 : 1)) : b.pos.phase === 1 ? `Get off here: ${name(l[off])}` : `Next stop is yours: ${name(l[off])}`; t.sub = change ? `then ${net.lines[change.line].show} towards ${towards(change)}` : `then out to the street`; }
      else { t.head = b.pos.phase === 1 ? name(l[k]) : `Next: ${name(l[k])}`; t.sub = b.pos.phase === 1 ? `towards ${name(l[end])}` : `${secs(eta)}, towards ${name(l[end])}`; } return; }
    if (F && !inside && F.body.trip) { const b = F.body, l = stops(), k = min(next(b), l.length - 1); t.line = b.line; t.head = `${b.pos.phase === 1 ? 'At' : 'Next:'} ${name(l[k])}`; t.sub = `On the roof, towards ${name(l.at(-1))}`; return; }
    if (arrived && aim && station !== null) { t.head = `${name(station)}: up to the street`; t.sub = aim.x !== undefined ? aim.name : ''; out(t); return; }
    const l = leg();
    if (aim && !l && plan && station === null && !F) { // the rest is through the streets: to the place itself, or the nearest entrance
      const g = aim.x !== undefined ? { x: aim.x, y: ctx.groundY(aim.x, aim.z), z: aim.z } : door(aim.to[0], p, -1, true);
      if (g && hypot(g.x - p.x, g.z - p.z) < 15) { aim = plan = null; say('note', 'You are there'); return; }
      if (g) { t.head = `Walk to ${aim.name}`; t.sub = `${round(hypot(g.x - p.x, g.z - p.z) / 5) * 5} m`; t.goal = g; return; }
    }
    if (aim && !l && plan) { t.head = `Walk to ${aim.name}`; t.goal = { x: net.stations[aim.to[0]].x, y: net.stations[aim.to[0]].y, z: net.stations[aim.to[0]].z }; const w = plan.legs[0]; if (w && station !== null) link(w.to, t); if (atGoal()) { arrived = true; plan = null; } return; }
    if (!l) { if (station !== null && plat >= 0) { const own = serves(station).filter(e => e.n === plat), c = [...new Set(own.map(e => e.at))].flatMap(i => T.board(i, 6)).filter(c => own.some(e => e.dir === c.dir && e.line === c.line)).sort((a, b) => a.dep - b.dep)[0]; if (c) { t.line = c.line; t.head = `${net.lines[c.line].show} towards ${name(c.last)}`; t.sub = secs(max(0, c.dep - HOLD - T.clock)); } } return; }
    t.line = l.line; const S = net.stations[l.from], track = net.pats[l.trip.p].via[net.pats[l.trip.p].at[l.on]].track, live = mine?.trip && mine.from === l.from, eta = live ? mine.trip.start + legs(net, net.pats[mine.trip.p], mine.trip.r).arr[mine.k] - T.clock : null; t.head = `${net.lines[l.line].show} towards ${towards(l)}`; t.sub = `${l.stops} ${l.stops === 1 ? 'stop' : 'stops'} to ${name(l.to)}${live ? eta <= 0 ? '. The train is here' : `. Train ${secs(eta)}` : ''}`; t.track = track;
    const to = live ? trackOf(mine) : track, h = hallHere(), want = station === twin[l.from] ? hallOf(l.from, to) : -1;
    if (station === twin[l.from] && h >= 0 && want >= 0 && h !== want) { t.sub = 'Other side: up to the street and down again'; out(t, entryOf(l.from, to) ?? p); }
    else if (net.pats[l.trip.p].boat && ctx.ferry && station === null && hypot(S.x - p.x, S.z - p.z) < 250) Object.assign(t, ctx.ferry.guide(l.from));
    else if (station === twin[l.from]) t.goal = doorOf(l.from, to, l.line); else if (station !== null && S.complex === net.stations[station].complex && (linkTo(l.from) || passTo(l.from))) { t.sub = `Through the ${linkTo(l.from) ? 'door' : 'passage'} to ${S.name}`; link(l.from, t); }
    else { const b = entryOf(l.from, track); if (b && station !== null) { t.sub = `First out to the street, then to ${S.name}`; out(t, b, l.from); } else if (b) { t.sub = `Entrance of ${S.name}, ${round(hypot(b.x - p.x, b.z - p.z) / 5) * 5} m`; t.goal = b; } }
  }
  // Without js/ferry.js (the checks in node) the crossing is a short dark, and its time passes
  R.wait = fn => dim(fn, 0.4); R.boat = () => { if (ctx.ferry) return null; const l = leg(), S = l && net.stations[l.from]; return l && net.pats[l.trip.p].boat && !F && !fade && station === null && hypot(S.x - p.x, S.z - p.z) < 100 ? l : null; };
  R.cross = () => { const l = R.boat(); if (!l) return false; dim(() => { const S = net.stations[l.to], e = net.entrances[S.entrances[0]], x = e?.x ?? S.x, z = e?.z ?? S.z; T.skip(l.trip, l.off, 0); set(x, ctx.groundY(x, z) + 0.3, z); good = null; if (aim.to.some(i => i === S.i)) R.cancel(); else again(); guide(); say('place', S.name); }, 0.4); return true; };
  const HOLD = 18, trackOf = g => { const x = net.pats[g.trip.p]; return x.via[x.at[g.k]].track; };
  const doorsHere = () => { const P = o.plan(station), h = hallHere(), g = P && partsOf(P); return P?.lifts.filter(e => e.to !== undefined && (!o.plan(twin[e.to]) || leads(e, station) > 1) && (h < 0 || g.of(e.at.x, e.at.y, e.at.z) === h)) ?? []; }, leads = (e, to) => { const P = o.plan(twin[e.to]); return P ? P.lifts.some(k => k.to !== undefined && twin[k.to] === twin[to]) * 2 + (P.ents.length > 0) : 0; };
  let held = {}; // the way out that was named first: g is what is nearest to the player, and changes as they walk
  function out(t, g, to) { // to the street; a station without stairs of its own: through the door to a neighbour, best one with a door to `to`
    const P = o.plan(station), same = g && held.goal && held.P === P && held.to === to && ways(station, held.goal.entrance, hallHere()); t.goal = same ? held.goal : exitOf(station, g); if (g) held = { P, to, goal: t.goal }; if (t.goal) return; const e = doorsHere().sort((a, b) => leads(b, to) - leads(a, to))[0]; if (!e) return; if (to !== undefined || !t.sub) t.sub = `Through the door to ${name(e.to)}`; link(e.to, t); }
  function passTo(to) { // or the passage on foot to it (data/stations.json): first its near end, then its far one
    const w = net.table?.pass?.find(([a, b]) => twin[a] === twin[station] && twin[b] === twin[to] || twin[b] === twin[station] && twin[a] === twin[to]); if (!w) return null; const L = []; for (let k = 2; k < w.length; k += 3) L.push({ x: w[k], z: w[k + 1], y: w[k + 2] }); if (twin[w[0]] !== twin[station]) L.reverse(); // its ends, and its corner where it has one
    for (let k = L.length - 1; k > 0; k--) { const n = L[k - 1], f = L[k], l = hypot(f.x - n.x, f.z - n.z), s = ((p.x - n.x) * (f.x - n.x) + (p.z - n.z) * (f.z - n.z)) / l; if (s > -1 && s < l + 1 && hypot(p.x - n.x - (f.x - n.x) * s / l, p.z - n.z - (f.z - n.z) * s / l) < 2 && abs(p.y - n.y - (f.y - n.y) * clamp(s / l, 0, 1)) < 1.2) { const m = s > l - 1 && L[k + 1] || f, e = m === f ? 1.5 / l : 0; return { x: m.x + (f.x - n.x) * e, y: m.y, z: m.z + (f.z - n.z) * e, link: to, pass: true }; } }
    return { ...L[0], link: to }; }
  function linkTo(to) { return doorsHere().find(e => twin[e.to] === twin[to]); } // the door to another station of the same house, if it can be reached from here
  function link(to, t) { const P = o.plan(station), d = linkTo(to); if (d) { const w = toCity(P.frame, d.at.x, d.at.z, {}); t.goal = { x: w.x, y: P.frame.y + d.at.y, z: w.z, link: to }; } else t.goal = passTo(to) ?? exitOf(station); }

  // ---- one picture. Called before the hero's own steps.
  let sec = 0, half = 0, away = null;
  // In a moving car, and in a standing one away from its doors, only cars are solid, and in a station only its own halls and tracks: the data lay some stations and tunnels through each other, and some tunnels through passages. Until R.after() the rest is put aside; nothing else runs in between.
  const home = () => station ?? (F?.body.trip && F.body.pos.phase === 1 ? twin[net.pats[F.body.trip.p].stops[F.body.pos.stop]] : null), alien = s => { const m = /^station (\d+)(?:-(\d+))?/.exec(s.key), i = home(); return !!m && (hall && m[2] || +m[1] !== i && +(m[2] ?? -1) !== i && !(!m[2] && ends.has(+m[1]))); };
  const alone = () => { const ride = F && inside && !F.body.fam.open && (F.body.pos.phase !== 1 || abs(toLocal(slots.get(F).P, p, q).z) < F.body.fam.half - 0.4); if (away || !ride && (home() === null || F?.body.fam.open)) return; away = world.sets.splice(0); ends.clear(); for (const w of net.table?.pass ?? []) for (const [a, b, k] of [[w[0], w[1], w.length - 3], [w[1], w[0], 2]]) if (twin[a] === station && hypot(w[k] - p.x, w[k + 1] - p.z) < 8 && abs(w[k + 2] - p.y) < 4) ends.add(twin[b]); /* at the far end of a passage on foot the next station is as solid as this one: they fell between the two */ if (between) { /* the station ahead is as solid as the one behind: they climbed over its end wall on to its roof */ for (const s of away) { const m = /^station (\d+)-(\d+)/.exec(s.key); if (m && (+m[1] === station || +m[2] === station)) ends.add(+m[1]).add(+m[2]); } } for (const s of away) if (ride ? s.list : !alien(s)) world.sets.push(s); };
  R.after = () => { if (!away) return; jam = world.depth(p.x, p.y, p.z); world.sets.length = 0; world.sets.push(...away); away = null; };
  // Round the poles, not through them: the hero's middle keeps BESIDE from each. ponytail: no boxes, which would catch the lens and the feet; the passengers do not know of it
  const roomOf = (car, P) => { // where the lens may be: 0.25 m from the sides, ends and ceiling. null: a cab, a boat
    const f = car.body.fam; if (f.open || f.name === 'cab') return null; const K = car.lens ??= { y0: FLOOR + 1.45, y1: FLOOR + (car.shape ? 1.9 : CEIL - FLOOR - 0.25), up: car.shape ? 1.75 : 1.66, floor: FLOOR, half: car.shape ? 0.3 /* over the aisle, not over a seat back */ : f.half - 0.72 /* clear of the poles at the benches */, aisle: 0.25, side: f.half - 0.34 /* never nearer to the wall than 0.25 m */, wall: f.half, doors: f.doors?.map(d => d.x ?? d) ?? [] }, end = car.shape ? f.H - 0.7 : f.doors.at(-1) + LEAF - 0.15;
    K.P = P; K.ahead = slots.get(car.body.cars?.[car.k - 1])?.P; K.behind = slots.get(car.body.cars?.[car.k + 1])?.P; K.yaw = P.yaw; K.front = !car.shape && !car.front; K.back = !car.shape && !car.back; K.x1 = K.front ? f.H - 0.35 : end; K.x0 = -(K.back ? f.H - 0.35 : end); K.left = car.left ?? 0; K.right = car.right ?? 0;
    K.near = [...polesOf(f).map(({ x, z }) => ({ x, z })), ...(car.body.crew?.people ?? []).filter(p => p.car === car.k).map(p => ({ x: p.x, z: p.z, r: 0.95, stands: !p.spot?.sit }))]; return K; };
  const BESIDE = 0.38; let sinceIn = 0; function poles(dt) {
    sinceIn = F && inside ? sinceIn + dt : 0; if (!F || !inside || R.seat || body.state === 'swing') return; const P = slots.get(F).P, a = toLocal(P, p, r); if (abs(a.y - FLOOR) > 1 || !F.body.fam.doors) return; const fast = hypot(v.x, v.z), most = max(3.4, 8.5 - 20 * sinceIn); if (fast > most && sinceIn > 0.1 && !F.body.fam.open) { v.x *= most / fast; v.z *= most / fast; } // nobody runs up the walls of a car
    for (const g of polesOf(F.body.fam)) { const dx = a.x - g.x, dz = a.z - g.z, d = hypot(dx, dz); if (d > 1.2) continue; const nx = d > 1e-3 ? dx / d : 0, nz = d > 1e-3 ? dz / d : 1, vx = v.x * P.c + v.z * P.s, vz = v.z * P.c - v.x * P.s, to = -vx * nx - vz * nz;
      if (to > 0 && d < BESIDE + 0.06 + to * dt) { const side = vz * nx - vx * nz, k = (to * 0.9 + 0.4) * (abs(side) > 0.05 ? sign(side) : (nx < 0 ? -1 : 1) * (dz < 0 ? -1 : 1)), x = to * nx - nz * k, z = to * nz + nx * k; v.x += x * P.c - z * P.s; v.z += x * P.s + z * P.c; }
      if (d < BESIDE) { const w = atan2(nz, nx); for (let i = 0; i < 24; i++) { // straight out, or where there is room beside it
        const t = w + (i % 2 ? 1 : -1) * ceil(i / 2) * 0.26, x = g.x + cos(t) * BESIDE - a.x, z = g.z + sin(t) * BESIDE - a.z, X = x * P.c - z * P.s, Z = x * P.s + z * P.c; if (i < 23 && world.depth(p.x + X, p.y + 0.05, p.z + Z) > 0.01) continue; if (i === 23) break; p.x += X; p.z += Z; prev.x += X; prev.z += Z; return; } } }
  }
  let deep = false, put = false; const from = { x: NaN }; // put: a door or a lift has set the hero down elsewhere: at once in that station, else its floor is not there for them. Not in the first picture: js/collide.js still takes in solids then
  R.step = dt => { R.after(); put = !F && hypot(p.x - from.x, p.y - from.y, p.z - from.z) > 1 + 1.5 * hypot(v.x, v.y, v.z) * dt; if (put && dt && !wait) { sunk = false; locate(); } Object.assign(from, { x: p.x, y: p.y, z: p.z }); put = false; body.waits = !F && plat >= 0; /* js/physics.js: whoever runs along a train does not go up its side */ body.indoors = !!F && inside || ctx.below?.(p.x, p.z, p.y) !== undefined; /* js/physics.js: no way out through a wall here */ tend(dt); if (dt) poles(dt); jam = null; if (below(p.x, p.z, p.y) !== undefined && ctx.groundY(p.x, p.z) > p.y + 0.35) below.deep = true; if (!below.deep && deep && world.depth(p.x, p.y, p.z) > 0.3) below.deep = true; /* a house that did not count does so again when the hero is out of it: it threw them out by the nearest side */ deep = !!below.deep; /* up to the last step of a stair: the pavement of the map, 0.4 m thick, lies over the mouth of some, and held them there by the head; nor do the houses count on a roof, beside a train or in a tunnel: their floors lie down to 4 m under the street and threw the hero up to 11 m aside */ alone(); };
  const noStation = b => b.trip && !b.fam.open && b.pos.phase === 1 && !o.plan(net.pats[b.trip.p].stops[b.pos.stop]); // it stands where the platform is not built yet: nobody steps out into the earth
  const ajar = (S, side) => { // how far the doors of a side are open: a closing one does not shut on somebody who stands in it
    const { car } = S, k = (side < 0 ? car.left : car.right) ?? 0, f = car.body.fam; if (inside && car.body === F?.body && noStation(car.body)) return 0; if (k >= 0.9 || k < 0.02 || !f.doors) return k; const l = toLocal(S.P, p, q); return abs(l.z * side - f.half) < 0.55 && l.y > 0.5 && l.y < 3 && f.doors.some(d => abs((d.x ?? d) - l.x) < 1.1) ? 1 : k;
  };
  function tend(dt) {
    if (wait) { wait.t += dt; body.v.x = body.v.y = body.v.z = 0; if (o.plan(wait.i) || wait.t > 6) { const { x, y, z } = wait.at, a = o.plan(wait.i) ? world.depth(x, y + 0.05, z) < 0.1 && y - world.floor(x, z, y + 0.1) < 0.5 ? wait.at : spot(wait.i, x, z) ?? wait.at : null; /* the same step of the stairs, if it is still free */ if (a) settle(a); else toStreet(); wait = null; dark(false); } else { p.x = prev.x = wait.at.x; p.y = prev.y = wait.at.y; p.z = prev.z = wait.at.z; } }
    if (fade && (fade.t -= dt) <= 0) { if (fade.fn) { const { fn } = fade; fade.fn = null; fade.t = 0; fn(); } if (!(fade.t < -0.1 && o.ready?.() !== false || fade.t < -2.5)) {} else { fade = null; if (!wait) dark(false); } } // the picture comes back when the place has its houses and people, at most 2.5 s later
    if (back) return void resume(dt);
    if (F) take(F); cars(dt); if (F) carry(dt); for (const S of slots.values()) moveShell(S.set, world, S.P, ajar(S, -1), ajar(S, 1), S.car.body.fam.L);
    if (o.near?.cam) { o.near.cam.on = F && !inside ? slots.get(F).P : null; o.near.cam.soft = [...slots.values()].some(S => { const l = toLocal(S.P, p, q), f = S.car.body.fam; return l.y > 0.5 && l.y < 3 && abs(l.z) < f.half + 2.4 && ajar(S, sign(l.z)) > 0.5 && f.doors?.some(d => abs((d.x ?? d) - l.x) < 1.1); }) ? 2 : +(slots.size > 0); if (!F) o.near.cam.car = null; /* out of it, also while a station is waited for in the dark */ } if (!dt || wait) return; const was = F && inside && F.body.pos.phase === 2 && !F.body.fam.open; /* off a boat one may jump */ let [c, isIn] = which(); if (was && !(c && isIn)) { rescue('hull'); [c, isIn] = which(); } if (c) { if (c !== F || isIn !== inside) { if (inside && !isIn) { inside = false; alight(F.body); } const from = F && F.body !== c.body && slots.get(F), on = (!F || from) && slots.get(c); enter(c, isIn); if (from) along(from, -dt, true); /* over from one train to another: its way back, the new one's on */ if (on) along(on, dt); } } else if (F) { const S = slots.get(F); leave(); along(S, -dt); }
    if (F && inside && F.body.fam.doors && !F.body.fam.open && (body.state === 'climb' || body.state === 'wall') && toLocal(slots.get(F).P, p, q).y > FLOOR + 0.6) { body.place(p.x, p.y, p.z); body.flown = false; } // no way up its walls either: the edge would be that of its roof
    if (F && inside) aboard(); if (half > 0.2 && F && inside && hypot(v.x, v.z) < 2) { const l = toLocal(slots.get(F).P, p, q); F.body.crew?.aside?.(F.k, l.x, l.z); } safety(dt); sink(); if (o.near?.cam) { o.near.cam.seat = !!F && inside && F.body.fam.name === 'cab'; o.near.cam.car = F && inside ? roomOf(F, slots.get(F).P) : null; } if ((half += dt) > 0.25) { half = 0; if (!F) locate(); else if (station !== null && F.body.pos.phase === 2) { station = null; plat = -1; mine = null; } guide(); } if ((sec += dt) > 1) { sec = 0; if (station !== null && !F) order(); }
    if (!F && !fade) for (const S of slots.values()) { const b = S.car.body; if (b.pos.phase !== 1 || !(b.pos.left < 2.6) || !b.trip) continue; const l = toLocal(S.P, p, q); if (l.y > 0.6 && l.y < 2 && abs(l.z) < b.fam.half + 1.3 && b.fam.doors.some(d => abs(d - l.x) < 0.8) && ((l.z > 0 ? S.car.right : S.car.left) > 0.9) && v.x * -S.P.s * sign(l.z) + v.z * S.P.c * sign(l.z) < -0.5) T.hold(b.trip, b.pos.stop, 5); } // walking up to an open door: it stays open
  }
  // The land over a train is no floor, and the river no water, for whoever is in one, even where the tunnel's own boxes are not there yet
  // Nor is the street a floor for whoever is below it and out of every room: beside a train, under the lowest hall, between two stations. They stood up to 18 m higher at once. Now they land on what is solid there, or are lost and set back (safety)
  const DEEP = 0.6, under = a => ctx.groundY(a.x, a.z) > a.y + DEEP, cut = (x, z, y) => { const t = ctx.world.at(x, z), f = t?.pit ? floorOf(t.pit, x - t.x0, z - t.z0) : Infinity; return f < ctx.groundY(x, z) && y > f - 1; }; // cut: over the road of a cutting it is that road
  const below = (x, z, y) => { if (y === Infinity) return own?.(x, z, y); if (F) { const P = slots.get(F)?.P; if (P && abs(x - P.x) < 25 && abs(z - P.z) < 25 && y > P.y - 2.5 && y < P.y + 8) return -200; }
    let u = own?.(x, z, y); if (u > y + DEEP) u = y < ctx.groundY(x, z) - DEEP ? -200 : undefined; /* a stair overhead is no floor either */ return u === undefined && sunk && y < ctx.groundY(x, z) - DEEP && abs(x - p.x) < 25 && abs(z - p.z) < 25 && !cut(x, z, y) ? -200 : u; }; ctx.below = below;
  const sink = () => { const c = o.near?.camera?.position; sunk = under(p) ? !!F && !F.body.fam.open || sunk && !cut(p.x, p.z, p.y) || own?.(p.x, p.z, p.y) !== undefined : sunk && !!c && under(c) && own?.(c.x, c.z, c.y) === undefined; }; // until the lens is out as well
  // A station that came late, or two that lie through each other, may stand in the hero: the solids push out by the nearest side, and that can be metres away. Never in sight: back to where they last stood, in the dark. A ledge that is climbed is no push
  { const { advance } = body; body.advance = (dt, i) => { const { x, y, z } = p, up = body.state === 'climb' || body.state === 'wall', most = 0.6 + 1.5 * hypot(v.x, v.y, v.z) * dt, a = advance(dt, i); if (dt && !wait && !back && (F || sunk || station !== null && abs(y - ctx.groundY(x, z)) > DEEP /* not on the street over it */) && hypot(p.x - x, p.z - z) + (up ? max(0, abs(p.y - y) - 1.4) : abs(p.y - y)) > most) { p.x = x; p.y = y; p.z = z; R.after(); /* first all solids back: a train that is taken in now would lie over those put aside */ rescue('wall'); } return a; }; }
  world.here = (x, z) => !wait && !back && (!!F || ctx.below(x, z, p.y) !== undefined || here0(x, z));

  // ---- leaving the page and coming back
  let back = null;
  R.state = () => ({ v: 1, at: { x: p.x, y: p.y, z: p.z }, transit: T.state(), aim, station, arrived, ...F && inside && F.body.trip && { trip: F.body.trip.id, car: F.k, local: toLocal(slots.get(F).P, p, {}), yaw: wrap((o.near?.cam?.yaw ?? 0) + slots.get(F).P.yaw) } });
  R.restore = s => {
    if (s?.v !== 1 || !Number.isFinite(s.at?.x) || !T.restore(s.transit)) return false; F = null; inside = false; for (const c of [...slots.keys()]) give(c); aim = s.aim ?? null; station = null; arrived = !!s.arrived; mine = null; told = null; good = null; plan = null;
    if (s.trip) { const trip = T.moved.get(s.trip) ?? T.trains().find(t => t.id === s.trip); if (!trip) { set(s.at.x, s.at.y, s.at.z); count(R.rescues, 'gone', 'platform'); toPlatform(); return true; } dark(true); T.riding = s.trip; back = { ...s, t: 0 }; resume(0); } else { (s.station === null ? set : (x, y, z) => settle({ x, y, z }))(s.at.x, s.at.y, s.at.z); if (s.station !== null && !o.plan(s.station)) { dark(true); wait = { i: s.station, t: 0, at: s.at }; } }
    return true;
  };
  function resume(dt) { // the train is there once its owner has seen that the hero is near it
    const trip = T.moved.get(back.trip) ?? T.trains().find(t => t.id === back.trip), b = o.list().find(b => b.trip.id === back.trip), g = R.guests.find(c => c.body.trip?.id === back.trip); back.t += dt;
    if (g || b && runs(b) && b.cars[back.car]?.m.elements[5]) { const s = back, S = take(g ?? b.cars[s.car]); back = null; poseOf(S.car, dt, S.P); toWorld(S.P, s.local, r); set(r.x, r.y + 0.005, r.z); F = S.car; inside = true; if (o.near?.cam && s.yaw !== undefined) o.near.cam.yaw = wrap(s.yaw - S.P.yaw); again(); moveShell(S.set, world, S.P, S.car.left, S.car.right, S.car.body.fam.L); dark(false); return; }
    if (!trip || back.t > 8) { back = null; T.riding = null; count(R.rescues, 'gone', 'platform'); toPlatform(); if (!wait) dark(false); return; }
    if (net.pats[trip.p].boat) { p.x = prev.x = back.at.x; p.y = prev.y = back.at.y; p.z = prev.z = back.at.z; v.x = v.y = v.z = 0; return; }
    const x = net.pats[trip.p], a = posOf(net, trip, T.clock, m), c = carAt(net, x, a.s ?? 0, back.car, net.lines[x.line].cars, net.lines[x.line].car, {}); p.x = prev.x = c.x; p.y = prev.y = c.y + FLOOR; p.z = prev.z = c.z; v.x = v.y = v.z = 0;
  }
  R.rescue = rescue; R.toPlatform = toPlatform; R.putIn = putIn; R.spot = spot; R.slots = slots;
  return R;
}

// ---- The page -----------------------------------------------------------------------------------------------------------------
const STORE = 'gridlight.ride', CSS = `#ride { position: fixed; inset: 0; pointer-events: none; z-index: 1; font-size: 14px; }
#ride > :is(p, button) { position: absolute; left: 50%; transform: translateX(-50%); margin: 0; padding: 6px 14px; border-radius: 6px; background: var(--panel); color: var(--ink); text-align: center; width: max-content; max-width: min(calc(100% - 24px), 460px); box-sizing: border-box; }
#ride [hidden], .within #play-hint { display: none; } #ride-way { top: max(14px, env(safe-area-inset-top)); } #ride-way b { display: block; font-size: 17px; } #ride-way span { opacity: .85; }
#ride-news { top: calc(max(14px, env(safe-area-inset-top)) + 66px); transition: opacity .4s; } #ride-ask { bottom: calc(max(16px, env(safe-area-inset-bottom)) + 88px); pointer-events: auto; font: inherit; border: 1px solid var(--lamp); }
#ride-ask kbd, #ride-skip kbd { font: inherit; color: var(--lamp); font-weight: 700; } #ride-skip { bottom: calc(max(16px, env(safe-area-inset-bottom)) + 134px); pointer-events: auto; font: inherit; border: 0; touch-action: none; }
#ride-mark { position: absolute; left: 0; top: 0; width: 14px; height: 14px; margin: -7px; background: var(--lamp); border: 2px solid #1b1408; } #ride-mark i { position: absolute; left: 18px; top: 18px; rotate: -45deg; font: 600 12px/1 system-ui; color: var(--ink); text-shadow: 0 1px 3px #000; white-space: nowrap; transform-origin: 0 0; }
#ride-veil { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity .35s; }
#ride-call { width: min(420px, calc(100% - 24px)); max-height: 80vh; border: 0; border-radius: 10px; background: rgb(16 20 28 / .95); color: var(--ink); padding: 18px; } #ride-call h2 { margin: 0 0 10px; font-size: 18px; } #ride-call input[type=search] { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 8px; }
#ride-call ul { list-style: none; margin: 10px 0; padding: 0; max-height: 42vh; overflow: auto; } #ride-call li button { width: 100%; text-align: left; margin: 2px 0; } #ride-call li small { display: block; opacity: .8; }`;

export function install(ctx) { start(ctx).catch(e => console.error('[ride.js] start:', e)); }
async function start(ctx) {
  const sky = [ctx.hour, ctx.season, ctx.weather].join(), T = await attach(ctx); if (!T) return; let last = null; try { last = JSON.parse(localStorage.getItem(STORE)); } catch {} if (Number.isFinite(last?.at?.x)) ctx.world.want(last.at.x, last.at.z, 300); const { THREE, camera } = ctx, player = ctx.player, { net } = T; if (!player) return;
  const make = (tag, id, more = {}) => Object.assign(document.createElement(tag), { id, ...more }), root = make('div', 'ride', { hidden: true }), wayBox = make('p', 'ride-way', { hidden: true }), news = make('p', 'ride-news'), ask = make('button', 'ride-ask', { type: 'button', hidden: true }), skip = make('button', 'ride-skip', { type: 'button', hidden: true }), mark = make('div', 'ride-mark', { hidden: true }), veil = make('div', 'ride-veil'), panel = make('dialog', 'ride-call');
  news.style.opacity = 0; news.setAttribute('role', 'status'); mark.append(document.createElement('i')); root.append(veil, mark, wayBox, news, skip, ask); document.head.append(make('style', '', { textContent: CSS })); document.body.append(root, panel);
  const coarse = matchMedia('(pointer: coarse)'), keyName = a => coarse.matches ? a === 'skip' ? 'Button' : '' : (player.code(a) ?? '').replace(/^Key|^Digit/, ''), put = (el, s) => { if (el.dataset.s !== s) { el.dataset.s = s; el.textContent = ''; const [a, ...b] = s.split('|'); if (el === wayBox) { el.append(Object.assign(document.createElement('b'), { textContent: a }), Object.assign(document.createElement('span'), { textContent: b.join('|') })); } else { const k = document.createElement('kbd'); k.textContent = a; el.append(k, ' ' + b.join('|')); } } };

  // ---- ctx.prompt(text, action, fn, far) -> id: one line over the hint, the nearest wins. While one shows, the key means `use`
  const asks = new Map(), heldNow = new Set(); let ids = 0, top = null, R = null, calm = 0, spoke = 0, holding = 0; const skips = () => R && (R.trip || R.inside && R.frame.body.skip);
  const prompt = ctx.prompt = (text, action = 'use', fn = null, far = 0) => { asks.set(++ids, { text, action, fn, far }); return ids; };
  prompt.clear = id => { asks.delete(id); }; const shares = () => player.code('use') === player.code('cable');
  prompt.take = a => { // true: the press is ours
    if (a === 'skip') { if (!skips()) return false; if (!heldNow.has(a)) { heldNow.add(a); holding = 0.001; } return true; } if (a !== 'use' && !(a === 'cable' && shares())) return false; if (heldNow.has(a)) return true;
    if (!top || !(R?.seat || R?.frame || player.body?.state === 'ground')) return a === 'use' && !shares(); heldNow.add(a); top.fn?.(); return true; };
  prompt.free = a => { heldNow.delete(a); if (a === 'skip') holding = 0; };
  ask.onclick = () => top?.fn?.(); skip.onpointerdown = () => { holding = 0.001; }; skip.onpointerup = skip.onpointerleave = skip.onpointercancel = () => { holding = 0; };

  // ---- Call a train
  let target = null, typed = ''; const box = make('input', '', { type: 'search', placeholder: 'Where to? A station', autocomplete: 'off' }), list = document.createElement('ul'), few = make('input', '', { type: 'checkbox' }), label = document.createElement('label'), off = make('button', '', { type: 'button', textContent: 'Forget the trip' }), shut = make('button', '', { type: 'button', textContent: 'Close' }), title = make('h2', 'ride-title', { textContent: 'Call a train' });
  box.setAttribute('aria-label', 'Destination'); panel.setAttribute('aria-labelledby', 'ride-title'); label.append(few, ' Fewest changes'); panel.append(title, box, list, label, off, ' ', shut);
  const from = () => R.station !== null ? [R.station] : nearest(net, player.pos.x, player.pos.z, 1).map(e => e.station);
  function offer() { // what the words find, with the way there; nothing typed: where this platform's trains go
    list.textContent = ''; const hits = box.value.trim() ? find(net, box.value, 7) : R.station === null ? [] : [...new Set(T.board(R.station, 12).map(c => c.last))].slice(0, 7).map(i => ({ stations: net.complexes.find(l => l.includes(i)), name: net.stations[i].name }));
    for (const h of hits) { const plan = R.trip ? null : T.plan(from(), h.stations, { few: few.checked }), legs = plan?.legs.filter(l => !l.walk) ?? [], b = make('button', '', { type: 'button' }), s = document.createElement('small'), lines = [...new Set(h.stations.flatMap(i => net.stations[i].lines))].map(i => net.lines[i].show); b.textContent = h.name + (lines.length ? `  ${[...new Set(lines)].join(' ')}` : ''); s.textContent = legs.length ? `${legs.map(l => net.lines[l.line].show).join(', then ')}. ${max(1, round((plan.arrive - T.clock) / 60))} min, ${legs.length === 1 ? 'no change' : `${legs.length - 1} ${legs.length === 2 ? 'change' : 'changes'}`}` : ''; b.append(s); b.onclick = () => { close(); R.call(h.stations, { name: h.name, few: few.checked }); }; const li = document.createElement('li'); li.append(b); list.append(li); }
    if (box.value.trim() && !hits.length) list.textContent = 'No station of that name.'; }
  const open = () => { if (panel.open || !R) return; player.overlay(true); off.hidden = !R.aim; box.value = typed = ''; heldNow.clear(); /* its key is let go in the panel */ panel.showModal(); box.focus(); offer(); }, close = () => { if (panel.open) panel.close(); };
  panel.onclose = () => player.overlay(false); box.oninput = few.onchange = offer; shut.onclick = close; off.onclick = () => { R.cancel(); follow(); close(); }; panel.onkeydown = e => { e.stopPropagation(); if (!e.repeat) typed = e.code; else if (e.code !== typed) e.preventDefault(); /* a key still held from walking */ if (e.key === 'Enter' && e.target === box) list.querySelector('button')?.click(); }; panel.onkeyup = e => e.stopPropagation();
  function toPlace(w) { // the button on the place card of the big map: any place or station
    if (!R || !player.body) return; const id = w.kind === 'station' ? net.stations[w.id] : null, near = id ? { station: id.i } : nearest(net, w.x, w.z, 1)[0]; if (!near) return tell('note', 'No station near there');
    const to = net.complexes.find(l => l.includes(near.station)); ctx.bigmap.close(); if (R.call(to, { name: w.name ?? ctx.cityMap?.placeName(w.x, w.z) ?? net.stations[near.station].name, x: w.x, z: w.z, few: few.checked })) follow();
  }
  ctx.bigmap?.action('train', toPlace);
  // The waypoint of the maps: the entrance to walk to, and after the last train the place itself. One set by the player is left alone while there is no trip.
  let ours = null;
  function follow() {
    const M = ctx.bigmap, g = R.tell.goal; if (!M) return;
    if (R.aim && !R.arrived && R.station === null && !R.trip && g?.entrance !== undefined) { if (ours?.entrance !== g.entrance || !M.waypoint) M.waypoint = ours = { x: g.x, z: g.z, name: R.tell.sub, entrance: g.entrance }; }
    else if (ours) { if (M.waypoint === ours) M.waypoint = null; ours = null; }
    if (R.reached) { const { x, z, name } = R.reached; R.reached = null; if (x !== undefined && !M.waypoint) M.waypoint = { x, z, name }; }
  }


  // ---- a seat, and a hand on the pole. Both hold the body where it is; any key to move lets go
  const eye = new THREE.Vector3(), v3 = Array.from({ length: 6 }, () => new THREE.Vector3()), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), l = {}, w = {}; let sit = 0, arm = 0, bones = null, pushing = 0, wedge = 0, px = 0, pz = 0, asksFor = '';
  const seats = f => f.seats ??= benches(f).flatMap(([x, n, end]) => [-1, 1].flatMap(s => Array.from({ length: n }, (_, i) => ({ x: x + (i - (n - 1) / 2) * 0.46, z: s * (f.half - 0.36), end, side: s }))));
  const rise = () => { const s = R.seat; R.seat = null; if (s?.kind === 'seat') player.rig && (player.rig.hidden = false); };
  function hold(kind, x, z, side = 0, at = null) { R.seat = { kind, x, z, side, at, car: R.frame, sat: 0 }; if (kind === 'seat') { const c = player.cam, P = R.pose; c.yaw = at?.yaw !== undefined ? wrap(atan2(-cos(P.yaw + at.yaw), -sin(P.yaw + at.yaw))) : wrap(atan2(-(side * P.s), side * P.c)); c.pitch = 0; } } // looking across the car, out of the window over there
  function near() { // the best thing to do here
    const f = R.frame.body.fam, a = toLocal(R.pose, player.body.p, l), out = []; if (!f.doors && !f.seats || abs(a.y - FLOOR) > 0.6) return out; const taken = R.frame.body.crew?.people ?? [];
    for (const s of seats(f)) { const d = hypot(s.x - a.x, s.z - a.z); if (d < 2 && !(s.end && (s.end > 0 ? R.frame.front : R.frame.back)) && !taken.some(p => p.car === R.frame.k && hypot(p.x - s.x, p.z - s.z) < 0.4)) out.push([d, 'Sit down', () => hold('seat', s.x, s.z - s.side * 0.59, s.side, s)]); }
    for (const q of polesOf(f)) { const d = hypot(q.x - a.x, q.z - a.z); if (d < 1) out.push([d + 0.15, 'Hold on to the pole', () => { const k = max(d, 0.1), r = 0.38; hold('pole', q.x + (a.x - q.x) / k * r, q.z + (a.z - q.z) / k * r, 0, { ...q }); }]); }
    return out.sort((x, y) => x[0] - y[0]);
  }
  let mine = 0; const say = (text, fn) => { const s = text ?? ''; if (s === asksFor) { const e = asks.get(mine); if (e) e.fn = fn; return; } prompt.clear(mine); asksFor = s; mine = text ? prompt(text, 'use', fn, 1) : 0; };
  let waits = 0; // seconds in front of the entrance that the way leads to
  function choices() {
    const b = player.body; if (R.busy || panel.open) return say(null);
    if (R.seat && R.frame?.body.fam.name === 'cab') return say(null); // js/cab.js asks there: only the door leads out
    if (R.seat) return say(R.seat.kind === 'seat' ? 'Stand up' : 'Let go', rise);
    if (wedge > 5) return say('Back to the platform', () => { wedge = 0; R.rescue('asked'); });
    if (R.frame && R.inside && b.state === 'ground') { const n = near()[0]; return n ? say(n[1], n[2]) : say(null); }
    if (R.boat()) return say('Take the ferry', R.cross);
    const g = R.tell.goal, e = !R.frame && R.station === null && g?.entrance !== undefined && hypot(g.x - b.p.x, g.z - b.p.z) < 4; waits = e ? waits + 0.12 : 0; if (waits > 15) return say('Go in here', () => { waits = 0; R.goIn(net.entrances[g.entrance].station); });
    const way = R.aim && R.plan?.legs.find(l => !l.walk), ours = t => !way || net.pats[t.p].line === way.line && net.pats[t.p].dir === net.pats[way.trip.p].dir, c = !R.frame && R.station !== null && !(R.aim && !way) && [...R.slots.values()].find(S => { const c = S.car, a = toLocal(S.P, b.p, l); return c.body.trip && !c.body.fam.open && c.body.pos.phase === 1 && ours(c.body.trip) && max(c.left ?? 0, c.right ?? 0) > 0.5 && abs(a.x) < c.body.fam.L / 2 && abs(a.z) < c.body.fam.half + 4 && a.y > 0.5; })?.car; if (c) return say('Get in', () => R.fade(() => R.putIn(c)));
    if (!R.frame && R.station !== null && b.state === 'ground' && R.platform >= 0) return say(R.aim ? 'Change the destination' : 'Call a train', open); say(null);
  }

  // ---- on with the frame
  const frame = player.frame, pose = player.pose; let saved = 0, ready = false, cost = 0, stood = null; // stood: the last place on foot
  const kinds = { stop: 6, place: 3, note: 5 }, tell = (kind, text) => { news.textContent = text; news.style.opacity = 1; spoke = kinds[kind] ?? 4; };
  function begin() {
    const { body, world, cam } = player, near = { cam, camera, get rig() { return player.rig; } };
    R = ctx.ride = makeRide({ ctx, T, world, body, input: player.input, near, list: () => ctx.trains?.list ?? [], plan: i => ctx.underground?.plan(i), ready: () => (ctx.buried || ctx.world.ready(body.p.x, body.p.z)) && ctx.crowd?.ready?.() !== false, say: tell, dark: on => { veil.style.opacity = on ? 1 : 0; if (on) R.seat && rise(); }, event: (t, k, info) => ctx.play(t, k, body.p.x, body.p.y, body.p.z, info) });
    if (!new URLSearchParams(location.search).has('fresh')) { const s = last; if (s?.at && (!s.trip || Date.now() - s.time < 864e5)) try { if (!/[?&](hour|season|weather)=/.test(location.search) && [ctx.hour, ctx.season, ctx.weather].join() === sky && s.weather) { if (abs(s.hour - ctx.hour) > 0.01) ctx.setHour(s.hour, true); ctx.setSeason(s.season); ctx.setWeather(s.weather); } /* what was picked before play stays */ stood = s.at; if (s.trip) R.restore(s); else R.fade(() => { R.restore({ ...s, transit: T.state() }); if (Number.isFinite(s.look)) cam.yaw = s.look; }, 0); } catch (e) { console.warn('ride: could not go back to the saved ride', e); } }
  }
  const keep = () => { const s = R.state(); if (!s.trip && s.station === null && stood) s.at = stood; localStorage.setItem(STORE, JSON.stringify({ ...s, time: Date.now(), look: player.cam.yaw, hour: ctx.hour, season: ctx.season, weather: ctx.weather })); };
  addEventListener('pagehide', () => { if (R && ready) keep(); });
  player.frame = dt => {
    if (!R) { frame(dt); if (player.body && ctx.trains) begin(); return; } ready = true; const t0 = performance.now(), { body, input } = player, S = R.seat;
    R.step(dt); if (S && (R.frame !== S.car || !R.inside)) rise(); cost += (performance.now() - t0 - cost) * 0.05; R.cost = cost; frame(dt); R.after(); const { p, prev, v } = body;
    if (R.seat) { const S = R.seat, go = hypot(input.x, input.z) > 0.3 || input.jump; /* a pad is read in frame(): it may have sat down just now */ S.sat += dt; if (go && S.sat > 0.6) rise(); else { toWorld(R.pose, { x: S.x, y: S.at?.y ?? FLOOR + 0.002, z: S.z }, w); p.x = prev.x = w.x; p.y = prev.y = w.y; p.z = prev.z = w.z; v.x = v.y = v.z = 0; } }
    const on = R.seat?.kind === 'seat' ? 1 : 0; player.cam.sits = !!on; sit += (on - sit) * (1 - Math.exp(-dt * 7)); if (abs(on - sit) < 0.002) sit = on;
    if (sit > 0) { if (R.seat) { const s = R.seat.at; R.eye = { x: s.x, y: s.eye ?? FLOOR + 1.17, z: s.z - s.side * 0.12 }; } if (R.frame && R.eye) { toWorld(R.pose, R.eye, w); camera.position.lerp(eye.set(w.x, w.y, w.z), sit); } }
    if (R.inside ? camera.near !== 0.1 : false) { camera.near = 0.1; camera.updateProjectionMatrix(); } // a cab has no room of its own for the lens
    const push = hypot(input.x, input.z) > 0.3 && !R.seat, mx = p.x - px, mz = p.z - pz; if (push && !R.frame && (R.station !== null || ctx.below(p.x, p.z, p.y) !== undefined)) { if (hypot(mx, mz) > 0.5) { px = p.x; pz = p.z; wedge = 0; } else wedge += dt; } else { px = p.x; pz = p.z; if (!push && wedge < 5) wedge = 0; }
    if (holding > 0 && skips()) { holding += dt; if (holding > 0.35) { holding = 0; R.skip(); } }
    if ((calm += dt) > 0.12) { calm = 0; choices(); draw(); follow(); } if (spoke > 0 && (spoke -= dt) <= 0) news.style.opacity = 0; if ((saved += dt) > 5) { saved = 0; if (body.state === 'ground' && !R.frame && !R.busy) stood = { x: p.x, y: p.y, z: p.z }; try { keep(); } catch {} }
    point();
  };
  function draw() {
    document.body.classList.toggle('within', !!R && (R.station !== null || R.inside || !!ctx.dry) || !ask.hidden); top = null; for (const e of asks.values()) if (e.action === 'use' && (!top || e.far < top.far)) top = e; if (ask.hidden = !top) {} else put(ask, `${keyName('use')}|${top.text}`);
    const t = R.tell; if (!(wayBox.hidden = !t.head)) put(wayBox, `${t.head}|${t.sub}`); const trip = skips(); skip.hidden = !trip || R.busy; if (!skip.hidden) put(skip, `${keyName('skip')}|${R.frame.body.skipText ?? `held: on to ${R.plan?.legs[0]?.aboard ? 'your stop' : 'the next stop'}`}`);
  }
  function point() { // where to go, in the world
    const g = R.tell.goal; if (mark.hidden = !g || panel.open) return; eye.set(g.x, g.y + 1.9, g.z); const d = eye.distanceTo(player.pos); camera.updateMatrixWorld(); ctx.rel(eye, eye); eye.applyMatrix4(camera.matrixWorldInverse); const behind = eye.z > -0.1; eye.applyMatrix4(camera.projectionMatrix); let x = behind ? -eye.x : eye.x, y = behind ? -1 : eye.y; const k = max(abs(x) / 0.94, abs(y) / 0.86, 1e-6); if (behind || k > 1) { x /= k; y /= k; }
    mark.style.transform = `translate(${((x + 1) / 2 * innerWidth).toFixed(1)}px, ${((1 - y) / 2 * innerHeight).toFixed(1)}px) rotate(45deg)`; mark.firstChild.textContent = `${round(d)} m`;
  }
  // The arm that holds the pole: two bones turned after the clips, elbow down and out
  const aim = (b, from, to, k) => { qa.setFromUnitVectors(from.normalize(), to.normalize()); b.parent.getWorldQuaternion(qb); const q = qb.clone().invert().multiply(qa).multiply(qb); b.quaternion.premultiply(new THREE.Quaternion().slerp(q, k)); b.updateWorldMatrix(false, true); };
  const car = { x: 0, z: 0, most: 0 };
  player.pose = dt => {
    { const g = player.rig, b = R?.inside && R.frame?.body; if (g) g.aboard = b && !b.fam.open ? car : null; if (b) { const P = R.pose, a = b.pos.a ?? 0; car.x = P.c * a; car.z = P.s * a; car.most = R.seat ? 0.044 : 0.078; } } // how it sways: js/player.js
    pose(dt); const o = ctx.avatar?.object3D; if (!R || !o) return; if (sit > 0.35) o.visible = false; const S = R.seat, on = S?.kind === 'pole'; arm += ((on ? 1 : 0) - arm) * (1 - Math.exp(-dt * 8)); if (arm < 0.02 || !on) return;
    if (bones?.root !== o) { bones = { root: o }; o.traverse(b => { if (b.isBone) bones[b.name.replace(/\./g, '')] = b; }); } const [A, B, C, G, D, E] = v3, at = toWorld(R.pose, { x: S.at.x, y: FLOOR + 1.32, z: S.at.z }, w), rig = player.rig; G.set(at.x - ctx.origin.x, at.y, at.z - ctx.origin.z); if (rig) rig.yaw = atan2(at.x - player.pos.x, at.z - player.pos.z) + 0.9; /* beside it, the pole at the right hand */
    const U = bones.upperarmR, L = bones.forearmR, H = bones.handR; if (!U || !L || !H) return; o.updateWorldMatrix(true, true);
    U.getWorldPosition(A); L.getWorldPosition(B); H.getWorldPosition(C); const a = A.distanceTo(B), b = B.distanceTo(C), d = min(A.distanceTo(G), (a + b) * 0.985); D.copy(G).sub(A).normalize(); const k = (a * a + d * d - b * b) / (2 * d), h = Math.sqrt(max(0, a * a - k * k)); E.set(0, -1, 0).addScaledVector(D, D.y).normalize(); E.multiplyScalar(h).addScaledVector(D, k); // to the elbow
    aim(U, B.sub(A), E, arm); L.getWorldPosition(B); H.getWorldPosition(C); aim(L, C.sub(B), D.copy(G).sub(B), arm);
  };
  ctx.onUpdate(() => { root.hidden = ctx.view.mode !== 'play'; });
}
