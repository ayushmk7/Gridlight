// The tracks between the stations as boxes, in the form of js/stationplan.js: bays of 4.6 m along the way of the trains. Pure.
//   runs(net) -> [{ key, pat, s0, s1, x, z, y, r }]: every piece of track once, up to 200 m long   track(net, run, all) -> { frame, bays, draw, solid, zones, holes, ... }
// Tracks that lie side by side share a tunnel: columns between them, walls where there is no neighbour. Lamps every 13.8 m along the wall, 2.2 m over the rail.
import { pathAt, way } from './transit.js';
import { KIND as K, BAY, PUT, hash } from './stationplan.js';
const { abs, min, max, cos, sin, hypot, floor, round, atan2 } = Math, LONG = BAY * 44;

export function runs(net) {
  const seen = new Map(), out = []; net.pats.forEach((p, i) => { if (p.boat || !p.via?.length || net.lines[p.line].car === null) return; let w; try { w = way(net, p); } catch { return; }
    for (let j = 0; j + 1 < w.at.length; j++) { const A = p.via[j], B = p.via[j + 1], a = `${A.station}.${A.track}`, b = `${B.station}.${B.track}`, key = A.station < B.station ? `${a}-${b}` : `${b}-${a}`; if (seen.has(key)) continue; seen.set(key, 1);
      const s0 = w.at[j].s + net.stations[A.station].half, s1 = w.at[j + 1].s - net.stations[B.station].half, n = Math.ceil((s1 - s0) / LONG); if (s1 - s0 < 1) continue;
      for (let k = 0; k < n; k++) { const u = s0 + (s1 - s0) * k / n, v = s0 + (s1 - s0) * (k + 1) / n, m = pathAt(net, p, (u + v) / 2); out.push({ key: `${key}/${k}`, pat: i, s0: u, s1: v, x: m.x, y: m.y, z: m.z, r: (v - u) / 2, a: A.station, b: B.station, t0: s0, t1: s1 }); } } });
  return out;
}

