// Street and park trees. One material draws bark, twigs and leaf cards: six detailed varieties near the camera. Far away the same
// six are octahedral impostors: one card per tree, showing pictures of the near tree taken from 36 sides at start-up, so the swap
// (a dither between two equal silhouettes) cannot be seen. Thin leaves pass low sun through (LIGHT below). Motion and seasons are in the shader.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UNIFORMS_GLSL } from './env.js';
import { GUST_GLSL, CUT_GLSL, CUT, TILT_GLSL, leafMips, leafBox, leafShapes } from './park.js';

const BARK = 0, LEAF = 1, TWIG = 2, PIT = 3; // aLeaf.x
const SPRAY = 7, sprig = k => k, clump = k => 4 + k; // atlas cells, by leaf: 0 locust, 1 elm and pear, 2 oak, 3 willow (sprigs only)

// --- Atlas, 4 x 2 cells. r: random id per leaf, g: light and shade, b: 1 on wood, a: coverage. Things grow from the bottom centre.
let BOX = []; // what each cell really covers, as corners of the card: left, right, bottom, top in -1..1
function atlas(rand) {
  const H = 512, W = H * 4, c = document.createElement('canvas');
  c.width = W; c.height = H * 2;
  const g = c.getContext('2d', { willReadFrequently: true }), up = -Math.PI / 2;
  g.lineCap = 'round';
  const shapes = leafShapes();
  const fits = (x, y, m) => x > m && x < H - m && y > m && y < H - 4; // nothing may be cut off by the cell's edge
  const stick = (x, y, a, len, w) => {
    const x1 = x + Math.cos(a) * len, y1 = y + Math.sin(a) * len;
    g.strokeStyle = `rgb(128,${100 + rand() * 60 | 0},255)`; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x1, y1); g.stroke();
    return [x1, y1];
  };
  const leaf = (k, x, y, a, len, light = 0.5) => {
    if (!fits(x, y, 10) || !fits(x + Math.cos(a) * len, y + Math.sin(a) * len, 10)) return;
    if (!k && len > 14) { // a locust's leaf is a row of small ones
      for (let i = 1; i <= 5; i++) for (const s of [-1, 1]) leaf(0, x + Math.cos(a) * len * i / 6, y + Math.sin(a) * len * i / 6, a + s * 1.05, Math.min(13.9, len * 0.36), light);
      return leaf(0, x + Math.cos(a) * len * 0.8, y + Math.sin(a) * len * 0.8, a, 12, light);
    }
    const id = rand() * 255 | 0, sh = Math.min(245, 45 + 130 * light + rand() * 70) | 0;
    g.save(); g.translate(x, y); g.rotate(a); g.scale(len, len * (0.85 + 0.35 * rand()));
    g.fillStyle = `rgb(${id},${sh},0)`; g.fill(shapes[k]);
    if (k) { g.strokeStyle = `rgb(${id},${sh * 0.72 | 0},0)`; g.lineWidth = 1.4 / len; g.beginPath(); g.moveTo(0, 0); g.lineTo(0.85, 0); g.stroke(); }
    g.restore();
  };
  const cell = (i, draw) => {
    g.save(); g.beginPath(); g.rect(i % 4 * H + 6, (i >> 2) * H + 6, H - 12, H - 12); g.clip(); g.translate(i % 4 * H, (i >> 2) * H);
    draw(); g.restore();
  };
  const branch = (x, y, a, len, w, depth, k = -1, size = 0) => {
    const steps = k < 0 ? 4 : 5;
    for (let i = 0; i < steps; i++) {
      a += (rand() - 0.5) * 0.35;
      if (!fits(x + Math.cos(a) * len / steps, y + Math.sin(a) * len / steps, 12)) return;
      [x, y] = stick(x, y, a, len / steps, Math.max(1.6, w * (1 - 0.5 * i / steps)));
      if (size) for (const s of [-1, 1]) if (rand() < 0.95) leaf(k, x, y, a + s * (0.6 + rand() * 0.6), size * (0.75 + rand() * 0.5), rand());
      if (depth > 0) for (const s of [-1, 1]) if (rand() < 0.72) branch(x, y, a + s * (0.4 + rand() * 0.5), len * (0.45 + rand() * 0.2), w * 0.55, depth - 1, k, size);
    }
    if (size) leaf(k, x, y, a, size, 0.8);
  };
  for (const k of [0, 1, 2, 3]) cell(sprig(k), () => branch(H / 2, H - 14, up, H * 0.74, 5, k === 1 || k === 2 ? 2 : 1, k, [44, 34, 40, 40][k]));
  cell(SPRAY, () => { for (let i = -1; i <= 1; i++) branch(H / 2, H - 10, up + i * 0.42, H * 0.8, 6, 2); });
  // A tuft: twig ends, each a rosette, dark ones behind and light ones in front, with holes between them. The edge is uneven, since round lobes read as flowers from afar.
  for (const k of [0, 1, 2]) cell(clump(k), () => {
    const wave = [2, 3, 5, 7].map(n => [n, rand() * 6.28, 0.2 / Math.sqrt(n)]), N = 46;
    for (let i = 0; i < N; i++) {
      const a = rand() * 6.28, edge = 0.40 * (1 + wave.reduce((s, [n, p, w]) => s + w * Math.sin(n * a + p), 0)), r = H * edge * Math.sqrt(rand()), x = H / 2 + Math.cos(a) * r, y = H / 2 + Math.sin(a) * r;
      for (let q = 0, n = 7 + rand() * 5; q < n; q++) { const b = a + (rand() - 0.5) * 4.4, d = rand() * 14; leaf(k, x + d * Math.cos(b * 3), y + d * Math.sin(b * 3), b, [30, 20, 25][k] * (0.7 + 0.6 * rand()), i / N * 0.8 + 0.25 * rand()); }
    }
  });
  const px = new Uint8Array(g.getImageData(0, 0, W, H * 2).data.buffer);
  BOX = Array.from({ length: 8 }, (_, i) => { const [l, r, t, b] = leafBox(px, W, i % 4 * H, (i >> 2) * H, H); return [l, r, -b, -t]; });
  const t = leafMips(THREE, px, W, H * 2, 4, 2);
  t.anisotropy = 2;
  return t;
}

// --- Geometry
const V = (x, y, z) => new THREE.Vector3(x, y, z), WIDE = 1024, ROOMS = 512; // trees in a row of uTrees, rows
class Builder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.leaf = []; this.c = []; this.b = []; this.i = []; this.leaves = []; this.limb = [0, 0]; } // limb: phase, looseness of what is being added
  vert(p, n, u, v, kind, hash, ao, flex, c, bend = 1) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v); this.leaf.push(kind, hash, ao, flex); this.c.push(c.x, c.y, c.z); this.b.push(this.limb[0], this.limb[1] * bend);
    return this.p.length / 3 - 1;
  }
  tube(points, r0, r1, sides, b0 = 1) { // b0: looseness at the root end, as a share of the tip's
    const up = V(0.31, 0.1, 0.94), rows = points.map((p, k) => {
      const t = points[Math.min(k + 1, points.length - 1)].clone().sub(points[Math.max(k - 1, 0)]).normalize();
      const a = V().crossVectors(t, up).normalize(), b = V().crossVectors(t, a), f = k / (points.length - 1), r = Array.isArray(r0) ? r0[k] : r0 + (r1 - r0) * f;
      return Array.from({ length: sides }, (_, s) => {
        const q = s / sides * Math.PI * 2, n = a.clone().multiplyScalar(Math.cos(q)).addScaledVector(b, Math.sin(q));
        return this.vert(p.clone().addScaledVector(n, r), n, s / sides, p.y, BARK, 0, 1, 0, p, b0 + (1 - b0) * f);
      });
    });
    for (let k = 0; k + 1 < rows.length; k++) for (let s = 0; s < sides; s++) {
      const q = (s + 1) % sides, [a, b, c, d] = [rows[k][s], rows[k][q], rows[k + 1][s], rows[k + 1][q]];
      this.i.push(a, b, c, b, d, c);
    }
  }
  // x, y: half-size axes. centre: the point the card shrinks towards. n, ao: values or functions of the corner. Cards are trimmed to what is drawn on them.
  card(mid, x, y, n, cell, kind, hash, ao, flex, centre = mid) {
    const [l, r, b, t] = kind === PIT ? [-1, 1, -1, 1] : BOX[cell];
    const v = [[l, b], [r, b], [r, t], [l, t]].map(([i, j]) => {
      const p = mid.clone().addScaledVector(x, i).addScaledVector(y, j);
      return this.vert(p, n.isVector3 ? n : n(p), (cell % 4 + 0.5 + i / 2) / 4, ((cell >> 2) + 0.5 - j / 2) / 2, kind, hash, ao.call ? ao(p) : ao, flex, centre); // atlas rows run downwards
    });
    const quad = [v[0], v[1], v[2], v[0], v[2], v[3]];
    if (kind === LEAF) this.leaves.push([hash, quad]); else this.i.push(...quad);
  }
  build() {
    const g = new THREE.BufferGeometry(), put = (k, a, s) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
    put('position', this.p, 3); put('normal', this.n, 3); put('uv', this.uv, 2); put('aLeaf', this.leaf, 4); put('aCenter', this.c, 3); put('aBranch', this.b, 2);
    // Leaves come last, longest-lasting first, so shadows can stop early and draw about half of them (a little larger).
    const cards = this.leaves.sort((a, b) => a[0] - b[0]).flatMap(l => l[1]);
    g.setIndex([...this.i, ...cards]);
    g.userData.woodEnd = this.i.length;
    g.userData.shadowEnd = this.i.length + Math.ceil(cards.length / 6 * 0.42) * 6;
    return g;
  }
}

