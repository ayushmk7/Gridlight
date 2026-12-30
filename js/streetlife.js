// The people: walkers, joggers, dogs, those on the grass. js/crowd.js says who goes where (R below); here are their bodies, steering near the camera and what they make of the hero.
// Every walker is a straight segment with a start and end time; the vertex shader does the moving and the walk cycle,
// so the CPU only thinks when someone reaches the end of one. Check: node tools/check-crowd.mjs
import { inCone, send, viewCone } from './signals.js';
const PAGE = typeof document !== 'undefined'; // else a check in node, without three.js
const { addRim } = PAGE ? await import('./rim.js') : {};
const CURB = !PAGE ? 0.15 : (await import('./ground.js')).CURB;

const TAU = Math.PI * 2, STRIDE = TAU / 1.47;     // walk-cycle radians per metre for a 1.75 m person
const RUN = 0.6;                                  // a runner's cycle covers more ground

const GO = 0, WAIT = 2, CROSS = 3, STAY = 7, ERRAND = 14, PAUSE = 15; // as in crowd.js
const arrives = s => s < WAIT || s === CROSS || s === ERRAND; // which of these end by getting there
const WALK = 0, JOG = 1, SIT = 2, CYCLE = 3, TALK = 4, PHONE = 5, BENCH = 6, LIE = 9; // pose
const DOG = 1, STROLLER = 2, BIKE = 3, CATCH = 8; // RUG2: spread in the middle of a group; CATCH: throws DISC back; the fraction of both, up to 0.4, is the pair's own number, see toss()
const FILM = 1, POINT = 2, WAVE = 3, CLAP = 4, GUARD = 5, CHEER = 7, HALT = 8; // what the arms do
const LOOK = 1, WATCH = 2, BACK = 3, RING = 4;                    // what they do about the hero
const W = 18; // floats per person, laid out as the shader reads them:
// x0 z0 x1 z1 | t0 t1 yaw0 yaw1 | seed height stepping-before phase | metres to the curb, metres to the far curb | y0 y1 pose prop
const X = 16; // more floats for people near the camera, who are steered on the CPU:
// left foot x z, right foot x z (body frame) | lift, lift, foot yaw, foot yaw | head yaw, pitch, hips x, hips z | arms, how much, sitting, crouch
const DUTY = 0.62, DUTY_JOG = 0.36, LAND = 0.42; // share of a cycle a foot is down; how much of that travel lies ahead of the hips
const low = p => p === SIT || p === LIE;          // on the ground
const BODY = 0.24;                               // half the room a person needs, m
const frac = v => v - Math.floor(v);

