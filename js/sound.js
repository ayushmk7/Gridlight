// All audio, synthesised here: no files, no samples. Three parts: `bake` draws short waveforms and loops with a few lines of
// DSP, `makeSound` is the mixer and everything that plays, `install` starts it after a gesture and builds the volume controls.
//
// A "voice" is a running source node. 31 loops run all the time, at gain 0 when unused; one-shots share what is left of MAX.
// The Web Audio listener never moves: directions are turned into the camera's space here, and distance is our own gain.
const SR = 48000, TAU = Math.PI * 2, MAX = 48, BUSY = 43, HERO = 6, // sources at most, before which the last few are for voices still fading out; slots only the hero may take
  SOUND = 343, G = 26; // G: swing gravity in physics.js, so 1 = hanging still
const { min, max, abs, exp, hypot, sqrt, sin, floor } = Math;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, step = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };

// ---------------------------------------------------------------- waveforms

// Everything draws into a Float32Array and wraps round its end, so loops made of grains have no seam.
function* bake(rand, bank = {}) {
  const r = (a, b) => a + (b - a) * rand();
  let sr = SR;
  const mk = sec => new Float32Array(floor(sec * sr));
  const tone = (x, at, f, tau, a, f1 = f, att = 0.0008) => { // decaying sine, gliding from f to f1
    const n = min(x.length, floor(tau * 7 * sr)), o = floor(at * sr); let p = 0;
    for (let i = 0; i < n; i++) { const t = i / sr, e = exp(-t / tau); p += TAU * (f1 + (f - f1) * exp(-t / tau * 1.5)) / sr; x[(o + i) % x.length] += a * e * min(1, t / att) * sin(p); }
  };
  const hiss = (x, at, f, q, tau, a, att = 0.001, f1 = f) => { // decaying band of noise; a is close to its level whatever the band
    const n = min(x.length, floor((att + tau * 7) * sr)), o = floor(at * sr), k = a * sqrt(sr / 2 / (f / q)) * 0.9; let lo = 0, bp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, g = 2 * sin(Math.PI * min(0.16, (f1 + (f - f1) * exp(-t / tau)) / sr)), damp = min(1 / q, 1.8 / g - g / 2), e = t < att ? t / att : exp(-(t - att) / tau);
      lo += g * bp; bp += g * ((rand() * 2 - 1) - lo - damp * bp); x[(o + i) % x.length] += k / q * bp * e;
    }
  };
  const noise = (sec, lp, hp = 0) => { // band-limited noise loop, ends crossfaded
    const n = floor(sec * sr), m = floor(n / 6), x = new Float32Array(n + m), a = 1 - exp(-TAU * lp / sr), b = 1 - exp(-TAU * hp / sr); let l = 0, l2 = 0, h = 0;
    for (let i = -9000; i < n + m; i++) { l += a * (rand() * 2 - 1 - l); l2 += a * (l - l2); h += b * (l2 - h); if (i >= 0) x[i] = l2 - h; }
    for (let i = 0; i < m; i++) { const k = i / m * TAU / 4; x[i] = x[i] * sin(k) + x[n + i] * Math.cos(k); }
    return x.slice(0, n);
  };
  const done = (level, loop, ...ch) => { // no DC, no step at either end; loops get equal RMS, one-shots equal peak
    let s = 0, p = 0; const n = ch[0].length, fade = floor(sr * 0.003);
    for (const x of ch) { let m = 0; for (const v of x) m += v; m /= n; for (let i = 0; i < n; i++) { let v = x[i] - m; if (!loop) v *= min(1, i / 24, (n - i) / fade); x[i] = v; s += v * v; p = max(p, abs(v)); } }
    const k = level / (loop ? sqrt(s / n / ch.length) : p), b = new AudioBuffer({ length: n, numberOfChannels: ch.length, sampleRate: sr });
    ch.forEach((x, c) => { for (let i = 0; i < n; i++) x[i] *= k; b.copyToChannel(x, c); });
    return b;
  };
  const shot = function* (name, takes, sec, fn, rate = SR) { const list = []; for (let i = 0; i < takes; i++) { sr = rate; const x = mk(sec), it = fn(x, i); if (it?.next) for (const _ of it) yield; list.push(done(0.7, false, x)); yield; } bank[name] = list; }; // a take at a time; long ones pause inside as well
  const loop = function* (name, sec, fn, rate = SR) { sr = rate; const x = mk(sec), it = fn(x); if (it?.next) for (const _ of it) yield; bank[name] = [done(0.1, true, x)]; yield; };
  const many = function* (n, fn) { for (let i = 0; i < n; i++) { fn(i); if (i % 60 === 59) yield; } };
  const grains = (n, fn) => { for (let i = 0; i < n; i++) fn(i); };

  // Loops
  sr = SR; bank.white = [done(0.1, true, noise(3, 16000, 150), noise(3, 16000, 150))]; yield;
  sr = 12000; bank.brown = [done(0.1, true, noise(7, 130, 22), noise(7, 130, 22))]; yield;
  sr = 8000; { const x = noise(9, 7), b = done(0.38, true, x), y = b.getChannelData(0); for (let i = 0; i < y.length; i++) y[i] = clamp(y[i], -1, 1); bank.slow = [b]; } yield;
  yield* loop('patter', 3, x => many(1500, () => { hiss(x, r(0, 3), r(1800, 7500), 1.5, r(0.001, 0.005), r(0.1, 1) ** 2); if (rand() < 0.12) tone(x, r(0, 3), r(900, 2200), 0.006, 0.25, r(2400, 3600)); }));
  yield* loop('drum', 3, x => many(420, () => { tone(x, r(0, 3), r(150, 520), r(0.006, 0.018), r(0.2, 1) ** 2); hiss(x, r(0, 3), r(700, 2400), 1, 0.004, 0.25); }), 24000);
  yield* loop('flutter', 2.6, x => { for (let t = 0; t < 2.55; t += r(0.045, 0.09)) hiss(x, t, r(350, 900), 0.8, r(0.01, 0.024), r(0.3, 1), 0.006); }, 24000);
  yield* loop('lap', 9, function* (x) { for (let i = 0; i < 26; i++) { if (i % 7 === 6) yield; hiss(x, r(0, 9), r(260, 800), 0.9, r(0.2, 0.5), r(0.3, 1), r(0.15, 0.4), 220); } grains(40, () => tone(x, r(0, 9), r(300, 700), 0.02, 0.35, r(800, 1300), 0.004)); }, 16000);
  yield* loop('cloth', 3, x => many(330, () => { const t = r(0, 3), a = r(0.2, 1) ** 2; tone(x, t, r(130, 330), r(0.008, 0.02), a, 110, 0.002); hiss(x, t, r(900, 2600), 0.9, 0.006, 0.45 * a); }), 24000); // rain on stretched fabric
  // Steady tones use whole hertz over whole seconds, so they close on themselves.
  const wave = (x, f, a, w = 0) => { // a steady sine, by rotation; w: swells per buffer
    const p = r(0, TAU), q = r(0, TAU), c = Math.cos(TAU * f / sr), d = sin(TAU * f / sr), C = Math.cos(TAU * w / x.length), D = sin(TAU * w / x.length); let u = Math.cos(p), v = sin(p), U = Math.cos(q), V = w ? sin(q) : 1;
    for (let i = 0; i < x.length; i++) { x[i] += a * v * (0.5 + 0.5 * V); let n = u * c - v * d; v = u * d + v * c; u = n; n = U * C - V * D; V = U * D + V * C; U = n; }
  };
  const partials = (x, list) => { for (const [f, a] of list) wave(x, f, a); };
  yield* loop('hum', 2, x => partials(x, [[55, 0.7], [110, 1], [110.5, 0.7], [165, 0.5], [220, 0.35], [221, 0.25], [331, 0.16], [440, 0.09], [661, 0.05]]), 16000);
  // The town far off: engines too many to tell apart, and the band of noise that small speakers can still play.
  sr = 16000; { const x = noise(8, 1500, 380); yield; for (let i = 0; i < x.length; i++) x[i] *= 3; yield;
    for (let v = 0; v < 10; v++) { const f = Math.round(r(62, 120) * 8) / 8, a = r(0.05, 0.12), w = 1 + floor(r(0, 4)); for (let k = 3; k < 13; k++) wave(x, f * k, a / sqrt(k), w); yield; }
    bank.town = [done(0.1, true, x)]; } yield;
  yield* loop('reel', 1, x => { partials(x, [[90, 0.8], [180, 0.6], [270, 0.3], [360, 0.3], [1080, 0.32], [1090, 0.2], [2160, 0.1]]); grains(45, i => hiss(x, i / 45, 1700, 1.2, 0.004, 0.55)); }, 24000);
  // Four cylinders fire twice a turn: 50 Hz at 1500 rpm is the strongest line, the odd ones between are weak.
  yield* loop('engine', 2, x => { partials(x, Array.from({ length: 26 }, (_, i) => [(i + 1) * 25 + (i % 3 ? 0 : 0.5), (i === 1 ? 1.5 : i % 2 ? r(0.7, 1.1) : 0.16) / (i + 1) ** 0.62])); grains(100, i => hiss(x, i / 50, r(250, 1100), 0.8, 0.005, r(0.15, 0.5))); }, 16000);
  // A diesel with six cylinders, as recorded at 1500 rpm: 75 Hz, three strokes a turn, a weaker line at every half turn, and the hard knock of each stroke.
  yield* loop('diesel', 2, x => { partials(x, Array.from({ length: 60 }, (_, i) => [(i + 1) * 12.5, ((i + 1) % 6 ? r(0.05, 0.16) * ((i + 1) % 3 ? 1 : 1.8) : i === 5 ? 1.9 : r(0.8, 1.1)) / ((i + 1) / 6) ** 0.75 / (i < 5 ? 3 : 1)])); grains(150, i => { const a = [1, 0.72, 0.9, 0.8, 0.96, 0.68][i % 6]; hiss(x, i / 75, r(900, 1500), 1.4, 0.004, 0.62 * a); hiss(x, i / 75 + 0.001, r(2100, 3000), 1.6, 0.0022, 0.4 * a); }); }, 16000);
  // A crowd: a dozen voices of buzz through two moving formants, in about 4 syllables a second, as in speech. Nothing said.
  sr = 16000; { const x = mk(8);
    for (let v = 0; v < 12; v++) {
      const f0 = v % 2 ? r(170, 235) : r(95, 135); let ph = 0;
      for (let t = r(0, 0.4); t < 7.9;) {
        if (rand() < 0.16) { t += r(0.3, 1.3); continue; }
        const len = r(0.14, 0.33), F1 = r(280, 780), F2 = r(850, 2300), bend = r(-0.12, 0.1), n = floor(len * sr), o = floor(t * sr), amp = r(0.4, 1); let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
        const c1 = 2 * 0.975 * Math.cos(TAU * F1 / sr), c2 = 2 * 0.965 * Math.cos(TAU * F2 / sr);
        for (let i = 0; i < n; i++) {
          ph += f0 * (1 + bend * i / n) / sr; let e = (rand() - 0.5) * 0.12; if (ph >= 1) { ph -= 1; e += 1; }
          const p = e + c1 * a1 - 0.95 * a2, q = e + c2 * b1 - 0.931 * b2; a2 = a1; a1 = p; b2 = b1; b1 = q;
          x[(o + i) % x.length] += amp * sin(Math.PI * i / n) * (p + 0.6 * q);
        }
        t += len + r(0, 0.05);
      }
      yield;
    }
    bank.babble = [done(0.1, true, x)]; }

  // Hero. A step is one impact; heel and toe are two of them.
  const S = 0.2;
  yield* shot('street', 12, S, (x, i) => { tone(x, r(0, 0.004), r(70, 190), r(0.007, 0.02), r(0.12, 0.6), r(50, 80)); hiss(x, 0, r(800, 3200), r(0.6, 1.4), r(0.004, 0.015), r(0.35, 0.7)); if (i % 3 === 0) grains(7, () => hiss(x, r(0.006, 0.07), r(2200, 6000), 2, 0.003, r(0.1, 0.35))); hiss(x, r(0.002, 0.006), 5200, 0.8, 0.005, 0.12); });
  yield* shot('roof', 6, S, x => { tone(x, 0, r(80, 110), 0.013, 0.45, 60); grains(22, () => hiss(x, r(0, 0.075) ** 1.1, r(2000, 6500), 2, r(0.002, 0.005), r(0.15, 0.8))); });
  yield* shot('grass', 6, S, x => { tone(x, 0, r(65, 85), 0.016, 0.4); hiss(x, 0, r(800, 1500), 0.7, 0.026, 0.4, 0.012); grains(6, () => hiss(x, r(0, 0.08), r(3500, 6500), 1, 0.008, 0.1, 0.004)); });
  yield* shot('snow', 6, 0.26, x => { hiss(x, 0, 240, 0.7, 0.03, 0.5, 0.006); grains(34, () => hiss(x, r(0, 0.13), r(700, 2300), 3.5, r(0.003, 0.008), r(0.15, 0.7))); });
  yield* shot('puddle', 6, 0.3, x => { tone(x, 0, 95, 0.014, 0.4); hiss(x, 0, r(1400, 2400), 0.6, 0.035, 0.6, 0.004, 900); grains(9, () => tone(x, r(0.02, 0.17), r(500, 1100), 0.012, r(0.1, 0.35), r(1300, 2600), 0.002)); });
  yield* shot('wall', 12, S, (x, i) => { const f = r(150, 330); tone(x, r(0, 0.003), f, r(0.01, 0.028), r(0.15, 0.6)); tone(x, 0, f * r(2.3, 3.3), r(0.01, 0.024), r(0.1, 0.45)); tone(x, 0, f * r(5, 8), r(0.006, 0.014), r(0.05, 0.3)); hiss(x, 0, r(1500, 4200), 0.8, r(0.003, 0.008), r(0.2, 0.55)); if (i % 3 === 0) hiss(x, r(0.015, 0.04), r(900, 2500), 0.8, 0.02, 0.2, 0.01); });
  yield* shot('fire', 3, 0.5, x => { // latch, striker, gas
    for (const t of [0, 0.013]) { tone(x, t, r(2000, 2400), 0.004, 0.35); tone(x, t, r(3500, 4300), 0.003, 0.25); }
    tone(x, 0.016, r(150, 175), 0.045, 1, 52); hiss(x, 0.016, 520, 0.7, 0.03, 0.55); hiss(x, 0.022, r(3000, 3800), 0.6, 0.07, 0.24, 0.003, 1800);
  }); yield;
  yield* shot('whirr', 3, 0.9, x => { for (let t = 0, d = 0.0065; t < 0.8; t += d, d *= 1.011) { const e = min(1, t / 0.03) * exp(-t / 0.3); hiss(x, t, 2700 * (1 - 0.4 * t), 2.2, 0.0025, 0.5 * e); tone(x, t, 760 * (1 - 0.4 * t), 0.004, 0.22 * e); } });
  const jaws = (x, a = 1) => grains(3, i => { const t = [0, 0.011, 0.019][i]; hiss(x, t, 3300, 1, 0.003, 0.5 * a); tone(x, t, r(180, 230), 0.012, 0.6 * a); });
  yield* shot('steel', 3, 1.3, x => { jaws(x, 0.7); for (const [f, d, a] of [[417, 0.26, 0.4], [1103, 0.2, 0.34], [2071, 0.13, 0.24], [3307, 0.08, 0.16], [4790, 0.05, 0.1]]) tone(x, 0.019, f * r(0.97, 1.03), d, a); });
  yield* shot('stone', 3, 0.4, x => { jaws(x); tone(x, 0, 128, 0.03, 0.6, 85); hiss(x, 0.02, 1500, 0.8, 0.02, 0.3); grains(8, () => hiss(x, r(0.03, 0.22), r(2200, 5000), 2, 0.004, 0.14)); });
  yield* shot('glass', 3, 0.8, x => { jaws(x, 0.7); for (const [f, d, a] of [[890, 0.09, 0.35], [2380, 0.12, 0.26], [3910, 0.08, 0.18], [5630, 0.05, 0.1]]) tone(x, 0.019, f * r(0.97, 1.03), d, a); });
  yield* shot('snap', 3, 0.6, x => { tone(x, 0, r(1900, 2300), 0.004, 0.4); tone(x, 0.008, 1700, 0.022, 0.5, 240); hiss(x, 0.008, 2600, 0.7, 0.012, 0.45); tone(x, 0.012, r(150, 180), 0.09, 0.32); tone(x, 0.012, r(301, 340), 0.06, 0.16); });
  yield* shot('creak', 4, 0.6, x => { for (let t = 0.01, d = r(0.011, 0.015); t < 0.5; t += d * r(0.85, 1.15), d *= 0.985) { const e = sin(Math.PI * min(1, t / 0.5)); tone(x, t, r(690, 720), 0.006, 0.4 * e); tone(x, t, r(1240, 1300), 0.004, 0.3 * e); tone(x, t, 2150, 0.003, 0.15 * e); } });
  yield* shot('land', 4, 0.6, x => { tone(x, 0, r(88, 104), 0.06, 1, 42); hiss(x, 0, 330, 0.7, 0.035, 0.6); hiss(x, 0.004, r(1500, 2200), 0.7, 0.02, 0.28); grains(9, () => hiss(x, r(0.03, 0.25), r(1500, 5000), 1.5, 0.006, 0.09)); tone(x, 0.03, r(1500, 1900), 0.015, 0.07); });
  yield* shot('awning', 3, 0.7, x => { tone(x, 0, r(105, 130), 0.05, 0.7, 62, 0.004); hiss(x, 0, 480, 0.6, 0.05, 0.6, 0.008); for (const t of [0.09, 0.17, 0.27, 0.4]) hiss(x, t * r(0.9, 1.1), r(500, 900), 0.8, 0.02, 0.3 * exp(-t * 3), 0.012); tone(x, 0.02, r(310, 380), 0.05, 0.12); }, 24000);
  yield* shot('roll', 3, 0.7, x => { for (const t of [0, 0.17, 0.36]) { tone(x, t, r(80, 110), 0.035, 0.6, 50); hiss(x, t, r(600, 1000), 0.6, 0.05, 0.4, 0.015); } grains(24, () => hiss(x, r(0, 0.5), r(1200, 4500), 1.5, 0.007, 0.12)); });
  yield* shot('scuff', 3, 0.35, x => { hiss(x, 0, r(900, 1500), 0.7, 0.04, 0.6, 0.015, 2200); grains(10, () => hiss(x, r(0, 0.12), r(2000, 5000), 2, 0.004, 0.25)); });
  yield* shot('scrape', 3, 0.7, x => { grains(70, () => { const t = r(0, 0.5); hiss(x, t, r(1100, 3600), 2.5, 0.008, 0.5 * sin(Math.PI * min(1, t / 0.5))); }); hiss(x, 0, 420, 0.8, 0.12, 0.35, 0.05); });
  yield* shot('whoosh', 3, 0.75, x => { hiss(x, 0, 420, 0.7, 0.1, 0.8, r(0.12, 0.2), 1100); hiss(x, 0.05, 2400, 0.7, 0.07, 0.18, 0.14, 1200); });
  for (const out of [0, 1]) yield* shot(out ? 'breathOut' : 'breathIn', 3, 0.5, x => { hiss(x, 0, out ? 750 : 1500, 1.4, out ? 0.05 : 0.03, 0.6, out ? 0.09 : 0.14, out ? 520 : 2000); hiss(x, 0, out ? 1700 : 3000, 1.6, 0.04, 0.2, 0.1); }, 24000);
  // Water. Going in: the slap and thump, then the hole behind the body closing (a bubble of radius r rings at 3.26 / r Hz: 2.5 cm is 130 Hz), then what was thrown up falling back.
  const bubbles = (x, n, t0, t1, lo, hi, a, p = 1) => grains(n, () => { const f = lo * (hi / lo) ** rand(); tone(x, t0 + (t1 - t0) * rand() ** p, f, 6 / f + 0.004, a * r(0.3, 1), f * r(1.2, 1.7), 0.002); });
  yield* shot('plunge', 3, 0.8, x => { tone(x, 0, r(80, 100), 0.09, 1, 36); hiss(x, 0, 700, 0.5, 0.07, 0.8, 0.004, 1500); }, 24000);
  yield* shot('cavity', 3, 0.9, x => { tone(x, 0.02, r(105, 130), 0.09, 1, r(170, 220), 0.03); tone(x, r(0.06, 0.12), r(190, 260), 0.05, 0.5, 340, 0.01); bubbles(x, 26, 0.05, 0.6, 180, 900, 0.3, 1.5); }, 24000);
  yield* shot('fallback', 3, 1.9, x => { hiss(x, 0, 1700, 0.5, 0.2, 0.6, 0.12, 3000); bubbles(x, 45, 0.15, 1.5, 500, 2200, 0.2, 1.4); grains(50, () => hiss(x, r(0.2, 1.7), r(1500, 5000), 1.5, 0.004, r(0.05, 0.25))); }, 24000);
  yield* shot('stroke', 8, 0.75, x => { hiss(x, 0, r(900, 1700), 0.6, r(0.018, 0.04), r(0.5, 0.9), 0.003, 700); tone(x, 0, r(120, 200), 0.025, r(0.2, 0.5), 80); hiss(x, 0.05, r(300, 500), 0.7, 0.1, 0.35, 0.09); bubbles(x, floor(r(9, 18)), 0.07, 0.5, 220, 1100, 0.35, 1.3); }, 24000);
  yield* shot('rush', 3, 1.2, x => { hiss(x, 0, 900, 0.5, 0.14, 0.8, 0.05, 2600); bubbles(x, 22, 0.1, 0.9, 500, 1800, 0.2, 1.5); }, 24000);
  yield* shot('pour', 3, 3.4, x => { hiss(x, 0, 1300, 0.5, 0.32, 0.5, 0.06, 2200); bubbles(x, 70, 0.02, 1.4, 400, 1700, 0.35, 1.6); let t = 1.2; for (let d = 0.09; t < 3.2; t += d * r(0.7, 1.3), d *= 1.14) { hiss(x, t, r(2000, 4500), 1.5, 0.003, 0.2); bubbles(x, 1, t + 0.008, t + 0.012, 700, 1700, 0.3); } }, 24000);

  // City
  yield* shot('horn', 3, 0.75, (x, i) => { const n = floor([0.2, 0.42, 0.68][i] * sr); for (const [f, a] of [[402, 1], [503, 0.9]]) for (let k = 1; k < 9; k++) { const p = r(0, TAU), g = a * (k < 4 ? 1 : 0.8) / k ** 0.8; for (let j = 0; j < n; j++) x[j] += g * sin(p + TAU * f * k * j / sr) * min(1, j / 400, (n - j) / 900); } }, 24000);
  yield* shot('brake', 3, 0.8, x => { let p = 0, q = 0; const f = r(2300, 2900), n = x.length; for (let i = 0; i < n; i++) { const t = i / n; q += (rand() - 0.5 - q) * 0.01; p += TAU * (f * (1 - 0.06 * t) + q * 900) / sr; x[i] = sin(p + 0.7 * sin(2 * p)) * sin(Math.PI * t) ** 1.5 * (0.6 + q * 4); } hiss(x, 0, 4200, 0.7, 0.12, 0.12, 0.2); }, 24000);
  // Doors: compressed air let go, leaves folding on rubber, a cab's latch and its door.
  yield* shot('air', 3, 0.8, x => { hiss(x, 0, r(3000, 3800), 0.5, 0.13, 0.7, 0.012, 2000); hiss(x, r(0.38, 0.48), 2600, 0.7, 0.03, 0.4, 0.006); });
  yield* shot('fold', 3, 0.9, x => { grains(6, i => { const t = 0.05 + i * 0.1 * r(0.8, 1.2); hiss(x, t, r(500, 1100), 0.9, 0.018, r(0.15, 0.35), 0.008); }); tone(x, 0.7, r(85, 110), 0.03, 0.8, 60); hiss(x, 0.7, 480, 0.8, 0.03, 0.5); }, 24000);
  yield* shot('latch', 2, 0.15, x => { for (const t of [0, 0.028]) { tone(x, t, r(800, 1000), 0.006, 0.5); tone(x, t, r(1900, 2300), 0.004, 0.35); hiss(x, t, 3000, 1, 0.003, 0.3); } }, 24000);
  yield* shot('joint', 3, 0.16, x => { tone(x, 0, r(62, 78), 0.022, 1, 50); hiss(x, 0, r(380, 560), 1, 0.012, 0.6); tone(x, 0.003, r(300, 380), 0.012, 0.2); }, 12000); // one axle over a gap in a deck
  yield* shot('clunk', 3, 0.35, x => { tone(x, 0, r(80, 100), 0.035, 1, 62); tone(x, 0, r(170, 215), 0.02, 0.4); hiss(x, 0, 700, 0.7, 0.014, 0.5); tone(x, 0.006, r(850, 1000), 0.007, 0.22); hiss(x, 0.02, 1800, 1, 0.006, 0.15); }, 24000);
  yield* shot('spray', 3, 1.1, x => { hiss(x, 0, 1500, 0.5, 0.16, 0.7, 0.22, 3200); grains(40, () => hiss(x, r(0.2, 0.85), r(2500, 6500), 1.5, 0.004, r(0.05, 0.25))); }, 24000);
  yield* shot('gasp', 3, 0.7, x => grains(4, () => { const t = r(0, 0.16), f = r(800, 1250); hiss(x, t, f, 3, 0.035, 0.6, r(0.1, 0.18), f * 1.35); hiss(x, t, f * 2.4, 3, 0.03, 0.3, 0.13); }), 24000);
  yield* shot('claps', 3, 2.4, x => grains(3, () => { const f = r(900, 1700), d = r(0.19, 0.26), a = r(0.4, 1); for (let t = r(0, 0.4), e = r(1.3, 2.2); t < e; t += d * r(0.93, 1.07)) { const b = a * r(0.7, 1); for (const o of [0, 0.006]) hiss(x, t + o, f, 1.3, 0.007, b * (o ? 1 : 0.5)); } }), 24000);
  yield* shot('tick', 1, 0.06, x => { tone(x, 0, 880, 0.007, 0.8); tone(x, 0, 1760, 0.004, 0.3); }, 24000);
  yield* shot('walk', 1, 1, x => grains(8, i => { tone(x, i / 8, 1050, 0.008, 0.8); tone(x, i / 8, 2100, 0.004, 0.3); }), 24000);
  // Wail as in SAE J1849: a square wave (odd harmonics) sweeping 650 to 1550 Hz, 17 times a minute.
  yield* shot('siren', 1, 10.8, x => { let p = 0; const n = x.length; for (let i = 0; i < n; i++) { const t = i / sr; p += TAU * (1100 - 450 * Math.cos(TAU * t / 3.6)) / sr; x[i] = (sin(p) + sin(3 * p) / 3 + sin(5 * p) / 5) * min(1, t / 2.5, (n - i) / sr / 3.5); } }, 16000);
  yield* shot('subway', 1, 13, x => { const b = noise(13, 95, 25); for (let i = 0; i < x.length; i++) x[i] = b[i] * 6 * sin(Math.PI * i / x.length) ** 1.4; for (let t = 1.2; t < 11.5; t += 0.86) for (const d of [0, 0.11]) { const e = sin(Math.PI * t / 13) ** 2; tone(x, t + d, 72, 0.05, 0.35 * e, 50); hiss(x, t + d, 420, 1, 0.02, 0.12 * e); } }, 8000);
  // Odd takes: a sparrow's chirrup, two notes that rise and fall within 0.12 s. Even: some other small bird.
  const arc = (x, at, len, f, a) => { let p = 0; const o = floor(at * sr), n = floor(len * sr); for (let i = 0; i < n; i++) { const w = sin(Math.PI * i / n); p += TAU * f * (0.72 + 0.42 * w ** 0.7) / sr; x[o + i] += a * w * (sin(p) + 0.25 * sin(2 * p)); } };
  yield* shot('bird', 8, 0.9, (x, i) => { const n = 2 + i % 4, f = r(2700, 4600); if (i % 2) for (let k = 0, t = 0.01; k < n - 1; k++, t += r(0.22, 0.34)) { const g = r(3100, 4000); arc(x, t, 0.055, g, 0.7); arc(x, t + 0.062, 0.055, g * r(0.85, 1.05), 1); } else grains(n, k => { const t = k * r(0.11, 0.15); tone(x, t, f * r(0.85, 1.25), 0.022, 0.6, f * r(0.8, 1.45), 0.006); }); }, 24000);
  // Weather
  yield* shot('wings', 2, 1.9, x => grains(9, () => { for (let t = r(0, 0.35), d = r(0.085, 0.115), a = r(0.3, 1); t < 1.6; t += d * r(0.92, 1.08), a *= 0.9) hiss(x, t, r(600, 1300), 0.8, 0.012, a, 0.006); }), 24000);
  yield* shot('drop', 8, 0.09, (x, i) => { hiss(x, 0, r(1500, 5500), 1.2, r(0.002, 0.006), 0.6); if (i % 2) tone(x, 0.004, r(700, 1500), 0.009, 0.5, r(1700, 3000), 0.001); else tone(x, 0, r(240, 700), 0.01, 0.4); });
  yield* shot('thunder', 2, 12, function* (x) { for (let i = 0; i < 24; i++) { if (i % 6 === 5) yield; const t = i ? r(0, 1) ** 1.4 * 8 : 0; hiss(x, t, r(38, 130) * (1 - t / 12), 0.7, r(0.35, 1.1), (i ? r(0.25, 0.85) : 1) * exp(-t / 6), i ? r(0.08, 0.5) : 0.03); } }, 8000);
  yield* shot('crack', 2, 2.4, x => { for (let t = 0; t < 0.9; t += r(0.004, 0.05)) hiss(x, t, r(500, 3200), 0.7, r(0.006, 0.03), r(0.3, 1) * exp(-t / 0.35)); tone(x, 0.02, 70, 0.25, 0.9, 38); }, 24000);
  // Music and interface
  yield* shot('pad', 2, 9, function* (x, i) { const n = x.length; for (const [k, a] of i ? [[1, 1], [1.003, 0.8], [2, 0.3], [3.001, 0.14]] : [[1, 1], [0.997, 0.8], [2.002, 0.18], [4, 0.05]]) { const p = r(0, TAU), w = r(0.1, 0.3); for (let j = 0; j < n; j++) { const t = j / sr; x[j] += a * sin(p + TAU * 220 * k * t + 0.6 * sin(TAU * w * t)) * sin(Math.PI * (t / 9) ** 0.6) ** 1.6; } yield; } }, 12000);
  // Impulse responses. Street: late reflections that jump from side to side between two walls; soft: the same in lying snow.
  sr = SR; for (const [name, sec, tail, bright] of [['canyon', 1.9, 0.33, 7500], ['soft', 0.5, 0.075, 2200]]) {
    const L = mk(sec), R = mk(sec); let l = 0, q = 0;
    for (let i = 0; i < L.length; i++) { const t = i / sr, a = 1 - exp(-TAU * bright * exp(-t / tail / 1.4) / sr), e = exp(-t / tail) * min(1, t / 0.02) * 0.4; l += a * (rand() * 2 - 1 - l); q += a * (rand() * 2 - 1 - q); L[i] = l * e; R[i] = q * e; }
    grains(14, i => { const t = 0.017 * (i + 1) * r(0.92, 1.08); hiss(i % 2 ? L : R, t, bright * 0.4, 0.5, 0.0012, 0.5 * exp(-t / tail / 0.7)); });
    bank[name] = [done(0.5, false, L, R)]; yield;
  }
  return bank;
}