// The first three line the streets (about 9 m); the big ones are for the park. fork: height of the first limb, rise: how steeply limbs climb,
// reach: crown radius, sec: length of side branches, arch: limbs climb first and then lean out, weep: hanging strands.
const SHAPES = [
  { fork: 3.3, limbs: 7, rise: 0.75, reach: 3.1, top: 8.2, cards: 6, size: 0.95, leaf: 0 },  // open and spreading (locust)
  { fork: 2.7, limbs: 9, rise: 1.6, reach: 2.1, top: 8.8, cards: 5, size: 0.85, round: 1.05, leaf: 1 },   // upright oval, blossoms (pear, cherry)
  { fork: 3.1, limbs: 8, rise: 1.0, reach: 3.3, top: 9.0, cards: 6, size: 1.1, leaf: 2 },    // broad and heavy (young oak)
  { fork: 3.8, limbs: 11, rise: 0.8, reach: 6.0, top: 15, cards: 6, size: 1.45, sec: 1.9, girth: 2, leaf: 2 },              // old oak
  { fork: 5.2, limbs: 10, rise: 1.5, reach: 6.8, top: 17, cards: 5, size: 1.5, sec: 1.9, girth: 1.9, arch: 1, leaf: 1 },    // elm, a high arching vase
  { fork: 2.8, limbs: 10, rise: 1.0, reach: 5.2, top: 10.5, cards: 2, size: 1.2, sec: 1.5, girth: 1.9, arch: 1, weep: 1, leaf: 3 }, // willow
];
function tree(s, rand) {
  const { sec = 1, girth = 1 } = s, spread = s.size > 1.2 ? 1.7 : 1;
  const b = new Builder(), j = k => (rand() - 0.5) * k, mid = V(0, (s.fork + s.top) / 2 + 0.3, 0), high = (s.top - s.fork) / 2 + 0.8;
  const trunk = [V(0, -0.2, 0), V(j(0.1), 0.35, j(0.1)), V(j(0.2), s.fork * 0.6, j(0.2)), V(j(0.3), s.fork + 0.9, j(0.3)), V(j(0.8), s.fork + (s.top - s.fork) * 0.55, j(0.8)), V(j(1.2), s.top - 0.6, j(1.2))];
  b.tube([trunk[0], V(0, 0.12, 0), ...trunk.slice(1)], [0.29, 0.235, 0.18, 0.15, 0.12, 0.07, 0.03].map(r => r * girth), 0, 7);
  const spine = new THREE.CatmullRomCurve3(trunk);
  const outward = p => V((p.x) / s.reach, (p.y - mid.y) / high, p.z / s.reach);
  const leaves = (at, dir) => {
    for (let k = 0; k < s.cards; k++) {
      const p = at.clone().add(V(j(1.5), j(1.1), j(1.5)).multiplyScalar(spread)).addScaledVector(dir, j(0.8)), o = outward(p), far = o.length() / (s.round ?? 1e9), size = s.size * (0.75 + 0.5 * rand());
      const x = V(j(2), j(1.2), j(2)).normalize(), y = V().crossVectors(x, V(j(2), j(2), j(2)).normalize()).normalize();
      if (far > 1) { p.sub(mid).divideScalar(far).add(mid); o.divideScalar(far); } // an egg, not a box
      const tilt = V(j(0.9), 0.3 + j(0.7), j(0.9)); // every tuft is a small dome on the big one, so no card shades as one flat piece
      const n = q => outward(q).multiplyScalar(1.1).add(tilt).addScaledVector(q.clone().sub(p), 0.55 / size).normalize();
      b.card(p, x.multiplyScalar(size), y.multiplyScalar(size), n, (rand() < 0.6 && s.leaf < 3 ? clump : sprig)(s.leaf), LEAF, rand(), q => THREE.MathUtils.clamp(outward(q).length(), 0.25, 1), 1);
    }
    if (s.weep) for (let k = 0; k < 7; k++) {
      const a = rand() * 6.28, l = Math.min(1.3 + 1.1 * rand(), (at.y - 0.9) / 2), p = at.clone().add(V(j(2.4), 0.2, j(2.4)));
      const n = outward(p).setY(0.25).normalize();
      b.card(p.clone().add(V(0, -l, 0)), V(Math.cos(a) * 0.75, 0, Math.sin(a) * 0.75), V(0, -l, 0), n, sprig(3), LEAF, rand(), 0.85, 1.6, p);
    }
    const y = dir.clone().add(V(j(0.8), 0.3, j(0.8))).normalize(), x = V().crossVectors(y, V(j(2), j(2), j(2)).normalize()).normalize(), l = 0.95 * Math.sqrt(sec);
    b.card(at.clone().addScaledVector(y, l * 0.8), x.multiplyScalar(l * 0.8), y.multiplyScalar(l), V(0, 1, 0), SPRAY, TWIG, 0, 1, 0.4, at);
  };
  for (let i = 0; i < s.limbs; i++) {
    const f = i / (s.limbs - 1), a = i * 2.4 + j(0.5), start = spine.getPointAt(0.42 + 0.45 * f);
    const R = s.reach * (0.95 - 0.5 * f * f) * (0.8 + 0.3 * rand()), out = V(Math.cos(a), 0, Math.sin(a));
    const end = start.clone().addScaledVector(out, R).add(V(0, Math.min(R * s.rise, s.top - start.y), 0));
    const bend = start.clone().lerp(end, 0.5).add(V(j(0.4), -0.25 * R / s.rise * 0.6 + j(0.2), j(0.4)));
    if (s.arch) bend.copy(start).addScaledVector(out, R * 0.22).setY(Math.min(s.top, end.y + 0.4)); // up first, then out and over
    if (s.arch) end.y -= R * (s.weep ? 0.22 : 0.08);
    b.limb = [rand(), 1];
    const limb = new THREE.QuadraticBezierCurve3(start, bend, end);
    b.tube(limb.getPoints(s.arch ? 5 : 3), (0.085 - 0.035 * f) * girth, 0.02 * girth, 4, 0);
    leaves(end, out);
    for (const t of s.girth ? [0.4, 0.62, 0.82] : [0.5, 0.75]) for (const side of [-1, 1]) {
      if (rand() < 0.22) continue;
      const p = limb.getPointAt(t), dir = out.clone().applyAxisAngle(V(0, 1, 0), side * (0.7 + rand() * 0.5)).add(V(0, 0.35 + j(0.6), 0)).normalize();
      const tip = p.clone().addScaledVector(dir, (0.9 + rand() * 0.7) * sec);
      b.tube([p, p.clone().lerp(tip, 0.5).add(V(0, -0.08, 0)), tip], 0.032 * girth, 0.012 * girth, 3, t);
      leaves(tip, dir);
    }
  }
  b.limb = [0.5, 0.6];
  leaves(trunk.at(-1), V(0, 1, 0));
  b.limb = [0, 0];
  b.card(V(0, 0.02, 0), V(0.75, 0, 0), V(0, 0, -0.75), V(0, 1, 0), 0, PIT, 0, 1, 0); // the shader hides it in the park
  return b.build();
}
// --- Impostors. SIDES x SIDES pictures of every variety from the upper half of a sphere, unfolded as an octahedron.
// leafTex: normal (octahedral), light and shade, coverage. restTex: leaf colour id, hash (when it falls), depth, wood coverage. barkTex: normal of the wood in the picture's own axes.
const SIDES = 6, ROWS = 6; // pictures per tree: SIDES², heights at which its card is cut to the outline
const IMP_GLSL = `
const float SIDES = ${SIDES}.0; const int SIDES2 = ${SIDES * SIDES};
vec3 sideDir(vec2 g) { vec2 e = g / (SIDES - 1.0) * 2.0 - 1.0, t = vec2(e.x + e.y, e.x - e.y) * 0.5; return normalize(vec3(t.x, 1.0 - abs(t.x) - abs(t.y), t.y)); }
vec2 dirSide(vec3 d) { vec2 t = d.xz / (abs(d.x) + abs(d.y) + abs(d.z)); return (vec2(t.x + t.y, t.x - t.y) * 0.5 + 0.5) * (SIDES - 1.0); }
// Axes of the picture seen from d, and its half height for a tree of size (radius, half height).
mat3 sideAxes(vec3 d) { vec3 r = normalize(vec3(d.z + 1e-5, 0.0, -d.x)); return mat3(r, cross(d, r), d); }
float sideTall(vec3 d, vec4 size) { return size.y * length(d.xz) + size.x * abs(d.y); }
`;
function bake(renderer, geos, tex, big) {
  const cell = big ? 192 : 96, S = cell * SIDES, sizes = [];
  const target = (w, h, o) => new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...o });
  const leafT = target(S * 2, S * 2, { count: 2, depthBuffer: true }), woodT = target(S * 2, S * 2, { depthBuffer: true });
  const out = target(S * 3, S * 2, { count: 3, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  out.textures[2].format = THREE.RGFormat;
  const U = { uLeafTex: { value: tex }, uSide: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector4() }, uWood: { value: 0 } };
  const shot = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: U,
    vertexShader: `in vec4 aLeaf; in vec3 aCenter; uniform vec2 uSide; uniform vec4 uSize; out vec2 vUv, vRound; out vec3 vN, vP; out float vAo, vHash; flat out float vKind;
      ${IMP_GLSL}
      void main() {
        vec3 d = sideDir(uSide), p = (aLeaf.x > 2.5 ? vec3(0.0) : aLeaf.x > 1.5 ? mix(position, aCenter, 0.25) : position) - vec3(0.0, uSize.z, 0.0), q = p * sideAxes(d);
        vUv = uv; vN = normal; vP = q;
        // How bark is turned, across and up the picture. A twig is a flat card: it stands for a bundle that faces us and holds a little snow.
        vRound = ((aLeaf.x > 1.5 ? normalize(vec3(d.x, 0.18 * length(d.xz) + 0.01, d.z)) : normal) * sideAxes(d)).xy; vAo = aLeaf.z; vHash = aLeaf.y; vKind = aLeaf.x;
        gl_Position = vec4(q.x / uSize.x, q.y / sideTall(d, uSize), -q.z / 40.0, 1.0);
      }`,
    fragmentShader: `${TILT_GLSL} uniform sampler2D uLeafTex; uniform float uWood; in vec2 vUv, vRound; in vec3 vN, vP; in float vAo, vHash; flat in float vKind;
      layout(location = 0) out vec4 a; layout(location = 1) out vec4 b;
      void main() {
        vec4 t = texture(uLeafTex, vUv);
        vec3 face = cross(dFdx(vP), dFdy(vP)), n = normalize(vN);
        if (vKind > 0.5) { if (t.a < 0.4 || vKind < 1.5 && abs(face.z) < 0.34 * length(face)) discard; }
        if (uWood > 0.5) { a = vec4(0.5 + vP.z / 20.0, vRound * 0.5 + 0.5, 1.0); return; }
        n = normalize(n + leafTilt(t.r) * (1.0 - t.b)); n /= abs(n.x) + abs(n.y) + abs(n.z);
        vec2 e = n.y >= 0.0 ? n.xz : (1.0 - abs(n.zx)) * vec2(n.x < 0.0 ? -1.0 : 1.0, n.z < 0.0 ? -1.0 : 1.0);
        float ao = mix(0.30, 1.0, smoothstep(0.25, 0.95, vAo));
        a = vec4(e * 0.5 + 0.5, (0.62 + 0.68 * t.g) * ao / 1.3 * mix(1.0, 0.5, smoothstep(0.4, 0.7, t.b)), 1.0);
        b = vec4(t.r, vHash, 0.5 + vP.z / 20.0, 1.0);
      }` });
  // Half size with clean coverage; colour spreads a little past the edge so small mips do not pick up the empty background.
  const pack = new FullScreenQuad(new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { tA: { value: leafT.textures[0] }, tB: { value: leafT.textures[1] }, tW: { value: woodT.texture }, uAt: { value: new THREE.Vector2() } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tA, tB, tW; uniform vec2 uAt; layout(location = 0) out vec4 a; layout(location = 1) out vec4 b; layout(location = 2) out vec4 c;
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy - uAt) * 2, hi = textureSize(tA, 0) - 1;
        vec4 A = vec4(0.0), W = vec4(0.0), B = vec4(0.5); float best = 0.0, ca = 0.0, cw = 0.0;
        for (int y = -5; y < 7; y++) for (int x = -5; x < 7; x++) {
          ivec2 q = clamp(p + ivec2(x, y), ivec2(0), hi); vec4 s = texelFetch(tA, q, 0), w = texelFetch(tW, q, 0);
          bool own = x >= 0 && x < 2 && y >= 0 && y < 2; float k = own ? 1.0 : 1e-3 / float(x * x + y * y + 1);
          A += vec4(s.rgb, 1.0) * s.a * k; W += vec4(w.rgb, 1.0) * w.a * k;
          if (own) { ca += s.a * 0.25; cw += w.a * 0.25; }
          if (s.a * k > best) { best = s.a * k; B = texelFetch(tB, q, 0); } // ids cannot be averaged
        }
        a = vec4(A.a > 0.0 ? A.rgb / A.a : vec3(0.5, 0.5, 0.5), ca); b = vec4(B.rg, best > 0.0 ? B.b : W.a > 0.0 ? W.r / W.a : 0.5, cw);
        c = vec4(W.a > 0.0 ? (W.gb / W.a - 0.5) * cw + 0.5 : vec2(0.5), 0.0, 1.0); // times coverage, so it survives filtering
      }` }));
  const cam = new THREE.Camera(), scene = new THREE.Scene(), old = renderer.getRenderTarget(), color = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
  const { autoUpdate, needsUpdate } = renderer.shadowMap;
  renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
  renderer.setClearColor(0, 0); renderer.autoClear = false;
  geos.forEach((g, k) => {
    const p = g.attributes.position.array, kind = g.attributes.aLeaf.array;
    let w = 0, top = 0;
    for (let i = 0; i < p.length / 3; i++) if (kind[i * 4] < 2.5) { w = Math.max(w, Math.hypot(p[i * 3], p[i * 3 + 2])); top = Math.max(top, p[i * 3 + 1]); }
    U.uSize.value.set(w * 1.04, (top + 0.2) * 0.52, (top - 0.2) / 2, 0);
    sizes.push(U.uSize.value.clone());
    const mesh = new THREE.Mesh(g, shot);
    mesh.frustumCulled = false;
    scene.clear(); scene.add(mesh);
    for (const t of [woodT, leafT]) {
      const wood = t === woodT;
      U.uWood.value = +wood;
      g.setDrawRange(wood ? 0 : g.userData.woodEnd, wood ? g.userData.woodEnd : Infinity);
      renderer.setRenderTarget(t);
      renderer.clear();
      for (let i = 0; i < SIDES * SIDES; i++) {
        U.uSide.value.set(i % SIDES, i / SIDES | 0); shot.uniformsNeedUpdate = true;
        t.viewport.set((i % SIDES) * cell * 2, (i / SIDES | 0) * cell * 2, cell * 2, cell * 2);
        t.scissor.copy(t.viewport); t.scissorTest = true;
        renderer.setRenderTarget(t);
        renderer.render(scene, cam);
      }
      t.viewport.set(0, 0, S * 2, S * 2); t.scissorTest = false;
    }
    g.setDrawRange(0, Infinity);
    pack.material.uniforms.uAt.value.set((k % 3) * S, (k / 3 | 0) * S); pack.material.uniformsNeedUpdate = true;
    out.viewport.set((k % 3) * S, (k / 3 | 0) * S, S, S);
    renderer.setRenderTarget(out);
    pack.render(renderer);
  });
  renderer.setRenderTarget(old); renderer.setClearColor(color, alpha); renderer.autoClear = auto;
  Object.assign(renderer.shadowMap, { autoUpdate, needsUpdate });
  for (const t of [leafT, woodT, shot, pack.material, pack]) t.dispose();
  // Outline of every picture: half width at each height, never less than what the picture shows in the bands above and below.
  const W = S * 3, hull = new Float32Array(geos.length * SIDES * SIDES * (ROWS + 1)), read = [0, 1].map(i => { const a = new Uint8Array(W * S * 2 * 4); renderer.readRenderTargetPixels(out, 0, 0, W, S * 2, a, undefined, i); return a; });
  for (let y = 0; y < S * 2; y++) for (let x = 0; x < W; x++) {
    const at = (y * W + x) * 4 + 3;
    if (read[0][at] < 20 && read[1][at] < 20) continue;
    const k = (y / S | 0) * 3 + (x / S | 0), cx = x % S / cell | 0, cy = y % S / cell | 0, half = Math.min(1, Math.abs((x % cell + 0.5) / cell * 2 - 1) + 0.09), band = (y % cell) / cell * ROWS;
    for (const r of new Set([Math.max(0, Math.floor(band - 0.25)), Math.floor(band), Math.ceil(band), Math.min(ROWS, Math.ceil(band + 0.25))])) { const i = (k * SIDES * SIDES + cy * SIDES + cx) * (ROWS + 1) + r; if (half > hull[i]) hull[i] = half; }
  }
  const outline = new THREE.DataTexture(hull, ROWS + 1, geos.length * SIDES * SIDES, THREE.RedFormat, THREE.FloatType); outline.needsUpdate = true;
  return { textures: out.textures, sizes, outline };
}


// --- Shaders
// Real city: a tree is one texel of uTrees (js/green.js), an instance only its address; + 2^31: always the far picture. Far off, fewer and wider crowns stand for all.
const PACKED = `
#ifdef PACKED
attribute uint aAt; uniform highp usampler2D uTrees; uniform highp sampler2D uTreeRow; uniform float uThin; vec3 aTree; mat4 treeM;
#define instanceMatrix treeM
void unpackTree(vec3 eye) {
  uint at = aAt & 0x7FFFFFFFu; ivec2 p = ivec2(at % ${WIDE}u, at / ${WIDE}u); uvec4 t = texelFetch(uTrees, p, 0); vec4 o = texelFetch(uTreeRow, ivec2(p.y, 0), 0);
  uint sb = t.w >> 8; float rank = float(sb) / 256.0, seed = rank + float((t.x * 7u + t.z * 13u) & 255u) / 65536.0, s = 0.25 + float(t.w & 255u) / 128.0, a = fract(seed * 37.0) * 6.283;
  vec3 at0 = vec3(o.x + float(t.x & 8191u) / 16.0, float(t.y) / 16.0 - 64.0, o.y + float(t.z & 8191u) / 16.0);
  float keep = min(1.0, uThin / max(distance(at0, eye), 1.0)), grow = max(clamp((keep * 1.1 - rank) * 12.0, 0.0, 1.0), 0.002) * o.z; vec2 size = s * grow * vec2(1.0 / sqrt(max(keep, 0.4)), (0.92 + 0.18 * float((sb * 7u) & 255u) / 255.0) * (1.0 + 0.3 * (1.0 - keep)));
  aTree = vec3(seed, float(t.x >> 13), float((t.z >> 13) & 1u) + (aAt > 0x7FFFFFFFu ? 2.0 : 0.0));
  treeM = mat4(cos(a) * size.x, 0.0, -sin(a) * size.x, 0.0, 0.0, size.y, 0.0, 0.0, sin(a) * size.x, 0.0, cos(a) * size.x, 0.0, at0, 1.0);
}
#else
attribute vec3 aTree;
#endif
`;
const START = 'void main() {\n#ifdef PACKED\n  unpackTree(uEye);\n#endif';
const VERT_PARS = `
attribute vec4 aLeaf; attribute vec3 aCenter; attribute vec2 aBranch;${PACKED}
uniform vec3 uEye; uniform vec4 uFade; uniform float uEnd, uTime, uSnow; uniform vec2 uWind; uniform vec4 uSeason, uHero, uWake, uShake;
varying vec2 vUvL; varying float vFade; flat varying float vKind, vCard; varying float vGust;
${GUST_GLSL}
// Wind on a trunk: lean with the gust, sway around it. Shared by near and far trees, so the swap does not twitch.
vec2 trunkSway(float tall, float gust, float gale, vec2 wdir, float ph) {
  float bend = tall * tall * (0.9 + gale);
  return wdir * bend * (0.036 * gust + 0.010 * (0.4 + gust) * sin(uTime * 0.9 + ph)) + vec2(-wdir.y, wdir.x) * bend * 0.007 * (0.4 + gust) * sin(uTime * 0.67 + ph * 1.7);
}
float leafShare() { return dot(uSeason, vec4(aTree.y > 0.5 && aTree.y < 1.5 ? 0.95 : 0.7, 1.0, 0.45 + 0.45 * fract(aTree.x * 7.3), 0.0)); }
`;
// aTree: seed, variety, 1 in the park (+2: always the far picture).
const VERT_BASE = `
  vec3 root = instanceMatrix[3].xyz;
  bool inPark = mod(aTree.z, 2.0) > 0.5;
  vec2 band = inPark ? uFade.zw : uFade.xy;
  float away = distance(root, uEye);
  vFade = aTree.z > 1.5 ? 1.0 : smoothstep(band.x, band.y, away);
  mat3 toWorld = mat3(instanceMatrix);
  vec3 size2 = vec3(dot(toWorld[0], toWorld[0]), dot(toWorld[1], toWorld[1]), dot(toWorld[2], toWorld[2])), push = vec3(0.0);
  float gale = min(length(uWind), 18.0), ph = aTree.x * 40.0, gust = gustWave(root.xz);
  vec2 wdir = uWind / max(gale, 0.01);
  vGust = gust;
