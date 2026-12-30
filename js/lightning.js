// Fractal lightning, storms only. The only writer of uFlash.
// PHOTOSENSITIVITY: one smooth flash per strike, never a re-strike flicker, at least 4 s dark between flashes, and no
// flash at all under prefers-reduced-motion. Change the numbers below only if `node js/lightning.js` still passes.
const RISE_AT = 0.08, RISE = 0.14, DECAY = 0.6, PEAK = 0.3;  // flash, seconds after the strike starts
const SPACING = 4 + RISE_AT + RISE + DECAY;                  // start to start, so the dark gap is 4 s
const GROW = 0.14, HOLD = 0.35, LIFE = 1.1;                  // bolt
const SOFT_IN = 0.6, SOFT_HOLD = 1.1, SOFT_LIFE = 2.2;       // bolt under reduced motion
const MAX = 800, LEVELS = 6;                                 // segments in the buffers; main channel has 2^LEVELS

const ease = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const flashAt = (age, soft) => soft || age < 0 ? 0 : PEAK * ease(RISE_AT, RISE_AT + RISE, age) * (1 - ease(RISE_AT + RISE, RISE_AT + RISE + DECAY, age));
const boltAt = (age, soft) => soft ? 0.45 * ease(0, SOFT_IN, age) * (1 - ease(SOFT_HOLD, SOFT_LIFE, age)) : 1 - ease(HOLD, LIFE, age);

// When strikes start. t is scene time, which never runs faster than real time. `last` survives every reset on purpose.
function strikeClock(rand) {
  let last = 0, next = Infinity, now = 0;
  return {
    step(t, storm) { // true on the frame a strike starts
      now = t;
      if (!storm) { next = Infinity; return false; }
      if (next === Infinity) next = t + 2 + rand() * 3;
      if (t < next || t - last < SPACING) return false;
      last = t; next = t + 7 + rand() * 9;
      return true;
    },
    reset() { next = Infinity; },
    ask() { const wait = Math.max(0, last + SPACING - now); if (!wait) next = now; return wait; },
  };
}