// ---------------------------------------------------------------- geometry

// Boxes in a grid of columns. Fraction of the way from a to b at which a wall is met, 1 if none is.
function makeRay(tiers) {
  const C = 48, grid = new Map(), key = (x, z) => floor(x / C) * 4096 + floor(z / C);
  for (const t of tiers) for (let x = floor((t.x - t.w / 2) / C); x <= (t.x + t.w / 2) / C; x++) for (let z = floor((t.z - t.d / 2) / C); z <= (t.z + t.d / 2) / C; z++) { const k = x * 4096 + z; grid.has(k) ? grid.get(k).push(t) : grid.set(k, [t]); }
  return (ax, ay, az, bx, by, bz) => { // ponytail: looks up a cell every 16 m, so a corner clipped by less than that can be missed
    const dx = bx - ax, dy = by - ay, dz = bz - az, n = Math.ceil(hypot(dx, dz) / 16) || 1; let best = 1, last = NaN;
    for (let i = 0; i <= n; i++) {
      const k = key(ax + dx * i / n, az + dz * i / n); if (k === last) continue; last = k;
      const list = grid.get(k); if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const t = list[j]; let lo = 0, hi = best;
        for (let a = 0; a < 3 && lo < hi; a++) {
          const o = a === 0 ? ax : a === 1 ? ay : az, d = a === 0 ? dx : a === 1 ? dy : dz, p = a === 0 ? t.x - t.w / 2 : a === 1 ? t.y0 : t.z - t.d / 2, q = a === 0 ? t.x + t.w / 2 : a === 1 ? t.y1 : t.z + t.d / 2;
          if (abs(d) < 1e-6) { if (o < p || o > q) hi = -1; } else { const u = (p - o) / d, w = (q - o) / d; lo = max(lo, min(u, w)); hi = min(hi, max(u, w)); }
        }
        if (lo < hi && lo > 0) best = lo;
      }
    }
    return best;
  };
}