`;
const VERT_NEAR = `
  vUvL = uv; vKind = aLeaf.x; vCard = aLeaf.y;
  ${VERT_BASE}
  // Every tree leans and bulges in its own way, so shared geometry does not show. That settles before the far picture takes over.
  vec3 hub = aCenter;
  if (aLeaf.x > 2.5) {
    #ifdef PACKED
      transformed = hub; // streets.js draws the pits
    #else
      if (inPark) transformed = hub;
    #endif
  }
  else {
    float turn = atan(hub.z, hub.x + 1e-4), rise = max(hub.y, 0.0) / 9.0, own = (inPark ? 1.0 : 0.6) * (1.0 - smoothstep(band.x * 0.35, band.x * 0.97, away));
    vec3 warp = vec3(hub.xz * (0.16 * sin(turn * 2.0 + aTree.x * 50.0) + 0.10 * sin(turn * 3.0 + aTree.x * 91.0)) * min(rise, 1.0), 0.0).xzy;
    warp.xz += vec2(sin(aTree.x * 70.0), cos(aTree.x * 113.0)) * 0.45 * rise * rise;
    warp.y = length(hub.xz) * 0.14 * sin(turn + aTree.x * 37.0);
    warp *= own;
    hub += warp; transformed += warp;
  }
  bool isLeaf = abs(aLeaf.x - 1.0) < 0.5;
  if (isLeaf) vKind += 0.2 * clamp(log2(12.0 / max(distance(root + toWorld * hub, uEye) - (aTree.y > 4.5 ? 0.0 : 0.6 * length(toWorld * (transformed - hub))), 0.1)) + 0.6 * (aLeaf.y - 0.5), 0.0, 1.7); // how small leafNear() draws the picture, card after card, as each comes near
  if (isLeaf) transformed = hub + (transformed - hub) * clamp((leafShare() * 1.15 - aLeaf.y) / 0.15, 0.0, 1.0) * LEAF_SIZE
    #ifndef SHADOW_PASS
      * (1.0 + 0.35 * (vKind - 1.0)) // smaller leaves close less well: the near card is larger
      * smoothstep(0.5, 2.0, aTree.y > 4.5 ? min(distance(root + toWorld * hub, uEye), distance(root + toWorld * transformed, uEye)) : distance(root + toWorld * hub, uEye)) // cards about to touch the lens shrink away, all corners alike, or they turn into spikes; a willow's strand hangs far below its hub
    #endif
    ;
  if (aLeaf.x > 1.5 && aLeaf.x < 2.5) transformed = mix(transformed, hub, 0.5 * (1.0 - uSeason.w)); // twigs hide inside a leafy crown
  // Trunks lean slowly, limbs swing in their own time, leaves flutter.
  push.xz += trunkSway(max(hub.y, 0.0) * sqrt(size2.y) / 11.0, gust, gale, wdir, ph);
  float loose = aBranch.y * (0.8 + gale) * (0.25 + gust), bp = aBranch.x * 6.283 + ph;
  push += vec3(wdir.x, 0.0, wdir.y) * loose * 0.017 * sin(uTime * (1.5 + 0.5 * aBranch.x) + bp);
  push.y += loose * 0.020 * sin(uTime * (1.9 + 0.6 * aBranch.x) + bp * 1.3);
  float fl = aLeaf.w * min(0.014 * (0.8 + gale) * (0.3 + gust), 0.16);
  vec3 beat = vec3(sin(uTime * 6.1 + aLeaf.y * 60.0 + ph), 0.7 * sin(uTime * 7.7 + aLeaf.y * 90.0), cos(uTime * 6.9 + aLeaf.y * 75.0 + ph));
  push += beat * fl;
  if (isLeaf) vGust *= 1.0 + 0.8 * beat.x; // turning leaves flash their pale side
  // Leaves and twigs part around the hero and close again behind.
  if (aBranch.y > 0.0 && uHero.w + uWake.w > 0.0) {
    vec3 at = root + toWorld * transformed;
    if (uShake.w > 0.01) { // someone has just come through: boughs swing, leaves rattle
      float s = uShake.w * smoothstep(5.0, 0.8, distance(at, uShake.xyz)) * aBranch.y;
      push += s * (0.16 * vec3(sin(uTime * 11.0 + bp), 0.8 * sin(uTime * 13.0 + bp * 1.3), cos(uTime * 12.0 + bp)) + (isLeaf ? 0.09 : 0.0) * beat * sin(uTime * 23.0 + aLeaf.y * 40.0));
    }
    for (int i = 0; i < 2; i++) {
      vec4 h = i == 0 ? uHero : uWake; vec3 off = at - h.xyz; float l = max(length(off), 0.05);
      push += off / l * h.w * aBranch.y * (aLeaf.x < 0.5 ? 0.25 : 1.0) * smoothstep(3.2, 0.6, l) * 1.7;
    }
  }
  transformed += (push * toWorld) / size2; // world push back into tree space
