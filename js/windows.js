// Interior mapping: near windows trace the view ray into a furnished virtual room (metres, x right, y up, room at z < 0).
// Punched windows (limestone.js) share a room across 1 to 3 neighbours. Curtain walls pass panes 3 m or wider: those floors are
// either one open office behind the whole wall or a row of private offices. Shops and doors use cells below row -1.
// Uses vFUv, vFSize, vFN, vFWorld, gPx, uDetail and faceRight() from facade.js.
// A shop's name is a word of facade.js and one of these: [word, what it sells, a detail, 1 if it comes before the word], see TRADE below.
export const TRADES = [['Hardware', 0], ['Pharmacy', 0], ['Grocery', 0], ['Tea', 0], ['Stationers', 0], ['Locksmith', 0], ['Apothecary', 0], ['Spices', 0], ['Wines', 0], ['Candles', 0], ['Paints', 0], ['Soaps', 0], ['Chocolates', 0],
  ['Books', 1], ['Bookshop', 1], ['Used Books', 1], ['Maps', 1], ['Comics', 1], ['Florist', 2], ['Flowers', 2], ['Garden', 2], ['Plants', 2], ['Bouquets', 2],
  ['Deli', 3, 1], ['Bakery', 3], ['Fish', 3, 2], ['Cheese', 3], ['Greengrocer', 3, 1], ['Pastry', 3], ['Bagels', 3], ['Butcher', 3], ['Juice', 3, 1], ['Pies', 3], ['Oysters', 3, 2], ['Noodles', 4], ['Pizza', 4, 4], ['Grill', 4, 5], ['Bar', 4], ['Kitchen', 4], ['Diner', 4], ['Tavern', 4], ['Dumplings', 4], ['Soup', 4], ['Tacos', 4, 5], ['Coffee', 4], ['Café', 4, 0, 1], ['Bistro', 4, 0, 1], ['Taverna', 4, 5, 1], ['Trattoria', 4, 4, 1],
  ['Cookware', 5], ['Pottery', 5], ['Glassware', 5], ['Enamel', 5], ['Shoes', 6], ['Cobbler', 6], ['Boots', 6], ['Tailors', 7], ['Hats', 7], ['Shirts', 7], ['Boutique', 7, 0, 1], ['Vintage', 7], ['Knitwear', 7], ['Coats', 7], ['Toys', 8], ['Games', 8], ['Puppets', 8], ['Models', 8], ['Cycles', 9], ['Bikes', 9], ['Repairs', 9],
  ['Records', 10, 3], ['Frames', 10], ['Prints', 10], ['Gallery', 10], ['Atelier', 10, 0, 1], ['Antiques', 10], ['Laundry', 11], ['Cleaners', 11], ['Washhouse', 11], ['Lighting', 12], ['Lamps', 12], ['Lanterns', 12],
  ['Barber', 13], ['Hair', 13], ['Salon', 13, 0, 1], ['Shaves', 13], ['Baskets', 14], ['Furniture', 14], ['Chairs', 14], ['Joinery', 14]];

