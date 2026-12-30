// Trials, the day card, races against a train, the courier and the book of places: a panel in the pause menu, a line at the top while one runs, and the ghost of your own best run. Everything stays in this browser.
// The rules (dayCard, there, makeRun, makeRace, makeParcel, allowed, pack, unpack, ghostAt) know no page and no three.js: node js/trials.js checks them. Real places and routes come from data/book.json (tools/build-book.mjs).
import { again, random } from './worldfile.js';
const STORE = 'gridlight.trials', { hypot, round, floor, min, max } = Math, clamp = (v, a, b) => min(b, max(a, v));
const GOAL = 15, HIGH = 25, STEP = 0.5, LEAP = 40, DAYS = 30, MOST = 3600; // m from the goal that count as there, to the side and above the ground or roof under you; s between two points of a ghost; m in one picture: not moved by hand or foot; days kept; s, the longest run

// ---- One card a day, the same for everybody: weather, season and one trial out of n, from the date alone (UTC, so that it changes for all at once)
const SKY = [['clear', 34], ['cloudy', 22], ['rain', 16], ['fog', 10], ['storm', 8], ['snow', 10]], SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const today = (d = new Date()) => d.toISOString().slice(0, 10);
function dayCard(date, n) {
  let h = 2166136261; for (const c of `day ${date}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const next = random(h);
  const season = SEASONS[floor(next() * 4)]; let w = next() * 100, weather = SKY.find(([, k]) => (w -= k) < 0)[0]; if (weather === 'snow' && season !== 'winter') weather = season === 'summer' ? 'clear' : 'rain';
  return { date, season, weather, trial: floor(next() * n) };
}

// At the goal: a landing, not a fly-over. over: m between the hero and the ground or roof below; a goal with Y is a bridge and counts at its roadway
const there = (g, p, over) => hypot(g.X - p.x, g.Z - p.z) < GOAL && (g.Y === undefined ? over <= HIGH : p.y > g.Y - 3 && p.y <= g.Y + HIGH);
const leaps = p => { const a = { x: p.x, y: p.y, z: p.z }; return q => { const far = hypot(q.x - a.x, q.y - a.y, q.z - a.z) > LEAP; a.x = q.x; a.y = q.y; a.z = q.z; return far; }; };

// ---- A run. step(dt, p, helped, over) once a picture; the clock starts with the first step away and stops at the goal. A leap (sent back to the roof, put down elsewhere) ends it; a ride only takes its place among the best times.
function makeRun(goal, p, best = null) {
  const { X, Z } = goal, leapt = leaps(p), from = { x: p.x, z: p.z }, r = { state: 'ready', time: 0, helped: false, points: [], left: hypot(X - p.x, Z - p.z), lead: null,
    step(dt, p, helped = false, over = 0) {
      if (r.state !== 'ready' && r.state !== 'run') return r.state; if (leapt(p)) return r.state = 'off';
      r.left = hypot(X - p.x, Z - p.z); if (r.state === 'ready') { if (hypot(p.x - from.x, p.z - from.z) < 1.5) return r.state; r.state = 'run'; }
      r.time += dt; r.helped ||= helped; while (r.points.length * STEP <= r.time) r.points.push([p.x, p.y, p.z]); if (r.time > MOST) return r.state = 'off';
      if (best) { const g = ghostAt(best, r.time); r.lead = hypot(X - g[0], Z - g[2]) - r.left; } // m that you are nearer to the goal than the ghost at the same second
      if (there(goal, p, over)) { r.points.push([p.x, p.y, p.z]); r.state = 'done'; } return r.state;
    } };
  return r;
}
// A race: from the street by one station to the street by another, while a train of the timetable makes the same way. now, dep, arr: seconds of the city's clock. Getting on a train ends it.
function makeRace(goal, p, dep, arr) {
  const leapt = leaps(p), from = { x: p.x, z: p.z }, r = { state: 'wait', time: 0, ahead: 0, left: hypot(goal.X - p.x, goal.Z - p.z),
    step(now, p, aboard = false, over = 0) {
      if (r.state !== 'wait' && r.state !== 'run') return r.state; if (aboard) return r.state = 'aboard'; if (leapt(p)) return r.state = 'off'; r.left = hypot(goal.X - p.x, goal.Z - p.z); r.time = now - dep; r.ahead = arr - now;
      if (r.time < 0) return hypot(p.x - from.x, p.z - from.z) > 4 ? r.state = 'early' : 'wait'; return r.state = now >= arr ? 'lost' : there(goal, p, over) ? 'won' : 'run';
    } };
  return r;
}
// A parcel: fetched at one door, brought to another before `limit` seconds of the city's clock are over, by any means. moved: a vehicle or a station has the hero, and may move them far at once
const allowed = (metres, rail = 0) => Math.ceil(max(120 + metres / 6, 120 + rail * 1.2) / 60) * 60; // 6 m/s as the crow flies; where the trains and the ferry need longer, their time and a fifth
function makeParcel(from, to, limit, p) {
  const leapt = leaps(p); let last = null; const r = { state: 'fetch', due: 0, goal: from, left: hypot(from.X - p.x, from.Z - p.z),
    step(now, p, moved = false, over = 0) {
      if (r.state !== 'fetch' && r.state !== 'carry') return r.state; const far = leapt(p), jump = last === null ? 0 : now - last; last = now;
      if (!moved) { if (far && r.state === 'carry') return r.state = 'lost'; if (Math.abs(jump) > 5) r.due += jump; } // the hour was changed by hand: that is not time spent
      if (r.state === 'carry' && now > r.due) return r.state = 'late'; r.left = hypot(r.goal.X - p.x, r.goal.Z - p.z); if (moved || !there(r.goal, p, over)) return r.state;
      if (r.state === 'carry') return r.state = 'done'; r.state = 'carry'; r.goal = to; r.due = now + limit; r.left = hypot(to.X - p.x, to.Z - p.z); return r.state;
    } };
  return r;
}
// A ghost: decimetres, each point as the difference from where the last two were heading, in numbers of 1 to 4 bytes. About 4 bytes a point; 20 minutes are 13 kB of text.
function pack(points) {
  const out = []; let a = [0, 0, 0], v = [0, 0, 0], first = true; for (const p of points) { const q = p.map(n => round(n * 10)); q.forEach((n, k) => { const d = n - a[k] - v[k]; let u = (d << 1 ^ d >> 31) >>> 0; while (u > 127) { out.push(u & 127 | 128); u >>>= 7; } out.push(u); }); v = first ? v : q.map((n, k) => n - a[k]); first = false; a = q; }
  let s = ''; for (const b of out) s += String.fromCharCode(b); return btoa(s);
}
function unpack(text) {
  const s = atob(text), pts = []; let a = [0, 0, 0], v = [0, 0, 0], i = 0; while (i < s.length) { const q = a.map((n, k) => { let u = 0, m = 0, b; do { b = s.charCodeAt(i++); if (!(b >= 0) || m > 28) throw new Error('ghost cut short'); u |= (b & 127) << m; m += 7; } while (b & 128); return n + v[k] + (u >>> 1 ^ -(u & 1)); }); v = pts.length ? q.map((n, k) => n - a[k]) : [0, 0, 0]; a = q; pts.push(q.map(n => n / 10)); }
  return pts;
}
function ghostAt(pts, t, out = [0, 0, 0]) { // a smooth curve through the points
  const f = clamp(t / STEP, 0, pts.length - 1), i = min(floor(f), pts.length - 2), u = f - i; if (i < 0) return Object.assign(out, pts[0]); const at = k => pts[clamp(k, 0, pts.length - 1)], [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  for (let k = 0; k < 3; k++) out[k] = b[k] + 0.5 * u * (c[k] - a[k] + u * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + u * (3 * (b[k] - c[k]) + d[k] - a[k]))); return out;
}
const clock = t => { const d = round(t * 10); return `${floor(d / 600)}:${String(floor(d / 10) % 60).padStart(2, '0')}.${d % 10}`; };
export function install(ctx) {
  const { THREE, player } = ctx, $ = id => document.getElementById(id), box = $('trials'); if (!box || !player) return;
  const line = $('trial-line'), word = $('trials-say'), P = player;
  const make = (tag, textContent = '', more = {}) => Object.assign(document.createElement(tag), { textContent, ...more });
  let store = {}; try { store = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch {} if (typeof store !== 'object' || Array.isArray(store)) store = {}; const book = k => store[k] = store[k] && typeof store[k] === 'object' && !Array.isArray(store[k]) ? store[k] : {}, best = book('best'), days = book('days'), seen = book('seen'), beaten = book('beaten'), post = book('post');
  const save = () => { // no room: the longest ghosts go first, times and places stay
    for (;;) try { localStorage.setItem(STORE, JSON.stringify(store)); return; } catch { const g = Object.values(best).filter(b => b.g).sort((a, b) => b.g.length - a.g.length)[0]; if (!g) return; delete g.g; }
  };
  let trials = null, places = [], races = [], T = null, rail = null, failed = false; const id = t => `real: ${t.from} > ${t.to}`;
  const load = async () => { if (trials) return; const r = await again(new URL('../data/book.json', import.meta.url)); if (!r.ok) throw new Error(`book.json: ${r.status}`); const d = await r.json(); places = d.places.map(([name, x, z, r, fact, door]) => ({ name, x, z, r, fact, door })); trials = d.trials.map(([from, to, x, z, y, X, Z, Y]) => ({ from, to, x, z, y, X, Z, Y }));
    rail = await import('./transit.js'); T = await rail.attach(ctx); if (T) races = d.races.map(([a, b, x, z, y, X, Z]) => { const [A, B] = [a, b].map(id => T.net.stations.find(s => s.id === id)); return { A, B, from: A.name, to: B.name, x, z, y, X, Z }; }); };
  const begin = () => load().catch(e => { console.error('trials:', e); failed = true; });

  // ---- The ghost: a pale figure of light
  let ghost = null, ghostPts = null; const spot = [0, 0, 0];
  function figure() {
    if (ghost) return; const body = new THREE.CapsuleGeometry(0.24, 1.0, 4, 12).translate(0, 0.74, 0), head = new THREE.SphereGeometry(0.15, 12, 8).translate(0, 1.66, 0), m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uNight: ctx.uniforms.uNight },
      vertexShader: 'varying float vRim; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vRim = 1.0 - abs(dot(normalize(normalMatrix * normal), normalize(p.xyz))); gl_Position = projectionMatrix * p; }',
      fragmentShader: 'uniform float uNight; varying float vRim; void main() { gl_FragColor = vec4(vec3(0.56, 0.88, 1.0) * mix(1.6, 0.7, uNight), 0.15 + 0.85 * vRim * vRim);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
    ghost = new THREE.Group(); ghost.name = 'ghost'; for (const g of [body, head]) { const o = new THREE.Mesh(g, m); o.layers.set(1); ghost.add(o); } ghost.visible = false; ctx.scene.add(ghost); ctx.warm(ghost);
  }

  // ---- Setting off: to the start, wait for the ground there, then the clock waits for the first step
  let run = null, race = null, parcel = null, now = null, going = null, card = null, told = 0, box3 = null;
  const tell = (text, s = 0) => { line.ariaLive = 'polite'; line.hidden = !text; line.textContent = text; told = s; };
  const drop = text => { run = race = parcel = now = going = card = null; ghostPts = null; box3?.removeFromParent(); if (ghost) ghost.visible = false; if (ctx.bigmap) ctx.bigmap.waypoint = null; tell(text, text ? 8 : 0); };
  function start(t, day = null) {
    if (ctx.ride?.frame) { word.textContent = 'Get off first, then set off.'; return; }
    if (day) { ctx.setSeason(day.season); ctx.setWeather(day.weather); }
    drop(''); now = t; card = day; const b = t.A ? null : best[id(t)]; try { ghostPts = b?.g ? unpack(b.g) : null; } catch { ghostPts = null; } if (ghostPts?.length < 2) ghostPts = null; figure();
    ctx.world.want(t.x, t.z, 120); P.body.place(t.x, t.y + 0.4, t.z); going = { t: 0 }; tell(`${t.from} to ${t.to}. One moment…`); box.close(); if ($('pause').open) $('pause-go').click();
  }
  function arrive() { // on the pavement of the crossing if there is room, else on the crossing
    const w = P.world, t = now; let to = null;
    for (const r of [11, 9, 13, 7, 0]) { for (let k = 0; k < 8 && !to; k++) { const a = (k + 0.5) * Math.PI / 4, x = t.x + Math.cos(a) * r, z = t.z + Math.sin(a) * r, y = w.floor(x, z, t.y + 1.2); if (Math.abs(y - t.y) < 1.5 && w.depth(x, y + 0.02, z) <= 0.01 && w.water(x, z, y) < y) to = { x, y, z }; } if (to) break; }
    to ??= { x: t.x, y: w.floor(t.x, t.z, t.y + 3), z: t.z }; P.body.place(to.x, to.y + 0.05, to.z); going = null; if (t.A) { if (!catchTrain(t, to)) return drop('No train runs there at this hour.'); } else run = makeRun(t, to, ghostPts);
    if (ctx.bigmap) ctx.bigmap.waypoint = { x: t.X, z: t.Z, name: t.to }; if (P.cam) { P.cam.yaw = Math.atan2(to.x - t.X, to.z - t.Z); P.cam.pitch = -0.05; } if (run) tell(`To ${t.to}, ${round(run.left)} m. The clock starts when you move.`);
  }
  // ---- Beat the train: the one that is there first; the city's clock goes on to 12 s before it leaves
  function catchTrain(t, p) {
    let b = null; for (const [i, k] of t.A.calls) { const pat = T.net.pats[i], j = pat.stops.indexOf(t.B.i, k + 1); if (j < 0) continue; const q = rail.depart(T.net, T.weekday, pat, k, T.clock + 8, T.gone); if (!q) continue; const l = rail.legs(T.net, pat, q.r), dep = q.start + l.dep[k], arr = q.start + l.arr[j]; if (dep < T.clock + 7200 && !(b?.arr <= arr)) b = { q, k, dep, arr, early: l.dep[k] - l.arr[k], line: T.net.lines[pat.line].show }; }
    if (!b) return false; if (b.dep > T.clock + 15) T.skip(b.q, b.k, 12 - b.early); race = Object.assign(makeRace(t, p, b.dep, b.arr), { line: b.line, clock: T.clock }); return true;
  }
  const m = n => `${round(n)} m`, ENDS = { aboard: 'You got on a train. The race is off.', ride: 'You took a ride. The race is off.', early: 'You left before the train. The race is off.', off: 'The race is off.', lost: 'The train was there first.', late: 'Too late. The parcel goes back.', lost_: 'The parcel is lost.' };
  function racing(p, up) {
    const jump = Math.abs(T.clock - race.clock) > 5; race.clock = T.clock; const s = jump ? 'off' : race.step(T.clock, p, !!(ctx.ride?.frame || ctx.ride?.trip), up);
    if (s === 'wait') return say(`The ${race.line} train to ${now.to} leaves in ${Math.ceil(-race.time)} s. Wait for it.`); if (s === 'run') return say(`${clock(race.time)}   ${m(race.left)}   the train is there in ${clock(race.ahead)}`);
    if (s !== 'won') { const f = ctx.ride?.frame?.body; return drop(ENDS[s === 'aboard' && f && (!f.trip || f.fam.open) ? 'ride' : s] + (s === 'lost' ? ` You had ${m(race.left)} to go.` : '')); } const k = `${now.A.id} > ${now.B.id}`, old = beaten[k], a = race.ahead; if (!(old >= a)) beaten[k] = +a.toFixed(1); save(); drop(`${now.to}: ${clock(a)} before the train. ${old === undefined ? 'Your first win here.' : a > old ? 'Your best.' : `Your best is ${clock(old)}.`}`);
  }

  // ---- Courier: three parcels to choose from, all from the place nearest to you. The door is the street corner nearest to a place
  const door = q => ({ X: q.door[0], Z: q.door[1], name: q.name }), stops = q => q.stops ??= rail.nearest(T.net, q.door[0], q.door[1], 3).filter(e => e.metres < 1200);
  function offers() {
    const p = P.body?.p; if (!p || !T) return []; const open = places.filter(q => q.door && stops(q).length), far = (a, x, z) => hypot(a.door[0] - x, a.door[1] - z), from = open.sort((a, b) => far(a, p.x, p.z) - far(b, p.x, p.z))[0], out = [];
    for (const [a, b] of [[800, 2500], [2500, 5000], [5000, 10000]]) { const l = open.filter(q => { const d = far(q, ...from.door); return d > a && d <= b; }), to = l[floor(Math.random() * l.length)]; if (!to) continue;
      const s = stops(from), e = stops(to), d = far(to, ...from.door), plan = T.plan(s.map(q => q.station), e.map(q => q.station)); if (plan) out.push({ from: door(from), to: door(to), d, limit: allowed(d, plan.arrive - T.clock + (s[0].metres + e[0].metres) / 3) }); }
    return out;
  }
  function take(o) { if (ctx.ride?.frame || now) { word.textContent = now ? 'Stop the trial first.' : 'Get off first.'; return; } drop(''); now = { ...o, to: o.to.name }; parcel = makeParcel(o.from, o.to, o.limit, P.body.p); box.close(); if ($('pause').open) $('pause-go').click(); }
  function load_() { // on the back, tied to the chest bone in the pose the skeleton was made in
    let skin = null; ctx.avatar?.object3D.traverse(o => { if (o.isSkinnedMesh && !skin && o.skeleton.bones.some(b => b.name === 'chest')) skin = o; }); if (!skin) return; const i = skin.skeleton.bones.findIndex(b => b.name === 'chest'), inv = skin.skeleton.boneInverses[i], bind = inv.clone().invert(), v = new THREE.Vector3().setFromMatrixPosition(bind);
    if (!box3) { box3 = new THREE.Group(); box3.name = 'parcel'; box3.matrixAutoUpdate = false; for (const [w, h, d, c] of [[0.34, 0.3, 0.2, '#b98a55'], [0.045, 0.306, 0.206, '#e9dfc8'], [0.346, 0.045, 0.206, '#e9dfc8']]) { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 })); o.castShadow = true; box3.add(o); } }
    box3.matrix.copy(inv).multiply(new THREE.Matrix4().makeTranslation(v.x, v.y + 0.06, v.z - 0.27)); skin.skeleton.bones[i].add(box3); ctx.warm(box3);
  }
  function carrying(p, up) {
    const R = ctx.ride, was = parcel.state, held = !!(R && (R.frame || R.busy || R.station !== null)), s = parcel.step(T.clock, p, held || parcel.held, up); parcel.held = held; if (s === 'carry' && was !== s) load_();
    if (s === 'fetch') say(`Fetch the parcel at ${now.from.name}, ${m(parcel.left)}`); else if (s === 'carry') say(`Parcel to ${now.to}   ${m(parcel.left)}   ${clock(parcel.due - T.clock)}`);
    else { if (s === 'done') { post.n = (post.n ?? 0) + 1; post.m = round((post.m ?? 0) + now.d); save(); } drop(s === 'done' ? `Delivered at ${now.to}, ${clock(parcel.due - T.clock)} to spare. Parcels so far: ${post.n}.` : ENDS[s === 'lost' ? 'lost_' : s]); return; }
    const M = ctx.bigmap; if (M && !M.waypoint && parcel.left > GOAL) M.waypoint = { x: parcel.goal.X, z: parcel.goal.Z, name: parcel.goal.name }; if (M && was === 'fetch' && s === 'carry') M.waypoint = { x: parcel.goal.X, z: parcel.goal.Z, name: parcel.goal.name };
  }
  const say = t => { if (line.textContent !== t) { line.ariaLive = 'off'; line.hidden = false; line.textContent = t; told = 0; } };

  function finish() {
    const k = id(now), old = best[k], t = run.time, first = !old, better = !run.helped && (first || t < old.t); let text = `${now.to}: ${clock(t)}. `;
    if (run.helped) text += 'You took a ride, so it does not count.'; else if (first) text += 'Your first time here.'; else text += better ? `${clock(old.t - t)} faster than before.` : `Your best is ${clock(old.t)}.`;
    if (better) best[k] = { t: +t.toFixed(2), g: pack(run.points) };
    if (card && !run.helped) { const d = days[`real ${card.date}`]; if (!(d <= t)) days[`real ${card.date}`] = +t.toFixed(2); for (const q of Object.keys(days).sort((a, b) => a.slice(-10) < b.slice(-10) ? -1 : 1).slice(0, -DAYS)) delete days[q]; }
    save(); drop(text);
  }
  let look = 0; ctx.onUpdate(dt => {
    if (told && (told -= dt) <= 0) tell(''); if (ctx.view.mode !== 'play' || !P.body) { if (now) drop(''); return; } const p = P.body.p, still = ctx.still !== undefined || $('pause').open;
    if (going) { going.t += dt; if (ctx.world.ready(now.x, now.z) && P.world.here?.(now.x, now.z) !== false) arrive(); else if (going.t > 30) drop('The start could not be loaded. Try again.'); return; }
    const up = run || race || parcel ? p.y - P.world.floor(p.x, p.z, p.y + 0.5) : 0; if (race) return racing(p, up); if (parcel) carrying(p, up);
    if (run) {
      const s = run.step(still ? 0 : dt, p, !!ctx.ride?.frame, up);
      if (s === 'done') finish(); else if (s === 'off') drop('The trial is off.');
      else if (s === 'run') say(`${clock(run.time)}   ${round(run.left)} m${run.lead === null ? '' : `   ${Math.abs(round(run.lead))} m ${run.lead < 0 ? 'behind' : 'ahead'}`}`);
      if (run && ghostPts) { const on = s === 'run' && run.time < (ghostPts.length - 1) * STEP; ghost.visible = on; if (on) { ghostAt(ghostPts, run.time, spot); ghost.position.set(spot[0], spot[1], spot[2]); } }
    }
    if ((look += dt) > 0.5 && !still && !(told > 0)) { look = 0; for (const q of places) if (!seen[q.name] && hypot(q.x - p.x, q.z - p.z) < q.r) { seen[q.name] = 1; save(); if (!now) tell(`New in your book: ${q.name}. ${q.fact}${Object.keys(seen).length > 1 ? '' : ' The book lists the places you have been to: Esc, Trials and places.'}`, 8); break; } }
  });
  ctx.bigmap?.layer('Visited places', (g, v) => { // a disc with a tick, just above the name
    const m = g.getTransform(), d = v.dpr; g.fillStyle = '#ffc46b'; g.strokeStyle = '#10141c'; g.lineWidth = 2;
    for (const q of places) if (seen[q.name]) { const p = m.transformPoint({ x: q.x, y: q.z }); g.setTransform(d, 0, 0, d, p.x, p.y - 15 * d); g.beginPath(); g.arc(0, 0, 7, 0, 7); g.fill(); g.stroke(); g.beginPath(); g.moveTo(-3, 0); g.lineTo(-1, 2.5); g.lineTo(3, -2.5); g.stroke(); }
  });

  // ---- The panel
  const row = (name, note, press, label) => { const li = make('li'), b = make('button', label, { type: 'button', onclick: press }), d = make('div'); d.append(make('b', name), make('span', note)); b.setAttribute('aria-label', `${label}: ${name}`); li.append(d, b); return li; };
  const cap = s => s[0].toUpperCase() + s.slice(1);
  function draw() {
    word.textContent = ''; $('trials-stop').hidden = !now; $('trials-stop').textContent = now ? `Stop: ${now.to}` : ''; const more = !!T; $('trials-more').hidden = !more; const all = $('trials-list'), day = $('trials-day'), book_ = $('trials-book');
    if (!trials) { day.textContent = failed ? 'The trials could not be loaded. Close this and try again.' : 'Loading…'; all.replaceChildren(); book_.replaceChildren(); return; }
    const c = dayCard(today(), trials.length), t = trials[c.trial], done = days[`real ${c.date}`];
    day.replaceChildren(make('b', new Date(`${c.date}T12:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })), make('span', `${cap(c.weather)}, ${c.season}. ${t.from} to ${t.to}, ${(hypot(t.X - t.x, t.Z - t.z) / 1000).toFixed(1)}\u00a0km.${done ? ` Today: ${clock(done)}.` : ''}`), make('button', 'Set off', { type: 'button', onclick: () => start(t, c) }));
    all.replaceChildren(...trials.map(t => { const b = best[id(t)]; return row(`${t.from} to ${t.to}`, `${(hypot(t.X - t.x, t.Z - t.z) / 1000).toFixed(1)}\u00a0km${b ? `, best ${clock(b.t)}` : ''}`, () => start(t), 'Set off'); }));
    if (more) { $('trials-races').replaceChildren(...races.map(t => { const b = beaten[`${t.A.id} > ${t.B.id}`]; return row(`${t.from} to ${t.to}`, `${(hypot(t.X - t.x, t.Z - t.z) / 1000).toFixed(1)}\u00a0km${b ? `, won by ${clock(b)}` : ''}`, () => start(t), 'Set off'); }));
      $('trials-post').replaceChildren(...(now ? [] : offers()).map(o => row(`${o.from.name} to ${o.to.name}`, `${(o.d / 1000).toFixed(1)}\u00a0km, ${o.limit / 60} minutes`, () => take(o), 'Take it'))); $('trials-sum').textContent = post.n ? `${post.n} delivered, ${(post.m / 1000).toFixed(1)}\u00a0km in all.` : ''; }
    const n = places.filter(q => seen[q.name]).length; $('trials-count').textContent = `Places, ${n} of ${places.length}`;
    book_.replaceChildren(...[...places].sort((a, b) => (seen[b.name] ?? 0) - (seen[a.name] ?? 0)).map(q => row(q.name, seen[q.name] ? q.fact : 'Not visited yet', () => { if (!now && ctx.bigmap) { ctx.bigmap.waypoint = { x: q.x, z: q.z, name: q.name }; word.textContent = `Waypoint: ${q.name}`; } else word.textContent = 'The waypoint belongs to what you are doing now.'; }, 'Waypoint')));
  }
  $('pause-trials').onclick = async () => { box.showModal(); draw(); if (!trials) { failed = false; await begin(); if (box.open) draw(); } };
  box.addEventListener('click', e => { const at = e.target.closest('li, #trials-day'); if (at) (at.querySelector('div') ?? at).append(word); }); // what is said stands where it was asked
  $('trials-close').onclick = () => box.close(); $('trials-stop').onclick = () => { drop('Stopped.'); draw(); }; $('pause').addEventListener('close', () => box.close());
  begin();
  ctx.trials = { start, take, offers, get list() { return trials; }, get races() { return races; }, get race() { return race; }, get parcel() { return parcel; }, get places() { return places; }, get run() { return run; }, get now() { return now; }, seen, best, id };
}