`;
const VERT_FAR = `
  vKind = 1.0;
  ${VERT_BASE}
  vec4 size = uSizes[int(aTree.y + 0.5)];
  #ifdef SHADOW_PASS
    vec3 look = uToLight;
  #else
    vec3 look = normalize(-(viewMatrix[3].xyz * mat3(viewMatrix)) - root - toWorld * vec3(0.0, size.z, 0.0));
  #endif
  vec3 v = (look * toWorld) / size2; // into tree space, where the pictures were taken
  v.y = max(v.y, 0.0); v = normalize(v);
  mat3 axes = sideAxes(v);
  vec2 g = dirSide(v), g0 = min(floor(g), SIDES - 2.0), k = g - g0;
  bool upper = k.x + k.y > 1.0;
  vec2 g1 = upper ? g0 + 1.0 : g0, g2 = g0 + vec2(1.0, 0.0), g3 = g0 + vec2(0.0, 1.0);
  vW = upper ? vec3(k.x + k.y - 1.0, 1.0 - k.y, 1.0 - k.x) : vec3(1.0 - k.x - k.y, k.x, k.y);
  vW = vW * vW * vW; vW /= vW.x + vW.y + vW.z; // mostly one picture: less ghosting
  vFull = leafShare() * 1.15;
  int row = int(position.y * ${ROWS / 2}.0 + ${ROWS / 2}.5); // the card hugs the outline: empty corners cost as much as leaves
  float wide = position.x * max(hullAt(g1, row), max(hullAt(g2, row), hullAt(g3, row)));
  vec3 flatP = axes[0] * wide * size.x + axes[1] * position.y * sideTall(v, size);
  transformed = flatP + vec3(0.0, size.z, 0.0);
  impBulge = 0.85 * size.x * sqrt(max(1.0 - wide * wide - position.y * position.y, 0.0)) * sqrt(size2.x);
  transformed *= 1.0 - smoothstep(uEnd * 0.85, uEnd, away); // sinks away before sort() drops it
  vec2 home = vec2(mod(aTree.y, 3.0), floor((aTree.y + 0.5) / 3.0)) * SIDES;
  vS1 = sideUv(flatP, v, g1, size); vS2 = sideUv(flatP, v, g2, size); vS3 = sideUv(flatP, v, g3, size);
  vH12 = vec4(home + g1, home + g2); vH3 = home + g3;
  vTurn = vec4(toWorld[0].x / sqrt(size2.x), toWorld[2].x / sqrt(size2.x), sqrt(size2.x), sqrt(size2.x / size2.y));
  push.xz += trunkSway(max(transformed.y, 0.0) * sqrt(size2.y) / 11.0, gust, gale, wdir, ph);
  transformed += (push * toWorld) / size2;
