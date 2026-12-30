// Trains: car bodies, their insides, doors, the people who ride and wait, their sound. Where a train is comes from transit.js alone; this file steps that clock.
// Our own design throughout: no agency's logo, bullet, livery, lettering, strip map, chime or wording. Line letters and stop names are facts. Plan: plan/transit.md 5.1, 5.2.
// Car space: metres, +x ahead, y over the rail top, +z to the right. Everything above "Shapes" is pure: tools/check-trains.mjs runs it in node.
//   ctx.trains = { list: [body], heads, places, body(trip id), solids(fam, car) }
//   body = { trip, line, fam, n, pos (posOf), cars: [{ x, y, z, yaw, pitch, roll, vx, vy, vz, yawRate, front, back, left, right, m }] }   front, back: a cab stands there; left (-z), right: how far the doors are open, 0..1; m: matrix, true coordinates
import { attach, posOf, carAt, pathAt, way, headingAt } from './transit.js';
import { toStation } from './stationplan.js';
import { makeHall } from './halls.js';
import { STATION_GLSL } from './lamplight.js';

const { min, max, abs, floor, round, sin, cos, sign, PI, atan2 } = Math, TAU = 2 * PI, INF = 1e9 + 0.5; // INF is no whole number, and the fields below start as -0: V8 then keeps them as doubles from the start, and code that is optimised once stays so
const hypot = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z); // Math.hypot boxes its numbers: 2 KB a frame
const sorted = (l, n) => { for (let i = 1; i < n; i++) { const c = l[i], k = c.rank; let j = i; for (; j && l[j - 1].rank > k; j--) l[j] = l[j - 1]; l[j] = c; } }; // nearest first, in place: sort() copies the list and boxes what it compares
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, step = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
const hash = n => { n = sin(n * 127.1 + 311.7) * 43758.5453; return n - floor(n); }, num = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 99991; return h; };

// ---------------------------------------------------------------- Sizes
const GAP = 0.28, FLOOR = 1.12, SILL = 0.075, LEAF = 0.65, POCKET = 0.7, WALL = 0.09, HEAD = 2.98, CEIL = 3.2, SEAT = 0.46; // half the space between bodies; floor; door sill beyond the wall; half a doorway; what a leaf slides into; wall; door head; ceiling; one seat
const family = (name, L, half, doors) => ({ name, L, H: L / 2 - GAP, half, doors, pitch: doors[1] - doors[0], doorWidth: 2 * LEAF, floor: FLOOR, sill: half + SILL, top: 3.65, bogie: L * 0.35 });
export const FAMILY = { narrow: family('narrow', 15.6, 1.325, [-5.2, 0, 5.2]), wide: family('wide', 18.4, 1.5, [-6.9, -2.3, 2.3, 6.9]) };
export const PLATFORM = 1.10, DOORS = { 15.6: FAMILY.narrow.doors, 18.4: FAMILY.wide.doors };
export const familyOf = (net, line) => net.lines[line].car < 17 ? FAMILY.narrow : FAMILY.wide;
export const carsAt = (net, line, station) => min(net.lines[line].cars, net.stations[station].cars);
const FACES = 2.3; // a platform whose edge is nearer than this to the middle of a track belongs to it
/** Where doors come to stand: [{ x, z, side, width, car, door, line }], station frame, z on the edge of the platform, side: which way the platform lies from the track. */
export function doorMarks(net, station, track, line) {
  const S = net.stations[station], t = S.tracks[track], out = [];
  if (line === undefined) { const c = S.calls.find(([p, k]) => net.pats[p].via[net.pats[p].at[k]].track === track); if (!c) return out; line = net.pats[c[0]].line; }
  if (!net.lines[line].car) return out; // the ferry
  const f = familyOf(net, line), n = carsAt(net, line, station), p = net.pats.find(p => p.line === line && p.at.some(j => p.via[j].station === station && p.via[j].track === track)) ?? net.pats.find(p => p.at.some(j => p.via[j].station === station && p.via[j].track === track)); if (!p) return out;
  const w = way(net, p).at[p.at.find(j => p.via[j].station === station && p.via[j].track === track)], o = {}; // where the cars of a standing train are, bends and all
  for (const q of S.platforms) for (const [z, side] of [[q.z0, 1], [q.z1, -1]]) if (abs(z - t.z) < FACES && (z - t.z) * side > 0)
    for (let c = 0; c < n; c++) { carAt(net, p, w.s, c, n, f.L, o); for (let d = 0; d < f.doors.length; d++) { const e = f.doors[d], sill = side * w.way * f.sill, X = o.x + cos(o.yaw) * e - sin(o.yaw) * sill, Z = o.z + sin(o.yaw) * e + cos(o.yaw) * sill; out.push({ x: toStation(S, X, Z).x, z, side, width: f.doorWidth, car: c, door: d, line }); } }
  return out;
}
const CAB = f => f.doors.at(-1) + LEAF + 0.1, ROOF = f => [[-f.H * 0.55, 2.7, 1.5], [f.H * 0.55, 2.7, 1.5], [0, 0.9, 0.7]]; // where the cab begins; roof units: x, length, width
// Benches along the walls between the doors: [x of the middle, seats, end]. end 1 or -1: only where no cab stands
export const benches = f => f.benches ??= [...f.doors.slice(1).map((d, i) => [(d + f.doors[i]) / 2, floor((f.pitch - 2 * LEAF - 0.36) / SEAT), 0]), ...[1, -1].map(e => [e * (f.H - 0.14 - SEAT), 2, e])];
const poles = f => benches(f).filter(b => !b[2]).flatMap(([x]) => [x - 0.62, x + 0.62]);
const spots = f => f.spots ??= [
  ...benches(f).flatMap(([x, n, end]) => [-1, 1].flatMap(s => Array.from({ length: n }, (_, i) => ({ x: x + (i - (n - 1) / 2) * SEAT, z: s * (f.half - WALL - 0.27), yaw: s > 0 ? PI : 0, end, sit: true })))),
  ...poles(f).flatMap((x, i) => [0, 1, 2].map(k => { const a = i * 0.9 + k * TAU / 3 + 0.4, X = x + 0.46 * cos(a), Z = 0.42 * sin(a); return { x: X, z: Z, yaw: atan2(x - X, -Z), end: 0, pole: true }; })),
  ...f.doors.flatMap(x => [-1, 1].map(s => ({ x: x + s * 0.24, z: -s * 0.18, yaw: s * PI / 2, end: 0, strap: true })))];

/** Solid parts of a car in its own space, for whoever lets the hero ride. inside, roof: boxes { x, z, w, d, y0, y1 }; posts { x, z, r, y0, y1 }; doors { x, z, side, width, y0, y1 }. */
export function solids(f, car) {
  const inside = [], roof = [], box = (x0, x1, z0, z1, y0, y1, to = inside) => to.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: abs(x1 - x0), d: abs(z1 - z0), y0, y1 }), E = f.L / 2, h = f.half, hi = h - WALL;
  box(-E, E, -h, h, 0.9, FLOOR); box(-E, E, -h, h, CEIL + 0.15, 3.45); /* 15 cm higher than it looks: one can stand on a seat */
  for (const s of [-1, 1]) {
    const shut = (s < 0 ? car.left : car.right) < 0.9; let x = -f.H;
    for (const d of f.doors) { box(x, d - LEAF, s * hi, s * h, 0.92, CEIL); box(d - LEAF, d + LEAF, s * hi, s * h, HEAD, CEIL); if (shut) box(d - LEAF, d + LEAF, s * hi, s * h, FLOOR, HEAD); x = d + LEAF; }
    box(x, f.H, s * hi, s * h, 0.92, CEIL);
    for (const [x, n, e] of benches(f)) if (!e || !(e > 0 ? car.front : car.back)) box(x - n * SEAT / 2, x + n * SEAT / 2, s * hi, s * (hi - 0.5), FLOOR, FLOOR + 0.45);
    for (const e of [-1, 1]) box(e * (f.H - 0.1), e * E, s * 0.5, s * h, FLOOR, CEIL); // beside the gangway
  }
  for (const e of [-1, 1]) if (e > 0 ? car.front : car.back) box(e * CAB(f), e * f.H, -h, h, FLOOR, CEIL);
  box(-f.H, f.H, -h * 0.86, h * 0.86, CEIL + 0.15, 3.48, roof); for (const [x, w, d] of ROOF(f)) box(x - w / 2, x + w / 2, -d / 2, d / 2, 3.4, f.top, roof);
  return { inside, roof, posts: poles(f).map(x => ({ x, z: 0, r: 0.018, y0: FLOOR, y1: CEIL })), doors: f.doors.flatMap(x => [-1, 1].map(side => ({ x, z: side * h, side, width: f.doorWidth, y0: FLOOR, y1: HEAD }))) };
}

// ---------------------------------------------------------------- People
// How full a car is, 0..1: two rush hours on working days, one broad hill at the weekend. ponytail: an estimate by hour, not a count of real riders.
export const crowding = (h, weekend) => { const hill = (m, w) => Math.exp(-(((h - m) / w) ** 2)); return clamp(weekend ? 0.08 + 0.42 * hill(15, 5) + 0.12 * hill(22, 2.5) : 0.07 + 0.8 * hill(8.3, 1.3) + 0.85 * hill(17.7, 1.7) + 0.32 * hill(13, 4) + 0.1 * hill(22, 2)); };
const MOST = 28, PACE = 1.25, APART = 0.95, CLEAR = 1.0, CLOSE = 2.7; // people a car; m/s; seconds between two through one half of a door; m outside where a person is clear of it; seconds before leaving when doors begin to shut
let born = 0;
const person = room => { const i = ++born; return { id: i, look: hash(i * 1.37), tall: 0.9 + 0.17 * hash(i * 2.11), way: hash(i * 3.3), room, car: 0, spot: null, dest: 0, mark: null, legs: [], leg: 0, x: -0, z: -0, x0: -0, z0: -0, yaw: -0, yaw0: -0, rest: null, t0: -9.5, t1: -9.5, then: null, gone: false, s: 0, track: 0, wx: -0, wz: -0, face: -0, i: 0, up: false, rose: -9.5, off: false }; }; // every field from the start: one shape for all
const place_ = (p, x, z, yaw) => { p.x = p.x0 = x; p.z = p.z0 = z; p.yaw = p.yaw0 = yaw; };
const go = (p, x, z, o) => { p.legs.push({ x, z, at: 0, yaw: null, then: null, may: null, not: null, ...o }); }; // at: not before; yaw: how they stand afterwards; may: asked at the start, else not() instead
const busy = (p, t) => p.leg < p.legs.length || p.t1 > t || p.then !== null;
function walk(p, t) { // leads them along their legs; true when a new leg began or something else about them changed
  let changed = false; const { room } = p;
  while (p.t1 <= t && p.room === room) {
    if (p.x0 !== p.x || p.z0 !== p.z) { place_(p, p.x, p.z, p.yaw); changed = true; }
    if (p.then) { const f = p.then; p.then = null; f(p); changed = true; continue; }
    if (p.leg >= p.legs.length) { p.legs.length = p.leg = 0; if (p.rest !== null && p.rest !== p.yaw) { p.yaw = p.yaw0 = p.rest; changed = true; } break; }
    const l = p.legs[p.leg]; if (p.rest !== null && p.rest !== p.yaw) { p.yaw = p.yaw0 = p.rest; changed = true; }
    if (l.at > t) break; if (l.may && !l.may()) { p.legs.length = p.leg = 0; l.not(p); changed = true; continue; }
    p.leg++; p.then = l.then; p.rest = l.yaw; const d = hypot(l.x - p.x, l.z - p.z); if (d < 0.01) continue;
    p.x = l.x; p.z = l.z; p.t0 = t; if (p.up) { p.rose = t; p.up = false; } p.t1 = t + d / PACE; p.yaw = atan2(p.x - p.x0, p.z - p.z0); changed = true;
  }
  return changed;
}
export const whereAt = (p, t, out = {}) => { const k = p.t1 > p.t0 ? clamp((t - p.t0) / (p.t1 - p.t0)) : 1; out.x = p.x0 + (p.x - p.x0) * k; out.z = p.z0 + (p.z - p.z0) * k; return out; };
const leadAll = (R, t) => { // everybody of a room; those who left it or are gone drop out
  let out = false; const l = R.people; for (let i = 0; i < l.length; i++) { const p = l[i]; if (p.room === R && !p.gone && busy(p, t) && walk(p, t)) R.dirty = true; out ||= p.gone || p.room !== R; }
  if (out) { let n = 0; for (let i = 0; i < l.length; i++) if (!l[i].gone && l[i].room === R) l[n++] = l[i]; l.length = n; R.dirty = true; } // no closure here: V8 would make its scope at every call
};

