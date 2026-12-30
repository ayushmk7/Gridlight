// Limestone and brick walls: one shader, two sets of constants. Metres everywhere; Y is world height so floors line up across tiers.
// Every repeating line is box filtered over the pixel footprint (band/span), so detail melts into its average instead of shimmering.
// Within 25 m the wall has real relief. All of it is flat steps (joints, courses, sills, piers), so where the view ray and the sun ray land
// is interval arithmetic: exact, box filtered like the rest, and far cheaper than marching a height map.
import { FILL } from './ground.js';

const COMMON = `
// Coverage of [a,b] in every unit period, averaged over a pixel w wide.
float band(float x, float a, float b, float w) {
  vec2 e = x + vec2(-0.5, 0.5) * w, k = floor(e);
  vec2 I = (k - k.x) * (b - a) + clamp(e - k - a, 0.0, b - a);
  return (I.y - I.x) / w;
}
// The same for one interval.
float span(float x, float a, float b, float w) { return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0); }
vec3 paintColor(float h) { // old shopfront paints: muted hues, some near black or cream
  vec3 c = pow(0.4 + 0.2 * cos(6.283 * (h + vec3(0.0, 0.36, 0.68))), vec3(1.7));
  float k = fract(h * 5.3);
  return mix(c, vec3(dot(c, vec3(0.33))), 0.3) * (k < 0.3 ? 0.35 : 1.0) + (k > 0.85 ? vec3(0.3, 0.27, 0.2) : vec3(0.0));
}

// Recessed joints in one direction. x in periods of P metres, joint j wide from 0. s, u: how far the view ray and the sun ray move
// sideways between the face and the floor of the joint. Gives floor seen, floor in shadow, flank seen (signed: which way it faces).
vec3 joint(float x, float P, float j, float w, float s, float u) {
  float i = 1.0 / P, a = max(-s, 0.0), b = j - max(s, 0.0), A = max(a, -s - u), B = min(b, j - s - u); w *= i;
  float all = band(x, 0.0, j * i, w), fl = b > a ? band(x, a * i, b * i, w) : 0.0;
  return vec3(fl, B > A ? fl - band(x, A * i, B * i, w) : fl, (fl - all) * sign(s));
}
float gJoint = 1.0; // sun left in the brick joints; trim laid over the bricks wipes it
vec2 gLip = vec2(0.0); // the wall plane lies 45 mm behind cornices, courses and sills: how far that shifts it for this eye

// cap.rgb replaces the wall colour by cap.a.
// Projecting course, top edge at height y1, h tall. Light top, dark underside, cast shadow and soot below it.
void ledge(float Y, float y1, float h, float w, float sunRun, float streak, vec4 cap, inout vec3 col, inout vec3 n, inout float shade) {
  float d = y1 - Y, s = gLip.y;
  if (d < -w - 0.2 || d > 5.0) return;
  float on = span(d, 0.0, h, w), k = clamp(d / h, 0.0, 1.0);
  float side = s > 0.0 ? span(d, h, h + s, w) : s < 0.0 ? span(d, s, 0.0, w) : 0.0; // its underside from below, its top from above
  if (side > 0.0) { col = mix(col, cap.a > 0.0 ? cap.rgb : col * 1.05, side); n = normalize(mix(n, vec3(0.0, s > 0.0 ? -0.95 : 0.95, 0.3), side)); shade *= s > 0.0 ? 1.0 - 0.4 * side : 1.0; }
  gJoint = mix(gJoint, 1.0, max(on, side) * cap.a);
  d -= min(s, 0.0) + max(s, 0.0) * step(h, d);
  col = mix(col, cap.rgb, on * cap.a) * (1.0 + 0.1 * on);
  n = mix(n, vec3(0.0, 0.0, 1.0), on * cap.a);
  n = normalize(mix(n, vec3(0.0, k < 0.3 ? 1.1 : k > 0.65 ? -0.7 : 0.0, 1.0), on * (1.0 - smoothstep(0.3, 1.2, w / h))));
  gSun *= 1.0 - 0.95 * step(0.001, sunRun) * span(d, h, h + 0.35 * sunRun, w);
  shade *= 1.0 - 0.45 * span(d, h, h + 0.09, w);
  col *= 1.0 - 0.42 * streak * exp(-max(d - h, 0.0) * 0.8) * step(h, d);
}

// Low spots where rain stands; the drain sits in the lowest one.
float roofLow(vec2 p, float seed) { return 0.7 * noise2(p * 0.21 + seed * 31.0) + 0.3 * noise2(p * 0.9 + seed * 7.0); }

void roofSurface(in Face f, vec2 px, float s1, float s2, inout vec3 albedo, inout float rough, inout vec3 emissive, inout vec3 nT) {
  vec2 e2 = min(f.uv, f.size - f.uv), p = f.uv;
  float e = min(e2.x, e2.y), w = max(px.x, px.y);
  float patchy = noise2(p * 0.23 + f.seed * 50.0), low = roofLow(p, f.seed);
  vec3 c; vec2 slope = vec2(0.0);
  if (s1 < 0.55) { // gravel: rounded stones, thin where feet and rain have moved it, tar showing through
    c = mix(vec3(0.2, 0.19, 0.175), vec3(0.31, 0.3, 0.28), s2) * (0.8 + 0.4 * patchy);
    float near = 1.0 - smoothstep(0.008, 0.04, w), bare = smoothstep(0.66, 0.8, noise2(p * 0.6 + 9.0)) * (1.0 - smoothstep(0.02, 0.1, w));
    if (near > 0.0) {
      vec2 g = p * 32.0, id = floor(g); float best = 9.0, h = 0.0; vec2 to = vec2(0.0);
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { // nearest stone
        vec2 k = id + vec2(x, y), o = hash22(k) * 0.8 + 0.1, d = k + o - g; float l = dot(d, d);
        if (l < best) { best = l; to = d; h = hash21(k + 5.0); }
      }
      float edge = smoothstep(0.02, 0.38, best);
      c *= 1.0 + near * ((h - 0.5) * 0.9 - 0.7 * edge + 0.15);
      c = mix(c, c * vec3(1.12, 0.98, 0.84), near * step(0.7, h));
      slope = to * 1.3 * near;
    }
    c *= 1.0 + 0.5 * (hash21(floor(p * 14.0)) - 0.5) * (1.0 - near) * (1.0 - smoothstep(0.03, 0.1, w));
    c = mix(c, vec3(0.05), bare * 0.7); slope *= 1.0 - bare;
    rough = 0.92;
  } else { // tar sheets, some with silver coating; every lap is mopped with a ragged black seam
    float lap = abs(fract(p.y) - 0.5), ragged = 0.035 * noise2(vec2(p.x * 6.0, floor(p.y + 0.5) * 7.0));
    c = (s1 < 0.85 ? vec3(0.125, 0.123, 0.124) : vec3(0.36, 0.37, 0.38)) * (0.75 + 0.5 * patchy);
    c *= 1.0 + 0.16 * (hash11(floor(p.y) + f.seed * 70.0) - 0.5) * (1.0 - smoothstep(0.3, 1.0, w));
    float seam = lineCover(0.5 - lap, 0.02 + ragged, w), cut = floor((p.x + 7.0 * hash11(floor(p.y) + 3.0)) / 9.0);
    seam = max(seam, lineCover(abs(fract((p.x + 7.0 * hash11(floor(p.y) + 3.0)) / 9.0) - 0.5) * 9.0, 0.03 + ragged, w));
    float mend = step(0.86, hash21(vec2(cut, floor(p.y)) + f.seed * 90.0)) * (1.0 - smoothstep(0.1, 0.4, w)); // newer patches
    c = mix(c, vec3(0.055), max(seam, 0.6 * mend) * (s1 < 0.85 ? 1.0 : 0.45)); // silver paint covers part of the tar
    float near = 1.0 - smoothstep(0.01, 0.05, w);
    if (near > 0.0) slope = (noiseSlope2(p * 3.0).yz * 0.05 + noiseSlope2(p * 60.0).yz * 0.12) * near; // blisters, mineral grit
    float grit = 1.0 - smoothstep(0.003, 0.009, w); if (grit > 0.0) { float h = hash21(floor(p * 90.0)); c *= 1.0 + grit * (1.0 - seam) * (0.5 * (h - 0.5) + 1.6 * step(0.975, h)); }
    rough = mix(0.8, 0.5, seam);
  }
  c *= 1.0 - 0.25 * smoothstep(0.55, 0.8, low);        // dried puddles leave a dark tide mark
  c *= 1.0 - 0.3 * exp(-max(e - 0.38, 0.0) * 1.6);    // dirt gathers against the parapet
  float cope = 1.0 - smoothstep(-0.5, 0.5, (e - 0.38) / w);
  albedo = mix(c, albedo * 0.85, cope); slope *= 1.0 - cope;
  emissive += min(albedo, 0.22) * mix(uHorizonColor, vec3(1.0, 0.62, 0.4), 0.4) * uGolden * 0.55; // the walls round it stand in the low sun and throw it down here; without them a tar roof was black at 18.3 h
  // Same rise and soft shore as the street puddles (ground.js), with a damp rim around the water.
  float level = ${FILL}, th = 1.0 - 0.41 * level, some = smoothstep(0.08, 0.35, level), shore = low + 0.05 * (noise2(p * 3.1) - 0.5);
  float pool = some * smoothstep(th, th + 0.09, shore) * (1.0 - cope) * (1.0 - uSnow);
  albedo *= 1.0 - 0.3 * some * smoothstep(th - 0.1, th, shore) * (1.0 - cope);
  if (pool > 0.0) { // standing water mirrors the sky
    float rip = uRain * detailFade(w, 14.0); vec2 rn = vec2(0.0);
    if (rip > 0.0) for (int i = 0; i < 2; i++) { // rings from drops, each cell its own clock
      vec2 q = p * 3.0 + float(i) * 7.4, k = floor(q); float t = uTime * 1.3 + hash21(k + float(i) * 31.0), age = fract(t);
      vec2 d = fract(q) - 0.5 - (hash22(k + mod(floor(t), 64.0)) - 0.5) * 0.45; float l = length(d), a = l - age * 0.32;
      rn += d / (l + 0.01) * sin(a * 70.0) * exp(-a * a * 700.0) * (1.0 - age) * 0.3 * rip;
    }
    slope = mix(slope, rn, pool);
    vec3 n = normalize(vec3(-slope, 1.0));
    albedo *= 1.0 - 0.55 * pool; rough = mix(rough, 0.08, pool);
    emissive += skyColor(faceToWorld(reflect(f.viewT, n))) * (0.04 + 0.96 * pow(1.0 - abs(f.viewT.z), 5.0)) * pool * pool * mix(0.35, 1.0, smoothstep(0.1, 0.5, -f.viewT.z)); // as streets do without the mirror
  }
  nT = normalize(vec3(-slope, 1.0));
}
#ifdef CLOSE
// Age marks that need a close look. age and kind vary per building; every one follows from where water runs and iron rusts.
void weathering(vec2 q, vec2 px, float age, float kind, float down, float streak, float hw, float lx, float ly, bool window, float sun, inout vec3 col, inout float rough) {
  float near = 1.0 - smoothstep(0.04, 0.12, px.y), n = noise2(q * vec2(3.1, 2.3)), fineN = noise2(q * 17.0);
  // Two dark runs from the ends of each sill, where the rain drips off.
  if (window && ly < 0.7) {
    float s = exp(-pow(abs(abs(lx) - hw - 0.05 + 0.03 * (fineN - 0.5)) / 0.05, 2.0)) * exp(-(0.7 - ly) * (1.2 + 2.0 * n));
    col *= 1.0 - near * s * (0.25 + 0.5 * age);
  }
  // White salt bloom under the parapet and in damp patches low down.
  float damp = exp(-max(down - 1.0, 0.0) * 0.45) + 0.6 * exp(-q.y * 0.9), salt = smoothstep(0.58, 0.95, noise2(q * vec2(0.7, 0.5) + kind * 60.0) * 0.6 + 0.55 * damp * step(0.45, age) + 0.12 * fineN - 0.1);
  col = mix(col, vec3(0.55, 0.53, 0.5), near * salt * (0.25 + 0.15 * fineN) * smoothstep(0.35, 0.6, age));
  // A repaired area: cleaner, a shade off, with a hard edge that follows the courses.
  vec2 pc = floor(q / vec2(4.8, 3.2)), h = hash22(pc + floor(kind * 300.0)), pq = q - pc * vec2(4.8, 3.2), ps = vec2(0.72, 0.4) + floor(h * 5.0) * vec2(0.48, 0.24);
  if (h.x * h.y > 0.42 && age > 0.3) {
    float in_ = span(pq.x, 0.48, 0.48 + ps.x + 0.24 * mod(floor(q.y / 0.16), 2.0), px.x) * span(pq.y, 0.24, 0.24 + ps.y, px.y);
    col = mix(col, col * mix(vec3(1.25, 1.2, 1.12), vec3(0.78, 0.8, 0.84), step(0.5, fract(h.x * 9.0))), in_ * 0.8 * near);
  }
  // Iron tie plates on some old walls, weeping rust.
  if (kind > 0.45 && age > 0.35 && down > 2.0 && q.y > 6.0) {
    vec2 c = vec2(5.8, 7.2), id = floor(q / c), a = q - (id + 0.5) * c - vec2(0.0, 0.33); a.x += 0.6 * (hash21(id + 9.0) - 0.5);
    float r = length(a), plate = clamp((0.11 - r) / px.y + 0.5, 0.0, 1.0);
    float run = step(a.y, 0.0) * exp(-abs(a.x + 0.02 * sin(a.y * 9.0)) / 0.035) * exp(a.y * 1.1) * (0.5 + 0.5 * streak);
    col = mix(col, vec3(0.2, 0.085, 0.035), near * clamp(run, 0.0, 1.0) * 0.6);
    col = mix(col, vec3(0.045, 0.035, 0.03) * (0.8 + 0.6 * smoothstep(0.03, 0.02, r)), plate); rough = mix(rough, 0.6, plate);
  }
}
#endif
`;

