// Clock, sun, hemisphere light, sky dome, fog colour and the light/sky uniforms.
import * as THREE from 'three';
import { ROT } from './geo.js';

// Paste into any shader that wants the shared uniforms / the sky. d is a normalised world direction.
export const UNIFORMS_GLSL = `
uniform float uTime, uNight, uGolden, uBlue, uWet, uSnow, uRain, uSnowfall, uCloud, uFlash, uPuddle;
uniform vec3 uSunDir, uSunColor, uSkyColor, uHorizonColor;
uniform vec4 uSeason;
uniform vec2 uWind;
`;
export const SKY_GLSL = `
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uHorizonColor, uSkyColor, 1.0 - exp(-h * 3.6));
  float s = max(dot(d, uSunDir), 0.0);
  return c + uSunColor * (0.035 * pow(s, 6.0) + 0.10 * pow(s, 60.0)) * exp(-h * 1.5);
}
`;

// sunAz: compass degrees (0 north -z, 90 east +x, 180 south +z, 270 west -x). sunEl: degrees above the horizon.
// BASE only fills in whatever a keyframe module leaves out.
const BASE = {
  sunAz: 195, sunEl: 58, sunColor: '#fff3e0', sunIntensity: 3.6, hemiSky: '#a9c8ee', hemiGround: '#8f8778', hemiIntensity: 1.5,
  skyTop: '#2f6fc4', skyHorizon: '#b4d0e6', fogColor: '#b0c8dc', fogDensity: 0.0003, exposure: 0.82, uNight: 0, uGolden: 0, uBlue: 0,
};
const NUMBERS = ['sunIntensity', 'hemiIntensity', 'fogDensity', 'exposure', 'uNight', 'uGolden', 'uBlue'];
const COLORS = ['sunColor', 'hemiSky', 'hemiGround', 'skyTop', 'skyHorizon', 'fogColor'];

