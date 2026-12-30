// The bodies of cars, trucks and buses, and of cyclists: shapes, material, lamps, springs, and what is drawn of them each frame.
// js/drive.js drives them. fleet(ctx, sim, rand) builds the meshes and returns { tick, draw }.
// Fifteen shapes share one mesh per level of detail: their triangles lie in one texture, and each instance reads those of its own shape.
import { inCone, send, viewCone } from './signals.js';
const NODE = typeof document === 'undefined'; // the checks in node read this file without three.js
const { UNIFORMS_GLSL, SKY_GLSL } = NODE ? {} : await import('./env.js');
const { addRim } = NODE ? {} : await import('./rim.js');

export const OFF = 1e5; // where a car waits that is off the map
export const DIMS = { // by type: length, width, height, acceleration, relative speed
  cab: [4.8, 1.86, 1.47, 2.3, 1.04], sedan: [4.8, 1.86, 1.47, 2.1, 1], suv: [4.9, 1.98, 1.78, 2, 1],
  van: [5.9, 2.06, 2.5, 1.7, 0.95], bus: [12, 2.55, 3.1, 1.2, 0.9],
};
// Doors on the kerb side: [rear, front] edge along the vehicle, how far out, height from and to.
const ARCH = 0.07; // metres of body left round a wheel, where a door ends
export const GATES = { cab: { at: [[-1.2, -0.25]], side: 0.93, y: [0.34, 1.38] }, bus: { at: [[4.5, 5.6], [-1.9, -0.44]], side: 1.27, y: [0.36, 2.66] }, artic: { at: [[7.5, 8.6], [1.1, 2.56]], side: 1.27, y: [0.36, 2.66] } };

// ---------------------------------------------------------------- shapes
// Local space: +z forward, y up, origin on the road under the middle of the car, -x its right.
// body: [z, bottom, top, half width] from nose to tail. cab: side panels between zb (belt line) and zt (roof line).
// parts: 0 painted body, 1 glass, 3 dark trim. hubs: front, rear, radius. lamp: head y0 y1, tail y0 y1, inner x of head and tail.
// add: [part, x, y, z, w, h, d, chamfer, coarsest level it is drawn at, tilt]. top: a load with a roof of its own [y, half width, z0, z1].
// sig: signature of the lamps (see lampsAt), rims: 0 five double spokes, 1 ten thin ones, 2 steel disc. livery: see liveryOn.
// Parts: 0 paint, 1 glass, 2 wheel with its spokes painted on, 3 dark trim, 4 roof lamp, 5 panels of a load, 6 light bar, 7 metal, 8 tyre, 9 rim, 10 caliper, 11 wiper.
const CAR = [[0, 0.86], [0.05, 0.95], [0.16, 0.985], [0.36, 1], [0.5, 0.996], [0.62, 0.982], [0.7, 0.996], [0.82, 0.978], [0.92, 0.94], [0.975, 0.88], [1, 0.72], [1, 0.4], [1, 0]]; // height share, share of the half width: the dent below 0.7 makes the shoulder line
const SLAB = [[0, 0.93], [0.05, 0.975], [0.16, 0.992], [0.36, 1], [0.5, 1], [0.62, 1], [0.7, 1], [0.82, 0.998], [0.92, 0.985], [0.975, 0.95], [1, 0.86], [1, 0.4], [1, 0]]; // vans, trucks, buses
const sedan = {
  body: [[2.4, 0.35, 0.64, 0.62], [2.34, 0.26, 0.745, 0.79], [2.14, 0.2, 0.825, 0.885], [1.6, 0.19, 0.89, 0.924], [0.95, 0.19, 0.945, 0.932], [-0.4, 0.19, 0.955, 0.93], [-1.6, 0.19, 0.985, 0.925], [-2.1, 0.22, 0.985, 0.885], [-2.33, 0.29, 0.95, 0.81], [-2.4, 0.39, 0.86, 0.72]],
  cab: { y0: 0.92, y1: 1.41, w0: 0.84, w1: 0.61, zb: [1.14, 0.78, -0.2, -0.3, -1.12, -1.88], zt: [0.24, 0.12, -0.24, -0.33, -0.92, -1.1], parts: [0, 1, 3, 1, 0], front: 1, rear: 1 },
  hubs: [1.47, -1.42, 0.335], lamp: [0.61, 0.725, 0.76, 0.89, 0.5, 0.42], doors: [0.86, -0.25, -1.2], inside: [0.05, 0.86, 0.5, 0.36, 2, 0.78], boot: true, sig: 0, rims: 0,
};
const truckCab = { body: [[3.72, 0.55, 1.18, 0.86], [3.62, 0.46, 1.36, 1.0], [3.3, 0.42, 1.49, 1.08], [2.8, 0.42, 1.55, 1.1], [1.8, 0.42, 1.56, 1.1], [1.7, 0.44, 1.55, 1.08]], side: SLAB,
  cab: { y0: 1.5, y1: 2.46, w0: 1.03, w1: 0.9, zb: [2.86, 2.62, 1.92, 1.72], zt: [2.36, 2.24, 1.92, 1.74], parts: [0, 1, 0], front: 1, rear: 0 }, inside: [2.06, 1, 1.12, 0.5, 1, 2.72], doors: [2.66, 1.84, 9] };
const slats = (n, f) => Array.from({ length: n }, (_, i) => f(i));
export const SHAPES = {
  sedan,
  cab: { ...sedan, sign: true, livery: 1, rims: 2, add: [[4, 0, 1.55, -0.3, 0.92, 0.13, 0.24, 0.05, 2]] },
  patrol: { ...sedan, livery: 5, rims: 2, add: [[6, 0, 1.53, -0.32, 1.12, 0.1, 0.28, 0.035, 2], [3, 0, 0.55, 2.43, 0.9, 0.34, 0.06, 0.02, 1]] },
  hatch: {
    body: [[2.08, 0.36, 0.62, 0.6], [2.0, 0.27, 0.74, 0.78], [1.78, 0.21, 0.84, 0.865], [1.35, 0.2, 0.92, 0.89], [0.85, 0.2, 0.97, 0.896], [-0.5, 0.2, 1.0, 0.895], [-1.5, 0.2, 1.03, 0.885], [-1.86, 0.24, 1.02, 0.85], [-2.02, 0.32, 0.98, 0.79], [-2.08, 0.42, 0.9, 0.73]],
    cab: { y0: 0.96, y1: 1.47, w0: 0.81, w1: 0.63, zb: [1.06, 0.72, -0.26, -0.36, -1.18, -1.3, -1.72, -1.98], zt: [0.24, 0.12, -0.29, -0.38, -1.12, -1.24, -1.5, -1.68], parts: [0, 1, 3, 1, 3, 1, 0], front: 1, rear: 1 },
    hubs: [1.3, -1.32, 0.325], lamp: [0.63, 0.7, 0.8, 0.96, 0.4, 0.5], doors: [0.78, -0.31, -1.2], inside: [0, 0.84, 0.53, 0.35, 2, 0.74], sig: 1, rims: 1,
  },
  crossover: {
    body: [[2.27, 0.42, 0.74, 0.64], [2.2, 0.32, 0.86, 0.82], [1.98, 0.27, 0.95, 0.905], [1.5, 0.26, 1.01, 0.935], [0.95, 0.26, 1.05, 0.94], [-0.6, 0.26, 1.08, 0.94], [-1.7, 0.26, 1.11, 0.925], [-2.08, 0.3, 1.1, 0.88], [-2.21, 0.37, 1.04, 0.81], [-2.27, 0.47, 0.96, 0.75]],
    cab: { y0: 1.03, y1: 1.6, w0: 0.855, w1: 0.665, zb: [1.12, 0.78, -0.2, -0.3, -1.16, -1.28, -1.8, -2.12], zt: [0.32, 0.2, -0.23, -0.33, -1.1, -1.22, -1.6, -1.8], parts: [0, 1, 3, 1, 3, 1, 0], front: 1, rear: 1 },
    hubs: [1.42, -1.38, 0.36], lamp: [0.76, 0.83, 0.86, 1.02, 0.42, 0.46], doors: [0.86, -0.25, -1.2], inside: [0.06, 0.88, 0.66, 0.37, 2, 0.8], sig: 2, rims: 0,
    add: [[7, 0.6, 1.66, -0.75, 0.035, 0.03, 1.6, 0.01, 1], [7, -0.6, 1.66, -0.75, 0.035, 0.03, 1.6, 0.01, 1]],
  },
  suv: {
    body: [[2.45, 0.44, 0.84, 0.74], [2.39, 0.34, 0.98, 0.88], [2.2, 0.28, 1.07, 0.96], [1.6, 0.27, 1.11, 0.985], [1.0, 0.27, 1.13, 0.99], [-0.6, 0.27, 1.14, 0.99], [-1.95, 0.27, 1.15, 0.98], [-2.32, 0.32, 1.14, 0.94], [-2.42, 0.4, 1.1, 0.89], [-2.45, 0.48, 1.04, 0.85]],
    cab: { y0: 1.1, y1: 1.76, w0: 0.91, w1: 0.76, zb: [1.14, 0.86, -0.18, -0.28, -1.15, -1.27, -2.0, -2.36], zt: [0.56, 0.42, -0.2, -0.3, -1.12, -1.24, -1.92, -2.16], parts: [0, 1, 3, 1, 3, 1, 0], front: 1, rear: 1 },
    hubs: [1.5, -1.5, 0.395], lamp: [0.8, 0.95, 0.84, 1.1, 0.52, 0.66], doors: [0.94, -0.23, -1.2], inside: [0.08, 0.9, 0.74, 0.38, 3, 0.82], sig: 3, rims: 1,
    add: [[7, 0.7, 1.83, -0.8, 0.04, 0.035, 2.2, 0.01, 1], [7, -0.7, 1.83, -0.8, 0.04, 0.035, 2.2, 0.01, 1]],
  },
  pickup: {
    body: [[2.8, 0.5, 0.9, 0.78], [2.74, 0.4, 1.04, 0.92], [2.55, 0.34, 1.13, 0.985], [1.9, 0.33, 1.17, 1.0], [1.3, 0.33, 1.18, 1.0], [-1.0, 0.33, 1.18, 1.0], [-2.4, 0.33, 1.2, 0.995], [-2.7, 0.38, 1.2, 0.97], [-2.78, 0.46, 1.18, 0.94], [-2.8, 0.52, 1.16, 0.92]],
    cab: { y0: 1.14, y1: 1.84, w0: 0.92, w1: 0.76, zb: [1.5, 1.2, 0.1, 0.0, -0.84, -1.12], zt: [0.88, 0.74, 0.07, -0.03, -0.8, -0.98], parts: [0, 1, 3, 1, 0], front: 1, rear: 1 }, bed: [-1.26, -2.7, 0.76],
    hubs: [1.86, -1.76, 0.41], lamp: [0.84, 1.0, 0.86, 1.12, 0.52, 0.76], doors: [1.28, 0.05, -0.9], inside: [0.42, 0.88, 0.78, 0.38, 2, 1.16], sig: 3, rims: 0, add: [[7, 0, 0.55, -2.88, 1.7, 0.16, 0.12, 0.03, 1]],
  },
  van: {
    body: [[2.95, 0.42, 0.86, 0.78], [2.88, 0.32, 1.02, 0.92], [2.65, 0.28, 1.15, 0.99], [2.2, 0.27, 1.24, 1.02], [1.0, 0.27, 1.28, 1.03], [-2.6, 0.27, 1.28, 1.03], [-2.9, 0.3, 1.28, 1.0], [-2.95, 0.36, 1.27, 0.97]], side: SLAB,
    cab: { y0: 1.22, y1: 2.43, w0: 1.005, w1: 0.87, zb: [2.35, 2.02, 1.12, 1.0, -2.94], zt: [1.42, 1.32, 1.08, 0.96, -2.88], parts: [0, 1, 0, 0], front: 1, rear: 0 },
    hubs: [1.98, -1.85, 0.36], lamp: [0.78, 0.99, 0.95, 1.3, 0.62, 0.84], doors: [1.9, 0.98, -0.5], inside: [1.42, 1, 0.92, 0.46, 1, 2.1], sig: 2, rims: 2,
  },
  step: { // the walk-in van of parcel firms: snub nose, upright windscreen, a box of sheet metal
    body: [[3.2, 0.5, 1.0, 0.82], [3.14, 0.42, 1.14, 0.95], [2.95, 0.38, 1.22, 1.03], [2.5, 0.37, 1.28, 1.08], [1.4, 0.37, 1.3, 1.09], [-3.0, 0.37, 1.3, 1.09], [-3.17, 0.4, 1.3, 1.07], [-3.2, 0.44, 1.29, 1.05]], side: SLAB,
    cab: { y0: 1.25, y1: 2.82, w0: 1.07, w1: 1.02, zb: [2.62, 2.42, 1.62, 1.5, -3.19], zt: [2.2, 2.08, 1.62, 1.5, -3.16], parts: [0, 1, 0, 0], front: 1, rear: 0 },
    hubs: [2.15, -1.95, 0.4], lamp: [0.8, 1.0, 1.0, 1.2, 0.62, 0.86], doors: [2.36, 1.52, 9], inside: [1.7, 1, 1.0, 0.5, 1, 2.4], sig: 4, rims: 2, livery: 8, add: [[5, 0, 1.62, -3.21, 1.7, 1.95, 0.05, 0.015, 1], [7, 0, 0.42, -3.28, 1.9, 0.08, 0.2, 0.02, 1]],
  },
  ambulance: {
    body: [[3.05, 0.44, 0.92, 0.78], [2.98, 0.34, 1.08, 0.93], [2.75, 0.3, 1.2, 1.0], [2.3, 0.29, 1.27, 1.03], [1.35, 0.29, 1.3, 1.03], [0.98, 0.3, 1.3, 1.02]], side: SLAB,
    cab: { y0: 1.24, y1: 2.24, w0: 1.0, w1: 0.86, zb: [2.46, 2.16, 1.3, 1.0], zt: [1.66, 1.52, 1.26, 1.0], parts: [0, 1, 0], front: 1, rear: 0 }, top: [2.78, 1.1, 0.98, -3.05],
    hubs: [2.1, -1.95, 0.38], lamp: [0.8, 1.0, 0.72, 1.0, 0.62, 0.84], doors: [2.04, 1.24, 9], inside: [1.55, 1, 0.94, 0.46, 1, 2.22], sig: 2, rims: 2, livery: 3,
    add: [[5, 0, 1.72, -1.03, 2.2, 2.12, 4.04, 0.05, 2], [5, 0, 0.53, 0.05, 2.12, 0.3, 1.9, 0.03, 1], [6, 0, 2.62, 1.04, 1.7, 0.16, 0.14, 0.03, 1], [6, 0, 2.62, -3.08, 1.7, 0.16, 0.08, 0.03, 1], [3, 0, 0.55, -3.12, 2.0, 0.1, 0.24, 0.02, 1], [3, 0, 0.72, -1.0, 1.7, 0.2, 3.9, 0, 1], [1, 0.42, 2.05, -3.055, 0.42, 0.44, 0.03, 0, 1], [1, -0.42, 2.05, -3.055, 0.42, 0.44, 0.03, 0, 1]],
  },
  truck: { ...truckCab, top: [3.34, 1.2, 1.5, -3.75], hubs: [2.66, -2.2, 0.47], lamp: [0.86, 1.08, 0.72, 0.88, 0.66, 0.8], sig: 4, rims: 2, livery: 7,
    add: [[5, 0, 2.16, -1.12, 2.4, 2.36, 5.24, 0.03, 2], [3, 0, 0.78, -0.95, 0.9, 0.24, 5.4, 0, 2], [3, 0, 0.68, -3.66, 2.3, 0.12, 0.12, 0.02, 1], [7, 1.0, 0.7, 0.6, 0.42, 0.46, 1.1, 0.12, 1], [7, -1.0, 0.7, 0.4, 0.42, 0.46, 0.8, 0.05, 1], [3, 0.9, 0.62, -2.85, 0.5, 0.56, 0.02, 0, 1], [3, -0.9, 0.62, -2.85, 0.5, 0.56, 0.02, 0, 1]] },
  tow: { ...truckCab, hubs: [2.66, -1.9, 0.47], lamp: [0.86, 1.08, 0.72, 0.88, 0.66, 0.8], sig: 4, rims: 2, livery: 6,
    add: [[5, 0, 1.12, -1.0, 2.3, 0.3, 5.0, 0.05, 2], [3, 0, 0.8, -0.9, 0.9, 0.26, 5.2, 0, 2], [7, 0, 1.75, 1.36, 2.1, 0.07, 0.07, 0, 2], [7, 0.98, 1.5, 1.36, 0.08, 0.56, 0.08, 0, 2], [7, -0.98, 1.5, 1.36, 0.08, 0.56, 0.08, 0, 2], [7, 0, 1.75, -1.5, 0.2, 0.22, 3.9, 0.03, 2, 0.2], [3, 0, 1.36, 0.3, 0.7, 0.3, 0.6, 0.04, 1], [7, 0, 0.52, -3.45, 1.5, 0.1, 0.12, 0.02, 1], [7, 0, 0.62, -3.1, 0.14, 0.1, 0.9, 0.02, 1], [6, 0, 2.57, 1.98, 1.3, 0.12, 0.26, 0.035, 2], [3, 0.9, 0.62, -2.55, 0.5, 0.56, 0.02, 0, 1], [3, -0.9, 0.62, -2.55, 0.5, 0.56, 0.02, 0, 1]] },
  engine: {
    body: [[4.3, 0.5, 1.36, 1.08], [4.24, 0.42, 1.42, 1.18], [4.05, 0.4, 1.43, 1.23], [3.0, 0.4, 1.43, 1.245], [1.3, 0.4, 1.43, 1.245], [1.2, 0.42, 1.43, 1.24]], side: SLAB,
    cab: { y0: 1.4, y1: 2.72, w0: 1.235, w1: 1.17, zb: [4.26, 3.98, 2.98, 2.86, 1.9, 1.22], zt: [4.08, 3.86, 2.98, 2.86, 1.9, 1.24], parts: [0, 1, 3, 1, 0], front: 1, rear: 0 }, top: [2.85, 1.22, 1.16, -4.3],
    hubs: [3.18, -2.5, 0.52], lamp: [0.78, 1.0, 0.9, 1.2, 0.66, 1.0], doors: [4.0, 2.92, 1.86], inside: [3.45, 1.1, 1.15, 0.6, 2, 3.95], sig: 4, rims: 2, livery: 4,
    add: [[0, 0, 1.75, -1.57, 2.44, 2.2, 5.46, 0.05, 2], [3, 0, 0.8, -1.4, 1.5, 0.4, 5.4, 0, 1], [6, 0, 2.86, 3.3, 1.9, 0.15, 0.34, 0.04, 2], [7, 0, 0.6, 4.42, 2.3, 0.26, 0.3, 0.06, 1], [7, 0, 0.56, -4.38, 2.2, 0.08, 0.3, 0.02, 1], [6, 0.95, 2.6, -4.32, 0.24, 0.16, 0.06, 0.02, 1], [6, -0.95, 2.6, -4.32, 0.24, 0.16, 0.06, 0.02, 1],
      [7, 0.72, 3.0, -1.6, 0.06, 0.1, 5.2, 0.01, 2], [7, 0.3, 3.0, -1.6, 0.06, 0.1, 5.2, 0.01, 2], ...slats(13, i => [7, 0.51, 3.0, 0.8 - i * 0.4, 0.4, 0.035, 0.035, 0, 1]), [3, -0.55, 2.94, -1.7, 0.9, 0.16, 4.2, 0.02, 1]],
  },
  bus: {
    body: [[6, 0.42, 1.2, 1.12], [5.93, 0.36, 1.22, 1.22], [5.7, 0.32, 1.22, 1.27], [0, 0.32, 1.22, 1.275], [-5.75, 0.32, 1.22, 1.27], [-5.95, 0.38, 1.22, 1.2], [-6, 0.45, 1.2, 1.12]], side: SLAB,
    cab: { y0: 1.2, y1: 2.98, w0: 1.265, w1: 1.2, zb: [5.97, 5.6, 4.5, 4.36, 2.9, 2.76, 1.3, 1.16, -0.3, -0.44, -1.9, -2.04, -3.5, -3.64, -4.9, -5.96], zt: [5.8, 5.5, 4.5, 4.36, 2.9, 2.76, 1.3, 1.16, -0.3, -0.44, -1.9, -2.04, -3.5, -3.64, -4.9, -5.9],
      parts: [0, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 0], front: 1, rear: 0, header: true },
    hubs: [3.7, -2.9, 0.48], lamp: [0.62, 0.84, 0.85, 1.1, 0.7, 0.86], doors: [9, 9, 9], inside: [4.6, 0.92, 1.05, 0.78, 11, 5.6], sig: 4, rims: 2, livery: 2, add: [[5, 0, 3.12, -1.6, 1.9, 0.22, 2.6, 0.06, 2], [3, 0, 1.75, -6.0, 1.9, 0.7, 0.06, 0.02, 1]],
  },
};
{ // The long bus: the front half of a bus, a bellows, and a second body that is pulled along behind it.
  const b = SHAPES.bus, up = 3, C = b.cab, n = 9; // panels of the front body
  const front = { ...b, add: [], body: [...b.body.slice(0, 3).map(([z, ...r]) => [z + up, ...r]), [5, 0.32, 1.22, 1.275], [1.0, 0.32, 1.22, 1.275], [0.62, 0.33, 1.22, 1.27]], cab: { ...C, zb: [...C.zb.slice(0, n).map(z => z + up), 2.56, 1.1, 0.62], zt: [...C.zt.slice(0, n).map(z => z + up), 2.56, 1.1, 0.62], parts: [...C.parts.slice(0, n), 1, 0] }, hubs: [6.7, 99, 0.48], open: 'back' };
  front.cab.zb[8] = front.cab.zt[8] = 2.7;
  const z = [-0.62, -1.0, -2.45, -2.59, -4.05, -4.19, -5.65, -5.79, -7.6, -8.96];
  const rear = { ...b, add: [], body: [[-0.62, 0.33, 1.22, 1.27], [-1.0, 0.32, 1.22, 1.275], [-4, 0.32, 1.22, 1.275], ...b.body.slice(-3).map(([z, ...r]) => [z - up, ...r])], cab: { ...C, zb: z, zt: [...z.slice(0, 9), -8.9], parts: [0, 1, 3, 1, 3, 1, 3, 1, 0], front: 0 }, hubs: [99, -5.4, 0.48], tail: true, open: 'front' };
  SHAPES.artic = { ...b, cab: { ...C, zb: [8.97, -8.96], zt: [8.8, -8.9] }, body: [[9, 0.42, 1.2, 1.12], ...Array(3).fill([4, 0.32, 1.22, 1.275]), [0, 0.32, 1.22, 1.275], [-9, 0.45, 1.2, 1.12]], sections: [front, rear], axles: [6.7, 0.1 - 1.9 + 1.9 + 1.9, -5.4], joint: 0,
    inside: [7.6, 0.92, 1.05, 0.78, 17, 8.6], add: [...slats(39, i => { const o = i % 6 < 3 ? 0 : 0.05, z = 0.6 - ((i / 3) | 0) * 0.1; return i % 3 < 2 ? [3, (i % 3 ? 1 : -1) * (1.2 - o), 1.68, z, 0.06, 2.6 - o, 0.09, 0, 1] : [3, 0, 2.95 - o, z, 2.4, 0.06, 0.09, 0, 1]; }), [3, 0, 0.36, 0, 2.3, 0.08, 1.26, 0, 1],  [5, 0, 3.12, 4.2, 1.9, 0.22, 2.4, 0.06, 2], [5, 0, 3.12, -5.6, 1.9, 0.22, 2.6, 0.06, 2], [3, 0, 1.75, -9.0, 1.9, 0.7, 0.06, 0.02, 1]] };
  SHAPES.artic.axles = [6.7, 0.6 + 1.0 - 3.2, -5.4]; // the second axle right behind the joint
}
for (const s of Object.values(SHAPES)) { s.axles ??= s.hubs.slice(0, 2); s.half = s.body[0][0]; s.wide = Math.max(...s.body.map(b => b[3]), s.top?.[1] ?? 0); s.hood = s.joint === undefined; }

