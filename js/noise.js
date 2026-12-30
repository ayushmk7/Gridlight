// Hash, value noise, fbm, height-to-normal and roughness variation. Included in every facade, ground and water shader.
// Keep these names and signatures: hash11 hash21 hash22 noise2 fbm2 normalFromSlope roughVary.
export const NOISE_GLSL = `
// Sine-free hashes (stable on every GPU), 0..1. Feed them whole cell ids.
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; return fract(p * (p + p)); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
// Value noise with its exact gradient for the price of one sample: x value, yz d(value)/d(p).
// For a height of A metres at frequency F the slope is A * F * noiseSlope2(p * F).yz
vec3 noiseSlope2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash21(i), b = hash21(i + vec2(1, 0)), c = hash21(i + vec2(0, 1)), d = hash21(i + vec2(1, 1)), k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}
// Which windows are lit, at any distance: cells of g metres, doubled until one covers a pixel, so that a far tower still sparkles where single windows would blur to one tone.
// x: how lit (its mean is share), y: another hash of the cell, for the colour of its light. px: pixel size in metres.
vec2 litCells(vec2 u, vec2 g, float px, float share, float seed) {
  float l = max(log2(1.5 * px / g.x), 0.0), b = floor(l), t = l - b; vec2 o = vec2(0.0);
  for (int i = 0; i < 2; i++) { float k = b + float(i); vec2 h = hash22(floor(u / (g * exp2(k))) + floor(seed * 97.0) + k * 13.0); o += (i == 0 ? 1.0 - t : t) * vec2(step(h.x, share), h.y); }
  return o;
}
// 4 octaves, each turned so the grid never lines up. Mean 0.47.
float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise2(p); p = mat2(1.624, 1.218, -1.218, 1.624) * p + 17.1; a *= 0.5; }
  return s;
}
// Normal (z out of the surface) from the height gradient d(height)/d(uv), both in metres.
vec3 normalFromSlope(vec2 slope) { return normalize(vec3(-slope, 1.0)); }
// Fades detail out before it is smaller than a pixel. px: pixel size in metres, freq: features per metre.
float detailFade(float px, float freq) { return 1.0 - smoothstep(0.2, 0.7, px * freq); }
// Coverage of a line of half width w at distance d, all in metres. Thin lines fade instead of flickering.
float lineCover(float d, float w, float px) { return clamp((w - d) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px); }
// Roughness broken up by noise; amount 0..1.
float roughVary(float rough, vec2 p, float amount) { return clamp(rough + (fbm2(p) - 0.47) * amount, 0.04, 1.0); }
`;
