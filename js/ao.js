// Ground-truth style ambient occlusion: half-res horizon search on the scene depth, a plane-aware blur, a depth-aware upsample.
// Off: ?ao=off, or __ctx.ao.enabled = false at runtime.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = 'void main(){ gl_Position = vec4(position.xy, 1., 1.); }';

// Inverse view depth (1/m) is linear in screen space on any plane, so the filters can predict it exactly.
const DEPTH = /* glsl */`
precision highp float;
precision highp sampler2D;
uniform sampler2D tDepth;
uniform vec2 uNearFar;
float invZ(float d){ return mix(1. / uNearFar.x, 1. / uNearFar.y, d); }
float depthAt(ivec2 p){ return texelFetch(tDepth, clamp(p, ivec2(0), textureSize(tDepth, 0) - 1), 0).r; }
`;

const AO_FRAG = DEPTH + /* glsl */`
uniform vec2 uTan;       // half-angle tangents of the view, x and y
uniform float uFogDensity, uFar, uCamY;
uniform vec3 uUp, uAir;  // world up in view space; cloud, rain, snowfall
out vec4 o;
const int SLICES = 2, STEPS = 5;
vec3 posAt(ivec2 p){
  p = clamp(p, ivec2(0), textureSize(tDepth, 0) - 1);
  vec2 ndc = (vec2(p) + .5) / vec2(textureSize(tDepth, 0)) * 2. - 1.;
  return vec3(ndc * uTan, -1.) / invZ(texelFetch(tDepth, p, 0).r);
}
// One-sided difference from the side that continues the surface, so normals stay clean at silhouettes.
float rough = 0.; // how badly neither side continues the surface: leaves, not walls
vec3 slope(ivec2 p, ivec2 s, vec3 P, float z0){
  float a = invZ(depthAt(p - s)), a2 = invZ(depthAt(p - 2 * s)), b = invZ(depthAt(p + s)), b2 = invZ(depthAt(p + 2 * s));
  float ea = abs(2. * a - a2 - z0), eb = abs(2. * b - b2 - z0);
  rough += min(ea, eb) / (z0 * z0); // metres
  return ea < eb ? P - posAt(p - s) : posAt(p + s) - P;
}
// How much of the surface's own light gets through the air. Mirrors the haze in aerial.js: keep the two in step.
float clearAir(vec3 P, float dist){
  float H = 75. + 40. * uAir.x + 60. * clamp(uAir.y + uAir.z, 0., 1.), dy = dot(P, uUp), y1 = uCamY + dy;
  float col0 = sign(uCamY) * H * (1. - exp(-abs(uCamY) / H)), col1 = sign(y1) * H * (1. - exp(-abs(y1) / H));
  float low = abs(dy) > .5 ? (col1 - col0) / dy : exp(-abs(uCamY) / H);
  float k = uFogDensity * dist * (.75 + 1.5 * low) * (1. + .35 * uAir.y + .6 * uAir.z);
  return exp(-pow(k, 1.35) * smoothstep(0., .36, k));
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  float d = depthAt(p), iz = invZ(d);
  o = vec4(1., iz, 0., 1.);
  if (d >= 1.) return;
  vec3 P = posAt(p);
  float dist = length(P), air = clearAir(P, dist);
  float strength = air * sqrt(air) * (1. - smoothstep(uFar * .5, uFar, dist));
  strength *= smoothstep(.5, 1.5, dist); // the roof of a cab round the lens: the search would reach a few centimetres there and smear them
  if (strength < .02) return;
  vec3 V = -P / dist, N = normalize(cross(slope(p, ivec2(1, 0), P, iz), slope(p, ivec2(0, 1), P, iz)));
  if (dot(N, V) < 0.) N = -N;
  strength *= 1. - smoothstep(.02, .25, rough); // leaves and grass already carry their own shade, and their depth is noise
  // Metres: about 2.5 at street level for kerbs, cars and people, up to 22 from the air for setbacks and street walls.
  float R = mix(2.5, 22., smoothstep(15., 450., dist));
  float px = float(textureSize(tDepth, 0).y) * .5 / uTan.y;
  float rpx = min(R * iz * px, 160.);
  if (rpx < 3.) return;
  // 4x4 ordered noise: the blur below averages exactly one tile, so no pattern and no banding survive.
  ivec2 c = ivec2(gl_FragCoord.xy) & 3;
  float n1 = (float((c.x + c.y * 4) * 7 % 16) + .5) / 16., n2 = (float((c.x * 4 + c.y) * 11 % 16) + .5) / 16.;
  float vis = 0.;
  for (int s = 0; s < SLICES; s++) {
    float phi = (float(s) + n1) * 3.14159265 / float(SLICES);
    vec2 w = vec2(cos(phi), sin(phi));
    vec3 T = vec3(w, 0.); T = normalize(T - V * dot(T, V));
    vec3 A = cross(T, V), Np = N - A * dot(N, A);
    float len = max(length(Np), 1e-4), n = sign(dot(T, Np)) * acos(clamp(dot(Np, V) / len, 0., 1.));
    vec2 low = vec2(cos(n + 1.5707963), cos(n - 1.5707963)), hor = low;
    for (int i = 0; i < STEPS; i++) {
      float t = (float(i) + n2) / float(STEPS);
      ivec2 off = ivec2(round(w * (1.5 + t * t * rpx)));
      vec3 a = posAt(p + off) - P, b = posAt(p - off) - P;
      float la = max(length(a), 1e-4), lb = max(length(b), 1e-4);
      // Samples fade out with 3D distance: a tower in front of a far wall leaves no halo on it.
      vec2 s = mix(low, vec2(dot(a, V) / la, dot(b, V) / lb), 1. - smoothstep(.4 * R, R, vec2(la, lb)));
      hor = mix(hor, s, mix(vec2(.3), vec2(1.), step(hor, s))); // light passes behind thin things: a tree does not black out the wall it stands before
    }
    vec2 h = vec2(acos(clamp(hor.x, -1., 1.)), -acos(clamp(hor.y, -1., 1.)));
    h = n + clamp(h - n, -1.5707963, 1.5707963);
    vec2 arc = cos(n) + 2. * h * sin(n) - cos(2. * h - n);
    vis += len * (arc.x + arc.y) * .25;
  }
  vis = clamp(vis / float(SLICES), 0., 1.);
  o.r = mix(1., vis, strength * smoothstep(3., 8., rpx));
}`;

