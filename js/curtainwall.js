// Curtain wall: glass office towers. Three patterns by f.seed (ribbon, full glass, vertical fins), lobby, mechanical floors, roof.
// Every line is box-filtered (cwBand), so far walls settle to their average colour instead of shimmering.

export const OFFICE = `
#define CW_FLOOR vP2.w
#define CW_LOBBY vP2.x

// Share of the pixel covered by a stripe filling the first w of every period; fw is the pixel size in periods.
float cwBand(float x, float w, float fw) {
  fw = max(fw, 1e-4);
  float a = x - fw * 0.5, b = x + fw * 0.5;
  return clamp((floor(b) * w + min(fract(b), w) - floor(a) * w - min(fract(a), w)) / fw, 0.0, 1.0);
}

void cwRoof(Face f, vec2 px, inout vec3 albedo, inout float rough) {
  vec2 e = min(f.uv, f.size - f.uv);
  float edge = min(e.x, e.y), aa = max(px.x, px.y) + 0.02, n = noise2(f.uv * 0.3);
  if (f.top > 0.5) albedo = vec3(0.13, 0.13, 0.128) * (0.75 + 0.4 * n) * (1.0 - 0.25 * cwBand(f.uv.x / 2.4, 0.04, px.x / 2.4)); // membrane and seams
  else albedo = vec3(0.27, 0.255, 0.235) * (0.85 + 0.2 * n) * (1.0 - 0.3 * max(cwBand(f.uv.x, 0.05, px.x), cwBand(f.uv.y, 0.05, px.y))); // terrace pavers
  albedo = mix(albedo, vec3(0.36, 0.38, 0.4), 1.0 - smoothstep(0.55 - aa, 0.55 + aa, edge)); // coping
  rough = 0.9;
}

float cwSpan(float x, float a, float b, float px) { px = max(px, 1e-4); return clamp((min(b, x + 0.5 * px) - max(a, x - 0.5 * px)) / px, 0.0, 1.0); }

// Double-height lobby, one cell of W metres to each entrance (props.js counts them the same way): stone back wall with the lifts in a dark
// recess and a picture beside it, a desk, planters by the glass, people. Stone, ceiling and warmth differ per building. x is measured from the cell's middle.
vec3 cwLobby(Face f, vec3 v, float W) {
  vec3 h = vec3(hash11(f.seed * 71.0), hash11(f.seed * 113.0 + 2.0), hash11(f.seed * 157.0 + 5.0)), d = vec3(v.xy, min(v.z, -0.05));
  float H = CW_LOBBY - 1.0; float D = 6.0 + 2.5 * h.z, px = max(f.px.x, f.px.y), fine = 1.0 - smoothstep(0.03, 0.12, px), late = mod(uHour + 12.0, 24.0);
  vec3 wall = h.x < 0.25 ? vec3(0.5, 0.41, 0.3) : h.x < 0.5 ? vec3(0.56, 0.55, 0.52) : h.x < 0.75 ? vec3(0.27, 0.28, 0.3) : vec3(0.3, 0.17, 0.09), dark = mix(vec3(0.07, 0.065, 0.06), wall * 0.3, 0.4);
  vec3 warm = mix(vec3(1.0, 0.64, 0.36), vec3(1.0, 0.87, 0.7), h.y), L = warm * mix(0.24, 0.62, uNight), day = 0.16 * (uSkyColor + uHorizonColor) * (1.0 - uNight);
  vec3 avg = wall * (L * 0.75 + day * 0.4);
  #ifdef SKYLINE
  return avg;
  #else
  if (px > 0.5) return avg;
  float tb = D / -d.z, ty = d.y > 0.0 ? max(H - f.y, 0.0) / d.y : -f.y / min(d.y, -1e-4), t = min(tb, ty), te = (d.x > 0.0 ? f.size.x - f.uv.x : -f.uv.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x);
  bool end = te < t; t = min(t, te);
  // Anything d metres in: which cell, and x from its middle.
  #define AT(far_) ((fract((f.uv.x + d.x * (far_) / -d.z) / W) - 0.5) * W)
  vec3 p = vec3(f.uv.x, f.y, 0.0) + d * t, c; float x = (fract(p.x / W) - 0.5) * W, cell = floor((f.uv.x + d.x * (D - 2.0) / -d.z) / W), k = hash11(cell * 3.7 + f.seed * 60.0), light = 1.0, glow = 0.0;
  if (end) { c = wall; light = 0.7; }
  else if (t == tb) {
    float lift = 3.4, ax = abs(x + W * 0.34) , side = k < 0.5 ? 1.0 : -1.0;
    vec2 j = abs(fract(vec2(p.x / 1.5, p.y / 1.25)) - 0.5);
    c = wall * (0.94 + 0.12 * hash21(floor(vec2(p.x / 1.5, p.y / 1.25)) + 3.0)) * (1.0 - 0.3 * fine * step(0.492, max(j.x, j.y))) * (0.9 + 0.2 * noise2(p.xy * vec2(0.8, 3.0)));
    light = 0.55 + 0.6 * exp(-2.0 * abs(fract(p.x / 3.0) - 0.5) - 0.35 * (H - p.y)); // washed from above
    if (abs(x) < lift && p.y < 3.3) { // the lift core: three doors of brushed steel
      float u = (fract((x + lift) / (lift * 0.6667)) - 0.5) * lift * 0.6667; c = dark; light = 0.6;
      if (abs(u) < 0.66 && p.y < 2.42) { c = vec3(0.3, 0.27, 0.2); if (abs(u) < 0.58 && p.y < 2.34) c = vec3(0.34, 0.34, 0.33) * (0.75 + 0.35 * smoothstep(0.0, 2.3, p.y)) * (1.0 - 0.7 * fine * step(abs(u), 0.012)); }
      if (abs(p.y - 2.65) < 0.05 && abs(u) < 0.13) glow = 0.55;
    }
    vec2 a = vec2(x * side - W * 0.32, p.y - 2.35) / vec2(1.7, 1.15); // one picture
    if (max(abs(a.x), abs(a.y)) < 1.0) { float n = noise2(a * vec2(1.6, 2.2) + k * 90.0), m = noise2(a.yx * 3.0 + k * 40.0); c = mix(mix(vec3(0.55, 0.5, 0.4), 0.3 + 0.17 * cos(6.283 * (k * 3.0 + vec3(0.0, 0.12, 0.28))), smoothstep(0.45, 0.5, n)), vec3(0.06, 0.07, 0.09), smoothstep(0.62, 0.66, m)); light = 1.1; }
  } else if (d.y > 0.0) { // ceiling: strips of light, downlights, or timber slats with a lit cove
    float z = -p.z; c = vec3(0.5); light = 0.55;
    if (h.z < 0.35) glow = 0.75 * step(abs(fract(p.x / 3.0) - 0.5), 0.045) * step(0.8, z) * step(z, D - 0.8);
    else if (h.z < 0.7) glow = 0.9 * step(length(fract(vec2(p.x, z) / 2.0) - 0.5), 0.055);
    else { c = mix(vec3(0.05), vec3(0.36, 0.2, 0.1), mix(0.6, step(0.4, fract(p.x / 0.22)), fine)); glow = 0.7 * smoothstep(0.35, 0.0, abs(z - D + 0.35)); }
    c = mix(c, vec3(0.5), 0.15);
  } else { // polished floor: slabs, a mat at the door, a soft image of the lights
    vec2 g = abs(fract(p.xz / 1.2) - 0.5); c = mix(wall, vec3(0.42, 0.41, 0.39), 0.6) * (0.9 + 0.2 * hash21(floor(p.xz / 1.2))) * (1.0 - 0.35 * fine * step(0.488, max(g.x, g.y)));
    light = 0.55 + 0.35 * smoothstep(-0.5, -D, p.z); if (abs(x) < 1.5 && p.z > -2.2) { c = vec3(0.05, 0.052, 0.055); light = 0.6; }
    light += 0.25 * smoothstep(0.35, 0.0, abs(fract(p.x / 3.0) - 0.5)) * (1.0 - abs(d.y));
  }
  // Desk with a lit front edge and a stone top.
  float zd = D - 2.6, xd = AT(zd) - (k < 0.5 ? -1.0 : 1.0) * W * 0.3, yd = f.y + d.y * zd / -d.z, td = zd / -d.z, tt = (1.12 - f.y) / min(d.y, -1e-4);
  if (td < t && abs(xd) < 1.7 && yd < 1.12) { t = td; c = yd > 1.05 ? vec3(0.6) : mix(vec3(0.3, 0.17, 0.09), dark, step(0.5, h.x)) * (0.8 + 0.3 * fine * step(0.06, fract(xd / 0.4))); light = 0.8; glow = 0.35 * step(yd, 0.1); }
  else if (d.y < 0.0 && f.y > 1.12 && tt < t && -d.z * tt > zd && -d.z * tt < zd + 0.7 && abs(AT(-d.z * tt) - (k < 0.5 ? -1.0 : 1.0) * W * 0.3) < 1.7) { t = tt; c = vec3(0.6); light = 0.9; glow = 0.0; }
  // A bench in front, planters by the glass.
  float zb = 2.9, xb = abs(AT(zb) - (k < 0.5 ? 1.0 : -1.0) * W * 0.3), yb = f.y + d.y * zb / -d.z;
  if (zb / -d.z < t && xb < 1.1 && yb < 0.45 && (yb > 0.3 || xb > 0.95)) { t = zb / -d.z; c = yb > 0.3 ? vec3(0.2, 0.13, 0.09) : vec3(0.1); light = 0.8; glow = 0.0; }
  for (int i = 0; i < 2; i++) {
    float z = i == 0 ? 1.0 : D - 0.9, q = z / -d.z; if (q > t) continue;
    vec2 e = vec2(abs(AT(z)) - (i == 0 ? W * 0.21 : 4.3), f.y + d.y * q); float leaf = length((e - vec2(0.0, 1.35)) * vec2(1.0, 0.75)) - 0.38 - 0.24 * abs(sin(atan(e.x, e.y - 1.0) * 5.0 + k * 9.0));
    if (abs(e.x) < 0.3 - 0.06 * (0.6 - e.y) && e.y < 0.6) { t = q; c = vec3(0.13, 0.13, 0.135); light = 0.8; glow = 0.0; }
    else if (leaf < 0.0 && e.y > 0.55) { t = q; c = vec3(0.07, 0.17, 0.05) * (0.5 + 1.1 * noise2(e * 13.0)); light = 1.0; glow = 0.0; }
  }
  // Someone behind the desk, and by day a few who come and go.
  for (int i = 0; i < 4; i++) {
    float g = hash11(k * 31.0 + float(i) * 7.7), z = i == 0 ? D - 1.9 : 1.8 + (D - 3.4) * g, q = z / -d.z; if (q > t || (i > 0 && (g > 0.8 || (late > 9.5 && late < 18.0 && i > 1)))) continue;
    float walk = i == 0 ? 0.0 : i == 1 ? 0.0 : 1.0, s = i == 0 ? (k < 0.5 ? -1.0 : 1.0) * W * 0.3 : W * (0.36 * sin(uTime * 0.07 * (0.6 + g) * walk + g * 50.0));
    vec2 e = vec2(AT(z) - s, f.y + d.y * q); float st = walk * 0.13 * sin(uTime * 4.6 + g * 30.0) + 0.09;
    vec4 who = wiFigure(e, fract(g * 13.7 + k), st, 0.0, clamp(-1.6 * d.x / max(-d.z, 0.3), -1.0, 1.0), px * 1.4);
    if (who.a > 0.5) { t = q; light = 0.95; glow = 0.0; c = who.rgb; }
  }
  #undef AT
  float deep = -d.z * t; // daylight dies away from the glass
  c = c * (L * light + day * (0.25 + 1.2 * exp(-deep * 0.4))) + warm * glow * mix(0.35, 0.8, uNight);
  return mix(c, avg, smoothstep(0.2, 0.5, px));
  #endif
}

void facade(in Face f, inout vec3 albedo, inout float rough, inout float metal, inout vec3 emissive, inout vec3 nT) {
  vec2 px = fwidth(f.uv);
  if (f.roof > 0.5) { cwRoof(f, px, albedo, rough); return; }
  if (f.y < 0.02 || (int(vP3.y + 0.5) & 2) != 0) { // foundation, or a blind wall of panels
    vec2 g = vec2(f.uv.x / 1.5, f.y / vP2.w); albedo = mix(vec3(0.34, 0.34, 0.33), f.tint * 0.6, 0.35) * (0.85 + 0.2 * noise2(f.uv * vec2(0.35, 0.12) + f.seed * 40.0)) * (1.0 - 0.35 * max(cwBand(g.x, 0.02, px.x / 1.5), cwBand(g.y, 0.01, px.y / vP2.w))); rough = 0.8; return;
  }

  float h1 = (vP3.x < 9.5 ? 0.5 * hash11(f.seed * 917.3 + 3.1) : 0.4 + 0.6 * hash11(f.seed * 917.3 + 3.1)), h2 = hash11(f.seed * 533.7 + 9.4), h3 = hash11(f.seed * 271.9 + 5.7);
  bool ribbon = h1 < 0.3, fins = h1 > 0.65;
  vec3 v = f.viewT, n = faceToWorld(vec3(0, 0, 1));
  float along = dot(f.world, faceToWorld(vec3(1, 0, 0)));
  vec3 sun = vec3(dot(uSunDir, faceRight()), uSunDir.y, dot(uSunDir, vFN));

  // Tinted glass and frame metal.
  vec3 glassTint = h2 < 0.35 ? vec3(0.72, 0.88, 1.0) : h2 < 0.6 ? vec3(0.74, 0.95, 0.88) : h2 < 0.8 ? vec3(1.0, 0.83, 0.64) : vec3(0.85, 0.88, 0.92);
  glassTint = mix(glassTint, f.tint / max(max(f.tint.r, f.tint.g), max(f.tint.b, 0.05)), 0.35);
  vec3 frameCol = h3 < 0.4 ? vec3(0.50, 0.52, 0.54) : h3 < 0.7 ? vec3(0.07, 0.07, 0.075) : h2 < 0.8 ? vec3(0.27, 0.21, 0.15) : vec3(0.54, 0.54, 0.52);

  bool lobby = f.y < CW_LOBBY;
  float down = f.size.y - f.uv.y;                        // metres below this tier's roof edge
  float bayW = lobby ? 3.0 : 1.5;
  bayW = f.size.x / max(1.0, floor(f.size.x / bayW + 0.5));
  float x = f.uv.x / bayW, fy = (f.y - CW_LOBBY) / CW_FLOOR, fl = floor(fy);
  float fx = px.x / bayW, ff = px.y / CW_FLOOR;
  float fine = (1.0 - smoothstep(0.25, 0.8, max(fx, ff))) * (1.0 - smoothstep(350.0, 900.0, f.dist));

  // Coverage masks.
  float spH = ribbon ? 0.38 : fins ? 0.24 : 0.17;        // spandrel share of a floor
  float sp = lobby ? smoothstep(CW_LOBBY - 1.0 - px.y, CW_LOBBY - 1.0 + px.y, f.y) : cwBand(fy, spH, ff);
  float mw = (ribbon ? 0.05 : 0.07) / bayW;
  float frame = cwBand(x + mw * 0.5, mw, fx);
  frame = max(frame, lobby ? cwBand((f.y - 2.7) / 20.0, 0.004, px.y / 20.0) : max(cwBand(fy + 0.01, 0.02, ff), cwBand(fy - spH + 0.01, 0.02, ff)));
  // An entrance every 25 m or so: a revolving door between two that swing.
  float cellW = f.size.x / max(1.0, floor(f.size.x / 25.0 + 0.5)), dx = (fract(f.uv.x / cellW) - 0.5) * cellW, ax = abs(dx), steel = 0.0;
  if (lobby && f.open > 0.0 && ax < 2.8 && f.y < 2.75) {
    float a = uTime * 0.5 * step(uHour, 21.0) * step(7.0, uHour) + f.seed * 9.0, turn = 0.0;
    for (int i = 0; i < 4; i++) { float s = 1.12 * sin(a + float(i) * 1.5708); turn = max(turn, cwSpan(dx, s - 0.025, s + 0.025, px.x)); }
    float drum = max(max(turn, cwSpan(ax, 1.14, 1.24, px.x)), max(cwSpan(f.y, 0.0, 0.12, px.y), cwSpan(f.y, 1.02, 1.07, px.y)));
    float leafs = max(cwSpan(ax, 2.3, 2.36, px.x), max(max(cwSpan(f.y, 0.0, 0.1, px.y), cwSpan(f.y, 2.3, 2.38, px.y)), cwSpan(ax, 1.36, 1.4, px.x) * cwSpan(f.y, 0.85, 1.35, px.y)));
    frame = max(ax < 1.24 ? drum : ax < 2.36 ? leafs : ax < 2.42 ? 1.0 : frame, cwSpan(f.y, 2.42, 2.7, px.y) * cwSpan(ax, -1.0, 2.42, px.x)); // a deep head over all three
    steel = cwSpan(ax, -1.0, 2.42, px.x) * (1.0 - smoothstep(0.02, 0.2, px.y) * 0.5);
  }
  float side = min(f.uv.x, f.size.x - f.uv.x);
  frame = max(frame, 1.0 - smoothstep(0.28 - px.x, 0.28 + px.x, side));           // corner post
  frame = max(frame, 1.0 - smoothstep(0.8 - px.y, 0.8 + px.y, down));             // parapet
  // Fins stand 0.45 m proud: at a slant their flank hides the glass behind. Never all of it, or the wall would read as blank.
  float fin = 0.0, flank = 0.0, finShade = 1.0;
  if (fins && !lobby) {
    float w = 0.10 / bayW, slope = abs(v.x) / max(-v.z, 0.05), full = 0.45 * slope / bayW, reach = min(full, 0.84 - w), cover = w + reach, X = x + w * 0.5 + (v.x < 0.0 ? reach : 0.0);
    fin = cwBand(X, cover, fx);
    flank = fin * reach / cover;
    // Down the flank it gets darker towards the glass, and the next fin keeps the sun off all but its outer part.
    float u = fract(X) / cover, out_ = clamp((1.0 - (v.x > 0.0 ? u : 1.0 - u)) * cover / max(slope, 0.05) * bayW, 0.0, 0.45), blur = smoothstep(0.3, 1.0, fx), seen = min(0.45, reach * bayW / max(slope, 0.05));
    float deep = mix(out_, 0.5 * seen, blur), lit = bayW * max(sun.z, 0.0) / max(abs(sun.x), 0.05);
    finShade = mix(1.0, 1.0 - 0.55 * smoothstep(0.0, 0.45, deep), flank / max(fin, 1e-3));
    gSun *= 1.0 - flank * (1.0 - mix(1.0 - smoothstep(lit - 0.03, lit + 0.03, out_), clamp(lit / max(seen, 0.02), 0.0, 1.0), blur));
    float joint = cwBand(fy + 0.02, 0.028, ff), floors = cwBand(fy - spH, 0.035, ff); // a dark joint at every slab and a bracket under the sill
    finShade *= (1.0 - 0.6 * joint) * (1.0 - 0.35 * floors);
  }
  // Mechanical floors: a belt on tall towers and the crown, both louvred.
  float nF = floor((f.height - CW_LOBBY) / CW_FLOOR);
  bool mech = !lobby && ((f.height > 90.0 && fl == floor(nF * (0.45 + 0.15 * h3))) || (f.top > 0.5 && f.height > 55.0 && down < 5.0));
  if (mech) {
    float slat = cwBand(f.y / 0.32, 0.45, px.y / 0.32);
    albedo = mix(frameCol * 0.6 + 0.03, vec3(0.02), slat * 0.8);
    albedo = mix(albedo, frameCol * finShade, max(frame, fin));
    nT = normalize(vec3(-sign(v.x) * flank, 0.0, 1.0 - 0.7 * flank));
    rough = 0.6;
    return;
  }

  float open = (1.0 - frame) * (1.0 - fin), glass = open * (1.0 - sp);
  vec2 pane = vec2(floor(x), lobby ? -1.0 : fl * 2.0 + step(spH, fract(fy)));
  // Each pane sits a hair off true, and bows slightly.
  vec2 tilt = (hash22(pane + floor(f.seed * 400.0)) - 0.5) * vec2(0.022, 0.016) + (fract(vec2(x, fy)) - 0.5) * 0.008;
  // Rain and frost, in metres on this pane.
  vec2 pm = vec2(fract(x) * bayW, lobby ? f.y : (fract(fy) - spH) * CW_FLOOR), psz = vec2(bayW, lobby ? CW_LOBBY - 1.0 : CW_FLOOR * (1.0 - spH));
  float pid = hash21(pane + floor(f.seed * 400.0)), frost = glass > 0.01 ? (lobby ? 0.5 * paneFrost(vec2(f.uv.x + 50.0, f.y), vec2(1e4, 1e3), 0.4) : paneFrost(pm, psz, pid)) * fine : 0.0; // a heated lobby keeps its glass clear but for the foot
  vec3 wet = vec3(0.0);
  #ifdef CLOSE
  if (glass > 0.01) wet = paneWater(pm, pid, px.y);
  if (px.y < 0.03) tilt += noiseSlope2(pm * 1.3 + pid * 60.0).yz * 0.005; // rollers leave float glass a little wavy
  #endif
  vec3 gN = normalize(vec3(tilt * fine + wet.xy * 0.35, 1.0)), into = normalize(v + vec3(-wet.xy * 0.45, 0.0));
  into.z = min(into.z, -1e-3);

  float r0 = ribbon ? 0.14 : fins ? 0.18 : 0.26, fres = r0 + (1.0 - r0) * pow(1.0 - abs(dot(v, gN)), 5.0);
  if (lobby) fres *= 0.6;
  vec3 r = reflect(v, gN);
  float shiny = glass + open * sp * (lobby ? 0.1 : ribbon ? 0.12 : 0.55); // spandrel glass reflects too, over an opaque back
  if (shiny > 0.01) {
    vec3 mirror = vec3(0.0);
    #ifdef CLOSE
    for (int i = 0; i < 2; i++) // double glazing: a fainter, shifted copy
      mirror += (i == 0 ? 0.68 : 0.32) * cityReflect(f, i == 0 ? r : reflect(v, normalize(vec3(tilt * fine + vec2(0.005, 0.009), 1.0))), along + (i == 0 ? 0.0 : 0.06 * v.x / max(-v.z, 0.2)));
    #else
    mirror = cityReflect(f, r, along);
    #endif
    emissive += mirror * (1.0 - 0.7 * frost) * mix(glassTint, vec3(1.0), 0.35 + 0.65 * fres) * fres * shiny;
  }

  if (glass > 0.01) {
    vec3 room;
    if (lobby) room = cwLobby(f, into, cellW);
    else {
      // Offices light by whole floor or by tenant: windowInterior picks lit from the cell, so panes of one tenant share a cell.
      float hf = hash21(vec2(fl, f.seed * 700.0 + 1.0)), lit;
      float bays = 3.0, room3 = floor(x / bays);
      float unit = hf < 0.4 ? 0.0 : 1.0 + floor((room3 + floor(hf * 37.0)) / (hf < 0.75 ? 4.0 : 2.0)) + FACE_ID;
      vec2 p = vec2(fract(x / bays), clamp((fract(fy) - spH) / (1.0 - spH), 0.0, 1.0));
      room = windowInterior(p, vec2(unit, fl), vec2(bays * bayW, CW_FLOOR * (1.0 - spH)), into, f.seed, f.dist, lit);
    }
    emissive += room * mix(vec3(1.0), glassTint, lobby ? 0.2 : 0.5) * (1.0 - fres) * glass * (1.0 - 0.75 * frost);
  }

  vec3 spCol = lobby ? frameCol : ribbon ? mix(f.tint, vec3(0.55, 0.54, 0.5), 0.5) : glassTint * f.tint * 0.3;
  albedo = mix(glassTint * 0.025, spCol, sp);
  albedo = mix(albedo, vec3(0.7, 0.75, 0.82), frost * glass);
  albedo = mix(albedo, frameCol * mix(1.0, finShade, fin), max(frame, fin));
  if (lobby) albedo = mix(albedo, mix(frameCol, vec3(0.2, 0.195, 0.185), 0.6), steel * frame);
  rough = mix(ribbon ? mix(0.12, 0.6, sp) : 0.12, 0.42, max(frame, fin));
  rough = mix(max(rough, 0.3), rough, fine);             // far glints widen, so they do not sparkle
  nT = normalize(mix(gN, vec3(-sign(v.x), 0.0, 0.25), flank));
}`; // see tileMaterials in facade.js
