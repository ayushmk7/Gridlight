// Parks, playgrounds and graveyards of the city: lamps, benches, rocks, everything that grows below the trees, pigeons, and the hand-made parts of Central Park.
// What stands where comes with the tiles (js/green.js, in the worker): ctx.green, see gather().
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { KERB, peek } from './green.js';

const { min, max, abs, hypot, floor, PI } = Math;
const clamp = (v, a, b) => min(max(v, a), b), lerp = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };



function lattice(rand) { // value noise
  const table = Float32Array.from({ length: 4096 }, rand);
  return (x, z) => {
    const i = floor(x), j = floor(z), a = x - i, b = z - j, u = a * a * (3 - 2 * a), w = b * b * (3 - 2 * b), h = (p, q) => table[(p & 63) + (q & 63) * 64];
    return lerp(lerp(h(i, j), h(i + 1, j), u), lerp(h(i, j + 1), h(i + 1, j + 1), u), w);
  };
}


// ---------------------------------------------------------------- Drawing
// Two maps of the 256 m round the camera, one texel a metre. A: height, metres to the shore, metres to the paving (both negative inside), thicket.
// B: lamp light, kind of paving (0 gravel, 0.5 asphalt, 1 terrace), lawn, bare soil (flower beds, under rocks).
export const TURF_GLSL = `
uniform vec2 uTurfAt; // where 0, 0 really is
// Colour of grass, the same for the ground and the blades on it. lawn: 1 mown.
vec3 turf(vec2 p, float lawn) {
  p += uTurfAt; float big = noise2(p * 0.05), mid = noise2(p * 0.31 + 11.0);
  vec3 sum = mix(vec3(0.050, 0.100, 0.018), vec3(0.108, 0.152, 0.034), 0.55 * big + 0.45 * mid);
  sum = mix(sum, vec3(0.078, 0.142, 0.028) * (0.85 + 0.3 * mid) * (1.0 + 0.10 * sin(dot(p, vec2(0.62, 0.36)))), lawn * 0.7); // faint mower stripes
  return sum * (uSeason.y + uSeason.x * vec3(1.12, 1.28, 0.75)) + uSeason.z * mix(sum * vec3(1.1, 0.95, 0.8), vec3(0.17, 0.130, 0.045), (0.2 + 0.5 * mid) * (1.0 - 0.5 * lawn))
    + uSeason.w * mix(vec3(0.135, 0.112, 0.060), vec3(0.085, 0.092, 0.038), 0.7 * big + 0.3 * lawn);
}
`;
const PARK_GLSL = `
uniform float uParkY; uniform sampler2D uParkA, uParkB; uniform vec4 uParkBox;
vec4 parkA(vec2 p) { vec4 a = textureLod(uParkA, (p - uParkBox.xy) * uParkBox.zw, 0.0); a.r += uParkY; return a; }
vec4 parkB(vec2 p) { return textureLod(uParkB, (p - uParkBox.xy) * uParkBox.zw, 0.0); }
const vec3 LAMP = vec3(1.0, 0.62, 0.32);
// Light that has bounced about between leaves and lawn. The scene has no bounce of its own, and shade under trees went black.
vec3 bounce() { return (uSkyColor * 0.25 + uHorizonColor * 0.55) * (1.0 - 0.3 * uNight) * (0.55 + 0.45 * uGolden + 0.8 * uNight); }
` + TURF_GLSL;
// Gusts are long fronts that travel downwind across the whole city; trees (foliage.js), grass and shrubs all bend to the same ones.
export const GUST_GLSL = `
uniform vec2 uGust;
float gustWave(vec2 p) {
  vec2 g = p - uGust; float a = dot(g, vec2(0.894, 0.447)), b = dot(g, vec2(-0.447, 0.894));
  float front = 0.5 + 0.5 * sin(a * 0.075 + 1.4 * sin(b * 0.021) + 0.8 * sin(b * 0.047 + a * 0.013));
  return 0.18 + 1.15 * front * front * front * (0.4 + 0.6 * sin(b * 0.033 + 1.3 * sin(a * 0.017)) * sin(b * 0.033 + 1.3 * sin(a * 0.017)));
}
`;
const WIND_GLSL = `${GUST_GLSL}
uniform vec4 uHero, uWake;
// Wind push at a place: the fronts that sway the trees in foliage.js, with finer ripples on top. Plants also lean away from the hero.
vec2 gustAt(vec2 p) {
  float gale = min(length(uWind), 18.0); vec2 dir = uWind / max(gale, 0.01), g = p - uGust, o = vec2(0.0);
  float k = gustWave(p), fine = noise2(g * 0.22);
  for (int i = 0; i < 2; i++) {
    vec4 h = i == 0 ? uHero : uWake; vec2 d = p - h.xz; float l = max(length(d), 0.03);
    if (h.w > 0.0 && l < 1.5) o += d / l * h.w * smoothstep(1.5, 0.3, l) * smoothstep(2.2, 1.2, abs(h.y - parkA(p).r));
  }
  return dir * min((0.8 + gale) * (0.02 + 0.055 * k + 0.05 * fine * fine), 1.1) + o * 1.3;
}
`;
const SNOW_GLSL = `
float snowAt(vec2 p, float keep) {
  return smoothstep(0.0, 0.12, uSnow) * smoothstep(0.42, 0.62, uSnow * keep + 0.55 * (0.6 * noise2(p * 0.45) + 0.4 * noise2(p * 2.3)));
}
`;
// Adds the shared uniforms and some code to one of three's materials.
function dress(ctx, mat, key, extra, { vPars = '', vNormal = '', vBody = '', fPars = '', fColor = '', fNormal = '', fGlow = '' }) {
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, extra);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + vPars)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + vNormal).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vBody);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${UNIFORMS_GLSL}${ctx.noiseGLSL}${fPars}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + fColor)
      .replace('#include <normal_fragment_maps>', fNormal).replace('#include <emissivemap_fragment>', fGlow);
  };
  mat.customProgramCacheKey = () => 'park-' + key;
  return mat;
}



// --- Stone, iron and wood
class Builder { // aP: four numbers per vertex, aC: three
  constructor() { this.p = []; this.n = []; this.uv = []; this.a = []; this.c = []; this.i = []; }
  v(x, y, z, nx, ny, nz, u, v, a = [0, 0, 0, 0], c = [0, 0, 0]) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v); this.a.push(...a); this.c.push(...c); return this.p.length / 3 - 1; }
  quad(A, B, C, D, a, uv, c) { // counter-clockwise seen from the front
    const e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], f = [D[0] - A[0], D[1] - A[1], D[2] - A[2]], n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = hypot(...n) || 1;
    uv ??= [[0, 0], [hypot(...e), 0], [hypot(...e), hypot(...f)], [0, hypot(...f)]];
    const k = [A, B, C, D].map((P, i) => this.v(...P, n[0] / l, n[1] / l, n[2] / l, ...uv[i], a, c));
    this.i.push(k[0], k[1], k[2], k[0], k[2], k[3]);
  }
  box(x, y, z, w, h, d, rot, a, c) { // centre, size, turn about y
    const s = Math.sin(rot), k = Math.cos(rot), P = (i, j, l) => { const p = i * w / 2, q = l * d / 2; return [x + p * k + q * s, y + j * h / 2, z - p * s + q * k]; };
    for (const [A, B, C, D, u, v] of [[[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1], w, h], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1], w, h], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1], d, h],
      [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1], d, h], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1], w, d], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], w, d]])
      this.quad(P(...A), P(...B), P(...C), P(...D), a, [[0, 0], [u, 0], [u, v], [0, v]], c);
  }
  lathe(x, y, z, prof, sides, a, c, sx = 1, sz = 1) { // prof: [radius, height]
    const rows = prof.map(([r, h], k) => {
      const [p, q] = [prof[max(k - 1, 0)], prof[min(k + 1, prof.length - 1)]], tr = q[0] - p[0], th = q[1] - p[1], l = hypot(tr, th) || 1;
      return Array.from({ length: sides + 1 }, (_, i) => { const t = i / sides * 2 * PI, C = Math.cos(t), S = Math.sin(t); return this.v(x + C * r * sx, y + h, z + S * r * sz, C * th / l, -tr / l, S * th / l, i / sides * 2 * PI * max(r, 0.3), h, typeof a === 'function' ? a(k) : a, c); });
    });
    for (let k = 1; k < rows.length; k++) for (let i = 0; i < sides; i++) { const [A, B, C, D] = [rows[k - 1][i], rows[k - 1][i + 1], rows[k][i + 1], rows[k][i]]; this.i.push(A, C, B, A, D, C); }
  }
  bar(A, B, t, a, c) { // square bar between two points
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l = hypot(...d), u = d.map(v => v / l), s = abs(u[1]) > 0.9 ? [1, 0, 0] : [u[2] / hypot(u[0], u[2]), 0, -u[0] / hypot(u[0], u[2])];
    const w = [u[1] * s[2] - u[2] * s[1], u[2] * s[0] - u[0] * s[2], u[0] * s[1] - u[1] * s[0]], at = (P, i, j) => P.map((v, k) => v + (s[k] * i + w[k] * j) * t / 2);
    const R = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) { const p = R[i], q = R[(i + 1) % 4]; this.quad(at(A, ...p), at(A, ...q), at(B, ...q), at(B, ...p), a, undefined, c); }
  }
  build(THREE) {
    const g = new THREE.BufferGeometry(), put = (k, a, s) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
    put('position', this.p, 3); put('normal', this.n, 3); put('uv', this.uv, 2); put('aP', this.a, 4); put('aC', this.c, 3); g.setIndex(this.i);
    return g;
  }
}
const ROUGH = [0, 0, 0, 0], IRON = [1, 0, 0, 0], DRESSED = [2, 0, 0, 0], POOL = [3, 0, 0, 0], GLASS = [4, 0, 0, 0], PALE = [5, 0, 0, 0], PLANK = [6, 0, 0, 0];

const putLamp = (g, x, h, z) => {
  g.lathe(x, h, z, [[0.20, -0.1], [0.19, 0.14], [0.11, 0.30], [0.085, 0.75], [0.055, 0.85], [0.045, 2.95], [0.11, 3.05], [0.12, 3.12]], 6, IRON);
  g.lathe(x, h + 3.12, z, [[0.10, 0], [0.20, 0.16], [0.205, 0.32], [0.15, 0.46]], 6, GLASS);
  g.lathe(x, h + 3.57, z, [[0.19, 0], [0.13, 0.10], [0.03, 0.16], [0.03, 0.24], [0, 0.28]], 6, IRON);
}, putBin = (g, x, h, z) => g.lathe(x, h, z, [[0.24, -0.05], [0.27, 0.45], [0.30, 0.86], [0.32, 0.90], [0.27, 0.90], [0.25, 0.5], [0, 0.5]], 9, IRON);
function putFountain(g, x, y, z, R) { // a round basin, a stem and two bowls
  g.lathe(x, y, z, [[R + 0.25, -0.3], [R + 0.25, 0.12], [R + 0.05, 0.16], [R, 0.46], [R + 0.14, 0.50], [R + 0.14, 0.60], [R - 0.34, 0.60], [R - 0.34, 0.1]], 40, DRESSED);
  g.lathe(x, y + 0.46, z, [[R - 0.3, 0], [0, 0.001]], 32, POOL);
  g.lathe(x, y, z, [[0.95, 0.1], [0.9, 0.55], [0.5, 0.72], [0.28, 1.0], [0.24, 1.35], [0.42, 1.5], [1.35, 1.72], [1.5, 1.86], [1.42, 1.88], [1.1, 1.80]], 20, DRESSED);
  g.lathe(x, y + 1.82, z, [[1.36, 0], [0.12, 0.001], [0.13, 0.5], [0.22, 0.62], [0.55, 0.74], [0.60, 0.82], [0.1, 0.80], [0.07, 0.95], [0, 1.0]], 16, k => k < 1 ? POOL : DRESSED);
}
const stoneMat = (ctx, P, many = '') => dress(ctx, new ctx.THREE.MeshStandardMaterial({ roughness: 0.9 }), 'stone' + many, P.maps, {
    vPars: 'attribute vec4 aP; flat varying float vM; varying vec2 vU; varying vec3 vW, vN;', vBody: many ? 'vM = aP.x; vU = uv; vW = (instanceMatrix * vec4(position, 1.0)).xyz; vN = mat3(instanceMatrix) * normal;' : 'vM = aP.x; vU = uv; vW = (modelMatrix * vec4(position, 1.0)).xyz; vN = normal;',
    fPars: PARK_GLSL + SKY_GLSL + 'flat varying float vM; varying vec2 vU; varying vec3 vW, vN;',
    fColor: `vec2 gW = vW.xz + uTurfAt; float px = max(max(fwidth(vW.x), fwidth(vW.z)), max(fwidth(vW.y), 1e-4)), n1 = noise2(vU * 1.3 + gW * 0.1), n2 = noise2(vU * 9.0), glow = 0.0, shine = 0.0; vec2 sl = vec2(0.0);
      if (vM < 0.5) { // coursed schist
        float row = floor(vU.y / 0.24 + 0.3 * noise2(vec2(vU.x * 0.7, 3.0))), len = 0.42 + 0.3 * hash11(row + 5.0), u = vU.x / len + hash11(row) * 7.0 + 0.2 * n1, id = hash21(vec2(floor(u), row));
        float gap = min(min(fract(u), 1.0 - fract(u)) * len, (0.5 - abs(fract(vU.y / 0.24 + 0.3 * noise2(vec2(vU.x * 0.7, 3.0))) - 0.5)) * 0.24);
        diffuseColor.rgb = mix(vec3(0.17, 0.165, 0.16), vec3(0.27, 0.235, 0.19), id) * (0.72 + 0.35 * n1 + 0.25 * n2) * (1.0 - 0.55 * lineCover(gap, 0.014, px));
        sl = noiseSlope2(vU * 7.0).yz * 0.10 * detailFade(px, 7.0);
      } else if (vM < 1.5) { diffuseColor.rgb = vec3(0.020, 0.030, 0.024) * (0.8 + 0.4 * n1); roughnessFactor = 0.42; }
      else if (vM < 2.5) { diffuseColor.rgb = vec3(0.34, 0.315, 0.27) * (0.70 + 0.30 * n1 + 0.18 * n2) * (1.0 - 0.3 * smoothstep(0.55, 0.8, noise2(vec2(vU.x * 2.2, vU.y * 0.6)))); sl = noiseSlope2(vU * 20.0).yz * 0.04 * detailFade(px, 20.0); }
      else if (vM < 3.5) { vec3 w = noiseSlope2(gW * 5.0 + uTime * vec2(1.3, 1.0)), z = noiseSlope2(gW * 11.0 - uTime * vec2(1.6, 2.2)); sl = (w.yz + z.yz) * 0.10 * (1.0 - uSeason.w) * detailFade(px, 8.0); diffuseColor.rgb = mix(vec3(0.035, 0.060, 0.055), vec3(0.30, 0.34, 0.36), uSeason.w); roughnessFactor = 0.12; shine = 1.0; }
      else if (vM < 4.5) { diffuseColor.rgb = vec3(0.55, 0.53, 0.47); roughnessFactor = 0.25; glow = 1.0; }
      else if (vM < 5.5) { diffuseColor.rgb = vec3(0.40, 0.385, 0.33) * (0.85 + 0.2 * n1); roughnessFactor = 0.5; }
      ${many && 'else if (vM > 6.5) { diffuseColor.rgb = (vM < 7.5 ? vec3(0.50, 0.075, 0.045) : vM < 8.5 ? vec3(0.045, 0.16, 0.30) : vec3(0.55)) * (0.85 + 0.2 * n1); roughnessFactor = 0.45; }'}
      else { diffuseColor.rgb = vec3(0.19, 0.145, 0.10) * (0.65 + 0.5 * hash11(floor(vU.y / 0.16)) + 0.2 * n2) * (1.0 - 0.7 * lineCover(abs(fract(vU.y / 0.16) - 0.5) * 0.16 - 0.07, 0.008, px)); }
      float moss = (vM < 0.5 || (vM > 1.5 && vM < 2.5)) ? smoothstep(0.62, 0.80, noise2(gW * 0.8 + vW.y * 1.4) + 0.12 * n2) * 0.7 : 0.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.060, 0.082, 0.028) * (0.6 + 0.8 * n2), moss);
      float snow = shine + glow > 0.0 ? 0.0 : smoothstep(0.0, 0.3, uSnow) * smoothstep(0.55, 0.8, vN.y + 0.25 * (n1 - 0.5) + 0.2 * (uSnow - 0.6)) * (vM > 5.5 ? 0.45 : 1.0);
      diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.35 * uWet), vec3(0.78, 0.81, 0.86), snow); roughnessFactor = mix(mix(roughnessFactor, roughnessFactor * 0.5, uWet), 0.85, snow);`,
    fNormal: `vec3 tU = abs(vN.y) > 0.7 ? vec3(1, 0, 0) : normalize(vec3(vN.z, 0.0, -vN.x)), tV = normalize(cross(vN, tU)), nW = normalize(normalize(vN) - tU * sl.x - tV * sl.y); normal = normalize(mat3(viewMatrix) * nW);`,
    fGlow: `vec3 toEye = normalize(cameraPosition - vW);
      if (shine > 0.5) totalEmissiveRadiance += skyColor(reflect(-toEye, vec3(nW.x, abs(nW.y), nW.z))) * (0.04 + 0.96 * pow(1.0 - clamp(dot(toEye, nW), 0.0, 1.0), 5.0));
      totalEmissiveRadiance += diffuseColor.rgb * LAMP * uNight * (0.04 + 1.2 * parkB(vW.xz).r * exp(-max(vW.y - parkA(vW.xz).r - 1.0, 0.0) * 0.35)) + diffuseColor.rgb * bounce() * 0.7 * (1.0 - 0.6 * snow) + glow * vec3(1.0, 0.66, 0.34) * smoothstep(0.1, 0.6, uNight) * 4.0;`,
  });
