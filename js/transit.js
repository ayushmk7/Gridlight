// Trains: the network file, where every train is at a moment, the way from one station to another, and a train that comes when you want it.
// Pure logic: no drawing, no DOM; the same file runs in node (tools/check-transit.mjs). Plan: plan/transit.md 4. Units: metres, seconds.
// Time `t` counts seconds from midnight of day 0; `weekday` 0 = Monday is the weekday of that day. Day -1 is yesterday, whose late trains still run.
const DAY = 86400, INF = 1e12, UP = 1.1, DOWN = 1.3, VMAX = 26, HEADWAY = 45, AHEAD = 240, FAR = 2500;
export const HOLD = 18, READY = [27, 40], SIGHT = { below: 250, open: 400 };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, ease = t => (t = clamp(t, 0, 1), t * t * (3 - 2 * t));
const ramp = t => { t = clamp(t, 0, 1); const e = 0.15, f = 1 / (1 - e); return t < e ? f * t * t / 2 / e : t > 1 - e ? 1 - f * (1 - t) ** 2 / 2 / e : f * (t - e / 2); };

// ---- The file: 'GLT1', number of sections, their lengths, then columns of varints (tools/build-transit.py, pack_net) ----------
export async function unzip(buffer) {
  let b = new Uint8Array(buffer);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'GLT1') throw new Error('not a transit file');
  const out = [], n = b[4]; let p = 5 + 4 * n;
  for (let i = 0; i < n; i++) { const l = b[5 + 4 * i] | b[6 + 4 * i] << 8 | b[7 + 4 * i] << 16 | b[8 + 4 * i] << 24; if (p + l > b.length) throw new Error('transit file cut short'); out.push(b.subarray(p, p += l)); }
  return out;
}
function reader(b) {
  let p = 0;
  const v = () => { let n = 0, m = 1, c; do { if (p >= b.length) throw new Error('transit file cut short'); c = b[p++]; n += (c & 127) * m; m *= 128; } while (c > 127); return n; };
  return { v, z: () => { const n = v(); return n % 2 ? -(n + 1) / 2 : n / 2; }, list: (n, f) => Array.from({ length: n }, f), end: () => p === b.length };
}
// A platform that bends: heading = that of its middle + k1 s + k2 s^2 + k3 s^3, s metres along it (net.curves, tools/build-transit.py). Kept as places every KNOT metres in the frame of the station, straight between them: tracks, boxes and
// drawing all use the same ones, so they meet. bend: from (x along the track, z beside it) to the frame, unbend: back
export const KNOT = 4.6;
function curveOf([a, b, c], half) {
  const h = half + 5, n = Math.ceil(h / KNOT) + 1, X = new Float64Array(2 * n + 1), Z = X.slice(), C = X.slice().fill(1), S = X.slice(), turn = s => (s = clamp(s, -h, h), s * (a + s * (b + s * c)));
  for (const e of [-1, 1]) for (let i = 1, x = 0, z = 0; i <= n; i++) { for (let j = 0; j < 8; j++) { const t = turn(e * (i - 1 + (j + 0.5) / 8) * KNOT); x += Math.cos(t) * e * KNOT / 8; z += Math.sin(t) * e * KNOT / 8; } const t = turn(e * i * KNOT); X[n + e * i] = x; Z[n + e * i] = z; C[n + e * i] = Math.cos(t); S[n + e * i] = Math.sin(t); }
  return { k: [a, b, c, h], n, X, Z, C, S };
}
export function bend(q, x, z, out) { const u = x / KNOT + q.n, i = clamp(Math.floor(u), 0, 2 * q.n - 1), t = u - i, m = clamp(t, 0, 1), c = q.C[i] + (q.C[i + 1] - q.C[i]) * m, s = q.S[i] + (q.S[i + 1] - q.S[i]) * m; out.x = q.X[i] + (q.X[i + 1] - q.X[i]) * t - z * s; out.z = q.Z[i] + (q.Z[i + 1] - q.Z[i]) * t + z * c; out.c = c; out.s = s; return out; }
const near_ = { x: 0, z: 0, c: 1, s: 0 };
export function unbend(q, X, Z, out) { let x = X, z = Z; const o = near_; for (let i = 0; i < 12; i++) { bend(q, x, z, o); const dx = X - o.x, dz = Z - o.z, u = clamp(Math.floor(x / KNOT) + q.n, 0, 2 * q.n - 1), r = (q.S[u + 1] * q.C[u] - q.C[u + 1] * q.S[u]) / KNOT, e = (dx * o.c + dz * o.s) / Math.max(0.3, 1 - r * z); x += e; z += dz * o.c - dx * o.s; if (Math.abs(e) < 1e-5) break; } out.x = x; out.z = z; return out; }
/** Heading of a station (or its plan's frame) at x along the track */
export const headingAt = (f, x) => f.curve ? f.yaw + (bend(f.curve, x, 0, near_), Math.atan2(near_.s, near_.c)) : f.yaw;
export const text = b => new TextDecoder().decode(b);