if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('trials.js')) { // node js/trials.js
  const { default: assert } = await import('node:assert'), { existsSync, readFileSync } = await import('node:fs');
  // day card: the same for everybody, another one tomorrow, all of it in use, snow only in winter
  const cards = Array.from({ length: 2000 }, (_, i) => dayCard(today(new Date(Date.UTC(2026, 11, 26 + i))), 40)); assert.deepEqual(cards[0], dayCard('2026-12-26', 40)); assert.equal(today(new Date('2026-12-26T23:59:59Z')), '2026-12-26');
  assert(new Set(cards.map(c => c.trial)).size === 40 && new Set(cards.map(c => c.weather)).size === 6 && new Set(cards.map(c => c.season)).size === 4); assert(cards.every(c => c.weather !== 'snow' || c.season === 'winter')); assert(cards.filter((c, i) => i && c.trial === cards[i - 1].trial).length < 90);
  // a run: 20 m/s to a goal 300 m away
  const go = (o = {}) => { const r = makeRun({ X: 300, Z: 0 }, { x: 0, y: 5, z: 0 }, o.best); for (let i = 0; i < 60; i++) r.step(1 / 60, { x: 0.01 * i, y: 5, z: 0 }); assert.equal(r.state, 'ready'); assert.equal(r.time, 0); let x = 1; for (let i = 0; i < 2000 && r.step(1 / 60, { x, y: 5 + Math.sin(x / 20), z: 0 }, i === o.ride) !== 'done'; i++) { x += (o.v ?? 20) / 60; if (i === 300) r.mid = r.lead; if (i === o.leap) x += 60; if (r.state === 'off') break; } return r; };
  const a = go(); assert.equal(a.state, 'done'); assert(Math.abs(a.time - (285 - 1.5) / 20) < 0.1, a.time); assert.equal(a.helped, false); assert.equal(go({ ride: 100 }).helped, true); assert.equal(go({ leap: 100 }).state, 'off');
  assert.equal(a.step(1, { x: 0, y: 0, z: 0 }), 'done'); const t = a.time; assert.equal(a.time, t);
  const slow = go({ v: 15, best: a.points }), fast = go({ v: 30, best: a.points }); assert(slow.mid < -20 && fast.mid > 40, `${slow.mid} ${fast.mid}`);
  // the goal is a landing: near, and at most 25 m over ground or roof; a bridge at its roadway, not under it
  const G = { X: 0, Z: 0 }, B = { X: 0, Z: 0, Y: 41 }; assert(there(G, { x: 9, y: 300, z: 9 }, 25)); assert(!there(G, { x: 0, y: 26, z: 0 }, 26)); assert(!there(G, { x: 15, y: 0, z: 1 }, 0)); assert(there(B, { x: 0, y: 41, z: 0 }, 0) && !there(B, { x: 0, y: 2, z: 0 }, 0) && !there(B, { x: 0, y: 67, z: 0 }, 26));
  { const r = makeRun({ X: 100, Z: 0 }, { x: 0, y: 60, z: 0 }); for (let x = 0; x < 200; x++) r.step(0.05, { x, y: 60, z: 0 }, false, 60); assert.equal(r.state, 'run', 'flown over'); }
  // a race: 285 m in 14.2 s against trains of 20 and of 10 s; too early; on the train
  const rush = (arr, o = {}) => { const r = makeRace({ X: 300, Z: 0 }, { x: 0, y: 0, z: 0 }, 1000, 1000 + arr); let x = 0; for (let t = 990; t < 1100; t += 0.05) { if (t >= (o.go ?? 1000)) x += 1; const s = r.step(t, { x, y: 0, z: 0 }, t > o.on); if (s !== 'wait' && s !== 'run') break; } return r; };
  { const r = rush(20); assert.equal(r.state, 'won'); assert(Math.abs(r.ahead - 5.7) < 0.2, r.ahead); } assert.equal(rush(10).state, 'lost'); assert.equal(rush(20, { go: 995 }).state, 'early'); assert.equal(rush(20, { on: 1005 }).state, 'aboard');
  // a parcel: fetched, then on time, late, lost by a leap; a leap by train is none; the hour changed by hand costs nothing, the clock put on by a skipped ride does
  const bring = (o = {}) => { const p = { x: 50, y: 0, z: 0 }, r = makeParcel({ X: 0, Z: 0 }, { X: 1000, Z: 0 }, 60, p); let t = 0; for (let i = 0; i < 4000; i++) { t += 0.05; if (i === 300) { p.x += o.leap ?? 0; t += o.jump ?? 0; } p.x += r.state === 'fetch' ? -1 : (o.v ?? 1.5); const s = r.step(t, p, !!o.ride && i >= 299 && i <= 301); if (s !== 'fetch' && s !== 'carry') break; } return r.state; };
  assert.equal(bring(), 'done'); assert.equal(bring({ v: 0.5 }), 'late'); assert.equal(bring({ leap: 200 }), 'lost'); assert.equal(bring({ leap: 200, ride: 1 }), 'done'); assert.equal(bring({ jump: 900 }), 'done'); assert.equal(bring({ jump: 900, ride: 1 }), 'late'); assert.equal(allowed(3600), 720); assert.equal(allowed(3600, 1200), 1560);
  // ghosts: true to 5 cm, small, smooth, and never trusted
  let q = [12345.6, 3, -20111.1]; const way = Array.from({ length: 2400 }, (_, i) => q = [q[0] + 12 * Math.sin(i / 9), 40 + 30 * Math.sin(i / 7), q[2] + 14 * Math.cos(i / 23)]), s = pack(way), back = unpack(s); assert.equal(back.length, way.length); assert(back.every((p, i) => p.every((n, k) => Math.abs(n - way[i][k]) < 0.0501))); assert(s.length < 14000, s.length); assert.deepEqual(unpack(pack([[-1, 2, 3]])), [[-1, 2, 3]]);
  assert.throws(() => unpack(btoa('\x80'))); assert(ghostAt(way, 5 * STEP).every((n, k) => Math.abs(n - way[5][k]) < 1e-6)); const m = ghostAt(way, 5.5 * STEP); assert(Math.abs(m[0] - (way[5][0] + way[6][0]) / 2) < 1); assert(ghostAt(way, 1e9).every((n, k) => Math.abs(n - way.at(-1)[k]) < 1e-6)); assert.equal(clock(83.44), '1:23.4'); assert.equal(clock(59.97), '1:00.0');
  const f = new URL('../data/book.json', import.meta.url); if (existsSync(f)) { const b = JSON.parse(readFileSync(f)); assert(b.places.length === 120 && b.trials.length === 40 && b.races.length === 15 && b.trials.every(t => t.slice(2).every(Number.isFinite)) && b.trials.filter(t => t.length > 7).length > 10 && b.places.every(p => p[4].length > 10)); }
  console.log(`trials ok: a ghost of 20 minutes is ${s.length} characters`);
}
