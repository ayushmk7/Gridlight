// Street furniture and trim that hangs on buildings: the shapes, their one material, and steam. things.js puts them in the streets.
// Local frame: origin at the foot, +z away from the wall (or towards the road for kerb things), metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { piece as painted, box, strut, dropFaces } from './watertowers.js';
import { things } from './things.js';

const REFILL = 20; // m of slack: steam is sorted out anew only after the camera has moved
// aPart: what the shader draws on a piece.
const PLAIN = 0, CLOTH = 1, NET = 2, GLASS = 4, LAMP = 5, WOOD = 6, BARS = 10, LEAF = 11, WASH = 12, HUNG = 15, BAG = 17, SIGN = 18, PARASOL = 19, STONE = 21, STEEL = 23, MENU = 24;

// ---------------------------------------------------------------- Shapes. show: things.js picks the pieces with this number, and those with 0
const piece = (g, color, part = PLAIN, show = 0) => {
  g = painted(g, color, part);
  g.setAttribute('aShow', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(show), 1));
  return g;
};
const quad = (a, b, c, d) => { // a b c d anticlockwise seen from the front
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3)); g.computeVertexNormals();
  return g;
};
const cyl = (r0, r1, h, n, x, y, z, open = false) => new THREE.CylinderGeometry(r0, r1, h, n, 1, open).translate(x, y, z);
const join = p => mergeGeometries(p);