/** The people on the platforms of a station, waiting at the marks. exits: [{ x, z }] stair feet; keep: [[x0, z0, x1, z1]] where nobody stands. */
export function makePlace(net, station, exits = null, keep = []) {
  const S = net.stations[station], P = { station, people: [], tracks: [], next: 0, dirty: true };
  S.tracks.forEach((_, track) => { const marks = doorMarks(net, station, track); if (marks.length) P.tracks.push({ track, marks }); });
  const free = (x, z) => !keep.some(k => x > k[0] - 0.3 && x < k[2] + 0.3 && z > k[1] - 0.3 && z < k[3] + 0.3), lane = m => m.z + m.side * 1.25; // people walk between the edge and the columns
  const exit = (x, m, ok = () => true) => { const z = m.z + m.side * 2, l = exits?.length ? exits.filter(e => (e.z - m.z) * m.side > 0) : null; return (l?.length ? l : [{ x: -S.half * 0.7, z }, { x: S.half * 0.7, z }]).filter(ok).reduce((a, b) => a && abs(b.x - x) + 3 * abs(b.z - z) >= abs(a.x - x) + 3 * abs(a.z - z) ? a : b, null); };
  const unseen = e => { const E = P.eye; return !E || abs(E.y - PLATFORM) >= 6 || Math.hypot(e.x - E.x, e.z - E.z) >= 30 || (e.x - E.x) * E.fx + (e.z - E.z) * E.fz <= -1; }; // nobody appears before one's eyes
  // With a hall (js/halls.js) they come down from the street and go up to it; without one they begin and end at the foot of the stair
  const level = t => !(abs(S.tracks[t.track].dy ?? 0) > 0.1), settle = (t, m, w) => { // who has come down looks for a place at the marks, the nearest first
    for (const q of [...t.marks].sort((a, b) => abs(a.x - m.x) - abs(b.x - m.x)).slice(0, 5)) for (const s of [1, -1]) { const n = P.people.reduce((a, o) => a + (o.mark === q && o.s === s ? 1 : 0), 0), x = q.x + s * (LEAF + 0.35 + 0.16 * hash(w.id)), z = q.z + q.side * (0.75 + 0.62 * n + 0.1 * hash(w.id + 0.5)), yaw = q.side > 0 ? PI : 0; if (n > 2 || !free(x, z)) continue;
      const p = Object.assign(person(P), { look: w.look, tall: w.tall, way: w.way, mark: q, s, track: t.track, wx: x, wz: z, face: yaw }); place_(p, w.x, w.z, w.yaw); go(p, x, lane(q)); go(p, x, z, { yaw }); P.people.push(p); P.dirty = true; return; }
  };
  P.fetch = (t, like, from, eye) => { // somebody sets out from the street for track t; false: nobody can
    const H = P.hall, m = t.marks[floor(hash(++born * 7.7 + 0.3) * t.marks.length)], l = from ? null : H.doors(eye); if (l && !l.length) return false; let o = { x: m.x, z: lane(m), y: PLATFORM, track: t.track, then: w => settle(t, m, w) }; if (hash(born + 0.2) < 0.14) o = H.sit(o, 15 + 50 * hash(born + 0.4));
    if (H.bring(o, like, from ?? l[floor(hash(born + 0.6) * l.length)])) return true; H.free(o); return false;
  };
  P.enter = (like, from) => { const l = P.tracks.filter(level); if (l.length) P.fetch(l[floor(hash(++born) * l.length)], like, from); };
  const add = (t, walkIn) => { // someone new: already waiting, or on the way from a stair
    const m = t.marks[floor(hash(born * 7.7 + 0.3) * t.marks.length)], p = person(P), s = p.way < 0.5 ? -1 : 1, n = P.people.reduce((a, q) => a + (q.mark === m && q.s === s ? 1 : 0), 0);
    const x = m.x + s * (LEAF + 0.35 + 0.16 * hash(born)), z = m.z + m.side * (0.75 + 0.62 * n + 0.1 * hash(born + 0.5)), yaw = m.side > 0 ? PI : 0; if (n > 2 || !free(x, z)) return;
    p.mark = m; p.s = s; p.track = t.track; p.wx = x; p.wz = z; p.face = yaw; place_(p, x, z, yaw); p.rest = yaw;
    if (walkIn) { const e = exit(x, m, unseen); if (!e) return; place_(p, e.x, e.z, yaw); p.rest = null; go(p, e.x + sign(x - e.x) * 0.5, lane(m)); go(p, x, lane(m)); go(p, x, z, { yaw }); }
    P.people.push(p); P.dirty = true;
  };
  P.leave = (p, m) => { if (P.hall?.ready && P.tracks.some(t => level(t) && abs(t.marks[0].z - m.z) < 0.5) && P.hall.up(p, p.x, p.z, PLATFORM)) { p.gone = true; return; } const e = exit(p.x, m); go(p, p.x, lane(m)); go(p, e.x, lane(m)); go(p, e.x, e.z, { then: q => { q.gone = true; } }); };
  P.step = (t, share, first) => { // as many wait as the hour asks for
    if (first || t > P.next) { P.next = t + 0.5 + hash(t); for (const k of P.tracks) { const want = round(share * min(45, 1.4 * k.marks.length)); let have = 0, coming = 0; for (let i = 0, l = P.people; i < l.length; i++) if (l[i].mark && l[i].track === k.track) have++; if (!first && P.hall?.ready && level(k)) { for (let i = 0, l = P.hall.people; i < l.length; i++) if (l[i].goal?.track === k.track) coming++; if (have + coming < want) P.fetch(k, null, null, P.eye); if (have < want * 0.7) add(k, true); /* the way down takes over a minute, and a train has emptied the platform by then */ continue; } for (let i = have; i < want; i++) { add(k, !first); if (!first) break; } } }
    leadAll(P, t);
  };
  return P;
}
/** What crew and platform must know of a train at its stop k. side: of the platform in car space, 0 for none; both: platforms on both sides, and all doors open (the feed names no side); w: 1 if the train heads along the station's +x; tz: z of its track; mid(c): station x of the middle of car c. */
export function standing(net, body, k) {
  const p = net.pats[body.trip.p], v = p.via[p.at[k]], S = net.stations[v.station], t = S.tracks[v.track], w = way(net, p).at[p.at[k]].way; let side = 0, both = false;
  for (const q of S.platforms) { const was = side; if (q.z0 > t.z && q.z0 - t.z < FACES) side = w; else if (q.z1 < t.z && t.z - q.z1 < FACES) side = -w; both ||= was === -side && side !== 0; }
  return { station: v.station, side, both, w, tz: t.z, mid: c => w * ((body.n - 1) / 2 - c) * body.fam.L };
}
/** The people in one train. body: { trip, fam, n, pos }; share: how full, 0..1. */
export function makeCrew(net, body, share) {
  const { fam: f, n } = body, last = net.pats[body.trip.p].stops.length - 1, all = spots(f), D = f.doors.length, seed = num(body.trip.id), used = Array.from({ length: n }, () => new Set());
  const C = { people: [], dirty: true, stop: -1, body }, dest = (k, r) => min(last, k + 1 + floor(-Math.log(1 - r * 0.98) * 5));
  const find = (car, r) => { // a free place: a seat while there are some, now and then a pole by choice
    const u = used[car], ok = (s, i) => !u.has(i) && !(s.end && (s.end > 0 ? car === 0 : car === n - 1)); let sits = 0, free = 0; for (let i = 0; i < all.length; i++) if (ok(all[i], i)) all[i].sit ? sits++ : free++;
    const sit = sits > 4 && r < 0.86 || !free; let k = floor(r * 97 % 1 * (sit ? sits : free)); for (let i = 0; i < all.length; i++) if (!!all[i].sit === sit && ok(all[i], i) && !k--) return i; return -1;
  };
  const take = (q, car, i) => { used[car].add(i); q.car = car; q.i = i; q.spot = all[i]; q.off = false; };
  if (!body.pos.empty) for (let c = 0; c < n; c++) for (let i = 0, m = round(share * MOST * (0.75 + 0.5 * hash(seed + c * 3.1))); i < m; i++) { // already aboard
    const j = find(c, hash(seed + c * 41 + i * 1.7)); if (j < 0) break; const q = person(C); take(q, c, j); q.dest = dest(body.pos.stop, q.way); q.rest = q.spot.yaw; place_(q, q.spot.x, q.spot.z, q.rest); C.people.push(q);
  }
  const home = (q, x) => { const s = q.spot, a = s.sit ? sign(s.z) * 0.3 : s.z * 0.5; go(q, x, a * 0.6); go(q, s.x, a); go(q, s.x, s.z, { yaw: s.yaw }); };
  /** Plans everybody's way through the doors. t: page time; open: page time from which they stand open. */
  C.arrive = (k, t, open, place, { side: only, both, w, tz, mid }) => {
    C.stop = k; if (!only) return;
    const lanes = new Int8Array(n * D * 4), late = () => body.pos.phase !== 1 || body.pos.stop !== k || body.pos.left < CLOSE + 1.2, inner = f.half - 0.45, outer = f.sill + CLEAR;
    const through = (car, d, more, side) => { const a = (car * D + d) * 4 + side + 1, i = lanes[a] <= lanes[a + 1] ? 0 : 1, turn = lanes[a + i]++ + more; return { x: f.doors[d] + (i ? 0.3 : -0.3), at: open + 0.35 + turn * APART, turn }; };
    const toPlace = r => { used[r.car].delete(r.i); r.spot = null; C.dirty = true; if (!place) { r.gone = true; return; } place_(r, mid(r.car) + w * r.x, tz + w * r.z, r.yaw + (w > 0 ? 0 : PI)); r.rest = null; r.room = place; place.people.push(r); place.dirty = true; };
    for (const q of C.people) {
      if (q.dest > k || q.gone) continue; let d = 0; for (let i = 1; i < D; i++) if (abs(f.doors[i] - q.x) < abs(f.doors[d] - q.x)) d = i;
      const side = both ? (q.look < 0.5 ? -1 : 1) : only, edge = side * inner, clear = side * outer, { x, at, turn } = through(q.car, d, 0, side), stay = r => { r.dest = k + 1; home(r, x); }; q.legs.length = q.leg = 0; q.up = q.spot.sit;
      go(q, q.x, q.z * 0.35); go(q, x + (q.x < x ? -1 : 1) * turn * 0.28, side * max(0, f.half - 0.75 - turn * 0.3), { yaw: side > 0 ? 0 : PI }); go(q, x, edge, { at: at - 0.3, may: () => !late(), not: stay });
      go(q, x, clear, { may: () => !late(), not: stay, then: r => { toPlace(r); if (place) place.leave(r, { x: r.x, z: tz + w * side * f.sill, side: w * side }); } });
    }
    if (place && k < last) for (const q of place.people) {
      if (!q.mark || abs(q.mark.z - tz) > FACES || !both && (q.mark.z - tz) * w * only < 0 || busy(q, t)) continue; const side = sign((q.mark.z - tz) * w), edge = side * inner, clear = side * outer; let car = -1, d = 0;
      for (let c = 0; c < n && car < 0; c++) for (let i = 0; i < D; i++) if (abs(mid(c) + w * f.doors[i] - q.mark.x) < 1) { car = c; d = i; break; }
      if (car < 0) continue; const j = find(car, q.look); if (j < 0) continue;
      const { x, at } = through(car, d, 1, side), back = r => { used[car].delete(j); go(r, r.wx, r.wz, { yaw: r.face }); }; used[car].add(j);
      go(q, mid(car) + w * x, tz + w * clear, { at: at - 0.9, may: () => !late(), not: back, then: r => { place_(r, x, clear, r.yaw - (w > 0 ? 0 : PI)); take(r, car, j); r.room = C; r.dest = dest(k, r.way); C.people.push(r); C.dirty = true; } }); // from here on in the car's space
      go(q, x, edge, { at, may: () => !late(), not: r => { toPlace(r); go(r, r.wx, r.wz, { yaw: r.face }); }, then: r => { r.mark = null; home(r, x); } });
    }
  };
  C.settle = place => { // the clock has jumped: whoever was on the way is where they were going, or still waits outside
    for (const q of C.people) if (q.leg < q.legs.length || q.then) { q.legs.length = q.leg = 0; q.then = null; q.t1 = -9; q.dest = max(q.dest, C.stop + 1); q.rest = q.spot.yaw; q.mark = null; q.off = false; place_(q, q.spot.x, q.spot.z, q.rest); }
    if (place) for (const q of place.people) if (q.mark && q.leg < q.legs.length || q.mark && q.then) { q.legs.length = q.leg = 0; q.then = null; q.t1 = -9; q.rest = q.face; place_(q, q.wx, q.wz, q.face); }
    for (const u of used) u.clear(); for (const q of C.people) used[q.car].add(q.i); C.dirty = true;
  };
  C.aside = (car, x, z) => { // whoever stands within 0.6 m of the hero takes a step away, where there is room
    for (const q of C.people) { if (q.car !== car || q.spot?.sit !== undefined || !q.spot || q.leg < q.legs.length || q.x !== q.x0 || q.z !== q.z0 || hypot(q.x - x, q.z - z) >= 0.6) continue; const w = atan2(q.z - z, q.x - x);
      for (let i = 0; i < 9; i++) { const a = w + (i % 2 ? 1 : -1) * (i + 1 >> 1) * 0.4, X = x + 0.7 * cos(a), Z = z + 0.7 * sin(a); if (abs(X) > f.doors.at(-1) + 0.5 || abs(Z) > f.half - 0.85 || poles(f).some(p => hypot(p - X, Z) < 0.3) || C.people.some(o => o !== q && o.car === car && hypot(o.x - X, o.z - Z) < 0.4)) continue; go(q, X, Z, { yaw: q.yaw }); q.off = true; break; } }
  };
  C.step = t => leadAll(C, t); C.clear = () => { C.people.length = 0; for (const u of used) u.clear(); C.dirty = true; };
  return C;
}

/** What the strip in a car says: 0 the next stops, 1 the stop it stands at, 2 the call after leaving, 3 the call before the doors open. gone, left: seconds since the last stop and to the next */
export const calling = (phase, empty, gone, left) => phase === 1 ? 1 : empty || phase !== 2 ? 0 : left < 12 ? 3 : gone < 9 ? 2 : 0;
/** The lamps of the tunnel as drawn: P is a piece of track (js/trackplan.js), x, y, z, yaw a car. Leaves in out.right and out.left how far ahead of the car's middle a lamp is on that side (every 13.8 m), DARK where there is none. ponytail: the lamps of the track beside, 6 m off, are left out */
export const DARK = 1e3; export function lampsIn(P, x, y, z, yaw, out) {
  const f = P.frame; x -= f.x; y -= f.y; z -= f.z; for (let i = 0; i < P.bays.length; i++) { const b = P.bays[i], dx = x - b.x, dz = z - b.z, u = dx * b.c + dz * b.s; if (abs(u) > 2.4 || abs(dz * b.c - dx * b.s) > 0.6 || abs(y - b.y) > 1) continue; if (!b.below) return false;
    const q = P.zones[i], way = cos(yaw) * b.c + sin(yaw) * b.s > 0 ? 1 : -1, S = (b.x - q.x) * b.c + (b.z - q.z) * b.s, o = P.bays[i + 1] ?? P.bays[i - 1] ?? b, long = Math.max(0.8, Math.min(1.25, hypot(o.x - b.x, o.z - b.z) / 4.6)) /* a track beside the middle line of a bend is longer than its metres */, a = way * (((q.phase - S) % 13.8 + 20.7) % 13.8 * long - 6.9 * long - u); out.right = out.left = DARK; if (q.rows[0] * way > 0) out.right = a; else out.left = a; return true; }
  return false; }

// ---------------------------------------------------------------- Shapes
// aSurf: u, v in metres (0..1 on signs), what it is, one more number. aPart: what moves it, see PARTS_GLSL.
const M = { side: 0, metal: 1, roof: 2, rubber: 3, floor: 4, panel: 5, seat: 6, steel: 7, ceiling: 8, lamp: 9, under: 10, wheel: 11, mask: 12, leaf: 13, strip: 14, sign: 15, head: 16, tail: 17, card: 18, bellows: 19, strap: 20, far: 21, doorlamp: 22, leafIn: 23, spring: 24, glass: 25, sill: 26 };
const WIN = [1.92, 2.72], PANE = [0.13, 0.53, 1.85, 2.72], FACE = [1.98, 2.9]; // heights of the windows; glass in a door leaf, x from the middle of the doorway; the windscreen
const ends = f => [f.doors.at(-1) + LEAF + POCKET + 0.06, f.H - 0.17]; // the small window at each end
const windows = f => { const w = f.pitch / 2 - LEAF - POCKET, [a, b] = ends(f), l = [[a, b], [-b, -a]]; for (const [x, , e] of benches(f)) if (!e) l.push([x - w, x - 0.05], [x + 0.05, x + w]); return l; };
function builder(THREE) {
  const pos = [], nor = [], surf = [], part = [], index = [], UNIT = [0, 0, 1, 1];
  const B = {
    part: 0,
    vert(p, n, u, v, m, x = 0) { pos.push(...p); nor.push(...n); surf.push(u, v, m, x); part.push(B.part); return pos.length / 3 - 1; },
    quad(a, b, c, d, m, x = 0, uv = null, flip = false) { // counter-clockwise from outside
      let t = uv ? [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]] : null; if (flip) { [a, b, c, d] = [b, a, d, c]; if (t) t = [t[1], t[0], t[3], t[2]]; }
      const e = b.map((v, i) => v - a[i]), g = d.map((v, i) => v - a[i]), n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]], l = hypot(...n) || 1, U = hypot(...e), V = hypot(...g); t ??= [[0, 0], [U, 0], [U, V], [0, V]];
      const N = n.map(v => v / l), i = [a, b, c, d].map((p, k) => B.vert(p, N, ...t[k], m, x)); index.push(i[0], i[1], i[2], i[0], i[2], i[3]);
    },
    wall: (x0, x1, y0, y1, z, s, m, x = 0, uv) => s > 0 ? B.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], m, x, uv ?? [x0, y0, x1, y1]) : B.quad([x1, y0, z], [x0, y0, z], [x0, y1, z], [x1, y1, z], m, x, uv ?? [x1, y0, x0, y1]), // faces s * z
    end: (z0, z1, y0, y1, x, s, m, q = 0, uv) => s > 0 ? B.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], m, q, uv ?? [z1, y0, z0, y1]) : B.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], m, q, uv ?? [z0, y0, z1, y1]), // faces s * x
    flat: (x0, x1, z0, z1, y, s, m, q = 0) => s > 0 ? B.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], m, q, [x0, z1, x1, z0]) : B.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], m, q, [x0, z0, x1, z1]), // faces s * y
    box(x0, x1, y0, y1, z0, z1, m, q = 0) { if (x0 > x1) [x0, x1] = [x1, x0]; if (z0 > z1) [z0, z1] = [z1, z0]; B.wall(x0, x1, y0, y1, z1, 1, m, q); B.wall(x0, x1, y0, y1, z0, -1, m, q); B.end(z0, z1, y0, y1, x1, 1, m, q); B.end(z0, z1, y0, y1, x0, -1, m, q); B.flat(x0, x1, z0, z1, y1, 1, m, q); B.flat(x0, x1, z0, z1, y0, -1, m, q); },
    ring(a, b, y0, y1, w, z, s, m) { B.wall(a - w, a, y0 - w, y1 + w, z, s, m); B.wall(b, b + w, y0 - w, y1 + w, z, s, m); B.wall(a, b, y0 - w, y0, z, s, m); B.wall(a, b, y1, y1 + w, z, s, m); }, // a frame round a pane
    tube(pts, r, n, m, caps = false) { // round section along a line of points
      const frame = t => { const a = abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]; let u = [a[1] * t[2] - a[2] * t[1], a[2] * t[0] - a[0] * t[2], a[0] * t[1] - a[1] * t[0]]; const l = hypot(...u); u = u.map(v => v / l); return [u, [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]]]; };
      const round_ = ([u, w], k) => { const c = cos(k / n * TAU), s = sin(k / n * TAU); return u.map((v, i) => v * c + w[i] * s); }, dir = (a, b) => { const t = b.map((v, i) => v - a[i]), l = hypot(...t); return t.map(v => v / l); }; let last = null, along = 0;
      pts.forEach((p, i) => { if (i) along += hypot(...p.map((v, k) => v - pts[i - 1][k])); const F = frame(dir(pts[max(0, i - 1)], pts[min(pts.length - 1, i + 1)])), q = Array.from({ length: n + 1 }, (_, k) => { const d = round_(F, k); return B.vert(p.map((v, j) => v + d[j] * r), d, k / n * TAU * r, along, m); }); if (last) for (let k = 0; k < n; k++) index.push(last[k], last[k + 1], q[k + 1], last[k], q[k + 1], q[k]); last = q; });
      if (caps) for (const [p, o] of [[pts[0], pts[1]], [pts.at(-1), pts.at(-2)]]) { const d = dir(o, p), F = frame(d), c = B.vert(p, d, 0, 0, m), q = Array.from({ length: n + 1 }, (_, k) => { const e = round_(F, k); return B.vert(p.map((v, j) => v + e[j] * r), d, r * cos(k / n * TAU), r * sin(k / n * TAU), m); }); for (let k = 0; k < n; k++) index.push(c, q[k], q[k + 1]); }
    },
    loft(prof, x0, x1, m, out) { // a profile [y, z] pulled along x, smooth; out: which side of it the surface faces
      const n = prof.map((_, i) => { const a = prof[max(0, i - 1)], b = prof[min(prof.length - 1, i + 1)], y = b[0] - a[0], z = b[1] - a[1], l = hypot(y, z) || 1; return [0, -z / l * out, y / l * out]; }); let last = null, v = 0;
      prof.forEach(([y, z], i) => { if (i) v += hypot(y - prof[i - 1][0], z - prof[i - 1][1]); const a = B.vert([x0, y, z], n[i], x0, v, m), b = B.vert([x1, y, z], n[i], x1, v, m); if (last) out > 0 ? index.push(last[0], last[1], b, last[0], b, a) : index.push(last[0], b, last[1], last[0], a, b); last = [a, b]; });
    },
    slope(x, w, s, y0, z0, y1, z1, m, q = 0) { B.quad([x + s * w, y0, s * z0], [x - s * w, y0, s * z0], [x - s * w, y1, s * z1], [x + s * w, y1, s * z1], m, q, UNIT); }, // a picture on the slope between wall and ceiling
    done() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); g.setIndex(index); return g; },
    UNIT,
  };
  return B;
}
const arch = (h, n) => Array.from({ length: n + 1 }, (_, i) => { const a = i / n * PI; return [3.06 + 0.42 * max(sin(a), 0) ** 0.8, h * sign(cos(a)) * abs(cos(a)) ** 0.6]; }); // the roof, from right to left
function grid(xs, ys, holes, cell) { // cells between all edges, without the holes [x0, x1, y0, y1]
  const line = (l, k) => [...new Set([...l, ...holes.flatMap(h => [h[k], h[k + 1]])])].sort((a, b) => a - b), X = line(xs, 0), Y = line(ys, 2);
  for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Y.length; j++) { const x = (X[i] + X[i + 1]) / 2, y = (Y[j] + Y[j + 1]) / 2; if (!holes.some(h => x > h[0] && x < h[1] && y > h[2] && y < h[3])) cell(X[i], X[i + 1], Y[j], Y[j + 1]); }
}
const bulge = (f, z, y) => 0.15 * (1 - (z / f.half) ** 2) * (1 - step(2.75, 3.06, y)); // the rounded front of a cab
const capEnd = (B, f, e, n) => { const c = arch(f.half, n), x = e * f.H; for (let i = 0; i < n; i++) B.quad([x, 3.06, c[i][1]], [x, 3.06, c[i + 1][1]], [x, ...c[i + 1]], [x, ...c[i]], M.metal, 0, null, e < 0); };
const frontLights = (B, f, e) => { const X = z => e * (f.H + bulge(f, z, 1.5)), h = f.half; B.box(X(-0.45) - e * 0.02, X(-0.45) + e * 0.045, 1.47, 1.57, -0.95, 0.12, M.head, e); for (const z of [-1, 1]) B.box(X(h - 0.2) - e * 0.03, X(h - 0.2) + e * 0.03, 1.15, 1.25, z * (h - 0.12), z * (h - 0.36), M.tail, e); }; // one bar of light, off the middle

