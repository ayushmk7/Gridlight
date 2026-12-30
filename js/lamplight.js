// Light of the fixed lamps in stations and tunnels, worked out once in the worker instead of for every pixel: lamps with shade behind columns, beams and platform edges, what floor, walls and ceiling give back, dark corners.
//   bake(P): puts P.light = { data, depth } on a plan of js/stationplan.js, js/trackplan.js or js/tubes.js and z.light on its zones.   LAMPLIGHT_GLSL: vec3 -> irradiance
// Lamps and columns repeat along a room, so a volume of half a bay x height x width is enough, one for all rooms of the same section. Per point the mean and the main direction of the light (RGBA half float).
import { KIND as K, PUT, BAY } from './stationplan.js';
export const NX = 12, NY = 20, PIT = 1.55; // points along half a bay and in height, close together under the ceiling; PIT: metres from a platform down to the track bed
const { abs, min, max, floor, round, sqrt, ceil, cos, sin, PI } = Math, RAYS = 240, POWER = 9.6, SOLID = new Set([K.tile, K.platform, K.terrazzo, K.ceiling, K.paint, K.bed, K.room, K.concrete, K.iron, K.rock, K.wood, K.step]);
const GIVES = { [K.tile]: 0.55, [K.platform]: 0.3, [K.terrazzo]: 0.3, [K.ceiling]: 0.42, [K.bed]: 0.07, [K.room]: 0.1, [K.concrete]: 0.25, [K.iron]: 0.07, [K.rock]: 0.1 };
const WAYS = Array.from({ length: RAYS }, (_, i) => { const y = 1 - (2 * i + 1) / RAYS, r = sqrt(1 - y * y), a = 0.5 + i * PI * (3 - sqrt(5)); return [r * cos(a), y, r * sin(a)]; });

export const LAMPLIGHT_GLSL = `
uniform highp sampler3D uLight;
float lamplight(vec3 p, vec3 n, vec4 box, vec4 lat, float y0, float y1, float at) { // at: first layer * 256 + layers, below 0: with a track bed. lat: bay, -, phase, -
  float x = abs(mod(p.x - lat.z + lat.x * 0.5, lat.x) - lat.x * 0.5), side = mod(p.x - lat.z + lat.x * 0.5, lat.x) < lat.x * 0.5 ? -1.0 : 1.0, d = y1 - y0 + (at < 0.0 ? ${PIT} : 0.0), first = floor(abs(at) / 256.0), many = floor(abs(at) - first * 256.0);
  vec3 t = vec3(x / lat.x * 2.0, sqrt(clamp((y1 - p.y) / d, 0.0, 1.0)), clamp((p.z - box.z) / (box.w - box.z), 0.0, 1.0));
  if (fract(abs(at)) > 0.25) { int b = int(clamp(floor(p.x / ${BAY}) + 24.0, 0.0, 47.0)); if (texelFetch(uLight, ivec3(b >> 2, int(t.z * 19.99), int(first + many)), 0)[b & 3] > 0.5) first += many + 1.0; } // no post here: the light without posts
  vec4 s = texture(uLight, vec3((t.xy * vec2(${NX - 1}.0, ${NY - 1}.0) + 0.5) / vec2(${NX}.0, ${NY}.0), (first + 0.5 + t.z * (many - 1.0)) / float(textureSize(uLight, 0).z)));
  float l = max(length(s.yzw), 1e-5), r = min(l / max(s.x, 1e-5), 1.0), a = (1.0 - r) / (1.0 + r), q = 0.5 + 0.5 * dot(n, vec3(s.y * side, s.zw)) / l; return s.x * (a + (1.0 - a) * (2.0 + 2.0 * r) * pow(max(q, 1e-4), 1.0 + 2.0 * r)); }`;
