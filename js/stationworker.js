// Plans stations and tracks beside the page, so that walking up to one costs no frame. First it tells where the tracks lie: { runs }. In: { key, i } or { key }; out: { key, P }, the boxes as arrays.
import { load } from './transit.js';
import { plan, solids, packs, PUT, KIND } from './stationplan.js';
import { bake } from './lamplight.js';
import { runs, tracks, joined } from './trackplan.js';
let ready = null; const net_ = () => ready ??= load(new URL('../data/transit/net.bin.gz', import.meta.url)).then(net => { const rows = net.table; if (!rows) throw new Error('no stations.json'); const all = runs(net), units = joined(all); postMessage({ runs: units.map(u => ({ ...u, parts: u.parts.map(({ pat, s0, s1 }) => ({ pat, s0, s1 })) })) }); return { net, rows, all, byKey: new Map(units.map(u => [u.key, u])) }; }).catch(e => { ready = null; throw e; }); // the next question loads it once more
const { abs } = Math, lines = (net, P) => { // which lines stop here, for the signs, and the colour of the first; on a platform only those that stop on its level. P.lines[0]: the whole station
  const all = new Map(), at = new Map(), dys = [...new Set(net.stations[P.i].platforms.map(p => p.dy))]; for (const p of net.pats) if (!p.boat) for (const v of p.via ?? []) if ((v.station === P.i || v.station === P.twin) && v.stops) { const { show, trunk } = net.lines[p.line], dy = net.stations[v.station].tracks[v.track]?.dy; if (show.length > 2) continue; all.set(show, trunk); (at.get(dy) ?? at.set(dy, new Map()).get(dy)).set(show, trunk); }
  const rows = [all, ...dys.length > 1 ? dys.map(d => at.get(d) ?? all) : []].map(l => [...l].sort((a, b) => a[0] < b[0] ? -1 : 1)), words = rows.map(s => s.map(q => q[0]).join(' ')); P.lines = [...new Set(words)];
  const of = P.zones.map(z => { const k = dys.findIndex(d => abs(z.y0 - d) < 2.4); return dys.length > 1 && k >= 0 ? k + 1 : 0; }); P.zones.forEach((z, i) => z.sign = P.lines.indexOf(words[of[i]]));
  for (let k = 0; k < P.draw.length; k += PUT) if (P.draw[k + 8] === KIND.sign) P.draw[k + 10] = ((rows[of[P.draw[k + 9]] ?? 0][0]?.[1] ?? 0) + 0.5) / 12;
};
net_().catch(() => {}); // without data there are no stations; the page says so once
onmessage = async ({ data: { i, key, land, P: made } }) => {
  try { const { net, rows, all, byKey } = await net_(), P = made !== undefined ? made : i === undefined ? tracks(net, byKey.get(key), all, land) : plan(net, i, rows, land); if (P) { if (i !== undefined) lines(net, P); P.draw = new Float32Array(P.draw); P.boxes ??= solids(P); P.solid = null; bake(P); P.packs = packs(P); } postMessage({ key, P }, P ? [P.draw.buffer, P.boxes.buffer, P.light.data.buffer, ...P.packs.flatMap(p => p ? [p.A.buffer] : [])] : []); } catch (e) { postMessage({ key, error: String(e.stack ?? e) }); }
};