export const bayCount = r => max(1, round((r.s1 - r.s0) / BAY)); // land: for each bay the height of the ground and whether a street runs there
export function track(net, run, all, land) {
  const p = net.pats[run.pat], n = bayCount(run), step = (run.s1 - run.s0) / n, frame = { x: run.x, y: run.y, z: run.z, yaw: 0 }, draw = [], solid = [], zones = [], bays = [], ways = [], holes = [], A = {}, B = {}, q = {}, near = [];
  for (const o of all) if (o !== run && hypot(o.x - run.x, o.z - run.z) < o.r + run.r + 8 && abs(o.y - run.y) < 25) { const m = Math.ceil((o.s1 - o.s0) / 2.3), P = net.pats[o.pat]; for (let k = 0; k <= m; k++) { pathAt(net, P, o.s0 + (o.s1 - o.s0) * k / m, q); if (hypot(q.x - run.x, q.z - run.z) < run.r + 10) near.push([q.x, q.z, q.y, o.key]); } }
  const D = k => net.stations[k].street - net.stations[k].y, d0 = D(run.a), d1 = D(run.b);
  for (let k = 0; k < n; k++) {
    const s = run.s0 + (k + 0.5) * step; pathAt(net, p, s - step / 2, A); pathAt(net, p, s + step / 2, B); let kind = A.kind; const x = (A.x + B.x) / 2, z = (A.z + B.z) / 2, y = (A.y + B.y) / 2, yaw = atan2(B.z - A.z, B.x - A.x), L = hypot(B.x - A.x, B.z - A.z), slope = (B.y - A.y) / L, c = cos(yaw), e = sin(yaw);
    const f = (s - run.t0) / (run.t1 - run.t0), deep = land ? land.y[k] - y : d0 + (d1 - d0) * f; if (kind <= 1 && land && deep < 4.4) kind = 2; else if (kind === 2 && deep < 0.3) kind = 4; // a portal: where the roof would stand out of the ground
    let left = -9, right = 9, twin = false, lo = -2.15, hi = 2.15, lead = true, lk = '', rk = ''; for (const [X, Z, Y, key] of near) { const dx = X - x, dz = Z - z, u = dx * c + dz * e, v = -dx * e + dz * c; if (abs(u) > 1.3 || abs(Y - y) > 1.5) continue; if (abs(v) < 20) { lo = min(lo, v - 2.15); hi = max(hi, v + 2.15); if (abs(v) > 0.35 && key < run.key) lead = false; } if (abs(v) < 0.35) { if (key < run.key) twin = true; } else if (v > 0 && v < right) { right = v; rk = key; } else if (v < 0 && v > left) { left = v; lk = key; } }
    if (twin) continue; const L1 = left > -6.3, R1 = right < 6.3, below = kind <= 1, W = kind === 1 ? 2.35 : 2.15, zl = L1 ? left / 2 : -W, zr = R1 ? right / 2 : W, side = R1 && !L1 ? -1 : 1, bx = x - frame.x, by = y - frame.y, bz = z - frame.z, h = L / 2 + 0.04, S = s % 138, wallL = L1 ? zl : zl - 0.3, wallR = R1 ? zr : zr + 0.3;
    const lampZ = side > 0 ? zr - 0.16 : zl + 0.16, zn = zones.push({ box: [-1e3, 1e3, zl, zr], y0: -0.45, y1: 4.1, lampY: 2.25, rows: [lampZ], bay: 13.8, tube: 0.3, phase: 6.9, power: below ? 0.62 : 0.4, slope, x: bx - c * S, y: by - slope * S, z: bz - e * S, yaw, hole: 0, sky: +!below, out: +!below, style: 3 }) - 1;
    const box = (x0, x1, y0, y1, z0, z1, kind, tint = 0.5, a = 0, b = 0) => { const u = (x0 + x1) / 2, v = (z0 + z1) / 2; draw.push(bx + u * c - v * e, by + (y0 + y1) / 2 + slope * u, bz + u * e + v * c, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2, yaw, slope, kind, zn, tint, a, b); }, hit = (x0, x1, y0, y1, z0, z1) => { const u = (x0 + x1) / 2, v = (z0 + z1) / 2; solid.push([bx + u * c - v * e, by + (y0 + y1) / 2 + slope * u, bz + u * e + v * c, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2, yaw, 0]); };
    const lamp = floor((s - 6.9 + step / 2) / 13.8) !== floor((s - 6.9 - step / 2) / 13.8), at = lamp ? 6.9 + 13.8 * round((s - 6.9) / 13.8) - s : 0, wk = L1 ? -1 : 1, bench = wk > 0 ? [zl, zl + 0.42] : [zr - 0.42, zr]; // wk: the walkway lies on an outer wall
    const cut = !below && deep > 0.3, road = !!land?.road[k]; bays.push({ x: bx, y: by, z: bz, c, s: e, slope, zl, zr, below, cut });
    if (cut && lead) { const l = lo - 0.75, r = hi + 0.75; if (!road) { const o = holes.at(-1), p = { k, x0: x, z0: z, l, r, x, z, c, s: e, n: 1 }; if (o && o.k === k - 1 && o.n < 11 && c * o.c + e * o.s > 0.995) { o.k = k; o.n++; o.l = min(o.l, l); o.r = max(o.r, r); o.x = x; o.z = z; } else holes.push(p); } else if (deep > 4.6) { box(-h, h, deep - 0.95, deep - 0.3, l, r, K.concrete); hit(-h, h, deep - 0.95, deep - 0.05, l, r); } }
    if (below) {
      const skin = kind === 1 ? K.iron : K.concrete; box(-h, h, -0.75, -0.42, wallL, wallR, K.bed); hit(-h, h, -0.75, -0.42, wallL, wallR); box(-h, h, 4.1, 4.25, wallL, wallR, skin); hit(-h, h, 4.1, 4.25, wallL, wallR);
      if (!L1) { box(-h, h, -0.6, 4.2, zl - 0.3, zl, skin); hit(-h, h, -0.6, 4.2, zl - 0.3, zl); } if (!R1) { box(-h, h, -0.6, 4.2, zr, zr + 0.3, skin); hit(-h, h, -0.6, 4.2, zr, zr + 0.3); }
      if (kind === 1) { for (const [zz, sg] of [[zl, 1], [zr, -1]]) if (sg > 0 ? !L1 : !R1) for (const [w, t] of [[0.75, 0.28], [0.42, 0.6], [0.18, 1.0]]) box(-h, h, 4.1 - t, 4.1, min(zz, zz + sg * w), max(zz, zz + sg * w), skin); }
      else { if (!L1) box(-0.1, 0.1, -0.42, 4.1, zl, zl + 0.13, K.paint, 0.95); if (!R1) box(-0.1, 0.1, -0.42, 4.1, zr - 0.13, zr, K.paint, 0.95); box(-0.1, 0.1, 3.84, 4.1, zl, zr, K.paint, 0.95); }
      if (R1 && run.key < rk || L1 && run.key < lk) for (const [on, zz] of [[R1 && run.key < rk, zr], [L1 && run.key < lk, zl]]) if (on) { box(-0.14, 0.14, -0.42, 4.1, zz - 0.012, zz + 0.012, K.paint, 0.95); for (const o of [-0.14, 0.14]) box(o - 0.012, o + 0.012, -0.42, 4.1, zz - 0.13, zz + 0.13, K.paint, 0.95); hit(-0.16, 0.16, -0.42, 4.1, zz - 0.13, zz + 0.13); }
      if (wk > 0 ? !L1 : !R1) { box(-h, h, -0.42, 0.55, ...bench, K.concrete); hit(-h, h, -0.42, 0.55, ...bench); const wz = wk > 0 ? zl + 0.05 : zr - 0.05; for (const y of [2.9, 3.05, 3.2]) box(-h, h, y - 0.03, y + 0.03, wz - 0.03, wz + 0.03, K.cable); const out = kind === 0 && floor(s / 165.6) !== floor((s - step) / 165.6); // an emergency exit: stand before it and you are in the street
        if (out) { const m = wk > 0 ? zl : zr, w = (d, e) => [min(m + wk * d, m + wk * e), max(m + wk * d, m + wk * e)]; box(0.28, 1.52, 0.55, 2.66, ...w(0, 0.03), K.paint, 0.05); box(0.4, 1.4, 0.55, 2.5, ...w(0.03, 0.06), K.door, 0.5, 2); box(0.15, 1.65, 2.62, 2.98, ...w(0.1, 0.16), K.sign, 0.5, 1); box(1.62, 1.74, 2.1, 2.26, ...w(0, 0.1), K.lamp, 0.4); const v = m + wk * 0.3; ways.push({ x: bx + 0.9 * c - v * e, y: by + 0.55 + 0.9 * slope, z: bz + 0.9 * e + v * c }); }
        else if (hash(floor(s / 15), run.a) < 0.3 && k % 3 === 1) box(0.4, 1.4, 0.55, 2.5, wk > 0 ? zl : zr - 0.05, wk > 0 ? zl + 0.05 : zr, K.door, 0.5, 1); }
      if (lamp) { const u = side > 0 ? zr : zl; box(at - 0.34, at + 0.34, 2.2, 2.34, min(u, u - side * 0.1), max(u, u - side * 0.1), K.steel); box(at - 0.3, at + 0.3, 2.23, 2.31, min(u - side * 0.1, u - side * 0.14), max(u - side * 0.1, u - side * 0.14), K.lamp, hash(round(s / 13.8), run.a) * 0.99); }
      const u = side > 0 ? zr : zl; if (side > 0 ? !R1 : !L1) for (const y of side === wk ? [1.2, 3.4] : [3.4]) box(-h, h, y - 0.05, y + 0.05, min(u, u - side * 0.09), max(u, u - side * 0.09), K.cable);
      if (floor(s / 300) !== floor((s - step) / 300)) { const zz = (side > 0 ? zr : zl) - side * 0.24; box(-0.12, 0.12, 2.5, 3.1, zz - 0.11, zz + 0.11, K.signal, 0.5, +(hash(floor(s / 300), run.a) < 0.7)); }
    } else {
      const deck = kind >= 5; if (!deck) { box(-h, h, -0.75, -0.3, zl - (L1 ? 0 : 0.7), zr + (R1 ? 0 : 0.7), K.bed); hit(-h, h, -1.1, -0.3, zl - (L1 ? 0 : 0.7), zr + (R1 ? 0 : 0.7)); }
      else { hit(-h, h, -0.6, -0.3, zl, zr); for (const [free, zz, g] of [[!L1, zl, -1], [!R1, zr, 1]]) if (free) { const a = min(zz, zz + g * 0.75), b = max(zz, zz + g * 0.75); box(-h, h, -0.12, -0.06, a, b, K.wood, 0.5, 1); hit(-h, h, -0.3, -0.06, a, b); for (const y of [0.45, 1]) box(-h, h, y - 0.025, y + 0.025, zz + g * 0.74 - 0.025, zz + g * 0.74 + 0.025, K.paint, 0.2); for (const u of [-1.15, 1.15]) box(u - 0.03, u + 0.03, -0.4, 1.02, zz + g * 0.74 - 0.03, zz + g * 0.74 + 0.03, K.paint, 0.2); } }
      if (!deck && !cut) box(-h, h, min(deep, 0) - 2, -0.75, zl - (L1 ? 0 : 0.8), zr + (R1 ? 0 : 0.8), K.rock); // a bank, also where it is low: the opening for the track beside may reach under this one
      if (cut) { const top = deep + 0.02; for (const [free, zz, g] of [[!L1, zl, -1], [!R1, zr, 1]]) if (free) { const a = zz + g * 0.7, b = a + g * 0.45; box(-h, h, -0.8, top + 0.9, min(a, b), max(a, b), K.concrete); hit(-h, h, -0.8, top + 0.9, min(a, b), max(a, b)); } }
    }
    const ties = round(L / 0.61); for (let j = 0; j < ties; j++) { const u = -L / 2 + (j + 0.5) * L / ties; box(u - 0.11, u + 0.11, -0.35, -0.17, -1.25, 1.25, K.tie, hash(j, k + run.a)); }
    for (const g of [-0.7525, 0.7525]) { box(-h, h, -0.03, 0, g - 0.036, g + 0.036, K.rail, 0.5, 1); box(-h, h, -0.15, -0.03, g - 0.01, g + 0.01, K.rail); box(-h, h, -0.17, -0.15, g - 0.07, g + 0.07, K.rail); }
    const t = side * 1.35; box(-h, h, 0.02, 0.1, t - 0.04, t + 0.04, K.rail); box(-h, h, 0.2, 0.24, t - 0.13, t + 0.13, K.wood, 0.5, 1);
  }
  if (!bays.length) return null; for (const h of holes) { const dx = h.x - h.x0, dz = h.z - h.z0, L = hypot(dx, dz), a = L ? atan2(dz, dx) : atan2(h.s, h.c), m = (h.l + h.r) / 2; h.c = cos(a); h.s = sin(a); h.x = (h.x + h.x0) / 2 - h.s * m; h.z = (h.z + h.z0) / 2 + h.c * m; h.hx = L / 2 + BAY / 2 + 0.05; h.hz = (h.r - h.l) / 2; h.strip = true; }
  return { track: true, frame, bays, draw, solid, zones, rects: [], flights: [], lifts: [], levels: [], holes, ways, open: bays.every(b => !b.below), style: 3, half: 0, i: run.a };
}