function banner() { // 2 slanting pole on a wall with a long flag hung from it
  const g = new THREE.PlaneGeometry(1.5, 2.6, 7, 9).rotateY(Math.PI / 2); g.deleteAttribute('uv');
  const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const k = 0.75 - P.getZ(i); P.setXYZ(i, 0, P.getY(i) - 1.3 + 0.55 + k * 0.75, 0.65 + k * 0.95); }
  g.computeVertexNormals();
  return [piece(strut([0, 0, 0], [0, 1.9, 2.3], 0.035, 5), 0xc9c4b8, PLAIN, 2), piece(new THREE.SphereGeometry(0.07, 5, 4).translate(0, 1.92, 2.33), 0xb08d4a, PLAIN, 2), piece(g, 0xffffff, HUNG, 2)];
}
function tub(w, d, h, z, show) { // concrete trough with clipped green in it
  const p = [piece(box(w, h, d, 0, h / 2, z), 0x8f8c84, PLAIN, show), piece(box(w - 0.1, 0.02, d - 0.1, 0, h + 0.002, z), 0x2e251c, PLAIN, show)], n = Math.round(w / d);
  for (let i = 0; i < n; i++) p.push(piece(new THREE.IcosahedronGeometry(d * 0.44, 1).scale(1.12, 0.95, 0.9).translate(((i + 0.5) / n - 0.5) * (w - 0.1), h + d * 0.26, z), 0xffffff, LEAF, show));
  return p;
}
// One sheet of lettering for all street signs: 256 x 64 cells with the names of the plan, then the arrow, then four parking rules, 128 x 192. White ink; the shader gives the colours.
const ARROW = 112, SHEET = 1024, RULES = 1856, HIGH = RULES + 384; // room for 112 names; the sheet is SHEET wide and HIGH tall
function signSheet() {
  const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = SHEET; c.height = HIGH;
  g.fillStyle = '#000'; g.fillRect(0, 0, SHEET, HIGH); g.textAlign = 'center'; g.textBaseline = 'middle';
  const text = (t, x, y, size, room, ink = '#fff') => { g.fillStyle = ink; g.font = `700 ${size}px Helvetica, Arial, sans-serif`; g.fillText(t, x, y, room); };
  for (const s of [0, 1]) { const x = (ARROW % 4 + s) * 256 + 128, y = (ARROW >> 2) * 64, X = d => x + (s ? -d : d); g.fillStyle = '#fff'; g.beginPath(); for (const [a, b] of [[-112, 16], [62, 16], [62, 5], [114, 32], [62, 59], [62, 48], [-112, 48]]) g.lineTo(X(a), y + b); g.fill(); text('ONE WAY', X(-22), y + 33, 28, 150, '#000'); }
  [['NO', 'PARKING', '8AM-6PM', 'MON-FRI'], ['NO', 'STANDING', 'ANY', 'TIME'], ['2 HOUR', 'PARKING', '9AM-7PM', 'EXC SUNDAY'], ['NO', 'PARKING', '9:30-11AM', 'TUES & FRI']].forEach((rows, i) => {
    const x = i * 128 + 64; rows.forEach((t, k) => text(t, x, RULES + 28 + k * 36, k < 2 ? 30 : 21, 112)); g.fillRect(x - 40, RULES + 168, 80, 5);
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(x + s * 54, RULES + 170); g.lineTo(x + s * 36, RULES + 160); g.lineTo(x + s * 36, RULES + 181); g.fill(); }
  });
  [['HOT DOG', '4'], ['WITH ONIONS', '5'], ['BIG PRETZEL', '4'], ['COLD DRINKS', '2']].forEach(([t, p], i) => { g.textAlign = 'left'; text(t, 534, RULES + 28 + i * 46, 36, 300); g.textAlign = 'right'; text(p, 1002, RULES + 28 + i * 46, 38, 60); for (let x = 850; x < 960; x += 14) g.fillRect(x, RULES + 36 + i * 46, 4, 4); });
  const t = new THREE.CanvasTexture(c); t.format = THREE.RedFormat; t.anisotropy = 8; t.onUpdate = () => { c.width = c.height = 1; };
  return t;
}
const BIKE = 0.6; // rad, slant of the bicycles at a rack
const SHAPES = {
  shed() { // sidewalk shed, 3 m long, 1 m deep before scaling: posts, deck, painted hoarding, lamps under it
    const steel = 0x6f7377, p = [piece(box(3, 0.16, 1, 0, 3.05, 0.5), 0x8a6f4c, WOOD), piece(box(3, 1.0, 0.03, 0, 3.6, 0.985), 0xffffff, WOOD), piece(box(0.5, 0.06, 0.06, 0, 2.93, 0.5), 0xfff0d0, LAMP)];
    for (const z of [0.05, 0.96]) p.push(piece(box(0.09, 3, 0.09 / 3, -1.45, 1.5, z), steel), piece(box(0.3, 0.05, 0.1, -1.45, 0.025, z), 0x7d6a4a));
    for (const z of [0.05, 0.96]) p.push(piece(box(3, 0.12, 0.025, 0, 2.9, z), steel));
    p.push(piece(strut([-1.45, 0.3, 0.96], [1.5, 2.8, 0.96], 0.02, 3), steel));
    return join(p);
  },
  scaffold() { // pipe frame, 3 x 4 m, boards at two levels, netting outside
    const steel = 0x8b8f92, p = [];
    for (const z of [0.15, 1.05]) p.push(piece(box(0.05, 4, 0.05, -1.5, 2, z), steel), ...[0, 2].map(y => piece(box(3, 0.045, 0.045, 0, y + 1, z), steel)));
    for (const y of [0, 2]) p.push(piece(box(3, 0.05, 0.75, 0, y + 0.03, 0.6), 0x8f7a56, WOOD), piece(box(0.045, 0.045, 0.9, -1.5, y + 1, 0.6), steel));
    p.push(piece(strut([-1.5, 0, 1.05], [1.5, 4, 1.05], 0.02, 3), steel));
    const g = new THREE.PlaneGeometry(3, 4, 4, 5).translate(0, 2, 1.14); g.deleteAttribute('uv');
    p.push(piece(g, 0xffffff, NET));
    return join(p);
  },
  awning() { // 1 m wide before scaling
    const A = 3.24, B = 2.62, D = 1.3, p = [piece(quad([-0.5, B, D], [0.5, B, D], [0.5, A, 0.02], [-0.5, A, 0.02]), 0xffffff, CLOTH), piece(quad([-0.5, B - 0.26, D], [0.5, B - 0.26, D], [0.5, B, D], [-0.5, B, D]), 0xffffff, CLOTH)];
    for (const s of [-1, 1]) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([s / 2, A, 0.02, s / 2, B, D, s / 2, B - 0.1, 0.02], 3)); g.computeVertexNormals(); p.push(piece(g, 0xffffff, CLOTH)); }
    p.push(piece(box(1, 0.03, 0.03, 0, B, D - 0.02), 0x555555));
    return join(p);
  },
  shelter() { // 2 doorman's canopy, 1 m long before scaling: barrel roof, valance, two brass posts
    const p = [], N = 6, W = 1.15, at = i => { const a = Math.PI * i / N; return [-Math.cos(a) * W, 2.75 + Math.sin(a) * 0.55]; };
    for (let i = 0; i < N; i++) { const [x0, y0] = at(i), [x1, y1] = at(i + 1); p.push(piece(quad([x0, y0, 1], [x1, y1, 1], [x1, y1, 0], [x0, y0, 0]), 0xffffff, CLOTH, 2), piece(quad([x0, 2.55, 1], [x1, 2.55, 1], [x1, y1, 1], [x0, y0, 1]), 0xffffff, CLOTH, 2)); }
    for (const s of [-1, 1]) p.push(piece(quad([s * W, 2.5, 0], [s * W, 2.5, 1], [s * W, 2.76, 1], [s * W, 2.76, 0]), 0xffffff, CLOTH, 2), piece(new THREE.CylinderGeometry(0.03, 0.03, 2.7, 6).scale(1, 1, 0.2).translate(s * 1.08, 1.35, 0.99), 0xb08d4a, PLAIN, 2));
    p.push(piece(box(0.3, 0.05, 0.3 / 4, 0, 2.62, 0.5), 0xffe2b0, LAMP, 2));
    // 4 bus shelter, open towards the pavement, glass at the road side
    const m = 0x3b4043; p.push(piece(box(3.9, 0.1, 1.3, 0, 2.5, 0), 0x4a5054, PLAIN, 4), piece(quad([1.8, 0.35, 0.52], [-1.8, 0.35, 0.52], [-1.8, 2.3, 0.52], [1.8, 2.3, 0.52]), 0x9fb4b8, GLASS, 4), piece(box(2.2, 0.06, 0.38, -0.5, 0.5, 0.25), 0x8f7a56, WOOD, 4), piece(box(0.14, 1.9, 1.05, 1.86, 1.3, 0), 0xffffff, HUNG + 100, 4));
    for (const x of [-1.85, 1.85]) for (const z of [-0.5, 0.52]) p.push(piece(box(0.08, 2.5, 0.08, x, 1.25, z), m, PLAIN, 4));
    for (const x of [-1.3, 0.3]) p.push(piece(box(0.06, 0.5, 0.3, x, 0.25, 0.25), m, PLAIN, 4));
    p.push(piece(box(3.6, 0.05, 0.05, 0, 0.35, 0.52), m, PLAIN, 4), piece(box(0.05, 0.05, 1.0, 0, 2.43, 0), 0xfff2dc, LAMP, 4));
    return join(p);
  },
  flag: () => join(banner()), // 2
  bits() { // 1 news boxes, 2 cones, 4 rubbish bags
    const p = [];
    [[-0.52, 0x8f2f2a], [0, 0x2f5a6b], [0.52, 0xb08a2e]].forEach(([x, c]) => p.push(piece(box(0.44, 0.78, 0.4, x, 0.72, 0), c, PLAIN, 1), piece(box(0.34, 0.3, 0.02, x, 0.84, -0.205), 0x15191c, GLASS, 1), piece(box(0.08, 0.34, 0.08, x, 0.17, 0), 0x333333, PLAIN, 1), piece(box(0.4, 0.03, 0.36, x, 0.02, 0), 0x333333, PLAIN, 1)));
    for (const [x, z] of [[-0.9, 0.1], [0, -0.1], [0.95, 0.12]]) p.push(piece(box(0.36, 0.03, 0.36, x, 0.015, z), 0x1c1c1c, PLAIN, 2), piece(cyl(0.03, 0.135, 0.68, 8, x, 0.36, z, true), 0xe2561a, PLAIN, 2), piece(cyl(0.077, 0.1, 0.13, 8, x, 0.42, z, true), 0xe8e8e2, PLAIN, 2));
    p.push(...[[-0.55, 0.3, 0], [0.05, 0.36, 0.08], [0.6, 0.27, -0.08], [-0.2, 0.25, -0.24]].map(([x, r, z], i) => {
      const S = 16, g = new THREE.LatheGeometry([[0.02, 0], [0.8, 0.02], [1.06, 0.3], [1.04, 0.68], [0.84, 1.08], [0.45, 1.38], [0.12, 1.5], [0.24, 1.72], [0.1, 1.76]].map(([a, b]) => new THREE.Vector2(a * r, b * r)), S), P = g.attributes.position, m = P.count / (S + 1); g.deleteAttribute('uv');
      for (let k = 0; k < P.count; k++) { // pleats run up to the knot, the belly sags unevenly
        const a = (Math.floor(k / m) % S) / S * Math.PI * 2, t = P.getY(k) / (1.5 * r), f = 1 + 0.13 * t * Math.sin(a * 8 + i) + 0.07 * (1 - t) * Math.sin(a * 3 + i * 2);
        P.setXYZ(k, P.getX(k) * f, P.getY(k) * (1 + 0.05 * Math.sin(a * 2 + i)), P.getZ(k) * f);
      }
      g.computeVertexNormals();
      const N = g.attributes.normal; for (let y = 0; y < m; y++) { const b = S * m + y, n = [0, 1, 2].map(c => N.array[y * 3 + c] + N.array[b * 3 + c]), l = Math.hypot(...n) || 1; for (const v of [y, b]) N.setXYZ(v, ...n.map(c => c / l)); } // close the lathe's seam
      return piece(g.translate(x, 0, z), i === 3 ? 0x66727a : 0x34353a, BAG, 4);
    })); // tied rubbish bags: a slumped sack gathered into a knot
    return join(p);
  },
  rack() { // cycle rack with two bicycles
    const p = [];
    for (const x of [-0.8, 0, 0.8]) p.push(piece(new THREE.TorusGeometry(0.36, 0.028, 4, 8, Math.PI).rotateY(Math.PI / 2).translate(x, 0.5, 0), 0x4d5256), ...[-0.36, 0.36].map(z => piece(cyl(0.028, 0.028, 0.5, 4, x, 0.25, z, true), 0x4d5256)));
    for (const [at, c] of [[-0.42, 0x7a2f2a], [0.38, 0x2d4c5e]]) { // bicycles stand slantwise: straight across the kerb they would reach into the road
      const x = 0, from = p.length;
      const rod = (a, b) => piece(strut([x, ...a], [x, ...b], 0.017, 4), c);
      for (const z of [-0.5, 0.5]) p.push(piece(new THREE.TorusGeometry(0.32, 0.02, 3, 14).rotateY(Math.PI / 2).translate(x, 0.34, z), 0x17181a));
      p.push(rod([0.34, -0.5], [0.82, -0.15]), rod([0.34, -0.5], [0.3, -0.04]), rod([0.3, -0.04], [0.9, -0.2]), rod([0.82, -0.15], [0.84, 0.34]), rod([0.3, -0.04], [0.74, 0.38]), rod([0.34, 0.5], [1.0, 0.33]),
        piece(box(0.46, 0.025, 0.025, x, 1.0, 0.33), 0x222222), piece(box(0.12, 0.05, 0.24, x, 0.93, -0.21), 0x1a1a1a));
      for (const g of p.slice(from)) g.rotateY(BIKE).translate(at, 0, 0);
    }
    return join(p);
  },
  cart() { // food cart; customers stand on the pavement side (-z), the vendor at one end
    const p = [piece(box(2.1, 0.62, 0.95, 0, 0.93, 0), 0xb4b8ba, STEEL), piece(box(2.13, 0.2, 0.98, 0, 0.72, 0), 0xffffff, STEEL), piece(box(2.3, 0.05, 1.12, 0, 1.25, 0), 0xc4c8c8, STEEL),
      piece(box(0.95, 0.42, 0.7, -0.45, 1.48, 0.05), 0x9fb0b4, GLASS), piece(box(0.62, 0.2, 0.6, 0.6, 1.37, 0.05), 0x8c9092, STEEL), piece(box(0.56, 0.05, 0.54, 0.6, 1.49, 0.05), 0x54585a, STEEL),
      piece(box(0.16, 0.16, 0.16, 0.1, 1.95, 0), 0xffe0a8, LAMP), piece(cyl(0.025, 0.025, 1.7, 8, 0.1, 2.05, 0, true), 0xcfcfcf),
      piece(new THREE.ConeGeometry(1.3, 0.5, 16, 1, true).translate(0.1, 2.75, 0), 0xffffff, PARASOL), piece(cyl(1.3, 1.3, 0.2, 16, 0.1, 2.4, 0, true), 0xffffff, PARASOL), piece(new THREE.SphereGeometry(0.05, 6, 4).translate(0.1, 3.02, 0), 0xd8d2c0)];
    for (const z of [-0.5, 0.5]) p.push(piece(quad([0.48, 1.0, z], [-0.48, 1.0, z], [-0.48, 1.36, z], [0.48, 1.36, z]).translate(0.5, -0.13, z * 0.02), 0x101010, MENU)); // the price list, on both long sides
    p.push(piece(box(0.95, 0.025, 0.2, -0.5, 1.14, -0.62), 0xb4b8ba, STEEL), piece(box(0.17, 0.13, 0.12, -0.14, 1.215, -0.62), 0x8c9092, STEEL), piece(box(0.11, 0.05, 0.08, -0.14, 1.3, -0.62), 0xe6e2d6)); // shelf for the customers: napkins, ketchup, mustard, relish, onions
    for (let i = 0; i < 4; i++) p.push(piece(new THREE.CapsuleGeometry(0.035, 0.18, 1, 6).rotateX(Math.PI / 2).translate(-0.72 + i * 0.18, 1.33, 0), 0xa8512c), // sausages
      piece(cyl(0.03, 0.034, 0.15, 6, -0.88 + i * 0.12, 1.225, -0.62), [0xb03024, 0xd0a02c, 0x4c7a34, 0xe8e4da][i]), piece(new THREE.ConeGeometry(0.02, 0.07, 5, 1, true).translate(-0.88 + i * 0.12, 1.33, -0.62), [0xb03024, 0xd0a02c, 0x4c7a34, 0xe8e4da][i]),
      piece(box(0.11, 0.17, 0.08, 0.98 - i * 0.13, 1.36, 0.45), [0xc8a040, 0x8a3024, 0x3a6a8a, 0xc8a040][i], BAG)); // bags of crisps along the back
    for (const x of [-0.72, 0.72]) for (const z of [-0.42, 0.42]) p.push(piece(new THREE.TorusGeometry(0.25, 0.04, 5, 16).translate(x, 0.29, z), 0x1c1c1c), piece(new THREE.CylinderGeometry(0.2, 0.2, 0.025, 12).rotateX(Math.PI / 2).translate(x, 0.29, z), 0x9a9ea0, STEEL));
    p.push(piece(strut([1.05, 1.1, -0.35], [1.4, 1.15, -0.35], 0.02, 5), 0x8f9598), piece(strut([1.05, 1.1, 0.35], [1.4, 1.15, 0.35], 0.02, 5), 0x8f9598), piece(strut([1.4, 1.15, -0.38], [1.4, 1.15, 0.38], 0.025, 5), 0x2a2a2a));
    for (const x of [-0.12, 0, 0.12]) p.push(piece(new THREE.CapsuleGeometry(0.024, 0.16, 2, 7).rotateX(Math.PI / 2).translate(0.7 + x, 1.535, 0.05), 0x9a4426)); // on the griddle
    return join(p);
  },
  street() { // 1 street name and 2 one-way arrow, centred; 4 parking sign on its post; from here on z is out of the wall: 8 cellar hatch, 16 planter, 32 cafe table
    const steel = 0x7d8184, p = [piece(box(1.1, 0.27, 0.03, 0, 0, 0), 0xffffff, SIGN, 1), piece(box(0.9, 0.3, 0.03, 0, 0, 0), 0xffffff, SIGN, 2), piece(box(0.32, 0.48, 0.02, 0, 2.25, 0.035), 0xffffff, SIGN, 4), piece(cyl(0.028, 0.028, 2.55, 6, 0, 1.275, 0), steel, PLAIN, 4)];
    p.push(piece(box(1.6, 0.03, 1.3, 0, 0.012, 0.72), 0x4a4c4d, PLAIN, 8)); for (const s of [-1, 1]) p.push(piece(box(0.74, 0.025, 1.18, s * 0.385, 0.035, 0.72), 0x6b6d6c, PLAIN, 8), piece(box(0.12, 0.02, 0.03, s * 0.1, 0.055, 0.72), 0x2c2d2d, PLAIN, 8));
    p.push(...tub(1.1, 0.5, 0.45, 0.32, 16));
    p.push(piece(cyl(0.29, 0.29, 0.03, 14, 0, 0.73, 0.31), 0xc9c2b2, PLAIN, 32), piece(cyl(0.022, 0.022, 0.7, 6, 0, 0.36, 0.31, true), 0x2c2d2d, PLAIN, 32), piece(cyl(0.17, 0.19, 0.025, 10, 0, 0.015, 0.31), 0x2c2d2d, PLAIN, 32));
    for (const s of [-1, 1]) { const at = x => s * x; p.push(piece(box(0.38, 0.035, 0.38, at(0.62), 0.45, 0.31), 0xffffff, PLAIN, 32), piece(box(0.03, 0.2, 0.38, at(0.82), 0.78, 0.31), 0xffffff, PLAIN, 32)); for (const z of [0.15, 0.47]) p.push(piece(strut([at(0.46), 0, z], [at(0.47), 0.44, z], 0.012, 4), 0x2c2d2d, PLAIN, 32), piece(strut([at(0.84), 0, z], [at(0.81), 0.88, z], 0.012, 4), 0x2c2d2d, PLAIN, 32)); }
    return join(p);
  },
  river() { // promenade, +z towards the water: 2 lamp, 4 bench, 8 planter
    const iron = 0x20282a, p = [];
    p.push(piece(cyl(0.11, 0.16, 0.5, 8, 0, 0.25, 0, true), iron, PLAIN, 2), piece(cyl(0.045, 0.07, 3.3, 8, 0, 2.1, 0, true), iron, PLAIN, 2), piece(cyl(0.16, 0.06, 0.14, 10, 0, 3.8, 0), iron, PLAIN, 2), piece(new THREE.SphereGeometry(0.21, 12, 8).translate(0, 4.03, 0), 0xffd9a0, LAMP, 2), piece(new THREE.ConeGeometry(0.17, 0.12, 10).translate(0, 4.26, 0), iron, PLAIN, 2));
    for (let i = 0; i < 3; i++) p.push(piece(box(1.8, 0.035, 0.12, 0, 0.45, 0.17 - i * 0.14), 0x8f6b45, WOOD, 4), piece(box(1.8, 0.1, 0.035, 0, 0.58 + i * 0.14, -0.23 - i * 0.03), 0x8f6b45, WOOD, 4));
    for (const x of [-0.8, 0, 0.8]) p.push(piece(box(0.05, 0.43, 0.42, x, 0.215, 0.02), iron, PLAIN, 4), piece(strut([x, 0.43, -0.2], [x, 0.92, -0.32], 0.02, 4), iron, PLAIN, 4));
    p.push(...tub(2.0, 0.9, 0.5, 0, 8));
    return join(p);
  },
  shrub: () => join([[-0.8, 0.55, 0], [0.1, 0.75, 0.15], [0.95, 0.5, -0.1]].map(([x, r, z]) => piece(new THREE.IcosahedronGeometry(r, 1).scale(1, 0.95, 0.9).translate(x, r * 0.75, z), 0xffffff, LEAF))),
  garden() { // 1 shed, 2 washing line, 8 table and chairs
    const p = [piece(box(1.9, 1.9, 1.5, 0, 0.95, 0), 0xffffff, WOOD, 1), piece(box(0.75, 1.65, 0.03, 0.2, 0.84, 0.76), 0x3b4a40, WOOD, 1)];
    for (const s of [-1, 1]) p.push(piece(quad([-1.1, 1.8, s * 0.9], [1.1, 1.8, s * 0.9], [1.1, 2.4, 0], [-1.1, 2.4, 0]), 0x35373a, PLAIN, 1), piece(cyl(0.04, 0.04, 2.2, 5, s * 2.2, 1.1, 0, true), 0x7a7a76, PLAIN, 2));
    p.push(piece(box(4.4, 0.015, 0.015, 0, 2.1, 0), 0xd8d8d8, PLAIN, 2));
    [[-1.5, 0.9, 1.2, 0xd9d6cc], [-0.45, 0.6, 0.75, 0x5a7690], [0.35, 0.55, 0.8, 0xa8564a], [1.35, 1.1, 1.15, 0xcfc9b4]].forEach(([x, w, h, c]) => { const g = new THREE.PlaneGeometry(w, h, 3, 4).translate(x, 2.1 - h / 2, 0); g.deleteAttribute('uv'); p.push(piece(g, c, WASH, 2)); });
    p.push(piece(cyl(0.5, 0.5, 0.04, 10, 0, 0.72, 0), 0xd0cdc4, PLAIN, 8), piece(cyl(0.03, 0.03, 0.7, 5, 0, 0.36, 0, true), 0x555555, PLAIN, 8));
    for (const s of [-1, 1]) p.push(piece(box(0.4, 0.04, 0.4, s * 0.85, 0.45, 0), 0x8f7a56, PLAIN, 8), piece(box(0.04, 0.45, 0.4, s * 1.05, 0.68, 0), 0x8f7a56, PLAIN, 8), piece(box(0.34, 0.43, 0.03, s * 0.85, 0.22, 0), 0x444444, PLAIN, 8));
    return join(p);
  },
};

