// The solids of the city (plan/world.md 6): convex prisms with a 16 m grid, one set for each tile. Pure functions, no three.js: runs in the worker, on the page and in node.
//   tileSolids(tile, i, j, height, rails) from decodeTile, height = the drawn ground, rails = the parapets of tilemesh.js; skySolids(sky, i, j) the coarse buildings of one 512 m tile, from decodeSky; boxSolids(records) for ctx.addSolids
// A set: { n, B: box round each prism (x0 y0 z0 x1 y1 z1), e0, E: edges (x, z, outward normal x, z; the next edge starts where one ends), bit: for each edge 1 lines may hold on its top, 2 a real side
// (0: a seam between two pieces), B and E in 32 bits: right to 1 mm at 30 km; hook, glass, soft: as in physics.js, plane (gx, gz, c, thick): the top is gx x + gz z + c; thick > 0: the underside runs that far below it. NaN: flat. In 64 bits, since a slope is multiplied by 30 km. grid }. Metres, absolute.
import earcut from './earcut.js';
import { TILE, PER, SKY_PER, deckMesh, floorOf, heightAt } from './worldfile.js';
import { pitch } from './tilemesh.js';

export const CELL = 16, SHORE = 8; // SHORE: soft value of the slabs along the water's edge
const MOST = 12, DEEP = -8, { hypot, min, max, floor, ceil, abs } = Math;

// Convex pieces of a polygon with holes: earcut, then Hertel-Mehlhorn. rings: lists of [x, z, bit of the edge to the next]; gives lists of the same, seams with bit 0.
function convex(rings) {
  const p = [], next = [], holes = []; for (const r of rings) { const q = r.filter((a, i) => { const b = r[(i + 1) % r.length]; return a[0] !== b[0] || a[1] !== b[1]; }); if (q.length < 3) continue; if (p.length) holes.push(p.length); const o = p.length; q.forEach((a, i) => { p.push(a); next.push(o + (i + 1) % q.length); }); }
  if (!p.length) return [];
  const cr = (a, b, c) => (p[b][0] - p[a][0]) * (p[c][1] - p[b][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[b][0]), out = l => l.map((a, i) => [p[a][0], p[a][1], next[a] === l[(i + 1) % l.length] ? p[a][2] : 0]);
  if (!holes.length && p.length <= MOST) { let ok = true, turn = 0; for (let i = 0; i < p.length && ok; i++) { const e = cr(i, next[i], next[next[i]]); ok = e >= 0; const a = p[i], b = p[next[i]], c = p[next[next[i]]]; turn += Math.atan2(e, (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])); } if (ok && turn < 7) return [out(p.map((_, i) => i))]; }
  const t = earcut(p.flatMap(a => [a[0], a[1]]), holes.length ? holes : null), L = []; for (let i = 0; i < t.length; i += 3) { const c = cr(t[i], t[i + 1], t[i + 2]); if (c) L.push(c > 0 ? [t[i], t[i + 1], t[i + 2]] : [t[i], t[i + 2], t[i + 1]]); }
  const by = new Map(), key = (a, b) => a * 65536 + b, note = (l, q) => l.forEach((a, i) => by.set(key(a, l[(i + 1) % l.length]), q)); L.forEach(note);
  for (let q = 0; q < L.length; q++) for (let i = 0; L[q] && i < L[q].length; i++) { // merge over every seam that leaves a convex piece
    const P = L[q], u = P[i], v = P[(i + 1) % P.length], w = by.get(key(v, u)); if (next[u] === v || next[v] === u || w === undefined || w === q || !L[w]) continue; const R = L[w], j = R.indexOf(v); if (P.length + R.length - 2 > MOST) continue;
    const M = []; for (let k = 1; k <= P.length; k++) M.push(P[(i + k) % P.length]); for (let k = 2; k < R.length; k++) M.push(R[(j + k) % R.length]);
    if (M.every((a, k) => cr(a, M[(k + 1) % M.length], M[(k + 2) % M.length]) >= 0)) { L[q] = M; L[w] = null; note(M, q); i = -1; }
  }
  return L.filter(Boolean).map(out);
}
// The part of a convex piece where a x + b z <= c; the cut gets bit 0.
function cut(P, a, b, c) { const o = [], n = P.length; for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n], d = a * p[0] + b * p[1] - c, e = a * q[0] + b * q[1] - c, t = d / (d - e); if (d <= 0) o.push(e > 0 && d === 0 ? [p[0], p[1], 0] : p); if (d < 0 && e > 0) o.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 0]); else if (d > 0 && e < 0) o.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2]]); } return o; }

