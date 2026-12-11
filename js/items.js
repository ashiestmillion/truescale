// Items, settings, share links and local storage.
import { parseDimensions, UNIT_MM, screenDims, defaultAspect, screenThickness, MIN_MM, MAX_MM } from './parse.js';
import { HAND_DEFAULT_MM } from './refs.js';

export const SHAPES = ['box', 'flat', 'cyl', 'sphere', 'screen'];
export const SHAPE_NAMES = { box: 'Box', flat: 'Flat (2 sides)', cyl: 'Round (can, bottle)', sphere: 'Ball', screen: 'Screen (diagonal)' };

let seq = 0;
export function newId() { return 'i' + Date.now().toString(36) + (seq++).toString(36); }

/** Validate and complete an item. Throws Error with a user-facing message if impossible. */
export function makeItem(raw) {
  const it = { id: raw.id || newId(), name: (raw.name || '').toString().slice(0, 80).trim(), shape: raw.shape, unit: UNIT_MM[raw.unit] ? raw.unit : 'in' };
  if (!SHAPES.includes(it.shape)) it.shape = 'box';
  if (it.shape === 'screen') {
    const diag = Number(raw.diag);
    if (!(diag >= 25 && diag <= 10000)) throw new Error('Screen size must be between 1 and 400 inches.');
    const aspect = Array.isArray(raw.aspect) && raw.aspect.length === 2 && raw.aspect.every(n => n > 0 && n < 100) ? raw.aspect.map(Number) : defaultAspect(diag / 25.4);
    const [w, h] = screenDims(diag, aspect);
    const t = Number(raw.dims?.[2]) > 0 ? Number(raw.dims[2]) : screenThickness(diag / 25.4);
    Object.assign(it, { diag, aspect, dims: [w, h, t] });
  } else {
    let dims = (raw.dims || []).map(Number).filter(n => Number.isFinite(n));
    const need = { box: 3, flat: 2, cyl: 2, sphere: 1 }[it.shape];
    if (it.shape === 'box' && dims.length === 2) { it.shape = 'flat'; }
    if (it.shape === 'sphere') dims = dims.slice(0, 1);
    if (dims.length < ({ box: 3, flat: 2, cyl: 2, sphere: 1 }[it.shape])) throw new Error(`This shape needs ${need} measurement${need > 1 ? 's' : ''}.`);
    dims = dims.slice(0, it.shape === 'box' ? 3 : it.shape === 'sphere' ? 1 : 2);
    for (const d of dims) {
      if (!(d >= MIN_MM)) throw new Error('Every side must be more than half a millimetre.');
      if (!(d <= MAX_MM)) throw new Error('That is over 1 km. Check the numbers.');
    }
    it.dims = dims;
  }
  if (raw.labels) it.labels = raw.labels;
  if (raw.unitGuessed) it.unitGuessed = true;
  if (!it.name) it.name = defaultName(it);
  return it;
}

export function defaultName(it) {
  if (it.shape === 'screen') return `${round(it.diag / 25.4, 1)}" screen`;
  return { box: 'Box', flat: 'Flat item', cyl: 'Round item', sphere: 'Ball' }[it.shape] || 'Item';
}

export function itemFromCandidate(c, name) {
  return makeItem({ name: name || c.name || '', shape: c.shape, dims: c.dims, diag: c.diag, aspect: c.aspect, unit: c.unit, labels: c.labels, unitGuessed: c.unitGuessed });
}

// 3D size of the bounding box in mm [x, y, z]
export function extents(it) {
  const d = it.dims;
  switch (it.shape) {
    case 'sphere': return [d[0], d[0], d[0]];
    case 'cyl': return [d[0], d[1], d[0]];
    case 'flat': return [d[0], d[1], Math.max(0.5, Math.min(d[0], d[1]) * 0.004)];
    default: return [d[0], d[1], d[2]];
  }
}
export function longest(it) { return Math.max(...extents(it)); }

// ---------- share links ----------
function round(v, n) { const p = 10 ** n; return Math.round(v * p) / p; }

export function toParams(items, extra = {}) {
  const p = new URLSearchParams();
  for (const it of items) {
    const u = it.unit || 'in';
    const f = UNIT_MM[u];
    let d;
    if (it.shape === 'screen') d = `${round(it.diag / f, 3)}${u}`;
    else d = it.dims.map(v => round(v / f, 3)).join('x') + u;
    p.append('d', d);
    p.append('s', it.shape);
    p.append('n', it.name || '');
    if (it.shape === 'screen') p.append('a', it.aspect.join(':'));
  }
  for (const [k, v] of Object.entries(extra)) if (v != null && v !== '') p.set(k, v);
  return p;
}

