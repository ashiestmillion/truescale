// Real-world reference objects and presets. All sizes in millimetres.
// Sources: ISO/IEC 7810 (cards), US BEP (bills), ISO 216 / ANSI (paper), US Mint (coins),
// IEC 60086 (batteries), FIBA/ITF/USGA (balls), maker spec sheets (phones, laptops), US building codes (doors).
// "approx" marks typical sizes that vary between makes.

export const HAND_DEFAULT_MM = 180;    // adult hand length, wrist crease to middle fingertip (men ~189, women ~172)
export const PALM_RATIO = 0.49;        // wrist joint -> middle knuckle, as a share of hand length

/** @typedef {{id:string,name:string,shape:'box'|'cyl'|'sphere'|'flat'|'hand'|'person'|'car'|'door'|'phone',dims:number[],color:string,approx?:boolean,min?:number,max?:number}} Ref */

/** @type {Ref[]} */
export const REFS = [
  { id: 'card', name: 'Bank card', shape: 'box', dims: [85.6, 53.98, 0.76], color: '#3b82f6', min: 5, max: 400 },
  { id: 'quarter', name: 'US quarter', shape: 'cyl', dims: [24.26, 1.75], color: '#a3a3a3', min: 2, max: 120 },
  { id: 'aa', name: 'AA battery', shape: 'cyl', dims: [14.5, 50.5], color: '#f59e0b', min: 5, max: 200 },
  { id: 'phone', name: 'Phone (6.1")', shape: 'phone', dims: [71.6, 147.6, 7.8], color: '#111827', min: 20, max: 900 },
  { id: 'hand', name: 'Adult hand', shape: 'hand', dims: [HAND_DEFAULT_MM], color: '#e0b48f', min: 20, max: 1500 },
  { id: 'can', name: 'Soda can', shape: 'cyl', dims: [66.2, 122.2], color: '#dc2626', min: 20, max: 900 },
  { id: 'dollar', name: 'Dollar bill', shape: 'box', dims: [156.1, 66.3, 0.11], color: '#4d7c0f', min: 20, max: 700 },
  { id: 'letter', name: 'Letter paper', shape: 'box', dims: [215.9, 279.4, 0.1], color: '#f8fafc', min: 60, max: 1500 },
  { id: 'a4', name: 'A4 paper', shape: 'box', dims: [210, 297, 0.1], color: '#f1f5f9', min: 60, max: 1500 },
  { id: 'basketball', name: 'Basketball', shape: 'sphere', dims: [239], color: '#ea580c', min: 80, max: 2500 },
  { id: 'laptop', name: '13" laptop (closed)', shape: 'box', dims: [304, 215, 11.3], color: '#9ca3af', min: 100, max: 2500 },
  { id: 'carryon', name: 'Carry-on suitcase', shape: 'box', dims: [356, 229, 559], color: '#1e3a8a', approx: true, min: 200, max: 5000 },
  { id: 'door', name: 'Door (80 × 36 in)', shape: 'door', dims: [914, 2032, 35], color: '#92400e', min: 400, max: 30000 },
  { id: 'person', name: 'Adult (5 ft 7 in)', shape: 'person', dims: [1700], color: '#64748b', min: 400, max: 60000 },
  { id: 'car', name: 'Midsize car', shape: 'car', dims: [4880, 1840, 1450], color: '#0f766e', approx: true, min: 1500, max: 100000 },
];

export function refById(id) { return REFS.find(r => r.id === id); }

// Pick 2–3 references that make sense next to an item whose longest side is `mm`.
export function autoRefs(mm) {
  if (mm < 15) return ['quarter', 'card'];
  if (mm < 60) return ['quarter', 'card', 'hand'];
  if (mm < 400) return ['card', 'phone', 'hand'];
  if (mm < 1200) return ['hand', 'letter', 'person'];
  if (mm < 6000) return ['person', 'door'];
  return ['person', 'car'];
}

// Quick picks users can start from. dims in mm, or text the parser reads.
export const PRESETS = [
  { group: 'Screens', items: ['24" monitor', '27" monitor', '32" TV', '43" TV', '55" TV', '65" TV', '75" TV', '85" TV', '11" tablet', '13" laptop', '15.6" laptop'] },
  { group: 'Beds', items: [['Twin mattress', '38 x 75 x 10 in'], ['Full mattress', '54 x 75 x 10 in'], ['Queen mattress', '60 x 80 x 10 in'], ['King mattress', '76 x 80 x 10 in']] },
  { group: 'Bags & boxes', items: [['US carry-on (max)', '22 x 14 x 9 in'], ['Personal item (typical)', '18 x 14 x 8 in'], ['Shoebox (typical)', '13 x 8 x 4.5 in'], ['USPS medium flat-rate box', '11 x 8.5 x 5.5 in']] },
  { group: 'Everyday', items: [['Bank card', '85.6 x 53.98 x 0.76 mm'], ['Letter paper', '8.5 x 11 in'], ['A4 paper', '210 x 297 mm'], ['Soda can', 'Ø 66 mm x 122 mm'], ['Basketball', 'diameter 23.9 cm']] },
  { group: 'Big things', items: [['Midsize sedan (approx)', '192 x 72.4 x 57 in'], ['Full-size pickup (approx)', '232 x 80 x 77 in'], ['Standard parking space (US, approx)', '9 x 18 ft'], ['20 ft shipping container', '20 x 8 x 8.5 ft'], ['Interior door', '36 x 80 in']] },
];