export class Pile {
  B = []; E = []; e0 = [0]; bit = []; hook = []; glass = []; soft = []; plane = [];
  // P: [x, z, bit] in metres; plane: [gx, gz, c, thick]
  add(P, y0, y1, { glass = 0, soft = 0, plane = null } = {}) {
    const n = P.length; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, any = 0, k = 0; const at = this.E.length;
    for (let i = 0; i < n; i++) { const [x, z, b] = P[i], q = P[(i + 1) % n], dx = q[0] - x, dz = q[1] - z, l = hypot(dx, dz); if (l < 1e-6) continue; this.E.push(x, z, dz / l, -dx / l); this.bit.push(b); any |= b & 1; k++; x0 = min(x0, x); x1 = max(x1, x); z0 = min(z0, z); z1 = max(z1, z); }
    if (k < 3) { this.E.length = at; this.bit.length = at / 4; return; }
    if (plane) { const h = P.map(p => plane[0] * p[0] + plane[1] * p[1] + plane[2]); y1 = max(...h); if (plane[3]) y0 = min(...h) - plane[3]; }
    this.B.push(x0, y0, z0, x1, y1, z1); this.e0.push(this.bit.length); this.hook.push(any); this.glass.push(glass); this.soft.push(soft); this.plane.push(...plane ?? [NaN, 0, 0, 0]);
  }
  done() {
    const { B } = this, n = B.length / 6; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < B.length; i += 6) { x0 = min(x0, B[i]); z0 = min(z0, B[i + 2]); x1 = max(x1, B[i + 3]); z1 = max(z1, B[i + 5]); }
    if (!n) x0 = x1 = z0 = z1 = 0; const cx = floor(x0 / CELL), cz = floor(z0 / CELL), nx = floor(x1 / CELL) - cx + 1, nz = floor(z1 / CELL) - cz + 1, start = new Uint32Array(nx * nz + 1), coast = new Uint8Array(nx * nz);
    const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => B[q * 6 + 4] - B[p * 6 + 4]); // the tallest first in every cell: a ray above the rest stops looking
    const each = f => { for (const i of order) { const o = i * 6, m = this.soft[i] === SHORE ? 1.6 : 0; for (let k = max(0, floor((B[o + 2] - m) / CELL) - cz), k1 = min(nz - 1, floor((B[o + 5] + m) / CELL) - cz); k <= k1; k++) for (let j = max(0, floor((B[o] - m) / CELL) - cx), j1 = min(nx - 1, floor((B[o + 3] + m) / CELL) - cx); j <= j1; j++) f(k * nx + j, i); } }; // the water's edge also counts in the cells next to it
    each((c, i) => { start[c + 1]++; if (this.soft[i] === SHORE) coast[c] = 1; }); for (let c = 0; c < nx * nz; c++) start[c + 1] += start[c]; const items = new Uint32Array(start[nx * nz]), fill = start.slice(); each((c, i) => { items[fill[c]++] = i; });
    return { n, x0, x1, z0, z1, cx, cz, nx, nz, start, items, coast, B: new Float32Array(B), E: new Float32Array(this.E), e0: new Uint32Array(this.e0), bit: new Uint8Array(this.bit), hook: new Uint8Array(this.hook), glass: new Uint8Array(this.glass), soft: new Uint8Array(this.soft), plane: new Float64Array(this.plane) };
  }
}

