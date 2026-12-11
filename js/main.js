import { parseDimensions, fmtDims, UNIT_MM, readNumber } from './parse.js';
import { makeItem, itemFromCandidate, fromParams, toParams, loadSettings, saveSettings, loadSaved, saveSaved, store, SHAPE_NAMES } from './items.js';
import { PRESETS } from './refs.js';
import { el, toast, openDialog, COLORS, copyText } from './ui.js';
import { BOOKMARKLET_SRC } from './bookmarklet.js';

const VIEWS = ['compare', 'words', 'hand', 'room', 'actual', 'photo'];
const state = {
  items: [], hidden: new Set(), view: 'compare', settings: loadSettings(), saved: loadSaved(),
  pendingCands: [], ctrl: null, mounting: null,
};
window.__ts = state; // handy for debugging and tests; holds no secrets

const $ = (id) => document.getElementById(id);

// ---------------- items ----------------
function colorOf(it) { return COLORS[state.items.indexOf(it) % COLORS.length]; }
export function visibleItems() { return state.items.filter(i => !state.hidden.has(i.id)).map(i => ({ ...i, color: colorOf(i) })); }

function addItems(list, { replace = false, focusView = true } = {}) {
  if (replace) { state.items = []; state.hidden.clear(); }
  for (const it of list) {
    if (state.items.length >= 12) { toast('Up to 12 items at a time. Remove one to add more.'); break; }
    state.items.push(it);
  }
  changed();
  if (focusView && list.length && matchMedia('(max-width: 899px)').matches) $('viewer').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function changed() {
  renderList();
  syncUrl();
  store.set('session', state.items);
  if (state.ctrl?.update) { try { state.ctrl.update(); } catch (e) { console.error(e); } }
  else if (!state.mounting) mountView(state.view);
}

function syncUrl() {
  const p = toParams(state.items, { v: state.view !== 'compare' ? state.view : null });
  const url = location.pathname + (p.toString() ? '?' + p.toString() : '');
  try { history.replaceState(null, '', url); } catch { /* sandboxed */ }
}

function renderList() {
  const card = $('itemsCard');
  card.hidden = state.items.length === 0 && state.saved.length === 0;
  const ul = $('itemList');
  ul.replaceChildren(...state.items.map((it, idx) => {
    const off = state.hidden.has(it.id);
    const savedAlready = state.saved.some(s => sameItem(s, it));
    return el('li', { class: off ? 'off' : '' },
      el('span', { class: 'sw', style: { background: COLORS[idx % COLORS.length] }, 'aria-hidden': 'true' }),
      el('div', { class: 'meta' },
        el('b', { text: it.name, title: it.name }),
        el('span', { text: fmtDims(it, state.settings.units === 'metric' ? 'metric' : 'imperial') + (it.unitGuessed ? ' · unit guessed' : '') })),
      el('div', { class: 'acts' },
      el('button', { class: 'btn small ghost', type: 'button', 'aria-pressed': String(!off), title: off ? 'Show' : 'Hide', 'aria-label': (off ? 'Show ' : 'Hide ') + it.name,
        onclick: () => { off ? state.hidden.delete(it.id) : state.hidden.add(it.id); changed(); } }, off ? '◌' : '●'),
      el('button', { class: 'btn small ghost', type: 'button', title: 'Edit', 'aria-label': 'Edit ' + it.name, onclick: () => editItem(it) }, '✎'),
      el('button', { class: 'btn small ghost', type: 'button', title: savedAlready ? 'Saved' : 'Save for later', 'aria-label': 'Save ' + it.name, disabled: savedAlready,
        onclick: () => { state.saved.unshift(it); saveSaved(state.saved); renderList(); toast('Saved on this device.'); } }, savedAlready ? '★' : '☆'),
      el('button', { class: 'btn small ghost', type: 'button', title: 'Remove', 'aria-label': 'Remove ' + it.name,
        onclick: () => { state.items = state.items.filter(x => x !== it); state.hidden.delete(it.id); changed(); } }, '✕')));
  }));
  const sw = $('savedWrap');
  sw.hidden = state.saved.length === 0;
  $('savedCount').textContent = String(state.saved.length);
  $('savedList').replaceChildren(...state.saved.map(it => el('li', {},
    el('div', { class: 'meta' }, el('b', { text: it.name }), el('span', { text: fmtDims(it, state.settings.units === 'metric' ? 'metric' : 'imperial') })),
    el('button', { class: 'btn small', type: 'button', onclick: () => addItems([makeItem({ ...it, id: undefined })]) }, 'Show'),
    el('button', { class: 'btn small ghost', type: 'button', 'aria-label': 'Delete saved ' + it.name,
      onclick: () => { state.saved = state.saved.filter(s => s !== it); saveSaved(state.saved); renderList(); } }, '✕'))));
}
function sameItem(a, b) { return a.name === b.name && a.shape === b.shape && a.dims.every((d, i) => Math.abs(d - b.dims[i]) < 0.05); }

// ---------------- reading pasted text ----------------
function readText(text, { auto = false } = {}) {
  const box = $('candidates');
  box.replaceChildren();
  const t = (text || '').trim();
  if (!t) { if (!auto) toast('Paste or type a size first.'); return; }
  const r = parseDimensions(t, { locale: state.settings.locale });
  if (!r.candidates.length) {
    const why = r.warnings.some(w => w.code === 'out_of_range') ? 'Those numbers are too small or too big to be a real size. Check them.'
      : /https?:\/\//.test(t) ? 'That looks like a link. Links don’t carry the size, so copy the size from the product page (often under “Specifications” or “Dimensions”). The TrueScale button or extension can do this for you — see Help.'
      : 'No size found. Sizes look like “20 x 11 x 6 cm” or “7.87 x 4.53 x 2.36 in”. You can also use “Type it”.';
    box.append(el('p', { class: 'msg', role: 'alert', text: why }));
    return;
  }
  const cands = r.candidates.slice(0, 12);
  if (cands.length === 1 && !cands[0].unitGuessed && cands[0].note !== 'four_numbers') {
    addItems([itemFromCandidate(cands[0])]);
    $('pasteBox').value = '';
    toast(`Added: ${fmtDims(cands[0], state.settings.units === 'metric' ? 'metric' : 'imperial')}`);
    return;
  }
  state.pendingCands = cands;
  renderCands();
}

function renderCands() {
  const box = $('candidates');
  const cands = state.pendingCands;
  const sys = state.settings.units === 'metric' ? 'metric' : 'imperial';
  const list = el('div', { class: 'cands' });
  cands.forEach((c, i) => {
    const unitSel = el('select', { 'aria-label': 'Unit for these numbers', class: 'small' },
      ...['in', 'cm', 'mm', 'm', 'ft'].map(u => el('option', { value: u, selected: u === c.unit }, { in: 'inches', cm: 'cm', mm: 'mm', m: 'metres', ft: 'feet' }[u])));
    unitSel.onchange = () => {
      const f = UNIT_MM[unitSel.value] / UNIT_MM[c.unit];
      c.dims = c.dims.map(d => d * f); if (c.diag) c.diag *= f; c.unit = unitSel.value; c.unitGuessed = false; renderCands();
    };
    const label = c.name || (cands.length > 1 ? `Size ${i + 1}` : 'Item');
    list.append(el('div', { class: 'cand' },
      el('div', { class: 't', text: label }),
      el('div', { class: 'd', text: `${fmtDims(c, sys)} · ${SHAPE_NAMES[c.shape] || c.shape}` + (c.note === 'range' ? ' · used the larger number of a range' : '') }),
      c.unitGuessed ? el('div', { class: 'row gap wrap' }, el('span', { class: 'chip', text: 'Unit not given — is this right?' }), unitSel) : null,
      c.note === 'four_numbers' ? el('span', { class: 'chip', text: 'Four numbers found — only the first three are used' }) : null,
      el('div', { class: 'row gap' }, el('button', { class: 'btn small primary', type: 'button', onclick: () => { addItems([itemFromCandidate(c)]); state.pendingCands = state.pendingCands.filter(x => x !== c); renderCands(); } }, 'Show this'))));
  });
  const head = cands.length > 1
    ? el('div', { class: 'row between' }, el('b', { text: `Found ${cands.length} sizes` }),
      el('button', { class: 'btn small primary', type: 'button', onclick: () => { addItems(cands.map(c => itemFromCandidate(c))); state.pendingCands = []; renderCands(); $('pasteBox').value = ''; } }, 'Compare all'))
    : null;
  box.replaceChildren(...(cands.length ? [head, list].filter(Boolean) : []));
}

// ---------------- manual form ----------------
function setupManual() {
  const form = $('manualForm');
  $('manualBtn').onclick = () => {
    form.hidden = !form.hidden; $('manualBtn').setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) $('mA').focus();
  };
  $('mUnit').value = state.settings.units === 'metric' ? 'cm' : 'in';
  const shapeUi = () => {
    const s = $('mShape').value;
    const labels = { box: ['Length', 'Width', 'Height'], flat: ['Length', 'Width'], cyl: ['Diameter', 'Height'], sphere: ['Diameter'], screen: ['Diagonal'] }[s];
    ['mL1', 'mL2', 'mL3'].forEach((id, i) => { const f = $(id).parentElement; f.hidden = !labels[i]; if (labels[i]) $(id).textContent = labels[i]; });
    $('mAspectWrap').hidden = s !== 'screen';
  };
  $('mShape').onchange = shapeUi; shapeUi();
  form.onsubmit = (e) => {
    e.preventDefault();
    const s = $('mShape').value;
    const unit = $('mUnit').value;
    const vals = ['mA', 'mB', 'mC'].filter(id => !$(id).parentElement.hidden).map(id => readNumber($(id).value));
    if (vals.some(v => !(v > 0))) { toast('Fill in every number with a value above zero.'); return; }
    const mm = vals.map(v => v * UNIT_MM[unit]);
    try {
      const it = s === 'screen'
        ? makeItem({ shape: s, diag: mm[0], aspect: $('mAspect').value.split(':').map(Number), unit, name: $('mName').value })
        : makeItem({ shape: s, dims: mm, unit, name: $('mName').value });
      addItems([it]);
      ['mA', 'mB', 'mC', 'mName'].forEach(id => { $(id).value = ''; });
    } catch (err) { toast(err.message); }
  };
}

