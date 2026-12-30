// The walls of the city (plan/world.md 5.1, 5.2): from the buildings of one 512 m tile to vertex and index arrays. No three.js, no globals: runs in a worker, in node and on the page.
//   build(b, i, j, trim = true) -> { data, index, masonry, box, trim: { data, index, coarse }, crowns, walls, shops, tris }
//   b = decodeTile(...).buildings of worldfile.js
// walls: 8 numbers for each run of walls: x, z of its middle (tile-local), yaw of the normal, length, foot, top (metres above the sea), style, flags as below; shops: its row in ctx.tileShops or -1.
// ends: x, z where u = run and x, z where u = 0 of each run; gates: u of the door of the house in it, or -1. For furniture.js. rails: metres the walls of each building of b rise above its top (its parapet), 0 on pitched roofs. For solids.js.
// Wall vertex, 16 x int16, tile-local, 1/16 m (plan/world.md 5.1), with these additions:
//   10 flags: 1 street, 2 blind, 4 the building has shops, 8 roof, 16 pitched roof or gable wall, 32 top prism, 64 factory glazing, style * 128
//   11 open road, 0.1 m; on a pitched roof its slope, 1e-4 rad      15 low byte: floor height, 2.5 m + n / 100
// index: first `masonry` indices are stone and brick, the rest glass.
// Trim vertex (only for near tiles), 8 x int16: x y z 1/64 m from the tile's middle and 256 m up, yaw and pitch of the normal (8 bits each), r g, b part, u v 1/64 m.
// index of trim: the first `coarse` are what shows from afar, the rest ironwork, brackets and steps.
import earcut from './earcut.js';

export const TILE = 512, ROWS = 512; // m; rows of the shop table that belong to one tile of the 8 x 8 pattern
export const PART = { PLAIN: 0, STONE: 1, BARS: 2, GRATE: 3, TREADS: 4, METAL: 5, WOOD: 6, LAMP: 7, SHINGLE: 8, DENTILS: 9 };
// mat: 0 ashlar, 1 brick, 2 siding, 3 cast iron. bay, win: window grid. sill, head: above the floor. ground: top of the ground floor. par: solid zone under the roof edge. edge: solid at both ends. nx, ny: panes.
// floor: usual floor height, for buildings whose number of floors is unknown. Numbers in metres; limestone.js reads the same table.
const S = (name, mat, bay, win, sill, head, ground, par, edge, nx, ny, floor, tints) => ({ name, mat, bay, win, sill, head, ground, par, edge, nx, ny, floor, tints: tints.map(t => [t >> 16, t >> 8 & 255, t & 255]) });
const RED = [0x86503f, 0x99664e, 0x6e463b, 0x8f4f3b, 0x7b594b], TAN = [0xa67f62, 0xb39a78, 0xa88c6c], PALE = [0xcdc0a6, 0xbcb09a, 0xd6cdbb, 0xb0a48f];
export const STYLE = [
  S('garage', 1, 3.2, 0.9, 1.3, 1.9, 3.0, 0.25, 0.4, 1, 1, 3.0, [...RED, ...TAN, 0xb9b2a4]),
  S('detached house', 2, 2.5, 0.95, 0.75, 2.2, 3.5, 0.15, 0.45, 1, 2, 2.8, [0xe2ded2, 0xcfd3cc, 0xb9c4c8, 0xd9cda8, 0xc7b79a, 0xa9b39a, 0xdcd9d6, 0x9aa7ae, 0xb8a08c]),
  S('brownstone', 0, 1.95, 1.05, 0.5, 2.75, 5.0, 0.95, 0.3, 1, 2, 3.35, [0x6e5347, 0x765b4d, 0x5f483e, 0x806857, 0x69554b, 0x8d7763]),
  S('row house', 1, 2.35, 1.35, 0.85, 2.25, 3.7, 0.6, 0.35, 2, 2, 2.8, [...RED, ...TAN, 0xb7a48a]),
  S('tenement', 1, 2.05, 1.0, 0.65, 2.45, 4.1, 1.05, 0.45, 1, 2, 3.1, [...RED, ...RED, ...TAN, 0xc2b08e]),
  S('courtyard block', 1, 2.9, 1.65, 0.75, 2.3, 3.9, 0.95, 0.7, 4, 3, 2.95, [...TAN, 0xb08a6a, 0x9a6b52, 0xc0a988, 0x8c5a48]),
  S('slab', 1, 3.5, 2.3, 0.8, 2.2, 3.7, 0.9, 0.8, 3, 1, 2.75, [0xd3d1ca, 0xc9c8c4, 0xd8d5cc, 0x8d5645, 0x9b6a55]),
  S('loft', 3, 2.6, 2.0, 0.7, 3.2, 4.9, 1.1, 0.5, 2, 2, 4.0, [0xd5cfc0, 0xc6bda9, 0xb7b9b4, 0xd9d4c8, 0x8f4f3b, 0x7b594b, 0x99664e, 0xa67f62]),
  S('masonry tower', 0, 3.2, 1.6, 0.85, 3.0, 5.4, 1.15, 0.8, 2, 2, 3.6, [...PALE, 0xc7b493, 0xb7a58a]),
  S('mid-century office', 4, 1.5, 1.4, 0.9, 3.0, 5.0, 0.8, 0, 1, 1, 3.8, [0x7f98a8, 0x5f7f8c, 0x8a9aa0, 0x566b78, 0x6e7d74]),
  S('curtain wall', 4, 1.5, 1.4, 0.9, 3.0, 6.0, 0.8, 0, 1, 1, 4.0, [0x7f98a8, 0x8fb0c2, 0x7aa0a4, 0x9fb4bf, 0x566b78]),
  S('civic', 0, 3.7, 1.7, 0.8, 3.7, 5.2, 1.3, 1.0, 3, 5, 4.4, [...PALE, ...PALE, 0x99664e, 0xa67f62]),
  S('store row', 1, 2.9, 1.7, 0.8, 2.3, 4.6, 0.6, 0.4, 2, 1, 3.4, [...RED, ...TAN, 0xc9c4b8]),
];
export const GLASS = s => s === 9 || s === 10;
const Q = 16, W = 16, T = 8, BEND = Math.cos(25 * Math.PI / 180);
const mix32 = n => { n = Math.imul(n ^ n >>> 15, 0x2c1b3c6d); n = Math.imul(n ^ n >>> 12, 0x297a2d39); return (n ^ n >>> 15) >>> 0; };
const rnd = (seed, k) => mix32(seed + Math.imul(k, 0x9e3779b1)) / 4294967296;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// One object for each prism; an upper prism (flag 2) follows the lowest of its building.
const prisms = b => Array.from({ length: b.n }, (_, i) => ({ h: b.top[i], g: b.ground[i], year: b.year[i], floors: b.floors[i], style: b.kind[i], flags: b.flags[i], rings: Array.from({ length: b.ring0[i + 1] - b.ring0[i] }, (_, k) => { const p = b.pt0[b.ring0[i] + k], q = b.pt0[b.ring0[i] + k + 1]; return { xy: b.xz.subarray(p * 2, q * 2), w: b.wall.subarray(p, q), from: b.from.subarray(p, q), open: b.open.subarray(p, q) }; }) }));

