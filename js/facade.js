// Shared wall shader for the houses: the walls of tilemesh.js, see tileMaterials below.
//
// GLSL available inside `glsl` besides the plan's Face fields (do not redeclare these names):
//   all ctx.uniforms, everything in NOISE_GLSL, windowInterior(...), skyColor(worldDir), faceToWorld(vec3 faceDir).
// There is no scene.environment: for reflections add skyColor(faceToWorld(reflect(f.viewT, nT))) * fresnel to emissive.
// More Face fields: f.open (metres of open road in front, 0 = alley or yard), f.shop (shop table row, -1 = no shops on this wall),
// f.px (pixel size on the wall, m; valid inside branches). Global gSun: multiply it to shade direct sun only.
// Glass helpers: cityReflect(f, r, along), paneWater(m, seed, px), paneFrost(m, size, seed).
// CLOSE is defined in the copy of the shader used for tiers within CUT metres (see closeUp): put relief, drops and other
// arm's-length work inside #ifdef CLOSE. It slows every pixel of a shader it is compiled into, even where it never runs.
// uDetail is 1 at high quality, 0 at low: branch on it for anything heavy.
// Done here once for every material, after facade(): rain darkening and gloss (uWet), snow on roofs and on anything
// whose nT points up (uSnow), warm street light on the lowest floors at night, and specular anti-aliasing. Do not repeat them.
import * as THREE from 'three';
import { UNIFORMS_GLSL, SKY_GLSL } from './env.js';
import { TRADES } from './windows.js';
import { STYLE, ROWS as SHOP_ROWS } from './tilemesh.js';

// A shop is called one of these with one of TRADES in windows.js, before or after it, or one of these alone: 11,000 names, all invented.
const WORDS = `Marrow,Oddwick,Tansy,Pell Lane,Lantern,Brasswell,Quillfeather,Copperpot,Halden,Loose Thread,Ninepin,Fennel & Rye,Ostler,Vesper,Saltmarsh,Perrin,Dovetail,Emberoven,Corvine,Tumbledown,Grist,Paper Kestrel,
Thimble,Orrin,Northlight,Plumtree,Turnkey,Larkspur,Sesame,Wicker,Cardamom,Moth & Moon,Bramblewick,Tallow,Hobnail,Juniper Row,Osprey,Mulberry,Candlewick,Pennywhistle,Rookery,Saffron,Tidewater,Wren & Daughter,Yarrow,Zinnia,
Applegarth,Birchall,Cobblestone,Dunmore,Elderflower,Fiddlehead,Gatling,Hartsease,Inkwell,Jessamy,Kettle,Lamplight,Mossbank,Nettle,Orchard,Pocketful,Quince,Rushlight,Skylark,Thistledown,Umber,Violet Hour,Whitlock,Yellow Door,
Almanac,Barnaby,Clementine,Driftwood,Eventide,Foxglove,Goosefeather,Hazel,Ironbark,Jackdaw,Kingfisher,Lodestar,Magpie,Nutmeg,Old Bellows,Periwinkle,Ragwort,Sundial,Tinderbox,Undercroft,Verbena,Wayfarer,Little Anchor,Two Pears,Red Stair,Half Moon,
Pettibone & Sons,Nine Sisters,The Blue Door,Uncle Osk's,Miss Tarrow's,Captain Rook's,Finch & Fable,Odd Socks,The Long Table,Harrowgate Bros,Old Tom Weir's,Salt & Thistle,Greta's,Four Corners,The Tin Roof,Mirabel's,Bexley & Moss,House of Quill,Third Rail,Paloma's,
Ash & Ember,Harebell Row,Cricketer's,Dandelion,Eelgrass,Farthing,Gooseberry,Hollyhock,Ivory Stair,Jolly Oyster,Knot & Needle,Limewood,Marigold,Nightjar,Old Ferry,Pepperwood,Quick Brown,Rosehip,Sparrowhawk,Tamarind,
Upper Crust,Velvet Goat,Whistle Stop,Yellowhammer,Zephyr,Aunt Dilly's,Brother Finn's,Good Hinges,Lucky Heron,Seven Spoons`.split(/,\s*/);
const FONTS = ['600 36px Georgia, serif', '700 34px Helvetica, Arial, sans-serif', 'italic 600 37px Georgia, serif'];
const CELL = [256, 48], COLS = 8, ALL = WORDS.length + TRADES.length, ROWS = Math.ceil(ALL * FONTS.length / COLS);