`;
const FAR_PARS = `
varying vec2 vS1, vS2, vS3; flat varying vec3 vW; flat varying vec4 vTurn; flat varying vec4 vH12; flat varying vec2 vH3; flat varying float vFull;
`, FAR_VERT_PARS = `${FAR_PARS}${IMP_GLSL}
uniform vec4 uSizes[6]; uniform vec3 uToLight; uniform sampler2D uImpHull;
float impBulge; // how far the crown stands out in front of its card here, metres
float hullAt(vec2 g, int row) { return texelFetch(uImpHull, ivec2(row, int(aTree.y + 0.5) * SIDES2 + int(g.y + 0.5) * int(SIDES) + int(g.x + 0.5)), 0).r; }
vec2 sideUv(vec3 p, vec3 v, vec2 g, vec4 size) { // where the sight line through p meets picture g
  vec3 d = sideDir(g); vec3 q = (p - v * dot(p, d) / max(dot(v, d), 0.2)) * sideAxes(d);
  return vec2(q.x / size.x, q.y / sideTall(d, size)) * 0.5 + 0.5;
}
`, FAR_FRAG_PARS = `${FAR_PARS}${IMP_GLSL}
uniform sampler2D uImpLeaf, uImpRest, uImpBark;
vec3 impN, impBark; vec2 impLeaf; float impDepth, impLeafA, impWoodA; // normal in tree space, (light and shade, colour id), metres in front of the card, coverages
const vec2 IMP_CELL = 1.0 / (${SIDES}.0 * vec2(3.0, 2.0));
float impLod;
void impAdd(vec2 q, vec2 home, float w) {
  if (w < (vFull < 0.05 ? 0.2 : 0.03)) return; // bare trees: one or two pictures, sharper and cheaper
  vec2 at = (home + clamp(q, 0.004, 0.996)) * IMP_CELL;
  bool bare = vFull < 0.05;
  vec4 a = bare ? vec4(0.0) : textureLod(uImpLeaf, at, impLod);
  #ifdef SHADOW_PASS // full leaf: the crown alone decides, mostly
    if (vFull > 1.1 && a.a > 0.45) { impLeafA = 1.0; return; }
  #endif
  vec4 b = textureLod(uImpRest, at, impLod);
  vec2 in01 = step(abs(q - 0.5), vec2(0.5));
  w *= in01.x * in01.y;
  float leaf = a.a * smoothstep(0.0, 0.05, vFull - b.g) * w;
  vec2 e = a.xy * 2.0 - 1.0; vec3 n = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (n.y < 0.0) n.xz = (1.0 - abs(n.zx)) * vec2(n.x < 0.0 ? -1.0 : 1.0, n.z < 0.0 ? -1.0 : 1.0);
  impN += normalize(n) * leaf; impLeaf += vec2(a.z * 1.3, b.r) * leaf; impLeafA += leaf; impDepth += (b.b - 0.5) * 20.0 * w; impWoodA += b.a * w;
  #ifndef SHADOW_PASS
    if (b.a > 0.02 && b.a * w > leaf) { // each picture has its own axes: a trunk stays upright from any height
      vec2 r = (textureLod(uImpBark, at, impLod).rg - 0.5) * 2.0 / b.a;
      impBark += sideAxes(sideDir(mod(home, SIDES))) * vec3(r, sqrt(max(1.0 - dot(r, r), 0.0))) * b.a * w;
    }
  #endif
}
float impostor() {
  impN = impBark = vec3(0.0); impLeaf = vec2(0.0); impDepth = impLeafA = impWoodA = 0.0;
  impLod = max(0.0, 0.6 + 0.5 * log2(max(dot(dFdx(vS1), dFdx(vS1)), dot(dFdy(vS1), dFdy(vS1))) * IMP_TEXELS));
  #ifdef ONE_SIDE // far off and in shadow maps: one picture, picked pixel by pixel
    float pick1 = fract(52.9829189 * fract(dot(gl_FragCoord.yx, vec2(0.06711056, 0.00583715))));
    if (pick1 < vW.x) impAdd(vS1, vH12.xy, 1.0); else if (pick1 < vW.x + vW.y) impAdd(vS2, vH12.zw, 1.0); else impAdd(vS3, vH3, 1.0);
  #else
    impAdd(vS1, vH12.xy, vW.x); impAdd(vS2, vH12.zw, vW.y); impAdd(vS3, vH3, vW.z);
  #endif
  impN = impLeafA > 0.0 ? normalize(impN + vec3(0.0, 1e-4, 0.0)) : vec3(0.0, 1.0, 0.0);
  impLeaf /= max(impLeafA, 1e-3); 
  float thin = 1.0 + 0.12 * impLod; // coverage shrinks in small mips
  impLeafA = min(impLeafA * thin, 1.0); impWoodA = min(impWoodA * thin, 1.0);
  return max(impLeafA, impWoodA);
}
`;
const FRAG_PARS = `
uniform sampler2D uLeafTex; varying vec2 vUvL; varying float vFade, vGust; flat varying float vKind, vCard;
${CUT_GLSL}${TILT_GLSL}
vec4 leafTexel() { return texture2D(uLeafTex, vUvL, 0.6); }
#ifndef SHADOW_PASS
// Closer than about 12 m a card is filled with its own picture at half, then at quarter size: leaves keep the size of leaves. Two sizes lie over each other; on the way in
// the leaves of a smaller one come one by one, then those of the largest go. The outline stays the one of the whole picture, frayed leaf by leaf and for every card in another way.
const vec2 CELLS = vec2(4.0, 2.0);
vec4 leafLayer(float n, float shift, vec2 dx, vec2 dy, bool all, out float id) { // all: none of its leaves is about to go
  vec2 c = vUvL * CELLS, cell = floor(c), u = (c - cell) * n, h = vec2(0.0);
  if (n > 1.5) { u += n * (0.37 + 3.5 * vCard) + shift; vec2 i = floor(u); h = hash22(i + 91.0 * vCard); u -= i; u = mix(u, 1.0 - u, step(0.5, h)); } // each piece turned its own way, and whole: a cut one shows a straight edge. 
  vec2 at = (cell + u) / CELLS; vec4 t = textureGrad(uLeafTex, at, dx * n, dy * n);
  id = 0.5; if (!all) { vec4 p = texelFetch(uLeafTex, ivec2(at * vec2(textureSize(uLeafTex, 0))), 0); id = p.a < 0.4 ? 1.0 : 0.99 * fract(p.r + h.x); } // the unblurred number; 1: the soft rim, or the outlines of the leaves stay
  if (n > 1.5) { t.r = fract(t.r + h.x); t.g = clamp(t.g * (0.86 + 0.28 * h.y), 0.0, 1.0); } return t;
}
vec4 leafNear(float lens, out float n) {
  float l = (vKind - 1.0) * 5.0, id; n = 1.0; if (vKind > 1.5 || l < 0.01 && lens > 3.5) return leafTexel();
  vec2 dx = dFdx(vUvL) * 1.5, dy = dFdy(vUvL) * 1.5, c = fract(vUvL * CELLS), r = min(c, 1.0 - c); float f = fract(l), melt = smoothstep(0.5, 3.5, lens), m = exp2(floor(l)); // melt: leaves in the lens go, one by one
  vec4 t = vec4(0.5, 0.5, 0.0, 0.0); float whole = textureLod(uLeafTex, vUvL, 5.0).a * smoothstep(0.0, 0.12, min(r.x, r.y)) + 0.5 * noise2(c * 5.0 + 90.0 * vCard) - 0.5 - 0.15 * min(l * 2.0, 1.0); if (whole < -0.5) return t;
  float come = min(min(4.0 * f, 1.0), melt); bool inner = whole > 0.0;
  // Half the size; the size; on near cards the size again, shifted, where gaps are left; and, until those have come, the size before.
  #define LAYER(s, shift, all, gone) { vec4 q = leafLayer(s, shift, dx, dy, inner && (all), id); if ((gone) || whole + 0.5 - 0.5 * id < 0.0) q.a = 0.0; if (q.a > t.a) { t = q; n = s; } }
  LAYER(2.0 * m, m > 1.0 ? 0.5 : 0.0, come == 1.0, come < 1.0 && id > come)
  if (t.a < 0.4) LAYER(m, 0.0, melt == 1.0, melt < 1.0 && id > melt)
  if (t.a < 0.4 && m > 1.0) { LAYER(m, 0.5, come == 1.0, come < 1.0 && id > come) if (t.a < 0.4 && f < 0.25) LAYER(0.5 * m, 0.0, false, id < 4.0 * f || id == 1.0 || id > melt) }
  return t;
}
#endif
bool isCard() { return vKind > 0.5 && vKind < 2.5; }
`;
// Runs inside lambert's per-light function, so building shadows already dim light.color.
const SHIFT = `
// From the flat card to the leaf cluster really seen here, in light space: a building's shadow then breaks up over the crown.
#if NUM_DIR_LIGHT_SHADOWS > 0
vec3 impShift() { vec3 o = normalize(vViewPosition) * mat3(viewMatrix) * impDepth * vTurn.z; return vec3(dot(o, uShR.xyz), dot(o, uShV.xyz), -dot(o, uShL.xyz)); }
#endif
`;
const PARK_LAMPS = `uniform sampler2D uParkB; uniform vec4 uParkBox;
  float lampsAt(vec2 p) { return textureLod(uParkB, (p - uParkBox.xy) * uParkBox.zw, 0.0).r; }`;
// Low sun through a crown: how many metres of its own leaves the light has crossed to get here. The shadow map then looks from where the ray enters
// the crown, so the crown dims itself softly (gPass: gold at the rim, dark in the core) and only other things cut the light. gLow: 0 when the sun is high or at night.
const PASS = `
uniform vec3 uToLight, uOrig; flat varying vec4 vCrown; flat varying float vCrownY; float gLow = 0.0, gPass = 1.0, gOwn = 0.0, gClump = 1.0;
void crownPass(vec3 p, float shade) {
  gLow = (1.0 - smoothstep(0.32, 0.60, uToLight.y)) * (1.0 - smoothstep(0.3, 0.7, uNight));
  vec3 k = vec3(vCrown.w, vCrownY, vCrown.w), q = (p - vCrown.xyz) * k, l = uToLight * k;
  float a = dot(l, l), b = dot(q, l), s = max((sqrt(max(b * b - a * (dot(q, q) - 1.0), 0.0)) - b) / a, 0.0);
  // Boughs: light and dark lumps about two metres wide, and a crown that darkens downwards, so neighbours part from each other when seen from above.
  vec3 o = p + uOrig - (vCrown.xyz + uOrig) * 0.37; // every crown has its own
  gClump = mix(0.65, 1.20, smoothstep(0.26, 0.70, noise2(vec2(o.x + 0.6 * o.y, o.z - 0.5 * o.y) * 0.42) + 0.06 * (shade - 0.5))) * mix(0.72 + 0.2 * gLow, 1.12, smoothstep(-0.55, 0.65, q.y));
  gOwn = gLow * s; gPass = mix(1.0, exp(-0.17 * max(s - 1.5, 0.0)), gLow);
}
`;
const LIGHT = `
float gLeaf = 0.0, gThin = 0.0; vec3 gThrough = vec3(0.0);
struct LambertMaterial { vec3 diffuseColor; float specularStrength; };
void RE_Direct_Lambert(const in IncidentLight light, const in vec3 pos, const in vec3 N, const in vec3 view, const in vec3 cc, const in LambertMaterial m, inout ReflectedLight r) {
  float nl = dot(N, light.direction), wrap = 0.5 * gLeaf;
  float lit = clamp((nl + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0, 1.0) * mix(1.0, gPass, gLeaf);
  r.directDiffuse += lit * light.color * BRDF_Lambert(m.diffuseColor);
  if (gLeaf > 0.5) {
    float facing = max(dot(view, -normalize(light.direction + N * 0.35)), 0.0); // 1 when looking into the light
    float glow = 0.22 * clamp(0.5 - 0.5 * nl, 0.0, 1.0) + 0.55 * facing * facing + 1.2 * pow(facing, 8.0) + gLow * (0.4 + 0.6 * uSeason.y) * (0.7 * facing + 1.7 * facing * facing);
    r.directDiffuse += glow * gPass * gThin * light.color * BRDF_Lambert(gThrough);
  }
}
void RE_IndirectDiffuse_Lambert(const in vec3 sky, const in vec3 pos, const in vec3 N, const in vec3 view, const in vec3 cc, const in LambertMaterial m, inout ReflectedLight r) {
  vec3 irradiance = sky * (1.25 + 1.0 * uGolden + 2.0 * gLow * gLeaf * (1.0 - gPass)) * (1.0 - 0.35 * uNight); // light bounced between crowns and, from a low sun, into the wood from the side
  r.indirectDiffuse += irradiance * BRDF_Lambert(m.diffuseColor + 0.4 * gThin * gThrough); // skylight comes through leaves too
}
#define RE_Direct RE_Direct_Lambert
#define RE_IndirectDiffuse RE_IndirectDiffuse_Lambert
`;
// Near and far tree show the same shape, so each pixel simply belongs to one or the other.
const DISSOLVE = `
  float dith = dither();
  #ifdef FAR_TREE
    if (dith >= vFade) discard;
  #else
    if (dith < vFade) discard;
  #endif
`;

// far: 0 geometry, 1 pictures, 2 pictures so far away that one sample each will do
function materials(ctx, tex, uniforms, far) {
  const real = { USE_INSTANCING: '', PACKED: 1 }, defines = !far ? { ...real, LEAF_TAPS: 2 } : { ...real,  FAR_TREE: 1, LEAF_TAPS: 2, IMP_TEXELS: ctx.quality ? '36864.0' : '9216.0', ...(far > 1 && { ONE_SIDE: 1, LEAF_TAPS: 1 }) }, all = { ...ctx.uniforms, ...uniforms, ...ctx.park.maps, uLeafTex: { value: tex } }, key = ['near', 'far', 'distant'][+far];
  const look = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: !!ctx.quality });
  look.onBeforeCompile = s => {
    const C = THREE.ShaderChunk, VERT = far ? VERT_FAR : VERT_NEAR, city = /(?:\( SH_FACES_LIGHT \? )?cityShadow\( directionalShadowMap\[ i \], (.*?), (.*?), shFace \)(?: : 0\.0 \))?/g; // leaves facing away from the sun still glow
    if (C.shadowmap_pars_fragment.includes('leafShadow') && C.lights_fragment_begin.search(city) > 0) s.fragmentShader = s.fragmentShader // else the stock lookup stays
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>' + (far ? SHIFT : ''))
      .replace('#include <lights_fragment_begin>', C.lights_fragment_begin.replace(city, `( isCard() ? leafShadow( $1, $2 ${far ? '+ impShift()' : ''} - vec3(0.0, 0.0, gOwn), ${far ? '0.55' : '0.17'} ) : $& )`));
    Object.assign(s.uniforms, all);
    s.vertexShader = s.vertexShader.replace('void main() {', START)
      .replace('#include <common>', `#include <common>${VERT_PARS}${far ? FAR_VERT_PARS : 'uniform vec3 uToLight;'}
        varying vec3 vA, vB, vWorldL; varying float vAo, vUpL, vLamp; flat varying float vBloom; uniform vec3 uCrown[6]; flat varying vec4 vCrown; flat varying float vCrownY; ${PARK_LAMPS}
        vec3 pick(float k, vec3 a, vec3 b, vec3 c) { return k < 0.5 ? a : k < 1.5 ? b : c; }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERT}
        float sd = aTree.x, kind = aTree.y < 2.5 ? aTree.y : aTree.y < 3.5 ? 2.0 : 0.0, s2 = fract(sd * 13.7), s3 = fract(sd * 31.1);
        vec3 summer = pick(kind, vec3(0.074, 0.132, 0.034), vec3(0.046, 0.104, 0.032), vec3(0.042, 0.088, 0.024)) * (0.80 + 0.45 * s2);
        vec3 fresh = pick(kind, vec3(0.22, 0.30, 0.05), vec3(0.16, 0.26, 0.05), vec3(0.17, 0.27, 0.045)) * (0.9 + 0.25 * s2);
        vec3 petal = mix(vec3(0.72, 0.69, 0.62), vec3(0.72, 0.36, 0.45), step(0.5, s3));
        vec3 yellow = vec3(0.62, 0.40, 0.045), orange = vec3(0.58, 0.20, 0.03), red = vec3(0.40, 0.055, 0.03), rust = vec3(0.27, 0.13, 0.04);
        float q = fract(sd * 5.9);
        vec3 fallA = pick(kind, yellow, mix(orange, red, step(0.45, q)), q < 0.4 ? rust : q < 0.75 ? orange : yellow);
        vec3 fallB = pick(kind, mix(yellow, summer, 0.55), mix(red, orange, s2), mix(orange, summer, 0.6 * s2));
        vBloom = kind > 0.5 && kind < 1.5 && s2 < 0.85 ? uSeason.x : 0.0;
        vA = summer * uSeason.y + fallA * uSeason.z + mix(fresh, petal, vBloom) * uSeason.x + rust * uSeason.w;
        vB = summer * vec3(1.25, 1.18, 0.92) * uSeason.y + fallB * uSeason.z + mix(fresh * vec3(0.7, 0.85, 0.8), petal * vec3(0.72, 0.70, 0.62), step(0.01, vBloom)) * uSeason.x + rust * uSeason.w;
        // No two trees quite alike: some bluer, some browner; and less candy green overall.
        vec3 cloak = mix(vec3(0.86, 1.0, 1.22), vec3(1.20, 0.98, 0.80), fract(sd * 71.3)) * (0.88 + 0.24 * fract(sd * 43.7));
        vA = mix(vec3(dot(vA, vec3(0.3, 0.6, 0.1))), vA, 0.80) * mix(vec3(1.0), cloak, 1.0 - 0.7 * vBloom); vB = mix(vec3(dot(vB, vec3(0.3, 0.6, 0.1))), vB, 0.80) * mix(vec3(1.0), cloak, 1.0 - 0.7 * vBloom);
        vAo = ${far ? '1.0' : 'aLeaf.z'}; vUpL = normalize(toWorld * (normal / size2)).y;
        vA *= 1.0 + 0.26 * (vGust - 0.4); vB *= 1.0 + 0.42 * (vGust - 0.4);
        ${far ? `{ // a small open crown shades itself when the sun is high; its picture does not
          int v = int(aTree.y + 0.5); float dim = mix(v == 0 ? 0.64 : v == 1 ? 0.70 : v == 2 ? 0.83 : v == 3 ? 0.94 : v == 4 ? 0.98 : 0.85, 1.0, 0.75 * (1.0 - smoothstep(0.32, 0.60, uToLight.y))); vA *= dim; vB *= dim;
        }` : ''}
        vWorldL = (instanceMatrix * vec4(transformed, 1.0)).xyz;
        vec3 crown = uCrown[int(aTree.y + 0.5)]; vCrown = vec4(root + toWorld * vec3(0.0, crown.x, 0.0), 1.0 / (crown.y * sqrt(size2.x))); vCrownY = 1.0 / (crown.z * sqrt(size2.y));
        // Lamp light: in the park from the map of its lamps, in the streets a lamp is never far. Height counts from the tree's own foot.
        vLamp = exp(-max(vWorldL.y - root.y - 3.5, 0.0) * 0.32) * (inPark ? 1.3 * lampsAt(vWorldL.xz) : 0.40);`)
      // Depth of a rounded crown, not of a flat card, so neighbours meet in curves. The place on screen stays the same.
      .replace('#include <project_vertex>', '#include <project_vertex>' + (far ? `
        vec4 domed = projectionMatrix * vec4(mvPosition.xyz * max(1.0 - impBulge / length(mvPosition.xyz), 0.1), 1.0);
        gl_Position.z = domed.z / domed.w * gl_Position.w;` : ''))
      // Look up leaf shadows a little nearer the sun: buildings still shade a tree, but its own sunlit side does not.
      .replace('#include <shadowmap_vertex>', `
        #if defined( USE_SHADOWMAP )
          if (vKind > 0.5 && vKind < 2.5) worldPosition.xyz += uToLight * (aTree.y > 2.5 ? 4.5 : 2.6);
        #endif
        #include <shadowmap_vertex>`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>${UNIFORMS_GLSL}${ctx.noiseGLSL}${FRAG_PARS}${far ? FAR_FRAG_PARS : ''}
        varying vec3 vA, vB, vWorldL; varying float vAo, vUpL, vLamp; flat varying float vBloom; varying vec3 vViewPosition;`)
      .replace('#include <lights_lambert_pars_fragment>', PASS + LIGHT)
      .replace('#include <map_fragment>', `${DISSOLVE}
        float white = 0.0, leafId = 0.5, still = 0.0; vec3 woodN = vec3(0.0, 1.0, 0.0);
        if (isCard()) {
          #ifdef FAR_TREE
            diffuseColor.a = edge(impostor());
            if (diffuseColor.a <= 0.0) discard; // skip the lighting
            float isWood = 1.0 - clamp(impLeafA / max(diffuseColor.a, 0.01), 0.0, 1.0), ao = 1.0, up = impN.y;
            woodN = normalize(impBark + vec3(0.0, 1e-4, 0.0));
            vec3 leafC = mix(vA, vB, smoothstep(0.3, 0.7, impLeaf.y)) * impLeaf.x, wood = vec3(0.110, 0.090, 0.072) * (0.75 + 0.5 * noise2((vWorldL.xz + uOrig.xz) * 2.0 + vWorldL.y * 2.0));
            vec4 t = vec4(0.0, (impLeaf.x - 0.62) / 0.68, 0.0, 1.0);
          #else
            float lens = length(vViewPosition), times; vec4 t = leafNear(lens, times); leafId = t.r; still = calm(vUvL * vec2(2048.0, 1024.0) * times); t.g = mix(t.g, 0.5, 0.75 * still);
            diffuseColor.a = edge(t.a); // cards seen edge-on would show as streaks
            if (diffuseColor.a <= 0.0) discard;
            vec3 flatN = cross(dFdx(vViewPosition), dFdy(vViewPosition));
            float melt = fract(dith + 0.5);
            #ifdef PACKED
              melt = mix(t.r, 0.46 + 0.08 * melt, still); // leaf by leaf: against the sky a dithered card looks like blue gauze
            #endif
            float slant = vUvL.y < 0.5 ? 0.30 * smoothstep(15.0, 6.0, lens) : 0.24 * smoothstep(11.0, 4.0, lens); // near the lens a card seen aslant shows as pulled-out leaves
            if (vKind < 1.5 && melt > smoothstep(0.26 + slant, 0.42 + slant, abs(dot(flatN, vViewPosition)) / max(length(flatN) * length(vViewPosition), 1e-9))) discard;
            vec3 wood = vec3(0.105, 0.085, 0.068) * (0.6 + 0.8 * t.g);
            float ao = mix(0.30, 1.0, smoothstep(0.25, 0.95, vAo)), up = vUpL;
            vec3 leafC = mix(vA, vB, smoothstep(0.3, 0.7, t.r)) * (0.62 + 0.68 * t.g);
            float isWood = vKind > 1.5 ? 1.0 : smoothstep(0.4, 0.7, t.b);
          #endif
          leafC *= mix(1.0, 0.30 + 0.75 * t.g * t.g + 0.25 * t.g, vBloom); // pale petals need deeper hollows to look round
          diffuseColor.rgb = mix(leafC, wood, isWood) * ao;
          white = uSnow * (vKind > 1.5 ? 0.55 * smoothstep(0.35, 0.65, noise2(vUvL * vec2(92.0, 46.0))) : 0.75 * smoothstep(0.1, 0.8, up) * (1.0 - 0.6 * isWood));
          #ifdef FAR_TREE // snow lies on limbs as on the near tree; where a limb is thinner than a pixel, a share of it
            float blurred = min(0.25 * impLod, 0.6);
            white = uSnow * mix(0.75 * smoothstep(0.1, 0.8, up), smoothstep(0.15 - blurred, 0.6 + blurred, woodN.y + 0.12) * mix(0.35, 1.0, smoothstep(0.35, 0.9, impWoodA)), isWood); // bark shows along the edges
          #endif
          gLeaf = 1.0 - isWood;
          crownPass(vWorldL${far ? ' + normalize(cameraPosition - vWorldL) * impDepth * vTurn.z' : ''}, clamp(t.g, 0.0, 1.0));
          leafC *= gClump; diffuseColor.rgb *= mix(1.0, gClump, gLeaf);
          // Light that has crossed a leaf comes out brighter and yellower than light bounced off it. Petals stay pale.
          gThrough = mix(leafC * vec3(2.0, 1.75, 1.05), leafC * 0.6, vBloom) * (1.0 - 0.45 * uSeason.y * (1.0 - uGolden)); // a full summer leaf is thick: little gets through until the sun is low
          gThin = ao * (0.55 + 0.45 * t.g) * (1.0 - 0.6 * uCloud) * (1.0 - white);
        } else if (vKind < 0.5) {
          #ifdef PACKED
            if (dith > smoothstep(1.6, 1.9, length(vViewPosition))) discard; // a trunk right in front of the lens would hide the hero
          #endif
          float ridge = noise2(vec2(abs(vUvL.x - 0.5) * 28.0, vWorldL.y * 2.2)), patchy = noise2((vWorldL.xy + uOrig.xy) * 3.0 + vWorldL.z + uOrig.z);
          diffuseColor.rgb = vec3(0.125, 0.102, 0.082) * (0.5 + 0.6 * ridge + 0.3 * patchy);
          white = uSnow * smoothstep(0.15, 0.6, vUpL + 0.25 * patchy);
        } else {
          vec2 e = abs(fract(vUvL * vec2(4.0, 2.0)) - 0.5);
          diffuseColor.rgb = max(e.x, e.y) > 0.44 ? vec3(0.17, 0.165, 0.155) : vec3(0.060, 0.043, 0.030) * (0.6 + 0.8 * noise2((vWorldL.xz + uOrig.xz) * 9.0));
          white = smoothstep(0.1, 0.55, uSnow);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * uWet), vec3(0.80, 0.83, 0.88), white);`)
      // Leaf normals follow the crown, so both faces of a card shade alike.
      .replace('#include <normal_fragment_begin>', far ? `vec3 wn = mix(woodN, impN, gLeaf);
        wn = vec3(vTurn.x * wn.x + vTurn.y * wn.z, wn.y * vTurn.w, -vTurn.y * wn.x + vTurn.x * wn.z);
        vec3 normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz), nonPerturbedNormal = normal;`
        : 'vec3 normal = normalize(normalize(vNormal) + leafTilt(leafId) * gLeaf * (1.0 - still)), nonPerturbedNormal = normal;')
      .replace('#include <alphatest_fragment>', CUT)
      .replace('#include <emissivemap_fragment>', `{ // street lamps from below, as on the facades
          totalEmissiveRadiance += (diffuseColor.rgb + 0.35 * gThrough * gLeaf) * (vec3(1.0, 0.62, 0.32) * uNight * vLamp + (uSkyColor * 0.25 + uHorizonColor * 0.55) * (0.1 * uBlue + 1.2 * uNight * (1.0 - uBlue) * (1.0 - uBlue)) + vec3(1.0, 0.62, 0.32) * 0.05 * uNight); // and, as in park.js, what bounces about between leaves and lawn after sunset
        }`);
  };
  look.customProgramCacheKey = () => 'tree-' + key;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  look.defines = { ...look.defines, ...defines, LEAF_SIZE: '1.0' }; depth.defines = { ...real, LEAF_TAPS: 2, IMP_TEXELS: ctx.quality ? '36864.0' : '9216.0', SHADOW_PASS: 1, ONE_SIDE: 1, LEAF_SIZE: '1.45' }; // the shadows of all trees share a program, uShape is `far`
  depth.onBeforeCompile = s => {
    Object.assign(s.uniforms, all, { uShape: { value: +far } });
    s.vertexShader = s.vertexShader.replace('void main() {', START).replace('#include <common>', '#include <common>\nuniform int uShape;' + VERT_PARS + FAR_VERT_PARS).replace('#include <begin_vertex>', `#include <begin_vertex>\nif (uShape > 0) {${VERT_FAR}} else {${VERT_NEAR}}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform int uShape;' + FRAG_PARS + FAR_FRAG_PARS)
      .replace('#include <map_fragment>', 'if (uShape == 0) { if (isCard() && leafTexel().a < 0.45) discard; } else if (impostor() < 0.45) discard;');
  };
  depth.customProgramCacheKey = () => 'tree-depth';
  return [look, depth];
}