function carShape(THREE, f) { // everything but the glass, close by
  const B = builder(THREE), { H, half: h } = f, hi = h - WALL, L2 = f.L / 2, cab = CAB(f), holes = [...f.doors.map(d => [d - LEAF, d + LEAF, FLOOR, HEAD]), ...windows(f).map(w => [...w, ...WIN])];
  for (const s of [-1, 1]) {
    const zz = [min(s * h, s * hi), max(s * h, s * hi)], Z = k => s * (hi - k);
    grid([-H, H], [0.86, 3.06], holes, (a, b, c, d) => B.wall(a, b, c, d, s * h, s, M.side)); grid([-H, H], [FLOOR, HEAD], holes, (a, b, c, d) => B.wall(a, b, c, d, s * hi, -s, M.panel));
    for (const [a, b, c, d] of holes) { // the thickness of the wall, and the seals
      const door = c === FLOOR, m = door ? M.metal : M.rubber; B.end(...zz, c, d, a, 1, m); B.end(...zz, c, d, b, -1, m); B.flat(a, b, ...zz, d, -1, m); if (door) continue;
      B.flat(a, b, ...zz, c, 1, m); B.ring(a, b, c, d, 0.028, s * (h + 0.006), s, M.rubber); B.ring(a, b, c, d, 0.035, s * (hi - 0.008), -s, M.metal);
    }
    for (const d of f.doors) {
      B.box(d - LEAF - 0.03, d + LEAF + 0.03, FLOOR - 0.05, FLOOR + 0.004, s * hi, s * f.sill, M.sill); B.box(d - LEAF - 0.05, d + LEAF + 0.05, HEAD, HEAD + 0.03, s * h, s * (h + 0.03), M.metal); B.box(d - 0.06, d + 0.06, HEAD + 0.032, HEAD + 0.065, s * h, s * (h + 0.025), M.doorlamp, s);
      for (const e of [-1, 1]) { // two leaves that slide between the skins of the wall
        B.part = (s < 0 ? 1 : 3) + (e > 0 ? 0 : 1); const p = [min(d + e * PANE[0], d + e * PANE[1]), max(d + e * PANE[0], d + e * PANE[1]), PANE[2], PANE[3]], o = s * (h - 0.026), i = s * (h - 0.064), z = [min(o, i), max(o, i)];
        grid([d, d + e * LEAF], [FLOOR + 0.008, HEAD], [p], (x0, x1, y0, y1) => { B.wall(x0, x1, y0, y1, o, s, M.leaf, d); B.wall(x0, x1, y0, y1, i, -s, M.leafIn, d); });
        B.end(...z, p[2], p[3], p[0], 1, M.rubber); B.end(...z, p[2], p[3], p[1], -1, M.rubber); B.flat(p[0], p[1], ...z, p[2], 1, M.rubber); B.flat(p[0], p[1], ...z, p[3], -1, M.rubber); B.ring(...p, 0.02, o + s * 0.004, s, M.rubber); B.ring(...p, 0.02, i - s * 0.004, -s, M.rubber);
        B.box(d, d + e * 0.03, FLOOR + 0.008, HEAD, s * (h - 0.018), s * (h - 0.072), M.rubber); B.part = 0;
      }
      B.slope(d, 0.65, s, HEAD + 0.046, hi - 0.067, HEAD + 0.146, hi - 0.181, M.strip); // the coming stops
    }
    B.loft([[HEAD, s * hi], [CEIL, s * (hi - 0.25)]], -H, H, M.panel, -s); { const x = benches(f)[0][0]; B.wall(x - 0.55, x + 0.55, 2.79, 2.9275, s * (h + 0.012), s, M.sign, 0, B.UNIT); }
    for (const [x, n, e] of benches(f)) {
      B.part = e > 0 ? 12 : e < 0 ? 13 : 0; const w = n * SEAT / 2, pr = [[0.36, 0.47], [0.42, 0.485], [0.452, 0.46], [0.435, 0.3], [0.45, 0.13], [0.52, 0.07], [0.93, 0.03], [0.945, 0]].map(([y, k]) => [FLOOR + y, Z(k)]);
      for (let i = 0; i < n; i++) B.loft(pr, x - w + i * SEAT + 0.006, x - w + (i + 1) * SEAT - 0.006, M.seat, -s); B.wall(x - w, x + w, FLOOR + 0.02, FLOOR + 0.37, Z(0.37), -s, M.metal, 1);
      for (const q of [-1, 1]) if (q !== e) { const X = x + q * (w + 0.02); B.box(X - 0.009, X + 0.009, FLOOR + 0.3, FLOOR + 1.02, Z(0), Z(0.5), M.panel); B.tube([[X, FLOOR, Z(0.52)], [X, CEIL, Z(0.52)]], 0.016, 8, M.steel); B.tube([[X, FLOOR + 1.03, Z(0)], [X, FLOOR + 1.03, Z(0.52)]], 0.013, 6, M.steel); }
      if (!e) {
        B.tube([[x - w, FLOOR + 1.86, Z(0.52)], [x + w, FLOOR + 1.86, Z(0.52)]], 0.015, 8, M.steel); B.part = 9;
        for (let i = 0; i < n; i += 2) { const X = x + (i - (n - 1) / 2) * SEAT, z = Z(0.52), y = FLOOR + 1.58; B.box(X - 0.012, X + 0.012, y + 0.1, y + 0.295, z - 0.004, z + 0.004, M.strap, 1); B.tube([[X - 0.055, y, z], [X - 0.045, y + 0.08, z], [X, y + 0.11, z], [X + 0.045, y + 0.08, z], [X + 0.055, y, z], [X - 0.055, y, z]], 0.009, 5, M.strap); }
        B.part = 0; for (const i of f.pitch > 5 ? [-1, 0, 1] : [-0.5, 0.5]) B.slope(x + i * 0.92, 0.42, s, HEAD + 0.02, hi - 0.029, HEAD + 0.19, hi - 0.222, M.card, x + i * 3 + s * 0.3);
      }
      B.part = 0;
    }
    B.box(-H + 0.2, H - 0.2, CEIL - 0.03, CEIL, s * 0.535, s * 0.705, M.lamp); B.tube([[-H, 3.07, s * (h + 0.012)], [H, 3.07, s * (h + 0.012)]], 0.018, 5, M.metal);
    for (const d of f.doors) for (const e of [-1, 1]) { const x = d + e * (LEAF + 0.09); B.tube([[x, 1.45, s * h], [x, 1.47, s * (h + 0.035)], [x, 1.83, s * (h + 0.035)], [x, 1.85, s * h]], 0.01, 5, M.steel); }
  }
  for (const x of poles(f)) { B.tube([[x, FLOOR, 0], [x, CEIL, 0]], 0.018, 10, M.steel); B.tube([[x, FLOOR, 0], [x, FLOOR + 0.03, 0]], 0.045, 10, M.steel, true); B.tube([[x, CEIL - 0.03, 0], [x, CEIL, 0]], 0.045, 10, M.steel, true); }
  B.flat(-H, H, -hi, hi, FLOOR, 1, M.floor); B.flat(-H, H, 0.25 - hi, hi - 0.25, CEIL, -1, M.ceiling); B.loft(arch(h, 18), -H, H, M.roof, 1); B.flat(-H, H, -h, h, 0.86, -1, M.under);
  for (const e of [1, -1]) { // ends: a gangway, or a cab with its driver's place
    B.part = e > 0 ? 12 : 13; for (const [x, s, w, y0, y1, m] of [[H, e, h, 0.86, 3.06, M.metal], [H - 0.1, -e, hi, FLOOR, CEIL, M.panel]]) { B.end(-w, -0.5, y0, y1, e * x, s, m); B.end(0.5, w, y0, y1, e * x, s, m); B.end(-0.5, 0.5, HEAD - 0.08, y1, e * x, s, m); } B.end(-0.5, 0.5, 0.86, FLOOR, e * H, e, M.metal);
    const a = min(e * H, e * (H - 0.1)), b = a + 0.1; B.wall(a, b, FLOOR, HEAD - 0.08, -0.5, 1, M.metal); B.wall(a, b, FLOOR, HEAD - 0.08, 0.5, -1, M.metal); B.flat(a, b, -0.5, 0.5, HEAD - 0.08, -1, M.metal); B.part = 0; capEnd(B, f, e, 18);
    B.part = e > 0 ? 14 : 15; const N = 6; for (let i = 0; i < N; i++) { // bellows, each half reaching to the middle between two cars
      const x0 = e * (H + (L2 - H) * i / N), x1 = e * (H + (L2 - H) * (i + 1) / N), w0 = i % 2 ? 0.5 : 0.56, w1 = 1.06 - w0;
      for (const [o, t] of [[0, -1], [0.07, 1]]) { const p = w0 + o, q = w1 + o, y0 = HEAD - 0.58 + p, y1 = HEAD - 0.58 + q, lo = FLOOR - 0.02 - o; for (const s of [-1, 1]) B.quad([x0, lo, s * p], [x1, lo, s * q], [x1, y1, s * q], [x0, y0, s * p], M.bellows, 0, null, s * t * e < 0); B.quad([x0, y0, p], [x1, y1, q], [x1, y1, -q], [x0, y0, -p], M.bellows, 0, null, t * e < 0); if (o) B.quad([x0, lo, -p], [x1, lo, -q], [x1, lo, q], [x0, lo, p], M.bellows, 0, null, e < 0); }
    }
    B.flat(min(e * (H - 0.05), e * L2), max(e * (H - 0.05), e * L2), -0.49, 0.49, FLOOR + 0.008, 1, M.sill);
    B.part = e > 0 ? 10 : 11; const X = (z, y, d = 0) => e * (H + bulge(f, z, y) - d), zs = Array.from({ length: 13 }, (_, i) => -h + i * h / 6), w = h - 0.16;
    grid(zs, [0.62, 1.2, 1.7, 2.75, 2.98, 3.06], [[-w, w, ...FACE]], (a, b, c, d) => { B.quad([X(b, c), c, b], [X(a, c), c, a], [X(a, d), d, a], [X(b, d), d, b], c > 1.6 ? M.mask : M.metal, 2, [b, c, a, d], e < 0); if (c >= FLOOR) B.quad([X(a, c, 0.08), c, a], [X(b, c, 0.08), c, b], [X(b, d, 0.08), d, b], [X(a, d, 0.08), d, a], M.panel, 0, null, e < 0); });
    for (const y of FACE) for (let i = 0; i < 12; i++) { const a = clamp(zs[i], -w, w), b = clamp(zs[i + 1], -w, w); if (b > a) B.quad([X(a, y), y, a], [X(b, y), y, b], [X(b, y, 0.08), y, b], [X(a, y, 0.08), y, a], M.rubber, 0, null, (y === FACE[0]) === (e > 0)); }
    for (const z of [-w, w]) B.quad([X(z, FACE[0]), FACE[0], z], [X(z, FACE[0], 0.08), FACE[0], z], [X(z, FACE[1], 0.08), FACE[1], z], [X(z, FACE[1]), FACE[1], z], M.rubber, 0, null, (z > 0) === (e < 0));
    frontLights(B, f, e); B.end(-0.62, 0.62, FACE[1] - 0.17, FACE[1] - 0.015, X(0.4, 2.8, 0.1), e, M.sign, 1, B.UNIT); B.box(e * (H - 0.03), e * (H + 0.3), 0.52, 0.8, -0.14, 0.14, M.under); for (const z of [-0.42, 0.42]) B.tube([[e * (H + 0.05), 0.72, z], [e * (H + 0.17), 0.55, z], [e * (H + 0.05), 0.4, z * 0.86]], 0.025, 5, M.rubber);
    B.end(-hi, hi, FLOOR, CEIL, e * cab, -e, M.panel, 1); B.end(-hi, hi, FLOOR, CEIL, e * (cab + 0.05), e, M.panel); B.box(e * (H - 0.5), e * (H - 0.06), FLOOR, 1.86, -hi, hi, M.rubber); B.box(e * (H - 0.62), e * (H - 0.5), 1.72, 1.8, -0.8, -0.1, M.metal); B.box(e * (H - 1.35), e * (H - 0.93), FLOOR, FLOOR + 0.42, -0.72, -0.24, M.rubber); B.box(e * (H - 1.4), e * (H - 1.32), FLOOR + 0.42, FLOOR + 1.05, -0.7, -0.26, M.rubber);
    const bx = e * f.bogie; B.part = e > 0 ? 5 : 6; B.box(bx - 0.5, bx + 0.5, 0.42, 0.62, -0.6, 0.6, M.under); for (const a of [-0.62, 0.62]) B.tube([[bx + a, 0.46, -0.5], [bx + a, 0.46, 0.5]], 0.21, 10, M.under, true); // frame, motors, springs, axle boxes, the shoe on the third rail
    for (const s of [-1, 1]) {
      B.box(bx - 1.42, bx + 1.42, 0.5, 0.66, s * 0.95, s * 1.07, M.under, 1); B.box(bx - 0.45, bx + 0.45, 0.32, 0.5, s * 0.96, s * 1.06, M.under, 1); for (const a of [-1.05, 1.05]) B.box(bx + a - 0.15, bx + a + 0.15, 0.29, 0.55, s * 0.93, s * 1.1, M.under, 1);
      for (const a of [-0.26, 0.26]) B.tube(Array.from({ length: 19 }, (_, i) => [bx + a + 0.085 * cos(i / 6 * TAU), 0.63 + 0.24 * i / 18, s * 1.01 + 0.075 * sin(i / 6 * TAU)]), 0.017, 4, M.spring); B.box(bx - 0.35, bx + 0.35, 0.17, 0.24, s * 1.12, s * 1.18, M.under); B.box(bx - 0.13, bx + 0.13, 0.095, 0.13, s * 1.16, s * 1.4, M.wheel); B.box(bx - 0.05, bx + 0.05, 0.12, 0.22, s * 1.13, s * 1.22, M.under); B.tube([[bx, 0.2, s * 1.15], [bx, 0.5, s * 1.02]], 0.03, 5, M.under);
    }
    B.part = e > 0 ? 7 : 8; for (const a of [-1.05, 1.05]) { B.tube([[bx + a, 0.42, -0.7], [bx + a, 0.42, 0.7]], 0.07, 8, M.wheel); for (const s of [-1, 1]) { B.tube([[bx + a, 0.42, s * 0.715], [bx + a, 0.42, s * 0.85]], 0.42, 24, M.wheel, true); B.tube([[bx + a, 0.42, s * 0.69], [bx + a, 0.42, s * 0.716]], 0.446, 24, M.wheel, true); } } B.part = 0;
  }
  const span = f.bogie - 1.6; for (const s of [-1, 1]) for (let x = -span, i = 0; ; i++) { const w = [1.3, 0.75, 1.0, 0.55][(i + (s > 0 ? 2 : 0)) % 4]; if (x + w > span) break; B.box(x, x + w, 0.36 + 0.05 * (i % 3), 0.86, s * (h - 0.18), s * 0.35, M.under, 2); x += w + 0.14; } // cases of equipment, an air tank, pipes; on the roof the cooling units
  B.tube([[-1.4, 0.6, 0.12], [1.4, 0.6, 0.12]], 0.17, 12, M.under, true); for (const z of [-0.2, -0.3]) B.tube([[-span, 0.8, z], [span, 0.8, z]], 0.025, 5, M.under);
  for (const [x, w, d] of ROOF(f)) { B.box(x - w / 2, x + w / 2, 3.4, f.top - 0.02, -d / 2, d / 2, M.roof, 1); for (const q of w > 1 ? [-0.75, 0, 0.75] : [0]) B.tube([[x + q, f.top - 0.02, 0], [x + q, f.top, 0]], 0.3, 14, M.roof, true); }
  return B.done();
}
function glassShape(THREE, f) {
  const B = builder(THREE), { H, half: h } = f, G = M.glass, w = h - 0.16;
  for (const s of [-1, 1]) { const z = s * (h - 0.045); for (const [a, b] of windows(f)) B.wall(a, b, ...WIN, z, 1, G); for (const d of f.doors) for (const e of [-1, 1]) { B.part = (s < 0 ? 1 : 3) + (e > 0 ? 0 : 1); B.wall(min(d + e * PANE[0], d + e * PANE[1]), max(d + e * PANE[0], d + e * PANE[1]), PANE[2], PANE[3], z, 1, G); B.part = 0; } }
  for (const e of [1, -1]) { B.part = e > 0 ? 10 : 11; const X = (z, y) => e * (H + bulge(f, z, y) - 0.03); for (let i = 0; i < 10; i++) { const a = -w + i * w / 5, b = a + w / 5; B.quad([X(b, FACE[0]), FACE[0], b], [X(a, FACE[0]), FACE[0], a], [X(a, FACE[1]), FACE[1], a], [X(b, FACE[1]), FACE[1], b], G, 1, [b, FACE[0], a, FACE[1]], e < 0); } }
  return B.done();
}
function farShape(THREE, f) { // from some 40 m on: the same body; windows, doors and the room behind them come from the shader
  const B = builder(THREE), { H, half: h } = f; for (const s of [-1, 1]) B.wall(-H, H, 0.86, 3.06, s * h, s, M.far); B.loft(arch(h, 8), -H, H, M.roof, 1); B.box(1.5 - f.bogie, f.bogie - 1.5, 0.4, 0.86, 0.3 - h, h - 0.3, M.under, 2); B.flat(-H, H, -h, h, 0.86, -1, M.under);
  for (const [x, w, d] of ROOF(f)) B.box(x - w / 2, x + w / 2, 3.4, f.top - 0.02, -d / 2, d / 2, M.roof, 1);
  for (const e of [1, -1]) {
    const a = min(e * H, e * f.L / 2), b = max(e * H, e * f.L / 2), X = z => e * (H + bulge(f, z, 2)); B.part = 0; B.box(e * f.bogie - 1.4, e * f.bogie + 1.4, 0.1, 0.62, -1.02, 1.02, M.under); capEnd(B, f, e, 8);
    B.part = e > 0 ? 12 : 13; B.end(-h, h, 0.86, 3.06, e * H, e, M.metal); B.part = e > 0 ? 14 : 15; for (const s of [-1, 1]) B.wall(a, b, 1.05, HEAD, s * 0.6, s, M.bellows); B.flat(a, b, -0.6, 0.6, HEAD, 1, M.bellows);
    B.part = e > 0 ? 10 : 11; frontLights(B, f, e); for (let i = 0; i < 4; i++) { const a = -h + i * h / 2, b = a + h / 2; for (const [c, d, m] of [[0.62, FACE[0], M.metal], [FACE[0], 3.06, M.mask]]) B.quad([X(b), c, b], [X(a), c, a], [X(a), d, a], [X(b), d, b], m, 3, [b, c, a, d], e < 0); }
  }
  return B.done();
}

// ---------------------------------------------------------------- Look
// Per car: aDoor: open left, open right, ends (bit 0: cab in front, bit 1: cab behind), how far the body has moved on its springs
// aRun: x of the car from the middle of the station, half the station (0: none near), 0 under the open sky .. 1 below ground, platforms (bit 0 right, bit 1 left)
// aLamp: x of a tunnel lamp on the right wall, on the left wall, lamps in the car 0..1, 1 driving ahead / -1 backwards
// aLook: trunk line + how full, seed, style (0 fluted, 1 smooth, 2 painted), row of the text sheet
// aMove: turn of the wheels, bogie in front and behind against the body, straps. aBend: at either end, how far aside and how much turned the middle between the cars is
const PARTS_GLSL = `attribute vec4 aSurf, aDoor, aRun, aLamp, aLook, aMove, aBend; attribute float aPart; uniform vec4 uFam, uFam2; // half length, half width, doors apart, doors | windows: half span, end from, end to | bogie
  void turnY(inout vec3 p, inout vec3 n, float x, float a) { float c = cos(a), s = sin(a); p.x -= x; p.xz = vec2(c * p.x - s * p.z, s * p.x + c * p.z); p.x += x; n.xz = vec2(c * n.x - s * n.z, s * n.x + c * n.z); }
  void carPart(inout vec3 p, inout vec3 n) {
    int k = int(aPart + 0.5); if (k == 0) return; bool cabF = mod(aDoor.z, 2.0) > 0.5, cabB = aDoor.z > 1.5; bool ahead = (k & 1) == 1;
    if (k < 5) p.x += (ahead ? 0.66 : -0.66) * (k < 3 ? aDoor.x : aDoor.y);
    else if (k < 9) { bool f = ahead; float bx = f ? uFam2.w : -uFam2.w; if (k > 6) { float w = bx + (p.x > bx ? 1.05 : -1.05), c = cos(aMove.x), s = sin(aMove.x); vec2 q = p.xy - vec2(w, 0.42); p.xy = vec2(w, 0.42) + vec2(q.x * c + q.y * s, q.y * c - q.x * s); n.xy = vec2(n.x * c + n.y * s, n.y * c - n.x * s); } turnY(p, n, bx, f ? aMove.y : aMove.z); p.y -= aDoor.w; }
    else if (k == 9) p.x += aMove.w * (2.995 - p.y) * (1.0 + 0.25 * sin(p.x * 3.0));
    else if (k < 14) { bool f = (k & 1) == 0; if ((k < 12) != (f ? cabF : cabB)) p = vec3(0.0, 1.0, 0.0); }
    else { bool f = k == 14; if (f ? cabF : cabB) p = vec3(0.0, 1.0, 0.0); else { float t = (abs(p.x) - uFam.x) / ${GAP}; vec2 b = f ? aBend.xy : aBend.zw; p.x -= t * b.y * p.z; p.z += t * b.x; } }
  }`;
