// Gridlight movement. No three.js, no DOM: runs the same under node. The world is convex prisms on terrain, see collide.js; the hero is an upright capsule. Everything advances in fixed steps of H seconds and allocates nothing.
import { realWorld } from './collide.js';
export const H = 1 / 120;

// All feel lives here. m, s, m/s, m/s2 unless a comment says otherwise.
export const TUNE = {
  help: 0, helpAhead: 1.8, helpTurn: 1, helpMost: 5, helpCap: 60, helpJerk: 300, helpLast: 0.15,              // share of the help past walls in the air (Calm 1, Standard 0.5, Fast 0); s it looks along the way; rad/s; m/s2 sideways at most and m/s3, but in the last helpLast s before a sure hit as hard as helpMost
  radius: 0.35, height: 1.75, centre: 0.95,          // capsule; the cable pulls at `centre` above the feet
  step: 0.45, vaultMax: 1.35, mantleMax: 2.2,        // tallest thing walked up, hurdled, pulled up on
  walk: 1.8, run: 6.5, sprint: 11.5,                 // paces; a stick pushed less than half way walks
  startAccel: 34, sprintAccel: 13, groundStop: 30, ramp: 0, carry: 9, // up to a run, from a run to a sprint, stopping, easing down from more
  sprintTurn: 3.2,                                   // rad/s at a sprint: wide bends, no pivots
  gravity: 24, apex: 5, apexGravity: 0.58,           // below `apex` vertical speed gravity is x0.58: the weightless top
  jumpStand: 8.4, jump: 9.6, jumpSprint: 10.6, cutGravity: 2, // take-off speed standing, running, sprinting
   coyote: 0.12, buffer: 0.15, // let go early: gravity x2 while rising
  airJump: 14, airJumpMore: 4, airJumpFall: 10,       // second jump: this take-off speed, at least this much more when already rising fast; falling faster than airJumpFall takes its share, so it only softens a long drop
  launch: 12.5, launchPush: 4, launchDrop: 6,        // jump at a roof edge with at least this drop ahead
  airAccel: 16, airSpeed: 12, airBrake: 10, airTurn: 1.1, // airBrake: m/s2 with no direction held, after a plain jump; airTurn: rad/s of turning without losing speed
  fall: 46, dive: 64, diveGravity: 1.35, glide: 13,  // terminal speeds; a dive turns falling into forward speed
  catch: 0.85,                                       // share of the speed that is kept, not lost, when a slack line comes tight
  hold: 0.35, holdRise: 6,                           // s of holding the cable key before it repeats by itself; it slings off when rising this fast
  slingBoth: 1.5,                                    // kick from two tight lines, times one
  topSpeed: 72, easeSpeed: 64,                       // a limit for the collision steps; above easeSpeed the air takes the excess away, so play stays below it
  softFall: 17, rollFall: 42, hardFall: 45, stopMin: 0.12, stopMax: 0.7, rollTime: 0.6, // landing faster than softFall rolls or staggers: s of standing still at softFall and from hardFall on
  // trim: m/s2 against drifting sideways while a direction is held
  // Air drag grows with the square of the speed (1/m: m/s2 lost at 1 m/s). Falling, it follows from the terminal speeds above; these are for the other directions.
  drag: 0.0006, dragSpread: 0.0006, dragTuck: 0.0007, // on the cable, spread out, tucked for a dive
  swingGravity: 26, pump: 10, pumpTop: 25, trim: 11, lookTrim: 11, aim: 0.45, // lookTrim: the view alone steers a swing; aim: rad a sling can turn towards where you look
  take: 40, takeRamp: 600, takeWait: 0.09,          // slack: m/s it is wound in at, m/s2 up to that, s for the clamp to land
  grab: 20, grabMost: 80, whip: 1,                           // m/s2 the pull may grow by in a step, and go above what the swing itself needs, when a line comes tight
  reel: 15, haul: 22, haulFar: 0.2, motor: 100, stall: 60, clear: 4.2, minCable: 1.1, skim: 90, leap: 8,     // hand reel, automatic take-up, more of it for every m over 60 of an aimed line (1/s), motor acceleration (m/s2), pull above which it slows down (m/s2), height kept over the ground, shortest cable; reelCut: s before a wall on the hook's side from which the reel waits
  steep: 0.8,                                       // sine of the climb to a ledge above which it is hard to see, and marked down
  reach: 72, openReach: 150, minReach: 6, minUp: 4, reelCut: 1.2,  // openReach over the park and the rivers
  sling: 5.5, slingPush: 1.5,                        // extra kick of a jump off the cable
  wallTime: 1.5, wallSpeed: 6, wallGravity: 0.18, wallRise: 9.5, wallJump: 7.5, wallLift: 9, wallMax: 3,
  // Magnetic grips. The pads hold on the steel behind a facade; glass gives less, rain and snow a little less again. Nothing ever lets go by itself.
  grip: 2.4, gripFast: 4.2, gripSide: 0.85, gripAccel: 16, // m/s up, with a burst; sideways share; how fast a caught fall or run settles
  shore: 28, // m from the edge of the city where a held ride turns along the water
  gripRush: 1.7,                                    // times gripFast: over a building in the way of a held key
  glassGrip: 0.6, glassSlide: 0.3, wetGrip: 0.8, wetSlide: 0.12, // share of climbing speed; m/s of slow slide while resting
  gripJump: 7.5, gripLift: 6.5, gripLunge: 7.5, gripBack: 0.95, jut: 2.2, // off the wall, up with it, straight up it; deepest step back still climbed across (m); deepest cornice climbed round
  climb: 5.5, vault: 10,                             // rise speed over a ledge, over a hurdle
  aimReach: 150, clampSpeed: 600, aimMin: 2, aimBuffer: 0.3,         // lines the player aims: longest; m/s of the clamp on its way (never sooner than takeWait); shortest; s a click waits until it can be used (longer while the button stays down)
  hurdleMost: 14, hurdlePull: 60, // m higher that the help takes a flight over a roof edge ahead, and m/s2 at most
  levelMost: 0.3, liftTime: 0.6, liftPull: 16, liftTo: 9, // s of flying level low over the street before the line lifts the hero again; for how long, m/s2, m/s at most
  float: 0.55, over: 2.9, skimTime: 3, lowShare: 0.65, floatPull: 70, hop: 9.5, hopOn: 9, floatOn: 1.3, lowHook: 3, lowFar: 50,   // with a line in the hand the feet stay this far off the ground (m), and over people and cars or over a roof where the hook is high enough; the lowest point keeps at most this share of the height of the hook; bent up by at most this (m/s2); up again on letting go low (m/s), and at least this fast onwards; s after a line that the fall stays as gentle as at the top, to find the next point; lowest point over the ground that can carry (m), except from this far off
  water: -2.2,                                       // river level
  // Swimming. afloat, idle: m the hips lie under the surface, moving and at rest; depthRate: m/s down and up with the keys; swim*: pace in m/s; waterDrag: 1/m, quadratic; sink: the same up and down.
  sea: 250, afloat: 0.1, idle: 0.45, depthRate: 2.4, swim: 2.6, swimFast: 4.2, swimUnder: 3.2, waterDrag: 0.75, sink: 0.5, bob: 3.4, breach: 8.4,
  stroke: 1.2, pulse: 0.55,                          // s for a left and a right stroke; share by which the push swells and fades with each
  // Momentum. tuck: m of line drawn in through the bottom of a swing for every m flown, which is what makes each swing faster; rush: s in which a run above a sprint loses 63 % of what is above it, coasting: the same with no direction held; bend: m/s2 of sideways hold on the ground
  // flow: m/s the first aimed swing is good for, and what each further one of a chain adds, up to flowMost swings; a chain ends after flowRest s on the feet; flowPush: m/s2 along the way of flight that a swing gives at most until it has that speed
  flow: 24, flowStep: 5, flowMost: 6, flowRest: 1, flowPush: 22,
  tuck: 0.22, rush: 1.7, coasting: 0.6, bend: 36,
};
// How much the hero does at once. `fast` is what stands above. Lines, jump heights and what a swing gives are the same in all three; topSpeed is the speed limit.
// ramp: s from walking pace to the run. sense: view speed for whoever has not chosen one.
export const PRESETS = {
  calm: { run: 5.2, sprint: 9, startAccel: 24, sprintAccel: 11, ramp: 0.22, airAccel: 14, airSpeed: 7.5, airBrake: 14, topSpeed: 60, rush: 1.7, help: 1, sense: 0.7 },
  standard: { run: 5.8, sprint: 10.2, startAccel: 28, sprintAccel: 12, ramp: 0.15, airAccel: 15, airSpeed: 9, airBrake: 12, topSpeed: 66, rush: 1.5, help: 0.5, sense: 0.85 },
};
PRESETS.fast = { ...Object.fromEntries(Object.keys(PRESETS.calm).map(k => [k, TUNE[k]])), sense: 1 };
const FULL = Object.freeze({ ...TUNE }); // held rides, and the air after a swing, a wall or a fast run, are the same in every preset
export function preset(name, cap) { const { min } = Math, { sense, ...q } = PRESETS[name]; Object.assign(TUNE, q); TUNE.topSpeed = clamp(cap || q.topSpeed, 30, 72); TUNE.easeSpeed = min(TUNE.topSpeed - 2, 64); }
const T = TUNE, { hypot, min, max, abs, floor, ceil, sign, sqrt } = Math;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
// ---- World -----------------------------------------------------------------------------------------------------------
// posts: [x, z, radius, bottom, top], thin round things: they stop the body, but not a line and not the camera's view of the hero; grid: which of them a body, or the lens, in each 8 m cell could touch
const PC = 8, pk = (i, k) => i * 65536 + k, postBook = (w, grid, posts) => ({
    // The first post on the segment a-b as a share 0..1, or 2.
    rayPost(ax, ay, az, bx, by, bz) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, L2 = dx * dx + dz * dz; let best = 2; if (L2 < 1e-6) return 2;
      for (let k = 0, n = ceil(hypot(dx, dz)); k <= n && best > (k - 1) / n; k++) for (const i of grid.get(pk(floor((ax + dx * k / n) / PC), floor((az + dz * k / n) / PC))) ?? []) {
        const q = posts[i], ex = ax - q[0], ez = az - q[1], h = (ex * dx + ez * dz) / L2, m = h * h - (ex * ex + ez * ez - q[2] * q[2]) / L2; if (m < 0) continue;
        const t = -h - sqrt(m), y = ay + dy * t; if (t >= 0 && t < best && y > q[3] && y < q[4]) best = t;
      }
      return best;
    },
    // How deep a capsule with its feet at x,y,z sits in the worst post, with which one in w.hitPost. Their tops are rounded, so nobody stands on a lamp.
    post(x, y, z) {
      const cell = grid.get(pk(floor(x / PC), floor(z / PC))); let worst = 0;
      if (cell) for (const i of cell) {
        const q = posts[i], lo = y + T.radius, hi = y + T.height - T.radius, dy = lo > q[4] ? lo - q[4] : hi < q[3] ? q[3] - hi : 0; if (dy >= T.radius) continue;
        const e = q[2] + sqrt(T.radius ** 2 - dy * dy) - hypot(x - q[0], z - q[1]); if (e > worst) { worst = e; w.hitPost = i; }
      }
      return worst;
    },
});
export const makeWorld = ctx => realWorld(ctx, T, postBook);

