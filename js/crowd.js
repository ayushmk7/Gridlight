// People (plan/world.md W10). js/walknet.js (in the worker) says where one can walk; here: how many are where at this hour, which way each of them goes, signals, stairs.
// Bodies, steering near the camera, looks at the hero and drawing are those of streetlife.js, which asks R below.
//   ctx.crowd = { crossing(node, edge, x?, z?) -> people on that crossing or about to step on it; with a point only those near it or there soon, walkers, stats() }. Self-check in node: tools/check-crowd.mjs
import { again } from './worldfile.js';
import { THINGS } from './furniture.js';
import { CYCLE as ROUND, SECOND, late, walks, AMBER, GO as GREEN } from './lanes.js';
import { project } from './geo.js';
import { people } from './streetlife.js';

// The footpaths of WALKWAYS (crossings.js) as lines in the city, for walknet.js: every 10 m or at a corner x, z, height, metres along, 1 with a floor of its own
const FEW = { goethals: 0.18 }; let few = []; // share of the usual walkers: a remote bridge to New Jersey
let paths = null; const footways = () => paths ??= Promise.all([import('./crossings.js'), again(new URL('../data/crossings.json', import.meta.url)).then(r => r.json())]).then(([{ WALKWAYS }, { rows }]) => WALKWAYS.filter(w => rows[w.id]).map(({ id, w, from, at }) => { const B = rows[id], pts = []; let len = 0;
  const deck = s => { const u = Math.min(Math.max((s - B.s0) / B.step, 0), B.hi.length - 1.001), k = Math.floor(u); return B.hi[k] + (B.hi[k + 1] - B.hi[k]) * (u - k); };
  for (let i = 1; i < at.length; i++) { const [a, b] = [at[i - 1], at[i]], n = Math.ceil((b[0] - a[0]) / 10); for (let k = i > 1 ? 1 : 0; k <= n; k++) { const [s, t, y] = [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * k / n), x = B.X + B.dx * s - B.dz * t, z = B.Z + B.dz * s + B.dx * t, m = pts.length; if (m) len += Math.hypot(x - pts[m - 5], z - pts[m - 4]); pts.push(x, z, y === y ? y : deck(s), len, (k < n ? a : b)[0] >= from ? 1 : 0); } }
  few.push(FEW[id] ?? 1); return { w, len, pts: Float64Array.from(pts) }; })).catch(e => { console.info('crowd.js: nobody on the footpaths of WALKWAYS', e.message); return []; });
const W = 18, CURB = 0.15, TILE = 512, RANGE = 560, KEEP = 640, WIDE = 6.5; // floats a person (streetlife.js); people live within RANGE of the camera and are taken away beyond KEEP; how much of a wide pavement they use
const GO = 0, TO_CURB = 1, WAIT = 2, CROSS = 3, STAY = 7, ERRAND = 14, PAUSE = 15, WALK = 0, JOG = 1, SIT = 2, CYCLE = 3, TALK = 4, PHONE = 5, BENCH = 6, LIE = 9, DOG = 1, STROLLER = 2, BIKE = 3, RUG = 5, LAWN = 2; // as in streetlife.js
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), bell = (h, c, w) => Math.exp(-((((h - c + 36) % 24 - 12) / w) ** 2)), frac = v => v - Math.floor(v);

// Places busier than their houses tell: [lat, lon, radius m, people per metre of pavement at most, when]
const HOT = [[40.7580, -73.9855, 230, 1.2, 'late'], [40.7527, -73.9772, 170, 0.6, 'work'], [40.7506, -73.9935, 200, 0.6, 'work'], [40.7069, -74.0100, 230, 0.35, 'work'], [40.7127, -74.0134, 220, 0.35, 'work'], [40.7600, -73.9760, 260, 0.45, 'shop'], [40.7359, -73.9906, 170, 0.45, 'late'], [40.7233, -73.9985, 260, 0.4, 'shop'], [40.7180, -73.9995, 220, 0.5, 'shop'], [40.7308, -73.9973, 140, 0.3, 'late'], [40.8090, -73.9480, 260, 0.35, 'shop'],
  [40.7596, -73.8300, 260, 0.55, 'shop'], [40.7040, -73.7985, 330, 0.45, 'shop'], [40.7470, -73.8915, 230, 0.4, 'shop'], [40.7630, -73.9170, 250, 0.2, 'shop'], [40.6905, -73.9860, 280, 0.45, 'shop'], [40.7033, -73.9895, 180, 0.3, 'park'], [40.7172, -73.9570, 230, 0.3, 'late'], [40.6365, -74.0060, 300, 0.35, 'shop'], [40.5738, -73.9790, 520, 0.4, 'park'], [40.7061, -73.9969, 620, 0.5, 'park'],
  [40.8622, -73.8970, 260, 0.45, 'shop'], [40.8160, -73.9175, 200, 0.4, 'shop'], [40.8296, -73.9262, 200, 0.2, 'late'], [40.6437, -74.0736, 180, 0.25, 'work'], [40.7725, -73.9712, 260, 0.35, 'park']].map(([a, b, r, k, when]) => ({ ...project(a, b), r, k, when }));

