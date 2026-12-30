// Draws what furniture.js puts on the streets, yards and roofs of the city, near tiles only. Called by props.js.
// One draw for all street things and one for all roof things: an instance is a piece of CH triangles of some shape; the vertex shader fetches its corners from uMesh
// and the place of its thing from uPlace. The lists are refilled when the camera has moved REFILL metres; nothing is allocated after the start.
//   ctx.props.lamps(tile) -> Float32Array [x, y, z, reach] of the lamps of a loaded tile, or null
import { again } from './worldfile.js';
import * as THREE from 'three';
import { THINGS, KIND, WIDE, stopsOf, pathsOf } from './furniture.js';
import { KIT, kitMaterial } from './watertowers.js';
import { load as loadNet } from './transit.js';
import { CYCLE, GO, SECOND, STILL } from './lanes.js';

const CH = 32, REFILL = 16, W = 1024, MAX = 8192, PIECES = 60000, ROOF = KIND.tower, SLOTS = 100, STOP = 108; // SLOTS: places for street names on the sheet of props.js, 256 x 64 each, 4 in a row
// aPart beyond those of props.js
const LENS = 25, MAN = 26, WIRE_MESH = 27, ROLL = 28, HALT = 29;
// Metres: [full shape up to, simple shape up to, shadow up to]. The last fifth fades.
const REACH = { lamp: [55, 420, 130], arm: [55, 300, 90], pole: [70, 380, 130], wire: [170], signal: [60, 260, 110], mast: [60, 260, 110], boom: [260, 0, 90], head: [200], walk: [70], hydrant: [80, 0, 40], bin: [90, 0, 40], mail: [100, 0, 45], news: [85, 0, 40], cones: [70], bags: [70, 0, 35], rack: [70, 0, 40], cart: [110, 0, 70], shelter: [140, 0, 80], bench: [80, 0, 40], planter: [110, 0, 45],
  cafe: [70, 0, 35], hatch: [45], rule: [70, 0, 30], name: [75], arrow: [90], post: [90, 0, 30], stop: [110, 0, 40], kiosk: [180, 0, 90], bollard: [70, 0, 30], shed: [170, 0, 100], scaffold: [220, 0, 110], awning: [150, 0, 90], canopy: [140, 0, 90], gate: [140], slab: [140], hedge: [150, 0, 60], fence: [110, 0, 40], rail: [90, 0, 30], mesh: [90], cans: [80, 0, 35], light: [140], shrub: [100, 0, 35], hut: [160, 0, 70], line: [100, 0, 35], table: [80],
  dock: [180], box: [90, 500, 160], trailer: [90, 420, 140], link: [60, 230, 60], leaf: [200, 0, 60], flood: [130, 600, 130], curbstop: [75], heap: [260, 0, 90], bay: [260, 0, 90], pipes: [160, 0, 70], reel: [130, 0, 60], jersey: [130, 0, 50], drums: [90, 0, 45], mooring: [90, 0, 40], parasol: [260, 0, 110], pallet: [70, 0, 35], lantern: [150, 0, 50], cabinet: [80, 0, 40], banner: [200, 0, 70], crates: [60, 0, 30], dumpster: [120, 0, 60], tower: [240, 700, 300], bulkhead: [500, 0, 130], ac: [330], vent: [200], antenna: [380], skylight: [260], duct: [240], chimney: [700, 0, 700], dish: [160] };

