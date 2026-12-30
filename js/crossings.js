// The great crossings of New York, plan/world.md 5.4. Everything else on columns and along the shore is in crossmesh.js.
// One row of TABLE for each crossing: where it is, what it is, its published measures. `node js/crossings.js --bake` lays each row along the street graph and writes
// data/crossings.json (axis, height of its roadways every 10 m, gates); run it again after a new bake of the world. `node js/crossings.js` checks all of it.
// Bridge space: s metres along the axis from the middle of the main span, y metres above the sea, t metres to the right of the axis (x = X + dx s - dz t, z = Z + dz s + dx t).
//   ctx.crossings = { rows: [{ id, name, ... }], lamps: [{ x, y, z }] near the camera, enabled }; solids go to ctx.addSolids('x:<id>:<chunk>')
import { again } from './worldfile.js';
import { HEADS_GLSL, headsOf } from './trains.js';
import { kit, frame, boxes, mix, sides, beamMaterial, PAINTED, LACED, STEEL, CABLE, STONE, CONCRETE, RAIL, BULB, HEAD, BEACON, WOOD, ROADWAY } from './bridge.js';

const web = typeof process === 'undefined', { UNIFORMS_GLSL } = web ? await import('./env.js') : {}, { abs, max, min, round, ceil, floor, hypot, sqrt, sin, cos, PI } = Math, BED = -14, SLAB = 1.2;
const GREY = [0.27, 0.265, 0.25], GRANITE = [0.37, 0.325, 0.265], DARK = [0.11, 0.12, 0.125], TAR = [0.1, 0.1, 0.1], TIMBER = [0.23, 0.165, 0.11];

// Metres. at: published place of the middle; mid: metres from there to the middle of the main span where the channel or the towers show it lies elsewhere.
// road: names in the graph that make up its roadways. span: main span; side: from tower to anchorage; tower: height above the water; cables: distances from the axis.
// from: where the numbers come from: W the crossing's English Wikipedia article, S structurae.net, A asce.org. guess: what no source I could open gives; read off proportions.
// Planes of cables, trusses and legs: metres from the middle of the roadways, on both sides; 'E' just outside the deck, 'E2' 2.8 m further out. two: metres between two levels of roadway; flat: the lower one is level, at this height.
export const TABLE = [
  { id: 'brooklyn', masonry: true, name: 'Brooklyn Bridge', at: [40.7061, -73.9969], legs: ['E'], road: /^BROOKLYN BRG$/, type: 'suspension', span: 486.3, side: 283.5, tower: 84.3, style: 'gothic', cables: [[-1.9, 3.8], 'E'], low: 5.7, hang: 7, stays: 45, truss: { t: [[-1.9, 3.8], 'E'], up: 5, down: -0.6, panel: 5 }, walk: true, paint: [0.36, 0.30, 0.22], from: 'W', guess: 'cable places, truss above the road 5 m' },
  { id: 'manhattan', masonry: true, name: 'Manhattan Bridge', at: [40.7070, -73.9905], mid: 50, road: /^MANHATTAN BRG$/, type: 'suspension', span: 448, side: 221, tower: 102.4, style: 'portal', cables: [6.2, 14.9], low: 4, hang: 10, two: 6.5, inner: [-6, 5.4], truss: { t: [6.2, 14.9], up: 0.6, down: 7.3, panel: 10 }, legs: [6.2, 14.9], paint: [0.10, 0.19, 0.27], from: 'W', guess: 'cable places' },
  { id: 'williamsburg', masonry: 2.6, name: 'Williamsburg Bridge', at: [40.71356, -73.97197], mid: 34, road: /^WILLIAMSBURG BRG$/, type: 'suspension', span: 487.7, side: 181.8, tower: 102.1, style: 'lattice', cables: [12], low: 5, hang: 12, bare: true, truss: { t: [12], up: 8.5, down: 3.7, panel: 12 }, legs: [12], props: true, paint: [0.30, 0.30, 0.28], from: 'W A', guess: 'cable and truss places' },
  { id: 'queensboro', name: 'Queensboro Bridge', at: [40.7569, -73.9547], mid: -37.5, road: /^ED KOCH QUEENSBORO BRG$/, type: 'cantilever', spans: [143.1, 360.3, 192, 299.9, 139.9], t: 9.05, two: 6.5, high: [36, 14], finial: 107, paint: [0.33, 0.285, 0.21], from: 'W', guess: 'truss places, finials 107 m' },
  { id: 'triborough', name: 'Robert F Kennedy Bridge, East River', at: [40.7797, -73.9266], mid: -138, road: /^ROBERT F KENNEDY BRG$/, type: 'suspension', span: 420.6, side: 213.4, tower: 96, style: 'deco', cables: ['E'], low: 3, hang: 9, truss: { t: ['E'], up: -0.1, down: 6, panel: 9 }, legs: ['E'], gaps: [[-366, -346, -21.5, -16]], paint: [0.30, 0.315, 0.32], from: 'W', guess: 'truss depth' },
  { id: 'harlemlift', name: 'Robert F Kennedy Bridge, Harlem River', at: [40.8003, -73.9282], road: /^ROBERT F KENNEDY BRG$/, type: 'lift', span: 94.5, side: 59.4, tower: 64, deep: 11, paint: [0.30, 0.315, 0.32], from: 'W', guess: 'truss depth' },
  { id: 'bronxkill', name: 'Robert F Kennedy Bridge, Bronx Kill', at: [40.79905, -73.91889], level: 1, road: /^ROBERT F KENNEDY BRG$/, type: 'truss', spans: [106.7, 116.7, 106.7], deep: 15, paint: [0.30, 0.315, 0.32], from: 'W', guess: 'side spans, truss depth' },
  { id: 'hellgate', name: 'Hell Gate Bridge', at: [40.7825, -73.9219], rail: true, type: 'archthrough', span: 298, crown: [67, 93], foot: [15, 58], stone: 67, paint: [0.24, 0.085, 0.07], from: 'W', guess: 'height of the arch at the towers' },
  { id: 'whitestone', name: 'Bronx-Whitestone Bridge', at: [40.80111, -73.82917], mid: 22, road: /^WHITESTONE BRG$/, type: 'suspension', span: 701, side: 224, tower: 114.9, style: 'deco', cables: ['E'], low: 3, hang: 15.2, girder: 3.4, legs: ['E'], paint: [0.33, 0.345, 0.35], from: 'W', guess: '' },
  { id: 'throgsneck', name: 'Throgs Neck Bridge', at: [40.8016, -73.7930], mid: 100, road: /^THROGS NECK BRG$/, type: 'suspension', span: 548.6, side: 169.2, tower: 105.5, style: 'deco', cables: ['E'], low: 3, hang: 12, truss: { t: ['E'], up: 0, down: 8.5, panel: 12 }, legs: ['E'], paint: [0.30, 0.325, 0.33], from: 'W', guess: 'cable places' },
  { id: 'washington', name: 'George Washington Bridge', at: [40.8517, -73.9527], road: /^GEORGE WASHINGTON BRG$/, type: 'suspension', span: 1066.8, side: 191, tower: 184, style: 'steelwork', cables: [15.1, 17.7], hangT: 15.1, low: 4, hang: 18.3, two: 9, truss: { t: [15.1], up: 0, down: 9, panel: 9.2 }, legs: [15.1], outside: -1, paint: [0.27, 0.285, 0.295], from: 'W', guess: 'side spans (186 and 198 m, not confirmed), truss depth, cable places' },
  { id: 'hudson', name: 'Henry Hudson Bridge', at: [40.877861, -73.921777], mid: -12, road: /^HENRY HUDSON BRG$/, type: 'archunder', two: 10.3, flat: 45.7, span: 256.3, foot: 8, ribs: 2, panel: 14, paint: [0.10, 0.17, 0.25], from: 'W', guess: 'rise of the arch; the gap between the levels is the survey\'s' },
  { id: 'verrazzano', name: 'Verrazzano-Narrows Bridge', at: [40.60639, -74.04556], mid: -10, road: /^VERRAZZANO BRG$/, type: 'suspension', span: 1298.5, side: 370.3, tower: 211.2, style: 'deco', cables: ['E', 'E2'], low: 4, hang: 18.6, two: 7.3, truss: { t: ['E'], up: 0, down: 7.3, panel: 9.3 }, legs: ['E'], leg: [10, 7.5], paint: [0.30, 0.325, 0.335], from: 'W S', guess: 'truss depth, cable places' },
  { id: 'bayonne', name: 'Bayonne Bridge', at: [40.6419, -74.1422], road: /^BAYONNE BRG$/, type: 'archthrough', span: 510.5, crown: [81, 99], foot: [10, 31], outside: -1, paint: [0.20, 0.23, 0.25], from: 'W', guess: 'height of the arch at its feet' },
  { id: 'goethals', name: 'Goethals Bridge', at: [40.63556, -74.19722], mid: -87, road: /^STATEN ISLAND EXPY$/, type: 'stayed', span: 274.3, side: 112, tower: 83, pylons: [-1, 1], lean: 3.5, stays: 18, outside: -1, paint: [0.62, 0.63, 0.62], from: 'W', guess: 'tower height is the limit set for it (272 ft)' },
  { id: 'outerbridge', name: 'Outerbridge Crossing', at: [40.525, -74.247], road: /^OUTERBRIDGE XING$/, type: 'cantilever', spans: [114.3, 228.6, 114.3], t: 'E', high: [29, 11], outside: -1, paint: [0.20, 0.235, 0.24], from: 'W', guess: 'anchor spans, truss heights' },
  { id: 'marine', name: 'Marine Parkway Bridge', at: [40.573444, -73.884944], mid: -20, road: /^MARINE PY-GIL HODGES MEMORIAL BRG$/, type: 'lift', span: 164.6, side: 146.3, tower: 63, deep: 17, curl: true, paint: [0.20, 0.27, 0.29], from: 'W', guess: 'tower height, truss depth' },
  { id: 'crossbay', name: 'Cross Bay Bridge', at: [40.591497, -73.819614], road: /^CROSS BAY VET(ERANS MEMORIAL BRG$| MEMORIAL BRIDGE E)/, type: 'girder', span: 83.8, side: 45, times: 5, paint: GREY, from: 'W', guess: 'spans beside the main one' },
  { id: 'kosciuszko', name: 'Kosciuszko Bridge', at: [40.7278, -73.9292], mid: 10, road: /^KOSCIUSZKO BRG$/, type: 'stayed', span: 190.2, side: 114.9, tower: 87.5, pylons: [1], lean: -2.2, stays: 14, gaps: [[201, 218, -38, -34.5]], paint: [0.55, 0.57, 0.58], from: 'W', guess: 'one pylon for each bridge, on the Queens side' },
  { id: 'pulaski', name: 'Pulaski Bridge', at: [40.73917, -73.9525], mid: -10, road: /^PULASKI BRG$/, type: 'bascule', span: 54, paint: [0.33, 0.07, 0.05], from: 'W', guess: 'width, piers' },
  { id: 'highbridge', name: 'High Bridge', at: [40.8423, -73.9302], road: /^HIGH BRG$/, type: 'archunder', span: 137, foot: 12, ribs: 2, panel: 8, masonry: [24.4, 7, 1], paint: [0.17, 0.20, 0.20], from: 'W', guess: 'which arches stand where' },
  { id: 'washbridge', name: 'Washington Bridge', at: [40.84667, -73.92778], road: /^WASHINGTON BRG$/, type: 'archunder', span: 155.4, twice: true, foot: 9, ribs: 6, panel: 9, paint: [0.21, 0.24, 0.23], from: 'W', guess: 'rise of the arches' },
  { id: 'hamilton', name: 'Alexander Hamilton Bridge', at: [40.8456, -73.9287], road: /^ALEXANDER HAMILTON BRG$/, type: 'archunder', span: 154, foot: 8, ribs: 4, panel: 10, paint: [0.24, 0.30, 0.28], from: '', guess: 'all measures' },
  // Harlem River: swing and lift bridges
  { id: 'willis', name: 'Willis Avenue Bridge', at: [40.80361, -73.92917], road: /^WILLIS AVE BRIDGE$/, type: 'swing', span: 106.7, deep: [6, 12], paint: [0.52, 0.53, 0.52], from: 'W', guess: 'truss depth' },
  { id: 'third', name: 'Third Avenue Bridge', at: [40.8076, -73.9325], road: /^3 AVE BRIDGE$/, type: 'swing', span: 91.4, deep: [4, 9], paint: [0.42, 0.44, 0.44], from: 'W', guess: 'width, truss depth' },
  { id: 'madison', name: 'Madison Avenue Bridge', at: [40.81417, -73.93333], road: /^MADISON AVE BRIDGE$/, type: 'swing', span: 91.4, deep: [6, 13], paint: [0.23, 0.26, 0.27], from: 'W', guess: 'width, truss depth' },
  { id: 'b145', name: '145th Street Bridge', at: [40.819461, -73.933053], road: /^145 ST BRIDGE$/, type: 'swing', span: 91.4, deep: [6, 12], paint: [0.40, 0.41, 0.39], from: 'W', guess: 'width, truss depth' },
  { id: 'macombs', name: 'Macombs Dam Bridge', at: [40.82806, -73.93389], road: /^MACOMBS DAM/, type: 'swing', span: 124.4, deep: [7, 19], houses: true, paint: [0.45, 0.42, 0.34], from: 'W', guess: 'truss depth' },
  { id: 'heights', name: 'University Heights Bridge', at: [40.86278, -73.915], road: /^UNIVERSITY HEIGHTS BRG$/, type: 'swing', span: 82, deep: [6, 11], houses: true, paint: [0.38, 0.35, 0.27], from: 'W', guess: 'truss depth' },
  { id: 'broadway', name: 'Broadway Bridge', at: [40.87361, -73.91111], road: /^BROADWAY BRG$/, type: 'lift', span: 92.7, side: 0, tower: 49, deep: 10, two: 7.3, flat: 8.3, over: true, paint: [0.30, 0.33, 0.31], from: 'W', guess: 'width, truss depth' },
  { id: 'roosevelt', name: 'Roosevelt Island Bridge', at: [40.76333, -73.94556], road: /^ROOSEVELT IS BRG$/, type: 'lift', span: 127.4, side: 0, tower: 52, deep: 12, paint: [0.42, 0.10, 0.065], from: 'W', guess: 'tower height, truss depth' },
  { id: 'wards', name: 'Wards Island Bridge', at: [40.786293, -73.937409], mid: 32, road: /^E 103 STREET FOOTBRIDGE$/, type: 'lift', span: 95.1, side: 0, tower: 53, deep: 3.6, girder: true, paint: [0.05, 0.17, 0.29], from: 'W', guess: 'tower height' },
  { id: 'parkave', name: 'Park Avenue railway bridge', at: [40.8104, -73.9340], rail: true, type: 'lift', span: 100.6, side: 0, tower: 67, deep: 12, paint: [0.17, 0.175, 0.17], from: 'W', guess: 'place, tower height, truss depth' },
  { id: 'spuyten', name: 'Spuyten Duyvil railway bridge', at: [40.87833, -73.92556], rail: true, type: 'swing', span: 87, deep: [6, 10], paint: [0.16, 0.165, 0.16], from: 'W', guess: 'truss depth' },
  { id: 'kill', name: 'Arthur Kill railway bridge', at: [40.63799, -74.19597], road: /^ARTHUR KILL VERTICAL LIFT BRG$/, type: 'lift', span: 170, side: 0, tower: 66, deep: 18, outside: -1, paint: [0.21, 0.215, 0.21], from: '', guess: 'all measures' },
];
// Ferries: the slip of a big boat (1) or a floating landing (0). Places from memory, laid on the nearest quay by the bake: not checked against a source.
const FERRIES = [[40.6925, -74.0145, 1], [40.7032, -74.0061], [40.7443, -73.9712], [40.7794, -73.9435], [40.7720, -73.9355], [40.7607, -73.9505], [40.7033, -73.9959], [40.6811, -74.0163], [40.6389, -74.0389], [40.5875, -73.8258], [40.8045, -73.8545],
  [40.6457, -74.0249], [40.7087, -73.9708], [40.7209, -73.9642], [40.7309, -73.9614], [40.7423, -73.9609], [40.7324, -73.9734], [40.7116, -73.9786]];

// ---------------------------------------------------------------- one crossing as beams
const lerp = (list, B, s) => { const u = min(max((s - B.s0) / B.step, 0), list.length - 1), i = min(floor(u), list.length - 2); return mix(list[i], list[i + 1], u - i); };
export const reach = r => r.type === 'archunder' && r.twice ? r.span * 1.5 + 6 : r.type === 'girder' ? r.span / 2 + r.side * r.times : r.spans ? r.spans.reduce((a, b) => a + b) / 2 : r.span / 2 + (r.side ?? 0); // from the middle to where its own supports end; twice: the second arch to the right

