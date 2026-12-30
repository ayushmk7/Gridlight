// Owns the composer: HDR scene (order 0) -> ctx.postPasses by order -> glow (50), laid over the picture in the last pass -> ACES + sRGB + dither (100).
// ctx.sceneTarget holds the scene's HDR .texture and .depthTexture for the passes in between.
// Quality 0 with no post passes draws straight to the canvas; the renderer's own ACES and MSAA then apply.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
// Bit test, because Metal's fast maths may drop isnan(). Bright pixels are scaled down whole, so they keep their hue.
const CLEAN = `
  uniform sampler2D tDiffuse; varying vec2 vUv;
  bool bad(vec3 c) { return any(equal(floatBitsToUint(c) & 0x7f800000u, uvec3(0x7f800000u))); }
  vec3 tame(vec3 c) { c = max(c, 0.0); return c * min(1.0, 24.0 / max(max(c.r, c.g), max(c.b, 1e-4))); }
  vec3 clean(vec2 uv) { vec3 c = texture2D(tDiffuse, uv).rgb; return bad(c) ? vec3(0.0) : tame(c); }`;
// Which part of a colour glows: nothing below the threshold, all of the excess above it, and a soft bend between, so no light pops. uGlow: threshold, half width of the bend, exposure, share moved
const OVER = `
  uniform vec4 uGlow;
  vec3 over(vec3 c) { float l = max(c.r, max(c.g, c.b)) * uGlow.z, s = clamp(l - uGlow.x + uGlow.y, 0.0, 2.0 * uGlow.y); return c * max(s * s / (4.0 * uGlow.y), l - uGlow.x) / max(l, 1e-4); }`;
const quad = (fragmentShader, uniforms = {}, extra) => new FullScreenQuad(new THREE.ShaderMaterial({
  uniforms: { tDiffuse: { value: null }, ...uniforms }, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, ...extra }));

class ScenePass extends Pass { // draws into the multisampled target, then copies clean colour into the chain
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.needsSwap = false;
    this.quad = quad(`${CLEAN}
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        if (bad(c.rgb)) { // patch a broken pixel from its neighbours
          vec2 p = 1.0 / vec2(textureSize(tDiffuse, 0));
          c.rgb = 0.25 * (clean(vUv + vec2(p.x, 0.0)) + clean(vUv - vec2(p.x, 0.0)) + clean(vUv + vec2(0.0, p.y)) + clean(vUv - vec2(0.0, p.y)));
        }
        gl_FragColor = vec4(tame(c.rgb), 1.0);
      }`);
  }
  setSize(w, h) { this.ctx.sceneTarget.setSize(w, h); }
  render(renderer, write, read) {
    const { sceneTarget, scene, camera, taa } = this.ctx, e = camera.projectionMatrix.elements, x = e[8], y = e[9];
    renderer.setRenderTarget(sceneTarget);
    if (taa?.on) { const j = taa.step(); e[8] += 2 * j.x / sceneTarget.width; e[9] += 2 * j.y / sceneTarget.height; } // a sub-pixel shake for the main picture only
    try { renderer.render(scene, camera); } finally { e[8] = x; e[9] = y; }
    this.quad.material.uniforms.tDiffuse.value = sceneTarget.texture;
    renderer.setRenderTarget(read);
    this.quad.render(renderer);
  }
}