// N people whose ways crowd.js decides. room: how many can be steered at once. ms: script a frame for peopling the place the view has jumped to
export function makeWalkers(crowd, rng, N, { room = 256, sky = { rain: 0 }, ms = Infinity } = {}) {
  const { solids } = crowd, plan = new Float32Array(N * W), data = new Float32Array(N * W);
  const next = new Float64Array(N).fill(Infinity), mode = new Uint8Array(N).fill(STAY), rand = new Uint32Array(N);
  const pace = new Float32Array(N), side = new Float32Array(N), size = new Uint8Array(N), lead = new Int32Array(N), kind = new Uint8Array(N);
  const rank = new Float32Array(N).fill(2), slot = new Int16Array(N).fill(-1); // rank: -1 out and about, 2 at home
  const tx = new Float64Array(8), tz = new Float64Array(8), ty = new Float64Array(8), k0 = new Float64Array(8), k1 = new Float64Array(8);
  const rnd = i => { let s = rand[i]; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; rand[i] = s; return (s >>> 0) / 4294967296; };
  const hereX = j => (slot[j] < 0 ? plan[j * W + 2] : S.x[slot[j]]), hereZ = j => (slot[j] < 0 ? plan[j * W + 3] : S.z[slot[j]]);

  // Send member j to tx, tz, ty (index j - i), arriving at t1.
  function segment(j, m, t, t1, face = NaN) {
    const o = j * W, s = slot[j], px = hereX(j), pz = hereZ(j), L0 = Math.hypot(plan[o + 2] - plan[o], plan[o + 3] - plan[o + 1]), L = Math.hypot(tx[m] - px, tz[m] - pz);
    const old = s < 0 ? plan[o + 7] : S.yaw[s], yaw = face === face ? face : L > 0.01 ? Math.atan2(tx[m] - px, tz[m] - pz) : old;
    let turn = yaw - old; turn -= TAU * Math.round(turn / TAU);
    plan[o] = px; plan[o + 1] = pz; plan[o + 2] = tx[m]; plan[o + 3] = tz[m];
    plan[o + 4] = t; plan[o + 5] = t1; plan[o + 6] = yaw - turn; plan[o + 7] = yaw;
    plan[o + 10] = L0 > 0.01 ? 1 : 0; plan[o + 11] = (plan[o + 11] + (L0 * STRIDE * (plan[o + 16] === JOG ? RUN : 1)) / plan[o + 9]) % TAU;
    plan[o + 12] = k0[m]; plan[o + 13] = k1[m]; plan[o + 14] = plan[o + 15]; plan[o + 15] = ty[m];
    if (s < 0) show(j);
  }
  function show(j) { for (let k = j * W, e = k + W; k < e; k++) data[k] = plan[k]; }
  function go(i, t, speed, state) {
    let L = 0;
    if (state !== CROSS && plan[i * W + 16] === WALK) speed *= 1 + 0.22 * sky.rain;
    for (let m = 0; m < size[i]; m++) L = Math.max(L, Math.hypot(tx[m] - hereX(i + m), tz[m] - hereZ(i + m)));
    const t1 = t + Math.max(L / speed, 0.05);
    for (let m = 0; m < size[i]; m++) segment(i + m, m, t, t1);
    mode[i] = state; next[i] = slot[i] < 0 || !arrives(state) ? plan[i * W + 5] : Infinity; // as rounded to float, so that arrival is never early
  }
  const stand = (i, t, state, until, face) => { // stay where you are
    for (let m = 0; m < size[i]; m++) { tx[m] = hereX(i + m); tz[m] = hereZ(i + m); ty[m] = plan[(i + m) * W + 15]; k0[m] = k1[m] = 1e6; segment(i + m, m, t, t + 1e6, face); }
    mode[i] = state; next[i] = until;
  };

  // Errands: a few points in turn, on the stairs of the underground. legs: [x, z, seconds there]. gone: the last one is out of sight, and that is the last we see of them
  const trips = new Map();
  function errand(i, t, legs, gone) { trips.set(i, { legs, k: 0, gone }); toLeg(i, t); }
  function toLeg(i, t) { const e = trips.get(i), p = e.legs[e.k]; tx[0] = p[0]; tz[0] = p[1]; ty[0] = R.floor(i, p[0], p[1]); k0[0] = k1[0] = 1e6; if (slot[i] >= 0) S.stuck[slot[i]] = S.dodge[slot[i]] = 0; go(i, t, Math.min(pace[i], 1.4), ERRAND); }
  function leg(i, t) {
    const e = trips.get(i), wait = e.legs[e.k][2]; if (mode[i] === ERRAND && wait) return stand(i, t, PAUSE, t + wait);
    if (++e.k < e.legs.length) return toLeg(i, t);
    trips.delete(i); if (e.gone) R.away(i, t); else R.onward(i, t);
  }

  // --- Who there is.
  let used = 0;
  function group(n, { child = false } = {}) {
    const i = used; used += n; size[i] = n; rng(); pace[i] = n > 1 ? 1.05 + 0.25 * rng() : 1.1 + 0.5 * rng(); // the number nobody reads: so that everyone keeps the face they had
    for (let m = 0, o = i * W; m < n; m++, o += W) {
      rand[i + m] = 1 + Math.floor(rng() * 4294967290); lead[i + m] = i; side[i + m] = n > 1 ? 0.12 + (0.76 * m) / (n - 1) : rng();
      plan[o + 8] = rng(); plan[o + 9] = m === 2 && child ? 0.62 + 0.14 * rng() : 0.9 + 0.17 * rng(); plan[o + 11] = rng() * TAU; plan[o + 12] = plan[o + 13] = 1e6;
    }
    if (n === 1 && aged(i)) pace[i] = 0.75 + 0.2 * rng();
    return i;
  }
  const aged = i => frac(plan[i * W + 8] * 97) > 0.86; // the shader greys their hair by the same rule
  const place = (j, x, z, y, yaw, t) => { const o = j * W; plan[o] = plan[o + 2] = x; plan[o + 1] = plan[o + 3] = z; plan[o + 14] = plan[o + 15] = y; plan[o + 6] = plan[o + 7] = yaw; plan[o + 4] = t; plan[o + 5] = 1e6; };
  const api = { plan, data, next, mode, size, lead, slot, side, pace, kind, rank, trips, tx, tz, ty, k0, k1, N, rnd, rng, go, stand, place, show, group, hereX, hereZ, errand, attach, release, ms }, R = crowd.make(api);
  data.set(plan);

  // ---------------------------------------------------------------- Steering near the camera
  // Each person wants to walk to the end of their segment and is pushed away from collisions that are about to happen:
  // force = -grad(k / tau^2 * exp(-tau / T0)) over the time to collision tau (Karamouzas, Skinner & Guy 2014, "Universal power law
  // governing pedestrian interactions"). What is left over is pushed apart, and nobody is ever put outside the pavement.
  const M = room, f32 = () => new Float32Array(M), f64 = () => new Float64Array(M);
  const S = { // one entry per steered person. who: index into the arrays above
    n: 0, who: new Int32Array(M), x: f64(), z: f64(), y: f32(), vx: f32(), vz: f32(), ax: f32(), az: f32(), yaw: f32(), spin: f32(), phase: f32(),
    foot: new Float64Array(M * 4), from: new Float64Array(M * 4), footYaw: new Float32Array(M * 2), up: new Uint8Array(M * 2), lift: new Float32Array(M * 2),
    hx: f32(), hz: f32(), head: f32(), nod: f32(), gazeAt: f64(), gazeYaw: f32(), gazeNod: f32(), swing: f32(), sit: f32(), crouch: f32(), arms: new Uint8Array(M), armsWant: new Uint8Array(M), much: f32(), armsFrom: f64(), armsTo: f64(),
    act: new Uint8Array(M), until: f64(), bored: f64(), notice: f64(), seen: new Uint8Array(M), wx: f32(), wz: f32(), nerve: f32(), taste: f32(), wide: f32(), stuck: f32(), dodge: f64(), since: f64(), begin: f64(), peek: f64(), px: f64(), pz: f64(), real: f32(), duck: f32(), how: new Uint8Array(M), extra: new Float32Array(M * X),
  };
  const HB = 2048, bucket = new Int32Array(HB), chain = new Int32Array(M), CELL = 4, cellOf = (x, z) => ((Math.floor(x / CELL) * 73856093) ^ (Math.floor(z / CELL) * 19349663)) & (HB - 1);
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt), wrap = a => a - TAU * Math.round(a / TAU), clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  // What the hero is doing. install() fills it from ctx.player; `see(x, z)` answers whether they are in sight from there.
  const hero = { on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ground: false, swim: false, speed: 0, still: 0, see: () => true };
  let turn = 0, ring = 0, wow = 0, wowAt = -1e9; Object.assign(api, { S });

  // Feet as the shader places them for people who are not steered: metres from the hips along the walk, and lift.
  const foot = { z: 0, y: 0 };
  function footAt(p, L, duty, high) {
    p = frac(p);
    const u = p < duty ? 0 : (p - duty) / (1 - duty);
    foot.z = L * (duty * LAND - p + u * u * (3 - 2 * u)); foot.y = high * Math.sin(Math.PI * u);
  }
  const aim_ = { x: 0, z: 0 };
  const stride = (j, speed, jog) => plan[j * W + 9] * (jog ? 1.47 / RUN : 1.47) * (jog ? 1 : Math.sqrt(clamp(speed / 1.35, 0.3, 1.5)) * (aged(j) ? 0.82 : 1));

  function attach(i, t) { // take over a whole group
    for (let m = 0; m < size[i]; m++) {
      const j = i + m, s = S.n++, o = j * W, T = plan[o + 5] - plan[o + 4], k = clamp((t - plan[o + 4]) / T, 0, 1), jog = plan[o + 16] === JOG, H = plan[o + 9];
      const dx = plan[o + 2] - plan[o], dz = plan[o + 3] - plan[o + 1], L = Math.hypot(dx, dz), v = k < 1 ? L / T : 0, yaw = plan[o + 7], cs = Math.cos(yaw), sn = Math.sin(yaw);
      S.who[s] = j; S.x[s] = plan[o] + dx * k; S.z[s] = plan[o + 1] + dz * k; S.vx[s] = L > 0.01 ? (dx / L) * v : 0; S.vz[s] = L > 0.01 ? (dz / L) * v : 0;
      S.y[s] = data[o + 14] + (data[o + 15] - data[o + 14]) * k; S.yaw[s] = yaw; S.phase[s] = (plan[o + 11] + (L * k * STRIDE * (jog ? RUN : 1)) / H) / TAU; plan[o + 11] = S.phase[s] * TAU;
      const sit = plan[o + 16] === BENCH || plan[o + 16] === SIT ? 1 : 0;
      for (let f = 0; f < 2; f++) {
        const e = f ? 0.088 : -0.088, p = frac(S.phase[s] + f / 2), duty = jog ? DUTY_JOG : DUTY;
        if (v > 0.2) footAt(p, H * (jog ? 1.47 / RUN : 1.47), duty, 0); else { foot.z = plan[o + 16] === BENCH ? 0.42 : 0; }
        const q = s * 4 + f * 2; S.foot[q] = S.from[q] = S.x[s] + cs * e * H + sn * foot.z; S.foot[q + 1] = S.from[q + 1] = S.z[s] - sn * e * H + cs * foot.z;
        S.up[s * 2 + f] = v > 0.2 && p >= duty ? 1 : 0; S.footYaw[s * 2 + f] = yaw; S.lift[s * 2 + f] = 0;
      }
      if (v <= 0.2) S.phase[s] = 0.05;
      const r = plan[o + 8];
      S.spin[s] = S.head[s] = S.nod[s] = S.hx[s] = S.hz[s] = S.crouch[s] = S.much[s] = S.ax[s] = S.az[s] = S.stuck[s] = 0; S.sit[s] = sit; S.swing[s] = Math.min(1, v); S.arms[s] = S.armsWant[s] = 0; S.armsTo[s] = 0;
      S.act[s] = 0; S.dodge[s] = S.bored[s] = S.notice[s] = S.gazeAt[s] = S.begin[s] = S.peek[s] = S.duck[s] = S.how[s] = 0; S.real[s] = v; S.seen[s] = 0; S.gazeYaw[s] = S.gazeNod[s] = 0; S.since[s] = t;
      S.nerve[s] = frac(r * 631); S.taste[s] = frac(r * 277); S.wide[s] = [BODY, 0.36, 0.42, 0.45, 0.32][plan[o + 17]] ?? BODY;
      slot[j] = s;
    }
    if (arrives(mode[i])) next[i] = Infinity;
  }
  function release(i, t) { // hand a group back to its straight segments, starting where each one stands
    const state = mode[i], due = plan[i * W + 5]; let t1 = t + 0.1;
    if (arrives(state)) {
      let L = 0;
      for (let m = 0; m < size[i]; m++) { const o = (i + m) * W, s = slot[i + m]; tx[m] = plan[o + 2]; tz[m] = plan[o + 3]; ty[m] = plan[o + 15]; L = Math.max(L, Math.hypot(tx[m] - S.x[s], tz[m] - S.z[s])); plan[o + 15] = S.y[s]; }
      t1 = t + Math.max(0.05, L / pace[i]); if (state === CROSS) t1 = Math.max(t + L / 2.6, Math.min(t1, due));
    }
    for (let m = 0; m < size[i]; m++) {
      const j = i + m, s = slot[j], o = j * W;
      plan[o + 11] = (S.phase[s] * TAU) % TAU;
      if (arrives(state)) {
        plan[o + 2] = plan[o]; plan[o + 3] = plan[o + 1]; k0[m] = k1[m] = 1e6; // no stride to add up
        R.kerbs(i, m, state);
        segment(j, m, t, t1);
      } else if (state !== STAY) { plan[o] = plan[o + 2] = S.x[s]; plan[o + 1] = plan[o + 3] = S.z[s]; plan[o + 7] = plan[o + 6] = S.yaw[s]; }
      // drop out: the last entry moves into the gap
      if (S.act[s] === RING) ring--;
      const e = --S.n; slot[j] = -1;
      if (s !== e) {
        for (const k in S) { const a = S[k]; if (k === 'n') continue; const w = a.length / M; for (let q = 0; q < w; q++) a[s * w + q] = a[e * w + q]; }
        slot[S.who[s]] = s;
      }
      show(j);
    }
    if (arrives(state)) next[i] = plan[i * W + 5];
    if (state === WAIT) R.toKerb(i, t); // back into rows between the lines
  }

  // Push from a disc at x, z moving at vx, vz that will be met within 3 s.
  function avoid(s, x, z, vx, vz, r, k) {
    const wx = x - S.x[s], wz = z - S.z[s], c = wx * wx + wz * wz - r * r, ux = S.vx[s] - vx, uz = S.vz[s] - vz;
    if (c <= 0) return; // touching: apart() deals with it
    const a = ux * ux + uz * uz, b = wx * ux + wz * uz, d = b * b - a * c;
    if (b <= 0 || d <= 0 || a < 1e-4) return;
    const q = Math.sqrt(d), tau = (b - q) / a;
    if (tau <= 0 || tau > 3.5) return;
    let f = (k * Math.exp(-tau / 2.5) * (2 / tau + 0.4)) / (a * tau * tau);
    let fx = -f * (ux - (b * ux - a * wx) / q), fz = -f * (uz - (b * uz - a * wz) / q);
    // Head on there is nothing to choose between left and right: people here keep right.
    const l = Math.hypot(ux, uz), off = (wx * uz - wz * ux) / l; if (Math.abs(off) < 0.12 && tau < 2.5) { const p = (k * 1.2) / (tau + 0.3); fx -= (uz / l) * p; fz += (ux / l) * p; }
    f = Math.hypot(fx, fz); if (f > 7) { fx *= 7 / f; fz *= 7 / f; }
    S.ax[s] += fx; S.az[s] += fz;
  }

  // The hero did something. Called from ctx.onPlay: a few numbers, no memory.
  function react(type, strength, x, y, z, t) {
    if (type === 'land' || type === 'roll') {
      for (let s = 0; s < S.n; s++) {
        const dx = S.x[s] - x, dz = S.z[s] - z, d = Math.hypot(dx, dz), reach = 2 + 4.5 * strength;
        if (d < reach && Math.abs(y - S.y[s]) < 3) startle(s, lead[S.who[s]], t, 0.05 + 0.3 * d / reach, d, dx, dz, strength > 0.4);
      }
      if (strength > 0.45) { wow = strength; wowAt = t; }
    } else if (type === 'release' && hero.speed > 18) { wow = 0.6; wowAt = t; }
  }
  // A fright, `late` seconds from now, from something d metres off; dx, dz points away from it. 35 % guard their head, 30 % step back with
  // an arm out, 20 % flinch and turn away, 15 % only look. S.how says which; the nervous duck lower, and nobody deeply unless it is close.
  function startle(s, i, t, late, d, dx, dz, hard) {
    const k = frac(S.nerve[s] * 7.31 + S.taste[s] * 3.7 + t * 0.071), l = Math.hypot(dx, dz) || 1; S.notice[s] = 0;
    if (!free(i, s) || k > 0.85 || !hard && k > 0.4) { if (!S.act[s]) { S.act[s] = LOOK; S.until[s] = t + late + 1 + 2 * S.taste[s]; } return; }
    if (S.act[s] === RING) ring--;
    S.act[s] = BACK; S.begin[s] = t + late; S.until[s] = t + late + 0.55 + 0.6 * S.nerve[s]; S.how[s] = k < 0.35 ? 0 : k < 0.65 ? 1 : 2;
    S.duck[s] = Math.min(0.1 + 0.6 * S.nerve[s], d < 1.5 ? 1 : 0.28) * (S.how[s] ? 0.4 : 1);
    const v = [0.8, 1.6, 1.2][S.how[s]]; S.wx[s] = dx / l * v; S.wz[s] = dz / l * v;
    if (S.how[s] < 2) arms(s, S.how[s] ? HALT : GUARD, t + late, t + late + 0.45 + 0.6 * S.taste[s]);
  }
  const free = (i, s) => { const m = mode[i], p = plan[S.who[s] * W + 16]; return m !== CROSS && m !== ERRAND && m !== PAUSE && !low(p) && p !== BENCH && p !== CYCLE; };
  function glad(x, z, t) { for (let s = 0; s < S.n; s++) { const i = lead[S.who[s]]; if (Math.hypot(S.x[s] - x, S.z[s] - z) > 11 || S.act[s] || !free(i, s)) continue; S.act[s] = LOOK; S.until[s] = t + 2 + 3 * S.taste[s]; S.how[s] = 0; if (S.nerve[s] > 0.4) arms(s, S.taste[s] > 0.5 ? CHEER : CLAP, t + 0.3 + S.taste[s], t + 2 + 2 * S.nerve[s]); } } // water in the heat
  const arms = (s, what, t0, t1) => { S.armsWant[s] = what; S.armsFrom[s] = t0; S.armsTo[s] = t1; };

  function mind(s, i, t) { // what this person makes of the hero
    const j = S.who[s], pose = plan[j * W + 16], dx = hero.x - S.x[s], dy = hero.y + 1.2 - S.y[s] - 1.6 * plan[j * W + 9], dz = hero.z - S.z[s], d = Math.hypot(dx, dy, dz), nerve = S.nerve[s], taste = S.taste[s];
    if (!hero.on) { if (S.act[s] && S.act[s] !== BACK) S.act[s] = 0; S.notice[s] = 0; return; }
    const swim = hero.swim, flying = !swim && !hero.ground && hero.speed > 5, interest = swim ? 40 : flying ? 60 : hero.speed > 4.5 ? 22 : hero.still > 0.5 && hero.still < 20 ? 14 + 10 * nerve : 7 + 9 * nerve;
    // Something fast is about to pass within 3 m: duck.
    if (hero.speed > 6 && d < 14) {
      const k = clamp(-(dx * hero.vx + dy * hero.vy + dz * hero.vz) / (hero.speed * hero.speed), 0, 0.4 + 0.15 * nerve), near = Math.hypot(dx + hero.vx * k, dy + hero.vy * k, dz + hero.vz * k);
      if (near < 3 && S.act[s] !== BACK && t > S.begin[s] + 2.5) { S.begin[s] = t; startle(s, i, t, 0.05 + 0.2 * taste, near, -dx, -dz, true); }
    }
    if (!S.act[s]) {
      if (d < 5 && hero.ground && t > S.peek[s] && S.seen[s]) { // nobody walks right past without a glance
        if (S.peek[s]) { S.act[s] = LOOK; S.until[s] = t + 0.4 + 0.8 * taste; S.peek[s] = t + 5 + 9 * nerve; S.how[s] = 9; } else S.peek[s] = t + 0.1 + 0.7 * nerve;
        return;
      }
      if (t < S.bored[s] || d > interest || !S.seen[s]) { S.notice[s] = 0; return; }
      if (!S.notice[s]) { S.notice[s] = t + (swim ? 0.3 + 6 * taste : 0.18 + 1.1 * taste * taste) + (flying ? 0 : 0.8 * nerve); return; } // nobody turns at the same moment
      if (t < S.notice[s]) return;
      const stops = free(i, s) && pose !== JOG && nerve > (swim ? 0.3 : flying ? 0.55 : 0.8);
      S.notice[s] = 0; S.how[s] = 0; S.act[s] = stops ? WATCH : LOOK; S.until[s] = t + (stops ? (swim ? 8 + 16 * nerve : 3.5 + 6 * nerve) : 1.2 + 4 * taste);
      if (stops || mode[i] === WAIT || (swim && (pose === SIT || pose === BENCH)) || pose === TALK || pose === PHONE) {
        const g = frac(taste * 13.7 + t * 0.013), a = t + 0.5 + 1.4 * taste, b = S.until[s] - 0.3;
        if (swim) { if (g < 0.3) arms(s, FILM, a, b); else if (g < 0.6) arms(s, POINT, a, a + 1.8 + 2 * nerve); else if (g < 0.72) arms(s, WAVE, a, a + 2.5); } else if (flying) { if (g < 0.34) arms(s, FILM, a, b); else if (g < 0.55) arms(s, POINT, a, a + 1.6 + nerve); else if (g < 0.7) arms(s, WAVE, a, a + 2.2); } else if (g < 0.4) arms(s, FILM, a, b); else if (g < 0.55) arms(s, WAVE, a, a + 1.8);
      }
      return;
    }
    // A good trick gets a hand from some of those already watching.
    if (S.act[s] !== BACK && t - wowAt < 1.4 && t - wowAt > 0.2 + taste && S.armsWant[s] !== CLAP && S.armsWant[s] !== CHEER && S.armsWant[s] !== FILM && nerve + wow > 1.15) arms(s, taste > 0.62 ? CHEER : CLAP, t, t + 1.4 + 2.2 * nerve);
    if (S.act[s] === RING && (hero.speed > 1.2 || !hero.ground || hero.still < 0.5)) { ring--; S.act[s] = WATCH; S.until[s] = t + 1 + 2 * taste; }
    if (t < S.until[s]) return;
    if (S.act[s] === BACK) { S.act[s] = nerve > 0.25 && free(i, s) ? WATCH : LOOK; S.until[s] = t + 1.5 + 4 * nerve; if (taste > 0.7) arms(s, FILM, t + 0.7, S.until[s] - 0.3); return; }
    if (S.act[s] === RING) { ring--; S.bored[s] = t + 60; } else if (S.how[s] !== 9) S.bored[s] = t + 9 + 26 * taste; // a glance does not count
    S.act[s] = 0; if (S.armsWant[s] !== GUARD) S.armsTo[s] = Math.min(S.armsTo[s], t);
  }
  function gather(s, i, t) { // the hero stands about in the street: the bold come over and make a loose ring, with whoever is with them; later the shy too
    const j = S.who[s], m = mode[i], a = slot[i];
    if (S.act[s] === RING || S.act[s] === BACK || size[i] > 2 || hero.still < 2.5 || hero.swim || Math.abs(hero.y - S.y[s]) > 3 || !free(i, s) || (m !== GO && m !== WAIT) || plan[j * W + 16] !== WALK || plan[i * W + 17] > DOG) return;
    if (j !== i) { if (S.act[a] !== RING) return; }
    else if (ring > (R.narrow?.(i) ? 2 : Math.min(13, 3 + hero.still * 0.17)) || S.nerve[s] < (hero.still > 10 ? 0.25 : 0.45) || t < S.bored[s] - 30 || hero.still < 2.5 + 5 * S.taste[s] || Math.hypot(hero.x - S.x[s], hero.z - S.z[s]) > 14 + 10 * S.nerve[s] || !S.seen[s]) return;
    S.act[s] = RING; ring++; S.until[s] = t + 9 + 14 * S.nerve[s]; const g = S.taste[s];
    arms(s, g < 0.5 ? FILM : g < 0.7 ? WAVE : 0, t + 3 + 2 * g, g < 0.5 ? S.until[s] - 1 : t + 7);
  }

  function steer(dt, t) {
    const n = S.n; if (!n || !(dt > 0)) { for (let s = 0; s < n; s++) publish(s, t); return; }
    if (dt > 0.05) dt = 0.05;
    bucket.fill(-1);
    for (let s = 0; s < n; s++) { const c = cellOf(S.x[s], S.z[s]); chain[s] = bucket[c]; bucket[c] = s; }
    if (hero.on) for (let q = 0; q < 5; q++) { const s = turn = (turn + 1) % n; S.seen[s] = hero.see(S.x[s], S.y[s] + 1.6, S.z[s]) ? 1 : 0; }
    for (let s = 0; s < n; s++) {
      const j = S.who[s], i = lead[j], a = slot[i], o = j * W, state = mode[i], pose = plan[o + 16], jog = pose === JOG;
      mind(s, i, t); if (hero.on) gather(s, i, t);
      S.ax[s] = S.az[s] = 0;
      if (state === STAY || low(pose)) { S.vx[s] = S.vz[s] = 0; if (low(pose) || pose === BENCH) continue; }
      // --- Where they would like to go
      let gx = plan[o + 2], gz = plan[o + 3], speed = pace[i] * (jog ? 1 : 1 + 0.22 * sky.rain), dx = gx - S.x[s], dz = gz - S.z[s], d = Math.hypot(dx, dz), wx = 0, wz = 0;
      if (j !== i && (S.act[s] === WATCH || S.act[s] === RING) && (S.act[a] === 0 || S.act[a] === LOOK)) { if (S.act[s] === RING) ring--; S.act[s] = 0; S.armsTo[s] = Math.min(S.armsTo[s], t); } // the others are moving on
      const act = S.act[s], held = S.act[a] === WATCH && j !== i;
      if (j === i && size[i] > 1 && arrives(state) && state !== CROSS) for (let m = 1; m < size[i]; m++) { const e = slot[i + m]; if (Math.hypot(S.x[e] - S.x[s], S.z[e] - S.z[s]) > 3.5) { speed *= 0.4; break; } } // dawdle until whoever fell behind has caught up
      if (act === BACK) { if (t > S.begin[s]) { wx = S.wx[s]; wz = S.wz[s]; } else { wx = S.vx[s]; wz = S.vz[s]; } }
      else if (act === RING) {
        const ex = S.x[s] - hero.x, ez = S.z[s] - hero.z, e = Math.hypot(ex, ez) || 1, R = 2.3 + 1.1 * S.taste[s], k = clamp((R - e) * 1.5, -1.25, 1);
        if (Math.abs(R - e) > 0.15) { wx = (ex / e) * k; wz = (ez / e) * k; }
      } else if (act === WATCH || held) { /* stand and stare */ }
      else if (state === CROSS) {
        speed = clamp(d / Math.max(0.3, plan[o + 5] - t - 0.4), speed, 2.7);
        const past = R.past(i, s); if (R.into(i, s, past, aim_)) { dx = aim_.x; dz = aim_.z; d = Math.hypot(dx, dz); }
        if (size[i] > 1 && past > -0.9 && past < 0.1 && R.waits(s, i, t)) S.stuck[s] = 0; else if (d > 0.05) { wx = (dx / d) * speed; wz = (dz / d) * speed; }
      } else {
        if (j !== i && arrives(state)) { // beside the first of the group: across its way, not along it
          const lx = plan[i * W + 2] - S.x[a], lz = plan[i * W + 3] - S.z[a], l = Math.hypot(lx, lz);
          if (l > 2.5) {
            const ox = plan[o + 2] - plan[i * W + 2], oz = plan[o + 3] - plan[i * W + 3], ux = lx / l, uz = lz / l, on = ox * ux + oz * uz; let px = ox - ux * on, pz = oz - uz * on; const p = Math.hypot(px, pz), w = 0.66 * (j - i);
            if (p > 0.05) { px *= w / p; pz *= w / p; } else { px = uz * w; pz = -ux * w; }
            wx = S.vx[a] + (S.x[a] + px - S.x[s]) * 1.3; wz = S.vz[a] + (S.z[a] + pz - S.z[s]) * 1.3; const v = Math.hypot(wx, wz), top = speed * 1.45; if (v > top) { wx *= top / v; wz *= top / v; }
            d = 0;
          }
        }
        const stops = state !== GO;
        if (d > (stops ? 0.06 : 0)) { const v = stops ? Math.min(speed, d * 1.7 + 0.05) : speed; if (arrives(state) || d > 0.2) { wx = (dx / d) * v; wz = (dz / d) * v; } }
      }
      if (S.stuck[s] > 0.8 && t > S.dodge[s] + 0.4) S.dodge[s] = t + 1.1; // face to face with something: step round it, first one way, then the other
      if (t < S.dodge[s]) { const a = Math.floor(S.stuck[s] / 1.5 + S.taste[s] * 2) & 1 ? 1.3 : -1.3, c = Math.cos(a), b = Math.sin(a), u = wx; wx = u * c - wz * b; wz = u * b + wz * c;
      }
      S.ax[s] = (wx - S.vx[s]) / 0.4; S.az[s] = (wz - S.vz[s]) / 0.4;
      // --- Who and what is in the way
      const cx = Math.floor(S.x[s] / CELL), cz = Math.floor(S.z[s] / CELL), fast = Math.hypot(S.vx[s], S.vz[s]) > 0.15 || wx || wz;
      if (fast) for (let q = -1; q < 2; q++) for (let r = -1; r < 2; r++) for (let e = bucket[((cx + q) * 73856093 ^ (cz + r) * 19349663) & (HB - 1)]; e >= 0; e = chain[e])
        if (e !== s && (act === BACK || lead[S.who[e]] !== i) && !R.hasty(s, state)) avoid(s, S.x[e], S.z[e], S.vx[e], S.vz[e], S.wide[s] + S.wide[e] + 0.06, 1.6);
      if (fast && !R.hasty(s, state) && state !== PAUSE) { const c = solids.cell(S.x[s], S.z[s]); if (c >= 0) for (let q = solids.start[c] * 3, e = solids.start[c + 1] * 3; q < e; q += 3) avoid(s, solids.data[q], solids.data[q + 1], 0, 0, solids.data[q + 2] + S.wide[s] + 0.04, 1.4); }
      if (hero.on && !hero.swim && hero.y < S.y[s] + 2 && act !== BACK) {
        const ex = S.x[s] - hero.x, ez = S.z[s] - hero.z, e = Math.hypot(ex, ez);
        if (e < 12) avoid(s, hero.x, hero.z, hero.vx, hero.vz, pose === CYCLE ? 1.3 : 0.85, 2.4);
        if (e < 1.3 && e > 1e-3) { const k = (1.3 - e) * 9; S.ax[s] += (ex / e) * k; S.az[s] += (ez / e) * k; }
      }
      const f = Math.hypot(S.ax[s], S.az[s]), top = act === BACK && t > S.begin[s] ? 9 : 5; if (f > top) { S.ax[s] *= top / f; S.az[s] *= top / f; }
      S.stuck[s] = arrives(state) && !act && Math.min(S.real[s], Math.hypot(S.vx[s], S.vz[s])) < 0.25 ? S.stuck[s] + dt : Math.max(0, S.stuck[s] - 2 * dt);
    }
    // --- Move
    for (let s = 0; s < n; s++) {
      const j = S.who[s], pose = plan[j * W + 16]; S.px[s] = S.x[s]; S.pz[s] = S.z[s];
      if (low(pose)) continue;
      if (pose === BENCH) { S.sit[s] += (1 - S.sit[s]) * ease(3, dt); continue; }
      if (S.sit[s] > 0.02) { S.sit[s] -= S.sit[s] * ease(3.5, dt); S.vx[s] *= 0.8; S.vz[s] *= 0.8; } else S.sit[s] = 0;
      S.vx[s] += S.ax[s] * dt; S.vz[s] += S.az[s] * dt;
      const v = Math.hypot(S.vx[s], S.vz[s]), top = plan[j * W + 17] === BIKE ? 7 : pose === JOG ? 4 : 2.7;
      if (v > top) { S.vx[s] *= top / v; S.vz[s] *= top / v; } else if (v < 0.04 && Math.hypot(S.ax[s], S.az[s]) < 0.4) S.vx[s] = S.vz[s] = 0;
      S.x[s] += S.vx[s] * dt; S.z[s] += S.vz[s] * dt;
    }
    for (let pass = 0; pass < 3; pass++) { apart(n, dt); for (let s = 0; s < n; s++) R.bound(s, lead[S.who[s]], mode[lead[S.who[s]]]); }
    for (let s = 0; s < n; s++) {
      const i = lead[S.who[s]], x = S.x[s] - S.px[s], z = S.z[s] - S.pz[s], k = Math.hypot(x, z), most = 0.09 + Math.hypot(S.vx[s], S.vz[s]) * dt; S.real[s] += (Math.min(k, most) / dt - S.real[s]) * ease(4, dt); if (k > most) { S.x[s] = S.px[s] + x * most / k; S.z[s] = S.pz[s] + z * most / k; } // pushed, never thrown
      body(s, i, dt, t); publish(s, t);
    }
    for (let s = 0; s < n; s++) { const j = S.who[s]; if (lead[j] === j && arrives(mode[j]) && next[j] === Infinity) { if (there(j, s)) next[j] = t; else if (mode[j] === CROSS && tooLate(j, t)) { R.toKerb(j, t); } else if (S.stuck[s] > 4) giveUp(j, s, t); } }
  }

  function tooLate(i, t) { // held up on the pavement until the lights are about to change: back to waiting, unless one of them is off already
    let left = 0;
    for (let m = 0; m < size[i]; m++) { const o = (i + m) * W, s = slot[i + m]; if (R.past(i, s) > -0.1) return false; left = Math.max(left, Math.hypot(plan[o + 2] - S.x[s], plan[o + 3] - S.z[s])); }
    return t + left / 2.2 > plan[i * W + 5] + 0.6;
  }
  function giveUp(i, s, t) { S.stuck[s] = 0; if (mode[i] === ERRAND) next[i] = t; else R.giveUp(i, t); } // cannot get there: do something else

  // Overlaps left over are shared out between the two. People who sit do not give way.
  function apart(n, dt) {
    const most = 3 * dt; // sideways m per frame: quick enough to clear, slow enough not to jump
    const fixed = s => { const i = lead[S.who[s]], p = plan[S.who[s] * W + 16]; return low(p) || p === BENCH || mode[i] === PAUSE; };
    for (let s = 0; s < n; s++) {
      const cx = Math.floor(S.x[s] / CELL), cz = Math.floor(S.z[s] / CELL), fs = fixed(s), state = mode[lead[S.who[s]]];
      for (let q = -1; q < 2; q++) for (let r = -1; r < 2; r++) for (let e = bucket[((cx + q) * 73856093 ^ (cz + r) * 19349663) & (HB - 1)]; e >= 0; e = chain[e]) {
        if (e <= s) continue;
        const dx = S.x[e] - S.x[s], dz = S.z[e] - S.z[s], room = S.wide[s] + S.wide[e], dd = dx * dx + dz * dz;
        if (dd >= room * room) continue;
        const d = Math.sqrt(dd) || 1e-3, fe = fixed(e); if (fs && fe) continue;
        if (R.hasty(s, state) || R.hasty(e, mode[lead[S.who[e]]])) continue; // off the road, whoever is in the way
        const k = Math.min((room - d) * 0.8, most) / d, a = fs ? 0 : fe ? 1 : (state === CROSS) !== (mode[lead[S.who[e]]] === CROSS) ? (state === CROSS ? 0.1 : 0.9) : 0.5, ux = dd ? dx : 1e-3, uz = dd ? dz : 1e-3;
        S.x[s] -= ux * k * a; S.z[s] -= uz * k * a; S.x[e] += ux * k * (1 - a); S.z[e] += uz * k * (1 - a);
      }
      if (!fs && !R.hasty(s, state) && state !== ERRAND) {
        const c = solids.cell(S.x[s], S.z[s]);
        if (c >= 0) for (let q = solids.start[c] * 3, e = solids.start[c + 1] * 3; q < e; q += 3) {
          const dx = S.x[s] - solids.data[q], dz = S.z[s] - solids.data[q + 1], R = solids.data[q + 2] + BODY - 0.03, d = Math.hypot(dx, dz);
          if (d < R && d > 1e-3) { const k = Math.min(R - d, most * 1.2) / d; S.x[s] += dx * k; S.z[s] += dz * k; const into = (S.vx[s] * dx + S.vz[s] * dz) / (d * d); if (into < 0) { S.vx[s] -= dx * into; S.vz[s] -= dz * into; } } // slide along it. Never a jump: whoever ends up inside a tree walks out of it
        }
      }
    }
  }

  function there(i, s) { // has the group got to the end of its segment?
    const o = i * W, dx = plan[o + 2] - S.x[s], dz = plan[o + 3] - S.z[s], d = Math.hypot(dx, dz), state = mode[i], act = S.act[s], lx = plan[o + 2] - plan[o], lz = plan[o + 3] - plan[o + 1], past = dx * lx + dz * lz < 0;
    if (act === WATCH || act === RING || act === BACK) return false;
    if (state === ERRAND) { const e = trips.get(i); return d < (e.legs[e.k][2] ? (S.stuck[s] > 1.2 ? 0.35 : 0.15) : S.stuck[s] > 1.2 ? 0.7 : 0.45); }
    return R.there(i, s, state, d, past);
  }

  function body(s, i, dt, t) { // which way they face, where they look, where their feet are
    const j = S.who[s], o = j * W, H = plan[o + 9], pose = plan[o + 16], state = mode[i], act = S.act[s], jog = pose === JOG, v = Math.hypot(S.vx[s], S.vz[s]), sits = low(pose) || pose === BENCH, wheels = pose === CYCLE;
    const hx = hero.x - S.x[s], hz = hero.z - S.z[s], hd = Math.hypot(hx, hz);
    // --- Facing
    let face = S.yaw[s];
    if (sits || state === STAY) face = plan[o + 7];
    else if (act === BACK && t < S.begin[s]) { if (v > 0.25) face = Math.atan2(S.vx[s], S.vz[s]); }
    else if (act === BACK && S.how[s] === 2) face = Math.atan2(-hx, -hz) + (S.taste[s] < 0.5 ? 0.9 : -0.9);
    else if (act === BACK || act === RING || act === WATCH || (act !== 0 && v < 0.2)) { if (hd > 1) face = Math.atan2(hx, hz); }
    else if (S.act[slot[i]] === WATCH && v < 0.3) face = Math.atan2(hx, hz);
    else if (v > 0.25) face = Math.atan2(S.vx[s], S.vz[s]);
    else if (!arrives(state)) face = plan[o + 7];
    const off = wrap(face - S.yaw[s]), want = clamp(off * (v > 0.3 ? 5 : 3.2), -3.4, 3.4);
    S.spin[s] += (want - S.spin[s]) * ease(9, dt); S.yaw[s] += S.spin[s] * dt;
    // --- Looking
    const yaw = S.yaw[s], cs = Math.cos(yaw), sn = Math.sin(yaw); let ly = 0, lp = 0;
    if (act && hd + Math.abs(hero.y - S.y[s]) > 0.5) { ly = wrap(Math.atan2(hx, hz) - yaw); lp = Math.atan2(hero.y + 1.1 - S.y[s] - 1.6 * H, hd); if (Math.abs(ly) > 2.1) ly = lp = 0; } // it went past behind them
    else {
      if (t > S.gazeAt[s]) { // a glance now and then: at whoever they talk to, at the traffic, at nothing much
        S.gazeAt[s] = t + 0.8 + 3.5 * rnd(j); const r = rnd(j);
        S.gazeYaw[s] = state === WAIT ? (r < 0.4 ? 1.1 : r < 0.7 ? -1.1 : 0) : r < 0.45 ? 0 : (r - 0.72) * 2.4; S.gazeNod[s] = r < 0.3 ? -0.12 : 0;
        if (size[i] > 1 && state !== STAY && r > 0.4) { const e = slot[j === i ? j + 1 : i], b = Math.atan2(S.x[e] - S.x[s], S.z[e] - S.z[s]); S.gazeYaw[s] = clamp(wrap(b - yaw), -1.1, 1.1); }
      }
      ly = S.gazeYaw[s]; lp = S.gazeNod[s];
      const off = t - plan[o + 4]; if (state === CROSS && off < 1.7 && off >= 0 && pose !== PHONE) { ly = off < 0.8 ? 1.15 : -1.15; lp = 0; } // left, then right
    }
    ly = clamp(ly, -1.25, 1.25); lp = clamp(lp, -0.6, 0.95);
    const q = ease(act ? 7 : 4, dt); S.head[s] += clamp((ly - S.head[s]) * q, -5 * dt, 5 * dt); S.nod[s] += clamp((lp - S.nod[s]) * q, -4 * dt, 4 * dt);
    // --- Arms: the last gesture is put away before the next begins
    let g = t >= S.armsFrom[s] && t < S.armsTo[s] ? S.armsWant[s] : 0;
    if (plan[o + 17] === DOG && (g === FILM || g === CLAP || g === CHEER)) g = WAVE; // the other hand has the lead
    if (wheels || (plan[o + 17] === STROLLER && g !== GUARD)) g = 0;
    if (g && g !== S.arms[s] && S.much[s] < 0.06) S.arms[s] = g;
    S.much[s] += ((g && g === S.arms[s] ? 1 : 0) - S.much[s]) * ease(S.arms[s] === GUARD || g === GUARD || g === HALT ? 14 : 6, dt);
    S.crouch[s] += ((act === BACK && t > S.begin[s] && !sits ? S.duck[s] : 0) - S.crouch[s]) * ease(act === BACK ? 13 : 6, dt);
    // --- Hips lead into a start, hang back at a stop, and shift from leg to leg at rest
    const r = plan[o + 8], rest_ = 1 - Math.min(1, v * 3), sway = Math.sin(t * (0.35 + 0.3 * r) + r * 40), lx = S.ax[s] * cs - S.az[s] * sn, lz = S.ax[s] * sn + S.az[s] * cs;
    const k = ease(5, dt), still = sits || wheels;
    S.hx[s] += ((still ? 0 : rest_ * 0.035 * clamp(sway * 2.5, -1, 1) + clamp(lx * 0.012, -0.05, 0.05)) - S.hx[s]) * k; S.hz[s] += ((still ? 0 : clamp(lz * 0.02, -0.08, 0.08)) - S.hz[s]) * k;
    S.swing[s] += ((wheels || jog ? 1 : clamp(v / 1.1, 0, 1.15)) - S.swing[s]) * ease(6, dt);
    // --- Feet. A planted foot stays put; the other flies to where the body will need it.
    if (wheels) { S.phase[s] += (v * STRIDE) / TAU / H * dt; return; }
    const duty = jog ? DUTY_JOG : DUTY - 0.09 * clamp((v - 1.35) / 1.2, 0, 1), fwd = 0.42 * S.sit[s], u = s * 2, going = Math.max(v, S.real[s]), moving = going > 0.16; let L = stride(j, going, jog), bad = 0, far = 0;
    for (let f = 0; f < 2; f++) {
      const e = (f ? 1 : -1) * (moving ? 0.075 : 0.1) * H, q = s * 4 + f * 2, dx = S.foot[q] - S.x[s] - cs * e - sn * fwd, dz = S.foot[q + 1] - S.z[s] + sn * e - cs * fwd;
      bad = Math.max(bad, Math.hypot(dx, dz), 0.3 * Math.abs(wrap(S.footYaw[u + f] - yaw)));
      far = Math.max(far, Math.hypot(dx, dz));
      if (dx * dx + dz * dz > 1.7) { S.foot[q] -= dx; S.foot[q + 1] -= dz; S.from[q] = S.foot[q]; S.from[q + 1] = S.foot[q + 1]; S.footYaw[u + f] = yaw; }
    }
    if (pose === SIT) bad = 0;
    const back = act === BACK && v > 0.2, rate = moving ? going / (back ? L * 0.6 : L) : bad > 0.13 || S.up[u] || S.up[u + 1] ? 1.05 : 0, haste = !jog && far > 0.5 * H ? 1 + 5 * (far - 0.5 * H) : 1;
    S.phase[s] = frac(S.phase[s] + rate * haste * dt);
    for (let f = 0; f < 2; f++) {
      const p = frac(S.phase[s] + f / 2), q = s * 4 + f * 2, e = (f ? 1 : -1) * (moving ? 0.075 : 0.1) * H;
      if (p < duty) { S.up[u + f] = 0; S.lift[u + f] = 0; continue; }
      if (!S.up[u + f]) { S.up[u + f] = 1; S.from[q] = S.foot[q]; S.from[q + 1] = S.foot[q + 1]; }
      const w = (p - duty) / (1 - duty), k = w * w * (3 - 2 * w), left = rate ? ((1 - w) * (1 - duty) + duty * LAND) / (rate * haste) : 0, m = moving ? left : 0;
      const gx = S.x[s] + S.vx[s] * m + cs * e + sn * fwd, gz = S.z[s] + S.vz[s] * m - sn * e + cs * fwd;
      S.foot[q] = S.from[q] + (gx - S.from[q]) * k; S.foot[q + 1] = S.from[q + 1] + (gz - S.from[q + 1]) * k;
      S.lift[u + f] = (jog ? 0.2 : moving ? 0.075 : 0.05) * Math.sin(Math.PI * w); S.footYaw[u + f] += wrap(yaw + (f ? 0.1 : -0.1) - S.footYaw[u + f]) * ease(4 + 14 * w, dt);
    }
  }

  function publish(s, t) {
    const j = S.who[s], o = j * W, i = lead[j], x = S.x[s], z = S.z[s], state = mode[i], E = S.extra, e = s * X, cs = Math.cos(S.yaw[s]), sn = Math.sin(S.yaw[s]);
    const y = S.y[s] = R.y(s, i, state);
    data[o] = data[o + 2] = x; data[o + 1] = data[o + 3] = z; data[o + 4] = t; data[o + 5] = t + 1; data[o + 6] = data[o + 7] = S.yaw[s];
    data[o + 8] = plan[o + 8]; data[o + 9] = plan[o + 9]; data[o + 10] = S.swing[s]; data[o + 11] = S.phase[s] * TAU; data[o + 12] = data[o + 13] = 1e6; data[o + 14] = data[o + 15] = y; data[o + 16] = plan[o + 16]; data[o + 17] = plan[o + 17];
    for (let f = 0; f < 2; f++) { const q = s * 4 + f * 2, dx = S.foot[q] - x, dz = S.foot[q + 1] - z; E[e + f * 2] = dx * cs - dz * sn; E[e + f * 2 + 1] = dx * sn + dz * cs; E[e + 4 + f] = S.lift[s * 2 + f]; E[e + 6 + f] = wrap(S.footYaw[s * 2 + f] - S.yaw[s]); }
    E[e + 8] = S.head[s]; E[e + 9] = S.nod[s]; E[e + 10] = S.hx[s]; E[e + 11] = S.hz[s]; E[e + 12] = S.arms[s]; E[e + 13] = S.much[s]; E[e + 14] = S.sit[s]; E[e + 15] = S.crouch[s];
  }

  function happen(i, t) { for (let q = 0; next[i] <= t && q < 40; q++) mode[i] === ERRAND || mode[i] === PAUSE ? leg(i, next[i]) : R.happen(i, next[i], t); }
  let third = 0;
  return {
    data, plan, mode, count: N, rank, size, lead, slot, S, hero, sky, react, steer, focus: R.focus, glad,
    // Events run at their own time, not the frame's, so the result does not depend on frame rate.
    // Those near the camera, and a third of the rest: far away it does not show if somebody turns a corner two frames late.
    step(t) {
      const few = t > 0; third = (third + 1) % 3;
      if (few) for (let s = S.n - 1; s >= 0; s--) if (s < S.n) happen(S.who[s], t);
      for (let i = few ? third : 0; i < N; i += few ? 3 : 1) happen(i, t);
    },
  };
}

