import * as THREE from 'three';
import * as env from './env.js';
import * as cameraRig from './camera.js';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const vec = s => new THREE.Vector3(...s.split(',').map(Number));

// Deterministic random stream from any string or number.
function rng(seed) {
  let h = 1779033703;
  for (const c of String(seed)) { h = Math.imul(h ^ c.charCodeAt(0), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// In the order of installation. Bloom comes after all that add to ctx.postPasses, then quality.js, which switches them.
const INSTALL = ['shadows', 'streets', 'world', 'crossings', 'avatar', 'player', 'park', 'foliage', 'trains', 'underground', 'tubes', 'golden', 'bluehour', 'clouds', 'particles', 'lightning', 'reflection', 'ssr', 'rays', 'taa', 'ao', 'sound', 'props', 'crowd', 'screens', 'drive', 'minimap', 'bigmap', 'credits', 'ride', 'bus', 'cab', 'photo', 'trials', 'landmarks', 'bloom', 'quality'];
const NAMES = ['noise', 'windows', 'seasons', 'times', 'aerial', ...INSTALL];

const QUALITY = +(query.get('quality') ?? (matchMedia('(pointer: coarse)').matches ? 0 : 1));

async function start() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: !QUALITY, powerPreference: 'high-performance' }); // otherwise the last pass fills the canvas with one triangle
    const x = renderer.getContext().getExtension('WEBGL_provoking_vertex'); x?.provokingVertexWEBGL(x.FIRST_VERTEX_CONVENTION_WEBGL); // `flat` values from the first corner, as Metal has it: or else Chrome keeps a turned copy of the indices of every draw, 340 MB after a flight
  } catch {
    $('msg').textContent = 'Gridlight needs WebGL, which is turned off or not supported in this browser.';
    return;
  }

  // One broken module logs an error; the rest still runs.
  const mods = {}; let loaded = 0;
  await Promise.all(NAMES.map(async n => {
    try { mods[n] = await import(`./${n}.js`); } catch (e) { console.error(`[${n}.js] load:`, e); }
    $('msg').textContent = `Building the city… ${Math.round(++loaded / NAMES.length * 100)}%`;
  }));
  let who = ''; const LIVE = /^(seasons|env|world|avatar|player|golden|bluehour|aerial|clouds|particles|rays|taa|sound|minimap|bigmap|photo|quality)$/; // the pause menu shows its sky; the rest stands still, see `frame`
  const run = (name, fn, ...args) => {
    who = fn === 'install' ? name : ''; try { return mods[name]?.[fn](...args); } catch (e) { console.error(`[${name}.js] ${fn}:`, e); } finally { who = ''; }
  };

  const u = value => ({ value });
  const color = () => u(new THREE.Color());
  const updates = [], skyFilters = [], listeners = [];
  const ctx = window.__ctx = {
    THREE, renderer, rng,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(55, 1, 0.8, 7000),
    quality: QUALITY,
    uniforms: {
      uTime: u(0), uNight: u(0), uGolden: u(0), uBlue: u(0),
      uSunDir: u(new THREE.Vector3(0, 1, 0)), uSunColor: color(), uSkyColor: color(), uHorizonColor: color(),
      uSeason: u(new THREE.Vector4(0, 1, 0, 0)), uWet: u(0), uPuddle: u(0), uSnow: u(0), uRain: u(0), uSnowfall: u(0),
      uCloud: u(0), uWind: u(new THREE.Vector2(2, 1)), uFlash: u(0),
    },
    mirror: { uMirror: u(null), uMirrorMatrix: u(new THREE.Matrix4()), uMirrorOn: u(0) },
    hour: +(query.get('hour') ?? 18.3),
    season: query.get('season') ?? 'summer',
    weather: query.get('weather') ?? 'clear',
    setSeason(s) { ctx.season = s; },
    setWeather(w) { ctx.weather = w; },
    tiers: [], cars: [], postPasses: [],
    noiseGLSL: mods.noise?.NOISE_GLSL ?? '',
    windowsGLSL: mods.windows?.WINDOWS_GLSL
      ?? 'vec3 windowInterior(vec2 p, vec2 cell, vec2 sizeM, vec3 viewT, float seed, float dist, out float lit){ lit=0.; return vec3(.03); }',
    keyframes: { ...mods.times, golden: mods.golden?.golden, dusk: mods.bluehour?.blue },
    onUpdate: fn => { fn.live = LIVE.test(who); updates.push(fn); },
    onPlay: fn => listeners.push(fn), // fn(type, strength, x, y, z, info): what the hero just did, see PLAN.md
    play: (...e) => { for (const fn of listeners) try { fn(...e); } catch (err) { console.error('onPlay:', err); } },
    skyFilters, onSky: fn => skyFilters.push(fn),
    render: () => renderer.render(ctx.scene, ctx.camera),
    resize: null, // bloom.js may set (w, h, dpr) => {}
  };
  ctx.camera.layers.enable(1); // layer 1: seen by the viewer, left out of the mirror

  run('aerial', 'patch', THREE, ctx.uniforms); // before any material exists
  run('world', 'prepare', ctx);
  run('screens', 'prepare', ctx);

  cameraRig.install(ctx, $('view'));
  run('seasons', 'install', ctx); // eases uniforms before env reads them
  who = 'env'; env.install(ctx); who = '';
  // For modules that come later: a thing, its name, or a list of them. Show it when the promise is kept. Can be asked for at any time; it waits for `start`.
  let opened, guests = 0; const open = new Promise(r => { opened = r; }); // guests: the hero screen waits for one, so it goes before the rest
  ctx.warm = async root => {
    if (query.has('shot')) return;
    await open; guests++;
    try {
      for (const r of [root ?? []].flat().map(r => ctx.scene.getObjectByName(r) ?? r)) {
        rehearse(() => draw(things(r)));
        for (const o of things(r)) { draw([o]); free(o); if (dim.size && o.layers.test(seen.layers)) dim.add(o); else if (o.layers.test(seen.layers)) draw([o], true); if (!ctx.sceneTarget) ctx.render(); await tick(); }
      }
    } catch (e) { console.error('warm-up:', e); }
    guests--;
  };
  for (const n of INSTALL) run(n, 'install', ctx);

  renderer.info.autoReset = false; // count every pass of a frame
  let maxDpr = 1.5, seenDpr = 0;
  const sharpness = () => Math.min(devicePixelRatio, maxDpr), size = () => ctx.resize?.(innerWidth || 1, innerHeight || 1, sharpness());
  renderer.getDrawingBufferSize = v => v.set(innerWidth || 1, innerHeight || 1).multiplyScalar(sharpness()).floor(); // of the picture; the canvas may be finer
  const resize = () => {
    seenDpr = devicePixelRatio;
    const w = innerWidth || 1, h = innerHeight || 1;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.setSize(w, h, false);
    ctx.camera.aspect = w / h;
    ctx.camera.updateProjectionMatrix();
    size();
  };
  // For quality.js. The canvas keeps its size: a new one waits for all drawing before it, 150 ms and more just when frames are slow. The last pass scales the picture up
  ctx.sharp = v => { const old = sharpness(); maxDpr = v; if (sharpness() !== old) size(); };
  addEventListener('resize', resize);
  resize();

  let t = 0;
  const broken = new Map(); // update -> { n: times it threw, at: when it may run again }: after 0.5, 2 and 8 s, then never; a minute without an error clears it
  ctx.frame = dt => {
    const stop = ctx.player?.paused; if (!stop) t += dt; // paused: trains, cars, people, races and the water wait
    ctx.uniforms.uTime.value = t;
    renderer.info.reset(); const now = performance.now();
    for (const fn of updates) {
      const b = broken.get(fn); if (b?.at > now) continue;
      try { fn(stop && !fn.live ? 1e-6 : dt, t, ctx); } catch (e) { const n = b && now - b.at < 6e4 ? b.n + 1 : 1; broken.set(fn, { n, at: now + ([500, 2000, 8000][n - 1] ?? Infinity) }); if (n === 1) console.error('update failed, three more tries:', e); }
    }
    ctx.render();
  };

  // A pipeline is made at the first draw of a shader: 5 to 500 ms each, one after the other, and no picture meanwhile. So everything is drawn once
  // before it may be seen, hidden, into the picture's target, the shadows and the mirror. `start` draws all that the first minutes of play can meet.
  // What LATE names, unless in view at the start, and the mirror are held back and follow in `later`, one material at a time, while a menu is open or
  // the camera rests, what is wanted by then first. Whoever never rests gets what is missing (not the mirror) on the move, see `hurry`.
  const held = new Map(), dim = new Set(); // not drawn yet: things with their layers, and things the mirror has still to draw. Until then it stays off
  const seen = ctx.camera.clone(); seen.layers.set(0); for (const l of [2, 3, 4]) seen.layers.enable(l); // all that reflection.js may show
  const things = root => { const list = []; root.traverse(o => { if (o.material) list.push(o); }); return list; };
  const wanted = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return o.count !== 0 && o.geometry.instanceCount !== 0 && (!o.frustumCulled || view.setFromProjectionMatrix(sight.multiplyMatrices(ctx.camera.projectionMatrix, ctx.camera.matrixWorldInverse)).intersectsObject(o)); }, view = new THREE.Frustum(), sight = new THREE.Matrix4();
  const LATE = /^(rain|splashes|drips|snow|autumn leaves|spring petals|footprints|kicked up|lightning|breath|afterglow|shed leaves|park |bed |train |ferry|tunnel haze|waypoint)/;
  const missing = () => { for (const o of held.keys()) if (wanted(o)) return true; return false; };
  const free = o => { if (held.has(o)) { o.layers.mask |= held.get(o); held.delete(o); } };
  const rehearse = fn => { // shaders of everything that `fn` draws, depth and passes too, are compiled side by side, not one after the other as they are drawn
    const { renderBufferDirect } = renderer, asked = [], shade = Object.create(ctx.scene, { fog: { value: null }, environment: { value: null } }); // three draws shadows without either
    renderer.renderBufferDirect = (camera, scene, geometry, material, object) => asked.push([camera, scene ?? shade, Object.create(object, { material: { value: material } }), renderer.getRenderTarget()]);
    try { fn?.(); } finally { renderer.renderBufferDirect = renderBufferDirect; }
    for (const [camera, scene, object, target] of asked) { renderer.setRenderTarget(target); renderer.compile({ traverse: f => f(object), traverseVisible() {} }, camera, scene); }
    renderer.setRenderTarget(null);
  };
  const draw = (list, mirror) => {
    const { scene, camera, mirror: M, mirrorTarget } = ctx, target = ctx.sceneTarget ?? null, now = new Set(list), was = [], { uMirror, uMirrorOn } = M, on = [uMirror.value, uMirrorOn.value];
    scene.traverse(o => {
      if (o.isLight || o === camera) return;
      const g = o.geometry?.isInstancedBufferGeometry && o.geometry; was.push([o, o.visible, o.frustumCulled, o.layers.mask, o.count, g, g?.instanceCount]);
      if (!now.has(o)) { o.layers.mask = 0; if (o.children.length) o.visible = true; return; }
      o.layers.mask |= held.get(o) ?? 0; o.visible = true; o.frustumCulled = false; if (o.isInstancedMesh) o.count ||= 1; if (g) g.instanceCount ||= 1;
    });
    try {
      if (!mirror) { if (ctx.sun) ctx.sun.shadow.needsUpdate = true; renderer.setRenderTarget(target); renderer.render(scene, camera); }
      else if (mirrorTarget) { if (ctx.sun) ctx.sun.shadow.needsUpdate = false; uMirror.value = null; uMirrorOn.value = 0; renderer.setRenderTarget(mirrorTarget); renderer.render(scene, seen); }
    } finally {
      renderer.setRenderTarget(null); [uMirror.value, uMirrorOn.value] = on;
      for (const [o, visible, frustumCulled, mask, count, g, n] of was) { Object.assign(o, { visible, frustumCulled }); o.layers.mask = mask; if (count !== undefined) o.count = count; if (g) g.instanceCount = n; }
      if (ctx.sun) ctx.sun.shadow.needsUpdate = true; // the shadows of everything again
    }
  };
  const tick = () => new Promise(r => setTimeout(r));
  let all = [];
  const start = async tell => {
    const t0 = performance.now(); ctx.scene.updateMatrixWorld();
    try {
      const first = (all = things(ctx.scene)).filter(o => !LATE.test(o.name) || wanted(o)), gl = renderer.getContext(), done = [];
      for (const o of all) { if (o.layers.test(seen.layers)) dim.add(o); if (!first.includes(o)) { held.set(o, o.layers.mask); o.layers.mask = 0; } }
      ctx.quiet = dim.size > 0;
      const passes = ctx.renderAll ?? ctx.render; rehearse(() => { draw(first); passes(); });
      for (const p of renderer.info.programs) p.getUniforms(); // asked now: later the answer would wait for all drawing before it. So everything is ordered at once, and heroes load while the graphics process works
      await new Promise(r => setTimeout(r, 50)); // the canvas is shown now: later that would wait for all drawing too, and stop the page
      for (let i = 0; i < first.length; i += 4) { draw(first.slice(i, i + 4)); done.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); }
      passes(); done.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); gl.flush();
      for (const [i, f] of done.entries()) { while (gl.getSyncParameter(f, gl.SYNC_STATUS) === gl.UNSIGNALED) await tick(); gl.deleteSync(f); tell((i + 1) / done.length); } // clientWaitSync would stop the page
    } catch (e) { console.error('warm-up:', e); }
    ctx.warmed = [performance.now() - t0, renderer.info.programs.length]; // for check-load.mjs
  };
  ctx.unready = () => held.size + dim.size;
  let ordered = null, asked = false; // the last order's mark in the graphics queue
  const later = move => { // move: on the move, small things only
    const gl = renderer.getContext(); if (guests && $('hero').open || ordered && gl.getSyncParameter(ordered, gl.SYNC_STATUS) === gl.UNSIGNALED) return; // one at a time, or the queue would run on into play
    gl.deleteSync(ordered); ordered = null;
    try {
      if (!asked) { asked = true; rehearse(() => { draw([...held.keys()]); draw([...dim], true); }); ordered = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); return; }
      const wait = [...held.keys()], o = wait.find(wanted) ?? wait[0] ?? [...dim][0], mirror = !held.has(o);
      const now = (mirror ? [...dim] : wait).filter(q => q.material === o.material); draw(now, mirror);
      for (const q of now) if (mirror) dim.delete(q); else free(q);
      ordered = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    } catch (e) { console.error('warm-up:', e); for (const o of [...held.keys()]) free(o); dim.clear(); }
  };
  updates.push(() => { // after all modules
    ctx.quiet = dim.size > 0; if (dim.size) ctx.mirror.uMirrorOn.value = 0;
  });

  setupUI(ctx);
  if (query.has('cam')) ctx.view.place(vec(query.get('cam')), vec(query.get('look') ?? '0,40,0'));
  await ctx.world.begin(k => { $('msg').textContent = `Building the city… ${Math.round(k * 100)}%`; });
  if (!query.has('shot')) {
    const { render } = ctx; ctx.render = () => {}; ctx.quiet = true; ctx.frame(0); ctx.render = render; ctx.quiet = false; // everything in place, nothing drawn yet
    await start(k => { $('msg').textContent = `Turning the lights on… ${Math.round(k * 100)}%. The first visit takes a little longer.`; });
  }
  ctx.frame(0);
  if (!query.has('shot')) for (const o of things(ctx.scene).filter(o => !all.includes(o))) { draw([o]); if (o.layers.test(seen.layers)) dim.add(o); } // made in the first frames, out of others' meshes
  $('msg').hidden = true;
  $('ui').hidden = false;
  if (!query.has('shot') && !query.has('cam') && ctx.player) $('start').hidden = false;
  const still = $('harbour'), away = () => still.remove(); // see index.html
  if (still) { still.className = 'done'; for (const e of ['keydown', 'pointerdown']) addEventListener(e, away, { once: true, capture: true }); still.addEventListener('transitionend', away); }
  ctx.ready = true; opened();

  // Baked textures (tree pictures, height maps) do not survive a lost graphics context: say so and start afresh.
  let lost = false;
  $('view').addEventListener('webglcontextlost', () => {
    lost = true; document.exitPointerLock?.();
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    $('msg').replaceChildren('The graphics stopped. Your hero is saved.', Object.assign(document.createElement('button'), { textContent: 'Reload', onclick: () => location.reload() }));
    $('msg').hidden = false; $('msg').querySelector('button').focus();
  });

  let last = 0, rest = 0, hurry = 0; const pose = new THREE.Matrix4(); // hurry: s that something wanted is missing and nothing rests
  renderer.setAnimationLoop(now => {
    const raw = (now - last) / 1000;
    last = now;
    if (document.hidden || lost) return;
    if (devicePixelRatio !== seenDpr) resize(); // moved to another screen, or zoomed
    const more = ctx.unready() > 0, at = ctx.camera.matrixWorld;
    if (more) { rest = at.elements.every((v, i) => Math.abs(v - pose.elements[i]) < 1e-3) ? rest + 1 : 0; }
    const speed = more ? Math.hypot(...[12, 13, 14].map(i => at.elements[i] - pose.elements[i])) / raw : 0; if (more) pose.copy(at);
    const calm = more && (rest > 30 || ctx.view.mode === 'tour' || !!document.querySelector('dialog[open]')); if (calm) later();
    hurry = more && !calm && missing() ? hurry + raw : 0;
    if (hurry > 5 || hurry > 1 && speed < 5) { later(true); hurry = 1; } // slow: at the top of a swing, on a wall
    ctx.frame(Math.min(raw, 0.05));
    if (query.has('shot') || raw > 0.5 || calm || ctx.still !== undefined) return; // still: photo mode, where a slow picture is fine
    ctx.measure?.(raw); // quality.js
  });
}