/** For what moves through the station the camera is in (js/trains.js): the baked light over its platforms, below 0 where there is none. w: world, from the render origin. The uniforms are written by js/underground.js */
export const STATION_GLSL = `${LAMPLIGHT_GLSL}
uniform mat4 uHall; uniform vec4 uRoom[3]; // from the world to the hall; box | floor, ceiling, light, on | bay, tube, phase
float baked(vec3 w, vec3 n) { vec3 p = (uHall * vec4(w, 1.0)).xyz; vec4 B = uRoom[0], C = uRoom[1]; if (C.w < 0.5 || p.x < B.x - 2.0 || p.x > B.y + 2.0 || p.z < B.z || p.z > B.w || p.y < C.x - ${PIT} || p.y > C.y) return -1.0; return lamplight(p, normalize(mat3(uHall) * n), B, uRoom[2], C.x, C.y, C.z); }`;
/** The same in JS, for the check and the bounce. */
export function lit(R, m, n) { const l = max(Math.hypot(R[m + 1], R[m + 2], R[m + 3]), 1e-5), r = min(l / max(R[m], 1e-5), 1), a = (1 - r) / (1 + r), q = 0.5 + 0.5 * (n[0] * R[m + 1] + n[1] * R[m + 2] + n[2] * R[m + 3]) / l; return R[m] * (a + (1 - a) * (2 + 2 * r) * max(q, 1e-4) ** (1 + 2 * r)); }

