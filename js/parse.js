// TrueScale dimension parser. Pure functions, no DOM. Works in browsers and Node.
// parseDimensions(text, opts) -> { candidates: [...], warnings: [...] }
// Every size is returned in millimetres.

export const UNIT_MM = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, yd: 914.4 };
export const MIN_MM = 0.5;          // smaller than this is almost certainly a mistake
export const MAX_MM = 1_000_000;    // 1 km

const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅕': 0.2, '⅖': 0.4, '⅗': 0.6,
  '⅘': 0.8, '⅙': 1 / 6, '⅚': 5 / 6, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };

// Normalise quotes, multiplication signs, fractions and spacing so the scanner sees one alphabet.
export function normalize(text) {
  let s = String(text ?? '');
  if (s.length > 20000) s = s.slice(0, 20000);
  // unicode fractions first (NFKC would turn them into "1/2" glued to the whole number)
  s = s.replace(/(\d)[ \t]*([¼-¾⅐-⅞])/g, (_, d, f) => d + '+' + FRACTIONS[f]);
  s = s.replace(/[¼-¾⅐-⅞]/g, f => String(FRACTIONS[f] ?? ''));
  s = s.normalize('NFKC');               // full-width digits and letters, ligatures
  s = s.replace(/⁄/g, '/');
  s = s.replace(/[″“”〃]/g, '"').replace(/[′‘’´`]/g, "'").replace(/''/g, '"');
  s = s.replace(/[×✕✖⨯╳]/g, ' x ').replace(/[   ]/g, ' ');
  s = s.replace(/[–—−]/g, '-');
  s = s.replace(/\r\n?/g, '\n');
  return s;
}

const RE = {
  ws: /[ \t]*/y,
  // 7, 7.87, 7,87, 1,200, 7 7/8, 7-7/8, 7/8, 7+0.5 (from unicode fraction)
  num: /(\d{1,12}(?:[.,]\d+)?)(?:(?:[ \t]+|-)(\d{1,3})\/(\d{1,3})|\+(0\.\d+))?|(\d{1,3})\/(\d{1,3})/y,
  unit: /[ \t]*-?[ \t]*(?:(millimet(?:er|re)s?|mm|centimet(?:er|re)s?|cms?|met(?:er|re)s?|m(?![a-z0-9²³])|inch(?:es)?|ins?|feet|foot|ft|yards?|yds?)(?![a-z])|("|'))/iy,
  sep: /[ \t]*(?:x|\*|by)(?![a-z])[ \t]*/iy,
  range: /[ \t]*(?:-|to)[ \t]*/iy,
  label: /(?:[ \t]*\([ \t]*(length|width|height|depth|thickness|thick|diameter|dia|ø|l|w|h|d|t)[ \t]*\)|[ \t]?(length|width|height|depth|thickness|thick|diameter|dia|ø|l|w|h|d|t)(?![a-z(]))/iy,
  prelabel: /(length|width|height|depth|thickness|thick|diameter|dia|[øØ]|l|w|h|d)[ \t]*[:=]?[ \t]*(?=\d)/iy,
  // numbers we must NOT read as sizes
  badUnit: /[ \t]*(?:lbs?|pounds?|kgs?|kilograms?|g\b|grams?|oz|ounces?|w\b(?![ \t]*[x*])|watts?|v\b|volts?|mah|wh\b|gb|tb|mb|kb|hz|ghz|mhz|%|pcs|pieces?|pack|pk\b|count|ct\b|px|pixels?|p\b|k\b|fps|dpi|mp\b|megapixels?|years?|yrs?|months?|days?|hours?|hrs?|mins?|minutes?|sec|seconds?|ml|l\b(?![ \t]*[x*])|liters?|litres?|gal|gallons?|qt|quarts?|cups?|\$|usd|eur|gbp|°|deg|degrees?|rpm|db|n\b|psi|bar\b|sq|square|cu\b|cubic|times)/iy,
};

function canonUnit(u) {
  if (!u) return null;
  u = u.toLowerCase();
  if (u === '"' || u.startsWith('in')) return 'in';
  if (u === "'" || u.startsWith('f')) return 'ft';
  if (u.startsWith('y')) return 'yd';
  if (u.startsWith('mm') || u.startsWith('milli')) return 'mm';
  if (u.startsWith('c')) return 'cm';
  if (u === 'm' || u.startsWith('met')) return 'm';
  return null;
}

function canonLabel(l) {
  if (!l) return null;
  l = l.toLowerCase();
  if (l === 'ø' || l === 'Ø' || l.startsWith('dia')) return 'dia';
  if (l[0] === 'l') return 'l';
  if (l[0] === 'w') return 'w';
  if (l[0] === 'h') return 'h';
  if (l[0] === 'd') return 'd';
  if (l[0] === 't') return 't';
  return null;
}

function readNum(m) {
  if (m[5]) return Number(m[5]) / Number(m[6]);
  let whole = m[1];
  if (whole.includes(',')) {
    const [a, b] = whole.split(',');
    whole = (b.length === 3 && !m[2]) ? a + b : a + '.' + b; // 1,200 -> 1200 ; 7,87 -> 7.87
  }
  let v = Number(whole);
  if (m[2]) v += Number(m[2]) / Number(m[3]);
  if (m[4]) v += Number(m[4]);
  return v;
}

function at(re, s, i) { re.lastIndex = i; const m = re.exec(s); return m; }

// Scan one number with optional unit, compound ft+in, range, and labels.
function readTerm(s, i, first = false) {
  const start = i;
  let label = null;
  let m = at(RE.prelabel, s, i);
  // "L x W x H: 30 x ..." - the H is part of an order pattern, not a label for 30
  if (m && !(first && /[lwhd][ \t]*x[ \t]*$/i.test(s.slice(Math.max(0, i - 8), i)))) { label = canonLabel(m[1]); i = RE.prelabel.lastIndex; }
  m = at(RE.num, s, i);
  if (!m) return null;
  // a number glued to letters on its left (e.g. "B07X5") is a code, not a size
  if (first && start === i && i > 0 && /[a-z0-9.]/i.test(s[i - 1])) return null;
  let value = readNum(m);
  i = RE.num.lastIndex;
  let note = null;
  // ranges: "10-12 in" -> keep the larger
  const r = at(RE.range, s, i);
  if (r) {
    const m2 = at(RE.num, s, RE.range.lastIndex);
    if (m2 && !/\//.test(m2[0])) {
      const v2 = readNum(m2);
      if (v2 > value && v2 < value * 4) { value = v2; i = RE.num.lastIndex; note = 'range'; }
    }
  }
  if (at(RE.badUnit, s, i)) return { bad: true, end: RE.badUnit.lastIndex };
  // a number directly followed by letters ("4K", "5G", "2nd") is not a size
  if (/[a-z]/i.test(s[i] || '') && !at(RE.unit, s, i) && !at(RE.label, s, i) && !at(RE.sep, s, i)) return { bad: true, end: i };
  let unit = null;
  m = at(RE.unit, s, i);
  if (m) {
    unit = canonUnit(m[1] || m[2]);
    i = RE.unit.lastIndex;
    // compound 5' 2" or 5 ft 3 in
    if (unit === 'ft') {
      const save = i;
      at(RE.ws, s, i); let j = RE.ws.lastIndex;
      const m4 = at(RE.num, s, j);
      if (m4) {
        const v4 = readNum(m4); let k = RE.num.lastIndex;
        at(RE.ws, s, k); k = RE.ws.lastIndex;
        const u4 = at(RE.unit, s, k);
        if (u4 && canonUnit(u4[1] || u4[2]) === 'in' && v4 < 12) { value = value + v4 / 12; i = RE.unit.lastIndex; }
        else i = save;
      }
    }
  }
  if (at(RE.badUnit, s, i) && !unit) return { bad: true, end: RE.badUnit.lastIndex };
  const lm = at(RE.label, s, i);
  if (lm && !label) {
    // only treat as a label if it is not the start of a word like "deep" or "high-quality"
    const after = s[RE.label.lastIndex] || ' ';
    if (!/[a-z]/i.test(after)) {
      label = canonLabel(lm[1] || lm[2]); i = RE.label.lastIndex;
      if (!unit) { const um = at(RE.unit, s, i); if (um) { unit = canonUnit(um[1] || um[2]); i = RE.unit.lastIndex; } }
    }
  }
  return { value, unit, label, note, start, end: i };
}

function readRun(s, i) {
  const terms = [];
  let t = readTerm(s, i, true);
  if (!t || t.bad) return { terms, end: t ? t.end : i + 1 };
  terms.push(t); i = t.end;
  for (;;) {
    const sm = at(RE.sep, s, i);
    if (!sm) break;
    const t2 = readTerm(s, RE.sep.lastIndex);
    if (!t2 || t2.bad) break;
    terms.push(t2); i = t2.end;
  }
  // trailing unit after the whole run: "20 x 11 x 6 cm"
  return { terms, end: i };
}

const SCREEN_WORDS = /\b(tv|television|monitor|screen|display|diagonal|class|oled|qled|lcd|led|tablet|ipad|laptop|notebook|chromebook|macbook|projector|phone)\b/i;
const VARIANT_WORDS = /\b(x{0,3}-?small|x{0,3}-?large|mini|small|medium|middle|mid|large|big|regular|standard|compact|jumbo|king|queen|full|twin|double|single|size\s+[a-z0-9]+|[smlx]{1,3})\b/i;

function contextBefore(s, i, n = 60) {
  const pre = s.slice(Math.max(0, i - n), i);
  const cut = Math.max(pre.lastIndexOf('\n'), pre.lastIndexOf('. '), pre.lastIndexOf(';'), pre.lastIndexOf('|'), pre.lastIndexOf('•'));
  return cut >= 0 ? pre.slice(cut + 1) : pre;
}

function variantName(before) {
  let b = before.replace(/[:=\-,(]+\s*$/, '').trim();
  if (!b || !VARIANT_WORDS.test(b)) return null;
  b = b.replace(/\b(product|item|package|overall|assembled|approx\.?|approximately|dimensions?|measurements?|about)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  b = b.replace(/[:=\-,(]+\s*$/, '').replace(/^[^A-Za-z0-9]+/, '').trim();
  if (b.length > 40) b = b.slice(-40).replace(/^\S*\s/, '');
  return b || null;
}

function labelOrder(s, i) {
  // "L x W x H", "LxWxH", "(W x D x H)" within the 40 chars before or 30 after the run
  const win = s.slice(Math.max(0, i - 40), i);
  const m = win.match(/\b([lwhd])\s*x\s*([lwhd])(?:\s*x\s*([lwhd]))?\b(?!.*\b[lwhd]\s*x\s*[lwhd]\b)/i);
  return m ? [m[1], m[2], m[3]].filter(Boolean).map(x => x.toLowerCase()) : null;
}
function labelOrderAfter(s, i) {
  const win = s.slice(i, i + 30);
  const m = win.match(/^[\s)]*\(?\s*([lwhd])\s*x\s*([lwhd])(?:\s*x\s*([lwhd]))?\s*\)?/i);
  return m ? { order: [m[1], m[2], m[3]].filter(Boolean).map(x => x.toLowerCase()), len: m[0].length } : null;
}

export function guessUnit(values, locale) {
  const max = Math.max(...values);
  const usLike = /^(en-us|en-lr|my|en-mm)/i.test(locale || '') || !locale;
  const decimals2 = values.some(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 && Math.abs(v - Math.round(v)) > 1e-6);
  if (max > 400) return 'mm';
  if (max > 120) return usLike && max <= 200 && decimals2 ? 'in' : 'cm';
  return usLike ? 'in' : 'cm';
}

export function screenDims(diagMm, aspect) {
  const [a, b] = aspect;
  const d = Math.hypot(a, b);
  return [diagMm * a / d, diagMm * b / d];
}
export function defaultAspect(diagIn) {
  if (diagIn < 8) return [19.5, 9];
  if (diagIn < 15) return [16, 10];
  return [16, 9];
}
export function screenThickness(diagIn) {
  if (diagIn < 8) return 8;      // phone
  if (diagIn < 14) return 7;     // tablet
  if (diagIn < 18) return 18;    // laptop (closed)
  if (diagIn < 40) return 50;    // monitor panel
  return 60;                     // TV panel
}

function makeId(dims) { return dims.map(d => d.toFixed(1)).sort().join('|'); }

/**
 * @param {string} text
 * @param {{locale?: string, defaultUnit?: string}} [opts]
 */
export function parseDimensions(text, opts = {}) {
  const s = normalize(text);
  const out = [];
  const warnings = [];
  const seen = new Set();
  let i = 0;
  const lower = s;
  while (i < s.length) {
    // jump to the next digit (or a label right before a digit)
    const rest = s.slice(i);
    const k = rest.search(/(?:(?:\b(?:length|width|height|depth|thickness|diameter|dia|[lwhd])|[øØ])[ \t]*[:=]?[ \t]*)?\d/i);
    if (k < 0) break;
    i += k;
    const run = readRun(s, i);
    if (run.terms.length === 0) { i = Math.max(run.end, i + 1); continue; }
    const terms = run.terms;
    const startIdx = terms[0].start;
    let end = run.end;
    const ctx = contextBefore(s, startIdx);
    const after = s.slice(end, end + 40);

    // resolve units: each term takes its own, else the next one's, else the previous one's
    let units = terms.map(t => t.unit);
    for (let a = units.length - 2; a >= 0; a--) if (!units[a]) units[a] = units[a + 1];
    for (let a = 1; a < units.length; a++) if (!units[a]) units[a] = units[a - 1];
    let unitGuessed = false;
    const values = terms.map(t => t.value);

    let labels = terms.map(t => t.label);
    if (labels.some(l => !l)) {
      const lo = labelOrderAfter(s, end);
      const order = lo ? lo.order : labelOrder(s, startIdx);
      if (order && order.length === terms.length) labels = order;
      if (lo) end += lo.len;
    }

    const isScreenCtx = SCREEN_WORDS.test(ctx + ' ' + after.slice(0, 25));
    if (terms.length === 1) {
      const t = terms[0];
      const u = units[0];
      // single number: a screen diagonal ("65\" TV", "13-inch laptop"), or a labelled diameter (ball)
      if (u === 'in' && (isScreenCtx || /^\s*-?\s*(?:inch|in\b|")?\s*(class|diagonal|screen|display|tv|monitor)/i.test(s.slice(t.start, end + 20)))) {
        const diagIn = t.value;
        if (diagIn >= 1 && diagIn <= 300) {
          const aspect = defaultAspect(diagIn);
          const [w, h] = screenDims(diagIn * 25.4, aspect);
          const cand = { shape: 'screen', dims: [w, h, screenThickness(diagIn)], diag: diagIn * 25.4, aspect,
            unit: 'in', unitGuessed: false, raw: s.slice(t.start, end).trim(), name: variantName(ctx), note: null, index: startIdx };
          const id = 'screen' + makeId([cand.diag]);
          if (!seen.has(id)) { seen.add(id); out.push(cand); }
        }
      } else if (t.label === 'dia' && u) {
        const d = t.value * UNIT_MM[u];
        const cand = { shape: 'sphere', dims: [d, d, d], labels: ['dia'], unit: u, unitGuessed: false, raw: s.slice(t.start, end).trim(), name: variantName(ctx), index: startIdx, weak: true };
        const id = 'sphere' + makeId([d]);
        if (!seen.has(id) && d >= MIN_MM && d <= MAX_MM) { seen.add(id); out.push(cand); }
      }
      i = Math.max(end, i + 1);
      continue;
    }

    if (!units[0]) {
      const g = opts.defaultUnit || guessUnit(values, opts.locale);
      units = units.map(() => g);
      unitGuessed = true;
    }
    let mm = values.map((v, a) => v * UNIT_MM[units[a]]);
    let shape = terms.length === 2 ? 'flat' : 'box';
    const diaIdx = labels.indexOf('dia');
    if (diaIdx >= 0) {
      shape = 'cyl';
      const dia = mm[diaIdx];
      const others = mm.filter((_, a) => a !== diaIdx);
      const h = others.length ? Math.max(...others) : dia;
      mm = [dia, h];
      labels = ['dia', 'h'];
    }
    const bad = mm.some(v => !(v >= MIN_MM && v <= MAX_MM));
    if (terms.length > 4) {
      warnings.push({ code: 'too_many_numbers', raw: s.slice(startIdx, end) });
    } else if (bad) {
      warnings.push({ code: 'out_of_range', raw: s.slice(startIdx, end) });
    } else {
      const uniqUnits = [...new Set(units)];
      const cand = {
        shape, dims: mm.slice(0, 3), labels: labels.slice(0, 3), unit: uniqUnits.length === 1 ? uniqUnits[0] : units[units.length - 1],
        unitGuessed, raw: s.slice(startIdx, end).trim(), name: variantName(ctx),
        note: terms.some(t => t.note === 'range') ? 'range' : null, index: startIdx,
      };
      if (terms.length === 4) cand.note = 'four_numbers';
      const id = shape + makeId(cand.dims);
      if (!seen.has(id)) { seen.add(id); out.push(cand); }
    }
    i = Math.max(end, i + 1);
  }

  // Second pass: labelled fields on their own ("Height: 6 cm ... Width: 11 cm ... Length: 20 cm")
  if (out.filter(c => c.shape !== 'screen' && !c.weak).length === 0) {
    const fields = {};
    const re = /\b(length|width|height|depth|thickness|diameter)\b[^0-9\n]{0,25}?(\d[\d.,/ +-]*?)\s*(millimet(?:er|re)s?|mm|centimet(?:er|re)s?|cm|met(?:er|re)s?|m|inch(?:es)?|in|"|feet|foot|ft|')(?![a-z])/gi;
    let m;
    while ((m = re.exec(s))) {
      const nm = at(RE.num, m[2].trim(), 0);
      if (!nm) continue;
      const v = readNum(nm) * UNIT_MM[canonUnit(m[3])];
      const key = canonLabel(m[1]);
      if (!(key in fields) && v >= MIN_MM && v <= MAX_MM) fields[key] = { v, unit: canonUnit(m[3]), idx: m.index };
    }
    const keys = Object.keys(fields);
    if (keys.length >= 2 || (keys.length === 1 && keys[0] === 'dia')) {
      const idx = Math.min(...keys.map(k => fields[k].idx));
      let cand;
      if (fields.dia) {
        const h = fields.h?.v ?? fields.l?.v ?? fields.d?.v;
        cand = h ? { shape: 'cyl', dims: [fields.dia.v, h], labels: ['dia', 'h'] } : { shape: 'sphere', dims: [fields.dia.v, fields.dia.v, fields.dia.v], labels: ['dia'] };
      } else {
        const order = ['l', 'w', 'h', 'd', 't'].filter(k => fields[k]);
        cand = { shape: order.length === 2 ? 'flat' : 'box', dims: order.slice(0, 3).map(k => fields[k].v), labels: order.slice(0, 3) };
      }
      Object.assign(cand, { unit: fields[keys[0]].unit, unitGuessed: false, raw: keys.map(k => `${k}`).join(' '), name: null, index: idx, note: 'fields' });
      if (cand.shape === 'cyl') for (let a = out.length - 1; a >= 0; a--) if (out[a].weak) out.splice(a, 1);
      out.push(cand);
    }
  }

  out.sort((a, b) => a.index - b.index);
  for (const c of out) delete c.weak;
  return { candidates: out, warnings };
}

// A number typed by a person: 7.87, 7,87, 7 7/8, 7-7/8, 7/8
export function readNumber(str) {
  const s = String(str ?? '').trim().replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)(?:[ -]+(\d+)\/(\d+))?$|^(\d+)\/(\d+)$|^\.(\d+)$/);
  if (!m) return NaN;
  if (m[6]) return Number('0.' + m[6]);
  if (m[4]) return Number(m[5]) ? Number(m[4]) / Number(m[5]) : NaN;
  const frac = m[2] ? (Number(m[3]) ? Number(m[2]) / Number(m[3]) : NaN) : 0;
  return Number(m[1]) + frac;
}

// ---------- formatting ----------
export function fmtLen(mm, system = 'both', digits) {
  const inch = mm / 25.4;
  const metric = mm >= 1000 ? `${trim(mm / 1000, 2)} m` : mm >= 100 ? `${trim(mm / 10, 1)} cm` : mm >= 10 ? `${trim(mm / 10, 1)} cm` : `${trim(mm, 1)} mm`;
  let imp;
  if (inch >= 36) {
    const ft = Math.floor(inch / 12); const rem = Math.round(inch - ft * 12);
    imp = rem === 12 ? `${ft + 1} ft` : rem ? `${ft} ft ${rem} in` : `${ft} ft`;
  } else imp = `${trim(inch, inch < 10 ? 2 : 1)} in`;
  if (system === 'metric') return metric;
  if (system === 'imperial') return imp;
  return `${imp} (${metric})`;
}
function trim(v, d) { return String(Number(v.toFixed(d))); }

export function fmtDims(item, system = 'imperial') {
  const ds = item.dims || [];
  if (item.shape === 'screen') return `${fmtLen(item.diag, system)} diagonal`;
  if (item.shape === 'sphere') return `${fmtLen(ds[0], system)} across`;
  if (item.shape === 'cyl') return `${fmtLen(ds[0], system)} wide × ${fmtLen(ds[1], system)} tall`;
  return ds.map(d => fmtLen(d, system)).join(' × ');
}
