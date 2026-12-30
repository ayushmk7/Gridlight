// Fresnel rim light. The scene has no environment map, so three adds no sky reflection at grazing angles;
// this puts it back: sky where the reflection points up, dim street (warm at night) where it points down,
// and the sun, already shadowed, when it stands behind the object. Works on Standard, Physical and Lambert.
// Call it after setting your own onBeforeCompile. Calling it again only changes the strength.
const PARS = `#include <common>
uniform vec3 uRimSky, uRimHorizon; uniform float uRimNight, uRimStrength;`;

// Runs after the light loops: directLight still holds the sun (view space, times its shadow).
const RIM = `#include <aomap_fragment>
{
  float rimE = 1.0 - min(abs(dot(geometryViewDir, normal)), 1.0); // abs: smooth normals can turn past the silhouette
  float rimF = rimE * rimE * rimE;                                // no pow(), so no bad base
  float rimUp = dot(reflect(-geometryViewDir, normal), viewMatrix[1].xyz); // world y of the reflection
  vec3 rimC = rimE * rimE * mix(uRimHorizon * 0.12 + vec3(0.16, 0.085, 0.035) * uRimNight,
    mix(uRimHorizon, uRimSky, clamp(rimUp, 0.0, 1.0)) * 0.7, smoothstep(-0.15, 0.35, rimUp));
  // sky: Schlick (5th power). Sun: 3rd power, a wider edge, as cloth and dusty paint scatter it forward.
  #if NUM_DIR_LIGHTS > 0
    float rimBack = max(-dot(geometryViewDir, directLight.direction), 0.0);
    rimC += directLight.color * (0.22 * rimBack * rimBack * smoothstep(-0.2, 0.3, dot(normal, directLight.direction)));
  #endif
  totalEmissiveRadiance += rimC * (rimF * uRimStrength);
}`;

export function addRim(material, ctx, strength = 1) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey, U = ctx.uniforms;
  if (before.rimStrength) { before.rimStrength.value = strength; return material; }
  const uRimStrength = { value: strength };
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    Object.assign(shader.uniforms, { uRimSky: U.uSkyColor, uRimHorizon: U.uHorizonColor, uRimNight: U.uNight, uRimStrength });
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', PARS).replace('#include <aomap_fragment>', RIM);
  };
  material.onBeforeCompile.rimStrength = uRimStrength;
  // three's default key prints the current onBeforeCompile, which is now this wrapper: add the one inside it.
  material.customProgramCacheKey = function () { return key.call(this) + before + '|rim'; };
  return material;
}