// A growing vertex and index buffer.
class Sink {
  constructor(stride, v, i) { this.s = stride; this.d = new Int16Array(v * stride); this.ix = new Uint32Array(i); this.v = 0; this.i = 0; }
  room(v, i) {
    if ((this.v + v) * this.s > this.d.length) { const d = new Int16Array(Math.max(this.d.length * 2, (this.v + v) * this.s)); d.set(this.d); this.d = d; }
    if (this.i + i > this.ix.length) { const d = new Uint32Array(Math.max(this.ix.length * 2, this.i + i)); d.set(this.ix); this.ix = d; }
  }
  quad() { const v = this.v, I = this.ix; let i = this.i; I[i++] = v; I[i++] = v + 1; I[i++] = v + 2; I[i++] = v; I[i++] = v + 2; I[i++] = v + 3; this.i = i; } // call before its four vertices
}


export function build(b, ti = 0, tj = 0, trim = true) {
  const list = prisms(b);
  const est = list.reduce((n, b) => n + b.rings.reduce((m, r) => m + r.w.length, 0), 0) || 1;
  const sinks = [new Sink(W, est * 6, est * 10), new Sink(W, 256, 512)], coarse = new Sink(T, est * 16, est * 24), fine = new Sink(T, est * 16, est * 24), crowns = [], walls = [], shops = [], ends = [], gates = [], lifts = new Float32Array(b.n);
  const home = Math.imul(ti, 73856093) ^ Math.imul(tj, 19349663), slot = ((ti & 7) * 8 + (tj & 7)) * ROWS; let row = 0;

  for (let first = 0, next; first < list.length; first = next) {
    for (next = first + 1; next < list.length && list[next].flags & 2;) next++;
    const base = list[first], seed = mix32(home + Math.imul(first, 7919) + 1), r = k => rnd(seed, k), sty = base.style < STYLE.length ? base.style : 4, K = STYLE[sty];
    let H = 0, topmost = first; for (let k = first; k < next; k++) if (list[k].h > H) { H = list[k].h; topmost = k; }
    const glass = GLASS(sty), sink = sinks[glass ? 1 : 0], g = Math.round(base.g * Q), shop = !!(base.flags & 8) && sty !== 0 && sty !== 1 && !glass, tint = K.tints[Math.floor(r(1) * K.tints.length)];
    // Floors: a whole number of them between the ground floor and the solid zone under the roof edge.
    const gable = sty === 1 && !!(base.flags & 16) && next === first + 1 ? pitch(base) : null, eave = gable ? gable.eave : H;
    const lobby = ground(sty, shop, eave), rest = eave - lobby - K.par, n = Math.max(base.floors > 1 && rest / (base.floors - 1) > 2.5 && rest / (base.floors - 1) < 5 ? base.floors - 1 : Math.round(rest / K.floor), rest > 2.3 ? 1 : 0);
    const storey = clamp(n > 0 ? rest / n : K.floor, 2.5, 5), tag = sty * 128 + (shop ? 4 : 0);
    const rail = gable ? 0 : Math.round((glass ? 0.5 : !sty ? 0.15 : sty < 4 ? 0.3 + 0.2 * r(4) : 0.55 + 0.5 * r(4)) * Q); // the walls rise above the roof by this much
    lifts.fill(rail / Q, first, next);
    const c = { t0: tint[0] << 8 | tint[1], t1: tint[2] << 8 | clamp(Math.floor((storey - 2.5) * 100), 0, 255), s: seed >>> 16, h: Math.round(H * Q) + rail, g };
    const put = (x, y, z, u, run, y0, y1, yaw, flags, open, shopRow) => { const D = sink.d, o = sink.v++ * W; D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = g; D[o + 4] = u; D[o + 5] = run; D[o + 6] = y0; D[o + 7] = y1; D[o + 8] = c.h; D[o + 9] = yaw; D[o + 10] = flags; D[o + 11] = open; D[o + 12] = shopRow; D[o + 13] = c.s; D[o + 14] = c.t0; D[o + 15] = c.t1; };
    let front = null; const doors = []; // the longest street wall on the ground: where the door and the stoop go

    for (let k = first; k < next; k++) {
      const b = list[k], h = Math.round(b.h * Q), top = k === topmost ? 32 : 0; let longest = 0, axis = 0;
      for (const { xy, w, from, open: over } of b.rings) {
        const m = w.length, E = [];
        for (let i = 0; i < m; i++) { // one record for each edge: ends, direction, class and foot
          const j = (i + 1) % m, px = xy[i * 2], pz = xy[i * 2 + 1], qx = xy[j * 2], qz = xy[j * 2 + 1], dx = qx - px, dz = qz - pz, l = Math.hypot(dx, dz), e = { px, pz, qx, qz, l, nx: l ? dz / l : 0, nz: l ? -dx / l : 0, c: 0, y0: 0 };
          if (l > longest) { longest = l; axis = Math.atan2(-dx, dz); }
          if (w[i] && l >= 1) {
            e.c = w[i] === 1 ? 3 : w[i] === 3 ? 2 : 1; e.open = w[i] === 2 ? over[i] : 100; if (w[i] > 2) e.y0 = Math.round(from[i] * Q); // 1 street or setback, 2 blind, 3 yard
            if (e.c === 2 && h - e.y0 > (b.style > 7 ? 5 : b.style > 4 ? 14 : 1e9) * Q) e.c = 3; // a tower that stands well above its neighbour has windows on that side too
            if (e.y0 >= h) e.c = 0;
          }
          E.push(e);
        }
        // Runs: neighbours of one class and foot that turn less than 25 degrees share one window grid. u grows against the order of the ring.
        const joins = i => { const a = E[i], d = E[(i + 1) % m]; return a.c && a.c === d.c && a.y0 === d.y0 && a.nx * d.nx + a.nz * d.nz > BEND; };
        let s0 = 0; while (s0 < m && joins((s0 + m - 1) % m)) s0++; if (s0 === m) s0 = 0;
        for (let i = 0; i < m;) {
          const a = (s0 + i) % m; if (!E[a].c) { i++; continue; }
          let len = 1, run = E[a].l; while (i + len < m && joins((s0 + i + len - 1) % m)) run += E[(s0 + i + len++) % m].l;
          i += len; const e0 = E[a], street = e0.c === 1, yard = e0.c === 3, foot = e0.y0 === 0, R = Math.min(Math.round(run * 4), 32767), mid = E[(a + (len >> 1)) % m];
          const open = street ? Math.min(mid.open, 100) : 0;
          let shopRow = -1; if (street && foot && shop && run > 80 && (run > 12 * Q || !front)) { const n = Math.max(1, Math.floor((run / Q - 1.6) / 5.6 + 1e-3)); if (row + n > ROWS) row = 0; shopRow = slot + row; row += n; }
          const v0 = sink.v, flags = tag + top + (street ? 1 : 0) + (e0.c === 2 ? 2 : 0) + (gable ? 16 : 0), y1 = gable ? Math.round(gable.eave * Q) : h + rail; let u = run;
          for (let q = 0; q < len; q++) { // e runs from p to q; u is 0 at the far end of the last edge
            const e = E[(a + q) % m], yaw = Math.round(Math.atan2(e.nz, e.nx) / Math.PI * 32767), low = g + e.y0 - (e.y0 ? 0.4 * Q | 0 : Q) /* into the roof it stands on: heights are rounded on both sides */, ua = Math.min(Math.round(u * 4), 32767), ub = Math.min(Math.round((u -= e.l) * 4), 32767);
            const strip = (ax, az, bx, bz, ua, ub, ha, hb) => { ha = Math.max(ha, e.y0); hb = Math.max(hb, e.y0); if (ha + hb === 2 * e.y0) return; sink.room(4, 6); sink.quad(); put(bx, low, bz, ub, R, e.y0, y1, yaw, flags, open * 10, shopRow); put(ax, low, az, ua, R, e.y0, y1, yaw, flags, open * 10, shopRow); put(ax, g + ha, az, ua, R, e.y0, y1, yaw, flags, open * 10, shopRow); put(bx, g + hb, bz, ub, R, e.y0, y1, yaw, flags, open * 10, shopRow); };
            if (gable) { // the wall follows the roof up; an edge that passes under the ridge is cut there
              const va = gable.v(e.px, e.pz), vb = gable.v(e.qx, e.qz);
              if (va * vb < -4) { const t = va / (va - vb), mx = Math.round(e.px + (e.qx - e.px) * t), mz = Math.round(e.pz + (e.qz - e.pz) * t), um = Math.round(ua + (ub - ua) * t); strip(e.px, e.pz, mx, mz, ua, um, gable.y(va), gable.y(0)); strip(mx, mz, e.qx, e.qz, um, ub, gable.y(0), gable.y(vb)); }
              else strip(e.px, e.pz, e.qx, e.qz, ua, ub, gable.y(va), gable.y(vb));
            } else strip(e.px, e.pz, e.qx, e.qz, ua, ub, y1, y1);
          }
          const z = E[(a + len - 1) % m], W_ = { e0, e1: z, E, a, len, m, run: run / Q, y0: e0.y0 / Q, h: b.h, ht: (h + rail) / Q, open, street, yard, straight: len === 1 || e0.nx * z.nx + e0.nz * z.nz > 0.999, shop: shopRow >= 0, top: !!top };
          walls.push((mid.px + mid.qx) / 2 / Q, (mid.pz + mid.qz) / 2 / Q, Math.atan2(mid.nz, mid.nx), run / Q, base.g + e0.y0 / Q, base.g + b.h, sty, flags & 63); shops.push(shopRow); ends.push(e0.px / Q, e0.pz / Q, z.qx / Q, z.qz / Q); gates.push(-1); W_.id = gates.length - 1;
          if (street && foot) { doors.push([W_, v0, sink.v]); if (!front || run > front.run * Q) front = W_; }
          if (trim) edging(W_);
        }
      }
      if (gable) gable.roof(sink, put, tag, g); else flat(b, h, axis, top);
    }
    if (sty < 4) for (const [w, a, b] of doors) if (w !== front) for (let v = a; v < b; v++) sink.d[v * W + 11] = 0; // a home has one front door: the shader wants open road before it
    if (front && trim) entrance(front);
    if (sty === 8 && base.year >= 1915 && base.year <= 1942 && H > 75 && next - first > 1) crown(list[topmost]);

    // ---- Roofs. uv in the box along the longest wall.
    function flat(b, h, axis, top) {
      const rx = -Math.sin(axis), rz = Math.cos(axis), pts = [], holes = [], yaw = Math.round(axis / Math.PI * 32767); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
      for (const { xy } of b.rings) { if (pts.length) holes.push(pts.length / 2); for (const q of xy) pts.push(q); }
      for (let i = 0; i < pts.length; i += 2) { const u = pts[i] * rx + pts[i + 1] * rz, v = pts[i] * rz - pts[i + 1] * rx; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const tri = earcut(pts, holes.length ? holes : null), at = sink.v; sink.room(pts.length / 2, tri.length); const cap = v => Math.min(Math.round(v * 4), 32767);
      for (let i = 0; i < pts.length; i += 2) put(pts[i], g + h, pts[i + 1], cap(pts[i] * rx + pts[i + 1] * rz - u0), cap(u1 - u0), cap(pts[i] * rz - pts[i + 1] * rx - v0), cap(v1 - v0), yaw, tag + top + 8, 0, -1);
      for (let i = 0; i < tri.length; i += 3) { sink.ix[sink.i++] = at + tri[i]; sink.ix[sink.i++] = at + tri[i + 2]; sink.ix[sink.i++] = at + tri[i + 1]; }
      // Low factories: north-light roofs, a slope of sheet metal and an upright band of wired glass every 7 m.
      const L = (u1 - u0) / Q, D = (v1 - v0) / Q, area = Math.abs(shoelace(b.rings[0].xy)) / 512;
      if (sty !== 7 || H > 13 || L < 22 || D < 14 || area < 0.86 * L * D || b.rings.length > 1 || r(9) < 0.25) return;
      const n = Math.floor((L - 2) / 7), P = (L - 2) / n, up = 2.6 * Q, X = (u, v) => Math.round((u0 + u * Q) * rx + (v0 + v * Q) * rz), Z = (u, v) => Math.round((u0 + u * Q) * rz - (v0 + v * Q) * rx);
      const north = -0.484 * rx - 0.875 * rz > 0, aYaw = Math.round(Math.atan2(north ? rz : -rz, north ? rx : -rx) / Math.PI * 32767), span = Math.round((D - 2) * 64), slope = Math.atan2(2.6, P);
      for (let i = 0; i < n; i++) { // the glass stands at a; the sheet falls from there to b
        const a = 1 + (north ? i + 1 : i) * P, c = 1 + (north ? i : i + 1) * P, [p, q] = north ? [1, D - 1] : [D - 1, 1]; sink.room(14, 18);
        // right of the glass seen from in front is (nz, -nx)
        const nx = north ? rx : -rx, nz = north ? rz : -rz, s = (X(a, p) - X(a, q)) * nz - (Z(a, p) - Z(a, q)) * nx > 0, [l, m] = s ? [q, p] : [p, q];
        sink.quad(); put(X(a, l), g + h, Z(a, l), 0, span, h, h + up, aYaw, tag + 64, 0, -1); put(X(a, m), g + h, Z(a, m), span, span, h, h + up, aYaw, tag + 64, 0, -1); put(X(a, m), g + h + up, Z(a, m), span, span, h, h + up, aYaw, tag + 64, 0, -1); put(X(a, l), g + h + up, Z(a, l), 0, span, h, h + up, aYaw, tag + 64, 0, -1);
        const run = Math.round(Math.hypot(P, 2.6) * 64), bYaw = aYaw > 0 ? aYaw - 32767 : aYaw + 32767, f = tag + 24, inc = Math.round(slope * 1e4);
        sink.quad(); put(X(c, m), g + h, Z(c, m), 0, span, 0, run, bYaw, f, inc, -2); put(X(c, l), g + h, Z(c, l), span, span, 0, run, bYaw, f, inc, -2); put(X(a, l), g + h + up, Z(a, l), span, span, run, run, bYaw, f, inc, -2); put(X(a, m), g + h + up, Z(a, m), 0, span, run, run, bYaw, f, inc, -2);
        for (const v of [l, m]) { // the two triangles at the ends
          const side = v === 1 ? -1 : 1, yw = Math.round(Math.atan2(-rx * side, rz * side) / Math.PI * 32767), A = [X(a, v), Z(a, v)], C = [X(c, v), Z(c, v)], at = sink.v, d = (A[0] - C[0]) * -rx * side - (A[1] - C[1]) * rz * side; // right = (nz, -nx) = (-rx, -rz) * side
          const w = Math.round(P * 64), pu = d > 0 ? [w, 0] : [0, w]; put(A[0], g + h, A[1], pu[0], w, h, h + up, yw, tag + 2, 0, -1); put(C[0], g + h, C[1], pu[1], w, h, h + up, yw, tag + 2, 0, -1); put(A[0], g + h + up, A[1], pu[0], w, h, h + up, yw, tag + 2, 0, -1);
          const I = sink.ix; if (d > 0) { I[sink.i++] = at + 1; I[sink.i++] = at; I[sink.i++] = at + 2; } else { I[sink.i++] = at; I[sink.i++] = at + 1; I[sink.i++] = at + 2; }
        }
      }
    }

    // ---- Trim. Everything below is in metres in the frame of one wall: u to the right, y above the building's ground, d outwards.
    function box(sk, e, u0, u1, y0, y1, d0, d1, col, part, faces = 31) { // faces: 1 front, 2 top, 4 bottom, 8 left, 16 right
      const q = (pts, yaw, pitch) => { sk.room(4, 6); sk.quad(); const D = sk.d; for (const [u, y, d, a, b] of pts) { const o = sk.v++ * T; D[o] = Math.round(((e.x + e.rx * u + e.nx * d) - 256) * 64); D[o + 1] = Math.round((base.g + y - 256) * 64); D[o + 2] = Math.round(((e.z + e.rz * u + e.nz * d) - 256) * 64); D[o + 3] = (yaw & 255) << 8 | pitch & 255; D[o + 4] = col >> 8; D[o + 5] = (col & 255) << 8 | part; D[o + 6] = Math.round(a * 64); D[o + 7] = Math.round(b * 64); } };
      const y = Math.round(e.yaw / Math.PI * 128), n = d1 - d0;
      if (faces & 1) q([[u0, y0, d1, u0, y0], [u1, y0, d1, u1, y0], [u1, y1, d1, u1, y1], [u0, y1, d1, u0, y1]], y, 0);
      if (faces & 2) q([[u0, y1, d1, u0, 0], [u1, y1, d1, u1, 0], [u1, y1, d0, u1, n], [u0, y1, d0, u0, n]], y, 64);
      if (faces & 4) q([[u0, y0, d0, u0, 0], [u1, y0, d0, u1, 0], [u1, y0, d1, u1, n], [u0, y0, d1, u0, n]], y, -64);
      if (faces & 8) q([[u0, y0, d0, 0, y0], [u0, y0, d1, n, y0], [u0, y1, d1, n, y1], [u0, y1, d0, 0, y1]], y + 64, 0);
      if (faces & 16) q([[u1, y0, d1, 0, y0], [u1, y0, d0, n, y0], [u1, y1, d0, n, y1], [u1, y1, d1, 0, y1]], y - 64, 0);
      return q;
    }
    function sheet(sk, e, a, b, col, part, yaw, pitch) { // a slanting or upright quad from edge a to the edge b above it: [u, y, d, tu, tv] x 2 each
      sk.room(4, 6); sk.quad(); const D = sk.d; for (const [u, y, d, s, t] of [a[0], a[1], b[1], b[0]]) { const o = sk.v++ * T; D[o] = Math.round(((e.x + e.rx * u + e.nx * d) - 256) * 64); D[o + 1] = Math.round((base.g + y - 256) * 64); D[o + 2] = Math.round(((e.z + e.rz * u + e.nz * d) - 256) * 64); D[o + 3] = (Math.round((e.yaw + yaw) / Math.PI * 128) & 255) << 8 | Math.round(pitch / Math.PI * 128) & 255; D[o + 4] = col >> 8; D[o + 5] = (col & 255) << 8 | part; D[o + 6] = Math.round(s * 64); D[o + 7] = Math.round(t * 64); }
    }
    // Frame of an edge: u = 0 at its q end, as the shader counts.
    function frame(e) { return { x: e.qx / Q, z: e.qz / Q, nx: e.nx, nz: e.nz, rx: e.nz, rz: -e.nx, yaw: Math.atan2(e.nz, e.nx), l: e.l / Q }; }
    function edging(w) { // parapet and cornice along one run
      if (gable) return;
      const { E, a, len, m, h, ht } = w, blind = !w.street && !w.yard, stone = K.mat === 1 ? (sty === 6 ? 0xb9b6ae : 0xa39a88) : tint[0] << 16 | tint[1] << 8 | tint[2], paint = [0x4a5a4c, 0x5c3a2e, 0x6b6455, 0x2f3a3a, 0x7a6a52, stone][Math.floor(r(5) * 6)];
      const kind = !w.street || !w.top && sty !== 8 ? 0 : sty === 2 || sty === 4 ? 2 : sty === 7 && H < 45 ? 2 : sty === 11 || sty === 8 || sty === 5 ? 1 : 0, out = sty === 2 ? 0.5 : sty === 4 ? 0.62 : sty === 7 ? 0.7 : sty === 11 ? 0.7 : sty === 8 ? 0.35 : 0.22, tall = sty === 2 ? 0.75 : sty === 5 ? 0.35 : 0.9, dark = sty === 2 ? stone : kind === 2 ? paint : stone;
      for (let q = 0; q < len; q++) {
        const i = (a + q) % m, e = E[i]; if (e.l < 4) continue;
        const f = frame(e), d = E[(i + 1) % m], p = E[(i + m - 1) % m], turn = (s, t) => s.nx * t.nz - s.nz * t.nx; // > 0: the corner sticks out
        const eq = turn(e, d) > 0.4 && d.c ? 1 : 0, ep = turn(p, e) > 0.4 && p.c ? 1 : 0;
        sheet(coarse, f, [[f.l, h, -0.32, 0, 0], [0, h, -0.32, f.l, 0]], [[f.l, ht + 0.07, -0.34, 0, ht - h], [0, ht + 0.07, -0.34, f.l, ht - h]], stone, PART.STONE, Math.PI, 0); // inner face, up to the top of the coping: with an edge at ht one looked through under it
        const lid = glass ? 0x8a8f92 : stone, part = glass || r(15) < 0.4 ? PART.METAL : PART.STONE; sheet(coarse, f, [[0, ht, 0, 0, ht], [f.l, ht, 0, f.l, ht]], [[0, ht + 0.07, 0.05, 0, ht + 0.07], [f.l, ht + 0.07, 0.05, f.l, ht + 0.07]], lid, part, 0, 0); box(coarse, f, 0, f.l, ht, ht + 0.07, -0.34, 0.05, lid, part, 2); // the coping leans out of the wall
        if (!kind || blind) continue;
        const u0 = eq && d.c === 1 ? -out : 0, u1 = f.l + (ep && p.c === 1 ? out : 0), y1 = ht + 0.05;
        box(coarse, f, u0, u1, y1 - 0.2, y1, 0, out, dark, kind === 2 ? PART.METAL : PART.STONE, 7 | (q === len - 1 ? 8 : 0) | (q ? 0 : 16)); box(coarse, f, u0 ? -out * 0.55 : 0, f.l + (u1 - f.l) * 0.55, y1 - 0.38, y1 - 0.2, 0, out * 0.55, dark, kind === 2 ? PART.METAL : PART.STONE, 5 | (q === len - 1 ? 8 : 0) | (q ? 0 : 16)); // crown moulding on a bed moulding
        if (kind === 2) box(coarse, f, 0, f.l, y1 - tall, y1 - tall + 0.12, 0, 0.1, dark, PART.METAL, 7);
        if (kind === 2 && f.l > 1.2) { const n = Math.max(2, Math.round(f.l / (sty === 2 ? 0.8 : 1.2))); for (let k = 0; k < n; k++) { const u = (k + 0.5) / n * f.l; box(fine, f, u - 0.08, u + 0.08, y1 - tall + 0.1, y1 - 0.2, 0, out * 0.7, dark, PART.METAL, 25); } }
        if (kind === 1 && sty !== 5) box(coarse, f, 0, f.l, y1 - 0.64, y1 - 0.38, 0, out * 0.42, dark, PART.DENTILS, 5); // dentils
      }
    }
    function grid(w) { const run = w.run - 2 * K.edge, n = Math.floor(run / K.bay + 0.25), bw = run / Math.max(n, 1); return { n, bw, at: k => K.edge + (k + 0.5) * bw }; }
    function entrance(w) { // what stands in front of the door, and iron on the wall. Doors as limestone.js draws them: see doorBay there
      const e = E1(w); if (!w.straight || w.run < 4.4) return;
      const { n, bw, at } = grid(w), iron = [0x1d2021, 0x23282a, 0x2c1f1a][Math.floor(r(6) * 3)], side = c.s & 1, door = n < 1 ? -1 : sty === 1 || sty === 2 || sty === 3 ? (side ? n - 1 : 0) : Math.floor(n / 2); if (door >= 0 && !w.shop) gates[w.id] = at(door);
      if (sty === 2 && door >= 0 && !w.shop) { // a high stoop with cheek walls and iron rails, and a fence round the area in front of the basement
        const u = at(door), y = 1.6, N = 9, R = 0.29, stone = (tint[0] * 0.87 & 255) << 16 | (tint[1] * 0.85 & 255) << 8 | tint[2] * 0.84 & 255; // the shader darkens the wall
        for (let k = 0; k < N; k++) box(fine, e, u - 0.72, u + 0.72, -0.8, y * (N - k) / N, 0.9 + k * R - (k ? 0 : 0.9), 0.9 + (k + 1) * R, stone, PART.STONE, 3);
        for (const s of [-1, 1]) {
          const a = u + s * 0.86; for (let k = 0; k < 3; k++) box(coarse, e, a - 0.14, a + 0.14, -0.8, y * (1 - k / 3) + 0.12, k ? 0.9 + k * 3 * R - 3 * R + 0.01 : 0, 0.9 + (k + 1) * 3 * R - 0.05, stone, PART.STONE, 27);
          sheet(fine, e, [[a, y + 0.12, 0.1, 0, 0], [a, 0.5, 3.4, 3.7, 0]], [[a, y + 1.0, 0.1, 0, 0.9], [a, 1.38, 3.4, 3.7, 0.9]], iron, PART.BARS, -Math.PI / 2, 0);
          box(fine, e, a - 0.05, a + 0.05, 0, 1.45, 3.38, 3.5, iron, PART.PLAIN, 27);
        }
        const [a, b] = side ? [0.05, u - 1.05] : [u + 1.05, w.run - 0.05]; if (b - a > 1) { sheet(fine, e, [[a, 0, 2.2, 0, 0], [b, 0, 2.2, b - a, 0]], [[a, 1.05, 2.2, 0, 1.05], [b, 1.05, 2.2, b - a, 1.05]], iron, PART.BARS, 0, 0); box(fine, e, a, b, 1.03, 1.08, 2.17, 2.22, iron, PART.PLAIN, 3); }
      } else if (sty === 1 && door >= 0) { // porch: deck, posts, roof
        const wide = Math.min(w.run - 0.4, 3.4 + 3 * r(7)), a = clamp(at(door) - wide / 2, 0.2, w.run - 0.2 - wide), b = a + wide, D = 1.9, y = 0.62, white = r(8) < 0.7 ? 0xe4e2da : 0xb9b5a8, u = at(door);
        box(coarse, e, a, b, -0.8, y, 0, D, 0x8c867a, PART.STONE, 27); box(coarse, e, a - 0.2, b + 0.2, 3.02, 3.2, 0, D + 0.25, white, PART.PLAIN);
        sheet(coarse, e, [[a - 0.2, 3.2, D + 0.25, 0, 0], [b + 0.2, 3.2, D + 0.25, wide + 0.4, 0]], [[a - 0.2, 3.75, 0, 0, 2.2], [b + 0.2, 3.75, 0, wide + 0.4, 2.2]], 0x4c4a48, PART.SHINGLE, 0, 1.3);
        for (const x of [a + 0.12, b - 0.12, ...(wide > 5 ? [(a + b) / 2] : [])]) if (Math.abs(x - u) > 0.7) box(fine, e, x - 0.08, x + 0.08, y, 3.02, D - 0.22, D - 0.06, white, PART.PLAIN, 25);
        for (const [p, q] of [[a, u - 0.75], [u + 0.75, b]]) if (q - p > 0.4) { sheet(fine, e, [[p, y, D - 0.14, 0, 0], [q, y, D - 0.14, q - p, 0]], [[p, y + 0.9, D - 0.14, 0, 0.9], [q, y + 0.9, D - 0.14, q - p, 0.9]], white, PART.BARS, 0, 0); box(fine, e, p, q, y + 0.88, y + 0.95, D - 0.18, D - 0.1, white, PART.PLAIN, 7); }
        for (let k = 0; k < 3; k++) box(fine, e, u - 0.7, u + 0.7, -0.8, y * (3 - k) / 4, D + k * 0.3, D + (k + 1) * 0.3, 0x8c867a, PART.STONE, 27);
      } else if (sty === 3 && door >= 0) { // three steps and an awning of sheet metal on two rods
        const u = at(door), col = [0x2f5a45, 0xd9d6cc, 0x6b2b24, 0x3a4a6b][Math.floor(r(7) * 4)];
        for (let k = 0; k < 4; k++) box(fine, e, u - 0.75, u + 0.75, -0.8, 0.9 * (4 - k) / 4, k ? 0.5 + k * 0.3 : 0, 0.8 + k * 0.3, 0x9a9488, PART.STONE, 27);
        sheet(coarse, e, [[u - 1.0, 3.25, 1.15, 0, 0], [u + 1.0, 3.25, 1.15, 2, 0]], [[u - 1.0, 3.62, 0, 0, 1.2], [u + 1.0, 3.62, 0, 2, 1.2]], col, PART.METAL, 0, 1.25); sheet(coarse, e, [[u - 1.0, 3.62, 0, 0, 0], [u + 1.0, 3.62, 0, 2, 0]], [[u - 1.0, 3.25, 1.15, 0, 1.2], [u + 1.0, 3.25, 1.15, 2, 1.2]], col, PART.PLAIN, 0, -1.25);
        for (const s of [-1, 1]) sheet(fine, e, [[u + s * 0.76, 0.9, 0.1, 0, 0], [u + s * 0.76, 0.2, 1.6, 1.7, 0]], [[u + s * 0.76, 1.8, 0.1, 0, 0.9], [u + s * 0.76, 1.1, 1.6, 1.7, 0.9]], iron, PART.BARS, -Math.PI / 2, 0);
      } else if (sty === 11 && w.run > 14 && w.h > 9) { // a portico
        const u = w.run / 2, half = Math.min(w.run * 0.3, 8), col = tint[0] << 16 | tint[1] << 8 | tint[2], y = 0.9, top = Math.min(w.h - 2.5, 9), D = 3;
        for (let k = 0; k < 6; k++) box(k ? fine : coarse, e, u - half - 0.6, u + half + 0.6, -0.8, y * (6 - k) / 6, k ? D + k * 0.34 - 0.34 : 0, D + k * 0.34, col, PART.STONE, 27);
        const N = 2 * Math.round(half / 2.6) || 2; for (let k = 0; k < N; k++) { const x = u + (k / (N - 1) * 2 - 1) * (half - 0.5); column(e, x, D - 0.7, 0.42, y, top - 1, col); }
        box(coarse, e, u - half, u + half, top - 1, top, 0, D, col, PART.STONE); box(coarse, e, u - half - 0.25, u + half + 0.25, top, top + 0.22, 0, D + 0.25, col, PART.STONE);
        const rise = half * 0.32, yt = top + 0.22; for (const s of [-1, 1]) sheet(coarse, e, s < 0 ? [[u - half, yt, D, 0, 0], [u, yt, D, half, 0]] : [[u, yt, D, 0, 0], [u + half, yt, D, half, 0]], s < 0 ? [[u - half, yt, D, 0, 0], [u, yt + rise, D, half, rise]] : [[u, yt + rise, D, 0, rise], [u + half, yt, D, half, 0]], col, PART.STONE, 0, 0);
        for (const s of [-1, 1]) sheet(coarse, e, s < 0 ? [[u - half, yt, 0, 0, 0], [u - half, yt, D, D, 0]] : [[u + half, yt, D, 0, 0], [u + half, yt, 0, D, 0]], s < 0 ? [[u, yt + rise, 0, 0, half], [u, yt + rise, D, D, half]] : [[u, yt + rise, D, 0, half], [u, yt + rise, 0, D, half]], 0x5a5a56, PART.METAL, s < 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI / 2 - 0.31);
      }
      const F = Math.floor((Math.min(eave, w.h) - lobby - K.par) / storey + 0.2), Y = k => lobby + k * storey;
      if ((sty === 4 || sty === 7 && r(12) < 0.4) && F >= 2 && F < 12 && n >= 2) escape(e, n, bw, at, F, Y, iron);
      if (sty === 6 && F >= 3 && r(10) < 0.65) { // balconies, one stack every few bays
        const step = 2 + Math.floor(r(11) * 3); for (let b = 1; b < n - 1; b += step) for (let k = 0; k < F; k++) { const u = at(b), hw = Math.min(bw * 0.62, 2.1), y = Y(k); box(coarse, e, u - hw, u + hw, y - 0.2, y, 0, 1.45, 0xb9b6ae, PART.STONE); rails(e, u - hw, u + hw, y, 1.4, 1.02, r(13) < 0.5 ? 0x9aa0a2 : iron); }
      }
    }
    function column(e, u, d, rad, y0, y1, col) { for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, b = (k + 1) / 8 * Math.PI * 2, p = (t, y) => [u + Math.sin(t) * rad, y, d + Math.cos(t) * rad, t * rad, y]; sheet(coarse, e, [p(a, y0), p(b, y0)], [p(a, y1), p(b, y1)], col, PART.STONE, -(a + b) / 2, 0); } box(coarse, e, u - rad * 1.3, u + rad * 1.3, y1 - 0.25, y1, d - rad * 1.3, d + rad * 1.3, col, PART.STONE, 29); box(coarse, e, u - rad * 1.3, u + rad * 1.3, y0, y0 + 0.25, d - rad * 1.3, d + rad * 1.3, col, PART.STONE, 27); }
    function rails(e, a, b, y, D, tall, col) { // three sides of iron bars round a platform
      sheet(fine, e, [[a, y, D, 0, 0], [b, y, D, b - a, 0]], [[a, y + tall, D, 0, tall], [b, y + tall, D, b - a, tall]], col, PART.BARS, 0, 0);
      for (const u of [a, b]) sheet(fine, e, [[u, y, 0, 0, 0], [u, y, D, D, 0]], [[u, y + tall, 0, 0, tall], [u, y + tall, D, D, tall]], col, PART.BARS, Math.PI / 2, 0);
      box(fine, e, a, b, y + tall - 0.02, y + tall + 0.03, D - 0.025, D + 0.025, col, PART.PLAIN, 7);
    }
    function escape(e, n, bw, at, F, Y, col) { // a platform before two windows on every floor, a flight between them, a ladder below
      const c = clamp(Math.floor(n / 2) - (n > 4 && r(14) < 0.5 ? 1 : 0), 1, n - 1), u = at(c) - bw / 2, hw = Math.min(bw * 0.98, 2.2), D = 1.05;
      for (let k = 0; k < F; k++) {
        const y = Y(k) + 0.12; box(fine, e, u - hw, u + hw, y - 0.06, y, 0.04, D, col, PART.GRATE, 31); rails(e, u - hw, u + hw, y, D, 0.95, col);
        for (const s of [-1, 1]) sheet(fine, e, [[u + s * hw * 0.8 - 0.03, y - 0.85, 0.02, 0, 0], [u + s * hw * 0.8 + 0.03, y - 0.85, 0.02, 0.06, 0]], [[u + s * hw * 0.8 - 0.03, y - 0.05, D - 0.1, 0, 1], [u + s * hw * 0.8 + 0.03, y - 0.05, D - 0.1, 0.06, 1]], col, PART.PLAIN, 0, -0.7);
        if (k + 1 < F) { const s = k % 2 ? -1 : 1, a = u - s * hw * 0.72, b = u + s * hw * 0.55, y1 = Y(k + 1) + 0.1, long = Math.hypot(b - a, y1 - y);
          sheet(fine, e, [[a, y, 0.95, 0, 0], [a, y, 0.45, 0.5, 0]], [[b, y1, 0.95, 0, long], [b, y1, 0.45, 0.5, long]], col, PART.TREADS, -s * Math.PI / 2, 0.8);
          for (const d of [0.45, 0.95]) { sheet(fine, e, [[a, y - 0.09, d, 0, 0], [b, y1 - 0.09, d, long, 0]], [[a, y + 0.09, d, 0, 0.18], [b, y1 + 0.09, d, long, 0.18]], col, PART.PLAIN, 0, 0); sheet(fine, e, [[a, y + 0.82, d, 0, 0], [b, y1 + 0.82, d, long, 0]], [[a, y + 0.87, d, 0, 0.05], [b, y1 + 0.87, d, long, 0.05]], col, PART.PLAIN, 0, 0); } }
      }
      const y = Y(0); sheet(fine, e, [[u + hw - 0.7, y - 1.7, D + 0.04, 0, 0], [u + hw - 0.25, y - 1.7, D + 0.04, 0.45, 0]], [[u + hw - 0.7, y + 1, D + 0.04, 0, 2.7], [u + hw - 0.25, y + 1, D + 0.04, 0.45, 2.7]], col, PART.TREADS, 0, 0);
    }
    function E1(w) { const f = frame(w.e1), p = frame(w.e0); return { ...f, l: w.run, nx: p.nx, nz: p.nz, rx: p.rx, rz: p.rz, yaw: p.yaw }; } // the whole of a straight run
    function crown(b) { const f = extent(b.rings[0].xy); if (Math.min(f.w, f.d) > 9 && Math.max(f.w, f.d) < 48 && f.fill > 0.8) crowns.push({ x: f.x, y: base.g + b.h, z: f.z, w: f.w, d: f.d, yaw: f.yaw, seed: r(20), tint: tint[0] << 16 | tint[1] << 8 | tint[2] }); }
  }

  const [M, G] = sinks, data = new Int16Array((M.v + G.v) * W), index = new Uint32Array(M.i + G.i); data.set(M.d.subarray(0, M.v * W)); data.set(G.d.subarray(0, G.v * W), M.v * W); index.set(M.ix.subarray(0, M.i)); for (let i = 0; i < G.i; i++) index[M.i + i] = G.ix[i] + M.v;
  const td = new Int16Array((coarse.v + fine.v) * T), tx = new Uint32Array(coarse.i + fine.i); td.set(coarse.d.subarray(0, coarse.v * T)); td.set(fine.d.subarray(0, fine.v * T), coarse.v * T); tx.set(coarse.ix.subarray(0, coarse.i)); for (let i = 0; i < fine.i; i++) tx[coarse.i + i] = fine.ix[i] + coarse.v;
  const box = [32767, 32767, 32767, -32768, -32768, -32768]; for (let o = 0; o < data.length; o += W) for (let k = 0; k < 3; k++) { const v = data[o + k]; if (v < box[k]) box[k] = v; if (v > box[k + 3]) box[k + 3] = v; }
  return { data, index, masonry: M.i, box: data.length ? box.map(v => v / Q) : [0, 0, 0, 0, 0, 0], trim: { data: td, index: tx, coarse: coarse.i }, crowns, walls: new Float32Array(walls), shops: new Int16Array(shops), ends: new Float32Array(ends), gates: new Float32Array(gates), rails: lifts, tris: index.length / 3 };
}

