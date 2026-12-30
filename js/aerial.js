// Aerial perspective: replaces three's fog chunks, so every material with fog gets it (instanced, custom, mirrored).
//
// Two layers of air: a thin even one, and haze that hugs the street and thins with height. Both are integrated exactly
// along the view ray, so there is no marching. Light scattered into the ray starts bluish and near the fog colour, and
// ends as the sky dome's own colour in that direction, which is why the horizon has no seam.
// Fog with a body (drifting banks, shafts, lamp halos) is rays.js: a pass over the finished picture. It uses the air colour below, so both end in the
// same horizon. Where that pass does not draw (mirror, low quality), the same fog is added here as one even layer.
// Additive materials (light trails, glows) should set `defines: { FOG_FADE_ONLY: '' }`: they fade but add no haze of their own.
import { SKY_GLSL } from './env.js';
import { blue } from './bluehour.js';

// The dome's own function under private names (facades already declare the originals), so the two can never drift apart.
const SKY = SKY_GLSL.replace(/\bskyColor\b/g, 'fogSky').replace(/\bu(SunDir|SunColor|SkyColor|HorizonColor)\b/g, 'uFog$1');
const SEEN = 28000; // metres one sees in clear air near the ground
export const FOG_H = 38; // metres over which street fog thins out
const az = blue.sunAz * Math.PI / 180, WEST = `${Math.sin(az).toFixed(5)}, ${(-Math.cos(az)).toFixed(5)}`;

// What the air between the eye and a point looks like in direction d. amount: how much of it there is, 0..1.
// Needs the uniforms in THREE.UniformsLib.fog. Also pasted into rays.js.
export const AIR_GLSL = `
    uniform vec3 fogColor, uFogSunDir, uFogSunColor, uFogSkyColor, uFogHorizonColor; uniform vec4 uFogAir, uFogGlow; // air: cloud, rain, snowfall, height of the land round the camera (particles.js). glow.z: fog to add here, -1 where rays.js draws it; glow.w: 1 in the clear air of the city
    ${SKY}
    // ponytail: copies of the light bluehour.js (afterglow) and golden.js (low band) add over the dome. Without them a line
    // shows where the water meets the glow. If those formulas change, change these; better, move all three into SKY_GLSL.
    vec3 fogGlow(vec3 d) {
      float h = max(d.y, 0.0);
      vec2 flatD = d.xz / max(length(d.xz), 1e-4);
      float w = 0.5 + 0.5 * dot(flatD, vec2(${WEST})), w3 = w * w * w;
      vec3 c = uFogGlow.x * (vec3(0.52, 0.19, 0.02) * exp(-h * 15.0) * w3 * w + vec3(0.09, 0.025, 0.05) * exp(-h * 5.0) * w3);
      float q = length(d.xz - uFogSunDir.xz / max(length(uFogSunDir.xz), 1e-4));
      return c + uFogGlow.y * uFogSunColor * vec3(1.0, 0.7, 0.55) * 0.09 * exp(-h * 11.0 - q * q * 5.0) * (1.0 - smoothstep(0.35, 0.62, q));
    }
    // Haze passed between y = 0 and y. Mirrored below 0, so a reflected ray (camera under the water) crosses the right amount.
    float fogColumn(float y, float H) { return sign(y) * H * (1.0 - exp(-abs(y) / H)); }
    // Mean of exp(-height / H) along a ray that climbs dy.
    float fogMean(float y0, float dy, float H) { return abs(dy) > 0.5 ? (fogColumn(y0 + dy, H) - fogColumn(y0, H)) / dy : exp(-abs(y0) / H); }
    vec3 airLight(vec3 d, float amount) {
      float s = max(dot(d, uFogSunDir), 0.0);
      vec3 near = mix(fogColor, uFogSkyColor, 0.35 * (1.0 - 0.7 * uFogAir.x)) + uFogSunColor * 0.05 * s * s * s * s;
      vec3 sky = fogSky(d) + fogGlow(d); if (uFogGlow.w <= 0.0) return mix(near, sky, amount);
      // Clear air: bluish all round, bright only within 25 degrees of the sun, dark at night with a little of the city's own light along the ground. Only the last kilometres take the colour of the dome.
      float day = smoothstep(0.03, 0.25, dot(uFogHorizonColor, vec3(0.333)));
      vec3 thin = mix(mix(fogColor, uFogSkyColor, 0.35 + 0.25 * uFogGlow.y), sky, smoothstep(0.906, 1.0, s)) * mix(0.2, 1.0, day) + vec3(0.017, 0.012, 0.011) * (1.0 - day) * exp(-abs(d.y) * 14.0);
      return mix(mix(near, sky, amount), mix(thin, sky, amount * amount), uFogGlow.w);
    }`;