function editItem(it) {
  const name = el('input', { value: it.name, maxlength: '80', 'aria-label': 'Name' });
  const unit = it.unit || 'in';
  const f = UNIT_MM[unit];
  const isScreen = it.shape === 'screen';
  const vals = isScreen ? [it.diag / f] : it.dims.map(d => d / f);
  const labels = { box: ['Length', 'Width', 'Height'], flat: ['Length', 'Width'], cyl: ['Diameter', 'Height'], sphere: ['Diameter'], screen: ['Diagonal'] }[it.shape];
  const inputs = vals.map((v, i) => el('input', { value: String(Math.round(v * 1000) / 1000), inputmode: 'decimal', 'aria-label': labels[i] }));
  const unitSel = el('select', { 'aria-label': 'Unit' }, ...['in', 'cm', 'mm', 'm', 'ft'].map(u => el('option', { value: u, selected: u === unit }, u)));
  const dlg = openDialog('Edit item', [
    el('label', { class: 'field' }, el('span', { text: 'Name' }), name),
    el('div', { class: 'row gap wrap' }, ...inputs.map((inp, i) => el('label', { class: 'field num' }, el('span', { text: labels[i] }), inp)),
      el('label', { class: 'field' }, el('span', { text: 'Unit' }), unitSel)),
    el('p', { class: 'hint', text: 'Changing the unit re-reads the same numbers in the new unit (use it when the unit was guessed wrong).' }),
    el('div', { class: 'row gap' }, el('button', { class: 'btn primary', type: 'button', onclick: () => {
      const u = unitSel.value; const nums = inputs.map(i => readNumber(i.value) * UNIT_MM[u]);
      try {
        const upd = isScreen ? makeItem({ ...it, name: name.value, diag: nums[0], unit: u, dims: undefined, unitGuessed: false })
          : makeItem({ ...it, name: name.value, dims: nums, unit: u, unitGuessed: false });
        upd.unitGuessed = false;
        state.items[state.items.indexOf(it)] = upd; changed(); dlg.close();
      } catch (e) { toast(e.message); }
    } }, 'Save'), el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel')),
  ]);
}

// ---------------- presets ----------------
function showPresets() {
  const groups = PRESETS.map(g => el('div', { class: 'preset-group' }, el('h3', { text: g.group }),
    el('div', { class: 'row' }, ...g.items.map(p => {
      const [label, text] = Array.isArray(p) ? p : [p, p];
      return el('button', { class: 'btn small', type: 'button', onclick: () => {
        const r = parseDimensions(text, { locale: 'en-US' });
        if (r.candidates[0]) { addItems([itemFromCandidate(r.candidates[0], label)]); dlg.close(); }
      } }, label);
    }))));
  const dlg = openDialog('Examples', groups);
}

// ---------------- share ----------------
async function share() {
  if (!state.items.length) return;
  const p = toParams(state.items, { v: state.view !== 'compare' ? state.view : null });
  const url = new URL('./?' + p.toString(), location.href).toString();
  const input = el('input', { value: url, readonly: true, 'aria-label': 'Share link' });
  const qrBox = el('div', { class: 'qr', 'aria-label': 'QR code for this link' });
  try {
    const { default: qrcode } = await import('./qr.js');
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    const svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    qrBox.append(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement);
  } catch { qrBox.append(el('p', { class: 'hint', text: 'Link too long for a QR code.' })); }
  const names = state.items.map(i => i.name).join(', ');
  openDialog('Share or open on your phone', [
    el('p', { class: 'hint', text: 'Anyone with this link sees the same items. The sizes are in the link itself; nothing is stored on a server.' }),
    el('div', { class: 'copyrow' }, input, el('button', { class: 'btn', type: 'button', onclick: async () => toast(await copyText(url) ? 'Link copied.' : 'Copy failed — select the link and copy it.') }, 'Copy')),
    navigator.share ? el('button', { class: 'btn primary', type: 'button', onclick: () => navigator.share({ title: 'TrueScale: ' + names, text: `See how big ${names} really is`, url }).catch(() => {}) }, 'Share…') : null,
    el('p', { class: 'hint', text: 'On a computer? Scan this with your phone camera to open the same items there (for In my hand and In my room).' }),
    qrBox,
  ].filter(Boolean));
}

// ---------------- settings & help ----------------
function settingsDialog() {
  const s = state.settings;
  const units = el('select', {}, el('option', { value: 'imperial' }, 'Inches and feet'), el('option', { value: 'metric' }, 'Centimetres and metres'), el('option', { value: 'both' }, 'Both'));
  units.value = s.units;
  const theme = el('select', {}, el('option', { value: 'auto' }, 'Match my device'), el('option', { value: 'light' }, 'Light'), el('option', { value: 'dark' }, 'Dark'));
  theme.value = store.get('theme', 'auto');
  const handCm = el('input', { inputmode: 'decimal', value: String(Math.round(s.handMm) / 10), 'aria-label': 'Hand length in centimetres' });
  const handIn = el('span', { class: 'hint', text: `= ${(s.handMm / 25.4).toFixed(1)} in` });
  handCm.oninput = () => { const v = readNumber(handCm.value); handIn.textContent = v > 0 ? `= ${(v / 2.54).toFixed(1)} in` : ''; };
  const dlg = openDialog('Settings', [
    el('label', { class: 'field' }, el('span', { text: 'Units' }), units),
    el('div', { class: 'field' }, el('span', { text: 'Your hand length, wrist crease to tip of middle finger (cm)' }),
      el('div', { class: 'row gap' }, handCm, handIn),
      el('span', { class: 'hint', text: s.handSource === 'average' ? 'Now using the adult average (18 cm). Typical range is 16 to 21 cm. The In my hand view can also measure it with a bank card.' : `Set from: ${s.handSource}.` })),
    el('label', { class: 'field' }, el('span', { text: 'Look' }), theme),
    el('div', { class: 'row gap wrap' },
      el('button', { class: 'btn primary', type: 'button', onclick: () => {
        s.units = units.value;
        const h = readNumber(handCm.value) * 10;
        if (h >= 120 && h <= 260 && Math.abs(h - s.handMm) > 0.5) { s.handMm = h; s.handSource = 'typed'; }
        else if (handCm.value && !(h >= 120 && h <= 260)) { toast('Hand length should be between 12 and 26 cm.'); return; }
        saveSettings(s); store.set('theme', theme.value); applyTheme(); dlg.close(); changed();
      } }, 'Save'),
      el('button', { class: 'btn', type: 'button', onclick: () => {
        if (!confirm('Delete everything TrueScale keeps on this device (saved items, hand size, screen calibration)? This cannot be undone.')) return;
        try { Object.keys(localStorage).filter(k => k.startsWith('ts.')).forEach(k => localStorage.removeItem(k)); } catch { /* ignore */ }
        state.settings = loadSettings(); state.saved = []; dlg.close(); changed(); toast('All TrueScale data on this device was deleted.');
      } }, 'Delete my data')),
  ]);
}

function applyTheme() {
  const t = store.get('theme', 'auto');
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
}

function helpDialog() {
  const appUrl = new URL('./', location.href).toString();
  const bm = el('a', { class: 'bookmarklet', href: BOOKMARKLET_SRC.replace('__APP__', appUrl), onclick: (e) => { e.preventDefault(); toast('Drag this button to your bookmarks bar (on a phone: see the steps below).'); } }, 'TrueScale it');
  openDialog('Help & privacy', [
    el('h3', { text: 'How each view knows the real size' }),
    el('ul', {},
      el('li', { text: 'Compare and In words: pure math against things with known sizes (a bank card is always 85.6 × 54 mm).' }),
      el('li', { text: 'Actual size: your screen is measured once against a bank card. Without that step, sizes can be off by 10–30%.' }),
      el('li', { text: 'In my hand: the camera finds your hand and uses its size as the ruler. With the adult average it can be off by about 10%; measure your hand once (bank card) to get within a few percent.' }),
      el('li', { text: 'In my room: your phone’s motion sensors measure the room (AR). Usually within 1–2 cm. Needs a recent iPhone (Safari) or Android phone (Chrome).' }),
      el('li', { text: 'On a photo: you mark something of known size in the photo. Accurate for things at the same distance as what you marked.' })),
    el('h3', { text: 'Privacy' }),
    el('p', { text: 'Everything happens on your device. The camera picture never leaves it, nothing is uploaded, there are no accounts, ads or tracking. Saved items stay in this browser until you delete them (Settings).' }),
    el('h3', { text: 'Get sizes without typing' }),
    el('p', { text: 'On Android: install TrueScale (browser menu → Install app). It then shows up when you tap Share in any shopping app.' }),
    el('p', { text: 'On a computer: drag this button to your bookmarks bar, then click it on any product page:' }), bm,
    el('p', { text: 'On iPhone: copy the size text from the product page, then open TrueScale and tap Paste. (Apple does not let web apps appear in the share menu.)' }),
    el('p', { text: 'Chrome, Edge, Brave and Firefox: the TrueScale browser extension reads the size of the page you are on with one click.' }),
    el('h3', { text: 'For sellers' }),
    el('p', {}, 'Link to ', el('code', { text: appUrl + '?d=7.87x4.53x2.36in&n=Cable+bag' }), ' to show any size. Or add ', el('code', { text: '<script src="' + appUrl + 'embed.js" defer></script>' }), ' and a link with ', el('code', { text: 'data-truescale="7.87x4.53x2.36in"' }), '.'),
  ]);
}

// ---------------- views ----------------
const viewApi = {
  items: visibleItems,
  all: () => state.items,
  settings: () => state.settings,
  saveSettings: () => { saveSettings(state.settings); renderList(); },
  toast, openDialog,
  goto: (v) => setView(v),
};

async function mountView(name) {
  const host = $('view');
  if (state.ctrl) { try { state.ctrl.destroy?.(); } catch (e) { console.error(e); } state.ctrl = null; }
  host.replaceChildren();
  if (!state.items.length) {
    host.append(el('div', { class: 'empty' }, el('p', { class: 'big', text: 'Paste a size to begin.' }),
      el('p', {}, 'Try one: ', ...[['a cable bag', 'Middle Size: 7.87*4.53*2.36 Inch'], ['a 65″ TV', '65" TV'], ['a queen mattress', 'Queen mattress 60 x 80 x 10 in'], ['a car', 'Midsize sedan 192 x 72.4 x 57 in']]
        .flatMap(([l, t], i, a) => [el('button', { class: 'link', type: 'button', onclick: () => { $('pasteBox').value = t; readText(t); } }, l), i < a.length - 1 ? ', ' : '.']))));
    return;
  }
  const token = {};
  state.mounting = token;
  host.append(el('div', { class: 'empty' }, el('p', { text: 'Loading…' })));
  try {
    const mod = await import(`./views/${name}.js`);
    if (state.mounting !== token) return;
    host.replaceChildren();
    state.ctrl = await mod.mount(host, viewApi);
  } catch (e) {
    console.error(e);
    if (state.mounting !== token) return;
    host.replaceChildren(el('div', { class: 'empty' }, el('p', { class: 'big', text: 'This view could not load.' }),
      el('p', { text: navigator.onLine ? 'Try reloading the page.' : 'You are offline and this view has not been downloaded yet. Connect once and it will work offline after that.' })));
  } finally { if (state.mounting === token) state.mounting = null; }
}

function setView(v) {
  if (!VIEWS.includes(v)) v = 'compare';
  state.view = v;
  document.querySelectorAll('.tab').forEach(t => {
    const on = t.dataset.view === v;
    t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
  });
  syncUrl();
  mountView(v);
}

function setupTabs() {
  const tabs = [...document.querySelectorAll('.tab')];
  tabs.forEach(t => {
    t.onclick = () => setView(t.dataset.view);
    t.onkeydown = (e) => {
      const i = tabs.indexOf(t);
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      if (e.key === 'Home') j = 0; if (e.key === 'End') j = tabs.length - 1;
      if (j != null) { e.preventDefault(); tabs[j].focus(); setView(tabs[j].dataset.view); }
    };
  });
}

// ---------------- install / service worker ----------------
let deferredInstall = null;
function setupInstall() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; $('installBtn').classList.remove('hidden'); });
  window.addEventListener('appinstalled', () => { $('installBtn').classList.add('hidden'); toast('Installed. TrueScale is now on your home screen.'); });
  $('installBtn').onclick = async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    try { await deferredInstall.userChoice; } catch { /* ignore */ }
    deferredInstall = null; $('installBtn').classList.add('hidden');
  };
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker?.register('./sw.js').catch(() => {});
  }
}

