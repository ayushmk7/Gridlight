// Credits in the pause menu, read when first opened. data/credits.json is the list: an entry, or { file } for a list that stands with its data.
const DATA = new URL('../data/', import.meta.url);
async function read(name) {
  const r = await fetch(new URL(name, DATA)); if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return name.endsWith('.gz') ? (await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json()).credit : r.json();
}
export const list = async (get = read) => (await Promise.all((await get('credits.json')).map(e => e.file ? get(e.file) : e))).flat();

export function install(ctx) {
  const $ = id => document.getElementById(id), box = $('credits'), dl = box.querySelector('dl'), open = $('pause-credits'); let full = false;
  const make = (tag, textContent, more) => Object.assign(document.createElement(tag), { textContent, ...more });
  open.onclick = async () => {
    box.showModal(); if (full) return;
    dl.replaceChildren(make('dd', 'Loading…'));
    try {
      dl.replaceChildren(...(await list()).flatMap(e => [make('dt', e.what), make('dd', e.who), ...[e.licence && `Licence: ${e.licence}`, e.note].filter(Boolean).map(t => make('dd', t)),
        ...e.url ? [make('dd', '')] : []].map((n, i, a) => { if (e.url && i === a.length - 1) n.append(make('a', e.url.replace('https://', ''), { href: e.url, target: '_blank', rel: 'noopener' })); return n; }))); full = true;
    } catch (e) { console.error('credits:', e); dl.replaceChildren(make('dd', 'The credits could not be loaded. Close this and try again.')); }
  };
  $('credits-close').onclick = () => box.close();
  $('pause').addEventListener('close', () => box.close()); // the gamepad's menu button closes both
}
