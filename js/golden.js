// Golden hour: the keyframe, a sun that sinks into the cross-street slots, its glow.
import * as THREE from 'three';
import { UNIFORMS_GLSL } from './env.js';

const SLOT_AZ = 270.8; // streets run due west (270). A touch north of that lights the whole street and grazes one wall.

export const golden = {
  hour: 18.3, sunAz: SLOT_AZ, sunEl: 8.5, sunColor: '#ffa04e', sunIntensity: 5, hemiSky: '#829fdc', hemiGround: '#80634f', hemiIntensity: 1.15,
  skyTop: '#2a6cc0', skyHorizon: '#f0b283', fogColor: '#d9a884', fogDensity: 0.00036, exposure: 0.84, uNight: 0.25,
};

export function install(ctx) {
  const { uniforms: U, scene } = ctx, ease = THREE.MathUtils.smoothstep;
  const uAmount = { value: 0 }, uniforms = { ...U, uAmount };

  // Keep the sun lined up with the streets until it has set; the keyframes alone would swing it 11 degrees off by 19:00.
  // Under cloud, mute the sun further: looking straight at it, a wet street still blazes otherwise.
  ctx.onSky(S => {
    S.sunAz += (SLOT_AZ - S.sunAz) * ease(S.uGolden, 0, 0.5);
    S.sunIntensity *= 1 - 0.65 * S.uGolden * ease(U.uCloud.value, 0.4, 0.9);
  });

  const add = { uniforms, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending };

  // Glow: one quad facing the sun, just inside the sky dome (which draws the disc itself), so the skyline cuts it out.
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(9000, 5000), new THREE.ShaderMaterial({ ...add,
    vertexShader: `varying vec3 vDir; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vDir = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z = gl_Position.w; }`, // the city goes on behind the quad
    fragmentShader: `varying vec3 vDir; uniform float uAmount; ${UNIFORMS_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        vec2 q = vec2(length(cross(normalize(vec3(uSunDir.x, 0.0, uSunDir.z)), vec3(d.x, 0.0, d.z))), d.y - uSunDir.y);
        float r = length(q), up = smoothstep(-0.02, 0.01, d.y), risen = smoothstep(-0.03, 0.02, uSunDir.y);
        float halo = 0.28 * exp(-r * 16.0) * risen;
        float band = 0.09 * exp(-abs(d.y) * 11.0) * exp(-q.x * q.x * 5.0);               // low warm band along the horizon
        float edge = smoothstep(0.62, 0.35, q.x) * smoothstep(0.38, 0.2, abs(q.y));
        gl_FragColor = vec4(uSunColor * (halo + band * vec3(1.0, 0.7, 0.55)) * up * edge * uAmount, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` }));
  glow.renderOrder = -9;

  glow.frustumCulled = false; glow.visible = false; scene.add(glow);
  const at = new THREE.Vector3();
  ctx.onUpdate(() => {
    uAmount.value = U.uGolden.value * (1 - ease(U.uCloud.value, 0.25, 0.8));
    glow.visible = uAmount.value > 0.01;
    if (!glow.visible) return;
    const p = ctx.camera.position, d = U.uSunDir.value;
    glow.position.set(p.x + d.x * 5500, p.y + d.y * 5500, p.z + d.z * 5500);
    glow.lookAt(ctx.rel(p, at)); // lookAt() counts from the floating origin
  });
}
