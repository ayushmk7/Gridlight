// The map in the corner while playing: a round piece of the city (js/realmap.js), turned so that up is where you look. N or the pause menu switches it; the big map (M) is bigmap.js.
import { ROT } from './geo.js';
const STORE = 'gridlight.corner'; // a new name: `gridlight.map` was switched off by people who pressed M to open a map
export const WATER = '#17354d', AIM = '#8fe0ff'; // AIM: the waypoint
export const metres = m => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;

// Is this key press the one for `action`? By letter, not place, since M sits elsewhere on some keyboards; by place where the alphabet has no M.
export function hit(ctx, e, action, letter) {
  if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('select, input:not([type=checkbox], [type=range])')) return false; // defaultPrevented: the player gave the key to another action
  const own = `Key${letter.toUpperCase()}`, code = ctx.player?.code?.(action) ?? own;
  return code === own && /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === letter : e.code === code;
}

export function install(ctx) {
  import('./realmap.js').then(m => m.install(ctx)).catch(e => console.error('[realmap.js] load:', e)); // ctx.cityMap
  const box = document.getElementById('map'), tick = document.getElementById('pause-map');
  if (!box) return;
  const view = box.querySelector('canvas'), place = box.querySelector('span'), cap = box.querySelector('kbd'), g = view.getContext('2d');
  let on = true, reach = 140, said = '', name = '', asked = { x: 1e9, z: 0 };
  try { on = localStorage.getItem(STORE) !== 'off'; } catch {}
  const show = v => { on = v; box.hidden = !v; if (tick) tick.checked = v; try { localStorage.setItem(STORE, v ? 'on' : 'off'); } catch {} };
  box.hidden = !on;
  if (tick) { tick.checked = on; tick.onchange = () => show(tick.checked); }
  // Early (true), because the menus keep their keys to themselves.
  addEventListener('keydown', e => { if (ctx.view.mode === 'play' && !document.querySelector('#hero[open], #photo[open]') && hit(ctx, e, 'corner', 'n')) { e.preventDefault(); show(!on); } }, true);

  ctx.onUpdate(dt => {
    const p = ctx.player?.body?.p, cam = ctx.player?.cam;
    if (!p || !cam || ctx.view.mode !== 'play') return;
    const city = ctx.cityMap; if (!on || ctx.bigmap?.isOpen || !city) return;
    const px = Math.round(view.clientWidth * Math.min(2, devicePixelRatio)); if (!px) return;
    if (view.width !== px) view.width = view.height = px;
    const v = ctx.player.body.v, r = px / 2, yaw = cam.yaw;
    reach += (140 + 2 * Math.min(50, Math.hypot(v.x, v.z)) - reach) * (1 - Math.exp(-1.5 * dt)); // fast: see further
    const k = r / reach;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = WATER; g.fillRect(0, 0, px, px);
    g.translate(r, r); g.rotate(yaw); g.scale(k, k); g.translate(-p.x, -p.z);
    const sheet = { x: p.x, z: p.z, w: view.clientWidth, h: view.clientWidth, k: k * view.clientWidth / px, phi: yaw, dpr: px / view.clientWidth };
    city.ground(g, sheet); if (ctx.bigmap?.waypoint) { g.strokeStyle = AIM; city.trail(g, sheet, p); }
    if (ctx.transit) { const a = 7 * px / 168 / k, doors = new Path2D(); for (const e of ctx.transit.net.entrances) if (e.enter && Math.abs(e.x - p.x) < reach && Math.abs(e.z - p.z) < reach) doors.rect(e.x - a / 2, e.z - a / 2, a, a); g.lineWidth = a / 3; g.strokeStyle = '#10141c'; g.fillStyle = '#f3efe6'; g.stroke(doors); g.fill(doors); } // subway entrances
    const pin = ctx.player.anchor;
    if (pin) { g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 2.2 / k; g.beginPath(); g.moveTo(p.x, p.z); g.lineTo(pin.x, pin.z); g.stroke(); g.beginPath(); g.arc(pin.x, pin.z, 4 / k, 0, 7); g.fill(); }
    const u = px / 168, north = yaw - ROT, goal = ctx.bigmap?.waypoint;
    // The hero, pointing where the body faces, and north on the rim.
    g.setTransform(u, 0, 0, u, r, r); g.rotate(Math.PI - ctx.player.rig.yaw + yaw);
    g.beginPath(); g.moveTo(0, -9); g.lineTo(6.5, 7); g.lineTo(0, 3.5); g.lineTo(-6.5, 7); g.closePath(); g.fillStyle = '#ffc46b'; g.strokeStyle = '#1b1408'; g.lineWidth = 1.5; g.fill(); g.stroke();
    g.setTransform(u, 0, 0, u, r + Math.sin(north) * 73 * u, r - Math.cos(north) * 73 * u);
    g.beginPath(); g.arc(0, 0, 8, 0, 7); g.fillStyle = '#10141c'; g.fill(); g.fillStyle = '#f3efe6'; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', 0, 0.5);

    if (goal) { // its place, or an arrow on the rim with the metres
      const dx = goal.x - p.x, dz = goal.z - p.z, far = Math.hypot(dx, dz), a = Math.atan2(dx, -dz) + yaw, d = Math.min(far * k / u, 74), sx = Math.sin(a), sy = -Math.cos(a);
      g.setTransform(u, 0, 0, u, r + sx * d * u, r + sy * d * u); g.rotate(a); g.fillStyle = AIM; g.strokeStyle = '#0c1a22'; g.lineWidth = 1.5;
      g.beginPath(); if (d < 74) g.arc(0, 0, 5, 0, 7); else { g.moveTo(0, -8); g.lineTo(8, 6); g.lineTo(-8, 6); g.closePath(); } g.stroke(); g.fill();
      g.setTransform(u, 0, 0, u, r + sx * Math.max(16, d - 24) * u, r + sy * Math.max(16, d - 24) * u); g.font = '600 12px system-ui, sans-serif'; g.lineWidth = 3; g.lineJoin = 'round';
      const text = metres(far); g.strokeText(text, 0, 0); g.fillText(text, 0, 0);
    }

    if (Math.hypot(p.x - asked.x, p.z - asked.z) > 6 && city.ready) { asked = { x: p.x, z: p.z }; name = city.placeName(p.x, p.z); }
    if (name !== said) { place.textContent = said = name; cap.textContent = (ctx.player.code?.('map') ?? 'KeyM').replace(/^(Key|Digit)/, ''); }
  });
}