function shapes(k) {
  const { piece, quad, cyl, join, box, strut, dropFaces, SHAPES } = k, GLASS = 4, LAMP = 5, WOOD = 6, BARS = 10, LEAF = 11, STEEL = 23, W_ = 0xffffff, zinc = 0x8b9092, lens = 16;
  const pick = (name, show) => { const g = SHAPES[name](), a = g.attributes.aShow.array, keep = []; for (let i = 0; i < a.length; i += 3) if (a[i] === 0 || a[i] === show) keep.push(i, i + 1, i + 2); for (const n of Object.keys(g.attributes)) { const q = g.attributes[n], s = q.itemSize, v = new Float32Array(keep.length * s); keep.forEach((i, j) => { for (let c = 0; c < s; c++) v[j * s + c] = q.array[i * s + c]; }); g.setAttribute(n, new THREE.BufferAttribute(v, s)); } return g; };
  const low = (...a) => dropFaces(box(...a).toNonIndexed(), n => n.y < -0.5), B = (c, part, ...a) => piece(low(...a), c, part), disc = (r, x, y, z, n = lens) => new THREE.CircleGeometry(r, n).translate(x, y, z);
  const bend = (y, c, r = 0.05) => [[0, y - 0.6, 0], [0, y, 0.35], [0, y + 0.18, 1.1], [0, y + 0.2, 1.75]].slice(0, 3).map((p, i, l) => piece(strut(p, l[i + 1] ?? [0, y + 0.2, 1.75], r, 6), c)); // an arm that swings out over the road
  const cobra = y => [...bend(y, zinc), piece(box(0.26, 0.11, 0.62, 0, y + 0.19, 2.02), 0x6f7477), piece(box(0.2, 0.03, 0.42, 0, y + 0.125, 2.05), 0xffc890, LAMP)];
  const cobraFar = y => [piece(strut([0, y - 0.5, 0], [0, y + 0.2, 1.75], 0.05, 3), zinc), piece(box(0.26, 0.1, 0.62, 0, y + 0.18, 2.02), 0xb89468, LAMP)];
  const bin = (x, z, s, c) => { const g = cyl(0.27 * s, 0.21 * s, 0.86 * s, 8, x, 0.46 * s, z, true); return [piece(g, c), piece(cyl(0.29 * s, 0.29 * s, 0.06, 8, x, 0.9 * s, z), c)]; };
  const wheelie = (x, c) => [piece(box(0.5, 0.86, 0.5, x, 0.5, 0.36), c), piece(box(0.54, 0.05, 0.6, x, 0.955, 0.38), c), piece(box(0.46, 0.05, 0.05, x, 0.9, 0.05), 0x1c1d1e), piece(cyl(0.1, 0.1, 0.56, 8, 0, 0, 0).rotateZ(Math.PI / 2).translate(x, 0.1, 0.14), 0x151515)];
  const chassis = () => [piece(box(12.6, 0.22, 0.9, 0, 1.08, 0), 0x25282a), ...[-4.4, -5.65].flatMap(x => [piece(box(0.12, 0.12, 2.1, x, 0.52, 0), 0x25282a), ...[-1.02, 1.02].map(z => piece(cyl(0.51, 0.51, 0.52, 14, 0, 0, 0).rotateX(Math.PI / 2).translate(x, 0.51, z), 0x151515)), ...[-1.285, 1.285].map(z => piece(cyl(0.27, 0.27, 0.02, 10, 0, 0, 0).rotateX(Math.PI / 2).translate(x, 0.51, z), 0x9aa0a2))]), ...[-0.75, 0.75].flatMap(z => [piece(box(0.12, 1.0, 0.12, 3.7, 0.55, z), 0x55595b), piece(box(0.3, 0.05, 0.3, 3.7, 0.025, z), 0x55595b)]), piece(box(0.1, 0.12, 2.3, -6.7, 0.55, 0), 0xb8a020)];
  const S = {
    lamp: () => join([piece(cyl(0.17, 0.2, 0.5, 8, 0, 0.1, 0), 0x6f7477), piece(cyl(0.065, 0.1, 8.3, 8, 0, 4.1, 0, true), zinc), ...cobra(8.3)]), 'lamp far': () => join([piece(cyl(0.065, 0.11, 8.4, 4, 0, 4.1, 0, true), zinc), ...cobraFar(8.3)]),
    arm: () => join(cobra(8.3)), 'arm far': () => join(cobraFar(8.3)),
    pole: () => join([piece(cyl(0.11, 0.17, 11, 8, 0, 5.2, 0, true), 0x5d4a3a, WOOD), B(0x5d4a3a, 0, 1.9, 0.11, 0.1, 0, 9.85, 0).rotateY(Math.PI / 2), ...[-0.75, 0.2, 0.75].map(z => piece(cyl(0.035, 0.05, 0.14, 6, 0, 9.98, -z), 0x6f7f86)), piece(box(0.1, 0.14, 0.18, 0, 7.3, 0.14), 0x222425)]),
    'pole 1': () => join([S.pole(), piece(cyl(0.27, 0.27, 0.95, 10, -0.02, 8.9, -0.42), 0x7c8488), piece(cyl(0.05, 0.05, 0.2, 5, 0, 9.45, -0.42), 0x54616a)]), 'pole far': () => join([piece(cyl(0.11, 0.17, 11, 4, 0, 5.2, 0, true), 0x5d4a3a), B(0x5d4a3a, 0, 0.1, 0.11, 1.9, 0, 9.85, 0)]),
    wire: () => { const p = [], y = t => -4 * t * (1 - t); for (let i = 0; i < 10; i++) p.push(piece(strut([0, y(i / 10), i / 10], [0, y((i + 1) / 10), (i + 1) / 10], 0.017, 3), W_)); return join(p); },
    signal: () => join([piece(cyl(0.16, 0.19, 0.4, 8, 0, 0.1, 0), 0x3b4a3f), piece(cyl(0.065, 0.085, 4.6, 8, 0, 2.3, 0, true), 0x3b4a3f), piece(cyl(0.02, 0.075, 0.12, 8, 0, 4.64, 0), 0x3b4a3f), piece(box(0.22, 0.4, 0.16, 0.12, 1.2, -0.05), 0x3b4a3f)]), 'signal far': () => join([piece(cyl(0.065, 0.085, 4.6, 4, 0, 2.3, 0, true), 0x3b4a3f)]),
    mast: () => join([piece(cyl(0.18, 0.21, 0.5, 8, 0, 0.15, 0), 0x3b4a3f), piece(cyl(0.07, 0.11, 6.1, 8, 0, 3, 0, true), 0x3b4a3f), piece(cyl(0.02, 0.085, 0.14, 8, 0, 6.16, 0), 0x3b4a3f), piece(box(0.26, 0.45, 0.2, 0.16, 1.2, 0), 0x3b4a3f)]), 'mast far': () => join([piece(cyl(0.07, 0.11, 6.1, 4, 0, 3, 0, true), 0x3b4a3f)]), boom: () => join([piece(box(0.09, 0.1, 1, 0, 5.85, 0.5), 0x3b4a3f), piece(strut([0, 6.15, 0], [0, 5.9, 0.62], 0.018, 4), 0x3b4a3f)]), // the arm over the road, stretched along z
    head: () => { const p = [piece(box(0.34, 1.0, 0.2, 0, 0.5, 0), 0x1f2a24), piece(box(0.46, 1.12, 0.015, 0, 0.5, -0.08), 0x141a17), piece(box(0.05, 0.3, 0.05, 0, 1.05, 0), 0x1f2a24)]; [[0.82, 0xff0000], [0.5, 0xffff00], [0.18, 0x00ff00]].forEach(([y, c]) => { p.push(piece(disc(0.115, 0, y, 0.106), c, LENS)); const v = new THREE.CylinderGeometry(0.14, 0.14, 0.17, 7, 1, true, -Math.PI * 0.62, Math.PI * 1.24).rotateX(Math.PI / 2).translate(0, y, 0.18); p.push(piece(v, 0x141a17)); }); return join(p); },
    walk: () => join([piece(box(0.42, 0.42, 0.18, 0, 0.2, 0), 0x1f2a24), piece(quad([-0.17, 0.03, 0.095], [0.17, 0.03, 0.095], [0.17, 0.37, 0.095], [-0.17, 0.37, 0.095]), 0x808080, MAN)]),
    hydrant: () => join([piece(cyl(0.17, 0.19, 0.09, 10, 0, 0.045, 0), W_), piece(cyl(0.115, 0.125, 0.55, 10, 0, 0.36, 0, true), W_), piece(cyl(0.15, 0.15, 0.05, 10, 0, 0.62, 0), W_), piece(new THREE.SphereGeometry(0.13, 10, 4, 0, 6.2832, 0, Math.PI / 2).translate(0, 0.645, 0), 0xa9aaa4), piece(cyl(0.035, 0.035, 0.07, 5, 0, 0.8, 0), 0xa9aaa4), piece(cyl(0.055, 0.055, 0.36, 8, 0, 0, 0).rotateZ(Math.PI / 2).translate(0, 0.46, 0), 0xa9aaa4), piece(cyl(0.075, 0.075, 0.17, 8, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0.4, 0.13), 0xa9aaa4)]),
    bin: () => { const p = [piece(cyl(0.3, 0.24, 0.8, 14, 0, 0.45, 0, true), 0x2f4038, BARS), piece(cyl(0.22, 0.19, 0.74, 10, 0, 0.42, 0), 0x1b1d1c), piece(new THREE.TorusGeometry(0.3, 0.025, 4, 14).rotateX(Math.PI / 2).translate(0, 0.86, 0), 0x2f4038), piece(new THREE.TorusGeometry(0.25, 0.02, 4, 12).rotateX(Math.PI / 2).translate(0, 0.08, 0), 0x2f4038)]; return join([...p, piece(box(0.16, 0.1, 0.12, 0.05, 0.8, 0.03), 0xc9c2b2), piece(cyl(0.035, 0.03, 0.13, 6, -0.09, 0.83, -0.05), 0xd8d5cc)]); },
    mail: () => { const p = [B(0x2b4a57, 0, 0.52, 0.86, 0.48, 0, 0.6, 0), piece(cyl(0.24, 0.24, 0.52, 14, 0, 0, 0).rotateZ(Math.PI / 2).translate(0, 1.03, 0), 0x2b4a57), piece(quad([0.19, 0.98, -0.245], [-0.19, 0.98, -0.245], [-0.19, 1.05, -0.247], [0.19, 1.05, -0.247]), 0x0f1719), piece(box(0.4, 0.03, 0.03, 0, 1.08, -0.245), 0x9aa3a5), piece(box(0.3, 0.12, 0.01, 0, 0.62, -0.245), 0xd8d3c4)]; for (const x of [-0.21, 0.21]) for (const z of [-0.19, 0.19]) p.push(piece(box(0.06, 0.2, 0.06, x, 0.08, z), 0x22393f)); return join(p); },
    news: () => pick('bits', 1), cones: () => pick('bits', 2), bags: () => pick('bits', 4), rack: () => pick('rack', 0), 'cart 2': () => pick('cart', 2), cart: () => pick('cart', 4), shelter: () => pick('shelter', 4), canopy: () => pick('shelter', 2), lantern: () => pick('river', 2), bench: () => pick('river', 4), planter: () => pick('river', 8),
    cafe: () => pick('street', 32), hatch: () => pick('street', 8), rule: () => pick('street', 4), name: () => pick('street', 1), arrow: () => pick('street', 2), shed: () => pick('shed', 0), scaffold: () => pick('scaffold', 0), awning: () => pick('awning', 0), banner: () => pick('flag', 2), shrub: () => pick('shrub', 0), hut: () => pick('garden', 1), line: () => pick('garden', 2), table: () => pick('garden', 8),
    post: () => join([piece(cyl(0.032, 0.032, 3.35, 6, 0, 1.6, 0, true), zinc), piece(box(0.1, 0.03, 0.1, 0, 3.27, 0), zinc)]),
    stop: () => join([piece(cyl(0.03, 0.03, 2.7, 6, 0, 1.3, 0, true), zinc), piece(new THREE.CylinderGeometry(0.4, 0.4, 0.02, 6).rotateX(Math.PI / 2).rotateZ(Math.PI / 6).translate(0, 2.3, 0.045), 0x8c1712), piece(disc(0.385, 0, 0, 0, 6).rotateZ(Math.PI / 6).translate(0, 2.3, 0.058), 0x8c1712, HALT)]), // six sides: its own design
    bollard: () => join([piece(cyl(0.075, 0.085, 0.95, 8, 0, 0.45, 0, true), 0x25292b), piece(new THREE.SphereGeometry(0.078, 8, 3, 0, 6.2832, 0, Math.PI / 2).translate(0, 0.925, 0), 0x25292b), piece(cyl(0.083, 0.083, 0.05, 8, 0, 0.8, 0, true), 0xb9b5a6)]),
    kiosk: () => { const p = [B(W_, 0, 3.4, 2.5, 1.7, 0, 1.25, 0), piece(box(3.7, 0.14, 2.0, 0, 2.6, 0), 0x55595b), piece(box(2.7, 1.1, 0.04, 0, 1.55, -0.86), 0x14181a, GLASS), piece(box(3.0, 0.06, 0.5, 0, 0.95, -1.0), 0x9aa0a2, STEEL), piece(box(3.2, 0.05, 0.8, 0, 2.45, -1.15), W_), piece(box(2.4, 0.05, 0.08, 0, 2.42, -0.9), 0xfff0d0, LAMP)]; for (let i = 0; i < 9; i++) p.push(piece(quad([1.35 - i * 0.3, 0.45, -0.99], [1.1 - i * 0.3, 0.45, -0.99], [1.1 - i * 0.3, 0.8, -0.87], [1.35 - i * 0.3, 0.8, -0.87]), [0xb9a24a, 0xa8483a, 0x4a7c96, 0xd8d3c4, 0x4f7a54][i % 5])); return join(p); }, // the counter towards the pavement
    gate: () => piece(quad([-0.5, 0.02, 0.05], [0.5, 0.02, 0.05], [0.5, 3.0, 0.05], [-0.5, 3.0, 0.05]), W_, ROLL),
    slab: () => piece(dropFaces(box(1, 0.3, 1, 0, -0.15, 0.5).toNonIndexed(), n => n.y < -0.5), W_, 21),
    hedge: () => { const g = new THREE.BoxGeometry(1, 1, 0.6, 6, 2, 2).translate(0, 0.5, 0), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const y = P.getY(i), k = y > 0.9 ? 0.82 : 1; P.setZ(i, P.getZ(i) * k + 0.03 * Math.sin(P.getX(i) * 19 + y * 7)); P.setY(i, y > 0.9 ? 1 + 0.05 * Math.sin(P.getX(i) * 23) : y); } g.computeVertexNormals(); return piece(g, W_, LEAF); },
    fence: () => { const p = [box(1, 0.07, 0.04, 0, 0.28, 0), box(1, 0.07, 0.04, 0, 0.72, 0)].map(g => piece(g, W_)); for (let i = 0; i < 12; i++) p.push(piece(low(0.045, 0.92, 0.025, (i + 0.5) / 12 - 0.5, 0.48, 0.03), W_)); return join([...p, piece(box(0.035, 1.05, 0.09, -0.48, 0.5, 0), W_)]); },
    rail: () => join([piece(quad([-0.5, 0.06, 0], [0.5, 0.06, 0], [0.5, 0.95, 0], [-0.5, 0.95, 0]), W_, BARS), piece(box(1, 0.04, 0.04, 0, 0.95, 0), W_), piece(box(1, 0.03, 0.03, 0, 0.1, 0), W_), piece(box(0.025, 1.05, 0.07, -0.485, 0.5, 0), W_)]),
    mesh: () => join([piece(quad([-0.5, 0.03, 0], [0.5, 0.03, 0], [0.5, 1, 0], [-0.5, 1, 0]), W_, WIRE_MESH), piece(cyl(0.018, 0.018, 1, 5, 0, 0, 0).rotateZ(Math.PI / 2).translate(0, 1, 0), W_), piece(cyl(0.022, 0.022, 1.08, 5, -0.48, 0.5, 0).scale(1, 1, 1), W_)]),
    cans: () => join([...bin(-0.36, 0.34, 0.9, 0x6f7678), ...bin(0.3, 0.32, 0.9, 0x6f7678)]), 'cans 1': () => join([...wheelie(-0.33, 0x2b3a33), ...wheelie(0.31, 0x2c3f55)]), 'cans 2': () => join([...wheelie(-0.33, 0x34383a), ...bin(0.32, 0.34, 0.95, 0x2b3a33)]),
    light: () => join([piece(box(0.09, 0.16, 0.05, 0, 0, 0.025), 0x1c1e1f), piece(box(0.11, 0.17, 0.1, 0, -0.02, 0.12), 0xffc88a, LAMP), piece(new THREE.ConeGeometry(0.1, 0.08, 4, 1, true).rotateY(Math.PI / 4).translate(0, 0.1, 0.12), 0x1c1e1f)]),
    dock: () => join([piece(quad([-1.6, 0.9, 0.04], [1.6, 0.9, 0.04], [1.6, 3.9, 0.04], [-1.6, 3.9, 0.04]), W_, ROLL), piece(box(3.6, 0.2, 0.14, 0, 4.0, 0.05), 0x55595b), piece(box(3.9, 0.08, 1.3, 0, 4.2, 0.65), 0x6d7478, STEEL), ...[-1.72, 1.72].map(x => piece(box(0.2, 3.1, 0.14, x, 2.4, 0.05), 0x55595b)), ...[-1.1, 1.1].map(x => piece(box(0.3, 0.45, 0.16, x, 0.62, 0.08), 0x141414)), piece(box(3.8, 0.85, 0.1, 0, 0.42, 0.04), 0x8f8c84), piece(box(0.3, 0.14, 0.2, 0, 4.5, 0.12), 0xffd9a0, LAMP)]),
    box: () => { const p = [piece(low(12.1, 2.59, 2.44, 0, 1.295, 0), W_, ROLL)]; for (const x of [-6.03, 6.03]) for (const z of [-1.17, 1.17]) p.push(piece(box(0.14, 2.6, 0.14, x, 1.3, z), W_)); for (const z of [-0.8, -0.3, 0.3, 0.8]) p.push(piece(box(0.04, 2.4, 0.04, 6.08, 1.3, z), 0x9aa0a2)); return join(p); }, // twelve metres
    'box far': () => piece(low(12.1, 2.59, 2.44, 0, 1.295, 0), W_, ROLL),
    trailer: () => join([...chassis(), piece(box(13.6, 2.75, 2.55, 0, 2.6, 0), W_), piece(box(13.62, 0.16, 2.59, 0, 1.24, 0), 0x55595b), ...Array.from({ length: 9 }, (_, i) => piece(box(0.05, 2.5, 2.58, -6 + i * 1.5, 2.6, 0), W_)), ...[-0.6, -0.2, 0.2, 0.6].map(z => piece(box(0.05, 2.5, 0.05, -6.83, 2.6, z), 0x9aa0a2)), ...[-1, 1].map(z => piece(box(0.04, 0.12, 0.3, -6.83, 1.14, z), 0x8c1712))]), // its doors at -x
    'trailer 1': () => join([...chassis(), piece(box(12.1, 2.59, 2.44, 0, 2.55, 0), W_, ROLL), ...[-6.03, 6.03].flatMap(x => [-1.17, 1.17].map(z => piece(box(0.14, 2.6, 0.14, x, 2.55, z), W_)))]),
    'trailer far': () => join([piece(box(13.4, 2.75, 2.5, 0, 2.6, 0), W_), piece(low(2.4, 1, 2.3, -4.9, 0.5, 0), 0x151515)]),
    link: () => join([piece(quad([-0.5, 0.03, 0], [0.5, 0.03, 0], [0.5, 2.1, 0], [-0.5, 2.1, 0]), W_, WIRE_MESH), piece(box(1, 0.045, 0.045, 0, 2.1, 0), W_), piece(cyl(0.035, 0.035, 2.2, 6, -0.49, 1.05, 0, true), W_), piece(strut([-0.49, 2.1, 0], [-0.49, 2.42, 0.28], 0.02, 3), W_), ...[0, 1, 2].map(i => piece(strut([-0.5, 2.2 + i * 0.1, 0.09 + i * 0.09], [0.5, 2.2 + i * 0.1, 0.09 + i * 0.09], 0.008, 3), 0x6f7477))]), // three wires lean out over the street
    'link far': () => join([piece(quad([-0.5, 0.03, 0], [0.5, 0.03, 0], [0.5, 2.1, 0], [-0.5, 2.1, 0]), W_, WIRE_MESH), piece(box(1, 0.05, 0.05, 0, 2.1, 0), W_), piece(cyl(0.04, 0.04, 2.2, 3, -0.49, 1.05, 0, true), W_)]),
    leaf: () => join([piece(quad([-0.5, 0.15, 0], [0.5, 0.15, 0], [0.5, 2.1, 0], [-0.5, 2.1, 0]), W_, WIRE_MESH), ...[0.15, 1.1, 2.1].map(y => piece(box(1, 0.05, 0.05, 0, y, 0), W_)), ...[-0.495, 0, 0.495].map(x => piece(box(0.01, 1.98, 0.05, x, 1.12, 0), W_)), piece(quad([-0.1, 1.2, 0.03], [0.02, 1.2, 0.03], [0.02, 1.7, 0.03], [-0.1, 1.7, 0.03]), 0xd8d3c4)]),
    flood: () => join([piece(cyl(0.3, 0.32, 0.8, 10, 0, 0.35, 0), 0x8f8c84, 21), piece(cyl(0.07, 0.13, 11.4, 8, 0, 6.2, 0, true), zinc), piece(box(2.4, 0.09, 0.09, 0, 11.75, 0), zinc), ...[-1.05, -0.4, 0.4, 1.05].flatMap(x => [piece(box(0.42, 0.34, 0.16, 0, 0, 0).rotateX(0.7).translate(x, 11.7, 0.18), 0x3b4043), piece(box(0.36, 0.28, 0.02, 0, 0, 0.09).rotateX(0.7).translate(x, 11.7, 0.18), 0xffe2b8, LAMP)])]),
    'flood far': () => join([piece(cyl(0.08, 0.13, 11.8, 4, 0, 5.9, 0, true), zinc), piece(box(2.4, 0.3, 0.2, 0, 11.7, 0.12), 0xb8a888, LAMP)]),
    curbstop: () => join([piece(low(1.8, 0.13, 0.17, 0, 0.065, 0), 0xa39f94, 21)]),
    heap: () => { const g = new THREE.CylinderGeometry(0.06, 1, 0.8, 16, 5, true).translate(0, 0.4, 0), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const y = P.getY(i), a = Math.atan2(P.getZ(i), P.getX(i)), k = 1 + (y < 0.75 ? 0.1 * Math.sin(a * 3 + 1) + 0.06 * Math.sin(a * 7 + y * 9) : 0) - 0.35 * Math.sin(y / 0.8 * Math.PI) * 0.35; P.setX(i, P.getX(i) * k); P.setZ(i, P.getZ(i) * k); P.setY(i, y * (1 + 0.05 * Math.sin(a * 5))); } g.computeVertexNormals(); return piece(g, W_); }, // one metre across the half
    bay: () => { const p = []; for (let r = 0; r < 3; r++) { const y = 0.3 + r * 0.6, k = r % 2 ? 0.8 : 0; for (let x = -3.2 + k; x < 3.1; x += 1.6) { const l = Math.min(1.58, 3.2 - x); p.push(piece(box(l, 0.585, 0.6, x + l / 2, y, -2.4), 0x9a968c, 21)); } for (const s of [-1, 1]) for (let z = -2.1 + k; z < 2.6; z += 1.6) { const l = Math.min(1.58, 2.7 - z); p.push(piece(box(0.6, 0.585, l, s * 2.9, y, z + l / 2), 0x9a968c, 21)); } } return join(p); }, // blocks of concrete, open to +z
    pipes: () => { const p = []; for (const [z, y] of [[-0.6, 0.35], [0, 0.35], [0.6, 0.35], [-0.3, 0.87], [0.3, 0.87], [0, 1.39]]) p.push(piece(cyl(0.29, 0.29, 6, 10, 0, 0, 0, true).rotateZ(Math.PI / 2).translate(0, y, z), W_), piece(cyl(0.25, 0.25, 5.98, 8, 0, 0, 0, false).rotateZ(Math.PI / 2).translate(0, y, z), 0x101112)); return join([...p, ...[-2, 2].map(x => piece(box(0.12, 0.08, 2, x, 0.03, 0), 0x86693f, WOOD))]); },
    reel: () => join([...[-0.5, 0.5].map(x => piece(cyl(0.85, 0.85, 0.07, 18, 0, 0, 0).rotateZ(Math.PI / 2).translate(x, 0.85, 0), 0x9a7b54, WOOD)), piece(cyl(0.6, 0.6, 0.95, 14, 0, 0, 0, true).rotateZ(Math.PI / 2).translate(0, 0.85, 0), 0x1c1d1e), piece(cyl(0.08, 0.08, 1.1, 6, 0, 0, 0).rotateZ(Math.PI / 2).translate(0, 0.85, 0), 0x55595b)]),
    jersey: () => { const Q = [[0.3, 0], [0.3, 0.08], [0.14, 0.33], [0.09, 0.82]], p = []; for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const [a, y] = Q[i], [b, v] = Q[i + 1]; p.push(piece(quad([-1.5 * s, y, a * s], [1.5 * s, y, a * s], [1.5 * s, v, b * s], [-1.5 * s, v, b * s]), 0xa8a498, 21)); } p.push(piece(quad([-1.5, 0.82, 0.09], [1.5, 0.82, 0.09], [1.5, 0.82, -0.09], [-1.5, 0.82, -0.09]), 0xa8a498, 21)); for (const s of [-1, 1]) p.push(piece(box(0.01, 0.8, 0.2, 1.495 * s, 0.41, 0), 0xa8a498, 21), piece(box(0.012, 0.1, 0.56, 1.494 * s, 0.05, 0), 0xa8a498, 21)); return join(p); },
    drums: () => { const p = []; for (const [x, z] of [[-0.42, -0.3], [0.22, -0.34], [-0.1, 0.28], [0.52, 0.26]]) p.push(piece(cyl(0.29, 0.29, 0.88, 12, x, 0.44, z), W_), ...[0.3, 0.6].map(y => piece(cyl(0.305, 0.305, 0.03, 12, x, y, z, true), W_))); return join(p); },
    mooring: () => join([piece(cyl(0.16, 0.2, 0.5, 10, 0, 0.25, 0, true), 0x25292b), piece(cyl(0.26, 0.2, 0.14, 10, 0, 0.55, 0), 0x25292b), piece(cyl(0.3, 0.3, 0.05, 10, 0, 0.02, 0), 0x25292b)]),
    parasol: () => join([piece(cyl(0.025, 0.025, 2.7, 6, 0.1, 1.35, 0, true), 0xcfcfcf), piece(new THREE.ConeGeometry(1.3, 0.5, 16, 1, true).translate(0.1, 2.75, 0), W_, 19), piece(cyl(1.3, 1.3, 0.2, 16, 0.1, 2.4, 0, true), W_, 19)]), // the one of the cart in props.js, which draws it; its pole stands 50 cm deep in the sand
    pallet: () => { const p = []; for (let i = 0; i < 4; i++) p.push(piece(box(1.1, 0.03, 1.0, 0, 0.13 + i * 0.16, 0.6), 0x9a7b54, WOOD), ...[-0.5, 0, 0.5].map(x => piece(box(0.09, 0.1, 1.0, x, 0.06 + i * 0.16, 0.6), 0x86693f, WOOD))); return join([...p, B(0xa8855a, WOOD, 0.95, 0.75, 0.85, 0, 1.0, 0.6)]); },
    crates: () => { const p = []; for (let i = 0; i < 3; i++) for (const row of [0, 1]) { const x = (i - 1) * 0.58, z = 0.2 + row * 0.3, y = 0.62 - row * 0.22; p.push(piece(box(0.52, 0.18, 0.34, x, y, z), 0x9a7b54, WOOD), ...[-0.17, 0, 0.17].flatMap(a => [-0.08, 0.08].map(b => piece(new THREE.IcosahedronGeometry(0.075, 0).translate(x + a, y + 0.11, z + b), [0xc46a1e, 0x4c7a34, 0xa8261e, 0xc9b23a, 0x5b7a2c, 0x8a3a5a][i * 2 + row])))); } for (const x of [-0.85, 0.85]) p.push(piece(strut([x, 0, 0.62], [x, 0.7, 0.1], 0.025, 4), 0x6d5638), piece(strut([x, 0, 0.12], [x, 0.7, 0.12], 0.025, 4), 0x6d5638)); return join(p); },
    cabinet: () => join([B(0x7d8a80, 0, 0.9, 1.2, 0.42, 0, 0.62, 0), piece(box(0.98, 0.05, 0.5, 0, 1.24, 0), 0x6f7b72), piece(box(0.012, 1.0, 0.01, 0, 0.65, -0.215), 0x39413c), piece(box(0.05, 0.14, 0.03, 0.1, 0.7, -0.22), 0x39413c)]),
    dumpster: () => { const p = [piece(quad([-1.75, 0.2, -0.65], [1.75, 0.2, -0.65], [1.75, 1.35, -0.65], [-1.75, 1.35, -0.65]).rotateY(Math.PI), W_, ROLL), piece(quad([-1.75, 0.2, -0.65], [1.75, 0.2, -0.65], [1.75, 1.2, -0.85], [-1.75, 1.2, -0.85]).scale(-1, 1, 1), W_, ROLL), piece(box(3.5, 0.06, 1.4, 0, 0.2, 0), W_), piece(box(3.6, 0.1, 0.08, 0, 1.2, -0.85), W_), piece(box(3.6, 0.1, 0.08, 0, 1.35, 0.66), W_)]; for (const x of [-1.75, 1.75]) p.push(piece(quad([x, 0.2, 0.65], [x, 0.2, -0.65], [x, 1.2, -0.85], [x, 1.35, 0.65]), W_)); p.push(piece(quad([-1.72, 1.24, -0.86], [0, 1.24, -0.86], [0, 1.42, 0.66], [-1.72, 1.42, 0.66]).scale(1, 1, 1), 0x1d2021), piece(quad([0.03, 1.24, -0.86], [1.72, 1.24, -0.86], [1.72, 1.42, 0.66], [0.03, 1.42, 0.66]), 0x1d2021)); for (const x of [-1.5, 1.5]) for (const z of [-0.5, 0.5]) p.push(piece(cyl(0.09, 0.09, 0.07, 8, 0, 0, 0).rotateZ(Math.PI / 2).translate(x, 0.09, z), 0x151515)); return join(p); },
  };
  return S;
}
const dish = p => { const g = new THREE.SphereGeometry(0.42, 10, 3, 0, 6.2832, 0, 0.75).translate(0, -0.42, 0).rotateX(Math.PI - 0.9).translate(0, 0.95, 0); return p(g); };