const LIGHT_GLSL = `${STATION_GLSL}
  float gHall = -1.0; // the baked light of the hall, if the camera is in it
  #define BAKED gHall = baked(cameraPosition - vViewPosition * mat3(viewMatrix), normal * mat3(viewMatrix))
  // Below ground: rows of tubes over the platforms of a station (the rule of underground.js, in closed form), a lamp every 13.8 m in a tunnel
  float inHall(float x, vec4 run) { return run.y < 1.0 ? 0.0 : 1.0 - smoothstep(run.y - 3.0, run.y + 3.0, abs(x + run.x)); }
  vec3 below(vec3 p, vec3 n, vec4 run, vec4 lamp, float h) {
    float hall = inHall(p.x, run), e = 0.012 + hall * (gHall < 0.0 ? 0.34 * (0.75 + 0.25 * n.y) : gHall);
    for (int i = 0; i < 2; i++) { float s = i == 0 ? 1.0 : -1.0;
      if (hall > 0.0 && gHall < 0.0) { float on = i == 0 ? mod(run.w, 2.0) : step(1.5, run.w); vec2 d = vec2(3.95 - p.y, s * (h + 1.345) - p.z); float l = max(length(d), 0.15); e += hall * mix(0.22, 1.0, on) * 4.56 * max(dot(n.yz, d) / l, 0.0) * max(d.x / l, 0.12) / l * (1.0 + 0.3 * cos((p.x + run.x) * 1.3659) * exp(-l * 0.6)); }
      float a = i == 0 ? lamp.x : lamp.y; vec3 q = vec3(a + 13.8 * round((p.x - a) / 13.8), 2.2, s * 1.9) - p; float r2 = dot(q, q); e += step(a, 500.0) * (1.0 - hall) * 0.75 * max(dot(n, q) / sqrt(r2), 0.0) / (r2 + 0.2); }
    return e * vec3(1.0, 0.94, 0.83);
  }
  vec3 cabinTone(float style) { return style > 0.5 && style < 1.5 ? vec3(0.94, 0.98, 1.0) : vec3(1.0, 0.92, 0.79); }
  vec3 cabinLight(vec3 p, vec3 n, float on, float style) { // two lines of lamps under the ceiling, and what the walls give back
    float e = 0.62 - 0.05 * n.y; for (int i = 0; i < 2; i++) { vec2 d = vec2(3.15 - p.y, (i == 0 ? 0.62 : -0.62) - p.z); float l = max(length(d), 0.12); e += 1.75 * max(dot(n.yz, d) / l, 0.0) * max(d.x / l, 0.1) / (l + 0.05); }
    return e * on * cabinTone(style); }`;
const ROOM_GLSL = `
  uniform vec4 uFam, uFam2; uniform vec3 uHue[12];
  float half_() { return uFam.y - 0.09; }
  float doorAt(float x) { float o = mod(uFam.w, 2.0) < 0.5 ? 0.5 : 0.0, l = (uFam.w - 1.0) * 0.5; return clamp(floor(x / uFam.z - o + 0.5) + o, -l, l) * uFam.z; }
  float span(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }
  float openings(float x, float y, float w) { // glass in the side of a car, 0..1
    float d = abs(x - doorAt(x)), a = abs(x), m = abs(uFam.z * 0.5 - d);
    float pane = span(d, ${PANE[0]}, ${PANE[1]}, w) * span(y, ${PANE[2]}, ${PANE[3]}, w), side = a < (uFam.w - 1.0) * 0.5 * uFam.z ? span(m, 0.05, uFam2.x, w) : span(a, uFam2.y, uFam2.z, w); return max(pane, side * span(y, ${WIN[0]}, ${WIN[1]}, w)); }
  vec3 wallTone(float s) { return s < 0.5 ? vec3(0.50, 0.45, 0.36) : s < 1.5 ? vec3(0.52, 0.54, 0.55) : vec3(0.42, 0.47, 0.45); }
  vec3 seatTone(float s) { return s < 0.5 ? vec3(0.23, 0.055, 0.085) : s < 1.5 ? vec3(0.022, 0.135, 0.16) : vec3(0.035, 0.065, 0.17); }
  vec3 toWorld(vec3 r, vec2 head) { return vec3(r.x * head.x - r.z * head.y, r.y, r.x * head.y + r.z * head.x); }
  // What a car's outside mirrors: sky over a ragged line of houses, or the lamps of a station or tunnel
  vec3 around(vec3 p, vec3 r, vec4 run, vec4 lamp, vec2 head, float soft) {
    vec3 c = vec3(0.0);
    if (run.z < 0.999) { vec3 w = toWorld(r, head); float a = atan(w.z, w.x) * 5.0, line = 0.1 + 0.28 * noise2(vec2(a * 2.0, 3.0)), k = smoothstep(line - 0.05 - soft, line + 0.05 + soft, w.y); vec3 day = uSkyColor * 0.35 + uHorizonColor * 0.45; c = mix(day * 0.30 + vec3(1.0, 0.7, 0.4) * 0.10 * uNight, skyColor(vec3(w.x, max(w.y, 0.0), w.z)), k); c = mix(day * 0.14 + vec3(1.0, 0.62, 0.32) * 0.04 * uNight, c, smoothstep(-0.08, 0.05, w.y)) * (1.0 - run.z); }
    if (run.z > 0.001) { float hall = inHall(p.x, run), e = 0.004; { bool right = r.z > 0.0; float on = right ? mod(run.w, 2.0) : step(1.5, run.w), wallZ = on > 0.5 ? 7.0 : 2.6, k = (wallZ - abs(p.z)) / max(abs(r.z), 0.02), y = p.y + r.y * k, x = p.x + run.x + r.x * k, post = on * smoothstep(0.16 + soft, 0.12, abs(mod(x + 2.3, 4.6) - 2.3)) * 0.5; float w = (0.34 + 0.1 * on) * (1.0 - 0.35 * smoothstep(1.0 + soft, 2.6, y)) * (1.0 - post), f = on > 0.5 ? 0.26 : 0.05; e += hall * mix(mix(f, w, smoothstep(1.05 - soft, 1.15 + soft, y)), 0.13, smoothstep(3.9 - soft, 4.1 + soft, y)); }
      if (r.y > 0.02 && hall > 0.0) { vec3 q = p + r * (3.95 - p.y) / r.y; float z = abs(abs(q.z) - (uFam.y + 1.345)), t = abs(mod(q.x + run.x + 2.3, 4.6) - 2.3); e += hall * 5.0 * smoothstep(0.10 + soft, 0.05 - soft * 0.3, z) * smoothstep(1.7 + soft, 1.5 - soft, t) / (1.0 + 9.0 * soft); }
      float s = r.z > 0.0 ? 1.0 : -1.0, k = (s * 1.93 - p.z) / (abs(r.z) < 0.01 ? 0.01 * s : r.z); vec2 q = p.xy + r.xy * k; float a = s > 0.0 ? lamp.x : lamp.y; q = vec2(mod(q.x - a + 6.9, 13.8) - 6.9, q.y - 2.2); e += step(a, 500.0) * (1.0 - hall) * 5.0 * exp(-dot(q, q) / (0.012 + soft * 0.4)) / (1.0 + 12.0 * soft); c += e * vec3(1.0, 0.94, 0.83) * run.z; }
    return c;
  }
  float soft_ = 0.0; // how blurred the next look into the room is
  // The room of a car, seen along a ray that starts in it or enters it: for windows from afar, for its reflection in glass, floor and poles
  vec3 cabin(vec3 p, vec3 d, vec4 look, vec4 run, vec4 lamp, vec2 head, float folk) {
    float h = half_(), style = look.z, on = lamp.z; d += vec3(lessThan(abs(d), vec3(1e-4))) * 1e-4; vec3 hi = vec3(uFam.x, ${CEIL}, h), lo = vec3(-uFam.x, ${FLOOR}, -h), f = max((lo - p) / d, (hi - p) / d); float t = max(min(f.x, min(f.y, f.z)), 0.0);
    if (folk > 0.0) for (int i = 0; i < 3; i++) { // those on the near bench, in the aisle and across: flat shapes in three planes
      float s = d.z > 0.0 ? 1.0 : -1.0, z = s * (i == 0 ? -h + 0.35 : i == 1 ? 0.12 : h - 0.35), k = (z - p.z) / d.z; if (k < 0.0 || k > t) continue; vec2 q = p.xy + d.xy * k; float n = floor(q.x / 0.46), r = hash21(vec2(n + float(i) * 31.0, floor(look.y * 977.0))), y = q.y - ${FLOOR}, x = q.x - (n + 0.5 + 0.2 * (r - 0.5)) * 0.46; bool door = abs(q.x - doorAt(q.x)) < 0.75; if (i != 1 && door || r > folk * (i == 1 ? 0.35 : 0.85)) continue;
      float top = i == 1 ? 1.62 + 0.14 * fract(r * 77.0) : 1.18 + 0.08 * fract(r * 77.0); vec2 e = vec2(x / 0.095, (y - top) / 0.125); float skin = step(dot(e, e), 1.0), body = step(abs(x), 0.2 - 0.06 * smoothstep(top - 0.35, top - 0.13, y)) * step(y, top - 0.12); if (skin + body < 0.5) continue;
      vec3 a = skin > 0.5 ? (y > top + 0.03 ? vec3(0.03, 0.02, 0.015) : mix(vec3(0.10, 0.05, 0.03), vec3(0.55, 0.36, 0.26), fract(r * 31.0))) : pow(vec3(hash11(r * 91.0), hash11(r * 37.0), hash11(r * 53.0)), vec3(2.2)) * 0.5; return a * cabinLight(vec3(q, z), vec3(0.0, 0.5, -s * 0.86), on, style) * 0.318 * (0.6 + 0.4 * smoothstep(0.0, 1.2, y)); }
    vec3 q = p + d * t, n, a; vec3 tone = cabinTone(style); float g = 0.0;
    if (t == f.y) { if (d.y > 0.0) { float s = abs(abs(q.z) - 0.62); g = 3.2 * on * (1.0 - smoothstep(0.075 - 0.07 * soft_, 0.095 + 0.6 * soft_, s)) / (1.0 + 5.0 * soft_); a = vec3(0.6); n = vec3(0.0, -1.0, 0.0); } else { a = vec3(0.10); n = vec3(0.0, 1.0, 0.0); if (abs(q.z) > h - 0.48 && abs(q.x - doorAt(q.x)) > 0.8) { a = seatTone(style); } } }
    else if (t == f.z) { n = vec3(0.0, 0.0, -sign(d.z)); float w = openings(q.x, q.y, 0.01); a = abs(q.x - doorAt(q.x)) < 0.65 ? vec3(0.36) : q.y < 2.07 && abs(q.x - doorAt(q.x)) > 0.8 ? seatTone(style) : wallTone(style); if (w > 0.0) return mix(a * cabinLight(q, n, on, style) * 0.318, around(q, d, run, lamp, head, 0.08) * 0.8 + 0.02 * on, w); }
    else { n = vec3(-sign(d.x), 0.0, 0.0); a = abs(q.z) < 0.5 && q.y < 2.9 ? vec3(0.05) : wallTone(style); }
    return a * cabinLight(q, n, on, style) * 0.318 + g * tone;
  }`;
