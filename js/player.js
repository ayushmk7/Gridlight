// Play mode: input, the hero's body language, the cable you see, small effects and the quiet HUD. The physics is in physics.js.
import * as THREE from 'three';
import { TUNE as T, makeHero, preset, PRESETS, makeWorld } from './physics.js';
import { makeFollowCam, spring } from './followcam.js';

const COUNT = 0.0011; // rad the view turns for one count of the mouse, at view speed 1
const CAPTURE = 'Click to capture the mouse, or drag to look';
const STORE = 'gridlight.play2', { clamp, smoothstep } = THREE.MathUtils, ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const ACTIONS = { // action: [label, default key]
  forward: ['Forward', 'KeyW'], back: ['Back', 'KeyS'], left: ['Left', 'KeyA'], right: ['Right', 'KeyD'],
  jump: ['Jump, twice for height', 'Space'], sprint: ['Sprint, climb faster', 'ShiftLeft'], walk: ['Precise steps', 'KeyZ'], grip: ['Grip: climb walls', 'KeyF'],
  cable: ['Swing mode on, off', 'KeyE'], line: ['Line, as left mouse button', 'KeyR'], reelIn: ['Reel in', 'KeyQ'], reelOut: ['Reel out', 'KeyC'], dive: ['Dive, let go, tuck', 'KeyX'], recentre: ['Centre view', 'KeyV'], map: ['Map', 'KeyM'], corner: ['Corner map on, off', 'KeyN'], photo: ['Photo mode', 'KeyP'],
};
const OTHERS = ['map', 'corner', 'photo', 'hail', 'stop']; // keys that other modules listen for
const BARRED = /^(Meta|OS|Tab$|Enter$|NumpadEnter$|Escape$)/, MODS = [['ctrlKey', 'Control'], ['altKey', 'Alt'], ['metaKey', 'Meta']];
const ROOF = { x: 15, z: -98.5, w: 12, d: 12, y0: 0, y1: 71.9, dx: 0.13, dz: 0.9915, pitch: 0.04, top: true, building: {} }; // The game starts here, 57 m over 7th Avenue at 46th Street: Times Square lies in front, nothing else within 30 m. dx, dz, pitch: the way to look, with a wall for the first line under the crosshair
const PAD = { jump: 0, dive: 1, use: 2, skip: 3, sprint: 10, recentre: 11, reelIn: 4, cable: 5, grip: 6, line: 7, pause: 9, reelOut: 13 }; // standard mapping
const roofOf = c => (c.y ?? 0) + (c.roof ?? 1.5); // highest point of a car's roof, see cars.js
const keyName = c => c.replace(/^(Key|Digit)/, '').replace(/^Arrow/, 'Arrow ').replace(/(Left|Right)$/, m => c.startsWith('Arrow') ? m : '').replace('Control', 'Ctrl');

// Mouse travel between two frames. Browsers sometimes report one wild jump, most often right after the capture. A hand does not:
// up to 400 counts an event always pass, more only if the movement before was on its way there, or if the next event says the same: at 20 frames a second a flick is two or three events. For 0.2 s after the capture the bar is lower.
export function makeMouse(now = () => performance.now()) {
  let x = 0, y = 0, last = 0, first = true, since = 0;
  return {
    reset() { x = y = last = 0; first = true; since = now(); },
    add(dx, dy) {
      if (first) { first = false; since = now(); return; }
      const m = Math.hypot(dx, dy), fresh = now() - since < 200;
      if (m > (fresh ? 120 : 400) && m > (fresh ? 6 : 12) * (last + 20)) { if (!fresh) last = m; return; }
      x += dx; y += dy; last = m;
    },
    take(out) { out.x = x; out.y = y; if (!x && !y) last *= 0.5; x = y = 0; return out; },
  };
}