const HELPERS = `
struct Face { vec2 uv; vec2 size; float y; float seed; vec3 tint; float roof; vec3 viewT; float dist;
  vec3 world; float base; float height; float top; float open; float shop; vec2 px; };
varying vec2 vFUv, vFSize;
varying vec3 vFWorld;
flat varying vec3 vFN, vFTint;
flat varying vec4 vFInfo;
flat varying vec2 vFOpen;
uniform float uDetail, uHour; uniform sampler2D uShops, uNames;
float gSun = 1.0; vec2 gPx = vec2(1e-3);
// Lettering of a shop sign, p metres from its middle. N: the sign's row of the table, font: which face, room: metres it may fill.
float signInk(vec2 p, vec4 N, int font, float room, vec2 px) {
  float all = N.y + N.z + (N.z > 0.0 ? 11.0 : 0.0), k = min(0.0145, room / all), x = p.x / k + all * 0.5, v = p.y / k / ${CELL[1]}.0 + 0.5; // k: metres to a texel
  bool two = N.z > 0.0 && x > N.y + 5.5; if (two) x -= N.y + 11.0;
  if (x < -2.0 || x > (two ? N.z : N.y) + 2.0 || v < 0.0 || v > 1.0) return 0.0;
  int c = font * ${ALL} + int(two ? N.w : N.x);
  return textureGrad(uNames, vec2((float(c % ${COLS}) * ${CELL[0]}.0 + 4.0 + x) / ${COLS * CELL[0]}.0, 1.0 - (float(c / ${COLS}) + 1.0 - v) / ${ROWS}.0), vec2(px.x / k / ${COLS * CELL[0]}.0, 0.0), vec2(0.0, px.y / k / ${ROWS * CELL[1]}.0)).r;
}
flat varying vec4 vP1, vP2, vP3; flat varying vec3 vFR; uniform vec2 uOrigin; float gPitch = 3.0;
#define TILE
#define FACE_ID floor(mod(vFSize.x * 64.0 + 0.5, 997.0))
#define FACE_Y (vFWorld.y - vFR.z)
vec3 faceRight() { return vec3(vFR.x, 0.0, vFR.y); }
vec3 faceToWorld(vec3 v) { vec3 r = faceRight(); return r * v.x + cross(vFN, r) * v.y + vFN * v.z; }
`;