const LOOK_GLSL = `
  int m = int(vSurf.z + 0.5); vec2 uv = vSurf.xy; vec3 p = vL, nL = normalize(vLN), toEye = vEye - p; float dist = length(toEye), px = max(dist * 0.0011, 1e-4) / max(abs(dot(nL, toEye / dist)), 0.12); vec3 rd = -toEye / dist;
  float style = vLook.z, seed = vLook.y, open_ = 1.0 - vRun.z, H = uFam.x, h = uFam.y, fine = detailFade(px, 30.0), rough = 0.5, metal = 0.0, gloss = 0.0, ao = 1.0, S = seed * 91.0; vec3 C = vec3(0.4), glow = vec3(0.0), bump = vec3(0.0), hue = uHue[int(vLook.x)];
  bool in_ = abs(p.z) < h - 0.03 && p.y > 1.1 && p.y < 3.21 && !(abs(p.x) > H - 0.02 && nL.x * p.x > 0.0 && m != ${M.sill}) && m != ${M.bellows} && !(m == ${M.sign}) || m == ${M.leafIn}; float dust = noise2(vec2(p.x * 0.8 + S, p.y * 2.0 + p.z)), streak = noise2(vec2(p.x * 11.0 + S, p.y * 0.7));
  if (m == ${M.side} || m == ${M.leaf} || m == ${M.far} || m == ${M.metal}) {
    float flat_ = smoothstep(0.5, 0.9, abs(nL.z)), seam = m == ${M.leaf} ? 0.0 : lineCover(abs(fract(p.x / 2.3 + 0.13) - 0.5) * 2.3, 0.004, px) * flat_; C = vec3(0.60, 0.61, 0.625); metal = 0.9; rough = 0.30 + 0.22 * dust;
    if (style < 0.5 && m != ${M.metal}) { float k = 16.2, w = 6.2832 * k * p.y, on = flat_ * (1.0 - smoothstep(1.80, 1.81, p.y)) * step(0.98, p.y); bump.y += on * 0.62 * cos(w) * detailFade(px, k); C *= 1.0 - on * 0.22 * (0.5 + 0.5 * sin(w + 1.57)) * detailFade(px, k); rough += on * 0.18 * (1.0 - detailFade(px, k)); } // fluted steel
    else if (style < 1.5) { bump.xy += (noiseSlope2(vec2(p.x * 1.3 + S, p.y * 2.1)).yz) * 0.018 * flat_; rough -= 0.08; C *= 0.97 + 0.03 * noise2(vec2(p.x * 2.0, p.y * 260.0)) * fine; }
    if (style > 1.5) { C = p.y > 1.86 ? vec3(0.62, 0.61, 0.56) : vec3(0.012, 0.075, 0.085); metal = 0.0; rough = 0.32 + 0.3 * dust; gloss = 0.7; float chip = smoothstep(0.80, 0.84, noise2(p.xy * 7.0 + S) * 0.7 + 0.3 * noise2(p.xy * 31.0)) * step(p.y, 1.5); C = mix(C, vec3(0.13, 0.06, 0.03), chip); }
    if (m != ${M.metal} || vSurf.w > 1.5) { float b = span(p.y, 2.965, 3.045, px) * flat_; C = mix(C, hue, b); metal *= 1.0 - b; }
    if (m == ${M.metal} && vSurf.w > 1.5 && p.y < 1.7) { float q = p.z * sign(p.x) + (p.y - 0.95) * 0.6, b = span(q, 0.35, 0.72, px) + span(q, 0.80, 0.86, px); C = mix(C, hue, b); metal *= 1.0 - b; }
    C *= 1.0 - 0.6 * seam; float dirt = 0.30 * smoothstep(1.5, 0.86, p.y) + 0.22 * smoothstep(0.55, 0.9, streak) * smoothstep(1.3, 2.9, p.y) + 0.12 * dust; if (in_) dirt *= 0.25; C = mix(C, vec3(0.085, 0.068, 0.05), dirt); metal *= 1.0 - 0.8 * dirt; rough = mix(rough, 0.8, dirt);
    if (m == ${M.far}) { // windows, doors and the room behind
      float d = p.x - doorAt(p.x), o = p.z < 0.0 ? vDoor.x : vDoor.y, a = abs(d), l = a - 0.66 * o, w = openings(p.x, p.y, px); bool way = a < ${LEAF} && p.y > ${FLOOR} && p.y < ${HEAD};
      if (way) { w = l < 0.0 ? 1.0 : span(l, ${PANE[0]}, ${PANE[1]}, px) * span(p.y, ${PANE[2]}, ${PANE[3]}, px); C *= 1.0 - 0.7 * lineCover(abs(l), 0.02, px); }
      bool cabHere = p.x > 0.0 ? mod(vDoor.z, 2.0) > 0.5 : vDoor.z > 1.5; vec3 R = reflect(rd, nL); float F = 0.05 + 0.95 * pow(1.0 - max(dot(-rd, nL), 0.0), 5.0); if (way && l < 0.0) F = 0.0;
      vec3 room = cabHere && abs(p.x) > (uFam.w - 1.0) * 0.5 * uFam.z + 0.75 ? vec3(0.015) : cabin(vec3(p.xy, sign(p.z) * (h - 0.1)), rd, vLook, vRun, vLamp, vHead, fract(vLook.x)); if (room.r > 0.016 || !cabHere) room = mix(room, cabinTone(style) * vLamp.z * (0.9 + 0.9 * smoothstep(200.0, 900.0, dist)), 0.85 * smoothstep(60.0, 220.0, dist) * uNight); // far off by night: a string of lights
      glow += w * (room * 0.86 * (1.0 - F) + around(p, R, vRun, vLamp, vHead, 0.02) * F); C *= 1.0 - w; metal *= 1.0 - w; ao = 1.0 - w; rough = mix(rough, 0.9, w); }
  } else if (m == ${M.roof}) { C = vec3(0.23, 0.235, 0.24) * (0.7 + 0.5 * dust); rough = 0.75; metal = 0.2; if (vSurf.w > 0.5) { float g = step(0.5, fract(p.x * 14.0)) * step(p.y, 3.60) * step(abs(nL.y), 0.5); C *= 1.0 - 0.7 * mix(0.5, g, detailFade(px, 14.0)); } else C *= 1.0 - 0.35 * lineCover(abs(fract(p.x / 1.15) - 0.5) * 1.15, 0.012, px); C = mix(C, vec3(0.06, 0.045, 0.035), 0.5 * dust); }
  else if (m == ${M.rubber}) { C = vec3(0.018); rough = 0.62; gloss = 0.3; }
  else if (m == ${M.floor}) {
    vec2 q = p.xz; float d = abs(p.x - doorAt(p.x)), at = smoothstep(0.75, 0.65, d) * smoothstep(half_() - 0.34, half_() - 0.32, abs(p.z)), speck = hash21(floor(q * 220.0)), wear = noise2(q * vec2(0.9, 2.6) + S), scuff = smoothstep(0.72, 0.9, noise2(vec2(q.x * 3.0 + q.y * 9.0, q.y * 26.0) + S));
    C = (style < 0.5 ? vec3(0.085, 0.080, 0.076) : style < 1.5 ? vec3(0.105, 0.115, 0.125) : vec3(0.075, 0.09, 0.09)) * (0.75 + 0.5 * wear) * mix(vec3(0.82, 0.86, 0.92), vec3(1.2, 1.1, 0.98), hash11(S + 2.0)) * mix(1.0, 0.7 + 0.6 * speck, detailFade(px, 110.0)); { float age = hash11(S + 3.0), trod = smoothstep(0.55, 0.1, abs(p.z) + 0.3 * (noise2(q * 1.7 + S) - 0.5)) + smoothstep(1.0, 0.3, d); C = mix(C, vec3(0.16, 0.15, 0.135), 0.45 * age * clamp(trod, 0.0, 1.0) * (0.4 + 0.6 * noise2(q * 5.0 + S))); float spot = noise2(q * 6.5 + S * 3.0); C *= 1.0 - 0.45 * smoothstep(0.83, 0.87, spot) * (0.3 + 0.7 * age); } C = mix(C, vec3(0.42, 0.33, 0.08), at * step(0.5, fract(p.z * 24.0 + 0.2)) * 0.8); C *= 1.0 - 0.25 * scuff * fine;
    float wet = uWet * open_ + uWet * 0.4; wet = clamp(wet, 0.0, 1.0) * smoothstep(0.35, 0.7, noise2(q * 2.3 + S) + 0.35 * smoothstep(1.6, 0.4, d)); C *= 1.0 - 0.4 * wet; rough = mix(0.34 + 0.25 * wear, 0.08, wet); gloss = mix(0.65, 1.0, wet); ao = smoothstep(0.0, 0.35, half_() - abs(p.z)) * 0.35 + 0.65; if (d > 0.85 && abs(p.z) > half_() - 0.5) ao *= 0.35; }
  else if (m == ${M.panel}) { C = wallTone(style) * (0.93 + 0.1 * dust); rough = 0.42; gloss = 0.55; float g = noise2(vec2(p.x * 40.0, p.y * 9.0)) * noise2(p.xy * 5.0 + S); C *= 1.0 - 0.18 * smoothstep(0.5, 0.75, g) * fine; if (style < 0.5 && p.y < 1.9) C = mix(C, vec3(0.19, 0.105, 0.055) * (0.75 + 0.5 * noise2(vec2(p.x * 2.0 + S, p.y * 60.0))), 0.85 * step(abs(nL.y), 0.4)); C *= 1.0 - 0.45 * lineCover(abs(fract(p.x / 1.15) - 0.5) * 1.15, 0.0025, px) * step(abs(nL.x), 0.5);
    if (vSurf.w > 0.5) { C *= 0.8; float d = max(abs(p.z) - 0.36, abs(p.y - 2.05) - 0.9); C *= 1.0 - 0.7 * lineCover(abs(d), 0.006, px); if (length(vec2(p.z - 0.28, p.y - 2.0)) < 0.03) { C = vec3(0.6); metal = 1.0; } } ao = 0.6 + 0.4 * smoothstep(${FLOOR}, ${FLOOR + 0.5}, p.y); }
  else if (m == ${M.seat}) { float x = fract(uv.x * 1.0), v = uv.y; float one = floor((p.x + 40.0) / ${SEAT}) + S + (p.z > 0.0 ? 50.0 : 0.0), age = hash11(S + 5.0); C = seatTone(style) * (0.8 + 0.35 * hash11(one)) * mix(vec3(1.12, 0.96, 0.92), vec3(0.9, 1.02, 1.1), hash11(S + 9.0)); if (hash11(one + 0.5) < 0.07) C = C.gbr * 0.8 + 0.02; C = mix(C, vec3(dot(C, vec3(0.4))) + 0.02, 0.35 * age); float worn = noise2(vec2(p.x * 6.0, v * 8.0) + S); C = mix(C, C * 1.7 + 0.02, (0.2 + 0.5 * age) * smoothstep(0.75 - 0.35 * age, 0.95 - 0.2 * age, worn)); C *= 0.75 + 0.25 * smoothstep(0.0, 0.05, 0.21 - abs(fract((p.x + 40.0) / ${SEAT}) - 0.5) * ${SEAT} + 0.03); rough = 0.3 + 0.2 * worn; gloss = 0.8; ao = 0.55 + 0.45 * smoothstep(1.5, 1.75, p.y); if (nL.y > 0.6) ao = 1.0; }
  else if (m == ${M.steel} || m == ${M.sill}) { C = vec3(0.66, 0.66, 0.65); metal = 1.0; rough = 0.2 + 0.25 * noise2(vec2(p.y * 14.0, p.x * 9.0)); if (m == ${M.sill}) { rough = 0.42; bump.x += 0.5 * cos(p.x * 320.0) * detailFade(px, 51.0); C *= 0.75; if (in_ && abs(p.x) > H - 0.05) C *= 0.8; } }
  else if (m == ${M.ceiling}) { C = vec3(0.62, 0.62, 0.60); rough = 0.5; float a = abs(p.z), v = step(a, 0.22) * step(0.12, abs(fract(p.x / 2.3) - 0.5)); C *= 1.0 - v * 0.65 * mix(0.5, step(0.5, fract(p.z * 42.0)), detailFade(px, 42.0)); C *= 1.0 - 0.4 * lineCover(abs(a - 0.24), 0.003, px); }
  else if (m == ${M.lamp}) { float g = abs(fract((p.x + 40.0) / 1.24) - 0.5) * 1.24; C = vec3(0.7); glow = cabinTone(style) * vLamp.z * 3.4 * (1.0 - smoothstep(0.598 - px, 0.606 + px, g)) * (0.85 + 0.15 * cos((abs(p.z) - 0.62) * 30.0)); }
  else if (m == ${M.under} || m == ${M.wheel} || m == ${M.spring}) { C = mix(vec3(0.045, 0.043, 0.042), vec3(0.12, 0.085, 0.055), 0.35 + 0.5 * dust); rough = 0.85; if (vSurf.w > 1.5) { float g = step(0.45, fract(p.y * 21.0)) * step(0.25, fract(p.x * 0.9 + S)); C *= 1.0 - 0.5 * mix(0.5, g, detailFade(px, 21.0)) * step(0.5, abs(nL.z)); } if (m == ${M.spring}) C = vec3(0.24, 0.17, 0.05); if (m == ${M.wheel}) { float r = length(uv); C = vec3(0.16, 0.13, 0.11); metal = 0.6; rough = 0.55; if (abs(nL.z) < 0.5) { C = vec3(0.6); metal = 1.0; rough = 0.2; } } ao = 0.55; }
  else if (m == ${M.mask}) { C = vec3(0.012, 0.013, 0.015); rough = 0.1; gloss = 1.0; if (vSurf.w > 2.5 && p.y > ${FACE[0]} && p.y < ${FACE[1]} && abs(p.z) < h - 0.16) glow += vec3(0.02, 0.018, 0.015) * vLamp.z; }
  else if (m == ${M.strip} || m == ${M.sign}) { bool s = m == ${M.strip}; C = vec3(0.01); rough = 0.25; gloss = 0.6; vec2 q = vec2(s ? uv.x : uv.x * 0.5, 1.0 - (vLook.w * 160.0 + (s ? 1.0 - uv.y : 1.0 - uv.y) * (s ? 96.0 : 64.0) + (s ? 0.0 : 96.0)) / 512.0); if (vLook.w >= 0.0) glow = texture2D(uText, q).rgb * vLamp.z * (s ? 0.85 : 1.5); }
  else if (m == ${M.head} || m == ${M.tail}) { bool front = vSurf.w > 0.0, first = front == (vLamp.w > 0.0) && (front ? mod(vDoor.z, 2.0) > 0.5 : vDoor.z > 1.5); C = vec3(0.3); rough = 0.2; if (m == ${M.head}) { glow = first ? vec3(1.0, 0.97, 0.88) * 9.0 * (0.75 + 0.25 * cos(p.z * 70.0)) : vec3(0.0); } else { C = vec3(0.2, 0.01, 0.01); glow = first ? vec3(0.0) : vec3(2.6, 0.07, 0.04); } }
  else if (m == ${M.card}) { float k = vSurf.w * 13.7 + floor(seed * 40.0), a = hash11(k), b = hash11(k + 3.1), t = hash11(k + 7.7); vec2 q = uv - 0.5; q.x *= 4.4; vec3 c0 = mix(vec3(0.3 + 0.25 * b), 0.08 + 0.42 * vec3(a, b, t), 0.55), c1 = mix(vec3(0.08 + 0.4 * a), 0.06 + 0.6 * vec3(t, a, b), 0.6); // invented pictures: no words, no brands
    float s = t < 0.33 ? length(q - vec2(1.0 - 2.0 * a, 0.1)) - 0.34 : t < 0.66 ? abs(q.y - 0.3 * sin(q.x * (2.0 + 3.0 * a) + b * 6.0)) - 0.13 : max(abs(q.x + q.y * 0.8 + a) - 0.5, abs(q.y) - 0.3); C = mix(c0, c1, clamp(0.5 - s / (px * 6.0 + 0.01), 0.0, 1.0)); float w = step(abs(q.y + 0.24 - 0.13 * b), 0.028) * step(q.x, 0.4 + b) * step(-1.6, q.x) * step(0.22, hash11(floor(q.x * 13.0) + k)); C = mix(C, vec3(0.75), w); C *= 1.0 - step(0.47, abs(uv.y - 0.5)) * 0.8 - step(2.16, abs(q.x)) * 0.8; rough = 0.25; gloss = 0.5; }
  else if (m == ${M.bellows}) { C = vec3(0.03, 0.031, 0.033) * (0.8 + 0.8 * dust); rough = 0.8; ao = 0.6; } else if (m == ${M.strap}) { C = vSurf.w > 0.5 ? vec3(0.05) : vec3(0.02); rough = 0.4; gloss = 0.5; }
  else if (m == ${M.doorlamp}) { C = vec3(0.2, 0.1, 0.02); glow = vec3(3.2, 1.25, 0.12) * step(0.02, vSurf.w < 0.0 ? vDoor.x : vDoor.y); }
  else if (m == ${M.leafIn}) { C = style < 0.5 ? wallTone(0.0) * 0.8 : vec3(0.50, 0.51, 0.52); metal = style < 0.5 ? 0.0 : 0.7; rough = 0.38 + 0.2 * noise2(vec2(p.x * 3.0, p.y * 180.0)) * fine; gloss = 0.4; ao = 0.6 + 0.4 * smoothstep(${FLOOR}, ${FLOOR + 0.5}, p.y); }
  // Weather, on what lies under the open sky
  if (!in_) { float wet = uWet * open_, up = nL.y; C *= 1.0 - 0.3 * wet * (1.0 - metal); rough = mix(rough, 0.12, 0.7 * wet * step(0.86, p.y)); gloss = max(gloss, wet * step(0.86, p.y)); vec2 run_ = noiseSlope2(vec2(p.x * 46.0 + S, p.y * 7.0 + uTime * (0.6 + 2.0 * uRain))).yz; bump.xy += run_ * vec2(0.05, 0.01) * wet * step(up, 0.5) * detailFade(px, 46.0);
    float snow = uSnow * open_ * (smoothstep(0.45, 0.75, up + 0.25 * (noise2(p.xz * 2.4 + S) - 0.5)) + 0.35 * step(p.y, 0.9) * step(0.55, noise2(p.xy * 6.0 + S))); C = mix(C, vec3(0.80, 0.83, 0.88), clamp(snow, 0.0, 1.0)); metal *= 1.0 - clamp(snow, 0.0, 1.0); rough = mix(rough, 0.9, clamp(snow, 0.0, 1.0)); gloss *= 1.0 - clamp(snow, 0.0, 1.0); }
  { vec3 n = normalize(nL + bump), R = reflect(rd, n); float F = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0) * (1.0 - 0.7 * rough); soft_ = clamp((rough - 0.12) * 2.0, 0.0, 1.0); if (metal + gloss > 0.02 && dist < 140.0) { vec3 e = in_ ? cabin(p + n * 0.01, R, vLook, vRun, vLamp, vHead, 0.0) : around(p, R, vRun, vLamp, vHead, rough * 0.6); glow += e * mix(vec3(F * gloss * (1.0 - 0.5 * rough)), C * (1.0 - 0.45 * rough), metal) * ao; } else glow += (in_ ? vec3(0.1) * vLamp.z : around(p, R, vRun, vLamp, vHead, 0.4)) * C * metal * 0.7; }
  diffuseColor.rgb = max(C, 0.0);`;
const PASS_GLSL = 'flat varying vec4 vDoor, vRun, vLamp, vLook; flat varying vec2 vHead; flat varying vec3 vEye, vAx, vAy; varying vec3 vL, vLN; varying vec4 vSurf;';
const PLACE_GLSL = `vDoor = aDoor; vRun = aRun; vLamp = aLamp; vLook = aLook; vSurf = aSurf; vL = position; vLN = normal; carPart(vL, vLN); { mat4 w = modelMatrix * instanceMatrix; vHead = normalize(w[0].xz); vEye = (cameraPosition - w[3].xyz) * mat3(w); vAx = mat3(viewMatrix) * w[0].xyz; vAy = mat3(viewMatrix) * w[1].xyz; } if (int(aSurf.z + 0.5) == ${M.strap}) vL.y = mix(${FLOOR + 1.86}, vL.y, smoothstep(0.7, 1.1, distance(vL.xz, vEye.xz))); /* a strap before the lens is drawn up to its rail */`;
// The sweep of a tunnel lamp comes in through the windows and wanders over seats and floor
const SWEEP_GLSL = `vec3 sweep(vec3 p, vec3 n, vec4 run, vec4 lamp) { float e = 0.0; for (int i = 0; i < 2; i++) { float s = i == 0 ? 1.0 : -1.0, a = i == 0 ? lamp.x : lamp.y; vec3 q = vec3(a + 13.8 * round((p.x - a) / 13.8), 2.2, s * 1.9) - p; float k = (s * half_() - p.z) / q.z, r2 = dot(q, q); vec2 w = p.xy + q.xy * k; e += step(a, 500.0) * openings(w.x, w.y, 0.03 + 0.1 * (1.0 - k)) * (0.25 + 0.75 * max(dot(n, q) / sqrt(r2), 0.0)) / (r2 + 0.6); } return e * run.z * (1.0 - inHall(p.x, run)) * 1.1 * vec3(1.0, 0.94, 0.83); }`;
const SHADE_GLSL = `#include <lights_fragment_end>
  { float sky = in_ ? 0.30 : 1.0; reflectedLight.directDiffuse *= open_; reflectedLight.directSpecular *= open_; reflectedLight.indirectDiffuse *= open_ * sky * ao; reflectedLight.indirectSpecular *= open_ * sky;
    bool cab = in_ && abs(p.x) > (uFam.w - 1.0) * 0.5 * uFam.z + 0.77 && (p.x > 0.0 ? mod(vDoor.z, 2.0) > 0.5 : vDoor.z > 1.5);
    vec3 n = normalize(nL + bump); if (!in_ && vRun.z > 0.0) BAKED; reflectedLight.indirectDiffuse += (in_ ? cabinLight(p, n, cab ? 0.1 : vLamp.z, style) * ao + sweep(p, n, vRun, vLamp) : below(p, n, vRun, vLamp, uFam.y) * vRun.z * ao) * BRDF_Lambert(material.diffuseColor); }`;

