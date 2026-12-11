// Actual size: the item's face drawn at true size on this screen, after a one-time bank-card calibration.
import { el } from '../ui.js';
import { fmtLen } from '../parse.js';
import { orientedExtents, defaultOrient } from '../scene3d.js';

const CARD_W = 85.6, CARD_H = 53.98;
const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}

export function screenKey() {
  const w = Math.min(screen.width, screen.height), h = Math.max(screen.width, screen.height);
  return `${w}x${h}@${Math.round((devicePixelRatio || 1) * 100)}`;
}
// CSS px per mm. Browsers define 96 CSS px per inch, but real screens differ, hence calibration.
export function pxPerMm(settings) {
  const v = settings.screen?.[screenKey()];
  return v > 0.5 && v < 30 ? { k: v, calibrated: true } : { k: 96 / 25.4, calibrated: false };
}

export async function mount(host, api) {
  const top = el('div', { class: 'toolbar' });
  const area = el('div', { class: 'actual', tabindex: '0', 'aria-label': 'Item drawn at actual size. Scroll to see all of it.' });
  const note = el('p', { class: 'note' });
  host.append(top, area, note);
  const orient = new Map();
  let selectedId = null;

  function calibrate() {
    const s = api.settings();
    let k = pxPerMm(s).k;
    const cardEl = el('div', { class: 'calib-card' }, 'Card');
    const setSize = () => { cardEl.style.width = (CARD_W * k) + 'px'; cardEl.style.height = (CARD_H * k) + 'px'; };
    setSize();
    const slider = el('input', { type: 'range', class: 'slider', min: '1.5', max: '12', step: '0.005', value: String(k), 'aria-label': 'Card outline size' });
    slider.oninput = () => { k = Number(slider.value); setSize(); };
    const nudge = (f) => { k = Math.min(12, Math.max(1.5, k * f)); slider.value = String(k); setSize(); };
    const dlg = api.openDialog('Measure your screen (once)', [
      el('p', { text: 'Hold any bank, ID or gift card flat against the screen, top-left corner on the outline’s corner. Resize the outline until it matches the card exactly.' }),
      el('div', { class: 'calib-area', style: { height: Math.max(200, CARD_H * 12 + 40) + 'px', placeItems: 'start', padding: '8px' } }, cardEl),
      slider,
      el('div', { class: 'row gap' },
        el('button', { class: 'btn', type: 'button', 'aria-label': 'Smaller', onclick: () => nudge(1 / 1.004) }, '−'),
        el('button', { class: 'btn', type: 'button', 'aria-label': 'Bigger', onclick: () => nudge(1.004) }, '+'),
        el('span', { class: 'sep', style: { flex: '1' } }),
        el('button', { class: 'btn primary', type: 'button', onclick: () => {
          s.screen = { ...(s.screen || {}), [screenKey()]: k }; api.saveSettings(); dlg.close(); render(); api.toast('Screen measured. Sizes here are now true to life.');
        } }, 'It matches')),
      el('p', { class: 'hint', text: 'No card? A US quarter is 24.26 mm across, a dollar bill 156 mm long.' }),
    ]);
  }

  function render() {
    const items = api.items();
    const s = api.settings();
    const sys = s.units === 'metric' ? 'metric' : 'imperial';
    const { k, calibrated } = pxPerMm(s);
    if (!items.length) { area.replaceChildren(); note.textContent = 'All items are hidden. Turn one back on in the list.'; top.replaceChildren(); return; }
    const it = items.find(i => i.id === selectedId) || items[0];
    if (!orient.has(it.id)) orient.set(it.id, defaultOrient(it, 'table'));
    const o = orient.get(it.id);
    // the face you would see looking down from above (x by z) for things lying flat; screens/cylinders: front
    let [wMm, hMm] = (() => {
      const e = orientedExtents(it, o);
      if (it.shape === 'screen' || it.shape === 'cyl') return [e[0], e[1]];
      return [e[0], e[2]];
    })();
    if (it.shape === 'flat') [wMm, hMm] = [it.dims[0], it.dims[1]];
    if (it.shape === 'sphere') { wMm = hMm = it.dims[0]; }
    const W = wMm * k, H = hMm * k;
    const pad = 28;
    const vw = area.clientWidth || 360, vh = area.clientHeight || 400;
    const sw = Math.max(vw, W + pad * 2), sh = Math.max(vh, H + pad * 2);
    const root = svg('svg', { width: sw, height: sh, viewBox: `0 0 ${sw} ${sh}`, role: 'img', 'aria-label': `${it.name} at actual size, ${fmtLen(wMm, sys)} by ${fmtLen(hMm, sys)}` });
    // ruler ticks along top and left
    const unitMm = sys === 'metric' ? 10 : 25.4;
    const g = svg('g', { stroke: 'currentColor', opacity: '0.45' });
    for (let x = 0; x * unitMm * k <= sw; x++) { const px = pad + x * unitMm * k; g.append(svg('line', { x1: px, y1: 0, x2: px, y2: x % (sys === 'metric' ? 5 : 1) === 0 ? 14 : 8 })); }
    for (let y = 0; y * unitMm * k <= sh; y++) { const py = pad + y * unitMm * k; g.append(svg('line', { x1: 0, y1: py, x2: y % (sys === 'metric' ? 5 : 1) === 0 ? 14 : 8, y2: py })); }
    root.append(g);
    const color = it.color || '#2563eb';
    const x0 = pad + Math.max(0, (sw - pad * 2 - W) / 2), y0 = pad + Math.max(0, (sh - pad * 2 - H) / 2);
    if (it.shape === 'sphere') root.append(svg('ellipse', { cx: x0 + W / 2, cy: y0 + H / 2, rx: W / 2, ry: H / 2, fill: color, 'fill-opacity': '0.18', stroke: color, 'stroke-width': '2' }));
    else root.append(svg('rect', { x: x0, y: y0, width: W, height: H, rx: it.shape === 'screen' ? 6 : 3, fill: color, 'fill-opacity': '0.18', stroke: color, 'stroke-width': '2' }));
    const fs = Math.max(12, Math.min(22, W / 10, H / 3));
    root.append(svg('text', { x: x0 + W / 2, y: y0 + H + 18 > sh ? y0 + H - 6 : y0 + H + 18, 'text-anchor': 'middle', 'font-size': fs, fill: 'currentColor' }, fmtLen(wMm, sys)));
    root.append(svg('text', { x: x0 - 6, y: y0 + H / 2, 'text-anchor': 'middle', 'font-size': fs, fill: 'currentColor', transform: `rotate(-90 ${x0 - 6} ${y0 + H / 2})` }, fmtLen(hMm, sys)));
    area.replaceChildren(root);
    area.scrollLeft = 0; area.scrollTop = 0;
    const screensW = W / vw, screensH = H / vh;
    const bigger = screensW > 1.02 || screensH > 1.02;
    top.replaceChildren(
      ...(items.length > 1 ? [el('select', { 'aria-label': 'Item', onchange: (e) => { selectedId = e.target.value; render(); } }, ...items.map(i => el('option', { value: i.id, selected: i.id === it.id }, i.name)))] : []),
      it.shape !== 'sphere' && it.shape !== 'flat' ? el('button', { class: 'btn small', type: 'button', onclick: () => { orient.set(it.id, (o + 1) % (it.shape === 'cyl' ? 2 : 6)); render(); } }, 'Show another side') : null,
      el('span', { class: 'sep' }),
      el('button', { class: 'btn small' + (calibrated ? '' : ' primary'), type: 'button', onclick: calibrate }, calibrated ? 'Re-measure screen' : 'Measure my screen'),
    );
    const parts = [];
    if (!calibrated) parts.push('Not measured yet: this screen’s size is a guess and can be off by 10–30%. Tap “Measure my screen” (takes 20 seconds, needs any bank card).');
    if (bigger) parts.push(`This is bigger than your screen (${Math.max(screensW, screensH).toFixed(1)}× the ${screensW >= screensH ? 'width' : 'height'}). Scroll to see all of it, or use “In my room”.`);
    else parts.push(`Shown at real size${calibrated ? '' : ' (once measured)'}: hold the real thing up to the screen to compare. Ticks are ${sys === 'metric' ? '1 cm' : '1 in'} apart.`);
    note.textContent = parts.join(' ');
    note.classList.toggle('warnbox', !calibrated);
  }

  const ro = new ResizeObserver(() => render()); ro.observe(area);
  render();
  return { update: render, destroy() { ro.disconnect(); } };
}
