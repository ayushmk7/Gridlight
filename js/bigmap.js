// The city map over the whole screen: M, the button at the corner map or Back on a gamepad opens it. North is up. The world goes on behind it, unseen.
// ctx.bigmap = {
//   isOpen, open({ x, z }?), close(),
//   waypoint: { x, z, name } | null            read and set by anyone; the corner map, the pillar of light and this map follow
//   onPick(fn)                                 fn(kind, x, z, name) on a click ('place') or a search result ('road', 'crossing', 'bridge'); return true to keep it from setting the waypoint
//   action('cab' | 'train' | 'bus', fn({ kind, id, x, z, name }) | null)   puts the button for it on the place card
//   layer(name, draw(g, view) | null)          drawn over the city at 10 Hz and while panning; g is in metres, view = { x, z, k, w, h, x0, z0, x1, z1 }, 1 / view.k is one pixel
// }
import { ROT } from './geo.js';
import { AIM, WATER, hit, metres } from './minimap.js';

const MAX = 6, { min, max, hypot, round } = Math; // CSS pixels a metre
const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';

export function install(ctx) {
  const $ = id => document.getElementById(`bigmap${id}`), box = $(''), { THREE } = ctx;
  if (!box) return;
  const canvas = box.querySelector('canvas'), g = canvas.getContext('2d', { alpha: false }), ask = $('-ask'), list = $('-found'), say = $('-say'), away = $('-far'), clear = $('-clear');
  const layers = new Map(), picks = [], view = { x: 0, z: 0, k: 0.45, w: 0, h: 0, phi: 0 }, held = new Set(), fingers = new Map();
  const acts = {}, switches = $('-layers'), STORE = 'gridlight.bigmap', kept = (() => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } })(), keep = o => { Object.assign(kept, o); try { localStorage.setItem(STORE, JSON.stringify(kept)); } catch {} }; // js/realmap.js draws
  let chosen = null, C = 1, S = 0; // chosen: the place on the card, not yet a waypoint; C, S: how the world is turned on the screen
  const turn = phi => { view.phi = phi; C = Math.cos(phi); S = Math.sin(phi); dirty = true; };
  const sx = (x, z) => ((x - view.x) * C - (z - view.z) * S) * view.k + view.w / 2, sy = (x, z) => ((x - view.x) * S + (z - view.z) * C) * view.k + view.h / 2, wx = (px, py) => view.x + ((px - view.w / 2) * C + (py - view.h / 2) * S) / view.k, wz = (px, py) => view.z + ((py - view.h / 2) * C - (px - view.w / 2) * S) / view.k; // metres to pixels and back
  let dirty = true, tick = 0, cross = false, moved = 0, render = null, seen; // cross: the middle is marked while the view is moved without a pointer; render: the city's, kept while the map is open
  turn(kept.grid ? 0 : ROT);
  const api = ctx.bigmap = { get isOpen() { return box.open; }, open, close, waypoint: null, onPick: fn => picks.push(fn), layer(name, draw) { draw ? layers.set(name, draw) : layers.delete(name); toggle(name, !!draw); dirty = true; }, action(kind, fn) { acts[kind] = fn; seen = undefined; dirty = true; } };

  // Where the hero is, or the camera while nobody plays, and which way it faces: 0 is north, clockwise.
  const D = new THREE.Vector3(), here = () => {
    const p = ctx.player; if (ctx.view.mode === 'play' && p?.rig) return { x: p.pos.x, z: p.pos.z, turn: Math.PI - p.rig.yaw };
    ctx.camera.getWorldDirection(D); return { x: ctx.camera.position.x, z: ctx.camera.position.z, turn: Math.atan2(D.x, -D.z) };
  };

  function open(focus) {
    if (!ctx.ready || document.querySelector('dialog[open]') || !ctx.cityMap?.ready || ctx.view.mode === 'play' && !ctx.player.overlay(true)) return;
    const at = focus ?? here(); view.x = at.x; view.z = at.z; seen = undefined; chosen = null; prepare();
    render = ctx.render; ctx.render = () => {}; // nobody can see the city: its picture is not drawn
    box.showModal(); cross = false; draw();
  }
  function close() {
    if (!render) return;
    ctx.render = render; render = null; held.clear(); fingers.clear(); if (box.open) box.close();
    if (ctx.view.mode === 'play') ctx.player.overlay(false);
  }
  $('-key').open = matchMedia('(min-width: 1001px)').matches;
  box.addEventListener('close', close); // Escape, or main.js when the graphics stop

  // ---- Drawing
  const mark = (x, z, turn, path, colour) => { g.save(); g.translate(sx(x, z), sy(x, z)); g.rotate(turn); g.lineWidth = 3; g.strokeStyle = '#10141c'; g.fillStyle = colour; g.stroke(path); g.fill(path); g.restore(); };
  const HERO = new Path2D('M0-15 11 12 0 6-11 12Z'), PIN = new Path2D('M0 0-8-15A9 9 0 1 1 8-15Z');
  // ---- The city: its layers with a switch each, names and place card
  const toggles = new Map(); let prepared = false;
  function toggle(name, there, on = true, has) {
    const old = toggles.get(name); if (!there) { old?.row.remove(); toggles.delete(name); return; } if (old) return;
    const row = document.createElement('label'), tick = Object.assign(document.createElement('input'), { type: 'checkbox', checked: kept[name] ?? on, onchange: () => { keep({ [name]: tick.checked }); dirty = true; ctx.cityMap.renew(name + tick.checked); } }); row.append(tick, name); switches.append(row); toggles.set(name, { row, tick, has });
  }
  function prepare() {
    if (prepared) return; prepared = true; const M = ctx.cityMap; M.changed = named => { dirty = true; if (named) seen = undefined; };
    const others = [...layers]; layers.clear(); M.layers((name, on, has, fn) => { layers.set(name, fn); toggle(name, true, on, has); }); for (const [name, fn] of others) { layers.set(name, fn); switches.append(toggles.get(name).row); } // what others draw lies over the city
  }
  const live = name => { const t = toggles.get(name); if (!t) return true; const has = !t.has || t.has(); if (t.row.hidden === has) t.row.hidden = !has; return has && t.tick.checked; }; // a switch without anything to show is hidden
  let until = 0, late = false; const written = new Map(), writing = (o, d) => { // a name as a small picture: outlined letters painted anew each frame cost 5 ms on the graphics card. The last 300 are kept, about 12 MB
    const key = `${o.text}/${o.size}/${o.ink}/${d}`; let c = written.get(key); if (c) { written.delete(key); written.set(key, c); return c; } if (performance.now() > until) { late = true; return null; } // the rest of the new ones in the next frames
    c = document.createElement('canvas'); const p = c.getContext('2d'), dress = () => { p.font = `600 ${o.size}px ${FONT}`; p.letterSpacing = `${o.gap ?? 0}px`; }; dress(); c.width = Math.ceil((p.measureText(o.text).width + 8) * d); c.height = Math.ceil((o.size * 1.4 + 8) * d);
    dress(); p.setTransform(d, 0, 0, d, c.width / 2, c.height / 2); p.textAlign = 'center'; p.textBaseline = 'middle'; p.lineJoin = 'round'; p.lineWidth = 3.5; p.strokeStyle = 'rgb(12 16 24 / .85)'; p.strokeText(o.text, 0, 0); p.fillStyle = o.ink; p.fillText(o.text, 0, 0);
    written.set(key, c); if (written.size > 300) written.delete(written.keys().next().value); return c;
  };
  function streets(M) { // names, upright whichever way the map is turned
    const d = min(2, devicePixelRatio); until = performance.now() + 1.5; late = false;
    for (const o of M.names(view, live('Stations') ? M.stops(view) : [])) {
      const x = sx(o.x, o.z), y = sy(o.x, o.z); if (x < -200 || y < -200 || x > view.w + 200 || y > view.h + 200) continue; let a = o.a + view.phi; a -= Math.PI * round(a / Math.PI); const c = Math.cos(a), s = Math.sin(a), up = o.ink === '#fff' ? 13 * d : 0, w = writing(o, d); if (!w) continue; g.setTransform(c, s, -s, c, x * d, y * d); g.drawImage(w, -w.width / 2, up - w.height / 2);
    }
    g.setTransform(d, 0, 0, d, 0, 0);
  }
  function card(me, goal) {
    const p = chosen ?? goal, name = o => o.name ?? ctx.cityMap.placeName(o.x, o.z, true); say.textContent = p ? `${chosen ? '' : 'Waypoint: '}${name(p)}` : `You are here: ${name({ x: me.x, z: me.z })}`;
    $('-way').hidden = !chosen; $('-way').textContent = chosen && entrance() ? 'Waypoint to its entrance' : 'Waypoint'; clear.hidden = !goal || !!chosen; for (const k of ['cab', 'train', 'bus']) $(`-${k}`).hidden = !p || !acts[k];
  }

  function draw() {
    const dpr = min(2, devicePixelRatio), w = view.w = canvas.clientWidth, h = view.h = canvas.clientHeight, B = ctx.cityMap.bounds, me = here(), goal = api.waypoint, W = round(w * dpr), H = round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    view.x = min(B.x1, max(B.x0, view.x)); view.z = min(B.z1, max(B.z0, view.z)); const { x, z, k } = view, s = dpr * k;
    const ww = (w * Math.abs(C) + h * Math.abs(S)) / 2 / k, hh = (w * Math.abs(S) + h * Math.abs(C)) / 2 / k; view.x0 = x - ww; view.x1 = x + ww; view.z0 = z - hh; view.z1 = z + hh; view.dpr = dpr;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = WATER; g.fillRect(0, 0, W, H);
    g.setTransform(s * C, s * S, -s * S, s * C, W / 2 - (x * C - z * S) * s, H / 2 - (x * S + z * C) * s); g.imageSmoothingQuality = 'medium';
    ctx.cityMap.ground(g, view);
    for (const [name, fn] of layers) { if (!live(name)) continue; g.save(); try { fn(g, view); } catch (e) { layers.delete(name); console.error(`map layer ${name}:`, e); } g.restore(); }
    let walked = false; if (goal) { route(me); g.strokeStyle = AIM; g.save(); walked = ctx.cityMap.trail(g, view, me); g.restore(); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); streets(ctx.cityMap);
    if (goal && !walked) { g.save(); g.setLineDash([2, 7]); g.lineCap = 'round'; g.lineWidth = 3; g.strokeStyle = AIM; g.beginPath(); for (const p of [me, goal]) g.lineTo(sx(p.x, p.z), sy(p.x, p.z)); g.stroke(); g.restore(); }
    if (goal) mark(goal.x, goal.z, 0, PIN, AIM);
    if (chosen) mark(chosen.x, chosen.z, 0, PIN, '#f3efe6'); mark(me.x, me.z, me.turn + view.phi, HERO, '#ffc46b');
    if (cross) { g.lineWidth = 2; g.strokeStyle = '#fff'; g.beginPath(); for (const [a, b] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) { g.moveTo(w / 2 + a * 6, h / 2 + b * 6); g.lineTo(w / 2 + a * 16, h / 2 + b * 16); } g.stroke(); }
    if ((chosen ?? goal) !== seen) { seen = chosen ?? goal; card(me, goal); }
    const to = chosen ?? goal, far = to ? `${metres(hypot(to.x - me.x, to.z - me.z))}${walked && !chosen ? `, ${metres(ctx.cityMap.metres)} on foot` : ''}` : ''; if (away.textContent !== far) away.textContent = far;
    dirty = late; tick = 0;
  }
  canvas.onfocus = () => { cross = canvas.matches(':focus-visible'); dirty = true; }; // its focus ring
  new ResizeObserver(() => { dirty = true; }).observe(canvas);

  // ---- Moving about
  const zoom = (f, px = view.w / 2, py = view.h / 2) => { const x = wx(px, py), z = wz(px, py); view.k = min(MAX, max(ctx.cityMap.min, view.k * f)); view.x += x - wx(px, py); view.z += z - wz(px, py); dirty = true; };
  const pan = (dx, dy) => { view.x += (dx * C + dy * S) / view.k; view.z += (dy * C - dx * S) / view.k; dirty = true; };
  const pick = (kind, x, z, name, id) => { dirty = true; if (picks.some(fn => fn(kind, x, z, name, id))) return; chosen = { kind, id, x, z, name }; };
  const place = (px = view.w / 2, py = view.h / 2) => { // on the pin itself: take it away
    const x = wx(px, py), z = wz(px, py), w = chosen ?? api.waypoint, on = w && hypot(sx(w.x, w.z) - px, sy(w.x, w.z) - py - 11) < 16; dirty = true;
    if (on && chosen) { if (cross) setWay(); else chosen = null; } else if (on) api.waypoint = null; else { const s = live('Stations') && view.k > 0.035 && ctx.transit?.net.stations.map(s => { const dx = px - sx(s.x, s.z), dy = py - sy(s.x, s.z), d = hypot(dx, dy); return [d < 12 || view.k > 0.3 && dy > 0 && dy < 22 && Math.abs(dx) < s.name.length * 3.5 ? d : 1e9, s]; }).sort((a, b) => a[0] - b[0])[0]; if (s && s[0] < 1e9) /* on its square or its name */ pick('station', s[1].x, s[1].z, s[1].name, s[1].i); else pick('place', x, z, ctx.cityMap.placeName(x, z, true)); }
  };
  const entrance = () => { const net = ctx.transit?.net, me = here(); return chosen.kind === 'station' && net ? net.complexes.find(l => l.includes(chosen.id))?.flatMap(i => net.stations[i].entrances).map(k => net.entrances[k]).filter(e => e.enter).sort((a, b) => hypot(a.x - me.x, a.z - me.z) - hypot(b.x - me.x, b.z - me.z))[0] : null; }; // of a station: the nearest way in
  const route = me => { const w = api.waypoint; ctx.cityMap.walk(me, w && hypot(w.x - me.x, w.z - me.z) < 60 ? null : w); }; // so near, the streets only lead astray
  const setWay = () => { const e = entrance(); api.waypoint = e ? { x: e.x, z: e.z, name: `${chosen.name}, entrance` } : { x: chosen.x, z: chosen.z, name: chosen.name }; chosen = null; dirty = true; canvas.focus(); cross = false; };
  const middle = () => { const [a, b = a] = fingers.values(); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: hypot(a.x - b.x, a.y - b.y) }; };
  canvas.addEventListener('pointerdown', e => { moved = fingers.size ? 99 : 0; fingers.set(e.pointerId, { x: e.offsetX, y: e.offsetY }); try { canvas.setPointerCapture(e.pointerId); } catch {} });
  canvas.addEventListener('pointermove', e => {
    const p = fingers.get(e.pointerId); if (!p) return;
    const a = middle(); p.x = e.offsetX; p.y = e.offsetY; const b = middle(); moved += hypot(b.x - a.x, b.y - a.y); if (moved < 5) return;
    cross = false; pan(a.x - b.x, a.y - b.y); if (a.r && b.r) zoom(b.r / a.r, b.x, b.y);
  });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { if (fingers.delete(e.pointerId) && n === 'pointerup' && moved < 5 && !e.button) place(e.offsetX, e.offsetY); });
  canvas.addEventListener('wheel', e => { e.preventDefault(); cross = false; zoom(Math.exp(-max(-120, min(120, e.deltaY * (e.deltaMode ? 30 : 1))) * (e.ctrlKey ? 0.01 : 0.0022)), e.offsetX, e.offsetY); }, { passive: false }); // ctrl: a pinch on a trackpad

  const WAYS = [['forward', 'KeyW', 'ArrowUp', 0, -1], ['back', 'KeyS', 'ArrowDown', 0, 1], ['left', 'KeyA', 'ArrowLeft', -1, 0], ['right', 'KeyD', 'ArrowRight', 1, 0]], way = c => WAYS.find(([a, d, arrow]) => c === arrow || c === (ctx.player?.code?.(a) ?? d));
  addEventListener('keydown', e => { // early (true): the menus keep their keys to themselves
    const other = document.querySelector('dialog[open]:not(#bigmap)'); if (other && other.id !== 'pause' || !hit(ctx, e, 'map', 'm')) return;
    e.preventDefault(); if (box.open) return close();
    if (other) document.getElementById('pause-go').click(); // from the menu straight to the map
    open();
  }, true);
  box.addEventListener('keydown', e => {
    e.stopPropagation(); // the city behind must not hear it
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target === ask) { if (e.key === 'Enter' && !e.isComposing) list.querySelector('button')?.click(); return; }
    const w = way(e.code);
    if (w) { e.preventDefault(); if (!e.repeat) { held.add(w); cross = true; } } // a key still held from walking does not move the map
    else if (e.key === '/') { e.preventDefault(); ask.focus(); }
    else if (e.key === '+' || e.key === '=') zoom(1.35); else if (e.key === '-') zoom(1 / 1.35);
    else if (e.key === 'Enter' && e.target === canvas) { cross = true; place(); }
  });
  addEventListener('keyup', e => held.delete(way(e.code))); addEventListener('blur', () => held.clear());
  $('-in').onclick = () => zoom(1.5); $('-out').onclick = () => zoom(1 / 1.5); $('-close').onclick = close; $('-open').onclick = () => open();
  canvas.addEventListener('dblclick', e => { chosen = null; zoom(2, e.offsetX, e.offsetY); }); $('-way').onclick = setWay;
  for (const k of ['cab', 'train', 'bus']) $(`-${k}`).onclick = () => { const p = chosen ?? api.waypoint; if (p) acts[k]?.({ kind: 'place', ...p }); };
  const north = $('-north'); north.setAttribute('aria-pressed', !kept.grid); north.onclick = () => { keep({ grid: !kept.grid }); north.setAttribute('aria-pressed', !kept.grid); turn(kept.grid ? 0 : ROT); }; ask.onfocus = () => ctx.cityMap.find('', view); /* makes its index */
  $('-me').onclick = () => { const { x, z } = here(); Object.assign(view, { x, z }); dirty = true; };
  clear.onclick = () => { api.waypoint = null; dirty = true; canvas.focus(); };
  const go = f => { ask.value = ''; ask.oninput(); view.x = f.x; view.z = f.z; view.k = max(view.k, 1); pick(f.kind, f.x, f.z, f.name, f.id); canvas.focus(); $('-way').focus(); };
  ask.oninput = () => {
    const found = ctx.cityMap.find(ask.value, here()); $('-count').textContent = !ask.value.trim() ? '' : found.length ? `${found.length} found` : 'Nothing found. Try a street, a bridge, or two streets: 5 Av & 42 St';
    list.replaceChildren(...found.map(f => {
      const li = document.createElement('li'), b = Object.assign(document.createElement('button'), { type: 'button', textContent: f.name, onclick: () => go(f) });
      b.append(Object.assign(document.createElement('small'), { textContent: ` ${f.kind !== 'road' && f.kind !== 'crossing' ? `${f.kind}, ` : ''}${metres(f.far)}` })); li.append(b); return li;
    }));
  };

  // ---- The pillar of light: a soft column on the waypoint, never thinner than a few pixels
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uNight: ctx.uniforms.uNight, uTint: { value: new THREE.Color(AIM) } },
    vertexShader: 'varying float vUp, vIn; void main() { vUp = position.y; vec4 w = modelMatrix * vec4(position, 1.0); vIn = max(0.0, dot(normalize(position.xz), normalize(cameraPosition.xz - w.xz))); gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: 'uniform float uNight; uniform vec3 uTint; varying float vUp, vIn; void main() { float up = 1.0 - vUp; gl_FragColor = vec4(uTint, vIn * vIn * up * up * mix(0.85, 0.4, uNight));\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }));
  pillar.name = 'waypoint'; pillar.layers.set(1); pillar.visible = false; pillar.frustumCulled = false; ctx.scene.add(pillar); // layer 1: not in the mirror

  let way1 = 0, anyPad = false, was = {}; addEventListener('gamepadconnected', () => { anyPad = true; });
  function readPad(dt) { // Back opens and closes; sticks pan, triggers zoom, A sets the waypoint in the middle, B closes
    const p = [...navigator.getGamepads()].find(q => q?.connected && q.mapping === 'standard'); if (!p) return;
    const now = { back: p.buttons[8]?.pressed, a: p.buttons[0]?.pressed, b: p.buttons[1]?.pressed }, fresh = n => now[n] && !was[n], dead = v => Math.abs(v) < 0.16 ? 0 : v;
    if (box.open) {
      const x = dead(p.axes[0]) + dead(p.axes[2]), y = dead(p.axes[1]) + dead(p.axes[3]), t = (p.buttons[7]?.value ?? 0) - (p.buttons[6]?.value ?? 0);
      if (x || y) { cross = true; pan(x * 700 * dt, y * 700 * dt); } if (t) zoom(Math.exp(t * 1.8 * dt));
      if (fresh('a')) { cross = true; place(); } if (fresh('back') || fresh('b')) close();
    } else if (fresh('back')) open();
    was = now;
  }
  ctx.onUpdate(dt => {
    if (anyPad) readPad(dt);
    const w = api.waypoint, p = ctx.camera.position; pillar.visible = !!w;
    if (w) {
      if (ctx.view.mode === 'play' && ctx.player.rig && hypot(w.x - ctx.player.pos.x, w.z - ctx.player.pos.z) < 8) api.waypoint = null; // there
      const wide = max(1.6, hypot(w.x - p.x, w.z - p.z) * 0.006); pillar.position.set(w.x, ctx.terrainY(w.x, w.z) - 1, w.z); pillar.scale.set(wide, 420, wide);
    }
    if (!box.open) { if ((way1 += dt) > 0.5) { way1 = 0; if (ctx.cityMap) route(here()); } return; }
    if (held.size) { let x = 0, y = 0; for (const h of held) { x += h[3]; y += h[4]; } pan(x * 800 * dt, y * 800 * dt); }
    tick += dt; if (dirty || tick > 0.1) draw();
  });
}