export function makeCrowd(ctx) {
  const base = { x: 0, z: 0 }, nets = new Map(), lines = new Map(), live = [], bands = new Map(), blocks = new Map(), waiting = [], posts = [], when = { work: 0, home: 0, shop: 0, park: 0, late: 0, trip: 0, any: 1 };
  let A, L, via, viaK, idx, dir, hx, hz, band, on, seat, rest, loose, pend, hops, N = 0, busy = false, now = 0, eyeX = 1e9, eyeZ = 1e9, dirty = true;
  const cars = () => ctx.cars ?? [], groundY = (x, z) => ctx.groundY(x + base.x, z + base.z), landY = (x, z) => (ctx.walkY ?? ctx.terrainY)(x + base.x, z + base.z), /* walkY: with the decks of landmarks.js */ walkable = (x, z) => { const k = ctx.kindAt(x + base.x, z + base.z); return k !== 1 && k !== 4; };

  // ---------------------------------------------------------------- the net, tile by tile
  // Points of a line: x, z, y, across x, z, from, to, - . flags: 1 one can be there, 2 no way on to the next, 4 a median
  const blank = key => ({ key, n: 0, P: null, F: null, side: 2, up: 0, path: 0, loaded: 0, out: [0, 0], ex: [[], []], bx: [[], []], spots: null, home: 0, work: 0, shop: 0, green: 0, wide: 0, hot: null, near: 0, r: 0, x: 0, z: 0, half: 0, want: 0, have: 0, tally: 0, fresh: 0, slot: -1, link: null });
  const lineOf = key => { let l = lines.get(key); if (!l) lines.set(key, l = blank(key)); return l; };
  const hotAt = (x, z) => { let a = null; for (const h of HOT) { const d = Math.hypot(x - h.x, z - h.z) / h.r; if (d < 1.8) (a ??= []).push(h.when, h.k * Math.exp(-d * d)); } return a; };
  const drop = l => { if (!l.loaded && !l.ex[0].length && !l.ex[1].length && !l.bx[0].length && !l.bx[1].length) lines.delete(l.key); };
  // Adding and removing a tile are jobs that stop after 2 ms and go on in the next frame, one after the other
  const jobs = [], work = ms => { const end = performance.now() + ms; while (jobs.length && performance.now() < end) if (jobs[0].todo.next().done) jobs.shift(); }, whole = todo => { while (!todo.next().done); };
  function* add(d) {
    const T = { d, lines: [], links: [], bands: [], posts: [], extra: [] }, own = d.own; nets.set(d.i * 65536 + d.j, T);
    for (let q = 0, f = 0; q < own.length; q += 4, f += 6) { if (q % 32 === 0) yield;
      const l = lineOf(own[q]), n = own[q + 1], m = own[q + 2]; if (!l.P) { l.n = n; l.P = new Float64Array((n + 1) * 8); l.F = new Uint8Array(n + 1); l.out[1] = n; l.side = l.key % 3; l.path = l.side === 2 ? 1 : 0; l.r = frac(l.key * 0.6180339887); }
      for (let k = 0, o = own[q + 3] * 9; k < m; k++, o += 9) { const at = d.pts[o + 8]; for (let v = 0; v < 7; v++) l.P[at * 8 + v] = d.pts[o + v]; l.F[at] = d.pts[o + 7]; }
      const w = l.loaded / (l.loaded + m); l.home = l.home * w + d.info[f] * (1 - w); l.work = l.work * w + d.info[f + 1] * (1 - w); l.shop = l.shop * w + d.info[f + 2] * (1 - w); l.green = l.green * w + d.info[f + 3] * (1 - w); l.up = d.info[f + 4]; l.wide = d.info[f + 5]; l.loaded += m; if (l.fresh === 0) l.fresh = now + 12; place(l); T.lines.push(l, own[q + 3], m); if (l.slot < 0) { l.slot = live.length; live.push(l); }
    }
    for (let q = 0; q < d.links.length; q += 9) { if (q % 144 === 0) yield; const n = d.links[q + 7] - 1, o = d.links[q + 6], l = blank(-1), a = lineOf(d.links[q]), b = lineOf(d.links[q + 3]); l.n = n; l.out[1] = n; l.P = new Float64Array((n + 1) * 8); l.F = new Uint8Array(n + 1).fill(1); l.loaded = n + 1;
      for (let k = 0; k <= n; k++) { for (let v = 0; v < 5; v++) l.P[k * 8 + v] = d.linkPts[(o + k) * 6 + v]; const r = d.linkPts[(o + k) * 6 + 5]; l.P[k * 8 + 5] = -r; l.P[k * 8 + 6] = r; }
      l.up = d.links[q + 8]; l.link = [{ l: a, k: d.links[q + 1], end: d.links[q + 2] }, { l: b, k: d.links[q + 4], end: d.links[q + 5] }]; for (const e of [0, 1]) { const p = l.link[e]; p.l.ex[p.end].push(l); if (p.end === 0) p.l.out[0] = p.k; else p.l.up1 = p.k; } T.links.push(l); }
    for (let q = 0; q < d.cross.length; q += 23) { if (q % 368 === 0) yield; const c = d.cross, a = { l: lineOf(c[q + 3]), k: c[q + 4], end: c[q + 5] }, b = { l: lineOf(c[q + 6]), k: c[q + 7], end: c[q + 8] }, x = c[q + 10], z = c[q + 11], len = Math.hypot(c[q + 12] - x, c[q + 13] - z), dx = (c[q + 12] - x) / len, dz = (c[q + 13] - z) / len, vx = c[q + 14], vz = c[q + 15], lanes = []; for (let k = 0; k < 5; k++) if (c[q + 9] >> k & 1) lanes.push((k - 2) * 0.7);
      const B = { n: c[q], e: c[q + 1], kind: c[q + 2], to: [a, b], lanes, x, z, len, dx, dz, vx, vz, det: dx * vz - dz * vx, first: c[q + 16], last: c[q + 17], y: [c[q + 18], c[q + 19]], axis: c[q + 20], back: [c[q + 21], c[q + 22]], count: 0, over: [], turn: 0, up: 0, asked: -9, since: 0, kept: 0 }; B.up = Math.abs(B.y[0] - ctx.terrainY(x, z) - CURB) > 1 ? 1 : 0;
      a.l.bx[a.end].push(B); b.l.bx[b.end].push(B); T.bands.push(B); const k = B.n * 262144 + B.e, was = bands.get(k); if (was) was.push(B); else bands.set(k, [B]); }
    for (let q = 0, s = d.spots; q < s.length; q += 12) { if (q % 600 === 0) yield; const p = post(s[q], s[q + 1], s[q + 2], s[q + 3], s[q + 4], s[q + 5], s[q + 6], s[q + 7], s[q + 8], s[q + 9]); T.posts.push(p); if (s[q + 10] >= 0) { const l = lineOf(s[q + 10]); p.k = s[q + 11]; (l.spots ??= []).push(p); p.l = l; } }
    yield; furnished(T);
  }
  const post = (x, z, y, yaw, type, r, home, work, shop, n) => { const p = { x, z, y, yaw, type, r, home, work, shop, n, hot: hotAt(x, z), who: -1, l: null, k: 0, at: posts.length, fresh: now + 8 }; posts.push(p); return p; };
  function unpost(p) { if (p.who >= 0) away(p.who); const e = posts.pop(); if (e !== p) { posts[p.at] = e; e.at = p.at; } if (p.l?.spots) p.l.spots = p.l.spots.filter(q => q !== p); }
  function place(l) { for (let k = 0; k < l.n; k++) if (l.F[k] & l.F[k + 1] & 1) { const a = k * 8, b = a + 8, P = l.P; if ((Math.floor(P[a] / TILE) !== Math.floor(P[b] / TILE) || Math.floor(P[a + 1] / TILE) !== Math.floor(P[b + 1] / TILE)) && Math.min(P[a + 6], P[b + 6]) - Math.max(P[a + 5], P[b + 5]) < 0.2) l.F[k] |= 2; } // two tiles chose different pavements
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 0; k <= l.n; k++) if (l.F[k] & 1) { const x = l.P[k * 8], z = l.P[k * 8 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } l.x = (x0 + x1) / 2; l.z = (z0 + z1) / 2; l.half = Math.hypot(x1 - x0, z1 - z0) / 2; if (l.up1 !== undefined) l.out[1] = l.up1; l.hot = hotAt(l.x, l.z); }
  function* remove(key) {
    const T = nets.get(key); if (!T) return; const gone = new Set([...T.links, ...T.bands]), of = T.lines; for (let q = 0; q < of.length; q += 3) if (of[q].loaded <= of[q + 2]) gone.add(of[q]);
    if (A) for (let i = 0, c = 0; i < N; i += A.size[i]) { if (++c % 400 === 0) yield; if (gone.has(L[i]) || gone.has(band[i]) || gone.has(pend[i])) away(i); } // most of them now, who comes later below
    for (const l of [T.posts, T.extra]) while (l.length) { unpost(l.pop()); if (l.length % 40 === 0) yield; }
    nets.delete(key);
    for (const B of T.bands) { for (const p of B.to) { p.l.bx[p.end] = p.l.bx[p.end].filter(b => b !== B); drop(p.l); } const k = B.n * 262144 + B.e, a = bands.get(k).filter(b => b !== B); if (a.length) bands.set(k, a); else bands.delete(k); }
    for (const l of T.links) { l.loaded = 0; for (const p of l.link) { p.l.ex[p.end] = p.l.ex[p.end].filter(q => q !== l); drop(p.l); } }
    for (let q = 0; q < T.lines.length; q += 3) { const l = T.lines[q]; for (let k = 0, o = T.lines[q + 1] * 9; k < T.lines[q + 2]; k++, o += 9) l.F[T.d.pts[o + 8]] = 0; l.loaded -= T.lines[q + 2]; if (l.loaded <= 0) { l.loaded = 0; gone.add(l); const e = live.pop(); if (e !== l) { live[l.slot] = e; e.slot = l.slot; } l.slot = -1; l.P = l.F = null; delete l.up1; drop(l); } else place(l); }
    if (A) for (let i = 0; i < N; i += A.size[i]) if (gone.has(L[i]) || gone.has(band[i]) || gone.has(pend[i])) away(i);
  }
  // Benches and carts of things.js and park.js: who sits there, who sells
  function furnished(T) {
    const w = ctx.world.tiles.get(T.d.i * 65536 + T.d.j); if (!w) return; const X = T.d.i * TILE, Z = T.d.j * TILE; for (const p of T.extra.splice(0)) unpost(p);
    const put = (x, z, y, yaw, type, r) => { const c = Math.floor((z - Z) * 4) * TILE * 4 + Math.floor((x - X) * 4); if (x < X || z < Z || x >= X + TILE || z >= Z + TILE || T.d.stop[c >> 3] >> (c & 7) & 1) return false; T.extra.push(post(x, z, y, yaw, type, r, 0, 0, 0, 1)); return true; };
    const seats = (x, z, y, yaw) => { for (const s of [-0.48, 0.48]) put(x + Math.cos(yaw) * s + Math.sin(yaw) * 0.05, z - Math.sin(yaw) * s + Math.cos(yaw) * 0.05, y, yaw, 5, frac(x * 7.13 + z * 3.7 + s)); };
    const rec = ctx.props?.tiles?.get?.(`things ${T.d.i} ${T.d.j}`), names = ctx.crowdThings; if (rec?.n && names) for (let k = 0; k < rec.n; k++) { const D = rec.data, o = k * 16, kind = names[rec.kind[k]], x = X + D[o], z = Z + D[o + 2], yaw = D[o + 3];
      if (kind === 'bench') seats(x, z, D[o + 1], yaw); else if (kind === 'cart') for (const s of [0.6, 0.3, 0.9, 0, -0.4, -0.8]) { const u = x + Math.cos(yaw) * s - Math.sin(yaw) * 0.95, v = z - Math.sin(yaw) * s - Math.cos(yaw) * 0.95; if (ctx.kindAt(u, v) === 2 && put(u, v, ctx.groundY(u, v), yaw, 6, 0)) break; } } // on the pavement side, 0.45 m clear of the cart, where nothing else stands
    const b = w.green?.near?.items?.bench?.v ?? ctx.green?.items?.(T.d.i, T.d.j)?.bench?.v; if (b) for (let k = 0; k < b.length; k += 7) seats(X + b[k], Z + b[k + 2], b[k + 1], b[k + 5]);
  }

  // ---------------------------------------------------------------- how many
  function clock() {
    const h = ctx.hour ?? 12, end = (ctx.weekday ?? (new Date().getDay() + 6) % 7) > 4, day = clamp((h - 6.5) / 2, 0, 1) * clamp((21 - h) / 3, 0, 1), U = ctx.uniforms, wet = U.uRain.value, fall = U.uSnowfall.value;
    when.any = (1 - 0.6 * Math.max(wet, 0.5 * fall)) * (ctx.knobs?.people ?? 1); when.work = (0.02 + 0.3 * day + 0.75 * bell(h, 8.6, 1.2) + 0.7 * bell(h, 12.8, 1.2) + 0.75 * bell(h, 17.6, 1.4)) * (end ? 0.3 : 1);
    when.home = 0.04 + 0.35 * day + 0.45 * bell(h, 8, 1.3) * (end ? 0.3 : 1) + 0.5 * bell(h, 18.5, 2.5); when.shop = (0.04 + 0.9 * clamp((h - 8) / 3, 0, 1) * clamp((22.5 - h) / 3, 0, 1)) * (end ? 1.25 : 1);
    when.late = Math.max(when.shop, bell(h, 21, 3.5), 0.12); when.park = (0.02 + 0.3 * bell(h, 7.5, 1.4) + bell(h, 15.5, 4)) * (end ? 1.8 : 1) * (1 - 0.85 * Math.max(wet, 0.5 * fall)) * (1 - 0.3 * U.uSeason.value.w); when.beach = U.uSeason.value.y ** 2 * Math.min(1, 0.95 * bell(h, 14, 3.2) * (end ? 1.2 : 1)) * (1 - Math.min(1, 3 * Math.max(wet, fall))); when.trip = 0.08 + 0.3 * day + 0.6 * bell(h, 8.3, 1.3) + 0.6 * bell(h, 17.6, 1.6);
  }
  const at = q => { const s = q.shop * q.shop / (q.shop + 0.2); let d = 0.001 + 0.02 * q.home * when.home + 0.07 * q.work * when.work + 1.1 * s * when.shop; if (q.hot) for (let k = 0; k < q.hot.length; k += 2) d += q.hot[k + 1] * when[q.hot[k]]; return d; }; // people to the metre on a pavement there
  const wants = l => ((l.path ? (0.35 * at(l) + (l.green > 0.3 || l.up ? 0.035 : 0.004) * when.park) : at(l) * clamp(l.wide / 12, 0.6, 1.7) + 0.02 * l.green * when.park) * when.any) * l.loaded * 4 * (few[l.key / 3 - ctx.graph.m | 0] ?? 1);
  const FILL = [p => Math.min(0.8, 0.55 * at(p)), (p, lawn) => Math.min(0.75, (0.12 + 0.12 * (p.home + 0.4 * p.work)) * when.park * lawn * 1.4), p => Math.min(0.95, 0.12 + 0.9 * at(p)) * Math.min(1, when.trip * 1.4), p => Math.min(0.7, 0.4 * at(p)), p => Math.min(0.7, 0.45 * at(p)), (p, lawn, dry) => Math.min(0.6, 0.12 * when.shop + 0.35 * when.park) * dry, p => (ctx.hour > 7.5 && ctx.hour < 21.5 ? 1 : 0), p => when.beach];

  // ---------------------------------------------------------------- what stands in the way near the camera, as [x, z, radius] in cells of 4 m, refilled as the camera moves
  const C = 4, G = 48, MOST = 6000, solids = { data: new Float32Array(MOST * 3), start: new Int32Array(G * G + 1), x0: 0, z0: 0, cell(x, z) { const i = Math.floor((x - this.x0) / C), j = Math.floor((z - this.z0) / C); return i < 0 || j < 0 || i >= G || j >= G ? -1 : j * G + i; } }, found = new Float32Array(3000 * 3), fillAt = new Int32Array(G * G);
  let sx = 1e9, sz = 1e9;
  function refill(px, pz) {
    if (!dirty && Math.hypot(px - sx, pz - sz) < 24) return; dirty = false; sx = px; sz = pz; solids.x0 = px - G * C / 2; solids.z0 = pz - G * C / 2; let n = 0; const R = 92, X = px + base.x, Z = pz + base.z, disc = (x, z, r) => { if (n < 3000 && Math.abs(x - X) < R && Math.abs(z - Z) < R) { found[n * 3] = x - base.x; found[n * 3 + 1] = z - base.z; found[n++ * 3 + 2] = r; } };
    for (const [, b] of blocks) if (Math.abs(b[0] - X) < 900 && Math.abs(b[2] - Z) < 900) for (let k = 0; k < b.length; k += 9) { const x = b[k], z = b[k + 2]; if (Math.abs(x - X) > R + 4 || Math.abs(z - Z) > R + 4) continue; const h = b[k + 1], y = ctx.groundY(x, z); if (h - b[k + 4] > y + 1.8 || h + b[k + 4] < y + 0.3) continue;
      const u = b[k + 3], v = b[k + 5], c = b[k + 6], s = b[k + 7], r = Math.max(0.1, Math.min(u, v)), long = Math.max(u, v) - r, m = long > 0.05 ? Math.min(12, Math.ceil(long / Math.max(r, 0.15)) + 1) : 1; for (let q = 0; q < m; q++) { const w = m > 1 ? -long + 2 * long * q / (m - 1) : 0; if (u > v) disc(x + w * c, z + w * s, r); else disc(x - w * s, z + w * c, r); } }
    for (let i = Math.floor((X - R) / TILE); i <= (X + R) / TILE; i++) for (let j = Math.floor((Z - R) / TILE); j <= (Z + R) / TILE; j++) { const w = ctx.world.tiles.get(i * 65536 + j), t = w?.near && w.trees; if (t) for (let k = 0; k < t.n; k++) if (t.kind[k] !== 255) disc(w.x0 + t.x[k], w.z0 + t.z[k], 0.1 + t.trunk[k] * 0.0127); }
    const S = solids.start, each = fn => { for (let k = 0; k < n; k++) { const x = found[k * 3] - solids.x0, z = found[k * 3 + 1] - solids.z0, r = found[k * 3 + 2] + 1.6; for (let j = Math.max(0, Math.floor((z - r) / C)); j <= Math.min(G - 1, (z + r) / C); j++) for (let i = Math.max(0, Math.floor((x - r) / C)); i <= Math.min(G - 1, (x + r) / C); i++) fn(j * G + i, k); } };
    S.fill(0); each(c => { S[c + 1]++; }); for (let c = 0; c < G * G; c++) S[c + 1] = Math.min(MOST, S[c + 1] + S[c]); for (let c = 0; c < G * G; c++) fillAt[c] = S[c]; each((c, k) => { if (fillAt[c] < S[c + 1]) { const o = fillAt[c]++ * 3; solids.data[o] = found[k * 3]; solids.data[o + 1] = found[k * 3 + 1]; solids.data[o + 2] = found[k * 3 + 2]; } });
  }

  // ---------------------------------------------------------------- signals and cars
  // Seconds left to get over that crossing, while WALK is lit (the signs of things.js); else 0
  function lit(B, t) {
    const g = ctx.graph, on = 1 - B.axis; if (!walks(g, B.n, on, t)) return 0; // they walk with the cars of the other road
    return GREEN[on] + AMBER - 5 - (((t + late(g, B.n) - on * SECOND) % ROUND) + ROUND) % ROUND; // they are over 5 s before the cars that turn here lose their light
  }
  function clear(B, need) { // nothing comes that would be on the crossing before they are over
    const mx = B.x + B.dx * (B.first + B.last) / 2, mz = B.z + B.dz * (B.first + B.last) / 2, half = (B.last - B.first) / 2 + 1; for (const c of cars()) { const x = mx - c.x, z = mz - c.z; if (x > 90 || x < -90 || z > 90 || z < -90) continue; const d = x * c.dx + z * c.dz, e = Math.abs(x * c.dz - z * c.dx), l = (c.length ?? 4.6) / 2, v = c.go ? Math.max(c.speed, 3) : c.speed; /* it is about to start */ if (e < half + 0.5 && d > -l - 1.8 && (d < l + 1.8 || v > 0.4 && d - l < v * (need + 1) + 2)) return false; }
    return true;
  }
  const free = (B, t, need) => (B.kind === 1 ? lit(B, t) >= need : clear(B, need));

  // ---------------------------------------------------------------- one person after another
  const X = (l, k, c) => l.P[k * 8] + l.P[k * 8 + 3] * c - base.x, Z = (l, k, c) => l.P[k * 8 + 1] + l.P[k * 8 + 4] * c - base.z;
  const step = (l, k, d) => { const q = k + d; return q >= 0 && q <= l.n && l.F && l.F[q] & 1 && !(l.F[d > 0 ? k : q] & 2); }; // is there a way on?
  const straight = (l, k) => { const P = l.P, o = k * 8, ax = P[o] - P[o - 8], az = P[o + 1] - P[o - 7], bx = P[o + 8] - P[o], bz = P[o + 9] - P[o + 1]; return ax * bx + az * bz > 0.99 * Math.hypot(ax, az) * Math.hypot(bx, bz) && Math.abs(P[o + 5] - P[o - 3]) + Math.abs(P[o + 13] - P[o + 5]) < 0.4; };
  function lanes(i, l, k, d) { // where on point k of line l group i goes, walking in direction d: on the right
    const o = k * 8, lo = l.P[o + 5], hi = Math.min(l.P[o + 6], l.path ? 1e9 : lo + WIDE), w = hi - lo, r = A.side[i], u = d * (l.side ? 1 : -1) > 0 ? 0.55 + 0.45 * r : 0.45 * (1 - r), n = A.size[i], need = (n - 1) * 0.64, y = l.P[o + 2];
    for (let m = 0; m < n; m++) { const c = w >= need ? Math.min(lo + w * u, hi - need) + 0.64 * m : lo + w * (m & 1 ? 0.85 : 0.15); let x = X(l, k, c), z = Z(l, k, c); if (m && w < need && step(l, k, -d) && step(l, k, d) && straight(l, k)) { const q = k - d, f = 0.18 * m, e = clamp(c, l.P[q * 8 + 5], l.P[q * 8 + 6]); x += (X(l, q, e) - x) * f; z += (Z(l, q, e) - z) * f; } A.tx[m] = x; A.tz[m] = z; A.ty[m] = y; A.k0[m] = A.k1[m] = 1e6; }
  }
  function walk(i, t, l, k, d) { L[i] = l; idx[i] = k; dir[i] = d; lanes(i, l, k, d); A.go(i, t, A.pace[i], GO); }
  // Which way at end e of line l. from: the link or crossing they came by, or null if along the line. They have a direction in mind (hx, hz) and follow it, more or less.
  const along = (i, l, e) => { if (!l.loaded || !l.F) return -3; const k = l.out[e], q = clamp(k + (e ? -2 : 2), 0, l.n); if (q === k) return -0.5; if (!step(l, k, e ? -1 : 1)) return -3; const x = l.P[q * 8] - l.P[k * 8], z = l.P[q * 8 + 1] - l.P[k * 8 + 1]; return (x * hx[i] + z * hz[i]) / (Math.hypot(x, z) || 1); };
  const over = (i, B, l) => { const s = B.to[0].l === l ? 1 : -1; return s * (B.dx * hx[i] + B.dz * hz[i]); };
  let pick = null, pickEnd = 0;
  function choose(i, l, e, from) { // -> pick: null (along l, away from this end), a link or a crossing
    const wheels = A.plan[i * W + 17] === BIKE; let best = from ? along(i, l, e) + 0.12 * hops[i] + 0.35 * A.rnd(i) : -1.6; pick = null; pickEnd = 0;
    const pull = q => 0.25 * Math.min(1.5, Math.log2(1 + 6 * at(q)));
    if (from) best += pull(l);
    for (const q of l.ex[e]) { if (q === from || !q.loaded) continue; const s = q.link[0].l === l && q.link[0].end === e ? 1 : 0, to = q.link[s]; if (!to.l.loaded || wheels && !to.l.path) continue; let v = along(i, to.l, to.end); for (const B of to.l.bx[to.end]) v = Math.max(v, over(i, B, to.l)); v += pull(to.l) - 0.08 * hops[i] + 0.5 * A.rnd(i); if (v > best) { best = v; pick = q; pickEnd = s; } }
    for (const B of l.bx[e]) { if (B === from) continue; const s = B.to[0].l === l ? 1 : 0, to = B.to[s]; if (!to.l.loaded || wheels && B.kind !== 3) continue; const v = over(i, B, l) + pull(to.l) - 0.08 * hops[i] - (B.kind === 2 ? 0.15 : 0) + 0.5 * A.rnd(i); if (v > best) { best = v; pick = B; pickEnd = s; } }
  }
  function follow(i, t, l, e, from) { // decide at end e of l and set off
    choose(i, l, e, from); hops[i]++;
    if (!pick) { const d = from ? (e ? -1 : 1) : dir[i] < 0 ? 1 : -1, k = l.out[e]; if (from) { hops[i] = 0; if (A.rnd(i) < 0.22) { const s = A.rnd(i) < 0.5 ? 1 : -1, x = hx[i]; hx[i] = -hz[i] * s; hz[i] = x * s; } } return step(l, k, d) ? walk(i, t, l, from?.lanes ? k : k + d, d) : step(l, idx[i], d) ? walk(i, t, l, idx[i] + d, d) : l.F?.[k] & 1 ? (walk(i, t, l, k, d), (A.next[i] = Math.max(A.next[i], t + 2))) : away(i); }
    if (pick.link) { via[i] = l; viaK[i] = idx[i]; } if (pick.link) return walk(i, t, pick, pickEnd ? 0 : pick.n, pickEnd ? 1 : -1);
    band[i] = pick; on[i] = 1 - pickEnd; toKerb(i, t); // on: the end they start from
  }
  const freeWay = (x, z, u, v) => { const n = Math.ceil(Math.hypot(u - x, v - z) / 0.25); for (let k = 0; k <= n; k++) if (shut(x + (u - x) * k / (n || 1), z + (v - z) * k / (n || 1))) return false; return true; };
  function toKerb(i, t) { // in rows behind the kerb; a pram or a dog stays in the last one
    const B = band[i], e = on[i], n = B.lanes.length, row = (A.plan[i * W + 17] ? 2 : B.turn++ % (B.count + A.S.n > 150 ? 6 : 3)) * 0.6 + 0.25 * A.rnd(i), q = Math.min(B.back[e], row), first = Math.floor(A.side[i] * n), T = B.to[e]; count(i, false); L[i] = T.l; idx[i] = T.k; dir[i] = T.end ? 1 : -1;
    for (let m = 0; m < A.size[i]; m++) for (let v = 0; v < n; v++) { const c = B.lanes[(first + m + v) % n], a = m >= n ? Math.min(B.back[e], q + 0.6) : q, u = e ? B.len + a : -a; A.tx[m] = B.x + B.dx * u + B.vx * c - base.x; A.tz[m] = B.z + B.dz * u + B.vz * c - base.z; A.ty[m] = B.y[e]; A.k0[m] = A.k1[m] = 1e6; if (B.up || A.slot[i] >= 0 || freeWay(A.hereX(i + m), A.hereZ(i + m), A.tx[m], A.tz[m])) break; if (v === n - 1) { const j = (i + m) * W, P = T.l.P, k = T.k * 8, c = (P[k + 5] + P[k + 6]) / 2; A.plan[j + 2] = X(T.l, T.k, c); A.plan[j + 3] = Z(T.l, T.k, c); } } // nobody steers those who are far away: a row they reach without cutting the corner of a house, else from the middle of the pavement
    A.go(i, t, A.pace[i], TO_CURB);
  }
  const inBand = new Uint8Array(20000); function count(i, v) { if (v === !!inBand[i]) return; inBand[i] = v ? 1 : 0; const B = band[i]; if (!B) return; B.count += v ? A.size[i] : -A.size[i]; if (v) B.over.push(i); else { const k = B.over.indexOf(i), last = B.over.pop(); if (k >= 0 && k < B.over.length) B.over[k] = last; } }
  const px = { s: 0, l: 0 }; function inside(B, x, z) { x += base.x - B.x; z += base.z - B.z; px.s = (x * B.vz - z * B.vx) / B.det; px.l = (B.dx * z - B.dz * x) / B.det; return px; } // metres along the crossing from its end 0, and beside its middle
  function tryCross(i, t) {
    const B = band[i], e = on[i], a = A.slot[i]; if (a >= 0 && A.S.act[a] > 1) { A.next[i] = t + 0.5; if (A.mode[i] !== WAIT) A.stand(i, t, WAIT, t + 0.5); return; } // busy with the hero
    let far = 0; for (let m = 0; m < A.size[i]; m++) { inside(B, A.hereX(i + m), A.hereZ(i + m)); far = Math.max(far, e ? px.s : B.len - px.s); } far += 0.4;
    let v = A.pace[i]; const extra = a < 0 ? 0 : 1.5; while (v < 2.2 && !free(B, t, far / v + extra)) v += 0.2; const ok = free(B, t, far / v + extra) && (B.kind !== 1 || lit(B, t) > 0) && t > B.kept && !ctx.traffic?.waved?.(B.n, B.e, t); // nor while they let a car go that has waited for long
    if (ok && a >= 0 && A.mode[i] === WAIT && !rest[i]) { // a look at the nearest lane first
      rest[i] = 1; count(i, true); A.next[i] = t + 0.45 + 0.25 * A.rnd(i); const S = A.S; for (let m = 0; m < A.size[i]; m++) { const q = A.slot[i + m]; S.gazeAt[q] = A.next[i] + 0.3; S.gazeNod[q] = 0; S.gazeYaw[q] = B.kind === 3 && m & 1 ? 1.1 : -1.1; } return;
    }
    rest[i] = 0;
    if (ok) { const o = 1 - e, q = Math.min(B.back[o], 0.3 + 0.5 * A.rnd(i));
      for (let m = 0; m < A.size[i]; m++) { inside(B, A.hereX(i + m), A.hereZ(i + m)); let c = B.lanes[0]; for (const k of B.lanes) if (Math.abs(k - px.l) < Math.abs(c - px.l)) c = k; const u = o ? B.len + q : -q; A.tx[m] = B.x + B.dx * u + B.vx * c - base.x; A.tz[m] = B.z + B.dz * u + B.vz * c - base.z; A.ty[m] = B.y[o]; A.k0[m] = Math.max(0.01, e ? px.s - B.last : B.first - px.s); A.k1[m] = e ? px.s - B.first : B.last - px.s; }
      count(i, true); return A.go(i, t, v, CROSS); }
    count(i, false); if (A.mode[i] !== WAIT) A.stand(i, t, WAIT, 0, a < 0 ? NaN : Math.atan2(e ? -B.dx : B.dx, e ? -B.dz : B.dz)); A.next[i] = t + 0.3 + 0.6 * A.rnd(i);
  }
  function happen(i, t) {
    const s = A.mode[i], l = L[i];
    if (s === STAY) { A.next[i] = Infinity; if (seat[i] && A.rank[i] < 0) getUp(i, t); return; }
    if (s === TO_CURB || s === WAIT) return tryCross(i, t);
    if (s === CROSS) { const B = band[i], to = B.to[1 - on[i]]; count(i, false); band[i] = null; L[i] = to.l; idx[i] = to.k; dir[i] = to.end ? -1 : 1; return to.l.loaded ? follow(i, t, to.l, to.end, B) : away(i); }
    if (!l?.loaded) return away(i);
    if (pend[i]) { const p = pend[i]; if (p.who === i) return sit(i, t, p); pend[i] = null; } loose[i] = 0; const k = idx[i], d = dir[i];
    if (l.link) { if (d > 0 ? k < l.n : k > 0) return walk(i, t, l, k + d, d); const to = l.link[d > 0 ? 1 : 0]; return to.l.loaded ? follow(i, t, to.l, to.end, l) : away(i); }
    const e = d > 0 ? 1 : 0, end = l.out[e];
    if (A.size[i] === 1 && A.slot[i] >= 0 && stairs.length && under(i, t, l, k)) return;
    if (l.spots && A.plan[i * W + 16] === WALK && !A.plan[i * W + 17] && A.rnd(i) < 0.3) for (const p of l.spots) if (p.k === k && p.who < 0 && p.n === A.size[i] && p.r < fill(p)) { p.who = i; pend[i] = p; loose[i] = 1; aim(i, p); return A.go(i, t, A.pace[i], GO); }
    const on_ = step(l, k, d); if ((k === end || k + d === end && on_) && (l.ex[e].length || l.bx[e].length)) return follow(i, t, l, e, null);
    if (on_) walk(i, t, l, k + d, d); else if (step(l, k, -d)) walk(i, t, l, k - d, -d); else if (k === l.out[1 - e]) follow(i, t, l, 1 - e, null); else away(i); // a bit of pavement that leads nowhere
  }

  // ---------------------------------------------------------------- standing and sitting
  let lawn = 1; const fill = p => FILL[p.type](p, lawn, dry) * (p.type === 6 ? 1 : when.any); let dry = 1;
  function aim(i, p) { const n = A.size[i], R = n > 1 ? 0.36 + 0.09 * n : 0; for (let m = 0; m < n; m++) { const a = p.yaw + m / n * Math.PI * 2; A.tx[m] = p.x - Math.sin(a) * R - base.x; A.tz[m] = p.z - Math.cos(a) * R - base.z; A.ty[m] = p.y; A.k0[m] = A.k1[m] = 1e6; } }
  function sit(i, t, p) { // put them there; in sight only those who have just walked up to it
    const soft = p.type === 1 || p.type === 7, n = A.size[i], s = A.slot[i] >= 0, k = frac(p.r * 37.7), pose = soft ? (k < 0.6 ? SIT : k < 0.85 && n === 1 ? LIE : n > 1 ? SIT : WALK) : p.type === 5 ? BENCH : n > 1 ? TALK : p.type === 3 ? PHONE : p.type === 6 ? WALK : k < 0.45 ? PHONE : WALK; p.who = i; seat[i] = p; pend[i] = null; loose[i] = 0; band[i] = null; if (!s) L[i] = null;
    aim(i, p); if (n > 1 && pose === SIT) for (let m = 0; m < n; m++) { const a = p.yaw + m / n * 6.2832; A.tx[m] = p.x - Math.sin(a) * 0.75 - base.x; A.tz[m] = p.z - Math.cos(a) * 0.75 - base.z; }
    if (s) { A.stand(i, t, STAY, 0, p.yaw); for (let m = 0; m < n; m++) A.plan[(i + m) * W + 7] = p.yaw + m / n * Math.PI * 2; } else for (let m = 0; m < n; m++) { A.place(i + m, A.tx[m], A.tz[m], soft ? groundY(A.tx[m], A.tz[m]) : p.y, p.yaw + m / n * Math.PI * 2, t); }
    for (let m = 0; m < n; m++) { A.plan[(i + m) * W + 16] = pose; A.plan[(i + m) * W + 17] = m || !soft || k > 0.7 ? 0 : RUG + (n > 1 ? 1 : 0); A.kind[i + m] = soft ? LAWN : 0; if (!s) A.show(i + m); }
    A.mode[i] = STAY; A.next[i] = p.type === 6 || p.type === 2 ? Infinity : t + 60 + 240 * A.rnd(i);
  }
  function getUp(i, t) { // back to the nearest line, if one can get there on foot
    const p = seat[i], x = A.hereX(i), z = A.hereZ(i); let l = p.l, k = p.k; if (!l?.loaded) { let best = 60; l = null; for (const q of live) { if (Math.hypot(q.x - base.x - x, q.z - base.z - z) > q.half + 60) continue; for (let m = 0; m <= q.n; m++) if (q.F[m] & 1 && Math.abs(q.P[m * 8 + 2] - p.y) < 3) { /* not up to a bridge */ const d = Math.hypot(q.P[m * 8] - base.x - x, q.P[m * 8 + 1] - base.z - z); if (d < best) { best = d; l = q; k = m; } } } }
    if (!l) return; const c = (l.P[k * 8 + 5] + Math.min(l.P[k * 8 + 6], l.P[k * 8 + 5] + WIDE)) / 2, gx = X(l, k, c), gz = Z(l, k, c), n = Math.ceil(Math.hypot(gx - x, gz - z) / 0.7); for (let q = 1; q < n; q++) if (!walkable(x + (gx - x) * q / n, z + (gz - z) * q / n)) return;
    p.who = -1; seat[i] = null; for (let m = 0; m < A.size[i]; m++) { A.plan[(i + m) * W + 16] = WALK; A.plan[(i + m) * W + 17] = 0; A.kind[i + m] = 0; if (A.slot[i + m] >= 0) A.S.wide[A.slot[i + m]] = 0.24; } head(i); walk(i, t, l, k, A.rnd(i) < 0.5 ? 1 : -1); loose[i] = 1;
  }
  const head = i => { const a = A.rnd(i) * 6.2832; hx[i] = Math.cos(a); hz[i] = Math.sin(a); hops[i] = 0; };
  function away(i) { // nobody
    if (downs.delete(i)) stair[i]?.down?.({ look: A.plan[i * W + 8], tall: A.plan[i * W + 9] }); // on through the hall, js/halls.js
    count(i, false); if (A.slot[i] >= 0) { band[i] = null; L[i] = null; A.mode[i] = STAY; A.release(i, now); } if (seat[i]) seat[i].who = -1; if (pend[i]?.who === i) pend[i].who = -1; A.trips.delete(i); seat[i] = pend[i] = band[i] = L[i] = null; loose[i] = rest[i] = 0; for (let m = 0; m < A.size[i]; m++) { A.rank[i + m] = 2; A.next[i + m] = Infinity; } A.mode[i] = STAY;
  }
  const hidden = (x, z) => { const dx = x - eyeX, dz = z - eyeZ, d = dx * dx + dz * dz; return d < RANGE * RANGE && (d > 32400 || d > 900 && dx * fx + dz * fz < 0); };
  // Where people may turn up. anyhow: false out of sight, true anywhere, 2 out of sight or more than 60 m off
  const open = (x, z, anyhow) => anyhow === true || hidden(x, z) || anyhow === 2 && Math.hypot(x - eyeX, z - eyeZ) > 60;
  function live_(i, l, t, anyhow) { // somewhere on this line, on their way
    const k = Math.floor(A.rnd(i) * (l.n + 1)), o = i * W; let d = A.rnd(i) < 0.5 ? 1 : -1; if (!(l.F[k] & 1)) return false; if (!step(l, k, d)) d = -d; if (!step(l, k, d) && l.n) return false; const x = X(l, k, l.P[k * 8 + 5]), z = Z(l, k, l.P[k * 8 + 5]); if (!open(x, z, anyhow)) return false;
    for (let m = 0; m < A.size[i]; m++) { A.plan[(i + m) * W + 16] = WALK; A.plan[(i + m) * W + 17] = 0; } // a group that sat on a rug in the park
    if (A.size[i] === 1) { const r = A.rnd(i), old = frac(A.plan[o + 8] * 97) > 0.86, quiet = l.home > l.work; A.plan[o + 16] = WALK; A.plan[o + 17] = 0; A.pace[i] = old ? 0.75 + 0.2 * A.rnd(i) : 1.1 + 0.5 * A.rnd(i); if (l.path && !old && when.any > 0.7) { if (r < 0.13) { A.plan[o + 16] = JOG; A.pace[i] = 2.5 + 0.8 * A.rnd(i); } else if (r < 0.21 && l.P[k * 8 + 6] - l.P[k * 8 + 5] > 2.8) { A.plan[o + 16] = CYCLE; A.plan[o + 17] = BIKE; A.pace[i] = 4.4 + 1.2 * A.rnd(i); } } if (A.plan[o + 16] === WALK && r > 0.8) { if (r > (quiet || l.path ? 0.9 : 0.965)) A.plan[o + 17] = DOG; else if (r < 0.825) { A.plan[o + 17] = STROLLER; A.pace[i] = 1.15; } } }
    head(i); if (!l.link && l.n) { const q = clamp(k + d, 0, l.n), a = l.P[q * 8] - l.P[k * 8], b = l.P[q * 8 + 1] - l.P[k * 8 + 1], n = Math.hypot(a, b) || 1; hx[i] = a / n; hz[i] = b / n; } lanes(i, l, k, d); for (let m = 0; m < A.size[i]; m++) { A.place(i + m, A.tx[m], A.tz[m], A.ty[m], Math.atan2(hx[i], hz[i]), t); A.rank[i + m] = -1; A.kind[i + m] = 0; A.plan[(i + m) * W + 10] = 0; } L[i] = l; idx[i] = k; dir[i] = d; loose[i] = 0;
    const s = A.rnd(i); A.mode[i] = GO; happen(i, t); if (A.mode[i] === GO && A.size[i]) { const c = s * 0.95; for (let m = 0; m < A.size[i]; m++) { const q = (i + m) * W; A.plan[q] += (A.plan[q + 2] - A.plan[q]) * c; A.plan[q + 1] += (A.plan[q + 3] - A.plan[q + 1]) * c; A.plan[q + 14] += (A.plan[q + 15] - A.plan[q + 14]) * c; A.plan[q + 5] = t + Math.max(0.05, (A.plan[q + 5] - t) * (1 - c)); } A.next[i] = A.plan[o + 5]; }
    for (let m = 0; m < A.size[i]; m++) { A.plan[(i + m) * W + 6] = A.plan[(i + m) * W + 7]; A.show(i + m); } return true;
  }

  // ---------------------------------------------------------------- stairs of the underground (ctx.stairs of underground.js): people come up and go down
  let stairs = [], stairAt = 0; const known = new Map();
  function look(t) {
    if (!ctx.stairs) return; for (const [id, r] of known) if (!ctx.stairs.has(id)) known.delete(id);
    for (const [id, s] of ctx.stairs) if (!known.has(id)) { let best = 18, l = null, k = 0; for (const q of live) { if (q.up || Math.hypot(q.x - s.x, q.z - s.z) > q.half + 20) continue; for (let m = 1; m < q.n; m++) if (q.F[m] & 1) { const d = Math.hypot(X(q, m, q.P[m * 8 + 5] + 0.5) + base.x - s.x, Z(q, m, q.P[m * 8 + 5] + 0.5) + base.z - s.z); if (d < best) { best = d; l = q; k = m; } } } if (l) known.set(id, { s, l, k, next: t + 2 + 6 * frac(s.x * 0.37 + s.z * 0.73) }); }
    stairs = [...known.values()];
  }
  const point = (s, u, side) => [s.x + s.dx * u - s.dz * side - base.x, s.z + s.dz * u + s.dx * side - base.z];
  function under(i, t, l, k) { // walks past a stair: goes down?
    for (const r of stairs) if (r.l === l && Math.abs(r.k - k) < 2 && !A.plan[i * W + 17] && A.plan[i * W + 16] === WALK && A.rnd(i) < 0.12 + 0.35 * when.trip) { const s = r.s, off = clamp(s.wide / 2 - 0.4, 0, 0.6), way = [point(s, -0.7, -off), point(s, 0.1, -off), point(s, s.run / 2, -off), [...point(s, s.run, -off), 0.05]]; stair[i] = s; L[i] = null; A.errand(i, t, way, true); downs.add(i); return true; }
    return false;
  }
  function emerge(t) { // the other way
    for (const r of stairs) { if ((r.s.hall ? !r.s.up.length : t < r.next) || !r.l.loaded) continue; const s = r.s; r.next = t + (2 + 9 * frac(t * 7.7)) / Math.max(0.12, when.trip * when.any); if (Math.hypot(s.x - base.x - eyeX, s.z - base.z - eyeZ) > 140) continue;
      for (let q = 0; q < 200; q++) { stairAt = (stairAt + 1) % N; const i = stairAt; if (A.lead[i] !== i || A.size[i] > 1 || A.rank[i] < 0 || L[i]) continue; const off = clamp(s.wide / 2 - 0.4, 0, 0.6), b = point(s, s.run, off), c = r.l.P[r.k * 8 + 5] + 0.6; A.plan[i * W + 16] = WALK; A.plan[i * W + 17] = 0; A.kind[i] = 0; A.rank[i] = -1; if (s.hall) { const u = s.up.shift(); A.plan[i * W + 8] = u.look; A.plan[i * W + 9] = u.tall; } head(i); A.place(i, b[0], b[1], s.y - s.drop, Math.atan2(-s.dx, -s.dz), t); A.show(i); stair[i] = s; L[i] = r.l; idx[i] = r.k; dir[i] = A.rnd(i) < 0.5 ? 1 : -1; A.errand(i, t, [point(s, s.run / 2, off), point(s, 0.1, off), point(s, -0.7, off), [X(r.l, r.k, c), Z(r.l, r.k, c)]], false); break; } }
  }
  let stair; const downs = new Set();

  // ---------------------------------------------------------------- what streetlife.js asks
  // After a jump of the view the place is peopled over some frames, the nearest first. Close by and in sight only in the first half second,
  // and in the half second after the pavements within 60 m have come from the worker
  let coming = false, owed = false, openT = -1;
  function here() { if (jobs.length || busy) return false; for (const a of [-60, 60]) for (const b of [-60, 60]) { const x = eyeX + base.x + a, z = eyeZ + base.z + b, i = Math.floor(x / TILE), j = Math.floor(z / TILE); if (!nets.has(i * 65536 + j) && (!ctx.world.ready(x, z) || waiting.some(w => w.i === i && w.j === j))) return false; } return true; }
  let fx = 0, fz = 1, sweep = 0, needy = [], upTo = 0, seen = 0, looked = -1e9, spare = 0, first = 0;
  const R = {
    happen: (i, e, t) => { if (A.lead[i] !== i) { A.next[i] = Infinity; return; } happen(i, e); }, away: (i) => away(i), toKerb, onward(i, t) { L[i]?.loaded ? walk(i, t, L[i], idx[i], dir[i]) : away(i); },
    // Off the road, whoever is in the way: those who are held up on a crossing or should be over it by now
    narrow: i => { const l = L[i], k = idx[i] * 8; return l?.P && l.P[k + 6] - l.P[k + 5] < 5; }, // a ring of people would close the pavement
    hasty: (s, state) => state === CROSS && (A.S.stuck[s] > 0.5 || A.plan[A.S.who[s] * W + 5] < now),
    giveUp(i, t) { if (A.mode[i] !== GO) return; const l = L[i], d = -dir[i]; if (loose[i]) { if (pend[i]?.who === i) pend[i].who = -1; pend[i] = null; loose[i] = 0; } if (l?.loaded) step(l, idx[i], d) ? walk(i, t, l, idx[i] + d, d) : walk(i, t, l, idx[i], d); },
    past(i, s) { const B = band[i], e = on[i]; inside(B, A.S.x[s], A.S.z[s]); return e ? B.last - px.s : px.s - B.first; },
    into(i, s, past, out) { const B = band[i], e = on[i]; if (past >= 0 || Math.abs(px.l) < 1.7) return false; const u = e ? B.last + 0.3 : B.first - 0.3; out.x = B.x + B.dx * u - base.x - A.S.x[s]; out.z = B.z + B.dz * u - base.z - A.S.z[s]; return true; },
    kerbs(i, m, state) { if (state !== CROSS || !band[i]) return; const p = R.past(i, A.slot[i + m]), B = band[i]; A.k0[m] = p >= 0 ? -1 : -p; A.k1[m] = B.last - B.first - p; },
    waits(s, i, t) { const B = band[i], o = A.S.who[s] * W, x = A.S.x[s], z = A.S.z[s], d = Math.hypot(A.plan[o + 2] - x, A.plan[o + 3] - z); if (!free(B, t, d / 2.2 + 0.5)) { A.plan[o + 5] = 0; return true; } if (!A.plan[o + 5]) { const p = R.past(i, s); A.plan[o] = x; A.plan[o + 1] = z; A.plan[o + 4] = t; A.plan[o + 5] = t + d / A.pace[i]; A.plan[o + 12] = Math.max(0, -p); A.plan[o + 13] = B.last - B.first - p; } return false; },
    there(i, s, state, d, past) { if (state === CROSS) { const B = band[i]; const late = R.hasty(s, state); for (let m = 0; m < A.size[i]; m++) { const q = A.slot[i + m]; if (B.last - B.first - R.past(i, q) > (late ? 0.1 : -0.5) || !B.up && shut(A.S.x[q], A.S.z[q])) return false; } return late || d < 0.9 || past; } if (state === TO_CURB) return d < 0.3 || A.S.stuck[s] > 0.7 && d < 3; return loose[i] ? d < (A.S.stuck[s] > 1 ? 1 : 0.3) : d < (A.S.stuck[s] > 1.5 || A.plan[A.S.who[s] * W + 5] < now - 1 ? 2 : L[i]?.link && idx[i] !== (dir[i] > 0 ? 0 : L[i].n) ? 0.45 : 0.9) || past && d < 2.5; },
    floor(i, x, z) { const s = stair[i]; if (!s) return groundY(x, z); const u = (x + base.x - s.x) * s.dx + (z + base.z - s.z) * s.dz, v = Math.abs((z + base.z - s.z) * s.dx - (x + base.x - s.x) * s.dz); return u < 0 || v > s.wide ? groundY(x, z) : s.y - s.drop * Math.min(1, u / s.run); },
    y(s, i, state) { const x = A.S.x[s], z = A.S.z[s], j = A.S.who[s], o = j * W; if (state === ERRAND || state === PAUSE) return R.floor(i, x, z); if (state === STAY) return A.plan[o + 15]; const B = band[i];
      if (state === CROSS && B) { const p = R.past(i, s), d = Math.min(p, B.last - B.first - p), dip = CURB * clamp((d + 0.1) / 0.22, 0, 1); return B.up ? B.y[0] + (B.y[1] - B.y[0]) * clamp(px.s / B.len, 0, 1) - dip : landY(x, z) + CURB - dip; }
      if (B ? !B.up : !L[i]?.up) return landY(x, z) + CURB; const k = clamp(((x - A.plan[o]) * (A.plan[o + 2] - A.plan[o]) + (z - A.plan[o + 1]) * (A.plan[o + 3] - A.plan[o + 1])) / Math.max(1e-3, (A.plan[o + 2] - A.plan[o]) ** 2 + (A.plan[o + 3] - A.plan[o + 1]) ** 2), 0, 1); return A.plan[o + 14] + (A.plan[o + 15] - A.plan[o + 14]) * k; },
    bound(s, i, state) {
      dodge(s, state === CROSS);
      if (state === ERRAND || state === PAUSE) return; if (state === STAY) { const S = A.S; if (shut(S.x[s], S.z[s]) && !shut(S.px[s], S.pz[s])) { S.x[s] = S.px[s]; S.z[s] = S.pz[s]; } return; } if (!loose[i]) { const S = A.S, x = S.x[s], z = S.z[s]; hold(s, i, state); if (state !== CROSS && !(band[i] ? band[i].up : L[i]?.up) && shut(S.x[s], S.z[s])) { S.x[s] = x; S.z[s] = z; } } /* its line may bend away at a corner: never into the road */ const S = A.S, x = S.x[s], z = S.z[s], B = band[i]; if (B ? B.up : L[i]?.up) return;
      // whatever pushes them: not from the pavement into the road, a wall or the water
      if (!shut(x, z)) return; if (state !== CROSS && shut(S.px[s], S.pz[s])) { const o = S.who[s] * W, a = A.plan[o + 2] - x, b = A.plan[o + 3] - z, d = Math.hypot(a, b); if (d > 0.3) { S.x[s] += a / d * 0.012; S.z[s] += b / d * 0.012; } return; } // off it already: get back
      if (shut(S.px[s], S.pz[s]) || state === CROSS && Math.abs(inside(B, x, z).l) < 1.75 && px.s > B.first - (on[i] ? 0.7 : 0.45) && px.s < B.last + (on[i] ? 0.45 : 0.7) /* a cell of the raster reaches 0.35 m over the kerb */) return; if (!shut(x, S.pz[s])) { S.z[s] = S.pz[s]; S.vz[s] = 0; } else if (!shut(S.px[s], z)) { S.x[s] = S.px[s]; S.vx[s] = 0; } else { S.x[s] = S.px[s]; S.z[s] = S.pz[s]; S.vx[s] = S.vz[s] = 0; }
    },
    hold(s, i, state) {
      const S = A.S, B = band[i];
      if (B) { const p = R.past(i, s), w = B.last - B.first, e = on[i] ? -1 : 1, off = Math.abs(px.l) - 1.65; if (state === CROSS) { if (p > 0 && p < w ? off > 0 : false) { const k = Math.sign(px.l) * Math.min(off, 0.04); S.x[s] -= B.vx * k; S.z[s] -= B.vz * k; } else if (p > -0.27 && p <= 0 && off > 0.2) { const k = Math.min(0.04, p + 0.27) * e; S.x[s] -= B.dx * k; S.z[s] -= B.dz * k; } } else if (p > -0.27) { const k = Math.min(0.04, p + 0.27) * e; S.x[s] -= B.dx * k; S.z[s] -= B.dz * k; } if (state === CROSS || off < 0 && p > -B.back[on[i]] - 0.5) return; }
      let l = L[i], k = idx[i], q; if (!l?.P) return; if (l.link && k === (dir[i] > 0 ? 0 : l.n) && via[i]?.P) { l = via[i]; q = viaK[i]; k = Math.abs(l.out[0] - q) < Math.abs(l.out[1] - q) ? l.out[0] : l.out[1]; if (!(l.F[k] & 1)) return; } else q = step(l, k, -dir[i]) ? k - dir[i] : k; // on the way to a corner still along the old line
      const a = q * 8, b = k * 8, P = l.P, ax = P[a] - base.x, az = P[a + 1] - base.z, dx = P[b] - P[a], dz = P[b + 1] - P[a + 1], dd = dx * dx + dz * dz, c0 = (P[a + 5] + P[a + 6]) / 2, raw = dd < 0.01 ? 0 : ((S.x[s] - ax - P[a + 3] * c0) * dx + (S.z[s] - az - P[a + 4] * c0) * dz) / dd, f = clamp(raw, 0, 1);
      if (raw < 0 && dd > 0.01 && !step(l, q, q - k)) { const u = Math.sqrt(dd), w = Math.min(0.012, -raw * u) / u; S.x[s] += dx * w; S.z[s] += dz * w; } // out beyond the end of the line, where the kerb bends away: in
     
      const nx = P[a + 3] + (P[b + 3] - P[a + 3]) * f, nz = P[a + 4] + (P[b + 4] - P[a + 4]) * f, x = S.x[s] - ax - dx * f, z = S.z[s] - az - dz * f, nn = nx * nx + nz * nz, c = (x * nx + z * nz) / nn, lo = P[a + 5] + (P[b + 5] - P[a + 5]) * f, hi = P[a + 6] + (P[b + 6] - P[a + 6]) * f, off = clamp(c, lo - 0.02, hi + 0.02) - c, most = Math.max(0.04, Math.abs(off) * 0.4), g = clamp(off, -most, most); if (g) { S.x[s] += nx * g; S.z[s] += nz * g; const v = (S.vx[s] * nx + S.vz[s] * nz) / nn; if (v * g < 0) { S.vx[s] -= nx * v; S.vz[s] -= nz * v; } }
    },
    focus(px_, py, pz, fx_, fz_, meadow, t, all) {
      now = t; const jump = Math.hypot(px_ - eyeX, pz - eyeZ) > 100; eyeX = px_; eyeZ = pz; fx = fx_; fz = fz_; lawn = meadow; dry = lawn > 0.05 ? 1 : 0; refill(px_, pz); if (all || jump) { clock(); survey(true); sweep = 0; coming = !all; owed = true; openT = t + 0.5; }
      else if (owed && here()) { owed = false; openT = t + 0.5; coming = true; survey(true); sweep = 0; for (const p of posts) if (Math.hypot(p.x - base.x - px_, p.z - base.z - pz) < 60) man(p, t, true); }
      if (t - looked > 0.5 || t < looked) { looked = t; clock(); look(t); } emerge(t);
      const how = all || (t < openT ? true : coming ? 2 : false), end = coming ? performance.now() + A.ms : 0;
      const n = all ? N : Math.ceil(N / 90); for (let k = 0; k < n || coming && performance.now() < end; k++) { const i = sweep; tend(i, t, how); if ((sweep += A.size[i]) >= N) { sweep = 0; coming = false; survey(false); if (!all) break; } k += A.size[i] - 1; }
      for (let k = Math.min(posts.length, all ? posts.length : 40); k > 0; k--) { seen = (seen + 1) % posts.length; man(posts[seen], t, how); }
      moving.length = 0; for (const c of cars()) if (c.speed > 0.3 && Math.abs(c.x - base.x - px_) < 72 && Math.abs(c.z - base.z - pz) < 72) moving.push(c);
      span = clamp(span + (A.S.n > 240 ? -0.1 : A.S.n < 200 ? 0.05 : 0), 26, 58);
      for (let s = A.S.n - 1; s >= 0; s--) if (s < A.S.n && A.lead[A.S.who[s]] === A.S.who[s]) near(A.S.who[s], px_, py, pz, t);
      turn = (turn + 1) % 3; for (let i = turn; i < N; i += 3) if (A.rank[i] < 0 && A.lead[i] === i && A.slot[i] < 0) near(i, px_, py, pz, t);
    },
  };
  let turn = 0; const hold = R.hold, moving = []; // the cars on the move round the camera
  function dodge(s, over) { // a car that cuts the corner: a step back from the kerb; and nobody on the road runs into its side
    const S = A.S; for (const c of moving) { const x = S.x[s] + base.x - c.x, z = S.z[s] + base.z - c.z, f = x * c.dx + z * c.dz, l = c.length / 2 + 0.1; if (f < -l || f > l + (over ? 0 : c.speed * 0.8)) continue;
      const r = x * c.dz - z * c.dx, d = c.wide / 2 + 0.25 - Math.abs(r); if (d <= 0 || Math.abs(S.y[s] - c.y) > 2) continue; const k = Math.min(d, over ? 0.04 : 0.01) * (r < 0 ? -1 : 1); S.x[s] += c.dz * k; S.z[s] -= c.dx * k; }
  }
  function shut(x, z) { x += base.x; z += base.z; const i = Math.floor(x / TILE), j = Math.floor(z / TILE), T = nets.get(i * 65536 + j); if (!T) return false; const k = Math.floor((z - j * TILE) * 4) * TILE * 4 + Math.floor((x - i * TILE) * 4); return (T.d.stop[k >> 3] >> (k & 7) & 1) === 1; }
  let span = 58; // m: in a dense crowd less, so that it is the nearest 240 or so who are steered
  function near(i, x, y, z, t) { // steered within span, until 10 m more
    const o = i * W, s = A.slot[i]; let u, v; if (s >= 0) { u = A.S.x[s]; v = A.S.z[s]; } else { const k = clamp((t - A.plan[o + 4]) / (A.plan[o + 5] - A.plan[o + 4]), 0, 1); u = A.plan[o] + (A.plan[o + 2] - A.plan[o]) * k; v = A.plan[o + 1] + (A.plan[o + 3] - A.plan[o + 1]) * k; } const d = (u - x) ** 2 + (v - z) ** 2 + (y - A.plan[o + 15]) ** 2;
    if (s < 0) { if (d < span * span && A.S.n + A.size[i] <= A.S.who.length) A.attach(i, t); } else if (d > (span + 10) ** 2) { if (A.mode[i] === CROSS) for (let m = 0; m < A.size[i]; m++) if (R.past(i, A.slot[i + m]) < 0.1) return; A.release(i, t); }
  }
  function survey(anew) { // how many each line wants, and who is short
    needy.length = 0; upTo = 0; let sum = 0; for (const l of live) { l.have = anew ? 0 : l.tally; l.tally = 0; const d = Math.hypot(l.x - base.x - eyeX, l.z - base.z - eyeZ) - l.half; l.near = d; l.want = d < RANGE ? wants(l) * (1 - 0.75 * clamp((d - 150) / 350, 0, 1)) : 0; sum += l.want; }
    if (anew) for (let i = 0; i < first; i += A.size[i]) if (A.rank[i] < 0 && L[i]) L[i].have += A.size[i];
    const k = Math.min(1, first * 0.94 / (sum || 1)); for (const l of live) { l.want = Math.floor(l.want * k + l.r); if (l.want - l.have > 0.03 * l.want) needy.push(l); } if (needy.length) needy.sort((a, b) => a.near - b.near);
  }
  function tend(i, t, anyhow) {
    const n = A.size[i]; if (A.slot[i] >= 0) { if (L[i]) L[i].tally += n; return; } let l = L[i]; const x = A.plan[i * W + 2], z = A.plan[i * W + 3], m = A.mode[i];
    if (seat[i]) { if (l) l.tally += n; return; }
    if (A.rank[i] < 0 && m !== ERRAND && m !== PAUSE) { if (l && !l.link && l.have > l.want * 1.25 + 2 && m === GO && hidden(x, z) && (anyhow === true || A.rnd(i) < 0.4) || Math.hypot(x - eyeX, z - eyeZ) > KEEP || !l) { if (l) l.have -= n; away(i); } else { l.tally += n; return; } }
    if (i < first && A.rank[i] > 0) for (let q = 0; q < 3 && upTo < needy.length; q++) { l = needy[upTo]; if (l.want - l.have <= 0 || !l.loaded) { if (l.loaded) l.fresh = -1; upTo++; q--; continue; } if (live_(i, l, t, anyhow || (l.fresh > t ? 2 : false))) { l.have += n; l.tally += n; return; } if (l.miss = (l.miss | 0) + 1, l.miss % 4 === 0) upTo++; }
  }
  function man(p, t, anyhow) { // somebody for this place, or nobody any more
    const x = p.x - base.x, z = p.z - base.z, d = Math.hypot(x - eyeX, z - eyeZ), want = d < 420 && p.r < fill(p);
    if (p.who >= 0) { const i = p.who; if (seat[i] !== p) return; if (d > KEEP || !want && (anyhow === true || hidden(x, z))) away(i); else if (!want && (p.type === 1 && dry === 0 || p.type === 5 && dry === 0 || p.type === 7) && A.next[i] - t > 14) A.next[i] = t + 1 + 12 * A.rnd(i); return; }
    if (!want || !open(x, z, anyhow || (p.fresh > t ? 2 : false))) return; for (let q = 0; q < 60; q++) { spare += A.size[spare]; if (spare >= N) spare = first; if (A.rank[spare] > 0 && A.size[spare] === p.n) { const i = spare; for (let m = 0; m < p.n; m++) A.rank[i + m] = -1; sit(i, t, p); return; } }
  }
  function make(api) {
    A = api; N = api.N; for (const f of ['L', 'band', 'seat', 'pend']) { const a = new Array(N).fill(null); if (f === 'L') L = a; else if (f === 'band') band = a; else if (f === 'seat') seat = a; else pend = a; } stair = new Array(N).fill(null); via = new Array(N).fill(null); viaK = new Int32Array(N); idx = new Int32Array(N); dir = new Int8Array(N); hx = new Float32Array(N); hz = new Float32Array(N); on = new Uint8Array(N); rest = new Uint8Array(N); loose = new Uint8Array(N); hops = new Uint8Array(N);
    let n = 0; const most = Math.floor(N * 0.86), rng = api.rng; while (n < N) { if (n >= most && !first) first = n; const r = rng(), k = Math.min(N - n, first ? (r < 0.6 ? 1 : r < 0.9 ? 2 : 3) : r < 0.66 ? 1 : r < 0.92 ? 2 : 3); const i = api.group(k, k > 1 ? { child: rng() < 0.5 } : {}); for (let m = 0; m < k; m++) { api.rank[i + m] = 2; api.next[i + m] = Infinity; api.mode[i + m] = STAY; api.place(i + m, 0, 0, 0, 0); } n += k; }
    return R;
  }
  const crowd = { base, solids, make, lines, live, bands, posts, nets, when, blocks, clock, lit,
    crossing(node, edge, x, z, soon = 2.5) { // with the point (true metres) where a car's way goes over it: only groups with somebody within 2.6 m of it along the crossing, or there within 2.5 s; soon < 2: a driver who has waited long enough, 1.5 m
      const by = soon < 2 ? 1.5 : 2.6;
      const a = bands.get(node * 262144 + edge); if (!a) return 0; let n = 0; for (let k = 0; k < a.length; k++) { const B = a[k]; if (x === undefined || !B.count) { n += B.count; continue; } const at = inside(B, x - base.x, z - base.z).s;
        for (let j = 0; j < B.over.length; j++) { const i = B.over[j], s = on[i] ? -1 : 1, go = soon * Math.max(1.4, A.pace[i]); for (let m = 0; m < A.size[i]; m++) { const o = (i + m) * W, q = A.slot[i + m], P = A.plan, u = q < 0 ? Math.min(1, Math.max(0, (now - P[o + 4]) / (P[o + 5] - P[o + 4]))) : 0, w = (q < 0 ? inside(B, P[o] + (P[o + 2] - P[o]) * u, P[o + 1] + (P[o + 3] - P[o + 1]) * u) : inside(B, A.S.x[q], A.S.z[q])).s, d = (at - w) * s, past = s > 0 ? w - B.first : B.last - w, idle = q >= 0 && (!P[o + 5] || A.S.stuck[q] > 2); /* waits at the kerb: only in the way if it stands on the road */ if (past > B.last - B.first + 0.1) continue; /* over, and waits there for the others */ if (idle ? Math.abs(d) < 1.5 && past > -0.1 : d > -by && d < Math.max(by, go)) { n += A.size[i]; break; } } } }
      if (n && x !== undefined) for (const B of a) { if (now - B.asked > 1.5) B.since = now; B.asked = now; if (now - B.since > 6 && now > B.kept + 6) B.kept = now + (B.kind === 1 ? 12 : 20); } // a car that has let people over for 6 s: the next ones wait 12 s at the kerb, 20 s where there is no light and the car may have a second crossing to clear, or nobody would ever turn there
      return n; },
    rebase(x, z) { // keep the numbers small: people, lines and hero count from the same place, a whole number of tiles
      if (Math.abs(x - base.x) < 4096 && Math.abs(z - base.z) < 4096) return false; const X = Math.round(x / TILE) * TILE, Z = Math.round(z / TILE) * TILE, dx = base.x - X, dz = base.z - Z; base.x = X; base.z = Z; eyeX += dx; eyeZ += dz; dirty = true; if (!A?.S) return true;
      for (const a of [A.plan, A.data]) for (let o = 0; o < a.length; o += W) { a[o] += dx; a[o + 1] += dz; a[o + 2] += dx; a[o + 3] += dz; } const S = A.S; for (let s = 0; s < S.n; s++) { S.x[s] += dx; S.z[s] += dz; S.px[s] += dx; S.pz[s] += dz; for (const a of [S.foot, S.from]) for (let q = 0; q < 4; q += 2) { a[s * 4 + q] += dx; a[s * 4 + q + 1] += dz; } } for (const e of A.trips.values()) for (const p of e.legs) { p[0] += dx; p[1] += dz; } return true; },
    shut: (x, z) => shut(x, z), past(i, x, z) { inside(band[i], x - base.x, z - base.z); return on[i] ? band[i].last - px.s : px.s - band[i].first; },
    state: i => ({ line: L[i], idx: idx[i], dir: dir[i], band: band[i], on: on[i], seat: seat[i], loose: loose[i], pend: pend[i], stair: stair[i] }),
    ready: () => !owed && !coming && (nets.size > 0 || !(waiting.length + jobs.length + busy)), // the place round the camera has its people
    remove: key => { work(1e9); whole(remove(key)); },
    // One tile after the other, when what stands on its pavements is known
    pump(t) {
      now = t; work(2); if (jobs.length || busy || !ctx.graph || !waiting.length) return; const P = ctx.camera?.position; let k = -1, near = 1e9; waiting.forEach((w, q) => { const d = P ? Math.hypot((w.i + 0.5) * TILE - P.x, (w.j + 0.5) * TILE - P.z) : q; if (d < near && !(w.after > t) && !nets.has(w.i * 65536 + w.j) && (blocks.has(`things ${w.i} ${w.j}`) || t - w.since > 5)) { near = d; k = q; } }); if (k < 0) return; // the nearest first
      const w = waiting.splice(k, 1)[0], boxes = []; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const q = blocks.get(`things ${w.i + a} ${w.j + b}`); if (q) boxes.push(q); } const blocked = new Float64Array(boxes.reduce((s, b) => s + b.length, 0)); let o = 0; for (const b of boxes) { blocked.set(b, o); o += b.length; }
      busy = true; footways().then(ways => ctx.world.ask('walks', { i: w.i, j: w.j, blocked, ways })).then(d => { if (d && ctx.world.tiles.get(w.i * 65536 + w.j)?.near) jobs.push({ todo: add(d) }); })
        .catch(e => { if (!ctx.world.tiles.get(w.i * 65536 + w.j)?.near || nets.has(w.i * 65536 + w.j) || waiting.some(q => q.i === w.i && q.j === w.j)) return; w.tries = (w.tries ?? 0) + 1; if (w.tries < 6) { w.after = now + 2 ** w.tries; waiting.push(w); } else console.info('crowd.js: no people in tile', w.i, w.j, e?.message ?? e); }) // the file could not be read: again after 2, 4 .. 32 s
        .finally(() => { busy = false; });
    },
    stats: () => ({ tiles: nets.size, waiting: waiting.length + jobs.length + busy, lines: live.length, posts: posts.length, wanted: live.reduce((s, l) => s + l.want, 0), out: A ? A.rank.reduce((s, r) => s + (r < 0 ? 1 : 0), 0) : 0, near: A?.S?.n }),
  };
  ctx.world.on('solids', (key, b) => { if (!key.startsWith('things ')) return; if (b) { blocks.set(key, b); const [, i, j] = key.split(' '), T = nets.get(i * 65536 + +j); if (T) furnished(T); } else blocks.delete(key); dirty = true; });
  ctx.world.on('added', w => { const key = w.i * 65536 + w.j, k = jobs.findIndex(q => q.key === key); if (k > 0) jobs.splice(k, 1); if ((k === 0 || !nets.has(key)) && !waiting.some(q => q.i === w.i && q.j === w.j)) waiting.push({ i: w.i, j: w.j, since: now }); dirty = true; });
  ctx.world.on('dropped', w => { const k = waiting.findIndex(q => q.i === w.i && q.j === w.j); if (k >= 0) waiting.splice(k, 1); const key = w.i * 65536 + w.j; jobs.push({ key, todo: remove(key) }); });
  return crowd;
}