async function get(url, read) { // a refused request is tried again after 1, 2 and 4 s
  for (let wait = 1000; ; wait *= 2) try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return await read(r); } catch (e) { if (wait > 4000) throw e; await new Promise(f => setTimeout(f, wait)); }
}
/** The network as the game uses it: decode() gives the entrances where the city's lists have them, load() where they really stand in this city: moved onto a pavement by tools/build-stations.mjs, with their height `y`. */
export async function load(url) { // net.table: data/stations.json, for js/stationplan.js
  const [table, net] = await Promise.all([get(new URL('../stations.json', url), r => r.json()).catch(() => null), get(url, async r => decode(await r.arrayBuffer()))]), rows = table?.rows;
  if (rows?.length !== net.entrances.length) console.warn('data/stations.json is missing or belongs to another net: entrances stay at their listed places'); else { net.table = table; net.entrances.forEach((e, k) => { [e.x, e.z, e.yaw, e.length, e.width, e.y] = rows[k]; }); }
  return net;
}
export async function decode(buffer) {
  const [meta, names, st, geo, xs, zs, ys, pat, rn, tr, en, tf, wt] = await unzip(buffer), net = JSON.parse(text(meta)), g = reader(geo), X = reader(xs), Z = reader(zs), Y = reader(ys);
  if (net.v !== 1) throw new Error('transit file of another version');
  let last = [0, 0, 0]; const next = () => last = [last[0] + X.z(), last[1] + Z.z(), last[2] + Y.z()], point = q => [q[0] / 10, q[1] / 10, q[2] / 100];
  const nodes = g.list(g.v(), next);
  net.segs = g.list(g.v(), () => {
    const a = g.v(), b = g.v(), tracks = g.v(), m = g.v(); last = nodes[a];
    const pts = [point(nodes[a]), ...g.list(m, () => point(next())), point(nodes[b])], kind = [];
    while (kind.length < pts.length) { const k = g.v(); for (let n = g.v(); n--;) kind.push(k); }
    return { a, b, tracks, pts, kind };
  });
  const s = reader(st), list = text(names).split('\n'), n = list.length, col = f => s.list(n, f);
  const cx = col(s.v), node = col(s.v), yaw = col(s.v), half = col(s.v), structure = col(s.v), year = col(s.v), cars = col(s.v), irt = col(s.v), street = col(s.z);
  net.stations = list.map((l, i) => {
    const [id, name] = l.split('\t'), [x, z, y] = point(nodes[node[i]]), np = s.v(), nt = s.v();
    return { i, id, name, complex: cx[i], node: node[i], x, y, z, yaw: yaw[i] / 65536 * 2 * Math.PI, half: half[i] / 10, structure: net.structure[structure[i]], year: year[i], cars: cars[i], irt: !!irt[i], street: street[i] / 10,
      platforms: s.list(np, () => ({ z0: s.z() / 100, z1: s.z() / 100, dy: s.z() / 100 })), tracks: s.list(nt, () => ({ z: s.z() / 100, dy: s.z() / 100, way: s.v() - 1 })), entrances: [], calls: [], lines: [], curve: net.curves?.[id] && curveOf(net.curves[id], half[i] / 10) };
  });
  const P = reader(pat), R = reader(rn), T = reader(tr);
  net.pats = P.list(P.v(), () => {
    const line = P.v(), dir = P.v(), np = P.v(), nv = P.v(); let p = 0; const seg = P.list(np, () => p += P.z()), rev = P.list(np, P.v); p = 0;
    const st = P.list(nv, () => p += P.z()), via = st.map(station => { const c = P.v(); return { station, stops: !!(c & 1), express: c >> 1 & 1, track: c >> 2 }; });
    return { line, dir, path: seg.map((k, i) => k * 2 + rev[i]), via, at: via.map((v, i) => i).filter(i => via[i].stops), stops: via.filter(v => v.stops).map(v => v.station), legs: [],
      way: null, grid: null, live: null, mine: null, late: null, loose: null, boat: null, slack: 0, i: 0, runs: null, trips: null, least: null, most: null }; // all fields from the start: patterns of one shape keep the code of every frame compiled
  });
  net.pats.forEach((p, i) => {
    p.i = i; const n = R.v(), m = R.v(), raw = Array.from({ length: n }, () => new Int32Array(m));
    for (let c = 0; c < m; c++) for (let r = 0, q = 0; r < n; r++) raw[r][c] = q += R.z();
    // offsets from the trip's start: arrival and departure per stop
    p.runs = raw.map(l => { const o = new Int32Array(m + 1 + (m & 1)); let q = 0; for (let c = 0; c < m; c++) o[c + 1] = q += l[c] * 30; if (o.length > m + 1) o[m + 1] = q; return o.subarray(0, p.stops.length * 2); });
    p.trips = [0, 1, 2].map(() => { const k = T.v(); let q = 0; const start = Int32Array.from({ length: k }, () => (q += T.v()) * 30); return { start, run: Uint16Array.from({ length: k }, T.v) }; });
    p.least = Array.from({ length: p.stops.length * 2 }, (_, c) => Math.min(...p.runs.map(r => r[c] ?? r[c - 1]))); p.most = p.least.map((_, c) => Math.max(...p.runs.map(r => r[c] ?? r[c - 1]))); /* the ferry's runs end with the arrival */;
    p.stops.forEach((x, k) => { const q = net.stations[x]; q.calls.push([i, k]); if (!q.lines.includes(p.line)) q.lines.push(p.line); });
  });
  const e = reader(en), ne = e.v(), c = f => e.list(ne, f), es = c(e.v), ey = c(e.v), el = c(e.v), ew = c(e.v), ef = c(e.v); let x = 0, z = 0;
  net.entrances = c(() => ({ x: (x += e.z()) / 10, z: (z += e.z()) / 10 }));
  net.entrances.forEach((q, i) => { Object.assign(q, { i, station: es[i], yaw: ey[i] / 256 * 2 * Math.PI, length: el[i] / 10, width: ew[i] / 10, type: ef[i] >> 2, enter: !!(ef[i] & 2), surveyed: !!(ef[i] & 1) }); net.stations[es[i]].entrances.push(i); });
  // Waits at junctions and terminals (tools/signals.mjs): the trip gets a run of its own, with the same feed times and the seconds it waits longer
  net.off = []; if (wt) { const w = reader(wt), off = net.off; let i = 0, a = 0, sv = 0; for (let n = w.v(); n--;) { const d = w.v(), q = w.v(); if (d || q !== sv) a = 0; i += d; sv = q; a += w.v(); const late = {}; for (let m = w.v(); m--;) { const k = w.v(); late[k] = w.v() * 5; } const p = net.pats[i]; if (late[p.stops.length + 2]) off.push([p, sv, a]); delete late[p.stops.length + 2]; for (const _ in late) { wait(p, sv, a, late); break; } } if (!w.end()) throw new Error('transit file does not add up'); }
  // On foot between stations: the feed's own list, and three minutes inside a complex
  net.foot = net.stations.map(() => []); const f = reader(tf); for (let k = f.v(); k--;) { const a = f.v(); net.foot[a].push([f.v(), f.v()]); }
  const group = {}; for (const q of net.stations) (group[q.complex] ??= []).push(q.i); net.complexes = Object.values(group);
  for (const l of net.complexes) for (const a of l) for (const b of l) if (a !== b && !net.foot[a].some(q => q[0] === b)) net.foot[a].push([b, 180]);
  for (const [p, sv, a] of net.off) ((p.loose ??= [])[sv] ??= new Set()).add(a);
  return net;
}

/** Trip a of day kind sv waits longer. late: { stop: seconds after the time of the feed }, with n stops also n: the whole trip so much later, n + 1: leaves empty so much earlier. n + 2: it can still touch another (net.off, p.loose): it gives way in play (makeTransit, yield_). */
export function wait(p, sv, a, late) { const { run } = p.trips[sv]; p.runs.push(p.runs[run[a]]); (p.late ??= [])[run[a] = p.runs.length - 1] = late; p.slack = Math.max(p.slack ?? 0, Object.values(late).reduce((a, b) => a + b, 0)); }

/** data/transit/bus-<b|bx|m|q|si|x>.bin.gz: { routes, heads, names, stops: [{ x, z, name, shelter }], pats: [{ route, dir, head, stops, path, s, trips, slots }] }
 *  path: street edges as physicalid * 2, + 1 against the drawn direction; now and then two do not join (terminals, New Jersey): straight on.
 *  s: metres along the path per stop. trips[weekday, Saturday, Sunday]: starts in minutes. slots[(weekend ? 5 : 0) + min(4, hour / 5 | 0)]: seconds from the start per stop, the median of that time of day, or undefined. */
// Where a bus goes, as people say it: the timetable drops letters to fit its field, and puts the kind of service first (the number of the route says it already)
const WORDS = Object.fromEntries('U N-1:UNITED NATIONS-1|LTD:LIMITED|BKLN:BROOKLYN|BKLYN:BROOKLYN|DWNTWN:DOWNTOWN|MIDTWN:MIDTOWN|BWAY:BROADWAY|CTR:CENTER|CTY:CITY|PLZ:PLAZA|STA:STATION|HTS:HEIGHTS|WASH:WASHINGTON|WSHNGTN:WASHINGTON|WASHNGTN:WASHINGTON|KNGSBRIDGE:KINGSBRIDGE|INDEP:INDEPENDENCE|BCH:BEACH|CONEY ISL:CONEY ISLAND|GTE:GATE|CLOISTRS:CLOISTERS|MADISN:MADISON|MADSN:MADISON|AMSTRDM:AMSTERDAM|AMSTER:AMSTERDAM AV|MANHTTNVILLE:MANHATTANVILLE|MARINRS HBR:MARINERS HARBOR|ELTNGVLLE:ELTINGVILLE|ELTVLLE:ELTINGVILLE|TRANS CENTER:TRANSIT CENTER|F CAP:FR CAPODANNO|CAPADANNO:CAPODANNO|GFRDS:GIFFORDS LA|RCHMOND:RICHMOND|RCHMND:RICHMOND|RICH:RICHMOND|AR KILL:ARTHUR KILL|TERR:TERRACE|WDSWRTH:WADSWORTH|FRRY:FERRY|BLMINGDALE:BLOOMINGDALE|S I COLL:COLLEGE OF STATEN ISLAND|SI COLLEGE:COLLEGE OF STATEN ISLAND|SI MALL:STATEN ISLAND MALL|SHRE:SHORE|RDGE:RIDGE|WOODHAVN:WOODHAVEN|H HRDNG:HORACE HARDING|H HARDING:HORACE HARDING|ARLNGTON:ARLINGTON|ROOSVLT:ROOSEVELT|EXY:EXPWY|FLBSH:FLATBUSH|FLATLNDS:FLATLANDS|NVY YD:NAVY YARD|WLMSBRG:WILLIAMSBURG|WILLAMSBURG:WILLIAMSBURG|WILLAMSBRIDGE:WILLIAMSBRIDGE|WLIMSBRIDGE:WILLIAMSBRIDGE|BRDG:BRIDGE|NSTRND:NOSTRAND|NSTRAND:NOSTRAND|RGRS:ROGERS|CHRCH:CHURCH|BENSNHRST:BENSONHURST|CRK:CREEK|TWRS:TOWERS|TWR:TOWERS|TRMNT:TREMONT|THROGS FT SCHYLR:THROGS NECK FORT SCHUYLER|SCHUYLR:SCHUYLER|THROGS HARDING:THROGS NECK HARDING|180-BU:180-BURNSIDE|180-BURN:180-BURNSIDE|FRMS:FARMS|S BL:SOUTHERN BL|SOUTHRN:SOUTHERN|BRCKNR:BRUCKNER|MTRPLTN:METROPOLITAN|WSTCHSTR:WESTCHESTER|WESTCHTR:WESTCHESTER|EASTCHSTR:EASTCHESTER|SEDWICK:SEDGWICK|FORDHM:FORDHAM|YRKVLLE:YORKVILLE|WESTSIDE:WEST SIDE|CHLSEA:CHELSEA|LES:LOWER EAST SIDE|PA BUS TRM:PORT AUTHORITY BUS TERMINAL|ST NICH A:ST NICHOLAS AV|ST NICH:ST NICHOLAS|BAT PARK:BATTERY PARK|BATTERY PK:BATTERY PARK|BAT PK:BATTERY PARK|C I AV:CONEY ISLAND AV|LIJ:LONG ISLAND JEWISH'.split('|').map(q => q.split(':'))), SHORT = new RegExp(`(?<![\\w])(${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})(?![\\w])`, 'g');
export const headsign = t => { const w = s => s.replace(SHORT, k => WORDS[k]); return w(w(t.toUpperCase().replace(/\s+/g, ' ').trim().replace(/^\+?SELECT BUS( SERVICE)? |^(SBS|LIMITED|LTD|RUSH|SUPER EXPRESS) /, '').replace(/ CROSS ?TO?WN$| VI$| VIA H H$/, '').replace(/ VIA CROP$/, ' VIA CROPSEY AV').replace(/ GATES A$/, ' GATES AV').replace(/\bSTA\.? /g, 'STATION '))).replace(/-VIA /g, 'VIA ').replace(/ VIA /g, ' via '); };
export async function decodeBus(buffer) {
  const [meta, names, st, et, pt, ends, so, md, tr] = await unzip(buffer), bus = JSON.parse(text(meta)), S = reader(st), E = reader(et), P = reader(pt), N = reader(ends), D = reader(so), M = reader(md), T = reader(tr); if (bus.v !== 1) throw new Error('bus file of another version');
  bus.heads = bus.heads.map(headsign); bus.names = text(names).split('\n'); let x = 0, z = 0; bus.stops = S.list(S.v(), () => ({ x: (x += S.z()) / 5, z: (z += S.z()) / 5 })); for (const q of bus.stops) { const v = S.v(); q.name = v >> 1; q.shelter = !!(v & 1); }
  let e = 0; const edges = E.list(E.v(), () => (e += E.z()) * 2), paths = []; edges.forEach((v, i) => { edges[i] = v + E.v(); });
  bus.pats = P.list(P.v(), () => {
    const p = { route: P.v(), dir: P.v(), head: P.v() }, n = P.v(), old = P.v(); let k = 0, q = -1, m = 0; p.stops = N.list(n, () => k += N.z());
    if (old) p.path = paths[old - 1]; else paths.push(p.path = P.list(P.v(), () => edges[q += P.z() + 1]));
    p.s = D.list(n, () => (m += D.v()) * 2); p.trips = [0, 1, 2].map(() => { let t = 0; return T.list(T.v(), () => t += T.v()); });
    const mask = M.v(); p.slots = Array.from({ length: 10 }, (_, i) => { if (!(mask >> i & 1)) return undefined; let t = 0; return M.list(n, () => t += M.z() * 10); }); return p;
  });
  for (const r of [S, E, P, N, D, M, T]) if (!r.end()) throw new Error('bus file does not add up'); return bus;
}

