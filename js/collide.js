// The world of the hero (makeWorld in physics.js), on the convex prisms of solids.js. Tiles come and go; an id is a place in one long list, so that
// B, hook, glass and soft read as they do there (B is the box round a prism). No three.js, no DOM. `turned` tells physics.js that walls stand at any angle.
import { CELL, SHORE, boxSolids } from './solids.js';
import { floorOf, heightAt, TILE } from './worldfile.js';

const { hypot, min, max, floor, abs } = Math, clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const CAP = 1 << 19 /* pages nobody writes to cost nothing */, SPARE = 24, PEG = 32, EMPTY = [];

// postBook(w, grid, posts) -> { rayPost, post }, shared with the old world
export function realWorld(ctx, T, postBook) {
  const B = new Float32Array((CAP + SPARE) * 6), hook = new Uint8Array(CAP + SPARE), glass = new Uint8Array(CAP + SPARE), soft = new Uint8Array(CAP + SPARE), stamp = new Uint32Array(CAP + SPARE), of = new Uint16Array(CAP + SPARE);
  const sets = [], tab = [], posts = [], free = [], grid = new Map(), pegs = new Map(), pk = (i, k) => i * 65536 + k; let mark = 0; // sets: in use; tab: by number, see `of`
  const cars = tab[0] = { base: CAP, e0: Uint32Array.from({ length: SPARE + 1 }, (_, i) => i * 4), E: new Float32Array(SPARE * 16), bit: new Uint8Array(SPARE * 4).fill(2), plane: new Float64Array(SPARE * 4).fill(NaN) };

  function add(key, s) {
    drop(key); if (!s?.n) return; let base = 0; for (const q of sets.slice().sort((a, b) => a.base - b.base)) { if (q.base - base >= s.n) break; base = q.base + q.n; }
    if (base + s.n > CAP) return console.warn('collide: too many solids,', key, 'left out');
    let no = 1; while (tab[no]) no++; tab[no] = s; s.key = key; s.house = !/^(station|ride|train|x:)/.test(key); s.base = base; s.no = no; sets.push(s); B.set(s.B, base * 6); s.B = B.subarray(base * 6, (base + s.n) * 6); /* one copy; drop() gives the set its own again */ hook.set(s.hook, base); glass.set(s.glass, base); soft.set(s.soft, base); of.fill(no, base, base + s.n);
  }
  function drop(key) { const i = sets.findIndex(s => s.key === key); if (i >= 0) { const s = sets[i]; s.B = s.B.slice(); tab[s.no] = null; sets.splice(i, 1); } }
  const cellsOf = (q, size, f) => { const e = size === PEG ? 0 : q[2] + 1; for (let a = floor((q[0] - e) / size); a <= floor((q[0] + e) / size); a++) for (let c = floor((q[1] - e) / size); c <= floor((q[1] + e) / size); c++) f(pk(a, c)); };
  const into = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }, outOf = (m, k, v) => { const l = m.get(k); l.splice(l.indexOf(v), 1); if (!l.length) m.delete(k); };
  const poles = new Map(); // key -> its places in `posts`
  function addPosts(key, a) { const l = []; for (let k = 0; k < a.length; k += 9) if (a[k + 8] & 64) { const i = free.pop() ?? posts.length, q = posts[i] = [a[k], a[k + 2], a[k + 3], a[k + 1] - a[k + 4], a[k + 1] + a[k + 4], a[k + 8] & 1]; l.push(i); cellsOf(q, 8, c => into(grid, c, i)); if (q[5]) cellsOf(q, PEG, c => into(pegs, c, i)); } if (l.length) poles.set(key, l); }
  function dropPosts(key) { for (const i of poles.get(key) ?? []) { const q = posts[i]; cellsOf(q, 8, c => outOf(grid, c, i)); if (q[5]) cellsOf(q, PEG, c => outOf(pegs, c, i)); free.push(i); } poles.delete(key); }

  // Trees and park things (ctx.green of park.js): trunks are posts, crowns brake (leaves), benches and stones are boxes.
  const crowns = new Map(), THINGS = { bench: [1.05, 0.46, 0.3, 4], bin: [0.3, 0.5, 0.3, 4], grave: [0.3, 0.45, 0.1, 4], wall: [1.25, 0.55, 0.3, 0] }; // half sizes, flags. ponytail: gravestones' true shapes are left out
  // Playgrounds and goals, from gear() in park.js: boxes [u, y, w, half u, half y, half w] about the middle; the net and the chute in steps, the dome as three round layers with a floor on each.
  const steps = (n, f) => Array.from({ length: n }, (_, i) => f((i + 0.5) / n)), PLAY = [
    [[0, 2.5, 0, 2.7, 0.05, 0.05], ...[-2.6, 0, 2.6].flatMap(u => [-1, 1].flatMap(e => steps(3, t => [u, 2.5 * t, e * 1.1 * (1 - t), 0.05, 0.42, 0.06])))],
    [...[-0.8, 0.8].flatMap(u => [[u, 1.55, -0.8, 0.06, 1.55, 0.06], [u, 1.55, 0.8, 0.06, 1.55, 0.06], [u, 1.95, 0, 0.03, 0.4, 0.8]]), [0, 1.5, 0, 0.85, 0.04, 0.85], ...steps(3, t => [0, 3 + 0.9 * t, 0, 1.1 * (1 - t), 0.15, 1.1 * (1 - t)]), ...steps(8, t => [0, 1.51 - 1.22 * t, 0.8 + 2.5 * t, 0.4, 0.08, 0.16]), ...steps(5, t => [0, 0.12 + 1.35 * t, -2.02 + 1.2 * t, 0.45, 0.03, 0.13])],
    [[0, 0.42, 0, 1.27, 0.42, 1.27], [0, 1.18, 0, 0.98, 0.33, 0.98], [0, 1.69, 0, 0.5, 0.18, 0.5]]], NET = [[0, 2.2, 0, 3.05, 0.055, 0.055], ...steps(6, t => [0, 2.2 * (1 - t), -1.6 * t, 3, 0.19, 0.14])];
  function green(g) {
    const key = `green ${g.i}_${g.j}`, { posts: P, crowns: C, items } = g.near, a = []; for (let k = 0; k < P.length; k += 5) a.push(P[k], (P[k + 3] + P[k + 4]) / 2, P[k + 1], P[k + 2], (P[k + 4] - P[k + 3]) / 2, P[k + 2], 1, 0, 64);
    const put = (n, f) => { const v = items[n]?.v ?? EMPTY; for (let k = 0; k < v.length; k += 7) f(g.x0 + v[k], v[k + 1], g.z0 + v[k + 2], v[k + 3], v[k + 6], Math.cos(v[k + 5]), -Math.sin(v[k + 5]), v[k + 4]); }, pole = (x, y, z, r, h) => a.push(x, y + h / 2, z, r, h / 2, r, 1, 0, 64);
    for (const n in THINGS) { const [hx, hy, hz, f] = THINGS[n]; put(n, (x, y, z, _, k, c, s) => a.push(x, y + hy * k, z, hx * k, hy * k, hz * k, c, s, f)); }
    put('rock', (x, y, z, seed, k, c, s) => a.push(x, y, z, k * 0.85, k * 0.55, k * (0.7 + 0.3 * seed) * 0.85, c, s, 0)); put('lamp', (x, y, z) => pole(x, y, z, 0.1, 3.8));
    const parts = (L, x, y, z, c, s) => { for (const [u, h, q, hx, hy, hz] of L) a.push(x + u * c - q * s, y + h, z + u * s + q * c, hx, hy, hz, c, s, 4); };
    put('play', (x, y, z, _, k, c, s, kind) => { parts(PLAY[kind], x, y, z, c, s); if (kind === 2) for (const [, h, , r, hy] of PLAY[2]) pole(x, y + h - hy, z, r * 1.38, hy * 2); });
    put('goal', (x, y, z, _, k, c, s) => { parts(NET, x, y, z, c, s); for (const u of [-3, 3]) pole(x + u * c, y, z + u * s, 0.06, 2.2); }); put('hoop', (x, y, z, _, k, c, s) => pole(x + 0.9 * s, y, z - 0.9 * c, 0.08, 3.05));
    const l = Float64Array.from(a); addPosts(key, l); const b = boxSolids(l); b.small = true; add(key, b); if (C?.length) crowns.set(pk(g.i, g.j), { C, g });
  }
  let grown = false; const plant = () => { if (grown || !ctx.green) return; grown = true; ctx.green.on('near', green); ctx.green.on('strip', g => { const k = `green ${g.i}_${g.j}`; dropPosts(k); drop(k); crowns.delete(pk(g.i, g.j)); }); }; // park.js is installed after the hero

  const ice = (x, z, y = ctx.waterY(x, z)) => y > 0.5 && !!ctx.park?.lake?.frozen?.(x, z); // lakes, never the rivers
  const pool = (x, z) => { const y = ctx.waterY(x, z); if (y) return ice(x, z, y) ? -Infinity : y; const t = ctx.world.at(x, z); return t && heightAt(t.bed ?? t.height, x - t.x0, z - t.z0) > 0.5 ? -Infinity : y; }; // the painted map of a lake is up to a metre wider than its outline: there it says sea level

  const w = {
    B, hook, glass, soft, lens: false, all: false, count: CAP, extra: 0, sets, posts, hitPost: -1,
    list: new Uint32Array(CAP), hit: -1, nx: 0, ny: 0, nz: 0, dx: 0, dz: 0, px: 0, py: 0, pz: 0, side: 0, // the last hit and its normal; the rest: see flat, spot, corner, brinkOf
    add, drop,
    near(x0, z0, x1, z1) {
      let n = 0; const m = ++mark, { list } = w, deep = ctx.below?.deep; // in a station: only its own walls, trains and bridges count, not the city's houses, roofs and yards
      for (let i = 0; i < sets.length; i++) { const s = sets[i]; if (s.house && deep || x1 < s.x0 || x0 > s.x1 || z1 < s.z0 || z0 > s.z1) continue;
        const a = max(0, floor(x0 / CELL) - s.cx), a1 = min(s.nx - 1, floor(x1 / CELL) - s.cx), c1 = min(s.nz - 1, floor(z1 / CELL) - s.cz), { start, items, base, nx } = s;
        for (let c = max(0, floor(z0 / CELL) - s.cz); c <= c1; c++) for (let q = start[c * nx + a], e = start[c * nx + a1 + 1]; q < e; q++) { const b = base + items[q]; if (stamp[b] !== m) { stamp[b] = m; list[n++] = b; } } }
      for (let i = 0; i < w.extra; i++) list[n++] = CAP + i;
      return n;
    },
    // Cars, buses, trains: a box turned by (c, s), its long side hw along that.
    moveBox(i, x, z, hw, hd, y1, y0 = 0, c = 1, s = 0) {
      const o = (CAP + i) * 6, X = abs(c) * hw + abs(s) * hd, Z = abs(s) * hw + abs(c) * hd, { E } = cars; B[o] = x - X; B[o + 1] = y0; B[o + 2] = z - Z; B[o + 3] = x + X; B[o + 4] = y1; B[o + 5] = z + Z;
      for (let k = 0; k < 4; k++) { const u = k === 1 || k === 2 ? hw : -hw, v = k > 1 ? hd : -hd, e = i * 16 + k * 4, nu = k === 1 ? 1 : k === 3 ? -1 : 0, nv = k === 0 ? -1 : k === 2 ? 1 : 0; E[e] = x + u * c - v * s; E[e + 1] = z + u * s + v * c; E[e + 2] = nu * c - nv * s; E[e + 3] = nu * s + nv * c; }
    },
    // First prism on the segment a-b as a share 0..1, or 2. Every real side is moved in by `slim`; seams between pieces of one house are not, so nothing slips through them.
    ray(ax, ay, az, bx, by, bz, slim = 0.01) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, m = ++mark, ix = 1 / (dx || 1e-12), iz = 1 / (dz || 1e-12), lx = min(ax, bx), hx = max(ax, bx), lz = min(az, bz), hz = max(az, bz), hy = max(ay, by); let best = 2, hs = null, he = 0; w.hit = -1; const deep = ctx.below?.deep;
      for (let i = 0; i < sets.length; i++) { const s = sets[i]; if (s.house && deep || hx < s.x0 || lx > s.x1 || hz < s.z0 || lz > s.z1) continue;
        const p = (s.x0 - ax) * ix, q = (s.x1 - ax) * ix, r = (s.z0 - az) * iz, u = (s.z1 - az) * iz, ta = max(0, min(p, q), min(r, u)), tb = min(1, max(p, q), max(r, u)); if (ta > tb || ta > best) continue;
        const { start, items, base, nx, nz, cx, cz, e0, E, bit, plane } = s, stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? nx : -nx, wideX = CELL * abs(ix), wideZ = CELL * abs(iz);
        const a = clamp(floor((ax + dx * ta) / CELL) - cx, 0, nx - 1), k = clamp(floor((az + dz * ta) / CELL) - cz, 0, nz - 1); let c = k * nx + a, tx = dx ? ((a + cx + (dx > 0 ? 1 : 0)) * CELL - ax) * ix : Infinity, tz = dz ? ((k + cz + (dz > 0 ? 1 : 0)) * CELL - az) * iz : Infinity;
        let leftX = dx > 0 ? nx - 1 - a : a, leftZ = dz > 0 ? nz - 1 - k : k;
        for (let from = ta;;) {
          const low = ay + dy * (dy < 0 ? min(tx, tz, tb) : from) - 1e-6; // the lowest point of the ray in this cell
          for (let q = start[c], qe = start[c + 1]; q < qe; q++) {
            const j = items[q], b = base + j, o = b * 6; if (B[o + 4] < low) break; if (B[o + 1] > hy || B[o] > hx || B[o + 3] < lx || B[o + 2] > hz || B[o + 5] < lz || stamp[b] === m) continue; stamp[b] = m;
            if (soft[b] && soft[b] !== SHORE && !w.all && !(w.lens && soft[b] > 1)) continue;
            let t0 = 0, t1 = min(1, best), face = -3, up, lo, v = dy; const g = j * 4, tilt = plane[g] === plane[g], thick = plane[g + 3];
            if (tilt) { up = ay - plane[g] * ax - plane[g + 1] * az - plane[g + 2]; v = dy - plane[g] * dx - plane[g + 1] * dz; } else up = ay - B[o + 4];
            if (v < 0) { const t = -(up + slim) / v; if (t > t0) { t0 = t; face = -1; } } else if (v > 0) { const t = -(up + slim) / v; if (t < t1) t1 = t; } else if (up + slim >= 0) continue;
            if (thick > 0) { lo = -up - thick + slim; v = -v; } else { lo = B[o + 1] - ay + slim; v = -dy; }
            if (v < 0) { const t = -lo / v; if (t > t0) { t0 = t; face = -2; } } else if (v > 0) { const t = -lo / v; if (t < t1) t1 = t; } else if (lo >= 0) continue;
            for (let e = e0[j], f = e0[j + 1]; e < f && t0 < t1; e++) { const p = e * 4, x = E[p + 2], z = E[p + 3], d = (ax - E[p]) * x + (az - E[p + 1]) * z + (bit[e] ? slim : 0), n = dx * x + dz * z; if (n < 0) { const t = -d / n; if (t > t0) { t0 = t; face = e; } } else if (n > 0) { const t = -d / n; if (t < t1) t1 = t; } else if (d >= 0) t1 = -1; }
            if (t0 < t1) { best = t0; w.hit = b; hs = s; he = face; }
          }
          const out = min(tx, tz); if (best <= out || out > tb) break; from = out; if (tx < tz) { if (!leftX--) break; c += stepX; tx += wideX; } else { if (!leftZ--) break; c += stepZ; tz += wideZ; }
        }
      }
      if (hs) { if (he >= 0) { w.nx = hs.E[he * 4 + 2]; w.ny = 0; w.nz = hs.E[he * 4 + 3]; } else { const g = (w.hit - hs.base) * 4, up = he === -1 ? 1 : -1, tilt = hs.plane[g] === hs.plane[g] && (up > 0 || hs.plane[g + 3] > 0), x = tilt ? -hs.plane[g] : 0, z = tilt ? -hs.plane[g + 1] : 0, l = up / hypot(x, 1, z); w.nx = x * l; w.ny = l; w.nz = z * l; } }
      return best;
    },
    // From the closest point of a prism's outline to (x, z): w.dx, w.dz; both 0 inside.
    flat(id, x, z) {
      const s = tab[of[id]], { E } = s, j = id - s.base, a = s.e0[j] * 4, f = s.e0[j + 1] * 4; let best = Infinity; w.dx = w.dz = 0;
      for (let e = a; e < f; e += 4) { const nx = E[e + 2], nz = E[e + 3], ex = x - E[e], ez = z - E[e + 1], d = ex * nx + ez * nz; if (d <= 0) continue;
        const q = e + 4 < f ? e + 4 : a, t = ez * nx - ex * nz, l = (E[q + 1] - E[e + 1]) * nx - (E[q] - E[e]) * nz; if (t >= 0 && t <= l) { w.dx = nx * d; w.dz = nz * d; return; }
        const c = t < 0 ? e : q, cx = x - E[c], cz = z - E[c + 1], r = cx * cx + cz * cz; if (r < best) { best = r; w.dx = cx; w.dz = cz; } }
    },
    // From inside: the nearest real side; w.nx, w.nz point out of it. Returns how far.
    leave(id, x, z) {
      const s = tab[of[id]], { E, bit } = s, j = id - s.base; let best = Infinity;
      for (let any = 0; any < 2 && best === Infinity; any++) for (let e = s.e0[j]; e < s.e0[j + 1]; e++) { if (!any && !bit[e]) continue; const p = e * 4, d = -((x - E[p]) * E[p + 2] + (z - E[p + 1]) * E[p + 3]); if (d < best) { best = d; w.nx = E[p + 2]; w.nz = E[p + 3]; } }
      return best;
    },
    topAt(id, x, z) { const s = tab[of[id]]; if (!s) return -Infinity; /* a wall somebody still holds, in a tile that has left */ const g = (id - s.base) * 4, p = s.plane; return p[g] === p[g] ? p[g] * x + p[g + 1] * z + p[g + 2] : B[id * 6 + 4]; },
    lowAt(id, x, z) { const s = tab[of[id]], g = (id - s.base) * 4; return s.plane[g + 3] > 0 ? w.topAt(id, x, z) - s.plane[g + 3] : B[id * 6 + 1]; },
    inside(id, x, z, e) { const s = tab[of[id]], { E } = s, j = id - s.base; for (let p = s.e0[j] * 4, f = s.e0[j + 1] * 4; p < f; p += 4) if ((x - E[p]) * E[p + 2] + (z - E[p + 1]) * E[p + 3] > e) return false; return true; },
    sides(id) { const s = tab[of[id]], j = id - s.base; return s.e0[j + 1] - s.e0[j]; },
    // The place on side k of a prism where a line would hold: nearest to (qx, qz), 6 cm outside. In w.px, py, pz; false if there is none or (x, z) is behind that side.
    spot(id, k, x, z, qx, qz) {
      const s = tab[of[id]], { E } = s, j = id - s.base, a = s.e0[j], e = a + k; if (!(s.bit[e] & 1)) return false; const p = e * 4, nx = E[p + 2], nz = E[p + 3]; if ((x - E[p]) * nx + (z - E[p + 1]) * nz <= 0.06) return false;
      const q = (e + 1 < s.e0[j + 1] ? e + 1 : a) * 4, l = (E[q + 1] - E[p + 1]) * nx - (E[q] - E[p]) * nz; if (l < 1.2 && !s.small) return false; const m = min(0.3, l / 2), t = clamp((qz - E[p + 1]) * nx - (qx - E[p]) * nz, m, l - m);
      w.px = E[p] - nz * t + nx * 0.06; w.pz = E[p + 1] + nx * t + nz * 0.06; w.py = w.topAt(id, w.px, w.pz) - 0.05; return true;
    },
    // Shortest way of a line from a to c round prism `id`: over one of its upright, upper or lower edges, 5 cm off it. In w.px, py, pz.
    corner(id, a, cx, cy, cz) {
      const s = tab[of[id]], { E } = s, j = id - s.base, f = s.e0[j], n = s.e0[j + 1] - f, o = 0.05; let best = Infinity, bx = 0, by = 0, bz = 0;
      const attempt = (x, y, z) => { const da = hypot(a.x - x, a.y - y, a.z - z), l = da + hypot(cx - x, cy - y, cz - z); if (l >= best || da < 0.02 || w.ray(a.x, a.y, a.z, x, y, z) <= 1) return; best = l; bx = x; by = y; bz = z; };
      for (let k = 0; k < n; k++) {
        const p = (f + k) * 4, q = (f + (k + 1) % n) * 4, r = (f + (k + n - 1) % n) * 4, nx = E[p + 2], nz = E[p + 3], x = E[p], z = E[p + 1], h = o / (1 + nx * E[r + 2] + nz * E[r + 3]);
        { const X = x + (nx + E[r + 2]) * h, Z = z + (nz + E[r + 3]) * h, da = hypot(a.x - X, a.z - Z), dc = hypot(cx - X, cz - Z), y = (a.y * dc + cy * da) / (da + dc || 1); if (y < w.topAt(id, x, z) + o && y > w.lowAt(id, x, z) - o) attempt(X, y, Z); }
        const tx = -nz, tz = nx, l = (E[q] - x) * tx + (E[q + 1] - z) * tz, X = x + nx * o, Z = z + nz * o, mx = x + tx * l / 2, mz = z + tz * l / 2, ia = (a.x - X) * tx + (a.z - Z) * tz, ic = (cx - X) * tx + (cz - Z) * tz, ha = (a.x - X) * nx + (a.z - Z) * nz, hc = (cx - X) * nx + (cz - Z) * nz;
        for (const over of [true, false]) { const H = over ? w.topAt(id, mx, mz) + o : w.lowAt(id, mx, mz) - o, da = hypot(ha, a.y - H), dc = hypot(hc, cy - H), t = clamp((ia * dc + ic * da) / (da + dc || 1), -o, l + o), ex = X + tx * t, ez = Z + tz * t; attempt(ex, over ? w.topAt(id, ex, ez) + o : w.lowAt(id, ex, ez) - o, ez); }
      }
      w.px = bx; w.py = by; w.pz = bz; return best < Infinity;
    },
    // The side of a prism that (x, z) stands before, not round a corner: its normal in w.nx, w.nz, its place along that in w.side.
    faceOf(id, x, z) {
      const s = tab[of[id]], { E } = s, j = id - s.base, a = s.e0[j] * 4, f = s.e0[j + 1] * 4;
      for (let e = a; e < f; e += 4) { const nx = E[e + 2], nz = E[e + 3], ex = x - E[e], ez = z - E[e + 1], t = ez * nx - ex * nz; if (ex * nx + ez * nz <= 0 || t < 0) continue; const q = e + 4 < f ? e + 4 : a; if (t > (E[q + 1] - E[e + 1]) * nx - (E[q] - E[e]) * nz) continue; w.nx = nx; w.nz = nz; w.side = E[e] * nx + E[e + 1] * nz; return true; }
      return false;
    },
    // Real sides with one end at (x, z) that a body at height y could hold on to, turning away from normal (nx, nz) towards (dx, dz): the smallest turn, in rad. In w.nx, w.nz.
    turnAt(x, z, y, nx, nz, dx, dz) {
      let best = Infinity, bx = 0, bz = 0;
      for (let n = w.near(x - 0.3, z - 0.3, x + 0.3, z + 0.3), i = 0; i < n; i++) { const id = w.list[i], s = tab[of[id]], { E } = s, j = id - s.base; if (B[id * 6 + 1] > y || B[id * 6 + 4] < y || soft[id] === 1) continue;
        for (let a = s.e0[j], f = s.e0[j + 1], e = a; e < f; e++) { if (!s.bit[e]) continue; const p = e * 4, q = (e + 1 < f ? e + 1 : a) * 4, mx = E[p + 2], mz = E[p + 3]; if (mx * dx + mz * dz < 0.05 || min(hypot(E[p] - x, E[p + 1] - z), hypot(E[q] - x, E[q + 1] - z)) > 0.15) continue; const t = Math.acos(clamp(mx * nx + mz * nz, -1, 1)); if (t > 0.05 && t < best) { best = t; bx = mx; bz = mz; } } }
      w.nx = bx; w.nz = bz; return best;
    },
    // The end, going (dx, dz), of the wall with normal (nx, nz) on prism `id` that is nearest to (x, z). In w.px, w.pz.
    wallEnd(id, x, z, nx, nz, dx, dz) {
      const s = tab[of[id]]; if (!s) return false; const { E } = s, j = id - s.base, a = s.e0[j], f = s.e0[j + 1]; let best = -Infinity;
      for (let e = a; e < f; e++) { const p = e * 4, q = (e + 1 < f ? e + 1 : a) * 4, m = E[p + 2] * nx + E[p + 3] * nz, k = m - abs((x - E[p]) * nx + (z - E[p + 1]) * nz); if (m < 0.95 || k < best) continue; best = k; const c = E[p] * dx + E[p + 1] * dz > E[q] * dx + E[q + 1] * dz ? p : q; w.px = E[c]; w.pz = E[c + 1]; }
      return best > -Infinity;
    },
    // The roof edge nearest to somebody just past it: its normal in w.nx, w.nz, how far out they are in w.side. Returns the prism or -1.
    brinkOf(x, y, z) {
      let best = 1.2, id = -1, nx = 0, nz = 0; const n = w.near(x - 1.2, z - 1.2, x + 1.2, z + 1.2);
      for (let i = 0; i < n; i++) { const b = w.list[i], o = b * 6; if (b >= CAP || soft[b] || B[o + 4] < y - 1.6 || B[o + 1] > y - 0.3) continue; const s = tab[of[b]], { E } = s, j = b - s.base;
        for (let a = s.e0[j], f = s.e0[j + 1], e = a; e < f; e++) { if (!s.bit[e]) continue; const p = e * 4, q = (e + 1 < f ? e + 1 : a) * 4, d = (x - E[p]) * E[p + 2] + (z - E[p + 1]) * E[p + 3], t = (z - E[p + 1]) * E[p + 2] - (x - E[p]) * E[p + 3], l = (E[q + 1] - E[p + 1]) * E[p + 2] - (E[q] - E[p]) * E[p + 3], h = w.topAt(b, x - E[p + 2] * d, z - E[p + 3] * d); if (d < -0.4 || d >= best || t < -0.2 || t > l + 0.2 || h < y - 1.6 || h > y + 0.6) continue; best = d; id = b; nx = E[p + 2]; nz = E[p + 3]; } }
      if (id < 0) return -1; let out = best; // a cornice may stick out further than the parapet above it
      for (let i = 0; i < n; i++) { const b = w.list[i], o = b * 6; if (b >= CAP || soft[b] || B[o + 4] < y - 1.6 || B[o + 4] > y + 0.6 || !w.inside(b, x - nx * (best + 0.3), z - nz * (best + 0.3), 0.3)) continue; const s = tab[of[b]], { E } = s, j = b - s.base; for (let p = s.e0[j] * 4, f = s.e0[j + 1] * 4; p < f; p += 4) { const d = (x - E[p]) * nx + (z - E[p + 1]) * nz; if (E[p + 2] * nx + E[p + 3] * nz > 0.97 && d < out && d > -1) { out = d; id = b; } } }
      w.nx = nx; w.nz = nz; w.side = out; return id;
    },

    // ---- Ground and water. Decks are solids; this is the land, the bed under water, and what the coarse data say where a tile is missing.
    // On which side of the water's edge: 1 water, -1 land, 0 not near one. The class map of a tile is only true to a metre.
    coast(x, z) {
      let far = 1.6, wet = 0; for (let i = 0; i < sets.length; i++) { const s = sets[i]; if (x < s.x0 - 1.6 || x > s.x1 + 1.6 || z < s.z0 - 1.6 || z > s.z1 + 1.6) continue; const a = clamp(floor(x / CELL) - s.cx, 0, s.nx - 1), k = clamp(floor(z / CELL) - s.cz, 0, s.nz - 1), c = k * s.nx + a; if (!s.coast[c]) continue; const { E } = s;
        for (let q = s.start[c]; q < s.start[c + 1]; q++) { const j = s.items[q]; if (s.soft[j] !== SHORE) continue; const p = s.e0[j] * 4, nx = E[p + 2], nz = E[p + 3], ex = x - E[p], ez = z - E[p + 1], d = ex * nx + ez * nz; if (abs(d) > 1.6) continue; const t = ez * nx - ex * nz, l = (E[p + 5] - E[p + 1]) * nx - (E[p + 4] - E[p]) * nz, over = t < 0 ? -t : t > l ? t - l : 0, r = hypot(d, over); if (r < far - 1e-4 || r < far + 1e-4 && abs(d) > abs(wet)) { far = min(far, r); wet = d || -1e-9; } } }
      return wet > 0 ? 1 : wet < 0 ? -1 : 0;
    },
    // ctx.below (underground.js): height of a ramp, or -200 where only solids carry, for feet at height y in a hole or under the land; undefined: not its business.
    water(x, z, y = Infinity) { if (ctx.below?.(x, z, y) !== undefined) return -Infinity; const c = w.coast(x, z); return c ? c > 0 ? 0 : -Infinity : pool(x, z); },
    ground(x, z, y = Infinity) { const g = w.land(x, z, y), t = ctx.world.at(x, z), f = t?.pit ? floorOf(t.pit, x - t.x0, z - t.z0) : g; return f < g && g - f < 40 ? f - 0.02 : g; }, // in a cutting its road; what crosses it is solid
    land(x, z, y) {
      const u = ctx.below?.(x, z, y); if (u !== undefined) return u; const c = w.coast(x, z); if (!c) { const y = pool(x, z); const b = ctx.bedY(x, z); return y === -Infinity ? ice(x, z) ? ctx.waterY(x, z) : ctx.groundY(x, z) : !y && b > -0.5 ? -8 : b; } // tiles that are all river say 0
      const t = ctx.world.at(x, z); if (!t) return ctx.groundY(x, z); const X = x - t.x0, Z = z - t.z0; return c < 0 ? heightAt(t.height, X, Z) : max(-8, min(heightAt(t.bed ?? t.height, X, Z), 0) * 8 / 3);
    },
    onLand: (x, z) => w.water(x, z) === -Infinity, frozen: (x, z) => ice(x, z),
    cloth: (x, z, y0, y1) => ctx.props?.cloth?.(x, z, y0, y1) ?? -Infinity, // height of an awning crossed on the way down from y0 to y1 (things.js). It stops nothing else
    leaves(x, y, z) { const i = floor(x / TILE), j = floor(z / TILE), t = crowns.get(pk(i, j)); if (!t) return 0; const { C, g } = t, c = floor((z - g.z0) / 128) * 4 + floor((x - g.x0) / 128); let k = 0; for (let q = g.d.cell0[c] * 5, e = g.d.cell0[c + 1] * 5; q < e; q += 5) { const d = abs(C[q] - x); if (d < C[q + 3]) k = max(k, 1 - hypot(d, C[q + 1] - y, C[q + 2] - z) / C[q + 3]); } return k; }, // ponytail: a crown ends at its square of 128 m
    open: (x, z) => ctx.kindAt(x, z) > 2, bounds: { x0: -8900, x1: 26800, z0: -20100, z1: 35900 },
    floor(x, z, y, r = T.radius - 0.001) { // nearly the whole radius: what the body does not fall into carries it
      let top = w.ground(x, z, y);
      for (let n = w.near(x - r, z - r, x + r, z + r), i = 0; i < n; i++) { const id = w.list[i], o = id * 6; if (B[o + 4] <= top || B[o] > x + r || B[o + 3] < x - r || B[o + 2] > z + r || B[o + 5] < z - r) continue; w.flat(id, x, z); if (hypot(w.dx, w.dz) >= r) continue; const ty = w.topAt(id, x - w.dx, z - w.dz); if (ty <= y && ty > top) top = ty; }
      return top;
    },
    depth(x, y, z) {
      let worst = 0; const R = T.radius, lo = y + R, hi = y + T.height - R;
      for (let n = w.near(x - 0.4, z - 0.4, x + 0.4, z + 0.4), i = 0; i < n; i++) { const id = w.list[i], o = id * 6; if (B[o + 4] <= y || B[o + 1] >= y + T.height) continue; w.flat(id, x, z); const qx = x - w.dx, qz = z - w.dz, ty = w.topAt(id, qx, qz), by = w.lowAt(id, qx, qz); worst = max(worst, R - hypot(w.dx, w.dz, lo > ty ? lo - ty : hi < by ? by - hi : 0)); }
      return max(worst, w.post(x, y, z));
    },
    gap(x, y, z, far) {
      for (let n = w.near(x - far, z - far, x + far, z + far), i = 0; i < n; i++) { const id = w.list[i], f = soft[id]; if (f && !(w.lens && f > 1)) continue; w.flat(id, x, z); const qx = x - w.dx, qz = z - w.dz; far = min(far, hypot(w.dx, w.dz, y - clamp(y, w.lowAt(id, qx, qz), w.topAt(id, qx, qz)))); }
      return far;
    },
    postsAt: (x, z) => grid.get(pk(floor(x / 8), floor(z / 8))),
    // Tops of thin posts that lines may hold on to, as x, y, z in w.tips. Returns how many.
    tips: new Float64Array(3 * 4096),
    pegs(x, z, R) { let n = 0; if (pegs.size) for (let a = floor((x - R) / PEG); a <= floor((x + R) / PEG); a++) for (let c = floor((z - R) / PEG); c <= floor((z + R) / PEG); c++) for (const i of pegs.get(pk(a, c)) ?? EMPTY) if (n < 4096) { const q = posts[i], o = n++ * 3; w.tips[o] = q[0]; w.tips[o + 1] = q[4] - 0.05; w.tips[o + 2] = q[1]; } return n; },

    // The street a held ride follows: the one near (x, z) that runs most like (dx, dz). In w.way: its direction, and how far off its middle is along (-z, x). Looked up 15 times a second.
    way: { on: false, x: 0, z: 0, px: 0, pz: 0, off: 0, deck: false }, streets: [], asked: 0,
    street(x, z, dx, dz) {
      const g = ctx.graph, q = w.way;
      if (w.asked++ % 8 === 0 || !q.on) { q.on = false; if (!g) return q; let best = 0.2;
        for (let k = g.near(x, z, 60, w.streets); k--;) { const e = w.streets[k]; if (!g.dir[e]) continue; for (let p = g.p0[e] + 1; p < g.p0[e + 1]; p++) { const ax = g.px[p - 1], az = g.pz[p - 1]; let ex = g.px[p] - ax, ez = g.pz[p] - az; const l = hypot(ex, ez) || 1; ex /= l; ez /= l; const t = clamp((x - ax) * ex + (z - az) * ez, 0, l), px = ax + ex * t, pz = az + ez * t, d = hypot(x - px, z - pz); if (d > 60) continue; const c = ex * dx + ez * dz, s = abs(c) - d / 120; if (s <= best) continue; best = s; const u = c < 0 ? -1 : 1; q.on = true; q.x = ex * u; q.z = ez * u; q.px = px; q.pz = pz; q.deck = g.level[e] !== 13; } } }
      q.off = (q.px - x) * -q.z + (q.pz - z) * q.x; return q;
    },
    // Is there something to stand on at (x, z): the tile, or its stand-in?
    here(x, z) { const ready = ctx.world.ready(x, z); if (abs(x - wasX) + abs(z - wasZ) > 40) since = performance.now(); wasX = x; wasZ = z; if (since && (ready && !ctx.props?.late(x, z) && !ctx.green?.late?.(x, z) || performance.now() - since > 1500)) since = 0; if (ready) return !since; /* lamps and benches turn solid with the houses: after a jump, and only then, the hero waits for them, but not for ever */ const i = floor(x / TILE), j = floor(z / TILE); rough(i, j); return !since && asked.get(name(i, j)) === 1; },
    // How fast the hero may go: a tile that is not there yet slows them down 300 m before it, and its big houses are taken from the coarse city meanwhile.
    looked: 0, cap: Infinity,
    pace(p, v) {
      if (w.looked++ % 16) return w.cap; plant(); w.cap = Infinity; const s = hypot(v.x, v.z) || 1;
      for (let d = 0; d <= 300; d += 100) { const x = p.x + v.x / s * d, z = p.z + v.z / s * d; if (ctx.world.ready(x, z)) continue; w.cap = 25; rough(floor(x / TILE), floor(z / TILE)); } return w.cap;
    },
  };
  Object.assign(w, postBook(w, grid, posts));
  let since = 0, wasX = 1e9, wasZ = 0; const asked = new Map(), name = (i, j) => `sky ${i}_${j}`, rough = (i, j) => { const k = name(i, j); if (asked.has(k)) return; asked.set(k, 0); ctx.world.ask('solids', { i, j }).then(s => { if (asked.has(k)) { asked.set(k, 1); add(k, s); } }, () => { if (asked.has(k)) { asked.set(k, 1); setTimeout(() => asked.delete(k), 8000); } }); }; // 1: answered, or given up for a while
  ctx.world.on('added', t => { const k = name(t.i, t.j); asked.delete(k); drop(k); if (t.solids) add(`${t.i}_${t.j}`, t.solids); });
  ctx.world.on('dropped', t => drop(`${t.i}_${t.j}`));
  // Boxes of others. A long list waits for its turn, the nearest first, about 2 ms a frame: they come from 500 m away and the old one stays until then. What is within 50 m goes in at once: the hero may have come by train.
  const later = new Map(), put = (key, a) => { later.delete(key); dropPosts(key); addPosts(key, a); const s = boxSolids(a); s.small = true; add(key, s); }, off = (key, a) => { const p = ctx.camera.position; let d = Infinity; for (let k = 0; k < a.length; k += 9) d = min(d, hypot(a[k] - p.x, a[k + 2] - p.z)); return d; };
  ctx.world.on('solids', (key, a) => { if (!a) { later.delete(key); dropPosts(key); drop(key); } else if (a.e0) add(key, a); /* a finished set, from Pile.done() in the worker */ else if (ctx.onUpdate && a.length > 900 && off(key, a) > 50) later.set(key, a); else put(key, a); });
  ctx.onUpdate?.(() => { for (const end = performance.now() + 2; later.size && performance.now() < end;) put(...[...later].reduce((m, e) => off(...e) < off(...m) ? e : m)); });
  return w;
}