// Which of them drive as what. share: out of one, within the type.
const BODIES = { cab: [['cab', 1]], sedan: [['sedan', 0.7], ['hatch', 0.27], ['patrol', 0.03]], suv: [['crossover', 0.46], ['suv', 0.32], ['pickup', 0.22]], van: [['van', 0.5], ['step', 0.43], ['ambulance', 0.07]], truck: [['truck', 0.7], ['tow', 0.12], ['engine', 0.18]], bus: [['bus', 0.75], ['artic', 0.25]] };
export const bodyFor = (kind, u) => { let i = 0; const L = BODIES[kind]; while (i < L.length - 1 && (u -= L[i][1]) >= 0) i++; return L[i][0]; };
export const sizeOf = body => { const s = SHAPES[body]; return [s.half * 2, s.wide * 2]; };

// The roof of the near model, x and k (front to back) from edge to edge. roofTop: its height at x, z in the car's own space, for whoever stands on it.
const ROOF_X = [-1, -0.95, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 0.95, 1], ROOF_Z = [0, 0.03, 0.12, 0.3, 0.5, 0.7, 0.88, 0.97, 1], CROWN = 0.05;
const crown = (x, k) => CROWN * Math.sqrt(1 - x ** 4) * Math.sqrt(1 - (2 * k - 1) ** 6), bowOf = (header, x) => (header ? 0.05 : 0.1) * (1 - x * x);
const between = (list, v, f) => { let i = 1; while (i < list.length - 1 && v > list[i]) i++; const u = (v - list[i - 1]) / (list[i] - list[i - 1]); return f(list[i - 1]) * (1 - u) + f(list[i]) * u; }; // flat facets, as drawn
function roofTop({ top, sections, add, cab: { y1, w1, zt, header } }, x, z) { // beyond the edge: the height of the edge
  if (top) return top[0]; // a load is the highest part, and level
  let unit = 0; if (header) for (const [p, bx, y, bz, w, h, d, e] of add) { const m = Math.min(w / 2 - Math.abs(x - bx), d / 2 - Math.abs(z - bz)); if (p === 5 && m > 0) unit = y + h / 2 - Math.max(0, e - m); } // the cooling unit of a bus
  if (unit) return unit;
  if (sections) return roofTop(sections[z > 0 ? 0 : 1], x, z);
  const u = Math.max(-1, Math.min(1, x / w1)), b = 0.7 * between(ROOF_X, u, q => bowOf(header, q)), z0 = zt[0] + b, z1 = zt[zt.length - 1] - b, k = Math.max(0, Math.min(1, (z - z0) / (z1 - z0)));
  return y1 + between(ROOF_X, u, q => between(ROOF_Z, k, w => crown(q, w)));
}
export const roofOver = body => SHAPES[body].top?.[0] ?? SHAPES[body].cab.y1 + CROWN; // its highest point over the road

// Collects triangles with their part and turns them into arrays with smooth normals.
function builder() {
  const V = [], N = [], A = [], P = [];
  const tri = (a, b, c, p, ref) => { // wound to face away from ref
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    let x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; const l = Math.hypot(x, y, z);
    if (l < 1e-7) return;
    const out = x * ((a[0] + b[0] + c[0]) / 3 - ref[0]) + y * ((a[1] + b[1] + c[1]) / 3 - ref[1]) + z * ((a[2] + b[2] + c[2]) / 3 - ref[2]) >= 0, k = (out ? 1 : -1) / l;
    if (out) V.push(...a, ...b, ...c); else V.push(...a, ...c, ...b);
    N.push(x * k, y * k, z * k); A.push(l); P.push(p);
  };
  const quad = (a, b, c, d, p, ref) => { tri(a, b, c, p, ref); tri(a, c, d, p, ref); };
  const box = (x, y, z, w, h, d, p) => {
    const o = [x, y, z], at = (i, j, k) => [x + i * w / 2, y + j * h / 2, z + k * d / 2];
    for (const s of [-1, 1]) {
      quad(at(s, -1, -1), at(s, 1, -1), at(s, 1, 1), at(s, -1, 1), p, o);
      quad(at(-1, s, -1), at(1, s, -1), at(1, s, 1), at(-1, s, 1), p, o);
      quad(at(-1, -1, s), at(1, -1, s), at(1, 1, s), at(-1, 1, s), p, o);
    }
  };
  // A box with chamfered edges, tilted nose down by t radians about x.
  const slab = (x, y, z, w, h, d, p, e = 0, t = 0) => {
    const o = [x, y, z], c = Math.cos(t), s = Math.sin(t), H = [w / 2, h / 2, d / 2];
    const at = q => [x + q[0], y + q[1] * c - q[2] * s, z + q[1] * s + q[2] * c];
    const face = (a, b, k, sa, sb, sk, ea, eb, ek) => { const q = [0, 0, 0]; q[a] = sa * (H[a] - ea); q[b] = sb * (H[b] - eb); q[k] = sk * (H[k] - ek); return at(q); };
    for (let k = 0; k < 3; k++) { const a = (k + 1) % 3, b = (k + 2) % 3;
      for (const u of [-1, 1]) {
        quad(face(a, b, k, -1, -1, u, e, e, 0), face(a, b, k, 1, -1, u, e, e, 0), face(a, b, k, 1, 1, u, e, e, 0), face(a, b, k, -1, 1, u, e, e, 0), p, o);
        if (e) for (const v of [-1, 1]) quad(face(a, b, k, u, -1, v, 0, e, e), face(a, b, k, u, 1, v, 0, e, e), face(a, b, k, u, 1, v, e, e, 0), face(a, b, k, u, -1, v, e, e, 0), p, o);
        if (e && k === 0) for (const v of [-1, 1]) for (const r of [-1, 1]) tri(face(a, b, k, u, v, r, 0, e, e), face(a, b, k, u, v, r, e, 0, e), face(a, b, k, u, v, r, e, e, 0), p, o);
      }
    }
  };
  // Smooth normals across edges under 40 degrees, wherever triangles of one part meet at a point.
  const done = () => {
    const n = V.length / 3, size = 1 << (32 - Math.clz32(n * 2)), head = new Int32Array(size).fill(-1), next = new Int32Array(n), K = new Float64Array(n), nor = new Float32Array(n * 3), part = new Float32Array(n);
    const slot = k => Math.imul(k % 4294967291, 0x9e3779b1) >>> (32 - Math.log2(size));
    for (let i = 0; i < n; i++) { const o = i * 3; K[i] = (((Math.round(V[o] * 500) + 4096) * 8192 + Math.round(V[o + 1] * 500) + 4096) * 16384 + Math.round(V[o + 2] * 500) + 8192) * 16 + P[(i / 3) | 0]; const h = slot(K[i]); next[i] = head[h]; head[h] = i; }
    for (let i = 0; i < n; i++) {
      const t = ((i / 3) | 0) * 3; let x = 0, y = 0, z = 0; part[i] = P[t / 3];
      for (let j = head[slot(K[i])]; j >= 0; j = next[j]) if (K[j] === K[i]) { const q = ((j / 3) | 0) * 3, a = A[q / 3]; if (N[q] * N[t] + N[q + 1] * N[t + 1] + N[q + 2] * N[t + 2] > 0.766) { x += N[q] * a; y += N[q + 1] * a; z += N[q + 2] * a; } }
      const l = Math.hypot(x, y, z) || 1; nor[i * 3] = x / l; nor[i * 3 + 1] = y / l; nor[i * 3 + 2] = z / l;
    }
    return { pos: V, nor, part, n };
  };
  const build = THREE => { const { nor, part } = done(), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); return g; };
  return { tri, quad, box, slab, done, build };
}
const lay = (b, spec, level) => { if (spec.joint !== undefined && level > 1) b.box(0, 1.66, 0, 2.42, 2.58, 1.26, 3); for (const [p, x, y, z, w, h, d, e, far, t] of spec.add ?? []) if (level <= far) b.slab(x, y, z, w, h, d, p, level < 2 ? e : 0, t); };

// From 26 m on. level: 2 the whole outline, 3 fewer stations, 4 boxes.
function farShell(b, spec, level) {
  const { tri, quad, box } = b, low = level > 2, B = spec.body, last = B.length - 1, { y0, y1, w0, w1, zb, zt, parts, front, rear, header } = spec.cab, m = zb.length - 1, half = B[0][0];
  if (level > 3) {
    const [y, w] = [B[last >> 1][2], spec.wide]; box(0, (y + 0.24) / 2, (half + B[last][0]) / 2, w * 2, y - 0.24, half - B[last][0], 0);
    if (spec.top) { const [ty, tw, a, c] = spec.top; box(0, (ty + y - 0.3) / 2, (a + c) / 2, tw * 2, ty - y + 0.3, a - c, spec.livery === 4 ? 0 : 5); }
    const z0 = (zb[0] + zt[0]) / 2, z1 = (zb[m] + zt[m]) / 2; box(0, (y + y1) / 2 - 0.05, (z0 + z1) / 2, (w0 + w1) * 0.98, y1 - y - 0.06, z0 - z1, 1); box(0, y1 - 0.02, (zt[0] + zt[m]) / 2, w1 * 2, 0.1, zt[0] - zt[m], 0);
    return;
  }
  // Body: half cross-sections joined nose to tail, both sides, plus end caps.
  const body = low ? B.filter((_, i) => i === 0 || i === 2 || i === last - 2 || i === last || (i === 4 && last > 6)) : B, open = spec.bed && level < 3 ? spec.bed : null;
  const ring = ([z, a, c, w]) => [[0.84 * w, a, z], [w, a + (c - a) * 0.3, z], [w, a + (c - a) * 0.62, z], [0.965 * w, c - 0.07, z], [0.86 * w, c, z], [0, c + 0.025, z]].filter((_, i) => !low || (i !== 1 && i !== 3));
  const flip = (p, s) => [p[0] * s, p[1], p[2]];
  for (const s of [-1, 1]) body.forEach((st, j) => {
    const r = ring(st), y = (st[1] + st[2]) / 2;
    if (j) {
      const o = body[j - 1], q = ring(o), ref = [0, (y + (o[1] + o[2]) / 2) / 2, (st[0] + o[0]) / 2];
      for (let i = 1; i < r.length; i++) quad(flip(q[i - 1], s), flip(q[i], s), flip(r[i], s), flip(r[i - 1], s), 0, ref);
    }
    if (j === 0 || j === body.length - 1) for (let i = 1; i < r.length; i++) tri([0, st[1], st[0]], flip(r[i - 1], s), flip(r[i], s), 0, [0, y, (half + B[last][0]) / 2]);
  });
  if (open) box(0, B[5][2] + 0.03, (open[0] + open[1]) / 2, B[5][3] * 1.6, 0.02, open[0] - open[1], 3); // ponytail: the bed is a dark lid from here
  const ref = [0, (y0 + y1) / 2, (zb[0] + zb[m]) / 2], yc = y1 + 0.045;
  const at = (s, i, k) => [s * (w0 + (w1 - w0) * k), y0 + (y1 - y0) * k, zb[i] + (zt[i] - zb[i]) * k]; // k: 0 belt, 1 roof
  for (const s of [-1, 1]) for (let i = 0; i < m; i++) {
    const r2 = [0, ref[1], (zb[i] + zb[i + 1]) / 2], k = parts[i] ? (header ? 0.84 : 0.94) : 1; // painted strip above the windows
    quad(at(s, i, 0), at(s, i, k), at(s, i + 1, k), at(s, i + 1, 0), parts[i], r2);
    if (k < 1) quad(at(s, i, k), at(s, i, 1), at(s, i + 1, 1), at(s, i + 1, k), 0, r2);
  }
  for (const [i, p] of [[0, front], [m, rear]]) {
    const k = header && p ? 0.8 : 1;
    quad(at(-1, i, 0), at(1, i, 0), at(1, i, k), at(-1, i, k), p, ref);
    if (k < 1) quad(at(-1, i, k), at(1, i, k), at(1, i, 1), at(-1, i, 1), 3, ref);
  }
  const zr = [zt[0], zt[0] - 0.16, zt[m] + 0.16, zt[m]], wc = w1 * 0.8;
  for (const s of [-1, 1]) quad([s * w1, y1, zr[0]], [s * wc, yc, zr[1]], [s * wc, yc, zr[2]], [s * w1, y1, zr[3]], 0, ref);
  for (const [i, j] of [[0, 1], [3, 2]]) quad([-w1, y1, zr[i]], [w1, y1, zr[i]], [wc, yc, zr[j]], [-wc, yc, zr[j]], 0, ref);
  quad([-wc, yc, zr[1]], [wc, yc, zr[1]], [wc, yc, zr[2]], [-wc, yc, zr[2]], 0, ref);
  const wide = Math.max(...B.map(b => b[3])); box(0, B[last >> 1][1] + 0.06, (half + B[last][0]) / 2, wide * 1.6, 0.14, (half - B[last][0]) * 0.94, 3); // floor
  if (!low) for (const s of [-1, 1]) box(s * (w0 + 0.15), y0 + 0.13, zb[1] - 0.02, 0.2, header ? 0.34 : 0.13, 0.1, 3); // mirrors
}

const mix = (a, b, k) => a + (b - a) * k;
function bodySide(spec) {
  const B = spec.body;
  // Body section at z: [bottom, top, half width], smooth through the stations of the plain model (monotone cubic).
  const slope = (i, c) => { if (!i || i === B.length - 1) return 0; const a = (B[i][c] - B[i - 1][c]) / (B[i][0] - B[i - 1][0]), b = (B[i + 1][c] - B[i][c]) / (B[i + 1][0] - B[i][0]); return a * b <= 0 ? 0 : (2 * a * b) / (a + b); };
  const section = z => {
    let i = 0; while (i < B.length - 2 && z < B[i + 1][0]) i++;
    const h = B[i + 1][0] - B[i][0], k = Math.min(1, Math.max(0, (z - B[i][0]) / h));
    return [1, 2, 3].map(c => { const a = B[i][c], b = B[i + 1][c], end = i === 0 || i === B.length - 2; return end && c === 1 ? (i ? a : b) : end ? mix(a, b, i ? 1 - Math.sqrt(1 - (1 - (1 - k)) ** 2) : Math.sqrt(1 - (1 - k) ** 2)) // round off nose and tail
      : (2 * k ** 3 - 3 * k * k + 1) * a + (k ** 3 - 2 * k * k + k) * h * slope(i, c) + (3 * k * k - 2 * k ** 3) * b + (k ** 3 - k * k) * h * slope(i + 1, c); });
  };
  const side = spec.side ?? CAR;
  const across = k => { for (let i = 1; i < 11; i++) if (k <= side[i][0]) return mix(side[i - 1][1], side[i][1], (k - side[i - 1][0]) / (side[i][0] - side[i - 1][0])); return side[10][1]; };
  return { section, side, across };
}

// The same car for people who stand next to it: rounded sides with a shoulder line, open wheel arches, bumpers, curved glass in
// frames, mirrors, handles and plates. Same outline as the model above, so that one can fade into the other.
// fine: also the gaps round doors, bonnet and boot as real grooves, wipers, exhaust, a windscreen trough.
const GAP = 0.0035, DEEP = 0.011;
function nearShell(b, spec, fine) {
  if (spec.sections) { for (const s of spec.sections) nearShell(b, s, fine); return; }
  const { tri, quad, box, slab } = b, B = spec.body, F = B[0][0], T = B.at(-1)[0], midZ = (F + T) / 2, [hf, hr, R] = spec.hubs, Ra = R + 0.06, wide = Math.max(...B.map(b => b[3])), { section, side, across } = bodySide(spec);
  const { y0, y1, w0, w1, zb, zt, parts, front, rear, header } = spec.cab, m = zb.length - 1, my = (y0 + y1) / 2, blunt = !!spec.top || spec.livery === 6 || spec.sections || T > -2; // blunt: a cab with something behind it
  const soft = k => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };
  const arch = z => { for (const h of [hf, hr]) if (Math.abs(z - h) < Ra) return R + Math.sqrt(Ra * Ra - (z - h) ** 2); return 0; };
  const doors = fine ? spec.doors.filter(d => Math.abs(d) < 8) : [], shut = new Set(), cut = [], lid0 = zb[0] + 0.03, lid1 = F - 0.24, boot0 = zb[m] - 0.05, boot1 = T + 0.2, hood = fine && lid1 - lid0 > 0.3, boot = fine && spec.boot;
  const groove = (list, at) => { list.push(at + 2.4 * GAP, at + GAP, at - GAP, at - 2.4 * GAP); shut.add(at + GAP); shut.add(at - GAP); };
  // Rows from sill to the middle of the roof of the body. id: where the row stands in the plain list; gap: which groove it is the bottom of.
  const rows = side.map(([k, x], i) => ({ k, x, i }));
  if (fine) {
    const w = 0.735, put = (at, list) => rows.splice(rows.findIndex(r => r.i === at) + 1, 0, ...list);
    if (hood || boot) { rows.find(r => r.i === 10).x = side[10][1]; put(10, [[0.012, 0], [0.005, 1], [-0.005, 1], [-0.012, 0]].map(([d, g]) => ({ k: 1, x: Math.min(w, side[10][1] - 0.02) + d, i: 10.5, gap: g ? 'lid' : '' }))); }
    if (doors.length) put(2, [[-0.012, 0], [-0.005, 1], [0.005, 1], [0.012, 0]].map(([d, g]) => ({ k: 0.2 + d, x: across(0.2 + d), i: 2.5, gap: g ? 'sill' : '' })));
  }
  const doorSpan = doors.length ? [Math.max(...doors), Math.min(...doors)] : [0, 0], sunk = (z, r) => {
    if (r.gap === 'lid') return (hood && z > lid0 && z < lid1) || (boot && z < boot0 && z > boot1);
    if (r.gap === 'sill') return doors.length > 1 && z < doorSpan[0] && z > doorSpan[1];
    if (!shut.has(z)) return false;
    return cut.includes(Math.round(z * 1e4)) ? r.i > 10 && r.x < 0.735 : r.i > 2.4 && r.i < 9;
  };
  const inBed = (z, i) => spec.bed && z < spec.bed[0] && z > spec.bed[1] && i > 9;
  const column = (z, s) => {
    const [a0, a1, w] = section(z), a = arch(z), low = a > a0 ? (a - a0) / (a1 - a0) : 0, end = blunt && z < midZ ? 0 : 1 - soft(Math.min(F - z, z - T) / 0.4), way = z > midZ ? 1 : -1;
    return rows.map(r => {
      const { k, i } = r, x = r.x, n = i < 10 ? Math.max(k, Math.min(0.97, low + 0.012 * i)) : k, flare = low ? 0.022 * (1 - soft((n - low) * 6)) : 0, deep = sunk(z, r) ? DEEP : 0;
      if (inBed(z, i)) return [s * (i > 11 ? 0 : 0.85 * w), i === 10 ? a1 : spec.bed[2], z];
      return [s * ((i < 10 ? across(n) : x) * w + flare - (i < 10 ? deep : 0)), mix(a0, a1, n) + (i > 9 ? 0.025 * (1 - x * x) : 0) - (i > 9 ? deep : 0), z + way * 0.05 * end * (soft(n * 12) - soft((n - 0.48) * 14))]; // bumpers stand out
    });
  };
  let zs = [F, T];
  for (const h of [hf, hr]) if (h < 90) for (let i = 0; i <= 14; i++) zs.push(h + (Ra - 1e-4) * Math.cos((i / 14) * Math.PI), ...(i % 14 ? [] : [h + Ra * (i ? -1.002 : 1.002)]));
  for (const e of [0.01, 0.03, 0.07, 0.13, 0.22, 0.34]) { zs.push(F - e); if (!blunt) zs.push(T + e); }
  const grooves = []; for (const d of doors) if (d < F && d > T) groove(grooves, d);
  if (hood) { groove(grooves, lid1); cut.push(Math.round((lid1 + GAP) * 1e4), Math.round((lid1 - GAP) * 1e4)); }
  if (spec.bed) grooves.push(spec.bed[0], spec.bed[0] - 1e-4, spec.bed[1], spec.bed[1] + 1e-4);
  zs = zs.filter(z => grooves.every(g => Math.abs(g - z) > 0.012)).concat(grooves);
  for (let z = F, d = (F - T) / Math.max(4, Math.round((F - T) / 0.34)); z > T; z -= d) if (zs.every(q => Math.abs(q - z) > 0.09)) zs.push(z);
  zs.sort((a, b) => b - a);
  for (const s of [-1, 1]) {
    const cols = zs.map(z => column(z, s));
    for (let j = 1; j < cols.length; j++) {
      const p = cols[j - 1], q = cols[j], z = zs[j], [a0, a1] = section(z), near = Math.abs(z - midZ) > (F - T) / 2 - 0.4, ref = [0, (a0 + a1) / 2, midZ + ((z + zs[j - 1]) / 2 - midZ) * (near && !blunt ? 0.85 : 1)];
      const wall = spec.bed && (Math.abs(z - spec.bed[0]) < 2e-4 || Math.abs(zs[j - 1] - spec.bed[1]) < 2e-4) && zs[j - 1] - z < 2e-4;
      for (let i = 1; i < p.length; i++) {
        const r = rows[i]; if (r.i > 9 && z > (spec.open === 'back' ? -99 : zb[m] + 0.12) && zs[j - 1] < (spec.open === 'front' ? 99 : zb[0] - 0.12)) continue; // under the glass house: a rider would see it
        const hollow = inBed(z, r.i) || wall, gap = sunk(z, r) && sunk(zs[j - 1], rows[i - 1]) && (shut.has(z) ? shut.has(zs[j - 1]) : r.gap && rows[i - 1].gap);
        quad(p[i - 1], p[i], q[i], q[i - 1], gap || (hollow && r.i > 10) ? 3 : 0, wall && r.i > 9 ? [0, a1, z + (z > (spec.bed[0] + spec.bed[1]) / 2 ? 5 : -5)] : hollow && r.i === 11 ? [s * 9, a1, z] : hollow && r.i === 12 ? [0, 0, z] : ref);
      }
      const a = arch(z), c = arch(zs[j - 1]);
      if (a && c) { // the well behind the arch
        const h = Math.abs(z - hf) < Ra + 0.01 ? hf : hr, inX = s * (wide - 0.34), P = [inX, c, zs[j - 1]], Q = [inX, a, z], o = [inX, R, h];
        quad(p[0], P, Q, q[0], 3, [P[0], R + (a - R + 0.05) * 9, h + (z - h) * 9]);
        tri(o, P, Q, 3, [0, R, h]);
      }
    }
    for (const e of [cols[0], cols.at(-1)]) if (spec.open !== (e === cols[0] ? 'front' : 'back')) { // nose and tail, in rows across so that the bumper runs the full width
      const plain = e.filter((_, i) => Number.isInteger(rows[i].i)), out = plain[0][2] > midZ ? 1 : -1, bow = blunt && out < 0 ? 0 : 0.05, at = (i, k) => [plain[i][0] * k, plain[i][1] + (i > 9 ? 0.013 * (1 - k * k) : 0), plain[i][2] + (i > 9 ? 0 : out * bow * (1 - k * k))];
      for (let i = 1; i < 11; i++) for (const [a, c] of [[1, 0.85], [0.85, 0.6], [0.6, 0.3], [0.3, 0]]) quad(at(i - 1, a), at(i, a), at(i, c), at(i - 1, c), 0, [0, (plain[i][1] + plain[i - 1][1]) / 2, midZ]);
    }
  }
  // Glass house: panes sit in dark frames, a little behind the paint, and bow outwards.
  const pane = (s, z, k, sunk = 0) => { let i = 0; while (i < m - 1 && z > i + 1) i++; const f = z - i; return [s * (mix(w0, w1, k) + 0.022 * Math.sin(Math.PI * k) - sunk), mix(y0, y1, k), mix(mix(zb[i], zb[i + 1], f), mix(zt[i], zt[i + 1], f), k)]; };
  const glassTop = header ? 0.84 : 0.94, K = [0, 0.05 * glassTop, 0.31, 0.62, 0.95 * glassTop, glassTop, 1]; // everything meets at the same heights
  for (const s of [-1, 1]) for (let i = 0; i < m; i++) {
    const ref = [0, my, (zb[i] + zb[i + 1]) / 2], u = 0.03 / Math.max(0.08, zb[i] - zb[i + 1]);
    const strip = (a, b, n, p, d0 = 0, d1 = 0) => quad(pane(s, a, K[n - 1], d0), pane(s, a, K[n], d0), pane(s, b, K[n], d1), pane(s, b, K[n - 1], d1), p, ref);
    for (let n = 1; n < K.length; n++) {
      if (n === 6 || parts[i] !== 1) { strip(i, i + 1, n, n === 6 ? 0 : parts[i]); continue; }
      strip(i, i + u, n, 3, 0, 0.012); strip(i + 1 - u, i + 1, n, 3, 0.012, 0); strip(i + u, i + 1 - u, n, n === 1 || n === 5 ? 3 : 1, 0.012, 0.012);
    }
  }
  const X = ROOF_X, bow = x => bowOf(header, x);
  for (const [i, p] of [[0, front], [m, rear]]) if (spec.open !== (i ? 'back' : 'front')) { // windscreen and rear window
    const out = i ? -1 : 1, at = (x, k) => [x * (mix(w0, w1, k) + 0.022 * Math.sin(Math.PI * k)), mix(y0, y1, k), mix(zb[i], zt[i], k) + out * (spec.top && i ? 0 : bow(x)) * (1 - 0.3 * k)]; // the corners match the side panes
    for (let a = 1; a < X.length; a++) {
      for (let b = 1; b < K.length; b++) quad(at(X[a - 1], K[b - 1]), at(X[a], K[b - 1]), at(X[a], K[b]), at(X[a - 1], K[b]), (p === 1 && (a === 1 || a === X.length - 1 || b === 1 || b > 4)) || (header && p && b === 6) ? 3 : p, [0, my, midZ]);
    }
  }
  const Z = ROOF_Z, roof = (x, k) => [x * w1, y1 + crown(x, k), mix(zt[0] + 0.7 * bow(x), zt[m] - 0.7 * bow(x), k)];
  for (let a = 1; a < X.length; a++) for (let b = 1; b < Z.length; b++) quad(roof(X[a - 1], Z[b - 1]), roof(X[a], Z[b - 1]), roof(X[a], Z[b]), roof(X[a - 1], Z[b]), 0, [0, my, midZ]);

  box(0, B[Math.min(4, B.length - 2)][1], midZ, wide * 1.6, 0.08, (F - T) * 0.9, 3); // floor
  if (!spec.tail) for (const s of [-1, 1]) {
    const mx = s * (w0 + (header ? 0.2 : 0.16)), tall = header || spec.side, y = y0 + (header ? 0.75 : tall ? 0.3 : 0.14), z = zb[1] + (header ? 0.25 : 0), size = tall ? [0.09, 0.2, 0.07] : [0.11, 0.075, 0.075]; // mirrors
    const ball = (a, b) => { const q = (a / 12) * 2 * Math.PI, e = (b / 6 - 0.5) * Math.PI, sq = v => Math.sign(v) * Math.abs(v) ** 0.5; return [mx + size[0] * sq(Math.cos(e)) * sq(Math.cos(q)), y + size[1] * sq(Math.sin(e)), z + size[2] * sq(Math.cos(e)) * sq(Math.sin(q)) * (Math.sin(q) < 0 ? 0.35 : 1)]; };
    for (let a = 0; a < 12; a++) for (let b = 0; b < 6; b++) quad(ball(a, b), ball(a + 1, b), ball(a + 1, b + 1), ball(a, b + 1), tall ? 3 : 0, [mx, y, z]);
    slab(mx, y, z - size[2] * 0.36, size[0] * 1.66, size[1] * 1.6, 0.01, 7); // the glass of it
    box(s * (w0 + 0.05), y0 + (header ? 0.75 : tall ? 0.18 : 0.09), z, 0.16, 0.03, 0.05, 3);
    if (!header) for (const d of spec.doors.slice(1)) if (d < 8 && d + 0.17 < F && d > T) { // handles
      const [a, c, w] = section(d + 0.17), h = Math.min(spec.lamp[3], c + 0.01) - 0.085;
      slab(s * (across((h - a) / (c - a)) * w + 0.012), h, d + 0.17, 0.035, 0.026, 0.17, 0, fine ? 0.008 : 0);
    }
  }
  if (!blunt || spec.tail) box(0, spec.lamp[2] - 0.115, T - 0.035, 0.48, 0.13, 0.03, 0); // plate
  if (fine && front) {
    for (const s of [1, -0.02]) { // wipers, lying along the foot of the windscreen: root, blade
      const l = Math.min(0.62, w0 * 0.72), px = s > 0 ? w0 * 0.78 : w0 * 0.02, k0 = 0.075, wz = x => mix(zb[0], zt[0], k0) + bow(x / w0) * 0.98 + 0.014, y = mix(y0, y1, k0), n = 6;
      for (let i = 0; i < n; i++) { const a = px - (l * i) / n, c = px - (l * (i + 1)) / n, h = i > 0 ? 0.013 : 0.008; for (const [d, e] of [[-h, h]]) { const q = (x, dy, dz) => [x, y + dy, wz(x) + dz]; quad(q(a, d, 0.012), q(a, e, 0.012), q(c, e, 0.012), q(c, d, 0.012), 11, [0, y, 0]); quad(q(a, e, 0.012), q(a, e, -0.01), q(c, e, -0.01), q(c, e, 0.012), 11, [0, y - 9, 0]); } }
    }
    if (!spec.side) for (const s of [-1, 1]) { const x = s * wide * 0.62, y = B.at(-1)[1] - 0.06, r = 0.034; for (let i = 0; i < 10; i++) { const q = (a, z, r) => [x + r * Math.cos((a / 10) * 2 * Math.PI), y + r * Math.sin((a / 10) * 2 * Math.PI), z]; quad(q(i, T + 0.02, r), q(i + 1, T + 0.02, r), q(i + 1, T - 0.035, r), q(i, T - 0.035, r), 7, [x, y, T]); quad(q(i, T + 0.02, r * 0.8), q(i + 1, T + 0.02, r * 0.8), q(i + 1, T - 0.035, r * 0.8), q(i, T - 0.035, r * 0.8), 3, [x + 9 * Math.cos((i / 10) * 6.28), y + 9 * Math.sin((i / 10) * 6.28), T]); } }
  }
}