// ---- The way of a pattern's trains ----------------------------------------------------------------------------------------
const runSide = (n, express) => n === 1 || n === 3 && express ? 0 : express || n === 2 ? 1.95 : (n - 1) * 1.95;
const lane = (z, n) => { const k = (z / 1.95 + n - 1) / 2; return Math.abs(k - Math.round(k)) < 0.03 && k > -0.1 && k < n - 0.9; }; // is this place one of the n tracks?
export function way(net, p) { // points with metres along (made once, when first needed), and the knots of the sideways place and the level
  if (p.way) return p.way;
  const pts = [], kind = [], wide = [], nodes = [];
  for (const k of p.path) { const g = net.segs[k >> 1], r = k & 1, n = g.pts.length; if (!pts.length) nodes.push([r ? g.b : g.a, 0]);
    for (let i = pts.length ? 1 : 0; i < n; i++) { const j = r ? n - 1 - i : i; pts.push(g.pts[j]); kind.push(g.kind[j]); if (i) wide.push(g.tracks); } nodes.push([r ? g.a : g.b, pts.length - 1]); }
  wide.push(wide.at(-1)); let j = 0; const at = [];
  for (const [node, i] of nodes) if (j < p.via.length && net.stations[p.via[j].station].node === node) at[j++] = i;
  if (j < p.via.length) throw new Error('a pattern misses its station ' + net.stations[p.via[j].station].name);
  // Along a platform the track is level and straight, or bends as the station does: the line of the station frame, 4 m beyond both ends
  { const d = [0]; for (let i = 1; i < pts.length; i++) d[i] = d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const P = [], K = [], W = [], mid = at.map(i => d[i]); let i = 0; const put = (at, k, w) => { P.push(at); K.push(k); W.push(w); };
    at.forEach((m, j) => {
      const q = net.stations[p.via[j].station], c = Math.cos(q.yaw), e = Math.sin(q.yaw), a = pts[Math.max(0, m - 1)], b = pts[Math.min(pts.length - 1, m + 1)], w = (b[0] - a[0]) * c + (b[1] - a[1]) * e > 0 ? 1 : -1;
      const before = Math.min(q.half + 4, j ? (mid[j] - mid[j - 1]) / 2 - 1 : q.curve ? 1e9 : 0), after = Math.min(q.half + 4, j + 1 < at.length ? (mid[j + 1] - mid[j]) / 2 - 1 : q.curve ? 1e9 : 0); // the end of a line in a bend: the track goes on under the whole train
      for (; d[i] < mid[j] - before - 2; i++) put(pts[i], kind[i], wide[i]);
      const on = (u, o = {}) => { if (q.curve) bend(q.curve, u * w, 0, o); else { o.x = u * w; o.z = 0; } return [q.x + o.x * c - o.z * e, q.z + o.x * e + o.z * c, q.y]; }, knots = q.curve ? Array.from({ length: Math.floor(q.half / KNOT) }, (_, k) => (k + 1) * KNOT) : [];
      if (before) { put(on(-before), kind[m], wide[Math.max(0, m - 1)]); for (const u of knots.toReversed()) if (u < before - 0.1) put(on(-u), kind[m], wide[Math.max(0, m - 1)]); } at[j] = P.length; put(on(0), kind[m], wide[m]); if (after) { for (const u of knots) if (u < after - 0.1) put(on(u), kind[m], wide[m]); put(on(after), kind[m], wide[m]); }
      while (i < pts.length && d[i] <= mid[j] + after + 2) i++;
    });
    pts.length = kind.length = wide.length = 0; for (let k = 0; k < P.length; k++) { pts.push(P[k]); kind.push(K[k]); wide.push(W[k]); } }
  const n = pts.length, s = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  for (let i = 0; i < n; i++) { let x = 0, z = 0; for (const k of [i, i + 1]) if (k > 0 && k < n) { const L = s[k] - s[k - 1] || 1; x += (pts[k][0] - pts[k - 1][0]) / L; z += (pts[k][1] - pts[k - 1][1]) / L; } const L = Math.hypot(x, z) || 1; nx[i] = -z / L; nz[i] = x / L; }
  for (const [j, i] of at.entries()) { const q = net.stations[p.via[j].station], w = nz[i] * Math.cos(q.yaw) - nx[i] * Math.sin(q.yaw) > 0 ? 1 : -1; for (const d of [-1, 1]) for (let k = i; k >= 0 && k < n && Math.abs(s[k] - s[i]) < q.half + 5; k += d) { const a = headingAt(q, (s[k] - s[i]) * w); nx[k] = -Math.sin(a) * w; nz[k] = Math.cos(a) * w; } }
  const T = p.via.map((v, j) => { const q = net.stations[v.station], t = q.tracks[v.track], i = at[j], w = nz[i] * Math.cos(q.yaw) - nx[i] * Math.sin(q.yaw) > 0 ? 1 : -1; return { s: s[i], side: t.z * w, dy: t.dy, hold: net.hold?.[q.id] ?? q.half + 8, way: w }; });
  const side = [[0, T[0].side]], level = [[0, T[0].dy]];
  for (let j = 0; j + 1 < T.length; j++) {
    const a = T[j], b = T[j + 1], L = b.s - a.s, h0 = Math.min(a.hold, L / 2 - 1), h1 = Math.min(b.hold, L / 2 - 1), r = Math.min(60, (L - h0 - h1) / 2), e = p.via[j].express | p.via[j + 1].express, from = a.s + h0 + r, to = b.s - h1 - r, mid = n => Math.abs(a.side - b.side) < 0.1 && lane(a.side, n) ? a.side : runSide(n, e); // who has the same track at both ends stays on it
    side.push([a.s + h0, a.side], [from, mid(wide[at[j]])]);
    for (let i = at[j] + 1; i < at[j + 1]; i++) if (wide[i] !== wide[i - 1]) { const u = Math.max(side.at(-1)[0], s[i] - 30), v = Math.min(to, s[i] + 30); if (v - u > 20) side.push([u, side.at(-1)[1]], [v, mid(wide[i])]); else side.at(-1)[1] = mid(wide[i]); }
    side.push([Math.max(to, side.at(-1)[0]), side.at(-1)[1]], [b.s - h1, b.side]); level.push([a.s + h0, a.dy], [b.s - h1, b.dy]);
  }
  side.push([s[n - 1] + 1, T.at(-1).side]); level.push([s[n - 1] + 1, T.at(-1).dy]);
  return p.way = { pts, kind, s, nx, nz, side, level, at: T, stop: p.at.map(j => T[j].s), length: s[n - 1], before: more(net, p, 0), after: more(net, p, 1) };
}
// Where a train ends but its line goes on: the busiest pattern that runs through on the same track, and where on its way this station is
function more(net, p, end) {
  const v = end ? p.via.at(-1) : p.via[0]; let best = null, size = 0; for (const q of net.pats) { if (q.dir !== p.dir || q === p) continue; const j = q.via.findIndex(o => o.station === v.station && o.track === v.track), n = q.trips[0].start.length + 1; if (j >= 0 && (end ? j < q.via.length - 1 : j > 0) && n > size) { best = { p: q, j }; size = n; } } return best;
}
const K = new Float64Array(3), knot = (l, f) => { // the value at K[0] of a list of [place, value], left in K[0]: V8 boxes a number that goes in or out of a function
  const s = K[0]; let i = 0, j = l.length - 1; while (j - i > 1) { const m = i + j >> 1; if (l[m][0] <= s) i = m; else j = m; } const a = l[i], b = l[i + 1]; if (a[1] === b[1]) { K[0] = a[1]; return; }
  K[0] = (s - a[0]) / Math.max(0.01, b[0] - a[0]); f(); K[0] = a[1] + (b[1] - a[1]) * K[0]; };