// What glass shows: the sky and sun, or an invented skyline standing on two planes across the road, so reflections slide as you move.
// r: reflected ray in face space. along: metres along the wall in world space.
const GLASS = `
// One plane of buildings d metres away. Plain floats, no loop: a Face passed through a loop spills registers and costs milliseconds.
vec3 cityRow(vec3 c, vec3 light, vec2 q, float soft, float k, float base, float rise, float solid) {
  float lot = floor(q.x / 27.0 + k * 0.37), h = hash21(vec2(lot, k * 9.0 + 3.0)), g = fract(h * 9.0), fine = 1.0 - smoothstep(0.8, 2.6, soft);
  vec2 w = q / vec2(3.0, 3.8), e = fract(w);
  float pane = smoothstep(0.3, 0.4, e.x) * smoothstep(0.38, 0.46, e.y);
  vec3 b = light * (0.55 + 0.7 * fract(h * 37.0)) * (g < 0.5 ? vec3(1.0) : vec3(1.12, 0.92, 0.8)) * (1.0 - 0.28 * mix(0.4, pane, fine));
  if (uNight > 0.02) b += vec3(0.1, 0.068, 0.038) * uNight * mix(0.12, pane * step(0.7, hash21(floor(w))), fine);
  return mix(c, b, (1.0 - smoothstep(-soft, soft, q.y - base - rise * h * h)) * solid);
}
vec3 cityMirror(vec3 r, float along, float y, float open, float seed, float dist) {
  vec3 w = faceToWorld(r), c = skyColor(w), light = uHorizonColor * 0.22 + uSkyColor * 0.12 + uSunColor * 0.035;
  float s = max(dot(w, uSunDir), 0.0), s2 = s * s, s16 = s2 * s2, inv = 1.0 / max(r.z, 0.04), t = 210.0 * inv, k = floor(seed * 50.0);
  s16 *= s16; s16 *= s16; float s50 = s16 * s16 * s16, s700 = s50 * s50; s700 *= s700; s700 *= s700; s700 *= s700; // about pow 50 and 700
  c += uSunColor * smoothstep(-0.03, 0.03, uSunDir.y) * (1.0 - 0.8 * uCloud) * (0.12 + uGolden) * (0.25 * s50 + 1.3 * s700);
  c = cityRow(c, light, vec2(along + r.x * t, y + r.y * t), 0.4 + 0.004 * (t + dist), k + 1.0, 50.0, 150.0, 0.75);
  if (open > 90.0) return c;                               // river or park across the road
  t = (open > 0.0 ? open : 9.0) * inv;
  return cityRow(c, light, vec2(along + r.x * t, y + r.y * t), 0.4 + 0.004 * (t + dist), k, 16.0, 75.0, 1.0);
}
#define cityReflect(f, r, along) cityMirror(r, along, f.y, f.open, f.seed, f.dist)
// Rain on a pane, m in metres on the glass: xy bends the view through the drop, z is how much water covers this pixel.
vec3 paneWater(vec2 m, float seed, float px) {
  float on = smoothstep(0.03, 0.3, uWet) * (1.0 - uSnow) * uDetail * (1.0 - smoothstep(0.004, 0.012, px));
  if (on <= 0.0) return vec3(0.0);
  vec3 w = vec3(0.0);
  for (int i = 0; i < 2; i++) {                            // beads of two sizes; they swell, then let go
    float s = i == 0 ? 0.034 : 0.013;
    vec2 g = m / s + seed * 90.0, id = floor(g), h = hash22(id + float(i) * 17.0), d = fract(g) - 0.5 - (h - 0.5) * 0.5;
    float age = fract(h.x * 7.0 + uTime * 0.05 * uRain), r = 0.32 * h.y * smoothstep(0.0, 0.5, age) * (1.0 - smoothstep(0.93, 1.0, age));
    float k = length(d * vec2(1.0, 0.85)) / max(r, 1e-3);
    if (k < 1.0 && r > 0.05) w = vec3(d / r * 0.9, 1.0 - k * k * 0.4);
  }
  float col = floor(m.x / 0.085 + seed * 31.0), h = hash21(vec2(col, floor(seed * 700.0)));
  float x = (fract(m.x / 0.085 + seed * 31.0) - 0.5) * 0.085 - 0.014 * sin(m.y * 7.0 + h * 40.0) - 0.006 * sin(m.y * 23.0 + h * 9.0);
  float L = 0.9 + h, k = fract(m.y / L + uTime * (0.12 + 0.3 * h) * uRain / L + h * 5.0) * L; // metres above the head of the run
  float r = mix(0.0065, 0.002, smoothstep(0.0, 0.05, k)), d = k < 0.008 ? length(vec2(x, k - 0.008)) : abs(x);
  if (d < r && k < L * 0.7 && h < 0.25 + 0.6 * uRain) w = vec3(x / r * 0.8, 0.15, 1.0);
  return w * on;
}
// Frost creeping in from the edges, thickest in the lower corners. 0..1
float paneFrost(vec2 m, vec2 size, float seed) {
  if (uSnow < 0.05) return 0.0;
  vec2 e = min(m, size - m);
  float n = 0.6 * noise2(m * 9.0 + seed * 70.0) + 0.4 * noise2(mat2(0.8, 0.6, -0.6, 0.8) * m * vec2(46.0, 30.0) + seed * 30.0);
  return uSnow * smoothstep(0.0, 0.14, 0.04 + 0.34 * n * (0.35 + 0.65 * hash11(seed * 87.0 + 2.0)) - 0.7 * min(e.x, e.y) - 0.04 * m.y);
}
`;

