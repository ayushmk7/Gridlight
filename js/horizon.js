// What the houses near by hide: a cell of the far city is left out when every line of sight to it ends at one of them. Exact but for joints under 0.01 degrees.
//   horizon() -> { add(key, buildings, x0, z0), drop(key), choose(x, y, z), hides(box, x, y, z, yaw, who) }     metres; yaw: atan2(z, x) of the view, boxes behind it count as seen; who: one memory for each camera
import { PER, hypot } from './worldfile.js';
const MOST = 300, LOW = 15, JOINT = 2e-4; // houses looked at in a frame; lower ones are left out; radians between two that count as one

export function horizon() {
  const tiles = new Map(), eyes = new Map(); let best = [];
  function add(key, B, x0, z0) {
    const l = [], all = new Float32Array(B.xz.length); let used = 0; for (let b = 0; b < B.n; b++) { if (B.flags[b] & (16 | 512) || B.top[b] < LOW) continue; /* 16: a pitched roof is lower at its sides */ let x1 = 1e9, z1 = 1e9, x2 = -1e9, z2 = -1e9; const a = B.pt0[B.ring0[b]], e = B.pt0[B.ring0[b] + 1], ring = all.subarray(used, used += (e - a) * 2);
      for (let q = a; q < e; q++) { const x = ring[(q - a) * 2] = x0 + B.xz[q * 2] / PER, z = ring[(q - a) * 2 + 1] = z0 + B.xz[q * 2 + 1] / PER; x1 = Math.min(x1, x); x2 = Math.max(x2, x); z1 = Math.min(z1, z); z2 = Math.max(z2, z); }
      l.push({ ring, top: B.ground[b] + B.top[b], x: (x1 + x2) / 2, z: (z1 + z2) / 2, size: Math.hypot(x2 - x1, z2 - z1), score: 0 }); } tiles.set(key, l); // 32 bits: 2 mm at 30 km
  }
  let all = []; function choose(x, y, z, part = 0, of = 1) { // the houses that hide most from about here; a few metres on they still do. In `of` calls, a share of the tiles each
    if (!part) all = []; let i = 0; for (const l of tiles.values()) if (i++ % of === part) for (const h of l) { const d = Math.max(hypot(h.x - x, h.z - z), h.size / 2); h.score = Math.min((h.top - y) / d, 1) * h.size / d; if (h.score > 0.004) all.push(h); }
    if (part < of - 1) return; best = all.sort((a, b) => b.score - a.score).slice(0, MOST); eyes.clear();
  }
  const turn = a => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
  function spans(x, y, z, yaw) { // from, to, slope of the top seen at its farthest corner, that distance
    const l = []; for (const { ring, top } of best) { if (top <= y) continue; let lo = 0, hi = 0, far = 0; const first = turn(Math.atan2(ring[1] - z, ring[0] - x) - yaw);
      for (let q = 0; q < ring.length; q += 2) { const dx = ring[q] - x, dz = ring[q + 1] - z, a = turn(Math.atan2(dz, dx) - yaw - first); lo = Math.min(lo, a); hi = Math.max(hi, a); far = Math.max(far, dx * dx + dz * dz); }
      far = Math.sqrt(far); if (hi - lo < 2 && first + hi > -1.6 && first + lo < 1.6) l.push([first + lo, first + hi, (top - y) / far, far]); }
    return Float64Array.from(l.sort((a, b) => a[0] - b[0]).flat());
  }
  function hides({ min, max }, x, y, z, yaw, who = null) {
    if (!best.length) return false; const d = hypot(Math.max(min.x - x, x - max.x, 0), Math.max(min.z - z, z - max.z, 0)); if (d < 100) return false;
    let s = eyes.get(who); if (!s || s.x !== x || s.y !== y || s.z !== z || s.yaw !== yaw) eyes.set(who, s = { x, y, z, yaw, list: spans(x, y, z, yaw) });
    const e = Math.max(max.y - y, 0) / d; let at = 9, to = -9; for (let k = 0; k < 4; k++) { const a = turn(Math.atan2((k & 1 ? max.z : min.z) - z, (k & 2 ? max.x : min.x) - x) - yaw); at = Math.min(at, a); to = Math.max(to, a); }
    if (to > 1.5 || at < -1.5) return false;
    const L = s.list; for (let k = 0; k < L.length; k += 4) { if (L[k] > at + JOINT) return false; if (L[k + 1] > at && L[k + 2] >= e && L[k + 3] <= d) { at = L[k + 1]; if (at >= to) return true; } } return false;
  }
  return { add, drop: key => tiles.delete(key), choose, hides };
}

// node js/horizon.js: rays from the eye to random points of a hidden box all end at a house
if (typeof process !== 'undefined' && process.argv[1]?.endsWith('horizon.js')) {
  const { default: assert } = await import('node:assert'); let seed = 7; const r = () => (seed = seed * 48271 % 2147483647) / 2147483647; let hidden = 0, open = 0;
  for (let run = 0; run < 60; run++) {
    const n = 36, B = { n, flags: new Uint16Array(n), top: [], ground: new Float32Array(n), ring0: [0], pt0: [0], xz: [] }, R = [];
    for (let b = 0; b < n; b++) { const a = r() * 6.283, d = 40 + r() * 160, x = Math.cos(a) * d, z = Math.sin(a) * d, w = 8 + r() * 25, l = 8 + r() * 25, t = r() * 3, p = [[-w, -l], [w, -l], [w, l], [-w, l]].map(([u, v]) => [Math.round((x + u * Math.cos(t) - v * Math.sin(t)) * PER), Math.round((z + u * Math.sin(t) + v * Math.cos(t)) * PER)]); R.push(p.map(q => q.map(v => v / PER))); B.xz.push(...p.flat()); B.top.push(15 + r() * 120); B.pt0.push(B.pt0.at(-1) + 4); B.ring0.push(b + 1); }
    const H = horizon(), y = 2 + r() * 30; H.add(0, B, 0, 0); H.choose(3, y, -2);
    for (let c = 0; c < 60; c++) { const a = r() * 6.283, d = 700 + r() * 3000, X = Math.cos(a) * d, Z = Math.sin(a) * d, s = 20 + r() * 400, box = { min: { x: X - s, y: 0, z: Z - s }, max: { x: X + s, y: 10 + r() * 200, z: Z + s } };
      if (!H.hides(box, 3, y, -2, a + r() - 0.5)) { open++; continue; } hidden++;
      for (let k = 0; k < 200; k++) { const px = box.min.x + r() * 2 * s - 3, pz = box.min.z + r() * 2 * s + 2, py = r() * box.max.y - y; let hit = false;
        for (let b = 0; b < n && !hit; b++) for (let q = 0; q < 4; q++) { const [ax, az] = R[b][q], [bx, bz] = R[b][(q + 1) % 4], ex = bx - ax, ez = bz - az, D = px * ez - pz * ex, t = ((ax - 3) * ez - (az + 2) * ex) / D, u = ((ax - 3) * pz - (az + 2) * px) / D; if (t > 0 && t < 1 && u > -1e-3 && u < 1.001 && y + py * t <= B.top[b]) { hit = true; break; } }
        assert(hit, 'a hidden box can be seen'); } }
  }
  assert(hidden > 300 && open > 300, `${hidden} ${open}`); console.log(`horizon ok: ${hidden} boxes hidden, ${open} not`);
}