// ---------------------------------------------------------------- Shaders

const CROWD = { uBrolly: { value: 0 }, uCold: { value: 0 } }; // umbrellas out, breath showing: 0..1, eased slowly by install()
const UNI = 'uniform float uTime, uNight, uRain, uSnow, uSnowfall, uBrolly, uCold; uniform vec4 uSeason; varying vec3 vCol, vGlow;';
const LAMP = 'vec3(1.0, 0.62, 0.32)';

// People. aPart: joint, side (-1 or 1), colour slot. Local +z is forward.
// Joints: 0 body, 1 thigh, 2 shin, 3 upper arm, 4 forearm and hand, 5 coat tail or skirt, 6 umbrella, 7 shoulder bag, 8 backpack, 9 long hair, 10 carrier bag,
// 11 foot, 12 phone, 13 cup, 14 whole leg (far away), 15 bun, 16 cap.
const PEOPLE_DECL = `attribute vec3 aPart; attribute vec4 aSeg, aTim, aWho, aHow; attribute vec2 aKerb; ${UNI}
float pick(float k) { return fract(sin(aWho.x * 917.3 + k * 78.23) * 43758.5453); }
void bend(inout vec3 p, inout vec3 n, vec2 pivot, float a) { // pivot (y, z); positive swings what hangs below it forwards
  float c = cos(a), s = sin(a); p.yz -= pivot;
  p.yz = vec2(p.y * c + p.z * s, p.z * c - p.y * s) + pivot; n.yz = vec2(n.y * c + n.z * s, n.z * c - n.y * s);
}
void spin(inout vec3 p, inout vec3 n, float a) { float c = cos(a), s = sin(a); p.xz = vec2(p.x * c + p.z * s, p.z * c - p.x * s); n.xz = vec2(n.x * c + n.z * s, n.z * c - n.x * s); }
// A flying disc between two people. x: 0 with the first, 1 with the second; y: height; z: is this one throwing or catching; w: picking it up.
// Every pair has its own pace. One round in six they only stand and talk, one in six the second one misses.
vec4 toss(float prop) {
  float own = fract(prop) * 2.5, u = uTime / (4.4 + 2.6 * own) + own * 37.0, c = fract(u), luck = fract(sin(floor(u) * 12.99 + own * 78.2) * 43758.55), miss = step(0.167, luck) * step(luck, 0.333), rest = step(luck, 0.167);
  float a = clamp((c - 0.11) / 0.21, 0.0, 1.0), k = a - clamp((c - 0.61) / 0.21, 0.0, 1.0), h = 1.08 + 3.6 * k * (1.0 - k), me = fract(c + (prop > 7.5 ? 0.5 : 0.0));
  float dropped = miss * smoothstep(0.24, 0.32, c) * smoothstep(0.53, 0.47, c), reach = smoothstep(0.72, 0.82, me) * smoothstep(0.92, 0.84, me) + smoothstep(0.03, 0.11, me) * smoothstep(0.24, 0.14, me);
  return vec4(k * (1.0 - 0.05 * dropped), mix(h, 0.1, dropped), reach, prop > 7.5 ? miss * smoothstep(0.36, 0.45, c) * smoothstep(0.58, 0.5, c) : 0.0) * vec4(1.0 - rest, 1.0, 1.0 - rest, 1.0) + vec4(0.0, rest * (1.08 - h), 0.0, 0.0);
}
const vec3 SKIN[7] = vec3[7](vec3(.72,.47,.35), vec3(.62,.38,.26), vec3(.50,.29,.18), vec3(.37,.20,.11), vec3(.24,.12,.065), vec3(.15,.075,.043), vec3(.095,.048,.029));
const vec3 HAIR[6] = vec3[6](vec3(.012,.010,.010), vec3(.03,.017,.010), vec3(.075,.038,.018), vec3(.20,.11,.045), vec3(.36,.34,.32), vec3(.15,.045,.018));
const vec3 TOPS[12] = vec3[12](vec3(.70,.69,.66), vec3(.03,.03,.035), vec3(.035,.06,.14), vec3(.25,.26,.28), vec3(.40,.055,.05), vec3(.52,.34,.09), vec3(.12,.22,.13), vec3(.30,.44,.58), vec3(.58,.45,.34), vec3(.50,.24,.26), vec3(.09,.20,.24), vec3(.62,.58,.42));
const vec3 COATS[8] = vec3[8](vec3(.018,.018,.022), vec3(.03,.042,.08), vec3(.10,.10,.11), vec3(.34,.22,.12), vec3(.055,.065,.035), vec3(.19,.035,.04), vec3(.42,.37,.30), vec3(.025,.075,.085));
const vec3 LEGS[7] = vec3[7](vec3(.04,.07,.15), vec3(.018,.02,.026), vec3(.085,.13,.22), vec3(.09,.09,.10), vec3(.30,.23,.15), vec3(.05,.055,.035), vec3(.022,.028,.05));
attribute vec4 aFeet, aLift, aHead, aAct; attribute float aSteer; // only people near the camera have these: see X above
varying vec3 vRest, vAlt; varying vec4 vTag;
#define IS(v, k) step(abs((v) - (k)), 0.5)`;
// Shared by people and what they push, ride or lead: where they are, which way they face.
const MOVE = `
  float t = uTime - aTim.x, len = length(aSeg.zw - aSeg.xy), k = clamp(t / (aTim.y - aTim.x), 0.0, 1.0), gone = len * k;
  float pose = aHow.z, jog = step(abs(pose - 1.0), 0.5), sit = step(abs(pose - 2.0), 0.5), ride = step(abs(pose - 3.0), 0.5), talk = step(abs(pose - 4.0), 0.5);
  float amp = mix(aWho.z, step(0.01, len), smoothstep(0.0, 0.4, t)), H = aWho.y; // a steered person's amp comes in aWho.z
  float ph = aWho.w + gone * ${STRIDE.toFixed(4)} * mix(1.0, ${RUN.toFixed(2)}, jog) / H, joint = aPart.x, sd = aPart.y, slot = aPart.z;`;