// The words, drawn once for each city's table of shops. wide: texels that each takes.
let drawn = null;
function lettering() {
  if (drawn) return drawn;
  const c = document.createElement('canvas'), g = c.getContext('2d'), wide = [];
  c.width = COLS * CELL[0]; c.height = ROWS * CELL[1];
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#fff'; g.textBaseline = 'middle';
  FONTS.forEach((font, f) => [...WORDS, ...TRADES.map(t => t[0])].forEach((w, i) => {
    const k = f * ALL + i, t = f === 1 ? w.toUpperCase() : w; g.font = font;
    wide[k] = Math.min(Math.ceil(g.measureText(t).width), 248); g.fillText(t, (k % COLS) * CELL[0] + 4, Math.floor(k / COLS) * CELL[1] + 26, 248);
  }));
  const names = new THREE.CanvasTexture(c); names.format = THREE.RedFormat; names.anisotropy = 8; names.onUpdate = () => { c.width = c.height = 1; }; // on the card now: the canvas would keep 9 MB
  return drawn = { names, wide };
}

const CUT = 30; // metres; relief has faded out by 25 and the split is refreshed every 4
const uHour = { value: 12 }; // when shops open and shut

function facadeMaterial(ctx, { glsl, close = false, tile }) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  const { table, names } = tile.shops, detail = ctx.facadeDetail ??= { value: ctx.quality ? 1 : 0 };
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, ctx.uniforms, { uCut: tile.uCut, uOrigin: tile.uOrigin, uRing: tile.uRing, uHour, uDetail: detail, uShops: { value: table }, uNames: { value: names } });
    s.vertexShader = tileVertex(s.vertexShader, close, tile.sky);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `${close ? '#define CLOSE\n' : ''}${tile.sky ? '#define SKYLINE\n' : ''}#include <common>\n${UNIFORMS_GLSL}${ctx.noiseGLSL}${HELPERS}${SKY_GLSL}${GLASS}${ctx.windowsGLSL}\n${glsl}`)
      // Here albedo, roughness, metalness, normal and emissive all exist and lighting has not run yet.
      .replace('#include <normal_fragment_maps>', `
        Face f;
        // MSAA extrapolates varyings past the edge of thin grazing faces, so pull them back onto the wall.
        f.uv = clamp(vFUv, vec2(0.0), vFSize); f.size = vFSize; f.world = vFWorld; f.world.y = f.y = vFWorld.y - vFR.z; f.world.xz += uOrigin;
        f.seed = vFInfo.x; f.base = vFInfo.y; f.height = vFInfo.z; f.top = vFInfo.w; f.tint = vFTint;
        f.open = vFOpen.x; f.shop = vFOpen.y; f.px = gPx = max(fwidth(vFUv), vec2(1e-3));
        f.roof = step(0.3, abs(vFN.y));
        vec3 toFrag = vFWorld - cameraPosition;
        f.dist = length(toFrag); toFrag /= f.dist;
        vec3 fR = faceRight(), fU = cross(vFN, fR);
        f.viewT = clamp(vec3(dot(toFrag, fR), dot(toFrag, fU), dot(toFrag, vFN)), -1.0, 1.0); // so pow(1.0 - abs(z), n) is safe
        diffuseColor.rgb = f.tint;
        vec3 nT = vec3(0, 0, 1);
        facade(f, diffuseColor.rgb, roughnessFactor, metalnessFactor, totalEmissiveRadiance, nT);
        totalEmissiveRadiance = clamp(totalEmissiveRadiance, 0.0, 50.0); // one NaN or inf pixel would bloom into a blob
        diffuseColor.rgb *= 1.0 - 0.35 * uWet;
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, uWet);
        float snow = uSnow * max(f.roof * smoothstep(0.0, 0.35, uSnow * 1.4 - 0.4 * noise2(f.uv * 0.35)), smoothstep(0.3, 0.7, nT.y) * (1.0 - f.roof));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.85, 0.9), snow);
        roughnessFactor = mix(roughnessFactor, 0.9, snow);
        metalnessFactor *= 1.0 - snow;
        totalEmissiveRadiance *= 1.0 - snow;
        normal = normalize(mat3(viewMatrix) * faceToWorld(nT));
        // Specular anti-aliasing: whatever the normal does inside one pixel becomes roughness instead of sparkle.
        vec3 ndx = dFdx(normal), ndy = dFdy(normal);
        float a2 = roughnessFactor * roughnessFactor; a2 = a2 * a2 + min(0.5 * (dot(ndx, ndx) + dot(ndy, ndy)), 0.18);
        roughnessFactor = sqrt(sqrt(min(a2, 1.0)));
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.32) * 0.55 * uNight * exp(-f.y / 9.0);`)
      // The sun is the only direct light, so this is the wall's own small-scale shadow.
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= gSun; reflectedLight.directSpecular *= gSun * (1.0 - uCloud) * (1.0 - smoothstep(0.5, 0.9, uCloud));');
  };
  mat.customProgramCacheKey = () => 'facade' + close + (tile.sky ? 'sky' : 'tile') + glsl; // three would otherwise share one program between all facades
  if (!close) mat.userData.close = () => facadeMaterial(ctx, { glsl, close: true, tile });
  return mat;
}

