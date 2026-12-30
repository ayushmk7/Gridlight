// Hero character screen and the hero that stands in the city. Markup and styles are in index.html (#hero).
//
// ctx.avatar (set by "Use this hero", or on load when one was used before; null until then):
//   { config, object3D, mixer, clips, play(name), setConfig(c), dispose() }
//   config = { preset, base, name, height, wear, build: {slot: variant}, colors: {channel: '#rrggbb'} }; height is a scale (1 = about 1.75 m),
//   wear runs from 0 (new) to 1 (hard used). setConfig ignores anything unknown.
//   preset is a ready-made hero's id while nothing has been changed, else 'custom'; base is the preset it grew from, or null.
//   object3D stands with its feet at its origin and faces +z; the later movement phase can move it freely.
//   clips = { Idle: AnimationClip, ... }. One-shot clips fall back to Idle when they end.
//
// No static import of three, so tools/check-avatar.mjs can test the share code and validation in plain node.
import { addRim } from './rim.js';
import { NOISE_GLSL } from './noise.js';
import { again } from './worldfile.js';

// ---- Data: pure functions, no DOM ----------------------------------------------------------------------------------
// Order is part of the share code: only ever append.
export const SLOTS = ['body', 'head', 'hair', 'eyewear', 'top', 'bottom', 'shoes', 'gear', 'extra'];
export const CHANNELS = ['skin', 'hair', 'eyes', 'primary', 'secondary', 'accent', 'metal', 'glow'];
const OPTIONAL = new Set(['hair', 'eyewear', 'gear', 'extra']);
const NAME_MAX = 20, OWN_MAX = 12, SHORT = 0.9, TALL = 1.1, WEAR = 0.55, HEX = /^#[0-9a-f]{6}$/i;
const FALLBACK = { skin: '#a86f42', hair: '#2a1d16', eyes: '#5a3b22', primary: '#3a3f4b', secondary: '#c9b8a0', accent: '#e2b13c', metal: '#b9bcc2', glow: '#ffe08a' };
// Where "Make your own" starts: plain clothes in quiet colours.
const NEUTRAL = { preset: 'custom', name: '', height: 1, wear: WEAR, colors: FALLBACK,
  build: { body: 'lean', head: 'oval', hair: 'buzz', eyewear: 'none', top: 'tee', bottom: 'joggers', shoes: 'runners', gear: 'wristreel', extra: 'none' } };

export function readData(raw) {
  const slots = {};
  for (const s of SLOTS) {
    const list = [...new Set((Array.isArray(raw?.slots?.[s]) ? raw.slots[s] : []).filter(v => typeof v === 'string'))];
    if (OPTIONAL.has(s) && !list.includes('none')) list.unshift('none');
    if (list.length) slots[s] = list;
  }
  if (!slots.body || !raw.presets?.length) throw new Error('heroes.json has no body slot or no presets');
  return { slots, labels: raw.labels ?? {}, fixed: raw.fixed ?? {}, presets: raw.presets };
}
export const combinations = data => Object.values(data.slots).reduce((n, list) => n * list.length, 1);
// At most 20 characters as people count them: a flag or a family is one. Text with nothing to see in it is no name.
const letters = s => Intl.Segmenter ? Array.from(new Intl.Segmenter().segment(s), g => g.segment) : [...s];
export function cleanName(s, max = NAME_MAX) {
  s = String(s ?? '').slice(0, 1000).replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu, '').replace(/(\p{M}{3})\p{M}+/gu, '$1');
  return /[^\p{Default_Ignorable_Code_Point}\p{Cf}\p{Z}\p{M}\u2800]/u.test(s) ? letters(s).filter(g => g.length <= 32).slice(0, max).join('') : '';
}

// Always returns a complete, valid config. Anything unknown falls back to `prev`, then to the preset, then to the neutral mix.
// A config that names a ready-made hero starts from that hero's parts, not from `prev`.
// A preset that differs in any way from the file, or whose id is no longer there, comes back as a custom hero with the same parts.
export function cleanConfig(data, c, prev) {
  if (data.presets.some(p => p.id === c?.preset)) prev = undefined;
  const id = c?.preset ?? prev?.preset ?? (c || prev ? 'custom' : data.presets[0].id), preset = data.presets.find(p => p.id === id);
  const full = fill(data, preset ?? NEUTRAL, c, prev), name = cleanName(c?.name ?? prev?.name ?? preset?.name);
  const pure = preset && name === cleanName(preset.name) && JSON.stringify(full) === JSON.stringify(fill(data, preset));
  const base = data.presets.find(p => p.id === (preset ? id : c?.base))?.id ?? null;
  return { preset: pure ? id : 'custom', base, name, ...full };
}
function fill(data, preset, c, base) {
  const build = {}, colors = {};
  for (const [s, list] of Object.entries(data.slots)) build[s] = [c?.build?.[s], base?.build?.[s], preset.build?.[s]].find(v => list.includes(v)) ?? list[0];
  for (const k of CHANNELS) colors[k] = [c?.colors?.[k], base?.colors?.[k], preset.colors?.[k]].find(v => typeof v === 'string' && HEX.test(v))?.toLowerCase() ?? FALLBACK[k];
  const height = [c?.height, base?.height, preset.height].find(v => Number.isFinite(v)) ?? 1;
  const wear = [c?.wear, base?.wear, preset.wear].find(v => Number.isFinite(v)) ?? WEAR;
  return { wear: Math.round(Math.min(1, Math.max(0, wear)) * 100) / 100, height: Math.round(Math.min(TALL, Math.max(SHORT, height)) * 100) / 100, build, colors };
}

// The player's own heroes: [{ id, ...config }]. Saves from before there was a list held one hero, and maybe others in use.
export function cleanOwn(data, saved) {
  const old = !Array.isArray(saved?.own), list = old ? [saved?.own, saved?.draft, saved?.used].filter(h => h && (h === saved.own || !data.presets.some(p => p.id === h.preset))) : saved.own, out = [];
  for (const h of list.slice(0, 100)) {
    if (!h || typeof h !== 'object') continue;
    const c = { ...cleanConfig(data, h), preset: 'custom' }, id = typeof h.id === 'string' && /^\w{1,24}$/.test(h.id) ? h.id : `h${hash(JSON.stringify(c), 6)}`;
    if (!out.some(o => o.id === id)) out.push({ id, ...c });
  }
  return out;
}
// Two tabs, one store: what this tab has changed since `base` wins, everything else stays as the store has it.
export function mergeOwn(base, mine, theirs) {
  const by = l => new Map(l.map(h => [h.id, h])), B = by(base), M = by(mine), T = by(theirs), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return [...mine.filter(h => !same(h, B.get(h.id)) || T.has(h.id)).map(h => same(h, B.get(h.id)) ? T.get(h.id) : h), ...theirs.filter(h => !M.has(h.id) && !B.has(h.id))];
}

// Share code: GL1.<3 characters per slot>.<8 colours, base64url>.<height and wear in %, base 36>.<checksum>.
// Codes from before wear existed have only the height there; they still load. Parts are stored as a hash of their name,
// so codes survive reordered or longer part lists. The name is left out: a code never carries someone else's text.
const hash = (s, n) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return ((h >>> 0) % 36 ** n).toString(36).padStart(n, '0');
};
const partHash = (slot, v) => hash(`${slot}__${v}`, 3);

export function encodeShare(c) {
  const bytes = CHANNELS.flatMap(k => [1, 3, 5].map(i => parseInt(c.colors[k].slice(i, i + 2), 16)));
  const body = `GL1.${SLOTS.map(s => partHash(s, c.build[s] ?? 'none')).join('')}.${btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_')}.${[c.height, c.wear].map(v => Math.round(v * 100).toString(36).padStart(2, '0')).join('')}`;
  return `${body}.${hash(body, 2)}`;
}
// -> { build, colors, height, wear, unknown: [slot] } or { error: message }
export function decodeShare(data, text) {
  const raw = String(text ?? '').slice(0, 5000), code = raw.replace(/\s+/g, '');
  if (!code) return { error: 'Paste a share code first.' };
  // The code may sit in a message, or be broken over lines.
  const find = s => s.match(/(?<![\w-])(GL1\.([0-9a-z]+)\.([\w-]{32})\.([0-9a-z]{2})([0-9a-z]{2})?)\.([0-9a-z]{2})(?![\w-])/), m = find(raw) ?? find(code);
  if (!m || m[2].length % 3) return { error: 'That is not a whole Gridlight share code. Copy it again.' };
  if (hash(m[1], 2) !== m[6]) return { error: 'That code has a typo or a missing piece. Copy it again.' };
  const build = {}, colors = {}, unknown = [];
  SLOTS.forEach((s, i) => {
    const h = m[2].slice(i * 3, i * 3 + 3), v = data.slots[s]?.find(x => partHash(s, x) === h);
    if (v) build[s] = v; else if (h && data.slots[s]) unknown.push(s);
  });
  const bytes = atob(m[3].replaceAll('-', '+').replaceAll('_', '/'));
  CHANNELS.forEach((k, i) => { colors[k] = '#' + [0, 1, 2].map(j => bytes.charCodeAt(i * 3 + j).toString(16).padStart(2, '0')).join(''); });
  return { build, colors, height: parseInt(m[4], 36) / 100, wear: m[5] ? parseInt(m[5], 36) / 100 : WEAR, unknown };
}

// ---- Palettes ------------------------------------------------------------------------------------------------------
const SKIN = ['#fbe3d3', '#f3cfb3', '#ecc09b', '#e0ab86', '#d39a6c', '#c68a62', '#a56c47', '#8a5a3c', '#6b412b', '#4a2c1f', '#3a2218', '#2b1810'];
const CLOTH = { Bone: '#e7e1d3', Sand: '#c9b08a', Mustard: '#d9a532', Copper: '#c4673a', Brick: '#9c4a3c', Plum: '#5b3a5e', 'Dusty blue': '#50618a', Teal: '#1f6a68', Forest: '#2f4a3c', Olive: '#7d8a4e', Slate: '#4a505c', Ink: '#1d2027' };
const SWATCHES = {
  skin: Object.fromEntries(SKIN.map((c, i) => [`Skin tone ${i + 1} of ${SKIN.length}`, c])),
  hair: { Black: '#1d1518', 'Blue black': '#2b2230', Espresso: '#2a1a14', Chestnut: '#4a2d1c', Auburn: '#8c3f1f', Copper: '#a9552a', Honey: '#c98a45', Blond: '#e6d3a8', Silver: '#8f8f98', White: '#eceae6', Teal: '#4b8f8c', Violet: '#7556a8', Rose: '#cf6f8c' },
  eyes: { 'Dark brown': '#2f1c12', Umber: '#3d2616', Brown: '#5a3a22', Amber: '#a86a24', Hazel: '#7a6a35', Green: '#4b7a4d', 'Sea green': '#4c7a6a', Blue: '#4f79a8', Grey: '#7a7f86', Violet: '#7a62a8' },
  primary: CLOTH, secondary: CLOTH, accent: { ...CLOTH, Lime: '#a8d84f', Coral: '#ec7a5c', Lilac: '#b7a7d9' },
  metal: { Steel: '#b9bcc2', Gunmetal: '#555b66', Brass: '#c79a4b', Copper: '#b8693f', 'Rose gold': '#d0957f', Black: '#26282d' },
  glow: { Amber: '#ffb347', Lemon: '#ffe66b', Lime: '#b6ff5c', Mint: '#6bffc4', Ice: '#8fe3ff', Lilac: '#c39bff', Pink: '#ff8fc6', White: '#fff4e0' },
};
// Randomise picks a whole outfit palette, so parts always go together: [primary, secondary, accent, glow].
const PALETTES = [
  ['#2f4a3c', '#d8cfb8', '#d98a3d', '#ffb45e'], ['#3a3f4b', '#c9b8a0', '#e2b13c', '#ffe08a'], ['#5b3a5e', '#24222b', '#e6a4b4', '#ff9ecb'],
  ['#1f5a5c', '#e5ddcc', '#e8744f', '#7df0dc'], ['#7a5236', '#e3d5bd', '#3f7a74', '#8ff0d0'], ['#262a33', '#6b7280', '#a8d84f', '#c6ff6b'],
  ['#e7e1d3', '#43504a', '#c4673a', '#ffbe78'], ['#7d8a4e', '#3b3a2e', '#f0c75e', '#f6ff9a'], ['#50618a', '#ece6da', '#f2a65a', '#ffd08a'],
  ['#9c4a3c', '#e9dcc8', '#2f3b36', '#ffc98a'], ['#3d3350', '#b7a7d9', '#f0d66b', '#c9a6ff'], ['#b8893b', '#2b2a33', '#efe3c6', '#ffd76b'],
  ['#2e6f62', '#1f2526', '#f3b6a0', '#8affd6'], ['#8d8f98', '#2c3038', '#f07f5a', '#ff9a6b'],
];
const LABELS = { body: 'Body build', head: 'Face', hair: 'Hair', eyewear: 'Eyewear', top: 'Top', bottom: 'Bottoms', shoes: 'Shoes', gear: 'Gear', extra: 'Extra',
  skin: 'Skin', eyes: 'Eyes', primary: 'Main colour', secondary: 'Second colour', accent: 'Accent', metal: 'Metal', glow: 'Glow', none: 'None' };

const isSuit = build => build.top === 'suitjacket' && build.bottom === 'suittrousers';
const pick = list => list[Math.floor(Math.random() * list.length)];
function randomConfig(data, c) {
  const build = Object.fromEntries(Object.entries(data.slots).map(([s, list]) => [s, pick(list)]));
  if (build.extra === 'tie' && data.slots.top?.includes('suitjacket')) build.top = 'suitjacket';
  const [primary, secondary, accent, glow] = pick(PALETTES), swap = Math.random() < 0.25, hair = Object.values(SWATCHES.hair);
  return { ...c, height: 0.92 + Math.random() * 0.16, wear: 0.2 + Math.random() * 0.65,
    build,
    colors: { skin: pick(SKIN), hair: pick(Math.random() < 0.85 ? hair.slice(0, 10) : hair), eyes: pick(Object.values(SWATCHES.eyes)),
      primary: swap ? secondary : primary, secondary: swap !== isSuit(build) ? primary : secondary, accent, metal: pick(Object.values(SWATCHES.metal)), glow } }; // a whole suit: both the first of the two
}

