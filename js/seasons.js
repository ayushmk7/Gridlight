// Eases every season/weather uniform and tints the blended sky. Nothing else writes these uniforms.
import * as THREE from 'three';

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
// now/goal slots: 0-3 season weights, then these
const CLOUD = 4, WET = 5, RAIN = 6, FALL = 7, SNOW = 8, WX = 9, WZ = 10, FOG = 11;
const WEATHER = { // cloud, wet, rain, snowfall, lying snow, wind x, wind z, fog
  clear: [0.12, 0, 0, 0, 0, 2, 1, 0], cloudy: [0.75, 0, 0, 0, 0, 4, 1, 0], rain: [0.9, 1, 0.65, 0, 0, 5, 2, 0],
  storm: [1, 1, 1, 0, 0, 13, 5, 0], snow: [0.85, 0.1, 0, 1, 1, 3, 1, 0],
  fog: [0.6, 0.3, 0, 0, 0, 1.2, 0.5, 1],
};
// Snow out of season still falls, but it lies thin and leaves the streets wet: [snowfall, lying, wet].
const SNOW_IN = { spring: [0.85, 0.6, 0.35], summer: [0.7, 0.35, 0.55], autumn: [0.85, 0.65, 0.3], winter: [1, 1, 0.1] };

// Season looks, mixed by uSeason. el = sun height, sun/fill/fog = strength, rgb = multipliers.
const LOOK = [
  { el: 0.92, sun: 0.93, fill: 1.08, fog: 1.1, sunRGB: [1, 0.98, 0.95], skyRGB: [1.03, 1.03, 0.98], airRGB: [1.02, 1.01, 0.99] },
  { el: 1, sun: 1.03, fill: 1.03, fog: 1.45, sunRGB: [1.03, 0.98, 0.88], skyRGB: [1.35, 1.1, 0.92], airRGB: [1.1, 1.02, 0.88] },
  { el: 0.8, sun: 1, fill: 0.95, fog: 0.7, sunRGB: [1.08, 0.93, 0.7], skyRGB: [0.7, 0.85, 1.05], airRGB: [0.96, 0.97, 1.02] },
  { el: 0.52, sun: 0.8, fill: 1.14, fog: 1, sunRGB: [1, 0.98, 0.97], skyRGB: [1.7, 1.35, 1.02], airRGB: [1, 1.04, 1.1] },
].map(l => [l.el, l.sun, l.fill, l.fog, ...l.sunRGB, ...l.skyRGB, ...l.airRGB]);