// A hero in a crown shakes it (uShake: place, strength) and knocks loose a few leaves, petals in spring or snow in winter.
function shed(ctx, shake, find) { // find: the crown at a place, or null
  const N = 72, { scene, uniforms: U } = ctx, geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1.2, 0.2, 0, 0, 0, -0.55, 0, 0, 0.55, 1.2, 0.2, 0], 3)).setIndex([0, 2, 1, 1, 2, 3]); geo.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), N), all = Array.from({ length: N }, () => ({ t: 9, life: 0, s: 0, x: 0, y: 0, z: 0, u: 0, v: 0, w: 0 }));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = V(), size = V(), tint = new THREE.Color(), rand = ctx.rng('shed leaves');
  mesh.setColorAt(0, tint); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage); mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.name = 'shed leaves'; mesh.layers.set(1); mesh.count = 0; scene.add(mesh); // visible at first, so its shader is ready with the others
  let next = 0, due = 0, alive = 0;
  return (dt, me) => {
    const k = me ? find(me.pos) : null, v = me ? Math.hypot(me.vel.x, me.vel.y, me.vel.z) : 0, S = U.uSeason.value, snow = U.uSnow.value > 0.3, W = U.uWind.value;
    if (k && v > 1) { shake.x = me.pos.x; shake.y = me.pos.y + 1; shake.z = me.pos.z; shake.w = Math.max(shake.w, Math.min(1, v / 14)); due += dt * Math.min(v, 30) * (S.w > 0.5 ? (snow ? 4 : 0) : 3.5); } else due = 0;
    shake.w *= Math.exp(-dt * 1.7); if (shake.w < 0.01) shake.w = 0;
    for (; due >= 1; due--) {
      const n = next++ % N, o = all[n]; o.t = 0; o.life = snow ? 1.6 : 5 + 3 * rand(); o.s = rand(); o.snow = snow; o.x = me.pos.x + (rand() - 0.5) * 2.4; o.y = me.pos.y + 1 + (rand() - 0.5) * 2; o.z = me.pos.z + (rand() - 0.5) * 2.4;
      o.u = me.vel.x * 0.35 + (rand() - 0.5) * 3; o.v = me.vel.y * 0.2 + rand() * 2; o.w = me.vel.z * 0.35 + (rand() - 0.5) * 3;
      if (snow) tint.setRGB(0.85, 0.88, 0.92); else if (S.x > 0.5 && k.kind === 1) tint.setRGB(0.80, 0.52, 0.60); else if (S.z > 0.5) tint.setRGB(0.55 + 0.2 * o.s, 0.16 + 0.25 * rand(), 0.03); else tint.setRGB(0.07 + 0.05 * o.s, 0.17 + 0.06 * o.s, 0.04);
      mesh.setColorAt(n, tint); mesh.instanceColor.needsUpdate = true; alive = Math.max(alive, 1);
    }
    if (!alive) return;
    alive = 0;
    for (let i = 0; i < N; i++) {
      const o = all[i]; o.t += dt; if (o.t < o.life) alive++;
      const drag = Math.exp(-dt * 2.6), a = o.t * (3 + 4 * o.s) + o.s * 40; // tumbling: it slides from side to side as it sinks
      o.u = W.x * 0.35 + (o.u - W.x * 0.35) * drag; o.w = W.y * 0.35 + (o.w - W.y * 0.35) * drag; o.v = -1.3 + (o.v + 1.3) * drag;
      o.x += (o.u + (o.snow ? 0 : 0.9 * Math.sin(a))) * dt; o.y += o.v * dt; o.z += (o.w + (o.snow ? 0 : 0.9 * Math.cos(a * 0.8))) * dt;
      const g = ctx.groundY(o.x, o.z) + 0.03; if (o.y < g) { o.y = g; o.u = o.w = 0; o.life = Math.min(o.life, o.t + 0.6); }
      const s = (o.t < o.life ? Math.min(1, (o.life - o.t) * 2) : 0) * (o.snow ? 0.018 : 0.05 + 0.025 * o.s);
      mesh.setMatrixAt(i, m.compose(p.set(o.x, o.y, o.z), q.setFromEuler(e.set(Math.sin(a), a * 0.6, Math.cos(a * 1.3))), size.set(s, s, s)));
    }
    mesh.count = N; mesh.visible = alive > 0; mesh.instanceMatrix.needsUpdate = true;
  };
}

