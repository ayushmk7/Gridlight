// One low-resolution mirror of the city, shared by the river and wet streets, at the height of whichever fills more of the view. ground.js samples it (see ctx.mirror).
// Linear HDR with mipmaps: textureLod(uMirror, uv, lod) gives softer reflections for rougher ground. It holds only what lies above the
// horizon (the rest of the screen would stay empty), a little wider than the screen: uMirrorZoom.xy turns parts of the screen into parts of it.
// Alpha: 0 where a thing touches the ground, towards 1 the higher it is against the eye. Blur and waves shift a reflection by that share.
// Layer 1 (ground, paint, water, falling rain) is left out. Nothing is drawn while no reflecting surface can be seen.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UNIFORMS_GLSL } from './env.js';
import { fill } from './ground.js';
import { sense } from './underwater.js';

// A flat sheet of clouds for reflections: two noise lookups instead of a march. rgb is premultiplied. Also used by ssr.js.
// ponytail: same cover, colour and wind as clouds.js but not the same shapes; nobody can compare them cloud by cloud in a puddle.
export const CLOUD_GLSL = `uniform vec2 uCloudDrift;
vec4 cloudSheet(vec3 eye, vec3 d) {
  if (d.y < 0.03 || uCloud < 0.002) return vec4(0.0);
  float t = (620.0 - min(eye.y, 570.0)) / d.y, cover = mix(0.38, 1.0, smoothstep(0.0, 0.8, uCloud)) * smoothstep(0.0, 0.06, uCloud);
  vec2 p = (eye.xz + d.xz * t - uCloudDrift) * 0.0016;
  float n = 0.62 * noise2(p) + 0.38 * noise2(p * 2.7 + 9.0), a = smoothstep(1.0 - cover, 1.3 - cover, n + 0.05) * exp(-t * t / 2.7e7);
  float gloom = 1.0 - 0.22 * smoothstep(0.5, 0.9, uCloud) - 0.38 * uRain;
  vec3 c = (uHorizonColor * 0.75 + uSkyColor * 0.3) * gloom * (1.2 - 0.4 * n) + uSunColor * 0.2 * clamp(0.3 + n, 0.1, 1.2)
    + vec3(1.0, 0.56, 0.30) * 0.04 * uNight + vec3(0.72, 0.80, 1.0) * uFlash * 0.4;
  return vec4(c * a, a);
}`;

// What wet tarmac makes of the mirror: every thing drawn out up and down, the more the higher it stands. No noise, so no pattern shows.
const STREAK = `uniform sampler2D tMirror; uniform float uReach, uNight, uLamps; void main() {
  vec2 size = vec2(textureSize(tMirror, 0)), uv = gl_FragCoord.xy / floor(size * 0.5); vec4 c = vec4(0.0); float sum = 0.0, lod = max(log2(uReach * size.y / 14.0) - 0.5, 0.0);
  for (int i = -14; i <= 14; i++) {
    float f = float(i) / 14.0, y = uv.y + f * uReach; vec4 t = textureLod(tMirror, vec2(uv.x, 1.0 - abs(1.0 - abs(y))), lod); t.rgb *= 1.0 + uLamps * uNight * mix(1.0, 5.0, smoothstep(0.5, 0.8, t.a)) * smoothstep(0.6, 2.2, max(t.r, max(t.g, t.b))); t.rgb = min(t.rgb, 40.0); // lamps are drawn no brighter than a screen needs: give back what makes a streak, most to street lamps, which are high up and reflect weakly
    float l = max(t.a, 0.07), w = exp(-2.5 * f * f / (l * l)) / l * (1.0 + 8.0 * uNight * min(dot(t.rgb, vec3(0.33)), 1.5)); // some facet always finds the lamp
    c += vec4(t.rgb, l) * w; sum += w;
  }
  gl_FragColor = c / sum; }`; // alpha: how high the things in it stand