function houses(S, b, from, to, per, X, Z, rails, height) {
  for (let i = from; i < to; i++) {
    const rings = [], sty = b.kind[i], g = b.ground[i], y1 = g + b.top[i], glass = +(sty === 9 || sty === 10); let raw = null;
    for (let r = b.ring0[i]; r < b.ring0[i + 1]; r++) { const l = []; for (let k = b.pt0[r]; k < b.pt0[r + 1]; k++) l.push([b.xz[k * 2], b.xz[k * 2 + 1], b.wall[k] ? 3 : 2]); rings.push(l); raw ??= b.xz.subarray(b.pt0[r] * 2, b.pt0[r + 1] * 2); }
    const gable = per === PER && sty === 1 && b.flags[i] & 16 && !(b.flags[i] & 2) && !(i + 1 < to && b.flags[i + 1] & 2) ? pitch({ rings: [{ xy: raw }], h: b.top[i] }) : null;
    for (const P of convex(rings)) {
      let y0 = g - 3; if (b.flags[i] & 512) y0 = g + max(...b.from.subarray(b.pt0[b.ring0[i]], b.pt0[b.ring0[i + 1]])); /* it hangs over a room of a station */ else if (height) for (const p of P) y0 = min(y0, heightAt(height, p[0] / per, p[1] / per) - 1); // no gap below a house on a slope
      if (gable) { // two roofs that meet at the ridge: v is the way from it in units of the file, y(v) the height in the same
        const v0 = gable.v(0, 0), a = gable.v(1, 0) - v0, c = gable.v(0, 1) - v0, fall = (gable.y(0) - gable.y(per * 100)) / (per * 100), high = g + gable.y(0) / per;
        for (const s of [1, -1]) { const Q = cut(P, -a * s, -c * s, v0 * s); if (Q.length > 2) { const gx = -s * a * fall, gz = -s * c * fall; S.add(Q.map(p => [p[0] / per + X, p[1] / per + Z, p[2] & 2]), y0, y1, { plane: [gx, gz, high - s * v0 * fall / per - gx * X - gz * Z, 0] }); } }
      } else S.add(P.map(p => [p[0] / per + X, p[1] / per + Z, p[2]]), y0, y1, { glass });
    }
    if (gable) for (const s of [1, -1]) { const { P, gx, gz, c } = gable.half(s); S.add(P.map((p, k) => [p[0] + X, p[1] + Z, k === 1 - s ? 0 : 3]), 0, 0, { plane: [gx, gz, g + c - gx * X - gz * Z, 0.1] }); } // the roof itself: lines hold at its eaves, not at the wall below them
    if (rails?.[i] > 0.45) for (const l of rings) for (let k = 0; k < l.length; k++) { // parapets too high to step on: 0.32 m thick, inside the wall line
      const [ax, az, b] = l[k], [bx, bz] = l[(k + 1) % l.length], m = hypot(bx - ax, bz - az), ux = (bx - ax) / m * 0.32, uz = (bz - az) / m * 0.32, x = ax / per + X, z = az / per + Z, x1 = bx / per + X, z1 = bz / per + Z; if (b & 1 && m > per) S.add([[x, z, 3], [x1, z1, 2], [x1 - uz, z1 + ux, 2], [x - uz, z + ux, 2]], y1 - 0.2, y1 + rails[i], { glass });
    }
  }
}