// ---- The city. What tilemesh.js puts on a wall: vP1 bay, win, sill, head; vP2 ground, par, edge, floor; vP3 style, flags, panes across and up.
const TILE = `
#define BAY vP1.x
#define WIN vP1.y
#define SILL vP1.z
#define HEAD min(vP1.w, vP2.w - 0.3)
#define GROUND vP2.x
#define PAR vP2.y
#define EDGE vP2.z
#define FLOOR vP2.w
int gSty = 0, gMat = 0; // material: 0 ashlar, 1 brick, 2 siding, 3 cast iron
bool gBrick = false, gBlind = false, gBands = false, gCornice = false, gArch = false, gAttic = false;
float gHood = 0.0, gDepth = 0.2, DOOR = 0.15; vec3 gFrame = vec3(-1.0); vec2 gPanes = vec2(1.0);
float doorBay(float n) { return gSty > 0 && gSty < 4 ? (mod(floor(vFInfo.x * 65536.0 + 0.5), 2.0) > 0.5 ? n - 1.0 : 0.0) : floor(n * 0.5); }
float panes(vec2 m, vec2 size, vec2 pw) { vec2 k = gPanes / size, t = 0.02 * k; return max(band(m.x * k.x + t.x, 0.0, 2.0 * t.x, pw.x * k.x), band(m.y * k.y + t.y, 0.0, 2.0 * t.y, pw.y * k.y)); }
// Sets the style of this wall. True where the picture is finished: foundations, pitched roofs, factory glass.
bool tileStart(in Face f, vec2 px, float s1, float s2, float s3, inout vec3 albedo, inout float rough, inout vec3 emissive, inout vec3 nT) {
  int flags = int(vP3.y + 0.5); gSty = int(vP3.x + 0.5); float w = max(px.x, px.y);
  if (f.roof > 0.5 || (flags & 24) == 24) {
    if ((flags & 16) == 0) return false;
    if (f.shop < -2.5) { albedo = vec3(0.62, 0.61, 0.58); return true; } // boards under the eaves
    if (f.shop < -1.5) { // sheet metal between the glass bands of a factory
      albedo = mix(vec3(0.3, 0.31, 0.31), vec3(0.36, 0.33, 0.29), s2) * (0.85 + 0.25 * noise2(f.uv * vec2(0.8, 0.2))); float seam = band(f.uv.x / 0.6, 0.0, 0.07, px.x / 0.6);
      albedo = mix(albedo * (1.0 - 0.25 * seam), vec3(0.2, 0.09, 0.05), 0.45 * smoothstep(0.62, 0.85, noise2(f.uv * vec2(1.7, 0.35) + 30.0))); nT = normalize(vec3((band(f.uv.x / 0.6, 0.0, 0.035, px.x / 0.6) - band(f.uv.x / 0.6, 0.035, 0.07, px.x / 0.6)) * -0.8, 0.0, 1.0)); rough = 0.55; return true;
    }
    float c = f.uv.y / 0.145, course = floor(c), h = hash21(vec2(floor(f.uv.x / 0.3 + 0.5 * mod(course, 2.0) + 0.3 * hash11(course)), course) + floor(f.seed * 500.0)), fine = 1.0 - smoothstep(0.05, 0.2, w); // asphalt shingles
    vec3 tone = s1 < 0.35 ? vec3(0.085, 0.085, 0.09) : s1 < 0.6 ? vec3(0.16, 0.12, 0.095) : s1 < 0.8 ? vec3(0.13, 0.15, 0.14) : vec3(0.21, 0.2, 0.19);
    albedo = tone * (0.9 + 0.3 * noise2(f.uv * vec2(0.5, 0.25) + f.seed * 30.0)) * (1.0 + 0.5 * fine * (h - 0.5)) * (1.0 - 0.45 * band(c, 0.0, 0.1, px.y / 0.145) - 0.3 * fine * band(f.uv.x / 0.3 + 0.5 * mod(course, 2.0) + 0.3 * hash11(course), 0.0, 0.04, px.x / 0.3));
    nT = normalize(vec3(0.0, 0.25 * fine * band(c, 0.0, 0.16, px.y / 0.145), 1.0)); float gutter = 1.0 - smoothstep(0.12 - w, 0.12 + w, f.uv.y); albedo = mix(albedo, vec3(0.6, 0.6, 0.57), gutter); rough = 0.93; return true;
  }
  float mat = gSty == 1 ? (s2 < 0.22 ? 1.0 : 2.0) : gSty == 7 ? (f.tint.r - f.tint.b > 0.13 ? 1.0 : 3.0) : gSty == 0 || gSty == 3 || gSty == 4 || gSty == 5 || gSty == 6 || gSty == 12 || gSty == 11 && f.tint.r - f.tint.b > 0.16 ? 1.0 : 0.0; gMat = int(mat);
  if (gSty == 1 && gMat == 1) albedo = mix(vec3(0.24, 0.075, 0.045), vec3(0.3, 0.15, 0.09), s3) * (0.8 + 0.4 * s1);
  gBlind = (flags & 2) != 0; if (gBlind && gMat != 2) { gMat = 1; albedo = mix(vec3(0.2, 0.085, 0.055), vec3(0.3, 0.2, 0.14), s3) * (0.8 + 0.3 * s2); }
  if (gSty == 1 && gBlind) gMat = 2;
  gBrick = gMat == 1; gDepth = gMat == 1 ? 0.2 : gMat == 2 ? 0.1 : gMat == 3 ? 0.4 : gSty == 2 ? 0.25 : 0.32;
  bool grand = gSty == 4 || gSty == 5 || gSty == 7 || gSty == 8 || gSty == 11; gBands = grand && !gBlind; gCornice = (grand || gSty == 2) && (flags & 1) != 0;
  gHood = gBrick ? (gSty == 6 || gSty == 0 ? 0.0 : 1.0) : gSty == 2 || gMat == 2 ? 1.0 : 0.0; gArch = gSty == 11 && s3 < 0.7; gAttic = (flags & 16) != 0 && !gBlind && f.height - f.base - f.size.y > 1.75;
  gPanes = gSty == 7 && gBrick ? vec2(4.0, 5.0) : vP3.zw; DOOR = gSty == 1 ? 0.62 : gSty == 2 ? 1.6 : gSty == 3 ? 0.9 : gSty == 11 ? 0.9 : 0.15;
  gFrame = gMat == 2 ? vec3(0.68, 0.67, 0.64) : gSty == 6 ? vec3(0.34, 0.35, 0.35) : gSty == 7 ? (gBrick ? vec3(0.03, 0.04, 0.035) : f.tint * 0.55) : gSty == 2 ? vec3(0.03, 0.025, 0.022) : gSty == 1 || gSty == 3 ? vec3(0.6, 0.6, 0.58) : vec3(-1.0);
  if (f.y < 0.02) { albedo = vec3(0.3, 0.29, 0.27) * (0.75 + 0.35 * noise2(f.uv * 1.7)) * (0.8 + 0.2 * smoothstep(-1.0, 0.0, f.y)); rough = 0.95; return true; } // foundation on a slope
  if ((flags & 64) != 0) { // north light: panes of wired glass in steel bars, the hall behind
    vec2 g = f.uv / vec2(0.62, 1.2), cell = floor(vec2(f.uv.x / 3.1, 0.0)); float bars = max(max(band(g.x, 0.0, 0.07, px.x / 0.62), band(g.y + 0.02, 0.0, 0.04, px.y / 1.2)), 1.0 - span(f.uv.y, 0.16, f.size.y - 0.14, px.y)), lit = 0.0, id = hash21(floor(g) + f.seed * 90.0);
    float wire = (1.0 - smoothstep(0.002, 0.008, w)) * 0.5 * max(band(f.uv.x / 0.025, 0.0, 0.06, px.x / 0.025), band(f.uv.y / 0.025, 0.0, 0.06, px.y / 0.025));
    vec3 n = normalize(vec3((hash22(floor(g) + 3.0) - 0.5) * 0.03, 1.0)), room = windowInterior(vec2(fract(f.uv.x / 3.1), clamp(f.uv.y / f.size.y, 0.0, 1.0)), vec2(cell.x, 40.0), vec2(3.1, f.size.y), f.viewT, f.seed, f.dist, lit);
    float fres = 0.08 + 0.92 * pow(1.0 - abs(dot(f.viewT, n)), 5.0), dirt = 0.25 + 0.5 * noise2(f.uv * vec2(1.4, 0.9)) * smoothstep(1.4, 0.0, f.uv.y) + 0.35 * step(0.85, id); // soot low down, some panes painted over
    albedo = mix(vec3(0.16, 0.17, 0.16) * dirt, vec3(0.1, 0.13, 0.11), max(bars, wire)); emissive += (1.0 - bars) * (room * (1.0 - fres) * (1.0 - 0.7 * dirt) + skyColor(faceToWorld(reflect(f.viewT, n))) * fres * 0.8 * (1.0 - 0.5 * dirt)); rough = mix(0.2, 0.6, bars); return true;
  }
  return false;
}
// A party wall that stands free since the house beside it is gone: the outline of its roof in tar, its rooms in faded plaster with the pockets of the joists, windows bricked up, mended brick, and what rain does under the coping. All from the seed of the house.
void aged(vec2 q, vec2 px, float wide, float down, float seed, float streak, inout vec3 col, inout float rough) {
  float a = hash11(seed * 71.3 + 0.7), b = hash11(seed * 23.1 + 4.1), c = hash11(seed * 47.9 + 2.3), rag = noise2(q * vec2(2.1, 1.3) + seed * 60.0), all = q.y + down; vec3 was = col;
  if (b < 0.62 && wide > 5.0 && all > 7.0) {
    float x1 = wide * (0.5 + 0.55 * c), u = a > 0.5 ? q.x : wide - q.x, roof = all - 1.4 - 3.1 * floor(0.4 + 3.0 * fract(a * 7.3)) + (u / wide - 0.5) * (0.5 + 1.2 * c); // it was not as deep as this one, and its roof fell to the back
    float in_ = 1.0 - clamp((u - x1) / px.x + 0.5, 0.0, 1.0), under = in_ * clamp((roof - q.y) / px.y + 0.5, 0.0, 1.0), flue = span(u, 0.3 * x1 - 0.5, 0.3 * x1 + 0.5, px.x) * clamp((roof + 1.1 - q.y) / px.y + 0.5, 0.0, 1.0);
    vec2 cell = vec2(4.3, 3.1), at = vec2(u, roof - q.y + 0.05 * u), id = floor(at / cell), g = at - id * cell; float h = hash21(id + floor(seed * 300.0)), worn = smoothstep(0.36, 0.62, 0.6 * noise2(q * 0.8 + seed * 9.0) + 0.4 * noise2(q * 3.3));
    vec3 paint = h < 0.25 ? vec3(0.42, 0.46, 0.38) : h < 0.5 ? vec3(0.50, 0.44, 0.33) : h < 0.7 ? vec3(0.35, 0.41, 0.45) : vec3(0.46, 0.36, 0.32);
    col = mix(col, col * 1.22 + 0.015, 0.7 * under); // no soot has reached this brick
    col = mix(col, paint * (0.75 + 0.25 * rag), under * worn * step(h, 0.86) * 0.62 * span(g.x, 0.12, cell.x - 0.12, px.x) * span(g.y, 0.3, cell.y - 0.1, px.y));
    col *= 1.0 - 0.6 * under * band(at.x / 0.41, 0.0, 0.28, px.x / 0.41) * span(g.y, 0.04, 0.24, px.y);
    col = mix(col, vec3(0.05, 0.045, 0.04), flue * (0.35 + 0.45 * rag));
    float tar = max(in_ * span(q.y, roof - 0.10 - 0.12 * rag, roof + 0.12, px.y), span(u, x1 - 0.08 - 0.08 * rag, x1 + 0.1, px.x) * (1.0 - clamp((q.y - roof) / px.y + 0.5, 0.0, 1.0)));
    col = mix(col, vec3(0.035), 0.85 * tar); rough = mix(rough, 0.7, tar);
  }
  { vec2 k = vec2(3.7, 3.1), id = floor(q / k), g = q - id * k, h = hash22(id + floor(seed * 700.0)); // windows bricked up, with their sills; and now and then a stretch laid anew
    if (h.x > 0.84) { float w_ = span(g.x, 1.2, 2.2, px.x) * span(g.y, 0.8, 2.4, px.y); col = mix(col, was * mix(vec3(1.3, 1.2, 1.1), vec3(0.72, 0.74, 0.8), h.y), 0.75 * w_); col = mix(col, vec3(0.36, 0.34, 0.30), 0.7 * span(g.x, 1.1, 2.3, px.x) * span(g.y, 0.68, 0.8, px.y)); }
    else if (h.x < 0.10) { float step_ = 0.24 * floor(3.0 * noise2(vec2(floor(q.y / 0.24), h.y * 90.0))), m = span(g.x, 0.4 + step_, 2.2 + 1.2 * h.y - step_, px.x) * span(g.y, 0.48, 1.44 + 0.96 * h.y, px.y); col = mix(col, was * mix(vec3(1.35, 1.25, 1.15), vec3(0.78, 0.8, 0.86), step(0.5, h.y)), 0.7 * m); } }
  if (c < 0.34) { float edge = 0.7 + 1.5 * c + 1.1 * (noise2(vec2(q.x * 0.55, seed * 30.0)) - 0.5) + 0.25 * rag, coat = clamp((edge - down) / px.y + 0.5, 0.0, 1.0); col = mix(col, vec3(0.045, 0.044, 0.046) * (0.8 + 0.5 * rag), 0.88 * coat); rough = mix(rough, 0.75, coat); } // the top painted with tar against the damp
  float run = smoothstep(0.42, 0.85, 0.7 * noise2(vec2(q.x * 1.7, q.y * 0.10) + seed * 50.0) + 0.3 * streak) * exp(-down * 0.28); col *= 1.0 - 0.55 * run; // soot washed down from the coping
  col *= 1.0 - 0.25 * exp(-q.y * 0.5) * rag; // and damp at the foot
}
// What only one style has: corner bands, sleeves under the windows, roll doors, iron panels.
void tileDetail(in Face f, vec2 px, float X, float Y, float lx, float ly, float hw, float col, float row, float bw, float n, bool inGrid, bool open, float weather, vec3 trim, vec3 base, inout vec3 albedo, inout float rough, inout vec3 nT) {
  float side = min(X, f.size.x - X);
  if (gSty == 5 && !gBlind && side < 0.7) { float q = band(Y / 0.72, 0.0, 0.5, px.y / 0.72) * (1.0 - smoothstep(0.55 - px.x, 0.55 + px.x, side)); albedo = mix(albedo, trim * (0.9 + 0.2 * weather), q); gJoint = mix(gJoint, 1.0, q); }
  if (gSty == 2 && !gBlind && Y < 1.6) { float g = band(Y / 0.4, 0.0, 0.1, px.y / 0.4); albedo *= 1.0 - 0.45 * g; } // rusticated basement
  if (gSty == 6 && open && ly < SILL - 0.1) { // a sleeve for the cooler under each window
    vec2 e = vec2(lx + hw * 0.45, ly - SILL + 0.38); float s = span(e.x, -0.34, 0.34, px.x) * span(e.y, -0.2, 0.2, px.y); albedo = mix(albedo, vec3(0.32) * (1.0 - 0.6 * band(ly / 0.045, 0.0, 0.5, px.y / 0.045)), s); gJoint = mix(gJoint, 1.0, s); rough = mix(rough, 0.5, s);
  }
  if (gSty == 0 && f.open > 0.0 && f.base < 0.5) { // roll door, or two leaves with small lights
    float x = X - 0.5 * f.size.x, hi = min(2.25, f.size.y - 0.35), wide = min(1.35, 0.5 * f.size.x - 0.25), d = span(x, -wide, wide, px.x) * span(Y, 0.0, hi, px.y), k = hash11(f.seed * 77.0); vec3 c = k < 0.4 ? vec3(0.62, 0.61, 0.57) : k < 0.7 ? vec3(0.2, 0.24, 0.22) : vec3(0.3, 0.13, 0.09);
    albedo = mix(albedo, trim, span(x, -wide - 0.12, wide + 0.12, px.x) * span(Y, 0.0, hi + 0.14, px.y)); albedo = mix(albedo, c * (1.0 - 0.4 * band(Y / 0.45, 0.0, 0.06, px.y / 0.45)) * (0.85 + 0.2 * weather), d); gJoint = mix(gJoint, 1.0, d); nT = mix(nT, vec3(0.0, 0.0, 1.0), d); rough = mix(rough, 0.55, d);
  }
}
`;
// Clapboards, or the flat boards of vinyl siding; white corner boards.
const SIDING = `
  float P = s3 < 0.5 ? 0.115 : 0.2, c = Y / P, edge_ = min(X, f.size.x - X), fine = 1.0 - smoothstep(0.35, 1.0, px.y / P), board = 1.0 - smoothstep(0.13 - px.x, 0.13 + px.x, edge_);
  albedo *= 1.0 - 0.38 * band(c, 0.0, 0.09, px.y / P); albedo *= 1.0 + 0.1 * fine * (hash21(vec2(floor(c), floor(X / 3.6 + hash11(floor(c)) * 3.0))) - 0.5) - 0.12 * fine * (1.0 - fract(c));
  nT = normalize(vec3(0.0, fine * (0.1 - 0.9 * band(c, 0.0, 0.09, px.y / P)), 1.0));
  trim = vec3(0.66, 0.65, 0.61) * (s1 < 0.8 ? 1.0 : 0.35); rough = 0.62; albedo = mix(albedo, trim, board); nT = mix(nT, vec3(0.0, 0.0, 1.0), board);
  albedo *= 1.0 - 0.3 * smoothstep(0.5, 0.9, noise2(vec2(X * 0.6, Y * 1.1) + f.seed * 80.0)) * exp(-Y * 0.35);
`;
// Painted cast iron: a half-round column between the windows, with base and capital, and a panelled spandrel.
const IRON = `
  float gap = 0.5 * bw - hw - 0.1, cx_ = abs(lx) - 0.5 * bw, r_ = max(gap, 0.1), k_ = clamp((lx > 0.0 ? cx_ : -cx_) / r_, -1.0, 1.0), on_ = inGrid && row > -1.5 && Y < crown ? span(cx_, -r_, 0.0, px.x) : 0.0, edge_ = 1.0 - smoothstep(0.05, 0.25, px.x);
  float cap_ = max(span(ly, HEAD - 0.05, HEAD + 0.3, px.y), span(ly, 0.0, 0.28, px.y));
  nT = normalize(vec3(on_ * edge_ * (1.0 - cap_) * k_ * 1.1, 0.0, 1.0)); albedo *= 1.0 - 0.35 * on_ * (1.0 - cap_) * pow(abs(k_), 3.0); albedo *= 1.0 + 0.12 * cap_ * on_;
  float pn_ = inGrid && row >= 0.0 ? span(lx, -hw, hw, px.x) * span(ly, 0.12, SILL - 0.16, px.y) : 0.0, pi_ = inGrid && row >= 0.0 ? span(lx, -hw + 0.06, hw - 0.06, px.x) * span(ly, 0.18, SILL - 0.22, px.y) : 0.0; albedo *= 1.0 - 0.5 * (pn_ - pi_);
  float rust = smoothstep(0.62, 0.85, 0.7 * noise2(vec2(X * 1.3, Y * 0.5) + f.seed * 60.0) + 0.3 * streak); albedo = mix(albedo, vec3(0.2, 0.09, 0.045), 0.5 * rust);
  trim = base * 1.08; rough = 0.5;
`;

