// Picture quality: Low, Medium, High or Auto, in the pause menu and kept in the browser. ?preset=low|medium|high|auto for one visit.
// Only numbers and passes change, never a define: no preset compiles a shader. Nothing the hero can touch is hidden: fewer people and cars means that fewer
// come next, out of sight. High is the picture as every module makes it. Phones (ctx.quality 0) have a plainer picture from the start; there the
// presets change sharpness, people and cars.
const PRESETS = { // people, cars, trees: shares; trees: how far off woods stand at full number. fog, shadow, clouds: picture sizes
  high: { sharp: 1.5, ao: true, ssr: true, mirror: true, rays: true, bloom: true, detail: 1, fog: 2, clouds: 800, shadow: 3072, people: 1, cars: 1, trees: 1 },
  medium: { sharp: 1.25, ao: true, ssr: false, mirror: true, rays: true, bloom: true, detail: 1, fog: 4, clouds: 560, shadow: 2048, people: 0.7, cars: 0.8, trees: 0.8 },
  low: { sharp: 1, ao: false, ssr: false, mirror: false, rays: false, bloom: true, detail: 0, fog: 4, clouds: 400, shadow: 1024, people: 0.4, cars: 0.5, trees: 0.6 },
};
const LADDER = [['high', 1.5], ['high', 1.15], ['medium', 1], ['low', 1], ['low', 0.75]], STORE = 'gridlight.quality'; // Auto goes down it, at most one step in 10 s, and never up during a visit

export function install(ctx) {
  const $ = id => document.getElementById(id), query = new URLSearchParams(location.search), test = query.has('preset') || query.has('shot'), kept = (() => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } })();
  const save = () => { if (!test) try { localStorage.setItem(STORE, JSON.stringify({ choice, level })); } catch {} };
  let choice = query.get('preset') ?? (test ? 'high' : kept.choice); if (!Object.hasOwn(PRESETS, choice ?? '')) choice = 'auto';
  let level = choice === 'auto' && !test ? Math.min(LADDER.length - 1, Math.max(0, (kept.level | 0) - 1)) : 0; // one step better than last time, which may have been a busy hour
  let was = '', pace = 0, slow = 0, before = Infinity, from = 0, changed = 0, stuck = false, first = true, shadow = null, due = 0; const jobs = [], K = ctx.knobs = {}; ctx.steps = []; // steps: [when, before, after]
  const says_ = () => { // what the choice changes on this device
    if (choice === 'auto') return 'Starts at High and goes down a step when the picture stays under 40 a second.' + (level ? ` Now: ${{ high: 'High, less sharp', medium: 'Medium', low: 'Low' }[LADDER[level][0]]}.` : '');
    const p = PRESETS[choice], low = choice === 'low'; if (choice === 'high') return ctx.quality ? 'Everything on.' : 'Sharpest picture, all people and cars.';
    return [devicePixelRatio > p.sharp && `${low ? 'Least' : 'A little less'} sharp.`, ctx.quality && (low ? 'No reflections, light shafts or soft corner shade, plainer windows and shadows.' : 'No reflections in glass, coarser fog and shadows.'),
      `${low ? 'About half the' : 'Fewer'} people as you move on, fewer cars from your next visit.`].filter(Boolean).join(' ');
  };
  const now = () => choice === 'auto' ? LADDER[level] : [choice, PRESETS[choice].sharp];
  function go() {
    const [name, sharp] = now(), p = PRESETS[name], label = `${name} ${sharp}`; Object.assign(K, p, { sharp });
    if (label !== was && !first) ctx.steps.push([performance.now(), was, label]); was = label; changed = performance.now(); slow = pace = 0;
    if (ctx.ao) ctx.ao.enabled = p.ao && query.get('ao') !== 'off'; if (ctx.ssr) ctx.ssr.off = !p.ssr; if (ctx.rays) ctx.rays.enabled = p.rays && query.get('rays') !== 'off'; if (ctx.bloom) ctx.bloom.enabled = p.bloom;
    if (ctx.quality) for (const u of [ctx.facadeDetail, ctx.skinLight]) if (u) u.value = p.detail;
    jobs.length = 0; jobs.push(() => ctx.sharp(sharp), () => ctx.rays?.size?.(p.fog)); shadow = ctx.quality ? p.shadow : null; // one picture gets its new size at a time
    draw();
  }
  ctx.setQuality = q => { choice = q; level = due = 0; before = Infinity; stuck = false; go(); save(); };
  if (query.has('steps')) ctx.setStep = n => { choice = 'auto'; level = n; stuck = true; go(); }; // for tests
  const still = () => ctx.view.mode !== 'play' || !!document.querySelector('dialog[open]') || ctx.player?.grounded && Math.hypot(ctx.player.vel.x, ctx.player.vel.z) < 0.5;
  ctx.onUpdate(dt => {
    if (due && (performance.now() - due > 15000 || still())) { due = 0; go(); save(); }
    if (first) { go(); first = false; for (const f of jobs.splice(0)) f(); if (shadow) ctx.sun?.shadow.resize?.(shadow); shadow = null; return; } // before the first picture: all at once
    if (jobs.length) jobs.shift()(); else if (shadow && dt < 0.025 && still()) { ctx.sun?.shadow.resize?.(shadow); shadow = null; } // the largest one: never on the move, nor in a long frame
  });
  // Called by main.js for every picture in play, s. Below about 40 a second for 3 s: one step down. If that gains nothing (a 30 Hz screen, a battery saver,
  // a slow processor) it is undone for good. New picture sizes can cost a frame of 50 to 90 ms, so a step waits up to 15 s for a menu, a map or a hero at rest.
  ctx.measure = raw => {
    if (choice !== 'auto' || stuck || due) return;
    pace ||= raw; pace += (raw - pace) * Math.min(1, raw * 2); // averaged over about half a second
    slow = Math.max(0, slow + (raw > 0.025 ? raw : -raw));
    if (slow < 3 || performance.now() - changed < 10000) return;
    if (pace > before * 0.9) { stuck = true; level = from; due = performance.now(); return; }
    const sharp = l => Math.min(devicePixelRatio, LADDER[l][1]); let next = level + 1; while (LADDER[next]?.[0] === LADDER[level][0] && sharp(next) === sharp(level)) next++; // a step that changes nothing on this screen
    if (!LADDER[next]) { stuck = true; return; }
    before = pace; from = level; level = next; due = performance.now();
  };

  const pick = $('pause-quality'), says = $('pause-quality-says');
  function draw() { if (pick) { pick.value = choice; says.textContent = says_(); } }
  if (pick) pick.onchange = e => ctx.setQuality(e.target.value);
}