// beams as in bridge.js. far: drawn from kilometres away. lamps, posts, decks: [s0, s1, t0, t1, height(s), material] roadways that the city's own tiles do not have.
function design(r, B) {
  const { beams, posts, beam, pillar, post, bulbs } = kit(r.paint), lamps = [], decks = [], hi = s => lerp(B.hi, B, s), lo = r.flat ? () => r.flat : s => hi(s) - (r.two ?? 0), h = r.span / 2, R = reach(r);
  const left = B.left - 1, right = B.right + 1, W = right - left, C = (left + right) / 2; // just outside the deck
  const planes = list => (Array.isArray(list) ? list : [list]).flatMap(t => t === 'E' ? [left, right] : t === 'E2' ? [left - 2.8, right + 2.8] : Array.isArray(t) ? t : [-t, t]); // a pair: both places by hand
  const run = (s0, s1, pitch, f) => { const n = max(1, round((s1 - s0) / pitch)); for (let i = 0; i < n; i++) f(mix(s0, s1, i / n), mix(s0, s1, (i + 1) / n), i, n); };
  const pier = (s, t, top, along, across, mat = CONCRETE, tint = GREY) => { pillar(s, t, BED, 3, along + 1.6, across + 1.6, mat, 'pier', tint); if (top > 3) pillar(s, t, 3, top, along, across, mat, 'pier', tint); };
  // A flat truss in the plane t from s0 to s1: chords, uprights and diagonals by turns. bottom, top: heights over s.
  const truss = (t, s0, s1, pitch, bottom, top, { w = 0.6, mat = LACED, thin = 0.4, shut = 0 } = {}) => run(s0, s1, pitch, (a, b, i, n) => {
    const A = bottom(a), Z = bottom(b), P = top(a), Q = top(b); beam([a, A, t], [b, Z, t], w, w * 1.3, STEEL, 'chord');
    const first = !i && shut & 1, last = i === n - 1 && shut & 2; beam([a, first ? A : P, t], [b, last ? Z : Q, t], w, w * 1.3, mat, 'chord'); // shut: ends in sloping posts, 1 at s0, 2 at s1, 3 both
    if (i && P - A > 1) pillar(a, t, A, P, thin, thin, mat, 'chord');
    if (!first && !last) beam([a, i % 2 ? P : A, t], [b, i % 2 ? Z : Q, t], thin, thin * 1.1, mat, 'brace');
  });
  const over = (s, t0, t1, y, w = 0.5, d = 0.7) => beam([s, y, t0], [s, y, t1], w, d, LACED, 'beam');
  const cross = (s, t0, t1, y0, y1, w = 0.6) => { beam([s, y0, t0], [s, y1, t1], w, w, LACED, 'brace'); beam([s, y0, t1], [s, y1, t0], w, w, LACED, 'brace'); };
  const beacon = (s, t, y, rod = 5) => { pillar(s, t, y, y + rod, 0.3, 0.3, STEEL); pillar(s, t, y + rod, y + rod + 0.5, 0.45, 0.45, BEACON); };
  const R0 = r.twice ? -h - 76 : -R, under = (s0, s1, y, pitch = 9) => { const d = r.two && y === hi ? 0.5 : 1.4, w = r.inner && y === lo ? r.truss.t.at(-1) : 1e3; run(max(s0, R0), s1, pitch, s => beam([s, y(s) - SLAB - d / 2, max(left, -w)], [s, y(s) - SLAB - d / 2, min(right, w)], 0.4, d, STEEL, 'beam')); }; // floor beams, thin ones over a lower road
  const arc = (s, t0, t1, y0, rise, w, d, mat, tint, n = 8, solid = 'beam') => { const at = i => { const a = PI * i / n; return [s, y0 + rise * sin(a), mix(t0, t1, (1 - cos(a)) / 2)]; }; for (let i = 0; i < n; i++) beam(at(i), at(i + 1), w, d, mat, solid, tint); }; // half an ellipse over the road
  // A tower of four columns with zigzags on its sides (lift bridges, trestles).
  const frame4 = (s, t0, t1, y0, y1, along, col, pitch, open = 0) => {
    for (const a of sides) for (const t of [t0, t1]) pillar(s + a * along / 2, t, y0, y1, col, col, LACED, 'tower');
    run(y0, y1, pitch, (a, b, i) => { for (const t of [t0, t1]) beam([s + (i % 2 ? 1 : -1) * along / 2, a, t], [s - (i % 2 ? 1 : -1) * along / 2, b, t], 0.35, 0.35, LACED, 'brace');
      for (const e of sides) if (a >= open || b < open - 9) { cross(s + e * along / 2, t0, t1, a, b, 0.4); over(s + e * along / 2, t0, t1, a); } });
  };

  if (r.type === 'suspension') {
    const T = r.tower, low = hi(0) + r.low, end = h + r.side, dip = (T - low) * (r.side / r.span) ** 2 * (r.bare ? 0.25 : 1), tie = e => hi(e * end) + (r.bare ? 5.2 : 0.4);
    const y = s => { const a = abs(s); if (a <= h) return low + (T - low) * (a / h) ** 2; const u = (min(a, end) - h) / r.side; return mix(T, tie(s < 0 ? -1 : 1), u) - 4 * dip * u * (1 - u); };
    const cables = planes(r.cables), thick = r.id === 'washington' || r.id === 'verrazzano' ? 0.95 : 0.6, outer = max(...cables), inner = min(...cables), string = max(9, r.span / 56);
    for (const t of cables) for (const [a, b] of [[-end, -h], [-h, h], [h, end]]) run(a, b, string, (p, q) => {
      beam([p, y(p), t], [q, y(q), t], thick, thick, CABLE, abs(p) > h && min(y(p), y(q)) < hi(p) + 2.6 ? null : 'cable' /* its end goes down through a path: nothing to walk into */); if (t === outer || t === inner) bulbs([p, y(p), t], [q, y(q), t], max(1, round((q - p) / 9)), 0, thick);
    });
    if (r.bare && r.masonry) for (const t of cables) for (const e of sides) { const p = [e * end, y(e * end), t], q = [e * (end + 16), hi(e * (end + 16)) - 1 - r.masonry, t]; beam(...(e < 0 ? [q, p] : [p, q]), thick, thick, CABLE, 'cable'); } // down into the anchorage
    const over4 = (s, t) => r.walk && t > 0 && t < right - 1 && abs(s) < 415; // the southern inner cable hangs over a lane, at the edge of the high path
    const hung = s => abs(abs(s) - h) > 4 && !(r.bare && abs(s) > h) && abs(s) < end - 4 && y(s) > hi(s) + 1.5;
    for (const t of r.hangT ? planes(r.hangT) : cables) run(-end, end, r.hang, s => { if (hung(s)) post(s, t, hi(s) + (over4(s, t) ? 4.9 : -1.3), y(s), 0.05); });
    if (r.stays) for (const t of cables) for (const e of sides) for (const d of sides) for (let k = 2; k < 13; k++) { const s = e * h + d * k * 10; beam([e * h, T - 2, t], [s, hi(s) + (over4(s, t) ? 4.9 : -0.5), t], 0.09, 0.09, CABLE); } // the fan of stays; every other one of the real number
    if (r.truss) { const { t, up, down, panel } = r.truss; for (const p of planes(t)) for (const [a, b] of over4(0, p) ? [[-end, -415], [-415, -h - 1], [-h + 1, h - 1], [h + 1, 415], [415, end]] : [[-end, -h - 1], [-h + 1, h - 1], [h + 1, end]]) truss(over4(a + 1, p) && over4(b - 1, p) ? 2 : p, a, b, panel, s => hi(s) - down - (r.two && down > 6 ? 0.8 : 0), s => hi(s) + (up || -1.6), { w: 0.55, thin: 0.32, shut: up > 0 ? (a === -end) + 2 * (b === end) : 0 }); }
    if (r.girder) for (const p of [left, right]) run(-end, end, 15.2, (a, b) => beam([a, hi(a) - 1.6, p], [b, hi(b) - 1.6, p], 0.5, r.girder, STEEL, 'chord'));
    if (r.inner) for (const t of planes(r.truss.t.at(-1) - 0.6)) run(-end, end, 8, (a, b) => beam([a, hi(a) - 0.15, t], [b, hi(b) - 0.15, t], 1.8, 0.2, STEEL, 'step')); // plates over the slot between roadway and footpath: below are the tracks
    under(-end, end, lo); if (r.two && r.truss?.down < 6) under(-end, end, hi);
    for (const e of sides) {
      const s = e * h, d = lo(s), road = hi(s), legs = planes(r.legs), a = e * (end + 15);
      // anchorage: a block of masonry below the road, as far as the ground lets it show
      const block = r.masonry ? GRANITE : GREY, sunk = r.masonry > 1 ? r.masonry : 0, cap = lo(a) - SLAB - 0.5 - sunk; // sunk: where the paths lie that much lower than the road
      if (!r.masonry) pillar(a, C, -4, cap, 34, W + 3, STONE, 'tower', block);
      else { // granite: a vaulted passage through the middle, pilasters, courses that stand out, a cornice
        const w = 13, crown = cap - 3.4, spring = crown - w / 2, wide = W + 3, proud = 0.7, n = 4, end4 = k => mix(left - 0.4, right + 0.4, k / n);
        for (const f of sides) { const m = a + f * (17 + w / 2) / 2, l = 17 - w / 2; pillar(m, C, -4, cap, l, wide, STONE, 'tower', block);
          for (const y of [0.3, 0.55, 0.8]) pillar(m, C, mix(2, spring, y), mix(2, spring, y) + 0.5, l + 0.5, wide + 0.5, STONE, null, block); pillar(m, C, spring - 0.5, spring + 0.3, l + 0.7, wide + 0.7, STONE, null, block); // the last: where the vault springs
          for (const t of [left - 1.5, right + 1.5]) for (const q of [f * 15.9, f * 8.2]) pillar(a + q, t, -4, cap - 1.6, 2.2, proud * 2, STONE, null, block); // on the long sides
          for (let k = 0; k <= n; k++) pillar(a + f * 17, end4(k), -4, cap - 1.6, proud * 2, 2.2, STONE, null, block); // on the ends, with blind arches between them
          for (let k = 0; k < n; k++) { const t0 = end4(k) + 1.1, d = end4(k + 1) - 1.1 - t0; for (let i = 0; i < 8; i++) { const u = (i + 0.5) / 8; pillar(a + f * 17, t0 + d * u, cap - 3.6 - d / 2 + d * sqrt(u * (1 - u)), cap - 1.6, proud * 1.4, d / 8 + 0.02, STONE, null, block); } }
          const at = k => [a - w / 2 * cos(PI * k / 9) * 1.04, spring + w / 2 * sin(PI * k / 9) * 1.04, f > 0 ? right + 1.7 : left - 1.7]; for (let i = 0; i < 9; i++) beam(at(i), at(i + 1), 0.7, 0.9, STONE, null, block); } // the ring of the arch
        for (let i = 0; i < 12; i++) { const u = (i + 0.5) / 12; pillar(a + (u - 0.5) * w, C, spring + w * sqrt(u * (1 - u)), cap, w / 12 + 0.02, wide, STONE, 'tower', block); }
        pillar(a, C, cap - 1.6, cap - 0.9, 35.6, wide + 1.6, STONE, null, block); pillar(a, C, cap - 0.9, cap - 0.1, 36.6, wide + 2.6, STONE, null, block);
      }
      pillar(e * end, C, lo(e * end) - SLAB - 1.9 - sunk, lo(e * end) - SLAB - 0.4 - sunk, 5, W + 5, STONE, 'tower', block);
      if (r.style === 'gothic') { // two pointed arches between three piers, from the published plan of 43 x 18 m at the water
        const g = GRANITE, w = 10.3, inn = 2, spring = road + 27, apex = spring + w * 0.866, wide = 21; // half width
        pillar(s, 0, BED, 5, 20, wide * 2 + 4, STONE, 'pier', g); pillar(s, 0, 5, d - 4, 17.6, wide * 2, STONE, 'tower', g);
        for (const f of sides) { const t0 = f * (inn + w), t1 = f * wide; pillar(s, (t0 + t1) / 2, d - 4, T - 3, 16.4, wide - inn - w, STONE, 'tower', g); for (const q of [0.12, 0.5, 0.88]) pillar(s, mix(t0, t1, q), d - 4, T - 7, 18, 1.3, STONE, null, g); }
        pillar(s, 0, d - 4, apex + 3, 16.4, inn * 2, STONE, 'tower', g); pillar(s, 0, d - 4, T - 7, 18, 1.8, STONE, null, g);
        for (const f of sides) {
          for (let i = 0; i < 10; i++) { const u = (i + 0.5) / 10, x = min(u, 1 - u) * w, top = spring + sqrt(max(w * w - (w - x) ** 2, 0)), t = f * (inn + u * w); pillar(s, t, top + 1.1, apex + 3, 16.2, w / 10, STONE, 'tower', g); }
          for (const m of sides) for (let i = 0; i < 6; i++) { const at = k => { const q = k / 6 * PI / 3; return [s, spring + w * sin(q) + 0.55, f * (inn + w / 2) + m * (w * cos(q) - w / 2)]; }; beam(at(i), at(i + 1), 17, 1.5, STONE, null, g); } // the ring of the arch
        }
        pillar(s, 0, apex + 3, T - 3, 16.4, (inn + w) * 2, STONE, 'tower', g);
        for (const [y0, y1, m] of [[T - 7, T - 6, 1.4], [T - 3, T - 1.4, 2.2], [T - 1.4, T, 1]]) pillar(s, 0, y0, y1, 16.4 + m, wide * 2 + m, STONE, 'tower', g);
        beacon(s, 0, T, 8);
      } else if (r.style === 'portal') { // four steel columns, slim across and broad along the bridge at the foot
        for (const t of legs) { pier(s, t, 9, 12, 3.4, STONE); for (const [y0, y1, along] of [[9, d - 3, 9.8], [d - 3, 66, 7.4], [66, 84, 5.4], [84, T - 1, 3.6]]) pillar(s, t - (abs(t) > 10 ? 0.4 * Math.sign(t) : 0), y0, y1, along, abs(t) > 10 ? 1 : 1.5, LACED, 'tower'); /* the outer ones stand off the footpaths */ pillar(s, t, T - 1, T + 0.8, 4.6, 2.6, STEEL, 'tower'); for (const [k, q] of [[0.8, 1], [1.8, 1.7], [2.8, 1.2]]) pillar(s, t, T + k, T + k + 1, q, q, STEEL, 'tower'); }
        legs.slice().sort((a, b) => a - b).reduce((a, b) => { run(road + 9, T - 6, 13, (p, q) => { cross(s, a, b, p, q, 0.7); over(s, a, b, p, 1.6, 1); }); run(12, d - 4, 13, (p, q) => cross(s, a, b, p, q, 0.7)); return b; });
        for (const y0 of [T - 5.5, T - 1.5, d - 3.5]) beam([s, y0, legs[0]], [s, y0, legs[legs.length - 1]], 2.4, 1.6, STEEL, 'beam'); beam([s, y0top(T), min(...legs)], [s, y0top(T), max(...legs)], 2.4, 1.6, STEEL, 'beam');
        for (const t of [min(...legs), max(...legs)]) beacon(s, t, T + 3.8, 2);
      } else if (r.style === 'lattice') { // four columns on each side, splayed at the foot
        for (const t of legs) { pier(s, t, 7, 15, 6, STONE); for (const a of sides) for (const b of sides) { beam([s + a * 6, 7, t + b * 2.1], [s + a * 4, d - 3, t + b * 0.3], 0.9, 0.9, LACED, 'tower'); if (b > 0) beam([s + a * 4, d - 3, t], [s + a * 1.8, T, t], 0.6, 1.2, LACED, 'tower'); }
          run(8, T - 2, 11, (p, q) => { const wd = v => v < d - 3 ? mix(6, 4, (v - 7) / (d - 10)) : mix(4, 1.8, (v - d + 3) / (T - d + 3)); cross2(s, t, wd(p), wd(q), p, q); }); pillar(s, t, T, T + 1.2, 5, 3, STEEL, 'tower'); beacon(s, t, T + 1.2, 6); }
        run(road + 12, T - 2, 12, (p, q) => { cross(s, legs[0], legs[1], p, q, 0.7); over(s, legs[0], legs[1], p, 1.2, 1.2); }); run(9, d - 5, 13, (p, q) => cross(s, legs[0], legs[1], p, q, 0.7)); over(s, legs[0], legs[1], T - 1, 2, 1.6);
      } else if (r.style === 'steelwork') { // open steel, with great arches over and under the roads. The paths pass between the inner and the outer columns
        const base = 15, t1 = 23.5, IN = f => f > 0 ? 19.6 : 16, mid = (IN(1) - IN(-1)) / 2, half = (IN(1) + IN(-1)) / 2; for (const f of sides) { const t0 = IN(f); pier(s, f * (t0 + t1) / 2, base, 26, 14, CONCRETE);
          for (const a of [-1, -0.33, 0.33, 1]) for (const t of [t0, t1]) { const lean = t === t1 ? 2.5 : 0; beam([s + a * 9.5, base, f * (t + lean + (t === t0 ? -0.2 : 0))], [s + a * 6.5, T - 4, f * (t0 + (t - t0) * 0.75)], 1.5, 1.5, LACED, 'tower'); }
          run(base, T - 4, 15, (p, q, i, n) => { const k = v => mix(9.5, 6.5, (v - base) / (T - 4 - base)), o = v => f * mix(t1 + 2.5, t0 + 5.6, (v - base) / (T - 4 - base)); for (const at of [() => f * t0, o]) { beam([s - k(p), p, at(p)], [s + k(q), q, at(q)], 0.8, 0.8, LACED, 'brace'); beam([s + k(p), p, at(p)], [s - k(q), q, at(q)], 0.8, 0.8, LACED, 'brace'); beam([s - k(p), p, at(p)], [s + k(p), p, at(p)], 0.9, 0.9, LACED, 'beam'); }
            for (const a of sides) if (p > road + 4 || q < road - 1) { beam([s + a * k(p), p, f * t0], [s + a * k(q), q, o(q)], 0.7, 0.7, LACED, 'brace'); beam([s + a * k(p), p, f * t0], [s + a * k(p), p, o(p)], 0.8, 0.8, LACED, 'beam'); } }); }
        for (const a of [-1, 0, 1]) for (const [y0, rise, top] of [[road + 30, 26, T - 5], [28, 17, d - 5]]) { const x = s + a * (y0 > 60 ? 7 : 8.4); arc(x, mid - half, mid + half, y0, rise, 1.6, 2, LACED, undefined, 12); arc(x, mid - half + 0.2, mid + half - 0.2, y0 + 6, rise + (y0 > 60 ? 10 : 3), 1.2, 1.4, LACED, undefined, 12, null);
          for (let k = 1; k < 12; k++) { const q = PI * k / 12, t = mid - half * cos(q), A = y0 + rise * sin(q); if (top - A > 1.5) pillar(x, t, A, top, 0.7, 0.7, LACED, a ? null : 'beam'); if (k < 11 && a) beam([x, A, t], [x, top, mid - half * cos(q + PI / 12)], 0.5, 0.5, LACED); } over(x, mid - half, mid + half, top, 1.4, 1.6); }
        for (const f of sides) { pillar(s, f * 18, T - 4, T, 16, 8, STEEL, 'tower'); beacon(s, f * 18, T, 6); }
      } else { // two hollow steel legs, struts with arched undersides over and under the road
        const [along, across] = r.leg ?? [5.6, 4.2], z = legs.map(t => t + Math.sign(t) * (across / 2 - 0.35 + (r.leg ? 0.6 : 0))), a = min(...z) + across / 2, b = max(...z) - across / 2;
        for (const t of z) { pier(s, t, 8, along + 7, across + 7); for (const [y0, y1, k] of [[8, d, 1.12], [d, mix(d, T, 0.55), 1], [mix(d, T, 0.55), T, 0.86]]) pillar(s, t, y0, y1, along * k, across * (k > 1 ? 1 : k), STEEL, 'tower'); pillar(s, t, T, T + 1.5, along * 0.6, across * 0.7, STEEL, 'tower'); for (const f of sides) pillar(s + f * along * 0.2, t, 8, T - 3, along * 0.14, across + 0.3, STEEL, null); beacon(s, t, T + 1.5, 4); }
        const strut = (y0, y1, rise) => { beam([s, (y0 + y1) / 2, a - 0.4], [s, (y0 + y1) / 2, b + 0.4], along * 0.7, y1 - y0, STEEL, 'beam'); for (let i = 0; i < 12; i++) { const u = (i + 0.5) / 12, k = 1 - sqrt(1 - (2 * u - 1) ** 2); if (k * rise > 0.25) pillar(s, mix(a, b, u), y0 - k * rise, y0, along * 0.66, (b - a) / 12, STEEL, k > 0.4 ? 'beam' : null); } };
        strut(T - 7, T - 1.5, 9); strut(d - 12 - (r.two ? 3 : 0), d - 8 - (r.two ? 3 : 0), 9); if (r.id === 'triborough') strut(mix(road, T, 0.52), mix(road, T, 0.52) + 3.5, 5);
      }
      if (r.props) for (let k = 1; k < 3; k++) frame4(s + e * k * r.side / 3, left + 3, right - 3, 2, lo(s + e * k * r.side / 3) - 5, 7, 0.8, 9); // the side spans stand on trestles
    }
    if (r.walk) boardwalk(end);
  }
  function y0top(T) { return T - 9; }
  function cross2(s, t, a, b, p, q) { for (const e of sides) for (const f of sides) beam([s + e * a, p, t + f * 0.2], [s - e * b, q, t + f * 0.2], 0.35, 0.35, LACED, f > 0 ? 'brace' : null); }

  // The wooden way for walkers above the road of the Brooklyn Bridge: between the inner trusses, round the middle pier of each tower, down ramps before the anchorages.
  function boardwalk(end) {
    const WAY = 4.4, UP = 5.5, y = s => hi(s) + UP * min(1, max(0, (end - 6 - abs(s)) / 110)), plank = s => y(s) - 0.06 /* the path's own boards lie on these */, way = (a, b, t, w) => { decks.push([a, b, t - w / 2, t + w / 2, plank, WOOD]); for (const e of sides) run(a, b, 3, (p, q) => { if (abs(abs((p + q) / 2) - h) < 13 && w > 3) return; beam([p, y(p) + 1.1, t + e * w / 2], [q, y(q) + 1.1, t + e * w / 2], 0.1, 0.1, STEEL, 'rail'); beam([p, y(p) + 0.55, t + e * w / 2], [q, y(q) + 0.55, t + e * w / 2], 0.04, 0.9, RAIL); }); };
    way(-end + 6, -h - 9, C, WAY); way(-h + 9, h - 9, C, WAY); way(h + 9, end - 6, C, WAY);
    for (const e of sides) { for (const f of sides) { decks.push([e * h - 12, e * h + 12, C + f * 3.5 - 1.4, C + f * 3.5 + 1.4, plank, WOOD]); beam([e * h - 12, y(e * h) + 1.1, C + f * 4.85], [e * h + 12, y(e * h) + 1.1, C + f * 4.85], 0.1, 0.1, STEEL, 'rail'); beam([e * h - 12, y(e * h) + 0.55, C + f * 4.85], [e * h + 12, y(e * h) + 0.55, C + f * 4.85], 0.04, 0.9, RAIL); }
      for (const f of sides) decks.push([e * h + f * 10.5 - 1.5, e * h + f * 10.5 + 1.5, C - 2.6, C + 2.6, plank, WOOD]); }
    run(-end + 6, end - 6, 5, s => { const v = y(s) - 0.3; if (abs(abs(s) - h) > 10 && y(s) > hi(s) + 0.6) beam([s, v - 0.15, C - 2.3], [s, v - 0.15, C + 2.3], 0.3, 0.3, STEEL); });
  }

  if (r.type === 'cantilever' || r.type === 'truss') {
    const at = [-R]; for (const l of r.spans) at.push(at[at.length - 1] + l); const T = planes(r.t ?? 'E'), piers = at.slice(1, -1), [tall, mid] = r.high ?? [r.deep, r.deep];
    const high = s => { const k = at.findIndex(v => v > s), i = k < 0 ? r.spans.length - 1 : max(0, k - 1), a = at[i], b = at[i + 1], u = min(max((s - a) / (b - a), 0), 1), p = !i ? 1 - u : i === r.spans.length - 1 ? u : min(u, 1 - u) * 2; return r.high ? mid + (tall - mid) * (1 - min(p, 1)) ** 1.8 : r.deep * (0.62 + 0.38 * sin(PI * u)); };
    const bot = s => lo(s) - 1.2, top = s => max(bot(s) + high(s), hi(s) + 7.2);
    for (const t of T) {
      for (let i = 0; i < r.spans.length; i++) truss(t, at[i] + (r.high ? 0 : 0.6), at[i + 1] - (r.high ? 0 : 0.6), r.high ? 15 : 9, bot, top, { w: r.high ? 0.95 : 0.7, thin: r.high ? 0.65 : 0.4, shut: !r.high || r.spans.length < 2 ? 3 : 0 });
      for (const s of at.slice(0, -1)) if (r.high) run(s, at[at.indexOf(s) + 1], 15, (a, b) => { if (min(top(a), top(b)) > hi(a) + 14) beam([a, (bot(a) + top(a)) / 2, t], [b, (bot(b) + top(b)) / 2, t], 0.6, 0.7, LACED, 'chord'); });
      for (const s of piers) { pillar(s, t, bot(s) - 1, top(s) + (r.high ? 1.5 : 0), 2, 1.2, LACED, 'tower'); if (r.finial) { for (const [a, b, w] of [[1.5, 5, 1.6], [5, 9, 1], [9, r.finial - top(s), 0.45]]) pillar(s, t, top(s) + a, top(s) + b, w, w, STEEL, 'tower'); pillar(s, t, r.finial, r.finial + 0.5, 0.45, 0.45, BEACON); } else if (r.high) beacon(s, t, top(s) + 1.5, 2); }
      for (const s of at) if (abs(s) < R || r.high) pier(s, t, bot(s) - 1.2, r.high ? 6 : 4, r.high ? 4.5 : 3, r.high ? STONE : CONCRETE);
    }
    if (r.high) for (const s of piers) beam([s, bot(s) - 3.2, T[0]], [s, bot(s) - 3.2, T[1]], 5, 4, STONE, 'pier', GREY);
    run(-R, R, r.high ? 15 : 9, (s, q, i) => { if (!i) return; const Y = top(s); over(s, T[0], T[1], Y - 0.2, 0.5, 0.7); if (Y > hi(s) + 14) { over(s, T[0], T[1], hi(s) + 7.5, 0.5, 0.8); cross(s, T[0], T[1], hi(s) + 8, Y - 0.6, 0.4); } if (q < R) beam([s, Y, T[i % 2]], [q, top(q), T[1 - i % 2]], 0.25, 0.25, STEEL); });
    under(-R, R, lo, 7.5); if (r.two) under(-R, R, hi, 7.5);
  }

  if (r.type === 'lift') {
    const T = [left, right], bot = s => lo(s) - 1.3, deep = r.deep, wide = r.girder ? 5 : r.span > 150 ? 12 : 8, s1 = h + wide / 2 + 1.2, top = s => r.over ? hi(s) - 1.7 : bot(s) + 1.3 + max(deep * (0.72 + 0.28 * cos(PI * s / r.span)), r.girder ? 0 : 6.8), clear = hi(0) + 7;
    if (r.girder) for (const t of T) run(-h, h, 8, (a, b) => beam([a, hi(a) - 0.2, t], [b, hi(b) - 0.2, t], 0.5, deep, STEEL, 'chord'));
    else { for (const t of T) truss(t, -h + 0.6, h - 0.6, 9.5, bot, top, { w: 0.75, thin: 0.45, shut: 3 }); run(-h, h, 9.5, (s, q, i, n) => { if (!i) return; over(s, left, right, top(s) - 0.2); if (i < n - 1) beam([s, top(s), T[i % 2]], [q, top(q), T[1 - i % 2]], 0.25, 0.25, STEEL); }); }
    if (r.side) for (const e of sides) { const a = e * (s1 + wide / 2), b = e * (h + r.side), up = s => bot(s) + 1.3 + 7.2 + (r.id === 'marine' ? 4 : 0) * sin(PI * (abs(s) - h) / r.side); for (const t of T) { truss(t, min(a, b), max(a, b), 9.5, bot, up, { w: 0.65, thin: 0.4, shut: 3 }); pier(b, t, bot(b) - 0.6, 3.4, 3); } run(min(a, b), max(a, b), 9.5, (s, _, i) => { if (i) over(s, left, right, up(s) - 0.2); }); }
    under(-R, R, lo, 8);
    for (const e of sides) { const s = e * s1, y = hi(s), H = r.tower, foot = min(y - 4, lo(s) - 1.6); for (const t of T) pier(s, t, foot, wide + 3, 4); frame4(s, left - 0.4, right + 0.4, foot, H, wide, r.girder ? 0.7 : 1.1, 9, max(clear, y + 7));
      pillar(s, C, H, H + 1.6, wide + 1.5, W + 2.5, STEEL, 'tower'); for (const t of T) { pillar(s - e * wide / 2, t, H + 1.6, H + 5, 4, 0.9, LACED, 'tower'); beacon(s, t, H + 1.6, 6); for (const k of [-0.5, 0.5]) beam([e * h, top(e * (h - 9)), t + k], [e * h, H + 3, t + k], 0.12, 0.12, CABLE); }
      if (r.curl) for (const t of T) for (let k = 0; k < 5; k++) { const p = a => [s + e * (cos(a) * 3.2 - 1), H + 4 + sin(a) * 3.2, t]; beam(p(k * 0.9 - 0.4), p(k * 0.9 + 0.5), 0.9, 0.9, STEEL, 'tower'); }
      pillar(s + e * 0.4, C, H - 17, H - 8, wide * 0.45, W * 0.75, CONCRETE, 'tower', GREY); } // the counterweight hangs high while the span is down
  }

  if (r.type === 'swing') {
    const [end, mid] = r.deep, bot = s => lo(s) - 1.1, top = s => hi(s) + max(6.8, mix(mid, end, (abs(s) / h) ** 0.8)), n = 2 * round(h / 8.5), pitch = r.span / n;
    for (const t of [left, right]) { truss(t, -h + 0.5, h - 0.5, pitch, bot, top, { w: 0.65, thin: 0.42, shut: 3 }); pillar(0, t, bot(0), top(0) + 1, 1.2, 0.9, LACED, 'tower'); beacon(0, t, top(0) + 1, 2.5); }
    run(-h, h, pitch, (s, q, i, m) => { if (!i) return; over(s, left, right, top(s) - 0.2); if (i < m - 1) beam([s, top(s), i % 2 ? left : right], [q, top(q), i % 2 ? right : left], 0.22, 0.22, STEEL); }); cross(0, left, right, hi(0) + 7, top(0), 0.35);
    under(-h, h, lo, pitch); const D = min(W * 0.75, 15); for (const [a, b] of [[1, 0.42], [0.92, 0.72], [0.72, 0.92], [0.42, 1]]) pillar(0, C, BED, bot(0) - 1.6, D * a, D * b, STONE, 'pier', GREY); pillar(0, C, bot(0) - 1.6, bot(0) - 0.4, D * 0.8, D * 0.8, STEEL, 'pier', DARK); // the drum it turns on
    for (const e of sides) { pillar(e * (h + 2), C, BED, bot(e * h) - 0.5, 4, W + 3, STONE, 'pier', GREY); for (let k = 0; k < 7; k++) for (const f of sides) { const t = e * (W / 2 + 4 + k * 6); pillar(f * D * 0.42 * (1 - k / 9), C + t, BED, 2.6, 0.45, 0.45, WOOD, 'pier', TIMBER); if (k) beam([f * D * 0.42 * (1 - (k - 1) / 9), 1.8, C + t - e * 6], [f * D * 0.42 * (1 - k / 9), 1.8, C + t], 0.3, 0.5, WOOD, 'pier', TIMBER); } // timber that keeps ships off the open span
      if (r.houses) for (const t of [left - (e < 0 ? 7.8 : 2.2), right + 2.2]) { /* a path swings out at the west end */ pillar(e * (h + 3), t, BED, hi(e * h) + 0.1, 4.6, 3.8, STONE, 'tower', GREY); pillar(e * (h + 3), t, hi(e * h) + 0.1, hi(e * h) + 4, 3.8, 3, STONE, 'tower', GRANITE); pillar(e * (h + 3), t, hi(e * h) + 4, hi(e * h) + 4.5, 4.6, 3.8, STEEL, 'tower', DARK); } }
  }

  if (r.type === 'archunder') {
    const crown = s => lo(s) - SLAB - 2.2, ribs = Array.from({ length: r.ribs }, (_, i) => mix(left + 1.2, right - 1.2, i / (r.ribs - 1)));
    for (const c of r.twice ? [0, r.span + 6] : [0]) { const top = crown(c) - 0.4, y = s => top - (top - r.foot) * ((s - c) / h) ** 2;
      for (const t of ribs) { run(c - h, c + h, r.panel, (a, b, i) => { beam([a, y(a), t], [b, y(b), t], 0.9, r.id === 'hudson' ? 3.8 : 2.6, STEEL, 'cable'); if (i && crown(a) - y(a) > 1.6) pillar(a, t, y(a), crown(a) + 0.8, 0.9, 0.7, STEEL, 'chord'); }); run(c - h, c + h, 11, (a, b) => beam([a, crown(a) + 0.3, t], [b, crown(b) + 0.3, t], 0.5, 1.6, STEEL, 'chord')); }
      run(c - h, c + h, r.panel, (a, b, i) => { if (!i) return; beam([a, y(a), ribs[0]], [a, y(a), ribs[ribs.length - 1]], 0.5, 0.6, LACED, 'beam'); if (crown(a) - y(a) > 9) cross(a, ribs[0], ribs[ribs.length - 1], y(a), crown(a), 0.35); beam([a, y(a), ribs[0]], [b, y(b), ribs[ribs.length - 1]], 0.35, 0.35, LACED); });
      for (const e of sides) { const s = c + e * (h + 3); if (r.twice && e * (c ? -1 : 1) > 0 && c) continue; pillar(s, C, BED, r.foot + 2, 12, W + 3, STONE, 'pier', GREY); pillar(s + e * 0.5, C, r.foot + 2, lo(s) - SLAB - 0.5, 5.4, W + 1, STONE, 'pier', r.id === 'hudson' ? GREY : GRANITE); } }
    const bays = (w, count, e, from) => { for (let k = 0; k < count; k++) { const a = from + e * k * (w + 4), m = a + e * w / 2, top = lo(m) - SLAB - 0.6, spring = top - 1.8 - w / 2; for (let i = 0; i < 12; i++) { const u = (i + 0.5) / 12, A = spring + w * sqrt(u * (1 - u)); pillar(a + e * u * w, C, A, top, w / 12 + 0.02, W, STONE, 'pier', GRANITE); } pillar(a + e * (w + 2), C, -2, top, 4, W, STONE, 'pier', GRANITE); } }; // round arches of masonry
    if (r.masonry) bays(r.masonry[0], r.masonry[1], r.masonry[2], r.masonry[2] * (h + 6.2)); if (r.id === 'washbridge') { bays(18, 4, 1, h + r.span + 12); bays(18, 3, -1, -h - 6.2); }
    under(-R, R, lo, 8); if (r.two) { under(-h, h, hi, 8); for (const t of [left, right]) run(-h, h, 8, s => pillar(s, t, lo(s) - 1, hi(s) - 1, 0.45, 0.45, STEEL, 'chord')); }
  }

  if (r.type === 'archthrough') { // two trussed arches; the road hangs from the lower chord in the middle and goes through it near the ends
    const T = [left - 0.4, right + 0.4], y = k => s => r.foot[k] + (r.crown[k] - r.foot[k]) * (1 - (s / h) ** 2), n = r.stone ? 22 : 40;
    for (const t of T) { truss(t, -h, h, r.span / n, y(0), y(1), { w: r.stone ? 1.5 : 1.1, thin: 0.7 }); run(-h, h, r.span / n, (s, _, i) => { if (!i) return; const Y = y(0)(s); if (Y > hi(s) + 2) post(s, t, hi(s) - 1.4, Y, 0.09); else if (Y < hi(s) - 5) pillar(s, t, Y, hi(s) - 1.5, 0.7, 0.6, LACED, 'chord'); });
      run(-h, h, r.span / n, (a, b) => beam([a, hi(a) - 2.6, t], [b, hi(b) - 2.6, t], 0.6, 2.6, STEEL, 'chord')); run(-h, h, r.span / n, (a, b) => bulbs([a, y(1)(a) + 0.6, t], [b, y(1)(b) + 0.6, t], 1)); }
    run(-h, h, r.span / n, (s, q, i) => { if (!i) return; for (const k of [0, 1]) if (y(k)(s) > hi(s) + 7 || y(k)(s) < lo(s) - 3) { over(s, T[0], T[1], y(k)(s), 0.6, 0.8); if (y(k)(q) > hi(q) + 7 && abs(q) < h) beam([s, y(k)(s), T[i % 2]], [q, y(k)(q), T[1 - i % 2]], 0.4, 0.4, LACED); } });
    under(-h, h, lo, r.span / n / 2); for (const t of T) beacon(0, t, r.crown[1] + 0.8, 3);
    for (const e of sides) { const s = e * (h + (r.stone ? 8 : 3)); if (r.stone) { const w = 16, g = GRANITE; pillar(s, C, BED, lo(s) - SLAB - 0.8, w + 4, W + 10, STONE, 'tower', g); for (const f of [left - 2.4, right + 2.4]) { pillar(s, f, lo(s) - 2, r.stone - 3, w, 4, STONE, 'tower', g); beacon(s, f, r.stone, 4); } arc(s, left - 0.6, right + 0.6, hi(s) + 6.5, 6.5, w * 0.8, 1.6, STONE, g, 10); beam([s, r.stone - 4.5, left], [s, r.stone - 4.5, right], w * 0.8, 6, STONE, 'tower', g); pillar(s, C, r.stone - 3, r.stone, w + 2, W + 11, STONE, 'tower', g); }
      else for (const t of T) { pier(s, t, r.foot[0] + 1, 12, 7, STONE, GRANITE); for (const k of sides) pillar(s + k * 4, t, r.foot[0], hi(s) - 1.6, 1.1, 1.1, LACED, 'tower'); run(r.foot[0], hi(s) - 3, 10, (a, b, i) => beam([s + (i % 2 ? 4 : -4), a, t], [s - (i % 2 ? 4 : -4), b, t], 0.5, 0.5, LACED, 'brace')); } }
  }

  if (r.type === 'stayed') for (const [l, q] of B.decks) {
    const a = l - 0.9, b = q + 0.9; for (const e of r.pylons) {
      const s = e * h, foot = lo(s) - 4, H = r.tower, out = r.lean, leg = (t, k) => { const at = y => t + k * out * (y - foot) / (H - foot); pier(s, t, foot, 9, 6.5); run(foot, H, (H - foot) / 3, (p, u, i) => beam([s, p, at(p)], [s, u, at(u)], [6.4, 5.4, 4.6][i], 3.2, CONCRETE, 'tower', r.paint)); beacon(s, at(H), H, 1.5); return at; };
      const L = leg(a - 1.3, -1), Q = leg(b + 1.3, 1); beam([s, foot - 0.5, a - 2], [s, foot - 0.5, b + 2], 5.4, 3, CONCRETE, 'pier', r.paint); if (out < 0) beam([s, H - 5, L(H - 5)], [s, H - 5, Q(H - 5)], 3, 3, CONCRETE, 'beam', r.paint);
      for (const [edge, at] of [[a, L], [b, Q]]) for (const d of sides) for (let k = 1; k <= r.stays; k++) { const far = (d * e > 0 ? r.side : r.pylons.length > 1 ? h - 4 : r.span - 6) * (0.1 + 0.9 * k / r.stays), x = s + d * far, y = mix(hi(s) + (H - hi(s)) * 0.5, H - 2, k / r.stays); beam([s, y, at(y)], [x, hi(x) + 0.3, edge], 0.2, 0.2, CABLE, 'cable', [0.6, 0.6, 0.58]); }
    }
    for (const t of [a, b]) run(-R, R, 12, (p, u) => beam([p, hi(p) - 1.2, t], [u, hi(u) - 1.2, t], 0.8, 2.2, STEEL, 'chord')); run(-R, R, 6, s => beam([s, hi(s) - SLAB - 0.8, a], [s, hi(s) - SLAB - 0.8, b], 0.4, 1.4, STEEL, 'beam'));
    for (const s of r.pylons.length > 1 ? [-R, R] : [-h - 4, R]) for (const t of [mix(l, q, 0.25), mix(l, q, 0.75)]) pier(s, t, hi(s) - 2.4, 3, 3.4);
  }

  if (r.type === 'girder') { // haunched concrete boxes on wall piers
    const at = [-h, h]; for (let k = 1; k < r.times; k++) { at.push(h + k * r.side); at.unshift(-h - k * r.side); }
    at.slice(1).forEach((b, i) => { const a = at[i], big = b - a > r.side + 1; run(a, b, 7, (p, u) => { const v = abs((p + u - a - b) / (b - a)), d = big ? mix(1.8, 4.6, v * v) : 2 + (abs(p) < h + 8 ? 1.6 : 0); for (const f of [0.2, 0.8]) beam([p, hi(p) - SLAB - d / 2, mix(left, right, f)], [u, hi(u) - SLAB - d / 2, mix(left, right, f)], W * 0.24, d, CONCRETE, 'chord', GREY); }); });
    for (const s of at) { const big = abs(s) < h + 1; pier(s, C, hi(s) - SLAB - (big ? 4.5 : 2), big ? 3 : 1.8, W * 0.72); }
    for (const e of sides) for (const f of sides) { pillar(e * (h - 7), C + f * (W / 2 + 6), BED, 3, 5, 5, CONCRETE, 'pier', GREY); beacon(e * (h - 7), C + f * (W / 2 + 6), 3, 2); }
  }

  if (r.type === 'bascule') { // two leaves meet in the middle; their tails turn in the piers
    for (const e of sides) { for (const t of [left + 1.5, mix(left, right, 0.36), mix(left, right, 0.64), right - 1.5]) run(0, h + 6, 5, (a, b) => { const d = mix(1.6, 5, min(a / h, 1) ** 1.6); beam([e * a, hi(e * a) - SLAB - d / 2, t], [e * b, hi(e * b) - SLAB - d / 2, t], 0.6, d, STEEL, 'chord'); });
      const s = e * (h + 7); pillar(s, C, BED, 4, 17, W + 7, CONCRETE, 'pier', GREY); pillar(s, C, 4, hi(s) - SLAB - 0.3, 14, W + 3, CONCRETE, 'pier', GREY);
      for (const t of [left - 2.6, right + 2.6]) { pillar(s, t, 4, hi(s) + 0.2, 6, 4.6, CONCRETE, 'pier', GREY); if (t > C === e > 0) { pillar(s, t, hi(s) + 0.2, hi(s) + 5.4, 4.6, 3.8, CONCRETE, 'tower', GREY); pillar(s, t, hi(s) + 3, hi(s) + 4.6, 4.8, 4, HEAD, null); pillar(s, t, hi(s) + 5.4, hi(s) + 5.9, 5.6, 4.8, STEEL, 'tower', DARK); beacon(s, t, hi(s) + 5.9, 2); } }
      for (const t of [left - 0.2, right + 0.2]) post(s - e * 9, t, hi(s) - 0.4, hi(s) + 5.6, 0.12); }
    under(-h, h, lo, 5);
  }

  // On the far side of the river the roads themselves, on both levels: the city's tiles end at its limits.
  if (r.two && B.end > -R) decks.push([-R - 32, B.end, ...(r.inner ?? [B.left + 0.2, B.right - 0.2]), lo, ROADWAY]);
  if (B.end > -R) B.decks.forEach(([l, q], i) => decks.push([-R - 32, B.end, l, q, s => hi(s) - (B.drop?.[i] ?? 0), ROADWAY]));
  for (const [a, b, l, q, y, mat] of decks) run(a, b, mat === WOOD ? 6 : 12, (p, u) => beam([p, y(p) - (mat === WOOD ? 0.15 : SLAB / 2), (l + q) / 2], [u, y(u) - (mat === WOOD ? 0.15 : SLAB / 2), (l + q) / 2], q - l, mat === WOOD ? 0.3 : SLAB, mat, null, mat === WOOD ? TIMBER : TAR));
  if (r.outside) for (const [l, q] of B.decks) { gateBeams({ beam, pillar }, -R - 26, l, q, hi(-R - 26)); for (const t of [l + 0.15, q - 0.15]) if (B.end > -R) run(-R - 32, B.end, 4, (p, u) => beam([p, hi(p) + 0.45, t], [u, hi(u) + 0.45, t], 0.3, 0.9, CONCRETE, 'rail', GREY)); }
  if (!r.rail && r.id !== 'kill' && r.id !== 'wards' && r.id !== 'highbridge') for (const [l, q] of B.decks) run(R0, R, 42, (a, b) => { for (const e of sides) { // lamps on both edges
    const s = (a + b) / 2, y = hi(s), t = e < 0 ? l + 0.25 : q - 0.25, i = t - e * 2.4; pillar(s, t, y, y + 8, 0.18, 0.18, STEEL, null, DARK); posts.push({ s, t, r: 0.12, y0: y, y1: y + 8 });
    beam([s, y + 7.9, t], [s, y + 8.2, i], 0.1, 0.1, STEEL, null, DARK); beam([s, y + 8.12, i + e * 0.35], [s, y + 8.12, i - e * 0.35], 0.3, 0.12, HEAD); lamps.push([s, y + 8, i]); } });
  // Where a path leaves the bridge, the edge members have a gap: [from s, to s, from t, to t].
  for (const [a, b, l, q] of r.gaps ?? []) for (let i = beams.length - 1; i >= 0; i--) { const o = beams[i], [m, n] = o.p[0] <= o.q[0] ? [o.p, o.q] : [o.q, o.p]; if (m[2] < l || m[2] > q || n[2] < l || n[2] > q || n[0] <= a || m[0] >= b || max(m[1], n[1]) + o.h / 2 < hi(a) - 1.4) continue;
    const at = s => m.map((v, k) => mix(v, n[k], (s - m[0]) / (n[0] - m[0]))), rest = n[0] - m[0] < 0.01 ? [] : [m[0] < a && [m, at(a)], n[0] > b && [at(b), n]].filter(Boolean); beams.splice(i, 1, ...rest.map(([p, q]) => ({ ...o, p, q }))); }
  return { beams, posts, lamps, decks, hi, lo, left, right, R, R0 };
}
// The end of the drivable world: two striped booms, blocks of concrete, a sign with an arrow back. Own design.
function gateBeams({ beam, pillar }, s, l, q, y) {
  const n = max(2, round((q - l) / 2.4)), RED = [0.42, 0.05, 0.03], WHITE = [0.6, 0.59, 0.55];
  for (let i = 0; i < n; i++) { const a = mix(l, q, i / n), b = mix(l, q, (i + 1) / n); pillar(s, (a + b) / 2, y - 0.1, y + 0.95, 0.6, (q - l) / n - 0.12, CONCRETE, 'rail', GREY); beam([s - 0.4, y + 1.35, a], [s - 0.4, y + 1.35, b], 0.1, 0.3, STEEL, null, i % 2 ? RED : WHITE); beam([s - 0.4, y + 1.9, a], [s - 0.4, y + 1.9, b], 0.1, 0.3, STEEL, null, i % 2 ? WHITE : RED); }
  for (const t of [l + 0.3, q - 0.3]) { pillar(s, t, y - 0.2, y + 2.4, 0.2, 0.2, STEEL, null, DARK); pillar(s, t, y + 2.4, y + 2.75, 0.3, 0.3, BEACON); }
  beam([s, y + 1.6, l], [s, y + 1.6, q], 0.5, 1.5, STEEL, 'rail', DARK);
  beam([s, y + 2.9, l], [s, y + 2.9, q], 0.05, 1.2, RAIL, 'rail'); // bars on top, too high to vault
}
// Stairs up to a path that the street map joins to the street with a cliff: X, Z, dx, dz, foot, top. Two lanes side by side, six flights, 17 cm a step; s from the near landing on, the top on the left.
const STAIRS = [[2639.5, -5244.5, 0, -1, 7.7, 24.95]]; // Robert F Kennedy Bridge, path at the Queens end
function stairBeams({ beam, pillar }, y0, y1) {
  const F = 2 * round((y1 - y0) / 5.8), n = round((y1 - y0) / F / 0.17), up = (y1 - y0) / F, L = n * 0.3, slab = (a, b, l, q, y) => beam([a, y - 0.1, (l + q) / 2], [b, y - 0.1, (l + q) / 2], q - l, 0.2, CONCRETE, 'step', GREY), bar = (a, ya, b, yb, t, u = t) => { beam([a, ya + 0.55, t], [b, yb + 0.55, u], 0.05, 1.05, RAIL, 'rail'); beam([a, ya + 1.1, t], [b, yb + 1.1, u], 0.07, 0.07, STEEL); };
  for (let f = 0; f < F; f++) { const e = f % 2 ? -1 : 1, y = y0 + f * up, s = i => f % 2 ? L - i * 0.3 : i * 0.3; for (let i = 0; i < n; i++) slab(min(s(i), s(i + 1)), max(s(i), s(i + 1)), e > 0 ? 0.08 : -1.8, e > 0 ? 1.8 : -0.08, y + (i + 1) * up / n);
    for (const t of [e * 0.08, e * 1.8]) { beam([s(0), y - 0.12, t], [s(n), y + up - 0.12, t], 0.12, 0.3, STEEL); bar(s(0), y, s(n), y + up, t); }
    if (f === F - 1) break; const a = f % 2 ? -1.7 : L, b = a + 1.7, o = f % 2 ? a : b, h = y + up; slab(a, b, -1.8, 1.8, h); bar(o, h, o, h, -1.8, 1.8); for (const t of [-1.8, 1.8]) bar(a, h, b, h, t); }
  slab(-2.8, 0, -4.8, 0.08, y1); slab(0, 1.7, -4.8, -1.8, y1); bar(-1.7, y1, 0, y1, 0.08); bar(0, y1, L, y1, 0.08);
  for (const s of [-1.6, L + 1.6]) for (const t of [-1.7, 1.7]) pillar(s, t, y0 - 0.5, y1 + 2.9, 0.22, 0.22, STEEL, 'post'); beam([-1.8, y1 + 3, 0], [L + 1.8, y1 + 3, 0], 4.2, 0.14, STEEL, 'beam', DARK); beam([0, y1 + 2.86, 0], [L, y1 + 2.86, 0], 0.2, 0.08, HEAD);
}
// Two footpaths that the city's own data lays on the ground under their bridges: middle line [s, t, y] in the frame of the crossing, no y: the height of its deck; from: where the path leaves the deck of the city's tiles and has a floor of its own, before that only a barrier beside the lanes.
export const WALKWAYS = [
  { id: 'hudson', w: 2.4, from: -1e4, at: [[-276, -13.6, 44.25], [-262, -12.3, 44.75], [-240, -11.8, 45.5], [-220, -11.5, 45.7], [-180, -10.9, 45.7], [-140, -10.2, 45.7], [-60, -10, 45.7], [40, -10.1, 45.7], [160, -9.7, 45.6], [200, -9.6, 45.4], [240, -9.6, 45.6], [260, -9.3, 45.8], [280, -8.6, 46.2], [300, -7.6, 47.1]] /* outside the columns of the upper road */ },
  { id: 'goethals', w: 3, from: 1225, at: [[-300, -28.2], [-210, -28.2], [90, -28.4], [290, -28.2, 42.8], [340, -27.9, 40.8], [400, -26, 38.4], [440, -25.4, 36.8], [500, -25.4, 34.5], [560, -25.3, 31.9], [640, -25.1, 28.7], [700, -25.2, 26.4], [760, -25.4, 23.9], [820, -25.6, 21.5], [860, -26.4, 20], [900, -27.4, 18.7], [940, -29.1, 17.4], [1000, -32.2, 15.5], [1060, -36.4, 13.6], [1100, -39.9, 12.3], [1160, -45.3, 10.3], [1190, -47.9, 9.5], [1225, -51, 8.5], [1236, -52.5, 8.13], [1249, -54.2, 6.9], [1259.4, -55.8, 6.2], [1270.8, -59.1, 5.5], [1281.3, -63.9, 4.8], [1289.3, -67.1, 4.3], [1298.9, -69.8, 3.8], [1308.2, -71.1, 3.45]] },
];
/** The walkways as short lists of beams, each in a frame of its own: [{ B, y, D }], and where their railings leave a gap. */
export function walkwayParts(rows) {
  return WALKWAYS.flatMap(({ id, w, from, at }) => { const B = rows[id], out = []; if (!B) return out; let part = null, first = 0;
    for (let i = 1; i < at.length; i++) { const n = ceil((at[i][0] - at[i - 1][0]) / 12), own = at[i - 1][0] >= from; for (let k = 0; k < n; k++) { const [p, q] = [k / n, (k + 1) / n].map(u => { const [s, t, v] = [0, 1, 2].map(c => mix(at[i - 1][c], at[i][c], u)); return [s, t, v === v ? v : lerp(B.hi, B, s)]; });
      if (!part || p[0] - first > 240) { first = p[0]; part = { B: { ...B, X: B.X + B.dx * first, Z: B.Z + B.dz * first }, y: p[2], D: { ...kit([0.13, 0.17, 0.165]), decks: [] } }; out.push(part); }
      const { beam, pillar } = part.D, line = (e, up, wide, high, mat, solid, tint) => beam([p[0] - first, p[2] + up, p[1] + e], [q[0] - first, q[2] + up, q[1] + e], wide, high, mat, solid, tint);
      if (!own) { line(w / 2 + 0.2, 0.35, 0.35, 1.1, CONCRETE, 'rail', GREY); line(w / 2 + 0.2, 1.3, 0.05, 0.8, RAIL); line(w / 2 + 0.2, 1.72, 0.07, 0.07, STEEL); continue; }
      line(0, -0.12, w + 0.3, 0.24, CONCRETE, null, GREY); for (let c = 0; c < 16; c++) { const [a, b] = [c / 16, (c + 1) / 16].map(u => mix(p[0], q[0], u) - first), t = mix(p[1], q[1], (c + 0.5) / 16), h = mix(p[2], q[2], (c + 0.5) / 16); part.D.decks.push([a, b, t - w / 2 - 0.15, t + w / 2 + 0.15, () => h, CONCRETE]); } for (const e of [-1, 1]) { line(e * (w / 2 + 0.05), 0.6, 0.05, 1.1, RAIL, 'rail'); line(e * (w / 2 + 0.05), 1.17, 0.08, 0.08, STEEL); line(e * w / 2, -0.45, 0.25, 0.5, STEEL, 'chord'); }
      const m = p.map((v, c) => (v + q[c]) / 2); beam([m[0] - first, m[2] - 0.55, m[1] - w / 2], [m[0] - first, m[2] - 0.55, m[1] + w / 2 + (id === 'hudson' ? 1.4 : 0)], 0.3, 0.4, STEEL, 'beam'); if (id !== 'hudson') pillar(m[0] - first, m[1], -2, m[2] - 0.6, 0.6, 0.8, CONCRETE, 'pier', GREY); } }
    return out; });
}
// Edges of decks where such a path leaves them (end: the edge across the lanes), as rows for crossmesh.js: there no parapet stands.
const DOORS = rows => [['goethals', 1236, -52, 9, 16, 8.2], ['goethals', 1234, -51, 9, 3, 8.2, true], ['hudson', -264, -13, 2, 14, 44.7]].filter(([id]) => rows[id]).map(([id, s, t, R, half, y, end]) => { const B = rows[id]; return { X: B.X + B.dx * s - B.dz * t, Z: B.Z + B.dz * s + B.dx * t, dx: end ? B.dx : -B.dz, dz: end ? B.dz : B.dx, R, left: -half, right: half, s0: 0, step: 10, hi: [y], two: 0 }; });
/** Slabs from deck ends to the street, those that crossmesh.js cannot make alone. */
const slabParts = (list = []) => list.map(([X, Z, y, dx, dz, w, g, l]) => { const D = { ...kit(GREY), decks: [[0, l, -w / 2, w / 2, s => y - g * s, ROADWAY]] }; D.beam([-0.05, y - 1.5, 0], [l, y - g * l - 1.5, 0], w, 3, ROADWAY); return { B: { X, Z, dx, dz }, y, D }; });
// s runs out from the quay, y0: height of the quay.
function ferryBeams({ beam, pillar }, y0, big) {
  const pile = (s, t, top, w = 0.5) => pillar(s, t, BED, top, w, w, WOOD, 'pier', TIMBER);
  if (big) { // two walls of piles that guide a boat in, a steel bridge that follows the tide, its gallows
    for (const e of sides) { for (let i = 0; i < 16; i++) { const s = 2 + i * 3.6, t = e * (11 + max(0, i - 7) ** 1.5 * 0.35); pile(s, t, 5.4 - i * 0.08); if (i) for (const y of [1.2, 3, 4.6]) beam([s - 3.6, y, e * (11 + max(0, i - 8) ** 1.5 * 0.35) - e * 0.35], [s, y, t - e * 0.35], 0.25, 0.7, WOOD, 'pier', TIMBER); } for (const [s, t] of [[60, 19], [63, 21], [60, 23]]) pile(s, e * t, 5.6, 0.7);
      pillar(12, e * 7.5, BED, y0 + 11, 1, 1, LACED, 'tower'); beam([12, y0 + 10, e * 5], [12, 2.3, e * 5], 0.1, 0.1, CABLE); beam([0, y0 + 0.9, e * 5.2], [13, 2.9, e * 5.2], 0.25, 1.4, STEEL, 'rail'); }
    beam([12, y0 + 10.6, -8.2], [12, y0 + 10.6, 8.2], 1, 1.4, LACED, 'beam'); beam([-1, y0 - 0.2, 0], [13, 1.9, 0], 10, 0.5, ROADWAY, 'pier', TAR); beam([13, y0 + 8.5, -3], [13, y0 + 8.5, 3], 0.3, 0.8, HEAD);
  } else { // a barge between four piles, a gangway, a roof
    beam([14, 0.35, 0], [24, 0.35, 0], 24, 1.3, STEEL, 'pier', DARK); beam([14.1, 1.03, 0], [23.9, 1.03, 0], 23.8, 0.06, WOOD, null, [0.33, 0.29, 0.22]); for (const s of [13.3, 24.7]) for (const t of [-9, 9]) pillar(s, t, BED, 5.5, 0.7, 0.7, STEEL, 'pier', [0.3, 0.31, 0.3]);
    beam([-0.6, y0 - 0.12, 0], [15, 1.05, 0], 2.6, 0.24, STEEL, 'pier', GREY); for (const e of sides) { beam([-0.4, y0 + 1, e * 1.3], [15, 2.15, e * 1.3], 0.08, 0.1, STEEL); beam([-0.4, y0 + 0.5, e * 1.3], [15, 1.65, e * 1.3], 0.04, 0.95, RAIL, 'rail'); }
    for (const t of [-7, -2, 3, 8]) pillar(20, t, 1, 3.7, 0.16, 0.16, STEEL); beam([20, 3.8, -8], [20, 3.8, 9], 4.6, 0.18, STEEL, 'beam', [0.16, 0.24, 0.27]); beam([20, 3.68, -6], [20, 3.68, 7], 0.25, 0.08, HEAD); beam([23.9, 1.7, -11.5], [23.9, 1.7, -3], 0.05, 1.05, RAIL, 'rail'); beam([23.9, 1.7, 3], [23.9, 1.7, 11.5], 0.05, 1.05, RAIL, 'rail');
  }
}

