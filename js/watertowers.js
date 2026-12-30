// Rooftop kit: wooden water towers, stair bulkheads, AC units, vents, antennas, skylights, ducts. One InstancedMesh each, one material.
// Only the towers cast shadows, using their simple shape. Nothing here is drawn in the mirror.
// Instance lists hold only what is near enough to matter; they are refilled when the camera has moved REFILL metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const WOOD = 1, LOUVRE = 2, LAMP = 3, BEACON = 4, PANE = 5, DUCT = 6, SAW = 7, STACK = 8; // aPart: what the shader draws on a piece; 0 is plain

export const piece = (g, color, part = 0) => {
  g = g.index ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count, c = new THREE.Color(color);
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(n).fill(part), 1));
  return g;
};
// Remove the triangles nobody can see from a non-indexed shape.
export const dropFaces = (g, hidden) => {
  const N = g.attributes.normal, n = new THREE.Vector3(), keep = [];
  for (let i = 0; i < N.count; i += 3) if (!hidden(n.fromBufferAttribute(N, i))) keep.push(i, i + 1, i + 2);
  for (const k of Object.keys(g.attributes)) {
    const a = g.attributes[k];
    g.setAttribute(k, new THREE.Float32BufferAttribute(keep.flatMap(i => [...a.array.subarray(i * a.itemSize, (i + 1) * a.itemSize)]), a.itemSize));
  }
  return g;
};
export const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const tube = (r0, r1, h, seg, y, open = true) => new THREE.CylinderGeometry(r0, r1, h, seg, 1, open).translate(0, y, 0);
// Open prism between two points.
export const strut = (a, b, r, sides) => {
  const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), h = D.length();
  return new THREE.CylinderGeometry(r, r, h, sides, 1, true).translate(0, h / 2, 0)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), D.normalize())).translate(...a);
};

const LEG = 3.2, TANK = 3.9, FOOT = 1.46, HEAD = 1.32; // half the distance between the legs at their foot and under the tank; physics.js has upright posts at 1.4
function towerGeometry() {
  const steel = 0x3b3835, p = [], foot = FOOT, head = HEAD, C = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  C.forEach(([x, z], i) => {
    const [u, v] = C[(i + 1) % 4];
    p.push(piece(strut([x * foot, 0, z * foot], [x * head, LEG, z * head], 0.11, 4), steel));
    p.push(piece(strut([x * foot, 0.25, z * foot], [u * head, LEG - 0.1, v * head], 0.045, 3), steel));
    p.push(piece(strut([u * foot, 0.25, v * foot], [x * head, LEG - 0.1, z * head], 0.045, 3), steel));
  });
  p.push(piece(tube(1.95, 1.95, 0.22, 10, LEG + 0.11, false), 0x4a3f35));                     // platform
  p.push(piece(strut([0, 0, 0], [0, LEG, 0], 0.12, 4), 0x55504a));                             // riser pipe
  p.push(piece(tube(1.72, 1.85, TANK, 14, LEG + 0.22 + TANK / 2), 0x7d6450, WOOD));
  p.push(piece(new THREE.ConeGeometry(2.0, 1.25, 14).translate(0, LEG + TANK + 0.8, 0), 0x5b5046)); // cap, with its underside
  return mergeGeometries(p);
}
function farTowerGeometry() { // same outline; stays inside the full shape so its shadow never lands on the real tank
  const p = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, z]) => piece(strut([x * FOOT, 0, z * FOOT], [x * HEAD, LEG, z * HEAD], 0.11, 3), 0x3b3835));
  p.push(piece(tube(1.72, 1.85, TANK + 0.22, 9, LEG + 0.11 + TANK / 2), 0x7d6450, WOOD));
  p.push(piece(new THREE.ConeGeometry(2.0, 1.25, 9, 1, true).translate(0, LEG + TANK + 0.8, 0), 0x5b5046));
  return mergeGeometries(p);
}
function bulkheadGeometry() { // wedge over a stair: door at +z, roof sloping down to the back
  const body = box(2.6, 2.7, 4.6, 0, 1.35, 0).toNonIndexed(), P = body.attributes.position;
  for (let i = 0; i < P.count; i++) if (P.getY(i) > 2 && P.getZ(i) < 0) P.setY(i, 1.1);
  body.computeVertexNormals();
  dropFaces(body, n => n.y < -0.5);
  return mergeGeometries([piece(body, 0xffffff), piece(new THREE.PlaneGeometry(1, 2.05).translate(0, 1.03, 2.34), 0x3d4440),
    piece(dropFaces(box(0.28, 0.14, 0.16, 0, 2.32, 2.36).toNonIndexed(), n => n.z < -0.5), 0x999080, LAMP)]);
}
const acGeometry = () => { // unit size, scaled per instance; no bottom face, louvres and fan are drawn by the shader
  const g = dropFaces(box(1, 1, 1, 0, 0.5, 0).toNonIndexed(), n => n.y < -0.5);
  return mergeGeometries([piece(g, 0xffffff, LOUVRE)]);
};
const ventGeometry = () => mergeGeometries([
  piece(tube(0.17, 0.17, 1.1, 5, 0.55), 0xffffff), piece(new THREE.ConeGeometry(0.36, 0.3, 5, 1, true).translate(0, 1.25, 0), 0xd8d8d8)]);
