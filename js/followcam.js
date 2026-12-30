// Spring-arm camera for play. It hangs behind the hero, looks where the hero is heading, and never enters a wall.
import * as THREE from 'three';

export const CAM = {
  arm: 4.4, armFast: 2.6, up: 1.55, side: 0.45,   // m; armFast is added at full speed; side: hero sits a little left of centre
  body: 0.85, near: 0.45,                         // m kept free around the lens; near plane in play
  fov: 58, fovFast: 15, slow: 13, fast: 48,       // degrees; m/s between which the wide view fades in
  lead: 0.055,                                    // s of travel looked ahead
  armClimb: 1.4, climbSide: 0.5,                  // m further back on a wall; rad off its normal that is left alone
  roll: 0.0011, rollMax: 0.075,                   // rad per m/s2 of sideways pull
  wait: 1.1, turn: 1.5, tilt: -0.14, tiltAir: 0.03, // s without looking before it recentres, rad/s, resting pitch on foot and in the air
  show: 0.006, tiltUp: 0.55,                      // rad per degree of view: how near the top edge the next ledge may sit; steepest look up for it
  ahead: 0.15,                                    // s of warning before a corner cuts the view
  shorten: 26, lengthen: 2.6, lengthenFoot: 3.6,                     // 1/s
  lens: 0.3,                                      // m to any wall that is always kept, whatever else has to give
  apart: 1.6,                                     // m to a hero in the air that is kept where there is room
  jolt: 190,                                      // m/s2 at most by which its way against the hero changes, as seen in the picture: 5 cm in 1/60 s
  most: 0.45,                                     // m the lens may move against the hero in 1/60 s, turning the view aside
  keep: 1.9, dodge: 10, share: 0.7, foot: 0.3,               // m of arm below which it goes up and round to the side to get out of a tight place; 1/s; how much of that the view turns, so that the way ahead stays in the picture; rad the hero may stand under the middle of it then
  aimSide: 1.05, aimArm: 0.82, aimUp: 0.12, rush: 0.9, // aiming: m to the side, so that the hero is never behind the crosshair, share of the arm, m up; m it falls behind a run faster than a sprint
  room: 1.7,                                      // m of clear space beside the shoulder the camera looks over; else it changes sides
  steep: 1.5, flat: 0.6,                          // rad: how far up and down one can look; above it the arm sinks only a third as fast as the view rises, so that neither the street nor the hero is in the way of the sky
  eyesAside: 0.42,                                // m off the middle in the passage between two cars, as far as the hero gets there: nearer to its walls than their own body the eyes never are
  eyes: 1.62, eyesIn: 1.1, eyesOut: 1.8,           // where there is no room behind the hero the lens goes to their eyes: m above the feet; m of arm below which, and above which it comes out again
  shake: 0.045, calm: 1.5,                        // rad at full trauma; trauma lost per second
  soft: 10, softest: 0.6, tight: 1.6, easy: 2.3,              // beside a train, bus, cab or boat the lens drifts to its place: 1/s; m of the way that pull on it; m from the hero at an open door, to get through it with them; m/s it may be faster than the hero, or move against them
  carFov: 68, carArm: 2.5, carLeast: 1.9, carSide: 0.55, carOff: 0.6, carNear: 0.1, carEase: 10, // in a train or a bus: degrees; m of arm, and least where there is room; m beside the hero; rad the hero may stand off the middle; near plane; 1/s
  hips: 0.95, sink: 1.2, rise: 0.9,               // m above the feet; m the hips are under when the lens goes under with them, and when it comes back up
  armUnder: 3.4, upUnder: 1.25, nearUnder: 0.12, farUnder: 90, skin: 0.2, pool: 0.7, // under water: arm, height, near and far plane; m the lens keeps from the surface on either side; least depth of water it goes into
};
const { clamp } = THREE.MathUtils, ease = (rate, dt) => 1 - Math.exp(-rate * dt), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
// Critically damped spring, exact for any time step: s = { x, v }, w: 1/s.
export function spring(s, to, w, dt) { const y = s.x - to, k = (s.v + w * y) * dt, e = Math.exp(-w * dt); s.v = (s.v - w * k) * e; s.x = to + (y + k) * e; return s.x; }
const noise = (t, k) => Math.sin(t * 31 + k * 1.7) * 0.5 + Math.sin(t * 47.3 + k * 4.1) * 0.3 + Math.sin(t * 73.1 + k * 2.3) * 0.2; // smooth, -1..1