// Tone mapping (three adds ACES, exposure and sRGB here only because the target is the canvas) and the look on top of it.
// ctx.grade: every part has a switch. adapt: the eye settles over seconds, between x0.85 and x1.8 by day, x1.4 at night. blur: camera motion blur, off by default.
class FinalPass extends Pass {
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.needsSwap = false;
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.look = ctx.grade = { adapt: true, grade: true, grain: true, vignette: true, blur: new URLSearchParams(location.search).get('blur') === 'on', calm };
    const one = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.eye = [one(), one()]; this.fresh = true;
    // Average brightness as the eye sees it: logarithmic, from 16 x 9 points that weigh the middle more, and eased over time.
    this.meter = quad(`${CLEAN} uniform sampler2D uLast; uniform float uExposure, uEase;
      void main() {
        float sum = 0.0, n = 0.0;
        for (int y = 0; y < 9; y++) for (int x = 0; x < 16; x++) {
          vec2 p = (vec2(x, y) + 0.5) / vec2(16.0, 9.0), q = p - 0.5; float w = exp(-3.0 * dot(q, q));
          sum += w * log2(dot(clean(p), vec3(0.25, 0.6, 0.15)) * uExposure + 0.004); n += w;
        }
        gl_FragColor = vec4(mix(texture2D(uLast, vec2(0.5)).r, sum / n, uEase), 0.0, 0.0, 1.0);
      }`, { uLast: { value: null }, uExposure: { value: 1 }, uEase: { value: 1 } });
    this.quad = quad(`#include <common>
      #include <dithering_pars_fragment>
      ${CLEAN}${OVER}
      uniform sampler2D uEye, tDepth, tGlow; uniform vec4 uOn; uniform float uKey, uMost, uSeed, uDark; uniform mat4 uBack; uniform vec2 uNearFar; // on: adapt, grade, grain, vignette
      float grainAt(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031 + uSeed); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z) - 0.5; }
      void main() {
        vec3 c = clean(vUv);
        #ifdef BLUR
          float d = texture2D(tDepth, vUv).r; vec4 w = uBack * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
          float away = uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x));
          vec2 v = (vUv - (w.xy / w.w * 0.5 + 0.5)) * 0.4 * smoothstep(7.0, 16.0, away); v *= min(1.0, 0.03 / max(length(v), 1e-5)); // the hero stays sharp
          if (dot(v, v) > 1e-6) { for (int i = 1; i < 8; i++) c += clean(vUv - v * (float(i) + grainAt(gl_FragCoord.xy)) / 8.0); c /= 8.0; }
        #endif
        if (uGlow.w > 0.0) { vec3 g = texture2D(tGlow, vUv).rgb; float l = max(g.r, max(g.g, g.b)) * uGlow.z; c += uGlow.w * (g * inversesqrt(1.0 + l * l) - over(c)); } /* one lamp keeps its halo, but the halos of a queue level off under white, and its lamps stay single */ // the meter below has not seen it, so the eye does not dim the lights for glowing
        if (uOn.x > 0.5) c *= clamp(exp2((uKey - texture2D(uEye, vec2(0.5)).r) * 0.6), 0.85, uMost);
        vec2 q = vUv - 0.5;
        c *= 1.0 - uOn.w * 0.30 * smoothstep(0.12, 0.62, dot(q, q));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        if (uOn.y > 0.5) { // cool shade, warm light, a little more body in the middle
          vec3 g = gl_FragColor.rgb; float l = dot(g, vec3(0.2126, 0.7152, 0.0722)), k = smoothstep(0.0, 0.55, l);
          g *= mix(vec3(0.985, 1.0, 1.025), vec3(1.022, 1.0, 0.965), k);
          g = mix(vec3(l), g, 1.05);
          gl_FragColor.rgb = max(g + (g - 0.18) * 0.05 * smoothstep(0.0, 0.18, l), 0.0);
          gl_FragColor.rgb = (gl_FragColor.rgb * (1.0 + 0.6 * uDark * exp(-60.0 * l)) + vec3(0.0010, 0.0011, 0.0016) * uDark * exp(-60.0 * l)); // a city night is never black
        }
        #include <colorspace_fragment>
        if (uOn.z > 0.5) { float l = dot(gl_FragColor.rgb, vec3(0.3, 0.6, 0.1)); gl_FragColor.rgb += (grainAt(gl_FragCoord.xy) + grainAt(gl_FragCoord.xy + 61.7)) * 0.022 * (1.0 - 0.6 * l) * smoothstep(0.0, 0.12, l); }
        #include <dithering_fragment>
      }`, { uEye: { value: null }, tGlow: { value: null }, uGlow: { value: new THREE.Vector4(1, 0.5, 1, 0) }, tDepth: { value: null }, uOn: { value: new THREE.Vector4() }, uKey: { value: 0 }, uMost: { value: 1.8 }, uDark: { value: 0 }, uSeed: { value: 0 }, uBack: { value: new THREE.Matrix4() }, uNearFar: { value: new THREE.Vector2() } }, { dithering: true });
    this.view = new THREE.Matrix4(); this.last = new THREE.Matrix4(); this.time = 0;
  }
  render(renderer, write, read) {
    const { ctx, look, eye } = this, U = ctx.uniforms, u = this.quad.material.uniforms, m = this.meter.material.uniforms, cam = ctx.camera, t = U.uTime.value;
    const dt = ctx.still ?? (ctx.player?.paused ? 1 / 60 : Math.min(Math.abs(t - this.time), 1)); this.time = t; // still: photo.js, the eye goes on while time stands
    u.tDiffuse.value = read.texture; const g = this.bloom; if (g) { u.tGlow.value = g.levels[0].texture; u.uGlow.value.copy(g.glow); if (!g.enabled) u.uGlow.value.w = 0; }
    if (look.adapt) {
      m.tDiffuse.value = read.texture; m.uLast.value = eye[0].texture; m.uExposure.value = renderer.toneMappingExposure;
      m.uEase.value = this.fresh ? 1 : 1 - Math.exp(-dt / 1.0);
      renderer.setRenderTarget(eye[1]); this.meter.render(renderer);
      eye.reverse(); u.uEye.value = eye[0].texture;
    }
    this.fresh = !look.adapt;
    u.uOn.value.set(+look.adapt, +look.grade, +look.grain, +look.vignette);
    u.uKey.value = THREE.MathUtils.lerp(-2.2, -4.2, U.uNight.value); // what is normal for the hour, so day and night keep their own mood
    u.uDark.value = U.uNight.value;
    u.uMost.value = THREE.MathUtils.lerp(1.8, 1.4, U.uNight.value);
    u.uSeed.value = look.calm.matches ? 0 : (t * 7.13) % 1;
    const blur = look.blur && !look.calm.matches && this.moved;
    if (!!this.quad.material.defines.BLUR !== !!blur) { if (blur) this.quad.material.defines.BLUR = 1; else delete this.quad.material.defines.BLUR; this.quad.material.needsUpdate = true; }
    if (look.blur) {
      this.view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      u.uBack.value.copy(this.view).invert().premultiply(this.last); this.last.copy(this.view); this.moved = true;
      u.tDepth.value = ctx.sceneTarget.depthTexture; u.uNearFar.value.set(cam.near, cam.far);
    }
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }
}