// ---- The hero in 3D ------------------------------------------------------------------------------------------------
const ONCE = { Jump: 'Land', Land: 'Idle', Wave: 'Idle' }; // plays once, then this one
// Materials are procedural. The channel gives the colour, the kind gives the surface: [roughness, metalness, sheen, clearcoat].
const KINDS = {
  skin: [0.55, 0, 0, 0], hair: [0.75, 0, 0, 0], eyes: [0.12, 0, 0, 1], canvas: [0.88, 0, 0.35, 0], denim: [0.86, 0, 0.3, 0], nylon: [0.58, 0, 0.2, 0], knit: [0.93, 0, 0.6, 0],
  leather: [0.5, 0, 0, 0], rubber: [0.78, 0, 0, 0], metal: [0.3, 1, 0, 0], paintedmetal: [0.36, 0, 0, 0.35], glass: [0.07, 0, 0, 1], glow: [0.3, 0, 0, 0],
  wool: [0.86, 0, 0.06, 0], fleece: [0.95, 0, 0.42, 0], rib: [0.92, 0, 0.3, 0], calf: [0.42, 0, 0, 0.6], trainer: [0.55, 0, 0, 0.12], suede: [0.92, 0, 0.45, 0], lens: [0.04, 0, 0, 0],
};
const KIND_IDS = Object.keys(KINDS), PALETTE = [...CHANNELS, 'white', 'dark']; // a vertex's vId is 10 * kind + colour
const LOOKS = `const vec4 LOOKS[${KIND_IDS.length}] = vec4[](${KIND_IDS.map(k => `vec4(${KINDS[k].map(v => v.toFixed(3))})`)});`;
// The mask (COLOR_0) is never a colour: r exposed edges, g cavities, b places that rub, a random value per part. UVs are in metres.
const VERTEX = `#include <common>
uniform vec4 uAir; attribute vec4 aWear, aTint; varying vec4 vWear; varying vec3 vTint, vRest, vRestN, vFlow; varying vec2 vMetre; flat varying int vId;`;
const CROWN = 'vec3(0.0, 1.752, -0.03)'; // hair falls from here
const HEAD = `
uniform float uHeroKey, uWear, uRun; uniform vec3 uHeroSky, uHeroHorizon, uCube[6]; uniform vec4 uAir; // uAir: wet, raining, snow lying on the hero, height on the body up to which it is soaked from swimming
uniform float uSunSeen;
uniform float uSkinSoft; vec3 heroTan = vec3(0.0); float heroOil = 0.0;
// Light arriving from all round, measured by probe(): open sky, sunlit and shaded walls, the ground. World normal in, irradiance out.
vec3 heroIrr(vec3 n) { vec3 q = n * n; return q.x * (n.x < 0.0 ? uCube[1] : uCube[0]) + q.y * (n.y < 0.0 ? uCube[3] : uCube[2]) + q.z * (n.z < 0.0 ? uCube[5] : uCube[4]); }
// What the hero reflects, as there is no environment map: sky, a jagged skyline, the roof, and soft boxes on the hero screen.
// r is a view-space direction; everything blurs with roughness.
vec3 heroEnv(vec3 r, float rough) {
  float b = mix(0.03, 0.7, rough), up = dot(r, viewMatrix[1].xyz);
  vec3 w = r * mat3(viewMatrix);
  float az = atan(w.z, w.x) * 7.0, id = floor(az), f = fract(az);
  float h0 = fract(sin(id * 12.99) * 43758.5), h1 = fract(sin((id + 1.0) * 12.99) * 43758.5);
  float roofline = 0.06 + 0.3 * mix(h0, h1, smoothstep(0.5 - 0.5 * b - 0.02, 0.5 + 0.5 * b + 0.02, f));
  vec3 sky = mix(uHeroHorizon, uHeroSky, smoothstep(0.0, 0.8, up)), city = heroIrr(normalize(vec3(w.x, 0.0, w.z) + 1e-4)) * RECIPROCAL_PI;
  vec3 c = mix(uCube[3] * RECIPROCAL_PI, city, smoothstep(-b, b * 0.5, up + 0.04));
  c = mix(c, sky, smoothstep(-0.5 * b, 0.5 * b, up - roofline));
  if (uHeroKey <= 0.0) return c;
  // soft boxes: a tall one front left, a strip right, one overhead
  vec3 L = normalize(vec3(-0.75, 0.35, 0.6)), X = normalize(cross(vec3(0, 1, 0), L)), Y = cross(L, X);
  vec2 q = abs(vec2(dot(r, X), dot(r, Y))) / max(dot(r, L), 0.05);
  float s = (1.0 - smoothstep(0.35 - b * 0.3, 0.35 + b, q.x)) * (1.0 - smoothstep(0.8 - b * 0.5, 0.8 + b, q.y)) * step(0.0, dot(r, L));
  s += 0.7 * (1.0 - smoothstep(0.0, 0.07 + b * 0.6, abs(r.x - 0.82))) * (1.0 - smoothstep(0.55, 0.75 + b, abs(r.y)));
  s += 0.6 * smoothstep(0.88 - b * 0.4, 0.92 + b * 0.2, r.y);
  return c + vec3(1.0, 0.96, 0.9) * s * uHeroKey * 0.5 * (1.0 - 0.5 * rough);
}`;
const HELPERS = `
varying vec4 vWear; varying vec3 vTint, vRest, vRestN, vFlow; varying vec2 vMetre; flat varying int vId;
// How far a masked area has worn through. Nothing at wear 0; at 1 it spreads well past the mask.
float wornBy(float mask, float n) { return smoothstep(0.0, 0.45, mask + (n - 0.5) * 0.9 - mix(1.5, 0.5, uWear)); }
// Straight scratches: at most one per cell, random direction, kept inside its cell. Returns coverage.
float scratches(vec2 p, float cell, float w, float amount, float px) {
  vec2 g = p / cell, i = floor(g), h = hash22(i + 3.7), o = (fract(g) - 0.5) * cell;
  float a = h.x * 6.2832, on = step(1.0 - amount, hash21(i + 9.1));
  vec2 d = vec2(cos(a), sin(a));
  float along = abs(dot(o, d)), side = dot(o, vec2(-d.y, d.x)) + (h.y - 0.5) * cell * 0.4 + along * along * (h.x - 0.5) * 6.0;
  return on * lineCover(abs(side), w * (0.5 + h.y), px) * (1.0 - smoothstep(0.2, 0.42, along / cell));
}
float scuffs(vec2 p, float amount, float px) {
  return min(1.0, scratches(p, 0.013, 0.00016, amount, px) + scratches(mat2(0.8, 0.6, -0.6, 0.8) * p + 1.7, 0.021, 0.00022, amount * 0.8, px)
    + scratches(mat2(0.28, 0.96, -0.96, 0.28) * p + 5.3, 0.037, 0.00035, amount * 0.6, px));
}
// Rain on the hero: drops that sit, and drops that run down and leave a wet track. Height 0..1. p in metres, y up.
float drops(vec2 p, float rain) {
  float col = floor(p.x / 0.009), id = hash11(col + 5.0), x = p.x - (col + 0.5 + (id - 0.5) * 0.5) * 0.009 - 0.0009 * sin(p.y * 210.0 + id * 40.0);
  float y = p.y / 0.085 + uRun * (0.35 + id) + id * 7.0, cell = floor(y), f = (fract(y) - 0.2) * 0.085, on = step(hash21(vec2(col, cell)), 0.25 + 0.5 * rain);
  float head = 1.0 - smoothstep(0.0, 1.0, length(vec2(x, f * (f > 0.0 ? 0.45 : 1.0))) / 0.0024), track = 0.3 * smoothstep(0.0012, 0.0, abs(x)) * smoothstep(0.0, 0.006, f) * smoothstep(0.05, 0.01, f);
  vec2 g = p / 0.0062, i = floor(g), h = hash22(i + 2.0); float still = 1.0 - smoothstep(0.3, 1.0, length(fract(g) - 0.3 - 0.4 * h) / (0.1 + 0.2 * h.x));
  return max(on * max(head, track), step(h.y, 0.28) * still * 0.5);
}`;
// Each kind edits: c colour, ro roughness, me metalness, k slope of the surface (d height / d uv).
// In scope: p uv in metres, px size of a pixel in metres, n noise 0..1, nb noise with slope, edge / rub / dirt worn amounts, w wear.
const SURFACE = {
  canvas: `
    vec2 t = p * 6.2832 * 620.0; float f = detailFade(px, 620.0);
    k += f * 0.42 * vec2(cos(t.x) * sin(t.y), sin(t.x) * cos(t.y)); c *= 1.0 + f * 0.16 * sin(t.x) * sin(t.y);
    float slub = noise2(p * vec2(60.0, 900.0)) + noise2(p * vec2(900.0, 60.0)) - 1.0; c *= 1.0 + 0.10 * slub * detailFade(px, 500.0);
    fade = 0.5; fray = 0.5; k += nb.yz * 0.035;`,
  denim: `
    float t = (p.x + p.y * 1.6) * 6.2832 * 430.0, f = detailFade(px, 700.0), rib = 0.5 + 0.5 * sin(t);
    k += f * 0.35 * cos(t) * vec2(0.55, 0.83);
    float weft = noise2(p * vec2(300.0, 1400.0)); c = mix(c, vec3(dot(c, vec3(0.33))) * 0.6 + 0.32, (0.16 * weft + 0.12 * rib) * mix(0.6, 1.0, f));
    fade = 0.95; fray = 0.7; k += nb.yz * 0.04; seam = vec3(0.50, 0.27, 0.09);
    // whiskers fan out from the fork, knees fade, hems wear through
    float front = smoothstep(0.0, 0.6, vRestN.z), ax = abs(vRest.x), wh = sin((vRest.y - 0.42 * ax) * 235.0 + 2.6 * noise2(vec2(ax * 26.0, vRest.y * 14.0)));
    wash += front * smoothstep(0.1, 1.0, wh) * exp(-pow((vRest.y - 0.835 - 0.2 * ax) / 0.045, 2.0)) * smoothstep(0.0, 0.04, ax) * 0.38 * n;
    float back = smoothstep(0.0, 0.6, -vRestN.z); wash += back * smoothstep(0.45, 1.0, sin((vRest.y + 0.35 * abs(ax - 0.1)) * 190.0 + 2.0 * noise2(vRest.xy * 30.0))) * exp(-pow((vRest.y - 0.47) / 0.05, 2.0)) * 0.4;
    wash += front * (0.38 * exp(-pow((vRest.y - 0.60) / 0.16, 2.0)) + 0.30 * exp(-pow((vRest.y - 0.49) / 0.05, 2.0)) * n) * exp(-pow((ax - 0.10) / 0.055, 2.0));
    wash *= smoothstep(0.0, 0.3, w) * (0.7 + 0.6 * n);
    float hem = smoothstep(0.045, 0.012, vRest.y) * smoothstep(0.1, 0.5, w); c = mix(c, vec3(0.5, 0.52, 0.53), hem * 0.6 * smoothstep(0.45, 0.6, noise2(p * vec2(1300.0, 90.0))) * mix(0.6, 1.0, f));`,
  wool: `
    float t = (p.x + p.y) * 6.2832 * 560.0, f = detailFade(px, 800.0); k += f * 0.22 * cos(t) * vec2(0.7); c *= 1.0 + f * 0.12 * sin(t); // twill
    float nap = noise2(p * vec2(800.0, 500.0)) - 0.5; c *= 1.0 + 0.16 * nap * detailFade(px, 700.0);
    // glen check: two faint sets of lines that cross, each filtered to the pixel
    vec2 cell = vec2(0.030, 0.038), g = p / cell, d = (0.5 - abs(fract(g) - 0.5)) * cell, e = abs(fract(g + 0.5) - 0.5) * cell;
    float pane = max(lineCover(d.x, 0.00055, px), lineCover(d.y, 0.00055, px)), block = 0.5 * (smoothstep(0.0062 + px, 0.0062 - px, abs(0.5 * cell.x - d.x)) + smoothstep(0.0075 + px, 0.0075 - px, abs(0.5 * cell.y - d.y)));
    float tooth = sin(p.x * 6.2832 * 420.0) * sin(p.y * 6.2832 * 420.0) * detailFade(px, 420.0);
    c *= 1.0 + 0.20 * block * (1.0 + 0.8 * tooth); c = mix(c, c * 1.9 + vec3(0.010, 0.012, 0.018), 0.42 * pane);
    fade = 0.15; fray = 0.1; k += nb.yz * 0.03;`,
  fleece: `
    vec3 h1 = noiseSlope2(p * 900.0), h2 = noiseSlope2(pr * 330.0); float f = detailFade(px, 800.0), f2 = detailFade(px, 330.0);
    k += h1.yz * 0.13 * f + h2.yz * 0.12 * f2; c *= 1.0 + 0.30 * (h1.x - 0.5) * f + 0.22 * (h2.x - 0.5) * f2; c *= 0.94 + 0.12 * n; // brushed, a little uneven
    vec2 g = fract(p * 380.0) - 0.5; c *= 1.0 - 0.10 * f * (1.0 - smoothstep(0.1, 0.4, abs(g.x)));                          // the columns of the jersey face
    float pill = smoothstep(0.80, 0.95, noise2(p * 310.0)) * w * max(M.b, 0.35); c = mix(c, c * 1.5 + 0.018, pill * f2); k += h2.yz * 0.25 * pill * f2;
    fade = 0.35; fray = 0.3; k += nb.yz * 0.045;`,
  rib: `
    float t = p.x * 6.2832 / 0.0044, f = detailFade(px, 230.0), v = fract(p.y * 330.0 + abs(fract(p.x / 0.0022) - 0.5)) - 0.5;
    k.x += f * 0.9 * cos(t); c *= 1.0 - f * 0.40 * (0.5 - 0.5 * sin(t)); k.y -= v * 0.9 * detailFade(px, 330.0); c *= 1.0 - 0.25 * abs(v) * detailFade(px, 330.0);
    fade = 0.35; fray = 0.35;`,
  knit: `
    vec2 g = vec2(p.x * 230.0, p.y * 260.0); float f = detailFade(px, 300.0), u = fract(g.x) - 0.5, v = fract(g.y + abs(u) * 1.1) - 0.5;
    float loop = (1.0 - 4.0 * u * u) * (1.0 - 2.4 * v * v); k += f * 0.55 * vec2(-u * 2.6, -v * 1.6); c *= 1.0 - f * 0.45 * (1.0 - loop);
    float pill = smoothstep(0.72, 0.9, noise2(p * 420.0)) * w * M.b; c = mix(c, c * 1.35 + 0.02, pill * detailFade(px, 420.0));
    fade = 0.35; fray = 0.35; k += nb.yz * 0.03;`,
  nylon: `
    vec2 g = fract(p * 170.0) - 0.5; float rip = max(lineCover(abs(g.x) / 170.0, 0.00035, px), lineCover(abs(g.y) / 170.0, 0.00035, px));
    c *= 1.0 + 0.14 * rip; ro += 0.1 * rip; k += nb.yz * 0.06 + noiseSlope2(p * 16.0).yz * 0.07; // crumple
    fade = 0.3; fray = 0.2; ro += 0.3 * rub;`,
  leather: `
    vec3 g1 = noiseSlope2(p * 420.0), g2 = noiseSlope2(p * 950.0); float f1 = detailFade(px, 420.0), f2 = detailFade(px, 950.0);
    k += (g1.yz * 0.16 * f1 + g2.yz * 0.10 * f2); c *= 1.0 - 0.22 * f1 * smoothstep(0.55, 0.2, g1.x);
    float cr = noise2(vec2(p.x * 90.0, p.y * 420.0) + n * 3.0), line = (1.0 - smoothstep(0.0, 0.09, abs(cr - 0.5))) * M.b * smoothstep(0.1, 0.8, w) * detailFade(px, 260.0);
    c *= 1.0 - 0.45 * line; ro += 0.2 * line;
    float raw = max(edge, 0.75 * rub); sewn = 1.0; vec3 hide = mix(c, vec3(0.36, 0.23, 0.14), 0.3) * 1.25 + 0.012; // the tan under the dye
    c = mix(c, hide, raw * 0.75); ro = mix(ro, 0.82, raw); ro -= 0.12 * M.b * w * (1.0 - raw);
    float s = scuffs(p, 0.55 * w, px); c = mix(c, hide, s * 0.55); ro += 0.2 * s;`,
  calf: `
    vec3 g1 = noiseSlope2(p * 700.0); float f1 = detailFade(px, 700.0); k += g1.yz * 0.05 * f1 + nb.yz * 0.02; soak = 0.3; sewn = 1.0; // polished: fine grain under a coat of wax
    float fold = smoothstep(0.03, 0.06, vRest.z) * smoothstep(0.105, 0.075, vRest.z) * smoothstep(0.2, 0.7, vRestN.y), cr = sin(vRest.z * 700.0 + 3.0 * noise2(p * 60.0)); k += vec2(0.0, 0.10 * cr * fold * w);
    c *= 1.0 - 0.3 * fold * w * smoothstep(0.5, 1.0, cr); float raw = max(edge, 0.5 * rub), s = scuffs(p, 0.35 * w, px);
    c = mix(c, c * 1.6 + vec3(0.030, 0.018, 0.010), max(raw * 0.6, s * 0.4)); ro += 0.25 * raw + 0.15 * s; coat = 1.0 - 0.8 * raw - 0.4 * s - 0.35 * fold * w - 0.4 * M.g;`,
  trainer: `
    vec3 g1 = noiseSlope2(p * 520.0); float f1 = detailFade(px, 520.0); k += g1.yz * 0.09 * f1; soak = 0.15; sewn = 1.0; seam = vec3(0.30, 0.28, 0.25);
    vec2 toe = vRest.xz * 1000.0 / 5.5, hole = fract(toe) - 0.5; float at = smoothstep(0.080, 0.084, vRest.z) * smoothstep(0.112, 0.108, vRest.z) * smoothstep(0.55, 0.75, vRestN.y) * smoothstep(0.026, 0.024, abs(abs(vRest.x) - 0.106));
    c *= 1.0 - 0.85 * at * (1.0 - smoothstep(0.17, 0.17 + px * 200.0 + 0.04, length(hole))) * detailFade(px, 220.0); // punched toe box
    float fold = smoothstep(0.035, 0.06, vRest.z) * smoothstep(0.10, 0.08, vRest.z), cr = sin(vRest.z * 620.0 + 4.0 * noise2(p * 50.0)); k.y += 0.16 * cr * fold * w; c *= 1.0 - 0.28 * fold * w * smoothstep(0.55, 1.0, cr);
    float raw = max(edge, 0.7 * rub), s = scuffs(p, 0.6 * w, px), low = smoothstep(0.055, 0.02, vRest.y);
    c = mix(c, vec3(0.34, 0.31, 0.27), clamp(0.40 * raw + 0.45 * s + 0.30 * low * w * n, 0.0, 0.8)); ro += 0.25 * raw + 0.2 * s; coat = 1.0 - raw - s;`,
  suede: `
    vec3 h1 = noiseSlope2(p * 1100.0), h2 = noiseSlope2(pr * vec2(70.0, 40.0)); float f = detailFade(px, 1000.0);
    k += h1.yz * 0.10 * f; c *= 1.0 + 0.25 * (h1.x - 0.5) * f + 0.34 * (h2.x - 0.5); sewn = 1.0; seam = vec3(0.55, 0.52, 0.46); // the nap lies this way and that
    float raw = max(edge, 0.6 * rub); c = mix(c, c * 0.7, 0.5 * raw); ro -= 0.15 * raw;`,
  rubber: `
    k += noiseSlope2(p * 600.0).yz * 0.08 * detailFade(px, 600.0); float s = scuffs(p, 0.6 * w, px);
    c = mix(c, c * 0.75 + 0.10, max(max(edge, rub) * 0.7, s * 0.6)); ro += 0.12 * max(edge, s); dust = 0.8;`,
  metal: `
    float br = noise2(p * vec2(60.0, 2600.0)) - 0.5, f = detailFade(px, 1300.0); ro += 0.22 * br * f; c *= 1.0 + 0.16 * br * f; k.y += 0.12 * br * f;
    float s = scuffs(p, 0.25 + 0.75 * w, px) * smoothstep(0.0, 0.25, w); c = mix(c, c * 1.35 + 0.08, s * 0.8); ro = mix(ro, 0.55, s); ro += 0.22 * w * n;
    float tarnish = w * smoothstep(0.2, 1.1, n + 0.45 * M.g - 0.35 * M.r); c *= mix(vec3(1.0), vec3(0.50, 0.45, 0.40), tarnish * 0.85); ro += 0.3 * tarnish;
    c = mix(c, c * 1.25 + 0.06, edge * 0.8); ro = mix(ro, 0.2, edge * 0.7); k += nb.yz * 0.05 * w; soak = 0.0; brushed = 0.24;`,
  paintedmetal: `
    k += noiseSlope2(p * 380.0).yz * 0.025 * detailFade(px, 380.0); // orange peel
    float chipN = noise2(pr * 290.0) * 0.35 + noise2(p.yx * 470.0) * 0.3 + noise2(pr * 1000.0) * 0.35 * detailFade(px, 900.0) + 0.175 * (1.0 - detailFade(px, 900.0));
    float m = max(M.r, 0.72 * M.b), th = mix(1.55, 0.45, w), at = m + (chipN - 0.5) * 1.1 + (n - 0.5) * 0.5, soft = clamp(px * 220.0, 0.03, 0.5);
    float chip = smoothstep(th - soft, th + soft, at), ring = smoothstep(th - 0.16 - soft, th - 0.1 + soft, at) * (1.0 - chip);
    float s = scuffs(p, 0.75 * w, px) * smoothstep(0.0, 0.2, w); 
    c = mix(c, c * 1.25 + 0.05, max(s * 0.45, 0.25 * rub)); ro += 0.2 * max(s, rub);
    c = mix(c, c * 0.35 + 0.02, ring * 0.8); // primer at the edge of a chip
    chip = max(chip, smoothstep(0.45, 0.9, s * (0.45 + 0.8 * w * n)));
    vec3 bare = mix(vec3(0.56, 0.55, 0.53), vec3(0.30, 0.17, 0.09), smoothstep(0.55, 0.9, n + 0.4 * M.g) * w * 0.8);
    c = mix(c, bare, chip); me = mix(me, 0.95, chip); ro = mix(ro, 0.36 + 0.25 * chipN, chip); coat = 1.0 - max(chip, 0.6 * w * n); soak = 0.0; brushed = 0.16 * chip;`,
  glass: `
    float s = scuffs(p, 0.8 * w, px); float smear = w * smoothstep(0.45, 0.8, fbm2(p * vec2(35.0, 90.0)));
    c = mix(c, vec3(0.5), 0.22 * s); ro += 0.35 * s + 0.16 * smear; coat = 1.0 - 0.5 * s - 0.25 * smear; dust = 0.25; soak = 0.0;`,
  skin: `
    vec3 g1 = noiseSlope2(p * 1300.0), g2 = noiseSlope2(p * 520.0); float f1 = detailFade(px, 1300.0), f2 = detailFade(px, 520.0); k += g1.yz * 0.05 * f1 + g2.yz * 0.025 * f2;
    float blotch = fbm2(p * 38.0) - 0.47; c *= 1.0 + vec3(0.10, -0.05, -0.07) * blotch; soak = 0.0;
    float face = step(1.5, vRest.y) * step(abs(vRest.x), 0.115), ax = abs(vRest.x);
    float ear = face * smoothstep(0.072, 0.083, ax) * smoothstep(1.575, 1.59, vRest.y), nose = face * smoothstep(0.083, 0.098, vRest.z) * exp(-pow((vRest.y - 1.594) / 0.013, 2.0));
    float lip = smoothstep(0.80, 0.70, vTint.g) * smoothstep(0.3, 0.6, vTint.r) * step(vRest.y, 1.58) * face;
    c *= 1.0 + vec3(0.03, -0.04, -0.05) * max(ear, nose); c *= 1.0 + M.g * vec3(0.10, -0.03, -0.06); // blood close under thin skin; in a fold the light has gone from skin to skin and come out redder
    float oil = face * smoothstep(0.045, 0.015, ax) * smoothstep(0.05, 0.08, vRest.z);              // forehead, nose and chin shine more
    ro += -0.10 * oil - 0.05 * lip + 0.22 * (0.55 - g1.x) * f1 + 0.10 * (g2.x - 0.5) * f2;          // each pore is a dull pit
    heroOil = 0.10 + 0.22 * oil + 0.15 * lip;
    dust = 0.35;`, // skin gets a little dusty, never scratched
  hair: `
    vec3 T0 = normalize(vFlow - normal * dot(vFlow, normal) + 1e-5);
    vec2 hp = vec2(atan(vRest.x, vRest.z + 0.03) * 0.09 + vRest.y * 0.12, vRest.y); float f = detailFade(px, 900.0);
    float st = 0.5 * noise2(hp * vec2(1700.0, 24.0)) + 0.5 * mix(0.5, noise2(hp * vec2(620.0, 14.0)), detailFade(px, 420.0) / max(f, 0.35)), lock = noise2(hp * vec2(260.0, 10.0));
    c *= 1.0 + 0.6 * (st - 0.5) * f + 0.35 * (lock - 0.5) * detailFade(px, 260.0); heroTan = T0; strand = 1.6 * (st - 0.5) * max(f, 0.35) + 0.6 * (lock - 0.5); dust = 0.0; soak = 0.6;`,
  glow: `
    float turn = 0.5 + 0.5 * sin((p.y * 0.3 + p.x) * 6.2832 * 330.0), f = detailFade(px, 330.0); // wound cord
    totalEmissiveRadiance *= mix(0.7, 0.35 + 0.65 * turn, f) * (1.0 - 0.5 * dirt); k.x += 0.3 * f * cos((p.y * 0.3 + p.x) * 6.2832 * 330.0); dust = 0.5;`,
};
const surface = (body, bare) => `{
  if (heroKind == ${KIND_IDS.indexOf('glow')}) { totalEmissiveRadiance = heroCol * uGlow; diffuseColor.rgb *= 0.4; }
  vec4 M = clamp(vWear, 0.0, 1.0);
  float w = uWear, px = max(max(length(dFdx(vMetre)), length(dFdy(vMetre))), 1e-6);
  vec2 p = vMetre + floor(M.a * 31.0 + 0.5) * 0.731, k = vec2(0.0); // parts never repeat each other's scratches
  vec3 nb = noiseSlope2(p * 48.0), c = diffuseColor.rgb * clamp(vTint, 0.0, 2.0);
  vec2 pr = mat2(0.79, 0.61, -0.61, 0.79) * p; // turned, so the noise grid never lines up with the cloth
  float n = 0.5 * (fbm2(pr * 19.0) + 0.03) + 0.5 * mix(0.5, fbm2(pr * 150.0) + 0.03, detailFade(px, 150.0));
  n = clamp((n - 0.5) * 2.1 + 0.5, 0.0, 1.0); // noise bunches round its middle: spread it
  float edge = wornBy(M.r, n), rub = wornBy(M.b, n), dirt = smoothstep(0.1, 0.9, M.g + (n - 0.5) * 0.6) * w;
  float ro = roughnessFactor, me = metalnessFactor, fade = 0.0, fray = 0.0, dust = 0.6, coat = 1.0, sewn = 0.0, wash = 0.0, soak = 1.0, brushed = 0.0, strand = 0.0;
  vec3 seam = vec3(0.55, 0.5, 0.42);
  ${body}
  if (fade > 0.0) { // cloth: bleached all over a little, more where it rubs, bare threads on edges
    float pale = clamp(fade * (0.22 * w * n + 0.75 * rub) + wash, 0.0, 0.85), lum = dot(c, vec3(0.3, 0.55, 0.15));
    c = mix(c, mix(vec3(lum), c, 0.55) * 1.25 + 0.09, pale);
    float thread = noise2(p * vec2(900.0, 120.0)) * 0.5 + noise2(p * vec2(120.0, 900.0)) * 0.5;
    c = mix(c, vec3(0.62, 0.59, 0.53) * (0.5 + lum), fray * edge * mix(0.5, smoothstep(0.4, 0.65, thread), detailFade(px, 450.0)));
  }
  if (fade > 0.0 || sewn > 0.0) { // stitching: a dashed thread just inside hems, flaps and straps, where the edge mask falls through 0.35
    vec2 d1 = dFdx(vMetre), d2 = dFdy(vMetre), gs = vec2(dFdx(vWear.r), dFdy(vWear.r)); float det = d1.x * d2.y - d2.x * d1.y;
    if (abs(det) > 1e-14) {
      vec2 g = vec2(gs.x * d2.y - gs.y * d1.y, gs.y * d1.x - gs.x * d2.x) / det; float steep = length(g);
      if (steep > 30.0 && length(gs) > 24.0 * min(length(dFdx(vRest)), length(dFdy(vRest)))) { // the second test skips triangles whose uvs are squashed
        float dash = smoothstep(0.5, 0.38, abs(fract(dot(p, vec2(-g.y, g.x)) / steep / 0.0042) - 0.5) + 0.06);
        float thread = lineCover(abs(vWear.r - 0.35) / steep, 0.0005, px) * mix(0.6, dash, detailFade(px, 240.0));
        c = mix(c, mix(c * 1.5 + 0.05, seam, fade > 0.9 || sewn > 0.0 ? 0.6 : 0.35), 0.75 * thread); ro = mix(ro, 0.6, thread);
      }
    }
  }
  vec3 grime = c * vec3(0.36, 0.31, 0.26) + vec3(0.012, 0.010, 0.008);
  c = mix(c, grime, dust * 0.8 * dirt); ro = mix(ro, 0.88, dust * 0.6 * dirt); me *= 1.0 - 0.5 * dust * dirt;
  c *= 1.0 - 0.28 * M.g; // baked shade in folds, at any wear
  // Weather. Cloth soaks from the top down, darkens and shines; anything else carries drops; snow lies on what faces up.
  float up = 0.65 * vRestN.y + 0.35 * dot(normal, viewMatrix[1].xyz), damp = uAir.x * smoothstep(-0.3, 0.25, uAir.x * 1.5 - 0.75 + 0.5 * up + (n - 0.5) * 0.8), bead = 0.0;
  float swum = smoothstep(0.0, 0.45, uAir.w - vRest.y + (n - 0.5) * 0.14); damp = max(damp, swum); heroWet = swum; k *= 1.0 - 0.45 * swum * soak; strand *= 1.0 + 0.5 * damp; // soaked through it clings: the weave lies flat, hair parts into wet strands
  c *= mix(1.0, 0.45, damp * soak); ro = mix(ro, ro * mix(0.7, 0.84, soak), damp); ro = mix(ro, (soak > 0.5 ? 0.42 : ro * 0.62) + 0.25 * (n - 0.5), swum * (1.0 - me)); heroSheen = 1.0 - 0.45 * damp - 0.4 * swum;
  if (max(uAir.x, uAir.w) > 0.01 && px < 0.004) {
    vec2 q = abs(vRestN.z) > abs(vRestN.x) ? vRest.xy : vRest.zy + 3.0;
    bead = drops(q, uAir.y) * max(smoothstep(0.05, 0.5, uAir.x), swum) * mix(1.0, 0.06, soak) * detailFade(px, 170.0);
    ro = mix(ro, 0.12, bead);
  }
  float snow = uAir.z * smoothstep(0.0, 0.3, up + (n - 0.5) * 0.7 + 0.35 * (noise2(pr * 260.0) - 0.5) - 1.05 + 0.95 * uAir.z) * (${bare} ? 0.0 : 1.0);
  c = mix(c, vec3(0.80, 0.85, 0.92), snow); ro = mix(ro, 0.9, snow); me *= 1.0 - snow; coat *= 1.0 - snow; k *= 1.0 - 0.7 * snow; heroTan *= 1.0 - snow;
  diffuseColor.rgb = max(c, 0.0); roughnessFactor = clamp(ro, 0.05, 1.0); metalnessFactor = clamp(me, 0.0, 1.0); heroCoat = clamp(coat, 0.0, 1.0);
  // Tilt the normal by the slope, in a frame taken from the screen derivatives of position and uv.
  vec3 e1 = dFdx(-vViewPosition), e2 = dFdy(-vViewPosition); vec2 s1 = dFdx(vMetre), s2 = dFdy(vMetre);
  vec3 a1 = cross(e2, normal), a2 = cross(normal, e1), T = a1 * s1.x + a2 * s2.x, B = a1 * s1.y + a2 * s2.y;
  float len = max(dot(T, T), dot(B, B));
  if (len > 0.0) {
    if (brushed > 0.0) heroTan = normalize(B) * brushed; // metal is brushed along u, so its reflections smear along v
    normal = normalize(normal - (T * k.x + B * k.y) * inversesqrt(len) * faceDirection);
  }
  heroStrand = strand;
  if (bead > 0.0) { // a drop is a small lens of water: its slope, from its height
    vec2 hs = vec2(dFdx(bead), dFdy(bead)) * 0.0007; float det = dot(e1, a1);
    normal = normalize(abs(det) * normal - sign(det) * (hs.x * a1 + hs.y * a2));
    nonPerturbedNormal = normal;
  }
}`;
// Eyes are drawn whole in the shader, so they can turn, and the iris sits behind the cornea. Measured in the head's own rest space.
const EYES = `{
  float s = vRest.x < 0.0 ? -1.0 : 1.0; vec3 q = vRest - vec3(s * 0.0325, 1.628, 0.064), n = normalize(q);
  float px = length(fwidth(q)) / 0.0093;
  vec3 g = normalize(vec3(uGaze.x + s * 0.045, uGaze.y, 1.0)), X = normalize(cross(vec3(0.0, 1.0, 0.0), g)), Y = cross(g, X);
  vec3 V = normalize(uHeadIn * inverseTransformDirection(normalize(vViewPosition), viewMatrix)), R = refract(-V, n, 1.0 / 1.36);
  float at = length(vec2(dot(n, X), dot(n, Y))) * 0.02 / 0.0093, iris = smoothstep(1.03 + px, 0.97 - px, at) * step(0.0, dot(n, g));
  vec3 hit = n * 0.02; hit += R * clamp((dot(hit, g) - 0.0168) / max(-dot(R, g), 0.25), 0.0, 0.006);
  vec2 ip = vec2(dot(hit, X), dot(hit, Y)) / 0.0093; float r = length(ip), a = atan(ip.y, ip.x);
  float fibre = noise2(vec2(a * 9.0 + 20.0, r * 2.0)) * 0.6 + noise2(vec2(a * 22.0 + 60.0, r * 3.0)) * 0.4;
  vec3 col = uIris * (0.8 + 1.3 * fibre) * mix(1.7, 1.0, smoothstep(0.45, 0.8, r)); // paler near the pupil
  col *= 1.0 - 0.75 * smoothstep(0.80, 1.0, r); col = mix(vec3(0.004), col, smoothstep(uGaze.z - px, uGaze.z + 0.04 + px, r));
  vec3 white = vec3(0.80, 0.755, 0.71) * mix(vec3(1.0), vec3(1.0, 0.80, 0.74), smoothstep(0.011, 0.0185, abs(q.x))); white *= 1.0 - 0.5 * smoothstep(1.16, 1.0, at);
  // Lids press shade on the eye: strong under the upper one, soft above the lower one, deep in the corners.
  float el = degrees(atan(q.y * 0.99756 - s * q.x * 0.06976, max(q.z, 1e-4))), top = mix(19.0, -12.5, uBlink);
  float shade = mix(0.20, 1.0, smoothstep(-1.0, 17.0, top - el)) * mix(0.55, 1.0, smoothstep(-19.0, -8.0, el)) * mix(0.45, 1.0, smoothstep(0.0188, 0.013, abs(q.x)));
  diffuseColor.rgb = mix(white, col, iris) * shade; roughnessFactor = 0.32; metalnessFactor = 0.0; heroCoat = 1.0; heroShade = shade; heroGlint = 0.22; // lids, lashes and brow hide most of what an eye could mirror
  mat3 out_ = mat3(viewMatrix) * transpose(uHeadIn); vec3 bulge = normalize(n + 0.45 * iris * (n - g * dot(n, g)));
  normal = normalize(out_ * n); nonPerturbedNormal = normalize(out_ * bulge);
}`;
// Three studio lights inside the hero's own shader. Real lights would recompile every material in the city.
const LIGHTS = `
if (uHeroKey > 0.0) {
  IncidentLight heroL;
  heroL.visible = true;
  heroL.direction = normalize(vec3(-0.6, 0.55, 0.75)); heroL.color = vec3(1.0, 0.93, 0.85) * uHeroKey;
  RE_Direct(heroL, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  heroL.direction = normalize(vec3(0.85, 0.3, 0.25)); heroL.color = vec3(0.62, 0.76, 1.0) * uHeroKey * 0.35;
  RE_Direct(heroL, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  heroL.direction = normalize(vec3(0.5, 0.45, -0.8)); heroL.color = vec3(1.0, 0.86, 0.7) * uHeroKey * 0.9;
  RE_Direct(heroL, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}
vec3 heroN = inverseTransformDirection(geometryNormal, viewMatrix);
// The probe replaces the plain sky light. As image light it goes through three's own energy bookkeeping, sheen included.
irradiance = vec3(0.0); iblIrradiance = heroIrr(heroN) * heroShade;
#ifdef USE_SHEEN
{ // The fuzz at the edge of cloth lets through what shines behind it: lit windows and street at night, sky by day.
  float rimV = 1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
  sheenSpecularIndirect += material.sheenColor * heroIrr(inverseTransformDirection(-geometryViewDir, viewMatrix)) * RECIPROCAL_PI * 2.6 * rimV * rimV;
  // Hems, collars and the edge of a hood are one layer of cloth: the sun behind them comes through in their own colour.
  reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * directionalLights[0].color * uSunSeen * uSkinSoft * step(1e-3, heroLook.z) * smoothstep(0.25, 0.8, vWear.r) * max(-dot(geometryNormal, directLight.direction), 0.0) * 0.22;
}
#endif
#if defined(HERO_SKIN)
{ // Light spreads under skin, red furthest. flesh() left two numbers in vWear: r how thick the body is here, b how sharply it curves.
  vec3 raw = directionalLights[0].color, Ns = normalize(nonPerturbedNormal), albedo = BRDF_Lambert(material.diffuseColor), headL; float nl = dot(geometryNormal, directLight.direction), cloud = 1.0;
  vec3 lit = directLight.color;
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    SKIN_CLOUD
    float dark = directionalLightShadows[0].shadowIntensity;
    if (dark > 0.05 && uSkinSoft > 0.0) { // the soft edge of a shadow: red reaches further into it
      float s = clamp((dot(lit, vec3(1.0)) / max(dot(raw, vec3(1.0)) * cloud, 1e-4) - 1.0 + dark) / dark, 0.0, 1.0); lit = raw * cloud * (1.0 - dark + dark * pow(vec3(s), vec3(0.62, 1.0, 1.1)));
    }
  #endif
  // Near the edge the shadow map only sees the head shading itself, so there the probe says whether the sun reaches the hero at all.
  vec3 sunC = raw * uSunSeen * cloud, edgeC = mix(lit, sunC, smoothstep(0.3, 0.0, nl));
  vec3 wrap = min(vec3(0.10, 0.05, 0.035) + vWear.b * vec3(1.15, 0.30, 0.18), 0.5); // curvature in 1/mm x 4, times how far each colour travels, drawn wider than life
  float atHead = step(1.5, vRest.y), side = vRest.x < 0.0 ? -1.0 : 1.0, atEar = step(0.068, abs(vRest.x)), ear = atHead * smoothstep(0.072, 0.083, abs(vRest.x)) * smoothstep(1.575, 1.59, vRest.y);
  vec3 thin = 0.5 * exp(-vWear.r * mix(25.5, 8.0, ear) * mix(0.3, 1.0, abs(dot(Ns, geometryViewDir))) * vec3(0.25, 0.70, 1.10)); // what comes through that many millimetres, fewer at the rim. The ears are modelled fuller than life
  float inTheWay = 1.0 - smoothstep(1.2, 1.25, vRest.y) * smoothstep(1.57, 1.55, vRest.y); // neck and jaw are nowhere thin
  PhysicalMaterial oily = material; oily.roughness = max(material.roughness * 0.55, 0.2);
  reflectedLight.directSpecular *= 1.0 - heroOil;
  // One light: the diffuse with a wide edge, blurred bumps (red most) and what shines through, less the plain cosine that is in already; then the thin film of oil, sharp.
  // The head stands before its own far ear, and before the nose when lit from behind.
  #define SKIN_LIGHT(L, C, PLAIN) { vec3 x = mix(vec3(dot(geometryNormal, L)), vec3(dot(Ns, L)), vec3(0.65, 0.35, 0.15)), t = clamp(x + wrap, vec3(0.0), 2.0 * wrap); \
    headL = uHeadIn * inverseTransformDirection(L, viewMatrix); float free = mix(1.0, atEar > 0.5 ? smoothstep(-0.5, -0.1, side * headL.x) : smoothstep(-0.2, 0.3, headL.z), atHead) * inTheWay; \
    reflectedLight.directDiffuse += albedo * ((max(t * t / (4.0 * wrap), x) / (1.0 + wrap * wrap / 3.0)) * (C) - max(dot(geometryNormal, L), 0.0) * (PLAIN)); \
    reflectedLight.directDiffuse += albedo * thin * (C) * free * max(0.25 - dot(Ns, L), 0.0) * 1.1; \
    reflectedLight.directSpecular += (PLAIN) * max(dot(geometryNormal, L), 0.0) * heroOil * BRDF_GGX(L, geometryViewDir, geometryNormal, oily); }
  if (uSkinSoft > 0.0) {
    SKIN_LIGHT(directLight.direction, edgeC, directLight.color)
    if (uHeroKey > 0.0) {
      SKIN_LIGHT(normalize(vec3(-0.6, 0.55, 0.75)), vec3(1.0, 0.93, 0.85) * uHeroKey, vec3(1.0, 0.93, 0.85) * uHeroKey)
      SKIN_LIGHT(normalize(vec3(0.85, 0.3, 0.25)), vec3(0.62, 0.76, 1.0) * uHeroKey * 0.35, vec3(0.62, 0.76, 1.0) * uHeroKey * 0.35)
      SKIN_LIGHT(normalize(vec3(0.5, 0.45, -0.8)), vec3(1.0, 0.86, 0.7) * uHeroKey * 0.9, vec3(1.0, 0.86, 0.7) * uHeroKey * 0.9)
    }
    iblIrradiance += heroIrr(-heroN) * thin * inTheWay;
  }
  { // The eye, and any camera, takes low sun for whiter than it is, and on skin most of all: without this a face at golden hour is orange paint.
    vec3 warm = edgeC - vec3(dot(edgeC, vec3(0.2126, 0.7152, 0.0722))); reflectedLight.directDiffuse -= 0.42 * warm * max(nl, 0.0) * albedo; }
}
#endif
#if defined(HERO_HAIR)
{ // Kajiya-Kay with two lobes: a sharp pale one shifted to the root, a broad one in the hair's own colour shifted to the tip.
  vec3 hairC = material.diffuseColor * 2.2 + 0.03;
  #define LOBES(L, C) { vec3 h = normalize((L) + geometryViewDir), ta = normalize(heroTan + geometryNormal * (0.10 + 0.35 * heroStrand)), tb = normalize(heroTan + geometryNormal * (-0.16 + 0.45 * heroStrand)); \
    float da = dot(ta, h), db = dot(tb, h), lit = smoothstep(-0.15, 0.5, dot(geometryNormal, L)); \
    reflectedLight.directSpecular += (C) * lit * (0.030 * pow(max(1.0 - da * da, 0.0), 70.0 + 180.0 * heroWet) * (1.0 - 0.6 * heroWet * smoothstep(0.1, -0.3, heroStrand)) + 0.16 * (1.0 - 0.6 * heroWet) * hairC * pow(max(1.0 - db * db, 0.0), 11.0)); }
  if (dot(heroTan, heroTan) > 0.2) {
    LOBES(directLight.direction, directLight.color)
    { // Light from behind goes through the strand and comes out ahead, in the hair's colour: only where few strands lie behind each other. (The broad lobe above is the light that turned round inside.)
      vec3 T1 = normalize(heroTan), sun = directionalLights[0].color * uSunSeen; float thin = 1.0 - abs(dot(geometryNormal, geometryViewDir));
      #define THROUGH(L, C) { float a = dot(T1, L), b = dot(T1, geometryViewDir); vec3 l = (L) - T1 * a, v = geometryViewDir - T1 * b; \
        reflectedLight.directSpecular += (C) * sqrt(hairC) * exp(-3.65 * dot(l, v) * inversesqrt(max(dot(l, l) * dot(v, v), 1e-4)) - 3.98 - 4.0 * (a + b) * (a + b)) * thin * thin * thin * uSkinSoft * 0.4; }
      THROUGH(directLight.direction, sun)
      if (uHeroKey > 0.0) THROUGH(normalize(vec3(0.5, 0.45, -0.8)), vec3(1.0, 0.86, 0.7) * uHeroKey * 0.9)
    }
    vec3 skyL = normalize(viewMatrix[1].xyz + geometryViewDir * 0.35); LOBES(skyL, uCube[2] * 0.6) // the sky overhead, as one broad light
    if (uHeroKey > 0.0) { LOBES(normalize(vec3(-0.6, 0.55, 0.75)), vec3(1.0, 0.93, 0.85) * uHeroKey) LOBES(normalize(vec3(0.5, 0.45, -0.8)), vec3(1.0, 0.86, 0.7) * uHeroKey * 0.9) }
  }
  radiance += heroEnv(reflect(-geometryViewDir, geometryNormal), 0.8) * 0.4;
}
#else
if (dot(heroTan, heroTan) > 0.0) { vec3 R0 = reflect(-geometryViewDir, geometryNormal); // brushed: the reflection smears across the brushing
  radiance += (heroEnv(R0, roughnessFactor) * 2.0 + heroEnv(normalize(R0 + heroTan * 1.6), roughnessFactor) + heroEnv(normalize(R0 - heroTan * 1.6), roughnessFactor)) * 0.25;
  float along = dot(heroTan, heroTan) > 0.0 ? dot(normalize(heroTan), normalize(directLight.direction + geometryViewDir)) : 1.0, flat_ = max(dot(geometryNormal, normalize(directLight.direction + geometryViewDir)), 0.0);
  reflectedLight.directSpecular += material.specularColor * directLight.color * max(dot(geometryNormal, directLight.direction), 0.0) * 0.5 * length(heroTan) * pow(clamp(flat_ * flat_ + along * along, 0.0, 1.0), 60.0) * exp(-along * along * 9.0); }
else
  radiance += heroEnv(reflect(-geometryViewDir, geometryNormal), roughnessFactor); // three weights this by Fresnel, metalness and roughness
#endif
#ifdef USE_CLEARCOAT
  clearcoatRadiance += heroEnv(reflect(-geometryViewDir, geometryClearcoatNormal), 0.05) * heroGlint;
  if (heroGlint < 1.0) { // the brightest patch of sky, as a small soft window on the cornea
    vec3 rc = reflect(-geometryViewDir, geometryClearcoatNormal); vec2 wq = abs(vec2(rc.x + 0.32, rc.y - 0.52));
    clearcoatRadiance += (uCube[2] * 3.0 + uHeroKey * 6.0) * (1.0 - smoothstep(0.10, 0.19, wq.x)) * (1.0 - smoothstep(0.12, 0.22, wq.y));
  }
#endif
#include <lights_fragment_end>`;