// A frame on the bridge: s along it, t across it, y world height.
const onBridge = q => (s, t, y) => [q.x + q.c * s - q.s * t, y, q.z + q.s * s + q.c * t];
function stoneBridge(g, P, q) {
  const low = q.low, at = onBridge(q), L = q.length / 2, W = q.width / 2, N = 40, S = 8.2, top = s => P.deckY(q, s), crown = q.y - 0.62;
  const under = s => abs(s) < S ? low - 0.3 + (crown - low + 0.3) * Math.sqrt(1 - (s / S) ** 2) : low - 1.6;
  const cuts = [...new Set([...Array.from({ length: N + 1 }, (_, i) => -L + i * 2 * L / N), -S, S, -S * 0.97, S * 0.97])].sort((a, b) => a - b);
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1], b = cuts[i], ya = top(a), yb = top(b), m = (a + b) / 2, ua = under(abs(a) === S ? S * (abs(m) < S ? 0.99999 : 1.1) : a), ub = under(abs(b) === S ? S * (abs(m) < S ? 0.99999 : 1.1) : b), H = 0.95, O = W + 0.36;
    g.quad(at(a, W, ya), at(b, W, yb), at(b, -W, yb), at(a, -W, ya), DRESSED, [[a, 0], [b, 0], [b, 2 * W], [a, 2 * W]]);
    if (abs(m) < S) g.quad(at(a, -O, ua), at(b, -O, ub), at(b, O, ub), at(a, O, ua), ROUGH, [[a, 0], [b, 0], [b, 5], [a, 5]]);
    for (const e of [1, -1]) {
      const f = (A, B, C, D, M, uv) => e > 0 ? g.quad(A, B, C, D, M, uv) : g.quad(B, A, D, C, M, [uv[1], uv[0], uv[3], uv[2]]);
      f(at(a, e * O, ua), at(b, e * O, ub), at(b, e * O, yb + H), at(a, e * O, ya + H), ROUGH, [[a, ua], [b, ub], [b, yb + H], [a, ya + H]]);
      f(at(b, e * W, yb), at(a, e * W, ya), at(a, e * W, ya + H), at(b, e * W, yb + H), ROUGH, [[b, 0], [a, 0], [a, H], [b, H]]);
      const c0 = W - 0.06, c1 = O + 0.07; // coping
      f(at(a, e * c1, ya + H + 0.14), at(b, e * c1, yb + H + 0.14), at(b, e * c0, yb + H + 0.14), at(a, e * c0, ya + H + 0.14), DRESSED, [[a, 0], [b, 0], [b, 0.5], [a, 0.5]]);
      f(at(a, e * c1, ya + H - 0.02), at(b, e * c1, yb + H - 0.02), at(b, e * c1, yb + H + 0.14), at(a, e * c1, ya + H + 0.14), DRESSED, [[a, 0], [b, 0], [b, 0.16], [a, 0.16]]);
      f(at(b, e * c0, yb + H - 0.02), at(a, e * c0, ya + H - 0.02), at(a, e * c0, ya + H + 0.14), at(b, e * c0, yb + H + 0.14), DRESSED, [[b, 0], [a, 0], [a, 0.16], [b, 0.16]]);
      if (abs(m) < S) { const v = s => under(s) + 0.42 * Math.sqrt(1 - 0.35 * (s / S) ** 2); // the ring of arch stones stands proud
        f(at(a, e * (O + 0.06), ua), at(b, e * (O + 0.06), ub), at(b, e * (O + 0.06), v(b)), at(a, e * (O + 0.06), v(a)), DRESSED, [[a, 0], [b, 0], [b, 0.42], [a, 0.42]]); }
    }
  }
  for (const s of [-L, L]) for (const e of [-1, 1]) { const [x, , z] = at(s, e * (W + 0.18), 0), y = P.heightAt(x, z); g.box(x, y + 0.45, z, 0.75, 1.7, 0.75, -q.angle, ROUGH); g.box(x, y + 1.36, z, 0.9, 0.14, 0.9, -q.angle, DRESSED); }
}
function ironBridge(g, P, q) {
  const at = onBridge(q), L = q.length / 2, W = q.width / 2, N = 20, top = s => P.deckY(q, s);
  for (let i = 0; i < N; i++) {
    const a = -L + i * 2 * L / N, b = a + 2 * L / N, ya = top(a), yb = top(b);
    g.quad(at(a, W, ya), at(b, W, yb), at(b, -W, yb), at(a, -W, ya), PLANK, [[0, a], [0, b], [2 * W, b], [2 * W, a]]);
    g.quad(at(a, -W, ya - 0.12), at(b, -W, yb - 0.12), at(b, W, yb - 0.12), at(a, W, ya - 0.12), PLANK);
    for (const e of [-1, 1]) {
      const T = e * W, low = s => top(s) - 0.22 - 0.75 * (s / L) ** 2;
      g.bar(at(a, T, ya - 0.06), at(b, T, yb - 0.06), 0.16, PALE); g.bar(at(a, T, low(a)), at(b, T, low(b)), 0.13, PALE);
      g.bar(at(a, T, ya + 1.05), at(b, T, yb + 1.05), 0.09, PALE); g.bar(at(a, T, ya + 0.16), at(b, T, yb + 0.16), 0.05, PALE); g.bar(at(a, T, ya + 0.88), at(b, T, yb + 0.88), 0.04, PALE);
      g.bar(at(a, T, low(a)), at(a, T, ya + 1.05), i % 4 ? 0.05 : 0.11, PALE);
      const m = (a + b) / 2, ym = (ya + yb) / 2 + 0.52, C = Array.from({ length: 9 }, (_, k) => at(m + 0.34 * Math.sin(k * PI / 4), T, ym + 0.34 * Math.cos(k * PI / 4))); // a ring in each panel
      for (let k = 0; k < 8; k++) g.bar(C[k], C[k + 1], 0.035, PALE);
    }
  }
  for (const s of [-L, L]) for (const e of [-1, 1]) { const [x, , z] = at(s, e * W, 0), y = P.heightAt(x, z); g.box(x, y + 0.45, z, 0.5, 1.7, 0.5, 0, DRESSED); g.lathe(x, y + 1.3, z, [[0.36, 0], [0.36, 0.08], [0.1, 0.16], [0.18, 0.34], [0, 0.5]], 8, DRESSED); }
  for (const e of [-1, 1]) { const [x, , z] = at(e * (L - 0.5), 0, 0); g.box(x, q.low - 0.2, z, 1.4, 1.5, q.width + 0.5, -q.angle, ROUGH); }
}

// --- Instances: sorted into cells once, copied to the GPU buffer by what the camera can see.
// items: [x, y, z, seed, kind, turn, scale]. Plants turn and scale in the shader, solid things (matrix: true) by their matrix.
class Scatter {
  constructor(ctx, geo, mats, items, { name, range, from = 0, shadow = false, layer = 0, matrix = false, stretch }) {
    const { THREE } = ctx, C = 20, cells = new Map();
    for (const it of items) { const k = floor(it[0] / C) + ',' + floor(it[2] / C); (cells.get(k) ?? cells.set(k, []).get(k)).push(it); }
    this.range = range; this.from = from; this.cells = [...cells.values()].map(list => {
      const y = list.reduce((s, i) => s + i[1], 0) / list.length, m = new Float32Array(list.length * 16), a = new Float32Array(list.length * 4), M = new THREE.Matrix4(), S = new THREE.Vector3();
      list.forEach((it, i) => {
        if (matrix) M.makeRotationY(it[5]).scale(stretch ? stretch(it, S) : S.setScalar(it[6])); else M.identity();
        M.setPosition(it[0], it[1], it[2]).toArray(m, i * 16); a.set([it[3], it[4], it[5], it[6]], i * 4);
      });
      return { n: list.length, m, a, ball: new THREE.Sphere(new THREE.Vector3((floor(list[0][0] / C) + 0.5) * C, y, (floor(list[0][2] / C) + 0.5) * C), 18) };
    });
    geo.setAttribute('aItem', new THREE.InstancedBufferAttribute(new Float32Array(items.length * 4), 4).setUsage(THREE.DynamicDrawUsage));
    const mesh = this.mesh = new THREE.InstancedMesh(geo, mats[0], max(items.length, 1));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (mats[1]) mesh.customDepthMaterial = mats[1];
    mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.name = name; mesh.layers.set(layer);
  }
  sort(eye, frustum, off) {
    const { mesh } = this, M = mesh.instanceMatrix, A = mesh.geometry.attributes.aItem;
    let n = 0;
    if (!off) for (const c of this.cells) {
      const d = c.ball.center.distanceTo(eye);
      if (d > this.range + 16 || d < this.from - 16 || !frustum.intersectsSphere(c.ball)) continue;
      M.array.set(c.m, n * 16); A.array.set(c.a, n * 4); n += c.n;
    }
    mesh.count = n; mesh.visible = n > 0;
    for (const [a, k] of [[M, 16], [A, 4]]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * k); a.needsUpdate = true; }
  }
}

function rocks(ctx, noise, maps) {
  const { THREE } = ctx, g = new THREE.IcosahedronGeometry(1, 5), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { // glacier-worn dome with tilted ledges
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.78 + 0.36 * noise(x * 1.7 + 5 + y, z * 1.7 + 9 - y) + 0.10 * noise(x * 5 + 30, z * 5 + y * 4);
    x *= k; y *= k; z *= k;
    const lay = (y + 0.45 * x + 0.15 * z) * 6.5, step = floor(lay), f = lay - step, out = 1 + 0.13 * (noise(step * 3.7 + 0.5, 2.5) - 0.5) + 0.05 * f;
    p.setXYZ(i, x * out, max(y + (smooth(0.7, 1, f) - f) * 0.10, -0.35), z * out);
  }
  g.computeVertexNormals(); // then share normals between the copies of each corner
  const sum = new Map(), nr = g.attributes.normal, key = i => p.getX(i).toFixed(3) + p.getY(i).toFixed(3) + p.getZ(i).toFixed(3);
  for (let i = 0; i < p.count; i++) { const k = key(i), a = sum.get(k) ?? [0, 0, 0]; a[0] += nr.getX(i); a[1] += nr.getY(i); a[2] += nr.getZ(i); sum.set(k, a); }
  for (let i = 0; i < p.count; i++) { const a = sum.get(key(i)), l = hypot(...a); nr.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); }
  const mat = dress(ctx, new THREE.MeshStandardMaterial({ roughness: 0.85 }), 'rock', maps, {
    vPars: 'varying vec3 vW, vP; uniform vec2 uTurfAt;', vBody: 'vW = (instanceMatrix * vec4(position, 1.0)).xyz; vP = vW; vP.xz += uTurfAt - 1024.0 * floor((instanceMatrix[3].xz + uTurfAt) / 1024.0);' /* the true place, less whole 1,024 m: fine grain keeps its digits */, fPars: PARK_GLSL + SNOW_GLSL + `varying vec3 vW, vP;
      float crag(vec3 p) { float lay = p.y * 5.0 + p.x * 1.7 + p.z * 0.5 + 1.2 * noise2(p.xz * 0.9 + p.y), s = fract(lay * 0.45); return 0.05 * smoothstep(0.0, 0.25, abs(s - 0.5)) * noise2(p.xz * 0.7 + 8.0) + 0.12 * noise2(p.xz * 2.6 + p.y * 2.0) + 0.045 * noise2(p.xz * 8.0 + p.y * 7.0) + 0.016 * noise2(vec2(p.x + p.y, p.z - p.y) * 26.0); }`,
    fColor: `vec3 nF = normalize(cross(dFdx(vW), dFdy(vW))); float px = max(max(fwidth(vW.x), fwidth(vW.z)), 1e-4), n1 = noise2(vP.xz * 0.9 + vP.y), n2 = noise2(vP.xz * 4.0 + vP.y * 5.0);
      float lay = vP.y * 5.0 + vP.x * 1.7 + vP.z * 0.5 + 1.2 * n1, grain = noise2(vec2(lay * 2.2, vP.z * 0.7));
      vec3 c = mix(vec3(0.130, 0.128, 0.125), vec3(0.245, 0.230, 0.205), 0.6 * grain + 0.4 * n1) * (0.75 + 0.5 * n2);
      c *= 1.0 - 0.22 * smoothstep(0.10, 0.0, abs(fract(lay * 0.45) - 0.5)) * n2 * detailFade(px, 3.0);
      c += 0.18 * step(0.975, hash21(floor(vP.xz * 170.0) + floor(vP.y * 170.0))) * detailFade(px, 170.0);            // mica
      c = mix(c, vec3(0.26, 0.27, 0.22), 0.6 * smoothstep(0.66, 0.74, noise2(vP.xz * 2.3 + 9.0 + vP.y)));               // lichen
      float moss = smoothstep(0.50, 0.68, noise2(vP.xz * 0.55 + 3.0) + 0.25 * (n2 - 0.5) + 0.25 * nF.y - 0.18);
      c = mix(c, mix(vec3(0.052, 0.080, 0.022), vec3(0.085, 0.080, 0.035), uSeason.w) * (0.5 + n2), moss * 0.85);
      c *= smoothstep(-0.25, 0.55, vW.y - parkA(vW.xz).r) * 0.5 + 0.5;
      float snow = snowAt(vP.xz, 0.9) * smoothstep(0.55, 0.8, nF.y);
      diffuseColor.rgb = mix(c * (1.0 - 0.4 * uWet), vec3(0.78, 0.81, 0.86), snow); roughnessFactor = mix(0.85 - 0.45 * uWet, 0.85, snow);`,
    fNormal: `{ // bump from the screen-space gradient of the crag height
      vec3 dx = dFdx(vW), dy = dFdy(vW), nW = normalize(normal * mat3(viewMatrix)), r1 = cross(dy, nW), r2 = cross(nW, dx); float det = dot(dx, r1), h = crag(vP), hx = crag(vP + dx) - h, hy = crag(vP + dy) - h;
      normal = normalize(mat3(viewMatrix) * normalize(abs(det) * nW - sign(det) * (hx * r1 + hy * r2) * detailFade(px, 4.0))); }`,
    fGlow: 'totalEmissiveRadiance += diffuseColor.rgb * (LAMP * uNight * (0.03 + 1.2 * parkB(vW.xz).r) + bounce() * (1.0 - 0.6 * snow));',
  });
  return [g, mat];
}