const SET_DOWN = `
  spin(P, N, mix(aTim.z, aTim.w, smoothstep(0.0, 0.45, t)));
  float road = smoothstep(-0.1, 0.12, gone - aKerb.x) * (1.0 - smoothstep(-0.12, 0.1, gone - aKerb.y));
  P += vec3(mix(aSeg.x, aSeg.z, k), mix(aHow.x, aHow.y, k) - ${CURB.toFixed(3)} * road, mix(aSeg.y, aSeg.w, k));`;
const PEOPLE_BODY = `${MOVE}
  bool steered = aSteer > 0.5;
  float slim = step(0.5, pick(1.0)), child = step(H, 0.8), old = step(0.86, fract(aWho.x * 97.0)) * (1.0 - child), girth = 0.9 + 0.34 * pick(2.0) * pick(3.0) * (1.0 - jog), carry = IS(aHow.w, 4.0), push = max(step(abs(aHow.w - 2.0), 0.5), carry);
  float lie = IS(pose, 9.0), limber = IS(pose, 10.0), play = IS(pose, 11.0), way = pick(49.0), read = sit * step(0.72, way) + lie * step(0.7, way), back = sit * step(way, 0.42) * step(0.2, way), hug = sit * step(way, 0.72) * step(0.42, way); // on the lawn: reading, leaning back on their hands, arms round the knees
  float reach_ = 0.0, down_ = limber * smoothstep(-0.3, 0.5, sin(uTime * 0.45 + aWho.x * 40.0)); // a runner stretching: down to the toes, then up
  if (play > 0.5) { vec4 b = toss(aHow.w); reach_ = b.z; down_ = b.w; }
  float idle = (1.0 - smoothstep(0.0, 0.3, amp)) * (1.0 - step(0.5, pose) * (1.0 - talk)); float pocket = idle * step(pick(60.0), 0.3) * (1.0 - step(0.5, aHow.w));
  float cold = dot(uSeason, vec4(0.35, 0.0, 0.62, 1.05)) + 0.15 * uRain, coat = step(pick(4.0) + 0.001, cold) * (1.0 - jog);
  float bare = step(pick(5.0) + 0.001, uSeason.y * 0.85 + uSeason.x * 0.2 + jog * 0.5 * (1.0 - uSeason.w)) * (1.0 - coat);
  float bench = steered ? aAct.z * (1.0 - sit) : IS(pose, 6.0), leaning = IS(pose, 7.0), still = max(max(max(sit, bench), max(ride, jog)), max(lie, limber));
  float skirt = slim * step(0.62, pick(6.0)) * (1.0 - coat) * (1.0 - step(0.01, still)), shorts = bare * step(0.6 - 0.5 * max(jog, max(lie, limber)), pick(7.0)) * (1.0 - skirt);
  float leash = IS(aHow.w, 1.0); // that hand is taken
  // Umbrellas go up one after another, over a quarter of a minute; the rest put their hoods up.
  float when_ = pick(34.0) * 0.85, shelter = smoothstep(when_, when_ + 0.1, uBrolly), brolly = step(pick(8.0), 0.68) * shelter * (1.0 - max(max(still, push), leash)), hood = shelter * (1.0 - step(pick(8.0), 0.68)) * (1.0 - jog) * max(coat, step(pick(35.0), 0.6) * (1.0 - bare));
  float phone = max(step(0.88, pick(9.0)) * step(pose, 0.5) * (1.0 - push), max(IS(pose, 5.0), leaning * step(0.5, pick(36.0)))) * (1.0 - step(0.01, brolly)) * (1.0 - leash) * (1.0 - step(0.01, aAct.y) * step(0.5, aSteer));
  float longCoat = coat * step(0.35, pick(10.0)) * (1.0 - step(0.01, still)), cup = step(pick(37.0), 0.14) * (1.0 - step(0.01, max(still, push))) * step(aHow.w, 0.5) * (1.0 - child);
  float act = steered ? aAct.x : 0.0, much = steered ? aAct.y : 0.0, crouch = steered ? aAct.w : 0.0, gaze = steered ? aHead.x : 0.0, nod = steered ? aHead.y : 0.0;
  if (IS(pose, 8.0) > 0.5 && !steered) { act = 6.0; much = 1.0; }
  if (phone > 0.5) nod = min(nod, -0.38);
  nod -= 0.5 * crouch + 0.35 * read * sit; crouch = max(crouch * (1.0 - lie), play * down_); vec3 hips = steered ? vec3(aHead.z, 0.0, aHead.w) / H : vec3(0.034 * idle * sign(pick(61.0) - 0.5), 0.0, 0.0);

  // --- Legs. Both ankles first, in units of a 1.75 m body: they decide how high the hips can be.
  vec3 ank[2]; float roll[2]; float pel = 0.915 - 0.028 * min(amp, 1.0) * (1.0 - jog);
  for (int f = 0; f < 2; f++) {
    float e = f == 0 ? -1.0 : 1.0, lift; vec2 xz;
    if (steered) { xz = (f == 0 ? aFeet.xy : aFeet.zw) / H; lift = (f == 0 ? aLift.x : aLift.y) / H; }
    else {
      float p = fract(ph / TAU_ + (f == 0 ? 0.0 : 0.5)), duty = mix(${DUTY}, ${DUTY_JOG}, jog), L = mix(1.47, ${(1.47 / RUN).toFixed(3)}, jog), u = max(p - duty, 0.0) / (1.0 - duty);
      xz = vec2(e * mix(0.1, 0.075, amp), amp * L * (duty * ${LAND} - p + u * u * (3.0 - 2.0 * u)) + 0.42 * bench / H + 0.25 * leaning); lift = amp * mix(0.075, 0.2, jog) * sin(PI * u);
    }
    if (sit > 0.5) { xz = vec2(e * 0.13, 0.52 + 0.2 * back - 0.1 * hug + 0.07 * e * (pick(26.0) - 0.5)); lift = 0.0; }
    if (lie > 0.5) { float up = step(0.45, pick(50.0)) * step(0.0, e * (pick(51.0) - 0.4)); xz = vec2(e * 0.11, 0.18 * up); lift = 0.3 * up; } // one knee up, or both legs flat
    if (limber > 0.5) { xz = vec2(e * 0.1, 0.2 * e * step(0.4, pick(50.0))); lift = 0.0; }
    if (ride > 0.5) { float a = ph * 0.35 + (f == 0 ? 0.0 : PI); xz = vec2(e * 0.1, -0.05 + 0.165 * cos(a)); lift = 0.26 + 0.165 * sin(a); }
    float z = xz.y - hips.z + 0.18 * ride, tilt = (1.0 - ride) * min(amp, 1.0) * (clamp((-z - 0.16) * 2.0, 0.0, 0.95) - 0.26 * smoothstep(0.2, 0.36, z)), up = max(tilt, 0.0);
    ank[f] = vec3(xz.x, 0.07 * cos(up) + 0.11 * sin(up) + lift, z + 0.11 * (1.0 - cos(up)) + 0.07 * sin(up)); roll[f] = tilt;
    pel = min(pel, ank[f].y + sqrt(max(0.7123 - ank[f].z * ank[f].z, 0.3)));
  }
  if (lie > 0.5) pel = 0.915;
  pel += jog * amp * 0.035 * cos(2.0 * ph + 0.9); pel = mix(mix(pel - 0.24 * crouch, 0.555 / H, bench), 0.15, sit); if (ride > 0.5) { pel = 1.03; hips.z = -0.18; }
  float other = step(0.0, sd) * PI, swing = cos(ph + other - 0.35) * amp;

  // Build: narrower shoulders and wider hips for some, thicker all round for others and for coats.
  float bulk = girth * (1.0 + 0.09 * coat), belly = 1.0 + 0.35 * (girth - 1.0) * step(0.0, position.z) * smoothstep(0.35, 0.0, abs(position.y - 1.08)), gone_ = 0.0;
  { vec2 c = vec2(sd * (joint > 2.5 ? 0.182 : 0.088), 0.0); float y = position.y, s_ = 1.0, naked = max(shorts, skirt * bare); // a limb in cloth is wider than a bare one, down to a hem that stands off it
    if (IS(joint, 4.0) * IS(slot, 5.0) > 0.5) s_ = mix(mix(1.3, 1.4, smoothstep(0.87, 1.05, y)) * (1.0 - 0.16 * smoothstep(1.085, 1.13, y)), mix(0.86, 1.0, smoothstep(0.88, 0.99, y)), bare); else if (IS(joint, 2.0) > 0.5) s_ = mix(mix(1.55, 1.15, smoothstep(0.07, 0.42, y)) * (1.0 - 0.14 * smoothstep(0.475, 0.51, y)), 1.0, naked); else if (IS(joint, 1.0) > 0.5) s_ = slot > 5.5 ? mix(1.18, 1.0, naked) : mix(1.0 - 0.2 * smoothstep(0.55, 0.47, y), 1.0, shorts); else if (IS(joint, 3.0) > 0.5 && y < 1.25) s_ = mix(1.0 - 0.22 * smoothstep(1.17, 1.1, y), 1.0, bare);
    if ((IS(joint, 3.0) > 0.5 && y < 1.2 || IS(joint, 4.0) * IS(slot, 5.0) > 0.5 && y > 1.06) && bare < 0.5 || (joint > 0.5 && joint < 2.5 && y > 0.4 && y < 0.56) && naked < 0.5) { N.y *= 0.12; if (dot(N.xz, P.xz - c) < 0.0) N.xz = P.xz - c; } // one piece of cloth over elbow and knee
    P.xz = c + (P.xz - c) * s_; if (joint < 0.5 && slot > 1.5 && slot < 2.5) P.z += 0.017 * slim * (1.0 - child) * smoothstep(0.02, 0.08, position.z) * exp(-pow((y - 1.262) / 0.06, 2.0)); }
  bool arm = (joint > 2.5 && joint < 4.5) || IS(joint, 10.0) + IS(joint, 12.0) + IS(joint, 13.0) > 0.5, leg = (joint > 0.5 && joint < 2.5) || IS(joint, 11.0) > 0.5, head = joint < 0.5 && position.y > 1.475 || joint > 8.5 && joint < 9.5 || joint > 14.5;
  if (joint < 0.5 && !head) P.xz *= bulk * mix(1.0, mix(1.05, 0.87, smoothstep(0.95, 1.35, P.y)), slim) * vec2(1.0, belly);
  if (arm) P.x += sd * 0.17 * (bulk * mix(1.0, 0.88, slim) - 1.0);
  if (head) {
    float big = IS(slot, 1.0), cap = step(pick(38.0), 0.13) * (1.0 - hood) * (1.0 - child * 0.5), curls = step(0.8, pick(39.0)) * (1.0 - cap), bald = step(pick(40.0), 0.1 + 0.25 * old) * (1.0 - slim) * (1.0 - cap);
    vec3 c = vec3(0.0, 1.6, -0.01);
    if (joint < 0.5) P = c + (P - c) * (1.0 + big * (0.02 + 0.17 * curls * (1.0 - hood) + 0.13 * hood + 0.05 * pick(47.0) * (1.0 - cap) - 0.02 * cap - 0.1 * bald * (1.0 - hood)));
    if (big > 0.5 && cap + hood < 0.5) P.yz += vec2(0.03, 0.012) * pick(48.0) * smoothstep(0.0, 0.09, position.z) * (1.0 - curls); // swept up at the front
    if (big > 0.5 && joint < 0.5) P.xz *= 1.0 - 0.22 * curls * (1.0 - hood) * smoothstep(1.63, 1.54, position.y); // full hair comes back in at the neck
    if (big > 0.5 && hood > 0.5) P.y -= 0.05 * (1.0 - smoothstep(1.5, 1.6, position.y));
    if (IS(joint, 9.0) > 0.5 && slim * step(0.35, pick(12.0)) * (1.0 - hood) < 0.5) gone_ = 1.0;
    if (IS(joint, 15.0) > 0.5 && slim * step(pick(12.0), 0.35) * (1.0 - hood) < 0.5) gone_ = 1.0;
    if (IS(joint, 16.0) > 0.5 && cap < 0.5) gone_ = 1.0;
    if (IS(slot, 0.0) > 0.5 || IS(slot, 1.0) > 0.5) P.xz = vec2(P.x * (0.95 + 0.11 * pick(69.0)) + 0.05 * (pick(70.0) - 0.5) * (position.y - 1.6), P.z);
    P = mix(P, vec3(0.0, 1.48, 0.0) + (P - vec3(0.0, 1.48, 0.0)) * 1.3, child);
    float w = smoothstep(1.475, 1.53, position.y); bend(P, N, vec2(1.5, 0.0), (nod - 0.05 * old) * w); spin(P, N, gaze * 0.72 * w);
  }
  if (leg || joint > 13.5 && joint < 14.5) {
    int f = sd < 0.0 ? 0 : 1; vec3 A = ank[f]; vec2 to = vec2(A.z, pel - A.y); // forwards, down
    float fat = mix(1.0, bulk * mix(1.0, 1.05, slim), smoothstep(0.35, 0.94, position.y)); fat *= 1.0 - max(skirt, longCoat) * smoothstep(0.55, 0.8, position.y) * (0.16 + 0.35 * crouch); if (joint < 2.5) P.xz = vec2(sd * 0.088 * fat + (P.x - sd * 0.088) * fat, P.z * fat);
    float d = clamp(length(to), 0.2, 0.8435), hip = atan(to.x, to.y), drop = clamp((0.92 - position.y) / 0.85, 0.0, 1.0);
    if (joint > 13.5) bend(P, N, vec2(0.92, 0.0), hip);
    else if (joint > 10.5) { bend(P, N, vec2(0.07, 0.0), -roll[f]); spin(P, N, steered ? (f == 0 ? aLift.z : aLift.w) : sd * 0.1); P += vec3(0.0, A.y - 0.07 + 0.92 - pel, A.z); }
    else {
      float fold = PI - acos(clamp((0.3613 - d * d) / 0.3612, -1.0, 1.0)); hip += acos(clamp((0.0085 + d * d) / (0.86 * d), -1.0, 1.0));
      if (joint > 1.5) bend(P, N, vec2(0.49, 0.0), -fold);
      bend(P, N, vec2(0.92, 0.0), hip);
    }
    P.x += mix(0.0, A.x - hips.x - sd * 0.088, drop);
  } else if (arm) {
    float hold = step(0.0, sd) * max(brolly, phone), both = max(max(push, ride), max(max(sit, bench), jog)), mug = cup * step(sd, 0.0);
    float upper = mix(-0.42 * swing + 0.08 * coat, mix(0.35, 0.5, phone), hold), fore = mix(0.2 + 0.14 * amp + 0.16 * max(-swing, 0.0), mix(1.9, 1.75, phone), hold), inward = 0.2 + 0.45 * hold * phone, out_ = 0.05 + 0.04 * coat;
    upper = mix(upper, 0.12, mug); fore = mix(fore, 1.5, mug); inward = mix(inward, 0.35, mug);
    float wave = talk * max(0.0, sin(uTime * (0.9 + 0.5 * pick(24.0)) + aWho.x * 50.0)) * (0.6 + 0.4 * sin(uTime * 3.1 + sd)); // hands while talking
    upper += 0.25 * wave; fore += 1.0 * wave;
    if (leaning * (1.0 - phone) > 0.5) { upper = 0.3; fore = 1.55; inward = 1.15; }
    upper = mix(upper, push * 0.55 + ride * 0.9 + sit * 0.75 + bench * 0.55 - jog * 0.75 * swing, both); fore = mix(fore, push * 0.8 + ride * 0.42 + sit * 0.75 + bench * 0.95 + jog * 1.65, both); inward = mix(inward, 0.15 + 0.35 * bench, both);
    { float into = pocket * (1.0 - max(skirt, longCoat)) * (1.0 - hold) * (1.0 - mug) * step(pick(62.0) - 0.45, step(0.0, sd)); upper = mix(upper, -0.32, into); fore = mix(fore, 0.62, into); inward = mix(inward, 0.42, into); out_ = mix(out_, 0.17, into); }
    if (carry > 0.5) { upper = 0.42; fore = 1.12; inward = 0.1; }
    if (sit > 0.5) { upper = mix(mix(mix(upper, -0.72, back), 1.0, hug), 0.62, read); fore = mix(mix(mix(fore, 0.06, back), 0.75, hug), 1.35, read); inward = mix(mix(mix(inward, 0.0, back), 0.55, hug), 0.3, read); out_ += 0.12 * back; }
    if (lie > 0.5) { float f = step(0.35, way); upper = mix(0.0, 2.75, f); fore = mix(0.15, 2.35, f); inward = mix(0.0, 0.75, f); out_ = mix(0.12, 0.45, f); if (read > 0.5) { upper = 1.35; fore = 0.55; inward = 0.3; out_ = 0.05; } } // hands under the head, at the sides, or holding a book up
    if (limber > 0.5) { upper = mix(2.9, 1.25, down_); fore = 0.12; inward = 0.1; out_ = 0.04; }
    if (play > 0.5) { float r = step(sd, 0.0); upper = mix(0.25, mix(0.5, 1.45, reach_), r); fore = mix(0.5, mix(1.25, 0.2, reach_), r); inward = mix(0.1, mix(0.5, 0.0, reach_), r); upper = mix(upper, 1.2, down_ * r); fore = mix(fore, 0.1, down_ * r); }
    // Gestures: 1 film, 2 point, 3 wave, 4 clap, 5 duck, 6 hail a cab, 7 cheer, 8 keep off, 9 lean on a railing. Right hand is sd -1.
    float r = step(sd, 0.0), a = act, u2 = upper, f2 = fore, i2 = inward, o2 = out_;
    if (a > 0.5 && a < 1.5) { u2 = 1.15 + nod * 0.8; f2 = 0.95; i2 = 0.5; o2 = 0.0; }
    else if (a < 2.5) { u2 = mix(upper, 1.5 + nod, r); f2 = mix(fore, 0.06, r); i2 = mix(inward, 0.0, r); }
    else if (a < 3.5) { u2 = mix(upper, 2.5, r); f2 = mix(fore, 0.45, r); i2 = mix(inward, 0.0, r); o2 = mix(out_, 0.3 + 0.28 * sin(uTime * 9.0 + aWho.x * 40.0), r); }
    else if (a < 4.5) { u2 = 0.75; f2 = 1.15; i2 = 0.62 + 0.2 * sin(uTime * (17.0 + 5.0 * pick(41.0)) + aWho.x * 40.0); o2 = 0.0; }
    else if (a < 5.5) { u2 = 1.85; f2 = 2.1; i2 = 0.55; o2 = 0.1; }
    else if (a < 6.5) { u2 = mix(upper, 2.55 + 0.1 * sin(uTime * 4.0), r); f2 = mix(fore, 0.2, r); o2 = mix(out_, 0.35, r); }
    else if (a > 8.5) { u2 = 0.85; f2 = 1.05; i2 = 0.3; o2 = 0.06; }
    else if (a > 7.5) { u2 = mix(0.45, 1.3, r); f2 = mix(0.9, 0.3, r); i2 = 0.1; o2 = 0.12; }
    else { u2 = 2.75 + 0.22 * sin(uTime * 11.0 + aWho.x * 40.0); f2 = 0.3; i2 = 0.0; o2 = 0.35; }
    float m = act > 0.5 ? much : 0.0; upper = mix(upper, u2, m); fore = mix(fore, f2, m); inward = mix(inward, i2, m); out_ = mix(out_, o2, m);
    if (leash * sd > 0.5) { upper = 0.3; fore = 0.5; inward = 0.0; out_ = 0.05; }
    if (IS(joint, 12.0) > 0.5 && read > 0.5) P = vec3(0.12, 0.79, 0.05) + (P - vec3(0.175, 0.79, 0.04)) * vec3(3.4, 1.5, 2.0); // the phone's box is a book
    if (IS(joint, 10.0) > 0.5) bend(P, N, vec2(0.79, 0.02), -0.93 * (upper + fore)); // a bag hangs straight down
    if (IS(joint, 3.0) + IS(joint, 4.0) > 0.5) { vec3 o = P; bend(o, N, vec2(0.0), (3.5 - joint) * fore * smoothstep(0.1, 0.0, abs(position.y - 1.11))); } // both sleeves meet at the elbow with one normal, or the light shows a seam
    if (joint > 3.5) { P.x -= sd * 0.182; bend(P, N, vec2(1.11, 0.0), fore); spin(P, N, -sd * inward); P.x += sd * 0.182; }
    bend(P, N, vec2(1.39, 0.0), upper);
    vec2 s_ = vec2(sd * 0.155, 1.385), q_ = P.xy - s_; float c_ = cos(out_), n_ = sin(out_) * sd; P.xy = s_ + vec2(q_.x * c_ - q_.y * n_, q_.y * c_ + q_.x * n_); N.xy = vec2(N.x * c_ - N.y * n_, N.y * c_ + N.x * n_);
    if (IS(joint, 10.0) > 0.5 && (pick(25.0) > 0.22 || both + talk + mug + play > 0.5 || much > 0.01)) gone_ = 1.0;
    if (IS(joint, 12.0) > 0.5 && phone + read < 0.5 && (IS(act, 1.0) < 0.5 || much < 0.3)) gone_ = 1.0;
    if (IS(joint, 13.0) > 0.5 && mug * (1.0 - step(0.3, much)) < 0.5) gone_ = 1.0;
  } else if (joint > 4.5 && joint < 5.5) {
    vec2 kn; for (int f = 0; f < 2; f++) { vec2 to = vec2(ank[f].z, pel - ank[f].y); float d = clamp(length(to), 0.2, 0.8435); kn[f] = atan(to.x, to.y) + acos(clamp((0.0085 + d * d) / (0.86 * d), -1.0, 1.0)); }
    vec2 lean_ = cos(kn);
    float down = max(0.92 - position.y, 0.0); kn = clamp(tan(kn) * down, -0.43 * abs(sin(kn)), 0.43 * abs(sin(kn))); float kz = mix(kn.x, kn.y, smoothstep(-0.06, 0.06, position.x)), mid = smoothstep(0.1, 0.04, abs(position.x));
    kz = mix(kz, position.z > 0.0 ? max(kn.x, kn.y) : min(kn.x, kn.y), mid); P.xz *= bulk; // the cloth is pushed out by whichever thigh is under it
    P.z = P.z > 0.0 ? max(P.z, kz + 0.1 * bulk / max(min(lean_.x, lean_.y), 0.6 - 0.3 * crouch) + 0.05 * crouch) : min(P.z, kz - 0.085 * bulk);
    if (longCoat + skirt < 0.5) gone_ = 1.0;
  } else if (joint > 5.5 && joint < 6.5) {
    if (brolly < 0.01) gone_ = 1.0;
    if (position.y > 1.5 && position.y < 2.05 + step(0.05, length(position.xz - vec2(0.185, 0.27)))) { vec2 o = P.xz - vec2(0.185, 0.27); float r = length(o); P.xz = vec2(0.185, 0.27) + o * mix(0.09, 1.0, brolly); P.y -= (1.0 - brolly) * r * 0.9; }
    P.y -= 0.35 * (1.0 - brolly);
  } else if (joint > 6.5 && joint < 7.5) { P.x *= girth; if (pick(11.0) > 0.3 || still > 0.5) gone_ = 1.0; }
  else if (joint > 7.5 && joint < 8.5) { P.z -= 0.04 * coat; if (pick(11.0) < 0.78 || jog > 0.5) gone_ = 1.0; }
  if (!leg && joint < 13.5 || joint > 14.5) { // everything above the hips
    float w = arm || head ? 1.0 : smoothstep(0.95, 1.38, position.y);
    spin(P, N, w * (0.28 * gaze + 0.09 * amp * cos(ph + 2.8)));
    if (IS(joint, 5.0) < 0.5) bend(P, N, vec2(0.92, 0.0), -0.5 * ride - 0.12 * jog * amp + 0.12 * sit + 0.38 * back - 0.4 * hug - 0.14 * read * sit - 1.15 * down_ + 0.06 * limber + 0.05 * bench + 0.09 * leaning - 0.24 * IS(act, 9.0) * much - 0.55 * crouch - 0.05 * uRain * amp - 0.12 * old * (1.0 - bench) - 0.03 * amp);
    P.xz += hips.xz * vec2(1.0 + 0.35 * w, 1.0); // hips one way, shoulders back over them
    if (!steered) P.x += 0.012 * sin(ph) * amp + 0.008 * sin(uTime * 0.9 + aWho.x * 40.0) * (1.0 - amp) * P.y;
    P.y += 0.004 * w * sin(uTime * 1.5 + aWho.x * 40.0); // breathing
  } else P.xz += hips.xz;
  P.y += pel - 0.92;
  if (lie > 0.5) { bend(P, N, vec2(0.0), 0.5 * PI); P += vec3(0.0, 0.13, 0.85); } // on their back
  if (gone_ > 0.5) P = vec3(0.0, 1.0, 0.0);
  P *= H;
${SET_DOWN}
  { vec3 way_ = (modelViewMatrix * vec4(mix(aSeg.x, aSeg.z, k), mix(aHow.x, aHow.y, k) + 0.9 * H, mix(aSeg.y, aSeg.w, k), 1.0)).xyz; if (length(way_) < 1.05) P = vec3(0.0, -99.0, 0.0); } // never a head filling the screen: the whole person goes, not half of the dots

  vec3 tone = 0.82 + 0.36 * vec3(pick(42.0), pick(43.0), pick(44.0)); // so that no two match
  vec3 skin = SKIN[int(pick(13.0) * 6.99)], shirt = mix(TOPS[int(pick(14.0) * 11.99)], TOPS[int(pick(63.0) * 11.99)], 0.55 * pick(64.0) * pick(64.0)) * tone, top = mix(shirt, mix(COATS[int(pick(15.0) * 7.99)], COATS[int(pick(65.0) * 7.99)], 0.5 * pick(66.0)) * tone, coat);
  vec3 legs = mix(LEGS[int(pick(16.0) * 6.99)], LEGS[int(pick(67.0) * 6.99)], 0.5 * pick(68.0)) * tone.zxy, hair = old > 0.5 ? vec3(0.42, 0.41, 0.40) * (0.6 + 0.4 * pick(17.0)) : HAIR[int(pow(pick(17.0), 1.9) * 5.99)];
  vec3 own = hair; bool hat = pick(18.0) < 0.75 * uSeason.w * coat, cap2 = pick(38.0) < 0.13;
  if (hat || cap2) hair = TOPS[int(pick(19.0) * 11.99)] * 0.7;  // knitted hat, or a cap
  if (hood > 0.5) hair = top * 0.93; else if (!cap2 && !hat && slim < 0.5 && pick(40.0) < 0.1 + 0.25 * old && joint < 0.5) { hair = skin; own = skin * 0.6; }
  vCol = slot < 0.5 ? skin : slot < 1.5 ? hair : slot < 2.5 ? top : slot < 3.5 ? (skirt > 0.5 ? mix(legs, skin, bare) : legs)
    : slot < 4.5 ? mix(vec3(0.02), vec3(0.55), step(0.7, pick(20.0))) : slot < 5.5 ? mix(top, skin, bare)
    : slot < 6.5 ? mix(legs, skin, max(shorts, skirt * bare)) : slot < 7.5 ? (coat > 0.5 ? top * 0.93 : top * 0.8)
    : slot < 8.5 ? mix(vec3(0.03, 0.028, 0.026), vec3(0.22, 0.11, 0.05), step(0.5, pick(21.0)))
    : slot < 9.5 ? (pick(22.0) < 0.62 ? vec3(0.014) : TOPS[int(pick(23.0) * 11.99)] * 0.8) : slot < 10.5 ? vec3(0.015) : vec3(0.62, 0.58, 0.52);
  if (IS(joint, 12.0) > 0.5 && read > 0.5) vCol = TOPS[int(pick(52.0) * 11.99)] * 0.8; // a book cover
  vRest = position; vAlt = slot < 0.5 ? own * 0.85 : coat > 0.5 ? shirt : top * 0.35;
  vTag = vec4(slot, IS(slot, 1.0) > 0.5 && (hat || cap2 || hood > 0.5) ? 2.0 : coat, slot > 4.5 && slot < 5.5 && bare > 0.5 || slot > 5.5 && slot < 6.5 && max(shorts, skirt * bare) > 0.5 ? 9.0 : pick(45.0), pick(46.0) * (slim > 0.5 ? 1.0 : -1.0));
  vCol = mix(vCol * (1.0 - 0.3 * uRain * step(0.5, slot)), vec3(0.75), 0.55 * uSnowfall * smoothstep(0.65, 0.95, N.y) * step(0.5, slot)); // wet cloth, snow on shoulders
  vCol *= mix(0.72, 1.0, smoothstep(0.0, 1.2, position.y));
  vGlow = vCol * ${LAMP} * uNight * 0.42;`.replaceAll('TAU_', TAU.toFixed(6));