// ---------------------------------------------------------------- mixer and players

const CARS = 7, NEAR = 3, NONE = {}; // pooled car voices, the first NEAR of them binaural
const MODES = [[0, 2, 4, 7, 9], [0, 2, 3, 7, 10], [0, 2, 4, 6, 9]]; // day, night, dawn and dusk

function makeSound(ctx, ac, bank) {
  const U = ctx.uniforms, rand = ctx.rng('sound play'), r = (a, b) => a + (b - a) * rand(), O = ctx.origin, P = ctx.park;
  // player.js puts the houses round the hero into ctx.tiers, a new list every 20 m; heights count from the ground there.
  let walls = ctx.tiers ?? [], sight = makeRay(walls); const ray = (a, b, c, d, e, f) => { if (walls !== ctx.tiers && ctx.tiers) sight = makeRay(walls = ctx.tiers); return sight(a, b, c, d, e, f); };
  const sea = { off: 0, shore: 200, park: 1e4, k: 0, near: [0, 200, 1e4] }, around = () => { // how far to land, water and green: one ring of 8 places each time, 10 to 500 m away
    const d = sea.k ? 10 * 1.75 ** (sea.k - 1) : 0, n = sea.near; if (!sea.k) { n[0] = 500; n[1] = 200; n[2] = 1e4; }
    for (let i = 0; i < (d ? 8 : 1); i++) { const k = ctx.kindAt(E.x + d * sin(i * TAU / 8 + sea.k), E.z + d * Math.cos(i * TAU / 8 + sea.k)); if (k === 4) n[1] = min(n[1], d); else n[0] = min(n[0], d); if (k === 3) n[2] = min(n[2], d); }
    if (++sea.k > 8) { sea.k = 0; sea.off = n[0]; sea.shore = n[1]; sea.park = n[2]; }
  };
  const live = new Set();
  let loops = 0, fading = 0, t = 0;

  // Ramps everywhere; a value that has hardly moved costs nothing.
  const set = (p, v, tc = 0.05) => { if (p.was !== undefined && abs(v - p.was) <= abs(p.was) * 0.006 + 1e-5) return; p.was = v; p.setTargetAtTime(v, ac.currentTime, tc); };
  const gain = (v, ...to) => { const n = new GainNode(ac, { gain: v }); to.forEach(d => n.connect(d)); return n; };
  const filt = (type, frequency, Q, to) => { const n = new BiquadFilterNode(ac, { type, frequency, Q }); n.connect(to); return n; };
  const loop = (name, to, rate = 1) => { const s = new AudioBufferSourceNode(ac, { buffer: bank[name][0], loop: true, playbackRate: rate }); s.connect(to); s.start(0, rand() * s.buffer.duration); loops++; return s; };

  // Out: buses, gentle compressor, limiter, then a curve that cannot pass 0.9 whatever arrives.
  const volume = gain(0, ac.destination), curve = new Float32Array(2049);
  for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = abs(x) * 2; curve[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.3 * Math.tanh((a - 0.6) / 0.3)); }
  const roof = new WaveShaperNode(ac, { curve }), half = gain(0.39, roof); roof.connect(volume);
  const limit = new DynamicsCompressorNode(ac, { threshold: -7, knee: 3, ratio: 20, attack: 0.002, release: 0.12 }), glue = new DynamicsCompressorNode(ac, { threshold: -20, knee: 14, ratio: 2.5, attack: 0.012, release: 0.28 });
  const mix = filt('highpass', 24, 0.7, glue); glue.connect(gain(0.72, limit)); limit.connect(half); // the two add make-up gain by themselves: these set the loudness
  const sunk = filt('lowpass', 20000, 0.6, mix), world = gain(0, sunk), duck = gain(1, world), muffle = filt('lowpass', 18000, 0.5, duck);
  const rail = gain(0.85, muffle), shut = gain(1, rail), lid = filt('lowpass', 20000, 0.5, shut); // the ceiling of a station: over the street, not over its trains
  const bus = { hero: gain(1.7, world), city: gain(1, lid), weather: gain(0.9, duck), music: gain(0, world), ui: gain(1, mix) };
  // Space: a street and a snowed-in one to crossfade, and one early echo from the nearest wall on each side.
  const wet = [0, 1].map(i => { const g = gain(0), c = new ConvolverNode(ac, { buffer: bank[i ? 'soft' : 'canyon'][0] }); g.connect(c); c.connect(world); return g; });
  const send = { hero: gain(0.5, ...wet), city: gain(0.8, ...wet), weather: gain(0.25, ...wet), music: gain(0.5, ...wet) };
  for (const k in send) (k === 'city' ? rail : bus[k]).connect(send[k]);
  const echo = [-1, 1].map(side => { const p = new StereoPannerNode(ac, { pan: side * 0.8 }), f = filt('lowpass', 2600, 0.5, p), d = new DelayNode(ac, { maxDelayTime: 0.4, delayTime: 0.1 }), g = gain(0, d); d.connect(f); p.connect(world); bus.hero.connect(g); return { d, g }; });

  // Loops that are always there.
  const slow = loop('slow', gain(1)), wobble = to => { const g = gain(0); slow.connect(g); g.connect(to); return g.gain; };
  const bed = (name, out, type, f, q, rate) => { const g = gain(0), pan = new StereoPannerNode(ac), lp = filt(type, f, q, g); g.connect(pan); pan.connect(out); const s = loop(name, lp, rate); return { g: g.gain, pan: pan.pan, f: lp.frequency, rate: s.playbackRate }; };
  const rumble = bed('brown', bus.hero, 'lowpass', 300, 0.5), air = bed('white', bus.hero, 'bandpass', 700, 0.5), flutter = bed('flutter', bus.hero, 'lowpass', 2200, 0.5), hum = bed('hum', bus.hero, 'lowpass', 900, 0.7), reel = bed('reel', bus.hero, 'lowpass', 2600, 0.7);
  const buffet = [wobble(rumble.g), wobble(air.g)];
  const roar = bed('brown', bus.city, 'lowpass', 420, 0.5, 1.3), wash = bed('town', bus.city, 'lowpass', 1500, 0.4), cloth = bed('cloth', bus.weather, 'lowpass', 2600, 0.5), crowd = bed('babble', bus.city, 'lowpass', 2400, 0.5), leaves = bed('white', bus.city, 'bandpass', 4300, 0.6, 0.9), lap = bed('lap', bus.city, 'lowpass', 1800, 0.5);
  const veil = bed('white', bus.weather, 'bandpass', 3400, 0.4, 0.95), patter = bed('patter', bus.weather, 'highpass', 900, 0.5), drum = bed('drum', bus.weather, 'lowpass', 2500, 0.5), howl = bed('white', bus.weather, 'bandpass', 380, 3.5, 0.5);
  const cars = Array.from({ length: CARS }, (_, i) => {
    const pan = new PannerNode(ac, { panningModel: i < NEAR ? 'HRTF' : 'equalpower', distanceModel: 'linear', rolloffFactor: 0, positionZ: -1 }), lp = filt('lowpass', 4000, 0.4, pan), e = gain(0, lp), y = gain(0), tf = filt('bandpass', 900, 0.5, y); pan.connect(bus.city); y.connect(lp);
    const es = loop('engine', e), ts = loop('white', tf, r(0.85, 1.1));
    return { es, out: e, kind: 'engine', car: null, wait: 0, near: false, sprayed: -99, d: 0, gear: 0, speed: 0, seen: 1, clear: 1, tone: r(0.9, 1.12), pan, lp: lp.frequency, e: e.gain, y: y.gain, tf: tf.frequency, er: es.playbackRate, tr: ts.playbackRate };
  });

  // The listener: the camera.
  const E = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, m: null }, dir = { x: 0, y: 0, z: -1, d: 0 };
  const aim = (x, y, z) => { const m = E.m ?? ctx.camera.matrixWorld.elements /* ferry.js may ask before the first frame of sound */, a = x - E.x, b = y - E.y, c = z - E.z, d = hypot(a, b, c) || 1e-3; dir.d = d; dir.x = (a * m[0] + b * m[1] + c * m[2]) / d; dir.y = (a * m[4] + b * m[5] + c * m[6]) / d; dir.z = (a * m[8] + b * m[9] + c * m[10]) / d; return d; };
  const flat = () => { dir.z = -abs(dir.z) - 0.35; dir.x *= 0.8; dir.y = 0; }; // plain panning would silence the far ear; this leaves it 14 dB down
  const dull = d => 600 + 17000 * exp(-d / 140); // air takes the treble first

  let binaural = 0;
  // One-shot. o: rate, at (s from now), cut (low-pass, Hz), pan, prio (0 dressing .. 3 the hero), or x y z with ref (m at which it is at full level).
  function shot(name, out, g, o = NONE) {
    const spatial = o.x !== undefined, prio = o.prio ?? 1; let cut = o.cut ?? 20000, at = o.at ?? 0;
    if (spatial) { const d = aim(o.x, o.y, o.z), ref = o.ref ?? 5, open = o.open || ray(E.x, E.y, E.z, o.x, o.y, o.z) > 0.97; g *= ref / max(ref, d); cut = min(cut, dull(d)); at += min(d / SOUND, 9); if (!open) { g *= 0.5; cut = min(cut, 900); } }
    if (!(g > 0.0008) || !Number.isFinite(g + at)) return null;
    const held = loops + live.size;
    if (held >= (prio < 3 ? BUSY - HERO : BUSY)) { // full: take the least important one, the oldest first. Steps (3) never push out a landing or a shot (4)
      let low = null; for (const v of live) if ((v.prio < prio || prio >= 3 && v.prio === prio) && (!low || v.prio < low.prio)) low = v;
      if (!low || held + fading >= MAX) return null;
      free(low);
    }
    const takes = bank[name], i = takes.length > 1 ? (floor(rand() * (takes.length - 1)) + 1 + (takes.last ?? 0)) % takes.length : 0; takes.last = i;
    const now = ac.currentTime, start = now + at, s = new AudioBufferSourceNode(ac, { buffer: takes[i], playbackRate: o.rate ?? 1 }), amp = new GainNode(ac, { gain: g }), v = { s, amp, prio, gone: false, chain: [s, amp] };
    let tail = s;
    if (cut < 17000) { const f = new BiquadFilterNode(ac, { type: 'lowpass', frequency: cut, Q: 0.3 }); tail.connect(f); tail = f; v.chain.push(f); }
    tail.connect(amp);
    if (spatial) {
      const near = prio && dir.d < 40 && binaural < 4; if (near) { binaural++; v.near = true; } else flat();
      const p = new PannerNode(ac, { panningModel: near ? 'HRTF' : 'equalpower', distanceModel: 'linear', rolloffFactor: 0, positionX: dir.x, positionY: dir.y, positionZ: dir.z }); amp.connect(p); p.connect(out); v.chain.push(p); // ponytail: stays put in the ears while the head turns; only siren and horns last long enough to tell
    } else if (o.pan) { const p = new StereoPannerNode(ac, { pan: o.pan }); amp.connect(p); p.connect(out); v.chain.push(p); } else amp.connect(out);
    s.onended = () => free(v, true);
    s.start(start); live.add(v);
    return v;
  }
  function free(v, ended) {
    if (v.gone && !ended) return;
    if (!v.gone) { v.gone = true; live.delete(v); if (v.near) binaural--; }
    if (ended) { if (v.cut) fading--; for (const n of v.chain) n.disconnect(); return; }
    const now = ac.currentTime; v.amp.gain.setTargetAtTime(0, now, 0.004); v.s.stop(now + 0.03); v.cut = true; fading++;
  }
  const dip = (depth, back = 0.45) => { const now = ac.currentTime, g = duck.gain; g.cancelScheduledValues(now); g.setTargetAtTime(1 - depth, now, 0.025); g.setTargetAtTime(1, now + 0.14, back); };

  // ---- Hero events
  let scraped = -9, reelTo = 0, foot = 1, effort = 0, puff = 0, inOut = 0;
  const styleAt = (x, y, z) => { // what the clamp bites: the face it is on; roof edges and park bridges are steel
    let best = 1.2, style = 'steel';
    for (const s of ctx.tiers) { const d = max(abs(x - s.x) - s.w / 2, abs(z - s.z) - s.d / 2, y - s.y1, s.y0 - y); if (abs(d) < best) { best = abs(d); style = s.building?.style === 'glass' ? 'glass' : 'stone'; } }
    return style;
  };
  const H = { prio: 3 }, q = (rate, cut, pan = 0, at = 0) => { H.rate = rate; H.cut = cut; H.pan = pan; H.at = at; H.prio = 3; return H; }, big = (...a) => { q(...a); H.prio = 4; return H; };

  const on = {
    step(k, x, y, z, info) {
      foot = info?.foot === 'L' ? -1 : info?.foot === 'R' ? 1 : -foot;
      const rush = min(1, ctx.player?.rush ?? 0), s = bank[info?.surface] ? info.surface : 'street', g = (0.09 + 0.3 * k * k) * (1 + 0.6 * rush) * r(0.72, 1.15), cut = (1300 + 11000 * k) * (1 + 0.4 * rush) * r(0.45, 1.25), pan = foot * r(0.12, 0.2), heel = r(0.35, 1); // which part of the foot takes the weight differs from step to step
      shot(s, bus.hero, g * (0.45 + 0.6 * heel), q(r(0.82, 1.18), cut, pan, r(0, 0.012)));
      shot(s, bus.hero, g * (1.05 - 0.6 * heel), q(r(1.02, 1.5), cut * r(0.6, 1.5), pan, r(0.035, 0.1) * (1.35 - 0.9 * k) * (1 - 0.5 * rush))); // toe
      if (rush > 0.05) shot('land', bus.hero, 0.16 * rush * r(0.8, 1.2), q(r(1.5, 1.8), 2600, pan)); // k is full at a sprint; above it the body's weight comes in
      if (k > 0.3 && rand() < 0.16 + 0.3 * rush) shot('scuff', bus.hero, g * 0.35, q(r(1, 1.5), cut, pan, r(0, 0.06)));
    },
    jump(k) { shot('scuff', bus.hero, 0.16 + 0.16 * k, q(r(0.9, 1.1), 7000)); shot('whoosh', bus.hero, 0.08 * k, q(r(1.2, 1.4), 3000)); },
    flock(k, x, y, z) { shot('wings', bus.city, 0.5, { x, y: y + 1.5, z, ref: 7, rate: r(0.92, 1.1) }); }, // pigeons take off, from park.js
    land(k, x, y, z, info) { if (info?.surface === 'awning') { shot('awning', bus.hero, 0.3 + 0.5 * k, big(r(0.92, 1.1), 8000)); return; } shot('land', bus.hero, 0.16 + 0.62 * k ** 1.3, big(r(1.15, 1.25) - 0.4 * k, 1500 + 9000 * k)); if (k > 0.5) shot('scuff', bus.hero, 0.25 * k, q(r(0.7, 0.85), 6000, 0, 0.05)); dip(0.15 + 0.4 * k); },
    roll(k) { shot('roll', bus.hero, 0.35 + 0.2 * k, big(r(0.92, 1.08), 8000)); dip(0.25); },
    fire(k, x, y, z, info) { const p = (info?.hand === 'L' || info?.hand === 1 ? -1 : 1) * 0.2; shot('fire', bus.hero, 0.42, big(r(0.95, 1.06), 15000, p)); shot('whirr', bus.hero, 0.15, q(r(0.92, 1.12), 9000, p, 0.03)); dip(0.3); },
    hook(k, x, y, z) { shot(styleAt(x, y, z), bus.hero, 0.5, { x, y, z, ref: 14, prio: 4, open: true, rate: r(0.95, 1.06) }); },
    release() { shot('snap', bus.hero, 0.3, big(r(0.94, 1.08), 12000)); },
    reel(k) { reelTo = k; },
    grip() { shot('wall', bus.hero, 0.4, q(r(0.75, 0.85), 9000)); shot('stone', bus.hero, 0.16, q(r(1.2, 1.35), 7000, 0, 0.03)); },
    ungrip() { shot('wall', bus.hero, 0.2, q(r(1.2, 1.35), 7000)); },
    miss() { shot('latch', bus.hero, 0.12, q(r(1.25, 1.35), 5000)); }, // the launcher's trigger, and nothing after it
    tuck() { shot('whoosh', bus.hero, 0.1, q(r(1.5, 1.7), 3500)); },
    vault() { shot('scuff', bus.hero, 0.24, q(r(0.9, 1.05), 6000)); shot('wall', bus.hero, 0.16, q(r(0.9, 1), 5000)); },
    edge() { shot('clunk', bus.hero, 0.16, q(r(0.6, 0.7), 1500)); },
    wallrun() { shot('wall', bus.hero, 0.26, q(r(0.85, 0.95), 6000)); shot('scuff', bus.hero, 0.18, q(r(1.1, 1.25), 6500, 0, 0.02)); },
    post(k) { shot('steel', bus.hero, 0.1 + 0.16 * k, q(r(0.75, 0.85), 4500)); shot('scuff', bus.hero, 0.2, q(r(0.8, 0.95), 5000)); },
    thud(k) { shot('land', bus.hero, 0.16 + 0.3 * k, q(r(1.2, 1.35) - 0.3 * k, 1500 + 3000 * k)); shot('wall', bus.hero, 0.12 + 0.18 * k, q(r(0.65, 0.75), 5000)); dip(0.1 + 0.2 * k); },
    dive() { if (ctx.player?.state === 'swim') shot('cavity', bus.hero, 0.16, q(r(1.1, 1.3), 1800)); else shot('whoosh', bus.hero, 0.28, q(r(0.65, 0.75), 4000)); },
    splash(k) {
      shot('plunge', bus.hero, 0.22 + 0.5 * k, big(r(1.15, 1.3) - 0.35 * k, 3000 + 9000 * k));
      shot('cavity', bus.hero, 0.08 + 0.42 * k * k, big(r(1.2, 1.35) - 0.45 * k, 3000, 0, 0.07 + 0.16 * k)); // a bigger hole closes later and lower
      shot('fallback', bus.hero, 0.1 + 0.3 * k, big(r(1.1, 1.25) - 0.35 * k, 12000, 0, 0.04)); dip(0.2 + 0.3 * k, 0.9);
    },
    stroke(k, x, y, z, info) { shot('stroke', bus.hero, (0.1 + 0.2 * k) * r(0.75, 1.15), q(r(0.85, 1.2), (2500 + 7000 * k) * r(0.7, 1.2), (info?.hand === 'L' ? -1 : 1) * r(0.2, 0.32))); },
    lift(k, x, y, z) { shot('air', rail, 0.2, { x, y, z, ref: 4, prio: 2, rate: 0.8 }); shot('fold', rail, 0.3, { x, y, z, ref: 4, prio: 2, rate: 0.75, at: 0.12 }); shot('clunk', rail, 0.3, { x, y, z, ref: 4, prio: 2, rate: 0.7, at: 0.75 }); }, // underground.js: a lift or a door between lines
    surface() { shot('rush', bus.hero, 0.34, big(r(0.92, 1.08), 12000)); shot('breathIn', bus.hero, 0.13, q(r(0.85, 0.95), 6000, 0, 0.22)); effort = max(effort, 0.6); puff = 0.9; },
    exit() { shot('pour', bus.hero, 0.3, big(r(0.92, 1.08), 11000)); },
    scrape(k) { if (abs(t - scraped) < 0.3) return; scraped = t; shot('scrape', bus.hero, 0.1 + 0.25 * k, q(r(0.85, 1.1), 7000)); },
    brush(k, x, y, z) { shot('whoosh', bus.hero, 0.12 + 0.25 * k, x === undefined ? q(r(0.9, 1.2), 6000) : { x, y, z, ref: 6, prio: 2, open: true, rate: r(0.9, 1.2) }); },
  };
  const play = (type, k = 1, x, y, z, info) => { if (E.m && world.on) on[type]?.(clamp(+k || 0, -1, 1), x, y, z, info); };

  // ---- Every frame
  const probe = new Float32Array(8).fill(60), near = new Array(12), nearD = new Float32Array(12);
  let turn = 0, encl = 0, under = 0, floorD = 9, count = 0, tally = 0, tallyX = 0, crowdN = 0, crowdX = 0, load = 0, wasLoad = 0, creak = 0, sorted = 0, bird = 3, drops = 0, siren = 50, honk = 20, note = 0, gust = 0.5, gustTo = 0.5, gustT = 0, boltX = NaN, boltZ = NaN, hornT = NaN, half2 = 0;
  let aimed = false, brolly = 0, look = 0, gasped = -99, clapped = -99;

  function update(dt, time) {
    t = time; const m = ctx.camera.matrixWorld.elements; E.m = m;
    if (dt > 0) { const ix = 1 / dt, x = (m[12] + O.x - E.x) * ix, y = (m[13] - E.y) * ix, z = (m[14] + O.z - E.z) * ix; if (hypot(x, y, z) < 130) { const k = min(1, dt * 12); E.vx += (x - E.vx) * k; E.vy += (y - E.vy) * k; E.vz += (z - E.vz) * k; } } // a jump of the camera is not speed
    E.x = m[12] + O.x; E.y = m[13]; E.z = m[14] + O.z; turn++;
    if (!(dt > 0)) return;

    const g0 = ctx.groundY(E.x, E.z), up_ = E.y - g0; if (turn % 8 === 1) around();
    // Surroundings: two or three rays a frame.
    const i = turn & 7, a = i * TAU / 8; probe[i] = 60 * ray(E.x, E.y, E.z, E.x + 60 * sin(a), E.y, E.z + 60 * Math.cos(a));
    if (turn % 16 === 3) { under = ray(E.x, E.y, E.z, E.x, E.y + 40, E.z) < 1 ? 1 : 0; const f = ray(E.x, E.y, E.z, E.x, E.y - 60, E.z) * 60; floorD = f < 59.9 ? f : 60; }
    let s = 0, left = 60, right = 60, wall = 60;
    for (let j = 0; j < 8; j++) { const d = probe[j], side = sin(j * TAU / 8) * m[0] + Math.cos(j * TAU / 8) * m[2]; s += 1 - d / 60; wall = min(wall, d); if (side > 0.5) right = min(right, d); if (side < -0.5) left = min(left, d); }
    encl += (s / 8 - encl) * min(1, dt * 3);
    const high = max(0, up_), low = exp(-high / 130), sky = ctx.buried ? 0 : ctx.dry ? 0.3 : 1, snow = sky < 1 ? 0 : U.uSnow.value, rain = U.uRain.value, damp = U.uWet.value, W = U.uWind.value, night = U.uNight.value;
    set(shut.gain, max(sky, 0.12), 0.12); set(lid.frequency, 130 + 19870 * sky ** 2.6, 0.12); set(bus.weather.gain, 0.9 * sky ** 1.5, 0.12); // sky: 1 outside, 0.3 below with a stair in sight
    const room = max(encl * (0.35 + 0.65 * exp(-high / 160)), ctx.dry ? 0.8 : 0); set(wet[0].gain, room * (1 - snow) * 1.1, 0.3); set(wet[1].gain, room * snow * 0.9, 0.3);
    set(muffle.frequency, 18000 - 15300 * snow, 0.4);
    for (const [e, d] of [[echo[0], left], [echo[1], right]]) { set(e.d.delayTime, clamp(2 * d / SOUND, 0.01, 0.39), 0.35); set(e.g.gain, d > 45 ? 0 : 0.26 * (1 - d / 45) * (1 - 0.7 * snow), 0.2); }

    // Hero
    const pl = ctx.player, state = pl?.state ?? 'off', playing = state !== 'off' && ctx.view?.mode === 'play', V = playing ? pl.vel : null;
    const rx = (V ? V.x : E.vx * 0.45) - W.x, ry = V ? V.y : E.vy * 0.45, rz = (V ? V.z : E.vz * 0.45) - W.y, wind = max(0, hypot(rx, ry, rz) - 2), k = min(1.6, wind / 60), dive = V ? step(18, 55, -V.y) : 0;
    const side = clamp((rx * m[0] + ry * m[1] + rz * m[2]) / (wind + 2), -1, 1) * 0.6, close = step(14, 1.5, wall) * step(8, 25, wind);
    const gr = 1.5 * k ** 1.5 * (1 + 0.9 * dive), ga = 0.62 * k ** 1.7 * (1 + 0.5 * dive);
    set(rumble.g, gr); set(air.g, ga); set(rumble.pan, side * 0.4, 0.1); set(air.pan, side, 0.1); set(air.f, 420 + 1900 * k, 0.1); set(rumble.f, 180 + 260 * k + 200 * dive, 0.1);
    set(buffet[0], gr * (0.25 + 0.6 * close)); set(buffet[1], ga * (0.2 + 0.6 * close));
    set(sunk.frequency, 420 + 19580 * (1 - step(0.45, 0.75, V ? pl.depth ?? 0 : 0)) ** 3, 0.09); // head under: only the low end gets through
    if (V && !!pl.aim !== aimed) { aimed = !aimed; shot('latch', bus.hero, 0.055, q(aimed ? 1.25 : 0.95, 3800)); }
    const flap = V ? step(9, 38, wind) : 0; set(flutter.g, 0.4 * flap * flap * (0.6 + 0.64 * k)); set(flutter.rate, 0.75 + 0.9 * k, 0.1);
    const b = pl?.body, n = b?.pinCount ?? 0, taut = V && n > 0 && b.taut;
    let pull = 0, len = 20;
    if (taut) { const c = b.pins[n - 1], dx = c.x - b.p.x, dy = c.y - b.p.y - 0.95, dz = c.z - b.p.z; len = max(2, hypot(dx, dy, dz)); const vr = (V.x * dx + V.y * dy + V.z * dz) / len, v2 = V.x * V.x + V.y * V.y + V.z * V.z - vr * vr; pull = clamp(dy / len + v2 / (len * G), 0, 4); }
    load += (pull - load) * min(1, dt * 14);
    const strain = step(0.7, 3, load); set(hum.g, taut ? 0.05 + 0.55 * strain : 0, taut ? 0.05 : 0.02); set(hum.rate, clamp(2.4 * sqrt(max(0.3, load)) / sqrt(len / 6), 0.5, 3.2), 0.06); set(hum.f, 350 + 1900 * strain);
    if (taut) { creak += abs(load - wasLoad) * 1.6 + strain * dt * 0.8; if (creak > 1) { creak = -r(0, 0.6); shot('creak', bus.hero, 0.05 + 0.14 * strain, q(r(0.7, 0.9) + 0.25 * strain, 5000, r(0, 0.25))); } } wasLoad = load;
    const spool = playing && n > 0 ? abs(reelTo) : 0; set(reel.g, spool ? 0.14 + 0.2 * spool + 0.06 * strain : 0, spool ? 0.05 : 0.07); set(reel.rate, 0.45 + (reelTo > 0 ? 1.05 : 1.3) * spool * (1 - 0.32 * step(0.8, 3, load)), 0.12); set(reel.f, 1500 + 2500 * spool);
    if (state === 'off') reelTo = 0;
    effort = clamp(effort + (state === 'ground' && hypot(V?.x ?? 0, V?.z ?? 0) > 8.5 ? dt / 5 : state === 'climb' || state === 'grip' ? dt / 14 : -dt / 7), 0, 1);
    if (playing && effort > 0.3 && (puff -= dt) < 0) { inOut ^= 1; shot(inOut ? 'breathIn' : 'breathOut', bus.hero, 0.018 + 0.035 * effort, q(r(0.9, 1.1), 5000)); puff = 0.85 - 0.45 * effort; }

    // City. The bed thins with height, off the land and at night.
    const { off, shore } = sea, inPark = sea.park, deep = step(60, 0, inPark);
    const h = ctx.hour, awake = 0.45 + 0.55 * step(4.5, 7.5, h) * (1 - step(21, 24, h) * 0.8), town = awake * exp(-off / 260) * (1 - 0.55 * deep);
    set(roar.g, town * (0.07 + 0.15 * low), 0.3); set(wash.g, town * (0.05 + 0.24 * low), 0.3); set(wash.f, 900 + 1100 * low, 0.5); set(roar.f, 160 + 300 * low, 0.3);
    const L = ctx.streetlife, w = L?.walkers; // a share of the people is counted each frame
    if (w && up_ < 90) { const S = w.S, from = ctx.crowd.base; for (let j = 0; j < 100 && S; j++) { if (++count >= S.n) { crowdN = tally; brolly = min(1, tally / 6); crowdX = tally ? tallyX / tally : 0; count = tally = tallyX = 0; if (!S.n) break; } const dx = S.x[count] + from.x - E.x, dz = S.z[count] + from.z - E.z, d2 = dx * dx + dz * dz; if (d2 < 1600) { const f = 1 / (1 + d2 / 120); tally += f; tallyX += f * (dx * m[0] + dz * m[2]) / sqrt(d2 + 1); } } } // those who are drawn
    else if (up_ >= 90) crowdN = 0;
    set(crowd.g, 0.5 * (1 - exp(-crowdN / 5)) * exp(-max(0, up_ - 3) / 16) * (1 - 0.4 * rain), 0.5); set(crowd.pan, clamp(crowdX, -1, 1) * 0.5, 0.4);
    if ((gustT -= dt) < 0) { gustT = r(1, 3.5); gustTo = r(0.15, 1); } gust += (gustTo - gust) * min(1, dt * 0.9);
    const blow = hypot(W.x, W.y), green = (1 - 0.85 * U.uSeason.value.w) * exp(-inPark / 25) * exp(-high / 35); set(leaves.g, green * min(1, blow / 8) * (0.08 + 0.3 * gust), 0.2);
    const lake = inPark < 1 ? max(0, P.lake.distance(E.x, E.z)) : 99; set(lap.g, 0.5 * max(exp(-shore / 22) * exp(-off / 200), 0.6 * exp(-lake / 10), state === 'swim' || state === 'water' ? 1.4 : 0) * exp(-high / 30), 0.3);
    traffic(dt, damp, snow, rain); if ((look -= dt) < 0) { look = 0.2; onlookers(w?.S); }

    if ((siren -= dt) < 0) { siren = r(80, 190); const a = r(0, TAU), d = r(420, 800); shot('siren', bus.city, 0.4 * awake * (0.4 + 0.6 * low), { x: E.x + sin(a) * d, y: g0 + 2, z: E.z + Math.cos(a) * d, ref: 120, open: true, cut: 1800, rate: r(0.96, 1.05), prio: 0 }); }
    if ((honk -= dt) < 0) { honk = r(14, 45); const a = r(0, TAU), d = r(160, 380); shot('horn', bus.city, 0.3 * awake * (0.3 + 0.7 * low), { x: E.x + sin(a) * d, y: g0 + 2, z: E.z + Math.cos(a) * d, ref: 45, open: true, cut: 1500, rate: r(0.8, 1.15), prio: 0 }); }
    if ((bird -= dt) < 0) { bird = r(0.5, 3.2); const day = step(4.8, 6.5, h) * (1 - step(18.5, 20.5, h)); if (rand() < day * exp(-inPark / 40) * (1 - 0.75 * U.uSeason.value.w) * (1 - rain) && high < 60) shot('bird', bus.city, 0.13, { x: E.x + r(-30, 30), y: E.y + r(2, 12), z: E.z + r(-30, 30), ref: 7, open: true, rate: r(0.8, 1.2), prio: 0 }); }

    // Weather
    const roofed = under * step(16, 2, floorD), street = up_ < 14 ? 1 : 0, ground = exp(-min(floorD, high) / 14);
    set(veil.g, rain * (0.75 + 0.35 * rain) * (0.4 + 0.6 * low) * (1 - 0.6 * under), 0.3); set(veil.f, 3700 - 1500 * under - 1000 * deep, 0.4); set(cloth.g, rain * 0.12 * brolly * street, 0.3); set(patter.g, rain * 0.95 * ground * (1 - 0.65 * under), 0.3); set(patter.f, street ? 450 : 900, 0.4); set(drum.g, rain * (0.34 * roofed + (street ? 0.05 : 0.2) * ground), 0.3);
    if (rain > 0.05 && (drops -= dt * (3 + 15 * rain)) < 0) { drops = r(0.4, 1.6); const a = r(0, TAU), d = r(0.7, 5); if (under < 0.5 && ground > 0.1) shot('drop', bus.weather, r(0.05, 0.22) * rain, { x: E.x + sin(a) * d, y: E.y - r(0, 1.7), z: E.z + Math.cos(a) * d, ref: 1.4, open: true, rate: r(0.7, 1.3), prio: 0 }); }
    set(howl.g, min(1.2, (blow / 13) ** 1.4) * (0.12 + 0.9 * gust * gust) * (0.35 + 0.65 * (1 - low)) * (1 - 0.5 * under), 0.25); set(howl.f, 230 + 330 * gust + 8 * blow, 0.3); set(howl.pan, clamp((W.x * m[0] + W.y * m[2]) / (blow + 1), -1, 1) * -0.5, 0.3);
    const bolt = ctx.strikeAt; // moves on the frame a bolt starts, also under reduced motion, where uFlash stays 0
    if (bolt && (bolt.x !== boltX || bolt.z !== boltZ)) {
      if (boltX === boltX && ctx.weather === 'storm') {
        const d = hypot(bolt.x - E.x, bolt.z - E.z), o = { x: bolt.x, y: 300, z: bolt.z, ref: 900, open: true, prio: 2 };
        shot('thunder', bus.weather, 0.75, { ...o, rate: r(0.9, 1.15) }); // aim() adds the delay
        if (d < 1500) shot('crack', bus.weather, 0.6 * exp(-d / 700), { ...o, cut: 9000 * exp(-d / 600) + 300, rate: r(0.8, 1.05) });
      }
      boltX = bolt.x; boltZ = bolt.z;
    }

    if (bus.music.on && (note -= dt) < 0) { // sparse pad: faster, higher and brighter with speed and height
      const go = V ? min(1, wind / 45) : 0.2, scale = MODES[night > 0.6 ? 1 : h < 8 || h > 17 ? 2 : 0], root = [0, 5, -3, 2][floor(t / 28) % 4], oct = rand() < 0.55 + 0.35 * step(20, 200, high) ? 12 : 0; note = r(2.6, 4.6) * (1 - 0.55 * go);
      shot('pad', bus.music, r(0.05, 0.1), { rate: 2 ** ((root + scale[floor(rand() * scale.length)] + oct - 12) / 12), cut: 700 + 1600 * go + 900 * step(20, 200, high) - 300 * night, pan: r(-0.6, 0.6), prio: 1 });
      if (rand() < 0.3) shot('pad', bus.music, 0.06, { rate: 2 ** ((root - 24) / 12), cut: 500, prio: 1 });
    }
  }

  // People reacting to the hero (streetlife.js, gestures: 4 clap, 5 duck, 7 cheer). Rare on purpose.
  function onlookers(S) {
    if (!S?.armsWant ) return; const from = ctx.crowd.base, bx = from.x, bz = from.z; let duck = 0, clap = 0, dx = 0, dz = 0, cx = 0, cz = 0;
    for (let i = 0; i < S.n; i++) { const a = S.armsWant[i]; if (a !== 4 && a !== 5 && a !== 7 || t < S.armsFrom[i] || t > S.armsTo[i]) continue; if (a === 5) { duck++; dx += S.x[i]; dz += S.z[i]; } else { clap++; cx += S.x[i]; cz += S.z[i]; } }
    if (duck && t - gasped > 7) { gasped = t; if (rand() < 0.6) shot('gasp', bus.city, 0.1 + 0.04 * min(4, duck), { x: bx + dx / duck, y: ctx.groundY(bx + dx / duck, bz + dz / duck) + 1.6, z: bz + dz / duck, ref: 5, rate: r(0.9, 1.15) }); }
    if (clap > 1 && t - clapped > 9) { clapped = t; shot('claps', bus.city, 0.07 + 0.04 * min(5, clap), { x: bx + cx / clap, y: ctx.groundY(bx + cx / clap, bz + cz / clap) + 1.4, z: bz + cz / clap, ref: 6, rate: r(0.94, 1.08) }); }
  }

  const heavy = c => c.type === 'bus' || c.size > 1 || c.body === 'step' || c.body === 'ambulance';
  function motor(v, kind) { // a source plays one recording for life: the silent voice gets another source
    if (v.kind === kind) return;
    v.es.stop(); v.es.disconnect(); loops--; v.es = loop(kind, v.out); v.er = v.es.playbackRate; v.kind = kind;
  }
  function traffic(dt, damp, snow, rain) {
    if ((sorted -= dt) < 0) { // the twelve nearest, then hand out voices; a voice changes car only while it is silent
      sorted = 0.12; near.fill(null); nearD.fill(140);
      for (const c of ctx.cars) { const dx = c.x - E.x, dz = c.z - E.z; if (abs(dx) > 140 || abs(dz) > 140) continue; const d = hypot(dx, dz, E.y - 1 - (c.y ?? 0)); doors(c, d); if (d >= nearD[11]) continue; let j = 11; for (; j > 0 && nearD[j - 1] > d; j--) { nearD[j] = nearD[j - 1]; near[j] = near[j - 1]; } nearD[j] = d; near[j] = c; }
      for (let j = 0; j < CARS; j++) { const v = cars[j]; if (v.car) { const rank = near.indexOf(v.car); if (rank < 0 || rank > (j < NEAR ? 5 : 10)) { v.car = null; v.wait = t + 0.35; set(v.e, 0, 0.05); set(v.y, 0, 0.05); } } }
      for (let j = 0; j < CARS; j++) { const v = cars[j]; if (v.car || t < v.wait) continue; const c = near.find(c => c && !cars.some(o => o.car === c)); if (!c) break; v.car = c; v.fresh = true; motor(v, heavy(c) ? 'diesel' : 'engine'); v.speed = c.speed; v.seen = v.clear = ray(E.x, E.y, E.z, c.x, 1 + (c.y ?? 0), c.z) > 0.97 ? 1 : 0; }
    }
    const spy = turn % CARS; half2 ^= 1; // each voice is set every other frame
    for (let j = 0; j < CARS; j++) {
      const v = cars[j], c = v.car; if (!c) continue;
      const y = 1 + (c.y ?? 0); if (j === spy) v.seen = ray(E.x, E.y, E.z, c.x, y, c.z) > 0.97 ? 1 : 0;
      if ((j & 1) !== half2 && !v.fresh) continue;
      v.clear += (v.seen - v.clear) * min(1, dt * 12);
      const d = aim(c.x, y, c.z), sp = c.speed, acc = clamp(c.accel ?? (sp - v.speed) / (2 * dt), -9, 5), big2 = c.type === 'bus' || c.type === 'van', fires = big2 && v.kind === 'engine' ? 0.8 : 1, // delivery vans turn slower than cars
         att = 2.4 * 7 / (7 + d) * step(140, 100, d) * (0.4 + 0.6 * v.clear);
      const closing = ((c.x - E.x) * (c.dx * sp - E.vx) + (y - E.y) * -E.vy + (c.z - E.z) * (c.dz * sp - E.vz)) / d, bend = clamp(SOUND / (SOUND + closing), 0.7, 1.4);
      while (sp > v.gear * 4.4 + 5) v.gear++; while (v.gear && sp < v.gear * 4.4 - 0.4) v.gear--;
      const revs = Number.isFinite(c.rpm) ? clamp(c.rpm / 1500, 0.4, 2.6) : 0.62 + (sp - v.gear * 4.4 + 0.4) * 0.13 + 0.03 * v.gear, push = step(0, 2, acc), tc = v.fresh ? 0.001 : 0.08;
      set(v.er, revs * fires * v.tone * bend, tc); set(v.e, att * (big2 ? 0.95 : 0.55) * (0.5 + 0.5 * push + 0.02 * sp), 0.09);
      const roll = min(1.3, sp / 12) ** 1.4 * att; set(v.y, roll * (0.42 + 0.08 * damp) * (1 - 0.55 * snow), 0.09); set(v.tf, 750 + 900 * damp - 250 * snow, tc);
      if (v.near && closing > 0 && d < 12 && sp > 6 && rain > 0.3 && t - v.sprayed > 5) { v.sprayed = t; if (rand() < 0.6) shot('spray', bus.city, 0.1 + 0.012 * sp, { x: c.x, y: y - 0.6, z: c.z, ref: 6, rate: r(0.85, 1.15) }); } v.near = closing < 0; // just gone by
      set(v.tr, bend, tc);
      set(v.lp, dull(d) * (0.06 + 0.94 * v.clear ** 2) * (big2 ? 0.5 : 1) + 200 + 300 * push, tc); if (j >= NEAR) flat(); set(v.pan.positionX, dir.x, tc); set(v.pan.positionY, dir.y, tc); set(v.pan.positionZ, dir.z, tc);
      if (c.braking && v.speed > 2.2 && sp <= 2.2 && d < 45 && rand() < 0.3) shot('brake', bus.city, big2 ? 0.16 : 0.09, { x: c.x, y: y - 0.5, z: c.z, ref: 7, rate: big2 ? r(0.65, 0.8) : r(0.9, 1.15), prio: 0 });
      if (v.kind === 'diesel' && c.type !== 'bus' && v.speed > 0.15 && sp <= 0.15 && d < 45) shot('air', bus.city, 0.2, { x: c.x, y: y - 0.4, z: c.z, ref: 7, rate: r(0.8, 0.95), prio: 0 }); // air brakes let go
      v.speed = sp; v.fresh = false;
    }
    const horns = ctx.traffic?.horns; if (!Array.isArray(horns)) return;
    let last = hornT; for (const a of horns) if (a && a.t > (hornT === hornT ? hornT : t - 0.2)) { if (abs(a.x - E.x) < 250 && abs(a.z - E.z) < 250) shot('horn', bus.city, 0.4, { x: a.x, y: 1 + (a.y ?? 0), z: a.z, ref: 11, rate: a.type === 'bus' ? r(0.6, 0.68) : r(0.88, 1.16), prio: 1 }); last = last === last ? max(last, a.t) : a.t; } hornT = last;
  }

  // drive.js: doors [{ x, z, open 0..1 }] on a stopped vehicle, none = shut. Heard as they start to move, and as a cab's meets its frame.
  const ajar = new WeakMap();
  function doors(c, d) {
    if (d > 40) { ajar.delete(c); return; }
    let o = c, now = 0; if (c.doors) for (const e of c.doors) if (e.open > now) { now = e.open; o = e; }
    const was = ajar.get(c); if (was === now) return; ajar.set(c, now); if (was === undefined) return; // first seen: nothing has moved yet
    const at = { x: o.x, y: 1.2 + (c.y ?? 0), z: o.z, ref: 5, prio: 1, rate: r(0.93, 1.07) };
    if (c.type === 'bus') { if (was === 0 || was > 0.98) { shot('air', bus.city, 0.26, at); shot('fold', bus.city, 0.22, { ...at, at: 0.1 }); } }
    else if (was === 0) shot('latch', bus.city, 0.2, at); else if (now === 0) shot('clunk', bus.city, 0.42, at);
  }

  ctx.sound = { ac, bus: { ...bus, city: rail }, bank, shot, aim, dir, gain, filt, set }; // for trains.js, which has its own loops
  return {
    play, update,
    volume(v, tc = 0.03) { set(volume.gain, v, tc); },
    music(on) { bus.music.on = on; note = 0.3; set(bus.music.gain, on ? 1 : 0, on ? 0.2 : 0.6); },
    open(on, tc = 0.5) { world.on = on; world.gain.cancelScheduledValues(ac.currentTime); world.gain.setTargetAtTime(on ? 1 : 0, ac.currentTime, tc); }, // the world, not the interface
    tick() { shot('tick', bus.ui, 0.25, NONE); },
  };
}