// ---------------- start ----------------
function start() {
  applyTheme();
  setupTabs(); setupManual(); setupInstall();
  $('readBtn').onclick = () => readText($('pasteBox').value);
  $('pasteBox').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); readText($('pasteBox').value); } });
  $('pasteBox').addEventListener('paste', () => setTimeout(() => readText($('pasteBox').value, { auto: true }), 0));
  if (navigator.clipboard?.readText) {
    $('pasteBtn').hidden = false;
    $('pasteBtn').onclick = async () => {
      try { const t = await navigator.clipboard.readText(); $('pasteBox').value = t; readText(t); }
      catch { toast('Your browser blocked reading the clipboard. Long-press the box and choose Paste.'); }
    };
  }
  $('presetsBtn').onclick = showPresets;
  $('shareBtn').onclick = share;
  $('clearBtn').onclick = () => { state.items = []; state.hidden.clear(); changed(); };
  $('settingsBtn').onclick = settingsDialog;
  $('helpBtn').onclick = helpDialog;
  document.querySelectorAll('[data-example]').forEach(b => { b.onclick = () => { $('pasteBox').value = b.dataset.example; readText(b.dataset.example); }; });

  const params = new URLSearchParams(location.search);
  // the bookmarklet and extension put page text after # so it never reaches any server
  try { for (const [k, v] of new URLSearchParams(location.hash.slice(1))) params.append(k, v); } catch { /* ignore */ }
  const fromUrl = fromParams(params, state.settings.locale);
  if (fromUrl.items.length) state.items = fromUrl.items;
  else if (!params.has('d') && !fromUrl.sharedText) {
    const prev = store.get('session', []);
    if (Array.isArray(prev)) for (const r of prev.slice(0, 12)) { try { state.items.push(makeItem(r)); } catch { /* skip */ } }
  }
  if (fromUrl.errors.length) {
    if (fromUrl.sharedText && !fromUrl.items.length) {
      $('pasteBox').value = fromUrl.sharedText.slice(0, 2000);
      $('candidates').replaceChildren(el('p', { class: 'msg', role: 'alert', text: 'No size was in what you shared (shops usually share only the link). Open the product page, copy the size from its details, and paste it here.' }));
    } else toast(fromUrl.errors[0]);
  }
  renderList();
  setView(fromUrl.view || 'compare');
  syncUrl();
  // the TrueScale button can also be used while the app is already open in this tab
  window.addEventListener('hashchange', () => {
    const hp = new URLSearchParams(location.hash.slice(1));
    if (!hp.has('q') && !hp.has('d') && !hp.has('text')) return;
    const r = fromParams(hp, state.settings.locale);
    if (r.items.length) addItems(r.items); else syncUrl();
    if (r.errors.length) toast(r.errors[0]);
  });
}

start();