function benches(ctx, maps) {
  const g = new Builder(), wood = [0, 0, 0, 0], iron = [1, 0, 0, 0];
  for (let i = 0; i < 5; i++) g.box(0, 0.445 - 0.01 * abs(i - 2), 0.21 - i * 0.095, 2.1, 0.03, 0.075, 0, wood);
  for (let i = 0; i < 4; i++) g.box(0, 0.55 + i * 0.105, -0.245 - i * 0.028, 2.1, 0.08, 0.026, 0, wood);
  for (const x of [-1, 0, 1]) { // cast supports, facing +z
    g.bar([x, 0, 0.20], [x, 0.43, 0.17], 0.05, iron); g.bar([x, 0, -0.32], [x, 0.44, -0.20], 0.05, iron); g.bar([x, 0.42, 0.22], [x, 0.42, -0.21], 0.05, iron); g.bar([x, 0.43, -0.22], [x, 0.92, -0.36], 0.045, iron);
    g.bar([x, 0.43, 0.19], [x, 0.66, 0.21], 0.04, iron); g.bar([x, 0.66, 0.24], [x, 0.66, -0.29], 0.045, iron);
  }
  const mat = dress(ctx, new ctx.THREE.MeshStandardMaterial({ roughness: 0.75 }), 'bench', maps, {
    vPars: 'attribute vec4 aP, aItem; varying vec4 vB; varying vec3 vW, vN;', vBody: 'vB = vec4(aP.x, uv, aItem.x); vN = normal; vW = (instanceMatrix * vec4(position, 1.0)).xyz;', fPars: PARK_GLSL + 'varying vec4 vB; varying vec3 vW, vN;',
    fColor: `diffuseColor.rgb = vB.x > 0.5 ? vec3(0.022, 0.024, 0.024) : mix(vec3(0.115, 0.080, 0.050), vec3(0.075, 0.095, 0.060), step(0.6, vB.w)) * (0.7 + 0.5 * noise2(vec2(vB.y * 2.0, vB.z * 60.0) + vW.xz + uTurfAt));
      float snow = uSnow * smoothstep(0.6, 0.9, vN.y); diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.35 * uWet), vec3(0.78, 0.81, 0.86), snow); roughnessFactor = mix(0.75, 0.35, uWet);`,
    fNormal: '', fGlow: 'totalEmissiveRadiance += diffuseColor.rgb * (LAMP * uNight * (0.03 + 1.3 * parkB(vW.xz).r) + bounce() * (1.0 - 0.6 * snow));',
  });
  return [g.build(ctx.THREE), mat];
}