// BAY/WIN/HEAD/SILL: window grid. GROUND: top of the shop floor. PAR: solid parapet zone.
// Style, material and grid come with every wall (tilemesh.js): one program draws all of it, see tileMaterials in facade.js.
export const MASONRY = `${COMMON}
${TILE}
void facade(in Face f, inout vec3 albedo, inout float rough, inout float metal, inout vec3 emissive, inout vec3 nT) {
  vec2 px = f.px;
  float s1 = hash11(f.seed * 91.7 + 1.3), s2 = hash11(f.seed * 57.3 + 7.1), s3 = hash11(f.seed * 33.9 + 3.7);
  albedo *= (0.82 + 0.3 * s1) * mix(vec3(1.04, 1.0, 0.94), vec3(0.96, 1.0, 1.05), s2);
if (tileStart(f, px, s1, s2, s3, albedo, rough, emissive, nT)) return;
  if (f.roof > 0.5) { roofSurface(f, px, s1, s2, albedo, rough, emissive, nT); return; }

  float X = f.uv.x, Y = f.y, top = f.base + f.size.y;
  bool street = f.base < 1.0, shops = f.shop >= 0.0;
  float run = f.size.x - 2.0 * EDGE, n = floor(run / BAY + 0.25), bw = run / max(n, 1.0); if (gBlind || gSty == 0) n = 0.0; gPitch = bw;
  float crown = GROUND + FLOOR * floor((top - PAR - GROUND) / FLOOR); // floor line just under the parapet
  vec3 sunT = vec3(dot(uSunDir, faceRight()), uSunDir.y, dot(uSunDir, vFN));
  float close = 0.0, along = dot(f.world, faceToWorld(vec3(1, 0, 0))), pw_ = max(px.x, px.y), Yf = Y;
  vec2 view = vec2(0.0), sunS = vec2(0.0);
  #ifdef CLOSE
  close = uDetail * (1.0 - smoothstep(18.0, 25.0, f.dist));
  view = close * f.viewT.xy / max(-f.viewT.z, 0.25); sunS = close * sunT.xy / max(sunT.z, 0.2);
  gLip = view * 0.045 * smoothstep(0.0, 0.08, min(min(X, f.size.x - X), top - Y)); // nothing at the corners, so the outline stays true
  X += gLip.x; Y = max(Y + gLip.y, f.base);
  #endif
  float bx = (X - EDGE) / bw, fy = (Y - GROUND) / FLOOR, col = floor(bx), row = floor(fy);
  float lx = (bx - col - 0.5) * bw, ly = (fy - row) * FLOOR, rowY = GROUND + row * FLOOR;
  float hw = min(WIN * 0.5, bw * 0.38), far = smoothstep(0.35, 0.95, max(px.x / bw, px.y / FLOOR));
  float faceId = FACE_ID; // the four sides must not light the same rooms
  bool inGrid = n > 0.5 && col >= 0.0 && col < n;
  bool open = inGrid && rowY + FLOOR <= top - PAR + 0.05 && (row >= 0.0 ? rowY >= f.base - 0.05 : street && !shops && row > -1.5);
  bool shopZone = shops && Y < GROUND - 0.35;
  bool entry = street && !shops && row < 0.0 && n > 0.5 && col == doorBay(n) && f.open > 0.0 && Y < GROUND - 0.4; bool cellar = gSty == 2 && street && !shops && inGrid && row < -1.5 && !(entry || col == doorBay(n) && f.open > 0.0);

  // How far a ledge 1 m deep throws its shadow down (y) and sideways (x) on this wall.
  float sunRun = sunT.z > 0.0 ? clamp(sunT.y / max(sunT.z, 0.12), 0.0, 3.0) : 0.0;
  float shade = 1.0, weather = noise2(vec2(X * 0.16, Y * 0.09) + f.seed * 40.0);
  float streak = noise2(vec2(X * 2.3 + f.seed * 90.0, Y * 0.22));
  vec3 base = albedo;
  albedo *= 0.86 + 0.26 * weather;

  vec3 trim;
if (gMat == 2) {${SIDING}} else if (gMat == 3) {${IRON}} else if (gBrick) {
  // Running bond: 24 x 8 cm bricks.
  float cy = Y / 0.08, course = floor(cy), cx = X / 0.24 + 0.5 * mod(course, 2.0);
  float fine = 1.0 - smoothstep(0.3, 1.0, px.y / 0.08), finX = 1.0 - smoothstep(0.3, 1.0, px.x / 0.24);
  if (fine * finX > 0.0) {
    float h = hash21(vec2(floor(cx), course) + floor(f.seed * 500.0));
    albedo *= 1.0 + fine * finX * (h < 0.1 ? -0.26 : 0.45 * (h - 0.55));
  }
  float mortar;
  #ifdef CLOSE
  vec3 jy = joint(cy, 0.08, 0.0112, px.y, view.y * 0.009, sunS.y * 0.009), jx = joint(cx, 0.24, 0.012, px.x, view.x * 0.009, sunS.x * 0.009);
  mortar = 1.0 - (1.0 - jy.x) * (1.0 - jx.x);
  gJoint = 1.0 - max(jy.y, jx.y) * 0.8 / (1.0 - 0.2 * mortar); // shadow and mortar share the same pixels: do not darken twice
  albedo *= 1.0 - 0.3 * close * max(mortar, 0.6 * max(abs(jy.z), abs(jx.z)));
  vec2 lean = close * (vec2(jx.z, jy.z) * 1.2 + (hash22(vec2(floor(cx), course) + 7.0) - 0.5) * 0.12 * fine * finX);
  #else
  mortar = 1.0 - (1.0 - band(cy, 0.0, 0.14, px.y / 0.08)) * (1.0 - band(cx, 0.0, 0.05, px.x / 0.24));
  const vec2 lean = vec2(0.0);
  #endif
  albedo = mix(albedo, mix(vec3(0.36, 0.33, 0.3), vec3(0.2), s2), mortar * 0.75);
  nT = normalFromSlope(vec2(0.0, 0.5 * (1.0 - close) * fine * (band(cy, 0.0, 0.14, px.y / 0.08) - band(cy, 0.86, 1.0, px.y / 0.08))) - lean);
  albedo *= 0.93 + 0.14 * noise2(vec2(X * 0.7, Y * 2.6)) * (1.0 - far); // batches of brick, readable at 100 m
  trim = mix(vec3(0.5, 0.46, 0.39), base * 0.7, step(0.7, s1));
  rough = 0.9;
} else {
  // Coursed ashlar; bigger blocks with deep joints on the base.
  bool heavy = street && Y < GROUND + (f.height > 40.0 ? FLOOR : 0.0);
  float ch = heavy ? 0.8 : 0.6, cw = heavy ? 1.6 : 1.2, jw = heavy ? 0.045 : 0.014;
  float cy = Y / ch, course = floor(cy), cx = X / cw + 0.5 * mod(course, 2.0);
  float fine = 1.0 - smoothstep(0.35, 1.1, max(px.y / ch, px.x / cw));
  float block = hash21(vec2(floor(cx), course) + floor(f.seed * 500.0));
  albedo *= 1.0 + fine * 0.2 * (block - 0.5);
  albedo *= mix(vec3(1.0), vec3(1.03, 1.0, 0.95), fine * step(0.75, block));
  float jy = band(cy, 0.0, jw / ch, px.y / ch), jx = band(cx, 0.0, jw / cw, px.x / cw);
  vec2 lean = vec2(0.0);
  #ifdef CLOSE
  if (close > 0.0) {
    float jd = heavy ? 0.03 : 0.01;
    vec3 a = joint(cy, ch, jw, px.y, view.y * jd, sunS.y * jd), b = joint(cx, cw, jw, px.x, view.x * jd, sunS.x * jd);
    { float k = heavy ? 0.4 : 0.58; gSun *= 1.0 - max(a.y, b.y) * k / (1.0 - (1.0 - k) * max(a.x, b.x)); } lean = vec2(b.z, a.z) * 0.5;
    jy = a.x + 0.4 * abs(a.z); jx = b.x + 0.4 * abs(b.z); // flanks are dressed stone, the floor is mortar and dirt
  }
  #endif
  albedo *= 1.0 - (heavy ? 0.6 : 0.42) * max(jy, jx);
  if (px.y < 0.06) nT = normalFromSlope(vec2(band(cx, jw / cw, 2.5 * jw / cw, px.x / cw) - band(cx, 1.0 - 1.5 * jw / cw, 1.0, px.x / cw),
    band(cy, jw / ch, 2.5 * jw / ch, px.y / ch) - band(cy, 1.0 - 1.5 * jw / ch, 1.0, px.y / ch)) * -0.4 * (1.0 - 0.6 * close) * (1.0 - smoothstep(0.02, 0.06, px.y)) - lean);
  if (pw_ < 0.014) { // tooled grain, and pits where the stone has weathered; each fades by its own size
    vec3 a = noiseSlope2(vec2(X * 24.0, Y * 30.0)) * detailFade(pw_, 50.0), b = pw_ < 0.0032 ? noiseSlope2(vec2(X, Y) * 95.0) * detailFade(pw_, 220.0) : vec3(0.0);
    float g = detailFade(pw_, 50.0), pit = detailFade(pw_, 120.0);
    albedo *= 1.0 + 0.16 * a.x - 0.08 * g; if (pit > 0.0) albedo *= 1.0 - 0.3 * pit * smoothstep(0.6, 0.9, noise2(vec2(X, Y) * 3.0)) * smoothstep(0.55, 0.75, noise2(vec2(X, Y) * vec2(38.0, 55.0)));
    nT.xy -= a.yz * 0.04 + b.yz * 0.07;
  }
  trim = base * 1.06;
  rough = 0.82;

  // Piers run up between recessed window strips on about half the buildings, most of them tall.
  if (inGrid && row >= 0.0 && Y < crown && s2 < (f.height > 50.0 ? 0.75 : 0.3) && gSty > 7 && gSty < 12) {
    float strip = band(bx, 0.5 - (hw + 0.16) / bw, 0.5 + (hw + 0.16) / bw, px.x / bw);
    float back = 0.0, S = hw + 0.16, sg = sunT.x < 0.0 ? -1.0 : 1.0, lx0 = lx * sg;
    #ifdef CLOSE // the strip lies 75 mm further back; past its edge the flank of the pier shows
    vec2 in_ = view * 0.075; back = in_.x * sg;
    if (abs(lx) < S) {
      float fk = in_.x > 0.0 ? span(lx, S - in_.x, S, px.x) : span(lx, -S, -S - in_.x, px.x);
      nT = normalize(nT + vec3(-sign(in_.x) * 1.5 * fk, 0.0, 0.0));
      vec2 to = vec2(clamp(lx + in_.x, -S, S) - lx, in_.y); lx += to.x; bx += to.x / bw; ly += to.y; fy += to.y / FLOOR; X += to.x; Y += to.y;
    }
    #endif
    float sx = lx / (hw + 0.16);
    bool rich = rowY < GROUND + 2.0 * FLOOR || (f.top > 0.5 && rowY > crown - 2.5 * FLOOR);
    albedo *= 1.0 - 0.2 * strip;
    float edge = (1.0 - smoothstep(0.02, 0.12, px.x));
    // The pier on the sun's side shades the strip.
    if (sunT.z > 0.0) { float a = max(S - back - 0.22 * min(abs(sunT.x) / max(sunT.z, 0.15), 3.0), -S), b = min(S - back, S); if (b > a) gSun *= 1.0 - 0.9 * edge * span(lx0, a, b, px.x); }
    if (rich && abs(sx) < 0.86 && ly < SILL - 0.12) { // carved spandrel: nested chevrons
      float v = (ly + abs(lx) * 0.8) / 0.26, r = band(v, 0.0, 0.5, (px.y + px.x * 0.8) / 0.26);
      albedo *= 0.82 + 0.34 * r;
      nT = normalize(nT + edge * vec3(0.35 * sign(lx), 0.45, 0.0) * (band(v, 0.4, 0.6, px.y / 0.26) - band(v, 0.0, 0.1, px.y / 0.26) - band(v, 0.9, 1.0, px.y / 0.26)));
    }
    float fl = (abs(lx) - hw - 0.24) / 0.13; // three flutes either side of the window
    if (rich && fl > 0.0 && fl < 3.0) albedo *= 1.0 - 0.3 * band(fl, 0.0, 0.45, px.x / 0.13) * span(ly, SILL, HEAD + 0.1, px.y);
  }
}
  // Ledges: over the shops, over the base, under the crown, and the cornice.
  vec4 cap = (gBrick ? (vec4(trim * (0.88 + 0.2 * weather), 1.0)) : (vec4(0.0)));
  if (street && gBands) ledge(Yf, GROUND, 0.42, px.y, sunRun, streak, cap, albedo, nT, shade);
  if (f.height > 26.0 && gBands) ledge(Yf, GROUND + FLOOR * (2.0 + floor(s1 * 3.0)) + 0.16, 0.34, px.y, sunRun, streak, cap, albedo, nT, shade);
  if (f.height > 40.0 && f.size.y > 14.0 && gBands) ledge(Yf, crown - 2.0 * FLOOR + 0.16, 0.34, px.y, sunRun, streak, cap, albedo, nT, shade);
  float down = top - Yf;
  if (down < 4.0 && f.size.y > 3.0 && gCornice) {
    float zone = span(down, 0.0, 1.0, px.y);
    if (gBrick) { albedo = mix(albedo, (s1 < 0.4 ? mix(vec3(0.16, 0.2, 0.17), vec3(0.24, 0.14, 0.1), s2) : trim) * (0.85 + 0.2 * weather), zone); nT = mix(nT, vec3(0.0, 0.0, 1.0), zone); gJoint = mix(gJoint, 1.0, zone); }
    float dent = span(down, 0.5, 0.86, px.y) * band(X / 0.55, 0.5, 1.0, px.x / 0.55);
    albedo *= 1.0 - 0.5 * dent;
    ledge(Yf, top, 0.5, px.y, 0.0, 0.0, vec4(0.0), albedo, nT, shade);
    ledge(Yf, top - 0.86, 0.16, px.y, sunRun * 1.6, streak, vec4(0.0), albedo, nT, shade);
  }
  if (street) albedo *= 1.0 - (f.open > 0.0 ? 0.25 : 0.45) * exp(-Y * (f.open > 0.0 ? 1.4 : 0.6)); // splash dirt at the pavement, deeper in alleys
  #ifdef CLOSE
  if (px.y < 0.12 && gMat < 2) weathering(vec2(X, Y), px, gBrick ? s3 : min(s3, 0.35), s1, down * 2.5, streak, hw, lx, ly, open && !shopZone, gSun, albedo, rough);
  #endif

  if (gBlind && gBrick) aged(vec2(X, Y), px, f.size.x, down, f.seed + 0.37 * faceId, streak, albedo, rough);
  tileDetail(f, px, X, Y, lx, ly, hw, col, row, bw, n, inGrid, open, weather, trim, base, albedo, rough, nT);
  // Trim around the openings.
  float proud = 0.0;
  if (open && !entry && !shopZone) {
    float fly = ly - gLip.y, inX = span(lx - gLip.x, -hw - 0.1, hw + 0.1, px.x); // sills and lintels stand proud
    float sill = inX * span(fly, SILL - 0.14 - max(gLip.y, 0.0), SILL - min(gLip.y, 0.0), px.y);
    float lintel = gHood * inX * span(fly, HEAD, HEAD + 0.2, px.y), dress = gHood * max(sill, lintel); albedo = mix(albedo, trim * (0.9 + 0.2 * weather), dress) * (1.0 + 0.12 * sill * (1.0 - gHood)); nT = mix(nT, vec3(0.0, 0.0, 1.0), dress); gJoint = mix(gJoint, 1.0, dress);
    nT = normalize(mix(nT, vec3(0.0, 0.75, 0.66), sill * smoothstep(SILL - 0.06 - pw_, SILL - 0.06 + pw_, fly) * (1.0 - smoothstep(0.1, 0.3, px.y))));
    proud = max(sill, lintel);
    #ifdef CLOSE
    if (gLip.y > 0.0) { float u = inX * span(fly, SILL - 0.14 - gLip.y, SILL - 0.14, px.y); nT = normalize(mix(nT, vec3(0.0, -0.95, 0.3), u)); albedo *= 1.0 - 0.35 * u; }
    #endif
    float under = SILL - 0.14 - ly;
    if (under > 0.0) albedo *= 1.0 - inX * (0.4 * span(under, 0.0, 0.07 + 0.08 * sunRun, px.y) + 0.3 * streak * exp(-under * 3.0));
  }

  // Openings. o = left, bottom, right, top of the hole in (hx, hy) metres.
  float hx = lx, hy = ly, mask = 0.0, depth = gDepth, bars;
  vec4 o = vec4(-hw, SILL, hw, HEAD);
  vec2 cell = vec2(col + faceId, row);
  vec3 frame = s1 < 0.35 ? vec3(0.035, 0.04, 0.04) : s1 < 0.7 ? vec3(0.4, 0.38, 0.34) : vec3(0.05, 0.085, 0.07);
  frame = gFrame.r >= 0.0 ? gFrame : frame;
  int home = gSty == 1 || gSty == 3 ? 1 : gSty == 2 ? 2 : 0; // leaves of a front door of wood
  float shopLight = 0.0, doorX = 9.0, awning = entry ? 0.7 : 0.0;
  if (shopZone) {
    float run = f.size.x - 1.6; float sn = max(1.0, floor(run / 5.6)), sw = run / sn, sx = (X - 0.8) / sw, sc = floor(sx), k = hash21(vec2(sc + faceId, f.seed * 700.0));
    if (sc >= 0.0 && sc < sn) {
      hx = (sx - sc - 0.5) * sw; hy = Y;
      int row_ = int(f.shop + sc + 0.5); ivec2 at_ = ivec2(row_ & 127, row_ >> 7);
      vec4 T = texelFetch(uShops, at_, 0); awning = step(0.45, T.z);            // trade, paint, style, door; props.js reads the same row
      float half_ = sw * 0.5 - 0.35, front = span(hx, -half_, half_, px.x), dx = hx - (T.w - 0.5) * (half_ * 2.0 - 1.6);
      vec3 paint = paintColor(T.y * 3.0), letters = T.y > 0.5 ? vec3(0.78, 0.72, 0.58) : vec3(0.72, 0.72, 0.7);
      albedo = mix(albedo, paint * 0.35 * (0.85 + 0.2 * weather), front * span(Y, 0.0, 3.2, px.y)); // painted timber front
      rough = mix(rough, 0.45, front);
      nT = mix(nT, vec3(0.0, 0.0, 1.0), front * span(Y, 0.0, 4.1, px.y)); gJoint = mix(gJoint, 1.0, front * span(Y, 0.0, 4.1, px.y));
      // Panelled stall riser under the glass.
      float pn = span(Y, 0.24, 0.54, px.y) * band((hx + half_) / 1.1, 0.12, 0.88, px.x / 1.1), pi_ = span(Y, 0.27, 0.51, px.y) * band((hx + half_) / 1.1, 0.147, 0.853, px.x / 1.1);
      albedo *= 1.0 - 0.45 * front * (pn - pi_);
      base = paint * 0.4;
      float sign_ = front * span(Y, 3.3, 4.1, px.y);
      float rim = sign_ * (1.0 - span(Y, 3.36, 4.04, px.y) * span(hx, -half_ + 0.06, half_ - 0.06, px.x));
      gShop = int(T.x * 255.0 + 0.5);
      float ink = signInk(vec2(hx, Y - 3.7), floor(texelFetch(uShops, at_ + ivec2(0, textureSize(uShops, 0).y / 2), 0) * 255.0 + 0.5), int(T.y * 255.0 + 0.5) % 3, half_ * 1.86, px);
      albedo = mix(albedo, mix(mix(paint * 0.55, vec3(0.6, 0.55, 0.42), rim), letters, ink), sign_);
      // Some letters glow; the others are washed by small lamps above the fascia.
      float glowing = step(0.6, fract(T.z * 7.0));
      emissive += sign_ * uNight * mix(mix(paint * 0.55, letters, ink) * vec3(1.0, 0.8, 0.55) * (0.35 + 1.2 * band((hx + half_) / 1.2, 0.2, 0.8, px.x / 1.2 + 0.5) * smoothstep(3.3, 4.1, Y)),
        mix(letters, paint + 0.1, 0.35) * ink * 1.4, glowing) * step(0.15, T.w);
      o = vec4(-half_ + 0.1, 0.65 - 0.45 * span(dx, -0.55, 0.55, px.x), half_ - 0.1, 3.1);
      cell = vec2(sc * 3.0 + faceId + 11.0, -7.0); depth = 0.18; frame = paint * 0.3;
      shopLight = step(0.15, T.w);
      doorX = dx;
      mask = span(hx, o.x, o.z, px.x) * span(hy, o.y, o.w, px.y);
    }
  } else if (entry) { // apartment door with a stone surround and a canopy
    hy = Y - DOOR; o = vec4(-(home == 1 ? 0.52 : min(0.75, hw + 0.1)), 0.0, home == 1 ? 0.52 : min(0.75, hw + 0.1), min(2.6, GROUND - DOOR - 0.6));
    float sur = span(lx, o.x - 0.3, o.z + 0.3, px.x) * span(hy, 0.0, o.w + 0.45, px.y);
    albedo = mix(albedo, trim, sur); gJoint = mix(gJoint, 1.0, sur); nT = mix(nT, vec3(0.0, 0.0, 1.0), sur); base = trim;
    mask = span(lx, o.x, o.z, px.x) * span(hy, o.y, o.w, px.y);
    albedo *= 1.0 - 0.3 * sur * span(hy, o.w, o.w + 0.1, px.y);
    cell.y = -9.0; shopLight = 0.6; frame = paintColor(s2) * 0.25;
  } else if (open) {
    mask = band(bx, 0.5 - hw / bw, 0.5 + hw / bw, px.x / bw) * band(fy, SILL / FLOOR, HEAD / FLOOR, px.y / FLOOR) * (1.0 - proud);
    if (gArch && row >= 0.0) { float r = hy - o.w + hw; if (r > 0.0) mask *= clamp((hw - length(vec2(hx, r))) / pw_ + 0.5, 0.0, 1.0); }
  }
  else if (cellar) { hy = Y; o = vec4(-hw, 0.35, hw, 1.3); mask = span(hx, o.x, o.z, px.x) * span(hy, o.y, o.w, px.y); } else if (gAttic && Y > top && abs(X - 0.5 * f.size.x) < 1.0) { hx = X - 0.5 * f.size.x; hy = Y - top - 0.3; o = vec4(-0.42, 0.0, 0.42, 1.0); cell = vec2(faceId, 90.0); float s = span(hx, -0.52, 0.52, px.x) * span(hy, -0.1, 1.1, px.y); albedo = mix(albedo, trim, s); mask = span(hx, o.x, o.z, px.x) * span(hy, o.y, o.w, px.y); }
  albedo *= shade; gSun *= mix(gJoint, 1.0, mask);
  if (mask <= 0.002) return;

  // Glass sits back in the wall: follow the view ray to its plane; if it leaves the hole first we see the reveal.
  vec2 sh = f.viewT.xy / max(-f.viewT.z, 0.2) * depth, hit = vec2(hx, hy) + sh * (1.0 - smoothstep(0.08, 0.4, max(px.x, px.y)));
  vec2 size = o.zw - o.xy, p = (hit - o.xy) / size;
  // Share of the opening in this pixel that shows glass, not reveal: one interval cut by the other, then filtered once.
  // It keeps the full depth at any distance: at a slant most of a window is reveal, and fading that out made far walls flash.
  vec2 A = max(o.xy, o.xy - sh), B = max(min(o.zw, o.zw - sh), A);
  float glass = mix(clamp(span(hx, A.x, B.x, px.x) * span(hy, A.y, B.y, px.y) / max(span(hx, o.x, o.z, px.x) * span(hy, o.y, o.w, px.y), 1e-3), 0.0, 1.0), max(1.0 - abs(sh.x) / size.x, 0.0) * max(1.0 - abs(sh.y) / size.y, 0.0), far);
  vec3 rn = hit.y < o.y ? vec3(0.0, 0.95, 0.3) : hit.y > o.w ? vec3(0.0, -0.95, 0.3) : vec3(hit.x < o.x ? 0.95 : -0.95, 0.0, 0.3);
  vec3 reveal = base * (hit.y > o.w ? 0.35 : hit.y < o.y ? 0.85 : 0.6);

  vec2 q = clamp(p, 0.0, 1.0), m = q * size, pw = px;
  bars = 1.0 - span(m.x, 0.06, size.x - 0.06, pw.x) * span(m.y, 0.07, size.y - 0.06, pw.y);
  float dh = abs(hit.x - hx + doorX), door = shopZone ? span(hit.x - hx + doorX, -0.62, 0.62, pw.x) : 0.0, wall_ = bars;
  if (door > 0.0) // glazed door: stiles, rail, kick plate, long handle, light above
    bars = 1.0 - span(dh, -0.1, 0.42, pw.x) * span(hit.y, 0.5, 2.25, pw.y) - span(dh, -0.1, 0.5, pw.x) * span(hit.y, 2.4, 3.02, pw.y);
  if (door < 1.0) bars = mix(max(wall_, shopZone ? band(m.x / 1.45, 0.0, 0.045, pw.x / 1.45) : entry ? span(m.x, size.x * 0.5 - 0.04, size.x * 0.5 + 0.04, pw.x)
    : panes(m, size, pw)), bars, door);
  if (entry && home > 0) { // panelled leaves with a small light each, a transom above
    float x = home == 1 ? m.x - 0.5 * size.x : abs(m.x - 0.5 * size.x) - 0.25 * size.x, w_ = home == 1 ? 0.3 : 0.25 * size.x - 0.13, pn = span(x, -w_, w_, pw.x) * span(m.y, 0.22, 0.92, pw.y), pi_ = span(x, -w_ + 0.045, w_ - 0.045, pw.x) * span(m.y, 0.265, 0.875, pw.y);
    bars = 1.0 - max(span(x, -w_, w_, pw.x) * span(m.y, 1.12, 1.92, pw.y), span(m.x, 0.07, size.x - 0.07, pw.x) * span(m.y, 2.12, size.y - 0.06, pw.y));
    frame = (s3 < 0.5 ? vec3(0.13, 0.055, 0.025) : paintColor(s2) * 0.4) * (1.0 - 0.5 * (pn - pi_)) * (home == 2 ? 1.0 - 0.7 * span(m.x, size.x * 0.5 - 0.012, size.x * 0.5 + 0.012, pw.x) : 1.0);
    frame = mix(frame, vec3(0.5, 0.42, 0.25), span(m.x, size.x * (home == 1 ? 0.88 : 0.55), size.x * (home == 1 ? 0.88 : 0.55) + 0.05, pw.x) * span(m.y, 0.98, 1.08, pw.y));
  }
  bars *= 1.0 - far;

  if (door > 0.0) frame = mix(frame, vec3(0.5, 0.42, 0.25), door * max(span(hit.y, 0.24, 0.42, pw.y), span(hit.x - hx + doorX, 0.32, 0.36, pw.x) * span(hit.y, 0.85, 1.5, pw.y)));
  float night = smoothstep(0.1, 0.8, uNight), lit = 0.0;
  vec3 glow = vec3(0.015); // for walls whose windows are under a pixel: some lit, most dark, with the same mean as the rooms near by
  if (far > 0.0 && night > 0.0) { vec2 on = litCells(cell + 0.5, vec2(1.0), max(px.x, px.y) / 3.0, 0.24, f.seed); glow += mix(vec3(1.0, 0.68, 0.38), vec3(0.95, 0.92, 0.85), step(0.78, on.y)) * night * (0.03 + 1.1 * on.x * (0.5 + fract(on.y * 7.0))); }
  // Every pane sits a hair off true, old glass ripples, and rain bends both the view in and the reflection.
  float id = hash21(cell + floor(f.seed * 400.0)), sash = shopZone ? floor(m.x / 1.45) : step(size.y * 0.5, m.y);
  vec3 wet = vec3(0.0); float frost = paneFrost(m, size, id) * (1.0 - far);
  vec2 warp = (hash22(cell + sash * 7.0 + 3.0) - 0.5) * vec2(0.03, 0.02);
  #ifdef CLOSE
  wet = paneWater(m, id, px.y) * (1.0 - awning); // no rain reaches the glass under an awning
  if (px.y < 0.03) warp += (noiseSlope2(m * vec2(2.2, 3.0) + id * 60.0).yz * 0.012 + noiseSlope2(m * 9.0).yz * 0.002) * (1.0 - smoothstep(0.012, 0.03, px.y));
  #endif
  vec3 gN = normalize(vec3(warp * (1.0 - far) + wet.xy * 0.35, 1.0)), into = normalize(f.viewT + vec3(-wet.xy * 0.45, 0.0));
  into.z = min(into.z, -1e-3);
  gDoor = hx - doorX - 0.5 * (o.x + o.z);
  if (far < 1.0) glow = mix(windowInterior(q, cell, size, into, f.seed, f.dist, lit), glow, far);
  glow += shopLight * (1.0 - lit) * night * vec3(1.0, 0.74, 0.46) * (0.012 + 0.03 * q.y); // a night light in closed shops
  float fres = 0.08 + 0.92 * pow(1.0 - clamp(abs(dot(f.viewT, gN)), 0.0, 1.0), 5.0);
  vec3 mirror = vec3(0.0);
  #ifdef CLOSE
  for (int i = 0; i < 2; i++) // the inner pane adds a fainter copy, a little to the side
    mirror += (i == 0 ? 0.68 : 0.32) * cityReflect(f, reflect(f.viewT, i == 0 ? gN : normalize(vec3(warp + vec2(0.006, 0.01), 1.0))), along + (i == 0 ? 0.0 : 0.05 * f.viewT.x / max(-f.viewT.z, 0.2)));
  #else
  mirror = far < 1.0 ? cityReflect(f, reflect(f.viewT, gN), along) : skyColor(faceToWorld(reflect(f.viewT, gN)));
  #endif
  glow = glow * (1.0 - fres) + mirror * fres * 0.85;
  glow *= 1.0 - 0.75 * frost;

  float pane = glass * (1.0 - bars);
  vec3 inner = mix(reveal, mix(mix(vec3(0.02), vec3(0.7, 0.75, 0.82), frost), frame, bars), glass);
  albedo = mix(albedo, inner, mask);
  rough = mix(rough, mix(0.8, mix(mix(0.12, 0.8, frost), 0.5, bars), glass), mask);
  nT = normalize(mix(nT, mix(rn, mix(gN, vec3(0.0, 0.0, 1.0), max(bars, far)), glass), mask));
  // A recessed pane is shaded by its own reveal.
  if (sunT.z > 0.0) gSun *= 1.0 - mask * (1.0 - far) * (1.0 - step(abs(hit.x - 0.5 * (o.x + o.z) + depth * sunT.x / max(sunT.z, 0.1)), size.x * 0.5) * step(hit.y + depth * sunT.y / max(sunT.z, 0.1), o.w));
  emissive = mix(emissive, glow * pane, mask);
}`;
