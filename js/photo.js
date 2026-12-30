// Photo mode (P while playing, or the pause menu): time stands still, a free camera within 30 m of the hero, a lens of 18 to 135 mm, focus, hour and weather, and a PNG. Leaving puts everything back.
// Depth of field is one gather pass that only lives here: nothing of it is compiled or drawn before the first P.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { hit } from './minimap.js';

const FAR = 30, SENSOR = 24, STOP = 2.8; // m from the hero; mm, the height of the picture on the film; f-number
const fovOf = mm => 2 * Math.atan(SENSOR / 2 / mm) * 180 / Math.PI, mmOf = fov => SENSOR / 2 / Math.tan(fov * Math.PI / 360);
const blurOf = (mm, focus) => mm * mm / (STOP * (focus * 1000 - mm)) / SENSOR / 2; // radius of the blur of what is infinitely far, in heights of the picture; at d metres it is this times (1 - focus / d)
const MOST = 0.03, { clamp } = THREE.MathUtils;

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
// 64 points of a disc, turned a little further in every picture and averaged, since nothing moves. A point counts if its own blur reaches this pixel; what lies behind may not spread over what is sharp.
const GATHER = `varying vec2 vUv; uniform sampler2D tNow, tOld; uniform highp sampler2D tDepth; uniform vec2 uNearFar; uniform float uFocus, uBlur, uMost, uAspect, uTurn, uShare, uPixel;
float away(vec2 p) { float d = texture2D(tDepth, p).r; return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }
float size(float d) { return min(uMost, abs(uBlur * (1.0 - uFocus / d))); }
void main() {
  float d0 = away(vUv), r0 = size(d0), n = 1.0, a = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uTurn); vec3 c = texture2D(tNow, vUv).rgb;
  if (uMost > uPixel) for (float i = 0.5; i < 64.0; i++) {
    float r = uMost * sqrt(i / 64.0), b = a + i * 2.39996323; vec2 p = clamp(vUv + r * vec2(cos(b) / uAspect, sin(b)), 0.001, 0.999);
    float d = away(p), s = size(d); if (d > d0) s = min(s, r0);
    c += mix(c / n, texture2D(tNow, p).rgb, smoothstep(r - uPixel, r + uPixel, s)); n++;
  }
  gl_FragColor = vec4(mix(texture2D(tOld, vUv).rgb, c / n, uShare), 1.0);
}`;
const COPY = 'varying vec2 vUv; uniform sampler2D tNow; void main() { gl_FragColor = texture2D(tNow, vUv); }';

class Blur extends Pass {
  constructor(ctx, w, h) {
    super(); this.ctx = ctx; this.w = w; this.h = h; this.live = false; this.key = ''; this.n = 0; this.mm = 50; this.focus = 5;
    Object.defineProperty(this, 'enabled', { get: () => this.live, set: v => { if (!v) this.live = false; } }); // the warm-up in bloom.js switches every pass on, but not this one
  }
  setSize(w, h) { this.w = w; this.h = h; this.n = 0; for (const t of [this.old, this.next]) t?.setSize(w, h); }
  async start() {
    const { renderer, camera } = this.ctx, target = () => new THREE.WebGLRenderTarget(this.w, this.h, { type: THREE.HalfFloatType, depthBuffer: false }); this.old = target(); this.next = target(); this.n = 0; this.wanted = true;
    if (!this.gather) {
      const quad = (fragmentShader, names) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: Object.fromEntries(names.map(n => [n, { value: null }])), depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));
      this.gather = quad(GATHER, ['tNow', 'tOld', 'tDepth', 'uNearFar', 'uFocus', 'uBlur', 'uMost', 'uAspect', 'uTurn', 'uShare', 'uPixel']); this.gather.material.uniforms.uNearFar.value = new THREE.Vector2(); this.copy = quad(COPY, ['tNow']);
      const both = new THREE.Group(), g = new THREE.PlaneGeometry(2, 2); both.add(new THREE.Mesh(g, this.gather.material), new THREE.Mesh(g, this.copy.material));
      const was = renderer.getRenderTarget(); renderer.setRenderTarget(this.next); this.made = renderer.compileAsync(both, camera); renderer.setRenderTarget(was);
    }
    await this.made; if (this.wanted) this.live = true;
  }
  stop() { this.live = this.wanted = false; for (const t of [this.old, this.next]) t?.dispose(); this.old = this.next = null; }
  render(renderer, write, read) {
    const { camera, sceneTarget, hour, weather } = this.ctx, u = this.gather.material.uniforms, key = [...camera.matrixWorld.elements, this.mm, this.focus, hour, weather].join();
    this.n = key === this.key ? Math.min(this.n + 1, 64) : 1; this.key = key;
    u.tNow.value = read.texture; u.tOld.value = this.old.texture; u.tDepth.value = sceneTarget.depthTexture; u.uNearFar.value.set(camera.near, camera.far); u.uFocus.value = this.focus; u.uAspect.value = this.w / this.h; u.uPixel.value = 1 / this.h;
    const b = u.uBlur.value = blurOf(this.mm, this.focus); u.uMost.value = Math.min(MOST, b * Math.max(1, this.focus / camera.near - 1)); u.uTurn.value = this.n * 0.618034 % 1; u.uShare.value = 1 / this.n;
    renderer.setRenderTarget(this.next); this.gather.render(renderer); this.copy.material.uniforms.tNow.value = this.next.texture; renderer.setRenderTarget(write); this.copy.render(renderer); [this.old, this.next] = [this.next, this.old];
  }
}