const ease_ = () => { K[0] = ease(K[0]); }, ramp_ = () => { K[0] = ramp(K[0]); };
export function pathAt(net, p, at, out = {}) { // rail place at `at` (null: at out.at, for callers in every frame); past the ends along the line that goes on there, or straight on
  if (at !== null) out.at = at; const s = out.at, w = p.way ?? way(net, p), o = s < 0 ? w.before : s > w.length ? w.after : null; if (o) { out.at = way(net, o.p).at[o.j].s + s - (s < 0 ? w.at[0] : w.at.at(-1)).s; return pathAt(net, o.p, null, out); }
  let i = 0, j = w.s.length - 1; while (j - i > 1) { const m = i + j >> 1; if (w.s[m] <= s) i = m; else j = m; }
  const a = w.pts[i], b = w.pts[i + 1], L = w.s[i + 1] - w.s[i] || 1, k = (s - w.s[i]) / L, m = k < 0 ? 0 : k > 1 ? 1 : k, c = s < 0 ? 0 : s > w.length ? w.length : s;
  K[0] = c; knot(w.side, ease_); const side = K[0]; K[0] = c; knot(w.level, ramp_);
  const nx = w.nx[i] + (w.nx[i + 1] - w.nx[i]) * m, nz = w.nz[i] + (w.nz[i + 1] - w.nz[i]) * m;
  out.x = a[0] + (b[0] - a[0]) * k + nx * side; out.z = a[1] + (b[1] - a[1]) * k + nz * side; out.y = a[2] + (b[2] - a[2]) * m + K[0];
  out.yaw = Math.atan2(-nx, nz); out.slope = (b[2] - a[2]) / L; out.kind = w.kind[m < 0.5 ? i : i + 1]; return out; // yaw: atan2(dz, dx) of the way ahead
}
const A = { at: -0 }, B = { at: -0 };
export function carAt(net, p, s, k, n, length, out = {}) { // car k of n (0 = first) of a train whose middle is at s: its middle and heading, from its two bogies
  const c = s + ((n - 1) / 2 - k) * length, g = length * 0.35; pathAt(net, p, c + g, A); pathAt(net, p, c - g, B);
  out.x = (A.x + B.x) / 2; out.y = (A.y + B.y) / 2; out.z = (A.z + B.z) / 2; out.yaw = Math.atan2(A.z - B.z, A.x - B.x); out.slope = (A.y - B.y) / (2 * g); out.kind = B.kind; return out;
}

// ---- Do two trains touch? Nearer than WIDE from middle to middle and less than HIGH between the rails ----
const GRID = 3, PAD = 225, WIDE = 3.0, HIGH = 3.7;
export function track(net, p) { // points every GRID metres along the way, PAD of them beyond each end
  if (p.grid) return p.grid; const L = way(net, p).length, n = Math.ceil(L / GRID) + 2 * PAD + 1, g = p.grid = { n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), c: new Float32Array(n), s: new Float32Array(n), half: net.lines[p.line].cars * net.lines[p.line].car / 2 }, o = { at: -0, x: -0, y: -0, z: -0, yaw: -0, slope: -0, kind: 0 };
  for (let i = 0; i < n; i++) { o.at = (i - PAD) * GRID; pathAt(net, p, null, o); g.x[i] = o.x; g.y[i] = o.y; g.z[i] = o.z; g.c[i] = Math.cos(o.yaw); g.s[i] = Math.sin(o.yaw); } return g;
}
export const spot = (g, s) => Math.max(0, Math.min(g.n - 1, Math.round(s / GRID) + PAD));
export function touch(A, sa, B, sb, room) { // do two trains with their middles at sa and sb touch, with `room` metres more at each end?
  const a1 = spot(A, sa + A.half + room), b0 = spot(B, sb - B.half - room), b1 = spot(B, sb + B.half + room);
  for (let i = spot(A, sa - A.half - room); i <= a1; i += 2) for (let j = b0; j <= b1;) {
    const dx = B.x[j] - A.x[i], dz = B.z[j] - A.z[i], d = Math.sqrt(dx * dx + dz * dz); if (d > 5) { j += Math.max(1, Math.floor((d - 5) / GRID)); continue; }
    if (Math.abs(dz * A.c[i] - dx * A.s[i]) < WIDE && Math.abs(dx * A.c[i] + dz * A.s[i]) < GRID + 0.3 && Math.abs(B.y[j] - A.y[i]) < HIGH) return true; j++; }
  return false;
}

