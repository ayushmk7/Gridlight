// The one projection of the city (plan/world.md 3). Metres; Times Square is 0, 0; Manhattan's avenues run along z, +z downtown.
// North is not -z: NORTH is the way to it in (x, z). Heights are metres above NAVD88. Self-check: node js/geo.js
export const LAT0 = 40.7580, LON0 = -73.9855, KY = 111049, KX = 84441, ROT = 28.95 * Math.PI / 180; // KY, KX: metres in a degree here
export const BOX = { x0: -10240, x1: 30720, z0: -21504, z1: 36864 }; // all that is baked
const C = Math.cos(ROT), S = Math.sin(ROT);
const NORTH = { x: -S, z: -C };
export function project(lat, lon, out = {}) { const e = (lon - LON0) * KX, n = (lat - LAT0) * KY; out.x = e * C - n * S; out.z = -(e * S + n * C); return out; }
export function unproject(x, z) { return { lat: LAT0 - (x * S + z * C) / KY, lon: LON0 + (x * C - z * S) / KX }; }

// EPSG:2263 (NAD83, New York Long Island, US survey feet): Lambert conformal conic with two standard parallels, inverted.
// NAD83 and WGS84 lie 0.92 m apart here: SHIFT is the median over 40,000 building corners that the city publishes in both, the same within 1 cm from Rockaway to the Bronx.
const SHIFT = [-0.547, -0.742], D = Math.PI / 180, A = 6378137, E = Math.sqrt(2 / 298.257222101 - 1 / 298.257222101 ** 2), FOOT = 1200 / 3937;
const m = p => Math.cos(p) / Math.sqrt(1 - (E * Math.sin(p)) ** 2), t = p => Math.tan(Math.PI / 4 - p / 2) / ((1 - E * Math.sin(p)) / (1 + E * Math.sin(p))) ** (E / 2);
const P1 = (41 + 2 / 60) * D, P2 = (40 + 40 / 60) * D, N = Math.log(m(P1) / m(P2)) / Math.log(t(P1) / t(P2)), F = A * m(P1) / (N * t(P1) ** N), R0 = F * t((40 + 10 / 60) * D) ** N;
export function from2263(X, Y, out = {}) {
  const x = X * FOOT - 300000, y = R0 - Y * FOOT, u = (Math.hypot(x, y) / F) ** (1 / N);
  let p = Math.PI / 2 - 2 * Math.atan(u); for (let i = 0; i < 5; i++) p = Math.PI / 2 - 2 * Math.atan(u * ((1 - E * Math.sin(p)) / (1 + E * Math.sin(p))) ** (E / 2));
  project(p / D, Math.atan2(x, y) / N / D - 74, out); out.x += SHIFT[0]; out.z += SHIFT[1]; return out;
}

if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('geo.js')) {
  const near = (p, x, z, by, what) => { if (!(Math.hypot(p.x - x, p.z - z) < by)) throw new Error(`${what}: ${p.x}, ${p.z} is not ${x}, ${z}`); };
  for (const [what, lat, lon, x, z] of [['Times Square', 40.758, -73.9855, 0, 0], ['Empire State', 40.74844, -73.98566, 502, 936], ['Brooklyn Bridge', 40.7061, -73.9969, 1947, 5509],
    ['Coney Island', 40.5749, -73.9857, 9827, 17800], ['Yankee Stadium', 40.8296, -73.9262, 533, -9381], ['St George ferry', 40.6437, -74.0736, -366, 14708]]) {
    near(project(lat, lon), x, z, 1, what); const g = unproject(x, z); near(project(g.lat, g.lon), x, z, 1e-6, what + ' and back');
  }
  near(project(LAT0 + 0.01, LON0), NORTH.x * KY * 0.01, NORTH.z * KY * 0.01, 1e-6, 'north');
  const corner = project(40.768618076139, -73.986345175074); near(from2263(988032.725, 219302.343), corner.x, corner.z, 0.03, 'a corner on 57th Street known in both systems');
  console.log('geo.js: ok');
}