// Glow as in Jorge Jimenez' talk on Call of Duty (SIGGRAPH 2014): six halvings with 13 taps, then back up with a tent, adding each size to the next.
// The shares add up to one and the last pass takes away what it spreads, so light is moved and not made. Except for lamps: their glass is drawn at 6 to 18, a real one is hundreds of times
// brighter than a lit room, so what they spread is raised with their own brightness (uBoost). Otherwise a lamp a few pixels wide has no halo to see. The rise levels off, or headlights head on run together.
const CLEAR = [0.08, 0.13, 0.22, 0.25, 0.2, 0.12], WET = [0.04, 0.07, 0.16, 0.25, 0.27, 0.21]; // in rain and snow the light scatters wider
class BloomPass extends Pass {
  constructor(ctx) {
    super();
    this.needsSwap = false; this.glow = new THREE.Vector4(1, 0.5, 1, 0); this.boost = { value: 0 }; this.wet = 0;
    this.levels = CLEAR.map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    const down = first => quad(`${CLEAN}${first ? `${OVER} uniform float uBoost;` : ''}
      vec3 at(vec2 o) { ${first ? 'vec3 c = over(clean(vUv + o)); float l = max(c.r, max(c.g, c.b)) * uGlow.z; return c * (1.0 + uBoost * (2.5 + l / (1.0 + 0.1 * l)));' : 'return texture2D(tDiffuse, vUv + o).rgb;'} }
      // The first step weighs each block of four by its brightness (Karis), so one bright pixel cannot make the glow jump. Gently (0.04): taa.js has calmed the picture already, and in full it would put out every distant lamp.
      vec4 part(vec3 c, float w) { ${first ? 'w /= 1.0 + 0.04 * max(c.r, max(c.g, c.b)) * uGlow.z;' : ''} return vec4(c * w, w); }
      void main() {
        vec2 p = 1.0 / vec2(textureSize(tDiffuse, 0)), q = 2.0 * p;
        vec3 m = at(vec2(0.0)), l = at(vec2(-q.x, 0.0)), r = at(vec2(q.x, 0.0)), u = at(vec2(0.0, q.y)), d = at(vec2(0.0, -q.y));
        vec4 s = part((at(-p) + at(p) + at(vec2(p.x, -p.y)) + at(vec2(-p.x, p.y))) * 0.25, 0.5)
          + part((at(vec2(-q.x, q.y)) + u + l + m) * 0.25, 0.125) + part((at(q) + u + r + m) * 0.25, 0.125)
          + part((at(-q) + d + l + m) * 0.25, 0.125) + part((at(vec2(q.x, -q.y)) + d + r + m) * 0.25, 0.125);
        gl_FragColor = vec4(s.rgb / s.a, 1.0);
      }`, first ? { uGlow: { value: this.glow }, uBoost: this.boost } : {});
    this.first = down(true); this.down = down(false);
    this.up = quad(`uniform sampler2D tDiffuse; varying vec2 vUv; uniform float uShare;
      void main() {
        vec2 p = 1.0 / vec2(textureSize(tDiffuse, 0)); vec3 s = 4.0 * texture2D(tDiffuse, vUv).rgb;
        for (int i = -1; i < 2; i += 2) s += 2.0 * (texture2D(tDiffuse, vUv + vec2(float(i) * p.x, 0.0)).rgb + texture2D(tDiffuse, vUv + vec2(0.0, float(i) * p.y)).rgb) + texture2D(tDiffuse, vUv + p * float(i)).rgb + texture2D(tDiffuse, vUv + vec2(p.x, -p.y) * float(i)).rgb;
        gl_FragColor = vec4(s * uShare / 16.0, 1.0);
      }`, { uShare: { value: 1 } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ConstantColorFactor, premultipliedAlpha: true });
  }
  setSize(w, h) { this.levels.forEach((l, i) => l.setSize(Math.max(1, w >> i + 1), Math.max(1, h >> i + 1))); }
  render(renderer, write, read) {
    const { levels: L, up } = this, share = i => CLEAR[i] + (WET[i] - CLEAR[i]) * this.wet, step = (q, from, to) => { q.material.uniforms.tDiffuse.value = from.texture; renderer.setRenderTarget(to); q.render(renderer); };
    renderer.autoClear = false; // guard() puts it back
    for (let i = 0; i < L.length; i++) step(i ? this.down : this.first, i ? L[i - 1] : read, L[i]);
    for (let i = L.length - 2; i >= 0; i--) { up.material.blendColor.setScalar(share(i)); up.material.uniforms.uShare.value = i === L.length - 2 ? share(i + 1) : 1; step(up, L[i + 1], L[i]); }
  }
}