export function install(ctx) {
  const $ = id => document.getElementById(id), hud = $('play'), menu = $('pause'), reticle = $('reticle'), note = $('play-note'), tips = $('play-hint'), go = $('play-go'), canvas = ctx.renderer.domElement;
  if (!hud || !menu) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)'), coarse = matchMedia('(pointer: coarse)');
  ctx.tiers = [ROOF]; ctx.world.want(ROOF.x, ROOF.z, 1e9); // avatar.js puts the hero on the only roof there is, and lights them by the houses round them, see below
  const stored = () => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } }, saved = stored();
  Object.assign(ACTIONS, { use: ['Use: doors, seats, trains', 'KeyE'], skip: ['Skip the ride, held', 'KeyT'], hail: ['Hail a cab, send it away', 'KeyG'], stop: ['Request a stop', 'KeyB'] }); Object.assign(PAD, { use: 2, skip: 3 }); // ride.js; use and swing mode may share a key: it is `use` while a prompt shows
  const keys = {}; for (const [k, [, d]] of Object.entries(ACTIONS)) keys[k] = typeof saved.keys?.[k] === 'string' && !BARRED.test(saved.keys[k]) ? saved.keys[k] : d;
  const latch = { grip: false, sprint: false, walk: false }, toggles = { grip: saved.toggles?.grip === true, sprint: saved.toggles?.sprint === true, walk: saved.toggles?.walk !== false }; // press once instead of holding
  const old = +saved.sense && +saved.sense !== 1 ? saved.sense * 0.0023 / COUNT : 1; // `sense` was saved when a count was worth 0.0023: the same speed as before
  let auto = saved.auto === true, aiming = false, hints = saved.hints !== false, taught = saved.taught && typeof saved.taught === 'object' ? saved.taught : {}, // taught: how often each hint was shown; auto: lines find their own ledges while the key is held, as before there was a crosshair
    invert = saved.invert === true;
  let level = PRESETS[saved.preset] ? saved.preset : 'calm', cap = +saved.cap || 0, asked = !!PRESETS[saved.preset]; // asked: the player has seen the choice; whoever has not plays calm
  let sense = clamp(+saved.look || (old !== 1 ? old : PRESETS[level].sense), 0.2, 4);
  const assist = { edge: saved.edge, marker: saved.marker }, helps = k => assist[k] ?? level === 'calm', setBody = () => { if (body) body.edgeHelp = helps('edge'); if (cam) cam.steady = level === 'calm' && !auto; };
  preset(level, cap);
  const save = part => { try { localStorage.setItem(STORE, JSON.stringify({ ...stored(), ...part })); } catch {} }; // only what changed, over what another tab may have saved since

  let world, body, cam, fx, rig, active = false, paused = false, over = false, alpha = 1; // over: something else, such as the map, has the keys and the pointer; the world goes on
  const pos = new THREE.Vector3(), shown = new THREE.Vector3(), input = { x: 0, z: 0, f: 0, r: 0, ax: 0, ay: 0, az: 1, jump: false, cable: false, dive: false, grip: false, sprint: false, precise: false, analog: false, reel: 0, wet: 0, aimed: !auto, line: false, keep: false, shots: 0, at: null };

  // ---- Input
  const down = new Set(), pressed = new Set(), stick = { x: 0, y: 0 }; // `pressed`: tapped since the last frame, so quick taps are never lost
  const is = a => down.has(a) || pressed.has(a);
  const held = a => toggles[a] ? latch[a] : is(a) || latch[a];
  const as = a => a === 'line' && auto ? 'cable' : a, swingMode = on => { aiming = on; input.at = null; };
  const press = a => { a = as(a); if (live() && ctx.prompt?.take(a)) return; if (!down.has(a)) { pressed.add(a); if (!auto && live()) { if (a === 'cable') swingMode(!aiming); else if (a === 'line') { if (aiming) input.shots++; else { note.textContent = `${coarse.matches ? 'Swing' : keyName(keys.cable)}: swing mode, then aim`; noteTime = 1.6; } } } if (toggles[a]) latch[a] = !latch[a]; if (a === 'walk' && toggles.walk && live()) { note.textContent = `Precise steps ${latch.walk ? 'on' : 'off'}`; noteTime = 1.2; } } down.add(a); if (a === 'recentre') cam?.recentre(); };
  const release = a => { a = as(a); ctx.prompt?.free(a); return down.delete(a); };
  let wheel = 0, locked = false, asking = false, refused = false, begged = 0, looked = 9, drag = null, padPause = false, rebinding = null;
  const mouse = makeMouse(), turnBy = { x: 0, y: 0 };
  const see = (x, y) => { if (x || y) { looked = 0; cam.look(x * sense, y * sense * (invert ? -1 : 1)); } }, slower = () => aiming ? 0.7 : 1; // aiming is finer; the same everywhere, or the hand cannot learn it
  const free = () => { down.clear(); pressed.clear(); latch.grip = latch.sprint = false; stick.x = stick.y = 0; drag = null; };
  const live = () => active && !paused && !over;
  addEventListener('keydown', e => {
    if (rebinding) { // next key goes to the chosen action; a key already in use swaps over
      e.preventDefault(); e.stopImmediatePropagation();
      const done = rebinding; let text = '';
      if (e.code !== 'Escape' && BARRED.test(e.code)) text = /^(Meta|OS)/.test(e.code) ? 'The Cmd or Windows key belongs to the system. Press another one.' : `${e.code} is needed for the menus. Press another one.`;
      else if (e.code && e.code !== 'Escape') { const other = Object.keys(keys).find(k => keys[k] === e.code && k !== { use: 'cable', cable: 'use' }[done]); if (other) keys[other] = keys[done]; keys[done] = e.code; save({ keys }); if (/^Control/.test(e.code) && !/Mac/.test(navigator.platform)) text = 'Ctrl works, but Ctrl + W closes the tab in most browsers.'; }
      $('pause-say').textContent = text; if (text && keys[done] !== e.code) return; // refused: still waiting for a key
      rebinding = null; drawKeys(); menu.querySelector(`[data-bind=${done}]`)?.focus(); return;
    }
    if (!live()) return;
    if (lesson?.[0] === 'pace' && !tips.hidden && /^Digit[123]$/.test(e.code) && !Object.values(keys).includes(e.code)) { setLevel(Object.keys(PRESETS)[e.code.at(-1) - 1]); return; }
    if (e.code === 'Escape' || e.code === 'Tab') { e.preventDefault(); return pause(true); } // Tab goes to the menu, where there is something to tab through
    if (OTHERS.some(k => keys[k] === e.code) && !Object.keys(keys).some(k => keys[k] === e.code && !OTHERS.includes(k))) return; // the maps, photo.js, cab.js and bus.js listen for themselves, see code()
    if (e.code.startsWith('Arrow') || Object.values(keys).includes(e.code)) {
      if (e.target.closest?.('button, input, select, summary') && !e.code.startsWith('Key')) return;
      if (!MODS.some(([on, name]) => e[on] && !Object.values(keys).some(k => k.startsWith(name)))) e.preventDefault(); // with a modifier that is not ours it may be the browser's shortcut as well
      const a = Object.keys(keys).find(k => keys[k] === e.code); if (e.repeat && down.has(a ?? e.code)) return;
      if (a) press(a); else down.add(e.code);
    }
  }, true);
  addEventListener('keyup', e => {
    if (/^(Meta|OS)/.test(e.code)) { down.clear(); return; } // macOS does not report keys let go while Cmd is down; one still held repeats and comes back
    const a = Object.keys(keys).find(k => keys[k] === e.code); if (a) { release(a); if (live() && /^Alt/.test(e.code)) e.preventDefault(); } down.delete(e.code);
  });
  addEventListener('blur', () => { free(); if (live()) pause(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && live()) pause(true); });
  document.addEventListener('pointerlockchange', () => {
    const was = locked; locked = document.pointerLockElement === canvas; asking = false;
    if (locked) { refused = false; begged = 0; mouse.reset(); drag = null; if (!live()) document.exitPointerLock(); }
    else if (was && live()) pause(true); // Escape under pointer lock only reaches us this way
  });
  // Raw movement if the system has it, else the ordinary kind. Browsers refuse without a fresh click, and for about a second after Escape:
  // then a note asks for a click, and dragging looks around meanwhile.
  const lock = () => {
    if (locked || asking || coarse.matches || !canvas.requestPointerLock) return;
    const no = () => { asking = false; refused = !locked; }, ask = (how, or) => { try { const q = canvas.requestPointerLock(how); q?.then ? q.then(() => { asking = false; }, or) : asking = false; } catch { or(); } };
    asking = true; ask({ unadjustedMovement: true }, () => ask(undefined, no));
  };
  document.addEventListener('pointerlockerror', () => { if (!asking) refused = !locked; }); // browsers whose request returns no promise
  canvas.addEventListener('pointerdown', e => {
    if (!live()) return;
    if (locked) { if (e.button === 0) press('line'); if (e.button === 2) press('grip'); return; }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('click', e => { if (live() && e.pointerType !== 'touch') lock(); });
  canvas.addEventListener('contextmenu', e => { if (active) e.preventDefault(); });
  addEventListener('pointerup', e => { if (e.button === 0) release('line'); if (e.button === 2 && locked) release('grip'); if (drag?.id === e.pointerId) drag = null; });
  addEventListener('pointercancel', () => { drag = null; });
  addEventListener('pointermove', e => {
    if (!live()) return;
    if (locked) mouse.add(e.movementX, e.movementY);
    else if (drag?.id === e.pointerId) { see((e.clientX - drag.x) * 0.0055, (e.clientY - drag.y) * 0.0055); drag.x = e.clientX; drag.y = e.clientY; }
  });
  canvas.addEventListener('wheel', e => { if (live()) { e.preventDefault(); wheel = clamp(wheel - e.deltaY * 0.0025, -0.35, 0.35); } }, { passive: false }); // seconds of reeling still owed

  // On-screen stick and buttons
  const pad = $('stick'), knob = pad.firstElementChild; let finger = null;
  const slide = e => { const r = pad.getBoundingClientRect(), x = (e.clientX - r.x) / r.width * 2 - 1, y = (e.clientY - r.y) / r.height * 2 - 1, l = Math.max(1, Math.hypot(x, y)); stick.x = x / l; stick.y = y / l; knob.style.transform = `translate(${stick.x * 34}px, ${stick.y * 34}px)`; };
  const lift = () => { finger = null; stick.x = stick.y = 0; knob.style.transform = ''; };
  pad.addEventListener('pointerdown', e => { finger = e.pointerId; try { pad.setPointerCapture(finger); } catch {} slide(e); });
  pad.addEventListener('pointermove', e => { if (finger === e.pointerId) slide(e); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(n, lift);
  for (const b of hud.querySelectorAll('[data-do]')) {
    b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch {} if (b.dataset.do !== 'pause') press(b.dataset.do); });
    if (b.dataset.do === 'pause') b.addEventListener('click', () => pause(true)); // on the click: else the same tap goes on to press a button of the menu
    if (b.dataset.do === 'line') b.addEventListener('pointermove', e => { if (live() && b.hasPointerCapture?.(e.pointerId)) see(e.movementX * 0.0055, e.movementY * 0.0055); }); // the thumb on it aims, too
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => release(b.dataset.do));
  }

  const padWas = []; let anyPad = false;
  addEventListener('gamepadconnected', () => { anyPad = true; });
  function readPad(dt, move) {
    if (!anyPad) return;
    const g = [...navigator.getGamepads()].find(p => p?.connected && p.mapping === 'standard');
    if (!g) return;
    const dead = v => Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84, [x, y, rx, ry] = g.axes.map(dead);
    move.x += x; move.y += y;
    see(rx * Math.abs(rx) * 3.4 * dt, ry * Math.abs(ry) * 2.4 * dt);
    for (const [a, i] of Object.entries(PAD)) {
      const on = !!g.buttons[i]?.pressed;
      if (on !== !!padWas[i]) { padWas[i] = on; if (a === 'pause') { if (on) padPause = true; } else if (on) { press(a); if (a === 'sprint' && !toggles.sprint) latch.sprint = true; } else release(a); }
    }
  }
  const move = { x: 0, y: 0 };
  function readInput(dt) {
    input.keep &&= body.state === 'swing' && (over || !is('line') && !is('cable')); // the line that was held when the map opened stays until the next press
    if (over) { mouse.take(turnBy); wheel = 0; Object.assign(input, { x: 0, z: 0, f: 0, r: 0, jump: false, cable: false, line: input.keep, dive: false, grip: body.state === 'grip', sprint: false, reel: 0, look: false, aimed: !auto }); return; } // hands stay on a line and on a wall
    looked += dt; mouse.take(turnBy); see(turnBy.x * COUNT * slower(), turnBy.y * COUNT * slower()); cam.mouse = locked; // all travel since the last frame, at once and unsmoothed
    move.x = stick.x + is('right') - is('left'); move.y = stick.y + is('back') - is('forward');
    readPad(dt, move);
    const turn = down.has('ArrowRight') - down.has('ArrowLeft'), tilt = down.has('ArrowDown') - down.has('ArrowUp');
    if (turn || tilt) { looked = 0; cam.look(turn * 2.2 * dt, tilt * 1.5 * dt); }
    const l = Math.max(1, Math.hypot(move.x, move.y)), s = Math.sin(cam.yaw), c = Math.cos(cam.yaw), mx = move.x / l, my = move.y / l, slow = held('walk') && body.state !== 'air' ? 0.5 : 1; input.precise = slow < 1; input.analog = !(is('left') || is('right') || is('forward') || is('back'));
    input.x = (mx * c + my * s) * slow; input.z = (-mx * s + my * c) * slow; input.f = -my * slow; input.r = mx * slow;
    if (Math.hypot(mx, my) < 0.3) latch.sprint = false; // a sprint switched on lasts until you stop
    input.sprint = slow === 1 && (held('sprint') || (finger !== null && Math.hypot(stick.x, stick.y) > 0.97 && stick.y < -0.6)); input.grip = held('grip');
    const U = ctx.uniforms; input.wet = clamp(Math.max(U.uWet?.value ?? 0, U.uSnow?.value ?? 0), 0, 1);
    const F = cam.direct(); input.ax = F.x; input.ay = F.y; input.az = F.z;
    input.look = looked < 0.3; input.jump = is('jump'); input.cable = is('cable'); input.line = is('line') || input.keep; input.aimed = !auto; input.dive = is('dive');
    input.reel = is('reelIn') - is('reelOut');
    if (!input.reel && Math.abs(wheel) > 0.01) { input.reel = Math.sign(wheel); wheel -= Math.sign(wheel) * Math.min(dt, Math.abs(wheel)); }
  }

  // ---- Start, stop, pause
  function begin() {
    const A = ctx.avatar;
    body ??= makeHero(world, event);
    cam ??= makeFollowCam(ctx, world, still);
    rig = makeRig(A, body, world, stepped);
    const p = A.object3D.position, e = A.object3D.rotation;
    if (left) { body.place(left.x, left.y, left.z); Object.assign(body.v, left.v); rig.yaw = left.turn; cam.begin(left.yaw); cam.pitch = left.pitch; } // another hero, the same flight
    else { body.place(p.x, p.y, p.z); rig.yaw = e.y; cam.begin(e.y + Math.PI); cam.pitch = ROOF.pitch; home = { ...body.p }; }
    left = null; shown.copy(body.p); setBody();
    active = true; paused = false; free(); hud.hidden = false; go.hidden = true; document.body.classList.add('playing');
    if ($('ui')) $('ui').open = false;
    document.activeElement?.blur?.();
    drawHint();
    lock(); // the click that chose the hero, a frame ago, still counts
  }
  let left = null; // where a change of hero interrupted the play
  function end(change = $('hero')?.open) {
    left = change ? { ...body.p, v: { ...body.v }, turn: rig.yaw, yaw: cam.yaw, pitch: cam.pitch } : null;
    active = over = false; free(); fx.hide(); rig.stop(); rig = null; cam.end();
    if (menu.open) menu.close();
    swingMode(false); refused = false; if (locked) document.exitPointerLock?.();
    hud.hidden = true; document.body.classList.remove('playing');
  }
  function pause(on) {
    if (paused === on || !active) return;
    paused = on; free(); if (on && lesson?.[0] === 'menu') learnt('menu'); drawHint();
    if (on) { if (locked) document.exitPointerLock?.(); drawKeys(); menu.showModal(); }
    else { if (menu.open) menu.close(); lock(); }
  }
  function overlay(on) { // false: nobody plays, or the pause menu is open. Close it on a key or a click, so that the browser gives the pointer back
    if (on && !live()) return false;
    if (over === !!on) return true;
    over = !!on; free(); if (on && lesson?.[0] === 'map') learnt('map'); drawHint();
    if (on) { input.keep = body.state === 'swing'; if (locked) document.exitPointerLock?.(); } else if (live()) lock();
    return true;
  }
  menu.addEventListener('close', () => { rebinding = null; pause(false); });
  menu.addEventListener('cancel', e => { if (rebinding) e.preventDefault(); });
  menu.addEventListener('keydown', e => e.stopPropagation());
  $('pause-go').onclick = () => pause(false);
  $('pause-roof').onclick = () => { reset(); pause(false); };
  $('pause-fresh').onclick = () => { ctx.ride?.cancel(); if (ctx.bigmap) ctx.bigmap.waypoint = null; reset(); ctx.setHour(18.3, true); ctx.setSeason('summer'); ctx.setWeather('clear'); pause(false); };
  $('pause-hero').onclick = () => { end(true); $('hero-open').click(); };
  $('pause-leave').onclick = () => { menu.close(); ctx.view.setMode(still.matches ? 'fly' : 'tour'); };
  $('pause-keys').onclick = () => { for (const [k, [, d]] of Object.entries(ACTIONS)) keys[k] = d; save({ keys }); drawKeys(); };
  for (const k in toggles) $(`pause-${k}`).onchange = e => { toggles[k] = e.target.checked; latch[k] = false; save({ toggles }); };
  $('pause-hint').onchange = e => { hints = e.target.checked; save({ hints }); drawHint(); };
  $('pause-lessons').onclick = () => { hints = true; lesson = null; taught = {}; for (const k in again) delete again[k]; save({ hints, taught }); drawKeys(); pause(false); };
  const drawSense = () => { const n = $('pause-sense'); n.value = Math.log2(sense); $('pause-sense-n').textContent = sense.toFixed(2); n.setAttribute('aria-valuetext', sense.toFixed(2)); }; // twice as fast is the same way on the slider everywhere
  $('pause-sense').oninput = e => { sense = clamp(2 ** +e.target.value, 0.2, 4); save({ look: sense }); drawSense(); };
  $('pause-level').onchange = e => { setLevel(e.target.value); drawKeys(); };
  const drawCap = () => { $('pause-cap').value = T.topSpeed; $('pause-cap-n').textContent = `${Math.round(T.topSpeed * 3.6)} km/h`; };
  $('pause-cap').oninput = e => { cap = +e.target.value; preset(level, cap); save({ cap }); drawCap(); };
  for (const k in assist) $(`pause-${k}`).onchange = e => { assist[k] = e.target.checked; setBody(); save({ [k]: assist[k] }); };
  $('pause-auto').onchange = e => { auto = e.target.checked; setBody(); swingMode(false); latch.grip = false; lesson = null; for (const k of ['mode', 'aim', 'next']) delete taught[k]; save({ auto, taught }); drawKeys(); };
  for (const [id, set] of [['weather', 'setWeather'], ['season', 'setSeason']]) $(`pause-${id}`).onchange = e => ctx[set](e.target.value); // main.js keeps the panel in the corner in step
  $('pause-hour').oninput = e => { ctx.setHour(+e.target.value, true); drawHour(); };
  const drawHour = () => { const m = Math.round($('pause-hour').value * 60) % 1440, text = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; $('pause-hour-n').textContent = text; $('pause-hour').setAttribute('aria-valuetext', text); };
  $('pause-blur').onchange = e => { ctx.grade.blur = e.target.checked; save({ blur: e.target.checked }); }; // the pass is bloom.js's
  $('pause-invert').onchange = e => { invert = e.target.checked; save({ invert }); };
  go.onclick = () => ctx.view.setMode('play');
  function drawKeys() {
    $('pause-weather').value = ctx.weather; $('pause-season').value = ctx.season; $('pause-hour').value = ctx.hour; drawHour(); $('pause-auto').checked = auto; $('touch').dataset.auto = auto;
    $('pause-hint').checked = hints; for (const k in toggles) $(`pause-${k}`).checked = toggles[k]; drawSense(); $('pause-level').value = level; drawCap(); for (const k in assist) $(`pause-${k}`).checked = helps(k); $('pause-invert').checked = invert; $('pause-blur').checked = !!ctx.grade?.blur; $('pause-blur').disabled = !ctx.grade;
    $('binds').replaceChildren(...Object.entries(ACTIONS).filter(([k]) => k !== 'line' || !auto).map(([k, [text]]) => {
      if (k === 'cable' && auto) text = 'Cable: hook, swap';
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: rebinding === k ? 'Press a key…' : keyName(keys[k]), onclick: () => { rebinding = k; drawKeys(); } });
      b.dataset.bind = k; b.setAttribute('aria-label', `${text}: ${keyName(keys[k])}. Change`);
      const row = document.createElement('div'); row.append(Object.assign(document.createElement('span'), { textContent: text }), b);
      return row;
    }));
    if (rebinding) menu.querySelector(`[data-bind=${rebinding}]`).focus();
    drawHint();
  }
  // One thing at a time, the first that fits the moment: [name, text, how to tell that it is done, when it fits]. What has been done is not taught; what is not done after 12 s comes back later, twice at most.
  const T0 = { cable: 'Swing', line: 'Line', jump: 'Jump', dive: 'Dive', grip: 'Grip', reelIn: 'Reel' }, key = k => coarse.matches && T0[k] ? T0[k] : keyName(keys[k]);
  const swung = () => body.state === 'swing' && body.time > 0.5, pace = () => Math.hypot(body.v.x, body.v.z), flies = () => auto || aiming, onStreet = () => body.state === 'ground' && Math.abs(body.p.y - ctx.groundY(body.p.x, body.p.z)) < 1;
  const LESSONS = [
    ['move', () => coarse.matches ? 'Push the stick to walk, drag to look' : `${['forward', 'left', 'back', 'right'].map(key).join(' ')} to walk, the mouse to look round`, () => body.state === 'ground' && pace() > 1],
    ['jump', () => `${key('jump')} to jump`, () => told === 'jump'],
    ['mode', () => auto ? coarse.matches ? 'Hold Swing to fly from line to line. Drag to look.' : `Hold ${key('cable')} to swing` : `${coarse.matches ? 'Tap Swing' : `Press ${key('cable')}`} for swing mode: a crosshair to aim with`, () => auto ? swung() : aiming],
    ['aim', () => auto ? `Let go at the top, or press ${key('jump')} to launch` : coarse.matches ? 'Aim at a wall or a roof and hold Line. Slide your thumb to aim.' : 'Aim at a wall or a roof and hold the left mouse button', () => auto ? told === 'sling' || told === 'release' : swung(), flies],
    ['next', () => auto ? 'The next line comes by itself while you hold' : `Let go on the way up, or press ${key('jump')} to launch. Then the next line`, () => told === 'sling' || told === 'release', flies],
    ['speed', () => `Push ${coarse.matches ? 'forward' : key('forward')} through the bottom of a swing: each one gets faster`, () => body.state === 'swing' && input.f > 0 && pace() > 22, flies], // m/s: two swings in three of tools/person.mjs in Calm reach it
    ['subway', () => `The white squares on the corner map are subway entrances. Go down the stairs; there ${key('use')} calls a train`, () => ctx.ride && ctx.ride.station !== null, () => onStreet() && ctx.transit?.net.entrances.some(e => e.enter && Math.hypot(e.x - body.p.x, e.z - body.p.z) < 40)],
    ['cab', () => `${key('hail')} calls a cab to the kerb`, () => ctx.cab?.now, () => !coarse.matches && onStreet()],
    ['pace', () => coarse.matches ? 'Movement is Calm. The menu has Standard and Fast' : 'Movement is Calm. Press 2 for Standard, 3 for Fast, 1 to stay; the menu has it too', () => asked],
    ['climb', () => coarse.matches ? 'At a wall, hold Grip and push up to climb' : `At a wall, hold ${key('grip')} and ${key('forward')} to climb`, () => body.state === 'grip' && body.v.y > 1],
    ['dive', () => `Hold ${key('dive')} in the air to dive`, () => body.state === 'air' && input.dive && body.v.y < -20, flies],
    ['sprint', () => coarse.matches ? 'Push the stick right out to sprint' : `Hold ${key('sprint')} to sprint`, () => body.state === 'ground' && pace() > T.sprint * 0.8],
    ['double', () => `Press ${key('jump')} again in the air to jump higher`, () => told === 'double'],
    ['reel', () => coarse.matches ? 'Hold Reel on the line to go faster and higher' : `On the line, ${key('reelIn')} winds in and ${key('reelOut')} pays out`, () => body.state === 'swing' && !!input.reel && body.time > 0.3, flies],
    ['map', () => coarse.matches ? 'Tap the corner map for the whole city' : `${key('map')}: the map of the whole city`, () => false], // done when it opens, as the menu
    ['menu', () => coarse.matches ? 'Menu: weather, settings and another hero' : 'Esc: weather, all keys, settings and another hero', () => false],
  ];
  const DONE = 9, again = {}, quiet = () => document.body.classList.contains('within') || !!ctx.ride?.frame || body.state === 'swim'; // quiet: other words are on the screen, or nothing here can be done
  let told = '', hinted = 0, played = 0, did = false, lesson = null; // told: what the physics last reported
  function setLevel(name) { level = name; asked = true; cap = 0; if (!(+stored().look || old !== 1)) sense = PRESETS[name].sense; preset(level, cap); setBody(); save({ preset: level, cap }); }
  function drawHint() { tips.hidden = !hints || paused || over || !lesson; if (!tips.hidden) tips.textContent = lesson[1](); }
  function learnt(name, n = DONE) { taught[name] = n; save({ taught }); if (lesson?.[0] === name) { lesson = null; drawHint(); } }
  function teach(dt) {
    if (hints && !over) {
      played += dt; for (const l of LESSONS) if (l !== lesson && taught[l[0]] !== DONE && l[2]()) learnt(l[0]);
      if (!lesson) { if (!quiet()) lesson = LESSONS.filter(([k, , , fits]) => !(taught[k] > 2) && !(again[k] > played) && (!fits || fits())).sort((a, b) => (taught[a[0]] ?? 0) - (taught[b[0]] ?? 0))[0] ?? null; if (lesson) { hinted = 0; did = false; drawHint(); } }
      else { const [k, , done, fits] = lesson, off = quiet() || fits && !fits(); hinted += dt; did ||= !!done(); if (did && (off || hinted > 1.5)) learnt(k); else if (off) { lesson = null; drawHint(); } else if (hinted > 12) { again[k] = played + 60; learnt(k, (taught[k] ?? 0) + 1); } }
    }
    told = '';
  }
  let home = null;
  function reset() { const p = home ?? body.p; body.place(p.x, p.y, p.z); shown.copy(body.p); }

  // ---- What the physics tells us, and what we tell the others: see "Hero events" in PLAN.md
  let noteTime = 0, reelWas = 0, stateWas = 'air', landing = null, brushed = 1, scraped = 0;
  let swam = false; const wet = { x: 0, y: 0, z: 0 }, onWater = () => { wet.x = body.p.x; wet.y = body.p.y + T.centre + body.depth; wet.z = body.p.z; return wet; }, strokeInfo = { hand: 'L' };
  const CUES = { tuck: 'tuck', vault: 'vault', edge: 'edge', wall: 'wallrun', post: 'post', thud: 'thud' }, AWNING = { surface: 'awning' }, stepInfo = { surface: 'street', foot: 'L' }, fireInfo = { hand: 'L' }, say = (type, k = 1, at = body.p, info) => ctx.play?.(type, clamp(k, -1, 1), at.x, at.y, at.z, info);
  function surface(x, z) { // the height is the body's own: the drawn foot is still in the air in the frame of a landing
    if (body.state === 'wall' || body.state === 'grip') return 'wall';
    const roof = body.p.y > world.ground(x, z, body.p.y) + 0.3; if ((ctx.uniforms.uSnow?.value ?? 0) > 0.25) return 'snow';
    if (roof) return 'roof';
    return ctx.puddleAt?.(x, z) > 0.5 ? 'puddle' : ctx.kindAt(x, z) === 3 || ctx.kindAt(x, z) === 0 ? 'grass' : 'street';
  }
  const dirt = () => { const U = ctx.uniforms; return U.uWet.value > 0.05 || U.uSnow.value > 0.05 ? 0 : { grass: 0.8, roof: 0.7 }[surface(body.p.x, body.p.z)] ?? 0.45; }; // a swept pavement gives little; wet and snowy ground belongs to particles.js
  const tap = { x: 0, y: 0, z: 0 };
  let hush = 0; const trod = [0, 0]; // s after a landing in which the feet make no sound of their own; s since each foot was heard
  function stepped(foot, x, y, z) {
    if (hush > 0 || trod[foot] < 0.12) return; trod[foot] = 0;
    const { v } = body, sp = Math.hypot(v.x, v.y, v.z); if (!/ground|wall|grip/.test(body.state)) return; tap.x = x; tap.y = y; tap.z = z; stepInfo.surface = surface(x, z); stepInfo.foot = SIDES[foot];
    say('step', 0.15 + sp / 14, tap, stepInfo); if (sp > 9 && /roof|grass/.test(stepInfo.surface)) fx.puff(x, y, z, 0.1 * dirt());
  }
  function news(dt) { // things that go on, once a frame
    const { p, v, state } = body, sp = Math.hypot(v.x, v.y, v.z);
    if (stateWas === 'grip' && state !== 'grip') say('ungrip', 0.6); stateWas = state;
    if (landing && (landing.time -= dt) <= 0) { if (body.id === landing.id || body.mate.id === landing.id) say('hook', 0.9, landing); landing = null; }
    const reel = state === 'swing' ? Math.round(clamp(body.motor(), -1, 1) * 4) / 4 : 0; if (reel !== reelWas) { reelWas = reel; say('reel', reel); }
    hush -= dt; trod[0] += dt; trod[1] += dt; scraped -= dt; if (body.touch && sp > 6 && scraped <= 0 && (state === 'swing' || state === 'air' || state === 'wall' && input.grip)) { scraped = 0.15; say('scrape', sp / 30); }
    brushed += dt; if (sp > 16 && !body.touch && state !== 'hoist' && brushed > 0.12) { const d = world.gap(p.x, p.y + T.centre, p.z, 2); if (d < 2) { if (brushed > 0.4) say('brush', sp / 45 * (1.2 - d * 0.3)); brushed = 0; } }
  }
  function event(name, k) {
    const { p, v } = body; told = name;
    if (name === 'hook' && k) { const l = body.mate.on && body.mate.id > body.id ? body.mate : body, a = l.pins[0]; fireInfo.hand = SIDES[l.hand]; say('fire', 1, fx.tips[l.hand], fireInfo); landing = { x: a.x, y: a.y, z: a.z, id: l.id, time: l.fly }; }
    else if (name === 'jump' || name === 'launch') { v.x += ride.x; v.z += ride.z; ride.off = true; body.flown ||= Math.hypot(ride.x, ride.z) > 2; } if (name === 'jump' || name === 'launch') say('jump', name === 'jump' ? 0.6 : 1);
    else if (name === 'land') say('land', Math.max(0.05, k * T.softFall / T.fall));
    else if (name === 'bounce') say('land', 0.2 + 0.2 * k, body.p, AWNING);
    else if (name === 'hard') say('land', Math.max(0.35, k * T.dive / T.fall));
    else if (name === 'roll') say('roll', Math.max(0.3, k)); else if (name === 'sling') { say('release', 1); say('jump', 0.8); } else if (name === 'release') say('release', 0.5);
    else if (name === 'splash') { const at = onWater(); at.y = world.water(p.x, p.z, p.y); say('splash', k, at); if (!swam) { swam = true; note.textContent = `${key('dive')} down, ${key('jump')} up. You stay at the depth where you let go`; noteTime = 4; } }
    else if (name === 'stroke') { const at = onWater(), f = rig.yaw, side = k ? -0.28 : 0.28; at.x += Math.sin(f) * 0.75 + Math.cos(f) * side; at.z += Math.cos(f) * 0.75 - Math.sin(f) * side; strokeInfo.hand = SIDES[k]; say('stroke', clamp(Math.hypot(v.x, v.z) / T.swimFast, 0.2, 1), at, strokeInfo); }
    else if (name === 'surface' || name === 'exit') { const at = onWater(); if (name === 'exit' && !body.depth) at.y = Math.max(world.water(p.x, p.z, p.y), p.y); say(name, k, at); }
    else if (name === 'grip' || name === 'dive') say(name, name === 'grip' ? 0.8 - k * 0.3 : 1);
    else if (name === 'tuck' || name === 'vault' || name === 'edge' || name === 'wall' || name === 'post' || name === 'thud') say(CUES[name], k);
    if (name === 'land' || name === 'hard' || name === 'roll') hush = 0.35;
    if (name === 'click') { say('miss', 1); note.textContent = auto ? 'No ledge in reach' : input.at?.state === 'far' ? 'Too far' : 'Nothing to hold there'; noteTime = 0.9; }
    else if (name === 'grip') { if (k) { note.textContent = 'Glass: slow and slippery'; noteTime = 1.6; } }
    else if (name === 'edge') { note.textContent = 'The city ends here'; noteTime = 2.5; }
    else if (name === 'climb') latch.grip = false;
    else if (name === 'land' || name === 'hard' || name === 'roll') { const h = name === 'hard' ? impact(k) : 0, s = name === 'land' ? k * 0.45 : 0.5 + 0.5 * h; cam.bump(s, name === 'hard' ? 0.2 + 0.75 * h : 0); fx.puff(p.x, p.y, p.z, s * dirt()); }
    else if (name === 'launch' || name === 'wall') fx.puff(p.x, p.y, p.z, 0.3 * dirt());
    else if (name === 'double') { fx.puff(p.x, p.y, p.z, 0.5); say('jump', 1); }
    rig?.event(name, k, v);
  }

  // Cars near a hero on the street are solid, too. ponytail: boxes along the axes; a turning car is a little too fat.
  // Who stands on one goes where it goes: the place on the roof is what stays, so the feet stand still on it.
  const ride = { x: 0, z: 0, car: null, off: false, cx: 0, cz: 0, dx: 0, dz: 0, ox: 0, oz: 0, still: 0, top: 0 }; // speed of the roof under the feet; the car's last pose; the hero's place from its middle
  const soon = (c, dt) => { const a = c.yawRate * dt; return { x: c.x + c.vx * dt, z: c.z + c.vz * dt, dx: c.dx + a * c.dz, dz: c.dz - a * c.dx }; }; // where it is drawn in this frame: drive.js runs after us
  const street = (x, z) => world.ground(x, z);
  function cars(dt) {
    let car = null, n = 0, high = 0; const { p, v } = body, up = p.y - street(p.x, p.z), on = body.state === 'ground' && up > 1 && up < 4.5; ride.x = ride.z = 0; ride.off = false;
    if (up < 8) for (const list of [ctx.cars, ctx.traffic?.parkedNear]) if (list) for (const c of list) {
      if (n === 24 || Math.abs(c.x - p.x) > 16 || Math.abs(c.z - p.z) > 16) continue;
      const w = (c.wide ?? 1.95) / 2, l = c.length / 2, box = roofOf(c), wx = Math.abs(c.dx) * l + Math.abs(c.dz) * w, wz = Math.abs(c.dz) * l + Math.abs(c.dx) * w, near = on && Math.abs(p.y - box) < 0.3 && Math.abs(c.x - p.x) < wx + 0.35 && Math.abs(c.z - p.z) < wz + 0.35, drawn = near && c.sprung && ctx.traffic?.roofY ? ctx.traffic.roofY(c, p.x, p.z) : box, top = c === ride.car && drawn !== box ? drawn + clamp(drawn - ride.top, -0.05, 0.05) : drawn, over = near && list === ctx.cars && Math.abs(p.y - top) < 0.15; // under the feet the drawn roof, in this frame: it moves on the springs and up a bridge
      if (over && c === ride.car && dt > 0) {
        const q = soon(c, dt), co = q.dx * ride.dx + q.dz * ride.dz, si = q.dx * ride.dz - q.dz * ride.dx, stands = Math.hypot(v.x, v.z) < 0.05, ox = stands ? ride.ox : p.x - ride.cx, oz = stands ? ride.oz : p.z - ride.cz; // standing: the same place, whatever a frame rounds off
        ride.ox = ox * co + oz * si; ride.oz = oz * co - ox * si; const x = (q.x + ride.ox - p.x) / dt, z = (q.z + ride.oz - p.z) / dt;
        if (Math.hypot(x, z) < 40) { ride.x = x; ride.z = z; rig.carry(q, ride, co, si); }
      }
      if (over && (!car || Math.hypot(c.x - p.x, c.z - p.z) < Math.hypot(car.x - p.x, car.z - p.z))) { car = c; high = drawn; }
      world.moveBox(n++, c.x, c.z, l, w, top, c.y ?? 0, c.dx, c.dz);
    }
    world.extra = n;
    if (car && car !== ride.car) { const s = Math.hypot(v.x, v.z), x = v.x - car.vx, z = v.z - car.vz, k = Math.min(1, s / (Math.hypot(x, z) || 1)); v.x = x * k; v.z = z * k; } // just landed: from now on the speed is that over the roof
    if (car) { const q = soon(car, dt); if (car !== ride.car) { ride.ox = p.x - q.x; ride.oz = p.z - q.z; ride.still = 0; } ride.cx = q.x; ride.cz = q.z; ride.dx = q.dx; ride.dz = q.dz; }
    ride.car = car; ride.top = high;
  }
  // People have right of way: walking into them eases the hero aside, and a runner sidesteps in time, on the side with room. Only `push` does it:
  // the run keeps its direction, so neither the view nor a vault follows the sidestep. streetlife.js steers everyone this near, so its live positions are enough.
  function people() {
    const S = ctx.streetlife?.walkers?.S, { p, v, push } = body, sp = Math.hypot(v.x, v.z), ux = v.z / (sp || 1), uz = -v.x / (sp || 1); push.x = push.z = 0;
    if (!S || body.state !== 'ground' || p.y - street(p.x, p.z) > 8) return;
    let first = 4, step = 0; // the nearest in the way, and how fast aside
    for (let s = 0; s < S.n; s++) {
      const dx = p.x - S.x[s], dz = p.z - S.z[s]; if (Math.abs(dx) > 4 || Math.abs(dz) > 4 || Math.abs(p.y - S.y[s]) > 2) continue; // those in the street push nobody in the station below
      const d = Math.hypot(dx, dz), ahead = dx * uz - dz * ux, off = dx * ux + dz * uz; // u: to one side of the run
      if (sp > 3 && ahead > 0 && ahead < first && Math.abs(off) < 0.95) { const e = off < 0 ? -1 : 1, side = world.depth(p.x + ux * e * 0.9, p.y + 0.1, p.z + uz * e * 0.9) > 0 ? -e : e; first = ahead; step = side * Math.min((0.95 - side * off) * sp / Math.max(ahead - 0.5, 0.3), 0.45 * sp); }
      if (d > 0.8 || d < 1e-3) continue;
      const nx = dx / d, nz = dz / d, into = v.x * nx + v.z * nz; push.x += nx * (0.8 - d) * 14; push.z += nz * (0.8 - d) * 14;
      if (into < -2) { v.x -= nx * into * 0.2; v.z -= nz * into * 0.2; }
    }
    push.x += ux * step; push.z += uz * step;
    const l = Math.hypot(push.x, push.z); if (l > 5) { push.x *= 5 / l; push.z *= 5 / l; }
  }

  const player = ctx.player = {
    get state() { return body?.state ?? 'off'; }, get pos() { return shown; }, get vel() { return body?.v; }, get grounded() { return body?.state === 'ground'; },
    get anchor() { return body?.pinCount ? body.pins[0] : null; }, get body() { return body; }, get world() { return world; }, get cam() { return cam; }, get rig() { return rig; },
    get aim() { return aiming && active ? aimed : null; }, get depth() { return body?.depth ?? 0; }, get want() { return body?.want ?? 0; }, get rush() { return body?.rush() ?? 0; }, set auto(on) { auto = on; swingMode(false); setBody(); }, // auto: for tests; players have the setting
    get preset() { return level; }, set preset(name) { if (PRESETS[name]) setLevel(name); }, get precise() { return latch.walk; }, get paused() { return paused; },
    tune(o) { if (o.speedCap) { cap = o.speedCap; preset(level, cap); } if (o.sense) sense = clamp(o.sense, 0.2, 4); if (o.assist != null) { assist.edge = assist.marker = !!o.assist; setBody(); } },
    input, press, release, reset, overlay, code: a => keys[a], cost: 0, // code: the key bound to an action
    // Called by camera.js in its place in the frame, so shadows, trees and people follow the final camera.
    frame(dt) {
      const t0 = performance.now();
      if (!active) begin();
      const { v } = body;
      if (padPause) { padPause = false; if (!over) pause(!paused); }
      if (paused) { readPad(dt, move); dt = 0; }
      else {
        readInput(dt); cars(dt); people(); body.push.x += ride.x; body.push.z += ride.z;
        alpha = body.advance(!world.here(body.p.x, body.p.z) ? 0 : over && body.state === 'air' ? dt / 4 : dt, input); // nothing falls before there is something to stand on; // a fall behind the map is slow
        if (ride.car && !ride.off && body.state === 'air') { v.x += ride.x; v.z += ride.z; body.flown ||= Math.hypot(ride.x, ride.z) > 2; } // walked off the roof: its speed stays
        pressed.clear();
      }
      const { p, prev } = body; pos.set(prev.x + (p.x - prev.x) * alpha, prev.y + (p.y - prev.y) * alpha, prev.z + (p.z - prev.z) * alpha);
      if (dt && ride.car && body.state === 'ground') { ride.still += ((Math.hypot(v.x, v.z) < 0.05 ? 1 : 0) - ride.still) * ease(10, dt); pos.x += (ride.cx + ride.ox - pos.x) * ride.still; pos.z += (ride.cz + ride.oz - pos.z) * ride.still; } // no physics step more or less shows
      if (dt) { // kerbs and steps: the body takes them on a spring, not in one frame
        const on = body.state === 'ground', jump = pos.y - rode, step = jump - slope; rode = pos.y; // a step is a rise that the slope so far does not explain
        if (!on || !wasOn || dt > 0.05 /* a step in a long frame passes for a slope */ || Math.abs(jump) >= 0.6) slope = 0; else if (Math.abs(step) > 0.03 + Math.min(ctx.ride?.frame ? 14 : 1e9, Math.hypot(v.x, v.z)) * dt * 0.25 /* on a train, faster than any runner: a roof goes by under the feet, and its edges are steps */) { curb.x -= step; if (curb.x * curb.v > 0) curb.v = 0; /* down and up again at once: not on through the floor */ slope *= 0.5; } else slope = jump; // halved: an old slope must not count as a new step every frame
        wasOn = on; spring(curb, 0, 22, dt); shown.copy(pos); shown.y += curb.x; news(dt);
      }
      cam.aim = aiming; cam.rush = body.rush(); const near = cam.update(dt, shown, v, body.state, body.turning() ? body.turn : body.wall, body.mark, body.course);
      if (aiming && !paused && !over) { const { position: o } = ctx.camera, d = V3.set(0, 0, -1).applyQuaternion(ctx.camera.quaternion), h = Math.tan(ctx.camera.fov * Math.PI / 360) * 0.97, t = input.at = body.aim(o.x, o.y, o.z, d.x, d.y, d.z, h * ctx.camera.aspect, h); aimed.ok = t.ok; aimed.sky = t.ok && t.sky; aimed.x = t.x; aimed.y = t.y; aimed.z = t.z; aimed.far = t.state === 'far' ? t.dist : 0; } // what this picture shows is what the next click gets
      rig.place(dt, shown, input, Math.min(near, rig.head(ctx.camera.position, shown))); fx.mark(helps('marker') && body.state === 'air' && !paused ? body.landing(input) : null);
      player.cost = performance.now() - t0;
    },
    // Called by avatar.js after the clips have moved the bones.
    pose(dt) {
      if (!active) return;
      const t0 = performance.now();
      const O = ctx.origin, far = O && (O.x || O.z), { position } = ctx.scene; if (far) position.set(0, 0, 0); // bones are compared with walls and ground: in true coordinates, wherever the floating origin is
      rig.reach(fx.tips, shown); if (far) { position.set(-O.x, 0, -O.z); ctx.avatar.object3D.updateWorldMatrix(true, true); }
      fx.update(paused ? 0 : dt, body, rig);
      drawHud(dt); if (!paused) teach(dt);
      player.cost += performance.now() - t0;
    },
  };
  const aimed = { on: true, ok: false, sky: false, x: 0, y: 0, z: 0, far: 0 }, V3 = new THREE.Vector3(), cross = $('aim'), dot = $('aim-dot'); let crossed = '', dotted = ''; // far: m, if it is out of reach; sky: nothing to hold under the crosshair, the line goes to the marked ledge beside it
  const S = new THREE.Vector3(), onScreen = v => ctx.rel(v, S).project(ctx.camera), curb = { x: 0, v: 0 }; let marked = '', rode = 0, slope = 0, wasOn = false;
  const tune = new URLSearchParams(location.search).has('tune') && hud.appendChild(Object.assign(document.createElement('pre'), { style: 'position:absolute;left:16px;top:50%;margin:0;padding:6px 10px;background:var(--panel);border-radius:6px;font:12px/1.5 ui-monospace,monospace' })); // ?tune: numbers for tuning
  function drawHud(dt) {
    if (tune) { const { v, p, mate } = body, sp = Math.hypot(v.x, v.y, v.z); tune.textContent = `speed  ${sp.toFixed(1)} m/s\nstate  ${body.state}${body.taut ? ' tight' : ''}\nline   ${body.pinCount ? body.cable.toFixed(1) : '-'}${body.pinCount && mate.on ? ` + ${mate.cable.toFixed(1)}` : ''} m\nenergy ${(sp * sp / 2 + T.swingGravity * p.y).toFixed(0)} J/kg`; }
    noteTime -= dt; const ask = refused && !locked && !paused && !over && (begged += dt) < 8; if (ask && noteTime <= 0 && note.textContent !== CAPTURE) note.textContent = CAPTURE;
    if (note.hidden !== (paused || !(ask || noteTime > 0))) note.hidden = !note.hidden;
    const look = !aiming || paused || over ? '' : aimed.ok ? aimed.sky ? 'sky' : 'hold' : aimed.far ? `far ${Math.round(aimed.far)} m` : 'none'; let at = '';
    if (look !== crossed) { crossed = look; cross.toggleAttribute('hidden', !look); /* svg has no .hidden */ cross.dataset.state = dot.dataset.state = look.split(' ')[0]; $('aim-far').textContent = look.startsWith('far') ? look.slice(4) : ''; $('touch').dataset.aim = aiming; }
    if (aimed.ok && look) { onScreen(aimed); at = `translate(${((S.x + 1) / 2 * innerWidth).toFixed(1)}px, ${((1 - S.y) / 2 * innerHeight).toFixed(1)}px)`; }
    if (at !== dotted) { dotted = at; dot.hidden = !at; if (at) dot.style.transform = at; }
    const m = body.mark; let show = '';
    if (m.on && !paused && body.state !== 'swim' && body.state !== 'hoist') {
      onScreen(m);
      if (S.z < 1) { // just out of view: wait at the edge of the screen
        const w = innerWidth, h = innerHeight; show = `translate(${clamp((S.x + 1) / 2 * w, 28, w - 28).toFixed(1)}px, ${clamp((1 - S.y) / 2 * h, 28, h - 60).toFixed(1)}px)`;
      }
    }
    if (show !== marked) { marked = show; reticle.toggleAttribute('hidden', !show); if (show) reticle.style.transform = show; }
  }
  let offered = ''; const lit = { x: 1e9, z: 0 };
  // The houses round the hero as boxes, for the light probe of avatar.js. ponytail: the box round a turned house is a little too large.
  function around() { const { x, z } = ctx.avatar.object3D.position; if (Math.hypot(x - lit.x, z - lit.z) < 20 || !ctx.world.ready(x, z)) return; lit.x = x; lit.z = z; const { B, list, glass } = world, l = ctx.tiers = []; for (let n = world.near(x - 170, z - 170, x + 170, z + 170), i = 0; i < n; i++) { const o = list[i] * 6; if (B[o + 4] - B[o + 1] > 8) l.push({ x: (B[o] + B[o + 3]) / 2, z: (B[o + 2] + B[o + 5]) / 2, w: B[o + 3] - B[o], d: B[o + 5] - B[o + 2], y0: B[o + 1], y1: B[o + 4], building: { style: glass[list[i]] ? 'glass' : 'stone' } }); } }
  ctx.onUpdate(() => {
    if (ctx.avatar && world) around();
    if (!fx && saved.blur && ctx.grade) ctx.grade.blur = true;
    fx ??= effects(ctx, world ??= makeWorld(ctx), still); // on the first frame, when all is built: main.js warms up its shaders with the rest
    if (active && ctx.view.mode !== 'play') end();
    const offer = ctx.avatar && !active ? `Play as ${ctx.avatar.config?.name || 'your hero'}` : '';
    if (offer !== offered) { offered = offer; go.hidden = !offer; go.textContent = offer; }
  });
}