// For skin: how thick the body is under each vertex, along its normal (byte = 0.1 mm), and how sharply the surface curves (byte = 1/1000 per mm). Measured once per mesh.
function flesh(g, unit) {
  const P = g.attributes.position, N = g.attributes.normal, ix = g.index, n = P.count, mm = unit * 1000, CELL = 6, FAR = 25.5;
  const p = new Float32Array(n * 3), q = new Float32Array(n * 3), same = new Uint32Array(n), first = new Map(), grid = new Map();
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) { p[i * 3 + k] = P.getComponent(i, k) * mm; q[i * 3 + k] = N.getComponent(i, k); } const id = `${P.getX(i)},${P.getY(i)},${P.getZ(i)}`; same[i] = first.get(id) ?? i; first.set(id, same[i]); }
  const at = (x, y, z) => (Math.floor(x / CELL) + 512) * 1048576 + (Math.floor(y / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;
  const bend = new Float32Array(n), num = new Uint16Array(n), near = Array.from({ length: n }, () => []);
  for (let t = 0; t < ix.count; t += 3) {
    const v = [ix.getX(t), ix.getX(t + 1), ix.getX(t + 2)], lo = [0, 1, 2].map(k => Math.min(...v.map(i => p[i * 3 + k]))), hi = [0, 1, 2].map(k => Math.max(...v.map(i => p[i * 3 + k])));
    for (let x = lo[0]; ; x = Math.min(x + CELL, hi[0])) { for (let y = lo[1]; ; y = Math.min(y + CELL, hi[1])) { for (let z = lo[2]; ; z = Math.min(z + CELL, hi[2])) { const c = at(x, y, z); let l = grid.get(c); if (!l) grid.set(c, l = []); if (l.at(-1) !== t) l.push(t); if (z >= hi[2]) break; } if (y >= hi[1]) break; } if (x >= hi[0]) break; }
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3]; let up = 0, d2 = 0; for (let k = 0; k < 3; k++) { const d = p[b * 3 + k] - p[a * 3 + k]; up += (q[b * 3 + k] - q[a * 3 + k]) * d; d2 += d * d; }
      if (d2 > 1e-4) for (const i of [same[a], same[b]]) { bend[i] += Math.min(Math.abs(up / d2), 0.25); num[i]++; }
      near[same[a]].push(same[b]); near[same[b]].push(same[a]);
    }
  }
  const thick = new Float32Array(n).fill(FAR);
  for (let i = 0; i < n; i++) {
    const [ox, oy, oz] = [0, 1, 2].map(k => p[i * 3 + k] - 0.4 * q[i * 3 + k]), [dx, dy, dz] = [0, 1, 2].map(k => -q[i * 3 + k]); let best = FAR, was = -1; bend[i] /= num[i] || 1;
    for (let s = 0; s < best + CELL; s += 1.5) { const c = at(ox + dx * s, oy + dy * s, oz + dz * s); if (c === was) continue; was = c;
      for (const t of grid.get(c) ?? []) { // Moeller-Trumbore; only faces the ray leaves by
        const a = ix.getX(t) * 3, b = ix.getX(t + 1) * 3, e = ix.getX(t + 2) * 3, ax = p[b] - p[a], ay = p[b + 1] - p[a + 1], az = p[b + 2] - p[a + 2], bx = p[e] - p[a], by = p[e + 1] - p[a + 1], bz = p[e + 2] - p[a + 2];
        const hx = dy * bz - dz * by, hy = dz * bx - dx * bz, hz = dx * by - dy * bx, det = ax * hx + ay * hy + az * hz; if (det > -1e-7) continue;
        const tx = ox - p[a], ty = oy - p[a + 1], tz = oz - p[a + 2], u = (tx * hx + ty * hy + tz * hz) / det; if (u < 0 || u > 1) continue;
        const cx = ty * az - tz * ay, cy = tz * ax - tx * az, cz = tx * ay - ty * ax, w = (dx * cx + dy * cy + dz * cz) / det; if (w < 0 || u + w > 1) continue;
        const d = (bx * cx + by * cy + bz * cz) / det; if (d > 0 && d < best) best = d;
      } }
    thick[same[i]] = Math.min(thick[same[i]], best + 0.4);
  }
  const smooth = a => { const b = a.slice(); for (let i = 0; i < n; i++) if (near[i].length) b[i] = 0.5 * a[i] + 0.5 * near[i].reduce((s, j) => s + a[j], 0) / near[i].length; return b; };
  const T = smooth(thick), K = smooth(smooth(bend)), out = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) { out[i * 2] = Math.min(255, Math.round(T[same[i]] * 10)); out[i * 2 + 1] = Math.min(255, Math.round(K[same[i]] * 1000)); }
  return out;
}