export function install(ctx) {
  const blow = ctx.mirror.uBlow, drift = ctx.cloudDrift = { value: new THREE.Vector2() }, O = ctx.origin; // drift: from the floating origin of the city, where cloudSheet() has its eye
  ctx.onUpdate(dt => { blow.value.addScaledVector(ctx.uniforms.uWind.value, 2.5 * dt); drift.value.set(blow.value.x - O.x, blow.value.y - O.z); }); // as clouds.js
  const under = sense(ctx);
  if (!ctx.quality) return;
  const { renderer, scene, camera, mirror: M, uniforms: U } = ctx, { smoothstep } = THREE.MathUtils;
  const zoom = M.uMirrorZoom.value, look = ctx.mirrorLook = { crop: true, contact: true, lamps: true, plane: null }; // switches, for comparing. plane: 0 or 1 holds the mirror on the street or the water
  const raw = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  raw.texture.name = 'mirror raw'; target.texture.name = 'mirror'; ctx.mirrorTarget = raw;
  // The slanted near plane is the mirror itself, so depth is already height over it / distance. uRise: what a ray climbs per metre, linear across the picture.
  const finish = new FullScreenQuad(new THREE.ShaderMaterial({ name: 'mirror finish', depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    uniforms: { tRaw: { value: raw.texture }, tDepth: { value: raw.depthTexture }, uRise: { value: new THREE.Vector4() } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tRaw; uniform highp sampler2D tDepth; uniform vec4 uRise; void main() {
      vec2 size = vec2(textureSize(tRaw, 0)), p = gl_FragCoord.xy / size * 2.0 - 1.0; float rise = dot(uRise.xyz, vec3(p, 1.0)), least = 2.0 * abs(uRise.y) / size.y;
      if (rise < least && uRise.y > 0.0) { p.y += (least - rise) / uRise.y; rise = least; } // under the horizon there is nothing: carry on what stands on it
      ivec2 at = clamp(ivec2((p * 0.5 + 0.5) * size), ivec2(0), ivec2(size) - 1);
      gl_FragColor = vec4(min(max(texelFetch(tRaw, at, 0).rgb, 0.0), 40.0) /* one endless pixel would fill the smaller pictures of it: a white spot on the road */, clamp(texelFetch(tDepth, at, 0).r * uRise.w / max(rise, 1e-5), 0.0, 1.0)); }` }));
  const cam = new THREE.PerspectiveCamera(), flip = new THREE.Matrix4().makeScale(1, -1, 1), fit = new THREE.Matrix4();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  cam.matrixAutoUpdate = false;
  M.uMirror.value = target.texture;

  renderer.setRenderTarget(target); finish.render(renderer); renderer.setRenderTarget(null); // compiled now, not at the first puddle
  const streak = target.clone(), smear = new FullScreenQuad(new THREE.ShaderMaterial({ name: 'mirror streak', depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    uniforms: { tMirror: { value: target.texture }, uReach: { value: 0.17 }, uNight: U.uNight, uLamps: { value: 3 } }, vertexShader: finish.material.vertexShader, fragmentShader: STREAK }));
  streak.texture.name = 'mirror streak'; M.uStreak.value = streak.texture; renderer.setRenderTarget(streak); smear.render(renderer); renderer.setRenderTarget(null);
  // Layer 2 is for the mirror only: the cloud sheet, and the hero, whose meshes sit on layer 1.
  cam.layers.enable(2);
  const sheet = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.ShaderMaterial({
    name: 'mirror clouds', uniforms: { ...U, uCloudDrift: drift, uInvert: { value: new THREE.Matrix4() } }, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `varying vec3 vDir; uniform mat4 uInvert; void main() {
      vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
      vec4 q = uInvert * vec4(p, 0.0, 1.0); vDir = (q.xyz / q.w) * mat3(viewMatrix); gl_Position = vec4(p, 1.0, 1.0); }`,
    fragmentShader: `varying vec3 vDir; ${UNIFORMS_GLSL}${ctx.noiseGLSL}${CLOUD_GLSL} void main() { gl_FragColor = cloudSheet(cameraPosition, normalize(vDir)); }`,
  }));
  sheet.name = 'mirror clouds'; sheet.frustumCulled = false; sheet.renderOrder = -9; sheet.layers.set(2);
  scene.add(sheet);
  let dressed = null, heroIn = 0;

  const viewProj = new THREE.Matrix4(), size = new THREE.Vector2();
  const plane = new THREE.Plane(), up = new THREE.Vector3(0, 1, 0), clip = new THREE.Vector4(), corner = new THREE.Vector4();
  const drawn = new THREE.Matrix4(); // camera pose of the last mirror picture
  let rested = false, turn = 0, goal = 0, was = false, last = 0, ox = 0, oz = 0; // turn: 0 the mirror lies on the street, 1 on the water

  // Under water nothing mirrors from above. The picture shows instead what stands over the water, all round, for the window in its surface (underwater.js):
  // a lens on the water that looks straight up, 164 degrees wide. Only while that window is in view, every second frame.
  const upward = new THREE.PerspectiveCamera(164, 1, 0.3, 7000), dirAt = new THREE.Vector3(), lens = new THREE.Vector3(); upward.rotation.x = Math.PI / 2; upward.layers.enable(2); let odd = false;
  const overhead = () => {
    M.uMirrorOn.value = 0; drawn.identity(); was = false; let high = -1; if (ctx.quiet || !ctx.sun.shadow.map) return;
    for (let i = 0; i < 9; i++) high = Math.max(high, dirAt.set(i % 3 - 1, Math.floor(i / 3) - 1, 0.5).unproject(camera).sub(lens.setFromMatrixPosition(camera.matrixWorld)).normalize().y); // both less the floating origin
    if (high < 0.62) { under.above = false; return; } odd = !odd; if (under.above && odd) return;
    if (target.width < 2) { target.setSize(720, 450); raw.setSize(720, 450); streak.setSize(360, 225); }
    upward.position.set(camera.position.x - O.x, under.level + 0.3, camera.position.z - O.z); upward.updateMatrixWorld(); M.uMirrorMatrix.value.multiplyMatrices(bias, upward.projectionMatrix).multiply(upward.matrixWorldInverse);
    sheet.visible = U.uCloud.value > 0.002; sheet.material.uniforms.uInvert.value.copy(upward.projectionMatrixInverse); finish.material.uniforms.uRise.value.set(0, 0, 1, 0);
    const S = renderer.shadowMap, { autoUpdate, needsUpdate } = S, old = renderer.getRenderTarget(), hero = ctx.avatar?.object3D, seen = hero?.visible; S.autoUpdate = S.needsUpdate = false; M.uMirror.value = null; if (hero) hero.visible = false;
    try { renderer.setRenderTarget(raw); renderer.render(scene, upward); renderer.setRenderTarget(target); finish.render(renderer); under.above = true; }
    finally { if (hero) hero.visible = seen; M.uMirror.value = target.texture; S.autoUpdate = autoUpdate; S.needsUpdate = needsUpdate; renderer.setRenderTarget(old); }
  };

  // Streets have slopes: the mirror is the plane that fits the road in view best, h = a x + b z + c. A grid of sight lines finds it, and what water is in view.
  const lay = { a: 0, b: 0, h: 0, want: [0, 0, 0], street: 0, water: 0, level: 0, sea: 0, tick: 0, fresh: true }, flat = new THREE.Matrix4(), spot = new THREE.Box3(), low = new THREE.Vector3(), high = new THREE.Vector3();
  // Height of the road deck at x, z that lies highest under y, or -Infinity. Of all solids of a tile only decks have a thickness (solids.js).
  function deckAt(x, z, y) {
    const s = ctx.world.at(x, z)?.solids; if (!s?.E) return -Infinity; const i = Math.floor(x / 16) - s.cx, j = Math.floor(z / 16) - s.cz; if (i < 0 || j < 0 || i >= s.nx || j >= s.nz) return -Infinity; let best = -Infinity;
    for (let k = s.start[j * s.nx + i]; k < s.start[j * s.nx + i + 1]; k++) { const q = s.items[k], P = q * 4; if (!(s.plane[P + 3] > 0)) continue; const h = s.plane[P] * x + s.plane[P + 1] * z + s.plane[P + 2]; if (h <= best || h > y) continue; let e = s.e0[q] * 4; const end = s.e0[q + 1] * 4; while (e < end && (x - s.E[e]) * s.E[e + 2] + (z - s.E[e + 1]) * s.E[e + 3] <= 0.01) e += 4; if (e === end) best = h; }
    return best;
  }
  function survey(p) {
    const { elements: e } = camera.projectionMatrix, { elements: m } = camera.matrixWorld, S = new Float64Array(9); let street = 0, river = 0, pond = 0, level = 0; const g0 = ctx.terrainY(p.x, p.z), d0 = deckAt(p.x, p.z, p.y);
    for (let i = 0; i < 60; i++) {
      const u = (i % 10 - 4.5) / 5 / e[0], v = (Math.floor(i / 10) - 2.5) / 3 / e[5]; let dx = m[0] * u + m[4] * v - m[8], dy = m[1] * u + m[5] * v - m[9], dz = m[2] * u + m[6] * v - m[10]; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l; if (dy > -0.005) continue;
      if (d0 > g0 + 1) { let t = (d0 - p.y) / dy, y = d0; for (let k = 0; k < 3; k++) { y = deckAt(p.x + dx * t, p.z + dz * t, p.y); t = (y - p.y) / dy; } if (t < 2500) { count(dx * t, dz * t, y, t); continue; } } // on a bridge
      let t = (g0 - p.y) / dy, y = g0; for (let k = 0; k < 4 && t > 0 && t < 2500; k++) { y = ctx.terrainY(p.x + dx * t, p.z + dz * t); t = 0.5 * t + 0.5 * (y - p.y) / dy; } if (!(t > 0 && t < 2500)) continue;
      const x = dx * t, z = dz * t, kind = ctx.kindAt(p.x + x, p.z + z); if (kind === 4) { const w = ctx.waterY(p.x + x, p.z + z); if (w > 0.5) { pond++; level = w; } else river++; continue; }
      if (kind === 1 || kind === 2) count(x, z, ctx.terrainY(p.x + x, p.z + z), t);
    }
    function count(x, z, y, t) { const w = 1 / (1 + (t / 25) ** 2); street++; S[0] += w; S[1] += w * x; S[2] += w * z; S[3] += w * x * x; S[4] += w * x * z; S[5] += w * z * z; S[6] += w * y; S[7] += w * x * y; S[8] += w * z * y;
    }
    // A lake seen from its lawns is a strip near the horizon, between two rows of the grid: three more rows, just under it. Only lakes, and none behind houses: rivers are wide enough for the grid.
    if (!river && !pond) for (let i = 0; i < 30; i++) {
      const u = (i % 10 - 4.5) / 5 / e[0], dy = -[0.015, 0.04, 0.09][i / 10 | 0], v = (dy + m[9] - m[1] * u) / m[5]; if (Math.abs(v * e[5]) > 1) continue;
      const dx = m[0] * u + m[4] * v - m[8], dz = m[2] * u + m[6] * v - m[10]; let t = (p.y - g0) / -dy, y = g0; for (let k = 0; k < 4 && t > 0 && t < 900; k++) { const X = p.x + dx * t, Z = p.z + dz * t; y = Math.max(ctx.terrainY(X, Z), ctx.waterY(X, Z)); t = 0.5 * t + 0.5 * (y - p.y) / dy; } if (!(t > 0 && t < 900)) continue;
      const x = p.x + dx * t, z = p.z + dz * t, w = ctx.kindAt(x, z) === 4 ? ctx.waterY(x, z) : 0; if (w > 0.5 && !ctx.unseen?.(spot.set(low.set(x - 1, w, z - 1), high.set(x + 1, w, z + 1)), camera)) { pond++; level = w; }
    }
    lay.street = street; lay.water = Math.max(river, pond); if (lay.water) lay.level = pond > river ? level : 0; if (street < 4) return;
    // least squares about the middle of the points, held a little towards level ground
    const [n, X, Z, xx, xz, zz, Y, xy, zy] = S, mx = X / n, mz = Z / n, my = Y / n, A = xx / n - mx * mx + 4, B = xz / n - mx * mz, C = zz / n - mz * mz + 4, P = xy / n - mx * my, Q = zy / n - mz * my, D = A * C - B * B, a = (P * C - Q * B) / D, b = (A * Q - B * P) / D; lay.want = [a, b, my - a * mx - b * mz];
  }

  // Of a wet street only what lies nearer than REACH m shows a picture; what would show in it farther off than that (at d h / (h + H), for a house of height H and an eye at h) is left out. Not of water, where the view is open.
  // Neither does what stands lower than 1 in 60 of its distance: 5 of the 450 lines, drawn out by the waves (world.js leaves low houses out by the same rule).
  const REACH = 700, own = { on: false, box: false, eye: 0, level: 0 };
  ctx.unmirrored = ({ min, max }) => { const p = camera.position, h = own.eye - own.level, H = Math.max(max.y - own.level, 0), d = Math.hypot(Math.max(min.x - p.x, p.x - max.x, 0), Math.max(min.z - p.z, p.z - max.z, 0)); return own.on && (d > 60 * H || own.box && d * h > REACH * (h + H)); };

  ctx.onUpdate(dt => {
    const drew = last; last = 0;
    if (ctx.buried) { M.uMirrorOn.value = 0; return; } // under ground with no opening in view
    if (under.on) return overhead();
    if (ctx.knobs && !ctx.knobs.mirror) { M.uMirrorOn.value = 0; was = false; return; } // quality.js
    // Strength follows position and wetness, both continuous, so it fades instead of popping.
    // Being out of view only skips the drawing: the strength stays, ready for when the camera turns back.
    const p = camera.position;
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    let on = smoothstep(Math.max(U.uWet.value, 0.5 * (fill(U) - 0.1)) * (1 - U.uSnow.value), 0.02, 0.2) * (1 - smoothstep(p.y - Math.max(0, ctx.terrainY(p.x, p.z)), 100, 180)); // over the streets, also up on Todt Hill
    const film = on, wet = on > 0.01, low = 1 - smoothstep(p.y, 260, 420); // water counts from higher up
    if (lay.tick++ % 6 === 0 || lay.fresh) survey(p); const q = lay.fresh ? 1 : 1 - Math.exp(-5 * dt); if (!lay.fresh) lay.h = lay.a * p.x + lay.b * p.z + lay.c; // the old plane, here
    lay.a += (lay.want[0] - lay.a) * q; lay.b += (lay.want[1] - lay.b) * q; lay.h += (lay.want[2] - lay.h) * q; lay.fresh = !lay.street;
    lay.sea = THREE.MathUtils.damp(lay.sea, Math.min(1, lay.water / 3), 6, dt); const shore = lay.sea > 0.01, seen = wet || shore; if (shore) on = Math.max(on, low * lay.sea);
    M.uMirrorOn.value = on > 0.01 ? on : 0;
    // A change takes 0.8 s: what lies at street height fades to its look without a mirror, then the plane slides. Out of sight it jumps.
    goal = look.plane ?? (!shore ? 0 : lay.water > 1.5 * lay.street * film ? 1 : lay.street * film > 1.5 * lay.water ? 0 : goal);
    turn = was ? turn + THREE.MathUtils.clamp(goal - turn, -dt / 0.8, dt / 0.8) : goal; was = seen;
    zoom.w = 1 - smoothstep(turn, 0, 0.5);
    const k = 1 - smoothstep(turn, 0.5, 1), a = lay.a * k, b = lay.b * k, level = lay.h * k + lay.level * (1 - k); lay.c = lay.h - lay.a * p.x - lay.b * p.z; M.uMirrorPlane.value.set(a, b, level - a * p.x - b * p.z); up.set(-a, 1, -b).normalize();
    if (!seen || p.y < level + 0.1 || ctx.quiet || !ctx.sun.shadow.map) return; // the first frame has no shadow map to read yet

    // With the camera at rest every second frame is enough. While it moves, skipping would make the image judder.
    rested = !rested && turn === goal && drawn.equals(viewProj);
    if (rested) { last = 2; return; } // still exact
    // The frame that draws the far shadows is the dearest one: the last picture, with its own matrix, serves for that frame, where it cannot be told: on wet roads, and over water from 15 m up; lower only when the shadows' box moves (every 256 m), then also twice in a row.
    const broad = ctx.sun.shadow.broad; if (drew + broad > 2 && (broad > 1 || turn === 0 || p.y > level + 15) && ox === O.x && oz === O.z) { last = drew - 1; return; }
    drawn.copy(viewProj); last = 2; ox = O.x; oz = O.z;

    renderer.getDrawingBufferSize(size);
    const h = Math.max(1, Math.min(450, size.y >> 1)), w = Math.max(1, Math.round(h * camera.aspect));
    if (target.width !== w || target.height !== h) { target.setSize(w, h); raw.setSize(w, h); streak.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1)); }

    // The hero is on layer 1, away from the mirror. Let it in here; checked now and then, as changing clothes swaps meshes.
    const hero = ctx.avatar?.object3D;
    if (hero?.visible && (hero !== dressed || --heroIn < 0)) { dressed = hero; heroIn = 60; hero.traverse(o => { if (o.isMesh) o.layers.enable(2); }); }
    sheet.visible = U.uCloud.value > 0.002;

    const eye = corner.set(camera.matrixWorld.elements[12], 0, camera.matrixWorld.elements[14], 1); // the scene may have moved under the camera
    // World flipped in y, seen by a camera flipped the same way: a proper rotation, so face culling still works.
    // The picture comes out upside down, which the sampling matrix undoes.
    const N = up, d = N.y * level + N.x * eye.x + N.z * eye.z; flat.set(1 - 2 * N.x * N.x, -2 * N.x * N.y, -2 * N.x * N.z, 2 * d * N.x, -2 * N.x * N.y, 1 - 2 * N.y * N.y, -2 * N.y * N.z, 2 * d * N.y, -2 * N.x * N.z, -2 * N.y * N.z, 1 - 2 * N.z * N.z, 2 * d * N.z, 0, 0, 0, 1); cam.matrix.multiplyMatrices(flat, camera.matrixWorld).multiply(flip);
    cam.updateMatrixWorld(true);
    plane.normal.copy(up); plane.constant = 0.05 - d; // 5 cm of slack keeps wall bases closed
    plane.applyMatrix4(cam.matrixWorldInverse);

    // Fit the picture to what a mirror can show: from the horizon up, and past the screen's edges, where waves reach.
    const { elements: v } = camera.projectionMatrix, n = plane.normal, rim = look.crop ? 1.08 : 1, horizon = x => (n.z - n.x * (x + v[8]) / v[0]) * v[5] / n.y - v[9];
    const y0 = look.crop && n.y > 0.05 ? THREE.MathUtils.clamp(Math.min(horizon(-rim), horizon(rim)), -rim, rim - 0.3) : -rim, sy = (rim - y0) / 2;
    fit.makeScale(1 / rim, 1 / sy, 1); fit.elements[13] = -(rim + y0) / 2 / sy;
    zoom.set(1 / rim, 1 / sy, +look.contact, zoom.w);
    // Otherwise it is the viewer's own projection, upside down. Points off the plane (water at -2.2, sidewalks) get the right direction too.
    M.uMirrorMatrix.value.multiplyMatrices(bias, fit).multiply(flip).multiply(viewProj);

    // Oblique near plane (Lengyel): cuts away everything below the mirror.
    const P = cam.projectionMatrix.multiplyMatrices(fit, camera.projectionMatrix), e = P.elements, rise = finish.material.uniforms.uRise.value;
    sheet.material.uniforms.uInvert.value.copy(P).invert(); // without the slanted near plane
    rise.set(n.x / e[0], n.y / e[5], n.x * e[8] / e[0] + n.y * e[9] / e[5] - n.z, 0);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    corner.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    const steep = 2 / clip.dot(corner); clip.multiplyScalar(steep); rise.w = 2 / steep;
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    cam.projectionMatrixInverse.copy(P).invert();

    const { shadowMap: S } = renderer, { autoUpdate, needsUpdate } = S, { autoClear } = renderer;
    const old = renderer.getRenderTarget(), strength = M.uMirrorOn.value, land = U.uLie?.value, base = land?.x;
    S.autoUpdate = S.needsUpdate = false; // reuse last frame's shadows
    renderer.autoClear = true;
    const far = turn < 0.5 && p.y < level + 40 && scene.getObjectByName('skyline')?.parent; // from the street, the walls beside it hide the city beyond 1.5 km
    const hidden = far ? far.children.filter(o => o.name === 'skyline' && o.visible) : [];
    if (turn === 1 && p.y > level + 25 && U.uNight.value < 0.5) for (const g of [scene.getObjectByName('traffic cars')?.parent, scene.getObjectByName('trains')]) for (const o of g?.children ?? []) if (o.visible && /^(traffic .*cars|train .*)$/.test(o.name)) hidden.push(o); // 1 in 60, as above: 1.5 and 3.7 m high, farther off than 90 and 220 m, or on the deck of a bridge, which hides them. By night their lamps show
    for (const o of hidden) o.visible = false;
    own.on = true; own.box = turn < 0.5; own.eye = p.y; own.level = level; M.uMirror.value = null; M.uMirrorOn.value = 0; if (land) land.x = level; // nothing may sample the mirror while it is being drawn; haze is the same on both sides of its plane (aerial.js)
    try {
      renderer.setRenderTarget(raw);
      renderer.render(scene, cam);
      renderer.setRenderTarget(target); finish.render(renderer);
      if (wet) { smear.material.uniforms.uReach.value = 0.17 * zoom.y; smear.material.uniforms.uLamps.value = look.lamps ? 3 : 0; renderer.setRenderTarget(streak); smear.render(renderer); }
    } finally {
      own.on = false; for (const o of hidden) o.visible = true; if (land) land.x = base;
      M.uMirror.value = target.texture; M.uMirrorOn.value = strength;
      S.autoUpdate = autoUpdate; S.needsUpdate = needsUpdate; renderer.autoClear = autoClear;
      renderer.setRenderTarget(old);
    }
  });
}