export function patch(THREE, uniforms) {
  // How shared uniforms reach every material: three clones uniform values, but keeps a plain object by reference,
  // so an object with getters always reads the live value. Numbers would be copied once: pack them in such a vector.
  const live = u => ({ get x() { return u.value.x ?? u.value.r; }, get y() { return u.value.y ?? u.value.g; }, get z() { return u.value.z ?? u.value.b; } });
  const { uCloud, uRain, uSnowfall, uBlue, uGolden } = uniforms;
  const clear = () => 1 - THREE.MathUtils.smoothstep(uCloud.value, 0.25, 0.8);
  const extra = {
    uFogSunDir: { value: live(uniforms.uSunDir) }, uFogSunColor: { value: live(uniforms.uSunColor) },
    uFogSkyColor: { value: live(uniforms.uSkyColor) }, uFogHorizonColor: { value: live(uniforms.uHorizonColor) },
    uFogAir: { value: { get x() { return uCloud.value; }, get y() { return uRain.value; }, get z() { return uSnowfall.value; }, get w() { return uniforms.uLie?.value.x ?? 0; } } },
    uFogGlow: { value: { get x() { return uBlue.value ** 2 * clear(); }, get y() { return uGolden.value * clear(); }, get z() { const b = uniforms.uFogBody; return !b ? 0 : b.drawn?.() ? -1 : b.value.x; }, get w() { return uniforms.uLie ? 1 - THREE.MathUtils.smoothstep(uCloud.value, 0.15, 0.55) : 0; } } },
  };
  Object.assign(THREE.UniformsLib.fog, extra);                                       // custom ShaderMaterials (water)
  for (const s of Object.values(THREE.ShaderLib)) if (s.uniforms.fogColor) Object.assign(s.uniforms, extra); // built-ins

  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vFogView;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vFogView = mvPosition.xyz;\n#endif';
  C.fog_pars_fragment = `#ifdef USE_FOG
    uniform float fogDensity;
    varying vec3 vFogView;
    ${AIR_GLSL}
    vec3 aerial(vec3 c) {
      float dist = max(length(vFogView), 0.001);
      vec3 d = (vFogView * mat3(viewMatrix)) / dist; // v * M = transpose(M) * v: view to world
      float wetAir = clamp(uFogAir.y + uFogAir.z, 0.0, 1.0);
      float H = 75.0 + 40.0 * uFogAir.x + 60.0 * wetAir; // bad weather fills the canyons to the roofs
      float y0 = cameraPosition.y - uFogAir.w, dy = d.y * dist, low = fogMean(y0, dy, H);
      float haze = sqrt(fogDensity * 0.00045);                   // evens out the keyframes: noon still has some, rain never blinds
      float depth = haze * dist * (0.75 + 1.5 * low) * (uFogGlow.z < 0.0 ? 1.0 : 1.0 + 0.35 * uFogAir.y + 0.6 * uFogAir.z);
      depth = pow(depth, 1.35) * smoothstep(0.0, 0.36, depth);   // the first blocks stay crisp (a bright evening haze would lift every shadow there), then it closes in
      depth = mix(depth, ${(3.912 / SEEN).toExponential(4)} * dist * exp(-abs(cameraPosition.y + 0.5 * dy) / 1200.0), uFogGlow.w); // by Koschmieder: 2 % of the contrast is left at SEEN metres
      depth += 5.0 * smoothstep(3500.0, 6000.0, dist);           // the water's far edge always ends inside the haze
      if (uFogGlow.z > 0.0) depth += uFogGlow.z * dist * fogMean(y0, dy, ${FOG_H.toFixed(1)});
      vec3 T = exp(-depth * vec3(0.86, 1.0, 1.16));              // blue leaves the surface colour first
      #ifdef FOG_FADE_ONLY
        return c * T;
      #endif
      return c * T + airLight(d, 1.0 - T.g) * (1.0 - T);
    }
  #endif`;
  C.fog_fragment = '#ifdef USE_FOG\n gl_FragColor.rgb = aerial(gl_FragColor.rgb);\n#endif';
}