async function loadHero(ctx, data) {
  const { THREE } = ctx, U = ctx.uniforms;
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/libs/meshopt_decoder.module.js')]);
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(new URL('../assets/heroes.glb', import.meta.url).href);
  const parts = new Map(), key = { value: 0 };
  ctx.skinLight ??= { value: ctx.quality ? 1 : 0 }; // the switch: light under the skin, here and on passers-by

  const wear = { value: WEAR }, cube = { value: Array.from({ length: 6 }, () => new THREE.Vector3(0.5, 0.5, 0.5)) }, air = { value: new THREE.Vector4() }, run = { value: 0 }, seen = { value: 1 };
  const gaze = { value: new THREE.Vector3(0, 0, 0.44) }, blink = { value: 0 }, headIn = { value: new THREE.Matrix3() }, iris = { value: new THREE.Color() }; // gaze: right, up, pupil size
  const skinTone = new THREE.Color(), palette = { value: PALETTE.map(k => new THREE.Color(HEX.test(data.fixed[k]) ? data.fixed[k] : '#ffffff')) }, glow = { value: 1.9 };
  // The whole hero is four draws, whatever is worn: every vertex says which kind of surface and which colour it has (vId).
  const material = (name, kinds, options, strength) => {
    const at = Object.fromEntries(kinds.map(k => [k, KIND_IDS.indexOf(k)])), one = kinds.length === 1 ? kinds[0] : null, plain = kinds.filter(k => SURFACE[k]);
    const m = new THREE.MeshPhysicalMaterial({ name: `hero ${name}`, sheenRoughness: 0.6, clearcoatRoughness: 0.06, alphaHash: !options.transparent, ...options }); // alphaHash: player.js fades the hero when the camera comes too close
    m.shadowSide = THREE.FrontSide; // shadows.js sets this once, before the hero exists
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, { uHeroKey: key, uWear: wear, uHeroSky: U.uSkyColor, uHeroHorizon: U.uHorizonColor, uCube: cube, uAir: air, uRun: run, uSunSeen: seen, uSkinSoft: ctx.skinLight, uGaze: gaze, uBlink: blink, uHeadIn: headIn, uIris: iris, uPalette: palette, uGlow: glow });
      s.vertexShader = s.vertexShader.replace('#include <common>', VERTEX).replace('#include <begin_vertex>', '#include <begin_vertex>\nvWear = aWear; vTint = aTint.rgb; vId = int(aTint.a * 255.0 + 0.5); vMetre = uv; vRest = position; vRestN = normal;' + (one === 'hair' ? ' transformed -= objectNormal * 0.003 * smoothstep(0.0, 0.1, uAir.w - position.y) * smoothstep(1.665, 1.69, position.y);' : '')) // wet hair lies flat
        .replace('#include <skinnormal_vertex>', one === 'hair' ? `#include <skinnormal_vertex>\n{ vec3 fall = position.y < 1.58 && position.z < -0.09 ? vec3(0.0, -1.0, -0.1) : position - ${CROWN}; vFlow = normalize(normalMatrix * (skinMatrix * vec4(normalize(fall - normal * dot(fall, normal) + 1e-5), 0.0)).xyz); }` : '#include <skinnormal_vertex>\nvFlow = vec3(0.0);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nfloat heroGlint = 1.0, heroShade = 1.0, heroSheen = 1.0, heroStrand = 0.0, heroCoat = 1.0, heroWet = 0.0; int heroKind = 0; vec4 heroLook = vec4(0.0); vec3 heroCol = vec3(0.0);\n${HEAD}\nuniform vec3 uGaze, uIris, uPalette[${PALETTE.length}]; uniform float uBlink, uGlow; uniform mat3 uHeadIn;\n${LOOKS}\n${NOISE_GLSL}\n${HELPERS}`)
        .replace('#include <color_fragment>', 'heroKind = vId / 10; heroLook = LOOKS[heroKind]; heroCol = uPalette[vId % 10]; diffuseColor.rgb = heroCol;' + (one === 'lens' ? ' diffuseColor.rgb = vec3(0.0);' : ''))
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = heroLook.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = heroLook.y;')
        .replace('#include <normal_fragment_maps>', one === 'lens' ? '#include <normal_fragment_maps>' : '#include <normal_fragment_maps>\n' + ('eyes' in at ? `if (heroKind == ${at.eyes}) ${EYES} else ` : '')
          + surface(plain.map(k => plain.length > 1 ? `if (heroKind == ${at[k]}) {${SURFACE[k]}\n}` : SURFACE[k]).join(' else '), `heroKind == ${KIND_IDS.indexOf('skin')} || heroKind == ${KIND_IDS.indexOf('glass')}`))
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
          float cloth = step(1e-3, heroLook.z), gleam = mix(${one === 'hair' ? '0.3' : 'mix(1.0, 0.4, cloth)'}, 1.0, max(metalnessFactor, ${one === 'hair' ? '0.0' : '0.55 * heroWet'})); material.specularColor *= gleam; material.specularF90 *= gleam;
          #ifdef USE_CLEARCOAT\nmaterial.clearcoat = heroLook.w * heroCoat;\n#endif\n#ifdef USE_SHEEN\nmaterial.sheenColor = mix(heroCol, vec3(1.0), 0.25) * heroLook.z * heroSheen;\n#endif`)
        .replace('#include <lights_fragment_end>', LIGHTS.replace('SKIN_CLOUD', THREE.ShaderChunk.shadowmap_pars_fragment.includes('float cloudShade(vec3 p)') ? 'cloud = cloudShade(vDirectionalShadowCoord[0].xyz);' : ''))
        .replace('#include <opaque_fragment>', one === 'lens' ? 'float lensF = 1.0 - abs(dot(geometryNormal, geometryViewDir)); lensF *= lensF * lensF; gl_FragColor = vec4(outgoingLight, 0.05 + 0.75 * lensF);'
          : one === 'hair' ? '#include <opaque_fragment>\n{ float open_ = abs(dot(geometryNormal, geometryViewDir)); gl_FragColor.a = smoothstep(-0.05, 0.3, open_ + 0.45 * heroStrand); }' : '#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => `hero ${name}`;
    if (strength) addRim(m, ctx, strength); // half: the sky is already reflected above
    return m;
  };
  const DRAWS = { // in the order of the shared index. The lenses come last, as they cast no shadow.
    skin: material('skin', ['skin'], { defines: { STANDARD: '', PHYSICAL: '', HERO_SKIN: '' } }, 0.35),
    hair: material('hair', ['hair'], { defines: { STANDARD: '', PHYSICAL: '', HERO_HAIR: '' }, alphaToCoverage: true }, 0.5), // soft edges through the 4x samples
    solid: material('solid', KIND_IDS.filter(k => !['skin', 'hair', 'lens'].includes(k)), { sheen: 1, clearcoat: 1, side: THREE.DoubleSide }, 0.5),
    lens: material('lens', ['lens'], { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthWrite: false, fog: false }),
  }, ORDER = Object.keys(DRAWS);

  // The file's own meshes stay off the scene, as the stock that `dress` copies from.
  const stock = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o => { if (o.isMesh) stock.push(o); });
  for (const o of stock) {
    let slot, variant;
    for (let n = o; n && !slot; n = n.parent) { // a mesh with several materials loads as a group of meshes
      const [s, v] = n.name.split('__');
      if (data.slots[s] && v) { slot = s; variant = data.slots[s].find(x => x === v) ?? data.slots[s].find(x => v.replace(/_\d+$/, '') === x); }
    }
    const [channel, kind] = o.material.name.split('__'), id = `${slot}__${variant}`, A = o.geometry.attributes;
    o.material.dispose();
    if (!variant) continue;
    if (!KINDS[kind] || !PALETTE.includes(channel) || !A.uv || !A.color) { console.warn(`avatar: ${id} has a surface nobody knows: ${o.material.name}`); continue; }
    o.userData = { slot, channel, kind, id: KIND_IDS.indexOf(kind) * 10 + PALETTE.indexOf(channel), draw: DRAWS[kind] ? kind : 'solid' };
    if (!parts.has(id)) parts.set(id, []);
    parts.get(id).push(o); o.userData.long = id === 'top__suitjacket'; o.userData.wrap = id === 'hair__headscarf'; o.userData.arms = /^eyewear__.*specs$/.test(id) ? 0.078 : /^eyewear__(shades|visor)$/.test(id) ? 0.066 : 0; // m: how far forward they must be in under a headscarf
  }
  const roots = new Set(stock.map(o => { let n = o; while (n.parent && n.parent !== gltf.scene && !n.parent.isBone && !n.parent.children.some(c => c.isBone)) n = n.parent; return n; })); // the mesh nodes, not the bones beside them
  const first = stock[0].skeleton, unit = first.boneInverses[0].getMaxScaleOnAxis(); // positions in the file are whole steps; the bind matrices scale them to metres
  for (const n of roots) n.removeFromParent();
  const skeleton = new THREE.Skeleton(first.bones, first.boneInverses.map(m => m.clone().scale(new THREE.Vector3().setScalar(1 / unit))));
  const draws = Object.fromEntries(ORDER.map(k => {
    const m = new THREE.SkinnedMesh(new THREE.BufferGeometry(), DRAWS[k]); m.name = `hero ${k}`; m.bind(skeleton, new THREE.Matrix4()); m.visible = false;
    m.frustumCulled = false; // bounds are those of the rest pose; the whole hero is culled by distance instead
    m.receiveShadow = k !== 'lens'; m.layers.set(1); m.layers.enable(2); // layer 2: the mirror sees the hero, see reflection.js
    return [k, m];
  }));
  { // one draw casts the shadow of all: for that pass its range grows over the skin and the hair, which stand before it in the index
    const m = draws.solid; m.castShadow = true; m.onBeforeShadow = () => m.geometry.setDrawRange(0, m.userData.end); m.onAfterShadow = () => m.geometry.setDrawRange(m.userData.start, m.userData.end - m.userData.start);
  }
  // Copies the chosen parts into one set of buffers. Garments take the shape of the body build here, once, not in the shader each frame.
  let worn = '';
  function dress(list, body) {
    const name = list.map(m => m.uuid).join() + body; if (name === worn) return; worn = name;
    list = [...list].sort((a, b) => ORDER.indexOf(a.userData.draw) - ORDER.indexOf(b.userData.draw));
    const jacket = list.some(m => m.userData.long), wrap = list.some(m => m.userData.wrap);
    const n = list.reduce((s, m) => s + m.geometry.attributes.position.count, 0), at = { position: new Float32Array(n * 3), normal: new Int8Array(n * 4), uv: new Int16Array(n * 2), aWear: new Uint8Array(n * 4), aTint: new Uint8Array(n * 4).fill(255), skinIndex: new Uint8Array(n * 4), skinWeight: new Uint8Array(n * 4) };
    const face = FACES.map(() => new Float32Array(n * 3)), index = [], range = Object.fromEntries(ORDER.map(k => [k, [0, 0]])); let v0 = 0, last = '';
    for (const m of list) {
      const tuck = jacket && m.userData.slot === 'bottom' ? 0.012 : 0; // under the long jacket the hips of any trousers are drawn in
      const { attributes: A, morphAttributes, index: ix } = m.geometry, { id, draw, kind } = m.userData, count = A.position.count, D = morphAttributes.position ?? [], names = m.morphTargetDictionary ?? {}, fit = D[names[body]], faces = names.blink !== undefined;
      const under = kind === 'skin' && (m.userData.flesh ??= flesh(m.geometry, unit)); // skin has no use for the masks of edges and rubbing: their place holds these two
      if (draw !== last) { range[draw][0] = index.length; last = draw; }
      for (let i = 0; i < count; i++) {
        const v = v0 + i, a4 = v * 4, p = v * 3;
        for (let k = 0; k < 3; k++) {
          at.normal[a4 + k] = Math.round(A.normal.getComponent(i, k) * 127); at.position[p + k] = (A.position.getComponent(i, k) + (fit ? fit.getComponent(i, k) : 0)) * unit;
          if (A._tint) at.aTint[a4 + k] = Math.round(A._tint.getComponent(i, k) * 255);
          if (faces) FACES.forEach((f, j) => { face[j][p + k] = D[names[f]].getComponent(i, k) * unit; });
        }
        if (wrap && m.userData.arms) { const k = THREE.MathUtils.smoothstep(-at.position[p + 2], -0.013 - m.userData.arms, -m.userData.arms); at.position[p] *= 1 - 0.24 * k; at.position[p + 2] *= 1 - 0.14 * k; } // arms and straps go under a headscarf
        if (tuck) {
          const x = at.position[p], z = at.position[p + 2] + 0.005, dx = x - 0.05 * Math.sign(x), k = tuck * THREE.MathUtils.smoothstep(at.position[p + 1], 0.78, 0.86) / Math.hypot(dx, z);
          at.position[p] -= dx * k; at.position[p + 2] -= z * k;
        }
        at.aTint[a4 + 3] = id; at.uv[v * 2] = Math.round(A.uv.getX(i) * 32767); at.uv[v * 2 + 1] = Math.round(A.uv.getY(i) * 32767);
        for (let k = 0; k < 4; k++) { at.aWear[a4 + k] = Math.round(A.color.getComponent(i, k) * 255); at.skinIndex[a4 + k] = A.skinIndex.getComponent(i, k); at.skinWeight[a4 + k] = Math.round(A.skinWeight.getComponent(i, k) * 255); }
        if (under) { at.aWear[a4] = m.userData.slot === 'top' ? 255 : under[i * 2]; /* a patch in an open collar has no back */ at.aWear[a4 + 2] = under[i * 2 + 1]; }
      }
      const glint = i => { const p = (v0 + i) * 3, x = Math.abs(at.position[p]) - 0.0325, y = at.position[p + 1] - 1.628, z = at.position[p + 2] - 0.064; return x * x + y * y + z * z > 0.0204 ** 2; };
      for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i), b = ix.getX(i + 1), c = ix.getX(i + 2); if (kind !== 'eyes' || !(glint(a) && glint(b) && glint(c))) index.push(v0 + a, v0 + b, v0 + c); } // without the modelled catch light: the cornea has a real one
      range[draw][1] = index.length; v0 += count;
    }
    const shared = Object.fromEntries(Object.entries(at).map(([k, a]) => [k, new THREE.BufferAttribute(a, k === 'uv' ? 2 : k === 'position' ? 3 : 4, k !== 'position' && k !== 'skinIndex')])), order = new THREE.BufferAttribute(n > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1), morphs = face.map(a => new THREE.BufferAttribute(a, 3));
    for (const k of ORDER) {
      const m = draws[k], g = new THREE.BufferGeometry(), [start, end] = range[k];
      for (const a in shared) g.setAttribute(a, shared[a]);
      g.setIndex(order); g.setDrawRange(start, end - start); m.userData = { start, end };
      if (k === 'skin' || k === 'hair') { g.morphAttributes.position = morphs; g.morphTargetsRelative = true; }
      m.geometry.dispose(); m.geometry = g; m.morphTargetInfluences = k === 'skin' || k === 'hair' ? FACES.map(() => 0) : undefined; m.visible = end > start;
    }
  }
  // Offer only what the file really holds, so the menus and the combination count stay true.
  for (const [s, list] of Object.entries(data.slots)) {
    const missing = list.filter(v => v !== 'none' && !parts.has(`${s}__${v}`));
    if (missing.length) console.warn(`avatar: heroes.glb has no mesh for ${missing.map(v => `${s}__${v}`).join(', ')}`);
    data.slots[s] = list.filter(v => !missing.includes(v));
    if (!data.slots[s].length) delete data.slots[s];
  }
  if (!data.slots.body || !data.slots.head) throw new Error('heroes.glb has no body or head meshes');

  const object3D = new THREE.Group();
  object3D.name = 'hero';
  object3D.add(gltf.scene, ...Object.values(draws));
  const mixer = new THREE.AnimationMixer(gltf.scene), clips = {};
  for (const n of ['Idle', 'Walk', 'Run', 'Jump', 'Fall', 'Swing', 'Land', 'Wave', 'Dive', 'Reel', 'WallRun', 'Mantle', 'Vault', 'Roll', 'HardLand', 'AirTrick', 'Climb', 'ClimbSide', 'ClimbIdle', 'Sprint', 'Swim', 'SwimIdle', 'SwimUnder', 'LeanLeft', 'LeanRight']) {
    const clip = gltf.animations.find(a => a.name === n) ?? gltf.animations.find(a => a.name.startsWith(n));
    if (clip) clips[n] = clip;
  }
  // What moves by itself, on top of the clips: see lifeOf.
  const bones = {}, faces = [draws.skin, draws.hair];
  gltf.scene.traverse(o => { if (o.isBone) bones[o.name.replace(/\./g, '')] = o; });
  const life = lifeOf(ctx, object3D, bones, faces, { cube, air, run, seen, gaze, blink, headIn });
  let action = null;
  const hero = {
    object3D, mixer, clips, key, current: '', used: new Set(),
    play(name) {
      if (!clips[name]) return false;
      const next = mixer.clipAction(clips[name]);
      next.reset();
      next.setLoop(name in ONCE ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = true;
      next.play();
      if (action && action !== next) next.crossFadeFrom(action, 0.22, false);
      action = next;
      hero.current = name;
      return true;
    },
    apply({ build, colors, height, wear: amount }) {
      wear.value = amount;
      object3D.scale.setScalar(height);
      hero.used.clear();
      const on = [];
      for (const [slot, variant] of Object.entries(build)) if (!(slot === 'extra' && variant === 'tie' && build.top !== 'suitjacket')) on.push(...parts.get(`${slot}__${variant}`) ?? []); // a tie needs its collar
      for (const m of on) hero.used.add(m.userData.channel);
      dress(on, build.body);
      for (const m of stock) for (const k in m.morphTargetDictionary) m.morphTargetInfluences[m.morphTargetDictionary[k]] = +(k === build.body); // for bounds()
      iris.value.set(colors.eyes);
      for (const k of CHANNELS) palette.value[PALETTE.indexOf(k)].set(colors[k]);
      skinTone.set(colors.skin);
    },
    // Where a chosen part is now, in the hero's own space: { centre, size, top }, or null for "none".
    // `tool` narrows it to the metal pieces of one side: straps and pairs would make the box as wide as the hero.
    bounds(slot, variant, tool = false) {
      let meshes = parts.get(`${slot}__${variant}`);
      if (!meshes) return null;
      const only = kind => { const some = meshes.filter(m => m.userData.kind.endsWith(kind)); return some.length ? some.sort((x, y) => y.geometry.attributes.position.count - x.geometry.attributes.position.count).slice(0, 1) : null; }; // the biggest piece is the tool's body
      if (tool) meshes = only('paintedmetal') ?? only('metal') ?? meshes;
      object3D.updateMatrixWorld(true);
      const inverse = object3D.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = new THREE.Vector3();
      let pts = [];
      for (const m of meshes) {
        M.multiplyMatrices(inverse, m.matrixWorld);
        for (let i = 0, n = m.geometry.attributes.position.count; i < n; i += 4) pts.push(m.getVertexPosition(i, v).applyMatrix4(M).multiplyScalar(object3D.scale.x).toArray());
      }
      const top = pts.reduce((t, q) => Math.max(t, q[1]), 0);
      if (tool && pts.some(q => q[0] < -0.1) && pts.some(q => q[0] > 0.1)) { const l = pts.filter(q => q[0] < 0), o = pts.filter(q => q[0] >= 0); pts = l.length >= o.length ? l : o; }
      const range = [0, 1, 2].map(k => { const a = pts.map(q => q[k]).sort((x, y) => x - y); return [a[Math.floor(a.length * 0.04)], a[Math.floor(a.length * 0.96)]]; });
      return { centre: new THREE.Vector3(...range.map(([a, b]) => (a + b) / 2)), size: Math.max(...range.map(([a, b]) => b - a)), top };
    },
    // Each frame: update(dt), then whoever poses the limbs, then settle(dt) for face, cloth, light and weather.
    settle: life.settle,
    update(dt) {
      life.restore();
      mixer.update(dt);
      { // Exposed for the street, high sun bleaches brown skin to peach: by day the middle tones are laid on deeper. The palest and darkest stay.
        const { r, g, b } = skinTone, l = 0.2126 * r + 0.7152 * g + 0.0722 * b, { smoothstep: S, clamp } = THREE.MathUtils;
        const k = clamp(1 - 4 * U.uNight.value - U.uGolden.value, 0, 1) * S(l, 0.05, 0.25) * (1 - S(l, 0.42, 0.75));
        palette.value[PALETTE.indexOf('skin')].setRGB(r * (1 - 0.32 * k), g * (1 - 0.40 * k), b * (1 - 0.43 * k), THREE.LinearSRGBColorSpace);
      }
      glow.value = 1.9 - 0.7 * U.uNight.value; // enough for bloom by day, not a lamp by night
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(gltf.scene);
      object3D.removeFromParent();
      for (const m of Object.values(draws)) { m.geometry.dispose(); m.material.dispose(); }
      skeleton.dispose();
    },
  };
  mixer.addEventListener('finished', e => { if (e.action === action) hero.play(ONCE[hero.current]) || hero.play('Idle'); });
  return hero;
}