// ---------------------------------------------------------------- the page
const FLAGS = { rail: 4, step: 0 }, NEAR = 900, SOLID = 700, CHUNK = 250; // metres
// Boxes for ctx.addSolids from beams in a frame { X, Z, dx, dz }, by stretches of 250 m: key -> function that makes the list when it is wanted.
function solidChunks(D, B) {
  const parts = new Map(), at = (s, f) => { const k = floor(s / CHUNK); if (!parts.has(k)) parts.set(k, []); parts.get(k).push(f); }, put = (out, s, y, t, hs, hy, ht, flag) => out.push(B.X + B.dx * s - B.dz * t, y, B.Z + B.dz * s + B.dx * t, hs, hy, ht, B.dx, B.dz, flag);
  for (const o of D.beams) if (o.solid) at((o.p[0] + o.q[0]) / 2, out => { for (const { c, size } of boxes(o)) put(out, c[0], c[1], c[2], size[0] / 2, size[1] / 2, size[2] / 2, FLAGS[o.solid] ?? 1); });
  for (const p of D.posts) at(p.s, out => put(out, p.s, (p.y0 + p.y1) / 2, p.t, p.r, (p.y1 - p.y0) / 2, p.r, 65));
  for (const [a, b, l, r, y, mat] of D.decks) { const n = ceil((b - a) / 1.2), thick = mat === WOOD ? 0.3 : SLAB; for (let i = 0; i < n; i++) { const s = mix(a, b, (i + 0.5) / n); at(s, out => put(out, s, y(s) - thick / 2, (l + r) / 2, (b - a) / n / 2, thick / 2, (r - l) / 2, 0)); } } // 1.2 m long, so a step on a slope of 4 % is under 5 cm
  return new Map([...parts].map(([k, list]) => [k, () => { const out = []; for (const f of list) f(out); return out; }]));
}
function gatesOf(file) {
  // Gates at the limits of the city that belong to no great crossing, as one more list.
  const gates = file.gates.map(([x, z, y, dx, dz, w]) => { const k = kit([0.3, 0.3, 0.3]); gateBeams(k, -3, -w / 2, w / 2, y); return { B: { X: x, Z: z, dx, dz }, y, D: { beams: k.beams, posts: [], decks: [] } }; });
  for (const [x, z, y, dx, dz, big] of file.slips) { const k = kit([0.13, 0.17, 0.165]); ferryBeams(k, y, big); gates.push({ B: { X: x, Z: z, dx, dz }, y: 1, D: { beams: k.beams, posts: [], decks: [] } }); } // the ferries' landings go the same way
  for (const [x, z, dx, dz, foot, top] of STAIRS) { const k = kit([0.13, 0.17, 0.165]); stairBeams(k, foot, top); gates.push({ B: { X: x, Z: z, dx, dz }, y: foot, D: { beams: k.beams, posts: [], decks: [] } }); }
  gates.push(...walkwayParts(file.rows), ...slabParts(file.slabs)); return gates;
}
/** The solids of every crossing for tools/realcity.mjs: near(x, z) gives [key, boxes] of all pieces the game holds round there. */
export function solidsOf(file) {
  const all = [...TABLE.filter(r => file.rows[r.id]).map(r => { const B = file.rows[r.id]; return { id: r.id, B, chunks: solidChunks(design(r, B), B) }; }), ...gatesOf(file).map((g, i) => ({ id: `gate:${i}`, B: g.B, chunks: solidChunks(g.D, g.B) }))];
  return (x, z) => all.flatMap(({ id, B, chunks }) => { const s = (x - B.X) * B.dx + (z - B.Z) * B.dz, t = (z - B.Z) * B.dx - (x - B.X) * B.dz; return [...chunks].filter(([k]) => hypot(max(abs(s - (k + 0.5) * CHUNK) - CHUNK / 2, 0), t) < SOLID).map(([k, f]) => [`x:${id}:${k}`, f]); });
}
const MORE = `else if (kind > 8.5) {
          bool top = wn.y > 0.7; float big = noise2(vW.xz * 0.11), mid = noise2(vW.xz * 0.9), fine = mix(0.5, noise2(vW.xz * 17.0), detailFade(px, 17.0));
          if (kind < 9.5) { float plank = F.y > 0.5 || top ? vP.z : q.y, row = floor(plank / 0.14), gap = lineCover((0.5 - abs(fract(plank / 0.14) - 0.5)) * 0.14, 0.006, px); diffuseColor.rgb *= (0.72 + 0.3 * big + 0.4 * (hash21(vec2(row, vInfo.y * 90.0)) - 0.5) * detailFade(px, 7.0) + 0.2 * fine) * (1.0 - 0.7 * gap); roughnessFactor = 0.82; if (!top) sealife(diffuseColor.rgb, vec2(vW.x + vW.z, vW.y), vW.y, px); }
          else if (top) { // asphalt with lanes of 3.4 m
            float w = vSize.x, lanes = max(1.0, floor((w - 0.8) / 3.5)), lw = (w - 0.8) / lanes, x = (vP.x + (w - 0.8) * 0.5) / lw, line = abs(x - floor(x + 0.5)) * lw, inner = step(0.5, x) * step(x, lanes - 0.5);
            diffuseColor.rgb = vec3(0.098, 0.098, 0.1) * (0.74 + 0.28 * big + 0.16 * mid + 0.2 * fine); roughnessFactor = 0.92;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.56), lineCover(line, 0.06, px) * mix(1.0, step(fract(vW.x / 9.0), 0.33), inner) * (0.7 + 0.3 * mid));
          } else { diffuseColor.rgb = vec3(0.2, 0.195, 0.185) * (0.7 + 0.35 * big + 0.15 * mid); roughnessFactor = 0.9; }
        }`;