export function install(ctx) {
  const { THREE, scene, camera, uniforms: U } = ctx, rand = ctx.rng('lightning'), clock = strikeClock(rand);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const roofs = [];
  ctx.world.on('added', t => { // the three highest roofs of each near tile
    const b = t.buildings, best = Array.from({ length: b.n }, (_, i) => i).sort((p, q) => b.ground[q] + b.top[q] - b.ground[p] - b.top[p]).slice(0, 3);
    for (const i of best) { const p = b.pt0[b.ring0[i]], n = b.pt0[b.ring0[i] + 1] - p; let x = 0, z = 0; for (let k = p; k < p + n; k++) { x += b.xz[k * 2] / 16 / n; z += b.xz[k * 2 + 1] / 16 / n; } if (b.top[i] > 25) roofs.push({ x: t.x0 + x, z: t.z0 + z, y1: b.ground[i] + b.top[i], tile: t }); }
  });
  ctx.world.on('dropped', t => { for (let k = roofs.length; k--;) if (roofs[k].tile === t) roofs.splice(k, 1); });

  // One instanced quad per segment, widened in screen space. The fragment shader draws a capsule and blending takes the
  // maximum, so joints neither gap nor double up.
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = (name, n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; };
  const A = attr('aA', 3), B = attr('aB', 3), I = attr('aInfo', 4); // info: radius (m), birth at A, birth at B, brightness
  const own = { uView: { value: new THREE.Vector4() }, uGrow: { value: 0 }, uGlow: { value: 0 } };
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: own, depthWrite: false, transparent: true, side: THREE.DoubleSide, fog: false,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    vertexShader: `
      attribute vec3 aA, aB; attribute vec4 aInfo;
      uniform vec4 uView;
      varying vec2 vP; flat varying vec4 vAB; flat varying vec4 vInfo;
      void main() {
        vec4 a = projectionMatrix * modelViewMatrix * vec4(aA, 1.0), b = projectionMatrix * modelViewMatrix * vec4(aB, 1.0);
        vInfo = aInfo; vAB = vec4(0.0); vP = vec2(0.0);
        if (min(a.w, b.w) < 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // behind the viewer
        vec2 h = uView.zw * 0.5, pa = a.xy / a.w * h, pb = b.xy / b.w * h, d = pb - pa;
        d = dot(d, d) > 1e-6 ? normalize(d) : vec2(0.0, 1.0);
        vInfo.x = max(0.0011 * h.y, aInfo.x * projectionMatrix[1][1] * h.y / a.w); // core radius in pixels
        float r = vInfo.x * 9.0 + 1.0;
        vP = mix(pa, pb, position.x) + d * r * (position.x * 2.0 - 1.0) + vec2(-d.y, d.x) * r * position.y;
        vAB = vec4(pa, pb);
        vInfo.w *= 1.0 - smoothstep(590.0, 760.0, aA.y); // fades into the cloud base (620 in clouds.js)
        gl_Position = vec4(vP / h, mix(a.z / a.w, b.z / b.w, position.x), 1.0);
      }`,
    fragmentShader: `
      uniform float uGrow, uGlow;
      varying vec2 vP; flat varying vec4 vAB; flat varying vec4 vInfo;
      void main() {
        vec2 ab = vAB.zw - vAB.xy, ap = vP - vAB.xy;
        float k = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0), d = length(ap - ab * k), r = vInfo.x;
        float on = smoothstep(0.0, 0.04, uGrow - mix(vInfo.y, vInfo.z, k)) * vInfo.w * uGlow;
        float halo = max(0.0, 1.0 - d / (r * 9.0));
        vec3 c = vec3(0.80, 0.88, 1.0) * 7.0 * (1.0 - smoothstep(r - 0.6, r + 0.6, d)) + vec3(0.42, 0.52, 1.0) * 0.9 * halo * halo * halo;
        gl_FragColor = vec4(c * on, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  mesh.name = 'lightning';
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 20;
  mesh.onBeforeRender = r => r.getCurrentViewport(own.uView.value); // the mirror has its own size
  scene.add(mesh);

  const pts = new Float32Array(3 * ((1 << LEVELS) + 1) * 4); // one row of points per recursion depth
  let count = 0;
  const jitter = () => rand() + rand() - 1;
  // Midpoint displacement from a to b, then thinner copies of itself hanging off it. t0..t1: when the tip passes.
  function channel(ax, ay, az, bx, by, bz, depth, radius, glow, t0, t1) {
    const n = 1 << (LEVELS - depth), o = depth * 3 * ((1 << LEVELS) + 1), len = Math.hypot(bx - ax, by - ay, bz - az);
    pts[o] = ax; pts[o + 1] = ay; pts[o + 2] = az;
    pts[o + n * 3] = bx; pts[o + n * 3 + 1] = by; pts[o + n * 3 + 2] = bz;
    for (let s = n, amp = len * 0.17; s > 1; s >>= 1, amp *= 0.56) for (let i = s / 2; i < n; i += s) for (let k = 0; k < 3; k++) {
      pts[o + i * 3 + k] = (pts[o + (i - s / 2) * 3 + k] + pts[o + (i + s / 2) * 3 + k]) / 2 + jitter() * amp * (k === 1 ? 0.35 : 1);
    }
    for (let i = 0; i < n && count < MAX; i++, count++) {
      const p = o + i * 3, taper = depth ? 1 - 0.75 * i / n : 1;
      A.setXYZ(count, pts[p], pts[p + 1], pts[p + 2]);
      B.setXYZ(count, pts[p + 3], pts[p + 4], pts[p + 5]);
      I.setXYZW(count, radius * taper, t0 + (t1 - t0) * i / n, t0 + (t1 - t0) * (i + 1) / n, glow * taper);
    }
    if (depth === 3) return;
    for (let j = [7, 3, 1][depth]; j--;) {
      const f = 0.08 + 0.75 * rand(), p = o + Math.floor(f * n) * 3, l = len * (0.16 + 0.26 * rand()) * (1 - 0.5 * f);
      const turn = rand() * Math.PI * 2, lean = 0.45 + 0.6 * rand(), side = l * Math.sin(lean), t = t0 + (t1 - t0) * f;
      const x = pts[p], y = pts[p + 1], z = pts[p + 2];
      channel(x, y, z, x + Math.cos(turn) * side, y - l * Math.cos(lean), z + Math.sin(turn) * side, depth + 1, radius * 0.5, glow * 0.5, t, Math.min(1, t + l / len * (t1 - t0) * 1.4));
    }
  }

  const fwd = new THREE.Vector3();
  ctx.strikeAt = new THREE.Vector3(0, 800, 0); // where the current bolt leaves the cloud, for clouds.js
  function build() { // somewhere ahead of the viewer: a tall roof if there is one, else down on the horizon
    camera.getWorldDirection(fwd).setY(0);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const C = camera.position;
    const low = C.y < 60; // down in a street only the sky straight ahead is open
    let hit = null, seen = 0;
    if (!low && rand() < 0.65) for (const t of roofs) {
      const dx = t.x - C.x, dz = t.z - C.z, d = Math.hypot(dx, dz);
      if (d > 300 && d < 2200 && dx * fwd.x + dz * fwd.z > 0.85 * d && rand() * ++seen < 1) hit = t;
    }
    const turn = jitter() * (low ? 0.05 : 0.45), far = 1300 + 900 * rand(), c = Math.cos(turn) * far, s = Math.sin(turn) * far;
    const x = hit ? hit.x : C.x + fwd.x * c - fwd.z * s, z = hit ? hit.z : C.z + fwd.z * c + fwd.x * s;
    const top = Math.max(720, (hit?.y1 ?? 0) + 350) + 160 * rand();
    ctx.strikeAt.set(x, 800, z);
    count = 0;
    const slant = low ? 50 : 260;
    channel(x + jitter() * slant, top, z + jitter() * slant, x, hit ? hit.y1 : 0, z, 0, 1.5, 1, 0, 1);
    geo.instanceCount = count;
    A.needsUpdate = B.needsUpdate = I.needsUpdate = true;
  }

  let start = -1, soft = false;
  const clear = () => { start = -1; mesh.visible = false; U.uFlash.value = 0; };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clear(); clock.reset(); } });
  // Debug, for pictures: 0 = a strike starts next frame, otherwise the seconds still to wait. Storms only (Infinity).
  ctx.strike = () => ctx.weather === 'storm' ? clock.ask() : Infinity;

  ctx.onUpdate((dt, t) => {
    if (clock.step(t, ctx.weather === 'storm')) { build(); start = t; soft = calm.matches; }
    if (start < 0) return;
    const age = t - start;
    if (ctx.weather !== 'storm' || age > (soft ? SOFT_LIFE : LIFE)) return clear();
    soft ||= calm.matches;
    U.uFlash.value = flashAt(age, soft);
    own.uGlow.value = boltAt(age, soft);
    own.uGrow.value = soft ? 2 : 1.05 * age / GROW;
    mesh.visible = true;
  });
  ctx.onSky(S => { // env runs before this module, so the light follows the flash one frame later
    const f = U.uFlash.value;
    if (!f) return;
    S.hemiIntensity += 4 * f;
    S.hemiSky.lerp(WHITE, f);
  });
  const WHITE = new THREE.Color(0.62, 0.72, 1);
}

// node js/lightning.js : the safety rule, checked on the real clock and curves with every trigger being spammed.
function check() {
  const must = (ok, what) => { if (!ok) throw new Error('lightning safety: ' + what); };
  let h = 1;
  const rand = () => (h = h * 16807 % 2147483647) / 2147483647;
  for (const soft of [false, true]) for (const fps of [20, 60, 120]) for (const spam of [false, true]) {
    const clock = strikeClock(rand);
    let start = -1, prev = 0, lit = -1, dark = -Infinity, flashes = 0, strikes = 0, falling = false, up = 0;
    for (let i = 1, t; (t = i / fps) < 900; i++) {
      const storm = !spam || rand() > 0.02; // weather flicked on and off
      if (spam) { if (storm) clock.ask(); if (rand() < 0.02) { clock.reset(); start = -1; } }
      if (clock.step(t, storm)) { start = t; strikes++; }
      if (!storm) start = -1;
      const f = start < 0 ? 0 : flashAt(t - start, soft);
      must(f >= 0 && f <= PEAK, 'peak');
      if (f > 0 && !prev) { must(t - dark >= 4 - 1.5 / fps, `only ${t - dark} s dark`); lit = t; falling = false; flashes++; }
      if (f > prev) { must(!falling, 'flicker: brightens twice in one strike'); up = t; }
      if (f < prev) { if (!falling && f) must(up - lit >= 0.08 - 1 / fps, 'rises too fast'); falling = true; }
      if (prev && !f) dark = t;
      prev = f;
    }
    must(strikes > 30, 'strikes happen');
    must(soft ? flashes === 0 : flashes > 30, 'flash count');
  }
  must(RISE >= 0.08 && DECAY >= 0.5, 'curve');
  console.log('lightning timing ok');
}
if (globalThis.process?.argv?.[1]?.endsWith('lightning.js')) check();