function materials(ctx, f, text) {
  const { THREE } = ctx, w = f.pitch / 2 - LEAF - POCKET, [a, b] = ends(f), V = (...v) => ({ value: new THREE.Vector4(...v) });
  const own = { ...ctx.uniforms, ...hallOf(ctx), uFam: V(f.H, f.half, f.pitch, f.doors.length), uFam2: V(w, a, b, f.bogie), uHue: { value: HUES.map(h => new THREE.Color().setRGB(...h)) }, uText: { value: text } };
  const body = new THREE.MeshStandardMaterial(), depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  body.onBeforeCompile = s => {
    Object.assign(s.uniforms, own);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${PARTS_GLSL}\n${PASS_GLSL}`).replace('#include <beginnormal_vertex>', `${PLACE_GLSL}\nvec3 objectNormal = vLN;`).replace('#include <begin_vertex>', 'vec3 transformed = vL;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${ctx.lookGLSL}${ctx.noiseGLSL}${LIGHT_GLSL}${ROOM_GLSL}${SWEEP_GLSL}\nuniform sampler2D uText; ${PASS_GLSL}`)
      .replace('#include <color_fragment>', LOOK_GLSL).replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nroughnessFactor = clamp(rough, 0.06, 1.0); metalnessFactor = clamp(metal, 0.0, 1.0) * 0.9;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + vAx * bump.x + vAy * bump.y);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += glow;').replace('#include <lights_fragment_end>', SHADE_GLSL);
  };
  body.customProgramCacheKey = () => 'train';
  depth.onBeforeCompile = s => { Object.assign(s.uniforms, own); s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${PARTS_GLSL}`).replace('#include <begin_vertex>', 'vec3 transformed = position, turned = normal; carPart(transformed, turned);'); };
  depth.customProgramCacheKey = () => 'train depth';
  const glass = new THREE.ShaderMaterial({ name: 'train glass', uniforms: own, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `${PARTS_GLSL}\n${PASS_GLSL}\nvoid main() { ${PLACE_GLSL} gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(vL, 1.0); }`,
    fragmentShader: `#include <common>\n${ctx.lookGLSL}${ctx.noiseGLSL}${LIGHT_GLSL}${ROOM_GLSL}${PASS_GLSL}
      void main() { // both panes in one: what it mirrors, dust and scratches on it, rain on the outside
        vec3 p = vL, n = normalize(vLN), rd = normalize(p - vEye); if (dot(n, rd) > 0.0) n = -n; bool front = vSurf.w > 0.5, within = front ? abs(vEye.x) < abs(p.x) : abs(vEye.z) < uFam.y; float open_ = 1.0 - vRun.z, S = vLook.y * 91.0, dist = distance(p, vEye), px = dist * 0.0011;
        vec2 uv = front ? p.zy : p.xy; float haze = 0.03 + 0.05 * noise2(uv * vec2(2.0, 3.0) + S) * noise2(uv * 9.0), edge = noise2(uv * 1.7 + S); // rubbed with sleeves and cleaned by machines
        float a = hash11(floor(uv.x * 3.0) + S) * 3.0, sc = noise2(vec2(uv.x * cos(a) + uv.y * sin(a), uv.y * cos(a) - uv.x * sin(a)) * vec2(3.0, 420.0)); haze += 0.07 * smoothstep(0.86, 0.93, sc) * detailFade(px, 420.0) * step(0.4, edge);
        vec3 add = vec3(0.0), m = n; float drop = 0.0; if (uWet * open_ > 0.01) { vec2 g = uv * vec2(38.0, 30.0) + vec2(0.0, uTime * 0.25 * uRain); vec2 i = floor(g), c = fract(g) - 0.5 - (hash22(i + S) - 0.5) * 0.5; float r = 0.10 + 0.22 * hash21(i + 3.0); drop = (1.0 - smoothstep(r - 0.08, r, length(c))) * step(hash21(i + 9.0), 0.75 * uWet) * open_ * detailFade(px, 38.0); float w = noise2(vec2(uv.x * 26.0, uv.y * 1.6 + uTime * (0.4 + uRain))); drop = max(drop, 0.5 * smoothstep(0.76, 0.84, w) * uRain * open_); m = normalize(n + vec3(front ? 0.0 : c.x, c.y, front ? c.x : 0.0) * 2.0 * drop); }
        float F0 = within ? 0.15 : 0.08, F = F0 + (1.0 - F0) * pow(1.0 - clamp(dot(-rd, m), 0.0, 1.0), 5.0); vec3 R = reflect(rd, m), e; bool cab = front || abs(p.x) > (uFam.w - 1.0) * 0.5 * uFam.z + 0.75 && (p.x > 0.0 ? mod(vDoor.z, 2.0) > 0.5 : vDoor.z > 1.5);
        if (within) e = cab ? vec3(0.01) : cabin(p + n * 0.02, R, vLook, vRun, vLamp, vHead, fract(vLook.x)); else e = around(p, R, vRun, vLamp, vHead, 0.01);
        vec3 lit = (cabinLight(p, vec3(0.0, 1.0, 0.0), cab ? 0.05 : vLamp.z, vLook.z) + below(p, within ? -n : n, vRun, vLamp, uFam.y) * vRun.z + (uSkyColor * 0.4 + uHorizonColor * 0.5) * open_ * 1.5) * 0.25;
        float alpha = clamp(F + haze + 0.10 + 0.12 * drop, 0.0, 1.0); gl_FragColor = vec4(e * F + lit * haze + drop * (uHorizonColor * 0.10 + 0.02), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  return { body, depth, glass };
}
// One colour of our own for each trunk line, linear light: even steps round the wheel, turned so that none repeats a sign in the street
const wheel = (L, c, a) => { const x = c * cos(a), y = c * sin(a), l = (L + 0.3963 * x + 0.2158 * y) ** 3, m = (L - 0.1056 * x - 0.0639 * y) ** 3, s = (L - 0.0895 * x - 1.2915 * y) ** 3; return [4.0767 * l - 3.3077 * m + 0.231 * s, -1.2685 * l + 2.6098 * m - 0.3413 * s, -0.0042 * l - 0.7034 * m + 1.7076 * s].map(v => clamp(v, 0.004, 1)); };
export const HUES = Array.from({ length: 12 }, (_, i) => wheel(i % 2 ? 0.62 : 0.74, 0.13, (i * 5 % 12) / 12 * TAU + 4.01));
const NEW = new Set(['2', '4', '5', '6', '6X', '7', '7X', 'E', 'F', 'FX', 'J', 'Z', 'L', 'M', 'N', 'Q', 'R']); // lines with the newer, smooth cars
const styleOf = line => line.id === 'SI' ? 2 : NEW.has(line.id) ? 1 : 0;
const ROOMS = 18, GUESTS = 14, HULLS = 16; // rooms with drawn people: cars, then platforms, then the two ferries

// The passengers of streetlife.js, standing in a car or on a platform instead of the street. aRoom: which one, 1 if just risen from a seat
const swap = (text, pairs) => pairs.reduce((s, [a, b]) => { if (!s.includes(a)) console.warn('trains: the people of streetlife.js have changed near', a); return s.replace(a, b); }, text);
const riders = body => swap(body, [
  ['aAct.z * (1.0 - sit) : IS(pose, 6.0)', 'aAct.z * (1.0 - sit) : max(IS(pose, 6.0) * smoothstep(0.0, 0.8, t), aRoom.y * (1.0 - smoothstep(0.0, 0.5, t)))'],
  ['if (IS(pose, 8.0) > 0.5 && !steered) { act = 6.0; much = 1.0; }', 'if (IS(pose, 8.0) + IS(pose, 12.0) > 0.5) { act = pose > 10.0 ? 6.0 : 8.0; much = smoothstep(0.0, 0.6, t); }'],
  ['2.55 + 0.1 * sin(uTime * 4.0)', '2.55'], ['u2 = mix(0.45, 1.3, r); f2 = mix(0.9, 0.3, r); i2 = 0.1; o2 = 0.12;', 'u2 = mix(upper, 1.3, r); f2 = mix(fore, 0.3, r); i2 = 0.1; o2 = 0.12;'],
  ['{ vec3 way_ = (modelViewMatrix * vec4(mix(aSeg.x, aSeg.z, k), mix(aHow.x, aHow.y, k) + 0.9 * H, mix(aSeg.y, aSeg.w, k), 1.0)).xyz; if (length(way_) < 1.05) P = vec3(0.0, -99.0, 0.0); }', '']]) + `
  { vec3 far_ = P - vec3(mix(aSeg.x, aSeg.z, k), mix(aHow.x, aHow.y, k) + 0.9 * H, mix(aSeg.y, aSeg.w, k)); int r = int(aRoom.x + 0.5); vRun = uRunR[r]; vLamp = uLampR[r]; vL = P; vLN = N; mat4 c = uCar[r]; vec4 b = uBend[r]; if (b.w > 0.0) { // a platform that bends: bend() of js/transit.js, summed here
    float t = clamp(P.x, -b.w, b.w), s, a; vec2 m = vec2(0.0), d; for (int i = 0; i < 8; i++) { s = (float(i) + 0.5) / 8.0 * t; a = s * (b.x + s * (b.y + s * b.z)); m += vec2(cos(a), sin(a)); } a = t * (b.x + t * (b.y + t * b.z)); d = vec2(cos(a), sin(a)); P.xz = m * t / 8.0 + d * (P.x - t) + P.z * vec2(-d.y, d.x); N.xz = vec2(N.x * d.x - N.z * d.y, N.x * d.y + N.z * d.x); far_.xz = vec2(far_.x * d.x - far_.z * d.y, far_.x * d.y + far_.z * d.x); } P = (c * vec4(P, 1.0)).xyz; N = mat3(c) * N; vGlow = vec3(0.0); if (length((modelViewMatrix * vec4(P - mat3(c) * far_, 1.0)).xyz) < (vLamp.y > 0.5 ? 0.35 : 1.05)) P = vec3(0.0, -99.0, 0.0); }`; // too near the lens: the whole person goes, as in the street
function guests(ctx, S) {
  const { THREE } = ctx, zero = { value: 0 }, rooms = { uCar: { value: Array.from({ length: ROOMS }, () => new THREE.Matrix4()) }, uRunR: { value: Array.from({ length: ROOMS }, () => new THREE.Vector4()) }, uLampR: { value: Array.from({ length: ROOMS }, () => new THREE.Vector4()) }, uBend: { value: Array.from({ length: ROOMS }, () => new THREE.Vector4()) } };
  const { mat } = S.shaded(ctx, 'train people', `${S.PEOPLE_DECL}\nattribute vec2 aRoom; uniform mat4 uCar[${ROOMS}]; uniform vec4 uRunR[${ROOMS}], uLampR[${ROOMS}], uBend[${ROOMS}]; flat varying vec4 vRun, vLamp; varying vec3 vL, vLN;`, riders(S.PEOPLE_BODY), { roughness: 0.82 }, S.PEOPLE_FRAG, S.PEOPLE_NORMAL), own = mat.onBeforeCompile;
  mat.onBeforeCompile = s => {
    own(s); Object.assign(s.uniforms, rooms, hallOf(ctx), { uBrolly: zero, uCold: zero, uRain: zero, uSnowfall: zero, uNight: zero, uDark: ctx.uniforms.uNight }); // indoors
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nflat varying vec4 vRun, vLamp; varying vec3 vL, vLN; uniform float uDark; ${LIGHT_GLSL}`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      { float open_ = 1.0 - vRun.z; bool place = vLamp.w > 2.5; float sky = place ? 1.0 : 0.3; vec3 n = normalize(vLN); if (place && vRun.z > 0.0) BAKED; reflectedLight.directDiffuse *= open_; reflectedLight.directSpecular *= open_; reflectedLight.indirectDiffuse *= open_ * sky; reflectedLight.indirectSpecular *= open_ * sky;
        reflectedLight.indirectDiffuse += (place ? gHall >= 0.0 ? gHall * vec3(1.0, 0.95, 0.84) : (0.5 + 1.5 * max(dot(n, normalize(vec3(0.0, 1.0, 0.25 * sign(n.z)))), 0.0)) * max(vRun.z, 0.45 * uDark) * vec3(1.0, 0.94, 0.83) : cabinLight(vL, n, vLamp.z, vLamp.w)) * BRDF_Lambert(material.diffuseColor); }`);
  };
  mat.customProgramCacheKey = () => 'train people';
  const W = 38, FIELDS = [['aSeg', 4, 0], ['aTim', 4, 4], ['aWho', 4, 8], ['aKerb', 2, 12], ['aHow', 4, 14], ['aFeet', 4, 18], ['aLift', 4, 22], ['aHead', 4, 26], ['aAct', 4, 30], ['aRoom', 2, 34], ['aSteer', 1, 36]];
  const pack = (name, g, cap) => { const b = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * W), W).setUsage(THREE.DynamicDrawUsage); for (const [k, n, o] of FIELDS) g.setAttribute(k, new THREE.InterleavedBufferAttribute(b, n, o)); g.instanceCount = 0; g.setDrawRange(0, g.userData.dry ?? Infinity); const mesh = new THREE.Mesh(g, mat); mesh.name = name; return { mesh, g, b, a: b.array, cap, n: 0 }; };
  const near = pack('train people near', S.person(THREE, false), 36), soft = pack('train people soft', S.softPerson(THREE, false), 460);
  const put = (c, room, p, y) => {
    if (c.n >= c.cap) return; const a = c.a, o = c.n++ * W, still = p.x === p.x0 && p.z === p.z0, s = still && p.room.body && p.leg >= p.legs.length ? p.spot : null, bare = !p.room.body;
    a[o] = p.x0; a[o + 1] = p.z0; a[o + 2] = p.x; a[o + 3] = p.z; a[o + 4] = still ? p.t1 : p.t0; a[o + 5] = still ? p.t1 + 0.01 : p.t1; a[o + 6] = p.yaw0; a[o + 7] = p.yaw; a[o + 8] = p.look; a[o + 9] = p.tall; a[o + 10] = still ? 0 : 1; a[o + 11] = p.look * 6; a[o + 12] = a[o + 13] = 1e4;
    a[o + 14] = p.y0 ?? y; a[o + 15] = p.y1 ?? y; a[o + 16] = p.pose ? p.pose : s ? s.sit ? 6 : p.off ? 5 : s.pole ? 8 : p.way < 0.6 ? 12 : 5 : still && bare && p.way < 0.45 ? 5 : 0; a[o + 17] = 0; a[o + 34] = room; a[o + 35] = !still && p.rose === p.t0 ? 1 : 0; a[o + 36] = 0;
  };
  return { near, soft, rooms, put, W, meshes: [near.mesh, soft.mesh] };
}