function setupUI(ctx) {
  const slider = $('hour'), hint = $('hint'), cam = $('cam'), ui = $('ui');
  const looks = [...document.querySelectorAll('[data-look]')];
  const touch = matchMedia('(pointer: coarse)').matches;
  if (matchMedia('(max-width: 600px), (max-height: 480px)').matches) ui.open = false;
  slider.oninput = () => ctx.setHour(+slider.value, true);
  for (const b of looks) b.onclick = () => ctx.setHour(ctx.looks[b.dataset.look]);
  for (const [id, set] of [['season', 'setSeason'], ['weather', 'setWeather']]) {
    $(id).value = ctx[id];
    $(id).onchange = e => ctx[set](e.target.value);
  }
  // One obvious way in: straight to play with a saved hero, otherwise to the hero screen.
  $('start').onclick = () => ($('play-go').hidden ? $('hero-open') : $('play-go')).click();
  // Each of the ways in moves the camera to the hero at once: not before the houses there are in, 3 s at most (the browser gives the mouse no later than 5 s after a click).
  let held = false;
  addEventListener('click', async e => {
    const b = e.target.closest?.('#start, #play-go, #hero-open'), p = ctx.player?.body?.p; if (!b || !p || !ctx.world) return;
    if (held) { e.stopImmediatePropagation(); return; } if (ctx.world.around(p.x, p.z) || performance.now() < b.dataset.until) return;
    e.stopImmediatePropagation(); held = true; const text = b.textContent, end = performance.now() + 3000; b.textContent = 'One moment…'; ctx.world.want(p.x, p.z, 300);
    while (!ctx.world.around(p.x, p.z) && performance.now() < end) await new Promise(r => setTimeout(r, 50));
    b.textContent = text; held = false; for (const id of ['start', 'play-go', 'hero-open']) $(id).dataset.until = performance.now() + 500; b.click();
  }, true);
  $('view').addEventListener('pointerdown', () => { $('start').hidden = true; }, { once: true });
  cam.onclick = () => ctx.view.setMode(ctx.view.mode === 'tour' ? 'fly' : 'tour');
  // After a mouse click, give the keyboard back to flying. Keyboard users keep their focus.
  ui.addEventListener('click', e => { if (e.detail && e.target.tagName !== 'SELECT') document.activeElement?.blur(); });
  let shown = '';
  ctx.onUpdate(() => {
    const m = Math.round(ctx.hour * 60) % 1440;
    const key = m + ctx.view.mode + ctx.season + ctx.weather;
    if (key === shown) return;
    shown = key;
    const text = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    $('clock').textContent = text;
    slider.setAttribute('aria-valuetext', text);
    if (Math.abs(slider.value - ctx.hour) > 0.04) slider.value = ctx.hour;
    $('season').value = ctx.season;
    $('weather').value = ctx.weather;
    for (const b of looks) b.setAttribute('aria-pressed', Math.abs(ctx.looks[b.dataset.look] - ctx.hour) < 0.05);
    const tour = ctx.view.mode === 'tour';
    cam.setAttribute('aria-pressed', tour);
    hint.textContent = ctx.view.mode === 'play' ? 'Esc opens the menu.' : touch ? 'Drag to look. Two fingers to move.'
      : tour ? 'Drag or press W A S D to fly yourself.' : 'W A S D to fly, E up, Q down, drag to look.';
  });
}

start().catch(e => { console.error(e); $('msg').textContent = 'The city failed to start. See the console.'; });