export function tileSolids(t, i, j, height, rails, pit, beside) { // pit: the cuttings (worldfile.js); beside: as in streetmesh.js
  const S = new Pile(), X = i * TILE, Z = j * TILE, rim = v => v < 0.1 || v > TILE - 0.1;
  houses(S, t.buildings, 0, t.buildings.n, PER, X, Z, rails, height);
  // Decks: every triangle is a slab with the true slope. kind & 15: 4 is the outline of a tunnel.
  const deck = (D, k, thick, ok) => { // the same triangles as worker.js draws
    const m = deckMesh(D, k, (x, z) => heightAt(height, x / PER, z / PER)), T = m.tri; for (let c = 0; c < T.length; c += 3) { if (ok && !ok((m.v[T[c]][0] + m.v[T[c + 1]][0] + m.v[T[c + 2]][0]) / 48, (m.v[T[c]][1] + m.v[T[c + 1]][1] + m.v[T[c + 2]][1]) / 48)) continue;
      const P = [0, 1, 2].map(q => { const v = m.v[T[c + q]]; return [v[0] / PER + X, v[1] / PER + Z, m.rim[c + q] ? 3 : 0, v[2]]; }), [a, b, d] = P, e = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]); if (abs(e) < 0.02) continue;
      const gx = ((b[3] - a[3]) * (d[1] - a[1]) - (d[3] - a[3]) * (b[1] - a[1])) / e, gz = ((d[3] - a[3]) * (b[0] - a[0]) - (b[3] - a[3]) * (d[0] - a[0])) / e; if (hypot(gx, gz) > 1) continue;
      S.add(e < 0 ? [[a[0], a[1], d[2]], [d[0], d[1], b[2]], [b[0], b[1], a[2]]] : P, 0, 0, { plane: [gx, gz, a[3] - gx * a[0] - gz * a[1], thick] });
    }
  };
  for (let k = 0; k < t.roads.n; k++) if (t.roads.kind[k] & 16) deck(t.roads, k, 1.2);
  for (let k = 0; k < t.walks.n; k++) if (t.walks.kind[k] & 16) deck(t.walks, k, 0.4); // footpaths of the great bridges, often beside or above the roadway
  for (let k = 0; k < t.decks.n; k++) if ((t.decks.kind[k] & 15) !== 4) deck(t.decks, k, 1.2);
  if (pit) { const over = (x, z) => { const c = min(floor(z / CELL), 31) * 32 + min(floor(x / CELL), 31); return pit.first[c + 1] > pit.first[c]; }; for (const S of [t.roads, t.walks]) for (let k = 0; k < S.n; k++) if (!(S.kind[k] & 16)) deck(S, k, 1, over); } // streets and pavements that cross a cutting carry
  // Where a cutting ends at the border of the tile, a wall stands just behind it.
  if (pit && beside) for (let s = 0; s < 4; s++) { const at = (m, d) => s === 0 ? [m, d] : s === 1 ? [TILE - d, m] : s === 2 ? [m, TILE - d] : [d, m], end = m => { const y = floorOf(pit, ...at(m + 0.5, 0.03)); return y === y && !beside(s, m + 0.5); };
    for (let m = 0; m < TILE; m++) if (end(m)) { const a = m; while (m + 1 < TILE && m + 1 - a < 8 && end(m + 1)) m++; const [x0, z0] = at(a, 0), [x1, z1] = at(m + 1, -0.3), x = [min(x0, x1) + X, max(x0, x1) + X], z = [min(z0, z1) + Z, max(z0, z1) + Z], top = [a, m + 1].map(q => heightAt(height, ...at(q, 0))); S.add([[x[0], z[0], 2], [x[1], z[0], 2], [x[1], z[1], 2], [x[0], z[1], 2]], min(...top) - 14, min(...top) - 0.02); } }
  // The water's edge, as worker.js draws it: slabs of 1 m, their top just under the land. Something to hold on to and to climb out by, and the exact line between land and water.
  if (t.cover === 1) for (let k = 0; k < t.areas.n; k++) if (t.areas.kind[k] === 8) for (let r = t.areas.ring0[k]; r < t.areas.ring0[k + 1]; r++) for (let a = t.areas.pt0[r], n = t.areas.pt0[r + 1] - a, m = 0; m < n; m++) {
    const A = t.areas.xz, p = (a + m) * 2, q = (a + (m + 1) % n) * 2, ax = A[p] / PER, az = A[p + 1] / PER, bx = A[q] / PER, bz = A[q + 1] / PER, l = hypot(bx - ax, bz - az); if (l < 0.05 || ax === bx && rim(ax) || az === bz && rim(az)) continue;
    const ux = (bx - ax) / l, uz = (bz - az) / l, c = ceil(l / CELL); for (let s = 0; s < c; s++) { const f = l * s / c, g = l * (s + 1) / c, x0 = ax + ux * f, z0 = az + uz * f, x1 = ax + ux * g, z1 = az + uz * g, y0 = heightAt(height, x0, z0) - 0.02, up = (heightAt(height, x1, z1) - 0.02 - y0) / (g - f), gx = ux * up, gz = uz * up;
      S.add([[x0 + X, z0 + Z, 2], [x1 + X, z1 + Z, 0], [x1 - uz + X, z1 + ux + Z, 0], [x0 - uz + X, z0 + ux + Z, 0]], DEEP, 0, { soft: SHORE, plane: [gx, gz, y0 - gx * (x0 + X) - gz * (z0 + Z), 0] }); }
  }
  return S.done();
}
export function skySolids(s, i, j) { const S = new Pile(), c = (i & 3) + 4 * (j & 3); houses(S, s, s.child[c], s.child[c + 1], SKY_PER, (i >> 2) * 4 * TILE, (j >> 2) * 4 * TILE); return S.done(); }
// Records of ctx.addSolids: cx, cy, cz, hx, hy, hz, cos, sin, flags (1 hook edges, 2 glass, 4 soft small, 8 soft deck, 16 soft large, 64 a round post of radius hx). Posts are left to physics.js.
export function boxSolids(a) {
  const S = new Pile(); for (let k = 0; k < a.length; k += 9) { const [x, y, z, hx, hy, hz, c, s, f] = a.subarray(k, k + 9); if (f & 64) continue; const b = f & 1 ? 3 : 2; S.add([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [x + u * hx * c - v * hz * s, z + u * hx * s + v * hz * c, b]), y - hy, y + hy, { glass: f >> 1 & 1, soft: f & 4 ? 1 : f & 8 ? 2 : f & 16 ? 3 : 0 }); } return S.done();
}