export function install(ctx) {
  const U = ctx.uniforms, now = new Float32Array(12), goal = new Float32Array(12);
  const { smoothstep, lerp } = THREE.MathUtils;

  const aim = () => {
    SEASONS.forEach((s, i) => { goal[i] = s === ctx.season ? 1 : 0; });
    goal.set(WEATHER[ctx.weather], CLOUD);
    if (ctx.weather === 'snow') [goal[FALL], goal[SNOW], goal[WET]] = SNOW_IN[ctx.season];
    if (ctx.season === 'winter' && (ctx.weather === 'clear' || ctx.weather === 'cloudy' || ctx.weather === 'fog')) goal[SNOW] = 0.3; // old snow; rain washes it off
    if (ctx.season === 'autumn') { goal[WX] *= 1.4; goal[WZ] *= 1.4; }
  };
  // 1/seconds. Most things settle in 2 s, snow takes about 15 s to build and 10 s to melt. Rain darkens a street in 4 s, the sheen dries in 30 s.
  const rate = i => i === WET ? (goal[i] < now[i] ? 0.13 : 0.75) : i === SNOW ? (goal[i] > now[i] ? 0.2 : 0.3) : i === FOG ? 0.8 : 2;
  let puddle = 0; // water standing in the hollows
  const pool = dt => { // fills in about 25 s of rain, dries in a straight line over 90 s
    const to = goal[WET];
    puddle = to > puddle ? Math.min(to, puddle + dt / 25) : Math.max(to, puddle - dt / 90);
  };
  const apply = () => {
    U.uPuddle.value = puddle;
    U.uSeason.value.fromArray(now);
    U.uCloud.value = now[CLOUD]; U.uWet.value = now[WET]; U.uRain.value = now[RAIN];
    U.uSnowfall.value = now[FALL]; U.uSnow.value = now[SNOW];
    U.uWind.value.set(now[WX], now[WZ]);
  };

  // Fog, as light lost per metre at the ground: x street fog, y mist on the river and in the park at dawn, z vapour over wet streets after rain, w the haze of
  // falling rain and snow. rays.js draws it; where that is off, aerial.js adds x as an even layer. Nothing on a clear day.
  const body = (U.uFogBody ??= { value: new THREE.Vector4() }).value;
  const fog = () => {
    const h = ctx.hour, dawn = smoothstep(h, 4.4, 5.6) * (1 - smoothstep(h, 7, 8.8)), calm = Math.max(0, 1 - 1.5 * now[RAIN] - now[FALL]);
    body.set(0.011 * now[FOG], 0.011 * dawn * calm * (0.85 * now[0] + 0.7 * now[1] + now[2] + 0.6 * now[3]), 0.004 * Math.max(0, puddle - 1.6 * now[RAIN]) * (1 - now[SNOW]),
      0.0006 * now[RAIN] + 0.0012 * Math.max(0, now[RAIN] - 0.65) + 0.001 * now[FALL]);
  };

  if (!SEASONS.includes(ctx.season)) ctx.season = 'summer';
  if (!Object.hasOwn(WEATHER, ctx.weather)) ctx.weather = 'clear';
  aim(); now.set(goal); puddle = goal[WET]; apply();
  ctx.setSeason = s => { if (SEASONS.includes(s)) { ctx.season = s; aim(); } };
  ctx.setWeather = w => { if (Object.hasOwn(WEATHER, w)) { ctx.weather = w; aim(); } };
  // For photo.js, where time stands still: the weather at once as it will be, or as it was (a former answer). true: only asks. Answers how it was.
  ctx.settle = to => { const was = [...now, puddle]; if (to !== true) { now.set(to ? to.slice(0, 12) : goal); puddle = to ? to[12] : goal[WET]; apply(); } return was; };
  ctx.onUpdate(dt => {
    for (let i = 0; i < 12; i++) {
      const d = goal[i] - now[i];
      now[i] = Math.abs(d) < 0.002 ? goal[i] : now[i] + d * (1 - Math.exp(-dt * rate(i)));
    }
    pool(dt); apply(); fog();
  });

  const L = new Float32Array(13), grey = new THREE.Color(), SNOW_BOUNCE = new THREE.Color('#aab4c4');
  const tint = (c, o, k) => { c.r *= lerp(1, L[o], k); c.g *= lerp(1, L[o + 1], k); c.b *= lerp(1, L[o + 2], k); };
  const overcast = (c, bright, cover, dark) => { // pull towards a flat grey; at night, low cloud holds a dull city glow
    const l = (0.3 * c.r + 0.55 * c.g + 0.15 * c.b) * bright;
    grey.setRGB(l * lerp(0.95, 1.25, dark), l, l * lerp(1.07, 1.3, dark));
    c.lerp(grey, cover * 0.88);
  };

  ctx.onSky(S => {
    for (let j = 0; j < 13; j++) { L[j] = 0; for (let i = 0; i < 4; i++) L[j] += now[i] * LOOK[i][j]; }
    const dark = smoothstep(S.uNight, 0.65, 1), day = 1 - dark;
    const cover = smoothstep(now[CLOUD], 0.2, 0.95), gloom = smoothstep(now[RAIN], 0.3, 1);

    // Season. The moon keeps its height; the swap happens while its light is off, so nothing jumps.
    if (S.sunEl > 4) S.sunEl = Math.max(4, S.sunEl * lerp(L[0], 1, dark));
    S.sunIntensity *= lerp(L[1], 1, dark);
    S.hemiIntensity *= L[2];
    S.fogDensity *= lerp(L[3], 1, cover);
    tint(S.sunColor, 4, day);
    tint(S.skyTop, 7, day); tint(S.hemiSky, 7, day * 0.5);
    tint(S.skyHorizon, 10, day); tint(S.fogColor, 10, day);

    // Weather: less sun, flatter light, more haze.
    S.sunIntensity *= 1 - 0.9 * cover;
    S.hemiIntensity *= 1 + 0.12 * cover - 0.2 * gloom * day + 1.35 * cover * dark; // at night low cloud hands the city's own light back down
    S.fogDensity = Math.min(S.fogDensity * (1 + 0.4 * cover + 0.2 * now[RAIN] + 0.25 * now[FALL]), 0.0007);
    const dim = 1 - 0.38 * gloom * day;
    overcast(S.skyTop, lerp(1.35, 2.2, dark) * dim, cover, dark);
    overcast(S.skyHorizon, lerp(0.72, 1.1, dark) * dim, cover, dark);
    overcast(S.fogColor, lerp(0.75, 1.1, dark) * dim, cover, dark);
    overcast(S.hemiSky, 1, cover, dark);
    S.uGolden *= 1 - 0.8 * cover;
    S.uNight += (1 - S.uNight) * 0.3 * gloom; // lights come on under a storm

    // Lying snow throws light back up; stop down a little by day so it keeps its detail.
    S.hemiGround.lerp(SNOW_BOUNCE, 0.5 * now[SNOW] * day);
    S.exposure *= 1 - 0.12 * now[SNOW] * day;
  });
}
