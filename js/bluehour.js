// Blue hour: the dusk keyframe, the afterglow in the west, and a clean golden -> dusk -> night blend.
import * as THREE from 'three';

// The sun is under the horizon here: its colour tints the western sky and haze, and install() keeps it off the walls.
export const blue = {
  hour: 19.9, sunAz: 276, sunEl: -7, sunColor: '#ff9468', sunIntensity: 0.9, hemiSky: '#5a7dbd', hemiGround: '#3b3b4e', hemiIntensity: 1.5,
  skyTop: '#142c66', skyHorizon: '#4c6499', fogColor: '#425a86', fogDensity: 0.00042, exposure: 1.0, uNight: 0.7,
};

export function install(ctx) {
  const { scene, sun, uniforms: U } = ctx, smooth = THREE.MathUtils.smoothstep;

  // Afterglow: a band of added light around the place where the sun went down. Stars and the moon disc are in env.js.
  // aerial.js repeats this formula for the haze (fogGlow): change both together. A whole sphere, drawn before the
  // city (opaque pass, still additive), so the water covers it: no gap past its far edge and no doubled glow on it.
  const az = blue.sunAz * Math.PI / 180, uGlow = { value: 0 };
  const glow = new THREE.Mesh(new THREE.SphereGeometry(5900, 32, 16), new THREE.ShaderMaterial({
    uniforms: { uGlow, uWest: { value: new THREE.Vector2(Math.sin(az), -Math.cos(az)) } },
    side: THREE.BackSide, transparent: false, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vDir; uniform float uGlow; uniform vec2 uWest;
      void main(){
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0), w = 0.5 + 0.5 * dot(d.xz / max(length(d.xz), 1e-4), uWest);
        vec3 c = vec3(0.52, 0.19, 0.02) * exp(-h * 15.0) * w * w * w * w + vec3(0.09, 0.025, 0.05) * exp(-h * 5.0) * w * w * w;
        gl_FragColor = vec4(c * uGlow, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  glow.name = 'afterglow';
  glow.frustumCulled = false;
  glow.renderOrder = -9;
  glow.onBeforeRender = (r, s, cam) => { glow.matrixWorld.copyPosition(cam.matrixWorld); glow.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, glow.matrixWorld); };
  scene.add(glow);

  // Orange straight to blue passes through magenta. Halfway, pull towards a pale peach horizon under a clear blue top.
  const mid = { skyTop: new THREE.Color('#2c5aa0'), skyHorizon: new THREE.Color('#d0a288'), fogColor: new THREE.Color('#8c8ea8') };
  ctx.onSky(S => {
    const clear = 1 - smooth(U.uCloud.value, 0.25, 0.8), k = 4 * S.uGolden * S.uBlue * clear;
    for (const c in mid) S[c].lerp(mid[c], 0.3 * k);
    S.fogDensity *= 1 - 0.2 * k;
    uGlow.value = Math.pow(Math.max(S.uBlue, 0), 2) * clear;
    glow.visible = uGlow.value > 0.003;
  });

  // Once the sun is down its colour stays in the sky (uSunColor) but no beam reaches the city.
  ctx.onUpdate(() => { sun.intensity *= smooth(U.uSunDir.value.y, -0.06, 0.04); });
}