const antennaGeometry = () => mergeGeometries([
  piece(box(0.5, 0.3, 0.5, 0, 0.15, 0), 0x77736c), piece(strut([0, 0, 0], [0, 7, 0], 0.07, 4), 0xffffff),
  ...[[4.6, 0.9], [5.3, 0.7], [6, 0.5]].map(([y, r]) => piece(box(2 * r, 0.06, 0.06, 0, y, 0), 0xffffff)),
  piece(box(0.18, 0.22, 0.18, 0, 7.1, 0), 0x661414, BEACON)]);

// Ridged skylight on a curb, 1.8 x 3 m; the shader draws bars and the room below.
const skylightGeometry = () => {
  const p = [piece(dropFaces(box(1.8, 0.35, 3, 0, 0.175, 0).toNonIndexed(), n => n.y < -0.5), 0x8a8c8a)], a = [[-0.84, 0.35], [0.84, 0.35], [0, 0.85]];
  const v = [], quad = (...q) => { for (const i of [0, 1, 2, 0, 2, 3]) v.push(...q[i]); }, z = 1.44;
  quad([-0.84, 0.35, -z], [-0.84, 0.35, z], [0, 0.85, z], [0, 0.85, -z]); quad([0.84, 0.35, z], [0.84, 0.35, -z], [0, 0.85, -z], [0, 0.85, z]);
  for (const s of [1, -1]) v.push(...(s > 0 ? a : [a[1], a[0], a[2]]).flatMap(([x, y]) => [x, y, s * z]));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals();
  return mergeGeometries([...p, piece(g, 0x30383c, PANE), piece(box(0.07, 0.07, 2.94, 0, 0.86, 0), 0x8a8c8a)]);
};
// Sheet metal duct on feet, rising to a hooded intake at one end; 4 m long, stretched along z.
const ductGeometry = () => mergeGeometries([piece(box(0.6, 0.5, 4, 0, 0.6, 0), 0xffffff, DUCT), piece(box(0.72, 1.3, 0.72, 0, 0.85, 2.2), 0xffffff, DUCT),
  piece(box(0.95, 0.12, 0.95, 0, 1.62, 2.2), 0xffffff), ...[-1.7, 0, 1.5].map(z => piece(box(0.7, 0.35, 0.08, 0, 0.175, z), 0x55585a))]);

const chimneyGeometry = () => mergeGeometries([piece(tube(0.036, 0.05, 1, 10, 0.5), 0xffffff, STACK), piece(tube(0.043, 0.043, 0.02, 10, 0.975, false), 0xb8b0a4)]); // as wide as 3 to 5 in 100 of its height