// The vertex shader of a material that expects instances, fed from the textures
const FETCH = `
uniform highp usampler2D uMesh; uniform highp sampler2D uPlace; uniform int uPalette; attribute uint aPiece;
vec3 iPos, iNor, iCol, iPaint; mat4 iMat; float iSeed, aPart; vec2 aFade;
vec3 octa(uint n) { vec2 f = vec2(n & 255u, (n >> 8) & 255u) / 127.0 - 1.0; vec3 v = vec3(f, 1.0 - abs(f.x) - abs(f.y)); float t = max(-v.z, 0.0); v.xy += vec2(v.x >= 0.0 ? -t : t, v.y >= 0.0 ? -t : t); return normalize(v); }
void fetchPiece() {
  int o = int(aPiece & 8191u), v = int(aPiece >> 13) * ${CH * 3} + gl_VertexID; uvec4 q = texelFetch(uMesh, ivec2(v & ${W - 1}, v / ${W}), 0);
  iPos = uintBitsToFloat(q.xyz); iNor = octa(q.w); aPart = float((q.w >> 16) & 255u); iCol = uintBitsToFloat(texelFetch(uMesh, ivec2(int(q.w >> 24), uPalette), 0).xyz);
  ivec2 k = ivec2((o & 255) * 4, o >> 8); vec4 a = texelFetch(uPlace, k, 0), b = texelFetch(uPlace, k + ivec2(1, 0), 0), c = texelFetch(uPlace, k + ivec2(2, 0), 0), d = texelFetch(uPlace, k + ivec2(3, 0), 0);
  float s = sin(a.w), t = cos(a.w); iMat = mat4(vec4(t * b.x, d.w * b.x, -s * b.x, 0.0), vec4(0.0, b.y, 0.0, 0.0), vec4(s * b.z, d.z * b.z, t * b.z, 0.0), vec4(a.xyz, 1.0)); // the climbs lean it along the slope, upright things stay upright
  iPaint = c.rgb + vec3(2.0 * b.w, 0.0, 0.0); iSeed = c.w; aFade = d.xy;
}
#define position iPos
#define normal iNor
#define color iCol
#define instanceMatrix iMat
#define instanceColor iPaint
`;
function pulled(mat, uniforms, name, more) {
  const old = mat.onBeforeCompile; mat.defines = { ...mat.defines, USE_INSTANCING: '', USE_INSTANCING_COLOR: '' };
  mat.onBeforeCompile = (s, r) => { old?.call(mat, s, r); Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('attribute float aPart;', '').replace('attribute vec2 aFade;', '').replace(/vSeed = fract\([^;]*;/, 'vSeed = iSeed;').replace('#include <common>', FETCH + '#include <common>').replace('#include <uv_vertex>', 'fetchPiece();\n#include <uv_vertex>');
    more?.(s); };
  mat.customProgramCacheKey = () => name; return mat;
}
// What the props material does not know yet
const streetGLSL = s => { s.fragmentShader = s.fragmentShader.replace('diffuseColor.rgb *= 1.0 - 0.32 * uWet;', `
  if (vPart == ${LENS}.0) { // as signal() of lanes.js
    float on = mod(vFlag, 2.0), at = mod(uTime + floor(vFlag * 0.5) - on * ${SECOND}.0, ${CYCLE}.0), go = on > 0.5 ? ${GO[1]}.0 : ${GO[0]}.0, now = at < go ? 0.0 : at < go + 3.0 ? 1.0 : 2.0, me = vColor.r < 0.5 ? 0.0 : vColor.g > 0.5 ? 1.0 : 2.0, lit = float(now == me);
    vec3 c = me < 0.5 ? vec3(0.08, 1.0, 0.45) : me < 1.5 ? vec3(1.0, 0.55, 0.06) : vec3(1.0, 0.07, 0.03); diffuseColor.rgb = c * 0.05; roughnessFactor = 0.25; totalEmissiveRadiance += c * lit * mix(2.2, 5.0, uNight) * (0.8 + 0.2 * bandIn(vM.x / 0.02, 0.5, px / 0.02));
  } else if (vPart == ${MAN}.0) {
    float on = mod(vFlag, 2.0), at = mod(uTime + floor(vFlag * 0.5) - on * ${SECOND}.0, ${CYCLE}.0), go = on > 0.5 ? ${GO[1]}.0 : ${GO[0]}.0; vec2 q = vec2(vM.x, vM.y - 0.2) / 0.17; diffuseColor.rgb = vec3(0.012); roughnessFactor = 0.3;
    bool walk = at < go - ${STILL}.0; float ink; if (walk) { float leg = abs(abs(q.x) - (0.1 - 0.4 * min(q.y + 0.1, 0.0))); ink = max(max(step(length(q - vec2(0.0, 0.62)), 0.16), step(abs(q.x), 0.14) * step(abs(q.y - 0.17), 0.27)), step(leg, 0.09) * step(q.y, -0.08) * step(-0.78, q.y)); }
    else { ink = step(max(abs(q.x), abs(q.y)), 0.62) * (1.0 - step(abs(q.y), 0.14) * step(abs(q.x), 0.46)); if (at < go) ink *= 0.35 + 0.65 * smoothstep(-0.3, 0.3, sin(at * 6.2832)); } // a man walking; a barred square to stay, breathing once a second before it stands
    totalEmissiveRadiance += (walk ? vec3(0.85, 0.95, 1.0) : vec3(1.0, 0.32, 0.05)) * ink * mix(1.4, 2.6, uNight);
  } else if (vPart == ${HALT}.0) {
    vec2 q = vec2(vM.x, vM.y - 2.3), t = q / vec2(0.62, 0.155) + 0.5; float ink = max(abs(t.x - 0.5), abs(t.y - 0.5)) < 0.5 ? textureGrad(uSigns, vec2(t.x * 0.25, 1.0 - (${(STOP >> 2) * 64}.0 + (1.0 - t.y) * 64.0) / 2240.0), vec2(fw.x / 0.62 * 0.25, 0.0), vec2(0.0, fw.y / 0.155 * 64.0 / 2240.0)).r : 0.0;
    float bar = step(abs(abs(q.y) - 0.17), 0.018) * step(abs(q.x), 0.2); diffuseColor.rgb = mix(vec3(0.36, 0.012, 0.01), vec3(0.75), max(ink, bar)); roughnessFactor = 0.5; totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.2;
  } else if (vPart == ${WIRE_MESH}.0) { vec2 q = vec2(vM.x + vM.y, vM.x - vM.y) / 0.075; vec2 w = vec2(px * 1.6 / 0.075); diffuseColor.a = 1.0 - bandIn(q.x, 0.86, w.x) * bandIn(q.y, 0.86, w.y);
  } else if (vPart == ${ROLL}.0) { // sheet steel in waves: slats across on a door, upright on a container
    bool boxy = vM.z * vM.z > 1.3 || abs(vM.x) > 5.9 || vM.y > 2.5 && ln.y > 0.5; float u = boxy ? (ln.x > 0.5 ? vM.z : vM.x) / 0.28 : vM.y / 0.11, w = fwidth(u), wave = mix(sin(u * 6.2832), 0.0, smoothstep(0.25, 0.7, w)), rust = noise2(vM.xy * 1.7 + vM.zz + vSeed * 40.0) * noise2(vM.xy * 6.0 + vSeed * 9.0);
    diffuseColor.rgb *= 0.86 + 0.16 * wave; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.065, 0.03), 0.75 * smoothstep(0.42, 0.62, rust) * step(0.25, vSeed)); roughnessFactor = 0.55;
  }
  diffuseColor.rgb *= 1.0 - 0.32 * uWet;`).replace('diffuseColor.a *= vFade;', 'diffuseColor.a *= vFade * smoothstep(1.6, 2.2, length(vViewPosition)); // a pole right in front of the lens would hide the hero').replace('(vec4(-vViewPosition, 0.0) * viewMatrix).y + cameraPosition.y', 'vM.y'); }; // the street light reaches up from the thing's own ground, not from the sea

// One draw: shapes { name: geometry() } into uMesh, then lists of things
function drawer(ctx, name, list, make, mat, depth, more) {
  const first = {}, count = {}, tris = {}, inks = [[0, 0, 0]], inkOf = new Map([['0,0,0', 0]]), verts = []; let v = 0;
  for (const k of list) { const g = make[k](), P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color.array, A = g.attributes.aPart.array, n = P.length / 3; first[k] = v / (CH * 3); count[k] = Math.ceil(n / (CH * 3)); tris[k] = n / 3; verts.push([P, N, C, A, n, v]); v += count[k] * CH * 3; g.dispose(); }
  const rows = Math.ceil(v / W), data = new Uint32Array(W * (rows + 1) * 4), f = new Float32Array(data.buffer);
  for (const [P, N, C, A, n, o] of verts) for (let i = 0; i < n; i++) { const c = [C[i * 3], C[i * 3 + 1], C[i * 3 + 2]], key = c.map(x => x.toFixed(4)).join(); let q = inkOf.get(key); if (q === undefined) { inkOf.set(key, q = inks.length); inks.push(c); if (q > 255) throw new Error('things.js: too many colours'); }
    const s = Math.abs(N[i * 3]) + Math.abs(N[i * 3 + 1]) + Math.abs(N[i * 3 + 2]) || 1; let a = N[i * 3] / s, b = N[i * 3 + 1] / s; if (N[i * 3 + 2] < 0) [a, b] = [(1 - Math.abs(b)) * (a >= 0 ? 1 : -1), (1 - Math.abs(a)) * (b >= 0 ? 1 : -1)]; const at = (o + i) * 4; f.set([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], at); data[at + 3] = (Math.round((a + 1) * 127) | Math.round((b + 1) * 127) << 8 | A[i] << 16 | q << 24) >>> 0; }
  inks.forEach((c, i) => f.set(c, (rows * W + i) * 4));
  const mesh_ = new THREE.DataTexture(data, W, rows + 1, THREE.RGBAIntegerFormat, THREE.UnsignedIntType); mesh_.internalFormat = 'RGBA32UI'; mesh_.needsUpdate = true;
  const place = new Float32Array(W * MAX / 256 * 4), spot = new THREE.DataTexture(place, W, MAX / 256, THREE.RGBAFormat, THREE.FloatType); spot.needsUpdate = true;
  const U = { uMesh: { value: mesh_ }, uPlace: { value: spot }, uPalette: { value: rows } }, g = new THREE.InstancedBufferGeometry(), ids = new THREE.InstancedBufferAttribute(new Uint32Array(PIECES), 1).setUsage(THREE.DynamicDrawUsage), rest = new Uint32Array(PIECES);
  g.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(CH * 3), 1)); g.setAttribute('aPiece', ids); g.instanceCount = 0; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); // position is only there to be counted
  const mesh = new THREE.Mesh(g, pulled(mat, U, name, more)); mesh.name = name; mesh.customDepthMaterial = pulled(depth, U, name + ' depth'); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = !!ctx.quality; mesh.layers.set(1); ctx.scene.add(mesh);
  let n = 0, a = 0, b = 0, shown = 0, dark = 0, tri = 0; mesh.onBeforeShadow = () => { g.instanceCount = dark; }; mesh.onAfterShadow = () => { g.instanceCount = shown; };
  return { mesh, first, count, tris,
    start() { n = a = b = tri = 0; },
    put(d, o, x, y, z, shape, r0, r1, casts) { if (n === MAX || a + b + count[shape] > PIECES) return -1; const q = n * 16; for (let k = 3; k < 16; k++) place[q + k] = d[o + k]; place[q] = x; place[q + 1] = y; place[q + 2] = z; place[q + 12] = r0; place[q + 13] = r1; const f = first[shape], m = count[shape], I = ids.array; if (casts) for (let k = 0; k < m; k++) I[a++] = n | f + k << 13; else for (let k = 0; k < m; k++) rest[b++] = n | f + k << 13; tri += tris[shape]; n++; return q; },
    end() { for (let k = 0; k < b; k++) ids.array[a + k] = rest[k]; dark = a; g.instanceCount = shown = a + b; ids.clearUpdateRanges(); ids.addUpdateRange(0, shown); ids.needsUpdate = true; spot.needsUpdate = true; mesh.visible = shown > 0; },
    place, stats: () => ({ things: n, pieces: shown, casting: dark, triangles: tri }) };
}