// Drawn on, from the resting position of each point: faces, buttons, belts, stripes, soles, folds. Fades out with distance.
const PEOPLE_FRAG = `
  vec3 q = vRest; float slot = floor(vTag.x + 0.5), px = max(length(fwidth(vRest)), 1e-5), near = 1.0 - smoothstep(0.006, 0.02, px); vec3 C = vCol;
  if (near > 0.01) {
    if (slot < 0.5 && q.y > 1.48 && q.z > 0.02) {
      vec2 e = vec2(abs(q.x) - 0.031, q.y - 1.612 - 0.0022 * sign(q.x) * sin(vTag.w * 40.0)); float lid = step(0.975, fract(uTime * 0.21 + vTag.w * 9.0));
      C *= 1.0 - 0.32 * exp(-dot(e * vec2(38.0, 60.0), e * vec2(38.0, 60.0)));
      C = mix(C, C * vec3(1.12, 0.82, 0.8), 0.45 * exp(-dot(vec2(abs(q.x) - 0.045, q.y - 1.575) * 45.0, vec2(abs(q.x) - 0.045, q.y - 1.575) * 45.0)));
      { float strand = noise2(vec2(atan(q.x, q.z) * 40.0, q.y * 24.0)), edge = min(1.668 - 0.25 * max(abs(q.x) - 0.045, 0.0) * 8.0, 1.75) - 0.016 * strand; C = mix(C, vAlt, 0.9 * smoothstep(edge - 0.006, edge + 0.006, q.y)); } // hairline
      if (vTag.w < 0.0) C *= 1.0 - 0.3 * step(0.35, -vTag.w) * smoothstep(1.575, 1.55, q.y);
      float a = 1.0 - smoothstep(1.0 - px * 60.0, 1.0 + px * 60.0, length(e / vec2(0.0148, 0.0064 * (1.0 - lid) + 0.0008)));
      C = mix(C, mix(vec3(0.36, 0.34, 0.32), vec3(0.025, 0.016, 0.012), 1.0 - smoothstep(0.8, 1.2, length((e - vec2(0.0, 0.0004)) / 0.0058))) * (1.0 - lid), a);
      C = mix(C, vAlt, 0.85 * (1.0 - smoothstep(0.0025, 0.0025 + px, abs(e.y - 0.0205 + 0.18 * abs(e.x)))) * (1.0 - smoothstep(0.015, 0.019, abs(e.x))));
      C *= 1.0 - 0.6 * (1.0 - smoothstep(0.001, 0.001 + px, abs(e.y - 0.0056 + 26.0 * e.x * e.x))) * step(abs(e.x), 0.014); // upper lid
      vec2 m = vec2(q.x, q.y - 1.553 - 3.0 * q.x * q.x); float lips = 1.0 - smoothstep(0.8, 1.25, length(m / vec2(0.023, 0.0068)));
      C = mix(C, C * vec3(0.95, 0.52, 0.5), lips); C *= 1.0 - 0.55 * (1.0 - smoothstep(0.0008, 0.0012 + px, abs(m.y))) * step(abs(m.x), 0.021);
    } else if (slot > 0.5 && slot < 1.5) C *= vTag.y > 1.5 ? 0.9 + 0.2 * near * step(0.5, fract(atan(q.x, 1.7 - q.y) * 12.0)) : 0.55 + 0.9 * mix(0.5, noise2(vec2(atan(q.x, 1.7 - q.y) * 34.0, q.z * 26.0)), near);
    else if ((slot > 1.5 && slot < 2.5) || (slot > 4.5 && slot < 5.5 && vTag.z < 8.0) || slot > 6.5 && slot < 7.5) {
      bool body = abs(q.x) < 0.17 && q.z > 0.0 && slot < 2.5;
      if (vTag.y < 0.5) { // shirts: stripes, checks or plain
        if (vTag.z < 0.16) C = mix(C, vAlt, step(0.5, fract(q.y * 21.0)) * 0.8 * near);
        else if (vTag.z < 0.26) C = mix(C, vAlt, 0.4 * near * (step(0.6, fract(q.y * 15.0)) + step(0.6, fract((abs(q.x) > 0.17 ? q.z : q.x) * 15.0))));
        if (body && vTag.z > 0.6) { C *= 1.0 - 0.4 * near * (1.0 - smoothstep(0.0015, 0.0015 + px, abs(q.x - 0.012))); C = mix(C, vec3(0.6), near * (1.0 - smoothstep(0.006, 0.006 + px, length(vec2(q.x, (fract(q.y * 10.0) - 0.5) * 0.1))))); }
      } else if (body || slot > 6.5 && q.z > 0.0) { // coats: open collar, front edge, pockets
        float v_ = (q.y - 1.2) * 0.42 - abs(q.x); C = mix(C, vAlt, near * smoothstep(0.0, px, v_)); C *= 1.0 - 0.45 * near * (1.0 - smoothstep(0.003, 0.003 + px, abs(v_)));
        if (q.y < 1.2) C *= 1.0 - 0.55 * near * (1.0 - smoothstep(0.002, 0.002 + px, abs(q.x)));
        C *= 1.0 - 0.4 * near * (1.0 - smoothstep(0.002, 0.002 + px, abs(q.y - 1.03 - 0.25 * (abs(q.x) - 0.1)))) * step(abs(abs(q.x) - 0.105), 0.035);
      }
      if (slot < 2.5) C *= 0.75 + 0.25 * smoothstep(0.94, 0.97, q.y);
    } else if (slot > 2.5 && slot < 3.5 || slot > 5.5 && slot < 6.5 && vTag.z < 8.0) {
      if (q.y > 0.97) C = mix(C, vec3(0.03, 0.02, 0.015), near); // belt
      C *= 1.0 - 0.3 * near * (1.0 - smoothstep(0.0015, 0.0015 + px, abs(q.z))) ; C *= 1.0 + 0.2 * exp(-abs(q.y - 0.5) * 12.0) * step(0.0, q.z);
    } else if (slot > 3.5 && slot < 4.5) C = mix(C, vTag.z < 0.5 ? vec3(0.5) : vec3(0.012), near * step(q.y, 0.024));
  }
  bool cloth = slot > 1.5 && slot < 7.5 && (slot < 3.5 || slot > 4.5) && vTag.z < 8.0; vec3 fold = vec3(0.5, 0.0, 0.0); float deep = 0.0;
  if (cloth && near > 0.01) { // folds: deeper at the waist, elbows, knees and ankles, dark in their hollows
    deep = 0.45 + exp(-abs(q.y - 0.98) * 9.0) + 1.2 * exp(-abs(q.y - 1.11) * 14.0) * step(0.17, abs(q.x)) + exp(-abs(q.y - 0.49) * 11.0) + 0.7 * exp(-abs(q.y - 0.12) * 14.0) + 0.6 * exp(-abs(q.y - 1.36) * 14.0);
    vec2 a = vec2((q.x + q.z) * 9.0 + vTag.z * 40.0, q.y * 20.0 - q.x * 9.0 - q.z * 14.0 + 5.0 * noise2(q.xy * 6.0 + vTag.z * 9.0)); fold = noiseSlope2(a + 0.8 * noise2(a * 0.5)); C *= 1.0 + near * min(deep, 1.6) * 0.42 * (fold.x - 0.5);
    float yarn = detailFade(px, 260.0); if (yarn > 0.0) C *= 1.0 + 0.10 * yarn * sin(q.y * 1600.0) * sin((q.x + q.z) * 1600.0);
  }
  // what the body itself keeps the sky from: the inside of legs and arms, under the hem, under the chin
  if (slot > 2.5 && slot < 3.5 || slot > 5.5 && slot < 6.5) C *= mix(1.0, 0.62, smoothstep(0.10, 0.0, abs(q.x)) * smoothstep(0.25, 0.85, q.y)) * mix(1.0, 0.75, smoothstep(0.88, 0.94, q.y));
  else if (slot > 1.5 && slot < 2.5) C *= mix(1.0, 0.72, smoothstep(0.125, 0.165, abs(q.x)) * smoothstep(1.36, 1.24, q.y)) * mix(1.0, 0.8, smoothstep(1.42, 1.47, q.y));
  else if (slot < 0.5) C *= mix(1.0, 0.6, smoothstep(1.53, 1.49, q.y) * smoothstep(1.40, 1.45, q.y));
  diffuseColor.rgb = max(C, 0.0);`;
