// People in the halls of the underground: down from the street, a ticket, through the gates, down to the platform, and back up when a train has come in. js/trains.js draws them with
// its passengers and has those who wait and ride; js/crowd.js has the stairs to the street. Pure: no three.js, no DOM. All in the station frame of js/stationplan.js, read from the plan alone.
//   makeHall(P) -> hall   hall.work(ms): builds the ways, true when done   hall.step(t, o)   hall.people   hall.bring(goal): somebody sets out from the street   hall.up(p, x, z, y): somebody leaves a platform
import { hash, rampAt } from './stationplan.js';

const G = 0.25, BODY = 0.26, PACE = 1.25, STEPS = 0.62, GAP = 0.72, MOST = 110, { abs, min, max, floor, ceil, hypot, atan2 } = Math; // STEPS: m/s along a stair; GAP: between two who queue
const BACK = [[1, 0], [0.8, 0.6], [0.8, -0.6], [0, 1], [0, -1]]; // where the next in a line may stand: behind, aslant, beside
let born = 0;

/** Where one can walk: a grid for each floor, and from every stair the way to it from anywhere on that floor. */
export function* ways(P) {
  const levels = [], ends = []; for (const r of P.rects) if (r.tag !== 'L' && r.tag !== 'T') { let l = levels.find(l => abs(l.y - r.y) < 0.1); if (!l) levels.push(l = { y: r.y, rects: [], ends: [] }); l.rects.push(r); }
  for (const l of levels) {
    l.x0 = min(...l.rects.map(r => r.x0)) - G; l.z0 = min(...l.rects.map(r => r.z0)) - G; const w = l.w = ceil((max(...l.rects.map(r => r.x1)) - l.x0) / G) + 2, h = l.h = ceil((max(...l.rects.map(r => r.z1)) - l.z0) / G) + 2, room = new Uint8Array(w * h), shut = new Uint8Array(w * h);
    const fill = (to, x0, x1, z0, z1, v) => { for (let j = max(0, ceil((z0 - l.z0) / G - 0.5)); j < h && l.z0 + (j + 0.5) * G <= z1; j++) for (let i = max(0, ceil((x0 - l.x0) / G - 0.5)); i < w && l.x0 + (i + 0.5) * G <= x1; i++) to[j * w + i] = v; };
    for (const r of l.rects) { fill(room, r.x0, r.x1, r.z0, r.z1, 1); if (r.tag === 'P' && r.p) { if (r.p.side !== -1) fill(shut, r.x0, r.x1, r.z0, r.z0 + 0.8, 1); if (r.p.side !== 1) fill(shut, r.x0, r.x1, r.z1 - 0.8, r.z1, 1); } } // not along the edge
    for (const k of P.keep) if (abs(k[5] - l.y) < 0.2) fill(shut, k[0] - BODY, k[2] + BODY, k[1] - BODY, k[3] + BODY, 1);
    l.at = new Int32Array(w * h).fill(-1); const cells = []; for (let j = 1; j < h - 1; j++) { if (j % 16 === 0) yield; for (let i = 1; i < w - 1; i++) { const c = j * w + i; let ok = !shut[c]; for (let b = -1; ok && b < 2; b++) for (let a = -1; a < 2; a++) if (!room[c + b * w + a]) ok = false; if (ok) { l.at[c] = cells.length; cells.push(c); } } } l.cells = Int32Array.from(cells); yield;
    const D = around(l); l.tight = new Uint8Array(cells.length); for (let k = 0; k < cells.length; k++) { if (k % 4096 === 4095) yield; for (let q = 0; q < 8; q++) if (l.at[cells[k] + D[q]] < 0) { l.tight[k] = 1; break; } } yield;
  }
  const end = (x, z, y, more) => { const l = levels.find(l => abs(l.y - y) < 0.2), c = l ? snap(l, x, z, 6) : -1; if (c < 0) return null; const e = { l, c, x: X(l, c), z: Z(l, c), y: l.y, far: null, to: null, ...more }; ends.push(e); l.ends.push(e); return e; };
  for (const f of P.flights) { if (f.kind === 'pass') continue; // ponytail: nobody changes to another line on foot yet; when wanted, hand them to the hall at the other end
    const at = (s, dir) => { const pt = (d, o) => [f.x + f.ux * (s + dir * d) - f.uz * o, f.z + f.uz * (s + dir * d) + f.ux * o], l = levels.find(l => abs(l.y - (dir > 0 ? f.y1 : f.y0)) < 0.2); if (l) for (const d of [0.8, 0.55, 1.1, 1.4, 1.7, 2]) for (const o of [0, 0.25, -0.25, 0.5, -0.5]) if (isFree(l, ...pt(d, o))) return pt(d, o); return pt(0.8, 0); }, b = end(...at(f.L, 1), f.y1, { f, s: f.L, street: f.kind === 'street' }); if (f.kind === 'street') continue; const a = end(...at(0, -1), f.y0, { f, s: 0 }); if (a && b) { a.to = b; b.to = a; } }
  for (const d of P.doors) end(d.x + d.ux * 1.2, d.z + d.uz * 1.2, P.yh, { street: true, door: d });
  if (!ends.some(e => e.street)) { for (const q of P.lifts) end(q.at.x, q.at.z, q.at.y, { street: true, lift: q }); // no stair to the street: they come and go by the lift, through the door to a neighbour or by the passage to it
    for (const f of [...P.flights, ...P.mouths]) if (f.kind === 'pass') for (const [s, y] of [[-0.8, f.y0], [f.L + 0.8, f.y1]]) if (P.hubs.some(h => abs(h.y - y) < 0.1 && f.x + f.ux * s > h.x0 && f.x + f.ux * s < h.x1 && f.z + f.uz * s > h.z0 && f.z + f.uz * s < h.z1)) end(f.x + f.ux * s, f.z + f.uz * s, y, { street: true }); }
  for (const e of ends) { e.far = yield* flood(e.l, e.c); yield; }
  const outs = ends.filter(e => e.street), n = ends.length; ends.forEach((e, i) => { e.i = i; e.best = new Float64Array(n).fill(Infinity); });
  for (const a of ends) { const D = a.best, open = new Set(ends); D[a.i] = 0; while (open.size) { let u = null, d = Infinity; for (const e of open) if (D[e.i] < d) { d = D[e.i]; u = e; } if (!u) break; open.delete(u); for (const v of u.l.ends) { const q = v.far[u.l.at[u.c]]; if (q < 65535) D[v.i] = min(D[v.i], d + q); } if (u.to) D[u.to.i] = min(D[u.to.i], d + u.f.L * 60); } }
  return { levels, ends, outs };
}
const X = (l, c) => l.x0 + (c % l.w + 0.5) * G, Z = (l, c) => l.z0 + (floor(c / l.w) + 0.5) * G;
const isFree = (l, x, z) => { const i = floor((x - l.x0) / G), j = floor((z - l.z0) / G); return i >= 0 && j >= 0 && i < l.w && j < l.h && l.at[j * l.w + i] >= 0; };
function snap(l, x, z, most) { const i = floor((x - l.x0) / G), j = floor((z - l.z0) / G); let best = -1, d = 1e9; for (let b = -most; b <= most; b++) for (let a = -most; a <= most; a++) { const u = i + a, v = j + b, e = a * a + b * b; if (u >= 0 && v >= 0 && u < l.w && v < l.h && e < d && l.at[v * l.w + u] >= 0) { d = e; best = v * l.w + u; } } return best; }
const around = l => [1, -1, l.w, -l.w, l.w + 1, l.w - 1, 1 - l.w, -1 - l.w];
function* flood(l, from) { // tenths of a cell to `from`; cells along a wall count double, so that people keep off it
  const far = new Uint16Array(l.cells.length).fill(65535), rings = Array.from({ length: 32 }, () => []), D = around(l); far[l.at[from]] = 0; rings[0].push(from); let left = 1;
  for (let d = 0; left && d < 65500; d++) { if (d % 128 === 127) yield; const r = rings[d & 31]; for (const c of r) { left--; if (far[l.at[c]] !== d) continue; for (let k = 0; k < 8; k++) { const n = c + D[k], a = l.at[n]; if (a < 0) continue; const e = d + (k < 4 ? 10 : 14) + (l.tight[a] ? 10 : 0); if (e < far[a]) { far[a] = e; rings[e & 31].push(n); left++; } } } r.length = 0; }
  return far;
}
function sees(l, x, z, u, v) { const n = ceil(hypot(u - x, v - z) / 0.12) || 1; for (let k = 0; k <= n; k++) if (!isFree(l, x + (u - x) * k / n, z + (v - z) * k / n)) return false; return true; }
/** Corners of the way from (x, z) to stair e on its floor, or null. */
export function lead(e, x, z) {
  const l = e.l, D = around(l); let c = snap(l, x, z, 6); if (c < 0 || e.far[l.at[c]] === 65535) return null; const all = [[X(l, c), Z(l, c)]];
  while (c !== e.c) { let to = -1, d = e.far[l.at[c]]; for (const k of D) { const a = l.at[c + k]; if (a >= 0 && e.far[a] < d) { d = e.far[a]; to = c + k; } } if (to < 0) return null; c = to; all.push([X(l, c), Z(l, c)]); }
  const out = [all[0]], last = all.length - 1; for (let i = 0; i < last;) { let s = 1; while (i + s < last && sees(l, ...all[i], ...all[min(i + s * 2, last)])) s *= 2; let j = min(i + s, last); for (s >>= 1; s > 0; s >>= 1) if (j + s <= last && sees(l, ...all[i], ...all[j + s])) j += s; out.push(all[j]); i = j; } return out;
}