// A wheel of 0.35 m, its middle at 0, its outer face at x = 0 and towards +x. level 0: tyre, rim, spokes, disc and caliper; 1: spokes painted on a dish; 2: a drum; 3: a block.
function wheel(b, level, kind = 0) {
  const { quad, box, slab } = b, R = 0.35, W = -0.225, ring = (n, [xa, ra], [xb, rb], p, inward) => { for (let i = 0; i < n; i++) { const q = (x, r, a) => [x, R * r * Math.cos((a / n) * 2 * Math.PI), R * r * Math.sin((a / n) * 2 * Math.PI)], mid = (i + 0.5) / n * 2 * Math.PI; quad(q(xa, ra, i), q(xb, rb, i), q(xb, rb, i + 1), q(xa, ra, i + 1), p, inward ? [(xa + xb) / 2 - 1e-3, 9 * Math.cos(mid), 9 * Math.sin(mid)] : [-0.3 + 0, 0, 0]); } };
  if (level > 2) return box(W / 2, -0.03, 0, -W, 0.6, 0.62, 3);
  if (level === 2) { ring(14, [0, 0], [0, 1], 2); ring(14, [0, 1], [W, 1], 2); return; }
  if (level === 1) { const L = [[-0.03, 0], [-0.025, 0.17], [-0.05, 0.5], [-0.022, 0.62], [0, 0.67], [0.014, 0.8], [0.004, 0.94], [-0.03, 1], [-0.195, 1], [W, 0.92]]; for (let n = 1; n < L.length; n++) ring(20, L[n - 1], L[n], 2); return; }
  const n = 36, T = [[-0.012, 0.68], [0.004, 0.71], [0.013, 0.78], [0.012, 0.86], [0.002, 0.94], [-0.018, 0.985], [-0.045, 1], [-0.18, 1], [-0.207, 0.985], [W, 0.93], [W, 0.7]]; for (let i = 1; i < T.length; i++) ring(n, T[i - 1], T[i], 8);
  ring(n, [-0.012, 0.69], [-0.006, 0.665], 9); ring(n, [-0.006, 0.665], [-0.016, 0.635], 9, true); ring(n, [-0.016, 0.635], [-0.13, 0.6], 9, true); ring(n, [-0.13, 0.6], [W + 0.01, 0.6], 3, true); // lip and barrel
  ring(28, [-0.115, 0.14], [-0.115, 0.52], 7); ring(28, [-0.115, 0.52], [-0.14, 0.52], 7); // brake disc
  slab(-0.105, 0, -0.155, 0.075, 0.13, 0.055, 10, 0.012);
  if (kind === 2) { const D = [[-0.03, 0], [-0.03, 0.14], [-0.06, 0.2], [-0.055, 0.42], [-0.03, 0.5], [-0.02, 0.64]]; for (let i = 1; i < D.length; i++) ring(24, D[i - 1], D[i], 9); return; } // pressed steel; its holes are painted on
  const hub = [[-0.012, 0], [-0.012, 0.1], [-0.022, 0.16], [-0.06, 0.18]]; for (let i = 1; i < hub.length; i++) ring(20, hub[i - 1], hub[i], 9);
  const spokes = kind ? 10 : 5, arms = kind ? [0] : [-0.13, 0.13];
  for (let i = 0; i < spokes; i++) for (const d of arms) { // a bar from the hub to the rim, narrower and set back in the middle
    const a = (i / spokes) * 2 * Math.PI, P = [[0.12, 0.35, -0.022], [0.3, 0.9, -0.045], [0.5, 1, -0.03], [0.645, 1.15, -0.014]].map(([r, w, x]) => ({ r: r * R, w: (kind ? 0.0085 : 0.0125) * w, x })), at = (q, e, back) => { const t = q.w * e + d * q.r * 0.9; return [q.x - back, q.r * Math.cos(a) - t * Math.sin(a), q.r * Math.sin(a) + t * Math.cos(a)]; };
    for (let j = 1; j < P.length; j++) { const u = P[j - 1], v = P[j], c = at({ r: (u.r + v.r) / 2, w: 0, x: (u.x + v.x) / 2 }, 0, 0.012); quad(at(u, -0.6, 0), at(u, 0.6, 0), at(v, 0.6, 0), at(v, -0.6, 0), 9, c); for (const e of [-1, 1]) quad(at(u, 0.6 * e, 0), at(v, 0.6 * e, 0), at(v, e, 0.03), at(u, e, 0.03), 9, c); }
  }
}

// The moving doors, solid: for a bus four slabs, for a cab a skin that follows the body, a lining behind it and painted edges between
// the two. The shader hangs them on their hinges.
function leafShell(b_, spec, gate) {
  const { quad, box } = b_, [a, b] = gate.at[0], [low, high] = gate.y;
  if (gate.at.length > 1) {
    for (const [u, v] of gate.at) for (const k of [0.25, 0.75]) box(-gate.side + 0.025, (low + high) / 2, u + (v - u) * k, 0.045, high - low - 0.02, (v - u) / 2 - 0.012, 0);
    return;
  }
  const { section, across } = bodySide(spec), { y0, y1, w0, w1, zb, zt } = spec.cab, [, hub, R] = spec.hubs, Ra = R + ARCH, mid = [-0.85, 0.85, (a + b) / 2];
  const skin = (y, z) => { const k = (y - y0) / (y1 - y0), [s0, s1, w] = section(z); return [-(k > 0 ? mix(w0, w1, k) + 0.022 * Math.sin(Math.PI * k) : across((y - s0) / (s1 - s0)) * w), y, z]; };
  const inner = ([x, y, z]) => [x + mix(0.075, 0.035, Math.min(1, Math.max(0, (y - 0.84) / 0.08))), y, z];
  const patch = (rows, part, rims) => { // rows from the bottom up, each from the front to the back; rims: which borders are edges of the door
    const m = rows.length - 1, n = rows[0].length - 1, rim = (p, q) => quad(p, q, inner(q), inner(p), 0, mid);
    for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) {
      const c = [rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]], p = part(i, j);
      quad(...c, p, [0, c[0][1], c[0][2]]); quad(...c.map(inner), p === 1 ? 1 : 3, [-2, c[0][1], c[0][2]]);
    }
    for (let i = 0; i < m; i++) { rim(rows[i][0], rows[i + 1][0]); rim(rows[i][n], rows[i + 1][n]); }
    for (let j = 0; j < n; j++) rim(rows[rims][j], rows[rims][j + 1]);
  };
  const zs = [b, -0.45, -0.65, -0.85]; for (let i = 0; i <= 8; i++) zs.push(mix(hub + Math.sqrt(Ra * Ra - (low - R) ** 2), a, i / 8));
  const foot = z => Math.max(low, z - hub < Ra ? R + Math.sqrt(Ra * Ra - (z - hub) ** 2) : 0);
  patch([low, 0.36, 0.42, 0.48, 0.58, 0.67, 0.73, 0.82, 0.9, y0 + 1e-6].map(y => zs.map(z => skin(Math.max(y, foot(z)), z))), () => 0, 0);
  patch([0, 0.05, 0.31, 0.62, 0.88, (high - y0) / (y1 - y0)].map(k => { // window in its frame, and the paint behind it
    const at = i => mix(zb[i], zt[i], k);
    return [b, at(3) - 0.03, at(4) + 0.03, at(4), Math.max(a, at(5) + 0.04)].map(z => skin(mix(y0, y1, k) + 1e-6, z));
  }), (i, j) => j === 3 ? 0 : j === 1 && i > 0 && i < 4 ? 1 : 3, 5);
  const y = spec.lamp[3] - 0.085; box(skin(y, a + 0.17)[0] - 0.012, y, a + 0.17, 0.035, 0.026, 0.17, 0); // handle
}

// ---------------------------------------------------------------- look

const EDGE_GLSL = `
uniform float uNear; // metres to the cars that are drawn in full
float nearShare(float d) { return 1.0 - smoothstep(uNear - 4.0, uNear, d); }
float ditherAt(vec2 p) { return fract(52.9829189 * fract(dot(p + 5.588238 * mod(floor(uTime * 60.0), 64.0), vec2(0.06711056, 0.00583715)))); } // other dots every frame: taa.js makes a clean blend of them
`;

// Reads the triangles of the instance's own shape, turns and steers its wheels, lets the body ride on its springs, bends a long bus and
// moves the wipers. P, N come out in the car's space, Q is where the point sits in the model: colours and patterns go by that.
// uShape, one row a shape: 0 wheels, wheel radius, outer face of a wheel, half length | 1 axles | 2 lamps y | 3 lamps x, bus, sill | 4 doors, signature |
// 5 gates z | 6 gates y, x, livery | 7 seats | 8 cabin: rows, dashboard, belt line, roof | 9 half width inside, joint, rims, end of the bonnet |
// 10 wiper roots x x y z | 11 normal of the windscreen y z, length of a blade | 12.. first and number of the vertices of the body and of a wheel, by level.
const LEVELS = 6, AT = 12;
const PULL_GLSL = `
precision highp int;
uniform highp usampler2D uVerts; uniform highp sampler2D uShape; uniform int uLevel; uniform float uSnow, uRain, uSnowfall, uTime;
attribute vec4 aState, aRide, aLook;
vec4 spec(int i) { return texelFetch(uShape, ivec2(i, int(aLook.x)), 0); }
float wipe() { return 0.5 - 0.5 * cos(uTime * mix(3.4, 5.6, uRain) + fract(aState.z) * 12.0); } // 0 at rest
void pull(out vec3 P, out vec3 N, out vec3 Q, out float part) {
  vec4 H = spec(0), from = spec(${AT} + uLevel), W = spec(9); int id = gl_VertexID, n = int(from.y), k = int(from.x) + id; float hub = -1.0;
  P = N = Q = vec3(0.0); part = 0.0;
  if (id >= n) {
    if (uLevel == 0 && aLook.w > 9.0) from.zw = spec(${AT + LEVELS}).xy; // spokes too fast to see one by one
    int m = int(from.w), w = m > 0 ? (id - n) / m : 99; if (w >= int(H.x)) return;
    k = int(from.z) + id - n - w * m; hub = float(w);
  }
  uvec4 v = texelFetch(uVerts, ivec2(k & 1023, k >> 10), 0); ivec4 s = ivec4(v);
  P = vec3(s.x << 16 >> 16, s.x >> 16, s.y << 16 >> 16) / 3000.0; part = float(v.y >> 16 & 255u);
  vec2 e = vec2(s.z << 16 >> 16, s.z >> 16) / 32767.0; N = vec3(e, 1.0 - abs(e.x) - abs(e.y)); if (N.z < 0.0) N.xy = (1.0 - abs(N.yx)) * vec2(N.x < 0.0 ? -1.0 : 1.0, N.y < 0.0 ? -1.0 : 1.0); N = normalize(N);
  bool idle = aState.x < 0.0;
  if (hub >= 0.0) {
    int axle = int(hub) / 2; float side = mod(hub, 2.0) < 0.5 ? 1.0 : -1.0, z = spec(1)[axle], a = part == 10.0 ? 0.0 : aState.y / H.y, c = cos(a), d = sin(a);
    P *= H.y / 0.35; P.xz *= side; N.xz *= side; Q = P;
    P.yz = vec2(P.y * c - P.z * d, P.y * d + P.z * c); N.yz = vec2(N.y * c - N.z * d, N.y * d + N.z * c);
    P.x += side * H.z;
    if (axle == 0) { // front wheels steer about one common centre (Ackermann): the inner one further. aRide.w is the curvature of the path, + to the left
      float pin = side * (H.z - 0.12), t = atan((z - spec(1)[int(H.x) / 2 - 1]) * aRide.w, 1.0 - aRide.w * pin); c = cos(t); d = sin(t); P.x -= pin;
      P.xz = vec2(P.x * c + P.z * d, P.z * c - P.x * d); N.xz = vec2(N.x * c + N.z * d, N.z * c - N.x * d); P.x += pin;
    }
    P.y += H.y - 0.008; if (P.y < 0.004) { P.x += side * (0.004 - P.y) * 0.6; P.y = 0.004; } // pressed flat where it stands on the road
    P.z += z;
  } else {
    Q = P;
    if (part == 11.0 && !idle) { // wipers sweep about their roots, both the same way
      vec4 r = spec(10); vec3 up = vec3(0.0, spec(11).xy), root = vec3(P.x > r.y + 0.01 ? r.x : r.y, r.zw), q = P - root; float a = -1.75 * wipe() * smoothstep(0.03, 0.12, max(uRain, uSnowfall)), c = cos(a), d = sin(a);
      P = root + q * c + cross(up, q) * d + up * dot(up, q) * (1.0 - c); N = N * c + cross(up, N) * d;
    }
    if (uLevel < 3 && (part < 1.0 || part == 5.0) && N.y > 0.6) P.y += uSnow * smoothstep(0.75, 0.97, N.y) * (idle ? 0.045 : P.z > W.w ? 0.0 : 0.02) * (0.7 + 0.3 * sin(P.x * 5.0 + P.z * 3.7)); // a cap of snow; a warm bonnet has none
  }
  if (P.z < W.y + 0.62) { // the second body of a long bus follows round the bend
    float a = clamp(aRide.w * 7.0, -0.5, 0.5) * smoothstep(W.y + 0.62, W.y - 0.62, P.z), c = cos(a), d = sin(a), z = P.z - W.y;
    P.xz = vec2(P.x * c - z * d, W.y + z * c + P.x * d); N.xz = vec2(N.x * c - N.z * d, N.z * c + N.x * d);
  }
  if (hub < 0.0) { // the body rides on its springs
    P += vec3(-aRide.y * (P.y - 0.4), aRide.x * P.z + aRide.y * P.x + aRide.z, -aRide.x * (P.y - 0.4));
    N += vec3(-aRide.y * N.y, aRide.x * N.z + aRide.y * N.x, -aRide.x * N.y);
  }
}
`;