// ---------------------------------------------------------------- start, stop, controls

const STORE = 'gridlight.sound';
export function install(ctx) {
  const AC = window.AudioContext ?? window.webkitAudioContext; if (!AC || !window.PannerNode) return;
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch {}
  const cfg = { volume: Number.isFinite(saved.volume) ? clamp(saved.volume, 0, 1) : 0.7, mute: saved.mute === true, music: saved.music === true };
  const pause = document.getElementById('pause'), bank = {}, work = bake(ctx.rng('sound'), bank);
  let ac = null, engine = null, timer = 0, open = false;

  // The waveforms are drawn a few ms at a time while the city is already running. After an early click the rest is hurried along,
  // still in small pieces, and the sound fades in when they are ready.
  const idle = window.requestIdleCallback ?? (fn => setTimeout(fn, 60));
  let baked = false; const chip = () => { if (!baked && !(baked = work.next().done)) idle(chip, { timeout: 120 }); }; idle(chip, { timeout: 1500 });

  const wanted = () => !document.hidden && !pause?.open && !cfg.mute && cfg.volume > 0;
  function sync() { // fade, then stop the clock, so nothing clicks and nothing runs unheard
    if (!ac) return;
    const on = wanted(); clearTimeout(timer);
    if (on) { if (ac.state !== 'running') ac.resume().catch(() => {}); if (!open) engine?.open(true); }
    else { if (open) engine?.open(false, 0.03); timer = setTimeout(() => { if (!wanted()) ac.suspend().catch(() => {}); }, 220); }
    open = on;
  }
  function build() {
    engine = makeSound(ctx, ac, bank); engine.volume(cfg.volume ** 2, 0.6); engine.music(cfg.music); if (open) engine.open(true);
  }
  function begin() {
    if (!ac) {
      if (!wanted()) return;
      ac = new AC({ sampleRate: SR, latencyHint: 'interactive' }); // the rest in build()
    }
    if (wanted() && (ac.state !== 'running' || !open)) sync();
  }
  for (const e of ['pointerup', 'keydown', 'click']) addEventListener(e, ev => { if (ev.isTrusted !== false && ev.code !== 'Escape') begin(); }, true);
  document.addEventListener('visibilitychange', sync);
  ctx.onPlay?.((...e) => { if (open) engine?.play(...e); });
  ctx.onUpdate((dt, t) => { if (!ac) return; if (wanted() !== open) sync();
    if (!engine) { if (baked) return build(); const a = performance.now(); while (!baked && performance.now() - a < 3) baked = !!work.next().done; return; }
    if (open) engine.update(dt, t); });

  // ---- Controls, the same in the panel and the pause dialog
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const sets = [];
  function change(part, preview) {
    Object.assign(cfg, part); try { localStorage.setItem(STORE, JSON.stringify(cfg)); } catch {}
    for (const f of sets) f();
    begin(); if (!engine) return;
    engine.volume(cfg.volume ** 2); engine.music(cfg.music); sync();
    if (preview && !cfg.mute && cfg.volume > 0 && !open) { clearTimeout(timer); ac.resume().then(() => engine.tick()).catch(() => {}); timer = setTimeout(sync, 300); } // paused: still let them hear the level
  }
  const slider = () => { const i = el('input', { type: 'range', min: 0, max: 1, step: 0.05, oninput: () => change({ volume: +i.value, mute: false }), onchange: () => change({}, true) }); sets.push(() => { i.value = cfg.volume; i.setAttribute('aria-valuetext', cfg.mute ? 'Muted' : `${Math.round(cfg.volume * 100)}%`); }); return i; };
  const panel = document.getElementById('panel');
  if (panel) {
    const button = (text, key) => { const b = el('button', { type: 'button', textContent: text, onclick: () => change({ [key]: !cfg[key] }) }); sets.push(() => b.setAttribute('aria-pressed', cfg[key])); return b; };
    const row = el('div', { className: 'row' }, el('label', { style: 'flex:1' }, 'Sound ', slider()), button('Mute', 'mute'), button('Music', 'music'));
    panel.insertBefore(row, document.getElementById('hint'));
  }
  if (pause) {
    const box = (text, key) => { const i = el('input', { type: 'checkbox', onchange: () => change({ [key]: i.checked }) }); sets.push(() => { i.checked = cfg[key]; }); return el('label', {}, i, text); };
    const at = document.getElementById('pause-sense')?.closest('label'), parts = [el('label', {}, 'Sound volume ', slider()), box(' Mute all sound', 'mute'), box(' Music', 'music')];
    at ? at.after(...parts) : pause.append(...parts);
  }
  for (const f of sets) f();
}