// ---- The shaders on the vertex buffers of tilemesh.js (plan/world.md 5.1).
// Which wall belongs to which shader is settled in the vertex stage, wall by wall and without discard: close copy, near shader or skyline. The two rings swap
// at uRing.x metres, each wall at its own moment within uRing.y, so nothing changes all at once and no pixel is drawn twice.
const list = k => `vec4[${STYLE.length}](${STYLE.map(s => `vec4(${k.map(n => s[n].toFixed(3))})`)})`;
const tileVertex = (vs, close, sky) => vs
  .replace('#include <common>', `#include <common>
    attribute float aG; attribute vec4 aU, aI, aT; uniform vec4 uCut; uniform vec2 uRing; // aU: u, run, y0, y1. aI: height, yaw, flags, open. aT: shop, seed, tint
    varying vec2 vFUv, vFSize; varying vec3 vFWorld; flat varying vec3 vFN, vFTint, vFR; flat varying vec4 vFInfo, vP1, vP2, vP3; flat varying vec2 vFOpen;
    const vec4 GRID[${STYLE.length}] = ${list(['bay', 'win', 'sill', 'head'])}; const vec4 REST[${STYLE.length}] = ${list(['ground', 'par', 'edge', 'floor'])}; const vec4 PANES[${STYLE.length}] = ${list(['nx', 'ny', 'mat', 'floor'])};`)
  .replace('#include <beginnormal_vertex>', `
    int tag = int(aI.z + 0.5), sty = tag >> 7; bool isRoof = (tag & 8) != 0; float turn = aI.y / 32767.0 * PI; vec2 out_ = vec2(cos(turn), sin(turn));
    vec3 objectNormal = isRoof ? (tag & 16) != 0 ? vec3(out_ * sin(aI.w * 1e-4), cos(aI.w * 1e-4)).xzy : vec3(0, 1, 0) : vec3(out_.x, 0.0, out_.y);`)
  .replace('#include <begin_vertex>', `#include <begin_vertex>
    vec4 U = aU / vec4(64.0, 64.0, isRoof ? vec2(64.0) : vec2(16.0)); uvec2 tt = uvec2(aT.zw + vec2(65536.0) * step(aT.zw, vec2(-0.5)));
    vFWorld = (modelMatrix * vec4(position, 1.0)).xyz; vFR = vec3((isRoof && (tag & 16) == 0 ? -1.0 : 1.0) * vec2(out_.y, -out_.x), modelMatrix[3].y + aG / 16.0); vFN = objectNormal;
    vFSize = isRoof ? U.yw : vec2(U.y, U.w - U.z); vFUv = isRoof ? U.xz : vec2(U.x, vFWorld.y - vFR.z - U.z);
    vec3 up_ = cross(vFN, vec3(vFR.x, 0.0, vFR.y)), mid = vFWorld - vec3(vFR.x, 0.0, vFR.y) * (vFUv.x - vFSize.x * 0.5) - up_ * (vFUv.y - vFSize.y * 0.5), away = uCut.xyz - mid; // from the middle of the wall to the eye
    vec3 bq = vec3(max(abs(dot(away, vec3(vFR.x, 0.0, vFR.y))) - vFSize.x * 0.5, 0.0), max(abs(dot(away, up_)) - vFSize.y * 0.5, 0.0), dot(away, vFN));
    float seed = fract(aT.y / 65536.0 + 1.0), far_ = step(uRing.x + (fract(seed * 97.0) - 0.5) * uRing.y, length(away.xz));
    ${sky ? 'if (far_ < 0.5) transformed = vec3(0.0);' : `bool near_ = dot(bq, bq) < uCut.w * uCut.w && distance(cameraPosition, uCut.xyz) < 8.0; // other cameras (the mirror) have only the plain copy
    if (far_ > 0.5 || ${close ? '!' : ''}near_) transformed = vec3(0.0);`}
    vFTint = pow(vec3(tt.x >> 8, tt.x & 255u, tt.y >> 8) / 255.0, vec3(2.2)); vFInfo = vec4(seed, isRoof ? U.w : U.z, aI.x / 16.0, (tag & 32) != 0 ? 1.0 : 0.0);
    vFOpen = isRoof ? vec2(0.0, aT.x) : vec2(aI.w / 10.0, aT.x);
    vP1 = GRID[sty]; vP2 = REST[sty]; vP3 = vec4(float(sty), float(tag & 127), PANES[sty].xy); float H = (tag & 16) != 0 ? U.w : aI.x / 16.0; // ground() of tilemesh.js
    if ((tag & 4) != 0) vP2.x = max(vP2.x, 4.6); else if (sty == 8 && H < 40.0) vP2.x = 4.6;
    if (H < vP2.x + vP2.y + 2.3) vP2.x = max(H - vP2.y, 2.4); vP2.w = 2.5 + float(tt.y & 255u) / 100.0;`);