// --- Plants and animals share one material: lambert with light wrapping round and shining through thin leaves.
// Outlines of single leaves, from the stalk at 0 to the tip at 1. Half width along the leaf; an oak's is lobed.
const LEAVES = [t => 0.24 * Math.sin(Math.PI * t) ** 0.6, t => 0.33 * Math.sin(Math.PI * t ** 0.75) ** 0.9, t => 0.30 * Math.sin(Math.PI * t ** 1.25) ** 0.6 * (1 + 0.42 * Math.sin(t * 22 - 1.2)), t => 0.10 * Math.sin(Math.PI * t ** 0.8)];
export const leafShapes = () => LEAVES.map(half => {
  const p = new Path2D(), n = 16;
  p.moveTo(0, 0);
  for (let i = 1; i < 2 * n; i++) { const t = (i < n ? i : 2 * n - i) / n; p.lineTo(t, half(t) * (i < n ? 1 : -1)); }
  p.closePath();
  return p;
});
// What a cell of H x H pixels at (x0, y0) really covers: left, right, first and last row, -1..1, with a margin. Cards are trimmed to it.
export function leafBox(px, W, x0, y0, H) {
  let l = H, r = 0, t = H, b = 0;
  for (let y = 0; y < H; y++) for (let x = 0, o = ((y0 + y) * W + x0) * 4 + 3; x < H; x++, o += 4) if (px[o] > 90) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; b = y; }
  return [l - 2, r + 3, t - 2, b + 3].map(v => v / H * 2 - 1);
}
export const TILT_GLSL = 'vec3 leafTilt(float id) { return 0.55 * sin((id - 0.5) * vec3(21.0, 34.0, 27.0)); } float calm(vec2 texel) { return smoothstep(1.0, 4.0, length(fwidth(texel)) * 0.7); }'; // each leaf hangs its own way; calm: leaves of a few pixels lose tilt and contrast, or they flicker
// A leaf picture's mip chain, for a sheet of cols x rows cells. Colours are averaged by cover, and every cell keeps the share of itself that
// passes the alpha test, so far leaves neither thin out nor close up. Then colour runs outwards under the cut, from coarse to fine: no fringes.
export function leafMips(THREE, px, W, H, cols, rows, cut = 0.4) {
  const maps = [{ data: px, width: W, height: H }], share = [], count = new Uint32Array(256);
  for (let l = 0, w = W, h = H; ; l++, w >>= 1, h >>= 1) {
    const d = maps[l].data, cw = w / cols, ch = h / rows;
    for (let c = 0; c < cols * rows; c++) {
      const x0 = c % cols * cw, y0 = floor(c / cols) * ch; count.fill(0);
      for (let y = y0; y < y0 + ch; y++) for (let i = (y * w + x0) * 4 + 3, e = i + cw * 4; i < e; i += 4) count[d[i]]++;
      if (!l) { let n = 0; for (let a = Math.ceil(cut * 255); a < 256; a++) n += count[a]; share[c] = n / (cw * ch); continue; }
      let a = 255; for (let n = count[255]; a > 1 && n < share[c] * cw * ch; n += count[a]) a--;
      maps[l].gain ??= []; maps[l].gain[c] = cut * 255 / a; // applied below: the next level must be averaged from true cover
    }
    if (min(cw, ch) <= 8) break;
    const W2 = w >> 1, H2 = h >> 1, o = new Uint8Array(W2 * H2 * 4);
    for (let y = 0, k = 0; y < H2; y++) for (let x = 0, i = y * 2 * w * 4; x < W2; x++, k += 4, i += 8) {
      const j = i + w * 4, a = d[i + 3], b = d[i + 7], e = d[j + 3], f = d[j + 7], s = a + b + e + f; if (!s) continue;
      for (let q = 0; q < 3; q++) o[k + q] = (d[i + q] * a + d[i + 4 + q] * b + d[j + q] * e + d[j + 4 + q] * f) / s + 0.5;
      o[k + 3] = s / 4 + 0.5;
    }
    maps.push({ data: o, width: W2, height: H2 });
  }
  for (let l = maps.length - 1; l >= 0; l--) {
    const { data: d, width: w, height: h, gain } = maps[l], up = maps[l + 1];
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (d[i + 3] < 8) {
      if (up) { const j = ((y >> 1) * up.width + (x >> 1)) * 4; d[i] = up.data[j]; d[i + 1] = up.data[j + 1]; d[i + 2] = up.data[j + 2]; } else if (!d[i + 3]) d[i] = d[i + 1] = 128;
    }
    if (gain) for (let y = 0, i = 3; y < h; y++) for (let x = 0; x < w; x++, i += 4) d[i] = min(255, d[i] * gain[floor(y * rows / h) * cols + floor(x * cols / w)]);
  }
  const t = new THREE.DataTexture(px, W, H);
  t.onUpdate = () => { t.image.data = null; t.mipmaps = []; }; // 17 MB; never sent twice, a lost context reloads the page
  t.mipmaps = maps; t.generateMipmaps = false; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
  return t;
}
// Leaves are cut one pixel wide at any size: by the samples, or in the middle where taa.js smooths the picture (measured: a dithered edge is rougher).
// Fades are a dither, which moves (uDith) where frames are averaged.
export const CUT_GLSL = `
uniform float uDith;
float dither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uDith); }
float edge(float a) { return clamp((a - 0.4) / max(fwidth(a), 1e-3) + 0.5, 0.0, 1.0); }
`;
export const CUT = `#ifdef ALPHA_TO_COVERAGE
  if (diffuseColor.a < 0.01) discard;
#else
  if (diffuseColor.a <= 0.5) discard; diffuseColor.a = 1.0;
#endif`;
const LEAF_LIGHT = `
varying vec3 vViewPosition;
float gLeaf = 0.0; vec3 gThrough = vec3(0.0);
struct LambertMaterial { vec3 diffuseColor; float specularStrength; };
void RE_Direct_Lambert(const in IncidentLight light, const in vec3 pos, const in vec3 N, const in vec3 view, const in vec3 cc, const in LambertMaterial m, inout ReflectedLight r) {
  float nl = dot(N, light.direction), wrap = 0.5 * gLeaf;
  r.directDiffuse += clamp((nl + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0, 1.0) * light.color * BRDF_Lambert(m.diffuseColor);
  float facing = max(dot(view, -normalize(light.direction + N * 0.35)), 0.0);
  r.directDiffuse += (0.20 * clamp(0.5 - 0.5 * nl, 0.0, 1.0) + 0.5 * facing * facing + 1.3 * pow(facing, 8.0)) * light.color * BRDF_Lambert(gThrough);
}
void RE_IndirectDiffuse_Lambert(const in vec3 irradiance, const in vec3 pos, const in vec3 N, const in vec3 view, const in vec3 cc, const in LambertMaterial m, inout ReflectedLight r) {
  r.indirectDiffuse += irradiance * BRDF_Lambert(m.diffuseColor);
}
#define RE_Direct RE_Direct_Lambert
#define RE_IndirectDiffuse RE_IndirectDiffuse_Lambert
`;
const PLANT_VERT = ctx => `
attribute vec4 aP; attribute vec3 aC;
${UNIFORMS_GLSL}${ctx.noiseGLSL}${PARK_GLSL}${WIND_GLSL}
uniform vec3 uEye, uToLight; uniform float uPair; uniform int uKind; uniform vec4 uRange, uBird[${BIRDS}], uBirdV[${BIRDS}];
varying vec3 vCol, vThru; varying vec4 vInfo; varying vec2 vUvP; // info: snow catch, lamp light, cross-fade, textured
vec2 spin(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x + s * v.y, c * v.y - s * v.x); }
float stay(float d, float r) { return (1.0 - smoothstep(uRange.z, uRange.w, d + (r - 0.5) * (uRange.w - uRange.z))) * smoothstep(uRange.x, uRange.y, d + (r - 0.5) * (uRange.y - uRange.x)); } // thins out plant by plant
`;
// All plants and animals share two programs, one for cut-out leaves and one for the rest; uKind picks the body.
// body: GLSL that writes pos (relative to the instance's origin), nrm, and the varyings.
function plantMats(ctx, P, key, body, { tex, range, depth = false, pair = +(key === 'shrub-far') }) { // pair: all that tells the near one of a pair from the far one, so both share a program
  const { THREE } = ctx, bodies = tex ? [SHRUB, FERN] : [GRASS, FLOWER, REED, DUCK, BIRD, SPRAY], all = { uPair: { value: pair }, uKind: { value: bodies.indexOf(body) }, ...ctx.uniforms, ...P.maps, ...P.live, uRange: { value: new THREE.Vector4(...range) }, uLeafTex: { value: tex ?? null } };
  const pars = `${PLANT_VERT(ctx)}attribute vec4 aItem; // seed, kind, turn, scale; grass has none
    ${bodies.map((b, i) => `void plant${i}(inout vec3 pos, inout vec3 nrm, vec3 home) {\n${b}\n}`).join('\n')}
    void plant(inout vec3 pos, inout vec3 nrm) { vec3 home = instanceMatrix[3].xyz; vUvP = uv; vInfo = vec4(0.0); vCol = vec3(0.1); vThru = vec3(0.0);\n${bodies.map((_, i) => `if (uKind == ${i}) plant${i}(pos, nrm, home);`).join(' else ')}\n}\n`;
  const TEXEL = `uniform float uPair; uniform int uKind; uniform sampler2D uLeafTex; varying vec3 vCol, vThru; varying vec4 vInfo; varying vec2 vUvP;
    vec4 leafTexel() { return texture2D(uLeafTex, vUvP, 0.6); }`;
  const look = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, ...(tex && { alphaTest: 0.4, alphaToCoverage: !!ctx.quality }) });
  look.onBeforeCompile = s => {
    Object.assign(s.uniforms, all);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + pars)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal, posP = position; plant(posP, objectNormal);').replace('#include <begin_vertex>', 'vec3 transformed = posP;')
      .replace('#include <shadowmap_vertex>', `
        #if defined( USE_SHADOWMAP )
          worldPosition.xyz += uToLight * ${tex ? '(uKind == 0 ? 0.7 : 0.12)' : '0.12'}; // a plant does not shade itself
        #endif
        #include <shadowmap_vertex>`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${UNIFORMS_GLSL}${ctx.noiseGLSL}${PARK_GLSL}${TEXEL}${CUT_GLSL}${TILT_GLSL}`)
      .replace('#include <lights_lambert_pars_fragment>', LEAF_LIGHT)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(/(?:\( SH_FACES_LIGHT \? )?cityShadow\( directionalShadowMap\[ i \], (.*?), (.*?), shFace \)(?: : 0\.0 \))?/g, 'leafShadow( $1, $2, 0.10 )'))
      .replace('#include <map_fragment>', `
        float dith = dither(), dith2 = fract(dith + 0.5);
        if ((dith < vInfo.z) != (uPair > 0.5)) discard;
        vec3 leafC = vCol, thru = vThru; float leafId = 0.5, still = 0.0;
        ${tex ? 'if (vInfo.w > 0.5) { vec4 t = leafTexel(); leafId = t.r; still = calm(vUvP * 1024.0); t.g = mix(t.g, 0.5, 0.75 * still); diffuseColor.a = edge(t.a); if (diffuseColor.a <= 0.0) discard; float k = 0.55 + 0.80 * t.g; if (vInfo.w > 1.5 && t.r < vInfo.w - 2.0) { leafC = thru; thru *= 0.5; } leafC *= k * (0.85 + 0.3 * t.r); thru *= k; }' : ''}
        ${tex ? 'if (uKind == 0 && vInfo.w > 0.5) { vec3 e = normalize(vViewPosition), f = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); if (dith2 > smoothstep(0.20, 0.36, abs(dot(e, f)))) discard; } // cards seen edge-on would show as streaks' : ''}
        float white = uSnow * vInfo.x; gLeaf = min(1.0, dot(thru, vec3(20.0)));
        diffuseColor.rgb = mix(leafC * (1.0 - 0.25 * uWet), vec3(0.78, 0.81, 0.86), white); gThrough = thru * (1.0 - white) * (1.0 - 0.6 * uCloud);`)
      .replace('#include <alphatest_fragment>', tex ? CUT : '')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(normalize(vNormal) + leafTilt(leafId) * (1.0 - still)); vec3 nonPerturbedNormal = normal;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += (diffuseColor.rgb + 0.3 * gThrough) * (LAMP * uNight * (0.035 + 1.3 * vInfo.y) + bounce() * (1.0 - 0.6 * vInfo.x * uSnow));');
  };
  look.defines = { ...look.defines, LEAF_TAPS: 2 };
  look.customProgramCacheKey = () => tex ? 'park-leaves' : 'park-plants';
  if (!depth) return [look];
  const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  dm.onBeforeCompile = s => {
    Object.assign(s.uniforms, all);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + pars).replace('#include <begin_vertex>', 'vec3 transformed = position, nP = normal; plant(transformed, nP);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + TEXEL).replace('#include <map_fragment>', 'if (vInfo.w > 0.5 && leafTexel().a < 0.45) discard;');
  };
  dm.customProgramCacheKey = () => 'park-depth-' + key;
  return [look, dm];
}

// Leaf pictures, 2 x 2 cells: tufts of broad, narrow and small leaves, and a fern frond growing up. r: id per leaf, g: shade, a: cover.
function leafAtlas(ctx) {
  const H = 512, W = H * 2, rand = ctx.rng('park leaves'), c = document.createElement('canvas'), shapes = leafShapes(); c.width = c.height = W;
  const g = c.getContext('2d', { willReadFrequently: true });
  const leaf = (k, x, y, a, len, sh, fat = 1, id = rand() * 255 | 0) => {
    g.save(); g.translate(x, y); g.rotate(a); g.scale(len, len * fat); g.fillStyle = `rgb(${id},${sh | 0},0)`; g.fill(shapes[k]);
    g.strokeStyle = `rgb(${id},${sh * 0.72 | 0},0)`; g.lineWidth = 1.3 / len; g.beginPath(); g.moveTo(0, 0); g.lineTo(0.85, 0); g.stroke(); g.restore();
  };
  // As the trees': twig ends, dark ones behind and light ones in front, holes between them, an uneven edge.
  [[1, 34, 44, 0.85], [1, 38, 58, 0.5], [1, 19, 120, 1.0]].forEach(([k, len, N, fat], i) => {
    const X = (i % 2 + 0.5) * H, Y = ((i >> 1) + 0.5) * H, wave = [2, 3, 5, 7].map(n => [n, rand() * 6.28, 0.2 / Math.sqrt(n)]);
    for (let j = 0; j < N; j++) {
      const a = rand() * 6.283, r = H * (0.40 - len / 1000) * (1 + wave.reduce((s, [n, p, w]) => s + w * Math.sin(n * a + p), 0)) * Math.sqrt(rand()), x = X + Math.cos(a) * r, y = Y + Math.sin(a) * r;
      for (let q = 0, n = 6 + rand() * 4; q < n; q++) leaf(k, x, y, a + (rand() - 0.5) * 4.4, len * (0.7 + 0.6 * rand()), min(245, 50 + 105 * j / N + rand() * 90), fat);
    }
  });
  const X = H * 1.5;
  for (let i = 0; i < 46; i++) { // fronds taper towards the tip; every side leaf is itself cut
    const t = i / 46, y = W - 8 - t * (H - 24), w = H * 0.44 * Math.sin(PI * min(1, 0.22 + t * 0.80)) ** 0.9 * (1 - t * 0.35), id = rand() * 255 | 0;
    for (const s of [-1, 1]) for (let k = 0; k < 9; k++) { const u = k / 9; for (const e of [-1, 1]) leaf(1, X + s * w * u, max(H + 14, y - w * u * 0.35), (s > 0 ? 0 : PI) - s * 0.35 + e * 0.9, (15 - 9 * u) * (1.1 - 0.5 * t), 130 + 60 * u, 1.3, id); }
  }
  g.strokeStyle = 'rgb(60,90,0)'; g.lineWidth = 5; g.beginPath(); g.moveTo(X, W); g.lineTo(X, H + 14); g.stroke();
  const px = new Uint8Array(g.getImageData(0, 0, W, W).data.buffer), all = [[0, 0], [H, 0], [0, H]].map(([x, y]) => leafBox(px, W, x, y, H)), box = [0, 1, 2, 3].map(i => (i % 2 ? Math.max : Math.min)(...all.map(b => b[i])));
  // The frond's strip follows its outline: per row, the widest leaf on either side of it.
  const reach = Array(H).fill(0); for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) if (px[((W - 1 - y) * W + H + x) * 4 + 3] > 90) reach[y] = max(reach[y], abs(x / H * 2 - 1));
  const wide = [0, 1, 2, 3].map(k => min(0.98, Math.max(...reach.slice(max(0, (k - 1) * H / 3), (k + 1) * H / 3)) + 0.02));
  const tex = leafMips(ctx.THREE, px, W, W, 2, 2); tex.anisotropy = 4;
  return { tex, box, wide };
}

// Grass: a tile of blades laid over the ground in the vertex shader. The camera's surroundings are covered with copies of it.
const TILE = 5;
function grassTile(ctx, blades, leaves, sections) {
  const g = new Builder(), r = ctx.rng('grass ' + blades), n = Math.ceil(Math.sqrt(blades));
  for (let i = 0; i < blades; i++) {
    const x = ((i % n + r()) / n - 0.5) * TILE, z = ((floor(i / n) + r()) / n - 0.5) * TILE, a = [r(), r(), r()], k = [];
    for (let s = 0; s < sections; s++) for (const e of [-1, 1]) k.push(g.v(x, s / sections, z, 0, 1, 0, 0, 0, [e, ...a]));
    const tip = g.v(x, 1, z, 0, 1, 0, 0, 0, [0, ...a]);
    for (let s = 0; s + 1 < sections; s++) g.i.push(k[s * 2], k[s * 2 + 1], k[s * 2 + 2], k[s * 2 + 1], k[s * 2 + 3], k[s * 2 + 2]);
    g.i.push(k.at(-2), k.at(-1), tip);
  }
  for (let i = 0; i < leaves; i++) { // fallen leaves with a curl
    const x = (r() - 0.5) * TILE, z = (r() - 0.5) * TILE, a = [r(), r(), r()], t = r() * 6.28, s = 0.035 + 0.035 * r(), c = Math.cos(t), S = Math.sin(t);
    const k = [[-1.3, 0, 0.3], [0, -0.75, 0], [1.5, 0, 0.35], [0, 0.75, 0]].map(([p, q, h]) => g.v(x, 0, z, 0, 1, 0, 1, 0, [0, ...a], [(p * c - q * S) * s, h * s + 0.015, (p * S + q * c) * s]));
    g.i.push(k[0], k[1], k[3], k[1], k[2], k[3]);
  }
  return g.build(ctx.THREE);
}
const GRASS = `
  float q = hash21((home.xz + uTurfAt) * 0.371), t = position.y; vec2 r = position.xz;
  if (q > 0.5) r = vec2(-r.y, r.x); if (fract(q * 2.0) > 0.5) r = -r;
  vec2 w = home.xz + r; vec4 A = parkA(w), B = parkB(w); vec2 cell = abs((w - uParkBox.xy) * uParkBox.zw - 0.5);
  float d = distance(vec3(w.x, A.r, w.y), uEye), n = noise2((w + uTurfAt) * 0.33), k = stay(d, aP.y) * step(max(cell.x, cell.y), 0.4985);
  pos = vec3(r.x, A.r, r.y); nrm = vec3(0.0, 1.0, 0.0); vInfo.y = B.r;
  if (uv.x > 0.5) { // a leaf on the ground
    float many = uSeason.z * (0.25 + 0.75 * A.a) + 0.5 * A.a * (1.0 - uSeason.z), on = step(aP.y, many) * smoothstep(-0.8, 0.3, A.b + aP.z * (0.6 + 1.6 * uSeason.z)) * smoothstep(0.3, 0.8, A.g) * k * (1.0 - smoothstep(0.1, 0.5, uSnow));
    pos += aC * on; nrm = normalize(vec3(aP.z - 0.5, 1.4, aP.w - 0.5));
    vec3 fall = aP.w < 0.4 ? vec3(0.50, 0.32, 0.05) : aP.w < 0.75 ? vec3(0.46, 0.15, 0.025) : vec3(0.26, 0.14, 0.05);
    vCol = mix(vec3(0.13, 0.08, 0.042), fall, uSeason.z) * (0.7 + 0.6 * aP.z); vThru = vCol * 0.5; return;
  }
  float room = smoothstep(0.0, 0.30, A.b + 0.22 * (aP.y - 0.5)) * smoothstep(0.1, 0.5, A.g) * (1.0 - B.a) * step(aP.w, 1.0 - 0.62 * smoothstep(0.35, 0.8, A.a + 0.4 * (n - 0.5)));
  float verge = smoothstep(1.6, 0.4, A.b), tuft = smoothstep(0.45, 0.8, noise2((w + uTurfAt) * 1.3 + 7.0));
  float tall = mix(mix(0.13, 0.40, n * n * 1.5) + 0.14 * tuft, 0.075 + 0.03 * tuft, max(B.b, 0.7 * verge)) * (0.65 + 0.7 * aP.z);
  tall *= room * k * (1.0 - 0.35 * uSeason.w) * (1.0 - 0.75 * smoothstep(0.35, 1.0, uSnow));
  tall *= step(aP.y, 1.15 - 0.7 * uSnow) * (1.0 - smoothstep(0.35, 0.65, uSnow) * max(max(B.b, 0.7 * verge), step(0.10, aP.y))); // deep snow buries the lawn; of the rough only a few stalks stand out
  if (tall < 0.012) { pos.y -= 0.3; return; } // the whole blade folds into one point: nothing left to draw
  float an = aP.w * 6.283; vec2 face = vec2(cos(an), sin(an)), wind = gustAt(w);
  wind += vec2(-wind.y, wind.x) * 0.35 * sin(uTime * 5.0 + aP.y * 30.0 + w.x + uTurfAt.x) ;
  vec2 lean = vec2(-face.y, face.x) * (0.25 + 0.5 * aP.y) + wind * 1.5;
  pos.xz += face * aP.x * uPair * (1.0 - 0.45 * t) * (1.0 + 0.035 * d) * min(1.0, k * 2.0) + lean * tall * t * t;
  pos.y += tall * t * (1.0 - 0.22 * min(dot(lean, lean), 2.0) * t) - 0.01;
  nrm = normalize(vec3(-face.y * 0.45 + lean.x * 0.25, 1.0, face.x * 0.45 + lean.y * 0.25));
  vec3 c = turf(w, B.b); float dry = step(0.86, fract(aP.y * 7.0 + aP.z)) * (1.0 - 0.7 * B.b);
  c = mix(c, vec3(0.19, 0.155, 0.070), dry * 0.7);
  vCol = c * mix(mix(0.55, 0.85, B.b), 1.45, t) * (0.82 + 0.36 * aP.z) * (1.0 + 0.55 * min(length(wind), 1.0)); // bent blades show their pale side: gusts are visible
  vThru = c * vec3(2.0, 1.75, 0.7) * t * (1.0 - 0.7 * uSeason.w); vInfo.x = 0.75 * t;`;

class GrassPatch {
  constructor(ctx, P, key, geo, width, range, cap) {
    const { THREE } = ctx, mesh = this.mesh = new THREE.InstancedMesh(geo, plantMats(ctx, P, key, GRASS, { range, pair: width })[0], cap);
    this.near = range[0]; this.far = range[3]; this.P = P; this.O = ctx.origin; this.ball = new THREE.Sphere(new THREE.Vector3(), TILE * 0.85);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.instanceMatrix.array.fill(0);
    for (let i = 0; i < cap; i++) for (const k of [0, 5, 10, 15]) mesh.instanceMatrix.array[i * 16 + k] = 1;
    mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'park ' + key; mesh.layers.set(1);
  }
  sort(eye, frustum) {
    const { mesh, far, near, ball } = this, { x: X, z: Z } = this.O, a = mesh.instanceMatrix.array, i0 = floor((eye.x - far + X) / TILE), i1 = floor((eye.x + far + X) / TILE), j0 = floor((eye.z - far + Z) / TILE), j1 = floor((eye.z + far + Z) / TILE); // copies lie on the true ground, wherever the origin is
    let n = 0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const c = ball.center.set((i + 0.5) * TILE - X, 0, (j + 0.5) * TILE - Z);
      c.y = this.P.heightAt(c.x, c.z);
      const d = c.distanceTo(eye);
      if (d > far + 4 || d < near - 5 || n >= mesh.instanceMatrix.count || !frustum.intersectsSphere(ball) || !this.P.green(c.x, c.z)) continue;
      a[n * 16 + 12] = c.x; a[n * 16 + 14] = c.z; n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    mesh.instanceMatrix.clearUpdateRanges(); mesh.instanceMatrix.addUpdateRange(0, n * 16); mesh.instanceMatrix.needsUpdate = true;
  }
}

// Shrubs. kind: 0 deciduous, 1 azalea (blooms in spring), 2 clipped hedge, 3 evergreen, 4 forsythia (yellow in spring).
function shrubGeo(ctx, cards, size, twigs, [L, R, T, B]) {
  const g = new Builder(), r = ctx.rng('shrub ' + cards), j = k => (r() - 0.5) * k;
  for (let i = 0; i < cards; i++) {
    const h = (i + 0.5) / cards, a = i * 2.4, rad = Math.sqrt(1 - (h * 1.1 - 0.15) ** 2) * (0.72 + 0.25 * r()), c = [Math.cos(a) * rad, 0.16 + h * 1.05, Math.sin(a) * rad], n = [c[0], c[1] * 0.8, c[2]], l = hypot(...n);
    // A card roughly facing outward, tilted at random.
    const o = [n[0] / l + j(0.9), n[1] / l + j(0.9), n[2] / l + j(0.9)], s = [o[2], j(0.5), -o[0]], sl = hypot(...s), x = s.map(v => v / sl), y0 = [o[1] * x[2] - o[2] * x[1], o[2] * x[0] - o[0] * x[2], o[0] * x[1] - o[1] * x[0]], yl = hypot(...y0), y = y0.map(v => v / yl), z = size * (0.8 + 0.4 * r());
    const k = [[L, T], [R, T], [R, B], [L, B]].map(([p, q]) => { const d = [0, 1, 2].map(i => x[i] * p + y[i] * q), m = d.map((v, i) => n[i] / l + 0.55 * v), ml = hypot(...m); // each tuft a small dome on the big one
      return g.v(c[0] + d[0] * z, c[1] + d[1] * z, c[2] + d[2] * z, m[0] / ml, m[1] / ml, m[2] / ml, 0.25 + p * 0.25, 0.25 + q * 0.25, [0, (i * 7 % cards + 0.5) / cards, min(1, 0.35 + 0.65 * h + 0.2 * rad), 1], c); });
    g.i.push(k[0], k[1], k[2], k[0], k[2], k[3]);
  }
  for (let i = 0; i < twigs; i++) { // stems, seen in winter
    const a = i * 2.4, l = 0.5 + 0.4 * r(), b = [Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08], t = [Math.cos(a) * l, 0.8 + 0.5 * r(), Math.sin(a) * l], w = 0.014, m = [t[0] * 0.55, t[1] * 0.62, t[2] * 0.55];
    for (const [p, q, f] of [[b, t, 1], [m, [m[0] + j(0.7), m[1] + 0.35, m[2] + j(0.7)], 0.6], [m, [m[0] + j(0.7), m[1] + 0.28, m[2] + j(0.7)], 0.6]]) {
      const k = [g.v(p[0] - w * f * Math.sin(a), p[1], p[2] + w * f * Math.cos(a), t[0], 0.5, t[2], 0, 0, [1, 0, 1, 1], p), g.v(p[0] + w * f * Math.sin(a), p[1], p[2] - w * f * Math.cos(a), t[0], 0.5, t[2], 0, 0, [1, 0, 1, 1], p), g.v(...q, t[0], 0.5, t[2], 0, 0, [1, 0, 1, 1], q)];
      g.i.push(...k);
    }
  }
  return g.build(ctx.THREE);
}
const SHRUB = `
  float seed = aItem.x, kind = aItem.y, size = aItem.w, s2 = fract(seed * 13.7), s3 = fract(seed * 31.1), d = distance(home, uEye);
  vInfo = vec4(0.0, parkB(home.xz).r, smoothstep(46.0, 58.0, d), 0.0);
  float ever = kind > 0.5 && kind < 3.5 ? 1.0 : 0.0, full = mix(dot(uSeason, vec4(0.85, 1.0, 0.75, 0.0)), 1.0, ever);
  float grow = clamp((full * 1.15 - aP.y) / 0.15, 0.0, 1.0);
  vec3 c = aC, off = pos - aC;
  if (aP.x < 0.5) off *= grow;
  if (kind > 1.5 && kind < 2.5) { vec3 b = vec3(c.x, c.y - 0.55, c.z); float m = max(max(abs(b.x), abs(b.z)), abs(b.y) * 1.3) + 0.01; b *= mix(1.0, length(b) / m * 0.8, 0.8); c = vec3(b.x, b.y + 0.5, b.z); off *= 0.8; nrm = normalize(pow(abs(nrm), vec3(3.0)) * sign(nrm)); }
  else { c.xz *= 1.0 + 0.25 * sin(atan(c.z, c.x + 1e-4) * 2.0 + seed * 50.0); c.y *= 0.75 + 0.6 * s2; }
  pos = (c + off) * size; pos.xz = spin(pos.xz, aItem.z); nrm.xz = spin(nrm.xz, aItem.z);
  pos *= 1.0 - smoothstep(uRange.w * 0.8, uRange.w, d + 20.0 * s3);
  vec2 wind = gustAt(home.xz); float up = max(c.y, 0.0);
  pos.xz += wind * 0.16 * up * up * size; pos += vec3(sin(uTime * 5.3 + aP.y * 60.0 + seed * 40.0), 0.7 * sin(uTime * 6.7 + aP.y * 90.0), cos(uTime * 6.1 + aP.y * 75.0)) * aP.w * 0.05 * length(wind);
  if (aP.x > 0.5) { vCol = mix(vec3(0.105, 0.080, 0.060), vec3(0.16, 0.055, 0.035), step(0.8, s3)); pos.y -= 0.05; vInfo.x = 0.35; return; }
  vec3 sum = kind < 0.5 ? mix(vec3(0.055, 0.108, 0.024), vec3(0.085, 0.140, 0.032), s2) : kind < 1.5 ? vec3(0.055, 0.100, 0.026) : kind < 2.5 ? vec3(0.044, 0.088, 0.024) : kind < 3.5 ? mix(vec3(0.040, 0.080, 0.026), vec3(0.060, 0.092, 0.040), s2) : vec3(0.080, 0.135, 0.030);
  vec3 fall = s2 < 0.35 ? vec3(0.40, 0.065, 0.030) : s2 < 0.7 ? vec3(0.50, 0.21, 0.035) : vec3(0.48, 0.34, 0.05);
  vec3 col = ever > 0.5 ? sum * (uSeason.y + uSeason.z + uSeason.x * 1.15 + uSeason.w * vec3(1.05, 0.85, 0.85)) : sum * (uSeason.y + uSeason.x * vec3(1.6, 1.6, 0.9)) + mix(fall, sum, 0.25 * s3) * uSeason.z + vec3(0.12, 0.07, 0.04) * uSeason.w;
  if (kind > 0.5) vUvP += kind < 1.5 || kind > 2.5 ? vec2(0.5, 0.0) : vec2(0.0, 0.5); // each kind its own leaf
  vCol = col * mix(0.50, 1.25, aP.z); vThru = col * vec3(2.1, 1.8, 0.8) * aP.z;
  vInfo.x = 0.85 * smoothstep(0.0, 0.7, nrm.y); vInfo.w = 1.0;
  float bloom = kind > 0.5 && kind < 1.5 ? uSeason.x * 0.62 : kind > 3.5 ? uSeason.x * 0.75 : kind < 0.5 && s3 > 0.86 ? uSeason.y * 0.12 : 0.0;
  if (bloom > 0.02) { vInfo.w = 2.0 + bloom; vThru = (kind > 3.5 ? vec3(0.72, 0.52, 0.04) : kind < 0.5 ? vec3(0.58, 0.50, 0.40) : s2 < 0.35 ? vec3(0.62, 0.10, 0.27) : s2 < 0.7 ? vec3(0.74, 0.33, 0.45) : vec3(0.76, 0.72, 0.70)) * mix(0.45, 1.0, aP.z); }`;

function fernGeo(ctx, wide) { // wide: half width of the frond at the four rows of the strip
  const g = new Builder(), r = ctx.rng('fern');
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4 + r(), c = Math.cos(a), s = Math.sin(a), len = 0.75 + 0.35 * r(), rise = 0.55 + 0.35 * r(), rows = [];
    for (let k = 0; k <= 3; k++) { const t = k / 3, out = len * (0.35 * t + 0.65 * t * t), y = rise * (1.75 * t - 1.25 * t * t) * 0.9; rows.push([-wide[k], wide[k]].map(e => g.v(c * out - s * e * 0.19, y, s * out + c * e * 0.19, c * -0.3 - s * e * 0.5, 0.9, s * -0.3 + c * e * 0.5, 0.75 + e * 0.25, 1 - t * 0.49 - 0.005, [0, i / 9, t, 1]))); }
    for (let k = 0; k < 3; k++) g.i.push(rows[k][0], rows[k][1], rows[k + 1][0], rows[k][1], rows[k + 1][1], rows[k + 1][0]);
  }
  return g.build(ctx.THREE);
}
const FERN = `
  float seed = aItem.x, d = distance(home, uEye), size = aItem.w * stay(d, seed) * (1.0 - 0.45 * uSeason.w) * (1.0 - 0.6 * uSnow);
  pos.y *= 1.0 - 0.55 * uSeason.w; pos.xz = spin(pos.xz, aItem.z); nrm.xz = spin(nrm.xz, aItem.z); pos *= size;
  vec2 wind = gustAt(home.xz); pos.xz += wind * 0.22 * aP.z * aP.z; pos.y += 0.05 * aP.z * length(wind) * sin(uTime * 4.0 + aP.y * 40.0 + seed * 30.0);
  vec3 col = mix(vec3(0.050, 0.110, 0.024), vec3(0.085, 0.150, 0.030), fract(seed * 9.1)) * (uSeason.y + uSeason.x * vec3(1.25, 1.3, 0.9)) + uSeason.z * mix(vec3(0.24, 0.15, 0.035), vec3(0.09, 0.12, 0.03), fract(seed * 5.3)) + uSeason.w * vec3(0.12, 0.075, 0.04);
  vCol = col * mix(0.35, 1.2, aP.z); vThru = col * vec3(2.0, 1.8, 0.8) * (1.0 - uSeason.w); vInfo = vec4(0.6 * aP.z, parkB(home.xz).r, 0.0, 1.0);`;

// Flower clumps. aP.x: 0 stem and leaf, 1 petal, 2 centre. kind: 0 garden bed, 1 wild in spring, 2 wild in summer, 3 wild in autumn.
function flowerGeo(ctx) {
  const g = new Builder(), r = ctx.rng('flower');
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4, d = 0.24 * Math.sqrt(i / 7) + 0.02, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.30 + 0.14 * r(), tx = x + (r() - 0.5) * 0.09, tz = z + (r() - 0.5) * 0.09, id = r(), S = [0, id, 0, h], T = [0, id, 1, h];
    g.i.push(g.v(x - 0.006, 0, z, 0, 1, 0, 0, 0, S), g.v(x + 0.006, 0, z, 0, 1, 0, 0, 0, S), g.v(tx, h, tz, 0, 1, 0, 0, 0, T));
    for (let k = 0; k < 2; k++) { const b = r() * 6.28, c = Math.cos(b), s = Math.sin(b), l = h * (0.6 + 0.3 * r()); g.i.push(g.v(x - s * 0.016, 0, z + c * 0.016, c * 0.3, 1, s * 0.3, 0, 0, S), g.v(x + s * 0.016, 0, z - c * 0.016, c * 0.3, 1, s * 0.3, 0, 0, S), g.v(x + c * l * 0.5, l, z + s * l * 0.5, c * 0.3, 1, s * 0.3, 0, 0, T)); }
    const R = 0.052, lx = (r() - 0.5) * 0.8, lz = (r() - 0.5) * 0.8, hub = g.v(tx, h, tz, lx, 1, lz, 0, 0, [2, id, 1, h], [tx, h, tz]);
    for (let k = 0; k < 6; k++) { // petals, folded up into a cup or laid flat by the shader
      const b = k / 6 * 2 * PI, at = (e, m) => g.v(tx + Math.cos(b + e) * R * m, h - (Math.cos(b + e) * lx + Math.sin(b + e) * lz) * R * m * 0.6, tz + Math.sin(b + e) * R * m, lx + Math.cos(b) * 0.4, 1, lz + Math.sin(b) * 0.4, 1, 0, [1, id, m, h], [tx, h, tz]);
      const p = at(0.42, 0.72), q = at(-0.42, 0.72), t = at(0, 1.15); g.i.push(hub, p, q, q, p, t);
    }
  }
  return g.build(ctx.THREE);
}
const FLOWER = `
  float seed = aItem.x, kind = aItem.y, d = distance(home, uEye), s2 = fract(seed * 17.3 + floor(aP.y * 3.0) * 0.13);
  float show = kind < 0.5 ? 1.0 - 0.92 * uSeason.w : kind < 1.5 ? uSeason.x : kind < 2.5 ? uSeason.y : uSeason.z;
  float cup = uSeason.x * step(0.4, fract(seed * 3.1)), size = aItem.w * show * stay(d, seed) * (1.0 - 0.7 * uSnow);
  if (aP.x > 0.5) { vec3 o = pos - aC; o *= 1.0 + 0.012 * d; o.xz *= mix(1.0, 0.55, cup); o.y += length(o.xz) * cup * 2.4 * step(aP.x, 1.5); pos = aC + o; }
  pos.xz = spin(pos.xz, aItem.z); pos *= size; vec2 wind = gustAt(home.xz); float up = pos.y / max(0.4 * aItem.w, 0.01);
  pos.xz += (wind * 0.16 + vec2(sin(uTime * 3.7 + seed * 40.0), cos(uTime * 3.1 + seed * 33.0)) * 0.03 * length(wind)) * up * up;
  nrm = normalize(nrm);
  vec3 sp = s2 < 0.3 ? vec3(0.78, 0.58, 0.03) : s2 < 0.55 ? vec3(0.62, 0.045, 0.05) : s2 < 0.75 ? vec3(0.70, 0.25, 0.38) : vec3(0.36, 0.13, 0.48);
  vec3 su = s2 < 0.3 ? vec3(0.76, 0.74, 0.68) : s2 < 0.5 ? vec3(0.62, 0.16, 0.36) : s2 < 0.75 ? vec3(0.76, 0.50, 0.03) : vec3(0.30, 0.18, 0.56);
  vec3 au = s2 < 0.35 ? vec3(0.42, 0.22, 0.55) : s2 < 0.7 ? vec3(0.66, 0.32, 0.03) : vec3(0.46, 0.07, 0.06);
  if (kind > 0.5 && kind < 1.5) sp = mix(vec3(0.80, 0.62, 0.04), vec3(0.78, 0.74, 0.55), step(0.7, s2));
  vec3 petal = sp * uSeason.x + su * uSeason.y + au * uSeason.z + vec3(0.12, 0.08, 0.05) * uSeason.w;
  vec3 green = mix(vec3(0.055, 0.115, 0.028), vec3(0.12, 0.085, 0.045), uSeason.w);
  vCol = aP.x < 0.5 ? green * mix(0.45, 1.2, aP.z) : aP.x < 1.5 ? petal * (0.8 + 0.3 * aP.y) : mix(vec3(0.45, 0.28, 0.03), petal * 0.55, cup);
  vThru = aP.x < 0.5 ? green * vec3(2.0, 1.7, 0.8) * aP.z : petal * 0.7; vInfo = vec4(0.5 * aP.z, parkB(home.xz).r, 0.0, 0.0);`;

function reedGeo(ctx) {
  const g = new Builder(), r = ctx.rng('reed');
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4, d = 0.34 * Math.sqrt(i / 13), x = Math.cos(a) * d, z = Math.sin(a) * d, b = r() * 6.28, c = Math.cos(b), s = Math.sin(b), h = 1.15 + 0.75 * r(), id = r(), bend = 0.15 + 0.35 * r(), w = 0.014, head = i % 4 === 1, k = [];
    for (const t of [0, 0.4, 0.75]) for (const e of [-1, 1]) k.push(g.v(x + c * bend * t * t - s * e * w * (1 - 0.4 * t), h * t, z + s * bend * t * t + c * e * w * (1 - 0.4 * t), -c * 0.4, 0.8, -s * 0.4, 0, 0, [0, id, t, h]));
    k.push(g.v(x + c * bend, h * (1 - bend * 0.3), z + s * bend, -c * 0.4, 0.8, -s * 0.4, 0, 0, [0, id, 1, h]));
    g.i.push(k[0], k[1], k[2], k[1], k[3], k[2], k[2], k[3], k[4], k[3], k[5], k[4], k[4], k[5], k[6]);
    if (head) g.lathe(x * 0.6, h * 1.02, z * 0.6, [[0.006, -h], [0.006, -0.02], [0.022, 0], [0.022, 0.17], [0.004, 0.2], [0.003, 0.3]], 4, q => [q > 1 && q < 5 ? 1 : 0, id, 0.8, h]);
  }
  return g.build(ctx.THREE);
}
const REED = `
  float seed = aItem.x, d = distance(home, uEye); pos.xz = spin(pos.xz, aItem.z); nrm.xz = spin(nrm.xz, aItem.z);
  pos *= aItem.w * stay(d, seed) * mix(1.0, 0.8, uSeason.w); pos.xz *= 1.0 + 0.006 * d;
  vec2 wind = gustAt(home.xz); float up = pos.y * 0.7; pos.xz += (wind * 0.26 + vec2(-wind.y, wind.x) * 0.12 * sin(uTime * 2.6 + aP.y * 20.0 + seed * 30.0)) * up * up;
  float dry = clamp(uSeason.w + 0.75 * uSeason.z + step(0.85, aP.y), 0.0, 1.0);
  vec3 col = mix(mix(vec3(0.060, 0.120, 0.030), vec3(0.10, 0.155, 0.035), aP.y) * (1.0 + 0.3 * uSeason.x), vec3(0.26, 0.195, 0.10), dry);
  vCol = aP.x > 0.5 ? vec3(0.085, 0.045, 0.022) : col * mix(0.35, 1.2, aP.z); vThru = aP.x > 0.5 ? vec3(0.0) : col * 1.5 * aP.z; vInfo = vec4(0.4 * aP.z, parkB(home.xz).r, 0.0, 0.0);`;

// --- Ducks and pigeons, all motion in the vertex shader. aP.x: 0 body, 1 head and neck, 2 wing (aP.y: span), 3 wake.
function birdGeo(ctx, duck) {
  const g = new Builder(), ball = (x, y, z, rx, ry, rz, n, a, c) => { // unit sphere, scaled; faces +z
    const rows = []; for (let k = 0; k <= n; k++) { const t = k / n * PI; rows.push([Math.sin(t), -Math.cos(t)]); }
    const from = g.p.length; g.lathe(0, 0, 0, rows, n + 1, a, c);
    for (let i = from; i < g.p.length; i += 3) { const p = g.p, N = g.n, l = hypot(N[i] / rx, N[i + 1] / ry, N[i + 2] / rz) || 1; p[i] = p[i] * rx + x; p[i + 1] = p[i + 1] * ry + y; p[i + 2] = p[i + 2] * rz + z; N[i] /= rx * l; N[i + 1] /= ry * l; N[i + 2] /= rz * l; }
  };
  if (duck) {
    ball(0, 0.07, 0, 0.115, 0.10, 0.23, 7, [0, 0, 0, 0], [0, 0, 0]); ball(0, 0.20, 0.17, 0.042, 0.10, 0.045, 5, [1, 0, 0, 0], [1, 0, 0]); ball(0, 0.29, 0.20, 0.052, 0.050, 0.064, 6, [1, 0, 0, 0], [1, 0, 0]);
    g.box(0, 0.278, 0.285, 0.036, 0.016, 0.07, 0, [1, 0, 0, 0], [2, 0, 0]); g.box(0, 0.125, -0.24, 0.08, 0.02, 0.10, 0, [0, 0, 0, 0], [3, 0, 0]);
    for (const e of [-1, 1]) g.quad([e * 0.02, 0.006, -0.05], [e * 0.05, 0.006, -0.05], [e * 0.62, 0.006, -1.5], [e * 0.55, 0.006, -1.5], [3, 0, 0, 0], undefined, [4, 0, 0]);
  } else {
    ball(0, 0.105, 0, 0.055, 0.055, 0.11, 5, [0, 0, 0, 0], [0, 0, 0]); ball(0, 0.185, 0.105, 0.030, 0.034, 0.036, 5, [1, 0, 0, 0], [1, 0, 0]); ball(0, 0.145, 0.085, 0.031, 0.056, 0.036, 4, [0, 0, 0, 0], [1, 0, 0]);
    g.quad([-0.035, 0.10, -0.09], [0.035, 0.10, -0.09], [0.055, 0.095, -0.21], [-0.055, 0.095, -0.21], [0, 0, 0, 0], undefined, [3, 0, 0]);
    for (const e of [-1, 1]) for (const [a, b, wa, wb] of [[0.03, 0.17, 0.075, 0.07], [0.17, 0.33, 0.07, 0.012]]) {
      const k = [[a, wa], [a, -wa], [b, -wb - 0.02], [b, wb - 0.02]].map(([s, z]) => g.v(e * s, 0.135, z + 0.01, 0, 1, 0, 0, 0, [2, s / 0.33, e, 0], [s > 0.25 ? 3 : 0, 0, 0])); g.i.push(k[0], k[1], k[2], k[0], k[2], k[3]);
    }
  }
  return g.build(ctx.THREE);
}
const DUCK = `
  float seed = aItem.x, a = uTime * (0.045 + 0.05 * seed) * (seed > 0.5 ? 1.0 : -1.0) + seed * 40.0, e = seed * 9.0, R = aItem.w * (1.0 - 0.6 * uSeason.w);
  vec2 at = vec2(sin(a), 0.7 * sin(1.7 * a + e)) * R, go = vec2(cos(a), 1.19 * cos(1.7 * a + e)) * (seed > 0.5 ? 1.0 : -1.0);
  go = normalize(go); float turn = atan(go.x, go.y);
  float drake = step(0.45, fract(seed * 7.7)), dip = smoothstep(0.93, 0.99, sin(uTime * 0.23 + seed * 60.0));
  if (aP.x > 0.5 && aP.x < 1.5) { pos.z += 0.012 * sin(uTime * 5.0 + seed * 20.0); pos.yz = mix(pos.yz, vec2(0.02, 0.30) + (pos.yz - vec2(0.29, 0.2)) * vec2(-1.0, 0.6), dip); }
  if (aP.x > 2.5) pos *= 1.0 - uSeason.w * 0.5;
  pos *= stay(distance(home, uEye), seed); pos.xz = spin(pos.xz, turn); nrm.xz = spin(nrm.xz, turn); pos.xz += at; pos.y += 0.008 * sin(uTime * 1.9 + seed * 30.0) * step(aP.x, 2.5);
  vec3 body = mix(vec3(0.15, 0.10, 0.06), vec3(0.34, 0.33, 0.31), drake), head = mix(vec3(0.16, 0.11, 0.065), vec3(0.012, 0.085, 0.045), drake);
  if (drake > 0.5 && position.z > 0.10 && aC.x < 0.5) body = vec3(0.13, 0.065, 0.035);
  if (drake > 0.5 && aC.x > 0.5 && position.y < 0.17) head = vec3(0.7);
  vCol = aC.x < 0.5 ? body * (0.75 + 0.5 * noise2(position.xz * 40.0)) : aC.x < 1.5 ? head : aC.x < 2.5 ? vec3(0.55, 0.40, 0.06) : aC.x < 3.5 ? mix(vec3(0.2, 0.14, 0.09), vec3(0.72), drake) : uHorizonColor * 0.35; vInfo.y = parkB(home.xz).r;`;
const BIRDS = 48;
const BIRD = `
  int id = int(aItem.y + 0.5); vec4 at = uBird[id], how = uBirdV[id]; // place and heading; airborne 0..1, wing beat phase, glide, bank
  float seed = aItem.x, s2 = fract(seed * 13.1), fly = how.x;
  if (aP.x > 1.5) { float beat = sin(how.y) * (1.0 - 0.85 * how.z), sp = aP.y; pos.x *= mix(0.16, 1.0, fly); pos.y += fly * sp * (0.17 * beat + 0.05) - (1.0 - fly) * 0.03 * sp; pos.z -= (1.0 - fly) * sp * 0.12; nrm = normalize(vec3(-aP.z * beat * fly, 1.0, 0.0)); }
  else if (aP.x > 0.5) { float peck = (1.0 - fly) * smoothstep(0.3, 0.9, sin(uTime * 2.3 + seed * 50.0)); pos.yz += vec2(-0.075, 0.015) * peck; }
  float b = how.w, cb = cos(b), sb = sin(b); pos.xy = vec2(cb * pos.x + sb * pos.y, cb * pos.y - sb * pos.x);
  pos *= 1.25 * stay(distance(at.xyz, uEye), seed); pos.xz = spin(pos.xz, at.w); nrm.xz = spin(nrm.xz, at.w);
  pos += at.xyz - home;
  vec3 grey = mix(vec3(0.17, 0.18, 0.205), vec3(0.26, 0.24, 0.23), s2); vCol = aC.x < 0.5 ? grey : aC.x < 1.5 ? vec3(0.06, 0.085, 0.10) : vec3(0.05, 0.05, 0.06); vInfo.y = parkB(at.xz).r;`;
// Pigeons: three flocks that feed on the ground and scatter as boids (separation, alignment, cohesion) when the hero, or a low free
// camera, comes inside the flee radius. Fear runs from bird to bird. They wheel round their patch and settle once it is quiet.
function makeFlocks(ctx, heightAt) { // nobody anywhere until settle() finds them a bench
  const { THREE } = ctx, O = ctx.origin, r = ctx.rng('park birds 2'), N = BIRDS, F = N / 3;
  const homes = [0, 1, 2].map(() => ({ x: 1e6, z: 1e6, y: 0, away: 0, idle: 15 + 30 * r() }));
  const at = Array.from({ length: N }, () => new THREE.Vector4()), how = Array.from({ length: N }, () => new THREE.Vector4());
  const b = at.map((p, i) => { const h = homes[floor(i / F)], a = r() * 6.28, d = 0.6 + 3.4 * r(); p.set(h.x + Math.cos(a) * d, 0, h.z + Math.sin(a) * d, r() * 6.28); return { vx: 0, vy: 0, vz: 0, air: false, fear: -1, t: 0, walk: r() * 3, s: r(), gx: p.x, gz: p.z }; });
  const wrap = a => a - 2 * PI * Math.round(a / (2 * PI));
  const flush = (o, x, z, p) => { const dx = p.x - x, dz = p.z - z, l = hypot(dx, dz) + 0.01, a = (o.s - 0.5) * 1.4, c = Math.cos(a), s = Math.sin(a), u = 3 + 2 * o.s; o.air = true; o.fear = -1; o.t = 0; o.vx = (dx * c - dz * s) / l * u; o.vz = (dz * c + dx * s) / l * u; o.vy = 3.2 + 1.5 * o.s; };
  function update(dt, eye) {
    dt = min(dt, 0.05);
    const me = ctx.player, on = !!me && me.state !== 'off', q = on ? { x: me.pos.x - O.x, y: me.pos.y, z: me.pos.z - O.z } : eye, v = on ? me.vel : null, reach = on ? 5 + min(0.55 * hypot(v?.x ?? 0, v?.z ?? 0), 9) : 7;
    for (let f = 0; f < 3; f++) {
      const h = homes[f];
      if (hypot(eye.x - h.x, eye.z - h.z) > 230) continue;
      const calm = hypot(q.x - h.x, q.z - h.z) > reach + 7 || q.y - h.y > 14;
      h.away = calm ? h.away + dt : 0;
      if ((h.idle -= dt) < 0) { h.idle = 40 + 40 * r(); b[f * F + floor(r() * F)].fear = 0; } // now and then something startles one
      for (let i = f * F; i < (f + 1) * F; i++) {
        const o = b[i], p = at[i], w = how[i], dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z, d = hypot(dx, dy, dz) + 0.01;
        if (!o.air) {
          if (o.fear < 0 && d < reach) o.fear = 0.05 + 0.25 * o.s * d / reach;
          if (o.fear >= 0 && (o.fear -= dt) < 0) {
            { let first = true; for (let j = f * F; j < (f + 1) * F; j++) first &&= !b[j].air; if (first) ctx.play?.('flock', 1, h.x + O.x, h.y, h.z + O.z); }
            flush(o, q.x, q.z, p);
            for (let j = f * F; j < (f + 1) * F; j++) if (!b[j].air && b[j].fear < 0 && hypot(at[j].x - p.x, at[j].z - p.z) < 3.5) b[j].fear = 0.06 + 0.3 * b[j].s;
          } else if ((o.walk -= dt) < 0) { // a few steps to the next crumb
            const a = r() * 6.28, e = 4 * Math.sqrt(r()); o.gx = h.x + Math.cos(a) * e; o.gz = h.z + Math.sin(a) * e; o.walk = 2 + 5 * r();
          }
          const gx = o.gx - p.x, gz = o.gz - p.z, l = hypot(gx, gz), go = l > 0.1 ? min(0.55, l * 2) * (Math.sin(ctx.uniforms.uTime.value * 3 + o.s * 40) > -0.4 ? 1 : 0) : 0;
          if (go) { p.w += wrap(Math.atan2(gx, gz) - p.w) * min(1, dt * 7); p.x += Math.sin(p.w) * go * dt; p.z += Math.cos(p.w) * go * dt; }
          p.y += (max(heightAt(p.x, p.z), 0.05) - p.y) * min(1, dt * 12);
          w.x = max(0, w.x - dt * 4); w.z = 0; w.w *= 1 - min(1, dt * 8);
          continue;
        }
        o.t += dt;
        let ax = 0, ay = 0, az = 0, n = 0, cx = 0, cy = 0, cz = 0, mx = 0, my = 0, mz = 0;
        for (let j = f * F; j < (f + 1) * F; j++) {
          if (j === i || !b[j].air) continue;
          const e = at[j], ex = p.x - e.x, ey = p.y - e.y, ez = p.z - e.z, l = hypot(ex, ey, ez) + 0.01;
          if (l < 1.3) { const k = 9 * (1.3 - l) / l; ax += ex * k; ay += ey * k; az += ez * k; }                                // separation
          if (l < 9) { n++; cx += e.x; cy += e.y; cz += e.z; mx += b[j].vx; my += b[j].vy; mz += b[j].vz; }
        }
        if (n) { ax += (mx / n - o.vx) * 1.1 + (cx / n - p.x) * 0.5; ay += (my / n - o.vy) * 0.6 + (cy / n - p.y) * 0.4; az += (mz / n - o.vz) * 1.1 + (cz / n - p.z) * 0.5; } // alignment, cohesion
        if (d < reach + 3) { const k = 26 * (1 - d / (reach + 3)) / d; ax += dx * k; ay += abs(dy) * k * 0.5 + 2; az += dz * k; } // flee
        const ox = p.x - h.x, oz = p.z - h.z, l = hypot(ox, oz) + 0.01, ground = max(heightAt(p.x, p.z), 0.05), land = o.t > 7 + 5 * o.s && h.away > 4;
        let speed;
        if (land && l < 26) { // glide down to the patch, flare, touch
          const gx = o.gx - p.x, gz = o.gz - p.z, g = hypot(gx, gz) + 0.01, high = p.y - ground; speed = clamp(g * 0.7 + high * 0.5, 1.2, 8);
          ax = ax * 0.4 + (gx / g * speed - o.vx) * 2.6; az = az * 0.4 + (gz / g * speed - o.vz) * 2.6; ay = (clamp(-high * speed / (g + 1.5), -3.5, 1) - o.vy) * 3;
          if (high < 0.12 && g < 1.5) { o.air = false; o.vx = o.vy = o.vz = 0; o.walk = 1 + 2 * r(); p.y = ground; continue; }
        } else { // wheel round the patch, above the crowns
          const R = 17, high = 15 + 4 * o.s, k = clamp((l - R) / 8, -1, 1.5); speed = 9.5;
          ax += (-ox / l * k - oz / l * 0.9) * 6; az += (-oz / l * k + ox / l * 0.9) * 6; ay += clamp(h.y + high - p.y, -4, 4) * 0.8 - o.vy * 0.5;
        }
        const al = hypot(ax, ay, az), lim = 22 / max(al, 22);
        o.vx += ax * lim * dt; o.vy += ay * lim * dt; o.vz += az * lim * dt;
        const s = hypot(o.vx, o.vy, o.vz) + 0.01, k = 1 + (clamp(s, speed * 0.7, speed * 1.15) / s - 1) * min(1, dt * 3);
        o.vx *= k; o.vy *= k; o.vz *= k;
        p.x += o.vx * dt; p.y = max(p.y + o.vy * dt, ground + 0.02); p.z += o.vz * dt;
        const turn = wrap(Math.atan2(o.vx, o.vz) - p.w), y = turn * min(1, dt * 9);
        p.w += y; w.w += (clamp(-y / max(dt, 1e-3) * 0.35, -1, 1) - w.w) * min(1, dt * 5);
        w.x = min(1, w.x + dt * 6); w.z += ((o.vy < 0.4 && o.t > 2 && Math.sin(o.t * 1.3 + o.s * 9) > 0.1 ? 1 : 0) - w.z) * min(1, dt * 5);
        w.y = (w.y + dt * (land ? 34 : 26 + 8 * (o.t < 1.2))) % (2 * PI);
      }
    }
  }
  return { at, how, update, birds: b, homes };
}
// Fountain: drops thrown from the top bowl and four side jets.
function sprayGeo(ctx) {
  const g = new Builder(), r = ctx.rng('spray');
  for (let i = 0; i < 420; i++) { const a = [i % 3 ? 0 : 1, r(), r(), r()], k = [[-1, 0], [1, 0], [0, 1]].map(([x, y]) => g.v(x, y, 0, 0, 1, 0, 0, 0, a)); g.i.push(...k); }
  return g.build(ctx.THREE);
}
const SPRAY = `
  float side = aP.x, age = fract(uTime * (side > 0.5 ? 0.9 : 0.62) + aP.y), t = age * (side > 0.5 ? 1.10 : 1.55), an = side > 0.5 ? (floor(aP.z * 8.0) + 0.5) * 0.7854 + 0.05 * aP.w : aP.z * 6.283;
  float out1 = side > 0.5 ? -2.2 : 0.25 + 0.55 * aP.w, up = side > 0.5 ? 4.6 : 5.2 + 0.6 * aP.w; vec2 dir = vec2(cos(an), sin(an));
  vec3 p = vec3(dir * ((side > 0.5 ? 3.6 : 0.03) + out1 * t), 0.0).xzy; p.y = (side > 0.5 ? 0.55 : 2.75) + up * t - 4.9 * t * t; p.xz += uWind * 0.03 * t * t;
  if (p.y < 0.45 || uSeason.w > 0.5) p.y = -3.0;
  vec3 V = normalize(uEye - home - p), S = normalize(cross(vec3(0.0, 1.0, 0.0), V)), vel = normalize(vec3(dir * out1, up - 9.8 * t).xzy);
  pos = p + S * position.x * (0.003 + 0.0011 * distance(uEye, home)) * (0.6 + 0.6 * aP.w) + vel * position.y * (0.04 + 0.07 * aP.z);
  nrm = vec3(0.0, 1.0, 0.0); vCol = vec3(0.62, 0.68, 0.72); vThru = vec3(0.35); vInfo.y = 0.5;`;



function gather(ctx) {
  const W = ctx.world, tiles = new Map(), done = [], fns = { trees: [], gone: [], near: [], strip: [] }, emit = (k, g) => { for (const f of fns[k]) try { f(g); } catch (e) { console.error(`green ${k}:`, e); } }, key = (i, j) => i * 65536 + j; let busy = 0;
  W.on('loaded', t => tiles.set(key(t.i, t.j), { i: t.i, j: t.j, x0: t.x0, z0: t.z0, t, d: null, near: null, close: false, busy: false, again: 0 }));
  W.on('added', t => { const g = tiles.get(key(t.i, t.j)); if (g) g.close = true; });
  const strip = g => { g.close = false; if (g.near) { emit('strip', g); g.near = null; } };
  W.on('dropped', t => { const g = tiles.get(key(t.i, t.j)); if (g) strip(g); });
  W.on('cleared', t => { const g = tiles.get(key(t.i, t.j)); if (!g) return; strip(g); if (g.d) emit('gone', g); tiles.delete(key(t.i, t.j)); });
  ctx.onUpdate(() => {
    const e = ctx.camera.position;
    if (done.length) { const [g, d] = done.shift(); g.busy = false; if (d && tiles.get(key(g.i, g.j)) === g) { if (!g.d) { g.d = d; emit('trees', g); } if (d.near && g.close && !g.near) { g.near = d.near; emit('near', g); } } return; }
    if (busy >= 2) return; let best = null, least = 1e9; const now = performance.now();
    for (const g of tiles.values()) { if (g.busy || g.again > now || (g.d && (!g.close || g.near))) continue; const s = hypot(g.x0 + 256 - e.x, g.z0 + 256 - e.z) - (g.close ? 1e4 : 0); if (s < least) { least = s; best = g; } }
    if (!best) return; busy++; best.busy = true; const g = best; W.ask('green', { i: g.i, j: g.j, near: g.close }).then(d => { busy--; done.push([g, d ?? { n: 0, data: new Uint16Array(0), cell0: new Uint16Array(17), low: 0, high: 0, near: null }]); }, err => { busy--; g.busy = false; g.again = performance.now() + 8000; console.info(`trees of ${g.i}, ${g.j} later (${err.message})`); });
  });
  return { tiles, items: (i, j) => tiles.get(key(i, j))?.near?.items, on: (k, f) => { fns[k].push(f); for (const g of tiles.values()) if (k === 'trees' ? g.d : k === 'near' && g.near) f(g); }, at: (x, z) => tiles.get(key(floor(x / 512), floor(z / 512))) ?? null, late(x, z) { const g = this.at(x, z); return !!g && g.close && !g.near; }, /* what grows here is still on its way */ get waiting() { let n = busy + done.length; for (const g of tiles.values()) if (!g.busy && (!g.d || g.close && !g.near)) n++; return n; } };
}

// The two maps of bake() for the 256 m round the camera, put together from the tiles.
function windowMaps(ctx, G) {
  const { THREE } = ctx, O = ctx.origin, W = 256, STEP = 16, A = new Uint16Array(W * W * 4), B = new Uint8Array(W * W * 4), half = THREE.DataUtils.toHalfFloat, paving = Uint16Array.from({ length: 256 }, (_, b) => half((b - 128) / 16)), shore = Uint16Array.from({ length: 256 }, (_, b) => half((b - 128) / 8)), share = Uint16Array.from({ length: 256 }, (_, b) => half(b / 255));
  const tex = (data, type) => { const t = new THREE.DataTexture(data, W, W, THREE.RGBAFormat, type); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return { value: t }; };
  const maps = { uParkA: tex(A, THREE.HalfFloatType), uParkB: tex(B, THREE.UnsignedByteType), uParkBox: { value: new THREE.Vector4(1e6, 1e6, 1 / W, 1 / W) }, uParkY: { value: 0 }, uTurfAt: { value: new THREE.Vector2() } };
  let bx = 1e9, bz = 1e9, stale = true, row = W, x0 = 0, z0 = 0, y0 = 0; for (const k of ['near', 'strip']) G.on(k, () => { stale = true; });
  const fill = (j0, j1) => { for (let j = j0; j < j1; j++) for (let i = 0; i < W;) {
    const x = x0 + i, z = z0 + j, g = G.at(x, z), lx = x - floor(x / 512) * 512, lz = z - floor(z / 512) * 512, n = min(W - i, 512 - lx), m = g?.near?.maps, h = g?.t.height; let o = (j * W + i) * 4;
    for (let k = 0; k < n; k++, o += 4) { let y = 0; if (h) { const q = (lz >> 4) * 33 + (lx + k >> 4), u = ((lx + k & 15) + 0.5) / 16, v = ((lz & 15) + 0.5) / 16, a = h[q], d = h[q + 34]; y = max(-900, min(900, (u > v ? a + (h[q + 1] - a) * u + (d - h[q + 1]) * v : a + (h[q + 33] - a) * v + (d - h[q + 33]) * u) + KERB - y0)); } // heightAt of js/green.js written out: calls make garbage, 6 MB a second here
      A[o] = half(y); A[o + 1] = shore[m ? peek(m, lx + k, lz, 1) : 255]; A[o + 2] = paving[m ? peek(m, lx + k, lz, 0) : 0]; A[o + 3] = share[m ? peek(m, lx + k, lz, 2) : 0]; B[o] = 0; B[o + 1] = 128; B[o + 2] = m ? peek(m, lx + k, lz, 3) : 0; B[o + 3] = 0; }
    i += n;
  } };
  const light = () => { for (const g of G.tiles.values()) { const L = g.near?.items.lamp; if (!L) continue; for (let q = 0; q < L.v.length; q += 7) { const x = g.x0 + L.v[q] - x0, z = g.z0 + L.v[q + 2] - z0; if (x < -13 || z < -13 || x > W + 13 || z > W + 13) continue;
    for (let j = max(1, Math.ceil(z - 13)); j <= min(W - 2, z + 13); j++) for (let i = max(1, Math.ceil(x - 13)); i <= min(W - 2, x + 13); i++) { const d = hypot(i + 0.5 - x, j + 0.5 - z); if (d < 13) { const o = (j * W + i) * 4; B[o] = min(255, B[o] + 200 * smooth(13, 0, d) / (1 + d * d * 0.09)); } } } } };
  return { maps, move(eye) { // eye in true metres. A quarter each frame; nothing shows before all is there
    if (row >= W) { const x = floor(eye.x / STEP + 0.5) * STEP - W / 2, z = floor(eye.z / STEP + 0.5) * STEP - W / 2; if (x === bx && z === bz && !stale) return; if (bx < 1e9 && !stale && max(abs(x - bx), abs(z - bz)) < STEP) return; stale = false; x0 = x; z0 = z; y0 = floor(ctx.groundY(eye.x, eye.z)); row = 0; }
    fill(row, row + W / 4); row += W / 4; if (row < W) return; light(); bx = x0; bz = z0; maps.uParkA.value.needsUpdate = maps.uParkB.value.needsUpdate = true; maps.uParkY.value = y0; this.place();
  }, place() { maps.uParkBox.value.set(bx - O.x, bz - O.z, 1 / W, 1 / W); maps.uTurfAt.value.set(O.x, O.z); } };
}

// Like Scatter, for what comes and goes with the tiles.
class Flow {
  constructor(ctx, G, item, geo, mats, { name, range, from = 0, shadow = false, layer = 0, matrix = false, tall, kind = -1, cap = 2048 }) {
    const { THREE } = ctx; Object.assign(this, { ctx, G, item, range, from, matrix, tall, kind, cap }); geo.setAttribute('aItem', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
    const mesh = this.mesh = new THREE.InstancedMesh(geo, mats[0], cap), a = mesh.instanceMatrix.array; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); if (mats[1]) mesh.customDepthMaterial = mats[1]; a.fill(0); for (let i = 0; i < cap; i++) a[i * 16] = a[i * 16 + 5] = a[i * 16 + 10] = a[i * 16 + 15] = 1;
    mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.name = name; mesh.layers.set(layer); this.ball = new THREE.Sphere(new THREE.Vector3(), 28);
  }
  sort(eye, frustum, off = false) {
    const { mesh, ball, range, from, matrix, tall, kind, cap, G } = this, O = this.ctx.origin, M = mesh.instanceMatrix, A = mesh.geometry.attributes.aItem, m = M.array, a = A.array, R = range + 24; let n = 0;
    if (!off) for (const g of G.tiles.values()) {
      const L = g.near?.items[this.item]; if (!L) continue; const X = g.x0 - O.x, Z = g.z0 - O.z, i0 = max(0, floor((eye.x - R - X) / 32)), i1 = min(15, floor((eye.x + R - X) / 32)), j0 = max(0, floor((eye.z - R - Z) / 32)), j1 = min(15, floor((eye.z + R - Z) / 32));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const c = j * 16 + i, k0 = L.at[c], k1 = L.at[c + 1]; if (k0 === k1) continue; ball.center.set(X + i * 32 + 16, L.v[k0 * 7 + 1] + 1, Z + j * 32 + 16); const d = ball.center.distanceTo(eye); if (d > R || d < from - 24 || !frustum.intersectsSphere(ball)) continue;
        for (let k = k0 * 7; k < k1 * 7 && n < cap; k += 7) { const v = L.v; if (kind >= 0 && v[k + 4] !== kind) continue; const o = n * 16, t = v[k + 5], s = v[k + 6];
          if (matrix) { const C = Math.cos(t), S = Math.sin(t), w = tall ? s * (0.7 + 0.3 * v[k + 3]) : s; m[o] = C * s; m[o + 2] = -S * s; m[o + 5] = tall ? s * tall : s; m[o + 8] = S * w; m[o + 10] = C * w; } m[o + 12] = X + v[k]; m[o + 13] = v[k + 1]; m[o + 14] = Z + v[k + 2]; a[n * 4] = v[k + 3]; a[n * 4 + 1] = v[k + 4]; a[n * 4 + 2] = t; a[n * 4 + 3] = s; n++; }
      }
    }
    if (!n && !mesh.count) { mesh.visible = false; return; } mesh.count = n; mesh.visible = n > 0; M.clearUpdateRanges(); M.addUpdateRange(0, n * 16); M.needsUpdate = true; A.clearUpdateRanges(); A.addUpdateRange(0, n * 4); A.needsUpdate = true;
  }
}

// Things of playgrounds, fields and graveyards, each about its own middle, front to +z.
function gear(THREE) {
  const make = f => { const g = new Builder(); f(g); return g.build(THREE); }, RED = [7, 0, 0, 0], BLUE = [8, 0, 0, 0], NET = [9, 0, 0, 0];
  return {
    swings: make(g => { for (const x of [-2.6, 0, 2.6]) for (const e of [-1, 1]) g.bar([x, 0, e * 1.1], [x, 2.5, 0], 0.09, BLUE); g.bar([-2.7, 2.5, 0], [2.7, 2.5, 0], 0.1, BLUE); for (const x of [-1.9, -0.8, 0.8, 1.9]) { for (const e of [-0.22, 0.22]) g.bar([x + e, 2.46, 0], [x + e, 0.52, 0.06], 0.02, IRON); g.box(x, 0.5, 0.06, 0.5, 0.05, 0.2, 0, IRON); } }),
    slide: make(g => { for (const x of [-0.8, 0.8]) for (const z of [-0.8, 0.8]) g.bar([x, 0, z], [x, 3.1, z], 0.11, BLUE); g.box(0, 1.5, 0, 1.7, 0.08, 1.7, 0, IRON); g.quad([-1.1, 3.0, 1.1], [1.1, 3.0, 1.1], [0, 3.9, 0], [0, 3.9, 0], RED); g.quad([1.1, 3.0, 1.1], [1.1, 3.0, -1.1], [0, 3.9, 0], [0, 3.9, 0], RED); g.quad([1.1, 3.0, -1.1], [-1.1, 3.0, -1.1], [0, 3.9, 0], [0, 3.9, 0], RED); g.quad([-1.1, 3.0, -1.1], [-1.1, 3.0, 1.1], [0, 3.9, 0], [0, 3.9, 0], RED);
      for (const x of [-0.8, 0.8]) g.box(x, 1.95, 0, 0.05, 0.8, 1.6, 0, BLUE); g.quad([-0.35, 1.52, 0.8], [-0.35, 0.3, 3.3], [0.35, 0.3, 3.3], [0.35, 1.52, 0.8], RED); g.quad([0.35, 1.5, 0.8], [0.35, 0.28, 3.3], [-0.35, 0.28, 3.3], [-0.35, 1.5, 0.8], RED); for (const x of [-0.38, 0.38]) g.bar([x, 1.68, 0.8], [x, 0.42, 3.3], 0.07, RED); for (let i = 0; i < 5; i++) g.box(0, 0.25 + i * 0.27, -1.9 + i * 0.24, 0.9, 0.05, 0.26, 0, IRON); for (const x of [-0.45, 0.45]) g.bar([x, 0.1, -2.0], [x, 1.5, -0.8], 0.06, BLUE); }),
    dome: make(g => { const P = (k, i) => { const a = (i + (k % 2) * 0.5) / 8 * 2 * PI, t = k * 0.46; return [Math.cos(a) * 1.9 * Math.cos(t), 1.9 * Math.sin(t), Math.sin(a) * 1.9 * Math.cos(t)]; }; for (let k = 0; k < 3; k++) for (let i = 0; i < 8; i++) { g.bar(P(k, i), P(k + 1, i), 0.05, k % 2 ? RED : BLUE); g.bar(P(k, i), P(k + 1, i + (k % 2 ? 1 : 7)), 0.05, BLUE); g.bar(P(k + 1, i), P(k + 1, i + 1), 0.05, RED); } }),
    goal: make(g => { for (const x of [-3, 3]) { g.bar([x, 0, 0], [x, 2.2, 0], 0.11, PALE); g.bar([x, 2.2, 0], [x, 0, -1.6], 0.05, PALE); g.bar([x, 0, 0], [x, 0.03, -1.6], 0.05, PALE); } g.bar([-3.05, 2.2, 0], [3.05, 2.2, 0], 0.11, PALE); g.bar([-3, 0.03, -1.6], [3, 0.03, -1.6], 0.05, PALE);
      for (let i = 1; i < 12; i++) g.bar([-3 + i * 0.5, 2.2, 0], [-3 + i * 0.5, 0, -1.6], 0.012, NET); for (let i = 1; i < 5; i++) g.bar([-3, 2.2 - i * 0.44, -0.32 * i], [3, 2.2 - i * 0.44, -0.32 * i], 0.012, NET); }),
    hoop: make(g => { g.lathe(0, 0, -0.9, [[0.09, -0.1], [0.08, 3.3], [0, 3.31]], 8, IRON); g.bar([0, 3.2, -0.9], [0, 3.35, 0], 0.08, IRON); g.box(0, 3.45, 0.03, 1.8, 1.05, 0.05, 0, PALE); g.box(0, 3.27, 0.062, 0.62, 0.46, 0.012, 0, RED); g.box(0, 3.27, 0.066, 0.52, 0.36, 0.012, 0, PALE);
      const C = i => [0.23 * Math.cos(i / 10 * 2 * PI), 3.05, 0.36 + 0.23 * Math.sin(i / 10 * 2 * PI)]; for (let i = 0; i < 10; i++) { g.bar(C(i), C(i + 1), 0.025, RED); const [x, , z] = C(i); g.bar([x, 3.04, z], [x * 0.6, 2.62, 0.36 + (z - 0.36) * 0.6], 0.01, NET); } }),
    wall: make(g => { g.box(0, 0.42, 0, 2.5, 1.1, 0.46, 0, ROUGH); g.box(0, 1.02, 0, 2.5, 0.14, 0.6, 0, DRESSED); }),
    slab: make(g => { g.box(0, 0.06, 0, 0.75, 0.2, 0.34, 0, DRESSED); g.box(0, 0.5, 0, 0.55, 0.75, 0.13, 0, DRESSED); g.box(0, 0.91, 0, 0.42, 0.1, 0.12, 0, DRESSED); }),
    cross: make(g => { g.box(0, 0.1, 0, 0.6, 0.3, 0.45, 0, DRESSED); g.box(0, 0.85, 0, 0.15, 1.25, 0.13, 0, DRESSED); g.box(0, 1.08, 0, 0.62, 0.14, 0.12, 0, DRESSED); }),
    obelisk: make(g => { g.box(0, 0.2, 0, 0.85, 0.5, 0.85, 0, DRESSED); g.box(0, 0.6, 0, 0.6, 0.35, 0.6, 0, DRESSED); g.lathe(0, 0.75, 0, [[0.28, 0], [0.18, 1.6], [0, 1.85]], 4, DRESSED); }),
  };
}

export function install(ctx) {
  const { THREE, camera, uniforms: U } = ctx, G = ctx.green = gather(ctx), O = ctx.origin, hi = !!ctx.quality, view = windowMaps(ctx, G), root = new THREE.Group(), v4 = () => new THREE.Vector4(), eye = new THREE.Vector3(), FAR = hi ? 300 : 160; root.name = 'park'; ctx.gust = new THREE.Vector2();
  // What the drawing code asks for, in metres from the origin. green: does anything grow within 8 m of there?
  const at = (x, z) => ctx.groundY(x + O.x, z + O.z), birds = makeFlocks(ctx, at), P = { maps: view.maps, heightAt: at,
    green: (x, z) => { x += O.x; z += O.z; const g = G.at(x, z), l = g?.near?.lawn; if (!l) return false; const i = floor((x - g.x0) / 8), j = floor((z - g.z0) / 8); return l[j * 64 + i] || (i < 63 && l[j * 64 + i + 1]) || (i && l[j * 64 + i - 1]) || (j < 63 && l[(j + 1) * 64 + i]) || (j && l[(j - 1) * 64 + i]); } };
  P.live = { uEye: { value: eye }, uGust: { value: new THREE.Vector2() }, uToLight: { value: ctx.lightDir }, uBird: { value: birds.at }, uBirdV: { value: birds.how }, uHero: { value: v4() }, uWake: { value: v4() }, uDith: { value: 0 } };
  const { tex, box: trim, wide } = leafAtlas(ctx), flows = [], flow = (item, geo, mats, o) => { const f = new Flow(ctx, G, item, geo, mats, { name: 'park ' + item, ...o }); flows.push(f); root.add(f.mesh); return f; }, green = (item, key, geo, body, opt, o) => flow(item, geo, plantMats(ctx, P, key, body, opt), { name: 'park ' + key, range: opt.range[3], layer: 1, ...o });
  const stone = stoneMat(ctx, P, ' many'), one = put => { const g = new Builder(); put(g, 0, 0, 0); return g.build(THREE); }, [rock, crag] = rocks(ctx, lattice(ctx.rng('park')), view.maps), [bench, wood] = benches(ctx, view.maps), things = gear(THREE), solid = { matrix: true, shadow: true, layer: 1 };
  flow('lamp', one(putLamp), [stone], { ...solid, range: hi ? 420 : 220, cap: 1024 }); flow('bin', one(putBin), [stone], { ...solid, range: 90, cap: 128 }); flow('bench', bench, [wood], { ...solid, range: 130, cap: 512 }); flow('rock', rock, [crag], { ...solid, range: 420, tall: 0.62, cap: 256 });
  ['swings', 'slide', 'dome'].forEach((k, i) => flow('play', things[k], [stone], { ...solid, name: 'park ' + k, range: 260, kind: i, cap: 64 })); flow('wall', things.wall, [stone], { ...solid, range: hi ? 520 : 260, cap: 2048 }); flow('goal', things.goal, [stone], { ...solid, range: 260, cap: 32 }); flow('hoop', things.hoop, [stone], { ...solid, range: 200, cap: 64 });
  ['slab', 'cross', 'obelisk'].forEach((k, i) => flow('grave', things[k], [stone], { ...solid, name: 'park ' + k, range: hi ? 230 : 130, kind: i, cap: 4096 }));
  green('shrub', 'shrub-near', shrubGeo(ctx, 44, 0.44, 7, trim), SHRUB, { tex, range: [0, 0, 0, 1e4], depth: true }, { range: 60, shadow: true, layer: 0, cap: 1024 });
  green('shrub', 'shrub-far', shrubGeo(ctx, 13, 0.72, 0, trim), SHRUB, { tex, range: [0, 0, 0, FAR] }, { from: 44, layer: 0, cap: 6000 });
  green('fern', 'fern', fernGeo(ctx, wide), FERN, { tex, range: [-2, -1, 34, 58] }); const wild = green('flower', 'flowers', flowerGeo(ctx), FLOWER, { range: [-2, -1, 30, 52] });
  green('reed', 'reeds', reedGeo(ctx), REED, { range: [-2, -1, 110, 190] }, { layer: 0, cap: 4096 }); green('duck', 'ducks', birdGeo(ctx, true), DUCK, { range: [-2, -1, 120, 150] }, { layer: 0, cap: 64 });
  const flock = new Scatter(ctx, birdGeo(ctx, false), plantMats(ctx, P, 'pigeons', BIRD, { range: [-2, -1, 110, 140] }), birds.at.map((p, i) => [0, 0, 0, birds.birds[i].s, i, 0, 1]), { name: 'park pigeons', range: 1e4, layer: 1 }); for (const c of flock.cells) c.ball.radius = 1e6; root.add(flock.mesh);
  const lawns = [new GrassPatch(ctx, P, 'grass-near', grassTile(ctx, hi ? 1650 : 900, hi ? 80 : 50, 2), hi ? 0.0120 : 0.013, [-2, -1, 8, 17], 150), new GrassPatch(ctx, P, 'grass-far', grassTile(ctx, hi ? 420 : 300, 0, 1), hi ? 0.025 : 0.021, [8, 17, hi ? 38 : 34, hi ? 66 : 55], 700)]; for (const l of lawns) root.add(l.mesh);
  const parts = centralPark(ctx, G, root, stoneMat(ctx, P)), spray = new Scatter(ctx, sprayGeo(ctx), plantMats(ctx, P, 'fountain', SPRAY, { range: [-2, -1, 1e4, 1e5] }), [[FOUNT.x, 0, FOUNT.z, 0, 0, 0, 1]], { name: 'park fountain', range: 160, layer: 1 }); root.add(spray.mesh);
  G.on('near', g => { if (g.i !== 0 || g.j !== -5) return; const y = ctx.groundY(FOUNT.x, FOUNT.z); for (const c of spray.cells) { c.m[13] = c.ball.center.y = y; c.m[12] = FOUNT.x - O.x; c.m[14] = FOUNT.z - O.z; c.ball.center.x = c.m[12]; c.ball.center.z = c.m[14]; } });
  root.traverse(m => { if (!m.castShadow || !m.isInstancedMesh) return; let n = 0; m.onBeforeShadow = () => { if (ctx.sun.shadow.tile) { n = m.count; m.count = 0; } }; m.onAfterShadow = () => { if (ctx.sun.shadow.tile) m.count = n; }; }); // the coarse tile has 40 cm texels
  ctx.scene.add(root);

  // What the rest of the game may ask, in true metres, answered from the tiles that are here.
  const map = (x, z, k) => { const g = G.at(x, z), m = g?.near?.maps; return m ? peek(m, floor(x - g.x0), floor(z - g.z0), k) : -1; }, wet = (x, z) => ctx.kindAt(x, z) === 4;
  ctx.park = { maps: view.maps, live: P.live, heightAt: (x, z) => ctx.groundY(x, z), walkY: (x, z) => { let y = ctx.groundY(x, z); for (const q of parts) { const d = q.deck?.(x, z) ?? -Infinity; if (d > y) y = d; } return y; },
    paved: { at: (x, z) => { const m = map(x, z, 0); return m < 0 ? -8 : (m - 128) / 16; } },
    lake: { distance: (x, z) => { const m = map(x, z, 1); return m < 0 ? 16 : (m - 128) / 8; }, frozen: (x, z) => U.uSeason.value.w > 0.5 && wet(x, z) && ctx.waterY(x, z) > 0.5 } };

  ctx.world.on('origin', (x, z) => { const dx = root.position.x - x, dz = root.position.z - z; root.position.set(x, 0, z); view.place(); for (const p of birds.at) { p.x += dx; p.z += dz; } for (const b of birds.birds) { b.gx += dx; b.gz += dz; } for (const h of birds.homes) { h.x += dx; h.z += dz; } fresh = true; });
  for (const k of ['near', 'strip']) G.on(k, () => { fresh = true; });
  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), lastPos = new THREE.Vector3(1e9, 0, 0), lastRot = new THREE.Quaternion(); let fresh = true, lastAspect = 0, tick = 0, late = false; ctx.onUpdate(() => { if (!late) { late = true; ctx.onUpdate(update); } });
  const settle = h => { // a flock whose place is far behind finds a bench near here
    if (hypot(h.x - eye.x, h.z - eye.z) < 260) return; for (const g of G.tiles.values()) { const L = g.near?.items.bench; if (!L) continue; const k = floor(Math.random() * L.v.length / 7) * 7, x = g.x0 - O.x + L.v[k], z = g.z0 - O.z + L.v[k + 2], d = hypot(x - eye.x, z - eye.z); if (d < 45 || d > 170) continue; const f = birds.homes.indexOf(h) * BIRDS / 3; h.x = x; h.z = z; h.y = at(x, z); for (let i = f; i < f + BIRDS / 3; i++) { const b = birds.birds[i], p = birds.at[i], a = i * 2.4, r = 0.6 + (i % 7) * 0.5; p.x = b.gx = x + Math.cos(a) * r; p.z = b.gz = z + Math.sin(a) * r; p.y = at(p.x, p.z); b.air = false; b.vx = b.vy = b.vz = 0; } return; } };
  const update = dt => {
    eye.set(camera.position.x - O.x, camera.position.y, camera.position.z - O.z); view.move(camera.position); const w = U.uWind.value; ctx.gust.addScaledVector(w, dt * (1 + 3 / (1 + w.length()))); P.live.uGust.value.set(ctx.gust.x - O.x, ctx.gust.y - O.z);
    P.live.uDith.value = ctx.park.softCut === false || !ctx.taa?.enabled ? 0 : (P.live.uDith.value + 0.618034) % 1; if (tick++ % 30 === 0) settle(birds.homes[tick / 30 % 3 | 0]); birds.update(dt, eye);
    if (!fresh && eye.distanceToSquared(lastPos) < 4 && camera.quaternion.angleTo(lastRot) < 0.03 && camera.aspect === lastAspect) return; fresh = false; lastPos.copy(eye); lastRot.copy(camera.quaternion); lastAspect = camera.aspect;
    camera.updateMatrixWorld(); frustum.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); const bare = U.uSeason.value.w > 0.97, high = eye.y - at(eye.x, eye.z) > 320;
    for (const f of flows) f.sort(eye, frustum, high || (bare && f === wild)); for (const l of lawns) l.sort(eye, frustum); spray.sort(eye, frustum, bare || !parts.ready || hypot(FOUNT.x - camera.position.x, FOUNT.z - camera.position.z) > 160); parts.see(); flock.sort(eye, frustum, hypot(birds.homes[0].x - eye.x, birds.homes[0].z - eye.z) > 300);
  };
}

// The hand-made parts of Central Park on their real places: the fountain of the terrace, the iron bridge over the lake and the stone arch over the pond. Built once the ground there is known; ends and spans are those of the survey.
const FOUNT = { x: 206.2, z: -2186.4 }, SPANS = [{ kind: 'iron', i: 0, j: -5, a: [78.8, -2275.4], b: [40.9, -2297.4], width: 4.2, rise: 0.75, low: 16.6 }, { kind: 'stone', i: 0, j: -3, a: [376.2, -1334], b: [389.3, -1353], width: 5.4, rise: 0.9, low: 9.2 }];
function centralPark(ctx, G, root, mat) {
  const { THREE } = ctx, parts = [], O = ctx.origin, deckY = (b, along) => { const t = clamp(along / b.length + 0.5, 0, 1), e = 4 * t * (1 - t); return lerp(b.y0, b.y1, t) + b.rise * e; }, P = { deckY, heightAt: (x, z) => ctx.groundY(x + O.x, z + O.z) };
  const show = (g, name, x, z) => { const m = new THREE.Mesh(g.build(THREE), mat); m.castShadow = m.receiveShadow = true; m.name = name; root.add(m); m.userData = { x, z, ox: O.x, oz: O.z }; parts.shown.push(m); }; parts.shown = []; parts.ready = false;
  const seed = new Builder(); seed.box(0, 0, 0, 0.01, 0.01, 0.01, 0, ROUGH); const first = new THREE.Mesh(seed.build(THREE), mat); first.castShadow = first.receiveShadow = true; first.visible = false; first.name = 'park parts'; root.add(first); // so that the shader is ready
  parts.see = () => { const p = ctx.camera.position; for (const m of parts.shown) m.visible = hypot(p.x - m.userData.x, p.z - m.userData.z) < 900; };
  G.on('near', g => {
    if (g.i === 0 && g.j === -5 && !parts.ready) { parts.ready = true; const b = new Builder(), y = ctx.groundY(FOUNT.x, FOUNT.z), x = FOUNT.x - O.x, z = FOUNT.z - O.z; putFountain(b, x, y, z, 4.2); b.lathe(x, y, z, [[9.4, -0.3], [9.4, 0.14], [9.1, 0.18], [9.1, 0.34], [9.3, 0.38], [9.3, 0.46], [8.7, 0.46], [8.7, 0.1]], 56, DRESSED); b.lathe(x, y + 0.3, z, [[8.75, 0], [4.3, 0.001]], 48, POOL); show(b, 'park fountain stone', FOUNT.x, FOUNT.z); }
    for (const s of SPANS) if (s.i === g.i && s.j === g.j && !s.done) { s.done = true; const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], length = hypot(dx, dz) + 1.5, x = (s.a[0] + s.b[0]) / 2, z = (s.a[1] + s.b[1]) / 2, angle = Math.atan2(dz, dx), c = Math.cos(angle), n = Math.sin(angle);
      const q = { ...s, x: x - O.x, z: z - O.z, length, angle, c, s: n, y0: ctx.groundY(x - c * length / 2, z - n * length / 2) + 0.03, y1: ctx.groundY(x + c * length / 2, z + n * length / 2) + 0.03 }; q.y = deckY(q, 0); const b = new Builder(); (s.kind === 'iron' ? ironBridge : stoneBridge)(b, P, q); show(b, 'park bridge ' + s.kind, x, z);
      parts.push({ kind: s.kind, x, z, angle, length, width: s.width, deck: (px, pz) => { px -= x; pz -= z; const u = px * c + pz * n; return abs(u) <= length / 2 && abs(pz * c - px * n) <= s.width / 2 ? deckY(q, u) : -Infinity; } }); }
  });
  ctx.world.on('origin', () => { for (const m of parts.shown) m.position.set(m.userData.ox - O.x, 0, m.userData.oz - O.z); }); return parts;
}