// Height of the ground floor's ceiling: taller with shops, lower where the whole building is low.
export function ground(sty, shop, h) { const K = STYLE[sty], g = shop ? Math.max(K.ground, 4.6) : sty === 8 && h < 40 ? 4.6 : K.ground; return h < g + K.par + 2.3 ? Math.max(h - K.par, 2.4) : g; }
function shoelace(xy) { let a = 0; for (let i = 0, n = xy.length; i < n; i += 2) { const j = (i + 2) % n; a += xy[i] * xy[j + 1] - xy[j] * xy[i + 1]; } return a; }
// The box round a ring along its longest wall, metres.
function extent(xy) {
  let best = 0, rx = 1, rz = 0; for (let i = 0, n = xy.length; i < n; i += 2) { const j = (i + 2) % n, dx = xy[j] - xy[i], dz = xy[j + 1] - xy[i + 1], l = Math.hypot(dx, dz); if (l > best) { best = l; rx = dx / l; rz = dz / l; } }
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (let i = 0; i < xy.length; i += 2) { const u = xy[i] * rx + xy[i + 1] * rz, v = xy[i + 1] * rx - xy[i] * rz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2, w = (u1 - u0) / Q, d = (v1 - v0) / Q;
  return { x: (u * rx - v * rz) / Q, z: (u * rz + v * rx) / Q, w, d, rx, rz, yaw: Math.atan2(rz, rx), fill: Math.abs(shoelace(xy)) / 512 / (w * d) };
}
// Gable roof over a nearly rectangular house: ridge along the longer side, 0.35 m of eaves.
export function pitch(b) { // js/solids.js uses it too
  let f = extent(b.rings[0].xy); if (f.fill < 0.7) return null;
  if (f.w < f.d) f = { ...f, w: f.d, d: f.w, rx: -f.rz, rz: f.rx };
  const half = f.d / 2, rise = Math.min(half * 0.7, b.h * 0.42), eave = b.h - rise, tan = rise / half, over = 0.35, cx = f.x * Q, cz = f.z * Q;
  const v = (x, z) => (z - cz) * f.rx - (x - cx) * f.rz, y = q => Math.round((eave + rise - Math.abs(q) / Q * tan) * Q);
  const roof = (sink, put, tag, g) => {
    const L = f.w / 2 + over, D = half + over, run = Math.round(D / Math.cos(Math.atan(tan)) * 64), low = g + Math.round((eave - over * tan) * Q), high = g + Math.round((eave + rise) * Q), P = (a, c) => [Math.round(cx + (a * f.rx - c * f.rz) * Q), Math.round(cz + (a * f.rz + c * f.rx) * Q)];
    for (const s of [-1, 1]) { // slope towards +v, then -v. right of the outward normal n is (nz, -nx)
      const nx = -f.rz * s, nz = f.rx * s, yaw = Math.round(Math.atan2(nz, nx) / Math.PI * 32767), k = nz * f.rx - nx * f.rz > 0 ? 1 : -1, W2 = Math.round(L * 128), inc = Math.round(Math.atan(tan) * 1e4);
      sink.room(8, 12); const A = P(-L * k, D * s), B = P(L * k, D * s), C = P(L * k, 0), E = P(-L * k, 0), o = (p, yy, u, v_) => put(p[0], yy, p[1], u, W2, v_, run, yaw, tag + 24, inc, -1);
      sink.quad(); o(A, low, 0, 0); o(B, low, W2, 0); o(C, high, W2, run); o(E, high, 0, run);
      const z = (p, yy, u, v_) => put(p[0], yy - 2, p[1], u, W2, v_, run, yaw, tag + 24, inc, -3); sink.quad(); z(B, low, W2, 0); z(A, low, 0, 0); z(E, high, 0, run); z(C, high, W2, run); // the underside, for whoever stands below the eaves
    }
  };
  const half_ = s => { const L = f.w / 2 + over, D = half + over, P = [[-L, 0], [L, 0], [L, D * s], [-L, D * s]].map(([a, c]) => [f.x + a * f.rx - c * f.rz, f.z + a * f.rz + c * f.rx]), gx = f.rz * s * tan, gz = -f.rx * s * tan; if (s < 0) P.reverse(); return { P, gx, gz, c: eave + rise - gx * f.x - gz * f.z }; }; // one slope as a plate, metres: height = gx x + gz z + c
  return { eave, v, y, roof, half: half_ };
}
