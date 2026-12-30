// The maps of the city, worker side (js/worker.js adds these kinds): pictures of the ground, street names for a view, the way on foot. The page side is js/realmap.js.
// No files of their own: up to 1 m a pixel the tiles, above that the street graph, and under all of it the 64 m cells of the base.
import { TILE, PER, decodeTile } from './worldfile.js';
export const SIDE = 512; // pixels of a picture, and one more on each side, so that no seams show

// ---- Names. The file has "W 42 ST", "BROOKLYN BRG"
const FULL = { BRG: 'Bridge', BR: 'Bridge', BRDG: 'Bridge', TUNL: 'Tunnel', XING: 'Crossing', PKWY: 'Parkway', PKY: 'Parkway', PY: 'Parkway', EXPY: 'Expressway', TRWY: 'Thruway', TER: 'Terrace', ESPL: 'Esplanade', BDWK: 'Boardwalk', PROM: 'Promenade', TPKE: 'Turnpike', PLZ: 'Plaza', PZ: 'Plaza', BCH: 'Beach', HWY: 'Highway', TRL: 'Trail', ALY: 'Alley', PED: 'Pedestrian', OPAS: 'Overpass', FDR: 'FDR', RFK: 'RFK', OF: 'of', THE: 'the', II: 'II', III: 'III' };
const ordinal = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
export const pretty = s => s.split(' ').map((w, i, all) => FULL[w] ?? (/^\d+$/.test(w) && /^(ST|AVE|RD|DR|PL|TER|CT|LN)$/.test(all[i + 1] ?? '') ? ordinal(+w) : (w.slice(0, 1) + w.slice(1).toLowerCase()).replace(/[-'][a-z](?=[a-z]{2})|(?<=^Mc)[a-z]/g, q => q.toUpperCase()))).join(' ');

const WATER = [0x17, 0x35, 0x4d], LAND = [0x2b, 0x31, 0x3d], TOWN = [0x4a, 0x48, 0x48], GREEN = [0x2c, 0x5f, 0x3b], AWAY = [0x22, 0x28, 0x33]; // AWAY: beyond the city
const AREA = { 0: '#2c5f3b', 1: '#17354d', 2: '#39714a', 3: '#4a5664', 4: '#a39670', 5: '#35543f', 6: '#27563a', 8: '#2b313d', 9: '#4b5f66', 10: '#3a86a8', 11: '#7a5e50', 12: '#353c48', 13: '#3c5f50' };
const WALK = { 0: '#3a414f', 1: '#444a55', 2: '#a39a80', 3: '#6b6250', 4: '#3f4653', 6: '#8d7a5c', 7: '#5a5a58' }, ROAD = { 3: '#3c4352', 5: '#434a59' }, SHADES = 9;
const roof = q => `hsl(34 ${8 + 10 * q}% ${32 + 42 * Math.sqrt(q)}%)`;

// The great crossings have one name each, from the page; the graph calls the same bridge several things. on: is this place on one of them; ids: the names of their roadways.
export function crossed(g, spans) {
  const on = (x, z, by = 45) => spans.some(([X, Z, dx, dz, R]) => Math.abs((x - X) * dx + (z - Z) * dz) < R + 60 && Math.abs((z - Z) * dx - (x - X) * dz) < by), ids = new Set(), l = [];
  for (const [X, Z, , , R] of spans) for (let i = g.near(X, Z, R, l); i--;) { const e = l[i], m = g.p0[e]; if (g.cls[e] === 3 && /(BRG|BRIDGE|XING)$/.test(g.names[g.name[e]]) && on(g.px[m], g.pz[m])) ids.add(g.name[e]); } return { on, ids };
}
export const PART = /\b(BR|BRG|BRDG|BRIDGE)\b.*\b(PATH|ENTRANCE|EXIT|RAMP|LEVEL|LVL|EN|ET|RP|RY|RD?WY)\b/, OWN = /\b(BRG|XING|BRIDGE)$/; // a part of a bridge; a bridge
export function mapKinds({ load, base, roads }) {
  const text = b => JSON.parse(new TextDecoder().decode(b)); let files = null, great = null; const kept = new Map(), breath = () => new Promise(r => setTimeout(r)); // willReadFrequently below: painted here and not in the GPU's process, where it would hold up the page's frames. breath: lets the city's own messages in
  // Polygons as one path for each colour, in metres from the tile's corner
  function paths(S, pick, from = 0, to = S.n) {
    const out = new Map();
    for (let k = from; k < to; k++) { const c = pick(k); if (c == null) continue; let p = out.get(c); if (!p) out.set(c, p = new Path2D()); for (let r = S.ring0[k]; r < S.ring0[k + 1]; r++) { for (let a = S.pt0[r], q = a; q < S.pt0[r + 1]; q++) p[q === a ? 'moveTo' : 'lineTo'](S.xz[q * 2] / PER, S.xz[q * 2 + 1] / PER); p.closePath(); } }
    return out;
  }
  async function tile(i, j) { // { flat: [[colour, path or null for all of it]], tall: path for each shade }; the last 48 are kept
    const name = `${i}_${j}`; if (!files.has(name)) return null; let t = kept.get(name); if (t) { kept.delete(name); kept.set(name, t); return t; }
    const d = await load(`w/${name}.bin.gz`, decodeTile); if (!d) return null; const { areas: A, buildings: B } = d, flat = [[d.cover ? AREA[1] : AREA[8], null]];
    for (let k = 0, e; k < A.n; k = e) { for (e = k + 1; e < A.n && A.kind[e] === A.kind[k];) e++; const c = AREA[A.kind[k]]; if (c) flat.push(...paths(A, () => c, k, e)); } // in painting order
    flat.push(...paths(d.walks, k => WALK[d.walks.kind[k] & 15]), ...paths(d.roads, k => d.roads.kind[k] & 16 ? '#8a7f6a' : ROAD[d.roads.kind[k] & 15] ?? '#5d6678'));
    const tall = paths(B, k => Math.min(SHADES - 1, Math.floor(Math.sqrt(Math.min(1, B.top[k] / 260)) * SHADES))); t = { flat, tall: Array.from({ length: SHADES }, (_, s) => tall.get(s)) };
    kept.set(name, t); if (kept.size > 48) kept.delete(kept.keys().next().value); await breath(); return t;
  }

  let shore = null; // { out, kind }: the land of the neighbours as a path in metres; the base's kinds without what it knows wrongly
  function shores(s) { const out = new Path2D(); for (const l of s) { let x = 0, z = 0; for (let i = 0; i < l.length; i += 2) out[i ? 'lineTo' : 'moveTo']((x += l[i]) * 10, (z += l[i + 1]) * 10); out.closePath(); }
    const b = base(), kind = b.kind.slice(), c = new OffscreenCanvas(b.nx, b.nz).getContext('2d', { willReadFrequently: true });
    c.setTransform(1 / 64, 0, 0, 1 / 64, -b.x0 / 64, -b.z0 / 64); c.fill(out); const d = c.getImageData(0, 0, b.nx, b.nz).data; for (let k = 0; k < kind.length; k++) if (kind[k] === 2 && d[k * 4 + 3] > 40) kind[k] = 0; // the base takes all beyond the border for water: there the census knows better
    return { out, kind }; }
  function under(c, x0, z0, r) { // the shores of the census, and over them the base where the city is surveyed: smooth shores out of its 64 m cells
    const S = SIDE + 2; c.fillStyle = AREA[1]; c.fillRect(0, 0, S, S); c.setTransform(1 / r, 0, 0, 1 / r, -x0 / r, -z0 / r); c.fillStyle = c.strokeStyle = `rgb(${AWAY})`; c.lineWidth = 40; c.fill(shore.out); c.stroke(shore.out); c.setTransform(1, 0, 0, 1, 0, 0);
    const b = base(), { nx, nz, cover } = b, kind = shore.kind; if (x0 > b.x0 + nx * 64 || z0 > b.z0 + nz * 64 || x0 + S * r < b.x0 || z0 + S * r < b.z0) return;
    const over = new OffscreenCanvas(S, S), o2 = over.getContext('2d', { willReadFrequently: true }), im = o2.createImageData(S, S), d = im.data, sharp = Math.max(1, 40 / r), clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;
    for (let y = 0, o = 0; y < S; y++) {
      const v = (z0 + (y + 0.5) * r - b.z0) / 64 - 0.5, j = Math.floor(v), f = v - j;
      for (let x = 0; x < S; x++, o += 4) {
        const u = (x0 + (x + 0.5) * r - b.x0) / 64 - 0.5, i = Math.floor(u), e = u - i; let wet = 0, park = 0, town = 0, sum = 0;
        for (let q = 0; q < 4; q++) { const X = i + (q & 1), Z = j + (q >> 1); if (X < 0 || Z < 0 || X >= nx || Z >= nz) continue; const k = Z * nx + X, W = (q & 1 ? e : 1 - e) * (q > 1 ? f : 1 - f), K = kind[k]; if (!K) continue; sum += W; if (K === 2) wet += W; else if (K === 3) park += W; town += cover[k] * W; }
        if (!sum) continue; wet /= sum; const dry = 1 - wet + 1e-6, a = clamp((wet - 0.5) * sharp + 0.5), p = clamp((park / sum / dry - 0.5) * sharp + 0.5), m = Math.min(1, town / sum / 130);
        for (let q = 0; q < 3; q++) { let l = LAND[q] + (TOWN[q] - LAND[q]) * m; l += (GREEN[q] - l) * p; d[o + q] = l + (WATER[q] - l) * a; } d[o + 3] = 255 * clamp((sum - 0.5) * sharp + 0.5);
      }
    }
    o2.putImageData(im, 0, 0); c.drawImage(over, 0, 0);
  }

  let big = null; // the wide roads and highways of the whole city, for the far pictures
  const line = (p, g, e) => { for (let q = g.p0[e]; q < g.p0[e + 1]; q++) p[q === g.p0[e] ? 'moveTo' : 'lineTo'](g.px[q], g.pz[q]); };
  const rank = (g, e) => { const c = g.cls[e]; return c === 4 || c === 12 ? -1 : c === 2 || c === 3 && g.lanes[e] > 1 && g.speed[e] > 30 ? 3 : g.lanes[e] >= 4 ? 2 : c > 4 && c < 9 ? 0 : 1; }; // 0 paths, 1 streets, 2 wide ones, 3 highways; -1 is under the ground
  const LOOK = ['#7d7763', '#4f5868', '#6d778b', '#98a0b2'], METRES = [3, 9, 17, 14];
  function lines(c, x0, z0, r) {
    const g = roads(), R = (SIDE + 2) * r / 2; let sets = big;
    if (r > 8) { if (!big) { sets = big = [null, null, new Path2D(), new Path2D()]; for (let e = 0; e < g.m; e++) { const k = rank(g, e); if (k > 1) line(big[k], g, e); } } }
    else { sets = METRES.map(() => new Path2D()); const l = [], n = g.near(x0 + R, z0 + R, R, l); for (let i = 0; i < n; i++) { const k = rank(g, l[i]); if (k > 0 || !k && r < 8) line(sets[k], g, l[i]); } }
    c.setTransform(1 / r, 0, 0, 1 / r, -x0 / r, -z0 / r); c.lineJoin = c.lineCap = 'round'; const thin = [0.7, r > 4 ? 0.7 : 1.1, r > 16 ? 0.7 : 1.4, r > 16 ? 1.3 : 2];
    sets.forEach((p, k) => { if (!p) return; c.strokeStyle = LOOK[k]; c.lineWidth = Math.max(METRES[k], thin[k] * r); c.stroke(p); });
  }

  // The way on foot: A* over the street graph. Every road may be used, but those without a pavement only if nothing else goes there.
  const COST = { 2: 10, 3: 2, 4: 20, 8: 1.3, 9: 8 }, cost1 = (g, e) => g.cls[e] === 3 && g.lanes[e] < 2 ? 1 : COST[g.cls[e]] ?? 1;
  function walk(g, x, z, X, Z) {
    const end = (x, z) => { const l = []; let best = -1, d = 1e9; for (let R = 150; best < 0 && R < 20000; R *= 3) for (let k = g.near(x, z, R, l); k--;) if (cost1(g, l[k]) < 1.5) for (const n of [g.a[l[k]], g.b[l[k]]]) { const q = Math.hypot(g.nx[n] - x, g.nz[n] - z); if (q < d) { d = q; best = n; } } return best; };
    const s = end(x, z), t = end(X, Z), none = new Float32Array([x, z, X, Z]); if (s < 0 || t < 0) return none;
    const cost = new Float32Array(g.n).fill(Infinity), by = new Int32Array(g.n).fill(-1), done = new Uint8Array(g.n), hk = [], hv = [], far = n => Math.hypot(g.nx[n] - g.nx[t], g.nz[n] - g.nz[t]); // hk, hv: a heap, keys and nodes
    const push = (k, v) => { let i = hk.length; while (i) { const p = i - 1 >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
    const pop = () => { const v = hv[0], k = hk.pop(), w = hv.pop(), n = hk.length; if (n) { let i = 0; for (let c = 1; c < n; c = 2 * i + 1) { if (c + 1 < n && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; } hk[i] = k; hv[i] = w; } return v; };
    cost[s] = 0; push(far(s), s);
    while (hk.length) { const n = pop(); if (n === t) break; if (done[n]) continue; done[n] = 1; for (let q = g.first[n]; q < g.first[n + 1]; q++) { const e = g.out[q], o = g.a[e] === n ? g.b[e] : g.a[e], c = cost[n] + g.len[e] * cost1(g, e); if (c < cost[o]) { cost[o] = c; by[o] = e; push(c + far(o), o); } } }
    if (cost[t] === Infinity) return none; const back = [[X, Z]];
    for (let n = t; ;) { const e = by[n]; if (n === s || e < 0) break; const l = []; for (let q = g.p0[e]; q < g.p0[e + 1]; q++) l.push([g.px[q], g.pz[q]]); if (g.b[e] === n) l.reverse(); back.push(...l); n = g.a[e] === n ? g.b[e] : g.a[e]; }
    back.push([x, z]); return Float32Array.from(back.reverse().flat());
  }

  let pen = null; const nice = [];
  return {
    // One picture: r metres a pixel, column i and row j of pictures SIDE * r metres wide.
    async map({ r, i, j }, list) {
      if (!base() || !roads()) throw new Error('not yet'); files ??= new Set((await load('index.json', text)).w); shore ??= shores((await load('places.json.gz', text)).shore);
      const S = SIDE + 2, x0 = (i * SIDE - 1) * r, z0 = (j * SIDE - 1) * r, c = new OffscreenCanvas(S, S).getContext('2d', { alpha: false, willReadFrequently: true }), all = [];
      if (r <= 1) for (let a = Math.floor(x0 / TILE); a * TILE < x0 + S * r; a++) for (let b = Math.floor(z0 / TILE); b * TILE < z0 + S * r; b++) all.push([a, b, await tile(a, b)]);
      if (!all.length || all.some(q => !q[2])) under(c, x0, z0, r); if (r > 1) lines(c, x0, z0, r);
      const have = all.filter(q => q[2]), at = (a, b) => c.setTransform(1 / r, 0, 0, 1 / r, (a * TILE - x0) / r, (b * TILE - z0) / r);
      for (const [a, b, t] of have) { at(a, b); for (const [colour, p] of t.flat) { c.fillStyle = colour; if (p) { c.fill(p); continue; } c.fillRect(0, 0, TILE, TILE); if (colour === AREA[1]) { c.save(); c.beginPath(); c.rect(0, 0, TILE, TILE); c.clip(); c.translate(-a * TILE, -b * TILE); c.fillStyle = `rgb(${AWAY})`; c.fill(shore.out); c.restore(); } } }
      for (let s = 0; s < SHADES; s++) { c.fillStyle = roof(((s + 0.5) / SHADES) ** 2); for (const [a, b, t] of have) if (t.tall[s]) { at(a, b); c.fill(t.tall[s]); } } // the low ones first; a house may stick out of its tile
      const pic = c.canvas.transferToImageBitmap(); list.push(pic); return pic;
    },
    // Names for a view of w * h metres round x, z at k pixels a metre. first: [{ text, x, z, a, size, ink, gap }], they choose their room first. Returned in the same form; a: the way the text runs, in the world.
    async mapnames({ x, z, k, w, h, first, spans }) {
      const g = roads(); if (!g) throw new Error('not yet'); if (great?.n !== spans.length) great = { n: spans.length, ...crossed(g, spans) }; pen ??= new OffscreenCanvas(1, 1).getContext('2d'); const out = [], room = new Map(), cellOf = (u, v) => u * 65536 + v;
      const fit = o => { // a text is a row of balls, so it may lie at any angle
        pen.font = `600 ${o.size}px "Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif`; const l = pen.measureText(o.text).width + (o.gap ?? 0) * o.text.length, R = o.size / 2 + 4, n = Math.max(1, Math.ceil(l / o.size)), C = Math.cos(o.a), S = Math.sin(o.a), at = [];
        for (let i = 0; i <= n; i++) { const s = (i / n - 0.5) * l; at.push([o.x * k + C * s, o.z * k + S * s]); }
        for (const [u, v] of at) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const b of room.get(cellOf(Math.floor(u / 40) + i, Math.floor(v / 40) + j)) ?? []) if (Math.hypot(b[0] - u, b[1] - v) < R + b[2]) return;
        for (const [u, v] of at) { const q = cellOf(Math.floor(u / 40), Math.floor(v / 40)); if (!room.has(q)) room.set(q, []); room.get(q).push([u, v, R]); } out.push(o);
      };
      first.forEach(fit);
      const from = [0.9, 0.33, 0.1, 0.03], cell = 2 ** Math.ceil(Math.log2(420 / k)), best = new Map(), l = [], n = k > from[3] ? g.near(x, z, Math.hypot(w, h) / 2, l) : 0;
      for (let i = 0; i < n; i++) { // for each street and each square of `cell` metres the edge nearest the square's middle: that choice does not hang on the view
        const e = l[i], c = rank(g, e); if (c < 0 || k < from[c] || g.cls[e] === 9 || g.cls[e] === 8 || great.ids.has(g.name[e]) || PART.test(g.names[g.name[e]])) continue; const m = g.p0[e] + g.p0[e + 1] >> 1, X = (g.px[m] + g.px[m - 1]) / 2, Z = (g.pz[m] + g.pz[m - 1]) / 2; if (Math.abs(X - x) > w / 2 || Math.abs(Z - z) > h / 2 || g.cls[e] === 3 && great.on(X, Z)) continue;
        const u = Math.floor(X / cell), v = Math.floor(Z / cell), own = OWN.test(g.names[g.name[e]]), q = own ? g.name[e] : `${g.name[e]},${u},${v}`, d = (own ? 0 : Math.hypot(X / cell - u - 0.5, Z / cell - v - 0.5)) - Math.min(g.len[e], 200) / cell, o = best.get(q); if (!o || d < o.d) best.set(q, { d, c, e, m, X, Z });
      }
      for (const { c, e, m, X, Z } of [...best.values()].sort((a, b) => b.c - a.c || g.width[b.e] - g.width[a.e] || a.e - b.e)) {
        const id = g.name[e], text = nice[id] ??= pretty(g.names[id]); if (!text || /^(Unnamed|Pedestrian|Driveway|Connector|Alley$)|\b(Et|En|Ramp|Exit|Wb|Eb|Nb|Sb)\b/.test(text)) continue;
        fit({ text, x: X, z: Z, a: Math.atan2(g.pz[m] - g.pz[m - 1], g.px[m] - g.px[m - 1]), size: c > 1 || k > 1.2 ? 13 : 12, ink: c === 3 ? '#e9d9b4' : '#f3efe6' }); if (out.length > 260) break;
      }
      return out;
    },
    async mapplaces() { const { hoods, areas, grid } = await load('places.json.gz', text); return { hoods, areas, grid }; }, // see tools/build-places.mjs
    async route({ x, z, X, Z }, list) { const g = roads(); if (!g) throw new Error('not yet'); const p = walk(g, x, z, X, Z); list.push(p.buffer); return p; }, // x, z, x, z, ...
  };
}