export function things(ctx, kit) {
  const S = shapes(kit), roof = { ...KIT, dish: () => kit.join([dish(g => kit.piece(g, 0xffffff)), kit.piece(kit.strut([0, 0, 0], [0, 0.95, 0], 0.03, 5), 0x6f7477), kit.piece(kit.strut([0, 0.95, 0], [0, 1.25, 0.4], 0.012, 3), 0x6f7477)]) };
  const mat = kit.material(ctx), street = drawer(ctx, 'things street', Object.keys(S), S, mat, mat.userData.depth, streetGLSL), top = drawer(ctx, 'things roof', Object.keys(roof), roof, kitMaterial(ctx), new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const tiles = new Map(), puffs = [], fog = kit.steam(ctx, puffs), reach = THINGS.map(k => REACH[k].map(v => v * (ctx.quality ? 1 : 0.6))), far = reach.map(([a, b = 0]) => Math.max(a, b)), O = ctx.origin, P = ctx.camera.position, at = new THREE.Vector3(Infinity, 0, 0); let dirty = false, ox = O.x, oz = O.z;
  const near = THINGS.map(k => [0, 1, 2].map(f => (S[`${k} ${f}`] ? `${k} ${f}` : k))), plain = THINGS.map(k => `${k} far`), shopRows = ctx.tileShops?.data;
  // ---- tiles come and go
  const world = ctx.world, key = t => `things ${t.i} ${t.j}`;
  // The real bus shelters and station entrances. Without them the streets are furnished all the same.
  const stops = [], doors = [], paths = [], data = new URL('../data/transit/', import.meta.url); let known = false, asked = 0;
  Promise.allSettled([Promise.all([import('./crossings.js'), again(new URL('../crossings.json', data)).then(r => r.json())]).then(([{ WALKWAYS }, { rows }]) => paths.push(...pathsOf(WALKWAYS, rows))),
    again(new URL('shelters.bin.gz', data)).then(async r => { if (!r.ok) throw new Error(r.status); stops.push(...await stopsOf(await r.arrayBuffer())); }),
    loadNet(new URL('net.bin.gz', data)).then(net => { for (const e of net.entrances) if (e.type !== 4) { const L = e.length + 3, n = Math.ceil(L / 1.5), R = Math.max(e.width / 2 + 0.8, 1.9); /* a lift cabin is 2.7 m square */ for (let k = 0; k <= n; k++) doors.push([e.x + Math.cos(e.yaw) * (k / n - 0.5) * L, e.z + Math.sin(e.yaw) * (k / n - 0.5) * L, R]); } })]).then(l => { for (const r of l) if (r.reason) console.error('things.js: a list is missing:', r.reason.message); known = true; });
  const inTile = (l, t) => l.filter(q => q[0] > t.x0 - 14 && q[0] < t.x0 + 526 && q[1] > t.z0 - 14 && q[1] < t.z0 + 526), waiting = []; world.on('added', t => { const rec = { t, n: 0, puffs: [] }; tiles.set(key(t), rec); waiting.push(rec); });
  const bare = (data, o) => shopRows && shopRows[(data[o + 10] | 0) * 4 + 2] < 115; // 0.45 of windows.js: this front has no awning
  function cloth(x, z, y0, y1) { // the height of an awning's cloth over (x, z), if somebody falls through it between y0 and y1; else -Infinity. Slope as in props.js
    for (const [ax, ay, az, c, s, half] of tiles.get(key({ i: Math.floor(x / 512), j: Math.floor(z / 512) }))?.awnings ?? []) { const dx = x - ax, dz = z - az, out = dx * s + dz * c, y = ay + 3.24 - out * 0.48; if (out > 0 && out < 1.4 && Math.abs(dx * c - dz * s) < half && y0 >= y && y1 < y) return y; }
    return -Infinity;
  }
  async function fetch_(rec) {
    const t = rec.t; let d; asked++; try { d = await world.ask('things', { i: t.i, j: t.j, blocked: inTile(doors, t), shelters: inTile(stops, t), paths }); } catch (e) { rec.tries = (rec.tries ?? 0) + 1; setTimeout(() => waiting.push(rec), [500, 2000, 8000][rec.tries - 1] ?? 30000); if (rec.tries === 4) console.info(`things.js: tile ${t.i}, ${t.j} stays bare for now (${e.message})`); return; } finally { asked--; } rec.done = true;
    if (!d || tiles.get(key(t)) !== rec) return; Object.assign(rec, d); rec.puffs = Array.from({ length: d.puffs.length / 4 }, (_, i) => ({ x: d.puffs[i * 4], y: d.puffs[i * 4 + 1], z: d.puffs[i * 4 + 2], size: d.puffs[i * 4 + 3], street: d.puffs[i * 4 + 3] > 0.3 })); puffs.push(...rec.puffs); ctx.addSolids(key(t), d.solids); dirty = true;
    rec.awnings = []; for (let i = 0, o = 0; i < d.n; i++, o += WIDE) if (d.kind[i] === KIND.awning && !bare(d.data, o)) rec.awnings.push([d.data[o] + t.x0, d.data[o + 1], d.data[o + 2] + t.z0, Math.cos(d.data[o + 3]), Math.sin(d.data[o + 3]), d.data[o + 4] / 2]);
  }
  world.on('dropped', t => { const rec = tiles.get(key(t)); if (!rec) return; tiles.delete(key(t)); for (const p of rec.puffs) puffs.splice(puffs.indexOf(p), 1); if (rec.n) ctx.dropSolids(key(t)); dirty = true; });
  // ---- street names: the nearest ones have a place on the sheet, drawn one a frame
  const sheet = mat.userData.signs, tall = sheet.image.height /* before props.js lets the canvas go */, card = document.createElement('canvas'), pen = card.getContext('2d'), stamp = new THREE.CanvasTexture(card), slot = new Map(), owner = new Int32Array(SLOTS).fill(-1), used = new Uint32Array(SLOTS), queue = [], to = new THREE.Vector3(); let turn = 1; card.width = 256; card.height = 64; stamp.format = THREE.RedFormat;
  const SHORT = { AVENUE: 'Ave', STREET: 'St', BOULEVARD: 'Blvd', PARKWAY: 'Pkwy', PLACE: 'Pl', ROAD: 'Rd', DRIVE: 'Dr', LANE: 'La', COURT: 'Ct', TERRACE: 'Ter', SQUARE: 'Sq' }, title = s => s.split(' ').map(w => SHORT[w] ?? (w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
  function write(text, i) { pen.fillStyle = '#000'; pen.fillRect(0, 0, 256, 64); pen.fillStyle = '#fff'; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.font = '700 44px Helvetica, Arial, sans-serif'; pen.fillText(text, 128, 34, 236); stamp.needsUpdate = true; ctx.renderer.copyTextureToTexture(stamp, sheet, null, to.set(i % 4 * 256, tall - ((i >> 2) + 1) * 64, 0)); }
  function cellOf(name) { let i = slot.get(name); if (i === undefined) { i = 0; for (let k = 1; k < SLOTS; k++) if (used[k] < used[i]) i = k; if (used[i] === turn) return 0; slot.delete(owner[i]); owner[i] = name; slot.set(name, i); queue.push(i); } used[i] = turn; return i; }
  // ---- the lists
  function refill() {
    turn++; street.start(); top.start(); fog.userData.refill(P); const X = P.x, Y = P.y, Z = P.z;
    for (const { t, n, kind, data } of tiles.values()) { if (!n || X < t.x0 - 720 || X > t.x0 + 1232 || Z < t.z0 - 720 || Z > t.z0 + 1232) continue; const px = X - t.x0, pz = Z - t.z0, tx = t.x0 - O.x, tz = t.z0 - O.z;
      for (let i = 0, o = 0; i < n; i++, o += WIDE) { const k = kind[i], x = data[o] - px, z = data[o + 2] - pz, R = far[k], h = x * x + z * z; if (h > R * R) continue; const y = data[o + 1] - Y, d = Math.sqrt(h + y * y); if (d > R) continue; const r = reach[k], full = d < r[0] || !r[1], D = k < ROOF ? street : top; if (full && d > r[0]) continue;
        if (k === KIND.awning && bare(data, o) || k === KIND.parasol && !sunny) continue;
        const q = D.put(data, o, data[o] + tx, data[o + 1], data[o + 2] + tz, full ? near[k][data[o + 7]] ?? THINGS[k] : plain[k], r[1] && full ? 1e6 : R * 0.8, r[1] && full ? 2e6 : R, d < (r[2] ?? 0)); if (q < 0) continue;
        if (k === KIND.name) { street.place[q + 9] = cellOf(data[o + 10]) / 64; street.place[q + 10] = 0; }
        else if (k === KIND.awning) { const c = CLOTH[(shopRows?.[(data[o + 10] | 0) * 4 + 1] ?? 0) % CLOTH.length]; street.place[q + 8] = c.r; street.place[q + 9] = c.g; street.place[q + 10] = c.b; }
      } }
    street.end(); top.end();
  }
  const CLOTH = [0x6b2c2a, 0x2c4636, 0x27374d, 0x8a6a33, 0x4a3247, 0x33383a, 0x7a4a2c].map(c => new THREE.Color(c)); let halt = false, took = 0, sunny = false;
  ctx.onUpdate(() => {
    if (ctx.graph && known) while (waiting.length) { const rec = waiting.shift(); if (tiles.get(key(rec.t)) === rec) { fetch_(rec); break; } } // one a frame, those left behind skipped. The job needs the street graph
    if (ox !== O.x || oz !== O.z) { ox = O.x; oz = O.z; dirty = true; } street.mesh.position.set(ox, 0, oz); top.mesh.position.set(ox, 0, oz); // so that the shaders see places near nought, however far out the scene is
    if (!halt) { halt = true; ctx.renderer.initTexture(sheet); write('STOP', STOP); } else if (queue.length) { const i = queue.shift(), n = ctx.graph?.names[owner[i]]; if (n) write(title(n), i); else if (!ctx.graph) queue.push(i); }
    if (sunny !== ctx.crowd?.when.beach > 0.25) { sunny = !sunny; dirty = true; }
    if (!dirty && at.distanceToSquared(P) < REFILL * REFILL) return; dirty = false; at.copy(P); const t0 = performance.now(); refill(); took = performance.now() - t0;
  });
  ctx.props = { tiles, cloth, late: (x, z) => { const r = ctx.graph && known && tiles.get(key({ i: Math.floor(x / 512), j: Math.floor(z / 512) })); return !!r && !r.done; }, /* its solids are still on their way */ lamps: t => tiles.get(key(t))?.lamps ?? null, stats: () => ({ street: street.stats(), roof: top.stats(), names: slot.size, took, waiting: waiting.length + asked }) };
}