// Names for the city: 8 x 8 tiles share a table of 32,768 fronts, so a name comes back after 4 km. props.js reads the same rows: tile.shops of tilemesh.js.
function tileShops(ctx) {
  const { names, wide } = lettering(), W = WORDS.length, n = 64 * SHOP_ROWS, data = new Uint8Array(n * 8), r = ctx.rng('tile shops'), last = []; let kin = -1;
  for (let i = 0; i < n; i++) {
    let word, trade; do word = r() * W | 0; while (last.includes(word)); do trade = r() * TRADES.length | 0; while (TRADES[trade][1] === kin);
    last.push(word); if (last.length > 60) last.shift(); kin = TRADES[trade][1]; const alone = r() < 0.14, paint = r() * 256 | 0, w = (paint % 3) * ALL, a = TRADES[trade][3] && !alone ? [W + trade, word] : [word, W + trade];
    data.set([trade, paint, r() * 256, r() * 256], i * 4); data.set([a[0], wide[w + a[0]], alone ? 0 : wide[w + a[1]], a[1]], (n + i) * 4);
  }
  const table = new THREE.DataTexture(data, 128, n / 64); table.needsUpdate = true;
  const name = i => { const a = data[(n + i) * 4], b = data[(n + i) * 4 + 2] && data[(n + i) * 4 + 3]; return [a, b || -1].filter(k => k >= 0).map(k => k < W ? WORDS[k] : TRADES[k - W][0]).join(' '); };
  return { data, table, names, name };
}

// near: [stone and brick, glass], close: the same with relief, sky: one shader for both, for tiles far off. glsl: MASONRY of limestone.js and OFFICE of curtainwall.js.
export function tileMaterials(ctx, masonry, office) {
  const tile = { shops: ctx.tileShops ??= tileShops(ctx), uCut: { value: new THREE.Vector4(0, 0, 0, 0) }, uOrigin: { value: new THREE.Vector2() }, uRing: { value: new THREE.Vector2(600, 80) } };
  const near = [masonry, office].map(glsl => facadeMaterial(ctx, { glsl, tile })), both = `${masonry.replace('void facade(', 'void masonry(')}\n${office.replace('void facade(', 'void office(')}
void facade(in Face f, inout vec3 albedo, inout float rough, inout float metal, inout vec3 emissive, inout vec3 nT) { if (vP3.x > 8.5 && vP3.x < 10.5) office(f, albedo, rough, metal, emissive, nT); else masonry(f, albedo, rough, metal, emissive, nT); }`;
  const close = near.map(m => m.userData.close()), sky = facadeMaterial(ctx, { glsl: both, tile: { ...tile, sky: true } });
  for (const m of [...near, sky]) m.shadowSide = THREE.DoubleSide; // hidden party walls are left out, so a building is no closed box
  return { near, close, sky, ...tile, CUT, uHour };
}