export function makeFollowCam(ctx, world, still) { // still: reduced motion media query
  const { camera } = ctx, F = new THREE.Vector3(), Rt = new THREE.Vector3(), U = new THREE.Vector3(), P = new THREE.Vector3(), O = new THREE.Vector3(), want = new THREE.Vector3(), want2 = new THREE.Vector3(), rel = new THREE.Vector3(), was = new THREE.Vector3();
  const eul = new THREE.Euler(0, 0, 0, 'YXZ'), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), B = world.B, r = CAM.body, S = () => ({ x: 0, v: 0 });
  const near = S(), arm = S(), wide = S(), high = S(), roll = S(), dip = S(), side = S(), offY = S(), offP = S(), seeY = S(), seeP = S(), lx = S(), ly = S(), lz = S(), low = S(), eye = S(), springs = [eye, near, offY, offP, seeY, seeP, wide, high, roll, dip, lx, ly, lz, low];
  let quiet = 9, snap = 0, lastX = 0, lastZ = 0, before = null, trauma = 0, clock = 0, shoulder = 1, fresh = true, behind = 0, held = 0, ay = 0, ap = 0, ox = 0, oy = 0, oz = 0, long = 1, goY = 0, goP = 0;
  let wet = false, below = false, sunk = false, level = 0, rim = 0.5; // below: the hero is deep enough for the lens to go under; sunk: it is under; level: of the water; rim: m it stays over it; low: 0..1, the framing under water
  const gap = (x, y, z, m) => { // m from the nearest wall, up to m
    m = world.gap(x, y, z, m);
    for (const i of world.postsAt(x, z) ?? []) { const q = world.posts[i]; if (y > q[3] && y < q[4]) m = Math.min(m, Math.hypot(x - q[0], z - q[1]) - q[2]); }
    return m;
  };
  // Doors, roofs and gangways move the wanted place by a metre at once. There the lens is let go and drifts after it, along a clear way; hidden from the hero, it goes to the last place on their way that it sees.
  const at = new THREE.Vector3(), go = new THREE.Vector3(), lag = new THREE.Vector3(), aim = new THREE.Vector3(), trail = Array.from({ length: 24 }, () => new THREE.Vector3()), to = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0); let loose = 0, turned = 0, blind = 0, step = 0; // trail: where the hero's shoulders were, every 0.2 m; at, go: lens against the hero and its speed; lag: lens minus the place P it would have
  const open = (a, b) => world.ray(a.x, a.y, a.z, b.x, b.y, b.z) > 1;
  const lastSeen = a => { for (let i = 0; i < 24; i++) { const q = trail[(step + 24 - i) % 24]; if (open(a, q)) return q; } };
  const calm = (d, vel, dt, own, most) => d.length() > most ? d.addScaledVector(vel, dt).clampLength(0, own + most).addScaledVector(vel, -dt) : d; // a step against the hero, no faster than allowed
  function drift(dt, pos, vel, speed) { // P in, P out; true: no clear way was left
    if (!loose) go.set(0, 0, 0), blind = 0, trail.forEach(q => q.copy(O));
    at.applyAxisAngle(Y, c.yaw - turned); go.applyAxisAngle(Y, c.yaw - turned);
    loose = c.soft ? 2 : loose - dt; const from = rel.copy(pos).add(at), firm = 1 + 6 * Math.max(0, 1 - loose) /* away from it: a second as before, then ever tighter */, w = CAM.soft * firm, sees = open(from, O); if (O.distanceToSquared(trail[step]) > 0.04) trail[step = (step + 1) % 24].copy(O); blind = sees ? 0 : blind + dt;
    const tight = gap(from.x, from.y, from.z, CAM.lens); const room = () => gap(stood.x, stood.y, stood.z, CAM.lens) > 0.05; let stay = false; if (c.on && c.on === onP) { onAt.x.x = rode.x; onAt.y.x = rode.y; onAt.z.x = rode.z; outOf(onP, onAt, stood); stay = room(); } if (!stay) { stood.copy(drawn); stay = room(); } // where it stands: beside the hero on a train that moves, else in the street
    const free = v => clear(v) || tight < CAM.lens && !sunk && gap(v.x, v.y, v.z, CAM.lens) >= Math.max(tight - 1e-4, 0.05) /* the turn of the view may bring it nearer than that: then out again in small steps too */ && v.y > world.ground(v.x, v.z, v.y) + 0.35; // out of a car it starts nearer to a wall than it may be outside: from there no nearer
    if (blind < 1.2 && loose > 0 && from.distanceToSquared(P) < 64) for (const goal of sees ? [P, O] : [lastSeen(from) ?? O, P]) {
      aim.copy(goal); if (goal === P && c.soft === 2) aim.sub(O).clampLength(0, CAM.tight).add(O); aim.sub(from); const l = aim.length(), most = CAM.softest + (goal === P ? 0 : speed * 2 / w); if (l > most && loose > 1) aim.multiplyScalar(most / l);
      const e = Math.exp(-w * dt), k = want2.copy(go).addScaledVector(aim, -w).multiplyScalar(dt); // the spring above, in three axes, from here to aim
      to.copy(k).sub(aim).multiplyScalar(e).add(aim); calm(to, vel, dt, speed * dt, CAM.easy * dt * firm * firm).add(from); if (!clear(to)) { pushOut(to, CAM.lens + 0.02, 3); calm(k.copy(to).sub(from), vel, dt, speed * dt, CAM.easy * dt * firm * firm).add(from); if (free(k)) to.copy(k); else if (stay) continue; } if (!free(to) || !open(from, to)) continue;
      const far = to.distanceTo(from) > 0.35 + speed * dt; go.copy(to).sub(from).divideScalar(dt); if (far) go.set(0, 0, 0); P.copy(to); return far; // pushed out of a bank all at once: that is a cut
    }
    if (stay && (speed < 12 || c.on || held < 2) /* faster than any runner: a frame or two, as in the open */ && blind < 1.2 && loose > 0 && from.distanceToSquared(P) < 64 && stood.distanceToSquared(pos) < 64) { P.copy(stood); go.set(0, 0, 0); return false; } // the hero, or the turn of the view, took it into a wall: it stands still until there is a way
    loose = 0; return at.distanceTo(was) > 0.05 || c.cut || from.distanceTo(P) > 0.35;
  }
  // Room for the lens between bed and surface.
  const pool = (x, z) => world.water(x, z, level - 1) === level && level - world.ground(x, z, level - 1) > CAM.pool;
  const clear = v => gap(v.x, v.y, v.z, CAM.lens) >= CAM.lens && (sunk ? pool(v.x, v.z) && v.y < level - CAM.skin + 1e-6 && v.y > world.ground(v.x, v.z, v.y) + CAM.lens - 1e-6 : v.y > Math.max(world.ground(v.x, v.z, v.y), world.water(v.x, v.z, v.y)) + (wet ? CAM.skin - 0.02 : 0.35));
  function pushOut(v, r, turns = 4) { // room beside a wall
    for (let turn = 0; turn < turns; turn++) {
      for (let n = world.near(v.x - r, v.z - r, v.x + r, v.z + r), i = 0; i < n; i++) {
        const id = world.list[i], soft = world.soft[id]; if (soft === 1) continue; let dx, dy, dz;
        world.flat(id, v.x, v.z); dx = world.dx; dz = world.dz; dy = v.y - clamp(v.y, world.lowAt(id, v.x - dx, v.z - dz), world.topAt(id, v.x - dx, v.z - dz));
        const d = Math.hypot(dx, dy, dz);
        if (d < r && d > 1e-4) v.addScaledVector(U.set(dx, dy, dz), (r + 1e-3 - d) / d);
      }
      for (const i of world.postsAt(v.x, v.z) ?? []) { const q = world.posts[i], dx = v.x - q[0], dz = v.z - q[1], d = Math.hypot(dx, dz) || 1, e = CAM.lens + q[2] + 1e-3 - d; if (e > 0 && v.y > q[3] && v.y < q[4]) { v.x += dx / d * e; v.z += dz / d * e; } }
    }
    if (sunk) { // between the banks, the bed and the surface
      for (let k = 0; k < 24 && !pool(v.x, v.z); k++) { v.x += (O.x - v.x) * 0.15; v.z += (O.z - v.z) * 0.15; }
      v.y = clamp(v.y, Math.min(world.ground(v.x, v.z, v.y) + CAM.lens + 0.05, level - CAM.skin), level - CAM.skin); return;
    }
    v.y = Math.max(v.y, Math.max(world.ground(v.x, v.z, v.y) + 0.5, world.water(v.x, v.z, v.y) + rim));
  }
  // How far the arm can reach from O when the view turns to (yaw, pitch), with the middle and four corners of the lens. Leaves its direction in ox, oy, oz.
  function reach(yaw, pitch, full) {
    F.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)); Rt.set(Math.cos(yaw), 0, -Math.sin(yaw)); U.crossVectors(Rt, F);
    ox = lx.x + Rt.x * side.x - F.x * full; oy = ly.x + dip.x - F.y * full; oz = lz.x + Rt.z * side.x - F.z * full;
    long = Math.hypot(ox, oy, oz) || 1; ox /= long; oy /= long; oz /= long; let free = long; const l = long + r;
    for (let i = 0; i < 5; i++) {
      const a = (i === 1 ? 1 : i === 2 ? -1 : 0) * 0.55, b = (i === 3 ? 1 : i === 4 ? -1 : 0) * 0.4;
      const t = world.ray(O.x, O.y, O.z, O.x + ox * l + Rt.x * a + U.x * b, O.y + oy * l + U.y * b, O.z + oz * l + Rt.z * a + U.z * b); if (t <= 1) free = Math.min(free, Math.max(0.35, t * l - r));
    }
    if (sunk) for (let k = 1; k < 7; k++) if (!pool(O.x + ox * long * k / 6, O.z + oz * long * k / 6)) return Math.min(free, Math.max(0.35, long * (k - 1) / 6)); // a bank
    return free;
  }
  // Inside a car the lens lives in the car's own space and never leaves its box: down the aisle behind the hero, and where the view goes across, aside along the car.
  const lens = { x: S(), y: S(), z: S() }, lens2 = { x: S(), y: S(), z: S() }, home = S(), L = {}, H = {}; let car = null, end = 1; // lens: in the space of car; home: 0..1, the framing of a car; end: which side along the car the lens is on
  const inCar = (P, a, o) => { const x = a.x - P.x, z = a.z - P.z; o.x = x * P.c + z * P.s; o.z = z * P.c - x * P.s; o.y = a.y - P.y - P.gx * x - P.gz * z; return o; };
  const outOf = (P, o, v) => { const X = o.x.x * P.c - o.z.x * P.s, Z = o.x.x * P.s + o.z.x * P.c; return v.set(P.x + X, P.y + o.y.x + P.gx * X + P.gz * Z, P.z + Z); };
  const wideAt = (K, x, m = K.half) => { const d = Math.max(K.x0 - x, x - K.x1), t = Math.min(d, 1.26 - d) + 0.2; return m + (Math.max(K.aisle, atEyes ? CAM.eyesAside : 0) - m) * clamp(t / 0.5, 0, 1); }; // the passage to the next car is narrow, 1.26 m long
  const bend = (K, x) => { const far = Math.max(K.x0 - x, x - K.x1), N = far > 0 && (x > 0 ? K.ahead : K.behind), P = K.P; if (!N) return 0; const X = N.x - P.x, Z = N.z - P.z, a = X * P.c + Z * P.s; return (Z * P.c - X * P.s + (x - a) * (N.s * P.c - N.c * P.s) / (N.c * P.c + N.s * P.s)) * Math.min(1, far / 1.26); }; // in a curve the middle of the next car lies beside the line of this one
  const least = K => K.x0 - (K.back ? 5.5 : 0), last = K => K.x1 + (K.front ? 5.5 : 0); // the arm of a hero in the passage reaches that far into the car behind
  const within = (K, a, e = 0.01) => a.x > least(K) - e && a.x < last(K) + e && Math.abs(a.z - bend(K, a.x)) < wideAt(K, a.x, K.side) + e && a.y > K.y0 - e && a.y < K.y1 + e;
  function cabin(dt, pos, vel, K) {
    const { P } = K, h = inCar(P, pos, H), { x, y, z } = lens; if (car !== P) since = 0; if (car && car !== P) { inCar(P, outOf(car, lens, want), L); const turn = K.yaw - carYaw; for (const k of ['x', 'y', 'z']) lens[k].x = L[k]; x.x = clamp(x.x, least(K), last(K)); /* a loaded game: the old car stands a picture behind */ if (Math.cos(turn) < 0) { x.v = -x.v; z.v = -z.v; end = -end; } }
    const fx = F.x * P.c + F.z * P.s, fz = F.z * P.c - F.x * P.s, l = Math.hypot(fx, fz) || 1, ax = fx / l, az = fz / l; carYaw = K.yaw; went.copy(camera.position); if (!car) went.add(lag);
    const first = !car || dt > 0.2, hop = !car && dt <= 0.2; car = P; c.cut = false; if (first) { end = Math.sign(ax) || 1; aside = false; way = null; inCar(P, camera.position.add(lag), L); x.x = L.x; y.x = L.y; z.x = L.z; x.v = y.v = z.v = 0; }
    const wall = K.half, room = clamp(h.z - az * CAM.carArm + ax * CAM.carSide * shoulder, -wall, wall);
    { const hides = q => K.near.some(o => { if (!o.stands) return false; const X = -q * CAM.carLeast, Z = room - h.z, a = o.x - h.x, b = o.z - h.z, t = (a * X + b * Z) / (X * X + Z * Z); return t > 0.2 && t < 1 && Math.hypot(a - X * t, b - Z * t) < 0.35; }), worth = q => q * ax + 0.7 * Math.min(q > 0 ? h.x - least(K) : last(K) - h.x, CAM.carLeast) - (hides(q) ? 0.6 : 0); if (!way && worth(-end) > worth(end) + 0.3) end = -end; } // behind the hero, or where the car has room and nobody stands between
    let tz = room, dx = Math.max(Math.abs(ax) * CAM.carArm, Math.sqrt(Math.max(0, CAM.carLeast ** 2 - (tz - h.z) ** 2))), tx = clamp(h.x - end * dx, least(K), last(K));
    const short = Math.sqrt(Math.max(0, CAM.carLeast ** 2 - (tx - h.x) ** 2)); if (Math.abs(tz - h.z) < short) tz = clamp(h.z + (tz > h.z || tz === h.z && h.z < 0 ? 1 : -1) * short, -wall, wall); // the end of the car is behind the hero: into its corner
    for (const q of K.near) { const X = tx - q.x, Z = tz - q.z, d = Math.hypot(X, Z), r = q.r ?? 0.45; if (d < r) { tx = clamp(tx + (d > 0.01 ? X / d : 1) * (r - d), least(K), last(K)); tz = clamp(tz + (d > 0.01 ? Z / d : 0) * (r - d), -wall, wall); } }
    { const d = Math.hypot(tx - h.x, tz - h.z); if (!way) aside = d < (aside ? 1.5 : 1.2); if (aside) { tx = clamp(h.x + end * 0.5 /* so far along the car that the hero can cross in front of it */, least(K), last(K)); const to = s => clamp(h.z + s * 0.6, -wall, wall); by = Math.hypot(vel.x, vel.z) > 1 ? (h.z > 0 ? -1 : 1) : by || (z.x < h.z ? -1 : 1); if (Math.abs(to(by) - h.z) < 0.5) by = -by; tz = to(by); } else by = 0; /* on the side where it is, if there is room: not across a hero who stands */ } // no room behind the hero: past them, as they see it
    atEyes = free1(); if (atEyes) { aside = false; tx = clamp(h.x, least(K), last(K)); const m = wideAt(K, tx, K.side); tz = clamp(h.z - bend(K, tx), -m, m); } // who turns the view with the mouse rides at their own eyes: nothing of the hero or the car in the way
    tz += bend(K, tx);
    const ty = clamp(atEyes ? K.floor + CAM.eyes : K.floor + K.up - Math.sin(c.pitch + 0.14) * 0.9, K.y0, K.y1), w = CAM.carEase * (aside ? 1.8 : 1); let x0 = null, y0 = 0, z0 = 0; since += dt;
    if (first && !within(K, L)) { const s = Math.sign(L.z) || 1, d = K.doors.find(d => Math.abs(d - h.x) < 1.3); way = { t: 0, s, x: d, a: { x: { x: L.x }, y: { x: L.y }, z: { x: L.z } } }; if (!hop || d === undefined || Math.hypot(L.x - h.x, L.z - h.z) > 7) way.t = -1; }
    if (way) { // in through the open door, in half a second; if that way is shut, at once to its place behind the hero
      const { a, s } = way, m = { x: { x: way.x }, y: { x: Math.min(ty, 2.7) }, z: { x: s * K.wall } }, b = { x: { x: tx }, y: { x: ty }, z: { x: clamp(tz - bend(K, tx), -wideAt(K, tx), wideAt(K, tx)) + bend(K, tx) } }, l1 = Math.hypot(a.x.x - way.x, a.z.x - m.z.x), l2 = Math.hypot(tx - way.x, tz - m.z.x), k = THREE.MathUtils.smoothstep(way.t += dt / 0.45, 0, 1) * (l1 + l2), [u, v, t] = k < l1 ? [a, m, k / l1] : [m, b, (k - l1) / l2];
      const at = q => u[q].x + (v[q].x - u[q].x) * t; if (way.t < 0 || (s < 0 ? K.left : K.right) < 0.8) c.cut = true; else { L.x = at('x'); L.y = at('y'); L.z = at('z'); outOf(P, lens, P0); x.x = L.x; y.x = L.y; z.x = L.z; outOf(P, lens, want); outOf(P, k < l1 ? m : b, go); if (world.ray(P0.x, P0.y, P0.z, want.x, want.y, want.z) <= 1 || world.ray(want.x, want.y, want.z, go.x, go.y, go.z) <= 1) c.cut = true; }
      if (c.cut) { x.x = tx; y.x = ty; z.x = tz; } since = 0; if (c.cut || way.t >= 1) way = null;
    } else {
      x0 = x.x; y0 = y.x; z0 = z.x; spring(x, tx, w, dt); spring(z, tz, w, dt); spring(y, ty, w, dt);
    }
    if (!way) { const hold = (s, a, b) => { if (s.x < a) { s.x = a; s.v = Math.max(0, s.v); } else if (s.x > b) { s.x = b; s.v = Math.min(0, s.v); } }; hold(x, least(K), last(K)); const sides = () => { const m = wideAt(K, x.x, K.side), b = bend(K, x.x); hold(z, b - m, b + m); }; sides(); hold(y, K.y0, K.y1);
      const pace = Math.hypot(vel.x, vel.z) < 1 || Math.hypot(x.x - h.x, z.x - h.z) > 0.8 ? 0 : 0.3 + Math.min(Math.hypot(vel.x, vel.z), Math.hypot(lastX, lastZ)) /* the drawn hero is a step behind */; quick = Math.min(pace, quick + 20 * dt); // m/s over 2.4, taken up gently
      if (x0 !== null && since < 0.95) for (let n = 0, most = (2.4 + quick) * dt; n < 4; n++) { const X = x.x - x0, Y = y.x - y0, Z = z.x - z0, k = most / (Math.hypot(X, Y, Z) || 1); if (k >= 1) break; x.x = x0 + X * k; y.x = y0 + Y * k; z.x = z0 + Z * k; x.v *= k; y.v *= k; z.v *= k; sides(); hold(y, K.y0, K.y1); /* the next car may lie on another slope; a narrow passage pushes it aside: then less far along */ } } // gently after a door or a passage: other people, other poles; as much quicker as the runner who is about to pass through it
    outOf(P, lens, camera.position); cramped = 0; if (first) eye.x = eye.v = 0; spring(eye, +(atEyes && !way && (since > 0.95 || eye.x > 0)), 9, dt); /* once it is there it stays there, however fast the hero walks */ if (eye.x > 0.001) { want.set(pos.x, pos.y + CAM.eyes, pos.z); const a = inCar(P, want, L), m = wideAt(K, a.x, K.side), b = bend(K, a.x); lens2.x.x = clamp(a.x, least(K), last(K)); lens2.z.x = clamp(a.z, b - m, b + m); lens2.y.x = clamp(a.y, K.y0, K.y1 + (Math.min(K.y1, K.floor + K.up) - K.y1) * clamp((Math.abs(lens2.z.x) - 0.42) / 0.3, 0, 1)); /* the ceiling slopes at the sides */ camera.position.lerp(outOf(P, lens2, want), Math.min(1, eye.x)); }
    const Q = camera.position, X = pos.x - Q.x, Z = pos.z - Q.z, d = Math.hypot(X, Z), off = wrap(Math.atan2(-X, -Z) - c.yaw);
    spring(seeY, aside || free1() ? 0 : Math.sign(off) * Math.max(0, Math.abs(off) - CAM.carOff) * THREE.MathUtils.smoothstep(d, 0.3, 1), 9, dt); spring(seeP, 0, 9, dt); spring(roll, 0, 9, dt);
    // js/followcam.js goes on from here when the hero gets out
    P0.copy(Q).sub(pos); drawn.copy(Q); at.copy(P0); was.copy(P0); if (c.cut || !dt) go.set(0, 0, 0); else go.copy(Q).sub(went).divideScalar(dt).sub(vel).clampLength(0, 2.2); lag.set(0, 0, 0); loose = 2; blind = behind = held = 0; turned = c.yaw; goY = goP = offY.x = offY.v = offP.x = offP.v = 0; ay = c.yaw; ap = c.pitch; qb.setFromEuler(eul.set(ap, ay, 0)); O.set(pos.x, pos.y + CAM.up, pos.z); trail.forEach(q => q.copy(O)); arm.x = Math.min(d, CAM.arm); arm.v = 0; lastX = vel.x; lastZ = vel.z; fresh = false; world.lens = wet = false;
    return Q.distanceTo(O);
  }
  let onP = null, cramped = 0, atEyes = false; /* s without room; the lens is at the eyes */ const rode = {}, onAt = { x: {}, y: {}, z: {} }, stood = new THREE.Vector3(), drawn = new THREE.Vector3() /* the last picture's place in the street: js/ride.js carries camera.position along */, P0 = new THREE.Vector3(), went = new THREE.Vector3(); let carYaw = 0, aside = false, by = 0, way = null, since = 0, quick = 0; // aside: past the hero; way: in through the door
  const TURNS = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.57, -1.57], NARROW = [0, 0.3, -0.3, 0.6, -0.6], RISES = [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8], DROPS = [-0.3, -0.6, ...RISES]; // down too, but only under a roof: on stairs the ceiling comes down behind the hero
  // Back to a wall, or in an alley: the smallest turn of the arm, up or round, that gives it room again.
  const free1 = () => c.mouse || c.sits; // the player turns the view: it goes exactly there, and only the lens gives way, no further than the hero stays in the picture; for the rest the arm gets short
  function dodge(full, dt) {
    const low = c.pitch < CAM.flat ? c.pitch : CAM.flat + (c.pitch - CAM.flat) / 3, mine = free1();
    if (reach(c.yaw, low, full) >= CAM.keep) goY = goP = 0;
    else if (!(goY || goP) || reach(c.yaw + goY, Math.max(-CAM.steep, low + goP), full) < CAM.keep) {
      let best = 1e9; const lastY = goY, lastP = goP, roof = world.ray(O.x, O.y, O.z, O.x, O.y + 4, O.z) <= 1;
      for (const p of roof ? DROPS : RISES) for (const y of mine ? NARROW : TURNS) {
        if (mine && Math.abs(p) > 0.3) continue;
        const free = reach(c.yaw + y, Math.max(-CAM.steep, low - p), full), cost = Math.abs(y) + Math.abs(p) * 0.7 + Math.max(0, p - 0.45) * 2 /* rather aside along the wall than on to the hero's head */ + 0.3 * Math.hypot(y - lastY, p + lastP) + Math.max(0, CAM.keep + 0.1 - free) * 5;
        if (cost < best) { best = cost; goY = y; goP = -p; }
      }
    }
    const w = arm.x < 1.3 ? CAM.dodge * 4 : CAM.dodge; spring(offY, goY, w, dt); spring(offP, goP, w, dt); spring(seeY, mine ? 0 : offY.x, CAM.dodge, dt); spring(seeP, mine ? 0 : offP.x < 0 ? Math.min(offP.x * CAM.share, Math.max(-CAM.steep, Math.atan2(CAM.hips - was.y, was.x * Math.sin(ay) + was.z * Math.cos(ay)) + CAM.foot) - c.pitch) : offP.x * CAM.share, CAM.dodge, dt); // the lens gets out at once, the view follows gently
    ay = c.yaw + offY.x; ap = Math.max(-CAM.steep, low + offP.x);
  }
  const c = {
    aim: false, soft: 0, /* js/ride.js: 1 a vehicle one can enter is near, 2 at its open door */ steady: false, cut: false, /* the last picture gave up on a lost hero and went straight there */ rush: 0, yaw: 0, pitch: CAM.tilt, mouse: false, // mouse: a captured mouse holds the view longer before it drifts back
    begin(yaw) { before = { near: camera.near, far: camera.far, fov: camera.fov }; c.yaw = yaw; c.pitch = CAM.tilt; for (const s of springs) s.x = s.v = 0; loose = 0; lag.set(0, 0, 0); side.x = CAM.side; side.v = arm.v = trauma = 0; arm.x = CAM.arm; goY = goP = 0; quiet = 0; fresh = true; below = sunk = false; camera.near = CAM.near; },
    end() { if (before) { Object.assign(camera, before); camera.updateProjectionMatrix(); before = null; } },
    // dx, dy: radians at the resting view; a wider view turns further, so that things cross the screen at the same speed.
    look(dx, dy) { if (!dx && !dy) return; const k = Math.tan(camera.fov * Math.PI / 360) / Math.tan(CAM.fov * Math.PI / 360); c.yaw = wrap(c.yaw - dx * k); c.pitch = clamp(c.pitch - dy * k, -CAM.steep, CAM.steep); quiet = 0; snap = 0; },
    get sunk() { return sunk; }, get atEyes() { return atEyes || eye.x > 0.5; }, // no room behind the hero: seen from their own eyes, on purpose
    car: null, on: null, /* js/ride.js: the pose of the car the hero is on, outside */ seat: false, /* in a cab */ sits: false, /* on a seat: the lens is at the eyes */ within, inCar, get entering() { return !!way || !!car && since === 0; /* its last picture too, which may be a long one */ }, // js/ride.js: the inside of the car the hero is in, for the lens
    recentre() { snap = 0.6; },
    bump(v, hard) { if (still.matches) return; dip.v -= Math.min(v, 1) * 3.2; if (hard) trauma = Math.min(1, trauma + hard); },
    // View direction only: read before the physics steps.
    direct() { return F.set(-Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), -Math.cos(c.yaw) * Math.cos(c.pitch)); },
    // A long frame off the ground in two halves (on it a train may have changed what the places count from): the springs then see the hero's way as they do at 60 frames a second.
    update(dt, pos, vel, state, wall, next, course) {
      const two = dt > 0.02 && dt <= 0.2 && state !== 'ground' && !fresh && half.copy(pos).distanceTo(lastAt) < 8; let cut = false; if (two) { film(dt / 2, half.lerpVectors(lastAt, pos, 0.5), halfV.lerpVectors(lastV, vel, 0.5), state, wall, next, course); cut = c.cut; }
      const near = film(two ? dt / 2 : dt, pos, vel, state, wall, next, course); c.cut ||= cut; lastAt.copy(pos); lastV.copy(vel); return near;
    },
  };
  const lastAt = new THREE.Vector3(1e9, 0, 0), lastV = new THREE.Vector3(), half = new THREE.Vector3(), halfV = new THREE.Vector3();
  // The lens has weight: what the arm, a wall or a corner asks for at once comes within a few pictures, but for a cut, or where that would lead into or behind a wall.
  const seat = new THREE.Vector3(1e9, 0, 0), goal = new THREE.Vector3(), pace = new THREE.Vector3(), qv = new THREE.Quaternion(), qw = new THREE.Quaternion(); // pace: m/s; goal: where the last picture wanted it
  function weigh(dt, pos, px, py, pz) {
    qv.setFromEuler(eul.set(c.pitch + seeP.x, c.yaw + seeY.x, 0)); qw.copy(qv).invert(); rel.copy(P).sub(pos).applyQuaternion(qw);
    if (fresh || dt <= 0 || dt > 0.2 || c.cut || sunk || c.soft || loose > 0 || seat.x > 1e8) { if (dt > 0) { pace.set(0, 0, 0); seat.copy(rel); goal.copy(rel); } return; }
    const n = Math.max(1, Math.round(dt * 120)), h = dt / n, most = CAM.jolt * h; O.copy(seat); // in steps of 1/120 s: the same at any frame rate
    for (let k = 1; k <= n; k++) { want.lerpVectors(goal, rel, k / n).sub(O); const l = want.length(), top = Math.sqrt(2 * CAM.jolt * l); want.multiplyScalar(l > top * h ? top / l : 1 / h); /* slow enough to stop there */ pace.add(want.sub(pace).clampLength(0, most)); O.addScaledVector(pace, h); }
    goal.copy(rel); want.copy(O); want2.copy(O).sub(rel).clampLength(0, 0.35).add(rel); if (want2.distanceToSquared(rel) > 1e-8) {
      for (let k = 0; k < 8; k++) { O.copy(want2).applyQuaternion(qv).add(pos); if (clear(O) && world.ray(px, py, pz, O.x, O.y, O.z) > 1) { P.copy(O); rel.copy(want2); break; } want2.lerp(rel, 0.25); } }
    if (want.distanceToSquared(rel) > 1e-6) pace.copy(rel).sub(seat).divideScalar(dt); seat.copy(rel); // held up on its way: the pace it really had
  }
  function film(dt, pos, vel, state, wall, next, course) { // next: the marked ledge
      camera.position.sub(lag); world.lens = true; wet = state === 'swim'; const calm = still.matches, flat = Math.hypot(vel.x, vel.z), speed = Math.hypot(flat, vel.y);
      const sea = wet ? world.water(pos.x, pos.z, pos.y) : -Infinity; if (sea > -1e6) level = sea; // out of the water it stays, until the lens is out as well
      below = sea > -1e6 && level - pos.y - CAM.hips > (below ? CAM.rise : CAM.sink); if (fresh || dt > 0.2) sunk = below; else if (sunk && !below) wet = true;
      let rise = CAM.tiltAir + clamp(vel.y * 0.009, -0.4, 0.12);
      if (next?.on && (state === 'air' || state === 'swing')) rise = clamp(Math.atan2(next.y - pos.y - CAM.up, Math.hypot(next.x - pos.x, next.z - pos.z) + arm.x) - camera.fov * CAM.show, rise, CAM.tiltUp); // look up far enough to see it
      quiet += dt; snap -= dt; const wait = c.mouse && !course?.on ? CAM.wait * 2.5 : CAM.wait;
      const mine = c.mouse && !course?.on && (state === 'ground' || c.steady); // a captured mouse turns the view on foot, nothing else does; steady: nowhere else either
      if (c.aim) { if (snap > 0) c.pitch += (CAM.tilt - c.pitch) * ease(9, dt); } // the player points: nothing else turns the view
      else if (state === 'grip' && !course?.on && (snap > 0 || !mine && quiet > (c.mouse ? wait : 0.6))) { // face the wall, a little from one side, and look where the climb is going
        const off = wrap(Math.atan2(wall.x, wall.z) - c.yaw), over = Math.sign(off) * Math.max(0, Math.abs(off) - (snap > 0 ? 0 : CAM.climbSide));
        c.yaw = wrap(c.yaw + clamp(over * ease(3, dt), -2.4 * dt, 2.4 * dt)); c.pitch += (clamp(vel.y * 0.11, -0.55, 0.42) - 0.04 - c.pitch) * ease(1.6, dt);
      } else if (snap > 0 || (!mine && quiet > wait && flat > 5 && state !== 'hoist')) {
        const go = course?.on ? course : vel, off = wrap(Math.atan2(-go.x, -go.z) - c.yaw), k = snap > 0 ? 9 : CAM.turn;
        if (flat > 1 && (snap > 0 || Math.abs(off) < 2.3)) c.yaw = wrap(c.yaw + clamp(off * ease(k, dt), -k * dt, k * dt)); // running at the camera is left alone
        c.pitch += ((state === 'ground' ? CAM.tilt + clamp(vel.y * 0.009, -0.4, 0.12) : rise) - c.pitch) * ease(snap > 0 ? 9 : 5, dt);
      }
      c.direct(); Rt.set(Math.cos(c.yaw), 0, -Math.sin(c.yaw)); U.crossVectors(Rt, F); spring(home, c.car || c.seat || atEyes ? 1 : 0, 9, dt);
      if (c.car) { spring(wide, 0, 4.5, dt); spring(dip, 0, 13, dt); const far = cabin(dt, pos, vel, c.car); frame(CAM.carNear, before?.far ?? camera.far, 0); return far; } if (car) { atEyes = false; eye.x = eye.v = 0; } car = null; // out of the car: from where the lens is, as ever

      spring(lx, vel.x * CAM.lead, 9, dt); spring(ly, vel.y * 0.6 * CAM.lead, 9, dt); spring(lz, vel.z * CAM.lead, 9, dt);
      spring(wide, THREE.MathUtils.smoothstep(speed, CAM.slow, CAM.fast), 4.5, dt); spring(high, state === 'grip' ? CAM.armClimb : calm ? 0 : c.rush * CAM.rush, 4.5, dt); spring(near, c.aim ? 1 : 0, 9, dt); spring(dip, 0, 13, dt); spring(low, +below, 4, dt);
      // Look over the shoulder that has more room: away from a wall close by.
      const px = pos.x, py = Math.min(pos.y + CAM.up + (CAM.upUnder - CAM.up) * low.x + CAM.aimUp * near.x, sunk && below ? level - CAM.skin : 1e9), pz = pos.z, beside = s => Math.min(1, world.ray(px, py, pz, px + Rt.x * s * CAM.room - F.x * 1.2, py, pz + Rt.z * s * CAM.room - F.z * 1.2));
      if (beside(shoulder) < 1 && beside(-shoulder) >= 1) shoulder = -shoulder;
      spring(side, (CAM.side + (CAM.aimSide - CAM.side) * near.x) * shoulder * Math.min(1, ctx.camera.aspect ?? 1), 7, dt);

      // The arm: from a point by the hero's shoulders that is known to be free, to the lens.
      const full = (CAM.arm + (CAM.armUnder - CAM.arm) * low.x + CAM.armFast * wide.x + high.x) * (1 - (1 - CAM.aimArm) * near.x);
      O.set(px, py, pz); pushOut(O, r - 0.1, 3); O.y = py; if (world.ray(px, py, pz, O.x, O.y, O.z) <= 1) O.set(px, py, pz); // beside a wall the arm starts a little way off it
      dodge(full, dt); let free = reach(ay, ap, full);
      for (let k = 1; k < 4; k++) { // a corner about to come between: start closing in now, the sooner it comes the harder
        const s = CAM.ahead * k, qx = O.x + vel.x * s, qy = O.y + vel.y * s, qz = O.z + vel.z * s; if (world.ray(O.x, O.y, O.z, qx, qy, qz) <= 1) break; // we will not get there
        const t = world.ray(qx, qy, qz, qx + ox * (long + r), qy + oy * (long + r), qz + oz * (long + r)); if (t > 0.05 && t <= 1) { free = Math.min(free, Math.max(1.4, t * (long + r) - r, arm.x - 22 / k * dt)); break; }
      }
      spring(arm, Math.min(long, free), free < arm.x ? CAM.shorten : arm.x < CAM.keep ? CAM.dodge * 2.6 : (state === 'ground' ? CAM.lengthenFoot : CAM.lengthen) * 1.7, dt); if (arm.x > long) arm.x = long;
      want.set(O.x + ox * arm.x, O.y + oy * arm.x, O.z + oz * arm.x); pushOut(want, r);
      { // the hero is well in the picture, or the player sees through their eyes: nothing in between
        c.direct(); Rt.set(Math.cos(c.yaw), 0, -Math.sin(c.yaw)); U.crossVectors(Rt, F); // of the view, not of the arm
        const may = free1() && !wet && (state === 'ground' || state === 'grip'), X = pos.x - want.x, Y = pos.y + 1.1 - want.y, Z = pos.z - want.z, d = Math.hypot(X, Y, Z), ahead = X * F.x + Y * F.y + Z * F.z, aside = Math.abs(X * Rt.x + Z * Rt.z) / Math.max(ahead, 0.01), k = atEyes ? 0.8 : 1;
        const lost = d < (atEyes ? CAM.eyesOut : CAM.eyesIn) || Math.abs(c.pitch) < 0.9 && (ahead < 0.3 || aside > 0.68 * k * (ctx.camera.aspect ?? 1.6) / 1.6 || Math.abs(X * U.x + Y * U.y + Z * U.z) / Math.max(ahead, 0.01) > 0.42 * k + Math.max(0, Math.abs(c.pitch) - 0.3)); // looking far up or down leaves the hero on purpose
        cramped = clamp(cramped + (may && lost ? dt : -dt), 0, 0.3); if (cramped > 0.12 && lost && may) atEyes = true; else if (!cramped || !may) atEyes = false; spring(eye, +atEyes, 9, dt);
      }
      if (eye.x > 0.001) { want.lerp(want2.set(pos.x, pos.y + CAM.eyes, pos.z), Math.min(1, eye.x)); pushOut(want, CAM.lens + 0.02); }

      // From the last place, turned with the view (looking around has no delay), towards the wanted one: never through a wall, and never in a jump.
      let cut = false; rim = 0.5; if (fresh || dt > 0.2) P.copy(want);
      else if (below !== sunk) { // to the surface, and through it in one picture: never with the lens half under
        rel.set(pos.x + was.x, pos.y + was.y, pos.z + was.z); const s = below ? 1 : -1, off = q => (level - q) * s; // off: m past the surface already
        const most = CAM.most * dt * 60; P.subVectors(want, rel).setY(0).multiplyScalar(ease(8, dt)).clampLength(0, most).add(rel); P.y = rel.y - s * Math.min(most, 6 * dt); rim = CAM.skin;
        if (off(P.y) > -CAM.skin) { sunk = below; P.y = level - s * CAM.skin; c.crossed = true; } pushOut(P, CAM.lens + 0.05, 2);
        if (off(rel.y) < -8 || P.distanceTo(want) > 12) { sunk = below; P.copy(want); pushOut(P, r); cut = true; } // set down somewhere else
        behind = 0;
      } else {
        rel.copy(was); qa.setFromEuler(eul.set(ap, ay, 0)); rel.applyQuaternion(qb.invert()).applyQuaternion(qa);
        P.set(pos.x + rel.x, pos.y + rel.y, pos.z + rel.z);
        const gone = P.distanceTo(want), most = CAM.most * dt * 60; if (gone > most) P.lerp(want, most / gone); else P.copy(want);
        if (!clear(P)) { // slide there along the walls, in short steps from where it was
          const n = Math.min(80, Math.ceil(P.distanceTo(camera.position) / 0.2)); rel.copy(P).sub(camera.position).divideScalar(n); P.copy(camera.position);
          for (let i = 0; i < n; i++) { P.add(rel); pushOut(P, CAM.lens + 0.05, 2); }
          if (Math.hypot(P.x - pos.x - was.x, P.y - pos.y - was.y, P.z - pos.z - was.z) > Math.max(most, speed * dt) || speed > 5 && P.distanceToSquared(camera.position) < 1e-6) { P.copy(camera.position); if (held > 1) { if (world.ray(P.x, P.y, P.z, want.x, want.y, want.z) > 1) P.lerp(want, Math.min(1, most / P.distanceTo(want))); else { P.copy(want); cut = true; } } } // steadier to stay where it is for a frame or two
        }
        rel.set(pos.x + was.x, pos.y + was.y, pos.z + was.z); // was the push out of a wall still a jump, both against the hero and in the world? Then as much of it as goes unseen
        const top = CAM.most * 1.3 * dt * 60; if (!cut && Math.min(P.distanceTo(rel), P.distanceTo(camera.position)) > top) for (const k of held > 1 ? [1, 0.6, 0.2] : [1, 0.6, 0.2, 0]) { const from = [rel, camera.position].find(q => clear(want2.copy(P).sub(q).setLength(top * k).add(q))); if (from) { P.copy(want2); break; } }
        if (/air|swing|wall/.test(state)) { rel.set(px, py, pz); for (let i = 0; i < 4 && P.distanceTo(rel) < CAM.apart; i++) { want2.copy(P).sub(rel).setLength(CAM.apart).add(rel); pushOut(want2, CAM.lens + 0.05, 2); if (!clear(want2)) break; P.copy(want2); } } // flying at the lens with a wall behind it: it slides aside
        behind = world.ray(px, py, pz, P.x, P.y, P.z) <= 1 ? behind + dt : 0;
      }
      c.cut = cut || behind > 0.2 || !clear(P); if (c.cut) { if (!cut) { behind = 0; P.copy(want); } for (let k = 0; k <= 20 && !clear(P); k++) P.set(O.x + ox * arm.x * (1 - k / 20), O.y + oy * arm.x * (1 - k / 20), O.z + oz * arm.x * (1 - k / 20)); } // lost behind a building: cut to the hero, as far out as there is room
      weigh(dt, pos, px, py, pz);
      if (dt > 0 && dt <= 0.2 && !sunk && !fresh && (c.soft || loose > 0)) { want.copy(P); rim = 0.4; c.cut = drift(dt, pos, vel, speed); lag.copy(P).sub(want); } else { lag.set(0, 0, 0); loose = 0; }
      world.lens = wet = false; fresh = false; at.set(P.x - pos.x, P.y - pos.y, P.z - pos.z); was.copy(at).sub(lag); turned = c.yaw; qb.setFromEuler(eul.set(ap, ay, 0));
      held = speed > 5 && P.distanceToSquared(camera.position) < 1e-6 ? held + 1 : 0; camera.position.copy(P); drawn.copy(P); onP = c.on; if (onP) inCar(onP, P, rode); // held: pictures it stood still, for whatever reason

      const pull = dt > 0 ? ((vel.x - lastX) * Rt.x + (vel.z - lastZ) * Rt.z) / dt : 0; lastX = vel.x; lastZ = vel.z;
      spring(roll, calm || state === 'ground' ? 0 : clamp(-pull * CAM.roll, -CAM.rollMax, CAM.rollMax), 5, dt);
      clock += dt; trauma = Math.max(0, trauma - CAM.calm * dt); const shake = calm ? 0 : trauma * trauma * CAM.shake;
      const close = sunk || state === 'swim' && P.y < level + 0.6 ? CAM.nearUnder : eye.x > 0.02 ? CAM.carNear : CAM.near; frame(close, sunk ? CAM.farUnder : before?.far ?? camera.far, shake); // nothing is seen further off through water
      return P.distanceTo(U.set(px, py, pz)); // short arm: hide the hero rather than show the inside of a head
  }
  function frame(close, end, shake) { // the view, its angle and its planes
    camera.quaternion.setFromEuler(eul.set(Math.max(-CAM.steep, c.pitch + seeP.x) + shake * noise(clock, 1), c.yaw + seeY.x + shake * noise(clock, 2), roll.x + shake * noise(clock, 3)));
    const fov = CAM.fov + (CAM.carFov - CAM.fov) * home.x + (still.matches ? 0 : CAM.fovFast * wide.x);
    if (Math.abs(camera.fov - fov) > 0.02 || camera.near !== close || camera.far !== end) { camera.fov = fov; camera.near = close; camera.far = end; camera.updateProjectionMatrix(); }
  }
  return c;
}