const BLUR_FRAG = /* glsl */`
precision highp float;
precision highp sampler2D;
uniform sampler2D tAO;
uniform ivec2 uDir;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tAO, 0) - 1;
  vec2 c = texelFetch(tAO, p, 0).rg, s[5];
  for (int i = 0; i < 5; i++) s[i] = texelFetch(tAO, clamp(p + uDir * (i - 2), ivec2(0), hi), 0).rg;
  float l = c.g - s[1].g, r = s[3].g - c.g, g = abs(l) < abs(r) ? l : r;
  float sum = 0., wsum = 0.;
  for (int i = 0; i < 5; i++) {
    float k = float(i - 2), err = abs(s[i].g - c.g - g * k) / c.g;
    float w = (abs(k) > 1.5 ? .5 : 1.) * exp(-err * 120.); // 4-wide box: one noise tile
    sum += s[i].r * w; wsum += w;
  }
  o = vec4(sum / wsum, c.g, 0., 1.);
}`;

const APPLY_FRAG = DEPTH + /* glsl */`
uniform sampler2D tDiffuse, tAO;
uniform float uIntensity, uExposure;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tAO, 0) - 1;
  o = texelFetch(tDiffuse, p, 0);
  float d = depthAt(p), ao = 1.;
  if (d < 1.) {
    float iz = invZ(d), sum = 0., wsum = 0.;
    vec2 f = fract(vec2(p) * .5);
    for (int i = 0; i < 4; i++) {
      ivec2 k = ivec2(i & 1, i >> 1);
      vec2 s = texelFetch(tAO, min(p / 2 + k, hi), 0).rg, b = mix(1. - f, f, vec2(k));
      float w = (b.x * b.y + .02) / (.002 + abs(s.g - iz) / iz);
      sum += s.r * w; wsum += w;
    }
    ao = mix(.25, 1., pow(clamp(sum / wsum, 0., 1.), uIntensity)); // floor: light bounces, and tree crowns stay green
    // Occlusion only dims ambient light. Lit windows, lamps and sunlit walls keep most of theirs.
    float lum = max(o.r, max(o.g, o.b)) * uExposure; // brightest channel: a red lamp is bright too
    ao = mix(ao, 1., .85 * smoothstep(.45, 1.5, lum));
  }
  o.rgb *= ao;
}`;

