// What bare land is for, and the bays of parking lots, in the city. Pure: for the worker, the page and node. No three.js.
//   useMap(bytes of data/landuse.bin) -> (i, j) => Uint8Array 18 x 18, one for each 32 m of tile i, j and a rim of one round it: 1 garden (detached houses round it), 2 back yards (rows, flats, offices), 3 works, 4 fenced grounds. Made by tools/build-world.mjs from the houses and the classes of their lots.
//   bays(t) -> [{ x, z, dx, dz, lot, k, first }] parking bays where streets.js paints them; x, z in the tile, (dx, dz) from the aisle to the wheel stop
//   lotCars(t, i, j, yOf) -> numbers, eight a car as `parked` of lanes.js: x z y dx dz slope seed kind, in world metres
import { inRings as holds } from './worldfile.js';
import { box } from './streetmesh.js';
import { hash } from './lanes.js';
const PER = 16;
export function useMap(b) { const [x0, z0, nx, nz] = new Int16Array(b, 0, 4), u = new Uint8Array(b, 8), W = nx * 16; return (i, j) => { const o = new Uint8Array(324); for (let k = 0; k < 324; k++) { const x = (i - x0) * 16 + k % 18 - 1, z = (j - z0) * 16 + (k / 18 | 0) - 1; if (x >= 0 && z >= 0 && x < W && z < nz * 16) o[k] = u[z * W + x]; } return o; }; }

const rings = (S, i) => { const o = []; for (let r = S.ring0[i]; r < S.ring0[i + 1]; r++) o.push(Array.from(S.xz.subarray(S.pt0[r] * 2, S.pt0[r + 1] * 2), v => v / PER)); return o; };
const bounds = r => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]); } return [x0, z0, x1, z1]; };
export function bays(t) {
  const S = t.roads, out = []; let houses = null;
  for (let i = 0; i < S.n; i++) { if ((S.kind[i] & 31) !== 3) continue; const R = rings(S, i), f = box(R); if (f.hw <= 7) continue; const [x0, z0, x1, z1] = bounds(R[0]); // the lines of streets.js: rows 5.3 deep on both sides of an aisle of 7, every 17.6; bays of 2.6
    houses ??= Array.from({ length: t.buildings.n }, (_, k) => { const r = rings(t.buildings, k); return [r, bounds(r[0])]; }); const near = houses.filter(([, b]) => b[0] < x1 && b[2] > x0 && b[1] < z1 && b[3] > z0), M = Math.floor(f.hu / 2.6);
    for (let row = 0, y = 0; y < f.hw * 2; row++, y = Math.floor(row / 2) * 17.6 + row % 2 * 12.3) { const s = row % 2 ? 1 : -1, c = y + 2.65 - f.hw + 0.8; let run = 0;
      for (let k = -M; k <= M; k++) { const P = (u, w) => [(u + f.u) * f.c - (w + f.w) * f.s, (u + f.u) * f.s + (w + f.w) * f.c], ok = [[0, 0], [-1.2, -2.4], [1.2, -2.4], [-1.2, 2.4], [1.2, 2.4], [0, -s * 6]].every(([a, b]) => { const [x, z] = P(k * 2.6 + a, c + b); return x > 0 && z > 0 && x < 512 && z < 512 && holds(R, x, z) && !near.some(([r, b]) => x > b[0] && x < b[2] && z > b[1] && z < b[3] && holds(r, x, z)); });
        if (!ok) { run = 0; continue; } const [x, z] = P(k * 2.6, c); out.push({ x, z, dx: -f.s * s, dz: f.c * s, lot: i, k: out.length, first: !run++ }); } } }
  return out;
}
export function lotCars(t, ti, tj, yOf) { // yOf(x, z): the ground, world metres
  const out = []; for (const b of bays(t)) { const id = Math.imul(ti, 73856093) ^ Math.imul(tj, 19349663) ^ b.lot, full = 0.3 + 0.55 * hash(id, 1), key = hash(id, b.k + 9); if (key > full) continue;
    const x = b.x + ti * 512, z = b.z + tj * 512, s = hash(id, b.k + 5009) < 0.7 ? 1 : -1, dx = b.dx * s, dz = b.dz * s, u = hash(id, b.k + 10009); out.push(x, z, yOf(x, z), dx, dz, (yOf(x + dx * 1.5, z + dz * 1.5) - yOf(x - dx * 1.5, z - dz * 1.5)) / 3, key / full, u < 0.55 ? 0 : u < 0.94 ? 1 : 2); }
  return out;
}