const PEOPLE_NORMAL = `#include <normal_fragment_maps>
  if (deep > 0.0) normal = normalize(normal + near * 0.26 * min(deep, 1.6) * vec3(fold.yz, 0.0));`;

// Light under the skin, the cheap way: where the sun only grazes a face or a bare arm it fades out through red. Only where the sun does arrive, as nobody here knows who else stands in the shade.
const PEOPLE_SKIN = `if (uSkinSoft * near > 0.01 && (slot < 0.5 || vTag.z > 8.0)) {
    float nl = max(dot(geometryNormal, directLight.direction), 0.0);
    reflectedLight.directDiffuse += uSkinSoft * near * nl * (1.0 - nl) * vec3(0.55, 0.10, -0.02) * directLight.color * BRDF_Lambert(material.diffuseColor);
  } else if (deep > 0.0) { float rim = 1.0 - max(dot(geometryNormal, geometryViewDir), 0.0); reflectedLight.indirectDiffuse *= 1.0 + 0.9 * near * rim * rim * rim; reflectedLight.directDiffuse *= 1.0 + 0.7 * near * rim * rim * rim; } // fibres that stand off the cloth catch light at its edge
  if (slot > 0.5 && slot < 1.5 && vTag.y < 1.5 && near > 0.01) { // light runs across the strands of hair in two bands
    vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), T = normalize(up - geometryNormal * dot(up, geometryNormal) + 0.35 * (noise2(vec2(atan(vRest.x, 1.7 - vRest.y) * 40.0, vRest.z * 14.0)) - 0.5) * geometryNormal), Hh = normalize(directLight.direction + geometryViewDir);
    float a = dot(T, Hh), b = max(1.0 - a * a, 0.0), lit_ = max(dot(geometryNormal, directLight.direction), 0.0); reflectedLight.directSpecular += near * lit_ * directLight.color * (0.05 * pow(b, 60.0) + material.diffuseColor * 0.45 * pow(b, 14.0));
  }
  #include <lights_fragment_end>`;

// Dogs, prams and bicycles, moving with the person who has them. aPart: kind and joint x10, side, slot.
// Dogs. part: 0 body and neck, 1 upper leg, 2 lower leg, 3 paw, 4 tail, 5 lead, 6 skull, 7 ear, 8 collar, 9 muzzle.
// Shaped 0.56 m at the shoulder; the breed stretches that: 0 retriever, 1 shepherd, 2 terrier, 3 curly, 4 long and low.
const PROP_DECL = PEOPLE_DECL.slice(0, PEOPLE_DECL.indexOf('const vec3 SKIN')) + `varying vec3 vRest, vAlt; varying vec4 vTag;
float breed() { return floor(pick(30.0) * 4.999); }
#define OF(a, b, c, d, e) (B < 0.5 ? a : B < 1.5 ? b : B < 2.5 ? c : B < 3.5 ? d : e)
void dog(inout vec3 P, inout vec3 N, vec3 q, float part, float sd, float ph, float amp, float H) {
  float B = breed(), big = OF(1.0, 1.08, 0.62, 0.86, 0.74) * (0.94 + 0.12 * pick(53.0)), legs = OF(1.0, 1.06, 0.86, 1.05, 0.5), long_ = OF(1.0, 1.06, 0.86, 0.9, 1.22), fur = OF(1.0, 1.06, 1.08, 1.2, 1.0);
  float snout = OF(1.0, 1.15, 0.8, 0.9, 1.05), up = OF(0.0, 1.0, 1.0, 0.0, 1.0), high = OF(0.35, 0.0, 1.0, 0.75, 0.2), brush = OF(1.3, 1.9, 1.0, 1.7, 1.2);
  float walk = min(amp, 1.0), beats = B == 2.0 || B == 4.0 ? 4.0 : 2.0, fast = step(0.5, pick(54.0)) * walk, low = 0.42 * (legs - 1.0); // whole cycles for one of the owner's, so that paws stay put; half of them trot
  float rests = (1.0 - smoothstep(0.02, 0.3, amp)) * step(0.45, pick(55.0)), sink = -0.25 * legs * rests; // sits down when the owner stops
  float hop = walk * (0.008 + 0.014 * fast) * cos(2.0 * beats * ph), look = 0.45 * sin(uTime * 0.5 + aWho.x * 40.0) * (1.0 - 0.6 * walk);
  if (part > 0.5 && part < 3.5) {
    bool hind = q.z < 0.0; float at = fract(ph * beats / 6.2831853 + (hind ? 0.0 : mix(0.25, 0.5, fast)) + (sd > 0.0 ? 0.5 : 0.0)), duty = mix(0.64, 0.5, fast), u = max(at - duty, 0.0) / (1.0 - duty);
    float L = 1.47 * H / beats / big, foot = walk * L * (duty * 0.5 - at + u * u * (3.0 - 2.0 * u)), lift = walk * 0.07 * sin(3.14159 * u), root = (hind ? -0.21 : 0.19) * long_, bone = 0.225 * legs;
    if (hind) foot += 0.16 * rests;
    vec2 to = vec2(foot, 0.42 * legs + (hind ? sink : 0.0) + hop - lift - 0.012); float d = clamp(length(to), 0.05, 2.0 * bone * 0.995), aim = atan(to.x, to.y), fold = acos(d / (2.0 * bone));
    float turn = part < 1.5 ? aim - fold : aim + fold, down = part < 1.5 ? (0.44 - q.y) * legs : (0.225 - q.y) * legs, fwd = q.z - (hind ? -0.21 : 0.19), c = cos(turn), s = sin(turn);
    vec2 from = vec2(root, 0.432 * legs + (hind ? sink : 0.0) + hop) + (part < 1.5 ? vec2(0.0) : vec2(sin(aim - fold), -cos(aim - fold)) * bone);
    if (part > 2.5) P = vec3(q.x, q.y + lift, q.z - (hind ? -0.21 : 0.19) + root + foot);
    else { P.z = from.x + down * s + fwd * c; P.y = from.y - down * c + fwd * s; N.yz = vec2(N.y * c + N.z * s, N.z * c - N.y * s); if (hind && part < 1.5) P.z += 0.02; }
    P.x = sd * 0.078 + (q.x - sd * 0.078) * mix(1.0, fur, 0.7);
  } else if (part > 4.5 && part < 5.5) { // from the hand, slack, to the collar
    vec3 hand = vec3(0.205, 0.885, 0.32) * H, neck = vec3(0.42, (0.635 + low + hop) * big, 0.85 + (0.19 * long_ + 0.02) * big); float k = q.y;
    P = mix(hand, neck, k) + vec3(q.x, -0.95 * k * (1.0 - k) * (1.0 - k) * (0.5 + 0.5 * pick(56.0)), q.z); return;
  } else {
    if (part < 0.5 || part > 7.5 && part < 8.5) { float neckish = part > 7.5 ? 1.0 : smoothstep(0.2, 0.28, q.z); P.xy = vec2(q.x * fur, 0.45 + (q.y - 0.45) * mix(fur, 1.0, neckish)); P.z = q.z + clamp(q.z, -0.21, 0.19) * (long_ - 1.0); }
    else if (part < 4.5) { // tail: a root and a curve
      float u = -q.z / 0.32, wag = (0.5 + 0.5 * sin(uTime * 0.37 + aWho.x * 60.0)) * (1.0 + 0.8 * (1.0 - walk)); float thick = brush * (0.6 + 1.1 * u * (1.6 - u));
      P = vec3(q.x * thick + 0.13 * u * u * wag * sin(uTime * 10.0 + aWho.x * 30.0), 0.5 + q.y * thick + mix(-0.2 * u * u - 0.05 * u, 0.26 * u, high), -0.27 * long_ - 0.02 - 0.3 * mix(u, u * (1.0 - 0.62 * u), high));
    } else {
      vec3 c = vec3(0.0, 0.655, 0.33);
      if (part > 6.5 && part < 7.5 && up < 0.5) { vec3 e = P - vec3(sd * 0.044, 0.7, 0.315); P = vec3(sd * 0.054 + e.z * 0.7, 0.692 - e.y * 1.05, 0.31 + e.x * 1.15); P.x += sd * (0.692 - P.y) * (0.24 + 0.12 * sin(2.0 * beats * ph) * walk); N = vec3(N.z, -N.y, N.x); } // hanging
      if (part > 8.5) P.z = 0.4 + (q.z - 0.4) * snout;
      P = c + (P - c) * OF(1.0, 1.0, 1.22, 1.08, 1.12) * (part > 5.5 && part < 6.5 ? mix(1.0, fur, 0.8) : 1.0);
      P -= vec3(0.0, 0.62, 0.27); spin(P, N, look); P += vec3(0.0, 0.62 - 0.014 * walk * cos(beats * ph), 0.27 + 0.19 * (long_ - 1.0));
    }
    if (rests > 0.0) { float z = 0.19 * long_; P.y -= 0.42; bend(P, N, vec2(0.0, z), (part > 5.5 && part != 8.0 ? 0.0 : 0.62) * rests); if (part > 5.5 && part != 8.0) P += vec3(0.0, 0.035, -0.15) * rests; P.y += 0.42; }
    P.y += low + hop;
  }
  P = P * big + vec3(0.42, 0.0, 0.85);
}
vec3 coat(vec3 q, float part) { // where the colours lie
  float B = breed(), c = pick(31.0), spots = sin(q.x * 31.0 + c * 40.0) + sin(q.z * 17.0 + c * 90.0) + sin(q.y * 23.0 + q.z * 9.0);
  if (B < 0.5) return c < 0.4 ? vec3(0.55, 0.36, 0.17) : c < 0.75 ? vec3(0.02, 0.018, 0.018) : vec3(0.13, 0.055, 0.028);
  if (B < 1.5) { float dark = part < 0.5 ? smoothstep(0.42, 0.5, q.y) * step(q.z, 0.3) : part == 4.0 || part == 7.0 || part == 9.0 ? 1.0 : 0.0; return mix(vec3(0.36, 0.2, 0.085), vec3(0.025, 0.02, 0.018), dark); }
  if (B < 2.5) return spots > 0.55 || part == 7.0 ? mix(vec3(0.03), vec3(0.3, 0.14, 0.05), step(0.5, c)) : vec3(0.68, 0.65, 0.6);
  if (B < 3.5) return (c < 0.45 ? vec3(0.62, 0.46, 0.3) : c < 0.75 ? vec3(0.7, 0.66, 0.6) : vec3(0.05, 0.043, 0.04)) * (0.85 + 0.12 * spots);
  return part == 3.0 || part == 9.0 || part == 2.0 || part < 0.5 && (q.y < 0.41 || q.z > 0.27 && q.y < 0.56) ? vec3(0.68, 0.65, 0.6) : vec3(0.5, 0.25, 0.085);
}`;
const PROP_BODY = `${MOVE}
  float kind = floor(joint / 10.0 + 0.01), part = joint - kind * 10.0; bool rug2 = kind > 4.5 && kind < 5.5 && abs(aHow.w - 6.0) < 0.5;
  if (abs(kind - aHow.w) > 0.5 && !rug2) P = vec3(0.0, 0.3, 0.0);
  else if (kind < 1.5) dog(P, N, position, part, sd, ph, amp, H);
  else if (kind < 2.5) P.z += 1.04;
  else if (kind > 6.5) { // thrown to the other and back, see PLAY
    vec4 b = toss(aHow.w); float s = uTime * (1.0 - step(b.y, 0.11)) * 30.0;
    P.xz = vec2(P.x * cos(s) - P.z * sin(s), P.x * sin(s) + P.z * cos(s)); P += vec3(mix(-0.2, 0.2, b.x) + 2.4 * (fract(aHow.w) - 0.2) * b.x * (1.0 - b.x), b.y, mix(0.5, 8.5, b.x));
  } else if (kind > 4.5) P.z += rug2 ? 0.75 : 0.0;
  else if (kind > 3.5) P.y *= H;
  else if (part > 0.5) { float a = -ph * H / 1.4530, c = cos(a), sn = sin(a), hub = sd * 0.53; P.y -= 0.34; P.z -= hub; P.yz = vec2(P.y * c + P.z * sn, P.z * c - P.y * sn) + vec2(0.34, hub); }
${SET_DOWN}
  vec3 paintC = pick(32.0) < 0.4 ? vec3(0.03, 0.035, 0.05) : pick(32.0) < 0.6 ? vec3(0.32, 0.05, 0.04) : pick(32.0) < 0.8 ? vec3(0.07, 0.17, 0.20) : vec3(0.35, 0.34, 0.31);
  vec3 rugA = pick(33.0) < 0.3 ? vec3(0.42, 0.05, 0.05) : pick(33.0) < 0.55 ? vec3(0.06, 0.14, 0.30) : pick(33.0) < 0.8 ? vec3(0.55, 0.42, 0.18) : vec3(0.10, 0.24, 0.16), rugB = pick(33.5) < 0.5 ? vec3(0.62, 0.58, 0.50) : rugA * 0.45;
  vRest = position; vAlt = vec3(0.0); vTag = vec4(slot + 10.0 * step(1.5, kind), breed(), 0.0, 0.0);
  vCol = slot < 0.5 ? coat(position, part) * (part == 7.0 ? 0.72 : 1.0) : slot > 7.5 ? (pick(57.0) < 0.4 ? vec3(0.45, 0.03, 0.03) : pick(57.0) < 0.7 ? vec3(0.03, 0.1, 0.35) : vec3(0.05)) : slot < 1.5 ? paintC : slot < 2.5 ? vec3(0.02) : slot < 3.5 ? vec3(0.36, 0.23, 0.12) : slot < 4.5 ? rugA : slot < 5.5 ? rugB : slot < 6.5 ? vec3(0.8, 0.22, 0.05) : vec3(0.5, 0.42, 0.28);
  vGlow = vCol * ${LAMP} * uNight * 0.42;`;

const FUR = `diffuseColor.rgb = max(vCol, 0.0);
  float hair = vTag.x < 0.5 ? 1.0 - smoothstep(0.0015, 0.006, length(fwidth(vRest))) : 0.0, curls = step(abs(vTag.y - 3.0), 0.5); vec2 strand = mix(vec2(vRest.y * 420.0 + vRest.x * 300.0, vRest.z * 90.0), vec2(vRest.y + vRest.x, vRest.z) * 110.0, curls);
  if (hair > 0.01) diffuseColor.rgb *= 1.0 + hair * (0.5 * noise2(strand) - 0.25);`;
const FUR_NORMAL = `#include <normal_fragment_maps>
  if (hair > 0.01) normal = normalize(normal + hair * mix(0.12, 0.28, curls) * vec3(noiseSlope2(strand).yz, 0.0));`;



