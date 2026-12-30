// Long-exposure traffic light: red trails behind the cars and white ones ahead, long from high up, none down in the street. Per car close by also the pool of its headlights on the asphalt,
// and in rain and snow a beam in the air and the spray off the tyres, by day too.
// One instanced draw call. An instance is one ribbon: a car and a kind, 0 red, 1 white, 2 pool, 3 beam, 4 spray; 5 the one trail of a car of the formula, red or white as it faces the viewer.
// Ribbons follow the way the car drives, with its height, so none cuts through a slope, a bridge or a tunnel. Close by the way comes from drive.js (sim.ways), farther off from its lanes on the graphics card.
import { inCone, send, viewCone } from './signals.js';
const { UNIFORMS_GLSL } = typeof document === 'undefined' ? {} : await import('./env.js'); // the checks in node read drive.js without three.js

const SEGS = 5, ROW = 16, BACK = 6, FORE = 6, MOST = 24576, CARS = 512; // pieces of a ribbon; texels of a car: 4 of state, points behind its tail, points before its nose; ribbons and cars close by at most

export function trails(ctx, sim, { uPoints, uCars, glsl, WIDTH, rows }) {
  const { THREE, camera, uniforms: U } = ctx, P = camera.position, F = new THREE.Vector3(), view = {}, cars = sim.cars, smooth = THREE.MathUtils.smoothstep;
  const data = new Float32Array(CARS * ROW * 4), tex = new THREE.DataTexture(data, WIDTH, CARS * ROW / WIDTH, THREE.RGBAFormat, THREE.FloatType); tex.needsUpdate = true;
  const g = new THREE.InstancedBufferGeometry(), quad = [], index = []; for (let k = 0; k <= SEGS; k++) { quad.push(-1, k / SEGS, 0, 1, k / SEGS, 0); if (k < SEGS) index.push(...[0, 1, 3, 0, 3, 2].map(i => i + k * 2)); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(quad, 3)); g.setIndex(index); g.instanceCount = 0;
  const which = new Float32Array(MOST * 2), aWhich = new THREE.InstancedBufferAttribute(which, 2).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aWhich', aWhich);
  const own = { uNear: { value: tex }, uPoints, uCars, uOn: { value: 0 }, uAir: { value: 0 }, uSpray: { value: 0 } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    name: 'light trails', fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending, premultipliedAlpha: true, defines: { FOG_FADE_ONLY: '' }, // alpha 0 adds light, the spray covers
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...U, ...own },
    vertexShader: `
      attribute vec2 aWhich; uniform highp sampler2D uNear, uPoints, uCars; uniform float uTime, uAir, uSpray;
      varying vec3 vQ; varying vec2 vWide; varying float vUp; flat varying vec3 vC;
      #include <fog_pars_vertex>
      ${glsl}
      int row, first, last; float from, step_, limit;
      vec4 near(int i) { return texelFetch(uNear, ivec2((row * ${ROW} + i) % ${WIDTH}, (row * ${ROW} + i) / ${WIDTH}), 0); }
      vec3 wayAt(float m) { // the road m metres along the points from \`from\` on
        float f = clamp((from + m) / step_, 0.0, limit - 0.001), i = floor(f);
        return aWhich.y > 4.5 ? mix(pointOf(float(first) + i).xyz, pointOf(float(first) + i + 1.0).xyz, f - i).xzy : mix(near(first + int(i)).xyz, near(first + int(i) + 1).xyz, f - i);
      }
      void main() {
        vQ = vec3(position.xy, aWhich.y); vWide = vec2(0.0); vUp = 1.0; vC = vec3(0.0); vec3 vW = vec3(0.0, -1e5, 0.0), cam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        float kind = aWhich.y, u = position.y, len, speed, brake = 0.0, ahead = 99.0, glare = 1.0, sgn = 1.0; vec3 at; vec2 dir; bool shown = true;
        if (kind > 4.5) {
          vec4 a = carAt(int(aWhich.x) * 3), b = carAt(int(aWhich.x) * 3 + 1); float t = mod(uTime - a.x, a.w), L = pointOf(b.x).w, s = sAt(t, a.y, a.z, L), size = floor(b.w) > 4.0 && floor(b.w) < 6.0 ? 12.0 : 5.0;
          shown = t < a.y; speed = (s - sAt(max(t - 1.5, 0.0), a.y, a.z, L)) / 1.5; first = int(b.x); limit = b.y; step_ = L / b.y; from = s; at = wayAt(0.0); dir = normalize((wayAt(0.5) - wayAt(-0.5)).xz + vec2(1e-5, 0.0));
          kind = dot(dir, cam.xz - at.xz) > 0.0 ? 1.0 : 0.0; vQ.z = kind; float high = smoothstep(12.0, 140.0, cam.y - at.y);
          if (kind < 0.5) { from = s - size; sgn = -1.0; len = min(mix(2.5, 24.0, high) + speed * mix(0.9, 6.5, high), from); } else len = min(mix(2.5, 5.0, high) + speed * mix(0.5, 4.5, high), L - s);
          len = max(len, 0.0); if (L < 1.0) shown = false;
        } else {
          row = int(aWhich.x); vec4 a = near(0), b = near(1), c = near(2), d = near(3); at = a.xyz; dir = b.xy; speed = b.w; brake = c.x; ahead = c.y; glare = c.z;
          from = 0.0; first = kind < 0.5 ? 4 : ${4 + BACK}; limit = kind < 0.5 ? ${BACK - 1}.0 : ${FORE - 1}.0; len = kind < 0.5 ? c.w : kind < 1.5 ? d.x : min(13.0, ahead); step_ = max((kind < 0.5 ? c.w : d.y) / limit, 0.01);
        }
        vec3 eye = cam - at; float dist = length(eye), high = smoothstep(12.0, 140.0, eye.y), facing = dot(dir, eye.xz) / max(dist, 1.0); // you mostly see the lamps that point at you: oncoming lanes read white, departing lanes red
        if (kind < 2.5) {
          float body = kind > 1.5 ? 1.75 : mix(1.15, 1.9, high), wide = max(body, dist * 0.0016), m = u * len * sgn; // never thinner than about a pixel
          vec3 p = wayAt(m); vec2 way = (wayAt(m + 1.5) - wayAt(m - 1.5)).xz * sgn; way = length(way) > 0.01 ? normalize(way) : dir * (kind < 0.5 ? -1.0 : 1.0);
          vW = p + vec3(-way.y, 0.0, way.x) * position.x * wide * (kind > 1.5 ? 0.4 + 0.6 * u : 1.0); vW.y += 0.14 + dist * 0.0008; // lifted with distance, where depth gets coarse
          vWide = vec2(wide, body / wide);
          vC = kind < 0.5 ? vec3(1.0, 0.045, 0.02) * (1.0 + 1.6 * brake) * mix(1.0, 0.25, smoothstep(-0.3, 0.6, facing))
             : kind < 1.5 ? vec3(1.0, 0.80, 0.52) * mix(0.75, 0.42 + 0.6 * smoothstep(350.0, 900.0, dist), high) * mix(0.35, 1.0, smoothstep(-0.6, 0.3, facing))
             : vec3(1.0, 0.84, 0.60) * 0.20;
          if (kind < 1.5) { // down in the street the eye sees lamps, not a long exposure: no trail near a low camera, all of it from the air. Far strips are thin and hazy; seen from the road a queue lies on top of itself
            float exposure = max(smoothstep(15.0, 45.0, eye.y), smoothstep(60.0, 160.0, dist)); vC *= exposure * mix(1.0, 0.75 + 1.1 * smoothstep(250.0, 900.0, dist), high) * mix(glare, 1.0, high); if (exposure < 0.004 || len < 0.5) shown = false;
          }
        } else { // a strip around an axis in the air, turned to the camera
          bool spray = kind > 3.5; vec4 a = near(0), b = near(1); float fast = clamp(speed / 12.0, 0.0, 1.2), reach = spray ? 1.2 + 5.0 * fast : min(13.0, ahead);
          vec3 fwd = vec3(dir.x, b.z, dir.y), axis = spray ? vec3(-dir.x, 0.12 - b.z, -dir.y) : fwd - vec3(0.0, 0.03, 0.0), c = at + fwd * (spray ? -0.36 : 0.5) * a.w + vec3(0.0, spray ? 0.32 : 0.7, 0.0) + axis * u * reach;
          vec3 to = normalize(cam - c), s = cross(axis, to); float flat_ = length(s);
          vW = c + s / max(flat_, 0.05) * position.x * (spray ? mix(0.8, 1.4, u) : mix(0.55, 1.35, u)); vWide = vec2(fast, dist); vUp = vW.y - at.y - b.z * (0.5 * a.w + u * reach);
          vC = spray ? vec3(brake) : vec3(1.0, 0.88, 0.66) * uAir * (0.07 + 0.15 * smoothstep(0.0, 0.9, facing)) * smoothstep(0.15, 0.65, flat_) * smoothstep(1.0, 5.0, ahead);
          if ((spray ? uSpray * fast : uAir) < 0.02) shown = false;
        }
        if (aWhich.y < 4.5) { float there = near(3).z; vC *= there; if (there < (kind > 3.5 ? 1.0 : 0.01)) shown = false; } // spray covers, it cannot fade by colour
        if (!shown) vW = vec3(0.0, -1e5, 0.0);
        vec4 mvPosition = modelViewMatrix * vec4(vW, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      ${UNIFORMS_GLSL} ${ctx.noiseGLSL} uniform float uOn, uSpray;
      varying vec3 vQ; varying vec2 vWide; varying float vUp; flat varying vec3 vC;
      #include <fog_pars_fragment>
      void main() {
        float s = clamp(abs(vQ.x), 0.0, 1.0), t = clamp(vQ.y, 0.0, 1.0), dist = length(vFogView), edge = (1.0 - s * s) * (1.0 - s * s), a, air = aerial(vec3(1.0)).g;
        vec3 v = vFogView * mat3(viewMatrix), at = cameraPosition + v;
        if (vQ.z > 3.5) { // tyre spray: grey as the sky it hangs under, red near the lamps at night
          float n = noise2(vec2(vQ.x * 2.2 + at.x * 0.6, t * 3.5 - uTime * 5.0) + at.zx * 0.35), fall = mix(1.0, noise2(vec2(vQ.x * 9.0, t * 9.0 - uTime * 11.0)), 0.5);
          a = edge * smoothstep(0.0, 0.10, t) * pow(1.0 - t, 1.3) * smoothstep(0.15, 0.75, n) * fall * uSpray * vWide.x * smoothstep(1.0, 5.0, dist) * smoothstep(170.0, 90.0, dist) * air;
          a = min(a * 2.2, 0.8);
          vec3 c = (uHorizonColor * 0.75 + uSkyColor * 0.35) * mix(1.0, 1.35, uSnow) + vec3(1.0, 0.62, 0.32) * 0.05 * uNight + vec3(0.9, 0.04, 0.02) * (0.10 + 0.5 * vC.x) * uNight * (1.0 - t);
          gl_FragColor = vec4(c * a, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }
        if (vQ.z > 2.5) a = edge * smoothstep(0.0, 0.04, t) * (1.0 - t) * (1.0 - t) * smoothstep(0.02, 0.6, vUp); // beam in the rain, gone before it meets the road or the car ahead
        else if (vQ.z > 1.5) a = edge * smoothstep(0.0, 0.18, t) * (1.0 - t) * (1.0 - t) * 1.8;
        else {
          float m = (s * vWide.x - 0.68) / 0.24;                    // a pair of lamps, one band once they blur together
          a = mix(edge, exp(-m * m) * smoothstep(1.0, 0.85, s) + 0.12 * edge, smoothstep(140.0, 40.0, dist)) * vWide.y;
          a *= smoothstep(0.0, 0.02, t) * pow(1.0 - t, 1.5) * mix(0.22, 1.3, smoothstep(0.02, 0.35, abs(v.y) / max(dist, 0.1)) * smoothstep(20.0, 160.0, dist)); // edge-on strips stack up on screen: thin them out
        }
        a *= smoothstep(2.0, 12.0, dist) * air * uOn * (1.0 + 0.4 * uWet);
        gl_FragColor = vec4(vC * a, 0.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` }));
  mesh.name = 'light trails'; mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.layers.set(1); ctx.scene.add(mesh); // over the road paint; not in the mirror, which has the lamps themselves

  const mood = [], far = new Float32Array((MOST - CARS * 5) * 2); let distant = 0;
  return {
    far, set distant(n) { distant = n; }, // cars of the formula with their lamps on, filled by list() in drive.js
    draw(dt) {
      const on = own.uOn.value = smooth(U.uNight.value, 0.3, 0.75), air = own.uAir.value = on * Math.min(1, U.uRain.value + 0.7 * U.uSnowfall.value), spray = own.uSpray.value = Math.max(U.uWet.value * (1 - U.uSnow.value), 0.55 * U.uSnow.value);
      if (!(mesh.visible = on > 0.004 || spray > 0.02)) return;
      const kSpeed = 1 - Math.exp(-dt * 1.5), kBrake = 1 - Math.exp(-dt * 8), kGrow = 1 - Math.exp(-dt * 1.2); let n = 0, row = 0; viewCone(camera, camera.getWorldDirection(F), 130, 0.05, view); // the longest trail
      const put = (id, kind) => { which[n * 2] = id; which[n * 2 + 1] = kind; n++; };
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i], m = mood[i] ??= { trip: -1, speed: 0, brake: 0, gap: 14, back: 0, fore: 0 }; if (!c.path || c.bike) { m.trip = -1; continue; }
        const fresh = m.trip !== c.trip, k = fresh ? 1 : kSpeed, gap = Math.min(c.ahead, 14); m.trip = c.trip; m.speed += (c.speed - m.speed) * k; m.brake += (c.braking - m.brake) * (fresh ? 1 : kBrake); m.gap += (gap - m.gap) * (gap < m.gap ? 1 : k);
        const up = P.y - c.y, d = Math.hypot(P.x - c.x, up, P.z - c.z), high = smooth(up, 12, 140), long = on > 0.004 && (up > 15 || d > 60); // shown at all: `exposure` in the shader
        const back = mix(2.5, 24, high) + m.speed * mix(0.9, 6.5, high), fore = mix(2.5, 5, high) + m.speed * mix(0.5, 4.5, high); if (fresh) m.back = m.fore = 0; m.back += (back - m.back) * kGrow; m.fore += (fore - m.fore) * kGrow;
        if (row === CARS || !inCone(view, c.x, c.y, c.z)) continue;
        const pool = on > 0.004 && d < 400, beam = air > 0.02 && d < 260, wet = spray > 0.02 && d < 170 && m.speed > 0.2; if (!long && !pool && !beam && !wet) continue;
        const o = row * ROW * 4; data[o] = c.x; data[o + 1] = c.y; data[o + 2] = c.z; data[o + 3] = c.length; data[o + 4] = c.dx; data[o + 5] = c.dz; data[o + 6] = c.slope; data[o + 7] = m.speed; data[o + 8] = m.brake; data[o + 9] = m.gap; data[o + 10] = c.glare ?? 1; data[o + 14] = 1 - (c.hid || 0); // dissolves with its car at the end of a motorway
        if (long) { data[o + 11] = sim.ways(c, -m.back, BACK, data, o + 16); put(row, 0); }
        if (long || pool) { const reach = Math.max(m.fore, 13), got = sim.ways(c, reach, FORE, data, o + 16 + BACK * 4); data[o + 12] = Math.min(m.fore, got); data[o + 13] = got; data[o + 9] = Math.min(m.gap, got); if (long) put(row, 1); if (pool) put(row, 2); }
        if (beam) put(row, 3); if (wet) put(row, 4); row++;
      }
      if (on > 0.004) { which.set(far.subarray(0, distant * 2), n * 2); n += distant; }
      if (row) { tex.clearUpdateRanges(); rows(tex, 0, row * ROW); } g.instanceCount = n; mesh.visible = n > 0; if (n) send(aWhich, n);
    },
  };
  function mix(a, b, t) { return a + (b - a) * t; }
}