// ---------------------------------------------------------------- Material
function material(ctx) {
  const uSigns = { value: signSheet() }, mat = new THREE.MeshStandardMaterial({ roughness: 0.75, vertexColors: true, side: THREE.DoubleSide, alphaToCoverage: true }); mat.userData.signs = uSigns.value;
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, { uSigns });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; attribute vec2 aFade; uniform float uTime, uWet, uSnow; uniform vec2 uWind;
        flat varying float vPart, vSeed, vFlag, vFade; varying vec3 vM, vLN;`)
      .replace('#include <color_vertex>', `vFlag = floor(instanceColor.r * 0.5); // flags ride on red in steps of 2
        vColor = color; if (min(color.r, min(color.g, color.b)) > 0.99) vColor = vec3(instanceColor.r - 2.0 * vFlag, instanceColor.gb); // only white pieces take the paint
        vLN = normal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPart = aPart; vec3 at = instanceMatrix[3].xyz; vSeed = fract(at.x * 0.371 + at.z * 0.617 + at.y * 0.13);
        mat3 turn3 = mat3(instanceMatrix); vec3 sc = vec3(length(turn3[0]), length(turn3[1]), length(turn3[2]));
        float gust = length(uWind), t = uTime + vSeed * 40.0;
        if (aPart == ${HUNG}.0) { float k = clamp((1.4 + position.z * 0.8 - position.y) / 2.6, 0.0, 1.0); transformed.x += k * (sin(t * 1.4 + position.y * 2.2) * 0.05 * (1.0 + gust * 0.25) + dot(turn3[0], vec3(uWind.x, 0.0, uWind.y)) * 0.022); }
        else if (aPart == ${WASH}.0) { float k = 2.1 - position.y; transformed.z += k * (sin(t * 1.9 + position.x * 2.6) * 0.09 * (0.4 + gust * 0.2) + dot(turn3[2], vec3(uWind.x, 0.0, uWind.y)) * 0.03); }
        else if (aPart == ${NET}.0) transformed.z += (0.5 + 0.5 * cos(position.x * 2.094)) * sin(position.y * 0.785) * (0.05 + 0.03 * gust * sin(t * 0.9 + position.y));
        else if (aPart == ${LEAF}.0) transformed += normal * (0.12 * sin(dot(position, vec3(19.0, 27.0, 23.0)))) + vec3(1.0, 0.0, 1.0) * 0.008 * gust * position.y * sin(t * 2.0 + position.x * 3.0);
        vFade = 1.0 - smoothstep(aFade.x, aFade.y, distance(cameraPosition, at)); if (vFade < 0.01) transformed = vec3(0.0); // thins out by coverage: shrinking looked like awnings growing out of the pavement
        vM = position * sc;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        flat varying float vPart, vSeed, vFlag, vFade; varying vec3 vM, vLN;
        uniform sampler2D uSigns;
        ${UNIFORMS_GLSL}${ctx.noiseGLSL}${SKY_GLSL}
        float bandIn(float x, float w, float px) { px = max(px, 1e-4); float a = x - 0.5 * px, b = x + 0.5 * px; return clamp((floor(b) * w + min(fract(b), w) - floor(a) * w - min(fract(a), w)) / px, 0.0, 1.0); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 fw = fwidth(vM); float px = max(max(fw.x, fw.y), max(fw.z, 1e-4));
        vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz), V = normalize((vec4(vViewPosition, 0.0) * viewMatrix).xyz), ln = abs(vLN);
        vec3 lampC = vec3(1.0, 0.62, 0.32);
        diffuseColor.rgb *= 0.88 + 0.2 * noise2(vM.xy * 2.3 + vM.zz + vSeed * 30.0); // nothing in a street is one flat colour
        if (vPart == ${CLOTH}.0) {
          float st = mod(vFlag, 2.0) > 0.5 ? bandIn(abs(vM.x) / 0.5 + 0.25, 0.5, fw.x / 0.5) : 0.0;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.59, 0.52), st);
          diffuseColor.rgb *= 0.9 + 0.12 * sin(vM.x * 40.0) * detailFade(px, 7.0); roughnessFactor = 0.95;
          totalEmissiveRadiance += diffuseColor.rgb * (uSunColor * 0.05 * max(uSunDir.y, 0.0) * (1.0 - uCloud) + lampC * 0.35 * uNight) * (gl_FrontFacing ? 0.3 : 1.0); // light through the cloth
        } else if (vPart == ${PARASOL}.0) { // eight coloured wedges and eight pale ones
          vec2 q = vM.xz - vec2(0.1, 0.0); float r = max(length(q), 0.02), w = max(fw.x, fw.z) / r / 0.785; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.68, 0.65, 0.58), bandIn(atan(q.y, q.x) / 0.785, 0.5, min(w, 1.0))); roughnessFactor = 0.9;
          float rib = atan(q.y, q.x) / 0.3927, scallop = abs(fract(rib) - 0.5) * 2.0; w = min(w * 2.0, 1.0); // sixteen panels: a seam at each rib, slack cloth between, and a hem cut in bows
          if (ln.y > 0.3) diffuseColor.rgb *= (1.0 - 0.45 * (1.0 - bandIn(rib - 0.03, 0.94, w)) * detailFade(px, 12.0)) * (0.86 + 0.14 * mix(1.0 - scallop * scallop, 0.67, w)) * (0.9 + 0.1 * smoothstep(0.0, 0.5, r));
          else { float hem = 2.3 + 0.07 * mix(scallop * scallop, 0.33, w); diffuseColor.a = clamp((vM.y - hem) / max(fw.y, 1e-3) + 0.5, 0.0, 1.0); diffuseColor.rgb *= 1.0 - 0.4 * smoothstep(0.03, 0.02, vM.y - hem) * detailFade(px, 20.0); }
          totalEmissiveRadiance += diffuseColor.rgb * (uSunColor * 0.05 * max(uSunDir.y, 0.0) * (1.0 - uCloud) + lampC * 0.35 * uNight) * (gl_FrontFacing ? 0.3 : 1.0);
        } else if (vPart == ${STEEL}.0) { // sheet steel after some years on the street: brushed, wiped in circles, scratched, dented, grimy towards the ground; doors with handles below the counter
          float u = ln.x > 0.5 ? vM.z : vM.x, f = detailFade(px, 30.0), lum = dot(diffuseColor.rgb, vec3(0.33)), stained = noise2(vec2(u * 3.0, vM.y * 7.0) + vSeed * 50.0); vec2 q = vec2(ln.y > 0.5 ? vM.x : u, ln.y > 0.5 ? vM.z : vM.y);
          bool body = vM.y > 0.83 && vM.y < 1.23 && ln.y < 0.5 && abs(vM.z) < 0.49 && ln.z > 0.5;
          float seam = body ? 1.0 - bandIn(u / 0.7 + 0.5, 0.982, fw.x / 0.7) : 0.0, grip = body ? step(abs(abs(fract(u / 0.7 + 0.5) - 0.5) - 0.38), 0.018) * step(abs(vM.y - 1.02), 0.08) * detailFade(px, 12.0) : 0.0;
          float scratch = f * smoothstep(0.8, 0.9, noise2(vec2(q.x * 4.0 + q.y * 9.0, q.y * 160.0 - q.x * 34.0))), grime = smoothstep(1.15, 0.6, vM.y) * smoothstep(0.25, 0.8, stained) + 0.5 * smoothstep(0.62, 0.8, stained);
          diffuseColor.rgb *= 1.0 + 0.12 * f * (noise2(q * vec2(4.0, 220.0)) - 0.5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.05, 0.04), clamp(0.55 * grime + 0.8 * seam, 0.0, 0.9)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05), grip) + 0.1 * scratch * lum;
          roughnessFactor = 0.3 + 0.35 * grime + 0.15 * scratch; normal = normalize(normal + 0.12 * detailFade(px, 6.0) * vec3(noise2(q * 5.0 + 9.0) - 0.5, noise2(q * 5.0 + 31.0) - 0.5, 0.0));
          vec3 w3 = normalize((vec4(normal, 0.0) * viewMatrix).xyz), up3 = reflect(-V, w3); totalEmissiveRadiance += mix(vec3(0.05) * (uSkyColor + uHorizonColor), skyColor(up3), smoothstep(-0.1, 0.35, up3.y)) * diffuseColor.rgb * 0.55 * (1.0 - 0.7 * grime);
        } else if (vPart == ${MENU}.0) { // the price list: chalk white on black in a steel rim
          vec2 q = vec2((vM.x - 0.5) / 0.96 * sign(vM.z) + 0.5, (vM.y - 0.87) / 0.36), e = min(q, 1.0 - q) * vec2(0.96, 0.36);
          float ink = textureGrad(uSigns, vec2(${512 / SHEET} + 0.5 * q.x, 1.0 - (${RULES / HIGH} + ${192 / HIGH} * (1.0 - q.y))), vec2(max(fw.x, fw.z) / 0.96 * 0.5, 0.0), vec2(0.0, fw.y / 0.36 * ${192 / HIGH})).r;
          diffuseColor.rgb = min(e.x, e.y) < 0.012 ? vec3(0.4) : mix(vec3(0.02, 0.022, 0.02), q.x > 0.86 ? vec3(0.75, 0.5, 0.12) : vec3(0.75, 0.73, 0.66), ink); roughnessFactor = 0.5; totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.3;
        } else if (vPart == ${SIGN}.0) { // lettering, readable from both sides; the arrow keeps pointing the same way in the world
          int kind = int(vFlag + 0.5), cell = int(vColor.g * 64.0 + 0.5); vec2 size = kind == 1 ? vec2(1.1, 0.27) : kind == 2 ? vec2(0.9, 0.3) : vec2(0.32, 0.48), q = vec2(vM.x, vM.y - (kind == 4 ? 2.25 : 0.0)) / size + 0.5;
          if (vLN.z < 0.0) { q.x = 1.0 - q.x; if (kind == 2) cell += 1; }
          vec2 box_ = kind == 4 ? vec2(128.0, 192.0) : vec2(256.0, 64.0), at_ = kind == 4 ? vec2(float(cell) * 128.0, ${RULES}.0) : vec2(cell % 4, cell / 4) * box_, uv_ = (at_ + vec2(q.x, 1.0 - q.y) * box_) / vec2(${SHEET}.0, ${HIGH}.0);
          float ink = ln.z > 0.5 ? textureGrad(uSigns, vec2(uv_.x, 1.0 - uv_.y), vec2(fw.x / size.x * box_.x / ${SHEET}.0, 0.0), vec2(0.0, fw.y / size.y * box_.y / ${HIGH}.0)).r : 0.0;
          vec2 e = min(q, 1.0 - q) * size; float rim = ln.z > 0.5 ? step(0.01, min(e.x, e.y)) * step(min(e.x, e.y), 0.018) * detailFade(px, 60.0) : 0.0;
          diffuseColor.rgb = kind == 4 ? mix(vec3(0.62), cell == 2 ? vec3(0.02, 0.2, 0.07) : vec3(0.42, 0.02, 0.02), max(ink, rim)) : mix(kind == 1 ? vec3(0.008, 0.13, 0.06) : vec3(0.015), vec3(0.72), max(ink, rim));
          roughnessFactor = 0.5; totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.18; // reflective sheeting
        } else if (vPart == ${NET}.0) {
          float hole = bandIn(vM.x / 0.05, 0.55, fw.x / 0.05) * bandIn(vM.y / 0.05, 0.55, fw.y / 0.05);
          diffuseColor.a = 0.78 * (1.0 - 0.5 * hole) + 0.12 * noise2(vM.xy * 3.0); diffuseColor.rgb *= 0.75 + 0.5 * noise2(vM.xy * vec2(2.0, 0.7) + vSeed * 9.0);
        } else if (vPart == ${BARS}.0) { float u = ln.x > 0.5 ? vM.z : vM.x; diffuseColor.a = max(bandIn(u / 0.13, 0.16, max(fw.x, fw.z) / 0.13), bandIn((vM.y - 0.45) / 5.0, 0.007, fw.y / 5.0));
        } else if (vPart == ${GLASS}.0) {
          float fres = 0.05 + 0.95 * pow(1.0 - clamp(abs(dot(V, wn)), 0.0, 1.0), 5.0);
          totalEmissiveRadiance += skyColor(reflect(-V, wn * sign(dot(V, wn) + 1e-5))) * (fres + 0.05); diffuseColor.a = 0.35 + 0.6 * fres; roughnessFactor = 0.1;
        } else if (vPart == ${STONE}.0) { // coursed blocks, every other row half a block along
          float row = vM.y / 0.6, u = (ln.x > 0.5 ? vM.z : vM.x) / 1.3 + 0.5 * mod(floor(row), 2.0), top = step(0.5, ln.y); vec2 id = vec2(floor(u), floor(row));
          diffuseColor.rgb *= mix((0.9 + 0.2 * hash21(id + 7.0) * detailFade(px, 1.0)) * (1.0 - 0.45 * (1.0 - bandIn(row, 0.965, fw.y / 0.6) * bandIn(u, 0.985, max(fw.x, fw.z) / 1.3))), 0.8, top);
          diffuseColor.rgb *= 1.0 - (1.0 - top) * 0.6 * smoothstep(-0.6, -2.0, vM.y); roughnessFactor = 0.9; // the sea has darkened its foot
        } else if (vPart == ${LAMP}.0) { totalEmissiveRadiance += vColor * (12.0 * smoothstep(0.1, 0.6, uNight) + 0.08);
        } else if (vPart == ${WOOD}.0) { // boards 14 cm wide, weathered each to its own grey
          float u = (ln.y > 0.5 || ln.x > 0.5 ? vM.z : vM.x) / 0.14, id = floor(u), w = max(fw.x, fw.z) / 0.14, f = 1.0 - smoothstep(0.3, 1.0, w);
          diffuseColor.rgb *= 1.0 + f * (0.4 * hash21(vec2(id, vSeed * 90.0)) - 0.2) - 0.6 * (1.0 - bandIn(u, 0.93, w));
          diffuseColor.rgb *= 1.0 + detailFade(px, 30.0) * 0.35 * (noise2(vec2(u * 6.0, vM.y * 1.5 + id)) - 0.5); roughnessFactor = 0.9;
        } else if (vPart == ${HUNG}.0) { // plain invented stripes: two colours and a pale band
          float k = vM.z / 1.8, w = max(fwidth(k), 1e-4), a = clamp((k - 0.36) / w + 0.5, 0.0, 1.0), b = clamp((k - 0.64) / w + 0.5, 0.0, 1.0);
          diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(0.66, 0.64, 0.58), a), diffuseColor.brg * 0.8, b); roughnessFactor = 0.9;
          vec3 fnv = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); normal = fnv * sign(dot(fnv, normalize(vViewPosition)) + 1e-5); // the wave moved it, so take the true normal
          totalEmissiveRadiance += diffuseColor.rgb * uSunColor * 0.045 * (1.0 - uCloud) * step(0.0, uSunDir.y);
        } else if (vPart == ${HUNG + 100}.0 && ln.x > 0.5) { // lit panel in a shelter: an abstract landscape, no words
          vec2 q = vec2(vM.z / 1.05 + 0.5, (vM.y - 0.35) / 1.9); float hill = 0.3 + 0.12 * sin(q.x * 5.0 + vSeed * 20.0), h2 = 0.45 + 0.1 * sin(q.x * 3.0 + vSeed * 50.0);
          vec3 c = mix(vec3(0.75, 0.5, 0.32), vec3(0.3, 0.45, 0.6), q.y); c = mix(c, vec3(0.2, 0.32, 0.35), step(q.y, h2)); c = mix(c, vec3(0.08, 0.17, 0.16), step(q.y, hill)); c = mix(c, vec3(0.85, 0.72, 0.5), smoothstep(0.12, 0.11, length((q - vec2(0.6, 0.72)) * vec2(0.6, 1.0))));
          vec2 e = min(q, 1.0 - q); c *= step(0.04, min(e.x, e.y * 1.8)); diffuseColor.rgb = c * 0.8; totalEmissiveRadiance += c * (0.08 + 0.75 * uNight); roughnessFactor = 0.15;
        } else if (vPart == ${LEAF}.0) {
          vec3 leaf = uSeason.x * vec3(0.12, 0.2, 0.05) + uSeason.y * vec3(0.06, 0.13, 0.035) + uSeason.z * vec3(0.2, 0.11, 0.03) + uSeason.w * vec3(0.09, 0.09, 0.05);
          diffuseColor.rgb = leaf * (0.45 + 1.1 * noise2(vM.xy * 13.0 + vM.z * 11.0)) * (0.7 + 0.6 * vSeed); roughnessFactor = 0.9;
        } else if (vPart == ${WASH}.0) { diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.gbr, step(0.5, vSeed)); totalEmissiveRadiance += diffuseColor.rgb * uSunColor * 0.04 * (1.0 - uCloud) * step(0.0, uSunDir.y); roughnessFactor = 0.95;
        } else if (vPart == ${BAG}.0) { // thin plastic: creases catch the light
          normal = normalize(normal + 0.5 * detailFade(px, 12.0) * (noise2(vM.xz * 13.0 + vM.y * 9.0) - 0.5) * vec3(1.0, 0.6, 0.0)); roughnessFactor = 0.38; wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz); totalEmissiveRadiance += skyColor(reflect(-V, wn)) * (0.05 + 0.5 * pow(1.0 - clamp(dot(V, wn), 0.0, 1.0), 4.0)) * smoothstep(-0.2, 0.5, wn.y);
        }
        diffuseColor.rgb *= 1.0 - 0.32 * uWet; roughnessFactor *= 1.0 - 0.5 * uWet;
        if (vPart != ${LAMP}.0) {
          float snow = smoothstep(0.35, 0.7, wn.y * (gl_FrontFacing ? 1.0 : 0.0)) * smoothstep(0.05, 0.5, uSnow) * 0.85;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9), snow); roughnessFactor = mix(roughnessFactor, 0.9, snow); diffuseColor.a = max(diffuseColor.a, snow);
          totalEmissiveRadiance += diffuseColor.rgb * lampC * 0.4 * uNight * exp(-max((vec4(-vViewPosition, 0.0) * viewMatrix).y + cameraPosition.y, 0.0) / 9.0); // street light, as on the walls
        }
        diffuseColor.a *= vFade;`);
  };
  mat.customProgramCacheKey = () => 'props';
  const depth = mat.userData.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }); // in shadows BARS (10) keep one texel in four, which the filter makes a light screen
  depth.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPart; varying float vLace;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLace = float(aPart == 10.0);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLace;').replace('#include <map_fragment>', '#include <map_fragment>\nif (vLace > 0.5 && fract(dot(floor(gl_FragCoord.xy), vec2(0.5, 0.25))) > 0.2) discard;'); };
  depth.customProgramCacheKey = () => 'props depth';
  return mat;
}

// ---------------------------------------------------------------- Steam: puffs from manholes and roof vents, all motion in the vertex shader
function steam(ctx, sources) {
  const PUFFS = 11, MAX = ctx.quality ? 34 : 12, REACH = 190, g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(MAX * PUFFS * 4), 4), info = new THREE.InstancedBufferAttribute(new Float32Array(MAX * PUFFS * 3), 3);
  g.setAttribute('aAt', at); g.setAttribute('aInfo', info); g.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true, uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...ctx.uniforms },
    vertexShader: `attribute vec4 aAt; attribute vec3 aInfo; uniform float uTime; uniform vec2 uWind; varying vec2 vQ; varying vec4 vS; varying float vLamp, vUp;
      #include <fog_pars_vertex>
      void main() {
        float size = aAt.w, seed = fract(aInfo.x * 0.618 + aAt.x * 0.37), rate = 0.16, k = fract(uTime * rate + aInfo.x / ${PUFFS}.0 + fract(aAt.z * 0.31)), age = k / rate;
        float rise = size * (1.5 * age - 0.11 * age * age); // quick at first, then it hangs and drifts
        vec3 p = aAt.xyz + vec3(uWind.x, 0.0, uWind.y) * (0.05 * age + 0.035 * age * age) * (0.4 + 0.6 * k);
        p.y += rise; p.xz += 0.22 * size * age * 0.3 * vec2(sin(seed * 40.0 + age), cos(seed * 70.0 + age * 0.8));
        float r = size * (0.2 + 0.95 * sqrt(k)); r *= 1.0 - smoothstep(${REACH - 40}.0, ${REACH}.0, distance(cameraPosition, aAt.xyz));
        vec4 mvPosition = viewMatrix * vec4(p, 1.0); mvPosition.xy += position.xy * r; gl_Position = projectionMatrix * mvPosition;
        vQ = position.xy; vUp = p.y + (viewMatrix[1][1]) * position.y * r - aAt.y;
        vS = vec4(k, seed, smoothstep(0.6, 2.5, -mvPosition.z), size); vLamp = aInfo.y;
        #include <fog_vertex>
      }`,
    fragmentShader: `varying vec2 vQ; varying vec4 vS; varying float vLamp, vUp; ${UNIFORMS_GLSL}${ctx.noiseGLSL}${SKY_GLSL}
      #include <fog_pars_fragment>
      void main() {
        float r = length(vQ); if (r > 1.0) discard;
        vec2 q = vQ * 1.4 + vS.y * 50.0; float n = noise2(q * 1.7 + vec2(0.0, -uTime * 0.25)) * 0.62 + noise2(q * 4.3 - uTime * 0.2) * 0.38;
        // ponytail: soft where it meets the ground by height, not by scene depth, which cannot be read while it is being drawn.
        float a = smoothstep(1.0, 0.1, r + 0.65 * (0.55 - n)) * smoothstep(0.0, 0.08, vS.x) * pow(1.0 - vS.x, 1.4) * smoothstep(-0.02, 0.5 * vS.w, vUp) * vS.z * 0.5;
        float up = 0.5 + 0.5 * vQ.y;
        vec3 c = (uSkyColor + uHorizonColor) * 0.42 * mix(0.6, 1.0, up) + uSunColor * 0.09 * (0.5 + 0.8 * n) * smoothstep(-0.05, 0.1, uSunDir.y) * (1.0 - 0.7 * uCloud);
        c += vec3(1.0, 0.62, 0.32) * uNight * (0.16 + 0.12 * n) + vec3(1.0, 0.93, 0.82) * uNight * vLamp * (0.3 + 0.5 * n) + uFlash * 0.4;
        gl_FragColor = vec4(c, a * mix(1.0, 0.6, uRain));
        #include <fog_fragment>
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, mat); mesh.name = 'steam'; mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.layers.set(1);
  ctx.scene.add(mesh);
  const shown = []; let turn = 0;
  mesh.userData.refill = P => {
    shown.length = 0;
    for (const s of sources) { s.d2 = (s.x - P.x) ** 2 + (s.y - P.y) ** 2 + (s.z - P.z) ** 2; if (s.d2 < (REACH + REFILL) ** 2) shown.push(s); }
    shown.sort((a, b) => b.d2 - a.d2); if (shown.length > MAX) shown.splice(0, shown.length - MAX); // far ones first, so near puffs lie on top
    shown.forEach((s, i) => { for (let k = 0; k < PUFFS; k++) { at.array.set([s.x, s.y, s.z, s.size], (i * PUFFS + k) * 4); info.array.set([k, s.lamp ?? 0, 0], (i * PUFFS + k) * 3); } });
    g.instanceCount = shown.length * PUFFS; at.needsUpdate = info.needsUpdate = true;
  };
  ctx.onUpdate(dt => { // headlights: two sources a frame look for a car pointing at them
    if (!shown.length || ctx.uniforms.uNight.value < 0.2) return;
    for (let n = 0; n < 2; n++) {
      const i = turn++ % shown.length, s = shown[i]; let lit = 0;
      if (s.street) for (const c of ctx.cars) { const x = s.x - c.x, z = s.z - c.z, d = x * c.dx + z * c.dz; if (d > 0 && d < 28 && Math.abs(x * c.dz - z * c.dx) < 3.5) lit = Math.max(lit, 1 - d / 28); }
      s.lamp = (s.lamp ?? 0) + (lit - (s.lamp ?? 0)) * Math.min(1, dt * 6 * shown.length / 2);
      for (let k = 0; k < PUFFS; k++) info.array[(i * PUFFS + k) * 3 + 1] = s.lamp;
    }
    info.needsUpdate = true;
  });
  return mesh;
}

export function install(ctx) {
  return things(ctx, { piece, quad, cyl, join, tub, box, strut, dropFaces, SHAPES, material, steam });
}