const SIMPLE = /^\s*([\d.]+(?:\s*[x*×]\s*[\d.]+){0,2})\s*(mm|cm|m|in|ft|yd)\s*$/i;

/** Read items from URL params. Returns { items, errors, view } */
export function fromParams(params, locale) {
  const ds = params.getAll('d'); const ss = params.getAll('s'); const ns = params.getAll('n'); const as = params.getAll('a');
  const items = []; const errors = [];
  let ai = 0;
  ds.slice(0, 12).forEach((d, i) => {
    try {
      const shape = ss[i];
      const m = d.match(SIMPLE);
      if (m && SHAPES.includes(shape)) {
        const unit = m[2].toLowerCase(); const nums = m[1].split(/\s*[x*×]\s*/).map(Number).map(v => v * UNIT_MM[unit]);
        if (shape === 'screen') {
          const a = (as[ai++] || '').split(':').map(Number);
          items.push(makeItem({ shape, diag: nums[0], aspect: a.length === 2 && a.every(x => x > 0) ? a : null, unit, name: ns[i] }));
        } else items.push(makeItem({ shape, dims: nums, unit, name: ns[i] }));
      } else {
        const r = parseDimensions(d, { locale });
        if (!r.candidates.length) throw new Error(`Could not read a size from “${d.slice(0, 60)}”.`);
        r.candidates.forEach((c, k) => items.push(itemFromCandidate(c, ns[i] && r.candidates.length === 1 ? ns[i] : (c.name || ns[i]))));
      }
    } catch (e) { errors.push(e.message); }
  });
  // free text from share sheet / bookmarklet / extension
  const text = [params.get('title'), params.get('text'), params.get('q')].filter(Boolean).join('\n');
  let sharedUrl = params.get('url') || '';
  if (!sharedUrl) { const m = text.match(/https?:\/\/\S+/); if (m) sharedUrl = m[0]; }
  if (text && !ds.length) {
    const r = parseDimensions(text.replace(/https?:\/\/\S+/g, ' '), { locale });
    for (const c of r.candidates.slice(0, 12)) { try { items.push(itemFromCandidate(c, c.name || guessName(params.get('title') || ''))); } catch (e) { errors.push(e.message); } }
    if (!r.candidates.length) errors.push('No size found in what was shared.');
  }
  return { items, errors, view: params.get('v') || null, sharedText: text, sharedUrl: /^https?:\/\//.test(sharedUrl) ? sharedUrl : '' };
}

export function guessName(title) {
  const t = title.replace(/https?:\/\/\S+/g, '').replace(/\s*[|:–-]\s*(amazon|walmart|target|ebay|etsy|best buy|ikea|wayfair|temu|aliexpress|shein)\b.*$/i, '').trim();
  return t.length > 60 ? t.slice(0, 57).replace(/\s+\S*$/, '') + '…' : t;
}

// ---------- storage (never throws: private mode, blocked storage, full disk) ----------
export const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('ts.' + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('ts.' + key, JSON.stringify(value)); return true; } catch { return false; }
  },
};

export function loadSettings() {
  const s = store.get('settings', {});
  const lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  return {
    units: ['imperial', 'metric', 'both'].includes(s.units) ? s.units : (/^en-(us|lr)|^my/i.test(lang) ? 'imperial' : 'metric'),
    handMm: s.handMm >= 120 && s.handMm <= 260 ? s.handMm : HAND_DEFAULT_MM,
    handSource: s.handSource || 'average',
    screen: s.screen && typeof s.screen === 'object' ? s.screen : {},
    locale: lang,
  };
}
export function saveSettings(s) { store.set('settings', { units: s.units, handMm: s.handMm, handSource: s.handSource, screen: s.screen }); }

export function loadSaved() {
  const arr = store.get('saved', []);
  const out = [];
  if (Array.isArray(arr)) for (const r of arr.slice(0, 200)) { try { out.push(makeItem(r)); } catch { /* skip bad rows */ } }
  return out;
}
export function saveSaved(items) { store.set('saved', items.slice(0, 200)); }