// ---------------------------------------------------------------- Text
// Three trains at most can be read at once. Each has a strip (what comes next) and a sign (line and last stop), in our own layout: a slanted tab with the line's letter, stops on a rising line of ticks.
function sheet(THREE) {
  const c = Object.assign(document.createElement('canvas'), { width: 1024, height: 512 }), g = c.getContext('2d', { willReadFrequently: false }), tex = new THREE.CanvasTexture(c), FONT = '"Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", sans-serif'; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; g.textBaseline = 'middle';
  const css = i => { const e = v => round(255 * (v < 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); return `rgb(${HUES[i].map(e)})`; }, fit = (s, w, size, x, y, weight = 600) => { g.font = `${weight} ${size}px ${FONT}`; g.fillText(s, x, y, w); };
  const tab = (x, y, h, l) => { const w = h * 0.95; g.fillStyle = css(l.trunk); g.beginPath(); g.moveTo(x + h * 0.22, y); g.lineTo(x + w + h * 0.22, y); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.fill(); g.fillStyle = '#0a0c10'; g.textAlign = 'center'; fit(l.id === 'GS' || l.id === 'FS' || l.id === 'H' ? 'S' : l.id === 'SI' ? 'SI' : l.id[0], w * 0.8, h * 0.82, x + w / 2 + h * 0.11, y + h * 0.54, 700); g.textAlign = 'left'; return x + w + h * 0.5; };
  return { tex, draw(slot, net, p, k, say, doors = '') { // say: see calling(); k: the stop it stands at, else the one before
    const there = say === 1, y = slot * 160, l = net.lines[p.line], names = p.stops.map(s => net.stations[s].name), next = there ? k : min(k + 1, names.length - 1), few = names.slice(next, next + 4), last = names.length - 1;
    g.fillStyle = '#04060a'; g.fillRect(0, y, 1024, 160); let x = tab(10, y + 14, 66, l);
    if (say > 1) { g.fillStyle = '#ffd98a'; fit(say === 2 ? 'The next stop is' : `Doors open on ${doors}`, 300, 26, x, y + 24, 500); g.fillStyle = '#f2f4f1'; fit(few[0], 1010 - x, 50, x, y + 64, 700); }
    else { g.fillStyle = there ? '#ffd98a' : '#8fa3b5'; fit(there ? 'at' : 'next', 60, 24, x, y + 30, 500); g.fillStyle = '#f2f4f1'; fit(few[0], 340, 46, x, y + 62, 700); x += 366; const w = (1024 - x - 12) / max(3, 1);
    for (let i = 1; i < few.length; i++) { const X = x + (i - 1) * w, Y = y + 74 - i * 9; g.strokeStyle = css(l.trunk); g.lineWidth = 5; g.beginPath(); g.moveTo(X - 14, Y + 9); g.lineTo(X + 8, Y); g.lineTo(X + w - 14, Y); g.stroke(); g.fillStyle = '#f2f4f1'; g.fillRect(X + 4, Y - 9, 5, 18); g.fillStyle = '#c9d2d6'; fit(few[i], w - 26, 27, X + 2, Y - 24, 600); }
    if (few.length < 4) { g.fillStyle = '#8fa3b5'; fit('last stop', 200, 26, x + (few.length - 1) * w + 6, y + 48, 500); } }
    x = tab(6, y + 102, 50, l); g.fillStyle = '#ffc861'; fit(names[last], 500 - x, 42, x, y + 129, 700); tex.needsUpdate = true;
  } };
}

// ---------------------------------------------------------------- Drawing
const SEE = 38, WIDE = 28; // metres to which a car is drawn with its inside; numbers of a drawn car beside its matrix
const service = (net, p, k) => { const s = (p.mine ??= [])[k]; if (s) return s; const v = p.via[k], S = net.stations[v.station], t = S.tracks[v.track], w = way(net, p).at[k].way; let sides = 0; for (const q of S.platforms) { if (q.z0 > t.z && q.z0 - t.z < FACES) sides |= w > 0 ? 1 : 2; else if (q.z1 < t.z && t.z - q.z1 < FACES) sides |= w > 0 ? 2 : 1; } return p.mine[k] = { half: S.platforms.length ? S.half : 0, sides, station: v.station }; };

export const hallOf = ctx => ctx.hall ??= { uLight: { value: null }, uHall: { value: new ctx.THREE.Matrix4() }, uRoom: { value: Array.from({ length: 3 }, () => new ctx.THREE.Vector4()) } };
/** For materials that trains shine on: uHeads is headsOf(ctx), written by js/underground.js; w from the render origin. Nothing under the deck of the train is lit. */
export const HEADS_GLSL = `uniform vec4 uHeads[8]; vec3 headlight(vec3 w, vec3 n) { vec3 e = vec3(0.0); for (int j = 0; j < 4; j++) { vec4 h = uHeads[j * 2]; if (h.w == 0.0) continue; vec3 d = h.xyz - w; float l = dot(d, d), low = smoothstep(-2.6, -2.0, -d.y); d *= inversesqrt(l); float c = max(0.0, -dot(d, uHeads[j * 2 + 1].xyz)); e += h.w * low * vec3(1.0, 0.94, 0.8) * pow(c, 24.0) * 900.0 / (l + 25.0) * max(0.0, dot(n, d)); } return e; }`;
export const headsOf = ctx => ctx.uniforms.uHeads ??= { value: Array.from({ length: 8 }, () => new ctx.THREE.Vector4()) };

export function install(ctx) { start(ctx).catch(e => console.error('[trains.js] start:', e)); }
async function start(ctx) {
  const { THREE, camera, uniforms: U } = ctx, [env, S, T] = await Promise.all([import('./env.js'), import('./streetlife.js'), attach(ctx)]); if (!T) return; // no network file: a city without trains
  const { net } = T;
  ctx.lookGLSL = env.UNIFORMS_GLSL + env.SKY_GLSL; const calm = matchMedia('(prefers-reduced-motion: reduce)'), text = sheet(THREE), group = new THREE.Group(), crowd = guests(ctx, S), anchor = group.position; group.name = 'trains';
  const FIELDS = ['aDoor', 'aRun', 'aLamp', 'aLook', 'aMove', 'aBend'], fams = Object.values(FAMILY).map(f => {
    const m = materials(ctx, f, text.tex), make = (name, g, mat, cap, data, layer) => {
      const o = new THREE.InstancedMesh(g, mat, cap); o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); data ??= { b: new THREE.InstancedInterleavedBuffer(new Float32Array(cap * WIDE), WIDE).setUsage(THREE.DynamicDrawUsage), m: o.instanceMatrix, n: 0, open: 0, cap }; o.instanceMatrix = data.m;
      FIELDS.forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(data.b, 4, i * 4))); Object.assign(o, { name: `${name} ${f.name}`, frustumCulled: false, count: 0, data }); o.layers.set(layer); group.add(o); return o;
    };
    const near = make('train', carShape(THREE, f), m.body, 26, null, 0), glass = make('train glass', glassShape(THREE, f), m.glass, 26, near.data, 1), far = make('train far', farShape(THREE, f), m.body, 640, null, 0);
    for (const o of [near, far]) { o.castShadow = o.receiveShadow = true; o.customDepthMaterial = m.depth; o.onBeforeShadow = () => { o.count = o.data.open; }; o.onAfterShadow = () => { o.count = o.data.n; }; } glass.renderOrder = 3;
    return { f, near, glass, far };
  });
  for (const o of crowd.meshes) { o.frustumCulled = false; o.layers.set(1); o.receiveShadow = true; group.add(o); }
  const flash = sparks(THREE, U); group.add(flash.mesh); ctx.scene.add(group);

  // ---- what runs
  const bodies = new Map(), places = new Map(), near_ = [], list = [], cars = [], close = [], trips = [], glow = { right: -0, left: -0 }, F = { at: -0, x: -0, y: -0, z: -0, yaw: -0, slope: -0, kind: 0 }, B = { ...F }, slots = [null, null, null], heads = Array.from({ length: 4 }, () => ({ x: -0, y: -0, z: -0, dx: -0, dz: -0, on: 0, d: INF, of: null }));
  const api = ctx.trains = { list, places, heads, bodies, body: id => bodies.get(id), solids: (body, car) => solids(body.fam, car) }, DAY = 86400; let hour = ctx.hour, turning = 0, look = 0, shown = 0, closest = 0, clock = T.clock, frame = 0, was = -1, refresh = 0, below = false;
  const makeCar = () => ({ x: -0, y: -0, z: -0, yaw: -0, pitch: -0, roll: -0, vx: -0, vy: -0, vz: -0, yawRate: -0, front: false, back: false, left: -0, right: -0, m: new THREE.Matrix4(), d: INF, s: -0, near: false, under: -1.5, heave: -0, turnF: -0, turnB: -0, body: null, k: 0, room: -1, seen: true, fresh: true, rank: -0, bay: -1, lampR: -0, lampL: 6.9, dark: 0 });
  const begin = q => {
    const p = net.pats[q.p], line = net.lines[p.line]; if (!line.car) return null; const f = familyOf(net, p.line), seed = num(q.id) / 99991, b = { trip: q, line: p.line, p, fam: f, n: line.cars, pos: posOf(net, q, T.clock, { at: -0, v: -0, a: -0, door: -0, stop: 0, s: -0, left: -0, empty: false, phase: 0 }), cars: [], crew: null, seed, style: styleOf(line), j: 0, near: INF, slot: -1, strap: -0, told: -1, full: -0, side: 0, wheel: -0, live: 0, along: -0, serve: null, spark: -INF, went: -INF, say: 0 };
    for (let k = 0; k < b.n; k++) b.cars.push(Object.assign(makeCar(), { body: b, k, front: k === 0, back: k === b.n - 1 })); return b;
  };
  const by = (s, P, more) => (s.x - P.x) ** 2 + (s.z - P.z) ** 2 < (s.half + more) ** 2; // by itself: census() runs too seldom to be compiled well, this does not
  function census() { // which trains are near enough to be drawn
    const P = camera.position; T.near(P.x, P.z, below ? 620 : 3300, trips); look++;
    for (let i = 0; i < trips.length; i++) { const q = trips[i]; let b = bodies.get(q.id); if (!b) { b = begin(q); if (!b) continue; bodies.set(q.id, b); list.push(b); } b.trip = q; b.live = look; }
    for (let i = list.length; i--;) { const b = list[i]; if (b.live === look || T.riding === b.trip.id) continue; if (b.slot >= 0) { slots[b.slot] = null; b.slot = -1; } bodies.delete(b.trip.id); list.splice(i, 1); }
    const h = T.clock / 3600 % 24, share = crowding(h, (T.weekday + floor(T.clock / DAY)) % 7 > 4);
    for (const b of list) { b.full = clamp(share * (0.7 + 0.6 * b.seed)); if (b.near < 75 && !b.crew) b.crew = makeCrew(net, b, b.full); else if (b.near > 130 && b.crew) b.crew = null; }
    for (let i = 0; i < net.stations.length; i++) { const s = net.stations[i], has = places.get(s.i); if (!has && !by(s, P, 60)) continue; if (s.platforms.length && !has) { const u = ctx.underground?.plan?.(s.i), pl = makePlace(net, s.i, u?.exits, u?.keep); pl.m = new THREE.Matrix4(); pl.share = share; pl.step(U.uTime.value, share, true); places.set(s.i, pl); } else if (has && !by(s, P, 110)) places.delete(s.i); else if (has) has.share = share;
      const pl = places.get(s.i); if (pl) hall(pl, s); }
    near_.length = 0; for (const pl of places.values()) near_.push(pl);
  }
  function hall(pl, s) { // the people between street and platform, once the plan of the station is there
    const u = ctx.underground?.plan?.(s.i); if (!pl.hall) { if (!u?.rects || u.i !== s.i) return; pl.hall = makeHall(u); pl.hall.room = pl; pl.hall.late = 90; pl.eye = { x: 0, z: 0, y: 0, fx: 1, fz: 0 }; pl.hero = { x: 0, z: 0, y: 0 }; pl.up = (p, to) => { const q = to.f && ctx.stairs?.get(`${pl.hall.key} ${to.f.e.k}`); if (q) { q.up ??= []; if (q.up.length < 6) q.up.push({ look: p.look, tall: p.tall }); } }; }
    pl.hall.key = u?.key; if (pl.hall.ready && u) for (const e of pl.hall.nav.outs) { const q = e.f && ctx.stairs?.get(`${u.key} ${e.f.e.k}`); if (q && !q.hall) { q.hall = true; q.up = []; q.down = like => { if (!pl.hall.late) pl.enter(like, e); }; } }
  }
  const into = (s, x, y, z, o) => { toStation(s, x, z, o); o.y = y - s.y; return o; }, aim = new THREE.Vector3(), seen_ = { hero: null, eye: null, leave: null };
  function halls(t) {
    const P = camera.position, p = ctx.player, on = ctx.view?.mode === 'play' && p?.pos; let building = false; for (let i = 0; i < near_.length; i++) {
      const pl = near_[i], H = pl.hall; if (!H) continue; if (!H.ready) { if (H.nav || building) continue; building = true; if (H.work(1.5) && H.ready) { H.clock = t - H.late; H.told = 0; } continue; }
      const s = net.stations[pl.station], y = P.y; into(s, P.x, y, P.z, pl.eye); camera.getWorldDirection(aim); const a = headingAt(s, pl.eye.x), c = cos(a), n = sin(a); pl.eye.fx = aim.x * c + aim.z * n; pl.eye.fz = aim.z * c - aim.x * n; seen_.eye = pl.eye; seen_.hero = on ? into(s, on.x, on.y, on.z, pl.hero) : null; seen_.leave = pl.up;
      if (!H.late) { H.step(t, seen_); continue; }
      const end = performance.now() + 1; do { H.clock += 0.25; if (H.clock >= t) { H.late = 0; H.dirty = true; H.step(t, seen_); break; } if ((H.told += 0.25 * pl.share) > 1.6) { H.told = 0; const l = pl.tracks, k = l[floor(hash(H.clock * 3.1) * l.length)], u = H.P.exits; if (k && hash(H.clock) < 0.6) pl.fetch(k); else if (u.length) { const e = u[floor(hash(H.clock * 1.7) * u.length)]; H.up(null, e.x, e.z, e.y); } } H.step(H.clock, {}); } while (performance.now() < end); // the last minute and a half, before anybody sees it
    }
  }
  function pose(b, dt, P) { // where its cars are, how they lean and swing
    const { p, pos, fam: f } = b, w = p.way ?? way(net, p), g = f.bogie, v = abs(pos.v), move = calm.matches ? 0 : 1, a = pos.a; b.wheel = (pos.s / 0.42) % TAU; b.strap += (-a * 0.11 - b.strap) * min(1, dt * 3);
    while (b.j + 1 < w.at.length && abs(w.at[b.j + 1].s - pos.s) < abs(w.at[b.j].s - pos.s)) b.j++; while (b.j > 0 && abs(w.at[b.j - 1].s - pos.s) < abs(w.at[b.j].s - pos.s)) b.j--;
    const st = service(net, p, b.j), j = w.at[b.j]; b.along = pos.s - j.s; b.serve = st; b.near = INF; b.side = st.sides;
    for (let k = 0; k < b.n; k++) {
      const c = b.cars[k], s = pos.s + ((b.n - 1) / 2 - k) * f.L, x = c.x, y = c.y, z = c.z, yaw = c.yaw; c.s = s;
      F.at = s + g; B.at = s - g; pathAt(net, p, null, F); pathAt(net, p, null, B); const dx = F.x - B.x, dz = F.z - B.z, l = Math.sqrt(dx * dx + dz * dz) || 1, X = (F.x + B.x) / 2, Z = (F.z + B.z) / 2, Y = (F.y + B.y) / 2, turn = atan2(dz, dx);
      c.turnF = wrap(F.yaw - turn); c.turnB = wrap(B.yaw - turn); const bend = wrap(F.yaw - B.yaw) / (2 * g), fast = min(v / 13, 1) * move, i = k * 1.7 + b.seed * 40;
      c.roll = clamp(v * v * bend * 0.06, -0.06, 0.06) + 0.0045 * fast * (sin(s * 0.19 + i) + 0.6 * sin(s * 0.43 + i * 2.3)); c.pitch = atan2(F.y - B.y, l) - clamp(-a * 0.0022, -0.004, 0.004) * move + 0.0012 * fast * sin(s * 0.31 + i);
      const joint = ((s + g) % 11.9 + 11.9) % 11.9 / 11.9; /* s is below 0 for cars behind the first stop */ c.heave = fast * (0.004 * sin(s * 0.37 + i) - 0.007 * Math.exp(-joint * 9) * sin(joint * 40)); const sway = 0.011 * fast * sin(s * 0.13 + i * 1.3), sy = sin(turn), cy = cos(turn);
      c.x = X - sy * sway; c.z = Z + cy * sway; c.y = Y + c.heave; c.yaw = turn;
      if (c.fresh || dt <= 0) { c.vx = c.vy = c.vz = c.yawRate = 0; c.fresh = false; } else { c.vx = (c.x - x) / dt; c.vy = (c.y - y) / dt; c.vz = (c.z - z) / dt; c.yawRate = wrap(turn - yaw) / dt; }
      const cp = cos(c.pitch), sp = sin(c.pitch), cr = cos(c.roll), sr = sin(c.roll), fx = cy * cp, fy = sp, fz = sy * cp, ux = -cy * sp, uy = cp, uz = -sy * sp, e = c.m.elements; // ahead, up, right
      e[0] = fx; e[1] = fy; e[2] = fz; e[4] = ux * cr - sy * sr; e[5] = uy * cr; e[6] = uz * cr + cy * sr; e[8] = -sy * cr - ux * sr; e[9] = -uy * sr; e[10] = cy * cr - uz * sr; e[12] = c.x; e[13] = c.y; e[14] = c.z;
      const deep = B.kind <= 1 ? 1 : 0; c.under = c.under < 0 ? deep : max(c.under - dt * 1.4, min(c.under + dt * 1.4, deep)); /* no branch for the tunnel mouth: once V8 had met one, it boxed a number for every car */
      const ax = P.x - c.x, az = P.z - c.z, q = clamp(ax * cy + az * sy, -f.H, f.H); c.d = Math.sqrt((ax - q * cy) ** 2 + (P.y - c.y - 2) ** 2 + (az - q * sy) ** 2); if (c.d < b.near) b.near = c.d;
    }
    const door = pos.phase === 1 ? pos.door : 0; for (let k = 0; k < b.n; k++) { const c = b.cars[k]; c.right = b.side & 1 ? door : 0; c.left = b.side & 2 ? door : 0; }
  }
  function serve(b, t, jump) { // passengers of a train that is near
    const { crew, pos } = b; if (!crew) return; const here = pos.phase === 1 && !pos.empty ? places.get(b.serve.station) ?? null : null;
    if (jump) crew.settle(here);
    if (pos.phase === 1 && !pos.empty && crew.stop !== pos.stop) { const o = standing(net, b, pos.stop); crew.arrive(pos.stop, t, t + (pos.door >= 1 ? 0 : (1 - pos.door) * 1.2 + (pos.door > 0 ? 0 : 0.8)), here, o); }
    crew.step(t);
  }
  const meshes = fams.flatMap(o => [o.near, o.glass, o.far]), range = (b, n) => { if (!b.updateRanges.length) { b.updateRanges.push({ start: 0, count: 0 }); b.clearUpdateRanges = () => {}; } b.updateRanges[0].count = n; b.needsUpdate = true; }; // one range for good: the renderer would throw it away after each upload
  const lit = c => { // the lamps of its tunnel, looked up again in every bay
    const bay = floor(c.s / 4.6), l = ctx.underground?.live; if (c.bay === bay || !l) return; c.bay = bay; for (const P of l.values()) if (P.bays && !P.road && lampsIn(P, c.x, c.y, c.z, c.yaw, glow)) { c.lampR = glow.right + c.s; c.lampL = glow.left + c.s; c.dark = glow.right === DARK ? 1 : 2; break; } };
  const fill = (o, i, c, A) => { // one car into the buffers of its shape
    const e = o.m.array, m = c.m.elements, a = o.b.array, b = c.body, q = i * WIDE, r = i * 16, f = b.fam, n = b.cars[c.k - 1], p = b.cars[c.k + 1], old = b.style === 0 && !calm.matches && abs(b.pos.v) > 4 && c.under > 0.5 && hash(floor(c.s / 7) + b.seed * 99) > 0.985;
    for (let j = 0; j < 16; j++) e[r + j] = m[j]; e[r + 12] = m[12] - A.x; e[r + 13] = m[13] - A.y; e[r + 14] = m[14] - A.z;
    a[q] = c.left; a[q + 1] = c.right; a[q + 2] = (c.front ? 1 : 0) + (c.back ? 2 : 0); a[q + 3] = c.heave; a[q + 4] = c.s - b.p.way.at[b.j].s; a[q + 5] = b.serve.half; a[q + 6] = c.under; a[q + 7] = b.serve.sides;
    a[q + 8] = (c.lampR - c.s) % 13.8; a[q + 9] = (c.lampL - c.s) % 13.8; if (c.dark === 1) a[q + 8] = DARK; if (c.dark === 2) a[q + 9] = DARK; a[q + 10] = old ? 0.12 : 1; a[q + 11] = b.pos.v < 0 ? -1 : 1; a[q + 12] = net.lines[b.line].trunk + min(0.96, b.pos.empty ? 0 : b.full); a[q + 13] = fract(b.seed * 7.3 + c.k * 0.137); a[q + 14] = b.style; a[q + 15] = b.slot;
    a[q + 16] = b.wheel; a[q + 17] = c.turnF; a[q + 18] = c.turnB; a[q + 19] = b.strap + (calm.matches ? 0 : 0.03 * min(1, abs(b.pos.v) / 10) * sin(c.s * 0.35)); a[q + 20] = a[q + 21] = a[q + 22] = a[q + 23] = 0;
    for (let s = 1; s > -2; s -= 2) { const d = s > 0 ? n : p, at = 21 - s; if (!d) continue; const X = d.x - s * cos(d.yaw) * f.L / 2 - c.x, Z = d.z - s * sin(d.yaw) * f.L / 2 - c.z; a[q + at] = (Z * cos(c.yaw) - X * sin(c.yaw)) / 2; a[q + at + 1] = wrap(d.yaw - c.yaw) / 2; }
  };
  function gather(A) {
    const O = ctx.origin, V = camera.matrixWorldInverse.elements, kx = camera.projectionMatrix.elements[0], ky = camera.projectionMatrix.elements[5], wx = 11 * Math.sqrt(kx * kx + 1), wy = 11 * Math.sqrt(ky * ky + 1); shown = closest = 0; // counted: an array cut to 0 is made anew by the next push
    for (let i = 0; i < meshes.length; i++) { const { data: d } = meshes[i]; d.n = d.open = 0; }
    for (let i = 0; i < list.length; i++) for (let k = 0, l = list[i].cars; k < l.length; k++) { const c = l[k];
      if (!below && c.under > 0.98 || below && c.under < 0.5 && c.d > 420) { c.near = false; continue; }
      const x = c.x - O.x, y = c.y + 1.8, z = c.z - O.z, deep = -(V[2] * x + V[6] * y + V[10] * z + V[14]); /* a ball of 11 m against the four sides of the picture */ if ((abs(V[0] * x + V[4] * y + V[8] * z + V[12]) * kx - deep > wx || abs(V[1] * x + V[5] * y + V[9] * z + V[13]) * ky - deep > wy) && (c.under > 0.5 || c.d > 130)) { c.near &&= c.d < SEE; if (c.near) close[closest++] = c; continue; }
      c.near = c.d < (c.near ? SEE + 5 : SEE); if (c.near && c.under > 0.5) lit(c); c.rank = c.under < 0.5 ? c.d : c.d + 1e6; cars[shown++] = c; if (c.near) close[closest++] = c;
    }
    sorted(cars, shown);
    for (let i = 0; i < shown; i++) { const c = cars[i], o = fams[c.body.fam === FAMILY.narrow ? 0 : 1], d = (c.near && o.near.data.n < o.near.data.cap ? o.near : o.far).data; if (d.n >= d.cap) continue; fill(d, d.n++, c, A); if (c.under < 0.5) d.open = d.n; }
    for (let i = 0; i < meshes.length; i++) { const m = meshes[i], { data: d } = m; m.count = d.n; m.visible = d.n > 0; if (d.n && d.m === m.instanceMatrix) { range(d.b, d.n * WIDE); range(d.m, d.n * 16); } }
  }
  const drivers = Array.from({ length: 4 }, (_, i) => ({ room: { body: 1 }, x: 0, z: 0, x0: 0, z0: 0, yaw: 0, yaw0: 0, t0: 0, t1: 0, legs: [], leg: 0, look: 0.13 + 0.21 * i, tall: 1, way: 0.9, spot: { sit: true } }));
  const at_ = {}, eye = new THREE.Vector3(), one = (p, room, y) => { const e = hypot(p.x - eye.x, p.z - eye.z, y + 1 - eye.y); if (e < 70) crowd.put(e < 8 && crowd.near.n < crowd.near.cap ? crowd.near : crowd.soft, room, p, y); }; // eye: the lens in the room's own space
  function people(t, A) { // who is drawn, and in which room
    for (let i = 0; i < closest; i++) close[i].rank = close[i].d; sorted(close, closest); let r = 0; const P = camera.position, { rooms, near, soft } = crowd; let sig = 0;
    for (let i = 0; i < closest; i++) { const c = close[i]; c.room = -1; if (r < GUESTS && c.body.crew && c.d < 70) { c.room = r; const e = rooms.uCar.value[r].copy(c.m).elements, u = rooms.uRunR.value[r], v = rooms.uLampR.value[r]; e[12] = c.x - A.x; e[13] = c.y - A.y; e[14] = c.z - A.z; u.x = c.s; u.y = 0; u.z = c.under; v.x = 0; v.y = ctx.ride?.seat ? 1 : 0; /* beside the seated hero a neighbour stays whole */ v.z = 1; v.w = c.body.style; r++; sig = (sig * 31 + c.k + 1 + c.body.seed * 99991) % 1e9; } }
    let q = GUESTS; for (let i = 0; i < near_.length; i++) { const pl = near_[i]; pl.room = -1; if (q >= HULLS) break; const s = net.stations[pl.station]; if (!below && s.structure === 'Subway') continue; pl.room = q; const cy = cos(s.yaw), sy = sin(s.yaw); const e = rooms.uCar.value[q].elements, u = rooms.uRunR.value[q], v = rooms.uLampR.value[q]; if (s.curve) rooms.uBend.value[q].fromArray(s.curve.k); else rooms.uBend.value[q].set(0, 0, 0, 0); e[0] = e[10] = cy; e[2] = sy; e[8] = -sy; e[12] = s.x - A.x; e[13] = s.y - A.y; e[14] = s.z - A.z; u.y = s.half; u.z = s.structure === 'Subway' ? 1 : 0; v.z = 1; v.w = 3; q++; sig = (sig * 31 + 500 + pl.station) % 1e9; }
    const ships = below ? null : ctx.ferry?.hulls; if (ships) for (let i = 0; i < 2; i++) { const c = ships[i]; c.room = -1; if (!c.people.length || hypot(c.x - P.x, c.z - P.z) > 115) continue; c.room = HULLS + i; const e = rooms.uCar.value[c.room].copy(c.m).elements, v = rooms.uLampR.value[c.room]; e[12] = c.x - A.x; e[13] = c.y - A.y; e[14] = c.z - A.z; v.z = 0.6; v.w = 0; sig = (sig * 31 + 900 + i + c.people.length) % 1e9; }
    let dirty = sig !== was || (refresh -= 1) < 0; for (let i = 0; i < closest; i++) if (close[i].room >= 0 && close[i].body.crew.dirty) dirty = true; for (let i = 0; i < near_.length; i++) { const pl = near_[i]; if (pl.dirty || pl.hall?.dirty && !pl.hall.late) dirty = true; } if (!dirty) return;
    was = sig; refresh = 20; near.n = soft.n = 0; let d = 0;
    for (let i = 0; i < closest; i++) { const c = close[i]; if (c.room < 0) continue; const e = c.m.elements, X = P.x - c.x, Y = P.y - c.y, Z = P.z - c.z, x = X * e[0] + Y * e[1] + Z * e[2], y = X * e[4] + Y * e[5] + Z * e[6], z = X * e[8] + Y * e[9] + Z * e[10]; eye.x = x; eye.y = y; eye.z = z; const l = c.body.crew.people; for (let j = 0; j < l.length; j++) if (l[j].car === c.k) one(l[j], c.room, FLOOR); if (c.front && d < drivers.length && c.body.pos.v >= 0) { const p = drivers[d++]; p.x = p.x0 = c.body.fam.H - 1.14; p.z = p.z0 = -0.48; p.yaw = p.yaw0 = PI / 2; one(p, c.room, FLOOR - 0.04); } }
    for (let i = 0; i < near_.length; i++) { const pl = near_[i]; pl.dirty = false; if (!(pl.room >= 0)) continue; const s = net.stations[pl.station], o = toStation(s, P.x, P.z, at_); eye.x = o.x; eye.y = P.y - s.y; eye.z = o.z; for (let j = 0; j < pl.people.length; j++) one(pl.people[j], pl.room, PLATFORM); if (pl.hall?.ready && !pl.hall.late) { pl.hall.dirty = false; const l = pl.hall.people; for (let j = 0; j < l.length; j++) one(l[j], pl.room, l[j].y1); } }
    if (ships) for (let i = 0; i < 2; i++) { const c = ships[i]; if (c.room < 0) continue; const e = c.m.elements, X = P.x - c.x, Z = P.z - c.z; eye.x = X * e[0] + Z * e[2]; eye.y = P.y - c.y; eye.z = X * e[8] + Z * e[10]; for (let j = 0; j < c.people.length; j++) one(c.people[j], c.room, FLOOR); }
    for (let i = 0; i < list.length; i++) if (list[i].crew) list[i].crew.dirty = false;
    for (let i = 0; i < 2; i++) { const o = i ? soft : near; o.g.instanceCount = o.n; o.mesh.visible = o.n > 0; range(o.b, o.n * crowd.W); }
  }
  function read() { // the nearest three can be read
    for (let i = 0; i < list.length; i++) { const b = list[i];
      if (b.near > 60) { if (b.slot >= 0) { slots[b.slot] = null; b.slot = -1; } continue; }
      if (b.slot < 0) { const j = slots.indexOf(null); if (j < 0) continue; slots[j] = b; b.slot = j; b.told = -1; }
      if (b.pos.phase === 1) b.went = T.clock; const say = calling(b.pos.phase, b.pos.empty, T.clock - b.went, b.pos.left), key = b.pos.stop * 4 + say; if (key !== b.told) { b.told = key; const st = say === 3 ? standing(net, b, min(b.pos.stop + 1, b.p.stops.length - 1)) : null; text.draw(b.slot, net, b.p, b.pos.stop, say, st && (st.both ? 'both sides' : st.side > 0 ? 'the right' : 'the left')); b.say = say; return; } // one a frame
    }
  }
  const voice = sound(ctx, net), lights = () => { // headlamps of the nearest trains: below ground, or outside in the dark
    for (let i = 0; i < heads.length; i++) heads[i].d = INF;
    if (below || U.uNight.value > 0.05) for (let j = 0; j < list.length; j++) { const b = list[j], c = b.cars[b.pos.v < 0 ? b.n - 1 : 0]; if (c.d > 420 || c.under > 0.5 !== below) continue; let k = 0; for (let i = 1; i < heads.length; i++) if (heads[i].d > heads[k].d) k = i; if (c.d < heads[k].d) { heads[k].d = c.d; heads[k].of = b; } }
    for (let i = 0; i < heads.length; i++) { const h = heads[i]; if (!(h.on = h.d === INF ? 0 : below ? 1 : 6)) continue; /* how bright: outside they are turned up, and the street lamps are the measure */ const b = h.of, s = b.pos.v < 0 ? -1 : 1, c = b.cars[s < 0 ? b.n - 1 : 0]; h.dx = cos(c.yaw) * s; h.dz = sin(c.yaw) * s; h.x = c.x + h.dx * (b.fam.H + 0.1); h.y = c.y + 1.52; h.z = c.z + h.dz * (b.fam.H + 0.1); }
  };
  let since = 1;
  function update(dt, t) {
    const P = camera.position, hero = ctx.player?.pos, playing = ctx.view?.mode === 'play' && hero; T.eye.x = playing ? hero.x : P.x; T.eye.z = playing ? hero.z : P.z;
    if (ctx.still === undefined && abs(ctx.hour - hour) > 1e-4) { /* the hour of a photo moves no train */ hour = ctx.hour; turning = 0.4; } else if (turning > 0 && (turning -= dt) <= 0) { T.setClock(floor(T.clock / DAY) * DAY + hour * 3600, T.riding ? { id: T.riding } : null); since = 1; }
    const jump = abs(T.clock - clock) > 1; T.step(dt); clock = T.clock; frame++;
    below = P.y < ctx.terrainY(P.x, P.z) - 1.2 && ctx.waterY(P.x, P.z) < P.y; api.below = below;
    if ((since += dt) > 0.25 || jump) { since = 0; census(); }
    for (let i = 0; i < list.length; i++) { const b = list[i]; const every = jump || b.near < 500 ? 1 : b.near < 1500 ? 3 : 8; if ((frame + i) % every && b.near !== INF) continue; b.trip = T.moved.get(b.trip.id) ?? b.trip; b.pos.at = T.clock; posOf(net, b.trip, null, b.pos); if (b.pos.phase !== 1 && b.pos.phase !== 2) { b.near = INF; for (const c of b.cars) c.d = INF; continue; } pose(b, every === 1 ? dt : 0, P); serve(b, t, jump); }
    for (let i = 0; i < near_.length; i++) near_[i].step(t, near_[i].share, false); halls(t);
    const X = round(P.x / 64) * 64, Z = round(P.z / 64) * 64; if (anchor.x !== X || anchor.z !== Z) { anchor.set(X, 0, Z); was = -1; }
    read(); gather(anchor); people(t, anchor); lights(); flash.step(list, anchor, t, U); voice(list, dt, t);
  }
  group.visible = false; census(); for (const o of fams) for (const m of [o.near, o.glass, o.far]) m.visible = true; for (const o of crowd.meshes) o.visible = true;
  text.draw(0, net, net.pats[0], 0, 0); // the first words in a font cost 7 ms: now, not in play
  await ctx.warm(group); group.visible = true; ctx.onUpdate(update); return api;
}
const wrap = a => a - TAU * round(a / TAU), fract = v => v - floor(v);

