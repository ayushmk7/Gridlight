// Temporal anti-aliasing: the main picture is shaken by less than a pixel (Halton 2, 3) and blended with what was there before.
// The past is found through the depth buffer, clipped to the colours around the pixel (YCoCg), and dropped wherever the depth seen
// there last frame does not fit: that is the reactive mask which keeps the hero, cars and cables from leaving ghosts.
// Rain and snow write no depth, so while they fall the past counts for less. ctx.taa.enabled is the switch, also ?taa=off.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const RESOLVE = `
varying vec2 vUv; uniform sampler2D tNow, tOld; uniform highp sampler2D tDepth;
uniform mat4 uInv, uOldView; uniform vec4 uAxis; uniform vec2 uJitter; uniform float uFresh, uFall;
vec3 pack(vec3 c) { c /= 1.0 + max(c.r, max(c.g, c.b)); return vec3(dot(c, vec3(0.25, 0.5, 0.25)), 0.5 * (c.r - c.b), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 unpack(vec3 y) { vec3 c = max(vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z), 0.0); return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
vec4 old(vec2 uv, vec2 size) { // Catmull-Rom in five taps, so nothing softens while the camera moves
  vec2 p = uv * size, c = floor(p - 0.5) + 0.5, f = p - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w = w1 + w2, a = (c - 1.0) / size, m = (c + w2 / w) / size, b = (c + 2.0) / size;
  vec3 s = texture2D(tOld, vec2(m.x, a.y)).rgb * w.x * w0.y + texture2D(tOld, vec2(a.x, m.y)).rgb * w0.x * w.y + texture2D(tOld, m).rgb * w.x * w.y + texture2D(tOld, vec2(b.x, m.y)).rgb * w3.x * w.y + texture2D(tOld, vec2(m.x, b.y)).rgb * w.x * w3.y;
  return vec4(max(s / (w.x * w0.y + w0.x * w.y + w.x * w.y + w3.x * w.y + w.x * w3.y), 0.0), 1.0);
}
void main() {
  vec2 size = vec2(textureSize(tNow, 0)); ivec2 p = ivec2(gl_FragCoord.xy), hi = ivec2(size) - 1, at = p; float near = 1.0;
  vec3 m = vec3(0.0), v = vec3(0.0);
  for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) {
    ivec2 q = clamp(p + ivec2(x, y), ivec2(0), hi); vec3 c = pack(texelFetch(tNow, q, 0).rgb); float d = texelFetch(tDepth, q, 0).r;
    m += c; v += c * c; if (d < near) { near = d; at = q; }
  }
  m /= 9.0; v = sqrt(max(v / 9.0 - m * m, 0.0));
  vec3 now = pack(texture2D(tNow, vUv - uJitter / size).rgb); // shake taken out again: where the past is dropped, the picture still stands still
  vec2 u = (vec2(at) + 0.5) / size; vec4 w = uInv * vec4((u - uJitter / size) * 2.0 - 1.0, near * 2.0 - 1.0, 1.0); w /= w.w;
  vec4 o = uOldView * w; vec2 q = vUv + (o.xy / o.w * 0.5 + 0.5) - u + uJitter / size;
  float was = texture2D(tOld, q).a, due = min(o.w, 4000.0);
  float wrong = smoothstep(0.03, 0.12, abs(was - due) / max(due, 0.5) - 0.02);
  float keep = 0.92 * (1.0 - wrong) * (1.0 - uFall) * (1.0 - uFresh);
  keep *= 1.0 - 0.7 * smoothstep(1.0, 8.0, length((q - vUv) * size)); // moving fast: a short memory, or thin things flicker
  if (q != clamp(q, 0.0, 1.0)) keep = 0.0;
  vec3 h = pack(old(q, size).rgb), e = v * 1.25 + 0.0015, r = (h - m) / e; float k = max(abs(r.x), max(abs(r.y), abs(r.z)));
  if (k > 1.0) h = m + (h - m) / k;
  gl_FragColor = vec4(unpack(mix(now, h, keep)), min(dot(uAxis, vec4(w.xyz, 1.0)), 4000.0));
}`;
const SHARPEN = `
uniform sampler2D tNew; uniform float uSharp;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), hi = textureSize(tNew, 0) - 1; vec3 c = texelFetch(tNew, p, 0).rgb, lo = c, up = c, s = vec3(0.0);
  for (int i = 0; i < 4; i++) { ivec2 o = i < 2 ? ivec2(i * 2 - 1, 0) : ivec2(0, i * 2 - 5); vec3 q = texelFetch(tNew, clamp(p + o, ivec2(0), hi), 0).rgb; s += q; lo = min(lo, q); up = max(up, q); }
  gl_FragColor = vec4(clamp(c + (c - s * 0.25) * uSharp, lo, up), 1.0); // never beyond its neighbours: no halos
}`;
const halton = (i, b) => { let f = 1, r = 0; for (; i; i = Math.floor(i / b)) r += (f /= b) * (i % b); return r; };

class TAAPass extends Pass {
  constructor(ctx, w, h) {
    super();
    this.ctx = ctx; this.sharp = 0.35;
    const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }), quad = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));
    this.old = target(); this.next = target();
    this.view = new THREE.Matrix4(); this.last = new THREE.Matrix4(); this.move = new THREE.Matrix4(); this.eye = new THREE.Vector3(); this.from = new THREE.Vector3();
    this.resolve = quad(RESOLVE, { tNow: { value: null }, tOld: { value: null }, tDepth: { value: null }, uInv: { value: new THREE.Matrix4() }, uOldView: { value: new THREE.Matrix4() }, uJitter: { value: new THREE.Vector2() }, uAxis: { value: new THREE.Vector4() }, uFresh: { value: 1 }, uFall: { value: 0 } });
    this.sharpen = quad(SHARPEN, { tNew: { value: null }, uSharp: { value: 0 } });
    this.setSize(w, h);
  }
  setSize(w, h) { this.old.setSize(w, h); this.next.setSize(w, h); this.fresh = true; }
  render(renderer, write, read) {
    const { camera, sceneTarget, uniforms: U, taa, origin: O } = this.ctx, u = this.resolve.material.uniforms, C = this.eye.setFromMatrixPosition(camera.matrixWorld); if (O) { C.x += O.x; C.z += O.z; }
    // Everything counts from the camera: 14 km from the middle, the single precision of the graphics card is a tenth of a pixel off in each frame, and the past smears.
    this.view.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix);
    if (this.fresh) { this.last.copy(this.view); this.from.copy(C); }
    u.uInv.value.copy(this.view).invert(); u.uOldView.value.multiplyMatrices(this.last, this.move.makeTranslation(C.x - this.from.x, C.y - this.from.y, C.z - this.from.z));
    const e = this.view.elements; u.uAxis.value.set(e[3], e[7], e[11], e[15]); // distance along the view
    u.tNow.value = read.texture; u.tOld.value = this.old.texture; u.tDepth.value = sceneTarget.depthTexture;
    u.uJitter.value.copy(taa.jitter); u.uFresh.value = +this.fresh; u.uFall.value = 0.75 * Math.min(1, 3 * (U.uRain.value + U.uSnowfall.value));
    renderer.setRenderTarget(this.next); this.resolve.render(renderer);
    this.sharpen.material.uniforms.tNew.value = this.next.texture; this.sharpen.material.uniforms.uSharp.value = this.sharp;
    renderer.setRenderTarget(write); this.sharpen.render(renderer);
    [this.old, this.next] = [this.next, this.old];
    this.last.copy(this.view); this.from.copy(C); this.fresh = false;
  }
}

export function install(ctx) {
  if (!ctx.quality) return;
  let i = 0, pass = null, was = false;
  ctx.taa = {
    enabled: new URLSearchParams(location.search).get('taa') !== 'off', jitter: new THREE.Vector2(),
    get on() { const now = !!pass && this.enabled && pass.needsSwap; if (pass) { pass.enabled = now; if (now && !was) pass.fresh = true; } was = now; return now; }, // bloom.js clears needsSwap if the pass fails
    step() { i = i % 8 + 1; return this.jitter.set(halton(i, 2) - 0.5, halton(i, 3) - 0.5); }, // called by bloom.js just before the scene is drawn
  };
  ctx.postPasses.push({ order: 30, name: 'taa', make: (c, w, h) => { return pass = new TAAPass(c, w, h); } });
}