// A pass that throws, or whose shader does not compile, is switched off with an error and the frame goes on without it.
function guard(pass, name, renderer) {
  const broken = () => renderer.info.programs.reduce((n, p) => n + (p.diagnostics?.runnable === false), 0);
  const off = e => { pass.enabled = pass.needsSwap = false; console.error(`[bloom.js] skipping ${name}:`, e); };
  const { render, setSize } = pass;
  pass.setSize = (...a) => { try { setSize.apply(pass, a); } catch (e) { off(e); } };
  pass.render = (...a) => {
    const before = broken(), auto = renderer.autoClear;
    try {
      render.apply(pass, a);
      if (broken() > before) off('its shader did not compile');
    } catch (e) { off(e); }
    renderer.autoClear = auto;
  };
  return pass;
}

export function install(ctx) {
  const { renderer, uniforms: U } = ctx;
  if (!ctx.quality && !ctx.postPasses.length) return; // main.js already draws straight to the canvas

  const type = THREE.HalfFloatType;
  // ponytail: MSAA resolves before tone mapping, so very bright edges stay a little hard. A custom resolve would fix it.
  ctx.sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type, samples: ctx.taa?.enabled ? 2 : 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false }));
  composer.setPixelRatio(1); // sizes below are whole device pixels already
  ctx.resize = (w, h, dpr) => composer.setSize(Math.max(1, Math.floor(w * dpr)), Math.max(1, Math.floor(h * dpr)));
  ctx.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 1.5));

  const bloom = ctx.quality ? new BloomPass(ctx) : null; ctx.bloom = { enabled: true, pass: bloom };
  composer.addPass(new ScenePass(ctx));
  const middle = [...ctx.postPasses];
  if (bloom) middle.push({ order: 50, name: 'bloom', make: () => bloom });
  for (const p of middle.sort((a, b) => a.order - b.order)) {
    const name = p.name ?? `post pass ${p.order}`;
    try { composer.addPass(guard(p.make(ctx, composer._width, composer._height), name, renderer)); }
    catch (e) { console.error(`[bloom.js] skipping ${name}:`, e); }
  }
  const last = new FinalPass(ctx); last.bloom = bloom; composer.addPass(last);

  ctx.renderAll = () => { // with every pass on, as in rain, for the warm-up in main.js
    const off = composer.passes.filter(p => !p.enabled), rain = U.uRain.value; for (const p of off) p.enabled = true; U.uRain.value = 1; if (ctx.rays) ctx.rays.warm = true; // the fog lights too, by day
    composer.render(0); if (ctx.rays) ctx.rays.warm = false; for (const p of off) p.enabled = false; U.uRain.value = rain;
  };
  ctx.render = () => {
    if (bloom) {
      const k = THREE.MathUtils.smoothstep(U.uNight.value, 0, 0.4); // full glow from dusk on
      // In exposed units: sunlit snow is about 1.5, a lit room 0.5 to 1, snow under a street lamp 1 to 1.5, a lamp 4 and more.
      bloom.glow.set(2.6 - 2.1 * k + 1.2 * k * U.uSnow.value + 1.5 * U.uFlash.value, 0.45, renderer.toneMappingExposure, ctx.bloom.enabled ? 0.12 + 0.7 * k : 0);
      const low = ctx.rays && !ctx.rays.enabled, F = U.uFogBody?.value; // Low has no lit air of its own (rays.js): in fog the glow stands in for it, wider and stronger
      bloom.wet = Math.min(1, U.uRain.value + U.uSnowfall.value + (low && F ? 60 * (F.x + F.w) : 0)); bloom.boost.value = (0.45 + (low ? 1.1 : 0.3) * bloom.wet) * k;
    }
    composer.render(0);
  };
}