// ---- When: the feed's times made drivable. A stop without a dwell gets 18 s out of the run after it; a leg that would need more than 26 m/s ends late and is made up at the next stop ----
const half = p => p.boat ? 20 : (1 / UP + 1 / DOWN) / 2, shortest = (L, k) => L >= VMAX * VMAX * k ? L / VMAX + VMAX * k : 2 * Math.sqrt(k * L);
const NONE = {};
export function legs(net, p, r) {
  if (p.legs[r]) return p.legs[r];
  p.boat ??= net.lines[p.line].id === 'SIF';
  const w = p.way ?? way(net, p), o = p.runs[r], n = p.stops.length, k = half(p), all = new Float64Array(3 * n), arr = all.subarray(0, n), dep = all.subarray(n, 2 * n), v = all.subarray(2 * n); // one buffer, not three: with 28,000 of them each big collection stood still for 20 ms
  const late = p.late?.[r] ?? NONE, off = late[n] ?? 0; arr[0] = p.boat ? -150 : off - 40; // it stands at its first platform before the start
  for (let i = 0; i < n; i++) {
    if (i === n - 1) { dep[i] = arr[i] + (p.boat ? 150 : 36 + (late[i] ?? 0) - (late[n + 1] ?? 0)); break; }
    const L = w.stop[i + 1] - w.stop[i], T = shortest(L, k); let d;
    for (const h of [18, 12, 8]) { d = Math.max(off + (i && o[2 * i + 1]), arr[i] + (i ? h : 0)); if (off + o[2 * i + 2] - d >= T) break; }
    d += late[i] ?? 0; dep[i] = d; arr[i + 1] = Math.max(off + o[2 * i + 2], d + T); const t = arr[i + 1] - d; v[i] = (t - Math.sqrt(Math.max(0, t * t - 4 * k * L))) / (2 * k);
  }
  const empty = (k, o, L) => { const q = net.stations[p.stops[k]], below = q.structure === 'Subway'; return p.boat ? 0 : o ? -(below ? 340 : 560) : below ? -(2 * q.half + 40) : Math.max(40, Math.min(560, L - 2 * q.half - 20)); }; // metres on the line side of the terminal, or beyond it (-)
  const yard = empty(0, w.before, w.stop[1] - w.stop[0]), back = empty(n - 1, w.after, w.stop[n - 1] - w.stop[n - 2]);
  return p.legs[r] = { arr, dep, v, yard, back, in: yard ? shortest(Math.abs(yard), k) : 0, out: back ? shortest(Math.abs(back), k) : 0 };
}
// At the ends of a line nothing appears or vanishes on a platform. The empty train comes from beyond the station (`yard` < 0, `in` seconds) and goes on beyond it (`back` < 0): along the line if it
// goes on there, or into the tail tunnel. Only where an open line ends does it come and go on the line side.
function move(up, down, out) { // K: L metres in T seconds, now u; leaves the metres gone at K[0]. Even acceleration, even speed, even braking
  const L = K[0], T = K[1], u = K[2];  const k = (1 / up + 1 / down) / 2, v = (T - Math.sqrt(Math.max(0, T * T - 4 * k * L))) / (2 * k), ta = v / up, tb = v / down;
  if (u < ta) { out.v = up * u; out.a = up; K[0] = up * u * u / 2; return; }
  if (u > T - tb) { const e = T - u; out.v = down * e; out.a = -down; K[0] = L - down * e * e / 2; return; }
  out.v = v; K[0] = v * ta / 2 + v * (u - ta);
}
// The same with a train already at speed v0: over D metres to a stand, never faster than v1
const dashTime = (D, v0, v1) => { const a = v1 > v0 ? UP : DOWN, d = D - Math.abs(v1 * v1 - v0 * v0) / 2 / a - v1 * v1 / 2 / DOWN; return d < 0 ? INF : Math.abs(v1 - v0) / a + v1 / DOWN + d / v1; };
function dashFor(D, v0, wanted) { // { D, v0, v1, T }: T as wanted, or as short as it can be
  let a = 0.5, b = VMAX; for (let i = 0; i < 40; i++) { const m = (a + b) / 2, a_ = m > v0 ? UP : DOWN; if (Math.abs(m * m - v0 * v0) / 2 / a_ + m * m / 2 / DOWN <= D) a = m; else b = m; }
  const top = a; let T = dashTime(D, v0, top); if (T < wanted) { let l = 0.5, h = top; for (let i = 0; i < 40; i++) { const m = (l + h) / 2; if (dashTime(D, v0, m) > wanted) l = m; else h = m; } return { D, v0, v1: h, T: dashTime(D, v0, h) }; }
  return { D, v0, v1: top, T };
}
function dash({ D, v0, v1, T }, e, out) {
  const a = v1 > v0 ? UP : -DOWN, t1 = (v1 - v0) / a, t3 = v1 / DOWN;
  if (e < t1) { out.a = a; out.v = v0 + a * e; return v0 * e + a * e * e / 2; } if (e > T - t3) { const r = T - e; out.a = -DOWN; out.v = DOWN * r; return D - DOWN * r * r / 2; } out.v = v1; return (v0 + v1) / 2 * t1 + v1 * (e - t1);
}
// A trip: { id, p: pattern, r: run, start: seconds, wait: stop it is held at }. Phase: 0 before its start, 1 at a platform, 2 moving, 3 finished
export function posOf(net, trip, t, out = {}) { // t null: at out.at, as in pathAt
  const p = net.pats[trip.p], q = p.legs[trip.r] ?? legs(net, p, trip.r), w = p.way ?? way(net, p), n = q.arr.length; let u = t === null ? out.at - trip.start : t - trip.start; /* two differences, not one of a chosen t: V8 would box that */ out.v = out.a = out.door = 0;
  if (trip.dash && u < q.arr[trip.dash.k] - 1e-6) { // called: it comes straight to stop k, from where nobody saw it
    const c = trip.dash, e = u - q.arr[c.k] + c.T; out.stop = Math.max(0, c.k - 1); out.empty = false; out.s = w.stop[c.k] - c.D; out.left = c.T - e; if (e < -0.01) { out.phase = 0; return out; }
    out.phase = 2; out.s += dash(c, Math.max(0, e), out); return out;
  }
  if (trip.wait != null && u < q.dep[trip.wait]) { out.stop = trip.wait; out.s = w.stop[trip.wait]; out.phase = 1; out.door = clamp((q.dep[trip.wait] - u - 1.5) / 1.2, 0, 1); out.left = q.dep[trip.wait] - u; return out; }
  out.empty = u < q.arr[0] || u > q.dep[n - 1];
  if (out.empty) {
    const early = u < q.arr[0], D = early ? q.yard : q.back, T = early ? q.in : q.out, e = early ? q.arr[0] - u : u - q.dep[n - 1]; out.stop = early ? 0 : n - 1; out.left = early ? e : 0;
    if (e >= T) { out.s = w.stop[out.stop] + (early ? D : -D); out.phase = early ? 0 : 3; return out; }
    K[0] = Math.abs(D); K[1] = T; K[2] = early ? T - e : e; move(UP, DOWN, out); const f = K[0], g = Math.sign(D) * (early ? Math.abs(D) - f : f); out.phase = 2; if (D > 0) { out.v = -out.v; out.a = -out.a; } out.s = early ? w.stop[0] + g : w.stop[n - 1] - g; return out;
  }
  let i = 0; if (u >= q.arr[1] - 1e-6) for (let b = n; b - i > 1;) { const m = i + b >> 1; if (q.arr[m] <= u + 1e-6) i = m; else b = m; } out.stop = i;
  if (u <= q.dep[i]) { out.s = w.stop[i]; out.phase = 1; out.left = q.dep[i] - u; out.door = clamp(Math.min(i ? (u - q.arr[i] - 0.8) / 1.2 : 1, (q.dep[i] - u - 1.5) / 1.2), 0, 1); return out; }
  u -= q.dep[i]; const T = q.arr[i + 1] - q.dep[i], c = p.boat ? 0.05 : 0; out.phase = 2; out.left = T - u; K[0] = w.stop[i + 1] - w.stop[i]; K[1] = T; K[2] = u; move(c || UP, c || DOWN, out); out.s = w.stop[i] + K[0];
  return out;
}

// ---- Stations by name and place ----------------------------------------------------------------------------------------------
const plain = t => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ').replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1').replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'av').replace(/\bave\b/g, 'av').replace(/\bsquare\b/g, 'sq').replace(/\bparkway\b/g, 'pkwy').replace(/\broad\b/g, 'rd').trim();
export function find(net, text, n = 8) { // complexes whose name holds every word typed; whole names and beginnings first
  const q = plain(text); if (!q) return []; const words = q.split(' ');
  return net.complexes.flatMap(l => { let best = 0; for (const i of l) { const m = ` ${plain(net.stations[i].name)}`; if (words.every(w => m.includes(' ' + w))) best = Math.max(best, m === ' ' + q ? 3 : m.startsWith(' ' + q) ? 2 : 1); } return best ? [{ stations: l, name: net.stations[l[0]].name, score: best, size: l.reduce((a, i) => a + net.stations[i].calls.length, 0) }] : []; })
    .sort((a, b) => b.score - a.score || b.size - a.size).slice(0, n);
}
export function nearest(net, x, z, n = 3) { // open entrances, one per station, nearest first
  const best = new Map(); for (const e of net.entrances) { if (!e.enter) continue; const d = Math.hypot(e.x - x, e.z - z); if (!(best.get(e.station)?.metres <= d)) best.set(e.station, { station: e.station, entrance: e.i, metres: d }); }
  return [...best.values()].sort((a, b) => a.metres - b.metres).slice(0, n);
}