// Viaducts and shores of the tiles round the camera (crossmesh.js), all in one draw.
const AROUND = 1100, BY_HAND = [[60, -2286], [383, -1343]]; // the last: two bridges of Central Park that park.js draws
function decksMaterial(ctx, uOrigin) { const { THREE, uniforms: U, noiseGLSL } = ctx; headsOf(ctx); // headlights of trains
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { uOrigin });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aMat; uniform vec2 uOrigin; varying vec3 vW, vN, vRel; flat varying vec2 vMat;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vW = (modelMatrix * vec4(transformed, 1.0)).xyz; vRel = vW; vW.xz += uOrigin; vN = normal; float seed = floor(aMat / 16.0); vMat = vec2(aMat - seed * 16.0, seed);`)
      // Roads on a deck are drawn from outlines of their own, up to 0.4 m off: tarmac counts in the depth as if it lay that much lower, so that lanes always lie on it.
      .replace('#include <project_vertex>', `#include <project_vertex>
      if (vMat.x > 7.5) { float H = max(cameraPosition.y - vW.y, 0.0); gl_Position.z += projectionMatrix[3][2] * (H / (H + 0.4) - 1.0); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW, vN, vRel; flat varying vec2 vMat; ${UNIFORMS_GLSL}${noiseGLSL}${HEADS_GLSL}${PAINTED}`)
      .replace('#include <emissivemap_fragment>', `{
        float k = vMat.x, seed = vMat.y / 255.0; vec3 wn = normalize(vN), c; vec2 p = vW.xz; float a = abs(wn.x) > abs(wn.z) ? p.y : p.x, px = max(max(fwidth(p.x), fwidth(p.y)), max(fwidth(vW.y), 1e-4)); bool top = wn.y > 0.6, below = wn.y < -0.6;
        float big = noise2(p * 0.09 + vW.y * 0.2), mid = noise2(vec2(a, vW.y) * 1.1 + p * 0.3), fine = mix(0.5, noise2((top || below ? p : vec2(a, vW.y)) * 14.0), detailFade(px, 14.0)), run = noise2(vec2(a * 1.7, vW.y * 0.12));
        if (k > 7.5) { c = vec3(0.098, 0.098, 0.1) * (0.74 + 0.28 * big + 0.16 * mid + 0.2 * fine); roughnessFactor = 0.92; } // asphalt between and beside the lanes
        else if (k < 0.5) { c = vec3(0.265, 0.255, 0.235) * (0.72 + 0.3 * big + 0.16 * mid + 0.16 * fine); roughnessFactor = 0.92;
          if (!top) c *= 1.0 - 0.3 * lineCover(1.2 - abs(fract(vW.y / 2.4) - 0.5) * 2.4, 0.02, px);
          if (!top && !below) c *= 1.0 - 0.36 * smoothstep(0.5, 0.85, run);
          if (below) { c *= 0.75 - 0.3 * smoothstep(0.4, 0.8, big); c = mix(c, vec3(0.16, 0.09, 0.05), 0.4 * smoothstep(0.66, 0.9, mid * 0.5 + big * 0.5)); } } // soot and rust from the bars
        else if (k < 1.5 || k > 6.5) { c = vec3(0.085, 0.115, 0.105); paintwork(c, roughnessFactor, vW, 0.4, px, seed * 9.0);
          if (k > 6.5) { float cover = mix(0.24, clamp((0.018 - abs(fract((vW.x + vW.z) / 0.16) - 0.5) * 0.16) / px + 0.5, 0.0, 1.0), detailFade(px, 6.0)); if (cover < 0.02 + 0.96 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + fract(uTime * 37.0))) discard; }
          else if (!top) c *= 1.0 - 0.35 * lineCover(abs(fract(a / 1.5) - 0.5) * 1.5, 0.03, px) * detailFade(px, 1.5); }
        else if (k < 2.5) c = vec3(0.095, 0.078, 0.062) * (0.6 + 0.6 * mid + 0.4 * fine); // the floor of an elevated railway; tracks come from transit.js
        else if (k < 3.5) { float row = (p.x * 0.8 + p.y * 0.6) / 0.15; c = vec3(0.26, 0.22, 0.17) * (0.7 + 0.35 * hash21(vec2(floor(row), 3.0)) + 0.2 * fine) * (1.0 - 0.6 * lineCover((0.5 - abs(fract(row) - 0.5)) * 0.15, 0.006, px)); }
        else if (k < 4.5) { c = mix(vec3(0.21, 0.20, 0.185), vec3(0.29, 0.255, 0.22), fract(seed * 7.0)) * (0.55 + 0.4 * seed + 0.3 * mid + 0.25 * fine); c = mix(c, vec3(0.045, 0.055, 0.03), 0.85 * smoothstep(0.55, -0.2, vW.y + 0.5 * (mid - 0.5))); roughnessFactor = 0.95 - 0.35 * smoothstep(0.5, 0.0, vW.y); }
        else if (k < 5.5) { // the beach of streets.js, grain() and its ripples; wet only along the water, with a torn edge that follows the waves of ground.js
          float f1 = detailFade(px, 40.0); vec3 g = 0.5 * (noiseSlope2(mat2(0.8, 0.6, -0.6, 0.8) * p * 40.0) + noiseSlope2(mat2(0.96, -0.28, 0.28, 0.96) * p * 68.0)); vec2 rise = g.yz * 0.22 * f1 + noiseSlope2(p * vec2(1.7, 2.3)).yz * 0.12 * detailFade(px, 2.0);
          c = vec3(0.44, 0.37, 0.265) * (0.72 + 0.32 * noise2(p * 0.09) + 0.2 * noise2(p * 0.7) + (g.x - 0.5) * 0.5 * f1);
          float soak = smoothstep(1.5, 0.7, vW.y * 3.5 + 1.1 * (noise2(p * 1.7) + 0.4 * noise2(p * 5.3) - 0.7) - 0.35 * sin(uTime * 1.1 + 5.0 * noise2(p * 0.13))); c *= 1.0 - 0.45 * soak; roughnessFactor = mix(0.96, 0.4, soak);
          normal = normalize(mat3(viewMatrix) * vec3(wn.xz / max(wn.y, 0.2) - rise * (1.0 - 0.7 * soak), 1.0).xzy); }
        else { c = vec3(0.15, 0.105, 0.07) * (0.6 + 0.5 * run + 0.3 * fine); c = mix(c, vec3(0.04, 0.05, 0.03), smoothstep(0.4, -0.2, vW.y)); }
        if (!top && !below && vW.y < 0.4) sealife(c, vec2(a, vW.y), vW.y, px);
        c *= 1.0 - 0.32 * uWet * (below ? 0.3 : 1.0); roughnessFactor *= 1.0 - 0.4 * uWet; float snow = smoothstep(0.35, 0.75, wn.y) * smoothstep(0.05, 0.5, uSnow) * (0.7 + 0.3 * noise2(p * 2.0)) * smoothstep(-0.1, 0.5, vW.y);
        diffuseColor.rgb = mix(c, vec3(0.76, 0.80, 0.86), snow * 0.9); totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * uNight * (below ? 0.10 : 0.16) * mix(0.5, 1.0, big); totalEmissiveRadiance += diffuseColor.rgb * 0.3183 * headlight(vRel, wn);
      }`); };
  m.customProgramCacheKey = () => 'viaducts'; return m;
}
const local = (list, i, j) => list.filter(q => abs(q[0] - i * 512 - 256) < 270 + q[2] && abs(q[1] - j * 512 - 256) < 270 + q[2]).map(([x, z, ...q]) => [x - i * 512, z - j * 512, ...q]);
const across = (rows, i, j) => rows.map(r => [r.X - i * 512, r.Z - j * 512, r.dx, r.dz, r.R, r.left, r.right, r.s0, r.step, r.hi, r.two ?? 0]).filter(([x, z,,, R]) => abs(x - 256) < R + 600 && abs(z - 256) < R + 600);
/** What crossmesh.js must know of a tile's surroundings, from data/crossings.json; also for tools/realcity.mjs. */
export const around = ({ rows, stations: stops, rooms = [], open = {} }, i, j) => ({ i, j, great: across([...TABLE.filter(r => rows[r.id]).map(r => ({ ...rows[r.id], R: reach(r), two: r.two })), ...DOORS(rows)], i, j), skip: [...BY_HAND.map(([x, z]) => [x - i * 512, z - j * 512]), ...open[i + '_' + j] ?? []],
  stations: stops.map(([x, z, ...q]) => [x - i * 512, z - j * 512, ...q]).filter(([x, z]) => abs(x - 256) < 450 && abs(z - 256) < 450), rooms: local(rooms, i, j) });
const SIZES = [1.6, 0.8, 0.4, 0.2, 0.1]; // m, sized() in worker.js
async function viaducts(ctx, file) {
  const { arena } = await import('./arena.js'); // not at the top: tools read this file without three.js
  const { THREE, scene, camera } = ctx, P = camera.position, uOrigin = { value: new THREE.Vector2() }, store = arena(ctx, Int16Array, 7, [['position', 3, 0], ['normal', 3, 3], ['aMat', 1, 6]], 2e5, 3e5);
  const S = 512, held = new Map(), away = (i, j) => hypot(max(i * S - P.x, 0, P.x - i * S - S), max(j * S - P.z, 0, P.z - j * S - S)); let busy = 0, wait = 0;
  const mesh = store.mesh(decksMaterial(ctx, uOrigin), 'viaducts', 1 / 32, [0, 0, 0], (p, shadow, out) => { // left out: what is under 0.8 of a pixel high at 1,350 lines, in the wide shadow under half a texel
    const { min: a, max: b } = p.box, d = hypot(max(a.x - P.x, 0, P.x - b.x), max(a.y - P.y, 0, P.y - b.y), max(a.z - P.z, 0, P.z - b.z)), mirror = !shadow && ctx.renderer.getRenderTarget() === ctx.mirrorTarget; if (mirror && d > 450) return false;
    const least = shadow ? ctx.sun.shadow.tile ? 0.8 : 0 : d * (mirror ? 0.0016 : 0.0006); let q = 5; while (q && SIZES[q - 1] <= least) q--; out.start = 0; out.count = p.ends[q]; }); mesh.castShadow = true; scene.add(mesh); ctx.warm?.(mesh); // the mirror shows only what is near
  const drop = (k, t) => { held.delete(k); if (t.piece) store.drop(t.piece); if (t.solid) ctx.dropSolids(`y:${k}`); };
  const show = (t, { pos, nor, mat, index, parts }) => {
    const n = pos.length / 4, d = new Int16Array(n * 7), box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; if (!index.length) return;
    for (let k = 0; k < n; k++) { for (let e = 0; e < 3; e++) { const v = d[k * 7 + e] = pos[k * 4 + e]; d[k * 7 + 3 + e] = nor[k * 4 + e]; box[e] = min(box[e], v / 32); box[e + 3] = max(box[e + 3], v / 32); } d[k * 7 + 6] = mat[k * 4] + mat[k * 4 + 1] * 16; }
    const p = t.piece = store.add(d, index, t.i, t.j, box), X = t.i * S, Z = t.j * S; p.parts = [];
    for (let k = 0; k < parts.length; k += 13) { const [x0, y0, z0, x1, y1, z1, at, ...ends] = parts.subarray(k, k + 13); p.parts.push({ at: p.at + at, ends, box: new THREE.Box3(new THREE.Vector3(x0 + X, y0, z0 + Z), new THREE.Vector3(x1 + X, y1, z1 + Z)) }); } };
  ctx.onUpdate(() => {
    uOrigin.value.set(ctx.origin.x, ctx.origin.z); mesh.visible = ctx.crossings.enabled; const i0 = floor(P.x / S), j0 = floor(P.z / S); let best = null, near = AROUND;
    for (const [k, t] of held) { const d = away(t.i, t.j), on = d < 520; if (t.wait) continue; if (d > AROUND * 1.25) drop(k, t); else if (t.boxes.length && on !== !!t.solid) { t.solid = on; if (on) ctx.addSolids(`y:${k}`, t.boxes); else ctx.dropSolids(`y:${k}`); } }
    if (busy > 1 || performance.now() < wait) return;
    for (let i = i0 - 3; i <= i0 + 3; i++) for (let j = j0 - 3; j <= j0 + 3; j++) if (away(i, j) < near && !held.has(`${i}_${j}`)) { near = away(i, j); best = [i, j]; }
    if (!best) return; const [i, j] = best, k = `${i}_${j}`, t = { i, j, wait: true, boxes: [] }, later = () => { held.delete(k); wait = performance.now() + 3000; }; held.set(k, t); busy++;
    ctx.world.ask('decks', around(file, i, j)).then(o => { t.wait = false; if (!o) return; for (let q = 0; q < o.solids.length; q += 9) { o.solids[q] += i * S; o.solids[q + 2] += j * S; } t.boxes = o.solids; show(t, o); }).catch(later).finally(() => busy--);
  });
}

export async function install(ctx) {
  const { THREE, scene, camera } = ctx; let file = null;
  file = await again(new URL('../data/crossings.json', import.meta.url)).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!file) { console.warn('crossings: data/crossings.json is missing, the bridges stay plain decks'); return; }
  const steel = beamMaterial(ctx, 'crossings', MORE), cube = new THREE.BoxGeometry(1, 1, 1), M = new THREE.Matrix4(), V = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), P = camera.position;
  const root = new THREE.Group(); root.name = 'crossings'; scene.add(root);
  const size = o => o.mat === BULB || o.mat === BEACON || o.mat === HEAD ? 9 : min(o.w, o.h, hypot(...o.q.map((k, i) => k - o.p[i]))) + (o.mat === RAIL ? 0.06 : 0);
  // List of beams -> instance arrays; B: put them into the city (far), null: they stay in bridge space.
  function* packing(list, hi, B) { const n = list.length, m = new Float32Array(n * 16), c = new Float32Array(n * 3), info = new Float32Array(n * 3); let seed = 7;
    const turn = (v, [s, y, t], w) => B ? v.set((B.dx * s - B.dz * t) * w, y * w, (B.dz * s + B.dx * t) * w) : v.set(s * w, y * w, t * w);
    for (let i = 0; i < n; i++) { if (i % 250 === 249) yield; const o = list[i], f = frame(o), l = f.l; M.makeBasis(turn(X, f.x, o.w), turn(Y, f.y, o.h), turn(Z, f.z, l)); turn(V, [0, 1, 2].map(k => (o.p[k] + o.q[k]) / 2), 1); if (B) { V.x += B.X; V.z += B.Z; } M.setPosition(V).toArray(m, i * 16); c.set(o.tint, i * 3); seed = seed * 16807 % 2147483647; info.set([o.mat, seed / 2147483647, hi((o.p[0] + o.q[0]) / 2)], i * 3); }
    return { n, m, c, info }; }
  const pack = (...a) => { const g = packing(...a); let v; do v = g.next(); while (!v.done); return v.value; };
  const instanced = (n, name) => { const mesh = new THREE.InstancedMesh(cube.clone(), steel, n); mesh.geometry.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3)); mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); mesh.name = name; root.add(mesh); return mesh; };
  const put = (mesh, a, at) => { mesh.instanceMatrix.array.set(a.m, at * 16); mesh.instanceColor.array.set(a.c, at * 3); mesh.geometry.attributes.aInfo.array.set(a.info, at * 3); };

  const all = []; let total = 0;
  for (const r of TABLE) { const B = file.rows[r.id]; if (!B) continue; all.push({ r, B, R: reach(r), near: null, held: new Set() }); }
  const gates = gatesOf(file);
  const parts = []; for (const a of all) { const D = design(a.r, a.B), least = 0.36, big = D.beams.filter(o => size(o) >= least && o.mat !== HEAD && !(o.solid === 'rail')).sort((m, n) => size(n) - size(m)); a.far = pack(big, D.hi, a.B); a.farSizes = Float32Array.from(big, size); a.lamps = D.lamps; parts.push(a); total += a.far.n; await new Promise(f => setTimeout(f)); } // one at a time: no long hitch at the start
  for (const g of gates) { const l = [...g.D.beams].sort((m, n) => size(n) - size(m)); g.R = l.reduce((r, o) => max(r, hypot(o.p[0], o.p[2]), hypot(o.q[0], o.q[2])), 0); g.farSizes = Float32Array.from(l, size); g.far = pack(l, () => g.y, g.B); total += g.far.n; }
  const sample = instanced(1, 'crossing sample'); sample.castShadow = sample.receiveShadow = true; sample.visible = false; // for the warm-up of main.js: the shaders of a near crossing and its shadow
  const far = instanced(total, 'crossings far'); far.frustumCulled = false; far.castShadow = false; far.receiveShadow = false;
  const seenAt = new THREE.Vector3(1e9, 0, 0), upTo = (sizes, least) => { let a = 0, b = sizes.length; while (a < b) { const m = a + b >> 1; if (sizes[m] >= least) a = m + 1; else b = m; } return a; };
  const refill = () => { let k = 0; seenAt.set(P.x, 0, P.z); for (const a of [...all, ...gates]) if (!a.near) { const n = upTo(a.farSizes, max(0, hypot(P.x - a.B.X, P.z - a.B.Z) - a.R - 400) * 0.0006); put(far, n < a.far.n ? { m: a.far.m.subarray(0, n * 16), c: a.far.c.subarray(0, n * 3), info: a.far.info.subarray(0, n * 3) } : a.far, k); k += n; } far.count = k; for (const q of [far.instanceMatrix, far.instanceColor, far.geometry.attributes.aInfo]) { q.clearUpdateRanges(); q.addUpdateRange(0, k * q.itemSize); q.needsUpdate = true; } }; refill();

  const state = ctx.crossings = { rows: all.map(({ r, B, R }) => ({ id: r.id, name: r.name, X: B.X, Z: B.Z, dx: B.dx, dz: B.dz, R, left: B.left, right: B.right, s0: B.s0, step: B.step, hi: B.hi, two: r.two })), lamps: [], enabled: true };
  ctx.warm?.([sample, far]); // when the data came after the loading screen
  viaducts(ctx, file).catch(e => console.error('viaducts:', e));
  function* open(a) { // a step a frame; the far picture stands until the end
    const D = design(a.r, a.B); yield; const by = D.beams.map(o => [size(o), o]).sort((m, n) => n[0] - m[0]), list = by.map(v => v[1]); yield;
    const k = yield* packing(list, D.hi, null); yield; const mesh = instanced(k.n, `crossing ${a.r.id}`); mesh.visible = false; put(mesh, k, 0); yield;
    mesh.position.set(a.B.X, 0, a.B.Z); mesh.quaternion.setFromAxisAngle(V.set(0, 1, 0), Math.atan2(-a.B.dz, a.B.dx)); mesh.updateMatrix(); mesh.matrixAutoUpdate = false; mesh.computeBoundingSphere(); mesh.castShadow = mesh.receiveShadow = true;
    const sizes = Float32Array.from(by, v => v[0]), coarse = upTo(sizes, 0.4); let shown = 0; mesh.onBeforeShadow = () => { shown = mesh.count; if (ctx.sun?.shadow.tile || a.away > 150) mesh.count = min(coarse, shown); const L = ctx.lightDir; if (!ctx.sun?.shadow.tile && a.away > 220 + (a.r.tower ?? 220) * hypot(L.x, L.z) / L.y) mesh.count = 0; /* its shadow cannot reach the near tile */ }; mesh.onAfterShadow = () => { mesh.count = shown; }; mesh.onBeforeRender = R => { shown = mesh.count; if (R.getRenderTarget() === ctx.mirrorTarget) mesh.count = min(coarse, shown, upTo(sizes, (a.away ?? 0) * 0.0016)); }; mesh.onAfterRender = mesh.onAfterShadow; // nothing small in far shadows and in the mirror
    const chunks = solidChunks(D, a.B); yield; mesh.visible = true; a.near = { mesh, sizes, chunks }; const w = (s, t) => ({ x: a.B.X + a.B.dx * s - a.B.dz * t, z: a.B.Z + a.B.dz * s + a.B.dx * t }); state.lamps.push(...D.lamps.map(([s, y, t]) => ({ ...w(s, t), y, id: a.r.id })));
  }
  function shut(a) { a.near.mesh.removeFromParent(); a.near.mesh.geometry.dispose(); a.near.mesh.dispose(); a.near = null; for (const k of a.held) ctx.dropSolids(`x:${a.r.id}:${k}`); a.held.clear(); state.lamps = state.lamps.filter(l => l.id !== a.r.id); }
  let job = null; // the crossing that is being opened
  ctx.onUpdate(() => {
    root.visible = state.enabled; let one = !!job; if (job?.next().done) { job = null; refill(); } else if (!job && hypot(P.x - seenAt.x, P.z - seenAt.z) > 400) refill(); // what a pixel cannot show is left out, up to 400 m on
    for (const a of all) {
      const x = P.x - a.B.X, z = P.z - a.B.Z, s = x * a.B.dx + z * a.B.dz, t = z * a.B.dx - x * a.B.dz, d = hypot(max(abs(s) - a.R, 0), max(abs(t) - 20, 0));
      if (!a.near && d < NEAR && !one) { job = open(a); one = true; } else if (a.near && d > NEAR * 1.3) { shut(a); refill(); }
      if (!a.near) continue; const n = a.near, away = a.away = hypot(d, max(P.y - 120, 0)); n.mesh.count = upTo(n.sizes, away < 120 ? 0 : away * (ctx.quality ? 0.00032 : 0.0006));
      if (ctx.addSolids) for (const [k, list] of n.chunks) { const c = hypot(max(abs(s - (k + 0.5) * CHUNK) - CHUNK / 2, 0), t), key = `x:${a.r.id}:${k}`; if (c < SOLID && !a.held.has(k) && !one) { a.held.add(k); ctx.addSolids(key, Float64Array.from(list())); one = true; } else if (c > SOLID * 1.3 && a.held.delete(k)) ctx.dropSolids(key); }
    }
    gates.forEach((g, i) => { const near = abs(P.x - g.B.X) + abs(P.z - g.B.Z) < 500;  if (near === !!g.held) return; g.held = near; if (near) ctx.addSolids?.(`x:gate:${i}`, Float64Array.from([...solidChunks(g.D, g.B).values()].flatMap(f => f()))); else ctx.dropSolids?.(`x:gate:${i}`); });
  });
}

// ---------------------------------------------------------------- node: bake and check
if (!web && process.argv?.[1]?.endsWith('crossings.js')) {
  const { readFileSync, writeFileSync, readdirSync } = await import('node:fs'), { gunzipSync } = await import('node:zlib'), F = await import('./worldfile.js'), { project } = await import('./geo.js'), { atan2 } = Math;
  const DATA = new URL('../data/', import.meta.url), read = f => gunzipSync(readFileSync(new URL(f, DATA))), g = F.graphFns(F.decodeGraph(read('graph.bin.gz'))), tiles = new Map();
  const tile = (i, j) => { const k = i + '_' + j; if (!tiles.has(k)) { let t = null; try { t = F.decodeTile(read(`w/${k}.bin.gz`)); } catch (e) { if (e.code !== 'ENOENT') throw e; } tiles.set(k, t); } return tiles.get(k); };
  const median = a => a.sort((x, y) => x - y)[a.length >> 1], OUT = new URL('crossings.json', DATA);
  // Pieces of road (by name) or outlines of railway decks within D of a point: x, z, y, x, z, y, width.
  const pieces = (r, c, D) => { const S = [];
    if (!r.rail) { const L = [], n = g.near(c.x, c.z, D, L); for (let k = 0; k < n; k++) { const e = L[k]; if (r.road.test(g.names[g.name[e]])) for (let i = g.p0[e] + 1; i < g.p0[e + 1]; i++) S.push([g.px[i - 1], g.pz[i - 1], g.py[i - 1], g.px[i], g.pz[i], g.py[i], g.width[e]]); } }
    else outlines(c, D, k => k === 1, (a, b) => S.push([...a, ...b, 0]));
    return S.filter(s => hypot((s[0] + s[3]) / 2 - c.x, (s[1] + s[4]) / 2 - c.z) < D); };
  const outlines = (c, D, want, f, paths = false) => { for (let i = floor((c.x - D) / 512); i <= (c.x + D) / 512; i++) for (let j = floor((c.z - D) / 512); j <= (c.z + D) / 512; j++) { const T = tile(i, j); if (T) for (const d of paths ? [T.decks, T.walks] : [T.decks]) for (let k = 0; k < d.n; k++) if (d === T.walks ? d.kind[k] & 16 : want(d.kind[k] & 15)) { const a = d.pt0[d.ring0[k]], b = d.pt0[d.ring0[k] + 1], v = p => [d.xz[p * 2] / 16 + i * 512, d.xz[p * 2 + 1] / 16 + j * 512, d.y[p]]; for (let p = a; p < b; p++) f(v(p), v(p + 1 < b ? p + 1 : a), `${i} ${j} ${k} ${d === T.walks}`); } } };
  function bake(r) {
    const c = project(...r.at), R = reach(r), S = pieces(r, c, R + 260); if (!S.length) return null;
    const len = s => hypot(s[3] - s[0], s[4] - s[1]), turn = s => atan2(s[4] - s[1], s[3] - s[0]), off = (a, b) => { const d = abs(a - b) % PI; return min(d, PI - d); }, near = S.filter(s => hypot((s[0] + s[3]) / 2 - c.x, (s[1] + s[4]) / 2 - c.z) < max(R * 0.8, r.rail ? 160 : 110));
    let th = 0, best = 0; for (let a = 0; a < PI; a += PI / 360) { let w = 0; for (const s of near) if (off(turn(s), a) < 0.05) w += len(s); if (w > best) { best = w; th = a; } }
    for (let i = 0; i < 4; i++) { let x = 0, y = 0; for (const s of near) if (off(turn(s), th) < 0.05) { const l = len(s) ** 2; x += l * cos(2 * turn(s)); y += l * sin(2 * turn(s)); } th = atan2(y, x) / 2; }
    let dx = cos(th), dz = sin(th); if (dx < 0) { dx = -dx; dz = -dz; } if (r.id === 'bronxkill' && dz > 0) { dx = -dx; dz = -dz; }
    let X = c.x + dx * (r.mid ?? 0), Z = c.z + dz * (r.mid ?? 0); const st = (x, z) => [(x - X) * dx + (z - Z) * dz, (z - Z) * dx - (x - X) * dz], cut = (a, b, s) => (a[0] - s) * (b[0] - s) > 0 || a[0] === b[0] ? null : (s - a[0]) / (b[0] - a[0]);
    const roads = s => S.flatMap(p => { const a = st(p[0], p[1]), b = st(p[3], p[4]), u = cut(a, b, s); return u === null ? [] : [[mix(a[1], b[1], u), mix(p[2], p[5], u), p[6]]]; }).filter(v => abs(v[0]) < 90);
    let y = 0; const surface = s => { y = -99; const by = new Map(), at = { x: X + dx * s, z: Z + dz * s }; outlines(at, 60, k => r.rail || r.over ? k === 1 : k !== 1 && k !== 4, (p, q, id) => { const a = st(p[0], p[1]), b = st(q[0], q[1]), u = cut(a, b, s); if (u !== null) { if (!by.has(id)) by.set(id, []); by.get(id).push(mix(a[1], b[1], u)); if (!id.endsWith('true')) y = max(y, mix(p[2], q[2], u)); } }, !r.rail && !r.over);
      const L = []; for (const v of by.values()) { v.sort((a, b) => a - b); for (let i = 1; i < v.length; i += 2) L.push([v[i - 1], v[i]]); } return L.sort((a, b) => a[0] - b[0]).reduce((o, v) => { const z = o[o.length - 1]; if (z && v[0] < z[1] + 2.5) z[1] = max(z[1], v[1]); else o.push(v.slice()); return o; }, []); };
    const some = []; for (let s = -r.span * 0.45 || -R * 0.7; s <= (r.span * 0.45 || R * 0.7); s += (r.span || R) / 14) some.push(s + 0.37);
    const wide = v => { const l = min(...v.map(p => p[0] - p[2] / 2)), q = max(...v.map(p => p[0] + p[2] / 2)); return (l + q) / 2; }, mids = some.map(roads).filter(v => v.length).map(wide); if (!mids.length && r.id !== 'goethals') return null;
    const m = median(mids), t = r.id === 'goethals' ? 14.4 : m; X -= dz * t; Z += dx * t;
    let decks = r.id === 'goethals' ? [[-30, -6.9], [7.7, 26.8]] : r.id === 'hudson' ? [[-10.9, 10.4]] : null; /* Henry Hudson: with the footpath west of the lower roadway, columns outside it */ if (!decks) { const L = some.map(surface).map(v => v.filter(([a, b]) => b - a > 2 && a < 24 && b > -24)).filter(v => v.length), n = median(L.map(v => v.length)), same = L.filter(v => v.length === n); const most = (v, e) => { const m = median(v.slice()); return v.filter(q => abs(q - m) < 3).sort((a, b) => (a - b) * e)[floor(v.filter(q => abs(q - m) < 3).length * 0.85)]; }; decks = same.length ? same[0].map((_, i) => [most(same.map(v => v[i][0]), -1), most(same.map(v => v[i][1]), 1)]) : [[-7, 7]]; /* nearly the widest place: paths swing out round a tower */ }
    if (r.id !== 'kosciuszko' && r.id !== 'goethals') { decks = decks.filter(([a, b]) => a < 6 && b > -6); if (!decks.length) decks = [[-7, 7]]; }
    // The height of the uppermost road every 10 m. Returns from the water make holes in it, and no road climbs 6 %: the upper envelope mends them.
    const tiled = some.some(s => surface(s).some(([a, b]) => a < 30 && b > -30)), s0 = -ceil((R + 40) / 10) * 10, n = -s0 / 5 + 1, raw = Array.from({ length: n }, (_, i) => { const v = roads(s0 + i * 10 + 0.37).filter(p => abs(p[0]) < 45); const L = r.outside || r.over ? surface(s0 + i * 10 + 0.37).filter(([a, b]) => a < 30 && b > -30) : []; return v.length && !r.over && (!r.outside || !tiled || L.length) /* roads that go on past the state line, where the city's tiles hold no deck, say nothing */ ? max(...v.map(p => p[1])) : L.length ? y : NaN; });
    const known = raw.map((v, i) => [i, v]).filter(p => p[1] === p[1]);
    let hi = raw.map((_, i) => max(...known.map(([k, v]) => v - 0.5 * abs(k - i)))), end = s0; // 5 m in 100
    if (r.outside) { const a = known[0][0]; end = s0 + a * 10; const twin = i => hi[min(max(-s0 / 5 - i, a), n - 1)], step = hi[a] - twin(a); hi = hi.map((v, i) => i >= a ? v : twin(i) + step * i / a); } // no data beyond the middle of the river: the other half mirrors this one
    hi = hi.map((v, i) => i && i < n - 1 ? (hi[i - 1] + 2 * v + hi[i + 1]) / 4 : v);
    // How far each deck of the tiles lies under that profile where it ends in the river: my own deck goes on from there without a step.
    const drop = r.outside ? decks.map(([l, q]) => { const e = end + 1.5, v = []; outlines({ x: X + dx * e, z: Z + dz * e }, 60, k => k !== 1 && k !== 4, (p, o) => { const a = st(p[0], p[1]), b = st(o[0], o[1]), u = cut(a, b, e), t = u === null ? 1e9 : mix(a[1], b[1], u); if (t > l - 2 && t < q + 2) v.push(mix(p[2], o[2], u)); }); const i = (e - s0) / 10, k = floor(i); return v.length ? +(mix(hi[k], hi[k + 1], i - k) - v.reduce((a, b) => a + b) / v.length).toFixed(2) : 0; }) : undefined;
    const f = v => +v.toFixed(3), ways = (some.map(roads).filter(v => v.length)[mids.length >> 1] ?? []).filter(v => abs(v[0]) < 40).map(v => [f(v[0] - v[2] / 2), f(v[0] + v[2] / 2)]); return { ways, X: f(X), Z: f(Z), dx: +dx.toFixed(6), dz: +dz.toFixed(6), s0, step: 10, end, left: f(min(...decks.map(d => d[0]))), right: f(max(...decks.map(d => d[1]))), decks: decks.map(d => d.map(f)), hi: hi.map(v => +v.toFixed(2)), drop };
  }
  if (process.argv.includes('--bake')) {
    const rows = {}, gates = []; for (const r of TABLE) { const b = bake(r); if (b) rows[r.id] = b; else console.error(`${r.id}: not found in the graph`); }
    const base = F.decodeBase(read('base.bin.gz')), kind = (x, z) => base.kind[floor((z - base.z0) / 64) * base.nx + floor((x - base.x0) / 64)] ?? 0, seen = new Set();
    for (let v = 0; v < g.n; v++) { if (g.first[v + 1] - g.first[v] !== 1) continue; const e = g.out[g.first[v]], a = g.p0[e], b = g.p0[e + 1] - 1, k = g.a[e] === v ? a + 1 : b - 1, x = g.nx[v], z = g.nz[v], l = hypot(x - g.px[k], z - g.pz[k]), dx = (x - g.px[k]) / l, dz = (z - g.pz[k]) / l, key = `${round(x / 6)} ${round(z / 6)}`;
      if (![30, 60, 90, 120].some(d => kind(x + dx * d, z + dz * d) === 0) || g.cls[e] === 14 || seen.has(key)) continue; seen.add(key);
      if (TABLE.some(r => { const B = rows[r.id]; return r.outside && B && abs((x - B.X) * B.dx + (z - B.Z) * B.dz) < reach(r) + 60 && abs((z - B.Z) * B.dx - (x - B.X) * B.dz) < 40; })) continue; gates.push([x, z, g.ny[v], +dx.toFixed(4), +dz.toFixed(4), max(3, g.width[e])].map(v => +(+v).toFixed(4))); }
    const net = await (await import('./transit.js')).decode(readFileSync(new URL('transit/net.bin.gz', DATA))), stations = (await import('./stationplan.js')).stationBoxes(net).map(b => [b.x, b.z, b.hx, b.hz, b.yaw].map(v => +v.toFixed(2)));
    // What the stations above ground take up: the platforms and tracks from under their slab, the halls, corridors and stairs.
    const SP = await import('./stationplan.js'), { headingAt } = await import('./transit.js'), hub = JSON.parse(readFileSync(new URL('stations.json', DATA))), rooms = []; let last; for (const b of SP.stationBoxes(net)) { const s = net.stations[b.i], add = (x, z, hx, hz, yaw, y0, y1) => rooms.push([x, z, hx, hz, yaw, y0, y1].map(v => +v.toFixed(2)));
      add(b.x, b.z, b.hx, b.hz - 2.5, b.yaw, /Open Cut|Grade/.test(s.structure) ? -20 : s.y - 0.8, s.y + 4.5); if (last === b.i) continue; last = b.i; const P = SP.plan(net, b.i, hub); if (!P) continue;
      for (const r of P.rects) for (let n = s.curve ? ceil((r.x1 - r.x0) / 23) : 1, k = 0; k < n; k++) { const d = (r.x1 - r.x0) / n, u = r.x0 + (k + 0.5) * d, c = SP.toCity(P.frame, u, (r.z0 + r.z1) / 2); add(c.x, c.z, d / 2, (r.z1 - r.z0) / 2, headingAt(s, u), s.y + r.y - (r.tag === 'P' ? 1.9 : 0.3), s.y + r.y + r.h); }
      for (const f of P.flights) { const c = SP.toCity(P.frame, f.x + f.ux * f.L / 2, f.z + f.uz * f.L / 2); add(c.x, c.z, f.L / 2 + 1, f.w / 2 + 0.2, headingAt(s, f.x) + atan2(f.uz, f.ux), s.y + min(f.y0, f.y1), s.y + max(f.y0, f.y1) + 2.2); } }
    const slips = []; for (const [la, lo, big = 0] of FERRIES) { const c = project(la, lo); let near = 400, best = null; // the nearest piece of quay at least 8 m long
      for (let i = floor((c.x - 400) / 512); i <= (c.x + 400) / 512; i++) for (let j = floor((c.z - 400) / 512); j <= (c.z + 400) / 512; j++) { const t = tile(i, j), A = t?.areas; if (A) for (let k = 0; k < A.n; k++) if (A.kind[k] === 8) for (let q = A.ring0[k]; q < A.ring0[k + 1]; q++) for (let p = A.pt0[q], e = A.pt0[q + 1], o = e - 1; p < e; o = p++) {
        const x0 = A.xz[o * 2] / 16, z0 = A.xz[o * 2 + 1] / 16, x1 = A.xz[p * 2] / 16, z1 = A.xz[p * 2 + 1] / 16, l = hypot(x1 - x0, z1 - z0), rim = v => v < 0.1 || v > 511.9; if (l < 8 || x0 === x1 && rim(x0) || z0 === z1 && rim(z0)) continue; const x = (x0 + x1) / 2, z = (z0 + z1) / 2, d = hypot(x + i * 512 - c.x, z + j * 512 - c.z); if (d > near) continue;
        for (const e of sides) { const nx = e * (z1 - z0) / l, nz = -e * (x1 - x0) / l, inside = (X, Z) => { let odd = false; for (let k = 0; k < A.n; k++) if (A.kind[k] === 8) for (let q = A.ring0[k]; q < A.ring0[k + 1]; q++) for (let p = A.pt0[q], e = A.pt0[q + 1], o = e - 1; p < e; o = p++) { const a = A.xz[p * 2] / 16, b = A.xz[p * 2 + 1] / 16, f = A.xz[o * 2] / 16, h = A.xz[o * 2 + 1] / 16; if (b > Z !== h > Z && X < (f - a) * (Z - b) / (h - b) + a) odd = !odd; } return odd; };
          if (inside(x + nx * 2, z + nz * 2) || inside(x + nx * 15, z + nz * 15) || inside(x + nx * 40, z + nz * 40)) continue; near = d; const H = t.height, y = max(1.2, H[round(z / 16) * 33 + round(x / 16)]); best = [x + i * 512, z + j * 512, min(y, 3.5), +nx.toFixed(4), +nz.toFixed(4), big]; } } }
      if (best) slips.push(best); }
    // Deck ends whose slab (crossmesh.js, apron) reaches over the border of a tile: here both tiles are at hand. Long slabs for a small step would bury the street and its parked cars: left out. [x, z, height, away from the deck, width, slope, length]
    const { structures } = await import('./crossmesh.js'), slabs = [], ground = (x, z) => { const i = floor(x / 512), j = floor(z / 512), t = tile(i, j); if (!t) return -99; const a = x - i * 512, b = z - j * 512, f = (t.pit ??= F.dig(t, t.height) ?? 0) ? F.floorOf(t.pit, a, b) : NaN; return f === f ? f : F.heightAt(t.height, a, b); };
    // Railings with the same floor on both sides: where outlines of two tiles overlap at the border, or two of one tile lie side by side. Left out: { tile: [x, z, y] }.
    const open = {}, floors = t => t.floors ??= [t.walks, t.roads, t.decks].flatMap(L => Array.from({ length: L.n }, (_, k) => k).filter(k => L === t.decks ? ![1, 4].includes(L.kind[k] & 15) : L.kind[k] & 16).map(k => { const m = F.deckMesh(L, k, () => 0), e = [0, 1].flatMap(a => { const v = m.v.map(p => p[a]); return [min(...v), max(...v)]; }); return [m, ...e]; }));
    const floorAt = (x, z, y) => { for (let i = floor((x - 1) / 512); i <= (x + 1) / 512; i++) for (let j = floor((z - 1) / 512); j <= (z + 1) / 512; j++) { const t = tile(i, j), a = (x - i * 512) * 16, b = (z - j * 512) * 16; if (t && floors(t).some(([m, x0, x1, z0, z1]) => a >= x0 && a <= x1 && b >= z0 && b <= z1 && abs(F.deckY(m, a, b) - y) < 0.45)) return true; } return false; };
    for (const name of readdirSync(new URL('w/', DATA))) { const [i, j] = name.split(/[_.]/).map(Number), t = tile(i, j), log = { ends: [], bars: [] }; structures(t, t.height, around({ rows, stations: [] }, i, j).great, [], [], [], undefined, log);
      for (const [a, b, nx, nz] of log.bars) if ([0.1, 0.3, 0.5, 0.7, 0.9].every((u, k) => (k % 4 ? [-1, -0.7, 0.7, 1] : [-0.35, 0.35]).every(o => floorAt(mix(a[0], b[0], u) + nx * o + i * 512, mix(a[2], b[2], u) + nz * o + j * 512, mix(a[1], b[1], u))))) (open[i + '_' + j] ??= []).push([0, 2, 1].map(e => +((a[e] + b[e]) / 2).toFixed(2)));
      for (const [x0, z0, y0, x1, z1, y1, nx, nz] of log.ends) { const y = (y0 + y1) / 2, X = (x0 + x1) / 2 + i * 512, Z = (z0 + z1) / 2 + j * 512, ends = [[x0 + i * 512, z0 + j * 512], [x1 + i * 512, z1 + j * 512]];
      for (let g = 0; g < 0.11; g += 0.02) { const n = ends.map(([a, b]) => { for (let d = 1.5; d <= 36; d += 1.5) if (y - g * d < ground(a + nx * d, b + nz * d) + 0.02) return d; return 0; }); if (n[0] && n[1]) { if (max(...n) < 30 * (y - ground(X + nx * 0.5, Z + nz * 0.5)) + 5) slabs.push([X, Z, y, nx, nz, hypot(x1 - x0, z1 - z0), g, max(...n)].map(v => +v.toFixed(3))); break; } } } if (tiles.size > 300) tiles.clear(); }
    writeFileSync(OUT, JSON.stringify({ rows, gates, slips, stations, rooms, slabs, open })); console.log(`data/crossings.json: ${Object.values(open).flat().length} railings across paths, ${slabs.length} slabs over borders, ${Object.keys(rows).length} crossings, ${gates.length} gates, ${slips.length} landings, ${stations.length} stations`);
  }
  // ---- checks
  const { rows } = JSON.parse(readFileSync(OUT)), bad = [], notes = [], say = (r, m) => bad.push(`${r.id}: ${m}`); let sum = 0;
  for (const r of TABLE) {
    const B = rows[r.id]; if (!B) { say(r, 'no data'); continue; } const D = design(r, B), { hi, lo } = D, R = reach(r); sum += D.beams.length;
    if (D.beams.some(o => [...o.p, ...o.q, o.w, o.h].some(v => !Number.isFinite(v)))) say(r, 'a beam that is not a number');
    const peak = max(...D.beams.flatMap(o => [o.p[1], o.q[1]])); if (peak > max(r.tower ?? 0, r.finial ?? 0, hi(0) + 60) + 12) say(r, `a beam ${peak.toFixed(0)} m up`);
    // Nothing in the way of traffic: over each deck 4.6 m stay clear (2.4 m over a footway), solids and pictures alike.
    const hits = new Map(), clear = r.id === 'wards' || r.id === 'highbridge' ? 2.4 : 4.4; for (const o of D.beams) { if ([RAIL, HEAD, BULB, BEACON, WOOD].includes(o.mat) || o.solid === 'rail' || o.tint === TAR) continue; const f = frame(o), n = ceil(f.l / 1.5); for (let i = 0; i <= n; i++) { const c = o.p.map((v, k) => mix(v, o.q[k], i / n)), e = [0, 1, 2].map(k => (abs(f.x[k]) * o.w + abs(f.y[k]) * o.h) / 2 - 0.02);
      for (const y of r.two ? [hi, lo] : [hi]) for (const [l, q] of r.rail || !B.ways.length ? B.decks : B.ways.map(([a, b]) => [r.id === 'brooklyn' && a > 0 && abs(c[0]) > 414 ? 3.7 : max(a, B.left), min(b, B.right)])) if (c[2] + e[2] > l + 1 && c[2] - e[2] < q - 1 && c[1] + e[1] > y(c[0]) + 0.05 && c[1] - e[1] < y(c[0]) + (q - l < 4 ? 2.4 : clear) && c[0] < R - 1 && c[0] > D.R0 + 1) { const key = `${o.solid} ${o.mat} t ${c[2].toFixed(0)} up ${(c[1] - y(c[0])).toFixed(0)}`; if (!hits.has(key)) hits.set(key, []); hits.get(key).push(round(c[0])); } } }
    for (const [k, v] of [...hits].slice(0, 6)) say(r, `in the way: ${k} at s ${v.slice(0, 4)} (${v.length})`);
    // A line needs an edge at least every 25 m along the whole crossing, up to 60 m over the road.
    const marks = new Set(); let count = 0; for (const make of solidChunks(D, B).values()) for (let list = make(), i = 0; i < list.length; i += 9) { count++; if (list[i + 8] !== 1 && list[i + 8] !== 65) continue; const s = (list[i] - B.X) * B.dx + (list[i + 2] - B.Z) * B.dz, top = list[i + 1] + list[i + 4] - hi(s); if (top > -9 && top < 60) for (let k = floor(s - list[i + 3]); k <= s + list[i + 3]; k++) marks.add(k); }
    let gap = 0, last = D.R0; for (let s = ceil(D.R0); s <= R; s++) if (marks.has(s) || s > R - 1) { gap = max(gap, s - last); last = s; } if (gap > 25) say(r, `nothing to hold for ${gap} m`);
    // No road, path or deck over water lies far under the lowest level of its crossing, or in the river.
    { const seen = new Map(); for (let i = floor((B.X - R) / 512); i <= (B.X + R) / 512; i++) for (let j = floor((B.Z - R) / 512); j <= (B.Z + R) / 512; j++) { const T = tile(i, j); if (!T?.cover) continue; for (const [n, P] of [['road', T.roads], ['path', T.walks], ['deck', T.decks]]) for (let k = 0; k < P.n; k++) if (n === 'deck' ? (P.kind[k] & 15) !== 4 : P.kind[k] & 16) for (let q = P.pt0[P.ring0[k]]; q < P.pt0[P.ring0[k + 1]]; q++) {
      const x = P.xz[q * 2] / 16, z = P.xz[q * 2 + 1] / 16, a = x + i * 512 - B.X, b = z + j * 512 - B.Z, s = a * B.dx + b * B.dz, t = b * B.dx - a * B.dz, y = P.y[q]; if (abs(s) > R - 2 || t < B.left - 1 || t > B.right + 1 || T.height[min(round(z / 16), 32) * 33 + min(round(x / 16), 32)] > -2.5) continue; if (!(y > lo(s) - 5)) { const key = `${n} of tile ${i}_${j}`; seen.set(key, [...seen.get(key) ?? [], `s ${s.toFixed(0)} t ${t.toFixed(0)} y ${(+y).toFixed(0)} under ${lo(s).toFixed(0)}`]); } } }
      for (let s = -R; s < R; s += 8) for (let t = B.left; t < B.right; t += 3) { const x = B.X + B.dx * s - B.dz * t, z = B.Z + B.dz * s + B.dx * t, i = floor(x / 512), j = floor(z / 512), T = tile(i, j), u = (x - i * 512) * 16, v = (z - j * 512) * 16; if (!T?.cover || T.height[round(v / 256) * 33 + round(u / 256)] > -2.5) continue; // a road on the ground where there is no ground
        for (let k = 0; k < T.roads.n; k++) if (!(T.roads.kind[k] & 16)) { let odd = false; for (let q = T.roads.ring0[k]; q < T.roads.ring0[k + 1]; q++) for (let p = T.roads.pt0[q], e = T.roads.pt0[q + 1], o = e - 1; p < e; o = p++) { const A = T.roads.xz, a = A[p * 2], b = A[p * 2 + 1], c = A[o * 2], d = A[o * 2 + 1]; if (b > v !== d > v && u < (c - a) * (v - b) / (d - b) + a) odd = !odd; } if (odd) { const key = `road ${k} of tile ${i}_${j}, no bit 16`; seen.set(key, [...seen.get(key) ?? [], `s ${s.toFixed(0)} t ${t.toFixed(0)} on the water`]); } } }
      for (const [k, v] of seen) notes.push(`${r.id}: ${k}: ${v.length} points too low: ${v.slice(0, 3).join(', ')}`); }
    // Roads that go on past the state line lie on the deck drawn here or on one of the tiles.
    if (r.outside) { let bare = 0; const inside = (P, k, u, v) => { let odd = false; for (let q = P.ring0[k]; q < P.ring0[k + 1]; q++) for (let p = P.pt0[q], e = P.pt0[q + 1], o = e - 1; p < e; o = p++) { const a = P.xz[p * 2], b = P.xz[p * 2 + 1], c = P.xz[o * 2], d = P.xz[o * 2 + 1]; if (b > v !== d > v && u < (c - a) * (v - b) / (d - b) + a) odd = !odd; } return odd; };
      for (const p of pieces(r, { x: B.X, z: B.Z }, R)) for (let q = 0, n = ceil(hypot(p[3] - p[0], p[4] - p[1]) / 5); q < n; q++) { const x = mix(p[0], p[3], (q + 0.5) / n), z = mix(p[1], p[4], (q + 0.5) / n), s = (x - B.X) * B.dx + (z - B.Z) * B.dz, t = (z - B.Z) * B.dx - (x - B.X) * B.dz, i = floor(x / 512), j = floor(z / 512), T = tile(i, j); if (s > 0 || s < -R - 30 || B.end > s && B.decks.some(([a, b]) => t > a && t < b)) continue;
        if (![T?.decks, T?.roads].some(P => P && Array.from({ length: P.n }, (_, k) => k).some(k => (P === T.decks || P.kind[k] & 16) && inside(P, k, (x - i * 512) * 16, (z - j * 512) * 16)))) bare++; } if (bare) say(r, `${bare * 5} m of its roads have no deck`); }
    // How far the graph lies from the profile the steelwork follows.
    const far = []; for (const p of pieces(r, { x: B.X, z: B.Z }, R)) { const s = (p[0] - B.X) * B.dx + (p[1] - B.Z) * B.dz, t = (p[1] - B.Z) * B.dx - (p[0] - B.X) * B.dz; if (abs(s) < R && abs(t) < 40) far.push(min(abs(p[2] - hi(s)), abs(p[2] - lo(s)))); }
    far.sort((a, b) => a - b); console.log(`${r.name}: ${D.beams.length} beams, ${count} boxes, deck ${B.left.toFixed(1)}..${B.right.toFixed(1)} at ${hi(0).toFixed(1)} m, edge every ${gap} m, graph within ${(far[far.length * 0.5 | 0] ?? 0).toFixed(2)} m (half), ${(far[far.length * 0.9 | 0] ?? 0).toFixed(2)} (nine in ten)`);
  }
  // Stairs: every step at most 18 cm above the one before, 2.1 m free over each.
  for (const [, , , , foot, top] of STAIRS) { const k = kit([1, 1, 1]); stairBeams(k, foot, top); const T = k.beams.filter(o => o.solid === 'step').map(o => ({ y: o.p[1] + 0.1, a: min(o.p[0], o.q[0]), b: max(o.p[0], o.q[0]), l: o.p[2] - o.w / 2, r: o.p[2] + o.w / 2 })), H = [foot, ...T.map(o => o.y)].sort((a, b) => a - b);
    if (H.some((y, i) => i && y - H[i - 1] > 0.18) || abs(H[H.length - 1] - top) > 0.01) bad.push('stairs: a step over 18 cm'); for (const o of T) if (T.some(p => p.y > o.y + 0.01 && p.y - 0.2 < o.y + 2.1 && min(o.b, p.b) - max(o.a, p.a) > 0.35 && min(o.r, p.r) - max(o.l, p.l) > 0.1)) bad.push(`stairs: low head at ${o.y.toFixed(1)}`); }
  if (notes.length) console.log('In the tiles, for the baker:\n' + notes.join('\n'));
  console.log(`${sum} beams`); if (bad.length) { console.error(bad.join('\n')); process.exitCode = 1; }
}
