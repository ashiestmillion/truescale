// Plain-language size comparisons: "about as long as your hand".
import { HAND_DEFAULT_MM } from './refs.js';
import { fmtLen } from './parse.js';

// Familiar lengths (mm). `a` = article phrase. Ordered small -> large.
function lengths(handMm) {
  return [
    { mm: 18, one: 'a finger width', many: 'finger widths' },
    { mm: 24.26, one: 'a US quarter', many: 'quarters side by side' },
    { mm: 50.5, one: 'an AA battery', many: 'AA batteries end to end' },
    { mm: 85.6, one: 'a bank card (long side)', many: 'bank cards end to end' },
    { mm: 122, one: 'a soda can (height)', many: 'soda cans stacked' },
    { mm: 147.6, one: 'a phone', many: 'phones end to end' },
    { mm: 156, one: 'a dollar bill', many: 'dollar bills end to end' },
    { mm: handMm, one: 'your hand (wrist to fingertip)', many: 'hand lengths' },
    { mm: 279.4, one: 'a sheet of letter paper (long side)', many: 'sheets of letter paper end to end' },
    { mm: 304.8, one: 'a 12-inch ruler', many: '12-inch rulers end to end' },
    { mm: 600, one: 'a kitchen counter depth', many: 'counter depths' },
    { mm: 914, one: 'a door width', many: 'door widths' },
    { mm: 1700, one: 'an adult (5 ft 7 in)', many: 'adults lying head to toe' },
    { mm: 2032, one: 'a door height', many: 'door heights' },
    { mm: 4880, one: 'a midsize car (length)', many: 'car lengths' },
    { mm: 12000, one: 'a city bus', many: 'bus lengths' },
    { mm: 91440, one: 'a football field (100 yards)', many: 'football fields' },
  ];
}

function nice(r) {
  if (r < 1.75) return Math.round(r * 4) / 4;
  if (r < 6) return Math.round(r * 2) / 2;
  if (r < 30) return Math.round(r);
  return Math.round(r / 5) * 5;
}
function niceText(n) {
  const w = Math.floor(n); const f = n - w;
  const frac = f === 0.25 ? '¼' : f === 0.5 ? '½' : f === 0.75 ? '¾' : '';
  if (w === 0) return frac || '0';
  return `${w}${frac}`;
}

export function compareLength(mm, handMm = HAND_DEFAULT_MM) {
  const L = lengths(handMm);
  // best "about as long as" match within ±20%
  let best = null;
  for (const l of L) {
    const r = mm / l.mm;
    if (r >= 0.8 && r <= 1.25) {
      const err = Math.abs(Math.log(r));
      if (!best || err < best.err) best = { l, r, err };
    }
  }
  if (best) {
    const q = best.r < 0.92 ? 'a bit shorter than' : best.r > 1.08 ? 'a bit longer than' : 'about as long as';
    return `${q} ${best.l.one}`;
  }
  // otherwise "about N × X" using the largest reference smaller than the length that gives N in 1.5..12
  let pick = null;
  for (const l of L) {
    const r = mm / l.mm;
    if (r >= 1.4 && r <= 12) pick = { l, r };
  }
  if (pick) return `about ${niceText(nice(pick.r))} ${pick.l.many}`;
  // smaller than everything
  const first = L[0];
  if (mm < first.mm) {
    const r = first.mm / mm;
    return `about 1/${Math.round(r)} of ${first.one}`;
  }
  return `about ${niceText(nice(mm / L[L.length - 1].mm))} ${L[L.length - 1].many}`;
}

function sorted(d) { return [...d].sort((a, b) => b - a); }

// Containers people ask "will it fit?" about. Inner sizes, approximate.
export const CONTAINERS = [
  { name: 'a jeans front pocket', dims: [150, 110, 25], approx: true, flexible: true },
  { name: 'a jacket pocket', dims: [200, 170, 40], approx: true, flexible: true },
  { name: 'a small purse / crossbody bag', dims: [250, 170, 70], approx: true },
  { name: 'a backpack', dims: [450, 300, 180], approx: true },
  { name: 'a US carry-on suitcase (22 × 14 × 9 in)', dims: [559, 356, 229] },
  { name: 'a midsize car trunk', dims: [1000, 950, 450], approx: true },
];

export function fits(itemDims, container) {
  const a = sorted(itemDims); const b = sorted(container.dims);
  const slack = container.flexible ? 1.05 : 1;
  return a.every((v, i) => v <= b[i] * slack);
}

/** @returns {string[]} sentences */
export function describe(item, handMm = HAND_DEFAULT_MM, system = 'imperial') {
  const out = [];
  const shape = item.shape;
  const d = item.dims;
  if (shape === 'sphere') {
    out.push(`It is ${fmtLen(d[0], system)} across: ${compareLength(d[0], handMm)}.`);
  } else if (shape === 'cyl') {
    out.push(`It is ${fmtLen(d[1], system)} tall: ${compareLength(d[1], handMm)}.`);
    out.push(`It is ${fmtLen(d[0], system)} wide: ${compareLength(d[0], handMm)}.`);
    if (d[0] > 50 && d[0] < 90) out.push(`It is ${d[0] < 62 ? 'narrower than' : d[0] > 72 ? 'wider than' : 'about as wide as'} a soda can.`);
  } else {
    const s = sorted(d);
    const names = shape === 'screen' ? ['wide', 'tall'] : ['long', 'wide', 'thick'];
    out.push(`Longest side, ${fmtLen(s[0], system)}: ${compareLength(s[0], handMm)}.`);
    if (s[1]) out.push(`Other side, ${fmtLen(s[1], system)}: ${compareLength(s[1], handMm)}.`);
    if (s[2] && shape !== 'flat') {
      const t = s[2];
      if (t < 120 && t >= 8) {
        const f = Math.round(t / 18 * 2) / 2;
        out.push(`Thickness, ${fmtLen(t, system)}: about ${niceText(f)} finger${f === 1 ? '' : 's'} pressed together.`);
      } else out.push(`Thickness, ${fmtLen(t, system)}: ${compareLength(t, handMm)}.`);
    }
    // face vs paper
    const face = [s[0], s[1] || 0];
    const sheets = [
      { name: 'a bank card', d: [85.6, 54] },
      { name: 'a phone', d: [147.6, 71.6] },
      { name: 'a sheet of letter paper folded in half', d: [215.9, 139.7] },
      { name: 'a sheet of letter paper', d: [279.4, 215.9] },
      { name: 'a door', d: [2032, 914] },
    ];
    for (const sh of sheets) {
      const r0 = face[0] / sh.d[0]; const r1 = face[1] / sh.d[1];
      if (r0 > 0.8 && r0 < 1.15 && r1 > 0.75 && r1 < 1.2) {
        const bigger = face[0] * face[1] > sh.d[0] * sh.d[1] * 1.08; const smaller = face[0] * face[1] < sh.d[0] * sh.d[1] * 0.92;
        out.push(`Its biggest face is ${bigger ? 'a little bigger than' : smaller ? 'a little smaller than' : 'about the size of'} ${sh.name}.`);
        break;
      }
    }
  }
  const dims3 = shape === 'cyl' ? [d[0], d[0], d[1]] : shape === 'sphere' ? [d[0], d[0], d[0]] : d.length === 2 ? [d[0], d[1], 1] : d;
  const fit = CONTAINERS.find(c => fits(dims3, c));
  if (fit) out.push(`It should fit in ${fit.name}${fit.approx ? ' (typical size)' : ''}.`);
  else out.push('It is bigger than a typical midsize car trunk.');
  return out;
}