/** The tracks of one line between two stations, piece by piece side by side: one draw. */
export function joined(all) {
  const by = new Map(); for (const r of all) { const key = `${min(r.a, r.b)}-${max(r.a, r.b)}/${r.a < r.b ? r.key.split('/')[1] : Math.ceil((r.t1 - r.t0) / LONG) - 1 - r.key.split('/')[1]}`, l = by.get(key); l && l.every(o => hypot(o.x - r.x, o.z - r.z) < 40) ? l.push(r) : by.set(l ? `${key} ${r.key}` : key, [r]); }
  return [...by].map(([key, parts]) => { const m = parts[0]; return { key, x: m.x, y: m.y, z: m.z, r: max(...parts.map(p => p.r + hypot(p.x - m.x, p.z - m.z))), parts }; });
}
export function tracks(net, unit, all, land) {
  const l = unit.parts.map((r, k) => track(net, r, all, land?.[k])).filter(Boolean); if (!l.length) return null; const A = l[0];
  for (const B of l.slice(1)) { const x = B.frame.x - A.frame.x, y = B.frame.y - A.frame.y, z = B.frame.z - A.frame.z, n = A.zones.length; for (let k = 0; k < B.draw.length; k += PUT) { B.draw[k] += x; B.draw[k + 1] += y; B.draw[k + 2] += z; B.draw[k + 9] += n; } for (const q of B.draw) A.draw.push(q); for (const o of [...B.solid]) { o[0] += x; o[1] += y; o[2] += z; A.solid.push(o); } for (const o of [...B.zones, ...B.bays, ...B.ways]) { o.x += x; o.y += y; o.z += z; } A.zones.push(...B.zones); A.bays.push(...B.bays); A.ways.push(...B.ways); A.holes.push(...B.holes); }
  A.open = A.bays.every(b => !b.below); return A;
}