// ---- Hero ------------------------------------------------------------------------------------------------------------
// input: { x, z: wanted direction on the ground (length 0..1), f, r: the same as pushed, forward and right, for climbing, ax, ay, az: unit view direction,
//          jump, cable, dive, grip, sprint: held, look: the player is turning the view, reel: -1 out .. 1 in, wet: 0..1,
//          aimed: lines go where the player points, none by themselves; then line: the button is down, shots: how often it was pressed so far,
//          at: { ok, x, y, z, hand } the point under the crosshair and the hand that sees it }
// on(name, strength) is called for: grip corner inside drop jump double launch land roll hard hook click tuck release sling wall climb vault dive splash stroke surface exit
export function makeHero(world, on = () => {}) {
  const { B } = world, R = T.radius;
  const p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 }, prev = { x: 0, y: 0, z: 0 }, mark = { x: 0, y: 0, z: 0, on: false };
  const pins = Array.from({ length: 9 }, () => ({ x: 0, y: 0, z: 0 })); // hook first, then the corners the cable bends round
  const b = {
    p, v, prev, mark, pins, pinCount: 0, cable: 0, taut: false, state: 'air', time: 0, steps: 0, lost: 0,
    wall: { x: 0, z: 0, on: false }, push: { x: 0, z: 0 }, course: { x: 0, z: 0, on: false }, slick: 0, ledge: false, lower: false, turn: { x: 0, z: 0 }, face: 1, // unit normal of the wall being run; +1 if the wall is on the right
    hand: 1, id: 0,               // launcher that holds the line: 0 left, 1 right; id changes with every hook
    mate: { on: false, pins: Array.from({ length: 9 }, () => ({ x: 0, y: 0, z: 0 })), pinCount: 0, cable: 0, haulTo: Infinity, rate: 0, taut: false, hand: 0, id: 0 }, // a second line from the other hand; counts only while pinCount > 0
    aimed: false, fly: 0.09, // fly: s until the clamp of this line lands
                   // this line was aimed by the player: it stays until the button is let go
    want: 0, // m of depth the swimmer keeps; under 0.8 there is none and the water carries the hero up
    depth: 0, phase: 0, under: false, // swimming: m the hips are below the surface; 0..1 through a left and a right stroke; below it
    touch: false,                 // against a wall in the last step
    flown: false,                 // thrown by a swing, a wall or a fast run: no air brake, full steering
    edgeHelp: false,              // setting: stops short of a roof edge when no direction is held
    auto: true, assist: true,     // take-up and pumping; tests switch them off for a passive swing
  };
  const was = { jump: false, cable: false, dive: false }, home = { x: 0, y: 0, z: 0 }, goal = { x: 0, y: 0, z: 0 }, from = { x: 0, y: 0, z: 0, ax: 0, az: 0 };
  let thudAt = -9, postAt = -9, ticks = 0; let Q = T, walked = 0, moved = 0, twice = true, missed = false, lineBuf = 0, shots = 0, surf = 0, climbOut = false, breach = false, bank = -Infinity, wedged = 0, eased = false, stuckAt = 0, sx0 = 0, sz0 = 0, hung = 0, refire = 0, rose = -Infinity, roseAt = 0, noClimb = 0, held = 0, acc = 0, coyote = 0, jumpBuf = 0, cableBuf = 0, diveBuf = 0, rising = false, still = 0, rollTime = 0, side = 0, wallUses = 0, wallRest = 0;
  let turnBy = 0, ex = 0, ez = 0, dodge = 0, shy = false, slide = 0, wallSoft = false, floorHit = false, ceilHit = false, wallX = 0, wallZ = 0, wallHit = false, top = 0, keepX = 0, keepZ = 0, vaulting = false, haulTo = Infinity, lift = 1, rate = 0, idle = 0, lastTouch = 0, gripRest = 0, gripBox = -1, lean = 0, bend = 0, bx = 0, bz = 0, edgeAt = 0, sx = 0, sz = 0, ran = 0, foot = null, cap = 0, slid = 0, intake = 0, deck = -Infinity, stop = 0, tries = 0, banned = 0; const own = {}, tried = { x: 0, y: 0, z: 0, cx: 0, cz: 0 }, ban = { x: 0, y: 0, z: 0 }; // foot: where a building stopped the cruise
  const go = s => { if (b.state !== s) { shy = shy && s === 'air'; hopTo = -Infinity; b.state = s; b.time = 0; } };

  // Push the capsule out of whatever it is in. Returns false if it stays stuck.
  function unstick() {
    for (let turn = 0; turn < 8; turn++) {
      let worst = 1e-6, nx = 0, ny = 0, nz = 0, box = -1, id = -1, onto = 0;
      const lo = p.y + R, hi = p.y + T.height - R;
      for (let n = world.near(p.x - R, p.z - R, p.x + R, p.z + R), i = 0; i < n; i++) {
        const q = world.list[i]; world.flat(q, p.x, p.z); const { dx, dz } = world, flat = dx * dx + dz * dz;
        if (flat >= R * R) continue;
        const ty = world.topAt(q, p.x - dx, p.z - dz), by = world.lowAt(q, p.x - dx, p.z - dz), dy = lo > ty ? lo - ty : hi < by ? hi - by : 0, d = sqrt(flat + dy * dy);
        if (R - d <= worst) continue;
        // Low enough to step on, or just caught by the toes: stand on it.
        if (ty >= p.y && ty - p.y <= (b.state === 'ground' ? T.step : 0.25) && v.y <= 0.01 && flat < (R - 0.02) ** 2) { worst = R - d; nx = nz = 0; ny = 1; box = -2; onto = ty; continue; }
        box = id = q; worst = R - d;
        if (d > 1e-5) { nx = dx / d; ny = dy / d; nz = dz / d; }
        else { // centre line inside: leave by the nearest side
          worst = world.leave(q, p.x, p.z) + R; nx = world.nx; nz = world.nz; ny = 0;
        }
      }
      if (box === -1) { // clear of the boxes: now the posts. Always sideways, and it is no wall: nothing to climb or run along
        const e = world.post(p.x, p.y, p.z); if (e <= 1e-6) return true; if (b.state === 'grip') lean = max(lean, 0.12); // a pole against the wall: lean out round it
        const q = world.posts[world.hitPost]; let dx = p.x - q[0], dz = p.z - q[1], d = hypot(dx, dz); if (d < 1e-5) { dx = 1; dz = 0; d = 1; }
        dx /= d; dz /= d; p.x += dx * (e + 1e-5); p.z += dz * (e + 1e-5);
        const quick = hypot(v.x, v.z); if (quick > 7 && b.state !== 'grip') { // at speed: round it and on, a fifth slower, once, not at each step
          const past = v.z * dx - v.x * dz, side = b.state === 'wall' && abs(b.wall.x * dz - b.wall.z * dx) > 0.1 ? b.wall.z * dx - b.wall.x * dz : past, k = (side < 0 ? -1 : 1) * min(quick * H, 0.15), in2 = -(v.x * dx + v.z * dz); if (in2 > 0) { p.x -= dz * k; p.z += dx * k; }
          if (in2 > 0.3 * quick && ticks - postAt > 0.3) { v.x *= 0.8; v.z *= 0.8; on('post', min(1, in2 / 30)); } postAt = ticks; continue;
        }
        const into = v.x * dx + v.z * dz; if (into < 0) { v.x -= dx * into; v.z -= dz * into; const past = v.z * dx - v.x * dz, s = past < 0 ? -1 : 1; if (into < -0.2 && abs(past) < 2) { v.x -= dz * s * (2 - abs(past)); v.z += dx * s * (2 - abs(past)); } } // never a dead stop: step round it
        continue;
      }
      if (box < -1) { p.y = onto; v.y = max(v.y, 0); floorHit = true; continue; }
      p.x += nx * (worst + 1e-5); p.y += ny * (worst + 1e-5); p.z += nz * (worst + 1e-5);
      const into = v.x * nx + v.y * ny + v.z * nz;
      if (into < 0) { v.x -= nx * into; v.y -= ny * into; v.z -= nz * into; }
      if (ny < -0.05 && b.state === 'grip') ceilHit = true; // even a jut of a few centimetres, met by the round of the head: lean out round it
      if (ny < -0.6) { ceilHit = true; if (b.state === 'grip' && world.soft[id]) { const deck = world.soft[id] === 2, o = (deck ? gripBox : id) * 6, nz2 = b.wall.z, nx2 = b.wall.x; if (deck && slide) slide = sign(slide) * 0.25; else slide = ((p.x - (B[o] + B[o + 3]) / 2) * nz2 - (p.z - (B[o + 2] + B[o + 5]) / 2) * nx2 < 0 ? -1 : 1) * 0.25; } } // under a fire escape: along to its nearer end; under a deck to the nearer end of the front, and round the corner if need be
      if (ny > 0.6) floorHit = true;
      if (abs(ny) < 0.5) { const l = hypot(nx, nz); wallHit = true; wallSoft = !!world.soft[id] || id >= world.count; wallX = nx / l; wallZ = nz / l; }
    }
    return world.depth(p.x, p.y, p.z) < 1e-3;
  }
  // Stuck for a quarter of a second between walls that close in: to the nearest place with room, beside or above.
  const crumbs = []; // the last places half a metre apart, newest first
  function wriggle(least = 0.1) { wedged = 0;
    if (b.far) { // in the real city: the nearest free place that can be seen from here, all round in steps of 5 degrees (two houses at an angle leave a wedge of 20); nothing within 1 m: b.far fades and sets the hero there in the dark
      const free = (x, y, z) => world.depth(x, y, z) < 1e-3 && fits(x, y, z) && world.ray(p.x, p.y + 0.9, p.z, x, y + 0.9, z) > 1, put = (x, y, z) => { p.x = x; p.y = y; p.z = z; };
      for (let k = 0.05; k < 1 && least < 1; k += 0.05) for (let i = 0; i < 73; i++) { const c = Math.cos(i * 0.08727), s = Math.sin(i * 0.08727), x = i < 72 ? p.x + c * k : p.x, y = i < 72 ? p.y : p.y + k, z = i < 72 ? p.z + s * k : p.z; if (free(x, y, z)) return put(x, y, z); }
      for (const c of crumbs) { const k = hypot(c.x - p.x, c.y - p.y, c.z - p.z); if (k > 0.2 && k < 1 && free(c.x, c.y, c.z)) return put(c.x, c.y, c.z); } // the way that he came in by, between two walls that run almost side by side
      const { x, y, z } = p; shift(Math.max(least, 1)); const X = p.x, Y = p.y, Z = p.z; put(x, y, z); if (X !== x || Y !== y || Z !== z) b.far(X, Y, Z); return;
    }
    shift(least);
  }
  function shift(least) {
    const to = (x, y, z) => world.depth(x, y, z) === 0 && fits(x, y, z) && !(b.indoors && world.ray(p.x, p.y + 0.9, p.z, x, y + 0.9, z) <= 1) && (p.x = x, p.y = y, p.z = z, true);
    for (let k = least; k < (b.indoors ? 1.5 : 40); k += k < 1.5 ? 0.1 : 0.5) for (let i = 0; i < (least > 0.1 ? 12 : 13); i++) { const c = Math.cos(i * 0.5236), s = Math.sin(i * 0.5236), side = i < 12, a = side ? min(k, 1.5) : 0, x = p.x + c * k, z = p.z + s * k;
      if (to(p.x + c * a, p.y + (side && k < 1.5 ? 0 : k), p.z + s * a) || side && k >= 1.5 && k < 8 && to(x, max(p.y, world.ground(x, z, p.y) + 0.02), z)) return; }
  }
  // Up a bank or a quay that nothing solid stands before, by hand.
  function scramble(wx, wz, most) { const x = p.x + wx * 0.7, z = p.z + wz * 0.7, y = world.ground(x, z, p.y); return bank - p.y < most && y > p.y + T.step && y - p.y < most && fits(x, y + 0.02, z) && (b.state === 'swim' && on('exit', 0.4), climb(y, false, wx * 4.5, wz * 4.5), true); }
  // Along a bank that runs at any angle: the way that turns least from the wish and does not go up it, with the speed that is left for it.
  function sidle(ox, oz, dx, dz, rise) {
    const l = hypot(dx, dz), s = hypot(v.x, v.z); p.x = ox; p.z = oz;
    if (l > 1e-9) for (let a = 0.2; a < 1.6; a += 0.2) for (const k of [a, -a]) { const c = Math.cos(k), e = Math.sin(k), x = (dx * c - dz * e) * c, z = (dx * e + dz * c) * c; if (world.ground(ox + x, oz + z, p.y) - p.y > rise) continue; p.x += x; p.z += z; v.x = x / l * s; v.z = z / l * s; return; }
    v.x = v.z = 0;
  }
  // Swept move: never further than most of a radius between checks, so nothing can be jumped over at any speed.
  function move(dx, dy, dz) {
    const n = max(1, ceil(hypot(dx, dy, dz) / (R * 0.7)));
    dx /= n; dy /= n; dz /= n;
    for (let i = 0; i < n; i++) {
      const ox = p.x, oy = p.y, oz = p.z;
      p.x += dx; p.y += dy; p.z += dz;
      let g = world.ground(p.x, p.z, p.y);
      if (g > p.y) {
        const rise = T.step + 0.9 * hypot(dx, dz);
        if (g - p.y > rise) { // a bank, a bridge side or the river wall: slide along it
          bank = g;
          sidle(ox, oz, dx, dz, rise);
          g = world.ground(p.x, p.z, p.y);
        }
        if (g > p.y) { p.y = g; v.y = max(v.y, 0); floorHit = true; }
      }
      const room = unstick(); if ((g = world.ground(p.x, p.z, p.y)) > p.y && world.depth(p.x, g, p.z) < 1e-3) { p.y = g; floorHit = true; } // pushed off a wall, up a slope
      if (!room || world.ground(p.x, p.z, p.y) > p.y + 0.1) { // wedged in a gap narrower than the body: hold on where it still fitted
        const l = hypot(dx, dz), s = hypot(v.x, v.z);
        if (l > 1e-6) for (let a = 0.3; a < 1.6 && !eased; a += 0.3) for (const k of [a, -a]) { // round it, or along the edge of a slope that runs up under a deck
          const c = Math.cos(k), e = Math.sin(k), ex = (dx * c - dz * e) * c, ez = (dx * e + dz * c) * c, x = ox + ex, z = oz + ez, y = max(oy, world.ground(x, z, oy)); if (y - oy > 0.1 || world.depth(x, y, z) > 1e-3) continue;
          p.x = x; p.y = y; p.z = z; v.x = ex / l * s; v.z = ez / l * s; v.y = min(v.y, 0); floorHit ||= y > oy; dx = ex; dz = ez; eased = true; break;
        }
        if (eased) { eased = false; continue; }
        p.x = ox; p.y = oy; p.z = oz; v.x = v.z = 0; v.y = 0; floorHit = true; b.lost++;
        if (++wedged > 12) wriggle(); return;
      }
    }
    if (b.far) { wedged = 0; const c = crumbs[0]; if (!c || hypot(c.x - p.x, c.y - p.y, c.z - p.z) > 0.5) { crumbs.unshift({ x: p.x, y: p.y, z: p.z }); crumbs.length = min(crumbs.length, 2); } } // a quarter of a second at a stretch, not in all
  }
  const fits = (x, y, z) => world.depth(x, y, z) < 0.01 && world.ground(x, z, y) <= y + 0.02;
  // Lowest ledge between two heights a little way along (dx, dz) that has room to stand on it, or -Infinity.
  function ledge(dx, dz, far, lo, hi) {
    const x = p.x + dx * far, z = p.z + dz * far;
    let best = Infinity;
    const n = world.near(x - 0.1, z - 0.1, x + 0.1, z + 0.1);
    let m = 0;
    for (let i = 0; i < n; i++) { const q = world.list[i], t = world.topAt(q, x, z); if (t > p.y + lo && t <= p.y + hi && m < 16 && world.inside(q, x, z, 0.1)) tops[m++] = t; }
    for (let i = 0; i < m; i++) if (tops[i] < best && fits(x, tops[i] + 0.02, z) && !(b.indoors && world.ray(p.x, p.y + 1, p.z, p.x, tops[i] + 1, p.z) <= 1) /* not up through the ceiling: they stood between it and the street, and were thrown out there */) best = tops[i];
    return best === Infinity ? -Infinity : best;
  }
  const tops = new Float64Array(16);
  function climb(y, vault, x, z) { top = y; vaulting = vault; keepX = x; keepZ = z; go('climb'); on(vault ? 'vault' : 'climb', 1); }

  // ---- The cable
  const mate = b.mate; let ids = 0;
  // `l` is a line: the hero itself holds the first one's fields, `mate` the second's.
  const last = l => l.pins[l.pinCount - 1], far = a => hypot(p.x - a.x, p.y + T.centre - a.y, p.z - a.z);
  function used(l) { let s = 0; for (let i = 1; i < l.pinCount; i++) { const a = l.pins[i - 1], c = l.pins[i]; s += hypot(a.x - c.x, a.y - c.y, a.z - c.z); } return s; }
  const cand = Array.from({ length: 60 }, () => ({ s: 0, x: 0, y: 0, z: 0, side: 0 }));
  // Best ledge to hook. Works on edges of real boxes only; the winner is always in plain sight. Fills b.mark.
  // First what lies ahead; if nothing does, as if turned round. At speed only ahead; with a held key too, unless stuck.
  function look(inp) { return search(inp, false) || ((held <= T.hold ? hypot(v.x, v.z) < 10 : b.state === 'ground' && b.time > 2 && hypot(v.x, v.z) < 2) && search(inp, true)); }
  function search(inp, behind, seen) { // seen(x, y, z): only what it lets pass, as far as an aimed line goes
    const x = p.x, y = p.y + T.centre, z = p.z, sp = hypot(v.x, v.z), wish = hypot(inp.x, inp.z);
    let fx = wish > 0.2 ? inp.x / wish : inp.ax, fz = wish > 0.2 ? inp.z / wish : inp.az;
    if (sp > 4) { const k = min(sp / 25, 1) * 0.6; fx += v.x / sp * k; fz += v.z / sp * k; }
    const fl = hypot(fx, fz) || 1; fx /= fl; fz /= fl; const ax = behind ? -inp.ax : inp.ax, az = behind ? -inp.az : inp.az; if (behind) { fx = -fx; fz = -fz; }
    const open = world.open(x, z) || world.open(x + fx * 40, z + fz * 40), reach = seen ? T.aimReach : open ? T.openReach : T.reach, below = world.floor(x, z, y);
    const qx = x + fx * 24, qz = z + fz * 24;
    const C = world.ray(x, y, z, x + fx * 8, y, z + fz * 8) <= 1 ? 60 : 10; let n = 0; // before a wall hidden edges would fill a short list
    for (let m = world.near(x - reach, z - reach, x + reach, z + reach), all = m + world.pegs(x, z, reach), i = 0; i < all; i++) {
      const post = i >= m, id = post ? 0 : world.list[i], o = post ? (i - m) * 3 : id * 6; if (!post && (!world.hook[id] || B[o + 4] - 0.05 < y + T.minUp)) continue;
      for (let s = 0, sides = post ? 1 : world.sides(id); s < sides; s++) {
        if (!post && !world.spot(id, s, x, z, qx, qz)) continue;
        const px = post ? world.tips[o] : world.px, py = post ? world.tips[o + 1] : world.py, pz = post ? world.tips[o + 2] : world.pz; if (py < y + T.minUp || py > y + reach) continue;
        const dx = px - x, dy = py - y, dz = pz - z, flat = hypot(dx, dz), l = hypot(flat, dy);
        if (l > reach || l < T.minReach) continue;
        const ahead = (dx * fx + dz * fz) / (flat || 1), across = (dx * fz - dz * fx) / l, eye = (dx * ax + dy * inp.ay + dz * az) / l;
        if (ahead < 0 && eye < 0.94 || seen && !seen(px, py, pz)) continue;
        if (banned > 0 && hypot(px - ban.x, pz - ban.z) < 10 && abs(py - ban.y) < 6) continue;
        const spare = py - l - below - T.clear; // room under the lowest point before the reel has to help
        const score = ahead * 0.9 + clamp((eye - 0.8) / 0.18, 0, 1) * 1.1 - abs(dy / l - 0.66) * 1.3 - max(0, dy / l - T.steep) * 3 - abs(across) * 0.5 - max(0, abs(l - 32) - 10) / (open ? 90 : 45)
          + clamp(spare / 12, -1.4, 0) + min(dy, 45) / 90 + (side && across * side < -0.05 ? 0.22 : 0);
        if (n === C && score <= cand[C - 1].s) continue;
        let k = n < C ? n++ : C - 1; const e = cand[k];
        while (k > 0 && cand[k - 1].s < score) { cand[k] = cand[k - 1]; k--; }
        cand[k] = e; e.s = score; e.x = px; e.y = py; e.z = pz; e.side = across > 0.05 ? 1 : across < -0.05 ? -1 : 0;
      }
    }
    let best = -Infinity; mark.on = false;
    for (let i = 0; i < n; i++) {
      const e = cand[i];
      if (e.s + 0.8 <= best) break;
      if (world.ray(x, y, z, e.x, e.y, e.z) <= 1 || !clearOfHills(x, y, z, e)) continue;
      const free = arc(e, fx, fz, max(5, e.y - below - T.clear));
      if (free < 1 && e.y - max(below, world.floor(e.x + (x - e.x) * 0.1, e.z + (z - e.z) * 0.1, y)) < T.clear + 5 || b.state === 'ground' && free < 0.4) continue; // no room to swing under it
      world.all = true; const through = world.ray(x, y, z, e.x, e.y, e.z) <= 1; world.all = false; // rather not through an awning or a sign, but from under one it may
      const s = e.s + 0.8 * free - (through ? 0.7 : 0);
      if (s > best) { best = s; mark.x = e.x; mark.y = e.y; mark.z = e.z; mark.on = true; mark.side = e.side; }
    }
    return mark.on;
  }
  function clearOfHills(x, y, z, e) {
    for (let k = 0.1; k < 1; k += 0.1) if (world.ground(x + (e.x - x) * k, z + (e.z - z) * k) > y + (e.y - y) * k) return false;
    return true;
  }
  // Rough swing from here on that anchor: share of about 1.6 s that stays clear of walls.
  function arc(e, fx, fz, short) { // short: the length the reel takes it to
    let x = p.x, y = p.y + T.centre, z = p.z, vx = v.x, vy = v.y, vz = v.z, l = hypot(e.x - x, e.y - y, e.z - z);
    if (afoot()) { vx = (e.x - x) / l * 8; vz = (e.z - z) / l * 8; vy = T.leap; } // off the feet towards it
    else if (hypot(vx, vz) < 8) { vx += fx * 6; vz += fz * 6; }
    for (let i = 0; i < 9; i++) {
      const ox = x, oy = y, oz = z, dt = 0.18;
      vy -= T.swingGravity * dt; x += vx * dt; y += vy * dt; z += vz * dt;
      const dx = x - e.x, dy = y - e.y, dz = z - e.z, d = hypot(dx, dy, dz); l = max(min(l, short), l - T.haul * dt);
      if (d > l) { const k = l / d, r = (vx * dx + vy * dy + vz * dz) / (d * d); x = e.x + dx * k; y = e.y + dy * k; z = e.z + dz * k; vx -= dx * r; vy -= dy * r; vz -= dz * r; }
      if (world.ray(ox, oy, oz, x, y, z) <= 1) return i / 9;
    }
    return 1;
  }
  // What is under the crosshair: a ray from the eye (o) along the unit vector d, to exactly that point of a wall, a roof, a prop or a post.
  // state: 'hold', 'far' (dist says how far) or 'none' (sky, ground, or hidden from the hero). Only if the ray itself finds nothing to hold does it
  // feel for something to hold: within 1.5 degrees, or 12 beside the open sky or something too far, and never behind the first hit. After that `sky`: the best ledge
  // to swing from (overhead), so that a click into the sky is not the end of the flight.
  const CONES = [0.978, 0.94, 0], RING = [[0, 0]]; for (const a of [0.0131, 0.0262, 0.05, 0.09, 0.14]) for (let i = 0; i < 8; i++) RING.push([a * Math.cos(i * Math.PI / 4), a * Math.sin(i * Math.PI / 4)]);
  const LOW = RING.push([0, -0.2], [0, -0.28], [0, -0.38], [0, -0.5]) - 4; // where houses are low, a look over their roofs at the sky takes the roof edge below it, if no ledge is within 12 degrees
  const target = { state: 'none', ok: false, wide: false, sky: false, x: 0, y: 0, z: 0, hand: 0, dist: 0 }, cast = { x: 0, y: 0, z: 0 }, first = { x: 0, y: 0, z: 0 };
  const view = { x: 0, z: 0, ax: 0, ay: 0, az: 0 }, sky = { on: false, x: 0, y: 0, z: 0, side: 0 }; let skyAt = 0;
  function strike(ox, oy, oz, dx, dy, dz) {
    const L = 400, s = max(0, (p.x - ox) * dx + (p.y + T.centre - oy) * dy + (p.z - oz) * dz - 0.5), ax = ox + dx * s, ay = oy + dy * s, az = oz + dz * s; // from the hero on, not what stands between them and the lens
    world.all = true; let t = world.ray(ax, ay, az, ax + dx * L, ay + dy * L, az + dz * L), post = false; world.all = false;
    const q = world.rayPost(ax, ay, az, ax + dx * L, ay + dy * L, az + dz * L); if (q < t) { t = q; post = true; } if (t > 1) return false;
    for (let k = 0, n = ceil(min(t * L, T.aimReach + 40) / 2); k < n && dy < 0.3; k++) { const x = ax + dx * k * 2, y = ay + dy * k * 2, z = az + dz * k * 2; if (y < max(world.ground(x, z, y), world.water(x, z, y)) - 0.01) return false; } // the ground is nothing to hold on to
    cast.x = ax + dx * t * L; cast.y = ay + dy * t * L; cast.z = az + dz * t * L;
    if (post) { cast.x -= dx * 0.04; cast.z -= dz * 0.04; } else { cast.x += world.nx * 0.04; cast.y += world.ny * 0.04; cast.z += world.nz * 0.04; }
    return true;
  }
  function overhead(ox, oy, oz, dx, dy, dz, rx, rz, ux, uy, uz, wide, high) { // the best ledge in the sky, kept in `sky`; true: within 12 degrees
    let near = 0; const seen = (x, y, z) => { const a = x - ox, c = y - oy, e = z - oz, q = a * dx + c * dy + e * dz, up = y - p.y - T.centre; return up > T.minUp && q > near * hypot(a, c, e) && abs(a * rx + e * rz) < q * wide && abs(a * ux + c * uy + e * uz) < q * high && (x - p.x) * dx + up * dy + (z - p.z) * dz > 0.82 * hypot(x - p.x, up, z - p.z); };
    if (skyAt-- <= 0 || sky.on && !(seen(sky.x, sky.y, sky.z) && far(sky) < T.aimReach && world.ray(p.x, p.y + T.centre, p.z, sky.x, sky.y, sky.z) > 1)) { skyAt = sky.on ? 11 : 4; view.ax = dx; view.ay = dy; view.az = dz; sky.on = false; for (const c of CONES) if (near = c, search(view, false, seen)) { sky.on = true; break; } sky.x = mark.x; sky.y = mark.y; sky.z = mark.z; sky.side = mark.side; mark.on = false; }
    return sky.on && (sky.x - ox) * dx + (sky.y - oy) * dy + (sky.z - oz) * dz > 0.978 * hypot(sky.x - ox, sky.y - oy, sky.z - oz);
  }
  function aim(ox, oy, oz, dx, dy, dz, wide = 0.86, high = 0.54) { // wide, high: half the picture at 1 m, less a margin
    const l = hypot(dx, dz) || 1, rx = -dz / l, rz = dx / l, ux = -rz * dy, uy = rz * dx - rx * dz, uz = rx * dy; let found = false; target.state = 'none'; target.ok = target.sky = false; target.dist = 0;
    let away = false, asked = false, k = 0; const low = b.state === 'ground' ? world.floor(p.x, p.z, p.y + 0.5) : -Infinity; /* on foot, what is too low to swing from is nothing to hold */ for (const [a, c] of RING) {
      if (k++ === LOW && !found && dy >= -0.1 && (asked = true) && overhead(ox, oy, oz, dx, dy, dz, rx, rz, ux, uy, uz, wide, high)) break;
      if (found && !away && hypot(a, c) > 0.03) break; const ex = dx + rx * a + ux * c, ey = dy + uy * c, ez = dz + rz * a + uz * c, e = 1 / hypot(ex, ey, ez), hit = strike(ox, oy, oz, ex * e, ey * e, ez * e);
      if (!hit) continue; if (found && !away && hypot(cast.x - first.x, cast.y - first.y, cast.z - first.z) > 4) continue;
      const d = far(cast); if (!a && !c) { found = true; Object.assign(first, cast); }
      if (d > T.aimReach) { if (!a && !c) { away = true; target.state = 'far'; target.dist = d; Object.assign(target, cast); } continue; }
      if (d < T.aimMin || low - cast.y > -T.lowHook || world.ray(p.x, p.y + T.centre, p.z, cast.x, cast.y, cast.z) <= 1) continue;
      for (const hand of [1 - b.hand, b.hand]) { const s = hand ? 0.24 : -0.24; if (world.ray(p.x + rx * s, p.y + 1.4, p.z + rz * s, cast.x, cast.y, cast.z) > 1) { Object.assign(target, cast); target.state = 'hold'; target.wide = hypot(a, c) > 0.03; target.ok = true; target.hand = hand; target.dist = d; return target; } }
    }
    // Open sky, or something that cannot be held (too close, too low, hidden from the hero): the best ledge within 12 degrees of the crosshair; if there is none, a roof edge below it, then one within 20; if there is none within 35 that is in the picture. So it is marked before the click. ponytail: looked for every 12 frames, in between the last one stays while it is in sight
    if (away || dy < -0.1) return target; if (!asked) overhead(ox, oy, oz, dx, dy, dz, rx, rz, ux, uy, uz, wide, high);
    if (sky.on) { target.state = 'hold'; target.ok = target.sky = true; target.wide = false; target.x = sky.x; target.y = sky.y; target.z = sky.z; target.hand = sky.side ? +(sky.side < 0) : 1 - b.hand; target.dist = far(sky); }
    return target;
  }
  const firing = () => { const f = cableBuf > 0 || lineBuf > 0; cableBuf = 0; return f; }, afoot = () => b.state === 'ground' || b.state === 'swim', drop = k => { b.pinCount = 0; b.taut = mate.on = false; on('release', k); };
  const roofed = () => world.ray(p.x, p.y + 0.8, p.z, p.x, p.y + 7, p.z) <= 1; // under a footbridge
  function leapOff(at) { v.y = max(v.y, b.aimed ? T.jumpSprint : T.leap); const s = hypot(v.x, v.z), l = hypot(at.x - p.x, at.z - p.z) || 1; if (s < 8) { v.x += (at.x - p.x) / l * (8 - s); v.z += (at.z - p.z) / l * (8 - s); } if (b.state === 'swim') on('exit', 0.6); } // off the feet, or out of the water, towards it
  // A line to exactly the point the player chose, wherever it is. A click that comes a moment too early waits, see aimBuffer.
  function shoot(inp) {
    const at = inp.at; if (!at?.ok) { if (lineBuf <= H && !missed) { missed = true; on('click', 1); } return false; }
    lineBuf = 0; const swinging = b.state === 'swing' && b.pinCount > 0, both = swinging && inp.grip; if (both && mate.on) promote();
    const l = both ? mate : b, e = l.pins[0], up = at.y - p.y - T.centre; mate.on = both;
    e.x = at.x; e.y = at.y; e.z = at.z; l.pinCount = 1; l.cable = far(e); l.rate = 0; l.taut = false; l.fly = max(T.takeWait, l.cable / T.clampSpeed); l.hand = both ? 1 - b.hand : at.hand ?? 1 - b.hand; l.id = ++ids;
    const mine = world.floor(p.x, p.z, p.y + 0.5), there = world.floor(at.x + (p.x - at.x) * 0.15, at.z + (p.z - at.z) * 0.15, at.y), floorY = at.y - mine < T.lowHook ? there : at.y - there < T.lowHook ? mine : max(mine, there), room = at.y - floorY;
    const haul = room >= T.lowHook ? max(1.5, room - clamp(room * T.lowShare, 1.6, T.clear)) : Infinity; // wound in until the lowest point clears the ground under it, whatever the height
    b.aimed = true; rising = false; if (both) mate.haulTo = haul; else { haulTo = haul; deck = floorY; rate = intake = cap = wallUses = 0; b.wall.on = false; }
    if (!afoot()) { b.state = ''; go('swing'); } else if (haul < Infinity && (up > 0.5 || far(e) > T.minReach)) { leapOff(at); go('swing'); }
    on('hook', 1); return true;
  }
  // A held line while walking or swimming: it runs out no further than it is long, the reel pulls, and once it carries, the hero swings.
  function leash(inp) {
    if (!b.pinCount) return false;
    if (!follow(b)) { drop(0); return false; }
    const a = last(b), d = far(a), sp = hypot(v.x, v.y, v.z); let pay = inp.reel * T.reel; if (pay < 0) haulTo = Infinity; if (!pay && b.cable > haulTo) pay = T.haul * 0.5;
    if (pay > 0) b.cable = min(b.cable, used(b) + d);
    b.cable = clamp(b.cable - pay * H, used(b) + T.minCable, T.openReach + 20); b.taut = tether(a, b.cable - used(b), max(0, pay), sp > T.sprint ? sp * sp / max(d, 1) + T.swingGravity + T.grab : Infinity); if (sp > T.sprint) b.cable = max(b.cable, used(b) + far(a));
    if (b.taut && a.y - p.y - T.centre > 0.35 * d && (pay > 0 || sp > 4) && !(b.state === 'swim' && roofed())) { if (b.state === 'swim') on('exit', 0.4); rate = max(0, pay); go('swing'); return true; }
    return false;
  }
  function hookOn(inp) {
    if (b.state === 'swim' && roofed()) return false;
    if (lineBuf > 0) return shoot(inp);
    if (!look(inp)) { on('click', 1); return false; }
    // One line a press. Swinging, the other hand fires and the old line lets go; with the grip held it stays, and both carry.
    const swinging = b.state === 'swing' && b.pinCount > 0, both = swinging && inp.grip, hand = swinging && !(both && mate.on) ? 1 - b.hand : both ? b.hand : mark.side ? +(mark.side < 0) : 1 - b.hand;
    if (both && mate.on) promote();
    const dist = hypot(mark.x - p.x, mark.y - p.y - T.centre, mark.z - p.z); side = mark.side;
    // Progress: along the way a held key goes, else from where the last useful line was fired.
    const c = b.course, on2 = c.x * tried.cx + c.z * tried.cz > 0.8, gone = c.on ? on2 ? (p.x - tried.x) * c.x + (p.z - tried.z) * c.z : 9 : hypot(p.x - tried.x, p.y - tried.y, p.z - tried.z);
    if (gone > 5) { tries = 0; tried.x = p.x; tried.y = p.y; tried.z = p.z; tried.cx = c.x; tried.cz = c.z; }
    if (++tries > 2) { // two lines and still here: push off, and another ledge; if that does not help either, over the building
      banned = 3; ban.x = mark.x; ban.y = mark.y; ban.z = mark.z;
      if (b.wall.on) { v.x += b.wall.x * 7; v.z += b.wall.z * 7; v.y = max(v.y, 4); }
      if (tries > 3 && c.on) { tries = 0; foot = p.y; return false; }
      if (!look(inp)) return false;
    }
    // The reel takes up slack until the lowest point clears what lies under the swing.
    let floorY = -Infinity; const sp = hypot(v.x, v.z) || 1;
    for (let k = 0; k < 4; k++) floorY = max(floorY, world.floor(p.x + v.x / sp * k * 9, p.z + v.z / sp * k * 9, p.y + 0.5));
    const goalLength = b.auto ? max(5, mark.y - floorY - T.clear) : Infinity;
    if (both) { const e = mate.pins[0]; e.x = mark.x; e.y = mark.y; e.z = mark.z; mate.on = true; mate.pinCount = 1; mate.cable = dist; mate.haulTo = goalLength; mate.rate = 0; mate.taut = false; mate.fly = T.takeWait; mate.hand = hand; mate.id = ++ids; on('hook', 1); return true; }
    const e = pins[0]; e.x = mark.x; e.y = mark.y; e.z = mark.z; b.pinCount = 1; b.aimed = false; b.fly = T.takeWait; b.cable = dist; haulTo = goalLength; deck = floorY; b.hand = hand; b.id = ++ids; mate.on = false;
    if (afoot()) leapOff(mark);
    rising = false; wallUses = rate = intake = cap = 0; b.taut = b.wall.on = false;
    b.state = ''; go('swing'); on('hook', 1);
    return true;
  }
  // The second line carries on alone.
  function promote() { for (let i = 0; i < mate.pinCount; i++) { const e = pins[i], a = mate.pins[i]; e.x = a.x; e.y = a.y; e.z = a.z; } b.pinCount = mate.pinCount; b.cable = mate.cable; haulTo = mate.haulTo; rate = mate.rate; b.taut = mate.taut; b.hand = mate.hand; b.fly = mate.fly; b.id = mate.id; mate.on = false; }
  // Back inside a cable's reach: onto the sphere, and no outward speed beyond what the reel pays out. True if the cable is tight.
  // most: the hardest pull in this step, m/s2. What that does not hold slips out through the reel, so a line never comes tight with a jerk.
  function tether(a, free, rate, most = Infinity, keep = false) { // keep: it was tight before
    let dx = p.x - a.x, dy = p.y + T.centre - a.y, dz = p.z - a.z; const d = hypot(dx, dy, dz) || 1;
    if (d < free - 1e-6) return false;
    dx /= d; dy /= d; dz /= d;
    slid = max(0, v.x * dx + v.y * dy + v.z * dz + rate - most * H); const pull = max(0, d - free - slid * H); if (pull) move(-dx * pull, -dy * pull, -dz * pull);
    const out = min(most * H, v.x * dx + v.y * dy + v.z * dz + rate); cap = max(0, out / H) + T.grab;
    if (out > 0) { v.x -= dx * out; v.y -= dy * out; v.z -= dz * out; }
    if (keep) { const s2 = v.x * v.x + v.y * v.y + v.z * v.z, c = s2 * H / d, k = sqrt(1 + 0.98 * max(0, c * (c - 2 * T.swingGravity * dy * H)) / (s2 + 1e-6)); v.x *= k; v.y *= k; v.z *= k; } // a step goes along the tangent, not the arc, and gravity is taken where it ends: both lose a little every time, and this gives it back
    return true;
  }
  // A line that carries keeps the hero off the ground: near it the fall is bent into forward speed, legs up, while the reel makes up the height.
  function hover(a) {
    const fast = hypot(v.x, v.z) > 8; if (a.y - p.y < T.lowHook - 0.5 && far(a) < T.lowFar && !(fast && b.time < T.skimTime)) return; // to a low hook close by one walks; a far one pulls the hero over the roofs between
    let f = -Infinity; for (let k = 0; k < 5; k++) f = max(f, world.floor(p.x + v.x * k * 0.15, p.z + v.z * k * 0.15, p.y + (k > 2 ? 2 : 0.5)));
    const h = p.y - f - (fast ? T.over : clamp(a.y - f - T.lowHook, T.float, T.over)), least = h > 0 ? -sqrt(2 * T.floatPull * h) : min(9, -h * 8);
    if (fast && b.aimed && h < 1 && abs(v.y) < 2) lowFor += H; else if (h > 1.5) lowFor = 0;
    if (lowFor > T.levelMost) { lowFor = 0; soar = T.liftTime; } // low and level for long enough: the line takes the hero up again, in an arc
    if (soar > 0) { soar -= H; if (v.y < T.liftTo) v.y += (T.swingGravity + T.liftPull) * H; }
    if (v.y >= least) return;
    const s2 = v.x * v.x + v.y * v.y + v.z * v.z, flat = hypot(v.x, v.z); v.y = min(least, v.y + 2 * T.floatPull * H);
    if (flat > 1) { const k = min(1.3, sqrt(max(0, s2 - v.y * v.y)) / flat); v.x *= k; v.z *= k; }
  }
  // Letting go low: a kick of the legs upwards, and out of a dead hang also the way the hero is going.
  function kickOff(wx, wz, wish) {
    v.y = max(v.y, T.hop); if (wish < 0.3) return;
    if (b.wall.on) { const k = wx * b.wall.x + wz * b.wall.z; if (k < 0) { wx -= b.wall.x * k * 1.3; wz -= b.wall.z * k * 1.3; } }
    const more = min(T.hopOn, T.hopOn - v.x * wx - v.z * wz); if (more > 0) { v.x += wx * more; v.z += wz * more; }
  }
  function letGo(name = 'release') { b.pinCount = 0; b.taut = false; go('air'); on(name, 1); }

  // Bend the cable round box edges it has been pulled across, and straighten it when it comes free.
  function wrap(l) {
    const x = p.x, y = p.y + T.centre, z = p.z, { pins } = l;
    while (l.pinCount > 1) { const q = pins[l.pinCount - 2]; if (world.ray(q.x, q.y, q.z, x, y, z) > 1) l.pinCount--; else break; }
    for (let turn = 0; turn < 3; turn++) {
      const a = last(l);
      if (world.ray(a.x, a.y, a.z, x, y, z) > 1) return true;
      if (l.pinCount === pins.length) return false;
      if (!world.corner(world.hit, a, x, y, z)) return false;
      const e = pins[l.pinCount++]; e.x = world.px; e.y = world.py; e.z = world.pz;
    }
    const a = last(l); return world.ray(a.x, a.y, a.z, x, y, z) > 1;
  }
  // Follow the corners; false if the line has to let go: wound right up, or the hero is above the hook. If the way round got longer, pay out, never yank.
  function follow(l) {
    if (!wrap(l) || (!b.aimed && (l.cable - used(l) < 0.8 || p.y + T.centre - last(l).y > 2.5))) return false; // an aimed one holds from anywhere
    const over = far(last(l)) + used(l) - l.cable; if (over > 1) l.cable += over;
    return true;
  }

  // ---- States
  // Quadratic drag: `flat` along the ground and on the way up, `down` for falling.
  function air(flat, down) { const s = hypot(v.x, v.y, v.z) * H, k = 1 / (1 + flat * s); v.x *= k; v.z *= k; v.y *= v.y < 0 ? 1 / (1 + down * s) : k; }
  function veer(wx, wz, most) { // turn the flight by up to `most` rad towards a direction, at the same speed
    const t = clamp(Math.atan2(v.x * wz - v.z * wx, v.x * wx + v.z * wz), -most, most), c = Math.cos(t), s = Math.sin(t), vx = v.x;
    v.x = vx * c - v.z * s; v.z = vx * s + v.z * c;
  }
  // Past the walls ahead: a flight or a swing with one of seven sideways pulls is flown helpAhead seconds on, a way a step, as wide and as tall as the body; the one that loses the least speed to walls is taken.
  // Nothing in the way of the first: no help. seenIn, seenX, seenZ: s until that one meets a wall, and its normal. A direction the player turns to during the help, against it, ends it.
  const WAYS = [0, 0.4, -0.4, 0.7, -0.7, 1, -1], costs = new Float64Array(7); let wayAt = 0, pullTo = 0, pull = 0, heldX = 0, heldZ = 0, mine = false, seenIn = 9, seenX = 0, seenZ = 0, seenPX = 0, seenPY = 0, seenPZ = 0, look2 = 0;
  function flyOn(k, wx, wz, wish) {
    world.all = true; const a = b.pinCount && (b.taut || b.aimed) ? last(b) : null, g = a ? T.swingGravity : T.gravity, h = 0.1, turn = WAYS[k] * span; let len = a ? min(far(a), b.taut ? 1e9 : max(1, b.cable - used(b))) : 0, x = p.x, y = p.y, z = p.z, vx = v.x, vy = v.y, vz = v.z, lost = 0, wide = 0.3;
    for (let t = 0, n = look2; t < T.helpAhead; t += h, n++) {
      const s = hypot(vx, vz); if (s < 3) break; const ux = vx / s, uz = vz / s; let side = 0;
      if (!k && wish > 0.1) side = clamp(-(ux * -wz + uz * wx) * s / h, -T.trim, T.trim) * (ux * wx + uz * wz > 0 ? 1 : 0);
      { const c = (k ? turn * s : side) * h; vx += uz * -c; vz += ux * c; const q = s / hypot(vx, vz); vx *= q; vz *= q; }
      vy -= g * h; let qx = x + vx * h, qy = y + vy * h, qz = z + vz * h;
      if (a) { len = max(1, len - rate * h); const dx = qx - a.x, dy = qy + T.centre - a.y, dz = qz - a.z, d = hypot(dx, dy, dz); if (d > len) { const q = len / d, o = (vx * dx + vy * dy + vz * dz) / (d * d); qx = a.x + dx * q; qy = a.y + dy * q - T.centre; qz = a.z + dz * q; if (o > 0) { vx -= dx * o; vy -= dy * o; vz -= dz * o; } } }
      const w0 = wide * (n % 2 ? 1 : -1), w1 = 0.5 * (n % 2 ? 1 : -1); let q = world.ray(x - uz * w0, y + 0.3, z + ux * w0, qx - uz * w1, qy + 0.3, qz + ux * w1), nx = world.nx, nz = world.nz; const q2 = world.ray(x + uz * w0, y + 1.5, z - ux * w0, qx + uz * w1, qy + 1.5, qz - ux * w1); if (q2 < q) { q = q2; nx = world.nx; nz = world.nz; } wide = 0.5;
      if (q <= 1) { const l = hypot(nx, nz); if (l < 0.5) { qy = max(y, qy); vy = max(vy, 0); } else {
        nx /= l; nz /= l; const into = -(vx * nx + vz * nz), now = hypot(vx, vz); if (into > 0) { vx += nx * into; vz += nz * into; lost += (now - hypot(vx, vz)) * (2 - t / T.helpAhead); if (!k && into > 0.3 * now && seenNow > T.helpAhead) { seenNow = t + q * h; seenX = nx; seenZ = nz; seenPX = x + (qx - x) * q; seenPY = y + (qy - y) * q; seenPZ = z + (qz - z) * q; } if (into > 0.8 * now) break; qx = x + (qx - x) * q + nx * 0.1; qz = z + (qz - z) * q + nz * 0.1; } } }
      x = qx; y = qy; z = qz;
    }
    world.all = false; return lost;
  }
  let flow = 0, flowId = 0, flowTime = 0, soar = 0, lowFor = 0, climbBy = 0, seenNow = 9, span = 1, hopTo = -Infinity, hopX = 0, hopZ = 0;
  function evade(inp, wx, wz, wish) {
    const s = hypot(v.x, v.z); look2++;
    if (!T.help || inp.grip || inp.dive || s < 7) { seenIn = 9; wayAt = 0; pull = pullTo = 0; return; }
    seenIn -= H; const k = wayAt; if (!k) seenNow = 9; else if (k === 1) span = min(clamp(1.8 / max(seenIn, 0.05), T.helpTurn, T.helpMost), seenIn < T.helpLast ? 99 : T.helpCap / s); costs[k] = flyOn(k, wx, wz, wish) + abs(WAYS[k]) * 1.5; if (!k) { seenIn = seenNow; if (costs[0] < 1.5) { pullTo = 0; wayAt = -1; } }
    if (++wayAt === 7) { wayAt = 0; let best = 0; for (let i = 0; i < 7; i++) if (costs[i] - (WAYS[i] * pull > 0 ? 3 : 0) < costs[best] - (WAYS[best] * pull > 0 ? 3 : 0)) best = i; pullTo = WAYS[best] * span * T.help; }
    if (wish > 0.1) { if (!pull) { heldX = wx; heldZ = wz; mine = (v.x * wz - v.z * wx) / s * sign(pullTo) < -0.56; } else if ((heldX * wz - heldZ * wx) * sign(pull || pullTo) < -0.56) mine = true; } else mine = false;
    const quick = seenIn < T.helpLast && !mine, to = mine ? 0 : quick ? pullTo : clamp(pullTo, -T.helpCap / s, T.helpCap / s), rush = (quick || abs(pull) * s > T.helpCap * 1.05 ? 60 : T.helpJerk / s) * H; pull += clamp(to - pull, -rush, rush);
    if (pull) { // about the line, which goes on carrying, or upright without one: it turns the way of flight and does no work
      const t = pull * H, c = Math.cos(t), e = -Math.sin(t), a = b.pinCount && b.taut ? last(b) : null, l = a ? far(a) : 1; let nx = 0, ny = 1, nz = 0; if (a) { nx = (a.x - p.x) / l; ny = (a.y - p.y - T.centre) / l; nz = (a.z - p.z) / l; if (ny < 0.2) { nx = nz = 0; ny = 1; } }
      const q = (nx * v.x + ny * v.y + nz * v.z) * (1 - c), x = v.x, y = v.y, z = v.z; v.x = x * c + (ny * z - nz * y) * e + nx * q; v.y = y * c + (nz * x - nx * z) * e + ny * q; v.z = z * c + (nx * y - ny * x) * e + nz * q; b.helped = pull * s;
    } else b.helped = 0;
  }
  // A roof edge above the place where the wall comes: over it, from as far off as it is seen.
  function hurdle(inp, wish) {
    const t = max(seenIn, 0.1); if (seenIn > T.helpAhead || !T.help || wish < 0.1 || inp.precise || -(v.x * seenX + v.z * seenZ) < 0.5) return void (climbBy = 0);
    const more = world.floor(seenPX - seenX * 1.2, seenPZ - seenZ * 1.2, seenPY + T.hurdleMost) - seenPY + T.over; // m that the flight has to pass higher there
    const need = more > 0 && more < T.hurdleMost ? 2 * more / t / t : 0; climbBy = need < T.hurdlePull ? min(need * 1.2, climbBy + 300 * H) : 0; v.y += T.help * climbBy * H; // eased in, and early enough: never a jump in the speed
  }
  // A graze: along the wall with at least 90 % of the speed under 35 degrees, 75 % up to 60, 60 % up to 72.
  function glance(hx, hz) { if (wallHit && !b.touch && ticks - thudAt > 0.4) { const k = -(hx * wallX + hz * wallZ); if (k > 10) { thudAt = ticks; on('thud', min(1, k / 40)); } } if (!T.help || !wallHit) return; const s = hypot(hx, hz), n = hypot(v.x, v.z), into = -(hx * wallX + hz * wallZ) / s, least = s * (into < 0.574 ? 0.9 : into < 0.87 ? 0.75 : 0.6) * T.help; if (s > 7 && n > 1 && n < least && into < 0.95) { v.x *= least / n; v.z *= least / n; } }
  // Straight into a wall in a swing: a part of the speed that is lost there goes up it, feet first.
  function rebound(vx, vz) { const into = -(vx * wallX + vz * wallZ); if (into > 6 && !wallSoft) v.y = max(v.y, T.help * min(0.5 * into, 17)); }
  function steer(wx, wz, wish, accel, cap, turn) { // speed up towards the wish, and bend the present speed towards it for free
    const sp = hypot(v.x, v.z), along = v.x * wx + v.z * wz;
    if (sp > 3 && turn && along > -0.5 * sp) veer(wx, wz, turn * H * wish);
    const gain = min(accel * wish * H, max(0, cap * wish - (v.x * wx + v.z * wz)));
    v.x += wx * gain; v.z += wz * gain;
  }
  // In the air: the launchers blow downwards, once until something is touched or a line holds.
  function airJump() {
    jumpBuf = 0; twice = false; rising = true;
    v.y = max(v.y + T.airJumpMore, T.airJump - max(0, -v.y - T.airJumpFall)); on('double', 1);
  }
  function jump() {
    const sp = hypot(v.x, v.z);
    jumpBuf = coyote = 0; rising = true;
    const edge = sp > 6 && world.floor(p.x + v.x / sp * 1.8, p.z + v.z / sp * 1.8, p.y + T.step) < p.y - T.launchDrop;
    v.y = edge ? T.launch : sp < 3 ? T.jumpStand : sp < Q.run + 1 ? T.jump : T.jumpSprint;
    if (edge) { v.x += v.x / sp * T.launchPush; v.z += v.z / sp * T.launchPush; }
    go('air'); on(edge ? 'launch' : 'jump', 1);
  }
  // Only the part of the speed into the ground is lost, and of the rest the more the harder it was; a roll saves most of it.
  function landed(down) {
    if (p.y < world.ground(p.x, p.z, p.y) + 0.1) { const gx = (world.ground(p.x + 0.5, p.z, p.y) - world.ground(p.x - 0.5, p.z, p.y)), gz = (world.ground(p.x, p.z + 0.5, p.y) - world.ground(p.x, p.z - 0.5, p.y)), n = min(0, -down - v.x * gx - v.z * gz) / (1 + gx * gx + gz * gz); if (abs(gx) + abs(gz) < 1.5) { v.x += gx * n; v.z += gz * n; } } // a slope turns part of the fall into speed down it
    const sp = hypot(v.x, v.z), hard = clamp((down - T.softFall) / (T.hardFall - T.softFall), 0, 1);
    wallUses = 0; rising = false; go('ground');
    if (down < T.softFall) { if (down > 3) on('land', down / T.softFall); return; }
    if (down < T.rollFall && (diveBuf > 0 || (sp > 5 && down < 30) || sp > Q.sprint)) { // tuck and keep going
      rollTime = T.rollTime; const k = max(sp * (1 - 0.3 * hard), min(down * 0.45, 16)) / (sp || 1); if (sp > 0.5) { v.x *= k; v.z *= k; } on('roll', down / T.dive);
    } else { still = stop = T.stopMin + (T.stopMax - T.stopMin) * hard; v.x *= 0.25; v.z *= 0.25; on('hard', down / T.dive); }
  }
  // Roof edges. Precise steps never go over one; without a direction held the help stops the hero short of it. A key pushed towards the edge always wins.
  const brink = (x, z) => world.floor(p.x + x, p.z + z, p.y + 0.01, 0.05) < p.y - 0.6;
  function edges(inp, wish) {
    const help = b.edgeHelp && wish < 0.1 && !inp.cable && !b.pinCount, sp = hypot(v.x, v.z); if (!inp.precise && !help || sp < 0.01 || sp > 14) return;
    if (!inp.precise) { const d = (R + sp * sp / 2 / (sp > Q.sprint || rollTime > 0 ? 6 : T.groundStop)) / sp; if (sp > 1 && (brink(v.x * d, v.z * d) || brink(v.x / sp, v.z / sp))) { const k = max(0, sp - 60 * H) / sp; v.x *= k; v.z *= k; } }
    const t = inp.precise ? 0.15 : 0.03, dx = v.x * t + sign(v.x) * R, dz = v.z * t + sign(v.z) * R, x = brink(dx, 0), z = brink(0, dz);
    if (x) v.x = 0; if (z) v.z = 0; if (!x && !z && brink(dx, dz)) { if (abs(v.x) < abs(v.z)) v.x = 0; else v.z = 0; }
  }
  // With the edge help a run ends at a parapet or a railing with a long drop behind it; a jump, a sprint or the speed of a swing goes over.
  const deep = (x, z) => world.floor(p.x + x, p.z + z, p.y + T.vaultMax, 0.05) < p.y - 4, guarded = (inp, x, z, now) => b.edgeHelp && !inp.sprint && !inp.grip && held <= T.hold && now < Q.run + 0.5 && (deep(x * 1.5, z * 1.5) || deep(x * 2.6, z * 2.6));
  function onGround(inp, wx, wz, wish) {
    if (!b.pinCount) b.aimed = false; if (b.time > T.flowRest) flow = flowTime = 0;
    const sp = hypot(v.x, v.z), wade = clamp((world.water(p.x, p.z, p.y) - p.y) / 1.6, 0, 0.6); // knee-deep is slow going
    if (still > 0) { still -= H; wish = 0; }
    if (rollTime > 0) rollTime -= H;
    const fast = inp.sprint && wish > 0.6; let pace = fast ? Q.sprint : wish < 0.5 ? T.walk * wish * 2 : T.walk + (Q.run - T.walk) * (wish - 0.5) * 2; if (walked < Q.ramp && !fast && !inp.analog) { const k = T.walk + (Q.run - T.walk) * walked / Q.ramp; if (sp < k + 0.1) pace = min(pace, k); } if (inp.precise) pace = min(pace, T.walk); if (wade > 0) { const k = 1 / (1 + wade * sp * H); v.x *= k; v.z *= k; pace *= 1 - wade; }
    if (sp > pace + 0.5 && wish > 0.1 && v.x * wx + v.z * wz > 0.3 * sp) { // faster than the pace: bend, and ease down
      steer(wx, wz, 1, 0, 0, min(5, T.bend / sp)); // the faster, the wider
      const k = (sp > Q.sprint ? Q.sprint - 0.5 + (sp - Q.sprint + 0.5) * Math.exp(-H / Q.rush) : max(pace, sp - T.carry * H)) / hypot(v.x, v.z); v.x *= k; v.z *= k; // what a swing gave fades to a sprint; from there down to the pace
    } else if (sp > Q.run && wish > 0.1 && v.x * wx + v.z * wz > 0) { // building up a sprint: wide bends
      steer(wx, wz, 1, Q.sprintAccel, pace, T.sprintTurn);
      const now = hypot(v.x, v.z); if (now > pace) { v.x *= pace / now; v.z *= pace / now; }
    } else if (sp > Q.sprint && wish < 0.1) { const k = Math.exp(-H / T.coasting); v.x *= k; v.z *= k; }
    else {
      const ex = wx * pace - v.x, ez = wz * pace - v.z, e = hypot(ex, ez), a = (wish > 0.1 ? Q.startAccel : rollTime > 0 ? 6 : T.groundStop) * H, k = e > a ? a / e : 1;
      v.x += ex * k; v.z += ez * k;
    }
    if (jumpBuf > 0 && still <= stop * 0.6) { still = 0; return jump(); }
    if (firing()) { if (hookOn(inp)) return; }
    v.y = 0;
    const now = hypot(v.x, v.z);
    if (inp.grip && now > 3) { v.x *= 3 / now; v.z *= 3 / now; } // hands ready: slow enough to catch an edge
    edges(inp, wish);
    if (wish > 0.1 && (walked > 0.1 || held > T.hold) && !inp.precise && (now > 3 || inp.grip) && rollTime <= 0 && wx * v.x + wz * v.z > 0.7 * wish * now) { // only over what is in the way: a sidestep round somebody ends at the railing
      const y = ledge(v.x / now, v.z / now, R + 0.12 + now * 0.09, T.step, T.vaultMax);
      if (y > p.y && !guarded(inp, v.x / now, v.z / now, now)) return climb(y, true, v.x, v.z);
    }
    const y0 = p.y; bank = -Infinity;
    move((v.x + b.push.x) * H, 0, (v.z + b.push.z) * H);
    const f = world.floor(p.x, p.z, p.y + 0.01);
    if (p.y - f <= T.step + 0.9 * now * H) { p.y = f; v.y = 0; coyote = T.coyote; if (!unstick()) p.y = max(p.y, y0); }
    else { v.y = 0; if (inp.grip && overEdge(inp)) return; go('air'); }
    if (leash(inp)) return;
    if (bank > p.y && wish > 0.3 && !inp.precise && walked > 0.1 && scramble(wx, wz, 18)) return;
    if (wallHit && wish > 0.1 && wx * wallX + wz * wallZ < -0.3 && stepUp()) return;
    if (wallHit && wish > 0.3 && !inp.precise && (walked > 0.1 || held > T.hold) && wx * wallX + wz * wallZ < -0.4 && !guarded(inp, -wallX, -wallZ, ran)) reachUp(world.water(p.x, p.z, p.y) > p.y ? 3.6 : b.waits ? T.vaultMax : T.mantleMax) || (inp.grip && inp.f > -0.1 && startGrip(wallX, wallZ)) || (sp > 6 && startWall(inp, wx, wz, sp));
    if (foot !== null && b.state === 'ground' && now < 2 && b.time > 0.6) startGrip(-wx, -wz) || startGrip(-wx + wz * 0.7, -wz - wx * 0.7) || startGrip(-wx - wz * 0.7, -wz + wx * 0.7); // stuck in a corner: whichever side can be climbed
  }
  // On to a solid step in the way that is too steep for the round foot of the body and too low for a ledge.
  function stepUp(least = -Infinity) { const x = p.x - wallX * 0.12, z = p.z - wallZ * 0.12, y = world.floor(x, z, p.y + T.step + 0.05) + 0.005; if (y < max(p.y + 0.02, least) || world.depth(x, y, z) > 1e-3) return false; p.x = x; p.y = y; p.z = z; return true; }
  // Something to pull up on, straight ahead of the wall we touch?
  function reachUp(high = T.mantleMax) {
    const y = ledge(-wallX, -wallZ, R + 0.2, T.step, high);
    if (y === -Infinity) return false;
    const k = clamp(ran, 4.5, Q.sprint); climb(y, false, -wallX * k, -wallZ * k); return true; // the run-up carries over the edge
  }
  // A wall within arm's reach counts as touched, so a run along it does not need a perfect angle.
  function brush() {
    let best = R + 0.3;
    for (let n = world.near(p.x - 0.7, p.z - 0.7, p.x + 0.7, p.z + 0.7), i = 0; i < n; i++) {
      const id = world.list[i], o = id * 6; if (world.soft[id] || id >= world.count || B[o + 4] < p.y + 1.2 || B[o + 1] > p.y + 0.4) continue; // nobody runs up the side of a truck
      world.flat(id, p.x, p.z); const { dx, dz } = world, d = hypot(dx, dz);
      if (d < best && d > 1e-6 && v.x * dx + v.z * dz < 0.5 * d) { best = d; wallHit = true; wallSoft = false; wallX = dx / d; wallZ = dz / d; }
    }
  }
  function startWall(inp, wx, wz, into) {
    if (wallRest > 0 || wallUses >= T.wallMax || inp.dive) return false;
    if (wallSoft) return false;
    const speed = hypot(v.x, v.z) + (into || 0);
    if (speed < T.wallSpeed) return false;
    b.wall.x = wallX; b.wall.z = wallZ; wallUses++;
    // Head on, the run goes up; at a slant it goes along.
    const head = into ? max(0, -(wx * wallX + wz * wallZ)) : 0, at = hypot(v.x, v.z);
    if (into && at > 1) { const k = 1 + (max(at, min(hypot(at, into), ran)) / at - 1) * (1 - head * head); v.x *= k; v.z *= k; } // a slanted hit turns into speed along the wall
    if (v.y < T.wallRise * (0.35 + 0.65 * head)) v.y = max(v.y, T.wallRise * (0.35 + 0.65 * head) / wallUses);
    b.pinCount = lastTouch = 0; rising = false; go('wall'); on('wall', 1);
    return true;
  }
  function onWall(inp, wx, wz, wish) {
    const { x: nx, z: nz } = b.wall;
    v.y -= T.gravity * (T.wallGravity + (1 - T.wallGravity) * min(1, b.time / T.wallTime) ** 2) * H;
    const tx = -nz, tz = nx, along = v.x * tx + v.z * tz, want = sign(along) * (inp.grip ? max(0, abs(along) - T.gripAccel * H) : max(abs(along) - 1.5 * H, min(abs(along) + 6 * H, FULL.run))); // ease up to running pace, or brake with the grips
    v.x = tx * want - nx * 2; v.z = tz * want - nz * 2;
    b.face = tx * sign(along) * nz - tz * sign(along) * nx > 0 ? 1 : -1;
    if (inp.grip && (hypot(v.x, v.z) < 5.5 || b.time > T.wallTime * 0.9) && startGrip(nx, nz)) return;
    if (jumpBuf > 0) {
      jumpBuf = 0; rising = true; wallRest = 0.15;
      v.x += nx * (T.wallJump + 2); v.z += nz * (T.wallJump + 2); v.y = max(v.y, 0) * 0.4 + T.wallLift;
      go('air'); return on('jump', 1);
    }
    if (firing()) { if (hookOn(inp)) return; }
    move(v.x * H, v.y * H, v.z * H);
    if (floorHit) return landed(max(0, -v.y));
    if (wallHit && reachUp()) return;
    const away = wish > 0.3 && wx * nx + wz * nz > 0.5;
    if (wallHit) lastTouch = b.time;
    if (b.time - lastTouch > 0.15 || away || inp.dive || b.time > T.wallTime || (v.y < -4 && abs(want) < 5)) { wallRest = 0.35; if (wallHit && abs(want) < 4 && !inp.dive) { v.x = tx * want + nx * 4.5; v.z = tz * want + nz * 4.5; v.y = max(v.y, 2); shy = true; } else if (!wallHit) { v.x += nx * 2; v.z += nz * 2; } go('air'); } // the run-up is spent: push off, turned away
    else if (wallHit) { b.wall.x = wallX; b.wall.z = wallZ; }
  }
  // ---- Climbing with the grips. The hero hangs on a face with outward normal (nx, nz); three feelers look for wall behind it.
  const felt = { x: 0, y: 0, z: 0 }; // the normal of the wall that was felt last
  const feel = (nx, nz, up, far) => { if (world.ray(p.x, p.y + up, p.z, p.x - nx * (R + far), p.y + up, p.z - nz * (R + far), -0.005) > 1) return -1; felt.x = world.nx; felt.y = abs(world.ny); felt.z = world.nz; return world.hit; }; // boxes a little fat: no crack between two flush houses
  function startGrip(nx, nz) {
    { const l = hypot(nx, nz); nx /= l; nz /= l; }
    const box = max(feel(nx, nz, 1.2, 0.4), feel(nx, nz, 0.6, 0.4));
    if (box < 0) return false; if (felt.y < 0.5) { nx = felt.x; nz = felt.z; }
    gripBox = box; b.wall.x = nx; b.wall.z = nz; lean = bend = 0; b.pinCount = 0; b.taut = false; rising = false; wallUses = 0;
    go('grip'); on('grip', world.glass[box]); return true;
  }
  // Walked backwards or forwards over a roof edge with the hands ready: turn round and hang below it.
  function overEdge(inp) {
    const box = world.brinkOf(p.x, p.y, p.z), out = box < 0 ? -1 : inp.x * world.nx + inp.z * world.nz; if (out < -0.3) return false; if (out < 0.3 && b.state === 'ground' && world.side < 0.3 && hypot(inp.x, inp.z) > 0.3) { /* along a narrow beam: not off its side */ const { nx, nz, side } = world, k = max(0, v.x * nx + v.z * nz); p.x -= nx * (max(0, side) + 0.03); p.z -= nz * (max(0, side) + 0.03); v.x -= nx * k; v.z -= nz * k; return true; } /* off the other side of a wall: not back over this one */ const { nx, nz } = world, far = R + 0.02 - world.side, x = p.x + nx * far, z = p.z + nz * far, drop = world.topAt(box, x - nx * R, z - nz * R) - 1.75;
    if (world.depth(x, p.y, z) > 0 || world.depth(x, drop, z) > 0 || world.ground(x, z, p.y) > min(drop, p.y - 3) || world.ray(x, drop + 0.8, z, x - nx * (R + T.gripBack), drop + 0.8, z - nz * (R + T.gripBack)) > 1) return false;
    edgeAt = x * nx + z * nz; gripBox = box; b.wall.x = nx; b.wall.z = nz; bend = 0; lean = 0; v.x = v.y = v.z = 0; top = drop; rising = false;
    go('grip'); b.lower = true; on('grip', world.glass[box]); return true;
  }
  function onGrip(inp) {
    let { x: nx, z: nz } = b.wall;
    const tx = nz, tz = -nx, wet = inp.wet || 0, glass = world.glass[gripBox]; // t: to the right for someone facing the wall
    if (bend > 0) return roundCorner();
    if (!inp.grip || inp.dive) { gripRest = 0.3; wallRest = 0.3; b.lower = false; v.x += nx; v.z += nz; go('air'); return on('drop', 1); }
    if (jumpBuf > 0) {
      jumpBuf = 0; gripRest = 0.35; b.lower = false; rising = true;
      const s = abs(inp.r) > 0.5 ? sign(inp.r) : 0;
      if (s) { v.x = tx * s * T.gripJump + nx * 2.5; v.z = tz * s * T.gripJump + nz * 2.5; v.y = T.gripLift; wallRest = 0.35; }
      else if (inp.f > 0.5) { v.x = nx * 0.3; v.z = nz * 0.3; v.y = T.gripLunge; wallRest = 0.35; }
      else { v.x = nx * T.gripJump; v.z = nz * T.gripJump; v.y = T.gripLift; wallRest = 0.35; }
      go('air'); return on('jump', 1);
    }
    if (firing()) { if (hookOn(inp)) { v.x += nx * 5; v.z += nz * 5; return; } }
    const pace = (foot !== null ? T.gripFast * T.gripRush : inp.sprint ? T.gripFast : T.grip) * (glass ? T.glassGrip : 1) * (1 - (1 - T.wetGrip) * wet), l = max(1, hypot(inp.f, inp.r));
    b.slick = (glass ? T.glassSlide : 0) + T.wetSlide * wet;
    let up = inp.f / l * pace, along = inp.r / l * pace * T.gripSide;
    // Forward held and no way up, the head under something: feel along it, further each time, first to one side and then to the other
    if (up <= 0 || along || foot !== null || p.y > snagY + 0.4 || p.y < snagY - 2) { snagY = p.y; snag = 0; if (up <= 0 || along) hunts = 0; } else if ((snag += H) > 0.7 && !(abs(slide) > H) && hunts < 14) { snag = 0; hunts++; slide = (hunts % 2 ? 1 : -1) * hunts * 0.3; }
    if (abs(slide) > H) { slide -= sign(slide) * H; if (up > 0 && !along) along = sign(slide) * pace * T.gripSide; } else slide = 0;
    if (abs(up) < 0.1 && abs(along) < 0.1 && !b.ledge) up = -b.slick; // resting on a slippery wall: a slow slide, never a fall
    if (b.lower) { // climbing down over an edge: out past it, then down until the hands are on it
      const d = edgeAt - p.x * nx - p.z * nz, out = d > 1e-4 ? min(4, d / H) : 0;
      v.x = nx * out; v.z = nz * out; v.y = out ? 0 : max(-2.6, v.y - 14 * H); move(v.x * H, v.y * H, v.z * H);
      if (p.y <= top || (!out && floorHit)) b.lower = false;
      return;
    }
    const hi = feel(nx, nz, 1.45, T.gripBack), lo = feel(nx, nz, 0.15, T.gripBack), mid = feel(nx, nz, 0.8, T.gripBack);
    if (mid >= 0 && felt.y < 0.5 && felt.x * nx + felt.z * nz > 0.9) { b.wall.x = nx = felt.x; b.wall.z = nz = felt.z; } // round a curved front
    if (mid >= 0) gripBox = mid; else if (hi >= 0) gripBox = hi; else if (lo >= 0) gripBox = lo;
    const edge = world.topAt(gripBox, p.x - nx * R, p.z - nz * R); b.ledge = hi < 0 && edge > p.y + 1.1 && edge < p.y + 2;
    if (up > 0.1 && hi < 0 && lo >= 0 && !along && world.floor(p.x - nx * 1.9, p.z - nz * 1.9, edge + 0.1) < edge - 3) for (const q of [0.35, -0.35, 0.7, -0.7]) { // the top is only a shelf with a drop behind it. Does the wall go on beside it? Over there
      p.x += tx * q; p.z += tz * q; const on = feel(nx, nz, edge - p.y + 0.4, T.gripBack) >= 0; p.x -= tx * q; p.z -= tz * q; if (on) { slide = q; break; }
    }
    if (up > 0.1 && hi < 0) { // hands over the top
      const y = ledge(-nx, -nz, R + 0.2, 0, T.mantleMax);
      if (y > p.y) { climb(y, false, -nx * 4.5, -nz * 4.5); return; }
      if (mid < 0 && lo < 0 && !(lean > 0 && feel(nx, nz, 0.8, T.jut) >= 0)) up = min(up, 0);
    }
    // Sideways: into a wall that stands out, or round a corner.
    if (along) {
      const s = sign(along), t = world.ray(p.x, p.y + 0.9, p.z, p.x + tx * s, p.y + 0.9, p.z + tz * s), hit = t <= 1 && !(-t * (world.nx * tx + world.nz * tz) * s > R + 0.1) ? world.hit : -1;
      if (hit >= 0 && B[hit * 6 + 4] > p.y + 1.2 && abs(world.ny) <= 0.5) { b.wall.x = world.nx; b.wall.z = world.nz; gripBox = hit; on('inside', 1); return; }
      if (reachesPast(nx, nz, tx * s, tz * s)) { if (!startBend(nx, nz, tx * s, tz * s)) along = 0; else return; }
    }
    const e = T.gripAccel * H, side = v.x * tx + v.z * tz, fix = side + clamp(along - side, -e, e);
    v.y += clamp(up - v.y, -2.2 * e, 2.2 * e);
    // An overhang above the hands: lean out round it. Otherwise stay pressed to the wall, which also follows small steps back.
    if (ceilHit && up > 0 && (!slide || lean > 0)) lean = 0.1; lean -= H; ceilHit = false;
    const cling = lean > 0 ? 2.2 : -2.5;
    v.x = tx * fix + nx * cling; v.z = tz * fix + nz * cling;
    const vy = v.y, y0 = p.y; move(v.x * H, v.y * H, v.z * H);
    if (floorHit && vy <= 0.01) { // feet on something: stand, unless we are on our way up
      if (inp.f <= 0.1 || p.y < y0) { v.x = v.y = v.z = 0; go('ground'); return; }
    }
    if (hi < 0 && mid < 0 && lo < 0 && lean <= 0) { if (++lost > 12) { lost = 0; go('air'); on('drop', 1); } } else lost = 0;
  }
  let lost = 0, snagY = 0, snag = 0, hunts = 0;
  // Has the middle of the body gone past the end of the wall on that side, with nothing carrying on behind it?
  function reachesPast(nx, nz, dx, dz) {
    const x = p.x, z = p.z; p.x += dx * 0.08; p.z += dz * 0.08;
    const none = up => feel(nx, nz, up, T.gripBack) < 0 || felt.x * nx + felt.z * nz < 0.9 && felt.y < 0.5, past = none(0.8) && none(1.45) && none(0.15); // a wall that turns away by more than 25 degrees is the next one
    p.x = x; p.z = z; return past;
  }
  // An outside corner: swing round its edge on a quarter circle, if there is room on the other side.
  function startBend(nx, nz, dx, dz) {
    // about the end of this wall, on to the next one, whatever the angle
    if (!world.wallEnd(gripBox, p.x, p.z, nx, nz, dx, dz)) return false; bx = world.px; bz = world.pz; turnBy = world.turnAt(bx, bz, p.y + 0.8, nx, nz, dx, dz); if (turnBy > 2.7) return false; ex = world.nx; ez = world.nz;
    for (const k of [0.33, 0.67, 1]) if (world.depth(bx + (nx * Math.cos(k * turnBy) + dx * Math.sin(k * turnBy)) * (R + 0.03), p.y, bz + (nz * Math.cos(k * turnBy) + dz * Math.sin(k * turnBy)) * (R + 0.03)) > 0.002) return false;
    sx = dx; sz = dz; bend = 1e-6; on('corner', min(1, turnBy / 1.5708)); return true;
  }
  function roundCorner() {
    const { x: nx, z: nz } = b.wall, r = R + 0.03; bend = min(1, bend + H / max(0.08, 0.2 * turnBy));
    const a = min(1, bend * 1.15) * turnBy, tail = max(0, bend * 1.15 - 1) / 0.15 * 0.12;
    let x = bx + (nx * Math.cos(a) + sx * Math.sin(a)) * r, z = bz + (nz * Math.cos(a) + sz * Math.sin(a)) * r; x += (sx * Math.cos(a) - nx * Math.sin(a)) * tail; z += (sz * Math.cos(a) - nz * Math.sin(a)) * tail;
    const ox = p.x, oz = p.z; v.x = v.y = v.z = 0; move(clamp(x - p.x, -0.1, 0.1), 0, clamp(z - p.z, -0.1, 0.1)); v.x = (p.x - ox) / H; v.z = (p.z - oz) / H;
    b.turn.x = nx * Math.cos(a) + sx * Math.sin(a); b.turn.z = nz * Math.cos(a) + sz * Math.sin(a);
    if (bend === 1) { bend = 0; b.wall.x = ex; b.wall.z = ez; v.x = v.z = 0; }
  }
  function onClimb(inp) {
    if ((mark.on || lineBuf > 0) && firing() && hookOn(inp)) return; // a press on the way over an edge is answered at once
    if (p.y < top + 0.01) {
      const l = hypot(keepX, keepZ) || 1, rise = vaulting ? T.vault : max(T.climb, l * 0.8), k = vaulting ? 1 : ceilHit ? -3 / l : 0.9 / l; // a cornice overhead: lean out round it
      v.x = keepX * k; v.z = keepZ * k; v.y = min(rise, (top + 0.03 - p.y) / H);
    } else { v.x = keepX; v.z = keepZ; v.y = vaulting ? 0 : -1; }
    ceilHit = false;
    const over = p.y >= top + 0.01, dy = v.y * H;
    if (over && firing()) { if (hookOn(inp)) return; }
    move(v.x * H, dy, v.z * H);
    if (jumpBuf > 0 && over) { v.x = keepX; v.z = keepZ; return jump(); }
    if (over && !vaulting && b.aimed && !inp.precise && !inp.grip && !inp.dive && inp.x * keepX + inp.z * keepZ > 0.3 * hypot(keepX, keepZ) && hypot(keepX, keepZ) > 4) { v.x = keepX; v.z = keepZ; v.y = T.hop; return go('air'); } // out of a swing and still on the way: off the edge again at once, not to a stand on the roof
    const f = world.floor(p.x, p.z, p.y + 0.02);
    if (over && (vaulting ? f < top - 0.2 : true) && (!vaulting || b.time > 0.12)) {
      v.x = keepX; v.z = keepZ;
      if (p.y - f < 0.08) { p.y = max(p.y, f); v.y = 0; go('ground'); unstick(); } else if (vaulting) { v.y = 0; if (inp.grip && overEdge(inp)) return; coyote = T.coyote; go('air'); }
    } else if (over && vaulting && b.time > 0.3) { v.y = 0; go('ground'); }
    if (b.time > 0.9 && !(p.y < top && v.y > 0 && b.time < 3)) { wallRest = 0.4; v.y = min(v.y, 0); go('air'); }
  }
  function inAir(inp, wx, wz, wish) {
    const slow = abs(v.y) < T.apex && !inp.dive; if (b.aimed || b.flown) evade(inp, wx, wz, wish); else { pull = 0; seenIn = 9; } if (pull && !mine) { const s = hypot(v.x, v.z); wx = v.x / s; wz = v.z / s; }
    v.y -= T.gravity * (inp.dive ? T.diveGravity : slow || (b.aimed && b.time < T.floatOn && wish > 0.1 && v.y < 0) ? T.apexGravity : 1) * (rising && !inp.jump && v.y > 0 ? T.cutGravity : 1) * H;
    if (v.y <= 0) rising = false;
    if (inp.dive) air(T.dragTuck, T.gravity * T.diveGravity / T.dive ** 2); else air(T.dragSpread, T.gravity / T.fall ** 2); // spread out the air holds you back sooner
    if (shy) { const k = wx * b.wall.x + wz * b.wall.z; if (k < 0) { wx -= b.wall.x * k; wz -= b.wall.z * k; const l = hypot(wx, wz); if (l < 0.3) wish = 0; else { wx /= l; wz /= l; } } } // not straight back into it
    const A = b.flown ? FULL : Q;
    if (wish > 0.1) steer(wx, wz, wish, A.airAccel, A.airSpeed, T.airTurn);
    else if (!b.flown && held <= T.hold && !inp.dive && !b.pinCount) { const s = hypot(v.x, v.z), k = s > 0 ? max(0, s - T.airBrake * H) / s : 1; v.x *= k; v.z *= k; }
    if (inp.dive && v.y < -12 && wish > 0.1 && hypot(v.x, v.z) < T.pumpTop) { v.x += wx * T.glide * H; v.z += wz * T.glide * H; v.y += 5 * H; }
    if (jumpBuf > 0 && coyote > 0) return jump();
    if (jumpBuf > 0 && twice && !(v.y < 0 && p.y + v.y * jumpBuf < world.floor(p.x, p.z, p.y))) airJump(); // about to land: the press waits for the ground
    if (firing()) { if (hookOn(inp)) return; }
    if (b.aimed || b.flown) hurdle(inp, wish); const down = -v.y, hx = v.x, hz = v.z, y0 = p.y;
    move(v.x * H, v.y * H, v.z * H); glance(hx, hz);
    if (down > 3) { const y = world.cloth(p.x, p.z, y0, p.y); if (y > -Infinity) { p.y = y; v.y = clamp(down * 0.5, 3, 9); rising = false; return on('bounce', min(1, down / 30)); } } // an awning gives and throws back a part
    if (floorHit && v.y <= 0.01) return landed(down);
    if (inp.grip && gripRest <= 0 && v.y < 3) {
      if (!wallHit) brush();
      if (wallHit && ((hypot(v.x, v.z) > T.wallSpeed && startWall(inp, 0, 0, 0)) || startGrip(wallX, wallZ))) return;
    }
    if (!wallHit && wish > 0.2 && wallRest <= 0 && hypot(v.x, v.z) > T.wallSpeed && !inp.dive) brush();
    if (wallHit && wish > 0.2) {
      const push = wx * wallX + wz * wallZ;
      if (push < -0.2 && v.y < 8 && reachUp()) return;
      if (push < 0.3) startWall(inp, hx / (hypot(hx, hz) || 1), hz / (hypot(hx, hz) || 1), max(0, -(hx * wallX + hz * wallZ)));
    }
  }
  // The cable is a limit on distance, not a spring: gravity and input, move, then back onto the sphere round the last pivot. For the order of
  // these steps see Jamie Fristrom's article on swinging physics (Tuts+, 2013). He takes the new speed from the corrected move; here only the
  // outward part is removed, because that kept the energy better in tools/check-movement.mjs.
  function onCable(inp, wx, wz, wish) {
    if (jumpBuf > 0) { // sling off: all the speed is kept, plus a kick
      jumpBuf = 0; if (b.assist && (wish > 0.1 || !b.aimed)) { const l = hypot(inp.ax, inp.az) || 1, ax = wish > 0.1 ? wx : inp.ax / l, az = wish > 0.1 ? wz : inp.az / l; if (v.x * ax + v.z * az > 0) veer(ax, az, T.aim); } // off to where you look or push
      const sp = hypot(v.x, v.z) || 1, k = min(1, b.time / 0.6) * (held > T.hold ? 0 : mate.on && mate.taut && b.taut ? T.slingBoth : 1); // a kick needs a swing behind it: no gain from tapping
      v.x += v.x / sp * T.slingPush * k; v.z += v.z / sp * T.slingPush * k; v.y += T.sling * k; rising = false;
      return letGo('sling');
    }
    if (inp.dive && b.time > 0.1) return letGo();
    if (firing()) { if (hookOn(inp)) return; }
    if (b.id !== flowId) { if (flowTime > 0.5) flow = min(flow + 1, T.flowMost); flowId = b.id; flowTime = 0; } else if (b.taut) flowTime += H;
    const pace = b.aimed ? T.flow + T.flowStep * flow : Infinity, brisk = hypot(v.x, v.y, v.z);
    evade(inp, wx, wz, wish); if (pull && !mine) { const s = hypot(v.x, v.z); wx = v.x / s; wz = v.z / s; } // the push goes the way past the wall, not into it
    const out = used(b), away = far(last(b));
    let a = last(b), want = inp.reel * T.reel;
    if (inp.reel < 0) haulTo = Infinity;
    const flying = b.aimed && b.time < b.fly; if (flying) b.cable = max(b.cable, out + away); // nothing pulls before the clamp has landed
    if (!want && !flying && b.cable > haulTo && (!b.aimed || a.y > p.y + T.centre)) { b.cable = max(b.cable - 60 * H, min(b.cable, out + away)); want = clamp((b.cable - haulTo) * 4, 0, T.haul + (b.aimed ? T.haulFar * max(0, b.cable - 60) : 0)); } // loose cable comes in at once
    if (!want && b.wall.on && wish > 0.2 && wx * b.wall.x + wz * b.wall.z < -0.5) want = T.reel * 0.55; // leaning into a wall: winch up it, to the ledge
    // Pumping: drawing the line in through the bottom of the arc, while pushing the way the swing goes. Speed times radius stays the same, so the swing gets faster.
    if (b.assist && b.taut && wish > 0.1 && away > 8 && a.y - p.y - T.centre > 0.77 * away) { const s = hypot(v.x, v.z); if (v.x * wx + v.z * wz > 0.7 * s && s > 8) want = max(want, T.tuck * s); }
    if ((want > 0 && b.cable - out <= T.minCable) || (want < 0 && b.cable >= T.openReach)) want = 0;
    if (want > 0 && !inp.reel && seenIn < T.helpAhead && (a.x - p.x) * seenX + (a.z - p.z) * seenZ < 0) want *= 1 - T.help * clamp(T.reelCut - seenIn, 0, 1);
    if (want > 0 && !inp.reel) want *= clamp(1 + (pace - brisk) / 8, 0.3, 1); // fast enough for this swing: the motor only keeps the line clear of the ground
    if (want > 0) want *= min(1, T.stall * max(1, away) / (v.x * v.x + v.y * v.y + v.z * v.z + 1));
    rate += clamp(want - rate, -T.motor * H, T.motor * H); // the motor needs a moment, so it pulls and never jerks
    if (!b.taut && !inp.reel) rate = min(rate, 8);
    b.cable -= rate * H;
    v.y -= T.swingGravity * H;
    if (b.assist && wish > 0.1) { // body work: along the arc only, and only up to a point
      const off = v.x * -wz + v.z * wx, fix = clamp(-off, -T.trim * wish * H, T.trim * wish * H); v.x += -wz * fix; v.z += wx * fix; // hold the line down the street
      let dx = p.x - a.x, dy = p.y + T.centre - a.y, dz = p.z - a.z; const d = hypot(dx, dy, dz) || 1; dx /= d; dy /= d; dz /= d;
      const k = b.taut ? wx * dx + wz * dz : 0; let gx = wx - dx * k, gy = -dy * k, gz = wz - dz * k; const g = hypot(gx, gy, gz);
      if (g > 0.05 && (v.x * gx + v.y * gy + v.z * gz) / g < T.pumpTop && (dy < -0.2 || !b.taut)) { const f = T.pump * wish * H / max(g, 0.4); v.x += gx * f; v.y += gy * f; v.z += gz * f; }
    }
    else if (b.assist && !b.aimed) { // hands off: the view steers, unless it is busy aiming
      const l = hypot(inp.ax, inp.az) || 1, ax = inp.ax / l, az = inp.az / l; if (v.x * ax + v.z * az > 4) { const off = v.x * -az + v.z * ax, fix = clamp(-off, -T.lookTrim * H, T.lookTrim * H); v.x += -az * fix; v.z += ax * fix; }
    }
    if (hopTo > -Infinity) { if (p.y < hopTo && v.y > 1 && b.aimed) { const l = hypot(hopX, hopZ), k = v.x * hopX + v.z * hopZ; if (k > 0) { v.x -= hopX * k / l / l; v.z -= hopZ * k / l / l; } } else { if (p.y > hopTo - 1) { v.x = hopX; v.z = hopZ; } hopTo = -Infinity; } } // straight up past the edge, then over it
    if (b.aimed && b.assist && b.taut && wish > 0.1 && brisk > 8 && brisk < pace && seenIn > 1 && v.x * wx + v.z * wz > 0.5 * brisk) { const k = 1 + min(T.flowPush * min(1, 0.3 + 0.35 * flow), (pace - brisk) * 2) * wish * H / brisk; v.x *= k; v.y *= k; v.z *= k; } // each swing of a chain is good for a little more
    air(T.drag, T.drag); if (b.aimed) hurdle(inp, wish); const down = -v.y, hx = v.x, hz = v.z;
    move(v.x * H, v.y * H, v.z * H); if (b.aimed) glance(hx, hz);
    if (mate.on) {
      let pay = inp.reel * T.reel; if (inp.reel < 0) mate.haulTo = Infinity;
      if (!pay && mate.cable > mate.haulTo) { mate.cable = max(mate.cable - 60 * H, min(mate.cable, used(mate) + far(last(mate)))); pay = clamp((mate.cable - mate.haulTo) * 4, 0, T.haul); }
      if ((pay > 0 && mate.cable - used(mate) <= T.minCable) || (pay < 0 && mate.cable >= T.openReach)) pay = 0;
      if (pay > 0) pay *= min(1, T.stall * max(1, far(last(mate))) / (v.x * v.x + v.y * v.y + v.z * v.z + 1));
      mate.rate += clamp(pay - mate.rate, -T.motor * H, T.motor * H); if (!mate.taut && !inp.reel) mate.rate = min(mate.rate, 8);
      mate.cable -= mate.rate * H;
      if (!follow(mate)) { mate.on = false; on('release', 0); }
    }
    if (!follow(b)) { if (!mate.on) return letGo(); promote(); on('release', 0); }
    a = last(b);
    if (b.auto && !mate.on && inp.reel >= 0 && b.time > b.fly && (!b.aimed || a.y > p.y + T.centre)) { const slack = b.cable - used(b) - far(a); intake = slack > 0 ? min(intake + T.takeRamp * H, T.take) : 0; if (slack > 0) b.cable -= min(slack, intake * H); } // what hangs loose is wound in
    const free = b.cable - used(b), a2 = mate.on ? last(mate) : a, free2 = mate.cable - used(mate);
    const loose = !b.taut, before = hypot(v.x, v.y, v.z);
    const up = (a.y - p.y - T.centre) / max(1, far(a)), flat = b.aimed ? clamp((0.6 - up) / 0.3, 0, 1) : 0; // a line to the side, hardly above the hero: it leads, it does not whip them round the hook; the drum lets it run
    slid = 0; b.taut = tether(a, free, rate, b.auto ? min(cap, (before * before) / max(free, 1) * (1 - flat) + flat * min(before / max(free, 1), T.whip) * before + T.swingGravity + T.grabMost * (1 - flat)) : Infinity, !loose && !mate.on); if (!b.taut) cap = 0; const slips = slid > 0;
    if ((loose || slips) && b.taut && b.assist) { const now = hypot(v.x, v.y, v.z); if (now > 3 && now < before) { const k = (now + (before - now) * (T.catch + (1 - T.catch) * flat)) / now; v.x *= k; v.y *= k; v.z *= k; } } // the line comes tight: body work turns part of the fall into swing
    if (b.taut && b.auto && b.assist && v.y < 0) { // a flat, far line would skim the street: legs up, and the fall is bent into forward speed in time
      const need = v.y * v.y / 2 / max(0.3, p.y - deck - 0.8); if (need > 18) { const sp = hypot(v.x, v.y, v.z); v.y = min(0, v.y + min(need, T.skim) * H); const k = sqrt(max(0, sp * sp - v.y * v.y)) / (hypot(v.x, v.z) || 1); if (k < 1.5) { v.x *= k; v.z *= k; } }
    }
    if ((b.aimed || held > T.hold) && !inp.dive && inp.reel >= 0) hover(a);
    if (mate.on) { mate.taut = tether(a2, free2, mate.rate); for (let i = 0; i < 4 && b.taut && mate.taut; i++) { tether(a, free, rate); tether(a2, free2, mate.rate); } } // two limits, one step
    const left = far(a) - free; if (left > (slips ? 0 : 0.01)) b.cable = min(b.cable + left, T.openReach + 20); // something solid, or the other line, holds us: the motor stalls
    if (mate.on) mate.cable = max(mate.cable, min(used(mate) + far(a2), T.openReach + 20));
    if (floorHit && b.aimed) { if (b.time > 0.15 && v.y <= 0.01) { mate.on = false; return landed(max(0, down)); } } // the line stays in the hand
    else if (floorHit && b.time > 0.15) { const s = max(0, -v.y); b.pinCount = 0; b.taut = false; on('release', 0); return landed(s); }
    b.wall.on = wallHit; if (wallHit) { b.wall.x = wallX; b.wall.z = wallZ; }
    if (wallHit && (wish > 0.2 || inp.reel > 0)) {
      if (b.aimed) { const y = v.y < 7 ? ledge(-wallX, -wallZ, R + 0.2, 0, T.mantleMax) : -Infinity; if (y > -Infinity) { v.y = max(v.y, sqrt(2 * T.swingGravity * (y - p.y + T.over))); const k = clamp(ran * 0.75, 5, 30); hopX = -wallX * k + v.x * 0.5; hopZ = -wallZ * k + v.z * 0.5; hopTo = y + T.over * 0.9; } else if (b.assist && !inp.grip) rebound(hx, hz); } // over the edge with the line in the hand
      else if (reachUp()) { b.pinCount = 0; b.taut = false; on('release', 0); return; }
    }
    if (wallHit && inp.grip && gripRest <= 0) { if ((abs(v.x * wallZ - v.z * wallX) > T.wallSpeed && startWall(inp, 0, 0, 0)) || startGrip(wallX, wallZ)) return on('release', 0); }
    else if (wallHit && wish > 0.2) {
      if (!b.aimed && b.time > 0.25 && !inp.reel && abs(v.x * wallZ - v.z * wallX) > T.wallSpeed && startWall(inp, 0, 0, 0)) on('release', 0);
    }
  }

  // Into the water, with all the speed there was: the drag takes it, the depth gives it back as lift.
  function splash(level) { surf = level; b.want = moved = 0; b.under = breach = climbOut = false; mate.on = false; if (!b.aimed) { b.pinCount = 0; b.taut = false; } stuckAt = b.phase = 0; sx0 = p.x; sz0 = p.z; on('splash', min(1, hypot(v.x * 0.5, v.y, v.z * 0.5) / 30)); go('swim'); }
  function onSwim(inp, wx, wz, wish) {
    const depth = b.depth = surf - p.y - T.centre, deep = depth > 0.8, fast = inp.sprint && wish > 0.6;
    if (deep) b.under = true; else if (b.under && depth < 0.55) { b.under = false; on('surface', clamp(v.y / 5, 0.2, 1)); }
    if (jumpBuf >= T.buffer) breach = depth < 0.6; if (deep) breach = false; // a new press at the surface leaps out; one that brought the hero up ends there
    if (breach && depth < 0.6 && !roofed()) { jumpBuf = 0; breach = false; const l = hypot(v.x, v.z), k = l > 0.5 ? 1 + 2 / l : 1; v.x *= k; v.z *= k; v.y = T.breach + clamp(v.y, 0, 5) * 0.5; rising = true; on('exit', 1); go('air'); return on('jump', 0.6); }
    if (depth < 1.2 && firing()) { if (hookOn(inp) && b.state !== 'swim') return; }
    // Up and down: a damped spring to the waterline, or to the depth that was chosen: with the keys, or by swimming where the view points (from a little below level to a little above it counts as level).
    const down = inp.dive || inp.reel < 0 && !b.pinCount, up = inp.jump && !down, tilt = deep && b.want > 0.8 && abs(inp.ay + 0.07) > 0.13 ? -inp.ay * max(0, wx * inp.ax + wz * inp.az) * wish * T.swimUnder : 0, go2 = down ? T.depthRate : up ? -T.depthRate : tilt;
    const lowest = max(0, surf - world.ground(p.x, p.z, p.y) - T.centre - 0.1);
    if (down || up) b.want = clamp(b.want > 0.8 || down && depth < 0.8 ? b.want : depth, depth - 0.35, depth + 0.35) + go2 * H; else if (moved) b.want = depth - v.y * 0.1; else b.want += tilt * H; // let go: where the last of the speed carries, and no way back
    moved = down || up; b.want = clamp(b.want, 0, lowest); if (!down && !up && b.want <= 0.8) b.want = 0;
    const kept = down || b.want > 0.8;
    v.y += clamp((depth - (kept ? b.want : wish > 0.1 ? T.afloat : T.idle)) * T.bob * T.bob - (v.y + (kept && b.want < lowest ? go2 : 0)) * T.bob * (kept ? 1.6 : 1.2), kept ? -14 : -9, kept ? 14 : 11) * H;
    // Along: each stroke pushes, in between the water brakes.
    const pace = (deep ? T.swimUnder : fast ? T.swimFast : T.swim) * wish, was2 = b.phase;
    b.phase = (b.phase + H / T.stroke * (fast ? 1.35 : 1) * (wish > 0.1 ? 1 : 0.6)) % 1;
    if (wish > 0.1 && !deep && (b.phase < was2 || (was2 < 0.5 && b.phase >= 0.5))) on('stroke', b.phase < was2 ? 0 : 1);
    if (wish > 0.1) { const a = pace * pace * T.waterDrag * (1 + T.pulse * Math.sin(4 * Math.PI * b.phase)) * H; v.x += wx * a; v.z += wz * a; if (hypot(v.x, v.z) > 0.5) veer(wx, wz, 1.6 * H); }
    const s = hypot(v.x, v.y, v.z) * H, k = 1 / (1 + T.waterDrag * s + (wish > 0.1 ? 0 : 0.5 * H)); v.x *= k; v.z *= k; v.y /= 1 + T.sink * s;
    { const L = world.bounds, back = (x, a, b) => clamp((a - T.sea - x) / 40, 0, 1) - clamp((x - b - T.sea) / 40, 0, 1); v.x += back(p.x, L.x0, L.x1) * 24 * H; v.z += back(p.z, L.z0, L.z1) * 24 * H; } // a current turns swimmers round far out
    bank = -Infinity; move(v.x * H, v.y * H, v.z * H);
    if (leash(inp)) return;
    const g = world.ground(p.x, p.z, p.y), into = wallHit && (wx * wallX + wz * wallZ < -0.4 || inp.grip);
    if (world.water(p.x, p.z, p.y) === -Infinity ? g > p.y - 0.1 : g > surf - 0.9) { p.y = max(p.y, g); on('exit', 0.3); return go('ground'); } // on one's feet again
    const foot = p.y;
    if (into && wish > 0.3 && stepUp(surf - 0.98)) { // steps, rocks: walk out; what is higher than a step: up over its edge, not in one picture
      on('exit', 0.3); const y = p.y; if (y < foot + T.step + 0.05) return go('ground');
      p.x += wallX * 0.12; p.y = foot; p.z += wallZ * 0.12; return climb(y, false, -wallX * 2, -wallZ * 2);
    }
    if (into && depth < 1 && (wish > 0.3 || inp.grip)) { // a wall, a landing: hands on it and up
      if (reachUp(wallSoft ? 3.6 : T.mantleMax)) return on('exit', 0.4); /* steps and the like cannot be gripped */ if (startGrip(wallX, wallZ)) { climbOut = true; return on('exit', 0.3); }
    }
    if (bank > p.y && depth < 1 && wish > 0.3 && scramble(wx, wz, 18)) return; // a bank or the edge of the ice
    // Only when nothing works for 6 s does the reel lift the hero out.
    if (wish < 0.3 || hypot(p.x - sx0, p.z - sz0) > 1) { stuckAt = 0; sx0 = p.x; sz0 = p.z; }
    else if ((stuckAt += H) > 6 && !roofed()) { drop(0); shore(surf); const d = hypot(goal.x - p.x, goal.z - p.z); lift = max(1.6, min(d, 120) / 20 + max(0, d - 120) / 45); on('exit', 0.6); go('hoist'); on('hook', 0); }
  }
  // Straight up out of the water, then over to the goal. Sets p for a share t of the way.
  function lifted(t) {
    const high = max(from.y, goal.y) + 3, aside = min(1, t / 0.08), u = clamp((t - 0.06) / 0.24, 0, 1), fx = from.x + from.ax * aside, fz = from.z + from.az * aside, k = max(0, (t - 0.3) / 0.7), e = k * k * (3 - 2 * k), up = u * u * (3 - 2 * u);
    p.x = fx + (goal.x - fx) * e; p.z = fz + (goal.z - fz) * e;
    const near = max(0, 1 - hypot(goal.x - p.x, goal.z - p.z) / 3); // down over the last 3 m only: there are railings along the water
    p.y = k > 0 ? high + (goal.y - high) * near * near * (3 - 2 * near) : from.y + (high - from.y) * up;
  }
  function shore(level) {
    from.x = p.x; from.y = p.y; from.z = p.z; from.ax = from.az = 0;
    out: for (let r = 0; r < 3; r += 0.4) for (let i = 0; i < (r ? 12 : 1); i++) { // a way straight up, clear of a railing or a landing overhead
      const ax = Math.cos(i / 6 * Math.PI) * r, az = Math.sin(i / 6 * Math.PI) * r; let ok = true;
      for (let k = 0; k <= 1 && ok; k += 0.1) ok = world.depth(from.x + ax * k, from.y, from.z + az * k) < 1e-3 && world.ground(from.x + ax * k, from.z + az * k, from.y) < from.y + 0.02;
      for (let y = from.y; y < from.y + 7 && ok; y += 0.1) ok = world.depth(from.x + ax, y, from.z + az) < 1e-3;
      if (ok) { from.ax = ax; from.az = az; break out; }
    }
    for (let r = 3; r < 3000; r += max(3, r * 0.02)) for (let i = 0; i < 24; i++) {
      const a = i / 24 * 2 * Math.PI, x = from.x + Math.cos(a) * r, z = from.z + Math.sin(a) * r, y = world.ground(x, z, level);
      if (world.water(x, z, level) > -Infinity || y < level + 0.12 || !fits(x, y + 0.02, z)) continue;
      goal.x = x; goal.y = y; goal.z = z;
      let ok = true;
      for (let t = 0.3; t < 1 && ok; t += min(0.03, (hypot(goal.x - p.x, goal.z - p.z) < 4 ? 0.03 : 0.2) / r)) { lifted(t); ok = world.ground(p.x, p.z, p.y) < p.y + 0.02 && world.depth(p.x, p.y, p.z) < 1e-3; }
      lifted(0);
      if (ok) return;
    }
    goal.x = home.x; goal.y = home.y; goal.z = home.z; // not reached on this map
  }
  function hoisted() {
    const ox = p.x, oy = p.y, oz = p.z, t = min(1, b.time / lift);
    lifted(t);
    v.x = (p.x - ox) / H; v.y = (p.y - oy) / H; v.z = (p.z - oz) / H;
    if (t === 1) { p.x = goal.x; p.y = goal.y; p.z = goal.z; v.x = v.y = v.z = 0; go('ground'); on('land', 0.4); }
  }

  // The turn, in rad, that keeps a way (wx, wz) off the water: 0 if it is dry already.
  function dryWay(wx, wz) {
    const wet = a => { const c = Math.cos(a), e = Math.sin(a), x = wx * c - wz * e, z = wx * e + wz * c; for (const d of [T.shore, 2 * T.shore]) if (world.water(p.x + x * d, p.z + z * d) > -Infinity && world.floor(p.x + x * d, p.z + z * d, p.y + 2, 0.3) < 1) return true; return false; };
    if (!wet(0)) return 0; const first = v.z * wx - v.x * wz < 0 ? -1 : 1; for (let a = 0.35; a < 3.1; a += 0.35) for (const k of [first, -first]) if (!wet(a * k)) return a * k; return 0;
  }
  // What a held key does next: let go of this line, climb what is in the way, or fire.
  const halt = { x: 0, y: 0, z: 0, t: 0, n: 0 };
  function onward(inp) {
    const q = pins[max(0, b.pinCount - 1)], past = (p.x - q.x) * v.x + (p.z - q.z) * v.z > 0;
    if (b.state === 'swing' && !inp.grip && b.time > 0.35 && ((past && v.y > T.holdRise) || b.time > 5 || (b.time > 0.8 && hypot(v.x, v.y, v.z) < 4))) { jumpBuf = H; if (b.wall.on) { v.x += b.wall.x * 7; v.z += b.wall.z * 7; } } // hanging still: kick off and try the next one
    else if (b.state === 'ground' && b.time > 0.4 && b.time < 3 && hypot(v.x, v.z) < 2 && foot === null && noClimb <= 0) foot = p.y; // a building in the way: up and over it; nothing to climb after 3 s: any line will do
    else if (b.state !== 'swing' && foot === null && b.time > 0.15 && mark.on && (afoot() || v.y < 0)) cableBuf = H;
  }
  let ends = ''; // the side of the city whose end was just announced
  function step(inp) {
    prev.x = p.x; prev.y = p.y; prev.z = p.z; ticks += H;
    const l = hypot(inp.x, inp.z); let wish = min(1, l), wx = l > 1e-6 ? inp.x / l : 0, wz = l > 1e-6 ? inp.z / l : 0;
    const busy = still > 0 || bend > 0 || b.lower || b.state === 'climb' || b.state === 'hoist' ? 0 : H; // a press made while busy waits until it can be used
    if (b.state !== 'air') { twice = true; b.flown = /swing|wall|grip/.test(b.state) || hypot(v.x, v.z) > T.sprint + 1; } Q = held > T.hold ? FULL : T;
    walked = wish > 0.1 ? walked + H : 0;
    jumpBuf = inp.jump && !was.jump ? T.buffer : jumpBuf - busy; cableBuf = inp.cable && !was.cable && !inp.aimed ? T.buffer : cableBuf - busy;
    if (inp.aimed) { // the hand opens with the button; the grip key holds on, so that the other hand can take a second line
      const shot = (inp.shots | 0) !== shots; shots = inp.shots | 0;
      if (b.aimed && b.pinCount && !inp.grip && (shot || !inp.line)) { if (b.state === 'swing') { if ((wish > 0.3 || hypot(v.x, v.z) > 12) && !inp.dive && b.time > 0.1 && v.y > -8 && p.y - world.floor(p.x, p.z, p.y) < 8) kickOff(wx, wz, wish); letGo(); } else drop(0.5); } // low and on the way: a kick of the legs, not a stumble
      if (shot) { lineBuf = T.aimBuffer; missed = false; } else if (lineBuf > 0) lineBuf = inp.line ? max(lineBuf - busy, H) : lineBuf - busy; // let go again already: it may still go off a moment later
    }
    if (inp.jump && !was.jump && b.state === 'air' && coyote <= 0 && !twice) on('tuck', 1); // nothing to push off from: a tuck shows it was heard
    if (inp.dive && !was.dive && b.state === 'ground' && still <= 0 && rollTime <= 0 && hypot(v.x, v.z) > 3) { rollTime = T.rollTime; on('roll', 0.2); }
    if (inp.dive && !was.dive && b.state === 'air') on('dive', 1);
    ran = max(hypot(v.x, v.z), ran - 24 * H); banned -= H; noClimb -= H;
    if (held > T.hold && !inp.cable && !inp.keep && b.state === 'swing') letGo(); // held to swing: the hand opens with the key. A tapped line stays
    was.jump = inp.jump; was.cable = inp.cable; was.dive = inp.dive;
    diveBuf = inp.dive ? 0.3 : diveBuf - H; coyote -= H; wallRest -= H; gripRest -= H; b.time += H;
    // Cable kept pressed: the launchers work by themselves, line after line, and the hero heads where the view points if no direction is given.
    held = inp.cable && !inp.aimed ? held + H : 0;
    if (held > T.hold && !b.indoors) { halt.n = max(0, halt.n - H / 6); if (hypot(p.x - halt.x, p.y - halt.y, p.z - halt.z) > 2) { halt.x = p.x; halt.y = p.y; halt.z = p.z; halt.t = 0; } else if ((halt.t += H * (1 + halt.n)) > 1.2) { halt.t = 0; wriggle(1.05 + halt.n); halt.n = min(3, halt.n + 1); } } // not 2 m in 1.2 s: a slit between two houses; soon again: over the top
    const cruise = held > T.hold && (b.state === 'air' || b.state === 'swing' || afoot());
    if (held <= T.hold) b.course.on = false; // else it stays while a wall is run or a ledge climbed, so the view keeps looking down the street
    if (cruise) {
      const c = b.course; if (wish > 0.1) { c.x = wx; c.z = wz; } else if (!c.on || inp.look) { const l = hypot(inp.ax, inp.az) || 1; c.x = inp.ax / l; c.z = inp.az / l; }
      c.on = true; const q = world.street(p.x, p.z, c.x, c.z);
      if (wish < 0.1) { // along the street, round its bends, easing back to its middle
        wx = c.x; wz = c.z; wish = 1; if (q.on) { c.x = q.x; c.z = q.z; const a = clamp(q.off * 0.06 - (v.z * q.x - v.x * q.z) * 0.05, -0.8, 0.8), k = 1 / hypot(1, a); wx = (q.x - q.z * a) * k; wz = (q.z + q.x * a) * k; }
      }
      else if (q.on && afoot() && b.time > 0.3 && hypot(v.x, v.z) < 6) { wx = q.x; wz = q.z; } // walking into a house at a slant: down the street instead, until the next line
      // The water is no way to go, unless a bridge leads over it: near it the ride bends to the side that turns least and stays dry.
      if (b.steps % 8 === 0 || b.state === 'ground') dodge = q.on && q.deck && abs(q.off) < 30 ? 0 : dryWay(wx, wz);
      if (dodge) { const a = Math.cos(dodge), e = Math.sin(dodge), x = wx; wx = x * a - wz * e; wz = x * e + wz * a; c.x = wx; c.z = wz; Object.assign(own, inp); own.x = wx; own.z = wz; inp = own; }
      onward(inp);
    }
    // A tapped line that hangs still against a wall gets the same way out: off the wall, that ledge is out for a while, and one more line.
    hung = b.state === 'swing' && !b.aimed && held <= T.hold && wish > 0.2 && !inp.grip && !inp.reel && b.wall.on && hypot(v.x, v.y, v.z) < 1.5 ? hung + H : 0;
    if (hung > 0.8) { hung = 0; const e = last(b); banned = 3; ban.x = e.x; ban.y = e.y; ban.z = e.z; v.x += b.wall.x * 7; v.z += b.wall.z * 7; v.y = max(v.y, 3); letGo(); refire = 0.25; }
    if (refire > 0 && (refire -= H) <= 0 && b.state === 'air') cableBuf = H;
    if (foot !== null) {
      if (held <= T.hold || (b.state === 'ground' && (p.y > foot + 1 || b.time > 3 || (hypot(v.x, v.z) > 2.2 && (b.time > 2 || world.ray(p.x, p.y + 1, p.z, p.x + wx * 8, p.y + 1, p.z + wz * 8) > 1)))) || b.state === 'air' && b.time > 1.5) foot = null;
      else { Object.assign(own, inp); own.grip = own.sprint = true; own.f = 1; own.r = 0; inp = own;
        if (p.y > rose + 0.5 || b.state !== 'grip') { rose = b.state === 'grip' ? p.y : -Infinity; roseAt = 0; } else if ((roseAt += H) > 2) { foot = null; noClimb = 6; gripRest = 1; v.x = b.wall.x * 7; v.z = b.wall.z * 7; v.y = 3; go('air'); } // something overhead: off, and a line instead
      }
    }
    if (climbOut) { if (afoot() || (wish < 0.1 && !inp.grip)) climbOut = false; else if (b.state === 'grip') { Object.assign(own, inp); if (!inp.grip) { own.f = 1; own.r = 0; } own.grip = own.sprint = true; inp = own; } } // out of the water by just swimming on
    if (b.state !== 'climb' && b.state !== 'grip') ceilHit = false;
    floorHit = wallHit = false;
    if (b.state === 'ground') onGround(inp, wx, wz, wish);
    else if (b.state === 'air') inAir(inp, wx, wz, wish);
    else if (b.state === 'swing') onCable(inp, wx, wz, wish);
    else if (b.state === 'wall') onWall(inp, wx, wz, wish);
    else if (b.state === 'climb') onClimb(inp);
    else if (b.state === 'grip') onGrip(inp);
    else if (b.state === 'swim') onSwim(inp, wx, wz, wish);
    else hoisted();
    const sp = hypot(v.x, v.y, v.z);
    b.touch = wallHit;
    if (sp > T.easeSpeed) { const k = 1 - 6 * H * (sp - T.easeSpeed) / sp; v.x *= k; v.y *= k; v.z *= k; }
    { const most = world.pace(p, v); if (sp > most) { const k = max(most, sp - 40 * H) / sp; v.x *= k; v.y *= k; v.z *= k; } } // a tile that is not there yet
    if (sp > T.topSpeed) { const k = T.topSpeed / sp; v.x *= k; v.y *= k; v.z *= k; }
    if (world.turned) for (const c of ['x', 'z']) { // the drawn ground ends 150 m behind these lines: the push of the sea grows over 40 m, and there nobody goes on
      const lo = c === 'x' ? -10090 : -21354, hi = c === 'x' ? 30570 : 36714, side = p[c] < lo ? -1 : p[c] > hi ? 1 : 0; if (!side) { if (ends === c) ends = ''; continue; }
      const u = min(1, (side < 0 ? lo - p[c] : p[c] - hi) / 40), o = v[c] * side, out = min(o - (b.state === 'ground' && o > T.sprint * (1 - u) ? 90 : 24 * u) * H, T.topSpeed * Math.sqrt(1 - u)); v[c] = out * side; if (u === 1) p[c] = side < 0 ? lo - 40 : hi + 40; if (!ends) { ends = c; on('edge', 1); }
    }
    if (b.pinCount && b.state === 'air') go('swing'); else if (b.pinCount && !afoot() && b.state !== 'swing') drop(0); // off the ground with a line in the hand; or the hands are needed
    if ((b.state === 'air' || b.state === 'swing') && sp > 4) { const k = world.leaves(p.x, p.y + T.centre, p.z); if (k) { const f = 1 / (1 + 0.05 * min(1, k * 3) * sp * H); v.x *= f; v.y *= f; v.z *= f; } } // through a crown
    if (b.state !== 'swim') b.depth = 0;
    if (b.state !== 'swim' && b.state !== 'hoist' && b.state !== 'climb') {
      const level = world.water(p.x, p.z, p.y), wading = b.state === 'ground';
      if (p.y < level - (wading ? 1 : b.state === 'grip' ? 1.3 : 0.75) && (wading || v.y <= 0) && world.ground(p.x, p.z, p.y) < level - 0.95) splash(level);
      else if (b.state === 'ground' && level === -Infinity && ++idle > 60) { idle = 0; home.x = p.x; home.y = p.y; home.z = p.z; }
    }
    // The marked ledge, 15 times a second, counted in steps so that every frame rate sees the same one.
    if (inp.aimed) mark.on = false; else if (b.steps++ % 8 === 0) look(inp);
  }
  // Where the present jump comes down, if that is within 1.5 s and on something flat: the same constants as inAir. ponytail: no walls to run along, no crowns, no second jump.
  const ahead = { on: false, x: 0, y: 0, z: 0, time: 0 };
  function landing(inp) {
    ahead.on = false; if (b.state !== 'air' || b.pinCount) return ahead;
    const l = hypot(inp.x, inp.z), wish = min(1, l), wx = l > 1e-6 ? inp.x / l : 0, wz = l > 1e-6 ? inp.z / l : 0, A = b.flown ? FULL : Q, h = 1 / 40;
    let { x, y, z } = p, { x: vx, y: vy, z: vz } = v, ax = x, ay = y, az = z;
    for (let i = 1; i <= 60; i++) {
      const v0 = vy; vy -= T.gravity * (inp.dive ? T.diveGravity : abs(vy) < T.apex ? T.apexGravity : 1) * (rising && !inp.jump && vy > 0 ? T.cutGravity : 1) * h; if (vy < -T.fall) vy = -T.fall;
      if (wish > 0.1) { const s = hypot(vx, vz); if (s > 3) { const t = clamp(Math.atan2(vx * wz - vz * wx, vx * wx + vz * wz), -T.airTurn * h * wish, T.airTurn * h * wish), c = Math.cos(t), e = Math.sin(t), o = vx; if (vx * wx + vz * wz > -0.5 * s) { vx = o * c - vz * e; vz = o * e + vz * c; } } const g = min(A.airAccel * wish * h, max(0, A.airSpeed * wish - vx * wx - vz * wz)); vx += wx * g; vz += wz * g; }
      else if (!b.flown && !inp.dive) { const s = hypot(vx, vz), k = s > 0 ? max(0, s - T.airBrake * h) / s : 1; vx *= k; vz *= k; }
      const d = 1 - (inp.dive ? T.dragTuck : T.dragSpread) * hypot(vx, vy, vz) * h; vx *= d; vz *= d;
      x += vx * h; y += (v0 + vy) / 2 * h; z += vz * h; if (i % 8 && i < 60) continue;
      const t = world.ray(ax, ay + 0.02, az, x, y, z), g = world.ground(x, z, ay + 0.5), hit = t <= 1, low = y < g; if (!hit && !low) { ax = x; ay = y; az = z; continue; }
      const k = hit ? t : (ay - g) / (ay - y || 1); ahead.x = ax + (x - ax) * k; ahead.z = az + (z - az) * k; const at = ay + (y - ay) * k; ahead.y = world.floor(ahead.x, ahead.z, at + 0.3, 0.05); ahead.time = (i - 8 + 8 * k) * h; ahead.on = vy < 0 && abs(ahead.y - at) < 0.5; break;
    }
    return ahead;
  }
  Object.assign(b, {
    landing, motor: () => rate / T.haul, // -1 .. 1
    rush: () => b.state === 'ground' ? clamp((hypot(v.x, v.z) - Q.sprint) / 18, 0, 1) : 0, // how far above a sprint
    last, // the point a line pulls towards
    turning: () => bend > 0, rolling: () => rollTime > 0, staggered: () => still > 0, vaulting: () => vaulting,
    step, look, aim,
    // Run whole steps for `dt` seconds; returns how far we are into the next one (0..1) for drawing between prev and p.
    advance(dt, inp) { acc = min(acc + dt, 0.25); while (acc >= H - 1e-9) { step(inp); acc -= H; } return clamp(acc / H, 0, 1); },
    place(x, y, z) { p.x = prev.x = home.x = x; p.y = prev.y = home.y = y; p.z = prev.z = home.z = z; v.x = v.y = v.z = 0; b.pinCount = 0; b.flown = true; tries = banned = 0; acc = still = rollTime = bend = lean = slide = flow = soar = lowFor = 0; b.taut = b.lower = false; go('air'); },
    // For tests and replays: hang on a given point with a given cable length.
    hang(x, y, z, length) { pins[0].x = x; pins[0].y = y; pins[0].z = z; b.pinCount = 1; b.id = ++ids; mate.on = false; b.cable = length; haulTo = Infinity; rate = 0; b.taut = true; go('swing'); },
  });
  return b;
}