const BAND = 0.2;
function kit(ctx, NEAR, PARK, END) { // uniforms, shapes and pictures
  const tex = atlas(ctx.rng('leaf atlas'));
  const uniforms = { uEye: { value: V() }, uFade: { value: new THREE.Vector4(NEAR * (1 - BAND), NEAR, PARK * (1 - BAND), PARK) }, uEnd: { value: END }, uGust: { value: new THREE.Vector2() }, uToLight: { value: ctx.lightDir },
    uHero: ctx.park.live.uHero, uWake: ctx.park.live.uWake, uShake: { value: new THREE.Vector4() }, uDith: ctx.park.live.uDith, uOrig: { value: V(0, 0, 0) } };
  const shapes = SHAPES.map((s, k) => tree(s, ctx.rng('tree shape ' + k))), pictures = bake(ctx.renderer, shapes, tex, ctx.quality);
  Object.assign(uniforms, { uCrown: { value: SHAPES.map(s => V((s.fork + s.top) / 2 + 0.3, s.reach * 1.1, ((s.top - s.fork) / 2 + 0.8) * 1.1)) }, uImpLeaf: { value: pictures.textures[0] }, uImpRest: { value: pictures.textures[1] }, uImpBark: { value: pictures.textures[2] }, uSizes: { value: pictures.sizes }, uImpHull: { value: pictures.outline } });
  return { tex, uniforms, shapes };
}


