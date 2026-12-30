// The parts all bridges are put together from: beams in bridge space (s along, y up, t across) and their material. crossings.js builds the bridges, picture and solids, from that one list.
const { UNIFORMS_GLSL } = typeof document !== 'undefined' ? await import('./env.js') : {}; // node tools read this file without three.js

export const LACED = 0, STEEL = 1, CABLE = 2, STONE = 3, CONCRETE = 4, RAIL = 5, BULB = 6, HEAD = 7, BEACON = 8, WOOD = 9, ROADWAY = 10; // materials
export const GREY = [0.27, 0.265, 0.25];
export const mix = (a, b, k) => a + (b - a) * k, sides = [-1, 1]; const { abs, max, ceil, hypot } = Math;

// The parts all bridges are put together from. A beam runs from p to q, w across, h up (for uprights h is along s).
export function kit(paint) {
  const beams = [], posts = []; let turn = 1;
  const beam = (p, q, w, h, mat, solid = null, tint = paint) => beams.push({ p, q, w, h, mat, solid, tint });
  const pillar = (s, t, y0, y1, alongS, across, mat, solid, tint) => beam([s, y0, t], [s, y1, t], across, alongS, mat, solid, tint);
  const post = (s, t, y0, y1, r) => { beam([s, y0, t], [s, y1, t], r * 2, r * 2, CABLE); posts.push({ s, t, r, y0, y1 }); };
  const bulbs = (p, q, n, from = 0, w = 0.8) => { for (let i = from; i < n; i++) { const [s, y, t] = p.map((v, j) => mix(v, q[j], i / n)), z = t + (w / 2 + 0.1) * (turn = -turn); beam([s, y + 0.06, z], [s, y + 0.34, z], 0.28, 0.28, BULB); } }; // by turns on either side, or the member would hide them all
  return { beams, posts, beam, pillar, post, bulbs };
}