// ---- The service of the days, and the search -----------------------------------------------------------------------------------
export const service = (weekday, d) => { const w = ((weekday + d) % 7 + 7) % 7; return w < 5 ? 0 : w - 4; };
// First trip of pattern p that leaves its stop k at `need` or later. Trips overtake each other: every start that could still be earlier is read.
export function depart(net, weekday, p, k, need, gone, cap = INF) {
  let best = cap, found = null; const lo = p.least[2 * k + 1], hi = p.most[2 * k + 1], d0 = Math.floor(need / DAY);
  for (let d = d0 - 1; d <= d0 + 7; d++) {
    if (d * DAY + lo >= best || found && d > d0 + 1) break;
    const { start, run } = p.trips[service(weekday, d)], from = need - hi - d * DAY; let a = 0, b = start.length; while (a < b) { const m = a + b >> 1; if (start[m] < from) a = m + 1; else b = m; }
    for (; a < start.length && d * DAY + start[a] + lo < best; a++) { const t = d * DAY + start[a] + p.runs[run[a]][2 * k + 1]; if (t >= need && t < best && !(gone && gone.has(`${p.i}:${d}:${a}`))) { best = t; found = { id: `${p.i}:${d}:${a}`, p: p.i, r: run[a], start: d * DAY + start[a] }; } }
  }
  return found;
}
/** RAPTOR over the exact timetable. from, to: station numbers; at: earliest moment on the platform; few: fewest changes instead of the earliest arrival; aboard: a trip the hero is on, with `next` its next stop. */
export function route(net, { from, to, at, weekday = 0, max = 8, few = false, aboard = null, change = 30 }) {
  const n = net.stations.length, best = new Float64Array(n).fill(INF), goal = new Set(to), labels = []; let prev = new Float64Array(n).fill(INF), marked = new Set();
  if (from.some(s => goal.has(s)) && !aboard) return { arrive: at, legs: [] };
  const walk = (now, lab) => { for (const s of [...marked]) for (const [d, w] of net.foot[s]) { const a = now[s] + w; if (a < best[d]) { now[d] = best[d] = a; lab[d] = { walk: s }; marked.add(d); } } };
  const first = {};
  if (aboard) { const p = net.pats[aboard.trip.p], q = legs(net, p, aboard.trip.r); for (let k = aboard.next; k < p.stops.length; k++) { const s = p.stops[k], a = aboard.trip.start + q.arr[k]; if (a < best[s]) { best[s] = prev[s] = a; first[s] = { p, from: aboard.next, to: k, trip: aboard.trip, aboard: true }; marked.add(s); } } walk(prev, first); }
  else { for (const s of from) { best[s] = prev[s] = at; marked.add(s); } walk(prev, first); }
  labels.push(first); const L = [prev]; let end = -1, round = 0;
  const reached = () => { let e = -1; for (const s of to) if (best[s] < (e < 0 ? INF : best[e])) e = s; return e; };
  for (let k = 1; k <= max && marked.size && !(few && reached() >= 0); k++) {
    const now = prev.slice(), lab = {}, queue = new Map(); for (const s of marked) for (const [p, i] of net.stations[s].calls) if (!(queue.get(p) <= i)) queue.set(p, i);
    marked = new Set(); const e = reached(); let bound = e < 0 ? INF : best[e];
    for (const [pi, i0] of queue) { if (pi === aboard?.trip.p) continue; // the train behind or before on the same way: whoever sits in one stays in it
      const p = net.pats[pi]; let trip = null, off = null, on = -1;
      for (let i = i0; i < p.stops.length; i++) {
        const s = p.stops[i];
        if (trip) { const a = trip.start + off[2 * i]; if (a < best[s] && a < bound) { now[s] = best[s] = a; lab[s] = { p, from: on, to: i, trip }; marked.add(s); if (goal.has(s)) bound = a; } }
        const need = prev[s] + (k > 1 || aboard ? change : 0); if (need < INF / 2 && i < p.stops.length - 1 && (!trip || need < trip.start + off[2 * i + 1])) { const q = depart(net, weekday, p, i, need, null, trip ? trip.start + off[2 * i + 1] : bound); if (q) { trip = q; off = p.runs[q.r]; on = i; } }
      }
    }
    walk(now, lab); labels.push(lab); L.push(now); prev = now;
  }
  end = reached(); if (end < 0) return null;
  round = L.findIndex(l => l[end] === best[end]); const out = []; let s = end;
  while (round >= 0) { const l = labels[round][s]; if (!l) { round--; continue; } if (l.walk != null) { out.unshift({ walk: true, from: l.walk, to: s }); s = l.walk; continue; }
    const o = l.aboard ? legs(net, l.p, l.trip.r) : null, r = l.p.runs[l.trip.r]; out.unshift({ line: l.p.line, dir: l.p.dir, trip: l.trip, from: l.p.stops[l.from], to: s, on: l.from, off: l.to, dep: l.trip.start + (o ? o.dep[l.from] : r[2 * l.from + 1]), arr: l.trip.start + (o ? o.arr[l.to] : r[2 * l.to]), stops: l.to - l.from, aboard: !!l.aboard }); if (l.aboard) break; s = l.p.stops[l.from]; round--; }
  return { arrive: best[end], legs: out };
}

/** Next departures at a platform: [{ line, dir, stop: name of the last stop, dep, trip }], earliest first. */
export function board(net, station, t, weekday = 0, n = 6, gone, moved) {
  const out = [];
  for (const [pi, k] of net.stations[station].calls) {
    const p = net.pats[pi]; if (k === p.stops.length - 1) continue; let need = t;
    for (let i = 0; i < 3; i++) { const q = depart(net, weekday, p, k, need, gone); if (!q) break; const dep = q.start + p.runs[q.r][2 * k + 1]; if (!moved?.has(q.id)) out.push({ line: p.line, dir: p.dir, last: p.stops.at(-1), dep, trip: q }); need = dep + 1; }
  }
  if (moved) for (const q of moved.values()) { const p = net.pats[q.p], k = p.stops.indexOf(station); if (k < 0 || k === p.stops.length - 1) continue; const dep = q.start + legs(net, p, q.r).dep[k]; if (dep >= t) out.push({ line: p.line, dir: p.dir, last: p.stops.at(-1), dep, trip: q }); }
  return out.sort((a, b) => a.dep - b.dep).slice(0, n);
}