export function install(ctx) {
  const { scene, camera, renderer, uniforms: U, keyframes: K } = ctx;
  const night = { ...BASE, uNight: 1, ...K.night }, noon = { ...BASE, hour: 12.5, ...K.noon };
  const frames = [
    { ...night, hour: 4.5, moon: true }, // night holds from 21.5 to 4.5
    { ...BASE, hour: 6, sunAz: 82, sunEl: 3, ...K.dawn },
    { ...BASE, hour: 8.5, sunAz: 112, sunEl: 28, ...K.morning },
    noon,
    { ...noon, hour: 15.5, sunAz: 245, sunEl: 36 }, // plain daylight holds until mid-afternoon
    { ...BASE, hour: 18.3, sunAz: 280, sunEl: 9, uGolden: 1, ...K.golden },
    ...(K.afterglow ? [{ ...BASE, ...K.afterglow }] : []),
    { ...BASE, hour: 19.6, sunAz: 290, sunEl: -7, uNight: 0.7, uBlue: 1, ...K.dusk },
    { ...night, hour: 21.5, moon: true },
  ].map(f => {
    const o = { ...f };
    for (const k of COLORS) o[k] = new THREE.Color(f[k]);
    return o;
  }).sort((a, b) => a.hour - b.hour);
  // sunAz is a compass bearing for a city whose avenues run due north. The real ones run 29 degrees east of north (geo.js), so the sky turns the other way.
  // Not in the evening: the sun of golden.js, 270.8 there, is 299.8 on the compass, where it sets at the end of May and again in mid-July, in line with the cross streets.
  for (const f of frames) if (f.hour < 17 || f.hour > 21) f.sunAz -= ROT * 180 / Math.PI;
  const at = (k, h) => K[k]?.hour ?? h;
  ctx.looks = { dawn: at('dawn', 6), morning: at('morning', 8.5), noon: noon.hour, golden: at('golden', 18.3), dusk: at('dusk', 19.6), night: 22.5 };

  renderer.toneMapping = THREE.ACESFilmicToneMapping; // three skips it when drawing to a render target, so it applies once
  const sun = ctx.sun = new THREE.DirectionalLight();
  const hemi = ctx.hemi = new THREE.HemisphereLight();
  scene.add(sun, sun.target, hemi);
  scene.fog = new THREE.FogExp2(0xffffff, 0.0003);
  ctx.lightDir = new THREE.Vector3(0, 1, 0); // towards the light; unlike uSunDir it never dips below 4 degrees

  const dome = new THREE.Mesh(new THREE.SphereGeometry(6000, 32, 20), new THREE.ShaderMaterial({
    uniforms: U, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vDir; ${UNIFORMS_GLSL} ${SKY_GLSL}
      float starHash(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      void main(){
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        float open = 1.0 - smoothstep(0.2, 0.6, uCloud), sunward = max(dot(d, uSunDir), 0.0);
        c += uSunColor * smoothstep(0.99985, 0.99992, dot(d, uSunDir)) * mix(vec3(1.6, 0.5, 0.14), vec3(6.0), smoothstep(0.02, 0.16, uSunDir.y)) * smoothstep(-0.01, 0.01, d.y) * open; // reddens as it sets
        c += uSunColor * (0.05 * pow(sunward, 24.0) + 0.05 * pow(sunward, 160.0)) * smoothstep(0.2, 0.6, uCloud) * smoothstep(-0.05, 0.03, uSunDir.y); // behind a deck: only a wide pale glow
        vec3 q = d * 160.0, cell = floor(q);
        float star = step(0.9965, starHash(cell)) * smoothstep(0.32, 0.05, length(fract(q) - 0.5));
        c += star * starHash(cell + 7.0) * 0.8 * open * smoothstep(0.75, 1.0, uNight) * smoothstep(0.05, 0.4, d.y);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  dome.name = 'sky';
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.onBeforeRender = (r, s, cam) => { dome.matrixWorld.copyPosition(cam.matrixWorld); dome.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, dome.matrixWorld); };
  scene.add(dome);

  let target = ctx.hour;
  ctx.setHour = (h, instant) => {
    target = ((h % 24) + 24) % 24;
    if (instant) ctx.hour = target;
  };

  const S = {};
  for (const k of COLORS) S[k] = new THREE.Color();
  function blend(hour) {
    let i = frames.findIndex(f => f.hour > hour);
    if (i < 0) i = 0;
    const b = frames[i], a = frames[(i + frames.length - 1) % frames.length];
    const k = ((hour - a.hour + 24) % 24) / ((b.hour - a.hour + 24) % 24);
    for (const n of NUMBERS) S[n] = a[n] + (b[n] - a[n]) * k;
    const swap = !a.moon !== !b.moon;
    // Between night and day, colours change by ratio, as eyes do; a straight blend is ten times brighter within minutes of 4:30.
    if (swap) for (const c of COLORS) for (const q of ['r', 'g', 'b']) S[c][q] = Math.max(a[c][q], 1e-4) ** (1 - k) * Math.max(b[c][q], 1e-4) ** k;
    else for (const c of COLORS) S[c].lerpColors(a[c], b[c], k);
    if (swap) { // sun and moon trade places: dim out, swap, dim in
      const f = k < 0.5 ? a : b;
      S.sunAz = f.sunAz; S.sunEl = f.sunEl; S.sunIntensity *= Math.abs(1 - 2 * k);
      if (!f.moon && f === b) { const up = 2 * k - 1; S.sunEl = -2 + (f.sunEl + 2) * up; S.sunAz = f.sunAz - 1.2 * (f.sunEl - S.sunEl); } // the sun comes up over the edge, along its slanting path
    } else {
      S.sunAz = a.sunAz + (((b.sunAz - a.sunAz + 540) % 360) - 180) * k;
      S.sunEl = a.sunEl + (b.sunEl - a.sunEl) * k;
    }
  }
  const direction = (out, az, el) => {
    az *= Math.PI / 180; el *= Math.PI / 180;
    return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  };

  ctx.onUpdate(dt => {
    const gap = ((target - ctx.hour + 36) % 24) - 12;
    ctx.hour = Math.abs(gap) < 0.004 ? target : (ctx.hour + gap * Math.min(1, dt * 2.2) + 24) % 24;
    blend(ctx.hour);
    for (const fn of ctx.skyFilters) fn(S, ctx); // season, weather and extras adjust the blended look here

    U.uNight.value = S.uNight; U.uGolden.value = S.uGolden; U.uBlue.value = S.uBlue;
    direction(U.uSunDir.value, S.sunAz, S.sunEl);
    direction(ctx.lightDir, S.sunAz, Math.max(S.sunEl, 4));
    U.uSunColor.value.copy(S.sunColor).multiplyScalar(S.sunIntensity);
    U.uSkyColor.value.copy(S.skyTop);
    U.uHorizonColor.value.copy(S.skyHorizon);
    hemi.position.set(ctx.origin.x, 1, ctx.origin.z); // three reads "up" off its place in the world
    sun.color.copy(S.sunColor); sun.intensity = S.sunIntensity;
    hemi.color.copy(S.hemiSky); hemi.groundColor.copy(S.hemiGround); hemi.intensity = S.hemiIntensity * (ctx.quality ? 1 : 1.3); // quality 0 has no adapting eye and no bounce
    scene.fog.color.copy(S.fogColor); scene.fog.density = S.fogDensity;
    renderer.toneMappingExposure = S.exposure;
    // shadows.js runs next and moves the light so its shadow box fits the view.
    sun.target.position.copy(camera.position);
    sun.position.copy(camera.position).addScaledVector(ctx.lightDir, 1800);
  });
}