// The street as paint and glass show it: two walls of houses at the distance they really stand, a strip of sky over them, the road below.
// vCany: metres to the wall on the right and on the left of the street's own direction, height of the walls, that direction.
const STREET_GLSL = `
vec3 blurred(vec3 r, float y) { // the same street out of focus, for the flakes under the lacquer
  vec2 over = vec2(cos(vCany.w), -sin(vCany.w)); float rn = dot(r.xz, over), h = y + r.y * (rn > 0.0 ? vCany.x : vCany.y) / max(abs(rn), 0.02), wall = 1.0 - smoothstep(vCany.z * 0.55, vCany.z * 1.45, h);
  vec3 day = uSkyColor * 0.35 + uHorizonColor * 0.45; return mix(mix(uHorizonColor, uSkyColor, clamp(r.y * 1.5, 0.0, 1.0)), day * mix(0.12, 0.24, smoothstep(-0.3, 0.1, r.y)) + vec3(1.0, 0.72, 0.42) * 0.12 * uNight, wall);
}
vec3 street(vec3 r, vec3 at, float crisp) {
  vec2 along = vec2(sin(vCany.w), cos(vCany.w)), over = vec2(along.y, -along.x); vec3 day = uSkyColor * 0.35 + uHorizonColor * 0.45;
  float rn = dot(r.xz, over), wide = max(abs(rn), 0.02), t = (rn > 0.0 ? vCany.x : vCany.y) / wide, y = at.y + r.y * t, s = dot(at.xz, along) + dot(r.xz, along) * t, side = rn > 0.0 ? 1.0 : 0.0;
  if (r.y < 0.0 && y < 0.0) { // the road, and the pavement along the walls
    float d = at.y / -r.y, lane = d * wide; vec3 c = day * mix(vec3(0.10, 0.10, 0.105), vec3(0.26, 0.255, 0.245), smoothstep(-5.2, -4.8, lane - vCany.x * side - vCany.y * (1.0 - side)));
    c = mix(c, vec3(0.62, 0.65, 0.70) * day * 1.4, uSnow * 0.7) + uSunColor * 0.03 * max(uSunDir.y, 0.0);
    return mix(c, skyColor(vec3(r.x, -r.y, r.z)) * 0.5, 0.35 * uWet * (1.0 - uSnow)) + vec3(1.0, 0.62, 0.32) * 0.045 * uNight;
  }
  float lot = floor(s / 17.0) + side * 311.0, h1 = hash11(lot + 0.5), h2 = hash11(lot * 1.7 + 9.0), tall = vCany.z * (0.5 + 1.0 * h1), blur_ = mix(0.22 * tall, 0.0, crisp) + fwidth(y) + 0.02, wall = 1.0 - smoothstep(tall - blur_, tall + blur_, y);
  vec3 sky = skyColor(vec3(r.x, max(r.y, 0.0), r.z));
  if (wall < 0.01) return sky;
  vec3 stone = h2 < 0.3 ? vec3(0.27, 0.11, 0.075) : h2 < 0.62 ? vec3(0.42, 0.37, 0.29) : h2 < 0.82 ? vec3(0.27, 0.27, 0.27) : vec3(0.10, 0.14, 0.17);
  vec3 n = vec3(-over * (side * 2.0 - 1.0), 0.0).xzy; float sunny = max(dot(n, uSunDir), 0.0), low = vCany.z * 0.9 - (vCany.x + vCany.y) * uSunDir.y / max(abs(dot(uSunDir.xz, over)), 0.02); // the houses across the street shade it up to there
  sunny *= smoothstep(low - 4.0, low + 4.0, y);
  vec2 cell = vec2(s / 3.1, (y - 4.8) / 3.6), f = fract(cell), fine = fwidth(cell); float keep = crisp * (1.0 - smoothstep(0.25, 0.7, max(fine.x, fine.y)));
  float soft = 0.03 + 0.22 * (1.0 - crisp) + 0.5 * max(fine.x, fine.y), win = mix(0.32, smoothstep(0.24 - soft, 0.24 + soft, min(f.x, 1.0 - f.x)) * smoothstep(0.2 - soft, 0.2 + soft, min(f.y, 1.0 - f.y)), keep), lit = mix(0.38, step(0.62, hash21(floor(cell) + lot)), keep);
  float shop = smoothstep(4.9, 4.3, y); vec2 bay = vec2(s / 1.3, y / 0.9), g = fract(bay); float show = 0.35 + 0.65 * hash21(floor(bay) + lot); // shopfronts: posts, an awning, goods
  win = mix(win, step(0.07, g.x) * step(0.5, y) * step(y, 3.3) * mix(0.6, show, crisp * (1.0 - smoothstep(0.25, 0.7, fine.x * 2.4))), shop); lit = mix(lit, step(0.25, h1), shop);
  vec3 c = mix(stone, vec3(0.07, 0.085, 0.10), win) * (day + uSunColor * sunny * 0.32) + sky * 0.10 * win + vec3(1.0, 0.72, 0.42) * uNight * (0.03 + win * lit * (0.42 + 0.35 * shop));
  c = mix(c, uHorizonColor * 0.85, 1.0 - exp(-t * 0.0022)); // far down the street everything fades into the haze
  return mix(sky, c, wall);
}
`;

// What a person beside the car sees through its windows: seats, dashboard, wheel and driver, found by marching a distance field in
// the car's own space. Cheaper than transparent panes with a real interior, and it needs no sorting.
const INSIDE_GLSL = `
vec4 uSeat, uRoom; float uWall; // see uShape: front seats z, metres between rows, cushion height, seat x | rows, dashboard z, belt line, roof | half width inside
float rbox(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float stick(vec3 p, vec3 a, vec3 b, float r) { vec3 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)) - r; }
vec2 inside(vec3 p, float driven, float who) { // distance, what: 1 seat, 2 dashboard and wheel, 3 clothes, 4 skin, 5 hair, 8 instruments
  float row = clamp(floor((uSeat.x - p.z) / uSeat.y + 0.5), 0.0, uRoom.x - 1.0), steer = clamp(vWay.w * 9.0, -1.2, 1.2);
  vec3 q = vec3(abs(p.x) - uSeat.w, p.y - uSeat.z, p.z - uSeat.x + row * uSeat.y);
  float d = min(rbox(q, vec3(0.24, 0.08, 0.24), 0.06), min(rbox(q - vec3(0.0, 0.33, -0.23 - 0.14 * (q.y - 0.3)), vec3(0.22, 0.32, 0.06), 0.05), rbox(q - vec3(0.0, 0.74, -0.30), vec3(0.12, 0.08, 0.045), 0.04)));
  bool aisle = uRoom.x > 8.0 && p.x < 0.0 && (row < 0.5 || abs(row - 5.5) < 1.0); // no seats at the doors of a bus
  if (aisle) d = max(0.06, uSeat.y * 0.5 - abs(q.z) + 0.05);
  vec2 r = vec2(d, 1.0);
  d = min(rbox(p - vec3(0.0, uSeat.z + 0.24, uRoom.y), vec3(uWall, 0.13, 0.20), 0.06), rbox(p - vec3(uSeat.w, uSeat.z + 0.37, uRoom.y - 0.10), vec3(0.20, 0.05, 0.10), 0.03));
  vec3 w = p - vec3(uSeat.w, uSeat.z + 0.36, uRoom.y - 0.28); w.yz = vec2(w.y * 0.9 - w.z * 0.43, w.y * 0.43 + w.z * 0.9);
  float sc = cos(steer * 1.6), ss = sin(steer * 1.6); vec2 hub = vec2(w.x * sc - w.y * ss, w.x * ss + w.y * sc);
  d = min(d, min(length(vec2(length(w.xy) - 0.175, w.z)) - 0.016, max(min(abs(hub.y), max(abs(hub.x), hub.y)) - 0.018, max(length(w.xy) - 0.175, abs(w.z) - 0.01))));
  if (d < r.x) r = vec2(d, 2.0);
  // The driver, and by chance someone beside or behind them.
  float seat = p.x > 0.0 ? 0.0 : 1.0, taken = row < 0.5 ? (seat < 0.5 ? 1.0 : step(0.72, who)) : step(0.8, fract(who * 13.7 + row * 0.37 + seat * 0.53));
  vec3 h = vec3(p.x - (seat < 0.5 ? uSeat.w : -uSeat.w), q.y, q.z);
  if (driven * taken > 0.5 && !aisle && length(max(abs(h - vec3(0.0, 0.49, 0.22)) - vec3(0.26, 0.45, 0.56), 0.0)) < r.x) { // not when even the box round them is farther away than what is known
    bool drives = row < 0.5 && seat < 0.5;
    d = min(stick(h, vec3(0.0, 0.16, -0.06), vec3(0.0, 0.44, -0.12), 0.145), stick(vec3(abs(h.x), h.yz), vec3(0.19, 0.48, -0.11), vec3(0.15, 0.30, 0.18), 0.05));
    d = min(d, stick(vec3(abs(h.x), h.yz), vec3(0.09, 0.13, 0.02), vec3(0.11, 0.16, 0.42), 0.075));
    if (d < r.x) r = vec2(d, 3.0);
    float look = (drives ? steer * 0.55 : 0.0) + (seat > 0.5 ? 0.5 * sin(who * 40.0) : 0.0), lc = cos(look), ls = sin(look); vec3 g = h - vec3(0.0, 0.76, -0.08); g.xz = vec2(g.x * lc - g.z * ls, g.x * ls + g.z * lc); // the driver looks into the bend
    d = min(length(g * vec3(1.18, 0.92, 1.0)) - 0.105, stick(h, vec3(0.0, 0.5, -0.11), vec3(0.0, 0.68, -0.09), 0.05)); d = min(d, stick(g, vec3(0.0, 0.02, 0.097), vec3(0.0, -0.02, 0.112), 0.011));
    if (drives) { vec3 a = vec3(abs(h.x), h.yz), hand = vec3(0.15, 0.40, uRoom.y - 0.33 - uSeat.x); d = min(d, min(stick(a, vec3(0.15, 0.30, 0.18), hand, 0.036), length(a - hand) - 0.045)); }
    if (d < r.x) r = vec2(d, 4.0);
    d = max(length((g - vec3(0.0, 0.03, -0.022)) * vec3(1.13, 0.95, 0.95)) - 0.114, g.z * 0.9 - 0.075 - 0.35 * g.y);
    if (d < r.x) r = vec2(d, 5.0);
  }
  return r;
}
vec3 cabin(vec3 p, vec3 d, float driven, float who, float lamp, out bool through) { // through: nothing in the way, the street on the other side shows
  // Where the ray leaves the cabin, and through which side.
  vec3 lo = vec3(-uWall, uSeat.z - 0.35, uSeat.x - uSeat.y * (uRoom.x - 1.0) - 1.1), hi = vec3(uWall, uRoom.w, uRoom.y + 0.9), far = max((lo - p) / d, (hi - p) / d);
  through = false; float t = 0.02, end = max(min(far.x, min(far.y, far.z)), 0.0); vec2 h = vec2(1.0, 0.0); vec3 q = p;
  for (int i = 0; i < 44; i++) { // a car needs 10 to 20; along the rows of a bus all of them
    q = p + d * t; h = inside(q, driven, who);
    if (h.x < 0.004 + 0.002 * t) break;
if (t > end) { q = p + d * end; h.y = far.y <= end && d.y > 0.0 ? 7.0 : q.y > uRoom.z && uRoom.x > 1.5 ? 0.0 : 6.0; break; }
    float cell = fract((uSeat.x - q.z) / uSeat.y + 0.5); // never past the border to the next row in one step: its seats are not in h yet
    t += max(min(h.x, (d.z < 0.0 ? 1.0 - cell : cell) * uSeat.y / max(abs(d.z), 1e-3) + 0.004), 0.012 + 0.008 * t);
  }
  bool bus = uRoom.x > 8.0; vec3 warm = vec3(1.0, 0.86, 0.66) * lamp * (bus ? 2.6 : 1.0);
  if (h.y < 0.5) { through = true; return bus ? warm * 0.05 : vec3(0.0); } // the lit pane on the far side
  vec3 e = vec3(0.0, 0.03, 0.0); float up = clamp((inside(q + e, driven, who).x - h.x) / 0.03, -1.0, 1.0), nook = h.y > 5.5 ? 1.0 : clamp(inside(q + vec3(-sign(d.x) * 0.05, 0.07, 0.03), driven, who).x / 0.08, 0.0, 1.0); // which way it faces, and how open it lies
  float whose = who + (q.x > 0.0 ? 0.0 : 3.1) + floor((uSeat.x - q.z) / uSeat.y + 0.5); // each person in the car their own clothes
  vec3 dress = vec3(hash11(whose * 91.7), hash11(whose * 37.3 + 3.0), hash11(whose * 53.9 + 5.0)); dress = mix(vec3(dot(dress, vec3(0.333))), dress, 0.45); dress *= dress * 0.7;
  vec3 c = h.y < 1.5 ? bus ? mix(vec3(0.02, 0.085, 0.10), vec3(0.22, 0.17, 0.05), step(0.82, hash21(floor(q.xy * 14.0) + floor(q.z * 9.0)))) : mix(vec3(0.045, 0.045, 0.05), vec3(0.20, 0.17, 0.13), step(0.6, who)) * (1.0 - 0.35 * step(0.86, abs(fract(abs(q.x) * 9.0) - 0.5) * 2.0)) : h.y < 2.5 ? vec3(0.03) : h.y < 3.5 ? dress : h.y < 4.5 ? mix(vec3(0.16, 0.08, 0.05), vec3(0.72, 0.48, 0.36), hash11(whose * 17.0 + 1.0))
    : h.y < 5.5 ? mix(vec3(0.02, 0.014, 0.01), vec3(0.20, 0.13, 0.07), hash11(whose * 71.0)) : h.y < 6.5 ? bus && q.y > uSeat.z - 0.25 ? vec3(0.30, 0.30, 0.28) : vec3(0.05) : vec3(0.34, 0.33, 0.31);
  float lightIn = ((0.5 + 0.5 * up) * smoothstep(uSeat.z - 0.3, uRoom.w, q.y) + 0.12) * (0.35 + 0.65 * nook);
  vec2 panel = vec2(q.x - uSeat.w, q.y - uSeat.z - 0.36); float round_ = length(vec2(abs(panel.x) - 0.065, panel.y)), dials = h.y > 1.5 && h.y < 2.5 ? step(round_, 0.040) * (0.25 + 0.75 * step(0.030, round_)) + 0.5 * step(abs(q.x), 0.10) * step(abs(panel.y + 0.05), 0.045) * (0.3 + 0.7 * step(0.5, fract(q.x * 31.0)) * step(0.4, fract(panel.y * 47.0))) : 0.0; // two dials and a screen
  return c * ((uSkyColor * 0.45 + uHorizonColor * 0.55 + uSunColor * 0.10) * lightIn + warm * (0.4 + 0.6 * lightIn) + vec3(0.30, 0.42, 0.55) * 0.16 * uNight * smoothstep(0.9, 0.0, abs(q.z - uRoom.y))) + vec3(0.25, 0.5, 0.75) * dials * driven * (0.05 + 0.25 * uNight) + (bus && h.y > 6.5 ? warm * 0.9 * step(abs(abs(q.x) - 0.62), 0.09) * step(0.16, fract(q.z / 1.9)) : vec3(0.0)); // the lamps along the ceiling of a bus
}
// Through an open door: the thickness of the wall, the step of a bus. If nothing of that is hit, p is moved to where the cabin begins.
vec3 doorway(inout vec3 p, vec3 d, vec4 g, vec2 gy, float lamp, vec3 paint, out bool on) {
  on = false;
  vec3 day = uSkyColor * 0.45 + uHorizonColor * 0.55 + vec3(1.0, 0.86, 0.66) * lamp * 0.6; d.x = max(d.x, 1e-3);
  vec2 z = p.z > g.z - 0.01 && p.z < g.w + 0.01 ? g.zw : g.xy; vec3 q = p + d * max(0.0, (-uWall - p.x) / d.x);
  if (q.z < z.x || q.z > z.y || q.y > gy.y) return paint * day * 0.35;
  if (q.y < gy.x) return paint * day * 0.5; // sill
  float deck = uSeat.z - 0.35;
  if (uRoom.x > 8.0 && q.y < deck) {
    float down = d.y < 0.0 ? (gy.x - q.y) / d.y : 9.0, in_ = 0.32 / d.x; vec3 e = q + d * min(down, in_);
    if (down < in_) return mix(vec3(0.06), vec3(0.45, 0.33, 0.03), step(e.x, 0.05 - uWall)) * day * (1.0 - (e.x + uWall) * 1.5); // tread with a yellow edge
    if (e.y < deck) return (e.y > deck - 0.05 ? vec3(0.45, 0.33, 0.03) : vec3(0.05)) * day * 0.7;
    q = e;
  }
  p = q; on = true; return vec3(0.0);
}
// Rain on paint and glass, as heights 0..1: beads that sit, and on steep faces some that run. p in metres, y up the slope.
float beadsAt(vec2 p, float steep, float rain) {
  vec2 g = p / 0.0085, i = floor(g), h = hash22(i + 2.0); float sit = 1.0 - smoothstep(0.2, 1.0, length(fract(g) - 0.3 - 0.4 * h) / (0.16 + 0.26 * h.x)); sit *= step(h.y, 0.55);
  float col = floor(p.x / 0.028), id = hash11(col + 5.0), x = p.x - (col + 0.3 + 0.4 * id) * 0.028 - 0.003 * sin(p.y * 60.0 + id * 40.0), y = p.y / 0.3 + uTime * (0.25 + 0.9 * id) + id * 7.0, f = fract(y) * 0.3, on = step(hash21(vec2(col, floor(y))), 0.25 + 0.5 * rain) * steep;
  float run = on * max(1.0 - smoothstep(0.3, 1.0, length(vec2(x, f - 0.012) / vec2(0.004, 0.008))), 0.35 * smoothstep(0.003, 0.0, abs(x)) * smoothstep(0.0, 0.02, f) * smoothstep(0.24, 0.02, f));
  return max(sit * (0.6 + 0.4 * h.x), run);
}
`;
const LOOK_GLSL = `
// Invented plate numbers: 3 x 5 dots a letter.
const int GLYPH[16] = int[16](31599, 11415, 29671, 29647, 23497, 31183, 31215, 29257, 31727, 31695, 15339, 27566, 14627, 31143, 23533, 23213);
float plateText(vec2 p, float who) { // p: 0..1 over the plate
  vec2 g = vec2(p.x * 7.6 - 0.3, (0.80 - p.y) / 0.60); float i = floor(g.x); vec2 q = vec2(fract(g.x) * 1.35 - 0.12, g.y);
  if (i < 0.0 || i > 6.0 || i == 3.0 || q.x < 0.0 || q.x >= 1.0 || q.y < 0.0 || q.y >= 1.0) return 0.0;
  int n = int(hash11(who * 311.0 + i * 7.3) * (i < 3.0 ? 5.99 : 9.99)) + (i < 3.0 ? 10 : 0);
  return float((GLYPH[n] >> (14 - int(q.x * 3.0) - 3 * int(q.y * 5.0))) & 1);
}
float band(float x, float a, float b, float px) { return smoothstep(a - px, a + px, x) * (1.0 - smoothstep(b - px, b + px, x)); }
float seam(float x, float px) { return (1.0 - smoothstep(0.004, 0.004 + px, abs(x))) * min(1.0, 0.010 / px); }
float disc_(vec2 p, float r, float px) { return 1.0 - smoothstep(r - px, r + px, length(p)); }
// Colours that belong to a kind of vehicle. All invented: nobody's marks.
vec3 liveryOn(float id, float part, vec3 P, vec3 n, float seed, vec4 room, float half_, vec3 c, float py, float pz) {
  float k = floor(seed * 7.99), side = smoothstep(0.6, 0.8, abs(n.x)); vec3 ivory = vec3(0.78, 0.72, 0.58), white = vec3(0.74, 0.74, 0.71);
  if (id < 0.5) return c;
  if (id < 1.5) { // cab: amber, ivory roof, a thin ivory line along the shoulder
    c = mix(c, ivory, smoothstep(room.w - 0.075 - py, room.w - 0.075 + py, P.y)); return mix(c, ivory, side * band(P.y, 0.70, 0.725, py));
  }
  if (id < 2.5) return part > 4.5 ? white * 0.9 : mix(mix(c, white, smoothstep(1.05 - py, 1.05 + py, P.y)), vec3(0.85, 0.55, 0.12), band(P.y, 0.985, 1.03, py));
  if (id < 3.5) { float wave = 1.24 + 0.10 * sin(clamp((P.z + 0.6) * 2.4, -1.57, 1.57)); return mix(mix(white, vec3(0.02, 0.20, 0.19), max(side, step(n.z, -0.8)) * band(P.y, wave, wave + 0.24, py)), vec3(0.85, 0.30, 0.04), max(side, step(n.z, -0.8)) * band(P.y, wave + 0.28, wave + 0.33, py)); }
  if (id < 4.5) { // fire engine: deep red, ivory cab roof and band, lockers with roller shutters
    float shut = side * step(P.z, 1.05) * band(P.y, 0.78, 2.45, py) * step(0.07, abs(fract((P.z + 4.3) / 1.12) - 0.5) < 0.43 ? 1.0 : 0.0);
    c = mix(c, vec3(0.42, 0.43, 0.44) * (0.75 + 0.25 * sin(P.y * 90.0) * (1.0 - smoothstep(0.01, 0.04, py))), shut); c = mix(c, ivory, max(side, step(0.8, abs(n.z))) * band(P.y, 2.52, 2.62, py)); return mix(c, ivory, step(1.2, P.z) * smoothstep(room.w - 0.12 - py, room.w - 0.12 + py, P.y));
  }
  if (id < 5.5) return mix(mix(c, white, side * step(-1.2, P.z) * step(P.z, 0.86) * smoothstep(0.2, 0.24, P.y)), vec3(0.04, 0.30, 0.36), side * band(P.y, 0.66 + 0.05 * P.z, 0.73 + 0.05 * P.z, py)); // patrol: pale doors, a rising teal stroke
  if (id < 6.5) return part > 4.5 ? mix(vec3(0.16, 0.165, 0.17), mix(vec3(0.75, 0.50, 0.03), vec3(0.02), smoothstep(-0.05, 0.05, sin((P.x + P.y + P.z) * 14.0))), max(side * step(P.z, -2.6), step(n.z, -0.8))) : c;
  // Box truck and step van: ribs or plain sheet, a stripe of their own, a roller door behind.
  if (part < 4.5 && id < 7.5) return c;
  vec3 mark = k < 2.0 ? vec3(0.05, 0.22, 0.20) : k < 4.0 ? vec3(0.45, 0.16, 0.05) : k < 6.0 ? vec3(0.07, 0.11, 0.26) : vec3(0.30, 0.24, 0.05); if (id < 7.5) c = k < 5.0 ? white : k < 6.5 ? vec3(0.62, 0.60, 0.52) : vec3(0.36, 0.43, 0.46);
  float top = id < 7.5 ? 3.34 : 2.82, y = top - 0.75 + 0.16 * sin(P.z * 0.9 + seed * 20.0) * step(3.5, k); c = mix(c, mark, side * band(P.y, y, y + 0.22, py) * step(mod(k, 3.0), 1.5) * step(P.z, id < 7.5 ? 9.0 : 1.4));
  if (id < 7.5) c *= 1.0 - 0.45 * side * seam(fract(P.z / 0.62 + 0.5) * 0.62 - 0.31, pz);
  if (n.z < -0.8 && abs(P.x) < 1.0) c *= 1.0 - 0.5 * seam(fract(P.y / 0.28) * 0.28 - 0.14, py);
  return c;
}
// Lamps by signature. p: metres from the middle of the lamp, s: its half size. x: main beam, y: the strip that is always on, z: how bright the reflector behind the glass is by day.
vec3 lampsAt(float sig, vec2 p, vec2 s, float px, bool front) {
  float r = s.y * 0.72, beam = 0.0, strip = 0.0, bowl = 0.0;
  if (sig < 0.5) { beam = max(disc_(p + vec2(s.x * 0.42, -0.006), r, px), disc_(p - vec2(s.x * 0.14, 0.006), r, px)); strip = band(p.y, -s.y, -s.y * 0.66, px); if (!front) { strip = max(band(p.y, s.y * 0.45, s.y * 0.8, px), band(p.x, s.x * 0.55, s.x * 0.75, px)); beam = band(p.y, -s.y * 0.6, s.y * 0.2, px) * step(p.x, s.x * 0.45); } }
  else if (sig < 1.5) { strip = band(p.y, -s.y * 0.35, s.y * 0.35, px) * step(0.18, fract(p.x / 0.045)); beam = strip * step(abs(p.x), s.x * 0.45); if (!front) { strip = band(length(p / s), 0.62, 0.86, px / s.y); beam = 1.0 - smoothstep(0.38, 0.5, length(p / s)); } }
  else if (sig < 2.5) { strip = max(band(p.y, s.y * 0.6, s.y * 0.95, px), band(p.x, s.x * 0.74, s.x * 0.94, px)); beam = disc_(p + vec2(s.x * 0.22, s.y * 0.2), r * 0.86, px); if (!front) { strip = max(band(abs(p.x), s.x * 0.62, s.x * 0.9, px), band(abs(p.x), -1.0, s.x * 0.14, px)); beam = strip; } }
  else if (sig < 3.5) { vec2 q = abs(p) / s; float e = max(q.x, q.y); strip = band(e, 0.78, 0.95, px / s.y); beam = max(band(p.x, -s.x * 0.62, -s.x * 0.08, px), band(p.x, s.x * 0.08, s.x * 0.62, px)) * step(q.y, 0.6); if (!front) { strip = band(q.x, 0.45, 0.72, px / s.x) * step(q.y, 0.9); beam = step(q.x, 0.36) * step(q.y, 0.45); } }
  else { vec2 q = vec2(abs(p.x) - s.x * 0.42, p.y); float a = min(s.x * 0.4, s.y * 0.9); beam = disc_(q, a * 0.7, px); strip = band(length(q), a * 0.84, a, px); if (!front) { beam = disc_(vec2(p.x, abs(p.y) - s.y * 0.48), min(s.x, s.y * 0.44), px); strip = beam; } }
  return vec3(beam, strip, max(beam, strip * 0.7));
}
`;

