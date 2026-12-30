// The shapes of the art deco crowns without three.js, for spire.js and js/worker.js. Metres, flat-shaded triangles.
const STONE = 0, STEEL = 1, COPPER = 2, LAMP = 3;
const COLORS = { [STEEL]: 0xc3c6c8, [COPPER]: 0x7d9c8e, [LAMP]: 0x14171a };

// Collects flat-shaded triangles. aPart = material id, metres above the floodlights at the foot of the part, crown seed.
function builder() {
  const pos = [], nor = [], col = [], part = [], c = [0, 0, 0];
  const solids = []; // the crown as boxes, see ctx.solids in massing.js
  let ox = 0, oy = 0, oz = 0, seed = 0, tint = 0, cos = 1, sin = 0;
  const tri = (p, q, r, id, foot) => {
    const ax = q[0] - p[0], ay = q[1] - p[1], az = q[2] - p[2], bx = r[0] - p[0], by = r[1] - p[1], bz = r[2] - p[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l2 = nx * nx + ny * ny + nz * nz;
    if (l2 < 1e-8) return;
    const l = 1 / Math.sqrt(l2); nx *= l; ny *= l; nz *= l;
    for (const v of [p, q, r]) {
      pos.push(v[0] * cos - v[2] * sin + ox, v[1] + oy, v[0] * sin + v[2] * cos + oz); nor.push(nx * cos - nz * sin, ny, nx * sin + nz * cos); col.push(c[0], c[1], c[2]); part.push(id, v[1] - foot, seed);
    }
  };
  // Closed solid between two polygons with the same number of corners.
  const solid = (lo, hi, id, foot = lo[0][1]) => {
    const hex = id === STONE ? tint : COLORS[id]; for (let i = 0; i < 3; i++) { const v = (hex >> 16 - 8 * i & 255) / 255; c[i] = v < 0.04045 ? v * 0.0773993808 : (v * 0.9478672986 + 0.0521327014) ** 2.4; } // sRGB to linear, as three does
    for (let i = 0, n = lo.length; i < n; i++) {
      const j = (i + 1) % n;
      tri(lo[i], hi[i], hi[j], id, foot); tri(lo[i], hi[j], lo[j], id, foot);
      if (i && j) { tri(hi[0], hi[j], hi[i], id, foot); tri(lo[0], lo[i], lo[j], id, foot); }
    }
  };
  const rect = (x, z, hx, hz, y) => [[x + hx, y, z - hz], [x + hx, y, z + hz], [x - hx, y, z + hz], [x - hx, y, z - hz]];
  // The crown as boxes no more than about 0.3 m off what is drawn: a tapering piece becomes a stack, each box as wide as the piece halfway up.
  const boxes = (x, z, w0, d0, w1, d1, y0, y1, x1 = x, z1 = z) => {
    if (Math.max(w0, d0) < 0.15) return;
    const n = Math.max(1, Math.ceil(Math.max(w0 - w1, d0 - d1, 2 * Math.abs(x1 - x), 2 * Math.abs(z1 - z)) - 0.01)), h = (y1 - y0) / n;
    for (let i = 0; i < n; i++) { const k = (i + 0.5) / n; solids.push({ x: ox + x + (x1 - x) * k, y: oy + y0 + h * i, z: oz + z + (z1 - z) * k, w: w0 + (w1 - w0) * k, h, d: d0 + (d1 - d0) * k, kind: 'spire' }); }
  };
  const B = {
    pos, nor, col, part, solids,
    at(t) { ox = t.x; oy = t.y1; oz = t.z; seed = t.building.seed; tint = t.building.tint; cos = Math.cos(t.yaw ?? 0); sin = Math.sin(t.yaw ?? 0); }, // yaw: only the drawn crown turns, not the boxes
    // Block with half sizes hx,hz at y0 narrowing to tx,tz at y1.
    block: (id, hx, hz, y0, y1, tx = hx, tz = hz) => { boxes(0, 0, hx * 2, hz * 2, tx * 2, tz * 2, y0, y1); solid(rect(0, 0, hx, hz, y0), rect(0, 0, tx, tz, y1), id); },
    // Regular n-sided drum or cone.
    drum(id, n, r0, r1, y0, y1, x = 0, z = 0) {
      const ring = (r, y) => Array.from({ length: n }, (_, i) => { const k = (i + 0.5) / n * Math.PI * 2; return [x + Math.cos(k) * r, y, z + Math.sin(k) * r]; });
      const m = n === 8 ? Math.ceil(r0 * 0.7) : 0; // eight sides: crossed boxes along the slanting ones
      for (let i = 0; i <= m; i++) { const a = m ? 0.765 + 1.083 * i / m : n === 4 ? 1.414 : 1.73, b = m ? Math.min(1.848, 2.613 - a + 0.541 / m) : a; boxes(x, z, r0 * a, r0 * b, r1 * a, r1 * b, y0, y1); }
      solid(ring(r0, y0), ring(r1, y1), id);
    },
    // Upright strips on all four faces of such a block. shift 0 = on the pier lines, 0.5 = centred between them.
    strips(id, hx, hz, y0, y1, tx, tz, { gap, wide, deep, shift = 0, foot = y0 }) {
      for (const alongX of [true, false]) {
        const h = alongX ? hx : hz, t = alongX ? tx : tz, n = Math.max(2, Math.round(2 * h / gap));
        for (let i = 0; i + shift <= n; i++) {
          const u = ((i + shift) / n * 2 - 1), a0 = u * (h - wide), a1 = u * Math.max(0, t - wide);
          if (deep > 0.12) for (const s of [-1, 1]) alongX ? boxes(a0, s * hz, 2 * wide, 2 * deep, 2 * wide, 2 * deep, y0, y1, a1, s * tz) : boxes(s * hx, a0, 2 * deep, 2 * wide, 2 * deep, 2 * wide, y0, y1, s * tx, a1);
          for (const s of [-1, 1]) solid(
            alongX ? rect(a0, s * hz, wide, deep, y0) : rect(s * hx, a0, deep, wide, y0),
            alongX ? rect(a1, s * tz, wide, deep, y1) : rect(s * tx, a1, deep, wide, y1), id, foot);
        }
      }
    },
    mast(y, h, r) { // tapering mast with collars; returns the tip
      B.drum(STEEL, 6, r, r * 0.3, y, y + h);
      for (const k of [0.18, 0.4, 0.62]) B.drum(STEEL, 6, r * (1.9 - k), r * (1.9 - k), y + h * k, y + h * k + r * 0.8);
      return y + h;
    },
  };
  return B;
}

// Each design gets half sizes hx,hz and s = the short side (m); returns the height of the tip above the roof.
const DESIGNS = [
  function ziggurat(B, hx, hz, s) {
    let y = 0;
    for (const k of [0.24, 0.26, 0.24, 0.2]) {
      const h = s * k, wide = s * 0.022;
      B.block(STONE, hx, hz, y, y + h);
      B.strips(STONE, hx, hz, y, y + h * 1.08, hx, hz, { gap: s * 0.17, wide, deep: s * 0.022 });
      B.strips(LAMP, hx, hz, y + h * 0.14, y + h * 0.84, hx, hz, { gap: s * 0.17, wide: wide * 1.1, deep: 0.1, shift: 0.5, foot: y });
      B.block(STEEL, hx + 0.12, hz + 0.12, y + h * 0.93, y + h * 0.97);
      y += h; hx -= s * 0.095; hz -= s * 0.095;
    }
    B.block(STEEL, hx, hz, y, y + s * 0.16, hx * 0.35, hz * 0.35);
    return B.mast(y + s * 0.15, s * 0.6, s * 0.022);
  },
  function ribbed(B, hx, hz, s) {
    const base = s * 0.14, H = s * 1.15, N = 7;
    B.block(STONE, hx, hz, 0, base);
    B.strips(STONE, hx, hz, 0, base * 1.25, hx, hz, { gap: s * 0.25, wide: s * 0.035, deep: s * 0.02 });
    hx -= s * 0.07; hz -= s * 0.07;
    const cut = k => s * 0.38 * (0.25 * k + 0.75 * k ** 2.6); // metres taken off each side: upright, then closing in
    for (let i = 0; i < N; i++) {
      const c0 = cut(i / N) + i * s * 0.004, c1 = cut((i + 1) / N) + i * s * 0.004, y0 = base + H * i / N, y1 = base + H * (i + 1) / N, lip = y0 + H * 0.022;
      B.block(LAMP, hx - c0 - 0.25, hz - c0 - 0.25, y0, lip);
      B.block(STEEL, hx - c0, hz - c0, lip, y1, hx - c1, hz - c1);
      B.strips(STEEL, hx - c0, hz - c0, y0, y1, hx - c1, hz - c1, { gap: s * 0.13, wide: s * 0.011, deep: s * 0.022 });
    }
    const c = cut(1) + N * s * 0.004, y = base + H;
    B.block(STEEL, hx - c, hz - c, y, y + s * 0.14, 0.3, 0.3);
    return B.mast(y + s * 0.1, s * 0.75, s * 0.02);
  },
  function copperRoof(B, hx, hz, s) {
    const a = s * 0.3, e = s * 0.05;
    B.block(STONE, hx, hz, 0, e);
    B.block(LAMP, hx - s * 0.09, hz - s * 0.09, e, a);                       // lit gallery behind the piers
    B.strips(STONE, hx - s * 0.04, hz - s * 0.04, e, a, hx - s * 0.04, hz - s * 0.04, { gap: s * 0.14, wide: s * 0.024, deep: s * 0.035 });
    B.block(STONE, hx, hz, a, a + s * 0.06);
    for (const x of [-1, 1]) for (const z of [-1, 1]) B.drum(COPPER, 4, s * 0.05, 0, a + s * 0.06, a + s * 0.25, x * (hx - s * 0.045), z * (hz - s * 0.045));
    const y1 = a + s * 0.06, y2 = y1 + s * 0.16, y3 = y2 + s * 0.85, i1 = s * 0.04, i2 = s * 0.13, i3 = s * 0.44;
    B.block(COPPER, hx - i1, hz - i1, y1, y2, hx - i2, hz - i2);             // flared eaves, then the steep pitch
    B.block(COPPER, hx - i2, hz - i2, y2, y3, hx - i3, hz - i3);
    const m = (i3 - i2) / (y3 - y2);
    for (const [k, gap] of [[0.08, 0.2], [0.36, 0.22]]) {                    // two rows of small lit dormers
      const lo = y2 + (y3 - y2) * k, i = i2 + (lo - y2) * m, h = s * 0.085;
      B.strips(LAMP, hx - i, hz - i, lo, lo + h, hx - i, hz - i, { gap: s * gap, wide: s * 0.02, deep: s * 0.012, shift: 0.5 });
      B.strips(COPPER, hx - i, hz - i, lo + h, lo + h * 1.6, hx - i - 0.3, hz - i - 0.3, { gap: s * gap, wide: s * 0.03, deep: s * 0.02, shift: 0.5 });
    }
    const cx = hx - i3, cz = hz - i3;
    B.block(LAMP, cx * 0.7, cz * 0.7, y3, y3 + s * 0.1);
    B.strips(COPPER, cx * 0.85, cz * 0.85, y3, y3 + s * 0.1, cx * 0.85, cz * 0.85, { gap: s * 0.1, wide: s * 0.009, deep: s * 0.009 });
    B.block(COPPER, cx * 1.1, cz * 1.1, y3 + s * 0.1, y3 + s * 0.28, 0.1, 0.1);
    return B.mast(y3 + s * 0.24, s * 0.32, s * 0.014);
  },
  function lantern(B, hx, hz, s) {
    B.block(STONE, hx, hz, 0, s * 0.1);
    B.block(STONE, hx - s * 0.08, hz - s * 0.08, s * 0.1, s * 0.24);
    B.strips(STONE, hx - s * 0.08, hz - s * 0.08, s * 0.1, s * 0.27, hx - s * 0.08, hz - s * 0.08, { gap: s * 0.2, wide: s * 0.03, deep: s * 0.02 });
    const r = s * 0.33;
    let y = s * 0.24;
    B.drum(STONE, 8, r * 1.12, r * 1.12, y, y += s * 0.08);
    const top = y + s * 0.46;
    B.drum(LAMP, 8, r * 0.8, r * 0.8, y, top);
    for (let i = 0; i < 8; i++) {                                            // buttress piers at the corners
      const k = (i + 0.5) / 8 * Math.PI * 2;
      B.drum(STONE, 4, s * 0.05, s * 0.036, y, top + s * 0.05, Math.cos(k) * r * 0.95, Math.sin(k) * r * 0.95);
    }
    for (const k of [0.33, 0.66]) B.drum(STEEL, 8, r * 0.85, r * 0.85, y + (top - y) * k, y + (top - y) * k + s * 0.014);
    B.drum(STEEL, 8, r * 1.02, r * 1.02, top, y = top + s * 0.035);
    for (const [r0, r1, h] of [[0.9, 0.78, 0.1], [0.66, 0.5, 0.1], [0.38, 0.2, 0.1]]) { // stepped cap with lit joints
      B.drum(LAMP, 8, r * r0 * 0.92, r * r0 * 0.92, y, y += s * 0.018);
      B.drum(STEEL, 8, r * r0, r * r1, y, y += s * h);
    }
    return B.mast(y, s * 0.95, s * 0.026);
  },
];

// Crowns of one tile of the city: list from tilemesh.js, [{ x, y, z, w, d, yaw, seed, tint }], in the tile's own metres.
export function crownArrays(list) {
  const B = builder();
  for (const c of list) { B.at({ x: c.x, y1: c.y, z: c.z, yaw: c.yaw, building: { seed: c.seed, tint: c.tint } }); const slim = Math.max(c.w, c.d) / Math.min(c.w, c.d) > 1.7, k = Math.floor(c.seed * 97); DESIGNS[slim ? k % 2 * 2 : k % 4](B, c.w / 2 - 0.25, c.d / 2 - 0.25, Math.min(c.w, c.d, 34)); }
  return { position: new Float32Array(B.pos), normal: new Float32Array(B.nor), color: new Float32Array(B.col), aPart: new Float32Array(B.part) };
}