// Face, loose cloth, light from the surroundings and weather on the hero. None of it allocates per frame.
// The launchers fold back over the wrist and lie on the sleeve. The clips say when; here the fold is measured from the forearm again,
// since climbing and leaning turn the hands after the clip. FOLD as in art/clips.py.
const FOLD = 177.5 * Math.PI / 180;
function foldOnSleeve(launcher, hand, side, q) { // local rotations; the hand's own is undone, then the fold about z
  const open = 2 * Math.acos(Math.min(1, Math.abs(launcher.w))), k = Math.min(1, Math.max(0, (open - 1.5) / 0.6)); if (!k) return;
  const { x, y, z } = hand, up = 1 - 2 * z * z - (x - side * y) ** 2, turn = (FOLD - Math.asin((1 - up) / 7)) / 2; // up: how far the back of the hand still faces as the arm's does; a bent wrist lowers the hinge
  launcher.slerp(q.set(0, 0, side * Math.sin(turn), Math.cos(turn)).premultiply(hand.clone().invert()), k * k * (3 - 2 * k));
}

const FACES = ['blink', 'squint', 'smile', 'open', 'brows', 'frown'];
// bone: length (m), rest direction in its parent, spring stiffness, damping, how much air moves it, widest angle (rad)
const SPRINGS = { hemF: [0.17, [0, -1, 0.05], 70, 9, 0.6, 0.4], hemB: [0.17, [0, -1, -0.05], 60, 8, 0.6, 0.5], cuff: [0.19, [0, -1, 0], 130, 12, 0.5, 0.26], cord: [0.15, [0, -1, 0.15], 45, 4, 1, 1.5], hood: [0.16, [0, -0.6, -0.8], 95, 10, 0.7, 0.6] };
function lifeOf(ctx, root, bones, faces, u) {
  const { THREE, uniforms: U } = ctx, V3 = () => new THREE.Vector3(), clamp = THREE.MathUtils.clamp, ease = (rate, dt) => 1 - Math.exp(-rate * dt);
  const a = V3(), b = V3(), c = V3(), d = V3(), wind = V3(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), M = new THREE.Matrix4();
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // --- Light: 26 rays, two a frame, against the building boxes near by. Each brings back open sky, or a wall or the ground lit by sun and sky.
  const dirs = [], near = [], got = [], sums = u.cube.value.map(V3), want = u.cube.value.map(V3), centre = V3().set(1e9, 0, 0), lamps = [], albedo = new THREE.Color();
  for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) if (x || y || z) { dirs.push(V3().set(x, y, z).normalize()); got.push(V3()); }
  const base = sums.map(() => V3()); // base: the probe's own part of the cube; street lamps and headlights are added each frame
  let level = 0, /* of the ground here: heights in this part count from it */ ray = 0, at = V3().set(1e9, 0, 0), fill = 1, open_ = 1, face = 0, wall = null;
  const cast = (o, v) => { // nearest box or the ground: distance, and in `face` the axis that was hit (0 x, 1 y, 2 z)
    let best = v.y < -1e-4 ? o.y / -v.y : 1e9; face = 1; wall = null;
    for (const t of near) {
      let t0 = 1e-3, t1 = best, f = -1;
      const slab = (p, dir, lo, hi, axis) => { if (Math.abs(dir) < 1e-6) return p > lo && p < hi; const i = (lo - p) / dir, j = (hi - p) / dir, n = Math.min(i, j), m = Math.max(i, j); if (n > t0) { t0 = n; f = axis; } if (m < t1) t1 = m; return t0 < t1; };
      if (slab(o.x, v.x, t.x - t.w / 2, t.x + t.w / 2, 0) && slab(o.z, v.z, t.z - t.d / 2, t.z + t.d / 2, 2) && slab(o.y, v.y, t.y0, t.y1, 1) && f >= 0) { best = t0; face = f; wall = t; }
    }
    return best;
  };
  function sample(i) {
    const v = dirs[i], out = got[i], sun = ctx.sun, hemi = ctx.hemi, sky = U.uSkyColor.value, low = U.uHorizonColor.value, night = U.uNight.value, h = hemi.intensity / Math.PI;
    const t = cast(at, v);
    const glow = (r, g, b, k = night) => { out.x += r * k; out.y += g * k; out.z += b * k; };
    if (t > 170) { // sky; towards the horizon the city beyond the boxes stands in front of it
      const k = 1 - Math.exp(-Math.max(v.y, 0) * 3.6), far = v.y < 0.1 ? 0.45 : 1;
      out.set(low.r + (sky.r - low.r) * k, low.g + (sky.g - low.g) * k, low.b + (sky.b - low.b) * k);
      out.set(Math.max(out.x, hemi.color.r * h), Math.max(out.y, hemi.color.g * h), Math.max(out.z, hemi.color.b * h)).multiplyScalar(far);
      if (v.y < 0.1) glow(0.34, 0.235, 0.14); // a city of lit windows out there
      return;
    }
    const n = c.set(0, 0, 0), snow = U.uSnow.value, glass = wall && wall.building.style === 'glass'; n.setComponent(face, v.getComponent(face) > 0 ? -1 : 1);
    if (wall && face !== 1) albedo.setHex(wall.building.tint || 0x8a7f70).multiplyScalar(glass ? 0.35 : 0.8); else albedo.setRGB(0.17, 0.165, 0.16).multiplyScalar(1 - 0.4 * U.uWet.value);
    if (face === 1) albedo.lerp(WHITE, 0.7 * snow);
    a.copy(at).addScaledVector(v, t - 0.05); // the lit spot; is it in the sun?
    const nl = Math.max(0, n.dot(ctx.lightDir)), lit = nl > 0.01 && cast(a, ctx.lightDir) > 170 ? nl * sun.intensity : 0;
    const up = n.y > 0.5 ? 1 : 0.5, g = hemi.groundColor, e = hemi.color, f = hemi.intensity;
    out.set(albedo.r * (sun.color.r * lit + (e.r * up + g.r * (1 - up)) * f) / Math.PI, albedo.g * (sun.color.g * lit + (e.g * up + g.g * (1 - up)) * f) / Math.PI, albedo.b * (sun.color.b * lit + (e.b * up + g.b * (1 - up)) * f) / Math.PI);
    // What shines at night: shopfronts at street level, offices in white light, homes in warm light, the street under its lamps; a roof only catches a little.
    if (face === 1) a.y < 3 ? glow(0.32, 0.20, 0.09) : glow(0.10, 0.075, 0.06); else if (a.y < 5) glow(0.42, 0.29, 0.17); else if (glass) glow(0.42, 0.42, 0.38); else glow(0.40, 0.25, 0.13);
    if (glass) out.addScaledVector(d.set(low.r, low.g, low.b), 0.12);
  }
  const WHITE = new THREE.Color(1, 1, 1);
  function light(dt) {
    dt = Math.max(dt, 1 / 120); // the hour can change while the game is paused
    const p = d.copy(root.position), O = ctx.origin; p.y += 1.1 - level;
    const jump = p.distanceToSquared(at) > 900;
    if (p.distanceToSquared(centre) > 900) { p.y += level; level = ctx.groundY?.(p.x + O.x, p.z + O.z) ?? 0; p.y -= level; centre.copy(p); near.length = 0; for (const t of ctx.tiers) if (Math.abs(t.x - p.x) < 170 + t.w / 2 && Math.abs(t.z - p.z) < 170 + t.d / 2 && t.y1 - level > 4) near.push({ ...t, y0: t.y0 - level, y1: t.y1 - level }); }
    if (ray === 0 || jump) { at.copy(p); lamps.length = 0; if (U.uNight.value >= 0.05 && p.y > -1 && ctx.props) for (let i = -1; i < 2; i += 2) for (let j = -1; j < 2; j += 2) { // the street lamps within 45 m (their light reaches 22 m), from the tiles at its corners
      const X = p.x + O.x, Z = p.z + O.z, I = Math.floor((X + i * 45) / 512), J = Math.floor((Z + j * 45) / 512); if (i > 0 && I === Math.floor((X - 45) / 512) || j > 0 && J === Math.floor((Z - 45) / 512)) continue;
      const l = ctx.props.lamps({ i: I, j: J }); if (l) for (let k = 0; k < l.length; k += 4) if (Math.hypot(l[k] - X, l[k + 2] - Z) < 45) lamps.push(l[k] - O.x, l[k + 1] - level, l[k + 2] - O.z); } }
    for (let i = jump ? 26 : 2; i--;) { sample(ray); ray = (ray + 1) % 26; }
    if (ray === 0 || jump) { // cosine-weighted sum per axis: irradiance is pi times the mean radiance
      for (let f = 0; f < 6; f++) { let w = 0; sums[f].set(0, 0, 0); for (let i = 0; i < 26; i++) { const k = dirs[i].getComponent(f >> 1) * (f & 1 ? -1 : 1); if (k > 0) { w += k; sums[f].addScaledVector(got[i], k); } } want[f].copy(sums[f]).multiplyScalar(Math.PI / w); }
      for (let f = 0; f < 6; f++) { // never less than the sky light the walls around the hero get
        const k = f === 2 ? 1 : f === 3 ? 0 : 0.5, e = ctx.hemi.color, g = ctx.hemi.groundColor, h = ctx.hemi.intensity; want[f].max(a.set(g.r + (e.r - g.r) * k, g.g + (e.g - g.g) * k, g.b + (e.b - g.b) * k).multiplyScalar(h * 1.25));
      }
      fill = ctx.hemi.intensity; open_ = cast(at, ctx.lightDir) > 170 ? 1 : 0;
    }
    u.seen.value += (open_ - u.seen.value) * (jump ? 1 : ease(6, dt));
    const k = jump ? 1 : ease(5, dt), flash = U.uFlash.value > 0.02 ? ctx.hemi.intensity / fill : 1; // lightning is too short for the probe
    for (let f = 0; f < 6; f++) base[f].lerp(flash > 1 ? a.copy(want[f]).multiplyScalar(Math.min(flash, 6)) : want[f], flash > 1 ? 1 : k);
    for (let f = 0; f < 6; f++) u.cube.value[f].copy(base[f]);
    const night = U.uNight.value; if (night < 0.05 || p.y > 40) return;
    for (let k = 0; k < lamps.length; k += 3) { const far = 1 - ((lamps[k] - p.x) ** 2 + (lamps[k + 2] - p.z) ** 2) / 484; if (far > 0) shine(p, lamps[k], lamps[k + 1], lamps[k + 2], 110 * far * night, 1, 0.62, 0.32); } // as wide and as warm as their pools on the street, lampMap() in streetmesh.js
    if (p.y < 14) for (const o of ctx.cars) { // headlights: a beam ahead of the car
      const x = p.x - o.x, z = p.z - o.z, r = Math.hypot(x, z); if (r > 40) continue;
      const beam = clamp(((x * o.dx + z * o.dz) / Math.max(r, 0.1) - 0.86) / 0.12, 0, 1); if (beam) shine(p, o.x + o.dx * 2, o.y - level + 0.8, o.z + o.dz * 2, 18 * beam * night, 1, 0.93, 0.8);
    }
  }
  function shine(p, x, y, z, power, r, g, b) { // a small lamp, as irradiance on the six faces
    x -= p.x; y -= p.y; z -= p.z; const d2 = Math.max(x * x + y * y + z * z, 9), e = power / d2 / Math.sqrt(d2), C = u.cube.value; if (e * Math.sqrt(d2) < 0.01) return;
    for (const [i, k] of [[x > 0 ? 0 : 1, Math.abs(x)], [y > 0 ? 2 : 3, Math.abs(y)], [z > 0 ? 4 : 5, Math.abs(z)]]) { C[i].x += r * e * k; C[i].y += g * e * k; C[i].z += b * e * k; }
  }

  // --- Cloth: each loose piece is one stiff pendulum: spring back to the cut, pulled by weight, wind and the hero's own speed.
  const springs = [];
  for (const [n, [len, dir, stiff, damp, air, wide]] of Object.entries(SPRINGS)) for (const side of ['L', 'R', '']) if (bones[n + side]) springs.push({ n, side, bone: bones[n + side], len, rest: V3().fromArray(dir).normalize(), stiff, damp, air, wide, lap: 0, over: 0, at: bones[n + side].position.clone(), up: V3(), on: V3(), x: V3(), w: V3(), was: V3(), v: V3(), live: false });
  function cloth(dt) {
    const size = root.scale.x, W = U.uWind.value, t = U.uTime.value, steps = Math.min(4, Math.ceil(dt * 120)), h = steps ? dt / steps : 0;
    for (const s of springs) {
      const parent = s.bone.parent; parent.getWorldQuaternion(q); const A = a.setFromMatrixPosition(s.bone.matrixWorld), rest = b.copy(s.rest); if (s.n === 'hood') rest.z += 0.95 * Math.min(1, u.air.value.w / 1.4); /* soaked: flat on the back */ rest.normalize().applyQuaternion(q);
      if (!s.live || A.distanceToSquared(s.was) > 25) { s.live = true; s.was.copy(A); s.x.copy(rest); s.w.set(0, 0, 0); s.v.set(0, 0, 0); }
      if (dt > 0) { c.copy(A).sub(s.was).divideScalar(dt); s.was.copy(A); d.copy(c).sub(s.v).clampLength(0, 25 * dt * 8).divideScalar(dt * 8); s.v.lerp(c, ease(25, dt)); }
      const gust = 0.6 + 0.4 * Math.sin(t * 1.7) * Math.sin(t * 0.61 + 2);
      wind.set(W.x * gust, 0, W.y * gust).sub(s.v); const speed = wind.length(), flap = Math.min(speed, 30) * 1.1;
      wind.multiplyScalar(Math.min(speed, 26) * 0.32 * s.air * (u.air.value.w > 1 ? 0.35 : 1)).add(c.set(Math.sin(t * 23 + s.len * 90), Math.sin(t * 31 + (s.side === 'L' ? 1.3 : 0)), Math.sin(t * 27 + (s.side === 'R' ? 2.1 : 0))).multiplyScalar(flap * s.air));
      wind.sub(d); wind.y -= 9.8;
      if (s.n === 'hemF') { // a raised thigh lifts the front of a jacket: the skirt may swing as far as the thigh has
        knee.setFromMatrixPosition(bones['shin' + s.side].matrixWorld).sub(hip.setFromMatrixPosition(bones['thigh' + s.side].matrixWorld)).normalize(); const raised = out.set(0, 0, 1).applyQuaternion(q).dot(knee) > 0 ? Math.acos(clamp(knee.dot(rest), -1, 1)) : 0;
        s.lap = 0.75 * Math.max(0, raised - 0.3); s.over = THREE.MathUtils.smoothstep(raised, 0.6, 1.5); s.on.copy(knee);
      }
      for (let i = 0; i < steps; i++) {
        c.copy(rest).sub(s.x).multiplyScalar(s.stiff).addScaledVector(wind, 0.35 / s.len * 0.35).addScaledVector(s.w, -s.damp);
        s.w.addScaledVector(c, h); s.x.addScaledVector(s.w, h).normalize(); s.w.addScaledVector(s.x, -s.w.dot(s.x));
        const cos = s.x.dot(rest), lim = Math.cos((s.n === 'hemB' && u.air.value.w > 1 ? 0.12 : s.wide) + s.lap);
        if (cos < lim) { c.copy(s.x).addScaledVector(rest, -cos).normalize(); s.x.copy(rest).multiplyScalar(lim).addScaledVector(c, Math.sqrt(1 - lim * lim)); s.w.multiplyScalar(0.5); }
        if (s.n !== 'hemB' || u.air.value.w < 1) keepOut(s, A, rest, size); // a soaked back vent sticks to the trousers
        if (s.n === 'hemF') { const side = out.set(1, 0, 0).applyQuaternion(q).dot(s.x) - out.dot(rest); s.x.addScaledVector(out, clamp(side, -0.1, 0.1) - side).normalize(); } // it lifts, but does not open like a door
      }
      // turn the bone so that its rest direction points along x (bind rotations are all identity)
      c.copy(s.x);
      if (s.over > 0) { // on the lap: along the thigh and up on top of it, both in proportion to how far it is raised
        const side = out.set(1, 0, 0).applyQuaternion(q); d.copy(s.on).addScaledVector(side, clamp(s.on.dot(side), -0.15, 0.15) - s.on.dot(side)).normalize(); c.lerp(d, s.over).normalize();
        s.up.set(0, 1, 0).applyQuaternion(q).addScaledVector(d, -d.dot(out.set(0, 1, 0).applyQuaternion(q))).normalize().applyQuaternion(q2.copy(q).invert());
      }
      q2.setFromUnitVectors(rest, c); s.bone.quaternion.copy(q).invert().multiply(q2).multiply(q);
      if (s.n === 'hemF') s.bone.position.copy(s.at).addScaledVector(s.up, 0.06 * s.over);
      s.bone.updateMatrixWorld(true);
    }
  }
  const hip = V3(), knee = V3(), out = V3(), tail = V3();
  function keepOut(s, A, rest, size) {
    if (s.n === 'cuff') return; // its angle limit keeps it off the shin
    out.set(0, 0, s.n === 'hemB' || s.n === 'hood' ? -1 : 1).applyQuaternion(q); // away from the body
    const into = out.dot(rest) - 0.06 - s.x.dot(out);
    if (into > 0) { s.x.addScaledVector(out, into).normalize(); s.w.addScaledVector(out, -Math.min(0, s.w.dot(out))); }
    if (s.n !== 'hemF' && s.n !== 'hemB') return;
    const L = s.side; hip.setFromMatrixPosition(bones['thigh' + L].matrixWorld); knee.setFromMatrixPosition(bones['shin' + L].matrixWorld); // the thigh is a capsule
    tail.copy(A).addScaledVector(s.x, s.len * size); knee.sub(hip); const k = clamp((tail.x - hip.x) * knee.x + (tail.y - hip.y) * knee.y + (tail.z - hip.z) * knee.z, 0, knee.lengthSq()) / knee.lengthSq();
    hip.addScaledVector(knee, k); out.copy(tail).sub(hip); const gap = out.length(), R = 0.118 * size;
    if (gap < R && gap > 1e-4) { tail.addScaledVector(out, (R - gap) / gap); s.x.copy(tail).sub(A).normalize(); s.w.multiplyScalar(0.6); }
  }

  // --- Face
  const mood = Object.fromEntries(FACES.map(k => [k, 0])), aim = { x: 0, y: 0, tx: 0, ty: 0, dx: 0, dy: 0, next: 0 }, turned = [bones.neck, bones.head].filter(Boolean).map(bone => ({ bone, was: new THREE.Quaternion() }));
  let pull = 0, lids = 2, shut = 0, twice = false, jolt = 0, hard = 0, held = false, yaw = 0, pitch = 0, clock = 0;
  ctx.onPlay?.((type, k) => {
    if (type === 'land' || type === 'roll') { jolt = Math.max(jolt, type === 'roll' ? 0.7 : Math.min(1, k < 0.15 ? k : 0.35 + k)); if (k > 0.35) lids = 0; air_.shake = Math.max(air_.shake, k); }
    else if (type === 'splash') u.air.value.w = 2.3;
    else if (type === 'fire' || type === 'jump') hard = 1;
  });
  function look(dt) {
    const head = bones.head, P = ctx.player, playing = P && P.state !== 'off', v = playing && P.vel ? Math.hypot(P.vel.x, P.vel.y, P.vel.z) : 0, fast = clamp((v - 9) / 26, 0, 1), falling = playing && P.vel && P.state === 'air' ? clamp((-P.vel.y - 9) / 22, 0, 1) : 0;
    clock += dt;
    // Where to look: where the camera aims in play, else at the viewer.
    if (playing) ctx.camera.getWorldDirection(a); else a.setFromMatrixPosition(head.matrixWorld).sub(ctx.camera.position).negate().normalize();
    head.parent.getWorldQuaternion(q).invert(); a.applyQuaternion(q);
    let ty = Math.atan2(a.x, a.z), tp = Math.asin(clamp(a.y, -1, 1)); const there = Math.abs(ty) < 1.9 && (playing || Math.abs(ty) < 1.1); if (!there) ty = tp = 0;
    // The eyes jump there first, the head follows.
    const e = ease(there ? 4 : 2, dt); const turn = playing ? 0.55 : 0.88; yaw += (clamp(ty * turn, -0.6, 0.6) - yaw) * e; pitch += (clamp(tp * (turn - 0.1), -0.3, 0.3) - pitch) * e; // at rest the head does the turning, so the eyes look straight ahead
    for (const { bone, was } of turned) { was.copy(bone.quaternion); bone.quaternion.premultiply(q2.setFromAxisAngle(b.set(0, 1, 0), yaw * 0.5)).multiply(q2.setFromAxisAngle(b.set(1, 0, 0), -pitch * 0.5)); }
    held = true; turned[0]?.bone.updateMatrixWorld(true);
    aim.next -= dt;
    const wx = clamp(ty - yaw, -0.42, 0.42), wy = clamp(tp - pitch, -0.24, 0.24);
    if (aim.next < 0 || Math.hypot(wx - aim.tx, wy - aim.ty) > 0.09) { // a saccade: small ones as the eye wanders, big ones to a new target
      if (aim.next < 0) { const far = !playing && Math.random() < 0.08 ? 0.2 : 0.03; aim.dx = (Math.random() - 0.5) * 2 * far; aim.dy = (Math.random() - 0.5) * far; aim.next = 0.35 + Math.random() ** 2 * 3.2; }
      if (Math.hypot(wx - aim.tx, wy - aim.ty) > 0.3 && Math.random() < 0.5) lids = Math.min(lids, 0); // big turns often come with a blink
      aim.tx = wx; aim.ty = wy;
    }
    const jump = ease(45, dt); aim.x += (aim.tx + aim.dx - aim.x) * jump; aim.y += (aim.ty + aim.dy - aim.y) * jump;
    u.gaze.value.set(Math.tan(clamp(aim.x, -0.46, 0.46)), Math.tan(clamp(aim.y, -0.26, 0.26)), 0.42 + 0.09 * U.uNight.value);
    // Blinks: gaps of 1.5 to 8 s, now and then two in a row, quicker to close than to open. Wind dries the eyes: more of them at speed.
    lids -= dt * (1 + 0.8 * fast);
    if (lids <= 0 && shut <= 0) { shut = 0.22; lids = twice ? 2 + Math.random() * 5 : Math.random() < 0.14 ? 0.3 : 1.5 + Math.random() ** 1.6 * 6.5; twice = lids < 0.5; }
    let blink = 0; if (shut > 0) { shut -= dt; const p = 1 - Math.max(shut, 0) / 0.22; blink = p < 0.32 ? p / 0.32 : 1 - ((p - 0.32) / 0.68) ** 1.5; blink = clamp(blink, 0, 1); }
    jolt = Math.max(0, jolt - dt * 1.5); hard = Math.max(0, hard - dt * 1.8);
    pull += ((playing && P.state === 'swing' ? clamp(0.35 + v / 45, 0, 1) : playing && P.state === 'grip' ? 0.35 : playing && P.grounded ? 0.5 * clamp((v - 5) / 6, 0, 1) : 0) - pull) * ease(4, dt); // effort: hanging on the cable, climbing, sprinting
    const set = (k, to, rate) => { mood[k] += (to - mood[k]) * ease(rate, dt); };
    set('squint', clamp(0.85 * fast + 0.8 * jolt + 0.35 * pull + 0.25 * U.uRain.value + 0.2 * U.uSnowfall.value, 0, 1), 6); set('frown', clamp((0.3 * fast + 0.6 * pull) * (1 - 0.6 * falling) + jolt + 0.5 * hard, 0, 1), 9);
    set('open', clamp(0.75 * falling + 0.9 * jolt + 0.45 * hard + 0.25 * pull, 0, 1), 10); set('brows', clamp(falling - jolt + (playing ? 0 : 0.18 * Math.max(0, Math.sin(clock * 0.37) - 0.6)), 0, 1), 7);
    set('smile', playing ? (P.state === 'air' && P.vel.y > 1 ? 0.7 : 0.12) * (1 - jolt) * (1 - pull) : 0.07 + 0.09 * Math.sin(clock * 0.21), 2);
    mood.blink = blink - 0.09 * (1 - blink) * (1 - mood.squint); u.blink.value = clamp(mood.blink + 0.22 * mood.squint + 0.15 * mood.frown - 0.08 * mood.brows, -0.2, 1); // below 0: wider open than the head was modelled
    for (const m of faces) if (m.visible) FACES.forEach((k, i) => { m.morphTargetInfluences[i] = mood[k]; });
    u.headIn.value.setFromMatrix4(M.extractRotation(head.matrixWorld).transpose());
  }

  // --- Weather on the hero: soaks and whitens while it falls, dries and melts after, faster in the wind; a landing shakes snow off.
  const air_ = { shake: 0 };
  function weather(dt) {
    const rain = U.uRain.value, fall = U.uSnowfall.value, w = u.air.value, P = ctx.player, v = P && P.state !== 'off' && P.vel ? Math.hypot(P.vel.x, P.vel.y, P.vel.z) : 0;
    if (first) { first = false; w.set(rain > 0.05 ? 1 : 0, 0, fall > 0.3 ? 0.8 : 0, 0); }
    w.x += rain > 0.05 ? (1 - w.x) * ease(0.16 * (0.5 + rain), dt) : -w.x * ease(0.022 + v * 0.0012, dt) - Math.min(w.x, dt * 0.004);
    w.y = rain;
    w.w = Math.max(0, w.w - dt * (0.019 + v * 0.0006) * (1 - 0.8 * rain)); // after a swim the edge of the wet sinks from the shoulders to the shoes, in about two minutes
    if (P?.state === 'swim' && bones.hips) { const tall = c.set(0, 1, 0).applyQuaternion(bones.hips.getWorldQuaternion(q)).y; w.w = Math.max(w.w, tall > 0.5 ? 1.2 + P.depth / root.scale.x / tall : 2.3); w.z = 0; } // upright: to the waterline; level: all over
    const lie = clamp(1 - v / 22, 0, 1) * 0.95; // wind of the hero's own speed blows it away
    w.z += fall > 0.1 && w.z < lie ? (lie - w.z) * ease(0.09 * fall, dt) : -w.z * ease(fall > 0.1 ? 0.25 : 0.05 + v * 0.02, dt);
    if (air_.shake) { const lost = w.z * air_.shake * 0.55; w.z -= lost; w.x = Math.min(1, w.x + lost * 0.1); air_.shake = 0; }
    if (fall < 0.1 && w.z > 0.05) w.x = Math.max(w.x, 0.25 * w.z); // melt water
    u.run.value += dt * (0.5 + 2.2 * rain + 0.06 * v) * (rain > 0.02 ? 1 : 0.15);
  }
  let first = true;
  return {
    restore() { if (held) for (const { bone, was } of turned) bone.quaternion.copy(was); held = false; }, // the mixer skips bones that did not change
    settle(dt) {
      for (const [side, S] of [[1, 'L'], [-1, 'R']]) if (bones['launcher' + S]) foldOnSleeve(bones['launcher' + S].quaternion, bones['hand' + S].quaternion, side, q);
      root.updateMatrixWorld(true);
      light(dt); weather(dt);
      if (bones.head) look(still.matches && ctx.player?.state === 'off' ? 0 : dt);
      cloth(Math.min(dt, 0.05));
    },
  };
}