const uDull = { value: 0 }; // how poor the view is: fog, rain, falling snow
function carMaterial(ctx, own, near) { // near also draws the doors that swing, at uLevel 5: cut out of the same body, one program
  const { THREE } = ctx;
  const mat = near ? new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04 }) : new THREE.MeshStandardMaterial({ roughness: 0.32 });
  if (near) mat.defines.NEAR = '';
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, own);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        ${PULL_GLSL}
        uniform vec3 uBase; attribute vec4 aCany; flat varying vec4 vState, vWay, vEye, vLook, vCany; varying vec3 vL, vLN, vWP, vWN;`)
      .replace('#include <beginnormal_vertex>', `
        vec3 pulled, objectNormal; float part; pull(pulled, objectNormal, vL, part); vLN = objectNormal;
        #ifdef NEAR // aRide.w: how far open. A cab's door hangs on its front edge, a bus has two leaves in each doorway
        if (uLevel == 5) { vec4 g = spec(5); vec2 at = vL.z > g.z - 0.1 && vL.z < g.w + 0.1 ? g.zw : g.xy;
          float way = g.z > 50.0 || vL.z * 2.0 > at.x + at.y ? -1.0 : 1.0, a = aRide.w * (g.z > 50.0 ? 1.15 : 1.45), c = cos(a), d = way * sin(a);
          vec2 hinge = vec2(-spec(6).z, way < 0.0 ? at.y : at.x), q = pulled.xz - hinge;
          objectNormal.xz = vec2(objectNormal.x * c - objectNormal.z * d, objectNormal.x * d + objectNormal.z * c);
          pulled.xz = hinge + vec2(q.x * c - q.y * d, q.x * d + q.y * c); }
        #endif
        vWN = mat3(instanceMatrix) * objectNormal;`)
      .replace('#include <begin_vertex>', `vec3 transformed = pulled;
        vState = aState; vLook = aLook; vCany = aCany; vWay = vec4(normalize(instanceMatrix[2].xz), part, aRide.w);
        { vec3 e = (cameraPosition - uBase) - instanceMatrix[3].xyz; vEye = vec4(dot(e, normalize(instanceMatrix[0].xyz)), dot(e, normalize(instanceMatrix[1].xyz)), dot(e, normalize(instanceMatrix[2].xyz)), length(e)); }
        vWP = (instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp int; uniform highp sampler2D uShape; uniform int uLevel; uniform float uDull; uniform vec3 uBase;
        flat varying vec4 vState, vWay, vEye, vLook, vCany; varying vec3 vL, vLN, vWP, vWN;${UNIFORMS_GLSL}${SKY_GLSL}${EDGE_GLSL}${ctx.noiseGLSL}${near ? STREET_GLSL + INSIDE_GLSL : ''}
        vec4 spec(int i) { return texelFetch(uShape, ivec2(i, int(vLook.x)), 0); }${LOOK_GLSL}
        vec3 tilt = vec3(0.0); float water = 0.0; // of the surface: drops and orange peel, as a turn of the normal`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float vPart = vWay.z; vec4 H = spec(0), uAxle = spec(1), uLampY = spec(2), uLampX = spec(3), uDoor = spec(4), uGate = spec(5), uGateY = spec(6), uIn = spec(9);
        if (vState.x >= 2.0 && ditherAt(gl_FragCoord.xy) < floor(vState.x * 0.5) / 31.0) discard; // at the end of a motorway: write() knows the road
        #ifdef NEAR
          bool leaf = uLevel == 5, within = leaf && abs(vEye.x) < H.z && abs(vEye.z) < H.w; // the rider looks out through an open door
          if (within && vPart == 1.0) discard;
          if (!leaf && nearShare(vEye.w) <= ditherAt(gl_FragCoord.xy)) discard; // fades into the simpler model, which leaves out the same dots
        #else
          if (nearShare(vEye.w) > ditherAt(gl_FragCoord.xy)) discard;
        #endif
        bool idle = vState.x < 0.0; // parked
        float who = fract(vState.z) * 2.0, coat = 0.0, metal = 0.0, R = H.y; vec3 seen = vec3(0.0), paint = diffuseColor.rgb, eyeAt = vL, veil = vec3(1.0); bool peer = false, through = false; float driven = 1.0, lampIn = 0.0; // peer: look into the cabin, which every pane and door does in one place further down: inlined three times over it cost three times as much
        vec3 ray = normalize(vL - vEye.xyz), wdir = normalize(vWP - (cameraPosition - uBase)), n0 = normalize(vLN);
        if (idle && smoothstep(330.0, 400.0, distance(vWP, (cameraPosition - uBase))) > ditherAt(gl_FragCoord.xy)) discard;
        vec3 P = vL; float pz = fwidth(P.z) + 1e-4, py = fwidth(P.y) + 1e-4, ax = abs(P.x), pax = fwidth(P.x) + 1e-4, px = max(length(dFdx(vWP)), length(dFdy(vWP))) + 1e-5;
        vec4 toAxle = abs(P.z - uAxle); float axle = min(min(toAxle.x, toAxle.y), min(toAxle.z, toAxle.w));
        bool gate = vPart != 2.0 && vPart < 7.5 && P.x < -0.6 && P.y > uGateY.x && P.y < uGateY.y && ((P.z > uGate.x && P.z < uGate.y) || (P.z > uGate.z && P.z < uGate.w)) && length(vec2(P.y - R, axle)) > R + ${ARCH}, hole = false, sheet = false;
        float rough = 0.35, gloss = 0.05, blink = 0.0, head = 0.0, strip = 0.0, tail = 0.0, stop = 0.0, plate = 0.0, back = 0.0, bar = 0.0; float murk = 0.0; bool skin = vPart < 0.5 || vPart == 5.0;
        #ifdef NEAR
          uSeat = spec(7); uRoom = spec(8); uWall = uIn.x;
        #else
          vec4 uRoom = spec(8);
        #endif
        if (skin) {
          diffuseColor.rgb = liveryOn(uGateY.w, vPart, P, n0, who, uRoom, H.w, vPart > 4.5 ? vec3(0.60, 0.60, 0.58) : paint, py, pz); paint = diffuseColor.rgb;
          float side = smoothstep(0.6, 0.8, abs(n0.x)), nose = smoothstep(H.w - 0.38 - pz, H.w - 0.38 + pz, P.z), rump = smoothstep(H.w - 0.26 - pz, H.w - 0.26 + pz, -P.z), body = step(vPart, 0.5);
          float gaps = max(seam(P.z - uDoor.x, pz), max(seam(P.z - uDoor.y, pz), seam(P.z - uDoor.z, pz))) * side * smoothstep(uLampX.w + 0.10, uLampX.w + 0.16, P.y);
          vec2 cap = abs(vec2(P.z + H.w * 0.71, P.y - uLampY.w + 0.10)) - 0.06; gaps = max(gaps, step(P.x, 0.0) * step(H.w, 2.9) * side * seam(length(max(cap, 0.0)) + min(max(cap.x, cap.y), 0.0) - 0.02, px)); // fuel flap
          #ifdef NEAR
            if (leaf) gaps = 0.0;
          #endif
          float grip = max(band(P.z, uDoor.y + 0.08, uDoor.y + 0.26, pz), band(P.z, uDoor.z + 0.08, uDoor.z + 0.26, pz)) * band(P.y, uLampY.w - 0.1, uLampY.w - 0.07, py) * side;
          diffuseColor.rgb *= (1.0 - 0.8 * gaps * body) * (1.0 - 0.5 * grip * body);
          float sill = 1.0 - smoothstep(uLampX.w + 0.07 - py, uLampX.w + 0.07 + py, P.y), sig = uDoor.w;
          // Grille and the intake under it, each kind its own pattern.
          float inner = uLampX.x - (sig < 1.5 && sig > 0.5 ? -0.1 : 0.05), over = sig > 0.5 && sig < 1.5 ? 0.0 : (1.0 - smoothstep(inner - pax, inner + pax, ax)) * band(P.y, uLampY.x - (sig > 2.5 ? 0.10 : 0.02), uLampY.y + 0.01, py), under = (1.0 - smoothstep(0.60 - pax, 0.60 + pax, ax)) * band(P.y, uLampX.w + 0.10, max(uLampY.x - 0.13, uLampX.w + 0.16), py);
          float ribs = sig < 0.5 ? sin(P.y * 200.0) : sig < 2.5 ? sin(P.x * 150.0 + (mod(floor(P.y * 40.0), 2.0)) * 1.57) * sin(P.y * 251.0) : sig < 3.5 ? sin(P.x * 90.0) : sin(P.y * 120.0), grille = nose * body * max(over, under), rim = nose * body * over * (1.0 - band(ax, -1.0, inner - 0.018, pax) * band(P.y, uLampY.x - (sig > 2.5 ? 0.10 : 0.02) + 0.014, uLampY.y - 0.006, py));
          float dark = max(sill * body, grille);
          #ifndef NEAR
            dark = max(dark, body * (1.0 - smoothstep(R + 0.055 - py, R + 0.055 + py, length(vec2(P.y - R, axle)))));
          #endif
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012) + vec3(0.05, 0.052, 0.055) * grille * smoothstep(0.1, 0.6, ribs) * detail(px), dark); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42), rim * step(1.5, sig)); 
          rough = mix(rough, 0.6, dark); gloss *= 1.0 - dark; metal = rim; murk = grille;
          // Lamps.
          float in0 = nose > 0.5 ? uLampX.x : uLampX.y, out0 = H.z - 0.03, y0 = nose > 0.5 ? uLampY.x : uLampY.z, y1 = nose > 0.5 ? uLampY.y : uLampY.w; vec2 half0 = vec2(out0 - in0, y1 - y0) * 0.5, at = vec2(ax - in0 - half0.x, P.y - y0 - half0.y); at.x = min(at.x, half0.x * 0.95);
          float lens = (nose * body + rump * step(vPart == 5.0 ? 9.0 : 0.0, 1.0)) * smoothstep(-half0.x - pax, -half0.x + pax, at.x) * band(at.y, -half0.y, half0.y, py) * step(0.5, max(nose, rump)); vec3 lit3 = vec3(0.0);
          if (lens > 0.0) {
            #ifdef NEAR // behind the lens, a few centimetres deep
              vec3 dl = normalize(P - vEye.xyz); at += vec2(dl.x * sign(P.x), dl.y) / max(abs(dl.z), 0.4) * 0.03;
            #endif
            lit3 = lampsAt(sig, at, half0, max(px, 0.0015), nose > 0.5) * vec3(vec2(1.0 - smoothstep(0.7, 0.9, abs(n0.x)) * vec2(1.0, sig > 3.5 ? 1.0 : 0.0)), 1.0); lit3.z = min(lit3.z, max(lit3.x, lit3.y));
            head = lens * nose * mix(lit3.x, 0.8, smoothstep(0.06, 0.2, px)); strip = lens * nose * lit3.y; tail = lens * rump * lit3.y; stop = lens * rump * lit3.x;
            diffuseColor.rgb = mix(diffuseColor.rgb, nose > 0.5 ? mix(vec3(0.035), vec3(0.62, 0.64, 0.66), lit3.z) : mix(vec3(0.05, 0.003, 0.003), vec3(0.30, 0.012, 0.010), lit3.z), lens); rough = mix(rough, 0.12, lens);
          }
          float onSide = abs(vState.w) > 3.0 ? 1.0 : abs(vState.w) > 0.5 ? step(0.0, -P.x * vState.w) : 0.0; // local -x is the car's right; hazards light both sides
          float beat = fract(uTime * 1.4 + min(abs(vState.w), 9.0)) / 1.4, glow = beat < 0.357 ? 1.0 - exp(-beat / 0.045) : exp((0.357 - beat) / 0.07); // a filament takes its time
          blink = onSide * glow * lens * smoothstep(half0.x * 0.35, half0.x * 0.5, at.x) * (nose > 0.5 ? 1.0 : band(at.y, -half0.y, half0.y * 0.2, py));
          back = mod(vState.z, 16.0) > 7.0 ? lens * rump * band(at.x, -half0.x, -half0.x * 0.35, pax) : 0.0; // reversing lamps
          plate = step(H.w - 0.24, -P.z) * (1.0 - smoothstep(0.24, 0.24 + pax, ax)) * band(P.y, uLampY.z - 0.18, uLampY.z - 0.05, py) * body;
          #ifdef NEAR
            plate = step(H.w + 0.03, -P.z) * step(ax, 0.242) * step(abs(P.y - uLampY.z + 0.115), 0.068) * body;
            float ink = plate * plateText(vec2(0.5 - P.x / 0.48, (P.y - uLampY.z + 0.18) / 0.13), who);
            coat = (1.0 - dark) * (1.0 - plate) * (vPart > 4.5 ? 0.35 : 1.0); coat = max(coat, lens);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55) * (1.0 - ink), plate);
            if (uGateY.w == 1.0 && side > 0.5 && P.z > 0.15 && P.z < 0.62 && P.y > 0.60 && P.y < 0.69) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03), plateText(vec2((P.x > 0.0 ? 0.62 - P.z : P.z - 0.15) / 0.47, (P.y - 0.585) / 0.12), who + 3.0)); // the number of the cab
          #else
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55), plate);
          #endif
        } else if (vPart < 1.5) { diffuseColor.rgb = vec3(0.010, 0.013, 0.016); rough = 0.06; gloss = 0.13;
          #ifdef NEAR
            diffuseColor.rgb = vec3(0.0); gloss = 0.0;
            float slant = 1.0 / max(abs(dot(ray, n0)), 0.25);
            peer = !leaf; through = leaf; driven = idle ? 0.0 : 1.0; lampIn = max(uLampX.z * 0.8 * max(uNight, 0.7 * uRain), mod(vState.z, 32.0) > 15.5 && uLampX.z < 0.5 ? 0.5 : 0.0); veil = exp(-vec3(0.30, 0.20, 0.23) * slant * (n0.z > 0.3 ? 0.7 : 1.15)); // tinted: the longer the way through the pane, the darker
          #endif
        }
        else if (vPart < 2.5) {
          float r = length(P.yz) / R, pr = fwidth(r) + 1e-3, a = atan(P.y, P.z + 1e-5), kind = uIn.z, spin = smoothstep(8.0, 13.0, vLook.w);
          float rim = (1.0 - smoothstep(0.66 - pr, 0.66 + pr, r)) * smoothstep(0.6, 0.8, abs(n0.x));
          float spokes = kind > 1.5 ? 1.0 - 0.9 * step(0.36, r) * step(r, 0.5) * smoothstep(0.1, 0.35, cos(a * 10.0)) : smoothstep(-0.2, 0.2, cos(a * (kind > 0.5 ? 10.0 : 5.0)) + 0.35 - 0.5 * r) + step(r, 0.16) + smoothstep(0.55, 0.6, r);
          diffuseColor.rgb = mix(vec3(0.014), vec3(0.34, 0.35, 0.37) * mix(0.15, 1.0, clamp(mix(spokes, 0.55 + 0.25 * step(r, 0.16) + 0.1 * sin(r * 60.0) * spin, max(spin, smoothstep(0.05, 0.3, pr))), 0.0, 1.0)), rim);
          rough = mix(0.9, 0.35, rim); gloss = 0.06 * rim; metal = 0.6 * rim;
        } else if (vPart < 3.5) { diffuseColor.rgb = vec3(0.014); rough = 0.6; gloss = 0.02; }
        else if (vPart < 4.5) { // the cab's lamp: an ivory capsule with amber ends
          float mid = 1.0 - smoothstep(0.32 - pax, 0.32 + pax, ax); diffuseColor.rgb = mix(vec3(0.75, 0.40, 0.03), vec3(0.75, 0.68, 0.5), mid); rough = 0.35; bar = mid;
        } else if (vPart < 6.5) { diffuseColor.rgb = uGateY.w > 5.5 ? vec3(0.55, 0.26, 0.01) : mix(vec3(0.40, 0.012, 0.01), vec3(0.6), step(0.55, fract(ax * 2.6))); rough = 0.15; coat = 1.0; }
        else if (vPart < 7.5) { diffuseColor.rgb = vec3(0.40, 0.41, 0.42); rough = 0.3; gloss = 0.25; metal = 1.0; }
        else if (vPart < 8.5) { // tyre: ribs on the tread, a matt wall
          float r = length(P.yz) / R, tread = smoothstep(0.985, 0.995, r), a = atan(P.y, P.z + 1e-5); diffuseColor.rgb = vec3(0.016) * (1.0 - 0.6 * tread * max(step(0.75, fract(ax * 26.0)), step(0.8, fract(a * 11.0 + ax * 4.0)))) + vec3(0.004) * step(abs(r - 0.84), 0.01); rough = 0.85; gloss = 0.01; }
        else if (vPart < 9.5) { float r = length(P.yz) / R, a = atan(P.y, P.z + 1e-5), dim = step(0.6, fract(who * 7.0)); diffuseColor.rgb = mix(vec3(0.24, 0.245, 0.26), vec3(0.03), uIn.z > 1.5 ? 0.45 : dim); if (uIn.z > 1.5) diffuseColor.rgb *= 1.0 - 0.93 * step(0.36, r) * step(r, 0.47) * smoothstep(0.1, 0.35, cos(a * 10.0)); rough = 0.3; gloss = 0.12; metal = 0.8; }
        else if (vPart < 10.5) { diffuseColor.rgb = fract(who * 5.0) < 0.25 ? vec3(0.35, 0.02, 0.015) : vec3(0.10); }
        else { diffuseColor.rgb = vec3(0.012); rough = 0.5; }
        // Road dirt: grey-brown splash low down and behind the wheels in the wet, salt-pale slush in snow. Every car has its own share.
        float share = 0.55 + 0.45 * fract(who * 37.7), muck = max(max(uSnow, 0.45 * uWet), 0.12) * share;
        if (vPart < 1.5 || vPart == 5.0) {
          float splash = 0.5 + 0.25 * sin(P.z * 5.3 + sin(P.y * 11.0)) + 0.25 * sin(P.z * 13.1 + P.y * 17.0), wake = exp(-3.0 * min(min(abs(P.z - uAxle.x + 0.45), abs(P.z - uAxle.y + 0.45)), abs(P.z - uAxle.z + 0.45)));
          #ifdef NEAR
            splash = mix(splash, noise2(vec2(P.z * 3.0 + who * 50.0, P.y * 7.0 + P.x)), 0.7);
          #endif
          float dirt = muck * clamp(smoothstep(1.15, 0.25, P.y - 0.25 * wake + 0.35 * (splash - 0.3)) + 0.5 * step(H.w - 0.4, -P.z) * smoothstep(1.7, 0.5, P.y), 0.0, 1.0) * (vPart < 0.5 ? 0.85 - 0.45 * murk : 0.45);
          #ifdef NEAR // streaks down from edges, dust on what lies flat
            dirt = max(dirt, share * 0.16 * (1.0 - uRain) * (0.5 + 0.5 * smoothstep(0.6, 0.95, n0.y)) * noise2(vec2(P.z * 26.0, P.y * 1.3 + who * 9.0) + P.x * 3.0));
          #endif
          coat *= 1.0 - dirt; diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.075, 0.062, 0.048), vec3(0.33, 0.32, 0.30), uSnow), dirt * (1.0 - 0.9 * max(max(head, strip), max(max(tail, stop), plate))));
          rough = mix(rough, 0.85, dirt); gloss *= 1.0 - dirt;
        }
        // Snow that has settled. A running engine melts it off the bonnet from the middle outwards.
        float melt = idle ? 0.0 : smoothstep(uIn.w - 0.05, uIn.w + 0.12, P.z) * smoothstep(1.25, 0.45, length(vec2(P.x * 1.1, (P.z - mix(uIn.w, H.w, 0.45)) * 0.9)) + 0.2 * sin(P.x * 9.0 + who * 20.0) * sin(P.z * 7.0)) * step(P.z, H.w);
        float lying = uSnow * smoothstep(0.62, 0.92, vWN.y / max(length(vWN), 1e-4)) * (skin || vPart == 4.0 || vPart == 6.0 ? (idle ? 1.0 : 0.88) * (1.0 - melt) : vPart < 1.5 ? (idle ? 0.85 : 0.0) : vPart == 7.0 || vPart == 3.0 ? 0.6 : 0.0);
        if (idle && vPart < 1.5 && vPart > 0.5) lying = max(lying, uSnow * 0.9 * smoothstep(0.25, 0.5, n0.y));
        #ifdef NEAR
          if (lying > 0.0) lying = smoothstep(0.32, 0.62, lying * (0.75 + 0.5 * noise2(P.xz * 9.0 + who * 60.0)));
        #endif
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.83, 0.88), lying);
        gloss *= 1.0 - lying; coat *= 1.0 - lying; veil *= 1.0 - lying; metal *= 1.0 - lying;
        float lit_ = 0.8 * max(uNight, 0.7 * uRain);
        #ifdef NEAR
          if (leaf && vPart > 2.5 && n0.x > 0.5) { diffuseColor.rgb = vec3(0.05); rough = 0.75; } // lining
          if (!leaf && gate && vState.z > 15.5) {
        #else
          if (gate && vState.z > 15.5) {
        #endif
            hole = true; coat = gloss = head = tail = stop = strip = blink = back = plate = metal = lying = 0.0; rough = 1.0; seen = vec3(0.02) + (uSkyColor + uHorizonColor) * 0.02 + vec3(1.0, 0.86, 0.66) * 0.12 * lit_;
            #ifdef NEAR
              lampIn = max(lit_, 0.4 * uNight); driven = 1.0; veil = vec3(1.0); seen = doorway(eyeAt, ray, uGate, uGateY.xy, lampIn, paint, peer);
            #endif
            diffuseColor.rgb = vec3(0.0);
          }
        if (gate && !hole && uLampX.z > 0.5) { // the leaves of a bus door: glass almost to the floor in a dark frame
          vec2 g_ = P.z > uGate.z && P.z < uGate.w ? uGate.zw : uGate.xy; float u_ = (g_.y - g_.x) * 0.5, m_ = abs(abs(P.z - g_.x - u_) - u_ * 0.5);
          sheet = m_ < u_ * 0.5 - 0.055 && P.y > uGateY.x + 0.16 && P.y < uGateY.y - 0.08; coat = 0.0;
          diffuseColor.rgb = sheet ? vec3(0.010, 0.013, 0.016) : vec3(0.02) * smoothstep(0.004, 0.012, abs(P.z - g_.x - u_)); rough = sheet ? 0.06 : 0.5; gloss = sheet ? 0.13 : 0.03;
          #ifdef NEAR
            if (sheet) { diffuseColor.rgb = vec3(0.0); gloss = 0.0; }
            if (sheet && leaf) { if (within) discard; through = true; }
            else if (sheet) { peer = true; driven = 1.0; lampIn = lit_; veil = vec3(0.70, 0.76, 0.74); }
          #endif
        }
        #ifdef NEAR
          if (peer) seen = cabin(eyeAt, ray, driven, who, lampIn, through) * veil;
          bool pane = sheet || (vPart > 0.5 && vPart < 1.5 && !hole); float flake = 0.0;
          { // orange peel in the lacquer, and rain on it
            vec2 q = n0.y > 0.75 ? P.xz : abs(n0.x) > 0.6 ? P.zy : P.xy; float h = px < 0.008 && coat > 0.0 ? coat * 0.000022 * (noise2(q / 0.008) - 0.5) * detailFade(px, 230.0) : 0.0, steep = 1.0 - n0.y * n0.y;
            if (uRain > 0.02 && (coat > 0.2 || pane) && px < 0.010) {
              float wet = uRain * (1.0 - smoothstep(0.005, 0.010, px)), bead = 0.0;
              vec4 r = spec(10), u = spec(11); vec3 up = vec3(0.0, u.y, -u.x), from = P - vec3(0.0, r.zw); vec2 f = vec2(P.x, dot(from, up));
              if (pane && !idle && n0.z > 0.3) { // the two fans of the wipers: swept clean, then it gathers again
                float swept = 0.0, now = 1.75 * wipeNow();
                for (int i = 0; i < 2; i++) { vec2 g = f - vec2(i == 0 ? r.x : r.y, 0.0); float a = atan(g.y, -g.x), l = length(g); swept = max(swept, step(0.10, l) * step(l, u.z) * step(-0.02, a) * step(a, 1.75) * (0.55 + 0.45 * smoothstep(0.9, 0.0, abs(a - now)))); }
                wet *= 1.0 - 0.92 * swept;
              }
              bead = beadsAt(q, steep, uRain) * step(0.02, wet) * smoothstep(0.0, 0.25, wet); water = bead; h += bead * 0.0011;
            }
            vec3 n = normalize(vWN), sx = dFdx(vWP), sy = dFdy(vWP), r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1);
            tilt = -(sign(det) * (dFdx(h) * r1 + dFdy(h) * r2)) / max(abs(det), 1e-9); tilt *= min(1.0, 0.8 / max(length(tilt), 1e-4));
          }
          if (skin && vLook.y > 0.5 && coat > 0.05) { // metal flakes, in cells about a pixel wide
            float cell = max(0.0006, exp2(ceil(log2(px * 0.9)))); vec3 g = floor(P / cell); vec2 f = hash22(g.xy + g.z * 37.0); flake = (1.0 - smoothstep(0.004, 0.012, px)) * coat;
            vec3 fn = normalize(normalize(vWN) + (vec3(f, hash21(f * 911.0 + g.xy)) - 0.5) * 0.7), hv = normalize(uSunDir - wdir); float s = max(dot(fn, hv), 0.0); s *= s; s *= s; s *= s; s *= s; s *= s; flake *= s * step(0.6, f.x);
          }
        #endif`.replace('detail(px)', near ? 'detailFade(px, 30.0)' : '(1.0 - smoothstep(0.01, 0.03, px))').replace('wipeNow()', 'wipe_(uTime, uRain, fract(vState.z))'))
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = max(mix(mix(rough, rough * 0.6, uWet), 0.9, lying), 0.4 * max(uNight, uCloud)); // no sharp point of light from a sky without a sun`)
      .replace('#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>
        #ifdef USE_CLEARCOAT
          clearcoatNormal = normalize(clearcoatNormal + mat3(viewMatrix) * tilt);
        #endif`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = coat; material.clearcoatRoughness = max(material.clearcoatRoughness, 0.45 * max(uNight, uCloud));
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 wn = normalize(normalize(vWN) + tilt), wv = wdir, r = reflect(wv, wn);
          float facing = clamp(abs(dot(wv, wn)), 0.0, 1.0), fres = pow(1.0 - facing, 5.0);
          #ifdef NEAR
            float mirror_ = 0.05 + 0.95 * fres; vec3 image = vec3(0.0);
            for (int k = through ? 0 : 1, m = pane || coat > 0.02 || metal > 0.02 ? 2 : 1; k < m; k++) { // the street behind the car, then the street in its mirror: a loop, so that the code is there once
              vec3 c = street(k == 0 ? wdir : r, vWP, k == 0 ? 1.0 : pane ? 0.8 : metal > 0.5 ? 0.2 : 0.55); if (k == 0) seen += c * veil * 0.72; else image = c;
            }
            if (pane) totalEmissiveRadiance = (seen * (1.0 - mirror_) + image * mirror_ + (uSkyColor * 0.35 + uHorizonColor * 0.45) * water * 0.05) * (1.0 - lying);
            else {
              totalEmissiveRadiance = image * mirror_ * coat;
              if (skin && vLook.y > 0.5) { // flakes give back a blurred street in the colour of the paint, less of it at a glancing angle; pearl turns
                vec3 tint = paint * mix(1.35, 0.55, 1.0 - facing); if (vLook.y > 1.5) tint = mix(tint, paint.gbr * 0.8, 0.45 * smoothstep(0.35, 0.9, 1.0 - facing));
                totalEmissiveRadiance += (blurred(reflect(wv, normalize(vWN)), vWP.y) * 0.30 + uSunColor * flake * 0.22 * getSun()) * tint * coat;
              }
              if (metal > 0.02) totalEmissiveRadiance += image * diffuseColor.rgb * metal * 1.1;
              if (vPart == 4.0 || (vPart > 7.5 && vPart < 8.5)) totalEmissiveRadiance += skyColor(vec3(r.x, max(r.y, 0.0), r.z)) * gloss * 0.5;
            }
          #else
            // Sky seen in the lacquer and glass; near the horizon the street walls are in the way.
            vec3 above = skyColor(vec3(r.x, max(r.y, 0.0), r.z)); if (vPart > 0.5 && vPart < 1.5) above = mix(vec3(dot(above, vec3(0.25, 0.6, 0.15))), above, 0.4) * 0.6 + uHorizonColor * 0.12; // through the glass one sees a grey room too: the bare sky made it a blue lamp
            totalEmissiveRadiance += above * mix(0.18, 1.0, smoothstep(0.1, 0.65, r.y + 0.12 * sin(r.x * 9.0 + vWP.x * 0.21) + 0.10 * sin(r.z * 11.0 + vWP.z * 0.23))) * smoothstep(-0.25, 0.1, r.y) * gloss * (1.0 + 2.0 * fres);
          #endif
          if (hole) totalEmissiveRadiance = seen;
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * uNight * (0.16 + 0.22 * max(wn.y, 0.0)); // street lamps
          float lights = idle ? 0.0 : clamp(smoothstep(0.12, 0.4, uNight) + max(0.7 * max(uWet, uSnowfall), smoothstep(0.6 * who, 0.6 * who + 0.2, uDull)), 0.0, 1.0); // in fog, rain and snow one driver after another switches them on
          float braking = mod(max(vState.x, 0.0), 2.0), on = 1.0 - blink;
          totalEmissiveRadiance += (vec3(1.0, 0.93, 0.80) * head * lights * 6.5 * (1.0 + 1.4 * smoothstep(0.06, 0.2, px)) + vec3(0.93, 0.96, 1.0) * strip * mix(0.9, 1.6, lights)) * on * (idle ? 0.0 : 1.0) * sqrt(vLook.z); // far away a lamp is smaller than a pixel but dazzles all the same; the root: at a fifth, a queue 200 m away was grey
          totalEmissiveRadiance += vec3(1.0, 0.035, 0.02) * (tail * (1.3 * lights + 1.2 * braking) + stop * (0.12 * lights + 4.2 * braking)) * on * (1.0 - back) * (0.4 + 0.6 * vLook.z);
          totalEmissiveRadiance += vec3(1.0, 0.36, 0.02) * blink * 4.0 + vec3(1.0, 0.96, 0.88) * back * 4.0;
          totalEmissiveRadiance += vec3(0.5, 0.48, 0.42) * plate * lights * 0.4;
          if (vPart == 3.0 && H.w < 3.0 && n0.z < -0.2 && P.z < -0.5) totalEmissiveRadiance += vec3(1.0, 0.03, 0.02) * step(ax, 0.17) * step(uRoom.w - 0.055, P.y) * braking * 3.5; // third brake lamp, at the top of the rear window
          if (vPart == 4.0) totalEmissiveRadiance += (1.0 - lying) * mix(vec3(1.0, 0.45, 0.05) * 0.25, vec3(1.0, 0.80, 0.46), bar) * (mod(vState.z, 8.0) > 1.5 ? mix(0.35, 1.9, lights) : 0.02);
          #ifndef NEAR
          if (uLampX.z > 0.5 && vPart > 0.5 && vPart < 1.5) totalEmissiveRadiance += vec3(0.80, 0.72, 0.55) * lights * mix(0.05, 0.34, smoothstep(0.6, 0.8, abs(n0.x)))
            * (0.35 + 0.65 * smoothstep(1.4, 2.5, P.y)) * (1.0 - 0.75 * band(fract(P.z / 0.9), 0.2, 0.75, pz) * (1.0 - smoothstep(1.7 - py, 1.7 + py, P.y))); // lit bus cabin, seat backs
          #endif
        }`.replace('getSun()', 'smoothstep(0.0, 0.2, dot(normalize(vWN), uSunDir))'))
      .replace('vec3 tilt = vec3(0.0);', `float wipe_(float t, float rain, float seed) { return 0.5 - 0.5 * cos(t * mix(3.4, 5.6, rain) + seed * 12.0); }
        vec3 tilt = vec3(0.0);`);
  };
  mat.customProgramCacheKey = () => 'traffic-car' + (near ? '-near' : '');
  return addRim(mat, ctx, 0.6);
}
function shadowOf(ctx, own) { // the same pull for the shadow map
  const m = new ctx.THREE.MeshDepthMaterial({ depthPacking: ctx.THREE.RGBADepthPacking });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, own, { uSnow: ctx.uniforms.uSnow, uRain: ctx.uniforms.uRain, uSnowfall: ctx.uniforms.uSnowfall, uTime: ctx.uniforms.uTime });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + PULL_GLSL).replace('#include <begin_vertex>', 'vec3 transformed, n_, q_; float part_; pull(transformed, n_, q_, part_); transformed *= 1.0 - max(0.0, floor(aState.x * 0.5)) / 31.0; /* the shadow shrinks with a car that dissolves */');
  };
  m.customProgramCacheKey = () => 'traffic-car-depth';
  return m;
}

// sRGB hex, plain fleet colours. Repeats are weights.
const PAINT = [0x0b0c0e, 0x0b0c0e, 0x111317, 0x16181c, 0xe4e4e0, 0xe4e4e0, 0xd8d8d4, 0x8d9196, 0x9ea2a6, 0x5a5e63, 0x3c4045, 0x2a2d31, 0x1a2a47, 0x24395c, 0x5a1015, 0x7a1a1a, 0x1f3329, 0x8a7d68, 0x4a3b30];
const TRUCKS = [0xe6e4dc, 0xd8d3c4, 0x8c9296, 0x35506b, 0x5a1a16, 0x9a7a2c, 0x2b3b33];
const LISTS = { cab: [0xe39a0a], van: [0xe8e8e4, 0xe8e8e4, 0xdcdcd8, 0x9a9da0, 0x2b2e33, 0x20344f, 0x5b2f22, 0x39503f], step: [0xe6e4dc, 0xe6e4dc, 0xcfd2cd, 0x8fa39a, 0x4d6478, 0xc9b98e], bus: [0x1d5c63, 0x1d5c63, 0x27496b],
  truck: TRUCKS, tow: TRUCKS, ambulance: [0xe8e8e4], engine: [0x8e1512], patrol: [0x1c2733] };
// A cyclist: city bicycle, helmet, rucksack. aPart: 0 jacket, 1 skin, 2 rubber and saddle, 3 rucksack, 4 helmet, 5 frame, 6 and 7 lamps,
// 8 wheels, 10 and 11 legs. Legs are drawn straight (y: 0 hip, 1 knee, 2 ankle) and bent to the pedals by the vertex shader.
function cyclists(ctx, n) {
  const { THREE } = ctx, { quad, box, build } = builder();
  const tube = (a, b, ra, rb, p, k = 10, broad = 1) => { // broad: that much wider than deep
    const d = b.map((v, i) => v - a[i]), l = Math.hypot(...d), e = d.map(v => v / l), u = Math.abs(e[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
    const w = [e[1] * u[2] - e[2] * u[1], e[2] * u[0] - e[0] * u[2], e[0] * u[1] - e[1] * u[0]], wl = Math.hypot(...w), x = w.map(v => v / wl), y = [e[1] * x[2] - e[2] * x[1], e[2] * x[0] - e[0] * x[2], e[0] * x[1] - e[1] * x[0]];
    const at = (c, r, q) => c.map((v, i) => v + r * (Math.cos(q) * x[i] + Math.sin(q) * y[i]) * (i ? 1 : broad)), mid = a.map((v, i) => (v + b[i]) / 2);
    for (let i = 0; i < k; i++) { const q = (i / k) * 2 * Math.PI, s = ((i + 1) / k) * 2 * Math.PI; quad(at(a, ra, q), at(a, ra, s), at(b, rb, s), at(b, rb, q), p, mid); quad(a, at(a, ra, q), at(a, ra, s), a, p, mid); quad(b, at(b, rb, q), at(b, rb, s), b, p, mid); }
  };
  const ball = (c, s, p, from = -0.5) => { const at = (a, b) => { const q = (a / 10) * 2 * Math.PI, e = (from + (b / 5) * (0.5 - from)) * Math.PI; return [c[0] + s[0] * Math.cos(e) * Math.cos(q), c[1] + s[1] * Math.sin(e), c[2] + s[2] * Math.cos(e) * Math.sin(q)]; }; for (let a = 0; a < 10; a++) for (let b = 0; b < 5; b++) quad(at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b + 1), p, c); };
  for (const z of [-0.53, 0.53]) {
    const at = (i, r, x) => [x, 0.34 + r * Math.cos((i / 20) * 2 * Math.PI), z + r * Math.sin((i / 20) * 2 * Math.PI)];
    for (let i = 0; i < 20; i++) { const ref = at(i + 0.5, 0.325, 0); for (const x of [-0.016, 0.016]) quad(at(i, 0.31, x), at(i, 0.34, x), at(i + 1, 0.34, x), at(i + 1, 0.31, x), 8, ref); quad(at(i, 0.34, -0.016), at(i, 0.34, 0.016), at(i + 1, 0.34, 0.016), at(i + 1, 0.34, -0.016), 8, ref); }
    for (let i = 0; i < 20; i += 2.5) tube([0, 0.34, z], at(i, 0.315, 0), 0.004, 0.004, 8, 3);
  }
  const rod = (y0, z0, y1, z1, x0 = 0, x1 = 0) => tube([x0, y0, z0], [x1, y1, z1], 0.016, 0.016, 5, 5);
  rod(0.34, -0.53, 0.3, -0.05); rod(0.34, -0.53, 0.82, -0.17); rod(0.3, -0.05, 0.92, -0.21); rod(0.82, -0.17, 0.84, 0.36); rod(0.3, -0.05, 0.72, 0.4); rod(0.34, 0.53, 1.0, 0.34); rod(1, 0.34, 1.02, 0.3, 0, -0.25); rod(1, 0.34, 1.02, 0.3, 0, 0.25);
  box(0, 0.95, -0.24, 0.14, 0.05, 0.25, 2); box(0, 0.9, 0.42, 0.05, 0.05, 0.05, 6); box(0, 0.78, -0.28, 0.05, 0.05, 0.03, 7);
  tube([0, 0.9, -0.23], [0, 1.18, -0.1], 0.125, 0.125, 0, 14, 1.3); tube([0, 1.18, -0.1], [0, 1.36, 0], 0.125, 0.13, 0, 14, 1.3); tube([0, 1.36, 0], [0, 1.46, 0.06], 0.13, 0.06, 0, 14, 1.35); tube([0, 1.42, 0.05], [0, 1.54, 0.12], 0.05, 0.05, 1);
  ball([0, 1.62, 0.15], [0.085, 0.115, 0.1], 1); ball([0, 1.65, 0.13], [0.105, 0.1, 0.14], 4, 0); box(0, 1.24, -0.25, 0.27, 0.36, 0.14, 3);
  for (const s of [-1, 1]) {
    ball([s * 0.17, 1.39, 0.03], [0.07, 0.065, 0.07], 0);
    tube([s * 0.17, 1.4, 0.05], [s * 0.24, 1.17, 0.13], 0.055, 0.045, 0); tube([s * 0.24, 1.17, 0.13], [s * 0.23, 1.05, 0.31], 0.045, 0.035, 0); ball([s * 0.23, 1.05, 0.33], [0.035, 0.035, 0.045], 1);
    const p = s < 0 ? 10 : 11;
    tube([s * 0.09, 0, 0], [s * 0.09, 1, 0], 0.08, 0.058, p); tube([s * 0.09, 1, 0], [s * 0.09, 2, 0], 0.058, 0.036, p); box(s * 0.09, 2.06, 0.06, 0.08, 0.1, 0.25, p);
  }
  const g = build(THREE), go = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aGo', go); // metres ridden, chance, braking
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms);
    const bent = `
      vec3 P = position, N = normal; vSeed = aGo.y; vPart = aPart; vBrake = aGo.z;
      if (aPart == 8.0) { float a = aGo.x / 0.34, c = cos(a), d = sin(a), z = position.z > 0.0 ? 0.53 : -0.53; P.yz = vec2(0.34, z) + mat2(c, d, -d, c) * (position.yz - vec2(0.34, z)); N.yz = mat2(c, d, -d, c) * N.yz; }
      if (aPart > 9.0) {
        float a = aGo.x / 0.95 + (aPart > 10.5 ? 3.1416 : 0.0); // the pedals go round once in 6 m
        vec2 hip = vec2(0.93, -0.18), foot = vec2(0.39, -0.08) + 0.17 * vec2(cos(a), sin(a)), way = foot - hip; float l = length(way); way /= l; // y, z
        vec2 knee = hip + way * l * 0.5 + vec2(-way.y, way.x) * -sqrt(max(0.43 * 0.43 - l * l * 0.25, 0.0));
        vec2 from = position.y < 1.0 ? hip : knee, to = position.y < 1.0 ? knee : foot, dir = normalize(to - from); float k = position.y < 1.0 ? position.y : min(position.y - 1.0, 1.0);
        P.yz = mix(from, to, k) + (position.y > 2.0 ? vec2(1.8 - position.y * 0.9, position.z) : vec2(-dir.y, dir.x) * -position.z);
        N.yz = position.y > 2.0 ? vec2(-normal.y, normal.z) : dir * normal.y + vec2(dir.y, -dir.x) * normal.z; // with the ends of the tubes: a normal of length 0 is a white blob in the rain
      }`;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPart; attribute vec3 aGo; flat varying float vPart, vSeed, vBrake;')
      .replace('#include <beginnormal_vertex>', bent + '\nvec3 objectNormal = N;').replace('#include <begin_vertex>', 'vec3 transformed = P;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nflat varying float vPart, vSeed, vBrake;' + UNIFORMS_GLSL)
      .replace('#include <color_fragment>', `
        vec3 jacket = diffuseColor.rgb * vColor;
        diffuseColor.rgb = vPart < 0.5 ? jacket : vPart < 1.5 ? mix(vec3(0.13, 0.07, 0.045), vec3(0.62, 0.40, 0.29), fract(vSeed * 7.3)) : vPart < 2.5 || abs(vPart - 8.0) < 0.5 ? vec3(0.02) : vPart < 3.5 ? mix(vec3(0.03), vec3(0.12, 0.08, 0.05), step(0.5, fract(vSeed * 3.1)))
          : vPart < 4.5 ? mix(vec3(0.6), vec3(0.03), step(0.4, fract(vSeed * 5.7))) : vPart < 5.5 ? mix(vec3(0.03, 0.09, 0.08), vec3(0.25, 0.03, 0.02), step(0.6, fract(vSeed * 11.0))) : vPart < 7.5 ? vec3(0.2) : mix(vec3(0.02, 0.025, 0.045), vec3(0.09, 0.08, 0.065), fract(vSeed * 13.0));`)
      .replace('#include <emissivemap_fragment>', `
        float lamps_ = clamp(uNight * 2.0 + 0.6 * uRain, 0.0, 1.0);
        if (vPart > 5.5 && vPart < 6.5) totalEmissiveRadiance = vec3(1.0, 0.95, 0.85) * 5.0 * lamps_; else if (vPart > 6.5 && vPart < 7.5) totalEmissiveRadiance = vec3(1.0, 0.03, 0.02) * (3.0 * lamps_ + 0.2);
        else totalEmissiveRadiance = diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * uNight * 0.2;`);
  };
  mat.customProgramCacheKey = () => 'traffic-cyclist';
  const mesh = new THREE.InstancedMesh(g, addRim(mat, ctx, 0.5), n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
  mesh.name = 'traffic cyclists'; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  return { mesh, go };
}
const JACKETS = [0x1d2733, 0x7a1f1c, 0xc8a23a, 0x2f5d50, 0x9a9da0, 0x31486e, 0x111214, 0xb7592b];

// ---------------------------------------------------------------- aboard
// The room of a bus or a cab for whoever rides in it: drawn only while sim.aboard is that vehicle and the camera is inside. The outer body is
// not seen from within (its faces point away), its glass neither: the city stands in the windows as it is. Walls are open at the doors.
const ROOMS = { cab: 'cab', bus: 'bus', artic: 'artic' };
function roomShell(b, body) { // part here: 0 wall, 1 ceiling, 2 floor, 3 seat, 4 pole, 5 dark, 6 lamp, 7 pane (glass from within), 8 skin, 9 cloth, 10 hair
  const { box, slab, quad } = b, spec = SHAPES[body], [z0, gap, cy, sx, rows, dash] = spec.inside, gate = GATES[body], long = spec.header || spec.cab.header;
  const tube = (a, c, r, p, n = 8) => { const d = c.map((v, i) => v - a[i]), l = Math.hypot(...d), e = d.map(v => v / l), u = Math.abs(e[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], x = [e[1] * u[2] - e[2] * u[1], e[2] * u[0] - e[0] * u[2], e[0] * u[1] - e[1] * u[0]], y = [e[1] * x[2] - e[2] * x[1], e[2] * x[0] - e[0] * x[2], e[0] * x[1] - e[1] * x[0]], k = Math.hypot(...x), at = (o, q) => o.map((v, i) => v + (r / k) * (Math.cos(q) * x[i] + Math.sin(q) * y[i])), mid = a.map((v, i) => (v + c[i]) / 2); for (let i = 0; i < n; i++) { const s = (i / n) * 6.2832, t = ((i + 1) / n) * 6.2832; quad(at(a, s), at(a, t), at(c, t), at(c, s), p, mid); } };
  const ball = (c, s, p) => { const at = (i, j) => { const q = (i / 12) * 6.2832, e = (j / 8 - 0.5) * Math.PI; return [c[0] + s[0] * Math.cos(e) * Math.cos(q), c[1] + s[1] * Math.sin(e), c[2] + s[2] * Math.cos(e) * Math.sin(q)]; }; for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), p, c); };
  const pad = (x, y, z, w, h, d, p, r, t = 0) => { // a box with round edges, tilted nose down by t
    const c = Math.cos(t), s = Math.sin(t), o = [x, y, z], at = (i, j) => { i &= 15; const a = ((i >> 2) + (i & 3) / 3) * Math.PI / 2, e = ((j & 3) / 3 - (j < 4 ? 1 : 0)) * Math.PI / 2, u = [1, -1, -1, 1][i >> 2], v = [1, 1, -1, -1][i >> 2], X = u * (w / 2 - r) + r * Math.cos(e) * Math.cos(a), Y = (j < 4 ? -1 : 1) * (h / 2 - r) + r * Math.sin(e), Z = v * (d / 2 - r) + r * Math.cos(e) * Math.sin(a); return [x + X, y + Y * c - Z * s, z + Y * s + Z * c]; };
    for (let i = 0; i < 16; i++) for (let j = 0; j < 7; j++) quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), p, o); for (const j of [0, 7]) quad(at(0, j), at(4, j), at(8, j), at(12, j), p, o); };
  const seat = (x, z, w) => { slab(x, cy, z, w, 0.13, 0.46, 3, 0.04); slab(x, cy + 0.36, z - 0.25, w, 0.62, 0.1, 3, 0.04, -0.12); };
  const person = (x, z, wheel_) => { tube([x, cy + 0.08, z - 0.05], [x, cy + 0.46, z - 0.13], 0.15, 9, 12); ball([x, cy + 0.44, z - 0.12], [0.2, 0.11, 0.12], 9); ball([x, cy + 0.76, z - 0.07], [0.085, 0.115, 0.1], 8); ball([x, cy + 0.795, z - 0.1], [0.098, 0.1, 0.105], 10); slab(x, cy + 0.752, z + 0.033, 0.022, 0.04, 0.026, 8, 0.008); slab(x, cy + 0.698, z + 0.008, 0.04, 0.009, 0.012, 5, 0); for (const s of [-1, 1]) { slab(x + s * 0.033, cy + 0.775, z + 0.021, 0.02, 0.011, 0.012, 5, 0); slab(x + s * 0.034, cy + 0.795, z + 0.018, 0.03, 0.007, 0.014, 10, 0); } tube([x, cy + 0.5, z - 0.11], [x, cy + 0.68, z - 0.09], 0.05, 8);
    for (const s of [-1, 1]) { const e = [x + s * 0.24, cy + 0.26, z + 0.12], h = wheel_ ? [x + s * 0.16, cy + 0.42, dash - 0.32] : [x + s * 0.08, cy + 0.16, z + 0.26]; tube([x + s * 0.18, cy + 0.46, z - 0.11], e, 0.05, 9); tube(e, h, 0.036, 9); ball(h, [0.04, 0.04, 0.05], 8); tube([x + s * 0.09, cy + 0.12, z], [x + s * 0.11, cy + 0.12, z + 0.42], 0.075, 9); } };
  const wheelAt = x => { for (let i = 0; i < 20; i++) { const p = q => [x + 0.175 * Math.cos(q), cy + 0.36 + 0.158 * Math.sin(q), dash - 0.28 - 0.075 * Math.sin(q)]; tube(p((i / 20) * 6.2832), p(((i + 1) / 20) * 6.2832), 0.014, 5, 5); } for (const q of [0, Math.PI, -Math.PI / 2]) tube([x, cy + 0.36, dash - 0.28], [x + 0.17 * Math.cos(q), cy + 0.36 + 0.155 * Math.sin(q), dash - 0.28 - 0.07 * Math.sin(q)], 0.013, 5, 5); };
  const panels = S => { // the inner side of the walls: under the windows, posts between them, over them
    const { y0, y1, w0, w1, zb, zt, parts } = S.cab, m = zb.length - 1, foot = long ? 0.38 : 0.25, top = long ? 0.84 : 0.94, t = 0.035;
    for (const s of [-1, 1]) for (let i = 0; i < m; i++) {
      const open = gate.at.some(([a, c]) => s < 0 && zb[i] <= c + 0.02 && zb[i + 1] >= a - 0.02), at = (j, k, d = t) => [s * (w0 + (w1 - w0) * k - d), y0 + (y1 - y0) * k, zb[j] + (zt[j] - zb[j]) * k], ref = [s * 9, 1.2, (zb[i] + zb[i + 1]) / 2];
      if (!open) quad([s * (w0 - t), foot, zb[i]], at(i, 0), at(i + 1, 0), [s * (w0 - t), foot, zb[i + 1]], 0, ref);
      if (!open && parts[i] !== 1) quad(at(i, 0), at(i, 1), at(i + 1, 1), at(i + 1, 0), parts[i] === 3 ? 5 : 0, ref);
      if (!open && parts[i] === 1) { quad(at(i, top), at(i, 1), at(i + 1, 1), at(i + 1, top), 1, ref); quad(at(i, 0, 0.012), at(i, top, 0.012), at(i + 1, top, 0.012), at(i + 1, 0, 0.012), 7, ref); }
      if (open && long) quad(at(i, 0.86), at(i, 1), at(i + 1, 1), at(i + 1, 0.86), 1, ref);
    }
    for (const [i, glass] of [[0, S.cab.front], [m, S.cab.rear]]) { const o = i ? 1 : -1, at = (e, k) => [e * (w0 + (w1 - w0) * k - t), y0 + (y1 - y0) * k, zb[i] + (zt[i] - zb[i]) * k + o * 0.02], ref = [0, 1.2, zb[i] - o * 9]; if (S === spec || (i ? S.tail : !S.tail)) quad(at(-1, 0), at(1, 0), at(1, 1), at(-1, 1), glass ? 7 : 0, ref); }
    quad([-w1, y1 - 0.03, zt[0]], [w1, y1 - 0.03, zt[0]], [w1, y1 - 0.03, zt[m]], [-w1, y1 - 0.03, zt[m]], 1, [0, 9, 0]);
    quad([-w0, foot, zb[0]], [w0, foot, zb[0]], [w0, foot, zb[m]], [-w0, foot, zb[m]], 2, [0, -9, 0]);
    return y1;
  };
  if (!long) {
    panels(spec); const { w0 } = spec.cab;
    for (const s of [-1, 1]) { const x = s * sx; pad(x, cy, z0, 0.5, 0.16, 0.5, 3, 0.06); pad(x, cy + 0.36, z0 - 0.25, 0.5, 0.62, 0.13, 3, 0.055, -0.12); pad(x, cy + 0.77, z0 - 0.31, 0.27, 0.17, 0.1, 3, 0.045, -0.12); for (const e of [-0.06, 0.06]) tube([x + e, cy + 0.62, z0 - 0.29], [x + e, cy + 0.72, z0 - 0.305], 0.007, 6, 6); }
    pad(0, cy, z0 - gap, 1.24, 0.17, 0.52, 3, 0.065); pad(0, cy + 0.36, z0 - gap - 0.27, 1.24, 0.6, 0.14, 3, 0.06, -0.15); for (const s of [-1, 1]) pad(s * sx, cy + 0.72, z0 - gap - 0.34, 0.25, 0.14, 0.09, 3, 0.04, -0.15);
    for (const s of [-1, 1]) { const x = s * (w0 - 0.06); pad(x, cy + 0.2, z0 - gap + 0.12, 0.07, 0.05, 0.42, 5, 0.022); pad(x, cy + 0.2, z0 + 0.15, 0.07, 0.05, 0.42, 5, 0.022); tube([x - s * 0.01, cy + 0.33, z0 - gap + 0.3], [x - s * 0.01, cy + 0.33, z0 - gap + 0.42], 0.011, 6, 6); } // arm rests and handles
    slab(0, cy + 0.2, dash + 0.05, w0 * 1.9, 0.32, 0.42, 5, 0.06); slab(0, cy - 0.02, z0 + 0.35, 0.2, 0.2, 0.8, 5, 0.03); slab(0.0, cy + 0.32, dash - 0.17, 0.22, 0.14, 0.02, 6, 0); slab(sx, cy + 0.38, dash - 0.15, 0.3, 0.09, 0.02, 6, 0); wheelAt(sx); person(sx, z0, true);
    slab(0, cy + 0.36, z0 - 0.36, 1.16, 0.34, 0.03, 5, 0); for (const s of [-1, 0, 1]) tube([s * 0.56, cy + 0.5, z0 - 0.36], [s * 0.5, spec.cab.y1 - 0.05, z0 - 0.4], 0.012, 5, 6); slab(0, cy + 0.3, z0 - 0.385, 0.26, 0.17, 0.02, 6, 0); // the divider, and a screen for the fare
    return;
  }
  const secs = spec.sections ?? [spec]; let y1 = 0; for (const S of secs) y1 = panels(S);
  if (spec.joint !== undefined) { box(0, 0.35, 0, 2.3, 0.05, 1.3, 2); for (let i = 0; i < 12; i++) for (const s of [-1, 1]) slab(s * (i % 2 ? 1.17 : 1.09), 1.66, 0.55 - i * 0.1, 0.05, 2.6, 0.09, 5); box(0, 2.95, 0, 2.3, 0.04, 1.3, 1); } // inside the bellows
  const deck = 0.39, back = z0 - (rows - 1) * gap, near = z => gate.at.some(([a, c]) => z > a - 0.35 && z < c + 0.35), joint = z => spec.joint !== undefined && Math.abs(z) < 0.95;
  for (const z of spec.axles) for (const s of [-1, 1]) slab(s * 1.06, 0.72, z, 0.36, 0.72, 1.12, 0, 0.03); // housings of the wheels
  let last = 0; for (let r = 1; r < rows; r++) { const z = z0 - r * gap; if (joint(z)) continue;
    for (const s of [-1, 1]) { if (s < 0 && near(z)) continue; for (const x of [sx - 0.22, sx + 0.22]) seat(s * x, z, 0.42); box(s * sx, deck + 0.28, z, 0.1, 0.5, 0.3, 5); tube([s * (sx - 0.44), cy + 0.62, z - 0.28], [s * (sx + 0.42), cy + 0.62, z - 0.28], 0.014, 4, 6); if (r % 2 && s === (r % 4 === 1 ? 1 : -1)) person(s * (sx + (r % 3 ? 0.22 : -0.22)), z, false); }
    if (r % 2 === 0) for (const s of [-1, 1]) tube([s * (sx - 0.34), deck, z - 0.37], [s * (sx - 0.34), y1 - 0.05, z - 0.37], 0.017, 4); last = z; }
  for (const s of [-1, 1]) { const x = s * (sx - 0.45); tube([x, 2.42, z0 - 0.5], [x, 2.42, 0.7 + (spec.joint === undefined ? last - 0.5 : 0)], 0.017, 4); if (spec.joint !== undefined) tube([x, 2.42, -0.75], [x, 2.42, last - 0.3], 0.017, 4); }
  for (const s of [-1, 1]) for (let z = z0 - 0.85; z > last - 0.2; z -= 0.62) { if (joint(z)) continue; const x = s * (sx - 0.45), y = 2.2, k = [[x, y, z], [x, y - 0.11, z - 0.075], [x, y - 0.11, z + 0.075]]; slab(x, y + 0.11, z, 0.012, 0.24, 0.028, 5); for (let q = 0; q < 3; q++) tube(k[q], k[(q + 1) % 3], 0.009, 4, 5); } // straps
  for (const [a, c] of gate.at) for (const z of [a - 0.06, c + 0.06]) tube([-1.0, deck, z], [-1.0, y1 - 0.05, z], 0.019, 4);
  for (const s of [-1, 1]) for (let z = z0 - 0.4; z > back - 0.4; z -= 1.9) if (!joint(z)) slab(s * 0.62, y1 - 0.045, z, 0.14, 0.02, 1.6, 6); // lamps
  seat(sx, z0, 0.5); person(sx, z0, true); wheelAt(sx); slab(0.2, cy + 0.18, dash + 0.02, 2.0, 0.34, 0.4, 5, 0.06); slab(sx, cy + 0.36, dash - 0.17, 0.4, 0.1, 0.02, 6); box(sx - 0.5, cy + 0.2, z0 - 0.2, 0.03, 1.0, 1.0, 5); slab(-0.35, cy + 0.1, z0 + 0.35, 0.26, 0.9, 0.24, 5, 0.03); // driver, screen, fare box
  slab(0, y1 - 0.2, z0 - 0.75, 0.9, 0.16, 0.05, 6); // the sign over the aisle
}
// How far beside the hero (centre X, Y, Z; 1: the edge of the body) a point is drawn that stands nearer to the lens; 9: not nearer. View space, -z ahead. One text for GLSL and for tools/check-ride.mjs.
export const COVERS = 'z < Z + 0.25 || z > -0.01 ? 9.0 : sqrt(pow(abs(x * Z / z - X) / 0.35, 2.0) + pow(abs(y * Z / z - Y) / 0.95, 2.0))';
function rooms(ctx) {
  const { THREE } = ctx, made = {}, uRide = { value: new THREE.Vector4() }, uLit = { value: 0 }, uHero = { value: new THREE.Vector3() };
  const paint = (mat, glass) => { mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, { uRide, uLit, uHero });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPart; uniform vec4 uRide; varying vec3 vP, vN0; flat varying float vPart;')
      .replace('#include <begin_vertex>', `vec3 transformed = position; vP = position; vN0 = normal; vPart = aPart;
        if (uRide.w > -50.0 && position.z < uRide.w + 0.62) { float a = clamp(uRide.z * 7.0, -0.5, 0.5) * smoothstep(uRide.w + 0.62, uRide.w - 0.62, position.z), z = position.z - uRide.w; transformed.xz = vec2(position.x * cos(a) - z * sin(a), uRide.w + z * cos(a) + position.x * sin(a)); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uLit; varying vec3 vP, vN0; flat varying float vPart;${UNIFORMS_GLSL}${SKY_GLSL}${ctx.noiseGLSL}`).replace('#include <color_fragment>', glass ? `
        if (vPart != 7.0) discard; vec2 q = abs(vN0.x) > 0.5 ? vP.zy : vP.xy; vec3 v = normalize(cameraPosition - vWorld); float px = fwidth(q.x) + fwidth(q.y), f = pow(1.0 - abs(dot(v, vFace)), 5.0), dust = 0.03 + 0.05 * fbm2(q * 3.0);
        vec2 g = q / 0.012, i = floor(g), h = hash22(i); float bead = uRain * step(h.y, 0.55) * (1.0 - smoothstep(0.5, 1.0, length(fract(g) - 0.3 - 0.4 * h) / (0.18 + 0.24 * h.x))) * detailFade(px, 60.0);
        float col = floor(q.x / 0.03), id = hash11(col), y = q.y / 0.35 + uTime * (0.25 + 0.8 * id) + id * 9.0; bead = max(bead, uRain * step(hash21(vec2(col, floor(y))), 0.5) * (1.0 - smoothstep(0.4, 1.0, length(vec2(q.x - (col + 0.3 + 0.4 * id) * 0.03, fract(y) * 0.35 - 0.02) / vec2(0.005, 0.011)))) * detailFade(px, 40.0));
        vec3 day = uSkyColor * 0.4 + uHorizonColor * 0.5; diffuseColor = vec4(day * 0.6 + vec3(1.0, 0.85, 0.65) * uLit * 0.25, clamp(dust + f * 0.5 + bead * 0.5 + 0.05 * uLit, 0.0, 0.8)); diffuseColor.rgb = mix(diffuseColor.rgb, day * mix(0.25, 1.6, step(0.5, fract(g.y))), bead);` : `
        if (vPart == 7.0 || (abs(vPart - 3.5) < 1.0 || vPart > 7.5) && uRide.w > -50.0 && (length(vViewPosition) < 0.55 || covers(-vViewPosition, (viewMatrix * vec4(uHero, 1.0)).xyz) < 1.2)) discard; /* seats, poles and riders right at the lens, or between it and the hero, are cut away, never half: a pattern would stand in the picture for the whole ride. In a cab the hero is the lens, and nothing is */ float row_ = floor(vP.z / 0.92 + (uRide.w > -39.0 ? 0.14 : 0.4)); /* one rider, one colour of clothes: rows are 0.92 m apart */ vec3 c = vPart < 0.5 ? vec3(0.42, 0.42, 0.40) : vPart < 1.5 ? vec3(0.52, 0.51, 0.48) : vPart < 2.5 ? vec3(0.055, 0.058, 0.062) * (0.8 + 0.5 * noise2(vP.xz * 90.0)) : vPart < 3.5 ? mix(vec3(0.025, 0.07, 0.085), mix(vec3(0.10, 0.20, 0.21), vec3(0.45, 0.26, 0.05), step(0.75, hash21(floor(vec2(vP.x * 14.0, vP.y * 14.0 + vP.z * 9.0))))), step(0.55, fract(vP.x * 14.0)) * step(0.72, fract(vP.y * 14.0 + vP.z * 9.0 + 0.5 * floor(vP.x * 14.0)))) : vPart < 4.5 ? vec3(0.62, 0.52, 0.20) : vPart < 5.5 ? vec3(0.035) : vPart < 6.5 ? vec3(0.5) : vPart < 8.5 ? vec3(0.42, 0.26, 0.18) : vPart < 9.5 ? 0.10 + 0.22 * vec3(hash11(row_ + 3.0), hash11(row_ + 7.0), hash11(row_ + 11.0)) : vec3(0.03, 0.02, 0.015);
        if (uRide.w < -50.0) { // a cab: dark doors with a light lining over them, seats of black vinyl in pleats
          float px = max(length(fwidth(vP)), 1e-5), grain = mix(0.5, noise2((abs(vN0.x) > 0.6 ? vP.zy : abs(vN0.y) > 0.6 ? vP.xz : vP.xy) * 420.0), detailFade(px, 420.0));
          if (vPart < 0.5) { c = mix(vec3(0.075, 0.075, 0.08), vec3(0.27, 0.26, 0.24), smoothstep(-0.004, 0.004, vP.y - 0.925)); c *= 0.9 + 0.2 * grain; c *= 1.0 - 0.6 * lineCover(abs(vP.y - 0.925), 0.004, px); c *= 1.0 - 0.5 * lineCover(abs(vP.y - 0.52), 0.003, px); }
          else if (vPart < 1.5) c *= 0.94 + 0.12 * grain;
          else if (vPart > 2.5 && vPart < 3.5) { float u = abs(fract(vP.x / 0.092) - 0.5) * 0.092; c = vec3(0.062, 0.060, 0.058) * (0.86 + 0.28 * grain) * (1.0 - 0.36 * smoothstep(0.012, 0.0, 0.046 - u) * detailFade(px, 12.0)); } }
        diffuseColor.rgb = c;`)
      .replace('#include <emissivemap_fragment>', glass ? 'totalEmissiveRadiance = diffuseColor.rgb; diffuseColor.rgb = vec3(0.0);' : `
        float up = 0.5 + 0.5 * vN0.y, open = smoothstep(0.2, 1.4, vP.y); // the light of the street through the windows, and the lamps
        totalEmissiveRadiance = diffuseColor.rgb * ((uSkyColor * 0.4 + uHorizonColor * 0.5) * (0.12 + 0.3 * open * (0.5 + up)) + vec3(1.0, 0.92, 0.78) * uLit * (0.25 + 0.75 * up) * (0.5 + 0.5 * open)) + (vPart > 5.5 && vPart < 6.5 ? (vN0.y < -0.5 ? vec3(1.0, 0.95, 0.85) * uLit * 2.6 : vec3(0.25, 0.55, 0.75) * (0.12 + 0.4 * uNight)) : vec3(0.0));`);
    if (glass) { s.vertexShader = s.vertexShader.replace('varying vec3 vP,', 'varying vec3 vWorld, vFace, vP,').replace('#include <project_vertex>', '#include <project_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz; vFace = normalize(mat3(modelMatrix) * normal);'); s.fragmentShader = s.fragmentShader.replace('varying vec3 vP,', 'varying vec3 vWorld, vFace, vP,'); }
    else s.fragmentShader = s.fragmentShader.replace('uniform float uLit;', `uniform float uLit; uniform vec4 uRide; uniform vec3 uHero; float covers(vec3 p, vec3 h) { float x = p.x, y = p.y, z = p.z, X = h.x, Y = h.y, Z = h.z; return ${COVERS}; }`);
  }; mat.customProgramCacheKey = () => 'traffic-room' + (glass ? '-glass' : ''); return mat; };
  const wall = paint(new THREE.MeshStandardMaterial({ roughness: 0.7 }), false), pane = paint(new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }), true);
  for (const body of Object.keys(ROOMS)) {
    const b = builder(); roomShell(b, body); const g = b.build(THREE), solid = new THREE.Mesh(g, wall), glass = new THREE.Mesh(g, pane); solid.add(glass); solid.name = 'ride ' + body; glass.name = 'ride glass ' + body;
    solid.visible = false; solid.frustumCulled = glass.frustumCulled = false; solid.receiveShadow = true; solid.matrixAutoUpdate = false; glass.renderOrder = 3; ctx.scene.add(solid); made[body] = solid;
  }
  return { made, uRide, uLit, uHero };
}

// ---------------------------------------------------------------- fleet

// Draws the cars of whoever drives them: js/drive.js. sim: { cars, bikes, hero, parkedNear }. `cars` keeps its length, and a car that is not there waits at x = z = OFF. Of a car it reads
//   set once: id (its place in cars), type, body (a name in SHAPES), size, and from sizeOf and roofOver: length, wide, roof;
//   every frame: x, z, y, dx, dz (unit), slope, speed, accel, roll (metres rolled), braking, signal, reverse, doors (null, or [{ open }]).
// It writes c.glare, c.sprung (set r, g, b there to repaint one), and to sim: roofY, eye. parkedNear: the parked cars within 400 m, a list the driver keeps. Call tick() before the hero is looked at and draw(dt) after the camera has moved.
export function fleet(ctx, sim, rand) {
  const { THREE, scene, camera } = ctx, cars = sim.cars, U = ctx.uniforms, H = sim.hero;
  const col = new THREE.Color(), names = Object.keys(SHAPES);
  const base = new THREE.Vector3(), uBase = { value: new THREE.Vector3() }; // 27 km from 0, 0 a float has steps of 2 mm: matrices, and places in the shaders, count from a point near the camera
  const NEAR = 28, uNear = { value: ctx.quality ? NEAR : 0 }; // shrinks when more than 24 cars are inside it
  const CLOSE = 14, FINE = 12; // metres and number of the cars in full detail
  const KERB = 1300; // parked cars within 420 m, at most

  // All shapes at all levels in one texture of points: x y z as 16 bit steps of a third of a millimetre, the part, the normal folded into 2 x 16 bits.
  const table = new Float32Array(names.length * 32 * 4), chunks = [], first = new Int32Array(names.length * LEVELS), many = new Int32Array(names.length * LEVELS); let total = 0;
  const keep = make => { const b = builder(); make(b); const g = b.done(), at = total; if (g.n) chunks.push(g); total += g.n; return [at, g.n]; };
  const levels = ctx.quality ? [0, 1, 2, 3, 4, 5] : [2, 3, 4], drums = levels.includes(0) ? [0, 1, 2].map(k => keep(b => wheel(b, 0, k))) : [], painted = keep(b => wheel(b, 1)), wheels = [null, painted, keep(b => wheel(b, 2)), keep(b => wheel(b, 3))];
  names.forEach((name, i) => {
    const s = SHAPES[name], put = (k, ...v) => table.set(v, (i * 32 + k) * 4), l = s.lamp, g = GATES[name], G = g?.at ?? [], C = s.cab, up = Math.hypot(C.y1 - C.y0, C.zb[0] - C.zt[0]), t0 = 0.075, m = s.axles.length;
    put(0, m * 2, s.hubs[2], Math.max(...s.body.map(b => b[3])) - (s.side ? 0.03 : 0.012), s.half); put(1, ...[0, 1, 2, 3].map(k => s.axles[k] ?? 99));
    put(2, l[0], l[1], l[2], l[3]); put(3, l[4], l[5], C.header ? 1 : 0, s.body[Math.min(4, s.body.length - 2)][1]); put(4, ...s.doors, s.sig);
    put(5, ...(G[0] ?? [99, 99]), ...(G[1] ?? [99, 99])); put(6, ...(g?.y ?? [0, 0]), g?.side ?? 0, s.livery ?? 0);
    put(7, ...s.inside.slice(0, 4)); put(8, s.inside[4], s.inside[5], C.y0, C.y1); put(9, C.w0 - 0.05, s.joint ?? -99, s.rims, C.header ? 99 : C.zb[0]);
    put(10, C.w0 * 0.78, C.w0 * 0.02, mix(C.y0, C.y1, t0), mix(C.zb[0], C.zt[0], t0) + bowOf(C.header, 0.4)); put(11, (C.zb[0] - C.zt[0]) / up, (C.y1 - C.y0) / up, Math.min(0.62, C.w0 * 0.72));
    for (const v of levels) {
      const [at, n] = v === 5 ? (g ? keep(b => leafShell(b, s, g)) : [0, 0]) : keep(b => { if (v < 2) nearShell(b, s, v === 0); else for (const q of v < 4 ? s.sections ?? [s] : [s]) farShell(b, q, v); if (v < 4) lay(b, s, v); });
      const w = v > 3 ? [0, 0] : v ? wheels[v] : drums[s.rims]; put(AT + v, at, n, ...w); first[i * LEVELS + v] = at; many[i * LEVELS + v] = n + w[1] * m * 2;
    }
    put(AT + LEVELS, ...painted, 0, 0);
  });
  const verts = new Uint32Array(1024 * Math.ceil(total / 1024) * 4), i16 = v => Math.max(-32768, Math.min(32767, Math.round(v))) & 65535; { let o = 0; for (const { pos, nor, part, n } of chunks) for (let i = 0; i < n; i++, o += 4) {
    const k = i * 3; let x = nor[k], y = nor[k + 1]; const z = nor[k + 2], s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1; x /= s; y /= s; if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
    verts[o] = (i16(pos[k] * 3000) | (i16(pos[k + 1] * 3000) << 16)) >>> 0; verts[o + 1] = (i16(pos[k + 2] * 3000) | (part[i] << 16)) >>> 0; verts[o + 2] = (i16(x * 32767) | (i16(y * 32767) << 16)) >>> 0; } }
  chunks.length = 0;
  const data = (a, w, f, t) => { const x = new THREE.DataTexture(a, w, a.length / 4 / w, f, t); x.needsUpdate = true; return x; };
  const own = { uDull, uNear, uBase, uVerts: { value: data(verts, 1024, THREE.RGBAIntegerFormat, THREE.UnsignedIntType) }, uShape: { value: data(table, 32, THREE.RGBAFormat, THREE.FloatType) } };
  own.uVerts.value.internalFormat = 'RGBA32UI';
  own.uVerts.value.onUpdate = x => { x.image.data = null; }; // 7.5 MB: once it is on the card nobody reads it again

  const make = (name, level, count) => {
    const g = new THREE.BufferGeometry(), attr = (n, k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(count * k), k).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; }, mine = { ...own, uLevel: { value: level } };
    const state = attr('aState', 4); // brake lamp 0..1 (-1 parked), metres rolled, roof sign (+8 reversing, +16 door open), indicator (sign = side, fraction = phase, above 3 = hazards)
    const ride = attr('aRide', 4); // pitch (nose up), roll (right side down), heave, curvature of the path (left)
    const look = attr('aLook', 4); // shape, finish (0 solid, 1 metallic, 2 pearl), glare of the lamps, speed
    const cany = attr('aCany', 4); // see STREET_GLSL
    const mesh = new THREE.InstancedMesh(g, carMaterial(ctx, mine, level < 2 || level === 5), count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.name = 'traffic ' + name; mesh.receiveShadow = true; mesh.castShadow = level < 4; // ponytail: an open door casts no shadow
    mesh.customDepthMaterial = shadowOf(ctx, mine); g.setDrawRange(0, 3);
    if (level < 2) { let n = 0; mesh.onBeforeShadow = () => { n = mesh.count; if (ctx.sun.shadow.tile) mesh.count = 0; }; mesh.onAfterShadow = () => { mesh.count = n; }; } // they stand in the near tile of the shadows
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { mesh, level, m: mesh.instanceMatrix.array, c: mesh.instanceColor.array, s: state.array, r: ride.array, l: look.array, y: cany.array, lists: [state, ride, look, cany], n: 0, max: count, longest: 0 };
  };
  const seen = cars.length + KERB, groups = [make('cars', 2, seen), make('far cars', 3, seen), make('distant cars', 4, seen)], [mid, far, tiny] = groups;
  const fine = ctx.quality ? make('close cars', 0, FINE) : null, full = ctx.quality ? make('near cars', 1, 64) : null, leaves = ctx.quality ? make('doors', 5, 24) : null; if (fine) groups.push(fine, full, leaves);
  const inside = ctx.quality ? rooms(ctx) : null;

  // Soft contact shade under every near car.
  const shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, uniforms: { uNear, uBase },
    vertexShader: `varying vec2 vQ; varying vec3 vW;
      void main() { vQ = position.xz * 2.0; vec4 w = instanceMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * modelViewMatrix * w; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uBase; varying vec2 vQ; varying vec3 vW; ${EDGE_GLSL}
      void main() {
        vec2 e = 1.0 - smoothstep(vec2(0.52, 0.80), vec2(1.0), abs(vQ));
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.62 * e.x * e.y * (1.0 - smoothstep(110.0, 150.0, distance(vW, (cameraPosition - uBase)))));
      }`,
  }), 700);
  shade.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shade.name = 'traffic contact shade';
  shade.frustumCulled = false;
  shade.renderOrder = 1; // over the road paint
  shade.layers.set(1);
  scene.add(shade);

  // Per car constants: shape, colour, finish, roof sign (0 none, 1 off, 2 lit).
  const hsl = {}, dress = (c, i, rand) => {
    const list = LISTS[c.body] ?? LISTS[c.type] ?? PAINT, j = 0.92 + 0.16 * rand(), hex = list[Math.floor(rand() * list.length)]; col.set(hex); col.getHSL(hsl, THREE.SRGBColorSpace);
    const finish = LISTS[c.body] || c.type === 'van' || c.type === 'bus' || hsl.l > 0.8 || hsl.l < 0.055 ? 0 : (c.wide * 7919 + i * 0.618) % 1 < 0.1 ? 2 : 1; // white and black are plain lacquer
    return { shape: names.indexOf(c.body), seed: rand() * 0.49, r: col.r * j, g: col.g * j, b: col.b * j, finish, sign: c.type === 'cab' ? (rand() < 0.65 ? 2 : 1) : 0, wid: c.wide, hei: c.roof, lamp: 0, phase: 1 + rand() * 0.9, turn: 2 * Math.PI * SHAPES[c.body].hubs[2],
      seen: -1, dx: 0, dz: 0, x: 0, z: 0, bend: 0, pitch: 0, pitchV: 0, lean: 0, leanV: 0, dip: 0, dipV: 0, // springs, see ride()
      glare: 1, cx: 1e9, cz: 0, right: 12, left: 12, tall: 30, yaw: 0 };
  };
  cars.forEach((c, i) => { c.sprung = dress(c, i, rand); });
  const parked = sim.parkedNear; // they come and go with the city
  const known = c => { if (c.sprung) return; let u = Math.abs(Math.sin(c.x * 12.9898 + c.z * 78.233)) * 43758.5453; c.sprung = dress(c, 0, () => (u = (u * 1.618034 + 0.271828) % 1)); }; // the same car each time it comes back
  // Height in the world of the roof as drawn under the point x, z: crown, springs and the slope of a bridge. For feet.
  // c.roof is its highest point over the road, for a box.
  sim.roofY = (c, x, z) => {
    known(c); const a = c.sprung, g = c.slope || 0, f = 1 / Math.sqrt(1 + g * g), on = a.seen >= frame - 1, X = (x - c.x) * c.dz - (z - c.z) * c.dx, A = (x - c.x) * c.dx + (z - c.z) * c.dz; // springs of a car nobody is near stand still
    let Y = c.roof, Z = 0;
    for (let i = 0; i < 2; i++) { Z = A / f + g * Y; Y = roofTop(SHAPES[c.body], X, Z) + (on ? a.pitch * Z + a.lean * X + a.dip : 0); }
    return (c.y ?? 0) + f * Y + g * f * Z;
  };
  const put = (m, o, c, x, y, z, up) => { // matrix from heading and slope: local +z = (dx, dz), uphill on a bridge
    m[o] = c.dz * x; m[o + 1] = 0; m[o + 2] = -c.dx * x; m[o + 3] = 0;
    const f = c.slope ? 1 / Math.sqrt(1 + c.slope * c.slope) : 1, g = c.slope ? c.slope * f : 0;
    m[o + 4] = -c.dx * g * y; m[o + 5] = f * y; m[o + 6] = -c.dz * g * y; m[o + 7] = 0;
    m[o + 8] = c.dx * f * z; m[o + 9] = g * z; m[o + 10] = c.dz * f * z; m[o + 11] = 0;
    m[o + 12] = c.x - base.x; m[o + 13] = up; m[o + 14] = c.z - base.z; m[o + 15] = 1;
  };
  const riders = sim.bikes.length ? cyclists(ctx, sim.bikes.length) : null, jackets = JACKETS.map(h => new THREE.Color(h));
  if (riders) scene.add(riders.mesh);
  function ridersOut(p) {
    const { mesh, go } = riders, M = mesh.instanceMatrix.array, C = mesh.instanceColor.array; let n = 0;
    for (const b of sim.bikes) {
      if (b.x === OFF || Math.abs(b.x - p.x) > 260 || Math.abs(b.z - p.z) > 260 || !inCone(view, b.x, b.y ?? 0, b.z)) continue;
      put(M, n * 16, b, b.grow, b.grow, b.grow, b.y ?? 0);
      const c = jackets[Math.floor(b.keen * 7.99)]; C[n * 3] = c.r; C[n * 3 + 1] = c.g; C[n * 3 + 2] = c.b;
      go.array[n * 3] = b.roll; go.array[n * 3 + 1] = b.keen; n++;
    }
    mesh.count = n; mesh.visible = n > 0;
    if (n) { send(mesh.instanceMatrix, n); send(mesh.instanceColor, n); send(go, n); }
  }
  const reach = ctx.quality ? 150 : 70, F = new THREE.Vector3(), view = {}, sm = shade.instanceMatrix.array;

  let frame = 0; const order = Array.from({ length: 64 }, () => ({ d2: 0, c: null, idle: false }));
  sim.eye = camera.position;
  // Pitch from braking, roll from turning, a dip when the hero lands on it, and the road itself: three damped springs at about 1.4 Hz.
  const K = 80, DAMP = 5;
  function ride(c, a, dt, idle) {
    const ds = Math.hypot(c.x - a.x, c.z - a.z), fresh = a.seen !== frame - 1 || ds > 3;
    a.seen = frame;
    if (fresh) a.bend = a.pitch = a.pitchV = a.lean = a.leanV = a.dip = a.dipV = 0;
    else if (ds > 0.004) a.bend += (Math.max(-0.2, Math.min(0.2, (c.dx * a.dz - c.dz * a.dx) / ds)) - a.bend) * Math.min(1, dt * 9);
    a.x = c.x; a.z = c.z; a.dx = c.dx; a.dz = c.dz;
    let sag = 0;
    if (H.y - c.y < 6) {
      const x = ctx.player.pos.x - c.x, z = ctx.player.pos.z - c.z, along = x * c.dx + z * c.dz, side = x * c.dz - z * c.dx;
      if (Math.abs(along) < c.length / 2 && Math.abs(side) < a.wid / 2 && H.y - c.y > 0.6 && H.y - c.y < a.hei + 0.8) {
        if (!idle) H.car = c.id;
        const soft = c.type === 'bus' ? 0.25 : 1;
        sag = -0.025 * soft;
        if (H.fell < -2.5 && H.vy > -1) { const hit = Math.max(H.fell, -16) * 0.09 * soft; a.dipV += hit; a.pitchV += (hit * along) / 4; a.leanV += (hit * side) / 1.5; }
      }
    }
    const h = Math.min(dt, 0.05), v = idle ? 0 : c.speed;
    if (v > 1) { const u = c.roll + a.phase * 90, k = Math.min(v, 14) * h * (c.type === 'bus' || c.size > 1 ? 0.5 : 1), w = Math.max(0, Math.sin(u * 0.083) - 0.95) * 20; // patches and plates under one wheel or another, now and then a bad one
      a.dipV += (Math.sin(u * 0.71) * 0.03 + Math.sin(u * 2.3) * 0.02 + Math.sin(u * 3.1) * w * 0.05) * k; a.leanV += (Math.sin(u * 0.53 + 1) * 0.02 + Math.sin(u * 1.9) * w * 0.05) * k; }
    a.pitchV += (K * ((idle ? 0 : c.accel) * 0.011 - a.pitch) - DAMP * a.pitchV) * h; a.pitch += a.pitchV * h;
    a.leanV += (K * (v * v * a.bend * 0.013 - a.lean) - DAMP * a.leanV) * h; a.lean += a.leanV * h;
    a.dipV += (K * (sag - a.dip) - DAMP * a.dipV) * h; a.dip = Math.max(-0.16, a.dip + a.dipV * h);
  }

  // The street round a car, for its paint: asked for anew every 4 m, and eased so that a corner does not flip the picture.
  const gorge = {};
  function walls(c, a, dt) {
    if (Math.abs(c.x - a.cx) + Math.abs(c.z - a.cz) > 4) {
      const jump = Math.abs(c.x - a.cx) + Math.abs(c.z - a.cz) > 30, q = ctx.canyonAt(c.x, c.z, gorge); a.cx = c.x; a.cz = c.z;
      a.toR = a.toL = q.width / 2; a.toH = Math.max(4, q.height); a.yaw = Math.PI / 2 - q.yaw; if (jump) { a.right = a.toR; a.left = a.toL; a.tall = a.toH; }
    }
    const k = Math.min(1, dt * 2); a.right += (a.toR - a.right) * k; a.left += (a.toL - a.left) * k; a.tall += (a.toH - a.tall) * k;
  }

  const ajar = c => ctx.quality && c.doors && c.doors[0].open > 0;
  // How much of a car is gone: motorways end at the city limit, and there it dissolves over the last 40 m; new ones come only while nobody looks.
  const END = 40;
  function hidden(c) {
    let p = c.path, d = 0, k = 0; if (!p) return 0;
    for (d = p.len - c.s; d < END; k++) { if (p.lane && !p.out.length) return 1 - Math.max(0, d) / END; const q = p.lane ? c.plan[k] : p.lane2; if (!q) return 0; d += q.len; if (!p.lane) k--; p = q; }
    return 0;
  }
  function write(g, c, a, idle, close) {
    if (g.n >= g.max) return;
    const n = g.n++, o = n * 4, v = idle ? 0 : c.speed;
    put(g.m, n * 16, c, 1, 1, 1, c.y); g.longest = Math.max(g.longest, many[a.shape * LEVELS + g.level]);
    g.c[n * 3] = a.r; g.c[n * 3 + 1] = a.g; g.c[n * 3 + 2] = a.b;
    g.s[o] = a.lamp + (idle ? 0 : 2 * Math.floor((a.hid || 0) * 31)); g.s[o + 1] = idle || !close ? 0 : c.roll % a.turn; g.s[o + 2] = a.sign + a.seed + (c.reverse ? 8 : 0) + (ajar(c) ? 16 : 0); g.s[o + 3] = idle ? 0 : c.signal === 2 ? 3 + a.phase : c.signal * a.phase;
    if (close) { g.r[o] = a.pitch; g.r[o + 1] = a.lean; g.r[o + 2] = a.dip; g.r[o + 3] = a.bend; } else g.r[o] = g.r[o + 1] = g.r[o + 2] = g.r[o + 3] = 0;
    g.l[o] = a.shape; g.l[o + 1] = a.finish; g.l[o + 2] = a.glare; g.l[o + 3] = v;
    if (g.level < 2 || g.level === 5) { g.y[o] = a.right; g.y[o + 1] = a.left; g.y[o + 2] = a.tall; g.y[o + 3] = a.yaw; }
  }
  // Lamps of an oncoming queue lie on top of one another: each gives less the more of them stand within two degrees of it.
  const facing = new Float32Array(cars.length * 3), who = new Int32Array(cars.length); let faces = 0;
  function crowd() {
    for (let k = frame % 6; k < faces; k += 6) {
      const o = k * 3; let n = 0; for (let j = 0; j < faces; j++) { const q = j * 3; if (facing[o] * facing[q] + facing[o + 1] * facing[q + 1] + facing[o + 2] * facing[q + 2] > 0.99939) n++; }
      const a = cars[who[k]].sprung; a.glare += (1 / (1 + 0.35 * (n - 1)) - a.glare) * 0.5; cars[who[k]].glare = a.glare;
    }
  }

  function draw(dt) {
    const p = camera.position, k = 1 - Math.exp(-dt * 14), on = sim.aboard ?? null;
    viewCone(camera, camera.getWorldDirection(F), 52, 0.05, view); // a bus throws its shadow 50 m at most: the light never comes in under 4 degrees
    { if (Math.max(Math.abs(p.x - base.x), Math.abs(p.z - base.z)) > 1024) base.set(Math.round(p.x / 1024) * 1024, 0, Math.round(p.z / 1024) * 1024); uBase.value.set(base.x - ctx.origin.x, 0, base.z - ctx.origin.z); }
    for (const g of groups) g.mesh.position.copy(base); shade.position.copy(base); riders?.mesh.position.copy(base);
    const kerbs = Math.min(parked.length, KERB);
    let shades = 0, beside = 0; faces = 0;
    for (let i = 0; i < groups.length; i++) groups[i].n = groups[i].longest = 0;
    for (let j = 0; j < cars.length + kerbs; j++) {
      const idle = j >= cars.length, c = idle ? parked[j - cars.length] : cars[j];
      if (c.x === OFF || !inCone(view, c.x, c.y, c.z)) continue;
      known(c); if (c.drawn === false) continue; const a = c.sprung; // drawn by someone else
      if (!idle) c.hid = a.hid = Math.max(hidden(c), (a.hid || 0) - dt); if (idle) a.lamp = -1; else a.lamp += ((c.braking ? 1 : 0) - a.lamp) * k;
      const x = c.x - p.x, y = c.y - p.y, z = c.z - p.z;
      const d2 = x * x + y * y + z * z, close = d2 < reach * reach;
      if (idle && d2 > 160000) continue; // the shader has faded it out
      if (!idle && d2 < 360000 && x * c.dx + z * c.dz < 0) { const d = 1 / Math.sqrt(d2 + 1e-3), o = faces * 3; facing[o] = x * d; facing[o + 1] = y * d; facing[o + 2] = z * d; who[faces++] = j; }
      if (close) { ride(c, a, dt, idle); if (shades < 700 && !(a.hid > 0.5)) put(sm, shades++ * 16, c, a.wid * 1.5, 1, c.length * 1.16, c.y + 0.03); }
      const N = uNear.value;
      if (leaves && d2 < 8100 && leaves.n < 24 && (ajar(c) || c === on)) { if (d2 >= N * N) walls(c, a, dt); write(leaves, c, a, false, true); leaves.r[leaves.n * 4 - 1] = c.doors ? c.doors[0].open : 0; }
      if (full && d2 < N * N && beside < 64) { walls(c, a, dt); let q = beside++; for (; q && order[q - 1].d2 > d2; q--) { order[q].d2 = order[q - 1].d2; order[q].c = order[q - 1].c; order[q].idle = order[q - 1].idle; } order[q].d2 = d2; order[q].c = c; order[q].idle = idle; if (d2 < (N - 4) * (N - 4)) continue; }
      write(close ? mid : d2 > 102400 ? tiny : far, c, a, idle, close);
    }
    for (let q = 0; q < beside; q++) { const { d2, c, idle } = order[q], reach_ = CLOSE + c.length / 2 - 2.4; write(d2 < reach_ * reach_ && fine.n < FINE ? fine : full, c, c.sprung, idle, true); } // nearest first: what it hides need not be shaded
    crowd();
    if (ctx.quality) uNear.value += ((beside > 24 ? uNear.value * Math.sqrt(24 / beside) : NEAR) - uNear.value) * Math.min(1, dt * 2);
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      g.mesh.count = g.n;
      g.mesh.visible = g.n > 0; g.mesh.geometry.drawRange.count = Math.max(3, g.longest);
      if (g.n) { send(g.mesh.instanceMatrix, g.n); send(g.mesh.instanceColor, g.n); for (const l of g.lists) send(l, g.n); }
    }
    if (inside) for (const [body, mesh] of Object.entries(inside.made)) { // the room of the one the player rides in
      mesh.visible = false; if (!on || on.body !== body || on.x === OFF) continue;
      const a = on.sprung, X = (p.x - on.x) * on.dz - (p.z - on.z) * on.dx, Z = (p.x - on.x) * on.dx + (p.z - on.z) * on.dz; if (Math.abs(X) > on.wide / 2 + 1 || Math.abs(Z) > on.length / 2 + 0.5 || p.y - on.y > on.roof) continue;
      const m = mesh.matrix.elements; put(m, 0, on, 1, 1, 1, on.y + a.dip); m[12] = on.x; m[14] = on.z; mesh.visible = true;
      for (let q = 0; q < 3; q++) { const x = m[q], y = m[4 + q], z = m[8 + q]; m[q] = x + a.lean * y; m[4 + q] = y - a.lean * x - a.pitch * z; m[8 + q] = z + a.pitch * y; }
      mesh.matrixWorldNeedsUpdate = true; { const h = ctx.player?.pos, H = inside.uHero.value; if (h) ctx.rel(h, H).y += 0.95; } inside.uRide.value.set(0, 0, a.bend, SHAPES[body].joint ?? (body === 'cab' ? -99 : -40)); inside.uLit.value = body === 'cab' ? (on.doors ? 0.6 : 0) : 0.75 * Math.max(U.uNight.value, 0.5 * U.uRain.value, 0.15);
    }
    if (riders) ridersOut(p);
    shade.count = shades;
    shade.visible = shades > 0;
    if (shades) send(shade.instanceMatrix, shades);
  }
  return { draw, tick() { frame++; uDull.value = Math.min(1, 100 * (U.uFogBody?.value.x ?? 0) + 2 * U.uRain.value + 1.5 * U.uSnowfall.value); } };
}