// Axes of a beam: z along it, x across, y up. For uprights x lies across the bridge and y along it.
export function frame({ p, q }) {
  const d = q.map((v, i) => v - p[i]), l = hypot(...d), z = d.map(v => v / l);
  const c = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let x = c(abs(z[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0], z); const k = hypot(...x); x = x.map(v => v / k);
  return { l, x, y: c(z, x), z };
}
// A beam as boxes along the axes: one if it runs along an axis, else a chain fine enough to stay within OFF metres of it.
const OFF = { cable: 0.28, chord: 0.28, brace: 0.6 };
export function boxes(o) {
  const { l, x, y, z } = frame(o), lean = z.map(v => abs(v) * l).sort((a, b) => b - a)[1], n = max(1, ceil(lean / (2 * (OFF[o.solid] ?? 0.3)) - 1e-6));
  const size = [0, 1, 2].map(i => abs(x[i]) * o.w + abs(y[i]) * o.h + abs(z[i]) * l / n);
  return Array.from({ length: n }, (_, i) => ({ c: o.p.map((v, j) => mix(v, o.q[j], (i + 0.5) / n)), size, kind: o.solid }));
}

const LAMP = 'vec3(1.0, 0.62, 0.32)';
// Weathered paint: chalky and streaked by rain, rust where water stands and below it. e: metres from an edge.
export const PAINTED = `
void paintwork(inout vec3 c, inout float rough, vec3 w, float e, float px, float seed) {
  float along = w.x + w.z, big = noise2(vec2(along * 0.11 + seed, w.y * 0.16)), mid = noise2(vec2(along * 1.3, w.y * 0.9 + seed)), run = mix(0.5, noise2(vec2(along * 5.0, w.y * 0.35 + seed)), detailFade(px, 5.0));
  float fine = mix(0.5, noise2(vec2(along, w.y) * 9.0), detailFade(px, 9.0)), young = smoothstep(0.4, 0.5, min(c.r, min(c.g, c.b))); // white paint is of this century: no rust yet
  c *= 0.78 + 0.34 * big + 0.16 * mid; c = mix(c, vec3(dot(c, vec3(0.33))) * 1.15, 0.22 * big);
  float r = smoothstep(0.76, 0.96, 0.46 * mid + 0.30 * big + 0.20 * run + 0.18 * fine + 0.18 * exp(-e * 14.0)) * (1.0 - young);
  c = mix(c, mix(vec3(0.15, 0.052, 0.020), vec3(0.24, 0.095, 0.034), fine), r * 0.85); c *= 1.0 - 0.22 * smoothstep(0.55, 0.9, run) * (1.0 - r);
  rough = mix(0.52 + 0.12 * mid, 0.92, r);
}
void sealife(inout vec3 c, vec2 s, float y, float px) { // on what stands in the river: weed below the tide line, barnacles down to 6 m. s: along the face and up
  if (y > 0.4 || px > 0.1) return; s.x = mod(s.x, 64.0); float n = noise2(s * vec2(1.3, 0.9)), m = noise2(s * vec2(11.0, 1.4) + 3.0);
  c = mix(c, mix(vec3(0.045, 0.060, 0.020), vec3(0.110, 0.125, 0.040), m), 0.85 * smoothstep(0.1, -0.5, y + 0.6 * n) * smoothstep(0.42, 0.66, 0.55 * m + 0.45 * n));
  vec2 q = s * 22.0, h = hash22(floor(q)), o = fract(q) - 0.5 - (h - 0.5) * 0.4; float d = length(o), many = smoothstep(0.15, -0.3, y) * smoothstep(-6.0, -1.0, y) * smoothstep(0.30, 0.62, noise2(s * 1.9 + 7.0));
  c = mix(c, vec3(0.46, 0.44, 0.38) * (0.5 + 0.6 * h.x) * smoothstep(0.02, 0.12, d), smoothstep(0.38, 0.30, d) * step(h.y, 0.85 * many) * detailFade(px, 12.0));
}`;

// The material of all beams: instances of a unit box with aInfo = (material, seed, height of the road). more: shader lines for further materials.
export function beamMaterial({ THREE, uniforms: U, noiseGLSL }, name = 'bridge-steel', more = '') {
  const steel = new THREE.MeshStandardMaterial({ roughness: 0.6, shadowSide: THREE.DoubleSide });
  steel.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
        attribute vec3 aInfo; flat varying vec3 vInfo, vSize; varying vec3 vP, vW, vF, vL; flat varying float vGain;`) // aInfo: material, seed, height of the road
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vF = normal; vL = normalize(mat3(instanceMatrix) * normal); if (aInfo.x == ${CABLE}.0) objectNormal = normalize(vec3(position.xy, 0.0));`) // round
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vP = position * vSize; vInfo = aInfo; vGain = 1.0;
        if (aInfo.x == ${BULB}.0 || aInfo.x == ${BEACON}.0) { float k = max(1.0, distance(cameraPosition, (modelMatrix * instanceMatrix[3]).xyz) * 0.0015 / vSize.x); transformed *= k; vGain = 1.0 / k; } // never less than a pixel
        vW = (instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        flat varying vec3 vInfo, vSize; varying vec3 vP, vW, vF, vL; flat varying float vGain; // vW, vL: place and face in the space of the mesh
        ${UNIFORMS_GLSL}${noiseGLSL}${PAINTED}`)
      .replace('#include <emissivemap_fragment>', `
        float kind = vInfo.x, up = vW.y - vInfo.z; vec3 F = abs(vF), wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        vec4 q = F.z > 0.5 ? vec4(vP.xy, vSize.xy) : F.x > 0.5 ? vec4(vP.zy, vSize.zy) : vec4(vP.zx, vSize.zx); // place on this face and its size, x along the beam
        float px = max(max(fwidth(vW.x), fwidth(vW.y)), max(fwidth(vW.z), 1e-4)), e = 0.5 * q.w - abs(q.y), side = step(F.z, 0.5);
        if (kind < 2.5) {
          paintwork(diffuseColor.rgb, roughnessFactor, vW, e, px, vInfo.y * 40.0);
          if (kind < 0.5) { // built up of plates and lacing: between the two flanges you look into the hollow member
            float fl = 0.2 * q.w, in_ = q.w - 2.0 * fl, u = abs(fract(q.x / (in_ * 1.5)) - 0.5) * 2.0, v = q.y / in_ + 0.5;
            float bar = max(lineCover(abs(v - u) * in_ * 0.8, 0.055, px), lineCover(abs(1.0 - v - u) * in_ * 0.8, 0.055, px)), plate = step(abs(abs(q.x) - 0.5 * q.z), 0.7);
            float hole = clamp((e - fl) / px + 0.5, 0.0, 1.0) * (1.0 - max(bar, plate));
            diffuseColor.rgb *= 1.0 - side * mix(0.35, 0.80 * hole, detailFade(px, 2.2)); // far off: the mean of bars and gaps
            diffuseColor.rgb *= 1.0 - side * 0.3 * lineCover(abs(e - fl), 0.012, px);
          }
          float near = kind < 1.5 ? side * detailFade(px, 24.0) : 0.0;
          if (near > 0.0) { float d = length(vec2((fract(q.x / 0.13) - 0.5) * 0.13, e - 0.055)) / 0.02; diffuseColor.rgb *= 1.0 + near * (0.25 * step(d, 0.9) - 0.4 * smoothstep(1.7, 1.0, d) * step(0.9, d)); } // rivets
          if (kind > 0.5 && q.w > 0.8) diffuseColor.rgb *= 1.0 - 0.45 * side * lineCover(abs(fract(q.x / 1.4) - 0.5) * 1.4, 0.03, px); // stiffeners
          if (kind > 1.5) { roughnessFactor = 0.55; if (vSize.x > 0.25) diffuseColor.rgb *= 1.0 - 0.5 * lineCover(abs(abs(fract(q.x / 2.5) - 0.5) * 2.5 - 0.16), 0.03, px); } // cable clamps
          ${more ? 'if (vW.y < 0.4 && abs(wn.y) < 0.5) sealife(diffuseColor.rgb, vec2(abs(vL.x) > 0.5 ? vW.z : vW.x, vW.y), vW.y, px);' : ''}
        } else if (kind < 4.5) { // stone in courses, or concrete in lifts
          float a = abs(vL.x) > 0.5 ? vW.z : vW.x, wall = step(abs(wn.y), 0.5), row = floor(vW.y / 0.95), x = a / 2.1 + 0.5 * mod(row, 2.0);
          float big = noise2(vec2(a, vW.y) * 0.13), mid = noise2(vec2(a, vW.y) * 1.7), run = noise2(vec2(a * 2.3, vW.y * 0.09)), lift = abs(fract(vW.y / 2.4) - 0.5) * 2.4;
          float joint = kind > 3.5 ? lineCover(1.2 - lift, 0.02, px) : max(lineCover(0.475 - abs(fract(vW.y / 0.95) - 0.5) * 0.95, 0.018, px), lineCover(2.1 * (0.5 - abs(fract(x) - 0.5)), 0.014, px));
          diffuseColor.rgb *= (0.80 + 0.24 * big + 0.14 * mid + (kind < 3.5 ? 0.16 * (hash21(vec2(floor(x), row)) - 0.5) * detailFade(px, 1.2) : 0.0)) * (1.0 - ${more ? 0.62 : 0.42} * joint * wall);
          diffuseColor.rgb *= 1.0 - ${more ? 0.08 : 0.38} * smoothstep(0.52, 0.85, run) * wall;                                                                          // soot and rain
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.036), 0.9 * smoothstep(-0.2, -1.7, vW.y + 0.7 * noise2(vec2(a * 0.5, 1.0)))); // tide line
          ${more ? 'if (wall > 0.5) sealife(diffuseColor.rgb, vec2(a, vW.y), vW.y, px);' : ''}
          roughnessFactor = 0.88 - 0.1 * mid;
          if (kind < 3.5) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.72, 0.44) * uNight * (1.15 * exp(-max(up, 0.0) / 26.0) * step(0.0, up) + 0.10) * (1.0 - 0.55 * abs(wn.y)) * (0.75 + 0.5 * big); // floodlit from the road
        } else if (kind < 5.5) { // bars, 14 cm apart; far off a dither of the same density
          float cover = mix(0.21, clamp((0.015 - abs(fract(q.x / 0.14) - 0.5) * 0.14) / px + 0.5, 0.0, 1.0), detailFade(px, 7.1));
          if (F.y > 0.5 || cover < 0.02 + 0.96 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + fract(uTime * 37.0))) discard;
        } ${more} else {
          float on = smoothstep(0.12, 0.45, uNight); diffuseColor.rgb = kind > 7.5 ? vec3(0.3, 0.02, 0.01) : vec3(0.5, 0.48, 0.42); roughnessFactor = 0.3;
          totalEmissiveRadiance += kind > 7.5 ? vec3(9.0, 0.35, 0.12) * vGain * (0.25 + 0.75 * smoothstep(0.2, 0.8, 0.5 + 0.5 * sin(uTime * 2.1))) * max(on, 0.05)
            : on * (kind < 6.5 ? vec3(1.0, 0.70, 0.40) * 9.0 * vGain : up > 20.0 ? vec3(1.0, 0.74, 0.45) * 4.0 : vec3(1.0, 0.66, 0.36) * 18.0);
        }
        diffuseColor.rgb *= 1.0 - 0.32 * uWet; roughnessFactor *= 1.0 - 0.5 * uWet;
        float snow = smoothstep(0.35, 0.7, wn.y) * smoothstep(0.05, 0.5, uSnow) * (0.75 + 0.25 * noise2(vW.xz * 3.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.80, 0.86), snow * 0.9); roughnessFactor = mix(roughnessFactor, 0.85, snow);
        if (kind < 5.5 || kind > 8.5) totalEmissiveRadiance += diffuseColor.rgb * ${LAMP} * 0.42 * uNight * exp(-abs(up - 2.0) / 9.0);`);
  };
  steel.customProgramCacheKey = () => name; return steel;
}