// ---- Screen --------------------------------------------------------------------------------------------------------
const STORE = 'gridlight.hero';
const VIEWS = { full: [0.93, 2.1], face: [1.56, 0.62], torso: [1.2, 1.15], feet: [0.25, 0.8] }; // centre height, metres shown
const VIEW_OF = { body: 'full', head: 'face', hair: 'face', eyewear: 'face', top: 'torso', bottom: 'full', shoes: 'feet', gear: 'gear', extra: 'torso', skin: 'face', eyes: 'face' };

export function install(ctx) {
  const { THREE, camera } = ctx, $ = id => document.getElementById(id), ui = $('hero'), entry = $('hero-open');
  ctx.avatar = null;
  if (!ui || !entry) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  let full = false; // no room in the list for the hero being made
  const say = (text, bad = false) => { $('hero-status').textContent = full ? `${text} You have ${OWN_MAX} heroes, so this one is not kept. Delete one to make room.`.trim() : text; $('hero-status').classList.toggle('bad', bad); };

  let data = null, hero = null, spot = null, loading = null, draft = null, used = null, history = [], editing = '';
  let own = [], at = null, kept = []; // the player's own heroes; the id of the one in `draft`, if it is one; the list as last saved
  let turn = 0, zoom = 1, back = null, view = 'full', before = null; // before: how the hero stood until a close-up turned it
  const eye = { at: new THREE.Vector3(0, VIEWS.full[0], 0), h: VIEWS.full[1], turn: 0 }, aim = eye.at.clone(), shown = { h: eye.h };
  const stored = () => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } };
  let saved = stored(), usedWas = '';
  const save = () => { // another tab may have saved since
    const now = stored(), chosen = JSON.stringify(used) !== usedWas ? used : now.used ?? used;
    try { localStorage.setItem(STORE, JSON.stringify({ draft, used: chosen, at, own: mergeOwn(kept, own, cleanOwn(data, now)) })); } catch {}
    kept = own; usedWas = JSON.stringify(used);
  };
  const label = (slot, v) => { // sentence case, whatever the file says
    const L = data.labels, found = v === undefined ? LABELS[slot] : L[`${slot}__${v}`] ?? L[v] ?? LABELS[v];
    const s = typeof found === 'string' && found ? found : (v ?? slot).replaceAll('_', ' ');
    return s[0].toUpperCase() + s.slice(1).toLowerCase();
  };

  // --- Loading. Runs on first opening, or straight away when a hero was in use last time.
  function load() {
    return loading ??= (async () => {
      const r = await again(new URL('../assets/heroes.json', import.meta.url));
      if (!r.ok) throw new Error(`heroes.json: ${r.status}`);
      const d = readData(await r.json()), h = await loadHero(ctx, d);
      data = d; hero = h;
      const [roof] = ctx.tiers; spot = { x: roof.x, y: roof.y1, z: roof.z, dx: roof.dx, dz: roof.dz }; // ROOF in player.js; dx, dz: from the camera to the hero
      h.object3D.position.set(spot.x, spot.y, spot.z);
      h.object3D.visible = false;
      ctx.scene.add(h.object3D);
      const now = c => d.presets.some(p => p.id === c?.preset) ? { preset: c.preset } : c; // a ready-made hero is saved whole, but the file may have a better one by now
      if (saved.used) used = cleanConfig(d, now(saved.used));
      draft = cleanConfig(d, now(saved.draft) ?? used);
      kept = own = cleanOwn(d, saved); usedWas = JSON.stringify(used);
      const { id, ...first } = own.find(h => saved.at ? h.id === saved.at : same(h, draft)) ?? {};
      if (id && same(first, draft)) at = id;
      h.apply(draft);
      h.play('Idle');
      build();
      await ctx.warm(h.object3D);
    })().catch(e => { loading = null; console.error('[avatar.js] heroes:', e); throw e; });
  }
  function resync() { // another tab may have changed the list since
    kept = own = cleanOwn(data, stored());
    if (!own.some(h => h.id === at && same(h, draft))) at = null;
  }
  async function loadForScreen() {
    ui.dataset.state = 'loading';
    $('hero-wait').firstElementChild.textContent = 'Loading heroes…';
    try {
      await load();
      ui.dataset.state = 'ready';
      hero.apply(draft);
      hero.object3D.visible = true;
    } catch {
      ui.dataset.state = 'failed';
      $('hero-wait').firstElementChild.textContent = 'The heroes could not be loaded. The city still works, so you can close this screen and carry on.';
    }
  }

  // --- In the city
  function publish() {
    ctx.avatar = { config: structuredClone(used), object3D: hero.object3D, mixer: hero.mixer, clips: hero.clips, play: hero.play,
      setConfig(c) {
        used = cleanConfig(data, c, used); draft = structuredClone(used); at = own.find(h => same(h, draft))?.id ?? null;
        ctx.avatar.config = structuredClone(used);
        hero.apply(used); save(); nameEntry(); refresh();
      },
      dispose() { hero.dispose(); hero = ctx.avatar = loading = null; } };
    nameEntry();
  }
  const nameEntry = () => { entry.textContent = used ? `Hero: ${used.name || 'Your hero'}` : 'Choose hero'; };
  const label2 = id => data.presets.find(p => p.id === id)?.name ?? 'Unnamed';

  const same = ({ id, ...a }, b) => JSON.stringify(a) === JSON.stringify(b);
  // --- Changes. Every edit goes through here, so undo and saving cannot be forgotten.
  // slot: which of the player's own heroes this is. An id: that one. null: a new one. 'start': none until something is changed.
  const step1 = () => { history.push(JSON.stringify({ draft, own, at })); if (history.length > 100) history.shift(); };
  function change(next, group = '', slot = at) { // edits of one group in a row (dragging a colour, typing) are one undo step
    const before = JSON.stringify(draft);
    next = cleanConfig(data, next, draft);
    if (slot === at && next.preset === 'custom' && draft.preset !== 'custom' && next.name === label2(draft.preset)) next.name = ''; // changed, so now the player's own
    if (JSON.stringify(next) === before && slot === at) return false;
    if (!group || group !== editing) step1();
    editing = group;
    draft = next;
    if (draft.preset !== 'custom' || slot === 'start') at = null;
    else if (own.some(h => h.id === slot)) { at = slot; own = own.map(h => h.id === at ? { id: at, ...draft } : h); }
    else if (own.length < OWN_MAX) { at = `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; own = [...own, { id: at, ...draft }]; }
    else at = null;
    const was = full; full = draft.preset === 'custom' && !at && slot !== 'start'; if (full && !was) say('');
    hero.apply(draft); save(); refresh();
    return true;
  }
  const remove = h => {
    step1(); own = own.filter(o => o.id !== h.id);
    if (at === h.id) { at = null; draft = cleanConfig(data, { preset: data.presets[0].id }); hero.apply(draft); }
    save(); refresh(); tell(`${h.name || 'Unnamed hero'} deleted.`, true);
  };
  const copy = h => {
    if (own.length >= OWN_MAX) return tell(`You have ${OWN_MAX} heroes. Delete one to make room.`);
    const stem = h.name.replace(/ copy( \d+)?$/, ''), names = new Set(own.map(o => o.name)); let name = h.name;
    for (let n = 1; h.name && names.has(name); n++) { const end = n > 1 ? ` copy ${n}` : ' copy'; name = cleanName(stem, NAME_MAX - end.length) + end; }
    look('full'); change({ ...h, name }, '', null); tell(`${name || 'Unnamed hero'} added.`);
  };
  function undo() {
    if (!history.length) return false;
    ({ draft, own, at } = JSON.parse(history.pop())); editing = '';
    hero.apply(draft); save(); refresh();
    return true;
  }
  // News on the first screen, where the hero's own status line is not shown.
  const tell = (text, back = false) => {
    news.firstChild.textContent = text; news.lastChild.hidden = !back; news.hidden = !text;
    if (back) news.lastChild.focus();
  };
  const news = el('div', { className: 'news', hidden: true }, el('span', { role: 'status' }), el('button', { type: 'button', textContent: 'Undo', onclick: () => { undo(); tell(''); $('hero-title').focus(); } }));
  // A suit is one cloth: with both halves on, a colour for one is a colour for both, unless the player keeps them apart. Heroes saved in two colours stay so.
  let apart = false;
  const oneSuit = () => isSuit(draft.build) && !apart && draft.colors.primary === draft.colors.secondary;
  const setPart = (slot, v) => {
    const build = { ...draft.build, [slot]: v }, now = isSuit(build) && !isSuit(draft.build); if (now) apart = false;
    if (change({ ...draft, build, colors: now ? { ...draft.colors, secondary: draft.colors.primary } : draft.colors })) say(`${label(slot)}: ${label(slot, v)}${draft.build.extra === 'tie' && draft.build.top !== 'suitjacket' && (slot === 'extra' || slot === 'top') ? '. The tie shows with the suit jacket only.' : ''}`); look(VIEW_OF[slot]);
  };
  const setColor = (k, hex, group) => { look(VIEW_OF[k] ?? 'full'); change({ ...draft, colors: { ...draft.colors, [k]: hex, ...((k === 'primary' || k === 'secondary') && oneSuit() ? { primary: hex, secondary: hex } : {}) } }, group); };
  let crown = 1.8, crownOf = ''; // top of the hair, so a tall style is not cut off
  const frame = v => {
    const tall = draft?.height ?? 1, id = hero ? `${draft.build.hair} ${tall}` : '';
    if (id && id !== crownOf) { crownOf = id; crown = Math.max(1.78, (hero.bounds('hair', draft.build.hair)?.top ?? 0) / tall); }
    let [y, h] = VIEWS[v];
    if (v === 'full' || v === 'face') { const foot = y - h / 2; h = Math.max(h, crown + 0.06 * h - foot); y = foot + h / 2; }
    aim.set(0, y * tall, 0); shown.h = h * tall;
  };
  function look(v) {
    zoom = 1;
    const b = v === 'gear' && hero ? hero.bounds('gear', draft.build.gear, true) : null;
    if (v === 'gear' && !b) v = 'full';
    if (b) {
      aim.copy(b.centre); shown.h = THREE.MathUtils.clamp(b.size * 2, 0.26, 0.9);
      if (view !== 'gear' && Math.hypot(aim.x, aim.z) > 0.17) { // bring it round to the front; past it when it sits behind the arm
        const a = Math.atan2(aim.x, aim.z);
        before = turn; turn = -a * (Math.abs(a) > 1.3 ? 1.35 : 0.75);
      }
    } else {
      frame(v);
      if (before !== null) { turn = before; before = null; }
    }
    view = v;
    $('hero-view').textContent = v === 'full' ? 'Close up' : 'Full body';
  }

  // --- Building the controls (once the data is known)
  const rows = {}, cards = new Map();
  function build() {
    const presets = $('hero-presets'), partsBox = $('hero-parts'), colorsBox = $('hero-colors');
    presets.replaceChildren(); partsBox.replaceChildren(); colorsBox.replaceChildren();
    for (const p of data.presets) {
      const show = () => { look('full'); tell(''); change(ready(p)); };
      const see = el('button', { type: 'button', className: 'see', onclick: show }, el('b', { textContent: p.name }), el('span', { className: 'line', textContent: p.line ?? '' }), strip(p.colors));
      cards.set(p.id, see);
      presets.append(el('div', { className: 'card' }, see, el('div', { className: 'row' },
        el('button', { type: 'button', className: 'go', textContent: `Play as ${p.name}`, onclick: () => { show(); use(); } }),
        el('button', { type: 'button', textContent: 'Customise', ariaLabel: `Customise ${p.name}`, onclick: () => { show(); step('make'); } }))));
    }
    rows.own = el('div', { className: 'mine' });
    presets.append(el('div', { className: 'card' }, el('b', { textContent: 'Make your own' }), rows.room = el('span', { className: 'line' }), el('div', { className: 'row' },
      el('button', { type: 'button', className: 'go', textContent: 'Start building', onclick: () => { look('full'); tell(''); change(NEUTRAL, '', 'start'); step('make'); } }))), news, rows.own);
    for (const [slot, list] of Object.entries(data.slots)) {
      const step = d => setPart(slot, list[(list.indexOf(draft.build[slot]) + d + list.length) % list.length]);
      const value = el('span', { className: 'value' }), options = el('div', { className: 'chips' });
      const arrow = (d, text, name) => { const b = el('button', { type: 'button', className: 'arrow', textContent: text, onclick: () => step(d) }); b.setAttribute('aria-label', `${name} ${label(slot).toLowerCase()}`); return b; };
      for (const v of list) {
        const input = el('input', { type: 'radio', name: `part-${slot}`, value: v, onchange: () => setPart(slot, v) });
        options.append(el('label', { className: 'chip' }, input, el('span', { textContent: label(slot, v) })));
      }
      partsBox.append(el('fieldset', {}, el('legend', { textContent: label(slot) }),
        el('div', { className: 'step' }, arrow(-1, '‹', 'Previous'), value, arrow(1, '›', 'Next')), options));
      rows[slot] = { options, value };
      if (slot !== 'body') continue;
      const tall = el('input', { type: 'range', min: SHORT, max: TALL, step: 0.01, oninput: e => { look('full'); change({ ...draft, height: +e.target.value }, 'height'); }, onchange: () => { editing = ''; } });
      const cm = el('output');
      partsBox.lastChild.append(el('label', { className: 'tall' }, 'Height', tall, cm));
      rows.height = { tall, cm };
    }
    {
      const range = el('input', { type: 'range', min: 0, max: 1, step: 0.01, oninput: e => { if (view !== 'gear') look('gear'); change({ ...draft, wear: +e.target.value }, 'wear'); }, onchange: () => { editing = ''; } });
      const word = el('output');
      colorsBox.append(el('fieldset', {}, el('legend', { textContent: 'Condition' }), el('label', { className: 'tall' }, 'Wear', range, word)));
      rows.wear = { range, word };
    }
    for (const k of CHANNELS) {
      const options = el('div', { className: 'dots' }), note = el('span', { className: 'note', textContent: 'No chosen part uses this' });
      const extra = data.presets.filter(p => HEX.test(p.colors?.[k]) && !Object.values(SWATCHES[k]).includes(p.colors[k].toLowerCase()));
      const all = Object.entries(SWATCHES[k]).concat(extra.map(p => [`${p.name}'s ${LABELS[k].toLowerCase()}`, p.colors[k].toLowerCase()]));
      for (const [name, hex] of all.filter(([, hex], i) => all.findIndex(a => a[1] === hex) === i)) {
        const input = el('input', { type: 'radio', name: `color-${k}`, value: hex, onchange: () => setColor(k, hex) });
        input.setAttribute('aria-label', name);
        const dot = el('label', { className: 'dot', title: name }, input);
        dot.style.background = hex;
        options.append(dot);
      }
      const own = el('input', { type: 'color', oninput: e => setColor(k, e.target.value, `color-${k}`), onchange: () => { editing = ''; } });
      own.setAttribute('aria-label', `Custom ${LABELS[k].toLowerCase()} colour`);
      options.append(el('label', { className: 'own' }, own, el('span', { textContent: 'Custom' })));
      const row = el('fieldset', {}, el('legend', {}, LABELS[k], note), options);
      colorsBox.append(row);
      rows[`color-${k}`] = { options, own, note };
      if (k !== 'secondary') continue;
      const both = el('input', { type: 'checkbox', onchange: () => { apart = !both.checked; if (apart || !change({ ...draft, colors: { ...draft.colors, secondary: draft.colors.primary } })) refresh(); } });
      row.append(rows.suit = el('label', { className: 'tall' }, both, 'Trousers match the jacket')); rows.both = both;
    }
    const n = combinations(data);
    $('hero-count').textContent = `${n.toLocaleString('en')} part combinations, before colours`;
    for (const b of $('hero-clips').querySelectorAll('[data-clip]')) b.hidden = !hero.clips[b.dataset.clip];
    refresh();
  }
  function refresh() {
    if (!data || !draft) return;
    if (view !== 'gear') frame(view);
    for (const p of data.presets) {
      cards.get(p.id).setAttribute('aria-pressed', p.id === draft.preset);
      cards.get(p.id).parentElement.classList.toggle('on', p.id === draft.preset);
    }
    ownCards();
    rows.room.textContent = own.length < OWN_MAX ? 'Pick every part, colour and the name.' : `You have ${OWN_MAX} heroes. Delete one to keep a new one.`;
    for (const slot of Object.keys(data.slots)) {
      rows[slot].value.textContent = label(slot, draft.build[slot]);
      for (const i of rows[slot].options.querySelectorAll('input')) i.checked = i.value === draft.build[slot];
    }
    const cm = `${Math.round(draft.height * 175)} cm`;
    rows.height.tall.value = draft.height; rows.height.cm.textContent = cm; rows.height.tall.setAttribute('aria-valuetext', cm);
    const word = ['New', 'Light use', 'Used', 'Well used', 'Hard used'][Math.min(4, Math.floor(draft.wear * 4 + 0.9))];
    rows.wear.range.value = draft.wear; rows.wear.word.textContent = word; rows.wear.range.setAttribute('aria-valuetext', word);
    for (const k of CHANNELS) {
      const { options, own, note } = rows[`color-${k}`];
      let listed = false;
      for (const i of options.querySelectorAll('input[type=radio]')) listed = (i.checked = i.value === draft.colors[k]) || listed;
      own.value = draft.colors[k];
      own.parentElement.classList.toggle('on', !listed);
      note.hidden = hero.used.has(k);
    }
    rows.suit.hidden = !isSuit(draft.build); rows.both.checked = oneSuit();
    if (document.activeElement !== $('hero-name')) $('hero-name').value = draft.name;
    $('hero-code').value = encodeShare(draft);
    $('hero-undo').setAttribute('aria-disabled', !history.length);
    $('hero-reset').lastElementChild.textContent = draft.base ? ` to ${label2(draft.base)}` : ' all';
  }

  let listed = '';
  function ownCards() {
    const key = JSON.stringify([own, at]);
    if (key === listed || ui.dataset.step === 'make') return; // nobody sees the list while a hero is being made
    listed = key;
    rows.own.replaceChildren(...own.map(h => {
      const name = h.name || 'Unnamed hero', show = () => { look('full'); tell(''); change(h, '', h.id); };
      const button = (text, does, more = {}) => el('button', { type: 'button', textContent: text, ariaLabel: `${text} ${name}`, onclick: does, ...more });
      const see = el('button', { type: 'button', className: 'see', onclick: show }, el('b', { textContent: name }), strip(h.colors));
      see.setAttribute('aria-pressed', h.id === at);
      return el('div', { className: `card${h.id === at ? ' on' : ''}` }, see, el('div', { className: 'row' },
        button('Play', () => { show(); use(); }, { className: 'go' }), button('Edit', () => { show(); step('make'); }), button('Duplicate', () => copy(h)), button('Delete', () => remove(h))));
    }));
  }
  const strip = colors => el('span', { className: 'strip' }, ...['primary', 'secondary', 'accent', 'glow'].map(k => { const dot = el('i'); dot.style.background = HEX.test(colors?.[k]) ? colors[k] : FALLBACK[k]; return dot; }));

  // --- Two steps: pick a ready-made hero or start your own, then the full customiser.
  const ready = p => ({ preset: p.id, name: p.name, height: p.height ?? 1, wear: p.wear ?? WEAR, build: p.build, colors: p.colors });
  function step(name) {
    ui.dataset.step = name; apart = false;
    $('hero-title').textContent = name === 'pick' ? 'Choose your hero' : 'Make it yours';
    $('hero-title').focus();
    say(''); refresh();
  }
  $('hero-back').onclick = () => { look('full'); step('pick'); };

  // --- Opening and closing. <dialog> gives the focus trap, Escape, focus return and an inert page behind it.
  function open() {
    if (ui.open) return;
    const { mode } = ctx.view; // before it changes: player.js keeps place and speed, and goes on from there
    back = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), mode, fov: camera.fov };
    if (mode === 'play') ctx.view.setMode('fly');
    if (data) resync();
    history = []; editing = ''; before = null; turn = eye.turn = -0.3;
    document.body.classList.add('choosing');
    ui.showModal();
    step('pick');
    say('');
    look('full');
    eye.at.copy(aim); eye.h = shown.h;
    loadForScreen();
    if (hero) { hero.object3D.position.set(spot.x, spot.y, spot.z); hero.object3D.rotation.set(0, 0, 0); hero.play('Idle'); }
  }
  function onClosed() {
    document.body.classList.remove('choosing');
    if (camera.fov !== back.fov) { camera.fov = back.fov; camera.updateProjectionMatrix(); }
    if (hero) {
      if (used) { hero.apply(used); hero.play('Idle'); }
      hero.object3D.visible = !!used;
    }
    if (ui.returnValue === 'use') { // start playing, from this roof
      hero.object3D.rotation.set(0, Math.atan2(spot.dx, spot.dz), 0); // back to the camera, facing the skyline
      camera.position.copy(back.position);
      ctx.view.setMode('play');
      if (ctx.view.mode !== 'play') { // no player module: just stand by the hero
        const p = hero.object3D.position;
        ctx.view.place(new THREE.Vector3(p.x - spot.dx * 3.6 - spot.dz * 0.9, p.y + 1.8, p.z - spot.dz * 3.6 + spot.dx * 0.9), new THREE.Vector3(p.x, p.y + 1.3, p.z));
      }
    } else {
      camera.position.copy(back.position); camera.quaternion.copy(back.quaternion);
      ctx.view.setMode(back.mode);
    }
    ui.returnValue = '';
    entry.focus();
  }
  entry.onclick = open;
  entry.hidden = false;
  ui.addEventListener('close', onClosed);
  $('hero-close').onclick = () => ui.close('');
  $('hero-retry').onclick = loadForScreen;
  // City keys stay out: nothing typed here reaches the listeners on window. Key-up does, so no key can stick.
  ui.addEventListener('keydown', e => e.stopPropagation());
  addEventListener('keydown', e => { if (ui.open && !ui.contains(e.target)) e.stopImmediatePropagation(); }, true);

  $('hero-use').onclick = use;
  function use() {
    if (ui.dataset.state !== 'ready') return;
    used = structuredClone(draft);
    save(); publish(); ui.close('use');
  }
  $('hero-random').onclick = () => { look('full'); change(randomConfig(data, draft)); say('Random hero'); };
  $('hero-reset').onclick = () => {
    const p = data.presets.find(q => q.id === draft.base), to = p ? ready(p) : NEUTRAL;
    look('full');
    const id = at, done = change({ ...to, name: draft.name || to.name });
    if (id && !at) { own = own.filter(h => h.id !== id); save(); } // back to the ready-made hero it came from, never named: nothing of the player's left in it
    say(done ? 'Reset' : 'Nothing to reset');
  };
  $('hero-undo').onclick = () => {
    say(undo() ? 'Undone' : 'Nothing to undo');
  };
  $('hero-name').oninput = e => {
    if (e.isComposing) return;
    const name = cleanName(e.target.value);
    if (name.trim() !== e.target.value.trim()) e.target.value = name;
    change({ ...draft, name }, 'name');
  };
  $('hero-name').addEventListener('compositionend', e => $('hero-name').oninput({ target: e.target }));
  $('hero-name').onblur = () => { change({ ...draft, name: draft.name.trim() }, 'name'); editing = ''; refresh(); };

  $('hero-copy').onclick = async () => {
    const code = $('hero-code'); let done = false; code.focus(); code.select();
    try { done = document.execCommand('copy'); } catch { /* the newer way is next */ } // first the way that asks nobody and also works without https
    say(done ? 'Share code copied' : 'Copying is blocked here. The code is selected, so press Ctrl+C or ⌘C.');
    if (!done) try { await navigator.clipboard.writeText(code.value); say('Share code copied'); } catch { /* said already */ }
  };
  $('hero-load').onsubmit = e => {
    e.preventDefault();
    const r = decodeShare(data, $('hero-paste').value);
    $('hero-paste').setAttribute('aria-invalid', !!r.error);
    if (r.error) return say(r.error, true);
    look('full');
    change({ ...draft, preset: 'custom', base: null, height: r.height, wear: r.wear, name: '', build: { ...draft.build, ...r.build }, colors: r.colors }, '', null);
    $('hero-paste').value = '';
    say(r.unknown.length ? `Loaded. Not known here, so left as they were: ${r.unknown.map(s => label(s).toLowerCase()).join(', ')}.` : 'Hero loaded from the code');
  };

  // Tabs
  const tabs = [...ui.querySelectorAll('[role=tab]')];
  const showTab = (t, focus) => {
    for (const o of tabs) { const on = o === t; o.setAttribute('aria-selected', on); o.tabIndex = on ? 0 : -1; $(o.getAttribute('aria-controls')).hidden = !on; }
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => showTab(t);
    t.onkeydown = e => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); showTab(tabs[(to + tabs.length) % tabs.length], true); }
    };
  });

  // Stage: drag or arrow keys turn the hero, the wheel zooms.
  const stage = $('hero-stage');
  const spin = d => { turn += d; before = null; const deg = Math.round(THREE.MathUtils.euclideanModulo(turn, 2 * Math.PI) * 180 / Math.PI) % 360; stage.setAttribute('aria-valuenow', deg); stage.setAttribute('aria-valuetext', `${deg} degrees`); };
  let drag = null;
  stage.onpointerdown = e => { drag = e.clientX; try { stage.setPointerCapture(e.pointerId); } catch {} };
  stage.onpointermove = e => { if (drag !== null) { spin((e.clientX - drag) * 0.011); drag = e.clientX; } };
  stage.onpointerup = stage.onpointercancel = () => { drag = null; };
  stage.addEventListener('wheel', e => { e.preventDefault(); zoom = THREE.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.0012), 0.55, 1.25); }, { passive: false });
  stage.onkeydown = e => {
    const d = { ArrowLeft: -0.26, ArrowRight: 0.26, ArrowDown: -0.26, ArrowUp: 0.26 }[e.key];
    if (d) { e.preventDefault(); spin(d); } else if (e.key === 'Home') { e.preventDefault(); spin(-turn); }
  };
  $('hero-view').onclick = () => look(view === 'full' ? 'face' : 'full');
  const clipButtons = [...$('hero-clips').querySelectorAll('[data-clip]')];
  for (const b of clipButtons) b.onclick = () => {
    look('full');
    if (b.dataset.clip === 'Swing') { aim.y += 0.17; shown.h += 0.34; } // room for the raised arm
    hero?.play(b.dataset.clip);
  };

  // --- Every frame
  const P = new THREE.Vector3(), T = new THREE.Vector3(), O = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), TILT = 0.1; // looking down a little, so the roof reads as ground
  let playing = '', started = false; const shot = new URLSearchParams(location.search).has('shot');
  ctx.onUpdate(dt => {
    if (!started) { // first frame: bring back last time's hero without holding up the city
      started = true;
      if (saved.used) load().then(() => { if (!ui.open) { hero.apply(used); hero.object3D.rotation.y = Math.atan2(spot.dx, spot.dz); hero.object3D.visible = true; } publish(); }).catch(() => {});
      else if (!shot) load().catch(() => {}); // so that Play opens at once
    }
    if (!hero) return;
    const exposure = Math.max(0.2, ctx.renderer.toneMappingExposure);
    if (!ui.open) {
      if (!used) return;
      hero.object3D.visible = camera.position.distanceToSquared(hero.object3D.position) < 400 * 400;
      hero.key.value = 0; // the city lights the hero: sun, sky and what walls and ground throw back
      if (hero.object3D.visible) { hero.update(dt); ctx.player?.pose(dt); hero.settle(dt); }
      return;
    }
    // With reduced motion the hero stands still until a clip is asked for.
    hero.update(still.matches && hero.current === 'Idle' && hero.mixer.time > 0.5 ? 0 : dt);
    hero.settle(dt);
    hero.key.value = 0.95 / exposure;
    if (hero.current !== playing) { playing = hero.current; for (const b of clipButtons) b.setAttribute('aria-pressed', b.dataset.clip === playing); }

    const k = still.matches ? 1 : 1 - Math.exp(-dt * 7);
    eye.at.lerp(aim, k); eye.h += (shown.h * zoom - eye.h) * k; eye.turn += (turn - eye.turn) * (still.matches ? 1 : 1 - Math.exp(-dt * 16));
    hero.object3D.rotation.y = Math.atan2(-spot.dx, -spot.dz) + eye.turn;
    // Fit the hero into the free part of the screen by moving the camera sideways, not by skewing the lens: AO needs a plain one.
    const box = stage.getBoundingClientRect(), W = innerWidth || 1, H = innerHeight || 1;
    const scale = Math.max(1, Math.min(box.height / eye.h, box.width / (eye.h * 0.55))); // pixels per metre at the hero
    const near = H / (scale * 2 * Math.tan(Math.PI / 12)), dist = Math.max(1.15, near); // 30 degrees; closer than the near plane allows, zoom the lens instead
    const fov = near < dist ? Math.atan(H / (scale * 2 * dist)) * 360 / Math.PI : 30;
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    const right = (W / 2 - box.x - box.width / 2) / scale, up = (box.y + box.height / 2 - H / 2) / scale;
    const c = O.copy(eye.at).applyAxisAngle(UP, hero.object3D.rotation.y).add(hero.object3D.position), floor = hero.object3D.position.y, cos = Math.cos(TILT), sin = Math.sin(TILT);
    T.set(c.x + spot.dx * sin * up - spot.dz * right, c.y + up * cos, c.z + spot.dz * sin * up + spot.dx * right);
    P.set(T.x - spot.dx * cos * dist, Math.max(floor + 0.25, T.y + sin * dist), T.z - spot.dz * cos * dist);
    ctx.view.place(P, T); // camera.js applies it on the next frame, so shadows and trees follow it as usual
  });
}
