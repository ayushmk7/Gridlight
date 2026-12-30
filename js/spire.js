// Art deco crowns. Every crown is built in metres on its own top tier and merged into one mesh (1 draw call),
// so ribs and steps keep their thickness on any footprint. Beacons are one Points object.
import * as THREE from 'three';
import { addRim } from './rim.js';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { crownArrays } from './crowns.js';

function crownMaterial(ctx) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, shadowSide: THREE.DoubleSide }); // shadows as the walls have them: one program less
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aPart; varying vec3 vCrownPos; varying float vFoot; flat varying vec2 vPart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrownPos = (modelMatrix * vec4(position, 1.0)).xyz; vFoot = aPart.y; vPart = aPart.xz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${UNIFORMS_GLSL}${ctx.noiseGLSL}${SKY_GLSL}
        varying vec3 vCrownPos; varying float vFoot; flat varying vec2 vPart;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 N = normalize(inverseTransformDirection(normal, viewMatrix)), V = normalize(vCrownPos - cameraPosition);
          bool lamp = vPart.x > 2.5, metal = vPart.x > 0.5 && !lamp, copper = metal && vPart.x > 1.5;
          float foot = clamp(vFoot, 0.0, 200.0), up = clamp(N.y, 0.0, 1.0), dist = length(vCrownPos - cameraPosition);
          float across = dot(vCrownPos, normalize(vec3(-N.z, 0.0, N.x) + 1e-5)); // metres along the face
          float grain = noise2(vec2(across, vCrownPos.y) * vec2(0.9, 0.25) + vPart.y * 50.0);
          float detail = 1.0 - smoothstep(150.0, 500.0, dist);
          float shine = 0.0;
          if (copper) {
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.10, 0.06), 0.45 * smoothstep(0.45, 0.9, grain)); // patina worn to brown
            float seam = abs(fract(across / 1.1) - 0.5) * 1.1;
            diffuseColor.rgb *= 1.0 - 0.45 * detail * (1.0 - smoothstep(0.03, 0.10, seam)) * step(up, 0.95);
            roughnessFactor = 0.55; metalnessFactor = 0.35; shine = 0.22;
          } else if (metal) {
            diffuseColor.rgb *= 0.85 + 0.2 * grain;
            roughnessFactor = 0.3 + 0.12 * grain; metalnessFactor = 0.9; shine = 0.8;
          } else if (lamp) {
            roughnessFactor = 0.12; shine = 0.25;
          } else {
            diffuseColor.rgb *= 0.88 + 0.16 * grain;
            diffuseColor.rgb *= 1.0 - 0.18 * detail * (1.0 - smoothstep(0.02, 0.07, abs(fract(vCrownPos.y / 1.4) - 0.5) * 1.4)) * step(up, 0.5);
          }
          float snow = uSnow * smoothstep(0.3, 0.8, N.y);
          diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.25 * uWet), vec3(0.82, 0.85, 0.9), snow);
          roughnessFactor = mix(roughnessFactor * (1.0 - 0.4 * uWet), 0.9, snow);
          metalnessFactor *= 1.0 - snow;

          // No environment map: mirror the analytic sky, and a dim city below the horizon.
          vec3 R = reflect(V, N);
          float fres = pow(clamp(1.0 + dot(V, N), 0.0, 1.0), 5.0);
          vec3 sky = skyColor(R) * mix(0.35, 1.0, smoothstep(-0.35, 0.1, R.y));
          vec3 spec = metal ? diffuseColor.rgb : vec3(1.0);
          totalEmissiveRadiance += sky * mix(spec * shine, vec3(1.0), fres * (metal || lamp ? 0.6 : 0.08)) * (1.0 - snow);

          float on = smoothstep(0.12, 0.75, uNight);
          vec3 warm = mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.74, 0.44), vPart.y);
          if (lamp) totalEmissiveRadiance += warm * on * (1.0 + 0.7 * exp(-foot * 0.3));
          else totalEmissiveRadiance += diffuseColor.rgb * warm * on * (metal ? 0.6 : 0.75) * exp(-foot / 3.5) * (1.0 - 0.8 * up); // uplights on each setback
          totalEmissiveRadiance = clamp(totalEmissiveRadiance, 0.0, 20.0);
        }`);
  };
  mat.customProgramCacheKey = () => 'crown';
  return addRim(mat, ctx, 0.35);
}




// Crowns of one tile of the city: list from tilemesh.js, [{ x, y, z, w, d, yaw, seed, tint }], in the tile's own metres, or what crownArrays() of crowns.js made of it.
let shared = null;
export function crownMesh(ctx, list) {
  const A = Array.isArray(list) ? crownArrays(list) : list;
  const g = new THREE.BufferGeometry(); for (const name in A) g.setAttribute(name, new THREE.BufferAttribute(A[name], 3));
  const mesh = new THREE.Mesh(g, shared ??= crownMaterial(ctx)); mesh.name = 'tile crowns'; mesh.castShadow = mesh.receiveShadow = true; return mesh;
}