export const WINDOWS_GLSL = `
const float WI_NEAR = 70.0, WI_FAR = 150.0; // full detail before NEAR, flat colour after FAR
const int WI_N = 7;

float wiRect(vec2 q, vec2 c, vec2 r) { vec2 e = abs(q - c); return step(e.x, r.x) * step(e.y, r.y); }

// What shops sell: 0 boxes and bottles, 1 books, 2 flowers, 3 food counter, 4 tables and bar, 5 pans and plates, 6 shoes,
// 7 clothes, 8 toys, 9 bicycles, 10 pictures and records, 11 laundry, 12 lamps, 13 barber, 14 baskets and chairs. gMore: 1 fruit, 2 fish, 3 records, 4 brick oven, 5 grill
const int TRADE[${TRADES.length}] = int[](${TRADES.map(([, t, more = 0]) => t + 16 * more)});
// Mean brightness of a traced shop below its ceiling, by what it sells, measured over many shops, doors and angles; see flatCol.
const float SHELF[15] = float[](0.2, 0.17, 0.205, 0.39, 0.355, 0.215, 0.19, 0.325, 0.2, 0.19, 0.205, 0.38, 0.58, 0.4, 0.19);
int gShop = 0, gMore = 0; float gDoor = 0.0; // limestone.js sets gShop and gDoor before it asks for a shop: which trade, and metres from its middle to its door
float wiSeg(vec2 p, vec2 a, vec2 b) { p -= a; b -= a; return length(p - b * clamp(dot(p, b) / dot(b, b), 0.0, 1.0)); }
// A person behind glass, flat, facing the street. c: metres from between the feet; st: half the stride; job 1: an apron, hands at work in front;
// look: -1..1, where the head is turned; px: metres a pixel covers. rgb, and 1 where there is somebody.
vec4 wiFigure(vec2 c, float id, float st, float job, float look, float px) {
  if (abs(c.x) > 0.4 || c.y > 1.82 || c.y < 0.0) return vec4(0.0);
  float s = c.x < 0.0 ? -1.0 : 1.0, ax = abs(c.x), a = fract(id * 9.73), b = fract(id * 23.1), g = fract(id * 41.7), slim = step(0.5, fract(id * 5.3)), near = 1.0 - smoothstep(0.006, 0.02, px), wide = 0.155 + 0.05 * g * (1.0 - 0.5 * slim);
  vec3 skin = a < 0.3 ? vec3(0.58, 0.38, 0.28) : a < 0.5 ? vec3(0.46, 0.28, 0.18) : a < 0.75 ? vec3(0.27, 0.15, 0.09) : vec3(0.13, 0.07, 0.045), hair = b < 0.45 ? vec3(0.02, 0.016, 0.014) : b < 0.7 ? vec3(0.07, 0.036, 0.018) : b < 0.85 ? vec3(0.2, 0.11, 0.05) : vec3(0.38, 0.37, 0.35);
  vec3 top = mix(vec3(0.06, 0.07, 0.1), 0.27 + 0.17 * cos(6.283 * (g * 5.0 + vec3(0.0, 0.33, 0.67))), step(0.35, fract(id * 17.9))), legs = g < 0.5 ? vec3(0.035, 0.05, 0.1) : vec3(0.05, 0.045, 0.042);
  // Head: a jaw that narrows, ears, hair short or to the shoulders.
  vec2 h = c - vec2(0.0, 1.61); float f = h.x - 0.024 * look, jaw = 1.0 + 1.6 * max(-h.y - 0.02, 0.0), face = length(vec2(h.x * jaw / 0.079, h.y / 0.116));
  float mane = length(vec2(h.x / 0.094, (h.y - 0.022) / 0.118)), line = 0.052 - 1.6 * f * f - 0.012 * sin(f * 90.0 + id * 30.0) * near;
  bool front = face < 1.0 && h.y < line && abs(f) < 0.076;
  if (front) {
    vec2 e = vec2(abs(f) - 0.03, h.y - 0.008); float lid = step(0.97, fract(uTime * 0.23 + id * 7.0)), soft = 0.6 * px;
    skin *= 1.0 - 0.3 * smoothstep(0.55, 1.0, face) - 0.25 * exp(-dot(e, e) * 2200.0) - 0.22 * near * smoothstep(0.012 + soft, 0.004, abs(f - 0.006 * look - 0.004)) * smoothstep(0.012, 0.0, abs(h.y + 0.026)); // turned away at the edge, eye sockets, under the nose
    skin = mix(skin, vec3(0.03, 0.02, 0.016), near * (1.0 - 0.7 * lid) * (1.0 - smoothstep(0.7, 1.5, length((e - vec2(0.004 * look * s, 0.0)) / vec2(0.0095, 0.0062))))); // eyes
    skin = mix(skin, hair, 0.8 * near * step(abs(e.x), 0.017) * smoothstep(0.004 + soft, 0.002, abs(e.y - 0.023 + 0.15 * abs(e.x)))); // brows
    skin = mix(skin, skin * vec3(0.8, 0.42, 0.4), near * (1.0 - smoothstep(0.7, 1.4, length(vec2(f, h.y + 0.055 - 2.5 * f * f) / vec2(0.022, 0.0065))))); // mouth
    return vec4(skin, 1.0);
  }
  if (mane < 1.0 && h.y > -0.03 || slim > 0.5 && g > 0.3 && ax < 0.092 && h.y < 0.03 && h.y > -0.17) return vec4(hair * (0.8 + 0.5 * near * noise2(vec2(h.x * 260.0, h.y * 30.0))), 1.0);
  if (face < 1.0 || length((vec2(ax, h.y) - vec2(0.08, -0.004)) / vec2(0.012, 0.026)) < 1.0) return vec4(skin * 0.75, 1.0); // ears
  // Arms: at the sides and swinging, or both hands busy in front.
  float swing = (st - 0.09) * s; vec2 q = vec2(ax, c.y), el = vec2(wide + 0.055, 1.12), ha = mix(vec2(wide + 0.05 + 0.3 * swing, 0.87), vec2(0.075 + 0.035 * sin(uTime * 2.1 + id * 20.0 + s), 1.03 + 0.02 * s * sin(uTime * 2.1 + id * 20.0)), job);
  float hand = min(length((q - ha) / vec2(0.032, 0.044)), length((q - ha - vec2(-0.026, 0.018)) / vec2(0.012, 0.024))), fore = wiSeg(q, el, ha) - 0.036, up = wiSeg(q, vec2(wide - 0.015, 1.375), el) - 0.048; // a palm and a thumb
  if (hand < 1.0) return vec4(skin * 0.9, 1.0);
  if (fore < 0.0) return vec4((b > 0.6 ? skin : top) * (0.72 - 7.0 * fore), 1.0);
  if (up < 0.0) return vec4(top * (0.68 - 6.0 * up), 1.0);
  if (ax < 0.046 && c.y > 1.4 && c.y < 1.56) return vec4(skin * 0.62, 1.0); // neck, in the shade of the chin
  float w = c.y > 1.36 ? wide - 1.5 * (c.y - 1.36) * step(0.05, ax) * 0.8 : wide - 0.028 * (1.0 + slim) * exp(-pow((c.y - 1.12) / 0.14, 2.0)), round_ = 1.0 - 0.4 * pow(min(ax / w, 1.0), 2.0);
  if (c.y > 0.92 && c.y < 1.46 - 0.35 * max(ax - 0.05, 0.0) && ax < w) {
    vec3 C = c.y > 1.4 && ax < 0.05 ? top * 0.6 : top; if (c.y < 0.96) C = vec3(0.03, 0.02, 0.015);
    if (job > 0.5 && c.y < 1.33 && (ax < 0.11 || c.y < 1.0)) C = mix(vec3(0.55, 0.53, 0.48), vec3(0.05, 0.09, 0.07), step(0.45, b)); else if (job < 0.5) C *= 1.0 - 0.4 * near * smoothstep(0.004 + px, 0.003, ax);
    return vec4(C * round_, 1.0);
  }
  if (job > 0.5 && c.y > 0.55 && c.y <= 0.92 && ax < w + 0.02) return vec4(mix(vec3(0.55, 0.53, 0.48), vec3(0.05, 0.09, 0.07), step(0.45, b)) * round_ * 0.92, 1.0);
  float k = clamp(c.y / 0.92, 0.0, 1.0), lx = ax - mix(st, 0.082, k), lw = mix(0.05, 0.088, k); // legs, then shoes
  if (c.y < 0.075 && length(vec2(lx - 0.012, max(c.y - 0.03, 0.0) * 1.4)) < 0.062) return vec4(g < 0.7 ? vec3(0.02) : vec3(0.45), 1.0);
  if (c.y >= 0.06 && c.y <= 0.92 && abs(lx) < lw) return vec4(legs * (1.0 - 0.45 * pow(lx / lw, 2.0)), 1.0);
  return vec4(0.0);
}
// One article seen from the front. p: metres from the middle of its foot, h: 0..1 picks a variant. rgb, and a: 0 nothing, 1 solid, 2 it shines.
vec4 wiWare(int k, vec2 p, float h) {
  float x = abs(p.x), y = p.y, a = 0.0, h2 = fract(h * 17.0);
  vec3 c = mix(vec3(0.42), 0.42 + 0.36 * cos(6.283 * (h * 7.0 + vec3(0.0, 0.33, 0.67))), 0.7);
  if (y < 0.0) return vec4(0.0);
  if (k == 2) { // zinc bucket, stems, a head of blooms
    float d = length((p - vec2(0.0, 0.33)) * vec2(0.85, 1.0)); vec2 g = p / 0.045, id = floor(g + 0.5 * vec2(mod(floor(g.y), 2.0), 0.0));
    if (y < 0.17 && x < 0.075 + 0.16 * y) return vec4(vec3(0.4, 0.42, 0.43) * (0.7 + 0.5 * step(0.15, y)), 1.0);
    if (d < 0.12 + 0.03 * sin(atan(p.x, y - 0.33) * 7.0 + h * 20.0)) return vec4(hash21(id + h * 50.0) < 0.62 ? mix(c, vec3(0.8, 0.5, 0.45), 0.35) * 1.35 : vec3(0.1, 0.26, 0.07), 1.0);
    return vec4(0.09, 0.22, 0.06, step(x, 0.05) * step(y, 0.3));
  }
  if (k == 3 || k == 4) { // a dish heaped with loaves, fruit or fish; in restaurants a bottle now and then
    if (k == 4 && h > 0.35) return vec4(h2 > 0.5 ? vec3(0.07, 0.16, 0.07) : vec3(0.3, 0.12, 0.05), step(x, mix(0.036, 0.013, smoothstep(0.17, 0.21, y))) * step(y, 0.29) * step(0.75, h));
    vec3 food = gMore == 2 ? vec3(0.45, 0.52, 0.56) : gMore == 1 ? c * 1.1 : mix(vec3(0.5, 0.27, 0.1), vec3(0.62, 0.43, 0.2), h2);
    float n = abs(fract(p.x / 0.09) - 0.5) * 2.0; a = step(x, 0.17) * step(y, 0.06 + (0.1 + 0.05 * h2 - 2.5 * p.x * p.x) * (1.0 - 0.35 * n * n));
    return vec4(y < 0.03 ? vec3(0.7) : food * (1.1 - 0.5 * n * n), a * step(0.12, h));
  }
  if (k == 5) {
    if (h < 0.4) { float d = length(p - vec2(0.0, 0.14)); return vec4(d > 0.095 && d < 0.115 ? c : vec3(0.75), step(d, 0.14)); }              // plate on edge
    if (h < 0.7) return vec4(vec3(0.6, 0.29, 0.15) * (0.7 + 3.0 * y), max(step(x, 0.11) * step(y, 0.09), step(abs(y - 0.075), 0.011) * step(x, 0.24) * step(0.0, p.x))); // copper pan
    return vec4(c * (0.8 + 1.5 * y), max(step(x, 0.11) * step(y, 0.16), max(step(x, 0.13) * step(abs(y - 0.13), 0.012), step(length(p - vec2(0.0, 0.18)), 0.024))));
  }
  if (k == 6) { // a shoe on a low stand
    float foot = h2 < 0.5 ? 0.02 : 0.13, u = y - foot, top = p.x < -0.02 ? (h > 0.75 ? 0.17 : 0.085) : 0.085 - 0.42 * (p.x + 0.02) * step(0.0, p.x + 0.02) * 1.1;
    vec3 leather = h < 0.4 ? vec3(0.07, 0.06, 0.06) : h < 0.75 ? vec3(0.3, 0.15, 0.07) : c;
    if (u > 0.0 && u < max(top, 0.03) && x < 0.13) return vec4(u < 0.014 ? vec3(0.03) : leather * (0.8 + 5.0 * u), 1.0);
    return vec4(vec3(0.6), max(step(x, 0.13) * step(abs(y - foot + 0.006), 0.006), step(x, 0.01) * step(y, foot)));
  }
  if (k == 7) { // a dressmaker's bust
    float w = 0.125 * (0.72 + 0.28 * cos((y - 0.42) * 17.0)); a = max(step(0.13, y) * step(y, 0.48) * step(x, w), max(step(x, 0.012) * step(y, 0.56), step(x, 0.09) * step(y, 0.015)));
    return vec4(y < 0.13 || y > 0.48 ? vec3(0.2, 0.13, 0.08) : mix(vec3(0.16 + 0.4 * h2), c, 0.45) * (1.0 - 0.3 * step(x, 0.006)), a);
  }
  if (k == 8) { // ball, bear, or blocks
    if (h < 0.33) { vec2 q = p - vec2(0.0, 0.1); return vec4(sin(atan(q.x, q.y) * 3.0) > 0.0 ? c * 1.3 : vec3(0.75), step(length(q), 0.1)); }
    if (h < 0.7) { float d = min(min(length(p - vec2(0.0, 0.09)) - 0.085, length(p - vec2(0.0, 0.22)) - 0.062), min(length(vec2(x - 0.05, y - 0.275)) - 0.024, length(vec2(x - 0.085, y - 0.1)) - 0.032)); return vec4(mix(vec3(0.36, 0.22, 0.12), vec3(0.6, 0.5, 0.38), h2) * (length(vec2(x - 0.022, y - 0.235)) < 0.009 ? 0.1 : 1.0), step(d, 0.0)); }
    float r = floor(y / 0.085); return vec4(0.4 + 0.35 * cos(6.283 * (fract(h * 9.0 + r * 0.37) + vec3(0.0, 0.33, 0.67))), step(abs(p.x - 0.02 * sin(r * 5.0 + h * 9.0)), 0.043) * step(r, 2.5));
  }
  if (k == 9) { // a whole bicycle, 1.5 m long
    vec2 L = vec2(-0.5, 0.33), Q = vec2(0.5, 0.33), B = vec2(-0.05, 0.3), S = vec2(-0.2, 0.82), H = vec2(0.36, 0.86);
    float tyre = min(abs(length(p - L) - 0.31), abs(length(p - Q) - 0.31)) - 0.018, frame = min(min(min(wiSeg(p, L, B), wiSeg(p, L, S)), min(wiSeg(p, B, S), wiSeg(p, B, H))), min(wiSeg(p, S + vec2(0.02, -0.06), H), wiSeg(p, Q, H + vec2(-0.02, 0.1)))) - 0.014;
    float seat = min(wiSeg(p, S + vec2(-0.09, 0.07), S + vec2(0.08, 0.07)), wiSeg(p, H + vec2(-0.02, 0.1), H + vec2(0.1, 0.09))) - 0.018;
    return vec4(frame < 0.0 ? c : vec3(0.05), step(min(min(tyre, frame), seat), 0.0));
  }
  if (k == 10) { // framed pictures; sleeves in the record shop
    float w = 0.1 + 0.05 * h2, t = 0.2 + 0.12 * fract(h * 5.0); if (x > w || y > t) return vec4(0.0);
    vec2 e = vec2(w - x, min(y, t - y)); float disc = length(p - vec2(0.03 * h2, t * 0.55));
    return vec4(min(e.x, e.y) < 0.014 ? (gMore == 3 ? c : mix(vec3(0.05), vec3(0.42, 0.29, 0.13), step(0.5, h2))) : disc < 0.05 ? c.brg * 1.3 : y < t * (0.35 + 0.5 * p.x) ? c * 0.6 : mix(c, vec3(0.65), 0.5), 1.0);
  }
  if (k == 12) { // table lamp, burning
    if (y > 0.2 && y < 0.36 && x < 0.13 - 0.35 * (y - 0.2)) return vec4(mix(vec3(1.0, 0.8, 0.52), c * 1.6, 0.35), 2.0);
    return vec4(mix(c, vec3(0.45, 0.33, 0.14), 0.5), max(step(x, 0.014) * step(y, 0.2), step(length(vec2(x, y - 0.07)), 0.05 + 0.02 * h2)));
  }
  if (k == 14) { // wicker basket with a hoop handle
    vec2 g = p / vec2(0.03, 0.018); a = step(y, 0.17) * step(x, 0.1 + 0.2 * y); float hoop = step(abs(length(p - vec2(0.0, 0.17)) - 0.12), 0.009) * step(0.17, y);
    return vec4(mix(vec3(0.3, 0.17, 0.08), vec3(0.58, 0.42, 0.22), h2) * (mod(floor(g.x) + floor(g.y), 2.0) < 0.5 ? 0.7 : 1.05), max(a, hoop));
  }
  if (k == 11 || k == 13) h *= 0.6; // a few bottles
  if (h < 0.5) return vec4(y > 0.05 && y < 0.12 ? vec3(0.72) : c * (k == 0 ? 0.9 : 0.6), step(x, mix(0.036, 0.014, smoothstep(0.15, 0.18, y))) * step(y, 0.16 + 0.08 * h2));
  return vec4(abs(y - 0.07) < 0.02 ? vec3(0.75) : c, step(x, 0.05 + 0.05 * h2) * step(y, 0.12 + 0.14 * fract(h * 5.0)));
}

vec3 windowInterior(vec2 p, vec2 cell, vec2 sizeM, vec3 viewT, float seed, float dist, out float lit) {
  vec2 sd = vec2(seed * 917.0, seed * 331.0);
  float bld = hash21(sd + 3.1);
  bool shop = cell.y < -1.5, hall = cell.y < -8.5, wide = sizeM.x >= 3.0 && !shop, work = wide || shop || bld > 0.82, open = false;

  // Which windows share a room. at: x of this pane's centre in the room; W: room width; pitch: window spacing.
  float W = sizeM.x + (shop ? 0.1 : 1.4), at = W * 0.5, pitch = W;
  vec2 id = cell;
  int sells = shop && !hall ? TRADE[gShop] % 16 : -1; gMore = shop ? TRADE[gShop] / 16 : 0;
  if (hall) { W = 5.6; at = 2.8; } // the lobby of a block of flats, behind its street door
  if (wide) {
    open = hash21(vec2(cell.y, 8.0) + sd) < 0.55;
    pitch = sizeM.x;
    if (open) { W = vFSize.x; at = vFUv.x + (0.5 - p.x) * sizeM.x; id = vec2(0.0, cell.y); }
    else { W = sizeM.x; at = W * 0.5; id = vec2(floor(vFUv.x / sizeM.x) + FACE_ID, cell.y); }
  } else if (!shop) {
    #ifdef TILE
    pitch = gPitch;
    #else
    float run = max(vFSize.x - 1.6, 1.0), bay = sizeM.x > 1.4 ? 3.2 : 2.9; // window grid of limestone.js
    pitch = run / max(floor(run / bay), 1.0);
    #endif
    float trio = floor(cell.x / 3.0), k = cell.x - trio * 3.0, u = hash21(vec2(trio, cell.y) + sd + 61.0), first = k, len = 1.0;
    if (u < 0.25) { first = 0.0; len = 3.0; }
    else if (u < 0.5) { if (k < 1.5) { first = 0.0; len = 2.0; } }
    else if (u < 0.8) { if (k > 0.5) { first = 1.0; len = 2.0; } }
    W = len * pitch; at = (k - first + 0.5) * pitch; id = vec2(trio * 3.0 + first, cell.y);
  }
  float office = work ? 1.0 : 0.0;
  vec2 h1 = hash22(id + sd), h2 = hash22(id + sd + 19.7), hl = hash22((wide ? cell : id) + sd + 5.3); // hl picks the light: cells are tenants on glass

  // Which rooms are lit, and when: lamps come on one by one as uNight rises. Office floors lean lit or dark together.
  float share = 0.38 + 0.18 * fract(bld * 13.7);
  float eve = mod(uHour + 12.0, 24.0); // hours since noon
  if (work && !shop) share = (0.56 - 0.17 * smoothstep(8.4, 9.2, eve) - 0.16 * smoothstep(12.0, 13.5, eve)) * (0.35 + 1.3 * hash21(vec2(floor(cell.y / 3.0), 5.0) + sd)); // floors go dark in groups of three as the evening wears on
  if (shop) share = hall ? 1.0 : 0.9; // the rest have closed for the night
  float chosen = step(hl.x, share), on = chosen * smoothstep(0.0, 0.14, uNight - 0.06 - 0.55 * hl.y);
  float tv = (1.0 - office) * (1.0 - chosen) * step(0.86, h1.y) * smoothstep(0.35, 0.7, uNight);
  // Too far to resolve single rooms: ease towards the building's average so the skyline does not crawl.
  // The same as soon as a room is a pixel or two wide or high, which happens much nearer on walls seen at a slant.
  float blur = max(0.75 * smoothstep(700.0, 1800.0, dist), 0.9 * smoothstep(0.35, 1.1, max(gPx.x / (wide ? sizeM.x * 2.0 : W), gPx.y / 3.6)));
  on = mix(on, share * smoothstep(0.06, 0.75, uNight), blur);
  float trading = 1.0;
  if (sells >= 0) { // opening hours; bars and restaurants shut last. After that one light is left on at the back
    float late = eve, shut = 9.0 + (sells == 4 ? 2.5 : 0.0) + 2.0 * h1.x; // hours since noon
    on = max(on, 0.55 * smoothstep(0.0, 0.3, uNight)); trading = 1.0 - smoothstep(shut, shut + 0.05, late) * (1.0 - smoothstep(19.0, 19.1, late - h1.y)); on *= mix(0.035, 1.0, trading);
  }
  tv *= 1.0 - blur;
  lit = max(on, tv * 0.35);
  float dim = wide ? mix(step(hash21(vec2(cell.y, 12.0) + sd), 0.35), 0.35, blur) * 0.16 * smoothstep(0.1, 0.6, uNight) : 0.0; // floors down to their safety lights
  float burn = sells >= 0 ? max(on, 0.25 * trading) : max(max(on, dim), 0.2 * office * mix(chosen, share, blur)); // some offices keep the lights on by day

  vec3 lamp = mix(mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.72, 0.42), h2.y),
                  mix(vec3(1.0, 0.64, 0.34), vec3(1.0, 0.92, 0.8), clamp(0.7 * hash21(vec2(floor(cell.y / 2.0), 21.0) + sd) + 0.8 * h2.y - 0.25 + 0.3 * (bld - 0.5), 0.0, 1.0)), office); // 2700 to 4000 K, by floor and by room
  if (work) lamp *= shop ? 0.78 : 0.62; // under the bloom threshold: a room should show, not glare
  if (sells < 0 && fract(h2.y * 9.0 + hl.y * 5.0) < 0.13) lamp = mix(lamp, vec3(0.72, 0.86, 1.0) * lamp.r, 0.8); // here and there a cold tube or a bluish bulb
  lamp *= (0.5 + 2.1 * hl.y * hl.y) * burn; // most rooms are dim, a few are bright enough to glow
  if (sells == 4) lamp *= vec3(0.78, 0.5, 0.26); // candle and tungsten
  else if (sells == 0 || sells == 11 || sells == 13) lamp *= vec3(0.9, 1.0, 1.06);
  else if (sells >= 0) lamp *= mix(vec3(1.0, 0.76, 0.5), vec3(1.0, 0.93, 0.82), hl.x);
  float drift = uTime * 0.21 + h2.x * 40.0;
  vec3 tvCol = mix(vec3(0.16, 0.3, 0.75), vec3(0.42, 0.36, 0.62), 0.5 + 0.5 * sin(drift)) * (0.8 + 0.2 * sin(drift * 1.7)) * tv;
  // Daylight at the glass: sky with much of its blue lost to the street opposite, plus sun bounced off it.
  vec3 day = 0.5 * (uSkyColor + uHorizonColor);
  day = mix(day, vec3(dot(day, vec3(0.3, 0.5, 0.2))), 0.6) + uSunColor * 0.05;
  day += vec3(0.075, 0.062, 0.055) * uNight * mix(0.4, 1.0, office); // the lit city keeps dark rooms from going black
  day *= 1.0 - 0.45 * uGolden; // low sun: unlit rooms fall behind the lit ones

  // Painted walls: cream, clay, sage, blue-grey; offices nearly white.
  float wp = fract(h1.y * 7.0);
  vec3 wall = wp < 0.3 ? vec3(0.72, 0.65, 0.53) : wp < 0.55 ? vec3(0.7, 0.69, 0.65) : wp < 0.7 ? vec3(0.54, 0.59, 0.48) : wp < 0.85 ? vec3(0.5, 0.57, 0.62) : vec3(0.66, 0.49, 0.38);
  wall = mix(wall, vec3(0.65, 0.65, 0.63), office * 0.55);

  // Four in five windows are open: blinds stacked at the top, curtains tied at the sides. The rest hang at mixed heights.
  vec2 hp = hash22(vec2(cell.x + (wide ? floor(p.x * 3.0) + 3.0 * floor(vFUv.x / sizeM.x) : 0.0), cell.y) + sd + 43.3);
  float drape = (1.0 - office) * step(0.5, hp.y), u = fract(hp.x * 13.0);
  float drop = drape > 0.5 ? 0.0 : hp.x < 0.8 - 0.2 * office ? 0.02 + 0.07 * u : hp.x < 0.97 - 0.05 * office ? 0.15 + 0.6 * u : 1.0;
  float side = drape * (hp.x < 0.8 ? 0.06 + 0.07 * u : 0.12 + 0.16 * u);
  if (hp.x > 0.8) side = mix(side, drape * 0.5, smoothstep(0.45, 0.8, uNight)); // drawn for the night
  if (shop) drop = side = 0.0;
  vec3 cloth = mix(vec3(0.72, 0.69, 0.62), mix(vec3(0.62, 0.45, 0.36), vec3(0.5, 0.56, 0.58), u), drape * 0.6);
  vec3 clothCol = cloth * (lamp * 0.42 + tvCol * 0.25 + day * 0.42);

  // Average of the traced rooms, measured, so the two views match. Looking up shows ceiling, looking down shows floor.
  float up = clamp(viewT.y / max(-viewT.z, 0.25), -1.5, 0.9);
  vec3 flatCol = wall * ((lamp * mix(0.5, 0.95, office) + tvCol * 0.36) * exp(up * (up > 0.0 ? mix(1.15, 0.6, office) : 0.45)) + day * mix(0.44, 0.36, office) * (1.0 + 0.2 * up));
  // Looking down into a sunny office shows the bright strip of floor and desks by the glass.
  vec3 sun = vec3(dot(uSunDir, faceRight()), uSunDir.y, dot(uSunDir, vFN));
  float sunny = 0.42 * (1.0 - 0.8 * uCloud) * smoothstep(0.02, 0.1, uSunDir.y) * smoothstep(4.0, 45.0, FACE_Y);
  if (wide) flatCol += uSunColor * wall * sunny * smoothstep(0.05, 0.3, sun.z) * max(-up, 0.0) * 0.16;
  if (sells >= 0) { // goods in shade below, the lit ceiling above; see SHELF
    float low = SHELF[sells], top = smoothstep(0.52, 0.72, p.y + 1.1 * up), rise = clamp((p.y - 0.66) * 3.0, 0.0, 1.0), run = p.x * sizeM.x;
    vec2 g = vec2(run / 0.5 + 9.0 * h1.x, (p.y * sizeM.y - 0.12) / 0.33); g.x += 0.37 * floor(g.y); // rows of articles, half a metre of each; the rows last longer, as a slant does not squeeze them
    float rows = low < 0.3 ? 1.0 - smoothstep(0.1, 0.3, gPx.y) : 0.0, wares = 1.0 - smoothstep(0.12, 0.4, max(gPx.x, gPx.y));
    vec3 tone = (1.0 + 0.18 * wares * cos(6.283 * (7.0 * hash21(floor(g) + sd) + vec3(0.0, 0.33, 0.67)))) * (1.0 + rows * (smoothstep(0.0, 0.35, abs(fract(g.y) - 0.5) + 0.02) * -0.5 + 0.345)) * mix(vec3(1.1, 1.0, 0.86), vec3(1.0), smoothstep(0.2, 0.4, low));
    flatCol = lamp * mix(low * tone, vec3(0.53 + 0.28 * rise), top) + day * mix((0.1 + 0.45 * low) * tone, vec3(0.33 - 0.08 * rise), top);
  }
  // Cross-fade to that average with distance, and sooner where a slanting wall squeezes the room into a few pixels.
  float detail = uDetail < 0.5 ? 1.0 - smoothstep(25.0, 60.0, dist) : (1.0 - smoothstep(WI_NEAR, WI_FAR, dist)) * (1.0 - smoothstep(0.08, 0.28, max(gPx.x, gPx.y)));
  if (sells >= 0) detail = 1.0 - smoothstep(uDetail < 0.5 ? 0.03 : 0.06, uDetail < 0.5 ? 0.08 : 0.2, max(gPx.x, gPx.y)); // goods are small: what counts is how much of them one pixel covers
  flatCol = mix(flatCol, clothCol, max(drop, 2.0 * side));
  #ifdef SKYLINE
  return flatCol;
  #else
  if (detail <= 0.0) return flatCol;

  // Blinds and curtains hang 10 cm behind the glass.
  vec3 d = vec3(viewT.xy, min(viewT.z, -0.05));
  d.xy += vec2(lessThan(abs(d.xy), vec2(1e-4))) * 2e-4;
  float fine = 1.0 - smoothstep(0.015, 0.045, max(gPx.x, gPx.y)), blend = smoothstep(0.06, 0.17, max(gPx.x, gPx.y)); // blend: single wares melt into the mean of their shelf
  vec2 q = p * sizeM, b = q + d.xy / max(-d.z, 0.2) * 0.1;
  if (b.y > sizeM.y * (1.0 - drop) || abs(b.x / sizeM.x - 0.5) > 0.5 - side) {
    float w = drape > 0.5 ? 0.5 + 0.5 * sin(b.x * 52.0 + 2.0 * sin(b.x * 17.0)) : smoothstep(0.1, 0.45, abs(fract(b.y / 0.06) - 0.5));
    // At night someone crossing the room throws a soft shadow on lit cloth.
    float who = fract(h2.x * 17.0) < 0.4 ? on * (1.0 - office) : 0.0, px = at + b.x - 0.5 * sizeM.x - W * (0.5 + 0.42 * sin(uTime * 0.16 + h1.x * 40.0) * sin(uTime * 0.05 + h1.y * 9.0)), py = b.y + 0.85;
    float body = min(length(vec2(px * 0.9, py - clamp(py, 0.2, 1.3))) - 0.23, length(vec2(px, py - 1.62)) - 0.13);
    return mix(flatCol, clothCol * mix(1.0, 0.65 + 0.5 * w, fine) * (1.0 - 0.55 * who * smoothstep(0.1, -0.05, body)), detail);
  }

  // Room box: low is the sill height above the room's floor. flip mirrors the plan.
  float low = hall ? 0.05 : shop ? 0.6 : wide ? max(3.5 - sizeM.y, 0.05) : 0.85, D = open ? 9.0 : shop ? 7.0 : mix(4.0, W > 4.2 ? 8.0 : 6.0, h2.x);
  float H = low + sizeM.y + (wide ? 0.04 : 0.28), flip = step(0.5, fract(h1.x * 11.0));
  vec3 o = vec3(at + (p.x - 0.5) * sizeM.x, q.y + low, 0.0);
  if (flip > 0.5) { o.x = W - o.x; d.x = -d.x; sun.x = -sun.x; }
  vec3 inv = 1.0 / d, wallT = (mix(vec3(0.0, 0.0, -D), vec3(W, H, 0.0), step(0.0, d)) - o) * inv;
  float t = min(wallT.x, min(wallT.y, wallT.z)), m = 0.0;
  vec3 n = wallT.z <= t ? vec3(0, 0, 1) : wallT.y <= t ? vec3(0, -sign(d.y), 0) : vec3(-sign(d.x), 0, 0);

  // Furniture. C centre, S half size, M material:
  // 1 fabric 2 wood 3 shelves 4 lampshade 5 linen 6 black plastic 7 pot 8 painted cupboard 9 column
  vec3 C[WI_N], S[WI_N], light = vec3(W * 0.5, H - 0.3, -D * 0.5);
  float M[WI_N], plan = fract(h1.y * 23.0), plantZ = 0.0, plantX = 0.45, benchA = -2.0, benchB = -6.2;
  if (open) {
    float cx = (floor((o.x + d.x * 4.2 / -d.z) / 9.0) + 0.5) * 9.0;
    C[0] = vec3(W * 0.5, 0.73, benchA); S[0] = vec3(W * 0.5 - 1.2, 0.025, 0.7); M[0] = 5.0;
    C[1] = vec3(W * 0.5, 0.73, benchB); S[1] = S[0]; M[1] = 5.0;
    C[2] = vec3(W * 0.5, 0.95, benchA); S[2] = vec3(W * 0.5 - 1.2, 0.22, 0.02); M[2] = 1.0;
    C[3] = vec3(W * 0.5, 0.95, benchB); S[3] = S[2]; M[3] = 1.0;
    C[4] = vec3(cx, H * 0.5, -4.2); S[4] = vec3(0.3, H * 0.5, 0.3); M[4] = 9.0;
    C[5] = vec3(W * 0.5, 0.55, -D + 0.22); S[5] = vec3(W * 0.3, 0.55, 0.22); M[5] = 8.0;
    C[6] = vec3(1.0, 0.25, -0.8); S[6] = vec3(0.2, 0.25, 0.2); M[6] = 7.0; plantX = 1.0; plantZ = -0.8;
  } else if (hall) { // desk with a lamp, a bench, post boxes, the lift
    C[0] = vec3(W - 1.4, 0.55, -D + 1.7); S[0] = vec3(1.0, 0.55, 0.35); M[0] = 2.0;
    C[1] = vec3(W - 1.4, 1.12, -D + 1.7); S[1] = vec3(1.1, 0.03, 0.43); M[1] = 5.0;
    C[2] = vec3(0.4, 0.23, -D * 0.5); S[2] = vec3(0.28, 0.23, 0.9); M[2] = 1.0;
    C[3] = vec3(W - 0.04, 1.4, -2.4); S[3] = vec3(0.04, 0.5, 0.8); M[3] = 8.0;
    C[4] = vec3(W - 2.1, 1.32, -D + 1.7); S[4] = vec3(0.13, 0.15, 0.13); M[4] = 4.0;
    C[5] = vec3(W * 0.36, 1.1, -D + 0.03); S[5] = vec3(0.55, 1.1, 0.03); M[5] = 8.0;
    C[6] = vec3(0.45, 0.25, -1.4); S[6] = vec3(0.2, 0.25, 0.2); M[6] = 7.0; plantX = 0.45; plantZ = -1.4;
  } else if (shop) {
    C[0] = vec3(0.25, 1.05, -D * 0.5); S[0] = vec3(0.25, 1.05, D * 0.4); M[0] = 3.0;
    C[1] = vec3(W - 0.25, 1.05, -D * 0.5); S[1] = S[0]; M[1] = 3.0;
    // Goods on shelves down both sides, a table in the middle, the till at the back; then each trade moves things about.
    C[2] = vec3(W * 0.5, 0.45, -1.6); S[2] = vec3(W * 0.16, 0.45, 0.5); M[2] = 2.0;
    C[3] = vec3(W * 0.5, 0.62, -0.4); S[3] = vec3(W * 0.42, 0.12, 0.28); M[3] = 5.0;
    float dr = W * 0.5 + (flip > 0.5 ? -gDoor : gDoor), wa = 0.06 * W, wb = 0.94 * W; // the display keeps to the longer side of the door
    if (dr - wa > wb - dr) wb = max(dr - 0.7, wa + 0.4); else wa = min(dr + 0.7, wb - 0.4);
    C[3].x = 0.5 * (wa + wb); S[3].x = 0.5 * (wb - wa);
    C[4] = vec3(W * 0.5, 0.52, -D + 1.1); S[4] = vec3(W * 0.2, 0.52, 0.3); M[4] = 8.0;
    C[5] = vec3(W * 0.5, 1.02, -1.6); S[5] = vec3(W * 0.1, 0.12, 0.25); M[5] = 1.0;
    C[6] = vec3(W * 0.5, H - 0.75, -2.4); S[6] = vec3(0.22, 0.12, 0.22); M[6] = 4.0;
    if (sells == 7) { S[0] = S[1] = vec3(0.3, 0.3, D * 0.3); C[0].y = C[1].y = 1.35; M[0] = M[1] = 13.0; C[0].x = 0.45; C[1].x = W - 0.45; } // rails
    else if (sells == 3 || sells == 4) { // glass counter or bar across the back, bottles or trays behind it, tables in front
      C[0] = vec3(W * 0.5, 1.5, -D + 0.16); S[0] = vec3(W * 0.42, 0.75, 0.16); M[0] = 3.0;
      C[4] = vec3(W * 0.55, 0.55, sells == 3 ? -2.9 : -D + 1.5); S[4] = vec3(W * 0.4, 0.55, 0.35); M[4] = sells == 3 ? 16.0 : 2.0;
      C[1] = vec3(W * 0.8, 0.73, -2.0); S[1] = vec3(0.4, 0.025, 0.4); M[1] = 2.0;
      C[2] = vec3(W * 0.24, 0.73, -1.7); S[2] = S[1]; M[2] = 2.0;
      C[5] = vec3(W * 0.24, 0.36, -1.7); S[5] = vec3(0.04, 0.34, 0.04); M[5] = 6.0;
      if (gMore > 3) { C[5] = vec3(W * 0.16, 1.05, -D + 0.45); S[5] = vec3(0.6, 1.05, 0.45); M[5] = 19.0; } // brick oven or grill
      if (sells == 3) { C[1] = vec3(W - 0.3, 0.5, -1.2); S[1] = vec3(0.3, 0.5, 0.5); M[1] = 16.0; C[2] = C[1]; S[2] = S[1]; C[5] = C[1]; S[5] = S[1]; }
    } else if (sells == 11) { S[0] = S[1] = vec3(0.35, 0.9, D * 0.42); C[0] = vec3(0.35, 0.9, -D * 0.52); C[1] = vec3(W - 0.35, 0.9, -D * 0.52); M[0] = M[1] = 15.0; M[2] = 5.0; C[5] = C[2]; S[5] = S[2]; }
    else if (sells == 13) { // two red chairs facing a wall of mirrors
      C[0] = vec3(0.05, 1.45, -D * 0.5); S[0] = vec3(0.03, 0.5, D * 0.36); M[0] = 17.0;
      C[1] = vec3(0.2, 0.86, -D * 0.5); S[1] = vec3(0.2, 0.03, D * 0.38); M[1] = 5.0;
      C[2] = vec3(1.25, 0.5, -1.9); S[2] = vec3(0.32, 0.1, 0.3); M[2] = 18.0; C[5] = vec3(1.55, 0.88, -1.9); S[5] = vec3(0.07, 0.4, 0.27); M[5] = 18.0;
      C[4] = vec3(1.25, 0.5, -3.9); S[4] = vec3(0.32, 0.1, 0.3); M[4] = 18.0; C[6] = vec3(1.55, 0.88, -3.9); S[6] = S[5]; M[6] = 18.0;
    }
  } else if (work) {
    float u = fract(plan * 7.0), way = u < 0.7 ? 1.0 : -1.0; // three layouts, and the desk may face the window or the room
    vec3 a = vec3(W * mix(0.4, 0.62, fract(plan * 31.0)), 0.0, -mix(1.7, D - 1.8, 0.8 * fract(plan * 13.0)));
    if (u < 0.3) { // meeting table, chairs down one side, a screen on the wall
      C[0] = vec3(W * 0.5, 0.73, -D * 0.5); S[0] = vec3(min(W * 0.3, 1.5), 0.03, 0.55); M[0] = 2.0;
      C[1] = vec3(W * 0.5, 0.36, -D * 0.5); S[1] = vec3(0.35, 0.36, 0.12); M[1] = 6.0;
      C[2] = vec3(W * 0.42, 1.6, -D + 0.05); S[2] = vec3(0.75, 0.42, 0.04); M[2] = 6.0;
      for (int i = 0; i < 3; i++) { C[3 + i] = C[0] + vec3((float(i) - 1.0) * S[0].x * 0.72, -0.05, 0.85); S[3 + i] = vec3(0.23, 0.42, 0.06); M[3 + i] = 1.0; }
    } else {
      C[0] = a + vec3(0.0, 0.73, 0.0); S[0] = vec3(0.85, 0.025, 0.4); M[0] = 2.0;
      C[1] = a + vec3(0.0, 0.38, 0.3 * way); S[1] = vec3(0.78, 0.33, 0.02); M[1] = 2.0;
      C[2] = a + vec3(-0.2, 1.03, 0.05 * way); S[2] = vec3(0.31, 0.19, 0.02); M[2] = 6.0;
      C[3] = a + vec3(0.05, 0.85, -0.95 * way); S[3] = vec3(0.25, 0.32, 0.05); M[3] = 1.0;
      C[4] = a + vec3(0.05, 0.47, -0.7 * way); S[4] = vec3(0.25, 0.05, 0.25); M[4] = 1.0;
      if (u < 0.5) { C[5] = vec3(W * 0.36, 0.55, -D + 0.24); S[5] = vec3(W * 0.3, 0.55, 0.24); M[5] = 8.0; } // cupboards along the back, or shelves at the side
      else { C[5] = vec3(0.2, 1.0, -D * 0.65); S[5] = vec3(0.2, 1.0, 0.8); M[5] = 3.0; }
    }
    C[6] = vec3(W - 0.4, 0.2, -D + 0.5); S[6] = vec3(0.17, 0.2, 0.17); M[6] = 7.0; plantX = W - 0.4; plantZ = -D + 0.5;
  } else if (W < 4.5 && plan < 0.6) { // bedroom
    float z = -D * 0.55;
    C[0] = vec3(1.08, 0.27, z); S[0] = vec3(1.0, 0.27, 0.8); M[0] = 1.0;
    C[1] = vec3(0.04, 0.6, z); S[1] = vec3(0.04, 0.6, 0.85); M[1] = 2.0;
    C[2] = vec3(0.36, 0.6, z); S[2] = vec3(0.22, 0.08, 0.65); M[2] = 5.0;
    C[3] = vec3(W - 0.3, 1.05, -D + 0.8); S[3] = vec3(0.3, 1.05, 0.7); M[3] = 8.0;
    C[4] = vec3(0.26, 0.27, z + 1.12); S[4] = vec3(0.22, 0.27, 0.22); M[4] = 2.0;
    C[5] = vec3(0.26, 0.76, z + 1.12); S[5] = vec3(0.13, 0.12, 0.13); M[5] = 4.0; light = C[5].xyz + vec3(0.25, 0.15, 0.1);
    C[6] = vec3(W - 0.35, 0.36, -0.75); S[6] = vec3(0.3, 0.36, 0.45); M[6] = 2.0;
  } else if (plan > 0.72) { // kitchen and dining table
    vec3 a = vec3(W * 0.56, 0.0, -D * 0.42);
    C[0] = vec3(W * 0.38, 0.45, -D + 0.3); S[0] = vec3(W * 0.38, 0.45, 0.3); M[0] = 8.0;
    C[1] = vec3(W * 0.3, 1.95, -D + 0.17); S[1] = vec3(W * 0.3, 0.36, 0.17); M[1] = 8.0;
    C[2] = a + vec3(0.0, 0.74, 0.0); S[2] = vec3(0.7, 0.025, 0.45); M[2] = 2.0;
    C[3] = a + vec3(0.0, 0.36, 0.0); S[3] = vec3(0.09, 0.36, 0.09); M[3] = 2.0;
    C[4] = a + vec3(-0.98, 0.46, 0.0); S[4] = vec3(0.2, 0.025, 0.2); M[4] = 2.0;
    C[5] = a + vec3(-1.18, 0.6, 0.0); S[5] = vec3(0.025, 0.4, 0.2); M[5] = 2.0;
    C[6] = a + vec3(0.0, 1.85, 0.0); S[6] = vec3(0.2, 0.11, 0.2); M[6] = 4.0; light = C[6];
  } else { // living room
    float z = -D * 0.62;
    C[0] = vec3(W * 0.5, 0.22, z); S[0] = vec3(min(1.05, W * 0.28), 0.22, 0.45); M[0] = 1.0;
    C[1] = vec3(W * 0.5, 0.42, z - 0.4); S[1] = vec3(S[0].x, 0.42, 0.12); M[1] = 1.0;
    C[2] = vec3(W * 0.5, 0.38, z + 1.05); S[2] = vec3(0.55, 0.03, 0.3); M[2] = 2.0;
    C[3] = vec3(0.18, 1.0, -D * 0.5); S[3] = vec3(0.18, 1.0, 0.75); M[3] = 3.0;
    C[4] = vec3(W - 0.55, 0.3, z + 1.3); S[4] = vec3(0.36, 0.3, 0.36); M[4] = 1.0;
    C[5] = vec3(W - 0.45, 1.5, -D + 0.5); S[5] = vec3(0.18, 0.15, 0.18); M[5] = 4.0; light = C[5] + vec3(-0.3, 0.1, 0.3);
    C[6] = vec3(0.45, 0.2, -0.7); S[6] = vec3(0.17, 0.2, 0.17); M[6] = 7.0; plantZ = -0.7;
  }
  for (int i = 0; i < WI_N; i++) {
    vec3 mid = (C[i] - o) * inv, k = abs(inv) * S[i], a = mid - k, z = mid + k;
    float t0 = max(a.x, max(a.y, a.z));
    if (t0 > 0.0 && t0 < t && t0 < min(z.x, min(z.y, z.z))) { t = t0; m = M[i]; n = -sign(inv) * step(a.yzx, a.xyz) * step(a.zxy, a.xyz); }
  }
  // Upright cut-outs, each on its own plane so it slides correctly: monitors and chairs on the benches, a plant, a person.
  if (open) for (int i = 0; i < 4; i++) {
    float z = (i < 2 ? benchA : benchB) + (i % 2 == 0 ? 0.3 : 1.15), tc = z / d.z; // screens, then chairs nearer the glass
    if (tc < t) {
      vec2 c = o.xy + d.xy * tc;
      float seat = floor(c.x / 1.6), cx = (fract(c.x / 1.6) - 0.5) * 1.6, used = step(0.25, hash21(vec2(seat, float(i)) + id + sd));
      bool inRow = c.x > 1.3 && c.x < W - 1.3 && used > 0.5;
      if (inRow && i % 2 == 0 && (wiRect(vec2(cx, c.y), vec2(0.0, 1.08), vec2(0.3, 0.18)) + wiRect(vec2(cx, c.y), vec2(0.0, 0.83), vec2(0.03, 0.08))) > 0.5) { t = tc; m = 6.0; n = vec3(0, 0, 1); }
      if (inRow && i % 2 == 1 && (length(max(abs(vec2(cx, c.y - 0.78)) - vec2(0.15, 0.2), 0.0)) < 0.08 || wiRect(vec2(cx, c.y), vec2(0.0, 0.3), vec2(0.03, 0.25)) > 0.5)) { t = tc; m = 6.0; n = vec3(0, 0, 1); }
    }
  }
  float tc = -0.4 / d.z;
  vec4 ware = vec4(0.0);
  if (sells >= 0) for (int i = 0; i < 2; i++) { // first what stands in the window, then, if the ray gets past it, what is on the shelf it hits
    bool show = i == 0; if (show ? tc >= t : ware.a > 0.0 || m != 3.0) continue;
    vec3 e = o + d * (show ? tc : t); bool rear = abs(n.x) < 0.5;
    float wide_ = sells == 9 && show ? 1.7 : show ? 0.36 : 0.24, u = (show || rear ? e.x : -e.z) / wide_, id_ = floor(u), row = show ? 0.0 : floor(e.y / 0.36);
    float hh = hash21(vec2(id_ + 7.0 * row, 3.0 + row) + id + sd);
    vec2 q = vec2((fract(u) - 0.5) * wide_, show ? e.y - (sells == 9 ? 0.6 : 0.74) : (e.y - row * 0.36 - 0.03) );
    if (show && (abs((id_ + 0.5) * wide_ - C[3].x) > S[3].x - 0.12 || (sells != 9 && fract(hh * 7.0) < 0.22))) continue;
    if (sells == 1 || (sells == 9 && !show)) continue; // books are drawn with the shelf
    ware = wiWare(sells, show ? q : q * (sells == 7 || sells == 2 ? 1.6 : 1.15), hh);
    if (show && ware.a > 0.0) { t = tc; m = 14.0; n = vec3(0, 0, 1); }
  }
  tc = plantZ / d.z;
  if (plantZ < 0.0 && tc < t) {
    vec2 c = o.xy + d.xy * tc - vec2(plantX, 0.75);
    if (length(c) < 0.3 + 0.2 * abs(sin(atan(c.x, c.y) * 4.5 + h2.y * 6.0)) && c.y > -0.4) { t = tc; m = 10.0; n = vec3(0, 0, 1); }
  }
  vec3 who = vec3(0.0);
  if (trading > 0.5 && fract(h2.x * 17.0) < (open ? 0.6 : shop ? 0.7 : 0.22 + 0.18 * uNight)) {
    float z = -mix(1.0, D - 1.0, open ? 0.32 : fract(h2.y * 9.0)), px = (0.2 + 0.6 * fract(h1.x * 31.0)) * W;
    px = clamp(px + min(W * 0.3, 1.6) * smoothstep(-0.6, 0.6, sin(uTime * 0.13 + h1.y * 50.0)) * 2.0 - min(W * 0.3, 1.6), 0.4, W - 0.4); // walks over, stands a while, walks back
    tc = z / d.z;
    vec2 c = o.xy + d.xy * tc - vec2(px, 0.0);
    float step_ = 0.09 + 0.07 * sin(uTime * 5.0) * (1.0 - smoothstep(0.5, 0.7, abs(sin(uTime * 0.13 + h1.y * 50.0)))); // legs move only while they walk
    if (tc < t) {
      vec4 w = wiFigure(c, fract(h1.y * 7.3 + h2.x * 3.1), step_, shop && h2.y < 0.6 ? 1.0 : 0.0, clamp(-1.6 * d.x / max(-d.z, 0.3), -1.0, 1.0), max(gPx.x, gPx.y) * 1.4); // they look at whoever looks in
      if (w.a > 0.5) { t = tc; m = 11.0; who = w.rgb; n = vec3(0, 0, 1); }
    }
  }

  // Materials.
  vec3 h = o + d * t, alb = wall, glow = vec3(0.0), beyond = vec3(-1.0);
  vec3 wood = mix(vec3(0.42, 0.26, 0.15), vec3(0.56, 0.42, 0.28), h2.y);
  float fp = fract(h2.x * 5.0);
  vec3 fabric = fp < 0.25 ? vec3(0.55, 0.5, 0.42) : fp < 0.45 ? vec3(0.16, 0.2, 0.29) : fp < 0.6 ? vec3(0.3, 0.32, 0.21) : fp < 0.75 ? vec3(0.44, 0.23, 0.15) : fp < 0.9 ? vec3(0.27, 0.27, 0.28) : vec3(0.17, 0.3, 0.31);
  if (work) fabric = mix(fabric, vec3(0.36, 0.38, 0.4), 0.55);
  float ao = 1.0;
  if (m < 0.5) {
    if (n.y > 0.5) {
      if (sells == 4 || sells == 1 || sells == 7 || sells == 14) alb = wood * (0.85 + 0.3 * hash11(floor(h.x / 0.14)));
      else if (sells == 3 || sells == 11 || sells == 13) alb = mix(vec3(0.55), sells == 13 ? vec3(0.06) : vec3(0.32, 0.36, 0.36), mod(floor(h.x / 0.4) + floor(h.z / 0.4), 2.0));
      else if (hall) alb = abs(h.x - W * 0.5) < 0.75 ? fabric * 0.8 : vec3(0.5, 0.47, 0.42) * (1.0 - 0.45 * mod(floor(h.x / 0.7) + floor(h.z / 0.7), 2.0));
      else if (work) alb = vec3(0.27, 0.29, 0.32) * (0.95 + 0.1 * mod(floor(h.x / 0.6) + floor(h.z / 0.6), 2.0));
      else {
        float plank = floor(h.x / 0.14);
        alb = wood * (1.0 + fine * (0.3 * hash21(vec2(plank, floor(h.z / 1.3 + hash11(plank + 9.0)))) - 0.15) - fine * 0.35 * step(fract(h.x / 0.14), 0.06));
        vec2 rug = abs(h.xz - vec2(W * 0.5, -D * 0.5)) / vec2(W * 0.34, D * 0.27);
        if (plan < 0.72 && max(rug.x, rug.y) < 1.0) alb = mix(fabric, vec3(0.62, 0.57, 0.48), max(rug.x, rug.y) > 0.88 ? 0.2 : 0.65);
      }
      for (int i = 0; i < WI_N; i++) { // contact shade under and beside furniture
        vec2 e = max(abs(h.xz - C[i].xz) - S[i].xz, 0.0);
        ao *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.4, length(e))) * (1.0 - smoothstep(0.3, 1.1, C[i].y - S[i].y));
      }
    } else if (n.y < -0.5) {
      alb = vec3(0.8);
      if (work) {
        vec2 g = abs(fract(h.xz / vec2(2.4, 1.8)) - 0.5), tile = abs(fract(h.xz / 0.6) - 0.5);
        alb *= 1.0 - 0.18 * fine * step(0.475, max(tile.x, tile.y));
        if (sells != 4) glow = lamp * (shop ? 1.9 : 1.55) * step(g.x, 0.25) * step(g.y, 0.16); else alb = vec3(0.16, 0.11, 0.08);
      }
    } else {
      bool back = n.z > 0.5;
      float along = back ? h.x : -h.z, across = back ? W : D;
      if (back) {
        float dx = open ? (fract(h.x / 7.0) - 0.5) * 7.0 : h.x - (W - 0.85);
        if (abs(dx) < 0.52 && h.y < 2.12) {
          if (abs(dx) > 0.44 || h.y > 2.04) alb = vec3(0.72, 0.7, 0.66); // door frame
          else if (fract(h1.x * 53.0) < 0.6) { // open door: a dim hall, 2.6 m deep
            vec3 e = h + d * min(2.6 / -d.z, d.y < 0.0 ? h.y / -d.y : 99.0);
            alb = e.y < 0.02 ? wood * 0.7 : wall * 0.85;
            beyond = alb * (lamp * 0.28 + day * 0.09) * (0.75 + 0.25 * smoothstep(0.0, 0.8, e.y));
          } else alb = mix(wood, vec3(0.6, 0.58, 0.54), step(0.5, h1.x)) * (1.0 - 0.2 * step(abs(abs(dx) - 0.3), 0.015) * fine);
        }
      }
      vec2 art = vec2(across * (back ? 0.42 : 0.4), 1.6), as = work ? vec2(0.9, 0.5) : vec2(0.32 + 0.3 * h2.x, 0.34);
      vec2 e = abs(vec2(along, h.y) - art) / as;
      if (max(e.x, e.y) < 1.0 && (back || h1.y > 0.5) && !shop) {
        alb = max(e.x, e.y) > 0.92 ? vec3(0.1) : work ? vec3(0.82) : mix(vec3(0.7, 0.66, 0.58), fabric, step(0.45, noise2(vec2(along, h.y) * 5.0 + h1 * 40.0)));
      }
      if (hall && h.y < 1.2) alb = wood * (h.y > 1.14 ? 0.6 : 0.85);
      if (h.y < 0.12) alb = vec3(0.7, 0.68, 0.64); // skirting board
    }
    vec3 e = min(h - vec3(0.0, 0.0, -D), vec3(W, H, 1e3) - h) + abs(n) * 9.0; // corners
    ao *= 0.5 + 0.5 * smoothstep(0.0, 0.8, e.x) * 0.5 + 0.25 * smoothstep(0.0, 0.8, e.y) - 0.25 * (1.0 - smoothstep(0.0, 0.8, e.z));
    ao = max(ao, 0.2) * 1.15;
  } else {
    ao = 0.6 + 0.4 * smoothstep(0.0, 0.6, h.y);
    if (m < 1.5) alb = fabric; else if (m < 2.5) alb = wood;
    else if (m < 3.5) { // shelves: boards, and books or goods in many colours
      float row = floor(h.y / 0.36), k = fract(h.y / 0.36), book = floor((h.z + h.x) / 0.07 + hash11(row) * 5.0);
      float bh = hash21(vec2(book, row) + sd); bool goods = sells >= 0 && sells != 1;
      vec3 books = (0.3 + vec3(0.17, 0.11, 0.13) * cos(6.283 * (bh * 3.0 + vec3(0.0, 0.18, 0.4)))) * (0.45 + 0.8 * fract(bh * 9.0));
      alb = k < 0.08 ? wood : k > 0.55 + 0.35 * bh ? wood * 0.35 : mix(vec3(0.28, 0.25, 0.22), books, fine);
      if (goods) { alb = k < 0.08 ? wood : mix(ware.a > 0.0 ? ware.rgb : mix(wood * 0.5, wall * 0.6, step(0.5, h2.x)), vec3(0.34, 0.3, 0.25), blend); if (ware.a > 1.5) glow = ware.rgb * (0.25 + 0.9 * burn); }
      if (abs(n.x) < 0.5 && !(sells == 3 || sells == 4)) alb = wood;
    } else if (m < 4.5) { alb = vec3(0.75, 0.7, 0.6); glow = lamp * 1.3; }
    else if (m < 5.5) alb = vec3(0.74, 0.73, 0.7);
    else if (m < 6.5) alb = vec3(0.07, 0.075, 0.08);
    else if (m < 7.5) alb = vec3(0.5, 0.36, 0.28);
    else if (m < 8.5) alb = mix(vec3(0.7, 0.69, 0.65), 0.7 * wall + 0.05, h2.y) * (1.0 - 0.35 * fine * step(0.485, abs(fract((h.x + h.z) / 0.6) - 0.5)));
    else if (m < 9.5) alb = vec3(0.68);
    else if (m < 10.5) alb = vec3(0.13, 0.27, 0.1) * (0.6 + 0.9 * noise2(h.xy * 14.0));
    else if (m < 12.5) alb = who;
    else if (m < 13.5) { // clothes on a rail
      float g = floor(h.z / 0.09); float k = hash11(g + h1.x * 90.0); alb = mix(vec3(0.1 + 0.5 * fract(k * 7.0)), 0.25 + 0.2 * cos(6.283 * (k + vec3(0.0, 0.12, 0.3))), 0.45) * (0.6 + 0.6 * abs(sin(h.z * 35.0)));
    } else if (m < 14.5) { alb = mix(ware.rgb, vec3(0.38, 0.34, 0.29), 0.8 * blend); if (ware.a > 1.5) glow = ware.rgb * (0.3 + 1.1 * burn); }
    else if (m < 15.5) { // washing machines, two high; some are turning
      vec2 g = vec2(-h.z / 0.68, h.y / 0.9), id_ = floor(g), q = (fract(g) - 0.5) * vec2(0.68, 0.9); float r = length(q + vec2(0.0, 0.06)), turning = step(0.5, hash21(id_ + sd + 2.0)) * burn;
      float ang = atan(q.x, q.y + 0.06) + uTime * 2.2 * turning;
      alb = r < 0.17 ? mix(vec3(0.06, 0.08, 0.1), vec3(0.4, 0.45, 0.55), step(0.55, noise2(vec2(ang * 1.6, r * 14.0) + id_ * 9.0)) * step(r, 0.13)) : r < 0.205 ? vec3(0.45) : q.y > 0.33 ? (q.x > 0.1 ? vec3(0.12, 0.2, 0.25) : vec3(0.55)) : vec3(0.75);
      alb *= 1.0 - 0.5 * step(0.325, abs(q.x)) - 0.5 * step(0.437, abs(q.y));
    } else if (m < 16.5) { // chilled counter: panel below, trays behind glass above
      float u = (abs(n.z) > 0.5 ? h.x : -h.z) / 0.3, tray = hash11(floor(u) + h1.x * 40.0), heap = 0.62 + 0.1 * abs(sin(u * 9.4)) + 0.08 * tray;
      vec3 food = gMore == 2 ? vec3(0.45, 0.55, 0.6) : gMore == 1 ? 0.35 + 0.3 * cos(6.283 * (tray + vec3(0.0, 0.33, 0.67))) : mix(vec3(0.5, 0.27, 0.1), vec3(0.6, 0.18, 0.12), step(0.6, tray));
      alb = h.y < 0.5 ? mix(wood, vec3(0.6), step(0.5, h2.x)) : h.y > 1.04 ? vec3(0.6) : fract(u) < 0.05 ? vec3(0.7) : h.y < heap ? food * (0.7 + 0.6 * noise2(vec2(u * 9.0, h.y * 40.0))) : vec3(0.3, 0.33, 0.34);
      if (h.y > 0.5 && h.y < 1.04) glow = alb * vec3(1.0, 0.92, 0.78) * (0.1 + 0.5 * burn);
    } else if (m < 17.5) { alb = vec3(0.5, 0.55, 0.58); glow = 0.35 * lamp * (0.5 + 0.5 * smoothstep(0.9, 1.9, h.y)) * step(0.06, abs(fract(h.z / 1.0) - 0.5)); // mirrors, framed by the gaps between them
    } else if (m > 18.5) { // fire behind an arch, steel or brick round it
      vec2 q = vec2(h.x - C[5].x, h.y - 0.95); float hole = step(abs(q.x), 0.36) * step(0.0, q.y) * step(length(vec2(q.x, q.y * 1.1)), 0.38) * step(0.5, n.z), fire = noise2(vec2(q.x * 9.0, q.y * 7.0 - uTime * 1.6));
      vec2 g = h.xy / vec2(0.22, 0.075); g.x += 0.5 * mod(floor(g.y), 2.0);
      alb = mix(gMore == 4 ? mix(vec3(0.4, 0.36, 0.32), vec3(0.42, 0.17, 0.1), step(0.07, fract(g.x)) * step(0.14, fract(g.y))) : vec3(0.45), vec3(0.02), hole);
      glow = hole * vec3(1.0, 0.36, 0.08) * (0.25 + 1.5 * fire * smoothstep(0.36, 0.0, q.y)) * smoothstep(0.1, 0.4, max(on, 1.0 - uNight));
    } else alb = vec3(0.36, 0.045, 0.04) * (0.8 + 0.4 * step(0.04, abs(fract(h.y / 0.2) - 0.5)));
  }

  // Lamps, television, daylight from the window band, and a sun patch thrown through the panes.
  if (work) light = vec3(clamp(h.x, 0.6, W - 0.6), H - 0.1, clamp(h.z, 1.0 - D, -1.0));
  vec3 L = light - h, T = vec3(W * 0.5, 0.9, 0.3 - D) - h, V = vec3(clamp(h.x, min(0.8, W * 0.5), max(W - 0.8, W * 0.5)), low + sizeM.y * 0.6, 0.0) - h;
  float l2 = dot(L, L), v2 = dot(V, V) + 0.05, soft = m > 5.5 ? 0.5 : 0.0; // cut-outs take light from all round
  float nl = max(max(dot(n, L), 0.0) / sqrt(l2 + 0.02), soft), nv = max(max(dot(n, V), 0.0) / sqrt(v2), soft);
  vec3 e = lamp * (0.36 + mix(1.0, 1.4, office) * nl / (1.0 + 0.4 * l2)) + tvCol * 1.6 / (1.0 + dot(T, T));
  e += day * (0.1 + 2.6 * (0.2 + 0.8 * nv) * -h.z / sqrt(v2) / (1.0 + 0.45 * v2));
  if (sun.z > 0.05 && sun.y > 0.02 && !shop) {
    vec2 s = h.xy + sun.xy * (-h.z / sun.z);
    vec2 g = vec2(abs(fract(s.x / pitch) - 0.5) * pitch, abs(s.y - low - sizeM.y * 0.5)), r = 0.5 * sizeM - g;
    float w = 0.02 - 0.03 * h.z, pass = smoothstep(-w, w, r.x) * smoothstep(-w, w, r.y) * step(0.0, s.x) * step(s.x, W);
    if (!wide) pass *= smoothstep(0.0, w + 0.03, g.y);
    // ponytail: no shadow map here, so low floors, usually shaded by the street, just get a weaker patch.
    e += uSunColor * pass * max(dot(n, sun), 0.0) * sunny;
  }
  vec3 col = beyond.x >= 0.0 ? beyond : alb * ao * e + glow;
  return mix(flatCol, col, detail);
  #endif
}
`;