export function install(ctx) {
  const $ = id => document.getElementById(id), box = $('photo'); if (!box || !ctx.player) return;
  const { camera, player } = ctx, say = $('photo-say'), lens = $('photo-lens'), focus = $('photo-focus'), hour = $('photo-hour'), sky = $('photo-weather'), eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const at = new THREE.Vector3(), base = new THREE.Vector3(), chest = new THREE.Vector3(), way = new THREE.Vector3(), to = new THREE.Vector3(), held = new Set(), fingers = new Map(), masks = new Map(), push = { x: 0, y: 0 };
  let blur = null, yaw = 0, pitch = 0, mm = 35, own = false, was = null, wall = 0; // own: the focus was set by hand, else it stays on the hero
  if (ctx.quality) ctx.postPasses.push({ order: 40, name: 'depth of field', make: (c, w, h) => blur = new Blur(c, w, h) }); else focus.parentElement.hidden = true;
  sky.append(...$('pause-weather').cloneNode(true).children);

  const metres = v => 0.5 * 400 ** v, text = () => { // the slider of the focus: 0.5 to 200 m, in equal steps by ratio
    const m = Math.round(hour.value * 60) % 1440, t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, d = blur?.focus ?? 0, f = `${d < 10 ? d.toFixed(1) : Math.round(d)} m${own ? '' : ', hero'}`;
    for (const [el, s] of [[lens, `${Math.round(mm)} mm`], [focus, f], [hour, t]]) if (el.nextElementSibling.textContent !== s) { el.nextElementSibling.textContent = s; el.setAttribute('aria-valuetext', s); }
  };
  const setLens = v => { mm = clamp(v, 18, 135); lens.value = Math.log(mm / 18) / Math.log(7.5); };
  lens.oninput = () => { mm = 18 * 7.5 ** lens.value; };
  focus.oninput = () => { own = true; blur.focus = metres(focus.value); };
  $('photo-hero').onclick = () => { own = false; };
  hour.oninput = () => ctx.setHour(+hour.value, true);
  sky.onchange = () => { ctx.setWeather(sky.value); ctx.settle(); };

  // Along the walls, one axis at a time, never through one, not under the ground and not further than 30 m
  function go(dx, dy, dz) {
    const w = player.world; w.lens = true;
    for (const [x, y, z] of [[dx, 0, 0], [0, dy, 0], [0, 0, dz]]) {
      const l = Math.hypot(x, y, z); if (!l) continue; const k = 1 + 0.5 / l; to.set(at.x + x, at.y + y, at.z + z);
      if (to.distanceTo(chest) > FAR && to.distanceTo(chest) > at.distanceTo(chest) || w.ray(at.x, at.y, at.z, at.x + x * k, at.y + y * k, at.z + z * k) <= 1) continue;
      const low = Math.max(w.ground(to.x, to.z, to.y + 0.5), w.water(to.x, to.z, to.y)); if (to.y < low + 0.3) { if (y) continue; to.y = low + 0.3; }
      at.copy(to);
    }
    w.lens = false;
  }
  const code = a => player.code(a), on = (...codes) => +codes.some(c => held.has(c)); let frame = null, place = null;
  function pose() {
    const k = Math.min(wall, 0.05), v = (on('ShiftLeft', 'ShiftRight') ? 9 : 3) * k, turn = 1.2 * k * camera.fov / 55;
    yaw += turn * (on('ArrowLeft') - on('ArrowRight')); pitch = clamp(pitch + turn * (on('ArrowUp') - on('ArrowDown')), -1.5, 1.5);
    camera.quaternion.setFromEuler(eul.set(pitch, yaw, 0));
    way.set((on(code('right')) - on(code('left'))) * v + push.x, 0, (on(code('back')) - on(code('forward'))) * v).applyQuaternion(camera.quaternion); way.y += (on('KeyE', code('jump')) - on('KeyQ', code('dive'))) * v + push.y; push.x = push.y = 0;
    chest.copy(player.pos); chest.y += 1.1; go(way.x, way.y, way.z);
    camera.position.copy(at); camera.fov = fovOf(mm); camera.updateProjectionMatrix();
    if (blur) { blur.mm = mm; if (!own) { const d = to.copy(chest).sub(at).applyQuaternion(way4.copy(camera.quaternion).invert()).z; blur.focus = clamp(-d, 0.5, 200); focus.value = Math.log(blur.focus / 0.5) / Math.log(400); } } text();
  }
  const way4 = new THREE.Quaternion();

  function open() {
    if (box.open || ctx.view.mode !== 'play' || !player.overlay(true)) return;
    was = { hour: ctx.hour, weather: ctx.weather, sky: ctx.settle(true), sound: ctx.sound?.ac.state === 'running' }; if (was.sound) ctx.sound.ac.suspend();
    base.copy(camera.position); at.copy(base); eul.setFromQuaternion(camera.quaternion); yaw = eul.y; pitch = clamp(eul.x, -1.5, 1.5); own = false; held.clear(); fingers.clear(); say.textContent = '';
    setLens(mmOf(camera.fov)); hour.value = ctx.hour; sky.value = ctx.weather;
    ({ frame } = ctx); ctx.still = 0; ctx.frame = dt => { ctx.still = wall = dt; frame.call(ctx, 1e-6); }; // not 0: speeds are ways divided by it
    place = player.frame; player.frame = dt => { camera.position.copy(base); place(dt); base.copy(camera.position); pose(); }; // the camera of play has its own place back while it works
    for (const n of ['landing', 'waypoint', 'wind']) { const o = ctx.scene.getObjectByName(n); if (o) { masks.set(o, o.layers.mask); o.layers.mask = 0; } }
    document.body.classList.add('photo'); box.showModal(); box.focus(); blur?.start().catch(e => console.error('photo:', e));
  }
  box.addEventListener('close', () => {
    if (!was) return; ctx.frame = frame; player.frame = place; ctx.still = undefined; camera.position.copy(base); blur?.stop();
    ctx.setHour(was.hour, true); if (ctx.weather !== was.weather) ctx.setWeather(was.weather); ctx.settle(was.sky); for (const [o, m] of masks) o.layers.mask = m; masks.clear();
    if (was.sound) ctx.sound.ac.resume(); was = null; document.body.classList.remove('photo'); player.overlay(false);
  });
  $('photo-close').onclick = () => box.close();
  $('pause-photo').onclick = () => { $('pause-go').click(); open(); };
  $('photo-save').onclick = () => {
    ctx.frame(0); const d = new Date(), two = n => String(n).padStart(2, '0'), name = `gridlight-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.png`; // drawn just now: the canvas is only sure to hold a picture until the browser shows it
    ctx.renderer.domElement.toBlob(b => {
      if (!b) { say.textContent = 'The picture could not be saved.'; return; }
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); say.textContent = `Saved as ${name}`;
    }, 'image/png');
  };

  addEventListener('keydown', e => { // early (true), as in bigmap.js
    const other = document.querySelector('dialog[open]:not(#photo)'); if (other || !hit(ctx, e, 'photo', 'p')) return;
    if (box.open) { e.preventDefault(); box.close(); } else if (ctx.view.mode === 'play') { e.preventDefault(); open(); }
  }, true);
  box.addEventListener('keydown', e => {
    e.stopPropagation(); if (e.ctrlKey || e.metaKey || e.altKey || e.target === sky) return;
    if (e.target !== box && !/^(Key|Shift)/.test(e.code)) return; // sliders and buttons keep arrows, Space and Enter
    if (/^(Key|Arrow|Shift|Space)/.test(e.code)) { held.add(e.code); if (e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') e.preventDefault(); }
  });
  addEventListener('keyup', e => { if (/^Meta/.test(e.code)) held.clear(); held.delete(e.code); }); addEventListener('blur', () => { held.clear(); fingers.clear(); });
  box.addEventListener('pointerdown', e => { if (e.target !== box) return; box.focus(); fingers.set(e.pointerId, [e.clientX, e.clientY]); try { box.setPointerCapture(e.pointerId); } catch {} });
  box.addEventListener('pointermove', e => {
    const p = fingers.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1], k = camera.fov * Math.PI / 180 / innerHeight; p[0] = e.clientX; p[1] = e.clientY;
    if (fingers.size > 1) { push.x -= dx * 0.006; push.y += dy * 0.006; } else { yaw += dx * k; pitch = clamp(pitch + dy * k, -1.5, 1.5); } // the city follows the finger
  });
  for (const n of ['pointerup', 'pointercancel']) box.addEventListener(n, e => fingers.delete(e.pointerId));
  box.addEventListener('wheel', e => { if (e.target === box) setLens(mm * Math.exp(-clamp(e.deltaY * (e.deltaMode ? 30 : 1), -120, 120) * 0.0015)); }, { passive: true });
  ctx.photo = { open, close: () => box.close(), get isOpen() { return box.open; }, get blur() { return blur; }, at };
}