// For things.js, which puts them on the roofs of the city
export const KIT = { tower: towerGeometry, 'tower far': farTowerGeometry, bulkhead: bulkheadGeometry, ac: acGeometry, vent: ventGeometry, antenna: antennaGeometry, skylight: skylightGeometry, duct: ductGeometry, chimney: chimneyGeometry };
export function kitMaterial(ctx) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors: true });
  mat.onBeforeCompile = s => {
    for (const k of ['uSnow', 'uWet', 'uNight', 'uTime', 'uSkyColor', 'uHorizonColor']) s.uniforms[k] = ctx.uniforms[k];
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPart; attribute vec2 aFade; flat varying float vPart, vSeed, vWide; varying vec3 vP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPart = aPart; vP = position; vWide = length(instanceMatrix[0].xyz); vSeed = fract(instanceMatrix[3].x * 0.371 + instanceMatrix[3].z * 0.617);
        transformed *= 1.0 - smoothstep(aFade.x, aFade.y, distance(cameraPosition, instanceMatrix[3].xyz));`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow, uWet, uNight, uTime; uniform vec3 uSkyColor, uHorizonColor; flat varying float vPart, vSeed, vWide; varying vec3 vP;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float near = 1.0 - smoothstep(60.0, 220.0, length(vViewPosition)); // fine lines fade to their average
        vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        if (vPart == ${WOOD}.0) {
          float a = atan(vP.z, vP.x) * 4.7746, id = floor(a), e = abs(fract(a) - 0.5); // 30 staves
          float stave = fract(sin(id * 12.9898 + vSeed * 78.233) * 43758.5453);
          float hoop = smoothstep(0.42, 0.45, abs(fract((vP.y - ${LEG}) / 0.62) - 0.5));
          float drip = smoothstep(${(LEG + TANK).toFixed(2)}, ${LEG.toFixed(2)}, vP.y);
          diffuseColor.rgb *= mix(0.92, (0.75 + 0.45 * stave) * (1.0 - 0.6 * smoothstep(0.42, 0.5, e)), near) * (1.0 - 0.3 * drip * (0.5 + 0.5 * stave));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.04, 0.038), hoop * mix(0.45, 0.9, near));
          if (vP.y < ${(LEG + 0.22).toFixed(2)}) diffuseColor.rgb = vec3(0.069, 0.05, 0.036); // platform edge of the simple tower
        } else if (vPart == ${LOUVRE}.0 && wn.y > 0.5) {
          float q = length(vP.xz), blade = 0.5 + 0.5 * sin(atan(vP.z, vP.x) * 5.0 + q * 6.0 - uTime * (vSeed < 0.25 ? 0.0 : 6.0 + 8.0 * vSeed)); // one in four is off; slow enough not to strobe
          float fan = (1.0 - smoothstep(0.38, 0.4, q)) * smoothstep(0.07, 0.09, q);
          diffuseColor.rgb *= 1.0 - fan * mix(0.8, 0.95 - 0.25 * blade, near);
          float guard = smoothstep(0.25, 0.5, abs(fract(q * 22.0) - 0.5)) * (1.0 - smoothstep(8.0, 25.0, length(vViewPosition)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25), fan * guard * 0.6);
        } else if (vPart == ${LOUVRE}.0) {
          diffuseColor.rgb *= mix(0.75, 0.5 + 0.5 * smoothstep(0.2, 0.5, abs(fract(vP.y * 9.0) - 0.5)), near);
        } else if (vPart == ${PANE}.0) { // wired glass over a stairwell or studio, lit from below at night
          vec2 b = abs(fract(vP.zy * vec2(2.08, 0.0) + 0.5) - 0.5); float bar = mix(0.12, smoothstep(0.44, 0.46, b.x), near);
          vec3 v = normalize((vec4(vViewPosition, 0.0) * viewMatrix).xyz); float fres = 0.06 + 0.94 * pow(1.0 - clamp(dot(v, wn), 0.0, 1.0), 5.0);
          diffuseColor.rgb = mix(vec3(0.03, 0.035, 0.035), vec3(0.3), bar); roughnessFactor = 0.1;
          totalEmissiveRadiance += (1.0 - bar) * (mix(uHorizonColor, uSkyColor, 0.5) * (fres + 0.06) + (1.0 - fres) * step(0.3, vSeed) * uNight * mix(vec3(1.0, 0.68, 0.36), vec3(0.6, 0.7, 0.75), step(0.75, vSeed)) * (0.38 + 0.35 * vP.y)) * (1.0 - 0.8 * smoothstep(0.05, 0.5, uSnow));
        } else if (vPart == ${SAW}.0) { // a band of small panes, some lit from the hall below
          vec2 g = vec2(vP.x * vWide / 0.75, vP.y / 0.72), b = abs(fract(g) - 0.5); float bar = mix(0.16, max(smoothstep(0.44, 0.46, b.x), smoothstep(0.43, 0.455, b.y)), near), one = fract(sin(dot(floor(g), vec2(12.9, 78.2)) + vSeed * 40.0) * 43758.5);
          diffuseColor.rgb = mix(vec3(0.05, 0.065, 0.065) * (0.6 + 0.8 * one * near), vec3(0.16, 0.17, 0.16), bar); roughnessFactor = 0.25;
          totalEmissiveRadiance += (1.0 - bar) * (mix(uHorizonColor, uSkyColor, 0.4) * 0.16 + uNight * step(0.45, vSeed) * vec3(1.0, 0.74, 0.42) * (0.35 + 0.3 * one));
        } else if (vPart == ${STACK}.0) { // brick, sooty at the top, with iron bands
          float band = smoothstep(0.47, 0.485, abs(fract(vP.y * 9.0) - 0.5));
          diffuseColor.rgb *= mix(1.0, 0.35, smoothstep(0.72, 1.0, vP.y)) * (0.9 + 0.2 * fract(sin(floor(vP.y * 160.0) * 12.9 + floor(atan(vP.z, vP.x) * 5.0) * 78.2) * 43758.5) * near); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05), band * 0.8);
        } else if (vPart == ${DUCT}.0) { // folded seams, streaked zinc
          float s = abs(fract((vP.z + vP.y * step(1.8, vP.z)) / 0.8) - 0.5) * 0.8;
          diffuseColor.rgb *= (0.85 + 0.2 * fract(sin(dot(floor(vP.xz * 9.0), vec2(12.9, 78.2))) * 43758.5) * near) * (1.0 - 0.45 * near * smoothstep(0.03, 0.01, s));
          roughnessFactor = 0.5;
        } else if (vPart == ${LAMP}.0) totalEmissiveRadiance += vec3(1.0, 0.6, 0.28) * 8.0 * uNight * step(0.55, vSeed);
        else if (vPart == ${BEACON}.0) totalEmissiveRadiance += vec3(1.0, 0.06, 0.04) * 8.0 * uNight;
        diffuseColor.rgb *= 1.0 - 0.35 * uWet;
        roughnessFactor *= 1.0 - 0.45 * uWet;
        float snow = vPart > 2.5 ? 0.0 : smoothstep(0.25, 0.6, wn.y) * smoothstep(0.05, 0.5, uSnow);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9), snow);
        roughnessFactor = mix(roughnessFactor, 0.9, snow);`);
  };
  mat.customProgramCacheKey = () => 'roofkit';
  return mat;
}

