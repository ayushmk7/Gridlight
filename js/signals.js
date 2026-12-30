// What ground markings, cars, signal heads and pedestrians share. Pure functions, no three.js.
// Self-check: node js/signals.js

// Distances (m) from the crossing road's curb line, outward along the approach.
export const ROAD = { crossNear: 0.6, crossFar: 4.0, stop: 5.2 };

// For whoever fills instance buffers. send: only the first n entries of a buffer go to the graphics card.
export function send(a, n) {
  const span = a.span ??= { start: 0, count: 0 }; // three empties the list as it uploads
  span.start = 0; span.count = n * (a.itemSize ?? a.stride); a.updateRanges.length = 1; a.updateRanges[0] = span; a.needsUpdate = true;
}
// The view as a cone, `turn` radians wider on every side and with `margin` metres round it (for shadows and reflections of what stands
// outside). F: where the camera looks.
export function viewCone(camera, F, margin, turn, out = {}) {
  const half = Math.min(1.5, Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect)) + turn), back = margin / Math.sin(half), p = camera.position;
  out.x = p.x - F.x * back; out.y = p.y - F.y * back; out.z = p.z - F.z * back; out.fx = F.x; out.fy = F.y; out.fz = F.z; out.edge = Math.cos(half) ** 2; out.half = half;
  return out;
}
export function inCone(c, x, y, z) {
  x -= c.x; y -= c.y; z -= c.z;
  const f = x * c.fx + y * c.fy + z * c.fz;
  return f > 0 && f * f >= c.edge * (x * x + y * y + z * z);
}

if (typeof process !== 'undefined' && process.argv?.[1]?.endsWith('signals.js')) {
  const assert = (ok, m) => { if (!ok) throw new Error(m); };
  const cone = viewCone({ fov: 60, aspect: 1.6, position: { x: 5, y: 2, z: 0 } }, { x: 0, y: 0, z: -1 }, 10, 0);
  assert(inCone(cone, 5, 2, -50) && inCone(cone, 5, 2, 9.9) && !inCone(cone, 5, 2, 40) && !inCone(cone, 95, 2, -20), 'view cone');
  console.log('signals ok');
}