class AOPass extends Pass {
  constructor(ctx, w, h) {
    super();
    this.ctx = ctx;
    this.intensity = 1.3;
    this.far = 1600; // m
    const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.a = target();
    this.b = target();
    const depth = { tDepth: { value: null }, uNearFar: { value: new THREE.Vector2() } };
    const quad = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));
    this.search = quad(AO_FRAG, { ...depth, uTan: { value: new THREE.Vector2() }, uFogDensity: { value: 0 }, uFar: { value: 0 }, uCamY: { value: 0 }, uUp: { value: new THREE.Vector3() }, uAir: { value: new THREE.Vector3() } });
    this.blur = quad(BLUR_FRAG, { tAO: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.apply = quad(APPLY_FRAG, { ...depth, tDiffuse: { value: null }, tAO: { value: this.a.texture }, uIntensity: { value: 1 }, uExposure: { value: 1 } });
    this.setSize(w, h);
  }
  setSize(w, h) {
    for (const t of [this.a, this.b]) t.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
  }
  draw(renderer, quad, target) {
    renderer.setRenderTarget(target);
    quad.render(renderer);
  }
  render(renderer, write, read) {
    const { camera, scene, sceneTarget, uniforms: U } = this.ctx, s = this.search.material.uniforms, b = this.blur.material.uniforms, u = this.apply.material.uniforms;
    s.tDepth.value = sceneTarget.depthTexture; // shared with apply
    s.uNearFar.value.set(camera.near, camera.far);
    s.uTan.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
    s.uFogDensity.value = Math.sqrt((scene.fog?.density ?? 0) * 0.00045); // as in aerial.js
    s.uFar.value = this.far;
    s.uCamY.value = camera.matrixWorld.elements[13];
    s.uUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    s.uAir.value.set(U.uCloud.value, U.uRain.value, U.uSnowfall.value);
    this.draw(renderer, this.search, this.a);
    b.tAO.value = this.a.texture; b.uDir.value.set(1, 0);
    this.draw(renderer, this.blur, this.b);
    b.tAO.value = this.b.texture; b.uDir.value.set(0, 1);
    this.draw(renderer, this.blur, this.a);
    u.tDiffuse.value = read.texture;
    u.uIntensity.value = this.intensity * (1 + 0.5 * THREE.MathUtils.smoothstep(U.uCloud.value, 0.2, 1)); // no sun, no shadows: this alone holds things to the ground
    u.uExposure.value = renderer.toneMappingExposure;
    this.draw(renderer, this.apply, write);
  }
}

export function install(ctx) {
  if (!ctx.quality) return;
  ctx.postPasses.push({ order: 10, make: (c, w, h) => {
    const pass = ctx.ao = new AOPass(c, w, h);
    pass.enabled = new URLSearchParams(location.search).get('ao') !== 'off';
    return pass;
  } });
}