export function makeHall(P) {
  const people = [], lines = new Map(), doors = new Map(), tally = { in: 0, out: 0, gates: 0, tickets: 0, sat: 0 }, H = { P, people, frame: 0, tally, dirty: true, ready: false, nav: null, room: null }, taken = new Set(); let todo = ways(P), t = 0, O = {};
  H.work = ms => { const stop = performance.now() + ms; while (todo && performance.now() < stop) { const r = todo.next(); if (r.done) { H.nav = r.value; todo = null; H.ready = r.value.outs.length > 0; } } return !todo; };
  const place = (p, x, z, y) => { p.x = p.x0 = x; p.z = p.z0 = z; p.y0 = p.y1 = y; p.t0 = p.t1 = t; };
  const person = (like, x, z, y) => { const i = ++born, p = { id: i, look: like?.look ?? hash(i, 11), tall: like?.tall ?? 0.9 + 0.17 * hash(i, 12), way: like?.way ?? hash(i, 13), pace: PACE * (0.86 + 0.3 * hash(i, 14)), room: H.room ?? H, legs: [], leg: 0, spot: null, pose: 0, rose: -9, line: null, served: 0, up: 0, sitting: undefined, step: undefined, seat: -1, goal: null, then: null, yaw: 0, yaw0: 0, x, z, x0: x, z0: z, y0: y, y1: y, t0: t, t1: t, wait: 0, gone: false }; people.push(p); H.dirty = true; return p; };
  const queue = (key, make) => { let q = lines.get(key); if (!q) lines.set(key, q = { list: [], ...make() }); return q; };
  // Through a row of gates each in a lane of their own; where there are two or more, the even ones lead one way and the odd ones the other
  function gated(l, pts) {
    const out = [pts[0]]; for (let i = 1; i < pts.length; i++) { let [ax, az] = pts[i - 1]; const [bx, bz] = pts[i];
      P.gates.forEach((g, n) => { if (abs(g.y - l.y) > 0.2) return; const a = g.axis ? az : ax, b = g.axis ? bz : bx; if ((a - g.at) * (b - g.at) >= 0) return; const k = (g.at - a) / (b - a), u = g.axis ? ax + (bx - ax) * k : az + (bz - az) * k; if (u < g.from || u > g.from + g.n * 1.4) return;
        const dir = b > a ? 1 : -1, own = min(g.n - 1, floor((u - g.from) / 1.4)), pt = (q, d) => g.axis ? [g.from + 0.55 + q * 1.4, g.at + dir * d] : [g.at + dir * d, g.from + 0.55 + q * 1.4]; let lane = own, less = 1e9;
        for (let q = 0; q < g.n; q++) { if (g.n > 1 && q % 2 !== (dir > 0 ? 0 : 1)) continue; const s = pt(q, -1), e = pt(q, 1), m = (lines.get(`${n} ${q} ${dir}`)?.list.length ?? 0) + 0.3 * abs(q - own); if (m < less && sees(l, ax, az, ...s) && sees(l, ...s, ...e) && sees(l, ...e, bx, bz)) { less = m; lane = q; } }
        if (less === 1e9) return; // no straight way to any lane: just as the way lies
        const s = pt(lane, -1), key = `${n} ${lane}`, gate = queue(key, () => ({ free: 0 })), q = queue(`${key} ${dir}`, () => ({ l, x: s[0], z: s[1], dx: g.axis ? 0 : -dir, dz: g.axis ? -dir : 0, gate, time: () => 0.95 })); out.push([...s, q], pt(lane, 1)); [ax, az] = pt(lane, 1); });
      out.push(pts[i]); } return out;
  }
  // Keep right in the open: each corner is moved a little to the side
  function own(p, l, pts) { const w = 0.15 + 0.75 * p.way; for (let i = 1; i < pts.length - 1; i++) { if (pts[i][2] || pts[i - 1][2]) continue; const [ax, az] = pts[i - 1], [bx, bz] = pts[i + 1], n = hypot(bx - ax, bz - az) || 1; for (const k of [w, w / 2]) { const x = pts[i][0] - (bz - az) / n * k, z = pts[i][1] + (bx - ax) / n * k; if (sees(l, ax, az, x, z) && sees(l, x, z, bx, bz)) { pts[i] = [x, z]; break; } } } return pts; }
  const walk = (p, l, pts) => { for (const q of own(p, l, gated(l, pts)).slice(1)) p.legs.push({ x: q[0], z: q[1], y: l.y, line: q[2] ?? null }); };
  // On a stair one behind the other, on the right; on a wide one in two files
  const stair = (p, e, l = e.l) => { const f = e.f, down = e.s === 0, files = f.w >= 2.4 ? 2 : 1, file = p.way < 0.5 ? 0 : files - 1, off = (files > 1 ? 0.3 + 0.62 * file * min(1, f.w / 2 - 0.65) : max(0.1, f.w / 2 - 0.45)) * (down ? 1 : -1), parts = down ? f.parts : [...f.parts].reverse(); for (const q of [down ? 0 : f.L, ...parts.map(q => down ? q[1] : q[0])]) p.legs.push({ x: f.x + f.ux * q - f.uz * off, z: f.z + f.uz * q + f.ux * off, y: rampAt(f, q), stair: true }); if (l) foot(p, p.legs.at(-1 - parts.length), l, `s ${f.x} ${f.z} ${e.s} ${file}`, down ? 1 : -1, f); };
  const foot = (p, g, l, key, dir, f) => { g.line = queue(key, () => ({ l, x: g.x, z: g.z, dx: -f.ux * dir, dz: -f.uz * dir, gate: { free: 0 }, stair: true, time: () => 1.15 })); g.stair = false; };
  /** Legs from (x, z) on floor l to stair `goal`, over whatever floors lie between. */
  function route(p, l, x, z, goal) {
    for (let n = 0; n < 8; n++) { if (l === goal.l) { const pts = lead(goal, x, z); if (pts) { walk(p, l, pts); return true; } }
      let best = null, d = Infinity; const c = snap(l, x, z, 6); if (c < 0) return false; for (const e of l.ends) if (e.to && e.far[l.at[c]] < 65535) { const q = e.far[l.at[c]] + e.f.L * 60 + e.to.best[goal.i]; if (q < d) { d = q; best = e; } } if (!best) return false;
      walk(p, l, lead(best, x, z)); stair(p, best); l = best.to.l; x = best.to.x; z = best.to.z; p.legs.push({ x, z, y: l.y }); } return false;
  }
  const back = (p, l, pts) => { if (pts) walk(p, l, [...pts].reverse()); return !!pts; };
  const drop = p => { p.gone = true; H.dirty = true; const b = p.goal?.bench ?? p.seat; if (b >= 0) taken.delete(b); };
  /** o: { x, z, y, then(p) }: somebody comes from the street to that point of a platform. Their person, or false if there is no way */
  H.bring = (o, like, from) => {
    if (!H.ready || people.length >= MOST) return false; const { outs, levels } = H.nav, l = levels.find(l => abs(l.y - o.y) < 0.3), c = l ? snap(l, o.x, o.z, 5) : -1; if (c < 0) return false; from ??= outs[floor(hash(born, 21) * outs.length)];
    let feet = null, d = Infinity; for (const e of l.ends) { const q = e.far[l.at[c]] + from.best[e.i]; if (e.far[l.at[c]] < 65535 && q < d) { d = q; feet = e; } } if (!feet) return false;
    const f = from.f, p = person(like, f ? f.x + f.ux * (like ? f.L : 0) : from.x, f ? f.z + f.uz * (like ? f.L : 0) : from.z, f && !like ? f.y0 : from.y); let { x, z } = from; p.goal = o; if (f && !like) stair(p, { f, s: 0 }, null); p.legs.push({ x, z, y: from.y });
    const M = P.machines?.filter(m => abs(m.y - from.y) < 0.2); if (M?.length && hash(p.id, 22) < 0.16) { const m = M[floor(hash(p.id, 23) ** 2 * M.length)], w = lead(from, m.x, m.z);
      if (w && hypot(w[0][0] - m.x, w[0][1] - m.z) < 0.8) { back(p, from.l, w); [x, z] = w[0]; p.legs.at(-1).line = queue(`m ${m.x} ${m.z}`, () => ({ l: from.l, x, z, dx: -Math.sin(m.yaw), dz: -Math.cos(m.yaw), gate: { free: 0 }, yaw: m.yaw, time: h => 7 + 16 * h })); } }
    if (!route(p, from.l, x, z, feet) || !back(p, l, lead(feet, o.x, o.z))) { drop(p); return false; } p.then = q => { tally.in++; o.then?.(q); q.gone = true; }; return p;
  };
  /** Somebody at (x, z, y) on a platform goes up to the street. */
  H.up = (like, x, z, y) => {
    if (!H.ready || people.length >= MOST) return false; const { outs, levels } = H.nav, l = levels.find(l => abs(l.y - y) < 0.3), c = l ? snap(l, x, z, 6) : -1; if (c < 0) return false;
    const open = outs.map(o => [o, min(...l.ends.map(e => e.far[l.at[c]] < 65535 ? e.far[l.at[c]] + e.best[o.i] : Infinity))]).filter(q => q[1] < Infinity); if (!open.length) return false;
    const p = person(like, x, z, l.y), least = min(...open.map(q => q[1])), near = open.filter(q => q[1] < least * 1.6 + 400), to = near[floor(hash(p.id, 24) * near.length)][0], f = to.f; p.yaw = p.yaw0 = like?.yaw ?? 0;
    if (!route(p, l, x, z, to)) { drop(p); return false; } if (f) p.legs.push({ x: f.x + f.ux * f.L, z: f.z + f.uz * f.L, y: to.y }); const door = `${floor(x / 3)} ${floor(z / 3)}`; p.up = max(t, (doors.get(door) ?? 0) + 0.7); doors.set(door, p.up); p.then = q => { tally.out++; O.leave?.(q, to); q.gone = true; }; return p;
  };
  /** The goal o with s seconds on a free bench before it. */
  H.sit = (o, s) => {
    const l = P.seats ?? []; let best = -1; for (let k = 0; k < 12 && best < 0 && l.length; k++) { const i = floor(hash(born * 13 + k, 25) * l.length), q = l[i]; if (!taken.has(i) && abs(q.y - o.y) < 0.3 && abs(q.x - o.x) < 60 && abs(q.z - o.z) < 8) best = i; } if (best < 0) return o;
    const q = l[best]; taken.add(best); return { ...o, x: q.x + Math.sin(q.yaw) * 0.7, z: q.z + Math.cos(q.yaw) * 0.7, bench: best, then: p => { tally.sat++; const r = person(p, p.x, p.z, p.y1); r.seat = best; r.yaw = r.yaw0 = p.yaw; r.legs.push({ x: q.x, z: q.z, y: q.y, sit: q.yaw, stay: s }, { x: p.x, z: p.z, y: q.y }); r.then = w => { taken.delete(best); w.seat = -1; o.then?.(w); w.gone = true; }; } };
  };
  /** Ways in by which somebody may come by themselves without appearing before the eye { x, z, fx, fz }: on a stair they begin at its top. */
  H.doors = eye => H.nav.outs.filter(e => { if (!eye) return true; const x = (e.f ?? e).x - eye.x, z = (e.f ?? e).z - eye.z, d = hypot(x, z); return e.f ? d > 10 : d > 45 || d > 4 && x * eye.fx + z * eye.fz < 0; });
  H.free = o => { if (o.bench >= 0) taken.delete(o.bench); }; // nobody came for it
  const set = (p, x, z, y, pace) => { p.x0 = p.x; p.z0 = p.z; p.y0 = p.y1; p.yaw0 = p.yaw; p.x = x; p.z = z; p.y1 = y; p.t0 = t; const d = hypot(x - p.x0, z - p.z0); p.t1 = t + hypot(d, y - p.y0) / pace; if (d > 0.02) p.yaw = atan2(x - p.x0, z - p.z0); H.dirty = true; };
  const spot = (q, k) => { // straight back from the head; a longer line spreads behind its end, each GAP from the next. No place belongs to two lines
    const all = q.places ??= [[q.x, q.z]], clear = (x, z) => { for (const o of lines.values()) if (o.places && o.l === q.l) for (const w of o.places) if (hypot(w[0] - x, w[1] - z) < GAP - 0.05) return false; return true; };
    while (k >= all.length && !q.full) { let put = null; for (let b = all.length - 1; b >= 0 && !put; b--) for (const [f, r] of BACK) { const x = all[b][0] + (q.dx * f - q.dz * r) * GAP, z = all[b][1] + (q.dz * f + q.dx * r) * GAP; if ((x - q.x) * q.dx + (z - q.z) * q.dz > 0.3 && clear(x, z) && (b || !q.stair ? sees(q.l, ...all[b], x, z) : isFree(q.l, x, z))) { put = [x, z]; break; } } if (put) all.push(put); else q.full = true; }
    return all[min(k, all.length - 1)];
  };
  const still = (p, yaw = p.yaw) => { if (p.x0 === p.x && p.z0 === p.z && p.yaw0 === yaw && p.yaw === yaw) return; place(p, p.x, p.z, p.y1); p.yaw = p.yaw0 = yaw; H.dirty = true; };
  function next(p) { // at the end of a leg
    if (p.line) {
      const q = p.line, L = q.list; let k = L.indexOf(p); const look = q.yaw ?? atan2(-q.dx, -q.dz);
      const off = o => { now(o, b); return hypot(b.x - q.x, b.z - q.z); }; while (k > 0 && !L[k - 1].served && L[k - 1].t1 > t && off(L[k - 1]) > off(p) + 0.3) { L[k] = L[k - 1]; L[--k] = p; } // who is there first goes first
      if (k > 0 || !p.served && t < q.gate.free) { still(p, look); const [x, z] = spot(q, k); if (hypot(x - p.x, z - p.z) > 0.2) { p.step ??= t + 0.1 + 0.3 * hash(p.id, 26); if (p.step <= t) { p.step = undefined; set(p, x, z, p.y1, 0.8); } } return; }
      if (hypot(q.x - p.x, q.z - p.z) > 0.1) { set(p, q.x, q.z, p.y1, 0.9); return; }
      const s = q.time(hash(p.id, 27)); if (s > 2) { if (!p.served) { p.served = t + s; still(p, look); } if (p.served > t) return; } p.served = 0; q.gate.free = t + (s > 2 ? 1.5 : s); q.list.shift(); p.line = null; if (q.yaw !== undefined) tally.tickets++; else if (!q.stair) tally.gates++;
    }
    if (p.up > t) return; if (p.leg >= p.legs.length) { const f = p.then; p.then = null; if (f) f(p); p.gone = true; H.dirty = true; return; }
    const e = p.legs[p.leg++]; let { x, z } = e; if (p.pose) { p.pose = 0; p.rose = t; } if (e.line) { const q = p.line = e.line; q.list.push(p); let k = q.list.length - 1; do [x, z] = spot(q, k); while (k-- > 0 && !sees(q.l, p.x, p.z, x, z)); }
    set(p, x, z, e.y, e.stair && abs(e.y - p.y1) > 0.05 ? STEPS : p.pace); if (e.sit !== undefined) { p.up = p.t1 + e.stay; p.sitting = e.sit; }
  }
  const now = (p, o) => { const k = p.t1 > p.t0 ? min(1, max(0, (t - p.t0) / (p.t1 - p.t0))) : 1; o.x = p.x0 + (p.x - p.x0) * k; o.z = p.z0 + (p.z - p.z0) * k; o.y = p.y0 + (p.y1 - p.y0) * k; return o; }, a = {}, b = {}; H.where = (p, o = {}) => now(p, o);
  // Two who would meet, or somebody and the hero: one step aside if there is room, else a short wait
  const again = (p, pace) => { const { x, z, y1 } = p; now(p, a); place(p, a.x, a.z, a.y); set(p, x, z, y1, pace); }; // the same way at another pace
  function dodge(p, u, v, r, before) {
    if (p.line || p.seat >= 0 || t < p.wait || p.t1 - t < 0.25) return; const e = p.legs[p.leg - 1]; if (!e || e.stair) return; now(p, a); const dx = p.x - a.x, dz = p.z - a.z, d = hypot(dx, dz), l = H.nav.levels.find(l => abs(l.y - a.y) < 0.1); if (!l || d < 0.5) return;
    const ux = dx / d, uz = dz / d, f = (u - a.x) * ux + (v - a.z) * uz, s = -(u - a.x) * uz + (v - a.z) * ux; const same = before && before.t1 > t && cosine(before, ux, uz) > 0.7; if (f < 0.1 && !(same && f > -0.3 && p.id > before.id) || f > 1.9 || abs(s) > r) return; // s: how far to their right; of two in step the later one falls back
    if (same) { const v = hypot(before.x - before.x0, before.z - before.z0) / (before.t1 - before.t0); p.wait = t + 0.5; p.slow = true; again(p, max(0.25, min(p.pace, f > 0.8 ? v : 0.6 * v))); return; } // behind somebody slower: no faster than they, and not on their heels
    const k = (s > 0 ? -1 : 1) * (r - abs(s) + 0.12), x = a.x + ux * min(f, 0.9) - uz * k, z = a.z + uz * min(f, 0.9) + ux * k, tx = p.x, tz = p.z; p.wait = t + 0.8; p.legs.splice(p.leg, 0, { x: tx, z: tz, y: e.y }); place(p, a.x, a.z, a.y); H.dirty = true;
    if (sees(l, a.x, a.z, x, z) && sees(l, x, z, tx, tz)) set(p, x, z, a.y, p.pace); else p.t1 = t + 0.6;
  }
  const cosine = (q, ux, uz) => { const x = q.x - q.x0, z = q.z - q.z0, d = hypot(x, z) || 1; return (x * ux + z * uz) / d; };
  /** o: { hero: { x, z, y } or null, eye: the same, leave(p, end): somebody reached the street } */
  H.step = (time, o = {}) => {
    t = time; O = o; H.frame++; let out = false; for (let i = 0; i < people.length; i++) { const p = people[i]; if (!p.gone && t >= p.t1) { if (p.sitting !== undefined) { still(p, p.sitting); p.sitting = undefined; p.pose = 6; H.dirty = true; } next(p); } out ||= p.gone; }
    if (out) { let k = 0; for (const p of people) if (!p.gone) people[k++] = p; people.length = k; H.dirty = true; }
    if (o.hero) for (const p of people) if (abs(p.y1 - o.hero.y) < 1) { now(p, b); if (abs(b.x - o.hero.x) + abs(b.z - o.hero.z) < 3) dodge(p, o.hero.x, o.hero.z, 0.62); }
    if (o.eye) for (const p of people) { if ((p.id + H.frame) % 4 || p.t1 <= t || p.line || abs(p.x0 - o.eye.x) + abs(p.z0 - o.eye.z) > 60) continue; const { x, y, z } = now(p, b); if (hypot(x - o.eye.x, z - o.eye.z) > 24) continue; if (p.slow && t > p.wait + 0.3) { p.slow = false; if (!p.legs[p.leg - 1]?.stair) again(p, p.pace); } for (let far = 0; far < 2; far++) for (const q of people) { // first those within 0.8 m, then the others
      if (q === p || q.id > p.id && q.t1 > t && cosine(q, (p.x - p.x0) / hypot(p.x - p.x0, p.z - p.z0), (p.z - p.z0) / hypot(p.x - p.x0, p.z - p.z0)) < 0.7) continue; now(q, b); if (abs(b.y - y) < 0.5 && abs(b.x - x) < 2 && abs(b.z - z) < 2 && hypot(b.x - x, b.z - z) > 0.8 === !!far) dodge(p, b.x, b.z, 0.5, q); } }
  };
  return H;
}