// Lit material and matching shadow material. body edits P and N (position, normal) and sets vCol, vGlow.
function shaded(ctx, name, decl, body, params, frag = 'diffuseColor.rgb = max(vCol, 0.0);', normal = '') {
  const { THREE } = ctx;
  const mat = new THREE.MeshStandardMaterial(params), depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, CROWD);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + decl)
      .replace('#include <beginnormal_vertex>', `vec3 P = position, N = normal;\n{${body}}\nvec3 objectNormal = N;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = P;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCol, vGlow;' + (normal ? `uniform float uTime; varying vec3 vRest, vAlt; varying vec4 vTag;\n${ctx.noiseGLSL}` : ''))
      .replace('#include <color_fragment>', frag).replace('#include <normal_fragment_maps>', normal || '#include <normal_fragment_maps>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += clamp(vGlow, 0.0, 20.0)' + (normal ? ' * diffuseColor.rgb / max(vCol, vec3(1e-3)) * mix(0.7, 1.5, smoothstep(-0.5, 1.0, dot(normal, normalize((viewMatrix * vec4(0.45, 1.0, 0.3, 0.0)).xyz))));' : ';')); // lamplight on people shows what is painted on them: faces, buttons, stripes
  };
  if (name === 'people') { const crowd = mat.onBeforeCompile, on = ctx.skinLight ??= { value: ctx.quality ? 1 : 0 }; mat.onBeforeCompile = s => { crowd(s); s.uniforms.uSkinSoft = on; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSkinSoft;').replace('#include <lights_fragment_end>', PEOPLE_SKIN); }; }
  mat.customProgramCacheKey = () => 'street-' + name;
  depth.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, CROWD);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + decl)
      .replace('#include <begin_vertex>', `vec3 P = position, N = normal;\n{${body}}\nvec3 transformed = P;`);
  };
  depth.customProgramCacheKey = () => 'street-depth-' + name;
  return { mat, depth };
}

// ---------------------------------------------------------------- Shapes

// Collects small primitives into one geometry; every vertex carries aPart.
function kit(THREE) {
  const pos = [], nor = [], part = [], index = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const V = a => new THREE.Vector3(...a);
  const K = {
    add(g, p, at = [0, 0, 0], scale = [1, 1, 1], rot = [0, 0, 0]) {
      g.applyMatrix4(m.compose(V(at), q.setFromEuler(e.set(...rot)), V(scale)));
      const base = pos.length / 3, n = g.attributes.position.count;
      pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
      for (let i = 0; i < n; i++) part.push(...p);
      for (const i of g.index.array) index.push(base + i);
      return K;
    },
    ball: (p, at, scale, w = 7, h = 5) => K.add(new THREE.SphereGeometry(1, w, h), p, at, scale),
    tube: (p, r0, y0, r1, y1, n, at = [0, 0, 0]) => K.add(new THREE.CylinderGeometry(r1, r0, y1 - y0, n, 1, true), p, [at[0], at[1] + (y0 + y1) / 2, at[2]]),
    tubeAt: (p, r0, r1, h, n, at, rot) => K.add(new THREE.CylinderGeometry(r1, r0, h, n, 1, true), p, at, [1, 1, 1], rot),
    cone: (p, r, h, n, at, scale) => K.add(new THREE.ConeGeometry(r, h, n, 2, true), p, at, scale),
    box: (p, at, size, rot) => K.add(new THREE.BoxGeometry(1, 1, 1), p, at, size, rot),
    pad: (p, at, scale, close) => { // a stuffed box
      const g = new THREE.SphereGeometry(1, close ? 12 : 8, close ? 8 : 6), a = g.attributes.position; for (let i = 0; i < a.array.length; i++) a.array[i] = Math.sign(a.array[i]) * Math.abs(a.array[i]) ** 0.45;
      g.computeVertexNormals(); return K.add(g, p, at, scale);
    },
    lathe: (p, prof, n, scale) => K.add(new THREE.LatheGeometry(prof.map(a => new THREE.Vector2(...a)).reverse(), n), p, [0, 0, 0], scale),
    size: () => index.length,
    done(g = new THREE.BufferGeometry()) {
      g.userData.dry = K.dry;
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 3));
      return g.setIndex(index);
    },
  };
  return K;
}

function dog(K, fine) { // fine: for the few that are close
  const n = fine ? 12 : 6, m = fine ? 9 : 4, V = (...a) => a;
  // Deep chest, narrow waist, rump, neck
  K.ball([10, 0, 0], V(0, 0.445, 0.13), V(0.098, 0.135, 0.17), n, m).ball([10, 0, 0], V(0, 0.47, -0.05), V(0.076, 0.085, 0.2), n, m).ball([10, 0, 0], V(0, 0.455, -0.2), V(0.086, 0.1, 0.12), n, m);
  K.tubeAt([10, 0, 0], 0.088, 0.058, 0.23, fine ? 10 : 5, [0, 0.56, 0.255], [0.6, 0, 0]);
  if (fine) K.tubeAt([18, 0, 8], 0.079, 0.075, 0.026, 12, [0, 0.585, 0.272], [0.6, 0, 0]);
  // Skull, muzzle, nose, eyes, ears
  K.ball([16, 0, 0], V(0, 0.655, 0.33), V(0.066, 0.063, 0.08), n, m).ball([19, 0, 0], V(0, 0.633, 0.42), V(0.039, 0.036, 0.074), fine ? 10 : 5, fine ? 7 : 3).ball([19, 0, 2], V(0, 0.647, 0.487), V(0.015, 0.012, 0.012), 5, 3);
  for (const s of [-1, 1]) {
    if (fine) K.ball([16, s, 2], V(s * 0.037, 0.672, 0.383), V(0.009, 0.01, 0.008), 6, 4);
    K.cone([17, s, 0], 0.034, 0.095, fine ? 8 : 4, [s * 0.044, 0.745, 0.315], [1, 1, 0.42]);
    for (const z of [0.19, -0.21]) { // legs: haunch or shoulder, forearm or hock, paw
      if (fine) K.ball([11, s, 0], V(s * 0.07, 0.42, z), z < 0 ? V(0.045, 0.085, 0.075) : V(0.04, 0.085, 0.055), 9, 6).ball([12, s, 0], V(s * 0.078, 0.225, z), V(0.0255, 0.026, 0.0265), 8, 5);
      K.tube([11, s, 0], 0.024, 0.215, z < 0 ? 0.056 : 0.044, 0.44, fine ? 8 : 4, [s * 0.078, 0, z]).tube([12, s, 0], 0.017, 0.005, 0.025, 0.232, fine ? 8 : 4, [s * 0.078, 0, z]);
      K.ball([13, s, 0], V(s * 0.078, 0.02, z + 0.016), V(0.025, 0.02, 0.036), fine ? 8 : 4, fine ? 5 : 2);
    }
  }
  for (let i = 0, k = fine ? 6 : 3; i < k; i++) K.tubeAt([14, 0, 0], 0.017 * (1 - i / k * 0.75), 0.017 * (1 - (i + 1) / k * 0.75), 0.32 / k, fine ? 7 : 4, [0, 0, -0.32 * (i + 0.5) / k], [-Math.PI / 2, 0, 0]);
  for (let i = 0; i < 6; i++) K.tube([15, 0, 8], 0.006, i / 6, 0.006, (i + 1) / 6, 3);
  return K;
}
function props(THREE) {
  const K = kit(THREE);
  dog(K, false);
  // Pram
  K.add(new THREE.SphereGeometry(1, 8, 4, 0, TAU, Math.PI / 2, Math.PI / 2), [20, 0, 1], [0, 0.72, 0], [0.22, 0.26, 0.38]);
  K.add(new THREE.SphereGeometry(1, 8, 4, 0, TAU, 0, Math.PI / 2), [20, 0, 1], [0, 0.72, 0.12], [0.225, 0.3, 0.27]).ball([20, 0, 2], [0, 0.72, 0], [0.2, 0.03, 0.36], 8, 3);
  for (const s of [-1, 1]) {
    K.add(new THREE.CylinderGeometry(0.012, 0.012, 0.6, 3, 1, true), [20, 0, 2], [s * 0.2, 0.86, -0.42], [1, 1, 1], [-0.85, 0, 0]);
    for (const z of [-0.28, 0.28]) K.add(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 8), [20, 0, 2], [s * 0.22, 0.12, z], [1, 1, 1], [0, 0, Math.PI / 2]).add(new THREE.CylinderGeometry(0.01, 0.01, 0.5, 3, 1, true), [20, 0, 2], [s * 0.21, 0.33, z * 0.6], [1, 1, 1], [Math.sign(z) * -0.4, 0, 0]);
  }
  K.box([20, 0, 2], [0, 1.05, -0.65], [0.42, 0.03, 0.03]);
  // Bicycle
  const rod = (x0, y0, z0, x1, y1, z1, r = 0.016) => {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 4, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    K.add(g, [30, 0, 1], a.add(b).multiplyScalar(0.5).toArray());
  };
  for (const s of [-1, 1]) {
    K.add(new THREE.TorusGeometry(0.33, 0.017, 3, 14), [31, s, 2], [0, 0.34, s * 0.53], [1, 1, 1], [0, Math.PI / 2, 0]);
    for (const a of [0, 1, 2]) K.box([31, s, 2], [0, 0.34, s * 0.53], [0.006, 0.64, 0.008], [a * 1.047, 0, 0]);
  }
  rod(0, 0.34, -0.53, 0, 0.3, -0.05); rod(0, 0.34, -0.53, 0, 0.82, -0.17); rod(0, 0.3, -0.05, 0, 0.95, -0.21); rod(0, 0.82, -0.17, 0, 0.84, 0.36); rod(0, 0.3, -0.05, 0, 0.72, 0.4); rod(0, 0.34, 0.53, 0, 0.98, 0.34); rod(-0.24, 1.0, 0.32, 0.24, 1.0, 0.32);
  K.ball([30, 0, 2], [0, 0.97, -0.22], [0.07, 0.03, 0.13], 6, 3);
  // A box of goods with tape across it, a rug in stripes, a flying disc
  K.box([40, 0, 3], [0, 1.08, 0.43], [0.46, 0.32, 0.36]).box([40, 0, 7], [0, 1.08, 0.43], [0.06, 0.323, 0.363]);
  for (let i = 0; i < 7; i++) K.box([50, 0, 4 + i % 2], [0, 0.03, (i - 3) * 0.28], [1.6, 0.03, 0.28]);
  K.add(new THREE.CylinderGeometry(0.11, 0.137, 0.028, 12), [70, 0, 6], [0, 0, 0]);
  return K.done(new THREE.InstancedBufferGeometry());
}

// A few triangles each. `shade`: slimmer, with arms and an umbrella: this is what casts everyone's shadow.
function distantPerson(THREE, shade) { // for 100 m and beyond: about 20 pixels tall at most
  const K = kit(THREE), w = shade ? 0.86 : 1;
  K.lathe([0, 0, 2], [[0, 1.48], [0.2 * w, 1.36], [0.17 * w, 0.88]], shade ? 5 : 3, [1, 1, 0.62]).ball([0, 0, 0], [0, 1.6, 0], [0.085 * w, 0.13 * w, 0.1 * w], shade ? 5 : 3, shade ? 3 : 2);
  for (const s of [-1, 1]) {
    K.tube([14, s, 3], 0.055 * w, 0, 0.09 * w, 0.94, 3, [s * 0.088, 0, 0]);
    if (shade) K.tube([3, s, 2], 0.04, 1.1, 0.045, 1.4, 3, [s * 0.17, 0, 0]).tube([4, s, 5], 0.03, 0.8, 0.036, 1.12, 3, [s * 0.182, 0, 0]);
  }
  if (shade) K.lathe([5, 0, 7], [[0.15, 1.03], [0.19, 0.56]], 5, [1, 1, 0.74]);
  K.dry = K.size(); if (shade) K.add(new THREE.SphereGeometry(1, 8, 1, 0, TAU, 0, 1.25), [6, 1, 9], [0.185, 1.89, 0.27], [0.53, 0.26, 0.53]);
  return K.done(new THREE.InstancedBufferGeometry());
}

// From 12 to 42 m, and (plain) to 100 m: the same joints and proportions with far fewer triangles.
function softPerson(THREE, plain) {
  const K = kit(THREE), n = plain ? 4 : 7, limb = plain ? 3 : 4;
  K.lathe([0, 0, 2], plain ? [[0, 1.475], [0.172, 1.38], [0.165, 0.93]] : [[0, 1.49], [0.08, 1.46], [0.145, 1.398], [0.166, 1.3], [0.152, 1.08], [0.171, 0.945]], n, [1, 1, 0.62]);
  if (!plain) K.lathe([0, 0, 3], [[0.16, 0.96], [0.152, 0.86], [0, 0.805]], n, [1, 1, 0.62]).tube([0, 0, 0], 0.052, 1.42, 0.047, 1.54, 4).ball([9, 0, 1], [0, 1.52, -0.075], [0.085, 0.14, 0.045], 5, 3).ball([15, 0, 1], [0, 1.655, -0.125], [0.042, 0.042, 0.042], 4, 3);
  K.ball([0, 0, 0], [0, 1.6, 0.012], [0.078, 0.115, 0.094], plain ? 4 : 7, plain ? 3 : 5);
  K.add(new THREE.SphereGeometry(1, plain ? 4 : 7, plain ? 2 : 4, 0, TAU, 0, 1.95), [0, 0, 1], [0, 1.626, -0.014], [0.087, 0.112, 0.108], [-0.86, 0, 0]);
  K.lathe([5, 0, 7], plain ? [[0.172, 1.03], [0.215, 0.56]] : [[0.172, 1.03], [0.2, 0.76], [0.215, 0.56]], n + 1, [1, 1, 0.74]);
  for (const s of [-1, 1]) {
    K.tube([1, s, 3], 0.06, 0.47, 0.088, 0.94, limb, [s * 0.088, 0, 0]).tube([2, s, 6], 0.041, 0.07, 0.057, 0.5, limb, [s * 0.088, 0, 0]);
    K.add(new THREE.CylinderGeometry(0.056, 0.053, 0.31, limb, 1, true), [3, s, 2], [s * 0.169, 1.235, 0], [1, 1, 1], [0, 0, s * 0.085]).tube([4, s, 5], 0.029, plain ? 0.8 : 0.87, 0.042, 1.12, limb, [s * 0.182, 0, 0]);
    K.ball([11, s, 4], [s * 0.09, 0.045, 0.035], [0.05, 0.055, 0.14], plain ? 3 : 5, plain ? 2 : 3);
    if (!plain) K.ball([3, s, 2], [s * 0.141, 1.36, 0], [0.063, 0.06, 0.058], 5, 3).ball([4, s, 0], [s * 0.182, 0.83, 0.01], [0.028, 0.06, 0.038], 4, 3);
  }
  K.box([8, 0, 8], [0, 1.22, -0.17], [0.24, 0.36, 0.13]);
  if (!plain) K.box([7, 0, 8], [-0.265, 0.93, 0], [0.08, 0.24, 0.28]).box([10, -1, 9], [-0.235, 0.62, 0.02], [0.1, 0.3, 0.26]).box([12, 1, 10], [0.175, 0.79, 0.04], [0.075, 0.15, 0.011]).tube([13, -1, 11], 0.03, 0.74, 0.035, 0.84, 4, [-0.176, 0, 0.05]).tube([6, 1, 10], 0.009, 1.18, 0.009, 2.1, 3, [0.185, 0, 0.27]);
  canopy(THREE, K, plain ? 5 : 8, plain ? 1 : 2);
  return K.done(new THREE.InstancedBufferGeometry());
}
function canopy(THREE, K, w, h) { // an umbrella's top, then its inside. Always the last thing added, so that it can be left out
  K.dry = K.size();
  for (const under of [false, true]) {
    const g = new THREE.SphereGeometry(1, w, h, 0, TAU, 0, 1.25), a = g.index.array;
    if (under) { for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; g.attributes.normal.array.forEach((v, i, all) => { all[i] = -v; }); }
    K.add(g, [6, 1, 9], [0.185, under ? 1.88 : 1.89, 0.27], [0.53, 0.26, 0.53]);
  }
}

// A head with a jaw, brow, sockets, nose, cheeks and lips, pushed out of a sphere.
function skull(THREE, w, h) {
  const g = new THREE.SphereGeometry(1, w, h), p = g.attributes.position, bump = (x, y, cx, cy, r, q = r) => Math.exp(-(((x - cx) / r) ** 2) - ((y - cy) / q) ** 2);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const front = Math.max(0, z), two = (cx, cy, r, q) => bump(Math.abs(x), y, cx, cy, r, q);
    x *= 1 - 0.3 * Math.max(0, -y) ** 1.5 * (0.4 + 0.6 * front) + 0.05 * Math.max(0, y);         // the jaw narrows
    z += front * (0.19 * bump(x, y, 0, -0.18, 0.16, 0.14) + 0.12 * bump(x, y, 0, 0.0, 0.11, 0.17) + 0.09 * bump(x, y, 0, 0.27, 0.5, 0.14) + 0.2 * bump(x, y, 0, -0.78, 0.3, 0.2) + 0.11 * bump(x, y, 0, -0.46, 0.26, 0.13) - 0.13 * two(0.4, 0.1, 0.19, 0.12) + 0.05 * two(0.55, -0.2, 0.2, 0.2));
    if (z < 0 && y < -0.35) z *= 0.82;
    p.setXYZ(i, x * 0.076, y * 0.118, z * 0.096);
  }
  g.computeVertexNormals();
  return g;
}
// A turned shape with something pushed in or out of it: f(x, y, z) gives the new x and z
function turned(THREE, prof, n, [sx, , sz] = [1, 1, 1], f) {
  const g = new THREE.LatheGeometry(prof.map(a => new THREE.Vector2(...a)).reverse(), n); if (!f && sx === 1 && sz === 1) return g;
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) { let x = p.getX(i) * sx, z = p.getZ(i) * sz; const y = p.getY(i); if (f) [x, z] = f(x, y, z); p.setXYZ(i, x, y, z); } g.computeVertexNormals();
  const a = g.attributes.normal, m = prof.length; for (let k = 0; k < m; k++) { const e = k + n * m; const v = [0, 1, 2].map(c => a.array[k * 3 + c] + a.array[e * 3 + c]), l = Math.hypot(...v) || 1; for (const q of [k, e]) a.setXYZ(q, v[0] / l, v[1] / l, v[2] / l); } // no seam
  return g;
}
const hill = (v, at, r) => Math.exp(-(((v - at) / r) ** 2));
const chest = (x, y, z) => [x, z > 0 ? z * (1 + 0.13 * hill(y, 1.28, 0.09) - 0.05 * hill(y, 1.06, 0.06)) : z * (1 + 0.12 * hill(y, 1.31, 0.1) - 0.12 * hill(y, 1.08, 0.07))];
const seatOf = (x, y, z) => [x, z < 0 ? z - 0.02 * hill(y, 0.895, 0.05) * hill(Math.abs(x), 0.07, 0.06) : z];
const calf = (x, y, z) => [x, z - 0.012 * hill(y, 0.34, 0.09) * (z < 0 ? 1 : 0.4)];
// Hair: strands lie together in locks, more of it over the ears, and its edge lies against the head
function mane(THREE, w, h) {
  const g = new THREE.SphereGeometry(1, w, h, 0, TAU, 0, 1.95), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(x, z), e = Math.max(0, Math.min(1, (y + 0.37) / 0.3)), r = 0.945 + 0.055 * e + (w > 12 ? 0.022 : 0) * e * Math.sin(a * 11 + 2.3 * Math.sin(a * 3)) * Math.min(1, 2 * Math.hypot(x, z)); p.setXYZ(i, x * r * (1 + 0.05 * e * hill(y, 0.1, 0.5)), y * r, z * r); }
  g.computeVertexNormals(); return g;
}

function person(THREE, close) { // the nearest few, and everyone within 11 m
  const K = kit(THREE), n = close ? 20 : 11, limb = close ? 10 : 6, pick = (a, skip) => a.filter((_, i) => close || !skip.includes(i));
  K.add(turned(THREE, pick([[0, 1.47], [0.05, 1.468], [0.078, 1.456], [0.112, 1.436], [0.14, 1.404], [0.158, 1.36], [0.166, 1.3], [0.163, 1.21], [0.152, 1.11], [0.152, 1.05], [0.164, 0.985], [0.171, 0.95], [0.166, 0.942], [0.15, 0.95]], [1, 3, 6, 9]), n, [1, 1, 0.62], chest), [0, 0, 2]); // shoulders that slope from the neck, a waist, a hem with an edge
  K.add(turned(THREE, pick([[0.146, 1.0], [0.157, 0.945], [0.163, 0.905], [0.148, 0.855], [0.08, 0.815], [0, 0.805]], [4]), n, [1, 1, 0.62], seatOf), [0, 0, 3]);
  K.add(skull(THREE, close ? 24 : 11, close ? 18 : 8), [0, 0, 0], [0, 1.6, 0.006]);
  K.add(mane(THREE, close ? 28 : 11, close ? 8 : 5), [0, 0, 1], [0, 1.626, -0.014], [0.087, 0.112, 0.108], [-0.86, 0, 0]);
  K.lathe([5, 0, 7], [[0.166, 1.03], [0.186, 0.88], [0.203, 0.72], [0.215, 0.56], [0.206, 0.557]], close ? 18 : 12, [1, 1, 0.74]);
  for (const s of [-1, 1]) {
    const leg = [s * 0.088, 0, 0], arm = [s * 0.182, 0, 0];
    K.add(turned(THREE, pick([[0.087, 0.94], [0.081, 0.78], [0.071, 0.6], [0.067, 0.5], [0.068, 0.452], [0.058, 0.454], [0.055, 0.5]], [2, 6]), limb), [1, s, 3], leg);  // the hem of shorts is the end of this one
    K.add(turned(THREE, pick([[0.055, 0.505], [0.054, 0.42], [0.056, 0.34], [0.046, 0.2], [0.039, 0.09], [0.034, 0.092], [0.033, 0.13]], [1, 6]), limb, undefined, calf), [2, s, 6], leg); // the hem of trousers: widened in the shader
    K.add(turned(THREE, pick([[0.05, 0.15], [0.057, 0.07], [0.0575, -0.05], [0.0585, -0.135], [0.0505, -0.133], [0.045, -0.1]], [1, 5]), limb), [3, s, 2], [s * 0.167, 1.228, 0], [1, 1, 1], [0, 0, s * 0.1]); // sleeve
    K.add(turned(THREE, pick([[0.039, 1.12], [0.037, 1.03], [0.031, 0.9], [0.0305, 0.876], [0.0255, 0.878]], [2]), limb), [4, s, 5], arm);
    const joint = (p, at, r) => K.add(new THREE.SphereGeometry(1, limb, close ? 6 : 4).rotateY(Math.PI / 2), p, at, r); // its corners in line with those of the tubes, or the seam is ragged
    joint([1, s, 6], [s * 0.088, 0.482, 0], [0.054, 0.05, 0.054]);
    K.ball([3, s, 2], [s * 0.14, 1.357, 0], [0.061, 0.059, 0.057], close ? 12 : 7, close ? 7 : 5);
    joint([4, s, 5], [s * 0.182, 1.11, 0], [0.039, 0.039, 0.039]);
    // Shoes: sole, heel, a low toe
    const shoe = new THREE.SphereGeometry(1, close ? 12 : 7, close ? 8 : 5), q = shoe.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i), z = q.getZ(i); q.setXYZ(i, x * (1 + 0.1 * hill(z, 0.45, 0.4) - 0.12 * hill(z, -0.3, 0.4)), Math.max(y, -0.55) * (y > 0 ? 1 - 0.42 * Math.max(0, Math.min(1, z * 1.6)) : 1), z); } shoe.computeVertexNormals();
    K.add(shoe, [11, s, 4], [s * 0.09, 0.048, 0.035], [0.046, 0.056, 0.136]);
    K.add(new THREE.CylinderGeometry(1, 1, 0.02, close ? 14 : 8), [11, s, 4], [s * 0.09, 0.011, 0.045], [0.05, 1, 0.132]).add(new THREE.CylinderGeometry(1, 1.04, 0.032, close ? 10 : 6), [11, s, 4], [s * 0.09, 0.016, -0.057], [0.043, 1, 0.047]);
    K.tube([11, s, 4], 0.043, 0.05, 0.036, 0.105, close ? 10 : 6, [s * 0.088, 0, -0.008]);
    // Hands, hanging loose: the fingers curl towards the thigh
    const bone = (r0, r1, l, x, y, z, rx, rz, m, open = false) => K.add(new THREE.CylinderGeometry(r0, r1, l, m, 1, open), [4, s, 0], [s * x, y, z], [1, 1, 1], [rx, 0, -s * rz]);
    if (close) {
      K.tube([4, s, 0], 0.022, 0.845, 0.026, 0.9, 9, [s * 0.182, 0, 0]).ball([4, s, 0], [s * 0.182, 0.83, 0.002], [0.0165, 0.042, 0.035], 8, 6);
      for (let f = 0; f < 4; f++) { const z = 0.027 - f * 0.0175, long = [0.034, 0.037, 0.035, 0.028][f], y = 0.8 + 0.003 * Math.abs(f - 1.4), c = 0.2 + 0.07 * f; bone(0.0088, 0.0082, long, 0.182 - Math.sin(c) * long / 2, y - Math.cos(c) * long / 2, z, 0.05, c, 5, true); const x1 = 0.182 - Math.sin(c) * long, y1 = y - Math.cos(c) * long, d = c + 0.6; bone(0.0081, 0.0062, long, x1 - Math.sin(d) * long / 2, y1 - Math.cos(d) * long / 2, z, 0.05, d, 5); }
      bone(0.0105, 0.0092, 0.036, 0.176, 0.826, 0.037, -0.75, 0.15, 6); bone(0.009, 0.0072, 0.03, 0.17, 0.8, 0.055, -0.25, 0.3, 6);
    } else {
      K.ball([4, s, 0], [s * 0.182, 0.832, 0.002], [0.019, 0.05, 0.035], 6, 4).add(new THREE.SphereGeometry(1, 5, 4), [4, s, 0], [s * 0.171, 0.77, 0], [0.014, 0.036, 0.031], [0, 0, -s * 0.5]);
      bone(0.01, 0.007, 0.055, 0.174, 0.812, 0.044, -0.5, 0.2, 4);
    }
    K.ball([0, 0, 0], [s * 0.077, 1.598, -0.006], [0.0095, 0.03, 0.019], close ? 8 : 5, close ? 7 : 4);  // ear
    if (close) K.ball([0, 0, 0], [s * 0.081, 1.59, 0.0], [0.007, 0.014, 0.01], 5, 4);
  }
  K.add(turned(THREE, [[0.047, 1.55], [0.048, 1.51], [0.054, 1.475], [0.066, 1.452]], close ? 14 : 8), [0, 0, 0], [0, 0, -0.006]);
  K.add(turned(THREE, pick([[0.06, 1.462], [0.0655, 1.473], [0.071, 1.466], [0.086, 1.446]], [0]), close ? 18 : 9), [0, 0, 2], [0, 0, -0.004]);                                    // collar
  K.ball([9, 0, 1], [0, 1.52, -0.075], [0.085, 0.14, 0.045], close ? 12 : 7, close ? 8 : 5);
  K.ball([15, 0, 1], [0, 1.655, -0.137], [0.045, 0.045, 0.042], close ? 10 : 6, close ? 7 : 4);
  K.add(new THREE.CylinderGeometry(1, 1, 0.008, close ? 14 : 8), [16, 0, 1], [0, 1.655, 0.115], [0.066, 1, 0.075], [0.14, 0, 0]);
  K.pad([7, 0, 8], [-0.265, 0.93, 0], [0.05, 0.13, 0.155], close);
  K.box([7, 0, 8], [-0.235, 1.24, 0], [0.025, 0.42, 0.03], [0, 0, -0.16]);
  K.box([10, -1, 9], [-0.235, 0.62, 0.02], [0.1, 0.3, 0.26]).box([10, -1, 9], [-0.225, 0.8, 0.02], [0.012, 0.1, 0.12]);
  K.pad([8, 0, 8], [0, 1.2, -0.17], [0.14, 0.21, 0.08], close).pad([8, 0, 8], [0, 1.11, -0.24], [0.1, 0.09, 0.035], close);
  if (close) for (const s of [-1, 1]) K.box([8, 0, 8], [s * 0.095, 1.22, 0.112], [0.036, 0.18, 0.01]).add(new THREE.TorusGeometry(1, 0.09, 4, 12, Math.PI), [8, 0, 8], [s * 0.095, 1.3, 0], [0.1, 0.138, 0.2], [0, Math.PI / 2, 0]);
  K.box([12, 1, 10], [0.175, 0.79, 0.04], [0.075, 0.15, 0.011]);
  K.add(new THREE.CylinderGeometry(0.036, 0.029, 0.12, close ? 12 : 6), [13, -1, 11], [-0.176, 0.775, 0.05], [1, 1, 1], [Math.PI / 2, 0, 0]);
  K.tube([6, 1, 10], 0.009, 1.18, 0.009, 2.1, close ? 6 : 3, [0.185, 0, 0.27]);
  canopy(THREE, K, 8, 3);
  return K.done(new THREE.InstancedBufferGeometry());
}




// ---------------------------------------------------------------- Scene

// Breath in cold air: one soft puff per person, drawn from the same buffers as the people themselves.
function breath(ctx, show, packs) {
  const { THREE } = ctx, mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, CROWD);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aSeg, aTim, aWho, aHow, aHead; uniform float uTime, uCold; uniform vec2 uWind; varying vec2 vQ; varying float vA;`)
      .replace('#include <project_vertex>', `
      float t = uTime - aTim.x, k = clamp(t / (aTim.y - aTim.x), 0.0, 1.0), c = fract(uTime * (0.24 + 0.1 * fract(aWho.x * 31.0)) + aWho.x * 17.0), a = aTim.w + aHead.x * 0.9, d = 0.13 + 0.2 * sqrt(c);
      float low = abs(aHow.z - 2.0) < 0.5 ? 0.79 : abs(aHow.z - 6.0) < 0.5 ? 0.37 : 0.0;
      vec4 mvPosition = modelViewMatrix * vec4(mix(aSeg.xy, aSeg.zw, k).x + sin(a) * d + uWind.x * 0.05 * c, mix(aHow.x, aHow.y, k) + (1.555 - low) * aWho.y + 0.12 * c * c, mix(aSeg.xy, aSeg.zw, k).y + cos(a) * d + uWind.y * 0.05 * c, 1.0);
      mvPosition.xy += position.xy * (0.1 + 0.24 * c); vQ = position.xy * 2.0; vA = uCold * 0.34 * smoothstep(0.0, 0.08, c) * pow(1.0 - c, 1.6) * smoothstep(0.7, 1.4, -mvPosition.z);
      gl_Position = projectionMatrix * mvPosition;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uHorizonColor; uniform float uNight; varying vec2 vQ; varying float vA;')
      .replace('#include <color_fragment>', `float r2 = min(dot(vQ, vQ), 1.0); diffuseColor = vec4(uHorizonColor * 0.9 + ${LAMP} * 0.1 * uNight, vA * (1.0 - r2) * (1.0 - r2));`);
  };
  mat.customProgramCacheKey = () => 'street-breath';
  for (const c of packs) {
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.setIndex(q.index); g.setAttribute('position', q.attributes.position);
    for (const k of ['aSeg', 'aTim', 'aWho', 'aHow', 'aHead']) g.setAttribute(k, c.g.attributes[k]);
    const mesh = new THREE.Mesh(g, mat); show(mesh, 'breath', null, false);
    ctx.onUpdate(() => { mesh.visible = CROWD.uCold.value > 0.05; g.instanceCount = c.n; });
  }
}

// Makes everyone, and returns what moves them each frame.
function people(ctx, stats, show_) {
  const { THREE, camera, uniforms: U, crowd } = ctx, O = crowd.base; // O: where the numbers of the people count from. Far out in Queens a float has steps of 4 mm
  // People, packed every frame into four buffers by distance, plus one for what they have with them. Same data, same shader.
  const meshes = [], show = (mesh, ...a) => { meshes.push(mesh); show_(mesh, ...a); }, N = ctx.quality ? 13000 : 4000;
  const walkers = makeWalkers(crowd, ctx.rng('people'), N, { ms: 3.5, room: ctx.quality ? 320 : 110 }), D = walkers.data, { S, hero, sky, rank, slot } = walkers;
  const look = shaded(ctx, 'people', PEOPLE_DECL, PEOPLE_BODY, { roughness: 0.82 }, PEOPLE_FRAG, PEOPLE_NORMAL);
  addRim(look.mat, ctx, 0.5);
  const pack = (name, g, cap, { mat, depth }, reflected, wide = true) => { // wide: with the numbers of steered people
    const w = wide ? W + X + 1 : W, b = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * w), w).setUsage(THREE.DynamicDrawUsage);
    for (const [k, n, o] of [['aSeg', 4, 0], ['aTim', 4, 4], ['aWho', 4, 8], ['aKerb', 2, 12], ['aHow', 4, 14], ...(wide ? [['aFeet', 4, 18], ['aLift', 4, 22], ['aHead', 4, 26], ['aAct', 4, 30], ['aSteer', 1, 34]] : [])]) g.setAttribute(k, new THREE.InterleavedBufferAttribute(b, n, o));
    g.instanceCount = 0; b.array[5] = 1; // a time that is not 0 / 0, for the one instance that main.js draws to warm up
    const mesh = new THREE.Mesh(g, mat); show(mesh, name, depth, reflected);
    return { mesh, g, b, w, cap, n: 0 };
  };
  const close = pack('people close', person(THREE, true), 8, look, true), near = pack('people near', person(THREE, false), 36, look, true), soft = pack('people soft', softPerson(THREE, false), 500, look, true), mid = pack('people mid', softPerson(THREE, true), N, look, false);
  const far = pack('people far', distantPerson(THREE), N, { mat: look.mat }, false, false);
  // One simple stand-in casts everybody's shadow, into the fine tile only: the coarse one has 40 cm texels.
  const shade = pack('people shadows', distantPerson(THREE, true), 700, look, false), sun = ctx.sun.shadow;
  const extras = shaded(ctx, 'props', PROP_DECL, PROP_BODY, { roughness: 0.7, side: THREE.DoubleSide }, FUR, FUR_NORMAL), things = pack('dogs, prams, bicycles', props(THREE), 110, extras, false, false);
  const dogs = pack('dogs near', dog(kit(THREE), true).done(new THREE.InstancedBufferGeometry()), 6, extras, false, false);
  const packs = [close, near, soft, mid, far, things, dogs, shade], F = new THREE.Vector3();
  breath(ctx, show, [close, near, soft]);
  for (const c of packs) c.mesh.castShadow = c === shade || c === things || c === dogs;
  shade.mesh.onBeforeShadow = () => { shade.g.instanceCount = sun.tile ? 0 : shade.n; }; shade.mesh.onAfterShadow = () => { shade.g.instanceCount = 0; };
  for (const c of [things, dogs]) { c.mesh.onBeforeShadow = () => { c.g.instanceCount = sun.tile ? 0 : c.n; }; c.mesh.onAfterShadow = () => { c.g.instanceCount = c.n; }; }
  const view = {}, beside = {}, eye = new THREE.Vector3();
  let nearest = 49; // square of how far the finest bodies reach: shrinks until they fit
  const put = (c, o, s) => {
    const q = c.n++ * c.w, a = c.b.array; for (let j = 0; j < W; j++) a[q + j] = D[o + j];
    if (c.w > W) { a[q + W + X] = s < 0 ? 0 : 1; if (s >= 0) for (let j = 0, e = s * X; j < X; j++) a[q + W + j] = S.extra[e + j]; }
  };
  function gather(t) {
    const p = eye, v = Math.tan(camera.fov * Math.PI / 360), edge = 0.82 / (1 + v * v * (1 + camera.aspect * camera.aspect)); // cos² of the view's corner, and a little more
    viewCone(camera, F, 2.5, 0.15, beside); // whole bodies with their umbrellas
    viewCone(camera, F, 30, 0.35, view); // the longest shadow: the light never comes in under 4 degrees
    for (const c of [beside, view]) { c.x -= O.x; c.z -= O.z; }
    for (let j = 0; j < packs.length; j++) { const c = packs[j]; c.n = 0; c.g.setDrawRange(0, CROWD.uBrolly.value > 0 ? Infinity : c.g.userData.dry ?? Infinity); }
    for (let i = 0; i < walkers.count; i++) {
      if (rank[i] > 0) continue;
      const o = i * W, k = Math.min(1, (t - D[o + 4]) / (D[o + 5] - D[o + 4]));
      const dx = D[o] + (D[o + 2] - D[o]) * k - p.x, dz = D[o + 1] + (D[o + 3] - D[o + 1]) * k - p.z, y = D[o + 15] - CURB, h = p.y - y, d = dx * dx + dz * dz + h * h; // y: up on a bridge
      if (d > 160000) continue; // 400 m: a person is about 4 pixels tall
      if (d < 8100 && shade.n < shade.cap && inCone(view, dx + p.x, y, dz + p.z)) put(shade, o, slot[i]); // 90 m, also from just out of view
      const f = dx * F.x - h * F.y + dz * F.z; // ponytail: the wet-street mirror shares this view, so it misses people just off the top edge
      if (d > 400 ? f < 0 || f * f < edge * d : f < -2) continue;
      if (d > 400 || inCone(beside, dx + p.x, y + (h < 3 ? h : 1), dz + p.z)) put(d < nearest && close.n < close.cap ? close : d < 121 && near.n < near.cap ? near : d < 1225 && soft.n < soft.cap ? soft : d < 6400 ? mid : far, o, slot[i]);
      if (D[o + 17] && D[o + 17] < CATCH && d < 6400) { if (D[o + 17] === DOG && d < 225 && dogs.n < dogs.cap) put(dogs, o, -1); else if (things.n < things.cap) put(things, o, -1); }
    }
    nearest = close.n === close.cap ? nearest * 0.94 : Math.min(49, nearest * 1.01);
    for (let j = 0; j < packs.length; j++) {
      const c = packs[j];
      c.g.instanceCount = c === shade ? 0 : c.n;
      if (c.n) send(c.b, c.n);
    }
  }
  let lawn = -1; // share of those on the grass who are out
  function mood(dt) {
    const wet = U.uRain.value, fall = U.uSnowfall.value, first = lawn < 0, b = CROWD.uBrolly;
    const want = Math.max(0, 1 - 2.2 * U.uNight.value - 3 * wet - 2 * U.uWet.value - 3 * U.uSnow.value - 2 * fall - 0.95 * U.uSeason.value.w - 0.45 * U.uSeason.value.z) * (ctx.knobs?.people ?? 1);
    lawn = first ? want : lawn + (want - lawn) * Math.min(1, dt * 0.7);
    const out = Math.min(1, Math.max(wet * 1.7, 0.45 * fall));
    b.value = first ? out : b.value + Math.max(-dt / 12, Math.min(dt / 14, out - b.value)); // umbrellas take a quarter of a minute to all go up
    CROWD.uCold.value = Math.min(1, U.uSeason.value.w + 0.6 * fall); sky.rain = wet;
    return first;
  }
  hero.see = (x, y, z) => { const w = ctx.player?.world; return !w?.ray || w.ray(x + O.x, y, z + O.z, hero.x + O.x, hero.y + 1.2, hero.z + O.z) > 1; };
  function watch(dt) { // copy what the hero is doing
    const p = ctx.player, on = !!p && ctx.view?.mode === 'play' && p.state !== 'off' && !!p.pos && !!p.vel; hero.on = on; if (!on) { hero.still = 0; return; }
    hero.x = p.pos.x - O.x; hero.y = p.pos.y; hero.z = p.pos.z - O.z; hero.vx = p.vel.x; hero.vy = p.vel.y; hero.vz = p.vel.z; hero.ground = !!p.grounded; hero.swim = p.state === 'swim';
    hero.speed = Math.hypot(hero.vx, hero.vy, hero.vz); hero.still = hero.ground && hero.speed < 0.4 ? hero.still + dt : 0;
  }
  ctx.onPlay?.((type, strength, x, y, z) => { if (hero.on) walkers.react(type, strength, x - O.x, y, z - O.z, U.uTime.value); });
  stats.walkers = walkers;
  walkers.step(0);
  return (dt, t) => {
    const first = mood(dt), p = camera.position; camera.getWorldDirection(F);
    if (crowd.rebase(p.x, p.z)) for (const m of meshes) m.position.set(O.x, 0, O.z);
    eye.set(p.x - O.x, p.y, p.z - O.z);
    watch(dt); walkers.step(t);
    walkers.focus(eye.x, eye.y, eye.z, F.x, F.z, lawn, t, first); walkers.steer(dt, t);
    gather(t);
  };
}

export { shaded, person, softPerson, PEOPLE_DECL, PEOPLE_BODY, PEOPLE_FRAG, PEOPLE_NORMAL, people }; // for the passengers in trains.js; people: for crowd.js