// ---- Body language ---------------------------------------------------------------------------------------------------
const Y = new THREE.Vector3(0, 1, 0), HIPS = T.centre, turned = a => Math.atan2(Math.sin(a), Math.cos(a));
// The climbing clips: metres climbed and shuffled per loop, the wall's distance in front of the root. Then each limb: bones, side, middle of its travel up and across, how far the joint stays off the wall, its place in the beat.
const CLIMB = { up: 0.6, side: 0.5, wall: 0.36, reach: 0.46, duty: 0.5, wide: 0.42 }; // reach: m a hold passes by before the hand lets go; duty: share of the beat a hand stays on its hold; wide: sine of the furthest a thigh goes out to the side
const LIMBS = [['upperarmL', 'forearmL', 'handL', -1, 1.42, 0.235, 0.04, 0], ['upperarmR', 'forearmR', 'handR', 1, 1.42, 0.235, 0.04, 0.5], ['thighL', 'shinL', 'footL', -1, 0.38, 0.12, 0.182, 0.5], ['thighR', 'shinR', 'footR', 1, 0.38, 0.12, 0.182, 0]];
const QUICK = { spine: 5, chest: 5, shoulderL: 6, shoulderR: 6, upperarmL: 8, upperarmR: 8, forearmL: 8, forearmR: 8 }, BLEND = 0.3, SNAP = 0.14, GAIT = 0.16; // rad/s: no trunk or arm turns faster in its joint; s in which a change of clip fades out of the pose, and the same into a dive or from the line onto the feet
// The same clip with left and right swapped. Every bone rests unturned, so a mirror across x is a change of signs.
const mirrored = clip => new THREE.AnimationClip(`${clip.name}L`, clip.duration, clip.tracks.map(t => { const turn = t.name.endsWith('.quaternion'), sign = turn ? [1, -1, -1, 1] : t.name.endsWith('.position') ? [-1, 1, 1] : [1, 1, 1]; return new t.constructor(t.name.replace(/([LR])(?=\.\w+$)/, c => c === 'L' ? 'R' : 'L'), t.times.slice(), t.values.map((v, i) => v * sign[i % sign.length])); }));
const holds2 = /swing|ground|swim/; // states with a line in the hand
export function makeRig(A, body, world, tell = () => {}) { // tell(foot 0 | 1, x, y, z): it has just come down
  const root = A.object3D, { mixer } = A, clips = { ...A.clips, SwingL: mirrored(A.clips.Swing) }, act = {}, bone = {}, weight = {};
  mixer.stopAllAction();
  root.traverse(o => { if (o.isBone) bone[o.name.replace(/\./g, '')] = o; });
  for (const n in clips) { if (n.startsWith('Lean')) continue; const a = act[n] = mixer.clipAction(clips[n]); a.reset(); a.stopFading(); a.setLoop(THREE.LoopRepeat, Infinity); a.clampWhenFinished = false; a.setEffectiveTimeScale(1); a.setEffectiveWeight(0); a.play(); weight[n] = 0; }
  // Leans are added on top of whatever plays; how much is their weight.
  const lean = ['LeanLeft', 'LeanRight'].map(n => { if (!clips[n]) return null; const a = mixer.clipAction(THREE.AnimationUtils.makeClipAdditive(clips[n].clone())); a.reset(); a.play(); a.time = clips[n].duration; a.setEffectiveTimeScale(0); a.setEffectiveWeight(0); return a; });
  // Which clips there are decides the pose: a purpose-made one if the file has it, else the nearest of the basic set.
  const has = n => n in act, first = (...n) => n.find(has) ?? 'Idle', dur = n => clips[n].duration;
  // Measured from the clips, so new ones need no new numbers: the ground speed at which a planted foot stands still, and when each foot is down.
  const N = 48, down = {};
  const stride = n => {
    if (!has(n)) return 1.5;
    const v = new THREE.Vector3(), w = act[n], back = []; down[n] = [];
    const path = [[], []]; w.setEffectiveWeight(1);
    for (let i = 0; i < N; i++) { mixer.setTime(0); w.time = dur(n) * i / N; mixer.update(0); root.updateMatrixWorld(true); SIDES.forEach((S, f) => { root.worldToLocal(bone['toe' + S].getWorldPosition(v)); path[f].push(v.z, v.y); }); }
    w.setEffectiveWeight(0); w.time = 0;
    path.forEach((q, f) => {
      const low = Math.min(...q.filter((_, i) => i % 2)) + 0.025, on = down[n][f] = [];
      for (let i = 0; i < N; i++) { const j = (i + 1) % N, pace = (q[i * 2] - q[j * 2]) * N / dur(n); on.push(q[i * 2 + 1] < low && q[j * 2 + 1] < low && pace > 0); if (on[i]) back.push(pace); }
    });
    back.sort((a, b) => a - b); return Math.max(0.8, back[back.length >> 1] ?? 1.5) * root.scale.x;
  };
  const walk = stride('Walk'), run = stride('Run'), dash = has('Sprint') ? stride('Sprint') : run; if (has('WallRun')) stride('WallRun');
  const up = new THREE.Vector3(0, 1, 0), wantUp = new THREE.Vector3(), fwd = new THREE.Vector3(), X = new THREE.Vector3(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Qs = new THREE.Quaternion(), V = new THREE.Vector3(), W = new THREE.Vector3();
  const spr = () => ({ x: 0, v: 0 });
  let gx = 0, gz = 0, input2 = null, arc = 0, after = false, bank = 0, gait = 0, blend = BLEND, loft = 0, breeze = 0, clip = 'Idle', was = '', hold = 0, held = '', cycle = 0, pivot = 0, spin = 0, lx = 0, ly = 0, lz = 0, foot = 0, holds = 0, beat = 0, pushTime = 0, pushY = 0, long = 1, stiff = 24, dt = 1 / 60, wasGrip = false;
  const leanX = spr(), leanZ = spr(), squat = spr(), drop = spr(), look = [spr(), spr()], tension = [spr(), spr()], sag = new THREE.Vector3(), sagV = new THREE.Vector3(), plants = [0, 1].map(() => ({ on: false, done: false, x: 0, z: 0, dx: 0, dy: 0, dz: 0, rise: spr() })), arms = [0, 0], low2 = [0, 0], limp = [0, 0], slack = [0, 0, 0], goals = [new THREE.Vector3(), new THREE.Vector3()];
  const limbs = LIMBS.map(() => ({ u: 1, time: 0.15, at: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), side: new THREE.Vector3() }));
  const once = (n, from = 0, speed = 1, time = 9) => { if (!has(n)) return false; act[n].time = from * dur(n); act[n].setEffectiveTimeScale(speed); held = n; hold = Math.min(time, (1 - from) * dur(n) / speed - 0.05); was = ''; return true; };

  // Inertialized transitions: the new clip plays at once at full weight, and what the old pose was off by, with its speed, dies away on a fifth-order curve
  // (after David Bollo's GDC 2018 talk on Gears of War). Nothing jumps, and nothing is a mix of two poses.
  // `raw` is the clip's own pose: the mixer does not write values that have not changed, so ours have to be taken back first.
  const all = Object.values(bone), quick = Object.keys(bone).map(n => QUICK[n] ?? 0), hips = bone.hips, raw = all.map(b => b.quaternion.clone()), mine = all.map(b => new THREE.Quaternion(9, 9, 9, 9)), prev = all.map(b => b.quaternion.clone()), prev2 = all.map(b => b.quaternion.clone());
  const rawHip = hips.position.clone(), myHip = new THREE.Vector3(1e9, 0, 0), hip1 = hips.position.clone(), hip2 = hips.position.clone(), K = 9, curve = new Float64Array((all.length + 1) * K); // axis x3, x0, v0, a0, and the three upper terms... see fade()
  const ends = new Float64Array(all.length + 1); let since = 9, change = false, begun = false; const taken = all.map(() => false); // taken: a foot, a hold or a line had this bone, so what was seen counts, not the clip
  const take = (...names) => { for (const n of names) { const i = all.indexOf(bone[n]); if (i >= 0) taken[i] = true; } };
  function fade(i, ax, ay, az, x0, v0) {
    const o = i * K; if (x0 < 1e-5) { ends[i] = 0; return; }
    v0 = Math.min(0, v0); const most = blend === SNAP && (was === 'Dive' || quick[i]) ? SNAP : BLEND, t = v0 < 0 ? Math.min(most, -5 * x0 / v0) : most, a0 = Math.max(0, (-8 * v0 * t - 20 * x0) / (t * t));
    curve[o] = ax; curve[o + 1] = ay; curve[o + 2] = az; curve[o + 3] = x0; curve[o + 4] = v0; curve[o + 5] = a0 / 2; ends[i] = t;
    curve[o + 6] = -(3 * a0 * t * t + 12 * v0 * t + 20 * x0) / (2 * t ** 3); curve[o + 7] = (3 * a0 * t * t + 16 * v0 * t + 30 * x0) / (2 * t ** 4); curve[o + 8] = -(a0 * t * t + 6 * v0 * t + 12 * x0) / (2 * t ** 5);
  }
  const left = i => { const t = since, o = i * K; return t >= ends[i] ? 0 : curve[o + 3] + t * (curve[o + 4] + t * (curve[o + 5] + t * (curve[o + 6] + t * (curve[o + 7] + t * curve[o + 8])))); };
  function settle() {
    if (!hips.position.equals(myHip)) rawHip.copy(hips.position);
    all.forEach((b, i) => { if (!b.quaternion.equals(mine[i])) raw[i].copy(b.quaternion); });
    if (!begun) { begun = true; change = false; }
    if (change && dt > 0) {
      change = false; since = 0; all.forEach((b, i) => { if (taken[i]) { prev[i].copy(mine[i]); prev2[i].copy(mine[i]); } });
      all.forEach((b, i) => {
        q1.copy(raw[i]).invert(); q0.multiplyQuaternions(prev[i], q1); if (q0.w < 0) q0.set(-q0.x, -q0.y, -q0.z, -q0.w);
        const s = Math.hypot(q0.x, q0.y, q0.z); if (s < 1e-6) { ends[i] = 0; return; }
        const x = q0.x / s, y = q0.y / s, z = q0.z / s, x0 = 2 * Math.atan2(s, q0.w); q0.multiplyQuaternions(prev2[i], q1);
        fade(i, x, y, z, x0, turned(x0 - 2 * Math.atan2(q0.x * x + q0.y * y + q0.z * z, q0.w)) / dt);
      });
      V.copy(hip1).sub(rawHip); const s = V.length(), n = all.length; if (s > 1e-5) { V.divideScalar(s); fade(n, V.x, V.y, V.z, s, (s - W.copy(hip2).sub(rawHip).dot(V)) / dt); } else ends[n] = 0;
    }
    since += dt; if (dt > 0) taken.fill(false);
    all.forEach((b, i) => {
      const x = left(i); b.quaternion.copy(raw[i]); if (x) { const o = i * K; b.quaternion.premultiply(q0.setFromAxisAngle(V.set(curve[o], curve[o + 1], curve[o + 2]), x)); }
      if (quick[i] && dt > 0) b.quaternion.copy(q0.copy(prev[i]).rotateTowards(b.quaternion, quick[i] * dt * (blend === SNAP && was === 'Dive' ? 1.6 : 1)));
      if (dt > 0) { prev2[i].copy(prev[i]); prev[i].copy(b.quaternion); }
    });
    const o = all.length * K; hips.position.copy(rawHip).addScaledVector(V.set(curve[o], curve[o + 1], curve[o + 2]), left(all.length)); if (dt > 0) { hip2.copy(hip1); hip1.copy(hips.position); }
  }
  const sway = (b, axis, a) => { if (!b || Math.abs(a) < 1e-4) return; b.parent.matrixWorld.decompose(P0, q1, P1); q0.setFromAxisAngle(axis, a); b.quaternion.premultiply(q2.copy(q1).invert().multiply(q0).multiply(q1)); }; // turn about a world axis, using last known matrices
  const swing = (b, k) => { if (!b) return; const c = b.children.find(c => c.isBone); b.getWorldPosition(P2); c ? c.getWorldPosition(P3).sub(P2) : P3.set(0, -1, 0); P3.normalize(); X.crossVectors(P3, sag); const l = X.length(); if (l > 1e-3) sway(b, X.divideScalar(l), clamp(l * k, -0.5, 0.5)); };

  // A hard landing, over the idle clip: feet under the hips, one foot steps out to take the weight, then comes back as the hero stands up. The trunk stays upright, the launchers in front.
  const skins = new Set(); root.traverse(o => { if (o.material && !o.material.transparent && !skins.has(o.material)) { skins.add(o.material); if (!o.material.alphaHash) { o.material.alphaHash = true; o.material.needsUpdate = true; } } }); let shownAs = 1;
  let steep = false; // straight up a wall on the run-up: hand over hand, facing it, as with the grips
  const hauled = [0, 0]; // how far each line has the trunk turned: let go, it comes back over a tenth of a second, not at once
  let brace = 9, heavy = 1; const during = (a, b) => smoothstep(brace, a, b), braced = () => during(0, 0.14) * (1 - during(0.55, 0.85)), stepOut = i => i ? during(0.05, 0.2) - during(0.5, 0.72) : 0, stepUp = i => i ? 0.05 * (Math.sin(Math.PI * during(0.05, 0.2)) + Math.sin(Math.PI * during(0.5, 0.72))) : 0;
  const dip = (depth, w) => { stiff = w; squat.v += depth * w * Math.E; }; // the knees give by `depth` m, 1 / w s from now
  let stance = 0; // 0 to 1: aboard, one foot half a step back
  const rig = {
    aboard: null, // set by js/ride.js in a car: { x, z: what the car does, m/s2, most: how far to sway, radians }. The body stays upright, the hips sway over flat feet
    // The car under the feet has moved: planted toes and the heading go with it.
    carry(c, r, co, si) { rig.yaw += Math.atan2(si, co); gx = r.x; gz = r.z; for (const t of plants) if (t.on) { const ox = t.x - r.cx, oz = t.z - r.cz; t.x = c.x + ox * co + oz * si; t.z = c.z + oz * co - ox * si; } },
    yaw: 0, hidden: false, walk, run, dash, get clip() { return clip; }, contact: [false, false], limbs, // contact, limbs: for tests
    event(n, k) {
      if (n === 'double') { (body.time > 0.3 && once('AirTrick', 0.1, 1.4)) || once('Jump', 0.6, 0.8); } // just off a line the arm is still up: no trick
      else if (n === 'tuck') { if (hold <= 0) once('AirTrick', 0.1, 1.6, 0.35); }
      else if (n === 'jump' || n === 'launch' || n === 'sling') { if (n !== 'jump' && has('AirTrick') && Math.random() < 0.5) once('AirTrick'); else once('Jump', 0.6, 0.8); if (n !== 'sling') { dip(0.13, 24); pushTime = 0.12; pushY = body.p.y; } } // the body is off at once; the legs still show the dip and the push
      else if (n === 'land') { if (k > 0.9) once('Land', 0.08, 1.7, 0.3); else hold = 0; dip(Math.min(0.012 * k * T.softFall, 0.2), 20); }
      else if (n === 'hard') { hold = brace = 0; heavy = impact(k); dip((0.12 + 0.24 * heavy) * root.scale.x, 17 - 8 * heavy); } // see `brace`
      else if (n === 'bounce') once('Jump', 0.7, 0.6);
      else if (n === 'roll') { if (!once('Roll', 0, has('Roll') ? dur('Roll') / T.rollTime : 1)) { once('Land', 0.2, 0.12, T.rollTime); spin = 1; } }
      else if (n === 'climb') { once('Mantle', 0.1, 1.7) || once('Jump', 0.78, 0.25, 0.4); }
      else if (n === 'grip') { hold = 0; if (body.lower && has('Mantle')) { once('Mantle', 0.62, 1); act.Mantle.setEffectiveTimeScale(-1.3); hold = 0.4; } } // turn round and let yourself down
      else if (n === 'vault') { once('Vault', 0.1, 1.5) || once('Jump', 0.7, 0.4, 0.3); }
      else if (n === 'hook' || n === 'wall' || n === 'splash') hold = 0;
    },
    // Root position, turn and tilt, and the mix of clips.
    head(eye, pos) { return bone.head ? bone.head.getWorldPosition(P0).sub(root.getWorldPosition(P1)).add(root.position).sub(stood).add(pos).distanceTo(eye) : Infinity; }, // m from the lens to the head, in the pose of the last picture: a somersault can bring it a metre nearer than the shoulders
    place(d, pos, input, near) { stood.copy(pos);
      input2 = input;      dt = d; const { v } = body, flat = Math.hypot(v.x, v.z); steep = body.state === 'wall' && Math.abs(v.x * body.wall.z - v.z * body.wall.x) < (steep ? 4 : 2.5); const state = steep ? 'grip' : body.state, free = state !== 'ground';
      hold -= dt; pushTime -= dt; brace += dt * Math.min(2, Math.max(2.6 - 1.6 * heavy - 2 * Math.max(0, heavy - 0.6), 0.7, state !== 'ground' || (flat > 2.6 && !body.staggered()) ? 2 : 0)); // off again: be done with it sooner
      if (state === 'ground' && held !== 'Roll' && flat > 2 && !body.staggered() && !body.rolling()) hold = 0; // off again: no sliding in a crouch
      if (hold > 0 && !(state === 'ground' && held === 'Jump')) clip = held;
      else clip = state === 'ground' ? (flat < 0.4 || brace < 0.55 ? 'Idle' : 'Run') : state === 'grip' ? first('Climb', 'Reel') : state === 'swing' ? body.hand ? 'Swing' : 'SwingL' : state === 'swim' ? body.under || (input.dive && body.depth > 0.5) ? 'SwimUnder' : flat < 0.7 ? 'SwimIdle' : 'Swim'
        : state === 'wall' ? first('WallRun', 'Run') : state === 'climb' ? (body.vaulting() ? first('Vault', 'Jump') : first('Mantle', 'Jump'))
          : state === 'hoist' ? 'Swing' : input.dive ? first('Dive', 'Jump') : 'Fall';
      if (state === 'air' && input.dive && clip === 'Jump') act.Jump.time = 0.56 * dur('Jump'); // stretched out in one line
      if (state === 'air' && clip === 'Fall' && v.y > 2 && has('Jump')) { clip = 'Jump'; act.Jump.time = 0.82 * dur('Jump'); } // still going up: keep the open, rising shape
      // Walk and run share one phase, so the feet stay in step while they blend, and the pace follows the ground speed.
      const aim = smoothstep(flat, Math.max(walk * 1.25, T.walk * 1.1), Math.min(run, T.run) * 0.9) + (has('Sprint') && state === 'ground' ? smoothstep(flat, T.run + 0.8, T.sprint * 0.85) : 0);
      gait = clip === 'Run' && was === 'Run' ? gait + clamp(aim - gait, -dt / GAIT, dt / GAIT) : aim; // 0 walk, 1 run, 2 sprint; a quick start takes a few frames from one to the next
      const jog = Math.min(1, gait), fast = Math.max(0, gait - 1), pace = walk + (run - walk) * jog + (dash - run) * fast;
      long += ((state === 'ground' ? 1 + 0.45 * smoothstep(flat, 0, 2.4) + 0.35 * smoothstep(flat, 13, 28) : 1) - long) * ease(12, dt); // longer steps than the clips have, at a calmer beat; `plant` stretches them
      const rate = clamp((state === 'wall' ? Math.max(flat, 5) : flat) / pace / long, 0.45, 1.9) / (dur('Walk') + (dur('Run') - dur('Walk')) * jog + (fast && (dur('Sprint') - dur('Run')) * fast));
      cycle = (cycle + rate * dt) % 1;
      for (const n of ['Walk', 'Run', 'Sprint', 'WallRun']) if (has(n)) { act[n].time = cycle * dur(n); act[n].setEffectiveTimeScale(0); }
      if (state === 'swim') { act.Swim.time = body.phase * dur('Swim'); act.Swim.setEffectiveTimeScale(0); }
      // On the line the clip is where the pendulum is: legs back on the way down, forward and up in front.
      if (state === 'swing' && body.pinCount) { const a = body.last(body), l = Math.hypot(a.x - pos.x, a.y - pos.y - HIPS, a.z - pos.z) || 1, x = ((pos.x - a.x) * fwd.x + (pos.z - a.z) * fwd.z) / l, w = Math.max(0.15, (v.x * fwd.x + v.z * fwd.z) / Math.sqrt(T.swingGravity * l)); arc += turned(Math.atan2(clamp(x * 1.3, -1, 1), w) - arc) * ease(7, dt); for (const n of ['Swing', 'SwingL']) { act[n].time = ((arc / (2 * Math.PI)) + 1) % 1 * dur(n); act[n].setEffectiveTimeScale(0); } }
      // Climbing: the trunk's sway follows the beat of the hands, see `hang` below.
      const n = body.turning() ? body.turn : body.wall, s = root.scale.x, side2 = state === 'grip' ? v.x * n.z - v.z * n.x : 0, rise = state === 'grip' ? v.y : 0, idle2 = Math.hypot(side2, rise) < 0.4; // side2: + is the hero's right
      if (state === 'grip') ['Climb', 'ClimbSide'].forEach((n, i) => { if (has(n)) { const way = i ? -Math.sign(side2) : Math.sign(rise) || 1; act[n].time = (way > 0 ? beat : 1 - beat) * dur(n); act[n].setEffectiveTimeScale(0); } });
      const across = Math.abs(side2) / (Math.abs(side2) + Math.abs(rise) || 1), pose = clip === 'Climb' && idle2 ? 'ClimbIdle' : clip;
      blend = blend === SNAP && since < SNAP ? SNAP : BLEND; if (pose !== was) { change = true; was = pose; if (pose === 'Dive') blend = SNAP; }
      SIDES.forEach((S, i) => { if (arms[i] && !(holds2.test(state) && lineOf(body, i))) { arms[i] = 0; change = true; if (state === 'ground' && flat > 3) blend = SNAP; } }); // let go
      if (wasGrip && state !== 'grip') { change = true; holds = 0; }
      let sum = 0; for (const n in act) sum += weight[n] = clip === 'Run' && state === 'ground' ? (n === 'Run' ? jog - fast : n === 'Sprint' ? fast : n === 'Walk' ? 1 - jog : 0) : clip === 'Climb' ? (idle2 && has('ClimbIdle') ? +(n === 'ClimbIdle') : n === 'ClimbSide' ? across : n === 'Climb' ? 1 - (has('ClimbSide') ? across : 0) : 0) : +(n === clip);
      for (const n in act) act[n].setEffectiveWeight(weight[n] / (sum || 1));

      // Heading: where we go; on a wall, along it; with no speed, stay as we are.
      let hx = v.x, hz = v.z;
      if (state === 'climb') { hx = -body.wall.x || v.x; hz = -body.wall.z || v.z; if (flat > 0.3) { hx = v.x; hz = v.z; } }
      if (state === 'grip') { hx = -n.x; hz = -n.z; }
      if (state === 'wall') { hx += body.wall.x * 2; hz += body.wall.z * 2; }
      if (state === 'swing' && flat < 5 && input.x * input.x + input.z * input.z > 0.1) { hx = input.x; hz = input.z; }
      if (input.at && flat < 0.6 && state === 'ground' && Math.abs(turned(Math.atan2(input.ax, input.az) - rig.yaw)) > 0.8) { hx = input.ax * 2; hz = input.az * 2; } // aiming on the spot: the shoulders come round, the head does the rest
      if (Math.hypot(hx, hz) > 0.6) { const d = turned(Math.atan2(hx, hz) - rig.yaw); const e = d * ease(state === 'swim' ? 4 : free ? 7 : 13, dt); rig.yaw += e; bank += ((state === 'swim' && dt ? clamp(-e / dt * 0.3, -0.5, 0.5) : 0) - bank) * ease(5, dt); }
      fwd.set(Math.sin(rig.yaw), 0, Math.cos(rig.yaw));
      // Which way is up for the body. On foot the weight goes into the acceleration, as far as balance asks for it.
      if (dt > 0) {
        const ay = clamp((v.y - ly) / dt, -60, 60); let ax = clamp((v.x + gx - lx) / dt, -40, 40), az = clamp((v.z + gz - lz) / dt, -40, 40); lx = v.x + gx; ly = v.y; lz = v.z + gz; gx = gz = 0; const car = rig.aboard; if (car) { ax = car.x; az = car.z; } // gx, gz: the roof's own speed: the hero leans into its braking
        spring(leanX, ax, 11, dt); spring(leanZ, az, 11, dt);
        // What hangs loose lags behind: an underdamped spring pulled by the acceleration (and by the wind of our own speed).
        const wet = body.state === 'swim', w = wet ? 5 : 15, z = wet ? 0.7 : 0.32; if (wet) V.set(-v.x * 0.16, 0.25 - v.y * 0.16, -v.z * 0.16); else V.set(-ax * 0.022 - v.x * 0.004, -ay * 0.012, -az * 0.022 - v.z * 0.004); V.clampLength(0, 0.9); // in water it streams behind and floats up, slowly
        sagV.addScaledVector(V.sub(sag), w * w * dt).multiplyScalar(1 / (1 + 2 * z * w * dt)); sag.addScaledVector(sagV, dt).clampLength(0, 1.2);
      }
      wantUp.set(0, 1, 0);
      if (state === 'swing' && body.pinCount) { const a = body.last(body); V.set(a.x - pos.x, a.y - pos.y - HIPS, a.z - pos.z).normalize(); if (body.mate.on) { const m = body.last(body.mate); V.add(W.set(m.x - pos.x, m.y - pos.y - HIPS, m.z - pos.z).normalize()).normalize(); } if (V.y < 0.15) V.y = 0.15; wantUp.lerp(V, 0.85); }
      else if (state === 'wall') { const o = has('WallRun') ? 1.3 : 0.5; wantUp.set(body.wall.x * o, 1, body.wall.z * o); }
      else if (state === 'ground' && !rig.aboard) { const k = 0.5 / T.gravity; wantUp.set(clamp(leanX.x * k, -0.32, 0.32), 1, clamp(leanZ.x * k, -0.32, 0.32)).addScaledVector(fwd, Math.min(0.2, flat * 0.006 + body.rush() * 0.1)); }
      else if (state === 'swim') { const a = clip === 'SwimIdle' ? 0 : clamp(Math.atan2(-v.y, Math.max(flat, 0.8)) * 0.8, -0.9, 1.2); wantUp.multiplyScalar(Math.cos(a)).addScaledVector(fwd, Math.sin(a)); wantUp.x -= fwd.z * -bank; wantUp.z -= fwd.x * bank; }
      else if (state === 'air' && clip === 'Dive') { const a = clamp((Math.atan2(-v.y, flat) - 0.73) * 0.7, -0.9, 0.5); wantUp.multiplyScalar(Math.cos(a)).addScaledVector(fwd, Math.sin(a)); } // the clip itself points 42 degrees down
      else if (state === 'air' && input.dive) wantUp.set(v.x, Math.min(v.y, -4) * 0.55, v.z).normalize().addScaledVector(fwd, 0.6); // head first
      else if (state === 'air') wantUp.set(input.x * 0.28, 1, input.z * 0.28); // steering in free fall is done by leaning
      up.lerp(wantUp.normalize(), ease(state === 'swim' ? 5 : state === 'swing' ? 9 : clip === 'Dive' ? 20 : 11, dt)).normalize();
      X.crossVectors(up, fwd).normalize(); W.crossVectors(X, up);
      M.makeBasis(X, up, W); Q.setFromRotationMatrix(M);
      const side = clamp((leanX.x * fwd.z - leanZ.x * fwd.x) * (free ? 0.02 : 0.03), -1, 1); // + pulls to the hero's left
      if (lean[0]) lean[0].setEffectiveWeight(Math.max(0, side)); if (lean[1]) lean[1].setEffectiveWeight(Math.max(0, -side));
      if (spin > 0) { spin = Math.max(0, spin - dt / T.rollTime); Q.multiply(Qs.setFromAxisAngle(X.set(1, 0, 0), (1 - spin) * 2 * Math.PI)); } // no Roll clip: tuck and tumble once
      const onWall = state === 'wall' && has('WallRun'); foot += ((onWall ? 1 : 0) - foot) * ease(12, dt);
      pivot += ((free && !onWall ? HIPS : spin > 0 ? 0.55 : 0) - pivot) * ease(spin > 0 ? 40 : 14, dt);
      root.quaternion.copy(Q);
      root.position.copy(pos); root.position.y += pivot; root.position.sub(V.set(0, pivot, 0).applyQuaternion(Q));
      if (foot > 0.01) { root.position.x -= body.wall.x * T.radius * foot; root.position.z -= body.wall.z * T.radius * foot; root.position.y += 0.5 * foot; } // soles on the wall
      holds += ((state === 'grip' && hold <= 0 ? 1 : 0) - holds) * ease(12, dt); if (holds > 0.01) { root.position.x -= n.x * (T.radius - CLIMB.wall * s) * holds; root.position.z -= n.z * (T.radius - CLIMB.wall * s) * holds; }
      // Head and chest turn towards what the player looks at, as far as a neck goes; not over the shoulder.
      const off = turned(Math.atan2(input.ax, input.az) - rig.yaw), eyes = Math.abs(off) < 2.2 && hold <= 0 && spin <= 0 && !input.dive && !/^Swim(Under)?$/.test(clip) ? 1 : 0;
      spring(look[0], eyes * clamp(off, -1.15, 1.15), 11, dt); spring(look[1], eyes * clamp(Math.asin(clamp(input.ay, -1, 1)) + (state === 'grip' ? 0.1 : 0), -0.6, 0.7), 11, dt);
      spring(squat, 0, stiff, dt);
      SIDES.forEach((S, i) => { // how hard each line pulls, in terms of the hero's own weight
        const l = lineOf(body, i); let to = 0;
        if (l && holds2.test(state)) { V.set(l.x - pos.x, l.y - pos.y - HIPS, l.z - pos.z); const d = V.length() || 1; to = (body.hand === i ? body.taut : body.mate.taut) ? clamp(((v.x * v.x + v.y * v.y + v.z * v.z) / d + T.swingGravity * V.y / d) / (2.5 * T.swingGravity), 0.15, 1) : 0; }
        spring(tension[i], to, 14, dt);
      });
      rig.hidden = near < 0.5; const seen = rig.hidden ? 0 : smoothstep(near, 0.5, 1); if (seen !== shownAs) { shownAs = seen; for (const m of skins) m.opacity = seen; } // thinned out dot by dot, never half inside the lens
    },
    // After the clips have moved the bones: transitions, weight, looking, looseness; then feet, holds and lines take hold of what they touch.
    reach(tips, pos) {
      const state = steep ? 'grip' : body.state, s = root.scale.x, { v } = body, flat = Math.hypot(v.x, v.z);
      if (rig.hidden) root.visible = false;
      settle();
      root.updateWorldMatrix(true, true);
      const roll = held === 'Roll' && hold > 0;
      X.set(1, 0, 0).applyQuaternion(root.quaternion); V.set(0, 1, 0).applyQuaternion(root.quaternion); W2.copy(X); W1.copy(V);
      for (const [b, k] of LOOK) { sway(bone[b], W1, look[0].x * k); sway(bone[b], W2, -look[1].x * k); }
      loft += ((body.state === 'air' && clip === 'Fall' ? 1 : 0) - loft) * ease(5, dt); breeze += dt; if (loft > 0.01) { // falling: arms closer than the clip has them, and all four limbs feeling for balance
        W0.copy(V).negate().addScaledVector(fwd, 0.25).normalize();
        SIDES.forEach((S, i) => {
          const a = Math.sin(breeze * 2.3 + i * 2.4), b = Math.sin(breeze * 3.1 + i * 1.7 + 1);
          swayTo(bone['upperarm' + S], bone['forearm' + S], W0, (0.42 + 0.2 * b) * loft); sway(bone['upperarm' + S], W2, 0.24 * a * loft); sway(bone['forearm' + S], W2, 0.22 * b * loft);
          sway(bone['thigh' + S], W2, (0.24 * Math.sin(breeze * 2.7 + i * Math.PI) - 0.05) * loft); sway(bone['shin' + S], W2, 0.24 * (1 + Math.sin(breeze * 2.7 + i * Math.PI + 0.8)) * loft);
        });
      }
      // Between two lines the arms stay down: only the one that fires goes up, and the one that let go comes down.
      if (state === 'swing') after = true; else if (state !== 'air') after = false;
      SIDES.forEach((S, i) => { low2[i] += ((after && state === 'air' && !input2.dive ? 1 : 0) - low2[i]) * ease(6, dt); if (low2[i] > 0.01) { const o = i ? 0.42 : -0.42; W0.copy(V).negate().addScaledVector(X, -o).addScaledVector(fwd, -0.12 + 0.1 * Math.sin(breeze * 2.6 + i * 2)).normalize(); swayTo(bone['upperarm' + S], bone['forearm' + S], W0, 2.4 * low2[i]); } });
      SIDES.forEach((S, i) => { limp[i] += ((state === 'swing' && body.pinCount && !lineOf(body, i) ? 1 : 0) - limp[i]) * ease(9, dt); if (limp[i] > 0.01) { W0.set(X.x * (i ? -0.4 : 0.4), -1, X.z * (i ? -0.4 : 0.4)).normalize(); swayTo(bone['upperarm' + S], bone['forearm' + S], W0, 0.9 * limp[i] * (1 - arms[i])); } }); // the free arm hangs by its own weight, however far the body leans
      const soft = ease(9, dt); slack[2] += ((/ground|grip|swim/.test(state) ? 0 : 1) - slack[2]) * soft;
      SIDES.forEach((S, i) => { slack[i] += ((/grip|swim/.test(state) || arms[i] ? 0 : state === 'ground' ? 0.25 : 1) - slack[i]) * soft; swing(bone['thigh' + S], 0.18 * slack[2]); swing(bone['shin' + S], 0.4 * slack[2]); swing(bone['upperarm' + S], 0.14 * slack[i]); swing(bone['forearm' + S], 0.4 * slack[i]); });
      swing(bone.trail1, 0.5); swing(bone.trail2, 0.6); swing(bone.trail3, 0.7);
      SIDES.forEach((S, i) => { const k = arms[i] * tension[i].x; hauled[i] = Math.max(k, hauled[i] * Math.exp(-9 * dt)); if (hauled[i] > 0.01) { V.set(goals[i].x - pos.x, goals[i].y - pos.y - 1.4, goals[i].z - pos.z).normalize(); swayTo(bone.chest, bone['shoulder' + S], V, 0.16 * hauled[i]); if (k > 0.01) swayTo(bone['shoulder' + S], bone['upperarm' + S], V, 0.4 * k); } }); // the pull runs from the hand through shoulder and trunk

      clearWalls(pos);
      // Feet. Down, a foot stays where it landed; the hips come down as far as the lower foot, a landing or a take-off needs.
      let low = 0; const pushing = state === 'air' && pushTime > 0 && flat < 10 && pos.y - pushY < 0.25, feet = !roll && spin <= 0 && state !== 'grip' && state !== 'wall' && (state === 'ground' || pushing || plants.some(t => Math.abs(t.dx) + Math.abs(t.dy) + Math.abs(t.dz) + Math.abs(t.rise.x) > 0.01)); // off the ground, what is left of it eases out
      if (feet) {
        root.updateWorldMatrix(false, true);
        SIDES.forEach((S, i) => {
          const t = plants[i], a = bone['foot' + S].getWorldPosition(P3), g = state !== 'ground' ? pos.y : world.floor(a.x, a.z, pos.y + T.step + 0.05, 0.08);
          spring(t.rise, g < pos.y - 0.6 ? 0 : g - pos.y, 28, dt); low = Math.min(low, t.rise.x);
        });
      }
      { const car = rig.aboard, to = car && feet && flat < 0.3 && state === 'ground' ? 1 : 0; stance += clamp(to - stance, -4 * dt, 4 * dt);
        if (car && state === 'ground') { const a = Math.hypot(leanX.x, leanZ.x) * 0.06, k = a > 1e-4 ? Math.min(a, car.most) / a * 0.06 * 0.95 / s : 0, x = leanX.x * k, z = leanZ.x * k; hips.position.x += x * fwd.z - z * fwd.x; hips.position.z += x * fwd.x + z * fwd.z; } }
      spring(drop, -low, 16, dt); const sink = (feet ? drop.x + 0.15 * (long - 1) : 0) + squat.x + stance * 0.045 * s;
      if (Math.abs(sink) > 1e-4) hips.position.y -= clamp(sink, -0.05, 0.5) / s;
      root.updateWorldMatrix(false, true);
      if (feet) SIDES.forEach((S, i) => plant(S, i, sink, pos, pushing));
      else for (const [i, t] of plants.entries()) { t.on = t.done = false; t.dx = t.dy = t.dz = 0; (t.at ??= new THREE.Vector3()).copy(bone['foot' + SIDES[i]].getWorldPosition(P4)).sub(pos); }
      if (state === 'wall' && down.WallRun) SIDES.forEach((S, i) => { const on = down.WallRun[i][Math.floor(cycle * N) % N], t = plants[i]; if (on && !t.wall) { bone['toe' + S].getWorldPosition(P3); tell(i, P3.x, P3.y, P3.z); } t.wall = on; });
      if (state === 'grip' && holds > 0.02) hang(s); else wasGrip = false;

      SIDES.forEach((S, i) => {
        const hand = bone['hand' + S], a = bone['upperarm' + S], f = bone['forearm' + S], line = lineOf(body, i);
        if (line && holds2.test(state)) { arms[i] = Math.min(1, arms[i] + 9 * dt); goals[i].set(line.x, line.y, line.z); take('shoulder' + S, 'upperarm' + S, 'forearm' + S, 'hand' + S); }
        const guard = braced(); if (guard > 0.01 && hand && !arms[i]) { take('upperarm' + S, 'forearm' + S, 'hand' + S); hand.getWorldPosition(P2); X.set(fwd.z, 0, -fwd.x); P3.copy(bone.chest.getWorldPosition(P3)).addScaledVector(fwd, 0.31 * s).addScaledVector(X, (i ? -0.19 : 0.19) * s); P3.y -= 0.22 * s; bend(a, f, hand, P3.lerpVectors(P2, W.copy(P3), guard), 1); }
        const k = arms[i] * arms[i] * (3 - 2 * arms[i]); if (k && hand) { const s = a.getWorldPosition(P0), far = s.distanceTo(f.getWorldPosition(P1)) + P1.distanceTo(hand.getWorldPosition(P2)); bend(a, f, hand, P3.copy(goals[i]).sub(s).setLength(far * (0.84 + 0.145 * Math.min(1, tension[i].x * 1.6))).add(s), k); }
      });
      if (arms[0] || arms[1]) clearWalls(pos, true);
      myHip.copy(hips.position); all.forEach((b, i) => mine[i].copy(b.quaternion));
      // The launcher sits in the fist: up is where the fingers point, or along a tight line; across is the thumb's side.
      tips.own = A.config?.build?.gear === 'linegrips' && !!bone.muzzleL; // the hero's own launchers; without them, stand-ins are drawn
      if (tips.own) { SIDES.forEach((S, i) => {
        const m = bone['muzzle' + S], l = bone['launcher' + S], line = lineOf(body, i);
        if (line && arms[i]) { l.quaternion.identity(); l.updateWorldMatrix(false, true); mine[all.indexOf(l)]?.copy(l.quaternion); l.getWorldPosition(P0); /* open, whatever the clip or a sleeve wants */  turn(bone['hand' + S], m.getWorldPosition(P1).sub(P0), V.set(line.x, line.y, line.z).sub(P0), arms[i]); bone['hand' + S].updateWorldMatrix(false, true); mine[all.indexOf(bone['hand' + S])].copy(bone['hand' + S].quaternion); }
        m.getWorldPosition(tips[i]);
      }); return; }
      SIDES.forEach((S, i) => {
        const t = tips[i], hand = bone['hand' + S], fist = bone['fingers' + S] ?? hand, thumb = bone['thumb' + S] ?? fist, line = lineOf(body, i);
        t.out = state === 'air' || state === 'swing' || !!line; // else both hang at the belt
        const from = t.out ? hand : bone.hips; if (!from) return;
        from.getWorldPosition(P0);
        if (t.out) {
          fist.getWorldPosition(P1); V.copy(P1).sub(P0).normalize(); t.grip.lerpVectors(P0, P1, 0.9);
          if (line) V.lerp(X.set(line.x, line.y, line.z).sub(P0).normalize(), arms[i]).normalize();
          thumb.getWorldPosition(X).sub(P0);
        } else { V.set(0, -1, 0).applyQuaternion(root.quaternion); X.set(0, 0, 1).applyQuaternion(root.quaternion); t.grip.copy(P0).addScaledVector(W.set(1, 0, 0).applyQuaternion(root.quaternion), (i ? -0.2 : 0.2) * root.scale.x).addScaledVector(V, -0.03); }
        X.addScaledVector(V, -X.dot(V)); if (X.lengthSq() < 1e-6) X.set(V.z, 0, -V.x); X.normalize(); W.crossVectors(X, V);
        t.turn.setFromRotationMatrix(M.makeBasis(X, V, W)); t.copy(t.grip).addScaledVector(V, 0.15);
      });
    },
    stop() { for (const m of skins) m.opacity = 1; mixer.stopAllAction(); for (const n in act) { act[n].setEffectiveWeight(1); act[n].setEffectiveTimeScale(1); } for (const a of lean) if (a) mixer.uncacheClip(a.getClip()); mixer.uncacheClip(clips.SwingL); all.forEach((b, i) => b.quaternion.copy(raw[i])); hips.position.copy(rawHip); root.quaternion.identity(); root.rotation.set(0, rig.yaw, 0); A.play('Idle'); },
  };

  // The capsule keeps the trunk out of walls, not a leg that swings wide: whatever limb is in deepest moves the whole figure out.
  const stood = new THREE.Vector3(), shove = [0, 0], REACH = ['toeL', 'toeR', 'footL', 'footR', 'shinL', 'shinR', 'thighL', 'thighR', 'handL', 'handR', 'forearmL', 'forearmR', 'head'].map(n => bone[n]).filter(Boolean);
  function clearWalls(pos, late) { // late: once more after the arms went to their lines, on top of the first
    const k = late ? 0 : Math.exp(-10 * dt), run = body.state === 'wall'; let nx = 0, nz = 0; const hanging = body.state === 'grip', on = run || hanging || /air|swing|ground|swim|climb/.test(body.state), { B, list } = world, near = on ? world.near(pos.x - 1.3, pos.z - 1.3, pos.x + 1.3, pos.z + 1.3) : 0, set = []; // the boxes first: the list is shared
    // Out along the normal of every face the body stands before
    for (let i = 0; i < near; i++) { const id = list[i], o = id * 6; if (B[o + 4] > pos.y + 0.5 && B[o + 1] < pos.y + 2 && world.faceOf(id, pos.x, pos.z)) set.push(id, world.nx, world.nz, world.side); }
    if (set.length) { root.updateWorldMatrix(false, true); for (const [j, b] of REACH.entries()) { b.getWorldPosition(P0); for (let i = 0; i < set.length; i += 4) {
      const id = set[i], x = set[i + 1], z = set[i + 2], soles = (run && j < 6 || hanging) && x * body.wall.x + z * body.wall.z > 0.9 ? 0.12 : 0, d = 0.09 - soles + set[i + 3] - P0.x * x - P0.z * z - nx * x - nz * z;
      if (d > 0 && d < 1.2 && P0.y < world.topAt(id, P0.x, P0.z) && P0.y > world.lowAt(id, P0.x, P0.z) && world.inside(id, P0.x - x * 0.1, P0.z - z * 0.1, 0.1)) { nx += x * d; nz += z * d; }
    } } }
    if (late) { shove[0] += nx; shove[1] += nz; if (nx || nz) { root.position.x += nx; root.position.z += nz; root.updateWorldMatrix(false, true); } return; }
    shove[0] = Math.abs(nx) > Math.abs(shove[0] * k) ? nx : shove[0] * k; shove[1] = Math.abs(nz) > Math.abs(shove[1] * k) ? nz : shove[1] * k;
    if (Math.abs(shove[0]) + Math.abs(shove[1]) > 1e-3) { root.position.x += shove[0]; root.position.z += shove[1]; root.updateWorldMatrix(false, true); }
  }

  // One foot on the ground. The toe is what stays put: if the leg is too short for it, the heel comes up.
  function plant(S, i, sink, pos, pushing) {
    const t = plants[i], ankle = bone['foot' + S], toe = bone['toe' + S], thigh = bone['thigh' + S], shin = bone['shin' + S], frame = Math.floor(cycle * N) % N, lift = t.rise.x + sink;
    if (!toe) return;
    toe.getWorldPosition(P3); ankle.getWorldPosition(P4); P3.y += lift; P4.y += lift; if (clip === 'Run') { const { v } = body, l = Math.hypot(v.x, v.z) || 1, e = ((P4.x - pos.x) * v.x + (P4.z - pos.z) * v.z) / l * (long - 1); P0.set(v.x / l * e, 0, v.z / l * e); P3.add(P0); P4.add(P0); } if (stance > 0) { P0.copy(fwd).multiplyScalar((i ? -0.18 : 0.08) * stance * root.scale.x); P0.y = 0.16 * stance * (1 - stance); P3.add(P0); P4.add(P0); } const len = P3.distanceTo(P4);
    const catching = brace < 0.85; if (catching) { // feet straight under the hips, whatever the fall had them do, and the step
      const s = root.scale.x, k = during(0, 0.14) * (1 - during(0.6, 0.85)), o = (0.04 + 0.26 * heavy * stepOut(i)) * s, e = (i ? -0.1 : 0.1) * s;
      P0.set(pos.x + fwd.x * o + fwd.z * e, pos.y + t.rise.x + 0.095 * s + stepUp(i), pos.z + fwd.z * o - fwd.x * e).sub(P4).multiplyScalar(k); P3.add(P0); P4.add(P0);
    }
    let on = body.state === 'ground' ? clip !== 'Run' : pushing; if (!on && body.state === 'ground') { let k = 0; for (const n of ['Walk', 'Run', 'Sprint']) if (weight[n]) k += weight[n] * (down[n][i][frame] ? 1 : -1); on = k > 0; }
    if (stance > 0 && stance < 1) on = t.on = false; // on the way to that stand, or out of it
    const calm = body.state === 'ground' && clip === 'Idle' && !catching && Math.hypot(body.v.x, body.v.z) < 0.3; // come to rest beside where the feet came down: a step each, so that nobody stands leaning
    if (t.on && !plants[1 - i].go && Math.hypot(t.x - P3.x, t.z - P3.z) > (stance === 1 ? 0.22 : calm && !stance ? 0.09 : 9)) t.go = true; if (t.go) { on = t.on = false; const e = Math.hypot(t.dx, t.dz); if (e < 0.03 || !calm && stance < 1) t.go = false; else { const l = Math.min(0.05, e * 0.4); P3.y += l; P4.y += l; } } // or turned round on the spot: no crossed legs
    thigh.getWorldPosition(P5); const leg = (P5.distanceTo(shin.getWorldPosition(P6)) + P6.distanceTo(ankle.getWorldPosition(P7))) * 0.984, reach = leg + len * 0.93;
    if (on && !t.on && !t.done && Math.hypot(P3.x + t.dx - P5.x, P3.y - P5.y, P3.z + t.dz - P5.z) < reach) { t.on = t.done = true; t.x = P3.x + t.dx; t.z = P3.z + t.dz; tell(i, t.x, pos.y + t.rise.x, t.z); } // one contact a step
    if (catching && (brace < 0.1 || stepUp(i) > 0.005)) on = t.on = false; // in the air
    if (Math.hypot(body.v.x, body.v.z) > 20) on = false; // no leg keeps up: it skims
    if (!on || clip !== 'Run') t.done = false;
    if (t.on) { t.dx = t.x - P3.x; t.dz = t.z - P3.z; if (!on || Math.hypot(t.x - P5.x, P3.y - P5.y, t.z - P5.z) > reach) t.on = false; }
    if (!t.on) { const off = Math.hypot(t.dx, t.dz) || 1, k = off > 2 ? 0 : Math.max(Math.exp(-14 * dt), 1 - 7 * dt / off); t.dx *= k; t.dz *= k; } t.dy = pushing ? pushY - pos.y : t.dy * Math.exp(-14 * dt);
    rig.contact[i] = t.on; P0.set(t.dx, t.dy, t.dz); P3.add(P0); P4.add(P0);
    if (body.state === 'ground' && body.time < 0.3 && t.at) { P0.copy(P4).sub(pos).sub(t.at); const far = P0.length(), most = (Math.hypot(body.v.x, body.v.z) > 20 ? 9 : 11.7) * dt; if (far > most) { P0.multiplyScalar(most / far - 1); P3.add(P0); P4.add(P0); } } // just touched down: the leg gets into the step, it does not jump there
    if (P4.distanceTo(P5) > leg) { // roll over the toe: the ankle goes round it until the leg reaches
      V.copy(P5).sub(P3).setLength(len).add(P3); let a = 0, b = 1; for (let k = 0; k < 7; k++) { const m = (a + b) / 2; P6.lerpVectors(P4, V, m).sub(P3).setLength(len).add(P3); if (P6.distanceTo(P5) > leg) a = m; else b = m; }
      P4.lerpVectors(P4, V, b).sub(P3).setLength(len).add(P3);
    }
    (t.at ??= new THREE.Vector3()).copy(P4).sub(pos); take('thigh' + S, 'shin' + S, 'foot' + S); ankle.getWorldQuaternion(q3);
    shin.getWorldPosition(P7).sub(P5).addScaledVector(fwd, 0.25); bend(thigh, shin, ankle, P4, 1, P7, W.set(0, 0, 0), 4); // the clip's knee, but always forward: a nearly straight leg must not flip
    ankle.parent.getWorldQuaternion(q1); ankle.quaternion.copy(q1.invert().multiply(q3)); ankle.updateWorldMatrix(false, true);
    ankle.getWorldPosition(P4); turn(ankle, toe.getWorldPosition(P6).sub(P4), P3.sub(P4), 1); ankle.updateWorldMatrix(false, true);
  }

  // On a wall each hand and foot has its own hold and keeps it while the body moves on; opposite hand and foot go together.
  // Where the next hold is follows from the speed, so that it is under the shoulder half way through.
  function hang(s) {
    const n = body.turning() ? body.turn : body.wall, { v } = body, tx = n.z, tz = -n.x, along = v.x * tx + v.z * tz, speed = Math.hypot(along, v.y), rate = clamp(speed * CLIMB.duty / (CLIMB.reach * s), 1.1, 4.6), step = (1 - CLIMB.duty) / rate;
    const over = Math.max(0, 1 - 4.6 / (speed || 1)), keep = 1 - over, old = beat; if (speed > 0.35) beat = (beat + rate * dt) % 1;
    const wall = (y, dx) => { const x = root.position.x + tx * dx, z = root.position.z + tz * dx, t = world.ray(x, y, z, x - n.x * 0.95, y, z - n.z * 0.95, 0); return t <= 1 ? clamp(t * 0.95, 0.1, 0.7) : CLIMB.wall * s; };
    LIMBS.forEach(([a, f, h, sx, my, mx, off, at], i) => {
      const l = limbs[i], b = bone[h]; if (!b) return;
      const cx = sx * mx * s, cy = (my + (i > 1 ? sx * 0.17 * (1 - Math.min(1, Math.abs(v.y) / 1.2)) : 0)) * s + root.position.y; // at rest or sideways one leg is long, the other bent
      if (!wasGrip) { b.getWorldPosition(l.at); l.u = 0; l.side.set(0, 0, 0); l.time = 0.24 + 0.04 * (i % 3); l.from.copy(l.at); }
      if (over) { P7.set(tx * along, v.y, tz * along).multiplyScalar(over * dt); l.at.add(P7); l.from.add(P7); } // on a run-up faster than any climb the holds come along by the difference
      const due = (old - at + 1) % 1 > (beat - at + 1) % 1, off2 = Math.hypot(l.at.x - root.position.x - tx * cx, l.at.y - cy, l.at.z - root.position.z - tz * cx);
      if (l.u >= 1 && (speed > 0.35 ? due || off2 > 0.55 * s : off2 > 0.4 * s)) { l.u = 0; l.time = speed > 0.35 ? step : 0.22; l.from.copy(l.at); }
      if (l.u < 1) {
        l.u = Math.min(1, l.u + dt / l.time); const rest = (1 - l.u) * l.time + (speed > 0.35 ? CLIMB.duty / rate / 2 : 0), y = cy + clamp(v.y * keep * rest, -1, 1), dx = cx + clamp(along * keep * rest, -0.9, 0.9), d = wall(y, dx) - off * s, e = l.u * l.u * (3 - 2 * l.u);
        l.to.set(root.position.x + tx * dx - n.x * d, y, root.position.z + tz * dx - n.z * d); l.at.lerpVectors(l.from, l.to, e); const lift = 0.09 * Math.sin(Math.PI * l.u) + Math.max(0, (root.position.x - l.at.x) * n.x + (root.position.z - l.at.z) * n.z - d); /* never deeper than the hold it goes to, wherever it comes from */ l.at.x += n.x * lift; l.at.z += n.z * lift;
        if (l.u === 1 && i > 1) tell(i - 2, l.at.x, l.at.y, l.at.z);
      }
      take(a, f, h); b.getWorldQuaternion(q3); if (i > 1) { // the knee goes to the wall as far as there is room, the rest of its bend out to the side, by no more than CLIMB.wide
        const hip = bone[a].getWorldPosition(P0), knee = bone[f].getWorldPosition(P1), l1 = hip.distanceTo(knee), l2 = knee.distanceTo(b.getWorldPosition(P2)); V.copy(l.at).sub(hip); const d = clamp(V.length(), 0.05, (l1 + l2) * 0.985); V.divideScalar(V.length());
        const along2 = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out = Math.sqrt(Math.max(1e-6, l1 * l1 - along2 * along2)), room = CLIMB.wall * s + (hip.x - root.position.x) * n.x + (hip.z - root.position.z) * n.z - 0.08;
        W0.set(tx * sx, 0, tz * sx); const lat = W0.dot(V); W0.addScaledVector(V, -lat).normalize(); // out to the side, and to the wall, both square to the leg
        W1.set(-n.x, 0, -n.z); const face = W1.dot(V); W1.addScaledVector(V, -face).addScaledVector(W0, -W1.dot(W0)).normalize(); const most = Math.max(0.05, -(W1.x * n.x + W1.z * n.z));
        const o = Math.min(Math.sqrt(1 - clamp((room - face * along2) / (out * most), 0, 1) ** 2), clamp((CLIMB.wide * l1 - lat * along2) / out, 0, 1));
        P7.copy(W0).multiplyScalar(o).addScaledVector(W1, Math.sqrt(1 - o * o));
      } else P7.set(tx * sx, -0.9, tz * sx).addScaledVector(V.set(n.x, 0, n.z), 0.7); // elbows out and down
      bend(bone[a], bone[f], b, P3.copy(l.at), 1, P7, l.side, 9 * dt);
      b.parent.getWorldQuaternion(q1); b.quaternion.copy(q1.invert().multiply(q3));
    });
    wasGrip = true;
  }
  return rig;
}
const impact = k => clamp((k * T.dive - T.softFall) / (T.hardFall - T.softFall), 0, 1); // how bad a hard landing was: 0 at softFall, 1 from hardFall on
const LOOK = [['spine', 0.12], ['chest', 0.2], ['neck', 0.26], ['head', 0.42]]; // share of the turn towards the view that each takes
const SIDES = ['L', 'R'], lineOf = (body, i) => !body.pinCount ? null : body.hand === i ? body.last(body) : body.mate.on && body.mate.hand === i ? body.last(body.mate) : null; // what launcher i pulls on
const P0 = new THREE.Vector3(), P1 = new THREE.Vector3(), P2 = new THREE.Vector3(), P3 = new THREE.Vector3(), P4 = new THREE.Vector3(), P5 = new THREE.Vector3(), P6 = new THREE.Vector3(), P7 = new THREE.Vector3(), V0 = new THREE.Vector3(), X0 = new THREE.Vector3(), W0 = new THREE.Vector3(), W1 = new THREE.Vector3(), W2 = new THREE.Vector3(), q3 = new THREE.Quaternion(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();
const swayTo = (b, tip, dir, most) => { if (!b || !tip) return; b.getWorldPosition(P0); tip.getWorldPosition(P1).sub(P0).normalize(); q0.setFromUnitVectors(P1, dir); const a = 2 * Math.acos(clamp(q0.w, -1, 1)); if (a > most) q0.slerp(q1.identity(), 1 - most / a); b.parent.getWorldQuaternion(q1); b.quaternion.premultiply(q2.copy(q1).invert().multiply(q0).multiply(q1)); }; // lean a bone towards a direction, by no more than `most` rad
// Two-bone reach: bring the end `h` of upper bone a and lower bone f to `goal`; elbow or knee stays on the side the clip put it.
function bend(a, f, h, goal, k, pole = null, side = null, most = 0) { // pole: which way the joint in the middle should point; it gets there from `side`, where it was, by at most `most` rad
  const s = a.getWorldPosition(P0), e = f.getWorldPosition(P1), l1 = s.distanceTo(e), l2 = e.distanceTo(h.getWorldPosition(P2)), d = V0.copy(goal).sub(s), far = clamp(d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.985); d.normalize();
  X0.copy(e).sub(s); X0.addScaledVector(d, -X0.dot(d)); if (pole) { if (side.lengthSq()) X0.copy(side).addScaledVector(d, -side.dot(d)); X0.normalize(); W0.copy(pole).addScaledVector(d, -pole.dot(d)).normalize(); side.copy(X0.applyAxisAngle(d, clamp(Math.atan2(W1.crossVectors(X0, W0).dot(d), X0.dot(W0)), -most, most))); } if (X0.lengthSq() < 1e-5) X0.set(d.z, 0, -d.x); X0.normalize();
  const along = (l1 * l1 - l2 * l2 + far * far) / (2 * far), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  W0.copy(d).multiplyScalar(along).addScaledVector(X0, out); W1.copy(s).addScaledVector(d, far);
  turn(a, W2.copy(e).sub(s), W0, k); a.updateWorldMatrix(false, true);
  f.getWorldPosition(P1); h.getWorldPosition(P2);
  turn(f, W2.copy(P2).sub(P1), W1.sub(P1), k); f.updateWorldMatrix(false, true);
}
function turn(bone, from, to, k) { // rotate a bone in world space so that `from` points along `to`
  q0.setFromUnitVectors(from.normalize(), to.normalize()); if (k < 1) q0.slerp(q1.identity(), 1 - k);
  bone.parent.getWorldQuaternion(q1); q2.copy(q1).invert().multiply(q0).multiply(q1);
  bone.quaternion.premultiply(q2);
}

// ---- Lines, launchers and clamps, dust, wind: four draws at most -------------------------------------------------------
// A slack line of length L between a and b hangs as a catenary; n points evenly along its length go into `out`.
export function hangLine(out, a, b, L, n) {
  const dx = b.x - a.x, dz = b.z - a.z, v = b.y - a.y, h = Math.max(0.05, Math.hypot(dx, dz)), span = Math.hypot(h, v), r = Math.sqrt(Math.max(0, L * L - v * v)) / h;
  if (L < span * 1.00002) { for (let i = 0; i < n; i++) { const t = i / (n - 1); out[i * 3] = a.x + dx * t; out[i * 3 + 1] = a.y + v * t; out[i * 3 + 2] = a.z + dz * t; } return; }
  let u = r < 3 ? Math.sqrt(6 * (r - 1)) : Math.log(2 * r) + Math.log(Math.log(2 * r)); for (let i = 0; i < 6; i++) u -= (Math.sinh(u) - r * u) / (Math.cosh(u) - r); // sinh(u) / u = r
  const c = h / (2 * u), x0 = h / 2 - c * Math.asinh(v / (2 * c * Math.sinh(u))), s0 = Math.sinh(-x0 / c), y0 = Math.cosh(-x0 / c);
  for (let i = 0; i < n; i++) { const w = Math.asinh(L * i / (n - 1) / c + s0), t = (w * c + x0) / h; out[i * 3] = a.x + dx * t; out[i * 3 + 1] = a.y + c * (Math.cosh(w) - y0); out[i * 3 + 2] = a.z + dz * t; }
}
// Sideways push of a wave that left the hand (s = span) t seconds ago at speed c, and is thrown back upside down at both ends. s: m from the clamp.
export function wave(s, span, t, c, wide) {
  const p = c * t % (2 * span), at = p < span ? span - p : p - span, d = (s - at) / wide;
  return Math.exp(-d * d) * Math.min(1, s / wide, (span - s) / wide) * (p < span ? 1 : -1) * Math.exp(-2.6 * t);
}
const NODES = 26, RIBBON = NODES + 8, DUST = 64, WIND = 48;
function effects(ctx, world, calm) { // calm: reduced motion media query
  const U = ctx.uniforms, group = new THREE.Group(), add = (o, name) => { o.name = name; o.frustumCulled = false; o.layers.set(1); o.visible = false; group.add(o); return o; };
  group.name = 'play'; ctx.scene.add(group);
  const light = 'vec3 lit = uSkyColor * 0.55 + uSunColor * 0.22 + vec3(0.05);', out = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

  // Two white lines in one mesh: ribbons turned to the camera, shaded as round braided rope, never thinner than about a pixel. aLong: metres from the clamp.
  const N2 = RIBBON * 2, line = new Float32Array(N2 * 6), next = new Float32Array(N2 * 6), long = new Float32Array(N2 * 2), cg = new THREE.BufferGeometry(), dyn = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
  cg.setAttribute('position', dyn(line, 3)); cg.setAttribute('aNext', dyn(next, 3)); cg.setAttribute('aLong', dyn(long, 1));
  cg.setAttribute('aSide', new THREE.BufferAttribute(Float32Array.from({ length: N2 * 2 }, (_, i) => i % 2 ? 1 : -1), 1));
  cg.setIndex([0, 1].flatMap(l => Array.from({ length: RIBBON - 1 }, (_, i) => [0, 1, 2, 1, 3, 2].map(k => (l * RIBBON + i) * 2 + k)).flat()));
  const uPx = { value: 0.001 };
  const cable = add(new THREE.Mesh(cg, new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { ...U, uPx },
    vertexShader: `attribute vec3 aNext; attribute float aSide, aLong; uniform float uPx; varying float vAcross, vLong, vFine;
      void main() { vec3 at = (modelMatrix * vec4(position, 1.0)).xyz, V = at - cameraPosition; float d = length(V); vec3 s = cross(aNext, V); s /= max(length(s), 1e-4);
        vAcross = aSide; vLong = aLong; vFine = smoothstep(0.012, 0.004, d * uPx * 2.0); gl_Position = projectionMatrix * viewMatrix * vec4(at + s * aSide * max(0.0125, d * uPx * 0.8), 1.0); }`,
    fragmentShader: `uniform vec3 uSkyColor, uSunColor; uniform float uNight; varying float vAcross, vLong, vFine;
      void main() { ${light} float r = sqrt(max(0.0, 1.0 - vAcross * vAcross)), w = asin(clamp(vAcross, -1.0, 1.0));
        float twist = 0.5 + 0.5 * sin(vLong * 105.0 + w * 1.6), sheen = r * r * r * r;
        vec3 c = vec3(1.0 - exp(-1.3 * dot(lit, vec3(0.3, 0.5, 0.2)))) * (0.62 + 0.5 * r + 0.25 * sheen) * (1.0 - 0.3 * twist * vFine);
        gl_FragColor = vec4(max(c * 0.95, vec3(0.42, 0.44, 0.47) * uNight * (0.6 + 0.4 * r)), 1.0); ${out} }` })), 'cable');

  // All the metal is one box, drawn many times: for each hand a launcher (grip bar, two sides, reel case, muzzle) and a clamp (body, two jaws).
  const bevel = new THREE.CylinderGeometry(0.5, 0.62, 1, 4, 1).rotateY(Math.PI / 4).scale(1.2, 1, 1.2), metal = add(new THREE.InstancedMesh(bevel, new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.4 }), 16), 'launchers');
  const PARTS = [[0, 0, 0, 0.034, 0.12, 0.034, 1], [0.064, 0.05, 0, 0.018, 0.12, 0.03, 0], [-0.064, 0.05, 0, 0.018, 0.12, 0.03, 0], [0, 0.112, 0, 0.13, 0.05, 0.06, 0], [0, 0.145, 0, 0.034, 0.04, 0.034, 1]]; // x, y, z, size, dark
  const M4 = new THREE.Matrix4(), PV = new THREE.Vector3(), SV = new THREE.Vector3(), QV = new THREE.Quaternion(), QT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2), Z = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < 16; i++) metal.setColorAt(i, new THREE.Color(i < 10 ? (PARTS[i % 5][6] ? 0x1d2126 : 0xa9afb6) : (i - 10) % 3 ? 0xc4c9ce : 0x3a4048));
  const box = (i, at, q, x, y, z, w, h, d, spin = null) => { SV.set(w, h, d); PV.set(x, y, z).applyQuaternion(q).add(at); QV.copy(q); if (spin) QV.multiply(spin); metal.setMatrixAt(i, M4.compose(PV, QV, SV)); };

  // Dust: a ring of points per event; all motion in the shader. particles.js does water and snow.
  const at = new Float32Array(DUST * 4).fill(-99), kick = new Float32Array(DUST * 4), dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3), 3)); dg.setAttribute('aAt', dyn(at, 4)); dg.setAttribute('aKick', dyn(kick, 4));
  const uH = { value: 900 };
  const dust = add(new THREE.Points(dg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...U, uH },
    vertexShader: `attribute vec4 aAt, aKick; uniform float uTime, uH; varying float vA, vSun, vLow, vTall, vSeed;
      void main() { float t = uTime - aAt.w, life = clamp(t / 0.9, 0.0, 1.0); vSun = mod(aKick.w, 2.0); float rise = floor(aKick.w * 0.5) * 0.05, go = 1.0 - exp(-t * 3.5); // rise: of the ground, over the whole way
      vSeed = aKick.x * 7.3 + aKick.z * 3.1;
        vec3 p = aAt.xyz + aKick.xyz * go / 3.5 + vec3(0.0, rise * go, 0.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; vA = (1.0 - life) * (1.0 - life) * step(0.0, t) * step(life, 0.999);
        float wide = 0.24 + life * 0.46, px = min(140.0, uH * projectionMatrix[1][1] * wide / -mv.z * 0.5); vLow = p.y - aAt.y - rise * go + 0.08; vTall = wide * viewMatrix[1][1]; // height of the middle over the ground, and of the whole
        gl_PointSize = vA > 0.0 ? px : 0.0; }`,
    fragmentShader: `uniform vec3 uSkyColor, uSunColor, uSunDir; varying float vA, vSun, vLow, vTall, vSeed; ${ctx.noiseGLSL}
      void main() { vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0, n = noise2(q * 5.0 + vSeed) * 0.65 + noise2(q * 11.0 - vSeed) * 0.35;
        float day = smoothstep(-0.1, 0.25, uSunDir.y); vec3 lit = mix(vec3(dot(uSkyColor, vec3(0.2, 0.7, 0.1))), uSkyColor, 0.2) * 2.6 + uSunColor * 0.12 * vSun * day + vec3(0.03); // the whole sky lights it, and that is much paler than the blue overhead
        // ponytail: soft against the ground by height, along a straight slope; walls are kept off when it is thrown up (puff); the scene's depth cannot be read while it is being drawn.
        float soft = smoothstep(0.0, 0.12, vLow - q.y * vTall), cloud = smoothstep(1.0, 0.0, r + (n - 0.5) * 0.7) * smoothstep(1.0, 0.8, r);
        float a = vA * 0.62 * cloud * soft; if (a < 0.003) discard;
        gl_FragColor = vec4(lit * vec3(0.8, 0.75, 0.68), a); ${out} }` })), 'dust');
  dust.renderOrder = 6;

  // Where a jump will land: a soft ring on the roof.
  const spot = add(new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { ...U, uA: { value: 0 } },
    vertexShader: 'varying vec2 vAt; void main() { vAt = position.xz / 0.75; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uA, uNight; varying vec2 vAt; void main() { float r = length(vAt), a = smoothstep(0.55, 0.72, r) * smoothstep(0.95, 0.78, r) * uA * (1.0 - 0.45 * uNight); if (a < 0.004) discard; gl_FragColor = vec4(vec3(0.92, 0.95, 1.0), a); ${out} }` })), 'landing');
  spot.renderOrder = 6;

  // Wind: short streaks in a box round the camera, standing still in the world, drawn out along our speed.
  const r = ctx.rng('wind'), wg = new THREE.InstancedBufferGeometry(); wg.instanceCount = WIND;
  wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3)); wg.setIndex([0, 1, 2, 1, 3, 2]); // x: across, y: along
  wg.setAttribute('aAtom', new THREE.InstancedBufferAttribute(Float32Array.from({ length: WIND * 3 }, r), 3));
  const uVel = { value: new THREE.Vector3() }, uGale = { value: 0 };
  const wind = add(new THREE.Mesh(wg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...U, uVel, uGale, uPx },
    vertexShader: `attribute vec3 aAtom; uniform vec3 uVel; uniform float uPx; varying float vA; varying vec2 vAt;
      void main() { vec3 box = vec3(22.0), p = (fract(aAtom + 0.5 - cameraPosition / box) - 0.5) * box, q = p + uVel * 0.04 * position.y; float d = length(p); vec3 s = cross(uVel, q);
        vAt = position.xy; vA = smoothstep(3.0, 6.0, d) * smoothstep(11.0, 7.0, d); gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + q + s / max(length(s), 1e-3) * position.x * max(0.004, d * uPx), 1.0); }`,
    fragmentShader: `uniform vec3 uSkyColor, uSunColor; uniform float uGale; varying float vA; varying vec2 vAt; void main() { ${light} gl_FragColor = vec4(lit + 0.1, vA * uGale * (1.0 - vAt.x * vAt.x) * vAt.y * (1.0 - vAt.y) * 4.0); ${out} }` })), 'wind');
  wind.renderOrder = 7;

  // Visible line between the last bend and the launcher. It only follows the physics, never feeds back.
  const T1 = new THREE.Vector3(), T2 = new THREE.Vector3(), QJ = new THREE.Quaternion(), tips = [0, 1].map(() => Object.assign(new THREE.Vector3(), { grip: new THREE.Vector3(), turn: new THREE.Quaternion(), out: false }));
  let dustAt = 0, dustUntil = -1;
  const lines = [0, 1].map(hand => makeLine(hand));
  const fx = {
    tips,
    hide() { for (const l of lines) l.clear(); for (const c of group.children) c.visible = false; },
    mark(at) { const a = spot.material.uniforms.uA, on = at?.on && at.time > 0.12; a.value += ((on ? 0.6 : 0) - a.value) * 0.25; spot.visible = a.value > 0.02; if (on) spot.position.set(at.x, at.y + 0.04, at.z); },
    puff(x, y, z, size) {
      if (calm.matches || !size) return;
      const S = ctx.lightDir, sun = S && world.ray(x, y + 1, z, x + S.x * 300, y + 1 + S.y * 300, z + S.z * 300) <= 1 ? 0 : 1; // 0: in the shade
      const count = Math.round(size < 0.2 ? 3 : 6 + 14 * Math.min(1, size)), t = U.uTime.value; dustUntil = t + 1;
      for (let i = 0; i < count; i++) { const j = dustAt++ % DUST * 4, e = i / count * 6.283 + dustAt, cx = Math.cos(e), cz = Math.sin(e), far = (1.5 + 2.5 * ((i * 0.618) % 1)) * (0.5 + size) / 3.5, hit = world.ray(x, y + 0.4, z, x + cx * (far + 0.35), y + 0.4, z + cz * (far + 0.35)), go = Math.max(0, Math.min(far, hit * (far + 0.35) - 0.35)), s = go * 3.5; // stops where the cloud would touch a wall
        const g = world.floor(x + cx * go, z + cz * go, y + 0.6), rise = Math.abs(g - y) < 1.2 ? g - y : 0; at.set([x, y + 0.08, z, t], j); kick.set([cx * s, 0.9 * (0.4 + (i * 0.37) % 1), cz * s, 2 * Math.round(rise * 20) + sun], j); }
      dg.attributes.aAt.needsUpdate = dg.attributes.aKick.needsUpdate = true;
    },
    update(dt, body, rig) {
      const cam = ctx.camera, h = ctx.renderer.domElement.height || 900; uH.value = h; uPx.value = 2 * Math.tan(cam.fov * Math.PI / 360) / h;
      let any = false;
      for (const l of lines) any = l.update(dt, body) || any;
      cable.visible = any; if (any) for (const k of ['position', 'aNext', 'aLong']) cg.attributes[k].needsUpdate = true;
      tips.forEach((t, i) => PARTS.forEach(([x, y, z, w, hh, d], k) => box(i * 5 + k, t.grip, t.turn, x, y, z, tips.own || rig.hidden ? 0 : w, hh, d, k === 0 ? QT : null)));
      metal.visible = true; metal.instanceMatrix.needsUpdate = true;
      dust.visible = U.uTime.value < dustUntil;
      const sp = Math.hypot(body.v.x, body.v.y, body.v.z), gale = calm.matches || body.state === 'hoist' ? 0 : smoothstep(sp, 24, 50) * 0.32;
      uGale.value += (gale - uGale.value) * ease(4, dt); wind.visible = uGale.value > 0.01; uVel.value.set(body.v.x, body.v.y, body.v.z);
    },
  };
  function makeLine(hand) {
    const n = new Float64Array(NODES * 3), o = new Float64Array(NODES * 3), a = new THREE.Vector3(), lt = new THREE.Vector3(), tip = tips[hand], base = hand * RIBBON, head = new THREE.Quaternion(), way = new THREE.Vector3();
    let fly = 0, mode = 0, age = 0, rest = 0, id = 0, jaw = 0, slack = 0, tight = false, hit = 9, size = 0, fall = 0; // mode: 0 none, 1 out, 2 let go; hit: s since it came tight; size: m of the wave it made
    // The physics keep the line to the middle of the body clear, not the one to the hand: where that is cut off, one contact point on the clear one.
    const sees = (p, q) => world.ray(p.x, p.y, p.z, q.x, q.y, q.z) > 1, C = new THREE.Vector3(), K = new THREE.Vector3(), E = new THREE.Vector3();
    function corner(from, body) { C.set(body.p.x, body.p.y + T.centre, body.p.z); for (const t of [0.95, 0.9, 0.8, 0.7, 0.55, 0.4, 0.2]) if (sees(from, K.lerpVectors(from, C, t)) && sees(K, tip)) return true;
      if (!sees(from, tip) && world.corner(world.hit, from, tip.x, tip.y, tip.z) && sees(K.set(world.px, world.py, world.pz), tip)) return true;
      K.copy(C); return sees(from, C); } // else by way of the body, which the physics keep clear
    function clearOfWalls(body, f) { // f: how much of the way the clamp has done
      const put = (i, p, q, t) => { n[i * 3] = p.x + (q.x - p.x) * t; n[i * 3 + 1] = p.y + (q.y - p.y) * t; n[i * 3 + 2] = p.z + (q.z - p.z) * t; }, last = NODES - 1;
      if (sees(E, tip)) { // straight is fine; a curve that is not becomes straight
        if (slack > 0.01 || hit < 1.6) for (let i = 0; i < last; i += 3) { const k = i * 3, e = Math.min(last, i + 3) * 3; if (world.ray(n[k], n[k + 1], n[k + 2], n[e], n[e + 1], n[e + 2]) <= 1) { slack = 0; hit = 9; for (let j = 0; j <= last; j++) put(j, a, tip, j / last); break; } }
      } else if (corner(E, body)) { const l1 = E.distanceTo(K), l2 = K.distanceTo(tip), all = (l1 + l2) * f; for (let i = 0; i <= last; i++) { const d = all * (1 - i / last); if (d > l2) put(i, K, E, (d - l2) / l1); else put(i, tip, K, d / l2); } }
    }
    // Held: a catenary for what is slack, plus the wave that ran through it when it came tight.
    function held(dt, span, loose, taut, body) {
      slack += (loose - slack) * ease(taut ? 40 : 12, dt); hit += dt;
      if (taut && !tight) { size = calm.matches ? 0 : clamp(0.1 + fall * 0.012, 0.1, 0.5); hit = 0; } // the harder the fall into it, the bigger
      tight = taut; if (!taut) fall = Math.hypot(body.v.x, body.v.y, body.v.z);
      o.set(n); hangLine(n, a, tip, span + slack, NODES);
      if (hit < 1.6 && span > 1) {
        const c = Math.max(70, span * 3.2), wide = Math.max(2, span * 0.09); way.subVectors(tip, a).normalize(); T1.crossVectors(way, Y); if (T1.lengthSq() < 0.01) T1.set(1, 0, 0); T1.normalize(); T2.crossVectors(T1, way);
        for (let i = 1; i < NODES - 1; i++) { const w = size * wave(i / (NODES - 1) * span, span, hit, c, wide); n[i * 3] += (T1.x * 0.8 + T2.x * 0.6) * w; n[i * 3 + 1] += (T1.y * 0.8 + T2.y * 0.6) * w; n[i * 3 + 2] += (T1.z * 0.8 + T2.z * 0.6) * w; }
      }
    }
    // Let go: a light Verlet chain, drawn back into the launcher.
    function chain(dt) {
      if (dt > 0) {
        const g = 9.8 * dt * dt * 0.5, keep = Math.pow(0.2, dt);
        for (let i = 0; i < NODES; i++) {
          const t = i / (NODES - 1), j = i * 3;
          for (let k = 0; k < 3; k++) {
            const ride = (tip.getComponent(k) - lt.getComponent(k)) * t; // carried along with the hand
            const v = (n[j + k] - o[j + k]) * keep; o[j + k] = n[j + k] + ride; n[j + k] += ride + v - (k === 1 ? g : 0);
          }
        }
      }
      const s = rest / (NODES - 1), end = (NODES - 1) * 3;
      for (let it = 0; it < 14; it++) {
        n[end] = tip.x; n[end + 1] = tip.y; n[end + 2] = tip.z;
        for (let q = 0; q < NODES - 1; q++) {
          const i = (NODES - 2 - q) * 3, dx = n[i + 3] - n[i], dy = n[i + 4] - n[i + 1], dz = n[i + 5] - n[i + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
          if (d <= s) continue; // rope pulls, it does not push
          const w0 = i + 3 === end ? 1 : 0.5, w1 = i + 3 === end ? 0 : 1 - w0, c = (d - s) / d;
          n[i] += dx * c * w0; n[i + 1] += dy * c * w0; n[i + 2] += dz * c * w0; n[i + 3] -= dx * c * w1; n[i + 4] -= dy * c * w1; n[i + 5] -= dz * c * w1;
        }
      }
      n[end] = tip.x; n[end + 1] = tip.y; n[end + 2] = tip.z;
    }
    function ribbon(pins, bends) {
      const lead = pins ? Math.min(bends - 1, RIBBON - NODES) : 0; let c = 0, far = 0;
      const put = (x, y, z) => { const j = (base + c) * 6; if (c) far += Math.hypot(x - line[j - 6], y - line[j - 5], z - line[j - 4]); for (let s = 0; s < 2; s++) { line[j + s * 3] = x; line[j + s * 3 + 1] = y; line[j + s * 3 + 2] = z; long[(base + c) * 2 + s] = far; } c++; };
      for (let i = 0; i < lead; i++) put(pins[i].x, pins[i].y, pins[i].z);
      for (let i = 0; i < NODES; i++) put(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]);
      while (c < RIBBON) put(tip.x, tip.y, tip.z);
      for (let i = 0; i < RIBBON; i++) { const p = Math.min(i, lead + NODES - 2), e = Math.max(0, p - 1); for (let k = 0; k < 3; k++) next[(base + i) * 6 + k] = next[(base + i) * 6 + 3 + k] = line[(base + p + 1) * 6 + k] - line[(base + e) * 6 + k]; }
    }
    const blank = () => { line.fill(0, base * 6, (base + RIBBON) * 6); next.fill(0, base * 6, (base + RIBBON) * 6); for (let k = 0; k < 3; k++) metal.setMatrixAt(10 + hand * 3 + k, M4.makeScale(0, 0, 0)); };
    return {
      clear() { mode = id = 0; blank(); },
      update(dt, body) {
        const l = !body.pinCount ? null : body.hand === hand ? body : body.mate.on && body.mate.hand === hand ? body.mate : null, now = l ? l.id : 0, bends = l ? l.pinCount : 1;
        if (now && now !== id) { mode = 1; age = slack = fall = 0; hit = 9; tight = false; }
        if (!now && mode === 1) { mode = 2; age = 0; for (let i = 0; i < 3; i++) o[i] = n[i]; }
        id = now; age += dt;
        if (mode === 1) {
          const p = l.pins[bends - 1], f = Math.min(1, age / l.fly); fly = l.fly; E.copy(a.set(p.x, p.y, p.z));
          if (f < 1 && bends === 1) a.lerpVectors(tip, a, 0.15 + 0.85 * f); // the clamp is still on its way
          const span = a.distanceTo(tip), taut = l.taut && f === 1; let used = 0; for (let i = 1; i < bends; i++) used += Math.hypot(l.pins[i].x - l.pins[i - 1].x, l.pins[i].y - l.pins[i - 1].y, l.pins[i].z - l.pins[i - 1].z);
          held(dt, span, taut || f < 1 ? 0 : clamp(l.cable - used - span, 0, span * 0.25), taut, body); clearOfWalls(body, bends > 1 ? 1 : 0.15 + 0.85 * f); rest = span;
        } else if (mode === 2) { rest = Math.max(0, rest - 95 * dt); if (age > 0.7 || rest < 0.6) mode = 0; }
        if (!mode) { lt.copy(tip); blank(); return false; }
        if (mode === 2) chain(dt); ribbon(mode === 1 ? l.pins : null, bends); lt.copy(tip);
        // Clamp head: jaws open in flight, snap shut on the ledge, open again when it lets go.
        const j = base * 6; T1.set(line[j], line[j + 1], line[j + 2]); way.set(line[j] - line[j + 6], line[j + 1] - line[j + 7], line[j + 2] - line[j + 8]); if (way.lengthSq() > 1e-8) head.setFromUnitVectors(Y, way.normalize());
        jaw = mode === 1 && age > fly ? Math.max(0.06, 0.75 - (age - fly) * 14) : 0.75; const i = 10 + hand * 3, s = Math.sin(jaw) * 0.09, c = Math.cos(jaw) * 0.09;
        box(i, T1, head, 0, -0.08, 0, 0.13, 0.13, 0.11);
        box(i + 1, T1, head, 0.05 + s, -0.02 + c, 0, 0.055, 0.2, 0.09, QJ.setFromAxisAngle(Z, -jaw)); box(i + 2, T1, head, -0.05 - s, -0.02 + c, 0, 0.055, 0.2, 0.09, QJ.setFromAxisAngle(Z, jaw));
        return true;
      },
    };
  }
  return fx;
}
