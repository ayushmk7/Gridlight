// Auto tour and free flight. ctx.view = { mode: 'tour' | 'fly' | 'play', path, setMode(mode), place(position, target), open(target, fov) }
import * as THREE from 'three';
import { BOX } from './geo.js';

const STEP = 4, SPEED = 26, FLOOR = 1.7, N = 10254; // N: points of the tour, laid by world.js; with STEP and SPEED they give its pace

export function install(ctx, canvas) {
  const { camera } = ctx, path = Array.from({ length: N }, () => new THREE.Vector3());
  const P = new THREE.Vector3(), T = new THREE.Vector3(), V = new THREE.Vector3(), eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const keys = new Set();
  let s = 0, yaw = 0, pitch = 0, face = null, clock = 0, narrow = 0; // face: what the opening looks at, clock: s since then, narrow: its field of view
  const WIDE = camera.fov, lens = fov => { if (narrow && Math.abs(camera.fov - fov) > 0.01 && !document.body.classList.contains('choosing')) { camera.fov = fov; camera.updateProjectionMatrix(); } };
  const sample = (out, d) => {
    const f = ((d / STEP) % N + N) % N, i = Math.floor(f);
    return out.copy(path[i]).lerp(path[(i + 1) % N], f - i);
  };
  const aim = () => { eul.setFromQuaternion(camera.quaternion); yaw = eul.y; pitch = eul.x; };
  const poseOnTour = () => {
    sample(P, s); sample(T, s + 45);
    if (face) T.lerp(V.copy(face).sub(P).setLength(45).add(P), 1 - THREE.MathUtils.smoothstep(s, 200, 900));
    if (narrow) lens(THREE.MathUtils.lerp(narrow, WIDE, THREE.MathUtils.smoothstep(s, 200, 900)));
    camera.position.copy(P);
    camera.lookAt(T);
  };

  // three's lookAt() takes the target from the floating origin; every caller has true coordinates.
  const m = new THREE.Matrix4(), to = new THREE.Vector3(); camera.lookAt = (x, y, z) => { camera.quaternion.setFromRotationMatrix(m.lookAt(camera.position, x.isVector3 ? x : to.set(x, y, z), camera.up)); };
  const view = ctx.view = {
    mode: 'fly',
    path,
    setMode(mode) {
      if (mode === 'play' && !(ctx.avatar && ctx.player)) return; // nobody to play yet
      if (mode === 'tour') { // cut to the nearest point of the loop
        let best = Infinity;
        path.forEach((p, i) => { const d = p.distanceToSquared(camera.position); if (d < best) { best = d; s = i * STEP; } });
      } else aim();
      view.mode = mode;
    },
    open(target, fov) { face = target; narrow = fov; s = clock = 0; if (view.mode === 'tour') poseOnTour(); else { view.place(path[0], target); lens(fov); } camera.updateMatrixWorld(); }, // a slow drift past one view, then the tour; it stands still where motion is reduced
    place(position, target) { camera.position.copy(position); camera.lookAt(target); view.setMode('fly'); },
  };
  poseOnTour();
  aim();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) view.mode = 'tour';

  const MOVES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight']);
  addEventListener('keydown', e => {
    if (!MOVES.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
    const onControl = e.target.closest?.('button, input, select, summary');
    if (onControl && !e.code.startsWith('Key')) return; // Space presses the focused control
    e.preventDefault(); // also stops letters from picking options in a focused select
    keys.add(e.code);
    if (view.mode === 'tour' && !e.code.startsWith('Shift')) view.setMode('fly');
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  const touches = new Map();
  const push = new THREE.Vector3(); // two-finger drag, metres still to travel
  canvas.addEventListener('pointerdown', e => {
    document.activeElement?.blur();
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener('pointermove', e => {
    const p = touches.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1];
    if (view.mode === 'tour') { if (Math.hypot(dx, dy) < 4) return; view.setMode('fly'); }
    p[0] = e.clientX; p[1] = e.clientY;
    if (touches.size > 1) { push.x -= dx * 0.2; push.z -= dy * 0.2; return; }
    yaw += dx * 0.0032;
    pitch = THREE.MathUtils.clamp(pitch + dy * 0.0032, -1.5, 1.5);
  });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => touches.delete(e.pointerId));

  const down = (...codes) => (codes.some(c => keys.has(c)) ? 1 : 0);
  const vel = new THREE.Vector3(), from = new THREE.Vector3();
  let close = null; const seen = new THREE.Vector3(); // only what stands within 300 m is looked at
  const near = 1.2, inside = (x, y, z) => close.some(t => Math.abs(x - t.x) < t.w / 2 + near && Math.abs(z - t.z) < t.d / 2 + near && y < t.y1 + near && y > t.y0 - near);
  // Slides along walls and roofs, one axis at a time. ponytail: tiers are plain boxes here; round and cut corners stop you a little early.
  const slide = (a, b) => {
    if (!close || seen.distanceToSquared(a) > 1e4) { seen.copy(a); close = ctx.tiers.filter(t => Math.abs(t.x - a.x) < t.w / 2 + 300 && Math.abs(t.z - a.z) < t.d / 2 + 300); }
    if (inside(a.x, a.y, a.z)) return; // placed inside something: let it out
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / 3)), dx = (b.x - a.x) / n, dy = (b.y - a.y) / n, dz = (b.z - a.z) / n;
    let { x, y, z } = a;
    for (let i = 0; i < n; i++) { if (!inside(x + dx, y, z)) x += dx; if (!inside(x, y, z + dz)) z += dz; if (!inside(x, y + dy, z)) y += dy; }
    b.set(x, y, z);
  };
  ctx.onUpdate(dt => {
    if (view.mode === 'play') { ctx.player.frame(dt); camera.updateMatrixWorld(); return; }
    if (view.mode === 'tour') { s += SPEED * dt * (face ? 0.15 * THREE.MathUtils.smoothstep(clock += dt, 6, 14) + 0.85 * THREE.MathUtils.smoothstep(clock, 20, 60) : 1); poseOnTour(); camera.updateMatrixWorld(); return; }
    if (vel.lengthSq() > 1) lens(camera.fov + (WIDE - camera.fov) * Math.min(1, dt * 2)); // the opening's lens until somebody flies off
    camera.quaternion.setFromEuler(eul.set(pitch, yaw, 0));
    const speed = 22 + Math.max(0, camera.position.y) * 0.35;
    V.set(down('KeyD') - down('KeyA'), 0, down('KeyS') - down('KeyW')).applyQuaternion(camera.quaternion);
    V.y += down('KeyE', 'Space') - down('KeyQ', 'ShiftLeft', 'ShiftRight');
    vel.lerp(V.multiplyScalar(speed), 1 - Math.exp(-dt * 7));
    from.copy(camera.position); camera.position.addScaledVector(vel, dt);
    if (push.lengthSq() > 1e-4) {
      const k = 1 - Math.exp(-dt * 10);
      camera.position.add(V.copy(push).multiplyScalar(k).applyQuaternion(camera.quaternion));
      push.multiplyScalar(1 - k);
    }
    const p = camera.position;
    p.x = THREE.MathUtils.clamp(p.x, BOX.x0 - 1200, BOX.x1 + 1200);
    p.z = THREE.MathUtils.clamp(p.z, BOX.z0 - 1200, BOX.z1 + 1200);
    p.y = THREE.MathUtils.clamp(p.y, FLOOR, 1500);
    if (from.distanceToSquared(p) > 1e-8) slide(from, p);
    camera.updateMatrixWorld();
  });
}