// ---------------------------------------------------------------- the city
// Trees come with the tiles (ctx.green of park.js). All lie in one texture; a draw is a list of addresses. Close cells are sorted tree by tree, far ones go in whole, or the first part of them.
export function install(ctx) {
  const { camera, scene } = ctx, G = ctx.green, O = ctx.origin, NEAR = ctx.quality ? 105 : 55, PARK = ctx.quality ? 52 : 38, END = ctx.quality ? 2700 : 1500, { tex, uniforms, shapes } = kit(ctx, NEAR, PARK, END);
  const texels = new THREE.DataTexture(new Uint16Array(WIDE * ROOMS * 4), WIDE, ROOMS, THREE.RGBAIntegerFormat, THREE.UnsignedShortType), rows = new THREE.DataTexture(new Float32Array(ROOMS * 4), ROOMS, 1, THREE.RGBAFormat, THREE.FloatType), used = new Uint8Array(ROOMS), shake = new THREE.Vector4();
  texels.internalFormat = 'RGBA16UI'; texels.needsUpdate = rows.needsUpdate = true; Object.assign(uniforms, { uTrees: { value: texels }, uTreeRow: { value: rows }, uThin: { value: ctx.quality ? 520 : 260 } });
  const D = texels.image.data, near = [], all = new Set(), fading = new Set();
  const make = (geo, [look, depth], cap, name, order) => {
    const g = new THREE.InstancedBufferGeometry().copy(geo), at = new THREE.InstancedBufferAttribute(new Uint32Array(cap), 1).setUsage(THREE.DynamicDrawUsage); g.userData = geo.userData; g.setAttribute('aAt', at); g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, look), d = mesh.userData = { n: 0, main: 0, mirror: 0, near: 0, far: 0, at: at.array }; // as in install(). With n = 0 main.js draws it once, hidden, to have its shader
    mesh.customDepthMaterial = depth; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = name; mesh.renderOrder = order;
    g.boundingSphere = new THREE.Sphere(V(), Infinity); mesh.visible = false;
    mesh.onBeforeRender = (r, sc, cam) => { if (d.n) g.instanceCount = cam === camera ? d.main : d.mirror; };
    mesh.onBeforeShadow = () => { if (d.n) g.instanceCount = ctx.sun.shadow.tile ? d.far : d.near; g.setDrawRange(0, g.userData.shadowEnd ?? Infinity); };
    mesh.onAfterRender = mesh.onAfterShadow = () => { if (d.n) g.instanceCount = d.near; g.setDrawRange(0, Infinity); };
    scene.add(mesh); return mesh;
  };
  const nearMats = materials(ctx, tex, uniforms, 0), farMats = materials(ctx, tex, uniforms, 1), card = n => new THREE.PlaneGeometry(2, 2, n, ROWS), CAP = 4096, MOST = 1 << 16;
  shapes.forEach((g, k) => near.push(make(g, nearMats, 1024, 'trees near ' + k, 1)));
  const far = make(card(4), farMats, CAP, 'trees far', 2), distant = make(card(1), materials(ctx, tex, uniforms, 2), MOST, 'trees distant', 3), stand = make(card(1), farMats, CAP, 'trees stand-in', 1), meshes = [...near, far, distant, stand];
  const add = (mesh, at) => { const d = mesh.userData; if (d.n < d.at.length) d.at[d.n++] = at; };

  let fresh = true;
  const place = g => { for (let r = g.row; r < g.row + g.rows; r++) rows.image.data.set([g.x0 - O.x, g.z0 - O.z, g.grown], r * 4); rows.needsUpdate = true; };
  G.on('trees', g => {
    const need = Math.ceil(g.d.n / WIDE); let at = 0, run = 0; if (!need) return; while (at + run < ROOMS && run < need) if (used[at + run]) { at += run + 1; run = 0; } else run++;
    if (run < need) { console.warn('trees: no room for a tile'); return; } // ponytail: cannot happen while a tile needs two rows at most and 150 are held
    used.fill(1, at, at + need); g.row = at; g.rows = need; g.grown = 0; D.set(g.d.data, at * WIDE * 4); for (let r = 0; r < need; r++) texels.addUpdateRange((at + r) * WIDE * 4, WIDE * 4); texels.needsUpdate = true; all.add(g); fading.add(g); place(g); fresh = true;
  });
  G.on('gone', g => { if (all.delete(g)) { used.fill(0, g.row, g.row + g.rows); fading.delete(g); fresh = true; } });
  ctx.world.on('origin', () => { for (const m of meshes) m.position.set(O.x, 0, O.z); uniforms.uOrig.value.set(O.x, 0, O.z); all.forEach(place); fresh = true; });
  texels.onUpdate = () => texels.clearUpdateRanges();

  const frustum = new THREE.Frustum(), P = new THREE.Matrix4(), eye = V(), lastPos = V(1e9, 0, 0), lastRot = new THREE.Quaternion(), ball = new THREE.Sphere(), box = new THREE.Box3(), HIDDEN = 1e5, CLOSE = 28, CUT_AT = 900; // CUT_AT: beyond it no tree throws a shadow
  const addr = new Uint32Array(CAP), keyOf = new Float64Array(CAP), dist = new Float32Array(CAP), kindOf = new Uint8Array(CAP), parkOf = new Uint8Array(CAP), cells = new Float64Array(4096), cellOf = Array.from({ length: 4096 }, () => ({ g: null, c: 0, d: 0 }));
  let RELIEF = 75, lastAspect = 0, soft = false; for (const m of meshes) m.material.alphaToCoverage = false; // taa.js comes later, and nearly always
  const sort = () => {
    camera.updateMatrixWorld(); frustum.setFromProjectionMatrix(P.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)); // relative to the origin, as eye
    for (const m of meshes) { m.userData.n = 0; m.userData.mirror = 0; }
    let n = 0, m = 0; const single = Math.max(RELIEF, NEAR) + 12, thin = uniforms.uThin.value;
    for (const g of all) {
      const x0 = g.x0 - O.x, z0 = g.z0 - O.z, S = 128, d = Math.hypot(Math.max(x0 - eye.x, 0, eye.x - x0 - 512), Math.max(z0 - eye.z, 0, eye.z - z0 - 512)); if (d > END) continue;
      box.min.set(x0 - 20 - d * 0.06, g.d.low - 5, z0 - 20 - d * 0.06); box.max.set(x0 + 532 + d * 0.06, g.d.high + 32, z0 + 532 + d * 0.06); if (d > 330 && !frustum.intersectsBox(box)) continue;
      for (let c = 0; c < 16; c++) {
        const a = g.d.cell0[c], b = g.d.cell0[c + 1]; if (a === b) continue;
        const cx = x0 + (c & 3) * S, cz = z0 + (c >> 2) * S, away = Math.hypot(Math.max(cx - eye.x, 0, eye.x - cx - S), Math.max(g.d.low - eye.y, 0, eye.y - g.d.high - 25), Math.max(cz - eye.z, 0, eye.z - cz - S)); if (away > END) continue;
        const w = 12 + away * 0.06; box.min.set(cx - w, g.d.low - 5, cz - w); box.max.set(cx + S + w, g.d.high + 32, cz + S + w); const seen = frustum.intersectsBox(box); if (!seen && away > 300) continue;
        if (away > single) { if (m < 4096) { const q = cellOf[m]; q.g = g; q.c = c; q.d = away; cells[m] = Math.round((seen ? away : away + 1e4) * 8) * 4096 + m; m++; } continue; }
        const base = g.row * WIDE; for (let k = a; k < b && n < CAP; k++) {
          const o = (base + k) * 4, x = x0 + (D[o] & 8191) / 16, y = D[o + 1] / 16 - 64, z = z0 + (D[o + 2] & 8191) / 16; ball.center.set(x, y + 6, z); ball.radius = 45; if (!frustum.intersectsSphere(ball)) continue;
          const e = Math.hypot(x - eye.x, y - eye.y, z - eye.z); ball.radius = 16 + e * 0.06; addr[n] = base + k; dist[n] = frustum.intersectsSphere(ball) ? e : e + HIDDEN; kindOf[n] = D[o] >> 13; parkOf[n] = D[o + 2] >> 13 & 1; keyOf[n] = Math.round(dist[n] * 16) * CAP + n; n++;
        }
      }
    }
    let shown = true, s = 0, inTile = 0, lit = 0; const mark = () => { for (const q of meshes) q.userData.main = q.userData.n; shown = false; }, order = keyOf.subarray(0, n).sort(), NEAR_TILE = 220;
    for (let q = 0; q < n; q++) { // front to back, then the unseen
      const i = order[q] % CAP; if (shown && dist[i] >= HIDDEN) mark();
      const d = dist[i] % HIDDEN, edge = parkOf[i] ? PARK : NEAR, N = near[kindOf[i]];
      if (d < edge + 4) { add(N, addr[i]); if (dist[i] < CLOSE) N.userData.mirror++; stood[s++] = i; }
      if (d > edge * (1 - BAND) - 4) { add(d < RELIEF ? far : distant, addr[i]); if (shown && d < NEAR_TILE) inTile = distant.userData.n; }
    }
    if (shown) mark();
    const list = cells.subarray(0, m).sort(), dd = distant.userData; // the cells: those in view, near to far, then unseen ones for their shadows
    const whole = q => { const f = Math.min(1, thin / Math.max(q.d, 1)) * 1.1 * 256, base = q.g.row * WIDE; let a = q.g.d.cell0[q.c], b = q.g.d.cell0[q.c + 1]; const from = a; if (f < 256) while (a < b) { const h = a + b >> 1; if (D[(base + h) * 4 + 3] >> 8 < f) a = h + 1; else b = h; } for (let k = from; k < b && dd.n < MOST; k++) dd.at[dd.n++] = base + k; };
    if (m || n) { // unseen single trees were put behind the seen ones; the cells in view must be drawn too, so those come first
      const kept = dd.n - dd.main; for (let k = 0; k < kept; k++) spare[k] = dd.at[dd.main + k]; dd.n = dd.main; let k = 0;
      for (; k < m && list[k] < 1e4 * 8 * 4096; k++) { const q = cellOf[list[k] % 4096]; whole(q); if (q.d < CUT_AT) lit = dd.n; if (q.d < NEAR_TILE) inTile = dd.n; }
      dd.main = dd.n; for (let e = 0; e < kept; e++) if (dd.n < MOST) dd.at[dd.n++] = spare[e];
      for (; k < m; k++) whole(cellOf[list[k] % 4096]);
    }
    far.userData.mirror = far.userData.main; dd.mirror = dd.main;
    while (s--) { const i = stood[s]; add(stand, (addr[i] | 1 << 31) >>> 0); if (dist[i] >= CLOSE) stand.userData.mirror = stand.userData.n; } // far to near, so reflections can leave out the closest
    for (const mesh of meshes) { const d = mesh.userData, close = near.includes(mesh); d.near = close ? d.mirror : d.n; d.far = close ? 0 : d.n; mesh.visible = d.n > 0; }
    stand.userData.near = stand.userData.mirror; stand.userData.main = 0; dd.near = inTile; if (dd.n === dd.main) dd.far = Math.max(lit, inTile);
    for (const mesh of meshes) { const a = mesh.geometry.attributes.aAt; a.clearUpdateRanges(); a.addUpdateRange(0, mesh.userData.n); a.needsUpdate = true; }
  };
  const stood = new Uint32Array(CAP), spare = new Uint32Array(CAP);

  const crown = { x: 0, y: 0, z: 0, r: 0, kind: 0 }, find = at => { const g = G.at(at.x, at.z), C = g?.near?.crowns; if (!C) return null; const c = Math.floor((at.z - g.z0) / 128) * 4 + Math.floor((at.x - g.x0) / 128); // ponytail: not the crowns that reach over from the next 128 m cell
    for (let k = g.d.cell0[c] * 5; k < g.d.cell0[c + 1] * 5; k += 5) if (Math.hypot(at.x - C[k], at.y + 1 - C[k + 1], at.z - C[k + 2]) < C[k + 3] + 0.5) { crown.x = C[k]; crown.y = C[k + 1]; crown.z = C[k + 2]; crown.r = C[k + 3]; crown.kind = C[k + 4]; return crown; } return null; };
  const brush = shed(ctx, shake, find), hero = uniforms.uHero.value, wake = uniforms.uWake.value, gust = ctx.gust;
  let late = false; ctx.onUpdate(() => { if (!late) { late = true; ctx.onUpdate(update); } });
  const update = dt => {
    if (soft !== (!!ctx.quality && !ctx.taa?.enabled)) { soft = !soft; for (const m of meshes) { m.material.alphaToCoverage = soft; m.material.needsUpdate = true; } }
    uniforms.uGust.value.set(gust.x - O.x, gust.y - O.z); eye.set(camera.position.x - O.x, camera.position.y, camera.position.z - O.z); uniforms.uEye.value.copy(eye);
    for (const g of fading) { g.grown = Math.min(1, g.grown + dt * 2); place(g); if (g.grown === 1) fading.delete(g); }
    const me = ctx.player, on = me && me.state !== 'off', k = 1 - Math.exp(-dt * 3);
    if (on) { hero.set(me.pos.x - O.x, me.pos.y + 1, me.pos.z - O.z, 1); if (wake.w === 0) wake.copy(hero); wake.x += (hero.x - wake.x) * k; wake.y += (hero.y - wake.y) * k; wake.z += (hero.z - wake.z) * k; wake.w = 0.6; } else hero.w = wake.w = 0;
    brush(dt, on ? me : null); uniforms.uShake.value.set(shake.x - O.x, shake.y, shake.z - O.z, shake.w);
    const relief = ctx.uniforms.uSeason.value.w > 0.5 ? 150 : 75; if (relief !== RELIEF) { RELIEF = relief; fresh = true; }
    if (!fresh && eye.distanceToSquared(lastPos) < 9 && camera.quaternion.angleTo(lastRot) < 0.05 && camera.aspect === lastAspect) return;
    fresh = false; if (ctx.quality) uniforms.uThin.value = 520 * (ctx.knobs?.trees ?? 1); lastPos.copy(eye); lastRot.copy(camera.quaternion); lastAspect = camera.aspect; sort();
  };
  ctx.trees = { spots: [], meshes, fade: uniforms.uFade.value, get held() { let n = 0; for (const g of all) n += g.d.n; return n; }, rows: used };
}