// ---- The living system: a clock, trains moved out of sight, trains that wait ------------------------------------------------------
/** eye: { x, z } of the hero, kept by the caller; a train is only ever moved, added or taken away further than SIGHT from it. */
export function makeTransit(net, { clock = 12 * 3600, weekday = 0, eye = { x: 0, z: 0 } } = {}) {
  const T = { net, clock, weekday, eye, moved: new Map(), gone: new Set(), riding: null }, pos = { at: -0, v: -0, a: -0, door: -0, stop: 0, s: -0, left: -0, empty: false, phase: 0 }, place = { at: -0, x: -0, y: -0, z: -0 }; let made = 0, running = [], stamp = -INF, looked = -INF, turn = 0, loose = []; const last = new Float64Array([INF, 0, -INF, 0]); // where and when the hero was a frame ago; until when it counts as just arrived
  const NOBODY = new Set(), WS = new Float64Array(AHEAD / 2 + 60), WX = new Float64Array(WS.length), WZ = new Float64Array(WS.length); // crash() leaves no garbage: it runs in every frame
  const open = s => net.stations[s].structure !== 'Subway';
  const sight = trip => { const p = net.pats[trip.p]; return p.stops.some(s => open(s) && Math.hypot(net.stations[s].x - eye.x, net.stations[s].z - eye.z) < SIGHT.open + 200) ? SIGHT.open : SIGHT.below; };
  const seen = (trip, t = T.clock) => { // is any part of it where the hero could see it?
    const q = posOf(net, trip, t, pos); if (q.phase === 0 || q.phase === 3) return false;
    place.at = q.s; pathAt(net, net.pats[trip.p], null, place); return Math.hypot(place.x - eye.x, place.z - eye.z) < sight(trip);
  };
  // Every trip on its way at t: the timetable without the ones taken away, and the moved ones
  function each(t, f) {
    for (let i = 0; i < net.pats.length; i++) {
      const p = net.pats[i], last = p.most.at(-1) + 400 + (p.slack ?? 0);
      for (let d = Math.floor((t - last) / DAY); d * DAY <= t + 280; d++) {
        const { start, run } = p.trips[service(T.weekday, d)]; let a = 0, b = start.length; const from = t - last - d * DAY; while (a < b) { const m = a + b >> 1; if (start[m] < from) a = m + 1; else b = m; }
        for (; a < start.length && d * DAY + start[a] <= t + 280; a++) { const key = T.weekday * 1e6 + (d + 9) * 1e7 + a; let q = p.live?.get(key); if (!q) (p.live ??= new Map()).set(key, q = { id: `${p.i}:${d}:${a}`, p: p.i, r: run[a], start: d * DAY + start[a], loose: !!p.loose?.[service(T.weekday, d)]?.has(a), due: 0 }); if (!T.gone.has(q.id) && !T.moved.has(q.id)) f(q); }
      }
    }
    for (const q of T.moved.values()) f(q);
  }
  const over = (q, t) => { const p = net.pats[q.p], l = p.legs[q.r] ?? legs(net, p, q.r); /* legs() has a closure inside: a call costs 48 B even when the answer is there */ return t > q.start + l.dep.at(-1) + l.out; };
  function list() { if (Math.abs(T.clock - stamp) > 2) { stamp = T.clock; running = []; loose = []; each(stamp, q => { if (!over(q, stamp)) { running.push(q); if (q.loose && !q.wanted) loose.push(q); } }); } return running; }
  const changed = () => { stamp = -INF; };
  T.trains = () => list(); // trips; use posOf and carAt for the body
  const about = { x: INF, z: 0, r: 0, t: 0, of: null, l: [] }; // trains that could be within r in the next second: looked for again when the hero is 50 m further on
  T.near = (x, z, r, out = []) => {
    const all = list(); if (about.of !== all || about.r !== r || Math.abs(T.clock - about.t) > 1 || Math.abs(x - about.x) + Math.abs(z - about.z) > 50) { about.of = null; within(all, x, z, r + 80, about.l); about.of = all; about.r = r; about.t = T.clock; about.x = x; about.z = z; }
    return within(about.l, x, z, r, out); };
  const within = (l, x, z, r, out) => { out.length = 0; for (let i = 0; i < l.length; i++) if (by(l[i], x, z, r)) out.push(l[i]); return out; };
  const by = (q, x, z, r) => { pos.at = T.clock; posOf(net, q, null, pos); if (pos.phase !== 1 && pos.phase !== 2) return false; place.at = pos.s; pathAt(net, net.pats[q.p], null, place); return (place.x - x) ** 2 + (place.z - z) ** 2 < r * r; };
  T.pos = (trip, out) => posOf(net, trip, T.clock, out); T.seen = trip => seen(trip);
  T.step = dt => { T.clock += dt; if (T.moved.size) for (const [id, q] of T.moved) if (over(q, T.clock)) { T.moved.delete(id); if (id[0] !== 'x') T.gone.add(id); changed(); }
    list(); if (Math.abs(eye.x - last[0]) + Math.abs(eye.z - last[1]) > 150 || Math.abs(T.clock - last[2]) > dt + 5) { last[3] = T.clock + 1; for (let i = 0; i < loose.length; i++) loose[i].due = -INF;
      for (const q of [...T.moved.values()]) if (q.id === T.riding || T.clock < q.until) for (const o of crash(q, AHEAD, FAR)) if (o.id !== T.riding) away_(o); changed(); } /* after a skipped ride the train ahead may stand in the hero's next stop: nobody has seen it yet */ last[0] = eye.x; last[1] = eye.z; last[2] = T.clock;
    const fresh = T.clock <= last[3] && last[3] <= T.clock + 1; for (let i = 0, l = loose, n = Math.ceil(dt * (fresh ? 500 : 40)); i < l.length && n; i++) if (Math.abs(T.clock - l[i].due + 10) > 10) { yield_(l[i], fresh); n--; } // one of them in a frame, or when it is due (or the clock was put back); in the second after the hero has come here eight, and those may go although they are in sight
    if (T.moved.size && T.clock - looked > 20) { looked = T.clock; const l = [...T.moved.values()], q = l[++turn % l.length]; for (const o of crash(q, AHEAD, 900)) if (o.id !== T.riding && !seen(o)) away_(o); else if (q.id !== T.riding && !seen(q)) { away_(q); break; } changed(); } }; // one of the called trains at a time looks ahead

  // All calls of trains at one platform track between two moments: [{ trip, k, arr, dep }]
  function calls(station, dir, a, b, track) {
    const out = [], test = (q, k) => { if (q.dash && k < q.dash.k) return; const p = net.pats[q.p], l = legs(net, p, q.r), arr = q.start + l.arr[k], dep = q.start + l.dep[k]; if (dep >= a && arr <= b) out.push({ trip: q, k, arr, dep }); };
    for (const [pi, k] of net.stations[station].calls) {
      const p = net.pats[pi]; if (p.dir !== dir || track != null && p.via[p.at[k]].track !== track) continue;
      const lo = p.least[2 * k] - 150, hi = p.most[2 * k + 1] + 240 + (p.slack ?? 0);
      for (let d = Math.floor((a - hi) / DAY); d * DAY + lo <= b; d++) { const { start, run } = p.trips[service(T.weekday, d)]; let i = 0, j = start.length; const from = a - hi - d * DAY; while (i < j) { const m = i + j >> 1; if (start[m] < from) i = m + 1; else j = m; }
        for (; i < start.length && d * DAY + start[i] + lo <= b; i++) { const id = `${pi}:${d}:${i}`; if (!T.gone.has(id) && !T.moved.has(id)) test({ id, p: pi, r: run[i], start: d * DAY + start[i] }, k); } }
    }
    for (const q of T.moved.values()) { const p = net.pats[q.p]; if (p.dir !== dir) continue; const k = p.stops.indexOf(station); if (k >= 0 && (track == null || p.via[p.at[k]].track === track)) test(q, k); }
    return out.sort((x, y) => x.arr - y.arr);
  }
  T.calls = calls;
  // Trains that would touch this one in the next seconds: a train off its timetable has no signals
  function crash(trip, ahead = AHEAD, near = INF, among = list()) { // near: only where this one is within so many metres of the hero; among: these trains
    const g = track(net, net.pats[trip.p]), n = Math.min(WS.length, Math.ceil(ahead / 2)), far = near * near; let out = NOBODY, any = false;
    for (let i = 0; i < n; i++) { pos.at = T.clock + 2 * i; posOf(net, trip, null, pos); WS[i] = NaN; if (pos.phase !== 1 && pos.phase !== 2) continue; const k = spot(g, pos.s), dx = g.x[k] - eye.x, dz = g.z[k] - eye.z; if (dx * dx + dz * dz > far) continue; WS[i] = pos.s; WX[i] = g.x[k]; WZ[i] = g.z[k]; any = true; }
    if (any) for (let m = 0; m < among.length; m++) { const q = among[m]; if (q.id === trip.id) continue; const o = net.pats[q.p], c = net.lines[o.line], r = g.half + c.cars * c.car / 2 + 14; let h = o.grid; // made only for a train that comes near: 414 ms and 43 MB for all
      for (let i = 0; i < n; i++) { if (WS[i] !== WS[i]) continue; pos.at = T.clock + 2 * i; posOf(net, q, null, pos); if (pos.phase !== 1 && pos.phase !== 2) continue; if (h) { const j = spot(h, pos.s); place.x = h.x[j]; place.z = h.z[j]; } else { place.at = pos.s; pathAt(net, o, null, place); } const dx = place.x - WX[i], dz = place.z - WZ[i], d = Math.sqrt(dx * dx + dz * dz);
        if (d >= r) i += Math.floor((d - r) / 120); /* two trains at 30 m/s need so long to meet */ else if (touch(g, WS[i], h ??= track(net, o), pos.s, 5)) { if (out === NOBODY) out = new Set(); out.add(q); break; } } }
    return out;
  }
  // A train without a gap in the timetable (tools/signals.mjs) that would touch another near the hero: it is left out as long as nobody sees it, else it waits at its platform
  function yield_(q, fresh) {
    q.due = T.clock + 20; if (q.id === T.riding || T.gone.has(q.id) || T.moved.has(q.id)) return; const l = crash(q, AHEAD, FAR); if (!l.size) return;
    if (fresh || !seen(q)) { away_(q); changed(); return; }
    q.due = T.clock + 5; let left = false; for (const o of l) if (o.id !== T.riding && !seen(o)) away_(o); else left = true; changed(); // this one is in sight already: the other makes room
    if (left && posOf(net, q, T.clock, pos).phase === 1 && !pos.empty) { const k = pos.stop; if (crash(q, 60, 900).size) T.hold(q, k, 60); }
  }
  const away_ = q => { if (T.clock < q.until) return; /* somebody waits for it */ T.moved.delete(q.id); T.gone.add(q.id); };
  // Trains that would come within HEADWAY of this one at any of its next stops leave the timetable, as long as nobody can see them
  function clear(trip, from) {
    const p = net.pats[trip.p], l = legs(net, p, trip.r);
    for (let k = from; k < p.stops.length; k++) for (const c of calls(p.stops[k], p.dir, trip.start + l.arr[k] - HEADWAY - 60, trip.start + l.arr[k] + HEADWAY, p.via[p.at[k]].track))
      if (c.trip.id !== trip.id && c.trip.id !== T.riding && Math.abs(c.arr - trip.start - l.arr[k]) < HEADWAY && !seen(c.trip)) away_(c.trip);
    changed(); for (const q of crash(trip)) if (q.id !== T.riding && !seen(q)) away_(q); changed();
  }
  const keep = (q, start) => { const n = { ...q, start, wanted: true }; T.moved.set(q.id, n); changed(); return n; };
  const called = (q, arrive, at) => { q.until = arrive + 40; q.at = at; return q; }; // it stays until it has stood where the hero waits
  /** A train at this platform within 40 s, whatever the timetable says. dir 0 or 1; line: number or null for any; to: a station it must stop at, or null; track: the platform track the hero waits at, or null.
   *  Returns { trip, k: its stop here, arrive, how: 'here' | 'soon' | 'seen' | 'moved' | 'special' } or { how: 'end' | 'none', why }. */
  T.ready = (station, dir, line = null, to = null, track = null) => {
    const now = T.clock, at = station * 2 + dir, S = net.stations[station], good = (p, k) => (track == null || p.via[p.at[k]].track === track) && (to == null ? k < p.stops.length - 1 : p.stops.indexOf(to, k + 1) > 0), fits = c => { const p = net.pats[c.trip.p]; return good(p, c.k) && (line == null || p.line === line); };
    for (const q of T.moved.values()) if (q.at === at) q.until = -INF; // a new call at this platform
    const own = S.calls.filter(([p, k]) => net.pats[p].dir === dir && good(net.pats[p], k) && (line == null || net.pats[p].line === line));
    if (!own.length) return { how: 'end', why: S.calls.some(([p]) => net.pats[p].dir === dir) ? 'Trains end here.' : 'No trains this way.' };
    const all = calls(station, dir, now - 90, now + READY[1] + HEADWAY + 60);
    const here = all.find(c => fits(c) && c.arr <= now && c.dep > now && T.pos(c.trip, pos).phase === 1 && pos.stop === c.k); if (here) return { trip: T.hold(here.trip, here.k, 40), k: here.k, arrive: now, how: 'here' };
    const soon = all.find(c => fits(c) && c.arr > now && c.arr <= now + READY[1]); if (soon) { const q = keep(soon.trip, soon.trip.start); if (soon.trip.wait != null) q.wait = soon.trip.wait; clear(called(q, soon.arr, at), soon.k); return { trip: q, k: soon.k, arrive: soon.arr, how: 'soon' }; }
    // Otherwise the next one that stops here leaves the timetable and comes in fast: from where the hero sees it now, or from just out of sight.
    // It keeps HEADWAY to every train on this track that is in sight; the others make room.
    const come = (q, k, how, D, v0) => {
      const p = net.pats[q.p], l = legs(net, p, q.r), track = p.via[p.at[k]].track, others = calls(station, dir, now - 90, now + 200, track).filter(c => c.trip.id !== q.id && (c.arr <= now || seen(c.trip))).map(c => c.arr);
      const inView = list().filter(o => seen(o)); let a = now + READY[0], run = null, n;
      for (let i = 0; i < 164; i++, a++) {
        if (i === 14) a = now + READY[0]; // no moment within READY is free of a train that crosses its way in sight: better that than no train
        if (others.some(o => Math.abs(o - a) < HEADWAY)) continue;
        if (k) { run = dashFor(D, v0, a - now); if (run.T < INF / 2) a = now + run.T; run.k = k; if (others.some(o => Math.abs(o - a) < HEADWAY)) continue; }
        n = { ...q, wait: null, start: a - l.arr[k] }; delete n.dash; if (run) n.dash = run; if ((k || !seen(n)) && (i >= 14 || !crash(n, a - now + 25, INF, inView).size)) { n = called(keep(n, n.start), a, at); clear(n, k); return { trip: n, k, arrive: a, how }; }
      }
      return null;
    };
    const away = (q, k) => { const p = net.pats[q.p], w = way(net, p), r = sight(q) + 15, s = w.stop[k]; let D = r; while (D < s + 100) { pathAt(net, p, s - D, place); if (Math.hypot(place.x - eye.x, place.z - eye.z) >= r) break; D += 10; } return Math.min(D, s + 100); };
    for (const c of calls(station, dir, now, now + 5400)) {
      if (!fits(c) || c.arr <= now) continue; let r;
      if (seen(c.trip)) { const q = T.pos(c.trip, pos), D = way(net, net.pats[c.trip.p]).stop[c.k] - q.s; if (q.empty || D < 20) continue; r = come(c.trip, c.k, 'seen', D, q.v); } else r = come(c.trip, c.k, 'moved', away(c.trip, c.k), 18);
      if (r) return r;
    }
    // Nothing in the timetable: a special train on the busiest pattern
    const [pi, k] = own.reduce((a, b) => size(net.pats[b[0]]) > size(net.pats[a[0]]) ? b : a), p = net.pats[pi], q = { id: 'x' + ++made, p: pi, r: p.runs.length >> 1, start: 0 };
    return come(q, k, 'special', away(q, k), 18) || { how: 'none', why: 'The track is not free. One moment.' };
  };
  const size = p => p.trips.reduce((a, t) => a + t.start.length, 0);
  /** Doors stay open `seconds` from now, at most 90 s in all.
   *  ponytail: the feed itself puts about 1 train in 1,000 within 45 s of another on one track (two lines, whole minutes); those are drawn as they are. */
  T.hold = (trip, k, seconds) => {
    const l = legs(net, net.pats[trip.p], trip.r), q = trip.wanted && T.moved.has(trip.id) ? trip : keep(trip, trip.start), dep = q.start + l.dep[k];
    q.held ??= {}; q.held[k] ??= T.clock; let until = Math.min(T.clock + seconds, q.held[k] + 90); const p = net.pats[q.p];
    for (const c of calls(p.stops[k], p.dir, T.clock, until + 20, p.via[p.at[k]].track)) if (c.trip.id !== q.id && c.arr > T.clock && seen(c.trip)) until = Math.min(until, c.arr - 20); // the next one is in sight: it needs the platform
    if (until > dep) { const from = q.start, { wait, dash } = q, among = seconds > 8 /* else somebody stands in the door */ ? list().filter(o => seen(o)) : [], most = until; q.wait = k; delete q.dash; const free = () => { q.start = from + until - dep; return !crash(q, AHEAD, INF, among).size; };
      while (!free() && until > dep) until = Math.max(dep, until - 5); // it would meet a train in sight: held shorter
      if (until === dep && !free()) { until = most; free(); } // no choice helps: as asked
      if (until > dep) clear(q, k + 1); else { q.start = from; q.wait = wait; if (dash) q.dash = dash; } } return q;
  };
  /** The hero is aboard: called at every stop. Trains out of sight ahead that this one would run into make room. */
  T.aboard = (trip, k) => { T.riding = trip.id; clear(trip, k); }; // T.riding = null when the hero gets off
  /** From a platform, the street or a train to a complex: the answer for the panel. */
  T.plan = (from, to, o = {}) => route(net, { from, to, at: T.clock + 25, weekday: T.weekday, ...o });
  T.board = (station, n) => board(net, station, T.clock, T.weekday, n, T.gone, T.moved);
  /** Call a train to `to` from the platforms `from` (all stations of a complex). The train that comes always stops at the end of the first leg; if the timetable has none it is a special. */
  T.call = (from, to, o = {}) => {
    const plan = T.plan(from, to, o); if (!plan) return { how: 'none', why: 'No way there by train.' }; const leg = plan.legs.find(l => !l.walk); if (!leg) return { how: 'walk', plan };
    return { ...T.ready(leg.from, leg.dir, leg.line, leg.to), plan, leg };
  };
  /** Skip the ride: the clock jumps to `before` seconds ahead of the arrival at stop k. */
  T.skip = (trip, k, before = 12) => { const a = trip.start + legs(net, net.pats[trip.p], trip.r).arr[k] - before; if (a > T.clock) { T.clock = a; changed(); } return T.clock; };
  /** The hour is changed in the menu. Trains the hero can see and the one the hero rides keep their place. */
  T.setClock = (t, riding = null) => { const d = t - T.clock; for (const q of [...list()]) if (q.id === riding?.id || seen(q)) { const n = keep(q, q.start + d); n.wait = q.wait; if (q.held) n.held = Object.fromEntries(Object.entries(q.held).map(([k, v]) => [k, v + d])); } else if (T.moved.has(q.id)) T.moved.delete(q.id); T.clock = t; T.gone.clear(); changed(); };
  T.state = () => ({ v: 1, clock: T.clock, weekday: T.weekday, made, gone: [...T.gone].slice(-400), moved: [...T.moved.values()], riding: T.riding });
  T.restore = s => { if (s?.v !== 1 || !(s.clock >= 0)) return false; for (const q of s.moved) if (!net.pats[q.p]?.runs[q.r] || !Number.isFinite(q.start)) return false; T.clock = s.clock; T.weekday = s.weekday; made = s.made; T.riding = s.riding ?? null; T.gone = new Set(s.gone); T.moved = new Map(s.moved.map(q => [q.id, q])); changed(); return true; };
  return T;
}

let since = 0; const breath = async () => { if (performance.now() - since > 6) { await new Promise(r => setTimeout(r)); since = performance.now(); } }; // lets the page draw every 6 ms
/** The one running system of the page, for whoever asks first: ctx.transit. trains.js alone steps it, keeps `eye` on the hero and calls setClock when the hour changes. Without the file it is null, and the city has no trains. */
export const attach = ctx => ctx.transitReady ??= load(new URL('../data/transit/net.bin.gz', import.meta.url)).then(async net => {
  for (const p of net.pats) { way(net, p); await breath(); } // the first list() asks for nearly all of them: 0.1 to 0.4 s in one frame
  return ctx.transit = makeTransit(net, { clock: ctx.hour * 3600, weekday: (new Date().getDay() + 6) % 7 }); }).catch(e => { console.info('No trains: ' + e.message); return ctx.transit = null; });
