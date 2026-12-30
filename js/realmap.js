// The maps of the city, page side: pictures from the worker (js/mapwork.js), names, search, the layers and the way on foot. minimap.js and bigmap.js draw with it.
// ctx.cityMap = { ready, bounds, min, max, ground(g, view), names(view, more), find(text, from), placeName(x, z, hood), layers(add), walk(from, to), way, trail(g, view), stats }
//   view = { x, z, k, w, h, phi, dpr }: middle, CSS pixels a metre, CSS size, how far the world is turned on the screen (0: -z up), device pixels a CSS pixel. g is in metres.
import { project } from './geo.js';
import { PART, SIDE, crossed, pretty } from './mapwork.js';

const { min, max, hypot, floor, round, sin, cos } = Math, S = SIDE + 2, TOP = 64, KEEP = 80, BOROUGH = ['', 'Manhattan', 'Bronx', 'Brooklyn', 'Queens', 'Staten Island']; // KEEP pictures of 1.06 MB: 85 MB
// Ground without a named street within 90 m, as strips: name, from x, z to x, z, metres to either side. Water beside them keeps its own name
const GROUNDS = [['Liberty Island', -666, 9095, -666, 9095, 260], ['Ellis Island', -900, 7980, -900, 7980, 330], ['Roosevelt Island', 2247, -101, 2470, -3108, 200], ['Coney Island Boardwalk', 8802, 18718, 11442, 16910, 250], ['Flushing Meadows', 11014, -4633, 11786, -3728, 500], ['LaGuardia Airport', 6887, -5235, 8723, -6614, 1100], ['LaGuardia Airport', 6887, -5235, 7015, -7361, 350], ['Kennedy Airport', 22081, 5042, 22175, 1329, 1900]];
// What the city's files have no name for, by position. b borough, w water, p park, l landmark
const PLACES = `b|Manhattan|40.7790,-73.9720;b|The Bronx|40.8500,-73.8800;b|Brooklyn|40.6450,-73.9480;b|Queens|40.7150,-73.8150;b|Staten Island|40.5800,-74.1500
w|Hudson River|40.7700,-74.0100;w|Hudson River|40.8600,-73.9480;w|East River|40.7180,-73.9695;w|East River|40.7455,-73.9650;w|East River|40.7990,-73.9150;w|Harlem River|40.8380,-73.9320;w|Upper Bay|40.6650,-74.0480;w|Lower Bay|40.5450,-74.0700;w|The Narrows|40.6070,-74.0440;w|Jamaica Bay|40.6120,-73.8500;w|Long Island Sound|40.8420,-73.7650;w|Atlantic Ocean|40.5450,-73.9000;w|Kill Van Kull|40.6478,-74.1100;w|Arthur Kill|40.5600,-74.2230;w|Newtown Creek|40.7330,-73.9420;w|Flushing Bay|40.7690,-73.8540
p|Central Park|40.7825,-73.9655;p|Prospect Park|40.6602,-73.9690;p|Flushing Meadows|40.7360,-73.8420;p|Van Cortlandt Park|40.8972,-73.8867;p|Pelham Bay Park|40.8656,-73.8080;p|Riverside Park|40.8010,-73.9725;p|Bryant Park|40.7536,-73.9832;p|The Battery|40.7033,-74.0170;p|Governors Island|40.6895,-74.0168;p|Forest Park|40.7010,-73.8520;p|Alley Pond Park|40.7460,-73.7440;p|Marine Park|40.5960,-73.9230;p|Fort Greene Park|40.6912,-73.9755;p|McCarren Park|40.7206,-73.9515;p|Randalls Island|40.7930,-73.9220;p|Roosevelt Island|40.7615,-73.9500;p|Green-Wood Cemetery|40.6580,-73.9940;p|Freshkills Park|40.5770,-74.1870;p|The Greenbelt|40.5880,-74.1390;p|Great Kills Park|40.5480,-74.1270;p|Crotona Park|40.8390,-73.8950;p|Inwood Hill Park|40.8720,-73.9250;p|Jamaica Bay Wildlife Refuge|40.6170,-73.8250;p|Clove Lakes Park|40.6190,-74.1130;p|Conference House Park|40.5010,-74.2520;p|Washington Square|40.7308,-73.9973;p|Union Square|40.7359,-73.9906;p|Rockaway Beach|40.5800,-73.8370;p|Coney Island Beach|40.5722,-73.9800
l|Times Square|40.7580,-73.9855;l|Empire State Building|40.7484,-73.9857;l|Chrysler Building|40.7516,-73.9755;l|Grand Central Terminal|40.7527,-73.9772;l|Penn Station|40.7506,-73.9935;l|Rockefeller Center|40.7587,-73.9787;l|One World Trade Center|40.7127,-74.0134;l|Flatiron Building|40.7411,-73.9897;l|City Hall|40.7128,-74.0060;l|Statue of Liberty|40.6892,-74.0445;l|Ellis Island|40.6995,-74.0396;l|United Nations|40.7489,-73.9680;l|Metropolitan Museum of Art|40.7794,-73.9632;l|Museum of Natural History|40.7813,-73.9740;l|Lincoln Center|40.7725,-73.9835;l|Columbia University|40.8075,-73.9626;l|Apollo Theater|40.8100,-73.9500;l|Columbus Circle|40.7681,-73.9819;l|Stock Exchange|40.7069,-74.0113;l|Whitehall Ferry Terminal|40.7012,-74.0131;l|The Cloisters|40.8649,-73.9317;l|Yankee Stadium|40.8296,-73.9262;l|Bronx Zoo|40.8506,-73.8770;l|New York Botanical Garden|40.8623,-73.8800;l|Unisphere|40.7464,-73.8451;l|LaGuardia Airport|40.7769,-73.8740;l|Kennedy Airport|40.6413,-73.7781;l|Brooklyn Museum|40.6712,-73.9636;l|Coney Island|40.5765,-73.9840;l|St George Ferry Terminal|40.6437,-74.0736;l|Snug Harbor|40.6437,-74.1027;l|Fort Wadsworth|40.6052,-74.0554`
  .split(/[;\n]\s*/).map(s => { const [type, name, at] = s.split('|'), p = project(...at.split(',').map(Number)); return { type, name, x: p.x, z: p.z }; });