// What stands in rooms of one section, in the frame of the room: long things without end along x, short ones once every BAY, if most bays have them.
function things(P, zones) {
  const of = new Map(zones.map(i => [i, P.zones[i]])), all = new Map(), Z = P.zones[zones[0]], long = Z.box[1] - Z.box[0] < 1e3 ? zones.reduce((s, i) => s + P.zones[i].box[1] - P.zones[i].box[0], 0) : zones.length * (Z.bay === 3 ? 10 : BAY), D = P.draw;
  for (let k = 0; k < D.length; k += PUT) {
    const z = of.get(D[k + 9]); if (!z || !SOLID.has(D[k + 8])) continue; const c = cos(z.yaw), s = sin(z.yaw), dx = D[k] - z.x, dz = D[k + 2] - z.z, x = dx * c + dz * s, w = dz * c - dx * s, y = D[k + 1] - z.y - z.slope * x, turn = abs(sin(D[k + 6] - z.yaw)), hx = turn > 0.7 ? D[k + 5] : D[k + 3], hz = turn > 0.7 ? D[k + 3] : D[k + 5], hy = D[k + 4];
    if (turn > 0.1 && turn < 0.99 || max(min(hx, hy), min(hy, hz), min(hx, hz)) < 0.06) continue; // wires, rods
    const m = hx > BAY * 0.4 ? 0 : x - BAY * floor(x / BAY), key = [y * 10, w * 10, hy * 10, hz * 10, hx > BAY * 0.4 ? 99 : m * 10 + 0.13].map(round).join(), o = all.get(key), bay = floor(x / BAY); if (o) { o.n += 2 * hx; o.bays.add(bay); } else all.set(key, { n: 2 * hx, bays: new Set([bay]), x: m, hx: hx > BAY * 0.4 ? 0 : hx, y0: y - hy, y1: y + hy, z0: w - hz, z1: w + hz, gives: GIVES[D[k + 8]] ?? 0.2 });
  }
  return [...all.values()].filter(o => o.n > (o.hx ? 0.5 * long / BAY * 2 * o.hx : 0.8 * long));
}
// The posts of a platform stand in the middle of a bay, and some are left out beside stairs. Such a room gets its light twice, the second time without posts, and between the two one layer that says bay by bay (48) and across the room (20) where the nearest post is left out.
const post = o => o.hx && abs(o.x - BAY / 2) < 0.3;
function gaps(P, Z, zones) {
  const [x0, x1, zl, zr] = Z.box, rows = new Map(); if (x1 - x0 > 47 * BAY || !P.plats?.some(p => zones.includes(p.zone))) return null;
  for (const o of things(P, zones)) if (post(o) && o.y1 - o.y0 > 1.5) rows.set(round((o.z0 + o.z1) * 2) / 4, o.bays); const l = [...rows], m = new Float32Array(NX * NY * 4); let any = 0; if (!l.length) return null;
  for (let b = floor(x0 / BAY); b < x1 / BAY; b++) if (abs((b + 0.5) * BAY) < x1 - 0.3) for (let r = 0; r < NY; r++) { const z = zl + (r + 0.5) / NY * (zr - zl), near = l.reduce((a, c) => abs(c[0] - z) < abs(a[0] - z) ? c : a); if (!near[1].has(b)) any = m[(r * NX + (b + 24 >> 2)) * 4 + (b + 24 & 3)] = 1; }
  return any ? m : null;
}
function section(P, Z, zones, bare) {
  const all = things(P, zones).filter(o => !(bare && post(o))), pit = all.some(o => !o.hx && o.y1 < Z.y0 - 0.6), [zl, zr] = Z.box.slice(2), yb = Z.y0 - (pit ? PIT : 0), H = Z.y1 - yb, W = zr - zl, NZ = min(max(ceil(W / 0.3) + 1, 8), 80), N = NX * NY * NZ, R = new Float32Array(N * 4), half = Z.bay / 2, out = new Uint8Array(N);
  const boxes = all.filter(o => o.z1 > zl + 0.02 && o.z0 < zr - 0.02 && o.y1 > yb + 0.02 && o.y0 < Z.y1 - 0.02), B = boxes.length, yOf = j => Z.y1 - (j / (NY - 1)) ** 2 * H, zOf = k => zl + k / (NZ - 1) * W, xOf = i => Z.phase + i / (NX - 1) * half;
  let hitAt = -1, hitN = 0; // the nearest box on the way; hitN: 1 x, 2 y, 3 z
  function cast(x, y, z, dx, dy, dz, far) { hitAt = -1; for (let b = 0; b < B; b++) { const o = boxes[b]; let a = 1e-4, e = far, n = 0, t0 = (o.y0 - y) / dy, t1 = (o.y1 - y) / dy; if (t0 > t1) [t0, t1] = [t1, t0]; if (t0 > a) { a = t0; n = 2; } if (t1 < e) e = t1; if (a >= e) continue; t0 = (o.z0 - z) / dz; t1 = (o.z1 - z) / dz; if (t0 > t1) [t0, t1] = [t1, t0]; if (t0 > a) { a = t0; n = 3; } if (t1 < e) e = t1; if (a >= e) continue;
      if (o.hx) { const X0 = x + dx * a, X1 = x + dx * e, c0 = ceil((min(X0, X1) - o.x - o.hx) / BAY), c1 = floor((max(X0, X1) - o.x + o.hx) / BAY); if (c0 > c1) continue; const c = o.x + BAY * (dx > 0 ? c0 : c1); t0 = (c - o.hx - x) / dx; t1 = (c + o.hx - x) / dx; if (t0 > t1) [t0, t1] = [t1, t0]; if (t0 > a) { a = t0; n = 1; } if (t1 < e) e = t1; if (a >= e) continue; }
      if (n) { far = a; hitAt = b; hitN = n; } } return far; }
  const rows = Z.rows.filter(r => r < 700), reach = ceil(9 / Z.bay), at = (i, j, k) => ((k * NY + j) * NX + i) * 4;
  const shine = (x, y, z, R, m, wide = 0) => { // straight from the lamps: 5 or 11 looks at each tube, from all over a cell `wide` metres across, or thin posts leave blots
    for (const r of rows) for (let q = -reach; q <= reach; q++) { const c = Z.phase + q * Z.bay, mid = min(max(x, c - Z.tube), c + Z.tube), dy = Z.lampY - y, dz = r - z, dx = mid - x, l = dx * dx + dy * dy + dz * dz, v = sqrt(l + 1e-3), e = POWER * abs(dy) / v / (l + 0.35) / 4; if (e < 0.004) continue; let see = 0; const n = e > 0.03 ? 11 : 5;
      for (let g = 0; g < n; g++) { const t = (g + 0.5) / n * 2 - 1, X = x + (g * 0.618 % 1 - 0.5) * wide, U = min(max(z + (g * 0.382 % 1 - 0.5) * wide * 1.6, zl + 0.01), zr - 0.01); cast(X, y, U, c + t * Z.tube - X || 1e-6, dy || 1e-6, r - U || 1e-6, 0.985); if (hitAt < 0) see += e / n; } R[m] += see; R[m + 1] += see * dx / v; R[m + 2] += see * dy / v; R[m + 3] += see * dz / v; } };
  for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const x = xOf(i), y = min(yOf(j), Z.y1 - 0.01), z = min(max(zOf(k), zl + 0.01), zr - 0.01), m = at(i, j, k); if (boxes.some(o => y > o.y0 + 0.004 && y < o.y1 - 0.004 && z > o.z0 + 0.004 && z < o.z1 - 0.004 && (!o.hx || abs(((x - o.x + BAY / 2) % BAY + BAY) % BAY - BAY / 2) < o.hx))) { out[m / 4] = 1; continue; }
    shine(x, y, z, R, m, 0.21);
  }
  const mend = () => { // points inside things take the light of those round them, so that nothing dark leaks out
    for (let turn = 0, open = Uint8Array.from(out); turn < 8; turn++) { const next = Uint8Array.from(open); let left = 0; for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const m = at(i, j, k); if (!open[m / 4]) continue; let n = 0, s = [0, 0, 0, 0]; for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const I = i + a, J = j + b, L = k + c; if (I < 0 || J < 0 || L < 0 || I >= NX || J >= NY || L >= NZ) continue; const q = at(I, J, L); if (open[q / 4]) continue; n++; for (let g = 0; g < 4; g++) s[g] += R[q + g]; } if (n) { for (let g = 0; g < 4; g++) R[m + g] = s[g] / n; next[m / 4] = 0; } else left++; } open = next; if (!left) break; } };
  if (Z.out) { for (let m = 0; m < N; m++) R[m * 4] += 0.12; mend(); return { R, NZ, pit, boxes }; } // under the sky nothing throws the light back
  mend(); const D = R.slice(), S = new Float32Array(4), n = [0, 0, 0];
  const take = (x, y, z, D_ = D) => { let u = (((x - Z.phase + half) % Z.bay + Z.bay) % Z.bay - half), side = u < 0 ? -1 : 1; u = min(abs(u) / half, 1) * (NX - 1); const v = sqrt(min(max((Z.y1 - y) / H, 0), 1)) * (NY - 1), w = min(max((z - zl) / W, 0), 1) * (NZ - 1), i = min(u | 0, NX - 2), j = min(v | 0, NY - 2), k = min(w | 0, NZ - 2); S.fill(0); for (let c = 0; c < 8; c++) { const f = (c & 1 ? u - i : 1 - u + i) * (c & 2 ? v - j : 1 - v + j) * (c & 4 ? w - k : 1 - w + k), m = at(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2)); for (let g = 0; g < 4; g++) S[g] += f * D_[m + g]; } S[1] *= side; return S; };
  // One bounce: from every second point 240 looks, turned a little from point to point, or the bright spots over the lamps leave blots, at floor, walls, ceiling and what stands there; the later bounces are taken as a share more, less in narrow passages and road tunnels: set by eye to the brightness of before
  const from = (i, j, k, sum) => { const x = xOf(i), y = min(yOf(j), Z.y1 - 0.02), z = min(max(zOf(k), zl + 0.02), zr - 0.02); sum.fill(0); const c = cos(i * 2.4 + j * 1.1 + k), s = sin(i * 2.4 + j * 1.1 + k); for (const [u, dy, w] of WAYS) { const dx = u * c - w * s, dz = u * s + w * c, ty = ((dy > 0 ? Z.y1 : yb) - y) / dy, tz = ((dz > 0 ? zr : zl) - z) / dz, wall = min(ty, tz), t = cast(x, y, z, dx, dy, dz, wall); let gives; n[0] = n[1] = n[2] = 0; if (hitAt >= 0) { gives = boxes[hitAt].gives; n[hitN - 1] = -Math.sign([dx, dy, dz][hitN - 1]); } else if (ty < tz) { gives = dy > 0 ? 0.42 : pit ? 0.07 : 0.3; n[1] = -Math.sign(dy); } else { gives = 0.5; n[2] = -Math.sign(dz); }
      const e = gives * min(4, lit(take(x + dx * t + n[0] * 0.05, y + dy * t + n[1] * 0.05, z + dz * t + n[2] * 0.05), 0, n)) * (P.road ? 0.95 : min(1.8, 0.2 * W)) / RAYS; sum[0] += e; sum[1] += e * dx; sum[2] += e * dy; sum[3] += e * dz; } };
  const G = new Float32Array(N * 4), sum = new Float32Array(4), I = [3, 2, 2], some = (n, s) => [...Array(ceil((n - 1) / s) + 1).keys()].map(i => min(i * s, n - 1));
  for (const k of some(NZ, I[2])) for (const j of some(NY, I[1])) for (const i of some(NX, I[0])) { const m = at(i, j, k); if (!out[m / 4]) { from(i, j, k, sum); G.set(sum, m); } }
  for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { if (!(i % I[0] || j % I[1] || k % I[2])) continue; const m = at(i, j, k), a = i - i % I[0], b = j - j % I[1], c = k - k % I[2]; let all = 0; sum.fill(0);
    for (let q = 0; q < 8; q++) { const x = min(a + (q & 1) * I[0], NX - 1), y = min(b + (q >> 1 & 1) * I[1], NY - 1), z = min(c + (q >> 2) * I[2], NZ - 1), p = at(x, y, z), f = out[p / 4] ? 0 : max(1 - abs(x - i) / I[0], 0.001) * max(1 - abs(y - j) / I[1], 0.001) * max(1 - abs(z - k) / I[2], 0.001); all += f; for (let g = 0; g < 4; g++) sum[g] += f * G[p + g]; } if (all && !(i === NX - 1 && !(j % I[1] || k % I[2]) && !out[m / 4])) for (let g = 0; g < 4; g++) G[m + g] = sum[g] / all; }
  R.set(D); /* in a tunnel also what comes from lamps further on and from stations */ for (let m = 0; m < N * 4; m++) R[m] += G[m] + (m & 3 || P.road ? 0 : P.track ? 0.24 : 0.08); mend(); return { R, NZ, pit, boxes, Z, take, shine, read: (x, y, z) => take(x, y, z, R) };
}
// Low, narrow rooms lie closer to their lamps and between brighter walls: a street stair was up to 40 % brighter than the one beside it. The floor gets no more than in a stair of 1.8 by 3 m, or a passage of 3.8 m.
function even(s) {
  if (!s.read) return; const Z = s.Z, W = Z.box[3] - Z.box[2]; if (W > 3.4) return; let e = 0; for (let i = 0; i < 12; i++) for (let j = 0; j < 5; j++) e += lit(s.read(Z.bay * i / 12, Z.y0 + 0.05, Z.box[2] + (j + 0.5) / 5 * W), 0, [0, 1, 0]) / 60;
  const most = Z.hole ? 2.4 : Z.slope ? 2.6 : 1.3, k = most / e; if (k < 1) for (let m = 0; m < s.R.length; m++) s.R[m] *= k;
}
const half = new Float32Array(1), bits = new Uint32Array(half.buffer), toHalf = v => { half[0] = v; const b = bits[0], s = b >>> 16 & 0x8000, e = (b >>> 23 & 255) - 112, m = b >>> 13 & 1023; return e <= 0 ? s : e > 30 ? s | 0x7bff : s | e << 10 | m; };
const kept = new Map(); // sections worked out before, by all that decides them
export function bake(P, keep) {
  // side by side the tracks draw apart little by little: half a metre of width is one section, stretched to fit
  const by = new Map(); P.zones.forEach((z, i) => { const k = [...[z.box[2], z.box[3]].map(v => P.track ? round(v * 2) : round(v * 50)), ...[z.y0, z.y1, z.lampY, z.bay, z.tube, z.phase % z.bay].map(v => round(v * 50)), ...z.rows.map(r => P.track ? r > (z.box[2] + z.box[3]) / 2 : round(r * 50)), +z.out].join() + (!P.track && !P.road && z.box[1] - z.box[0] > 40 ? ' ' + i : ''); by.has(k) ? by.get(k).push(i) : by.set(k, [i]); });
  const parts = []; let depth = 0; for (const [k, l] of by) { const Z = P.zones[l[0]]; let s; if (P.track || P.road) { s = kept.get(k); if (!s) { s = section(P, Z, l); if (kept.size > 40) kept.delete(kept.keys().next().value); kept.set(k, s); } } else { s = section(P, Z, l); if (s.gaps = gaps(P, Z, l)) s.bare = section(P, Z, l, true); even(s); } for (const i of l) P.zones[i].light = (depth * 256 + s.NZ + (s.gaps ? 0.5 : 0)) * (s.pit ? -1 : 1); depth += s.gaps ? 2 * s.NZ + 1 : s.NZ; parts.push(s); }
  const data = new Uint16Array(depth * NX * NY * 4); let o = 0; for (const s of parts) for (const l of s.gaps ? [s.R, s.gaps, s.bare.R] : [s.R]) for (const v of l) data[o++] = toHalf(v); P.light = { data, depth }; if (keep) P.light.parts = parts; return P;
}
