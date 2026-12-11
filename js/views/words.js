// In words: plain-language comparisons. Also the screen-reader friendly summary.
import { describe, fits, CONTAINERS } from '../words.js';
import { fmtDims } from '../parse.js';
import { extents } from '../items.js';
import { el } from '../ui.js';

export async function mount(host, api) {
  const wrap = el('div', { class: 'words' });
  host.append(wrap);
  function render() {
    const items = api.items();
    const s = api.settings();
    const sys = s.units === 'metric' ? 'metric' : s.units === 'both' ? 'both' : 'imperial';
    if (!items.length) { wrap.replaceChildren(el('p', { text: 'All items are hidden. Turn one back on in the list.' })); return; }
    const blocks = items.map(it => el('section', {},
      el('h3', { text: it.name }),
      el('p', { class: 'hint', text: fmtDims(it, sys) }),
      el('ul', {}, ...describe(it, s.handMm, sys).map(t => el('li', { text: t }))),
    ));
    if (items.length > 1) {
      // size order and ratio between neighbours
      const vol = (it) => extents(it).reduce((a, b) => a * b, 1);
      const sorted = [...items].sort((a, b) => vol(a) - vol(b));
      const lines = [];
      for (let i = 1; i < sorted.length; i++) {
        const a = sorted[i - 1], b = sorted[i];
        const r = vol(b) / vol(a);
        const la = Math.max(...extents(a)), lb = Math.max(...extents(b));
        lines.push(`${b.name} holds about ${r < 10 ? r.toFixed(1) : Math.round(r)}× as much as ${a.name}, and is ${Math.round((lb / la - 1) * 100)}% longer.`);
      }
      blocks.unshift(el('section', {}, el('h3', { text: 'Side by side' }), el('ul', {}, ...lines.map(t => el('li', { text: t })))));
    }
    const fitRows = items.map(it => {
      const d = extents(it);
      return el('li', {}, `${it.name}: `, CONTAINERS.map(c => `${fits(d, c) ? '✓' : '✗'} ${c.name.replace(/^an? /, '')}`).join(' · '));
    });
    blocks.push(el('section', {}, el('h3', { text: 'Will it fit?' }), el('ul', {}, ...fitRows),
      el('p', { class: 'hint', text: 'Pocket, purse, backpack and trunk sizes are typical, not exact. Soft items squeeze; hard ones don’t.' })));
    wrap.replaceChildren(...blocks);
  }
  render();
  return { update: render, destroy() {} };
}