const KIND = { n: 'neighbourhood', s: 'bridge', b: 'borough', w: 'water', p: 'park', l: 'landmark' }, INK = { n: '#ddcfae', s: '#ffe0ad', b: '#ffdca3', w: '#9cc4e4', p: '#bfe6b4', l: '#ffcfd8' }, SIZE = { n: 15, s: 13, b: 20, w: 14, p: 13, l: 13 };

// Search words: long and short forms count as one
const SHORT = { street: 'st', avenue: 'ave', av: 'ave', road: 'rd', place: 'pl', boulevard: 'blvd', parkway: 'pkwy', pky: 'pkwy', py: 'pkwy', expressway: 'expy', drive: 'dr', bridge: 'brg', br: 'brg', brdg: 'brg', tunnel: 'tunl', square: 'sq', terrace: 'ter', court: 'ct', lane: 'ln', west: 'w', east: 'e', north: 'n', south: 's', saint: 'st',
  first: '1', second: '2', third: '3', fourth: '4', fifth: '5', sixth: '6', seventh: '7', eighth: '8', ninth: '9', tenth: '10', eleventh: '11', twelfth: '12' };
const plain = t => t.toLowerCase().normalize('NFD').replace(/['’.\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1'), brief = t => plain(t).replace(/[a-z]+/g, w => SHORT[w] ?? w);
// How well one name answers: 0 not at all, 4 it is the name. hay: both forms of the name; 42 st is the name of W 42 St too.
const hay = t => { const a = plain(t), b = brief(t).replace(/^[ew] (?=\d)/, ''); return ` ${b} ${a === b ? '' : `| ${a} `}`; }, rater = (a, b) => { const words = [a, b].map(q => q.split(' ').map(w => ` ${w}`)); return h => h.startsWith(` ${b} |`) || h === ` ${b} ` || h.endsWith(`| ${a} `) || h.endsWith(`| ${b} `) ? 4 : h.startsWith(` ${b} `) || h.includes(`| ${a} `) ? 3 : words.some(q => q.every(w => h.includes(w))) ? (h.includes(` ${b} `) ? 2.5 : h.startsWith(` ${b}`) || h.includes(`| ${a}`) ? 2 : 1) : 0; };

export function install(ctx) {
  const pics = new Map(), wait = new Map(); let busy = 0, missing = [], clock = 0, asking = false; // pics: 'r/i/j' -> { pic, used }; wait: failed, not before this time
  const M = ctx.cityMap = { bounds: { x0: -10240, x1: 28000, z0: -21504, z1: 36864 }, min: 0.0135, max: 6, way: null, changed: () => {}, stats: { asked: 0, get pictures() { return pics.size; } }, get ready() { return !!ctx.graph; }, ground, names, find, placeName, layers, walk, trail };

  // ---- Pictures. The right size if it is there, else whatever coarser one is.
  function fetchNext() {
    while (busy < 2 && missing.length) {
      const [r, i, j] = missing.shift(), key = `${r}/${i}/${j}`; if (pics.has(key) || wait.get(key) > performance.now()) continue;
      busy++; M.stats.asked++; wait.set(key, Infinity); ctx.world.ask('map', { r, i, j }).then(pic => { wait.delete(key); pics.set(key, { pic, used: ++clock, top: r === TOP }); if (pics.size > KEEP) { let old, k; for (const [q, p] of pics) if (!p.top && !(old?.used <= p.used)) { old = p; k = q; } old.pic.close(); pics.delete(k); } M.changed(); }, () => wait.set(key, performance.now() + 3000)).finally(() => { busy--; fetchNext(); });
    }
  }
  function seen(v, r, f) { // the pictures of one size that the view touches
    const C = cos(v.phi), Q = sin(v.phi), W = v.w / 2 / v.k, H = v.h / 2 / v.k, X = W * Math.abs(C) + H * Math.abs(Q), Z = W * Math.abs(Q) + H * Math.abs(C), T = SIDE * r, D = T * (Math.abs(C) + Math.abs(Q)) / 2;
    for (let i = floor((v.x - X) / T); i * T < v.x + X; i++) for (let j = floor((v.z - Z) / T); j * T < v.z + Z; j++) { const x = (i + 0.5) * T - v.x, z = (j + 0.5) * T - v.z; if (Math.abs(x * C - z * Q) < W + D && Math.abs(x * Q + z * C) < H + D && (i + 1) * T > -60000 && i * T < 80000 && (j + 1) * T > -70000 && j * T < 86000) f(i, j, x * x + z * z); }
  }
  const lines = { x: 1e9, z: 0, R: 0, sets: [] }, hits = [], WIDE = [9, 17], INK_ = ['#4f5868', '#6d778b'];
  function streets(g, v) { // from the street graph, as mapwork.js draws them; found again when the view has moved on
    const G = ctx.graph; if (!G) return; const R = hypot(v.w, v.h) / 2 / v.k; if (hypot(v.x - lines.x, v.z - lines.z) + R > lines.R) {
      Object.assign(lines, { x: v.x, z: v.z, R: R * 1.5 + 60, sets: WIDE.map(() => new Path2D()) }); for (let n = G.near(v.x, v.z, lines.R, hits); n--;) { const e = hits[n], c = G.cls[e]; if (c === 4 || c > 4 && c < 9 || c === 12) continue; const p = lines.sets[+(G.lanes[e] >= 4)]; for (let q = G.p0[e]; q < G.p0[e + 1]; q++) p[q === G.p0[e] ? 'moveTo' : 'lineTo'](G.px[q], G.pz[q]); } }
    g.save(); g.lineJoin = g.lineCap = 'round'; lines.sets.forEach((p, i) => { g.strokeStyle = INK_[i]; g.lineWidth = WIDE[i]; g.stroke(p); }); g.restore();
  }
  function ground(g, v) {
    const r = min(TOP, max(0.25, 2 ** round(-Math.log2(v.k * min(v.dpr, 1.5))))), lack = [], show = [], now = performance.now(); g.imageSmoothingQuality = 'medium';
    const get = (r, i, j) => { const p = pics.get(`${r}/${i}/${j}`); if (p) { p.used = ++clock; show.push([r, i, j, p.pic]); } return p; };
    seen(v, r, (i, j, d) => { if (!get(r, i, j) && !(wait.get(`${r}/${i}/${j}`) > now)) lack.push([r, i, j, d]); });
    let whole = !lack.length; if (whole) seen(v, r, (i, j) => { if (!pics.has(`${r}/${i}/${j}`)) whole = false; });
    if (!whole) for (let q = r * 2; q <= TOP; q *= 2) seen(v, q, (i, j) => { if (!get(q, i, j) && q === TOP && !(wait.get(`${q}/${i}/${j}`) > now)) lack.push([q, i, j, -1]); });
    if (!whole && ctx.kindAt && ctx.kindAt(v.x, v.z) !== 4) { const R = (v.w + v.h) / v.k; g.fillStyle = '#2b313d'; g.fillRect(v.x - R, v.z - R, 2 * R, 2 * R); } // land, not the water both maps begin with
    show.sort((a, b) => b[0] - a[0]); let bare = !whole && v.k > 0.12; const roads = () => { bare = false; streets(g, v); };
    for (const [q, i, j, pic] of show) { if (bare && q === r) roads(); g.drawImage(pic, (i * SIDE - 1) * q, (j * SIDE - 1) * q, S * q, S * q); } if (bare) roads(); // the worker paints pictures only when the city itself is loaded: until then the streets are drawn here
    missing = lack.sort((a, b) => a[3] - b[3]); if (ctx.graph) fetchNext(); // only what this view lacks: what was asked for before and is out of sight now is forgotten
  }

  // ---- Neighbourhoods (data/places.json.gz) and the great crossings (js/crossings.js), when they are there
  const places = [...PLACES], fixed = new Set(PLACES.map(p => p.name)), ALSO = { triborough: 'Triborough Bridge', queensboro: 'Ed Koch Bridge', washington: 'GWB' }, no = { ids: new Set(), on: () => false }; let hoods = null, asked = false, great = no, spans3 = [];
  function more() {
    if (!spans3.length && ctx.crossings?.rows && ctx.graph) { spans3 = ctx.crossings.rows.map(r => [r.X, r.Z, r.dx, r.dz, r.R, min(r.right - r.left, 40)]); great = crossed(ctx.graph, spans3); ctx.crossings.rows.forEach(r => { const [name, part] = r.name.split(', '); places.push({ type: 's', name: r.name, short: name, first: !part || !places.some(p => p.short === name), also: ALSO[r.id], x: r.X, z: r.Z, a: Math.atan2(r.dz, r.dx), size: 2 * r.R }); }); I = null; }
    if (asked || !ctx.graph) return; asked = true; ctx.world.ask('mapplaces', {}).then(h => { hoods = h; for (const [name, b, x, z, size] of h.hoods) if (!fixed.has(name)) places.push({ type: 'n', name, b, x, z, size }); places.sort((p, q) => (q.type === 'n' && q.size || 0) - (p.type === 'n' && p.size || 0)); I = null; on.key = 'hoods'; M.changed(true); }, () => setTimeout(() => { asked = false; }, 3000));
  }
  function hoodAt(x, z) { // a double name: the nearer of the two
    const h = hoods; if (!h) return ''; if (!h.cells) { h.cells = new Uint8Array(h.grid.nx * h.grid.nz); for (let i = 0, n = 0; i < h.grid.runs.length; i += 2) h.cells.fill(h.grid.runs[i], n, n += h.grid.runs[i + 1]); }
    const { x0, z0, step, nx, nz } = h.grid, i = floor((x - x0) / step), j = floor((z - z0) / step), a = i < 0 || j < 0 || i >= nx || j >= nz ? 0 : h.cells[j * nx + i]; if (!a) return ''; const l = h.areas[a - 1].map(k => h.hoods[k]), own = l.filter(o => o[4]);
    return (own.length ? own : l).sort((p, q) => hypot(p[2] - x, p[3] - z) - hypot(q[2] - x, q[3] - z))[0][0];
  }

  // ---- Names come from the worker for a view and a half; until the next ones are here the old ones stay
  let shown = [], last = null; const on = {}, TURN = ['b', 's', 'w', 'n', 'p', 'l'];
  function names(v, extra = []) {
    more();
    const same = last && last.phi === v.phi && last.key === on.key && Math.abs(Math.log2(last.k / v.k)) < 0.25 && hypot(v.x - last.x, v.z - last.z) * v.k < min(v.w, v.h) * 0.25; if (same || asking || !ctx.graph) return shown;
    const { x, z, k, phi } = v, w = (v.w + 500) / k, h = (v.h + 500) / k, R = hypot(w, h) / 2, near = o => hypot(o.x - x, o.z - z) < R, from = { b: [0, 0.09], w: [0.02, 1.5], p: [0.045, 2.5], l: [0.13, 9], n: [0.045, 1.6], s: [0.025, 9] }, first = places.filter(p => k >= from[p.type][0] && k < from[p.type][1] && near(p) && (p.type === 'n' ? p.size * k > 40 : p.type !== 's' || p.size * k > 34 && (p.first || k > 0.15))).sort((p, q) => TURN.indexOf(p.type) - TURN.indexOf(q.type)).map(p => ({ text: p.type === 'b' ? p.name.toUpperCase() : p.short && k <= 0.15 ? p.short : p.name, x: p.x, z: p.z, a: p.a ?? -phi, size: SIZE[p.type], ink: INK[p.type], gap: p.type === 'b' ? 3 : p.type === 'n' ? 1 : 0 }));
    for (const o of extra) if (near(o)) first.push({ a: -phi, size: 12, ink: '#fff', ...o });
    asking = true; const key = on.key, C = Math.abs(cos(phi)), Q = Math.abs(sin(phi)); ctx.world.ask('mapnames', { x, z, k, w: w * C + h * Q, h: w * Q + h * C, first, spans: spans3 }).then(l => { shown = l; last = { x, z, k, phi, key }; M.changed(); }, () => {}).finally(() => { asking = false; }); return shown;
  }

  // ---- Where is this? The two nearest streets and the borough
  const list = []; function placeName(x, z, hood = false) { // hood: with the neighbourhood, "W 46th St & 7th Ave, Midtown, Manhattan"
    if (hood) more();
    const g = ctx.graph; if (!g) return ''; for (const R of [90, 500]) {
      const best = new Map(); for (let q = g.near(x, z, R, list); q--;) { const e = list[q], c = g.cls[e]; if (c > 7 || c === 4 || c === 6 || /^unnamed/i.test(g.names[g.name[e]])) continue; let d = 1e9, a = 0; for (let i = g.p0[e] + 1; i < g.p0[e + 1]; i++) { const ax = g.px[i - 1], az = g.pz[i - 1], dx = g.px[i] - ax, dz = g.pz[i] - az, s = min(1, max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); const q = hypot(x - ax - dx * s, z - az - dz * s); if (q < d) { d = q; a = Math.atan2(dz, dx); } } if (d < R && !(best.get(g.name[e])?.d <= d)) best.set(g.name[e], { d, e, a }); }
      const water = R > 90 && ctx.kindAt(x, z) === 4; if (water) break; const ground = R > 90 && GROUNDS.find(([, a, b, c, d, r]) => { const k = min(1, max(0, ((x - a) * (c - a) + (z - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2 || 1))); return hypot(x - a - (c - a) * k, z - b - (d - b) * k) < r; }); if (ground) return ground[0]; if (!best.size) continue; const all = [...best.values()].sort((p, q) => p.d - q.d), two = [all[0]], o = R > 90 ? null : all.find(o => Math.abs(sin(o.a - all[0].a)) > 0.35); if (o) two.push(o); return `${R > 90 ? 'Near ' : ''}${two.map(o => pretty(g.names[g.name[o.e]])).join(' & ')}, ${hood && hoodAt(x, z) ? `${hoodAt(x, z)}, ` : ''}${BOROUGH[g.borough[two[0].e]]}`;
    }
    const off = p => hypot(p.x - x, p.z - z), next = type => PLACES.filter(p => p.type === type).sort((a, b) => off(a) - off(b))[0]; let p = next('p'); if (ctx.kindAt(x, z) === 4 || off(p) > 1500) p = next('w'); if (off(p) < 6000) return p.name; p = [...PLACES].filter(p => p.type !== 'b').sort((a, b) => off(a) - off(b))[0]; return off(p) < 6000 ? `Near ${p.name}` : 'Outside the city'; // a park is there or not; the water off New Jersey is not in the data
  }

  // ---- Search: roads by name and borough, crossings, stations, places
  let I = null; function index() {
    const g = ctx.graph, n = g.names.length, first = new Uint32Array(n + 1), long = new Float32Array(n); for (let e = 0; e < g.m; e++) if (g.cls[e] !== 9 && g.cls[e] !== 8) { first[g.name[e] + 1]++; long[g.name[e]] += g.len[e]; }
    for (let i = 0; i < n; i++) first[i + 1] += first[i]; const next = first.slice(), edges = new Uint32Array(first[n]); for (let e = 0; e < g.m; e++) if (g.cls[e] !== 9 && g.cls[e] !== 8) edges[next[g.name[e]]++] = e;
    return I = { hays: g.names.map(hay), skip: g.names.map((n, i) => great.ids.has(i) || PART.test(n) && !/PATH/.test(n)), first, edges, long, places: places.map(p => hay(p.name) + (p.also ? `| ${plain(p.also)} | ${brief(p.also)} ` : '')) };
  }
  const roads = (text, most) => { const a = plain(text), b = brief(text), rate = rater(a, b), out = []; if (!b) return out; for (let i = 0; i < I.hays.length; i++) if (I.long[i] && !I.skip[i]) { const s = rate(I.hays[i]); if (s) out.push([i, s]); } return out.sort((p, q) => q[1] - p[1] || I.long[q[0]] - I.long[p[0]]).slice(0, most); };
  function crossings(A, B, from, out) {
    const g = ctx.graph, a = roads(A, 60), b = roads(B, 60), at = new Map(); if (!a.length || !b.length) return; for (const [id, s] of a) for (let q = I.first[id]; q < I.first[id + 1]; q++) for (const n of [g.a[I.edges[q]], g.b[I.edges[q]]]) if (!(at.get(n)?.[1] >= s)) at.set(n, [id, s]);
    const found = new Map(); for (const [id, s] of b) for (let q = I.first[id]; q < I.first[id + 1]; q++) { const e = I.edges[q]; for (const n of [g.a[e], g.b[e]]) { const o = at.get(n); if (!o || o[0] === id) continue; const name = `${pretty(g.names[o[0]])} & ${pretty(g.names[id])}, ${BOROUGH[g.borough[e]]}`, far = hypot(g.nx[n] - from.x, g.nz[n] - from.z), key = [o[0], id].sort().join() + g.borough[e], old = found.get(key); if (!old || far < old.far) found.set(key, { kind: 'crossing', id: n, name, x: g.nx[n], z: g.nz[n], far, score: (o[1] + s) / 2 }); } } // a divided avenue crosses twice: the nearer one
    out.push(...found.values());
  }
  function find(text, from) {
    const g = ctx.graph; if (!g) return []; more(); if (!I) index(); if (!plain(text)) return []; const out = [], parts = text.split(/\s*(?:[&@/,]|\band\b)\s*/i).filter(t => plain(t)), a = plain(text), b = brief(text), rate = rater(a, b);
    if (parts.length > 1) crossings(parts[0], parts[1], from, out);
    else {
      for (const [id, s] of roads(text, 30)) { const best = {}; for (let q = I.first[id]; q < I.first[id + 1]; q++) { const e = I.edges[q], m = g.p0[e] + g.p0[e + 1] - 1 >> 1, d = hypot(g.px[m] - from.x, g.pz[m] - from.z), o = best[g.borough[e]]; if (!o || d < o.far) best[g.borough[e]] = { far: d, x: g.px[m], z: g.pz[m] }; } for (const k in best) out.push({ kind: 'road', id, name: `${pretty(g.names[id])}, ${BOROUGH[k]}`, score: s, ...best[k] }); }
      const w = b.split(' '); if (w.length > 1 && !out.some(o => o.score > 1)) for (let i = 1; i < w.length; i++) crossings(w.slice(0, i).join(' '), w.slice(i).join(' '), from, out); // two roads with nothing between them
    }
    const l = I.places; places.forEach((p, i) => { const s = rate(l[i]); if (s && !out.some(o => o.name === p.name)) out.push({ kind: KIND[p.type], name: p.b ? `${p.name}, ${BOROUGH[p.b]}` : p.name, x: p.x, z: p.z, far: hypot(p.x - from.x, p.z - from.z), score: s + 0.6 }); });
    const net = T && ctx.transit?.net; if (net) for (const c of T.find(net, text, 8)) { const q = c.stations.map(i => net.stations[i]).map(q => [q, rate(hay(q.name))]).sort((p, q) => q[1] - p[1])[0][0]; out.push({ kind: 'station', id: q.i, name: q.name, // the part of it that was meant
        x: q.x, z: q.z, far: hypot(q.x - from.x, q.z - from.z), score: c.score + 1.3 }); }
    return out.sort((p, q) => q.score - p.score || p.far - q.far).slice(0, 14);
  }

  // ---- Layers: [name, on at first, there is something to draw, draw(g, view)]
  let T = null, rail = null, spans = null, cars = [], carsAt = 0; const HUE = ['#4fd1b5', '#ff8f6b', '#f4ef9a', '#e8a33d', '#86b8ff', '#ee86bd', '#9bd65c', '#cdbb9f', '#5fd0e6', '#e3e6ee', '#c08cff', '#8fa7c4']; // our own, one for each trunk
  function rails() {
    const net = ctx.transit?.net; if (!net || rail) return rail; const on = net.segs.map(() => new Set()), at = new Map(); for (const p of net.pats) for (const k of p.path) on[k >> 1].add(net.lines[p.line].trunk); rail = { sets: [], case: new Path2D() };
    net.segs.forEach((s, i) => { const l = [...on[i]].sort((a, b) => a - b); l.forEach((t, q) => { const wide = 2.6 + 2.6 * (l.length - 1 - q), k = `${wide}/${t}`; let o = at.get(k); if (!o) at.set(k, o = { wide, hue: HUE[t], sea: t === 11, path: new Path2D() }); s.pts.forEach((p, n) => o.path[n ? 'lineTo' : 'moveTo'](p[0], p[1])); }); }); // trunks that share a tunnel: a cord with a core
    rail.sets = [...at.values()].sort((a, b) => b.wide - a.wide); rail.stops = net.complexes.map(l => { const q = l.map(i => net.stations[i]); return { text: q.sort((a, b) => b.calls.length - a.calls.length)[0].name, x: q[0].x, z: q[0].z, big: l.length > 1 }; }); return rail;
  }
  function trains() { // ten times a second; the way of a pattern is made when first needed, some each time
    const t = ctx.transit, now = performance.now(); if (now - carsAt < 100) return cars; carsAt = now; cars = []; const pos = {}, p = {};
    for (const q of t.trains()) { const pat = t.net.pats[q.p]; if (!pat.way && performance.now() - now > 2) continue; t.pos(q, pos); if (pos.phase !== 1 && pos.phase !== 2) continue; T.pathAt(t.net, pat, pos.s, p); cars.push(p.x, p.z, t.net.lines[pat.line].trunk); } return cars;
  }
  const dots = (g, v, size, all) => { for (const [hue, l] of all) { const p = new Path2D(); for (const [x, z] of l) p.rect(x - size / v.k / 2, z - size / v.k / 2, size / v.k, size / v.k); g.lineWidth = 2.5 / v.k; g.strokeStyle = '#10141c'; g.fillStyle = hue; g.stroke(p); g.fill(p); } };
  const autos = (type, hue) => [() => ctx.cars.some(c => c.type === type), (g, v) => dots(g, v, 6, [[hue, ctx.cars.filter(c => c.type === type && c.x < 9e4).map(c => [c.x, c.z])]])];
  function layers(add) {
    const net = () => !!(T && ctx.transit?.net);
    add('Bridges and tunnels', true, () => !!ctx.graph, (g, v) => {
      if (!spans) { const G = ctx.graph; spans = [new Path2D(), new Path2D()]; for (let e = 0; e < G.m; e++) { const q = G.cls[e] === 4 ? 1 : G.cls[e] === 3 && /BRG|BRIDGE|XING/.test(G.names[G.name[e]]) ? 0 : -1; if (q >= 0) for (let i = G.p0[e]; i < G.p0[e + 1]; i++) spans[q][i === G.p0[e] ? 'moveTo' : 'lineTo'](G.px[i], G.pz[i]); } }
      g.lineCap = 'butt'; const far = v.k < 0.6; g.strokeStyle = far ? '#d9b678' : '#8a7f6a'; for (const [X, Z, dx, dz, R, wide] of spans3) { g.lineWidth = max(2.4 / v.k, wide); g.beginPath(); g.moveTo(X - dx * R, Z - dz * R); g.lineTo(X + dx * R, Z + dz * R); g.stroke(); } // from shore to shore, also where the survey ends in the river
      if (far) { g.lineWidth = max(2.4 / v.k, 6); g.strokeStyle = '#d9b678'; g.stroke(spans[0]); } g.lineWidth = 3 / v.k; g.strokeStyle = '#a9b4c9'; g.setLineDash([7 / v.k, 5 / v.k]); g.stroke(spans[1]); g.setLineDash([]);
    });
    add('Subway lines', true, net, (g, v) => { g.lineJoin = g.lineCap = 'round'; const f = (v.k < 0.05 ? 0.6 : 1) / v.k; for (const s of rails().sets) { if (s.sea) { g.setLineDash([2 / v.k, 6 / v.k]); } g.lineWidth = (s.wide + 1.8) * f; g.strokeStyle = 'rgb(16 20 28 / .8)'; if (!s.sea) g.stroke(s.path); g.lineWidth = s.wide * f; g.strokeStyle = s.hue; g.stroke(s.path); g.setLineDash([]); } });
    add('Stations', true, net, (g, v) => { if (v.k > 0.035) dots(g, v, v.k > 0.12 ? 7 : 4, [['#f3efe6', rails().stops.map(s => [s.x, s.z])]]); });
    add('Trains', true, net, (g, v) => { const by = new Map(), l = trains(); for (let i = 0; i < l.length; i += 3) { const h = HUE[l[i + 2]]; if (!by.has(h)) by.set(h, []); by.get(h).push([l[i], l[i + 1]]); } dots(g, v, v.k > 0.1 ? 9 : 5, by); });
    add('Buses', true, ...autos('bus', '#7fe0a0')); add('Cabs', true, ...autos('cab', '#ffd34d'));
    if (!T) import('./transit.js').then(m => { T = m; return m.attach(ctx); }).then(() => { on.key = 'net'; M.changed(); }).catch(e => { console.info('map: no trains for now', e.message); });
  }
  M.stops = v => rail && v.k > 0.14 ? rail.stops.filter(s => v.k > 0.3 || s.big) : []; M.renew = key => { on.key = key; };

  // ---- The way on foot, as [x, z, ...]; asked again when the goal changes or the hero is 80 m off it
  let goal = null, sent = 0, near = 0;
  function walk(from, to) {
    if (!to) { goal = M.way = null; return; } const now = performance.now(), w = M.way;
    if (w && goal === to) { let d = 1e9; for (let i = 0; i + 3 < w.length; i += 2) { const dx = w[i + 2] - w[i], dz = w[i + 3] - w[i + 1], s = min(1, max(0, ((from.x - w[i]) * dx + (from.z - w[i + 1]) * dz) / (dx * dx + dz * dz || 1))), q = hypot(from.x - w[i] - dx * s, from.z - w[i + 1] - dz * s); if (q < d) { d = q; near = i; } } if (d < 80) return; }
    if (now - sent < 2000 && goal === to || !ctx.graph) return; if (goal !== to) M.way = null; goal = to; sent = now;
    ctx.world.ask('route', { x: from.x, z: from.z, X: to.x, Z: to.z }).then(p => { if (goal !== to) return; near = 0; let l = 0; for (let i = 2; i < p.length; i += 2) l += hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); M.way = p; M.metres = l; M.changed(); }, () => {});
  }
  function trail(g, v, me) { // from the hero on, and only what is in view: dashes cost by their number
    const w = M.way; if (!w) return false; const R = hypot(v.w, v.h) / 2 / v.k + 50; g.setLineDash([2 / v.k, 7 / v.k]); g.lineCap = 'round'; g.lineWidth = 3.5 / v.k; g.beginPath(); let x = me.x, z = me.z, pen = false;
    for (let i = near + 2; i < w.length; i += 2) { const X = w[i], Z = w[i + 1], dx = X - x, dz = Z - z, s = min(1, max(0, ((v.x - x) * dx + (v.z - z) * dz) / (dx * dx + dz * dz || 1))); if (hypot(x + dx * s - v.x, z + dz * s - v.z) < R) { if (!pen) g.moveTo(x, z); g.lineTo(X, Z); pen = true; } else pen = false; x = X; z = Z; }
    g.stroke(); g.setLineDash([]); return true;
  }
}