// Sparks where a shoe meets the gaps of the third rail: more in the wet and in snow
function sparks(THREE, U) {
  const N = 6, RAYS = 14, pos = [], g = new THREE.InstancedBufferGeometry(); for (let i = 0; i < RAYS; i++) for (const [e, s] of [[0, -1], [1, -1], [1, 1], [0, -1], [1, 1], [0, 1]]) pos.push(i, e, s); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const a = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage), b = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aAt', a); g.setAttribute('aGo', b); g.instanceCount = 0; // where, age 0..1 | way of the train, speed, seed
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ name: 'train sparks', transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `attribute vec4 aAt, aGo; varying vec3 vC; float h(float n) { return fract(sin(n) * 43758.5453); }
      void main() { float i = position.x + aGo.w * 57.0, age = aAt.w, l = 0.05 + 0.5 * h(i * 3.1), T_ = age * (0.5 + l); vec3 v = vec3(aGo.x, 0.0, aGo.y) * (aGo.z * 0.5 * h(i * 1.7) - 1.5 * h(i * 9.0)) + vec3(h(i) - 0.5, 0.9 * h(i * 2.3), h(i * 5.9) - 0.5) * 3.4; bool core = position.x < 2.5;
        float s = max(T_ - 0.03 * position.y, 0.0) * 0.7; vec3 p = aAt.xyz + (core ? vec3(0.0) : v * s - vec3(0.0, 4.9 * s * s, 0.0)); vec4 c = modelViewMatrix * vec4(p, 1.0); vec2 w = core ? (vec2(position.y - 0.5, position.z * 0.5) * mat2(cos(i), sin(i), -sin(i), cos(i))) * vec2(0.5, 0.05) * (1.0 - age) : vec2(0.0, position.z * 0.004);
        c.xy += w * (1.0 + 0.02 * length(c.xyz)); gl_Position = projectionMatrix * c; vC = (core ? vec3(3.0, 5.0, 9.0) * step(age, 0.35) : vec3(9.0, 4.2, 1.1) * (1.0 - age)) * step(0.0, p.y + 1e4); }`,
    fragmentShader: 'varying vec3 vC; void main() { gl_FragColor = vec4(vC, 0.0); }' })); mesh.name = 'train sparks'; mesh.frustumCulled = false; mesh.layers.set(1);
  const LIFE = 0.42, live = []; let last = 0;
  return { mesh, live, step(list, A, t, U) {
    const dt = min(0.1, t - last); last = t; for (let i = live.length; i--;) if (t - live[i].t > LIFE) live.splice(i, 1);
    for (let i = 0; i < list.length; i++) { const b = list[i], v = abs(b.pos.v); if (b.near > 160 || v < 2 || live.length >= N) continue; const luck = Math.random() * b.n, c = b.cars[floor(luck)]; if (c.d < 160 && luck % 1 < b.n * dt * v * (0.004 + 0.02 * max(U.uWet.value, U.uSnow.value) * (1 - c.under))) { const s = Math.random() < 0.5 ? 1 : -1, x = s * b.fam.bogie, e = c.m.elements, z = 1.36; live.push({ x: c.x + e[0] * x + e[8] * z, y: c.y + 0.12, z: c.z + e[2] * x + e[10] * z, dx: e[0], dz: e[2], v: b.pos.v, t, k: Math.random() }); b.spark = t; } }
    for (let i = 0; i < live.length; i++) { const q = live[i]; a.setXYZW(i, q.x - A.x, q.y - A.y, q.z - A.z, (t - q.t) / LIFE); b.setXYZW(i, q.dx, q.dz, q.v, q.k); } g.instanceCount = live.length; mesh.visible = live.length > 0; if (live.length) a.needsUpdate = b.needsUpdate = true;
  } };
}

// ---------------------------------------------------------------- Sound
// All made here from noise and sines, into the bank of sound.js. Our own door tone: three soft notes going up to open, two going down to shut.
function sound(ctx, net) {
  let state = 0, L = null; const wait = () => new Promise(r => setTimeout(r));
  async function bake({ ac, bank }) {
    const R = 24000, buf = (sec, f, loop, level) => { const n = floor(sec * R), b = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: R }), x = b.getChannelData(0); f(x, n); let top = 1e-6, sum = 0; for (const v of x) { top = max(top, abs(v)); sum += v * v; } const k = level / (loop ? Math.sqrt(sum / n) : top); for (let i = 0; i < n; i++) x[i] *= k; return [b]; };
    const low = (x, n, hz, from = Math.random) => { const k = 1 - Math.exp(-TAU * hz / R); let y = 0, z = 0; for (let j = 0; j < 2; j++) for (let i = 0; i < n; i++) { y += ((from() * 2 - 1) - y) * k; z += (y - z) * k; if (j) x[i] += z; } }, seam = (x, n) => { const m = floor(0.15 * R); for (let i = 0; i < m; i++) { const k = i / m; x[i] = x[i] * k + x[n - m + i] * (1 - k); } };
    const ring = (x, at, hz, tau, g) => { const s = floor(at * R); for (let i = s; i < min(x.length, s + tau * 7 * R); i++) x[i] += g * Math.exp(-(i - s) / R / tau) * sin(TAU * hz * (i - s) / R); };
    bank.trainRoll = buf(4, (x, n) => { low(x, n, 900); const y = new Float32Array(n); low(y, n, 140); for (let i = 0; i < n; i++) x[i] = x[i] + 3.5 * y[i] + 0.004 * sin(TAU * 512 * i / R) * sin(TAU * 0.5 * i / R); seam(x, n); }, true, 0.1); await wait();
    bank.trainMotor = buf(2, (x, n) => { for (const [h, a] of [[1, 1], [2, 0.55], [3, 0.3], [5, 0.22], [8, 0.1]]) for (let i = 0; i < n; i++) x[i] += a * sin(TAU * 220 * h * i / R + 0.3 * sin(TAU * 3 * i / R)); }, true, 0.1); await wait();
    bank.trainSqueal = buf(3, (x, n) => { for (const [f, a, w] of [[2380, 1, 1], [3130, 0.6, 2], [4790, 0.35, 3], [2391, 0.8, 1]]) for (let i = 0; i < n; i++) x[i] += a * sin(TAU * f * i / R + 2.2 * sin(TAU * w * i / R)) * (0.6 + 0.4 * sin(TAU * w * 2 * i / R)); }, true, 0.1); await wait();
    bank.trainJoint = [0, 1, 2].map(k => buf(0.32, (x, n) => { for (const at of [0, 0.085 + 0.01 * k]) { ring(x, at, 96 + 9 * k, 0.03, 1); ring(x, at, 410 + 40 * k, 0.008, 0.6); ring(x, at, 1650, 0.004, 0.25); } }, false, 0.8)[0]);
    bank.trainAir = buf(1.3, (x, n) => { for (let i = 0; i < n; i++) { const s = i / R; x[i] = (Math.random() * 2 - 1) * min(1, s * 60) * (Math.exp(-s * 4) + 0.25 * Math.exp(-s * 1.6)); } }, false, 0.7); await wait();
    bank.trainDoor = buf(1.25, (x, n) => { low(x, n, 1500); for (let i = 0; i < n; i++) { const s = i / R, e = min(1, s * 14) * min(1, (1.2 - s) * 14); x[i] = max(0, e) * (x[i] * 3 + 0.05 * sin(TAU * (118 + 30 * s) * s)); } ring(x, 1.12, 84, 0.04, 1.2); ring(x, 1.12, 520, 0.01, 0.5); }, false, 0.7);
    const note = (x, at, hz) => { for (const [h, a] of [[1, 1], [2, 0.18], [3.01, 0.07]]) ring(x, at, hz * h, 0.24 / h, a); }; bank.trainOpen = buf(1.5, x => { note(x, 0, 392); note(x, 0.17, 493.9); note(x, 0.34, 659.3); }, false, 0.6); bank.trainShut = buf(1.3, x => { note(x, 0, 587.3); note(x, 0.24, 440); }, false, 0.6); bank.trainCall = buf(1.6, x => { ring(x, 0, 349.2, 0.3, 1); ring(x, 0, 698.4, 0.15, 0.12); ring(x, 0.38, 466.2, 0.36, 1); ring(x, 0.38, 932.4, 0.18, 0.12); for (let i = 0; i < 240; i++) x[i] *= i / 240; }, false, 0.5); // before a call: our own, a fourth up
  }
  const stop = () => { if (!L) return; for (const l of L.all) { l.g.gain.setTargetAtTime(0, L.ac.currentTime, 0.08); l.s.stop(L.ac.currentTime + 0.5); } const { pan } = L; setTimeout(() => pan.disconnect(), 700); L = null; };
  return (list, dt, t) => {
    const s = ctx.sound; if (!s) return; if (!state) { state = 1; bake(s).then(() => { state = 2; }, e => { state = 3; console.error('train sound:', e); }); } if (state !== 2) return;
    let b = null; for (let i = 0; i < list.length; i++) { const q = list[i]; if (q.near < 170 && (!b || q.near < b.near)) b = q; } if (!b) { stop(); return; }
    const { ac, bus, bank, gain, filt, set } = s, inside = b.near < 1.4, v = abs(b.pos.v); let c = b.cars[0]; for (const q of b.cars) if (q.d < c.d) c = q;
    if (!L) { const pan = new StereoPannerNode(ac), out = filt('lowpass', 6000, 0.4, pan); pan.connect(bus.city); const one = (name, type, hz, q) => { const g = gain(0, out), f = filt(type, hz, q, g), n = new AudioBufferSourceNode(ac, { buffer: bank[name][0], loop: true }); n.connect(f); n.start(); return { g, f, s: n }; }; const roll = one('trainRoll', 'lowpass', 900, 0.4), motor = one('trainMotor', 'lowpass', 2500, 0.4), squeal = one('trainSqueal', 'highpass', 1200, 0.4), wind = one('white', 'bandpass', 300, 0.6); L = { ac, pan, out, roll, motor, squeal, wind, all: [roll, motor, squeal, wind], joint: 0, body: null, door: 0, v: 0 }; }
    s.aim(c.x, c.y + 1, c.z); const near = inside ? 0.5 : 9 / max(9, c.d + 4), bend = abs(wrap(c.turnF - c.turnB)) / (2 * b.fam.bogie), tight = step(1 / 220, 1 / 75, bend) * step(2, 6, v), echo = c.under > 0.5 ? 1.35 : 1;
    set(L.pan.pan, inside ? 0 : clamp(s.dir.x * 0.8, -0.8, 0.8)); set(L.out.frequency, inside ? 1500 + 1300 * max(c.left, c.right) : 1200 + 9000 * near);
    set(L.roll.g.gain, near * echo * min(1, v / 14) ** 1.3 * 2.6); set(L.roll.f.frequency, 250 + v * 90); set(L.roll.s.playbackRate, 0.6 + v * 0.03);
    const pull = b.pos.phase === 2 ? 0.3 + min(1, abs(b.pos.a)) * 0.7 : 0; set(L.motor.g.gain, near * pull * step(0.2, 2, v) * 0.55 / (1 + v * 0.05)); set(L.motor.s.playbackRate, b.style === 1 ? 0.55 + (v < 5 ? v * 0.22 : 0.45 + v * 0.13) : 0.25 + v * 0.11);
    set(L.squeal.g.gain, near * tight * 0.35 * (0.7 + 0.3 * sin(t * 3.1))); set(L.squeal.s.playbackRate, 0.94 + v * 0.006);
    const ahead = c.under > 0.5 && !inside ? step(150, 25, c.d) * min(1, v / 12) : inside ? 0.25 * min(1, v / 20) : 0; set(L.wind.g.gain, ahead * 1.1, 0.4); set(L.wind.f.frequency, 180 + 260 * ahead + v * 10, 0.3); // the air a train pushes ahead of it
    if (L.body !== b) { L.body = b; L.door = b.pos.door; L.v = v; L.say = b.say; L.joint = floor(c.s / 11.9); }
    const at = floor((c.s + b.fam.bogie) / 11.9); if (at !== L.joint && v > 1.5) { L.joint = at; s.shot('trainJoint', bus.city, (inside ? 0.4 : 0.8) * min(1, 0.25 + v / 18), { x: c.x, y: c.y, z: c.z, ref: 6, prio: 0, rate: 0.9 + 0.2 * Math.random(), open: true, cut: inside ? 900 : 5000 }); }
    const door = b.pos.phase === 1 ? b.pos.door : 0, play = (name, g, prio) => s.shot(name, bus.city, g, { x: c.x, y: c.y + 2, z: c.z, ref: 5, prio, open: true }); if (door > 0 && L.door === 0) { play('trainOpen', 0.35, 1); play('trainDoor', 0.5, 1); } else if (door < 1 && L.door === 1) play('trainDoor', 0.5, 1); L.door = door;
    if (b.say !== L.say) { L.say = b.say; if (inside && b.say > 1) play('trainCall', 0.3, 1); } if (b.pos.phase === 1 && b.pos.left < 4.4 && b.pos.left > 4 && L.shut !== b.pos.stop && door === 1) { L.shut = b.pos.stop; play('trainShut', 0.4, 1); } if (v < 0.4 && L.v >= 0.4 || b.pos.phase === 2 && L.still && v > 0.05) play('trainAir', 0.45, 1); L.still = b.pos.phase === 1; L.v = v;
  };
}