export function install(ctx) {
  ctx.crowdThings = THINGS;
  const crowd = ctx.crowd = makeCrowd(ctx), stats = ctx.streetlife = { walkers: null, ms: 0 };
  const show = (mesh, name, depth, reflected) => { mesh.name = name; mesh.frustumCulled = false; if (depth) { mesh.customDepthMaterial = depth; mesh.castShadow = mesh.receiveShadow = true; } if (!reflected) mesh.layers.set(1); ctx.scene.add(mesh); };
  const draw = people(ctx, stats, show); // now, with nobody in them: main.js compiles what is in the scene before the picture opens
  doings(ctx, crowd, () => stats.walkers);
  let late = false, any = false; ctx.onUpdate(() => { if (!late) { late = true; ctx.onUpdate(frame); } }); // at the end of the list: after whatever moves the camera
  function frame(dt, t) { crowd.pump(t); if (!(any ||= crowd.nets.size > 0)) return; const start = performance.now(); draw(dt, t); crowd.walkers = stats.walkers; stats.ms += (performance.now() - start - stats.ms) * 0.05; }
}

// What the hero can do on a pavement with `use`: sit on a free bench, a bite at a cart, open a hydrant in summer. Any prompt of the rides goes first
function doings(ctx, crowd, walkers) {
  const { THREE } = ctx, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), BEHIND = 50;
  let id = 0, asked = '', beat = 0, bench = null, sat = 0, low = 0, back = 0, bite = 0, tap = null, hooked = false, bones = null;
  const ask = (text, fn, far = 0) => { if (text === asked) return; ctx.prompt?.clear(id); asked = text; id = text ? ctx.prompt(text, 'use', fn, BEHIND + far) : 0; };
  function rise(b) { if (!bench) return; const p = bench; p.r = p.was; bench = null; if (b) { b.p.x += Math.sin(p.yaw) * 0.6; b.p.z += Math.cos(p.yaw) * 0.6; b.prev.x = b.p.x; b.prev.z = b.p.z; } }
  function sit(p) { if (p.who >= 0) return; bench = p; p.was = p.r; p.r = 2; /* nobody else comes */ sat = 0; ask(''); const w = ctx.player.world; for (back = 0; back < 1.2 && w.depth(p.x + Math.sin(p.yaw) * back, p.y, p.z + Math.cos(p.yaw) * back) > 0.1;) back += 0.05; } // the body stays in front of the bench, or js/ride.js would think it stuck; only the figure sits
  function look(p) { // the nearest thing within reach
    let best = 2, text = '', fn = null; const near = (x, y, z, reach, t, f) => { const d = Math.hypot(x - p.x, z - p.z); if (d < reach && d < best && Math.abs(y - p.y) < 1) { best = d; text = t; fn = f; } };
    for (const q of crowd.posts) if (q.type === 5 && q.who < 0) near(q.x, q.y, q.z, 1.3, 'Sit down', () => sit(q)); else if (q.type === 6 && q.who >= 0 && !bite) near(q.x, q.y, q.z, 2, 'A pretzel, on the house', () => { bite = 9; ask(''); });
    if (ctx.uniforms.uSeason.value.y > 0.5) { const i = Math.floor(p.x / TILE), j = Math.floor(p.z / TILE), T = ctx.props?.tiles?.get(`things ${i} ${j}`), D = T?.data; if (T?.n) for (let k = 0; k < T.n; k++) if (THINGS[T.kind[k]] === 'hydrant') { const o = k * 16, x = i * TILE + D[o], z = j * TILE + D[o + 2]; near(x, D[o + 1], z, 1.6, tap?.x === x ? 'Shut the hydrant' : 'Open the hydrant', () => { tap = tap?.x === x ? null : { x, y: D[o + 1] + 0.46, z, yaw: D[o + 3], left: 60, owed: 0, cheer: 0 }; ask(''); }); } }
    ask(text, fn, best);
  }
  function hook(player) { // over what js/ride.js does to both
    hooked = true; const { frame, pose } = player;
    player.frame = dt => { frame(dt); const b = player.body, q = player.input; if (!bench) return; sat += dt; if (!b || b.state !== 'ground' || ctx.ride?.frame || sat > 0.6 && (Math.hypot(q.x, q.z) > 0.3 || q.jump)) return rise(b); b.p.x = b.prev.x = bench.x + Math.sin(bench.yaw) * back; b.p.y = b.prev.y = bench.y; b.p.z = b.prev.z = bench.z + Math.cos(bench.yaw) * back; b.v.x = b.v.y = b.v.z = 0; };
    player.pose = dt => {
      if (bench && player.rig) player.rig.yaw = bench.yaw; pose(dt); low += ((bench ? 1 : 0) - low) * (1 - Math.exp(-dt * 6)); if (bite > 0) bite = Math.max(0, bite - dt); const o = ctx.avatar?.object3D; if (!o || low < 0.02 && !bite) return;
      if (bones?.root !== o) { bones = { root: o }; o.traverse(b => { if (b.isBone) bones[b.name.replace(/\./g, '')] = b; }); } if (!bones.hips || !bones.handR) return; const yaw = player.rig?.yaw ?? 0, fx = Math.sin(yaw), fz = Math.cos(yaw);
      o.updateWorldMatrix(true, true); if (low > 0.02) { bones.hips.getWorldPosition(A); if (bench) { o.position.x -= fx * back * low; o.position.z -= fz * back * low; o.position.y += (bench.y + 0.56 - A.y) * low; } o.updateWorldMatrix(true, true); for (const s of 'LR') { const side = (s === 'L' ? 1 : -1) * 0.12; turn(`thigh${s}`, `shin${s}`, fx + fz * side, -0.05, fz - fx * side, low); turn(`shin${s}`, `foot${s}`, fx * 0.12, -1, fz * 0.12, low); turn(`foot${s}`, `toe${s}`, fx, -0.25, fz, low); turn(`upperarm${s}`, `forearm${s}`, fx * 0.25 + fz * side, -1, fz * 0.25 - fx * side, low); turn(`forearm${s}`, `hand${s}`, fx - fz * side, -0.35, fz + fx * side, low); } }
      if (bite) { const k = Math.min(1, bite, 9 - bite) * (0.55 + 0.45 * Math.sin((9 - bite) * 2.1)); turn('upperarmR', 'forearmR', fx * 0.7 - fz * 0.25, -0.75, fz * 0.7 + fx * 0.25, k); bones.forearmR.getWorldPosition(A); bones.head.getWorldPosition(B); B.sub(A); turn('forearmR', 'handR', B.x + fx * 0.12, B.y + 0.04, B.z + fz * 0.12, k); }
    };
  }
  function turn(bone, next, x, y, z, k) { // points a bone at the next one along a direction in the world
    const b = bones[bone], n = bones[next]; if (!b || !n) return; b.getWorldPosition(A); n.getWorldPosition(C); qa.setFromUnitVectors(C.sub(A).normalize(), A.set(x, y, z).normalize()); b.parent.getWorldQuaternion(qb); const q = qb.clone().invert().multiply(qa).multiply(qb); b.quaternion.premultiply(qa.identity().slerp(q, k)); b.updateWorldMatrix(false, true);
  }
  ctx.onUpdate((dt, t) => {
    const player = ctx.player, b = player?.body; if (!b || !ctx.prompt || ctx.view?.mode !== 'play') return; if (!hooked) hook(player); const R = ctx.ride;
    if ((beat += dt) > 0.25) { beat = 0; const p = player.pos; if (bench) { if (sat > 0.6) ask('Stand up', () => rise(player.body)); } else if (b.state !== 'ground' || !R || R.frame || R.inside || R.station !== null || R.busy || Math.hypot(b.v.x, b.v.z) > 3.5) ask(''); else look(p); }
    if (!tap || !dt) return; if ((tap.left -= dt) < 0 || Math.hypot(tap.x - player.pos.x, tap.z - player.pos.z) > 150 || ctx.uniforms.uSeason.value.y < 0.5) { tap = null; return; } const c = Math.sin(tap.yaw), s = Math.cos(tap.yaw), r = Math.random;
    for (tap.owed += dt * 220; tap.owed > 1; tap.owed--) { const v = 5.5 + 1.5 * r(), w = (r() - 0.5) * (0.4 + 0.8 * r()); ctx.throwWater?.(tap.x + c * 0.16, tap.y, tap.z + s * 0.16, c * v + s * w, 0.9 + 0.6 * r(), s * v - c * w, r() < 0.25); }
    if (t > tap.cheer) { tap.cheer = t + 6; walkers()?.glad(tap.x - crowd.base.x, tap.z - crowd.base.z, t); }
  });
}
