// On a photo: mark something of known size in a picture; the item is drawn at that scale.
// Works for anything from a ring to a shed: the reference sets the scale, not the device.
import { el, shareOrDownload } from '../ui.js';
import { fmtLen, UNIT_MM, readNumber } from '../parse.js';
import { orientedExtents, defaultOrient } from '../scene3d.js';

const REF_CHOICES = [
  { id: 'card', label: 'Bank card, long side (85.6 mm)', mm: 85.6 },
  { id: 'cardh', label: 'Bank card, short side (54 mm)', mm: 53.98 },
  { id: 'letter', label: 'Letter paper, long side (11 in)', mm: 279.4 },
  { id: 'letterw', label: 'Letter paper, short side (8.5 in)', mm: 215.9 },
  { id: 'a4', label: 'A4 paper, long side (297 mm)', mm: 297 },
  { id: 'door', label: 'Interior door, height (80 in, US)', mm: 2032 },
  { id: 'doorw', label: 'Interior door, width (36 in, US)', mm: 914.4 },
  { id: 'outlet', label: 'US wall outlet plate, height (4.5 in)', mm: 114.3 },
  { id: 'brick', label: 'US brick, long side (8 in, typical)', mm: 203 },
  { id: 'tile', label: 'Floor tile, 12 in', mm: 304.8 },
  { id: 'plate', label: 'US license plate, width (12 in)', mm: 304.8 },
  { id: 'custom', label: 'Something I measured…', mm: null },
];

export async function mount(host, api) {
  const steps = el('div', { class: 'steps' });
  const stage = el('div', { class: 'photo-stage' });
  const canvas = el('canvas', { role: 'img', 'aria-label': 'Photo with the item drawn on it' });
  stage.append(canvas);
  const tools = el('div', { class: 'toolbar' });
  const note = el('p', { class: 'note' });
  host.append(steps, stage, tools, note);
  const fileIn = el('input', { type: 'file', accept: 'image/*', hidden: true });
  const camIn = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  host.append(fileIn, camIn);

  const st = {
    img: null, imgUrl: null,
    view: { s: 1, x: 0, y: 0 },               // image -> canvas: canvas = img * s + (x, y)
    ref: null,                                 // { a:[x,y], b:[x,y] } in image px
    refMm: 85.6, refId: 'card',
    item: null,                                // { c:[x,y] image px, rot: radians }
    selectedId: null, orient: new Map(), opacity: 0.55,
    drag: null,
  };
  const ctx = canvas.getContext('2d');

  // ---------- loading ----------
  function loadFile(f) {
    if (!f) return;
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(f.name)) { api.toast('That file is not a picture.'); return; }
    if (f.size > 40 * 1024 * 1024) { api.toast('That picture is too large (over 40 MB).'); return; }
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      if (st.imgUrl) URL.revokeObjectURL(st.imgUrl);
      st.img = img; st.imgUrl = url;
      const w = img.naturalWidth, h = img.naturalHeight;
      st.ref = { a: [w * 0.3, h * 0.5], b: [w * 0.7, h * 0.5] };
      st.item = null;
      fit(); ui();
    };
    img.onerror = () => { URL.revokeObjectURL(url); api.toast('This picture format can’t be opened here (try a JPG or PNG; on iPhone, “Most Compatible” camera format).'); };
    img.src = url;
  }
  fileIn.onchange = () => { loadFile(fileIn.files?.[0]); fileIn.value = ''; };
  camIn.onchange = () => { loadFile(camIn.files?.[0]); camIn.value = ''; };

  function fit() {
    if (!st.img) return;
    const cw = stage.clientWidth, ch = stage.clientHeight;
    const s = Math.min(cw / st.img.naturalWidth, ch / st.img.naturalHeight);
    st.view = { s, x: (cw - st.img.naturalWidth * s) / 2, y: (ch - st.img.naturalHeight * s) / 2 };
    draw();
  }

  // ---------- geometry ----------
  const toCanvas = (p) => [p[0] * st.view.s + st.view.x, p[1] * st.view.s + st.view.y];
  const toImg = (p) => [(p[0] - st.view.x) / st.view.s, (p[1] - st.view.y) / st.view.s];
  const imgPxPerMm = () => { const r = st.ref; return Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]) / st.refMm; };

  function currentItem() { const items = api.items(); return items.find(i => i.id === st.selectedId) || items[0] || null; }
  function itemFace(it) {
    if (!st.orient.has(it.id)) st.orient.set(it.id, it.shape === 'flat' ? 0 : defaultOrient(it, 'table'));
    const e = orientedExtents(it, st.orient.get(it.id));
    if (it.shape === 'flat') return [it.dims[0], it.dims[1]];
    return [e[0], e[1]];   // front view: width x height
  }
  function itemCorners(it) {
    const [w, h] = itemFace(it).map(v => v * imgPxPerMm());
    const { c, rot } = st.item;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [c[0] + x * cs - y * sn, c[1] + x * sn + y * cs]);
  }

  // ---------- drawing ----------
  function draw() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const cw = stage.clientWidth, ch = stage.clientHeight;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) { canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (!st.img) return;
    ctx.drawImage(st.img, st.view.x, st.view.y, st.img.naturalWidth * st.view.s, st.img.naturalHeight * st.view.s);
    drawOverlay(ctx, toCanvas, true);
  }

  function drawOverlay(c, map, handles) {
    const s = api.settings(); const sys = s.units === 'metric' ? 'metric' : 'imperial';
    const it = currentItem();
    if (it && st.item) {
      const pts = itemCorners(it).map(map);
      c.save();
      c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.closePath();
      c.fillStyle = hexA(it.color || '#2563eb', st.opacity); c.fill();
      c.lineWidth = 2.5; c.strokeStyle = it.color || '#2563eb'; c.stroke();
      const [w, h] = itemFace(it);
      const mid = map(st.item.c);
      label(c, `${it.name}: ${fmtLen(w, sys)} × ${fmtLen(h, sys)}`, mid[0], mid[1]);
      if (handles) {
        // rotate handle above the top edge
        const rh = map(rotHandle(it));
        c.beginPath(); c.arc(rh[0], rh[1], 11, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#0f172a'; c.lineWidth = 2; c.stroke();
        c.fillStyle = '#0f172a'; c.font = '600 13px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('⟳', rh[0], rh[1] + 1);
      }
      c.restore();
    }
    if (st.ref && (handles || !st.item)) {
      const a = map(st.ref.a), b = map(st.ref.b);
      c.save();
      c.strokeStyle = '#f59e0b'; c.lineWidth = 3; c.setLineDash([8, 6]);
      c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); c.setLineDash([]);
      for (const p of [a, b]) { c.beginPath(); c.arc(p[0], p[1], handles ? 13 : 5, 0, Math.PI * 2); c.fillStyle = 'rgba(245,158,11,.35)'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#f59e0b'; c.stroke(); c.beginPath(); c.arc(p[0], p[1], 2.5, 0, Math.PI * 2); c.fillStyle = '#f59e0b'; c.fill(); }
      label(c, `${fmtLen(st.refMm, sys)}`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 20, '#f59e0b');
      c.restore();
    }
  }
  function rotHandle(it) {
    const [, h] = itemFace(it).map(v => v * imgPxPerMm());
    const { c, rot } = st.item;
    const off = h / 2 + 34 / st.view.s;
    return [c[0] + Math.sin(rot) * off, c[1] - Math.cos(rot) * off];
  }
  function label(c, text, x, y, color = '#0f172a') {
    c.font = '600 14px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const w = c.measureText(text).width + 14;
    c.fillStyle = 'rgba(255,255,255,.92)'; c.beginPath(); c.roundRect ? c.roundRect(x - w / 2, y - 12, w, 24, 8) : c.rect(x - w / 2, y - 12, w, 24); c.fill();
    c.fillStyle = color === '#f59e0b' ? '#92400e' : color; c.fillText(text, x, y + 1);
  }
  function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

  // ---------- interaction (pointer events: mouse, touch, pen) ----------
  const pointers = new Map();
  function hit(p) {
    const it = currentItem();
    if (st.item && it) {
      const rh = toCanvas(rotHandle(it));
      if (Math.hypot(p[0] - rh[0], p[1] - rh[1]) < 24) return { kind: 'rot' };
    }
    if (st.ref) {
      for (const k of ['a', 'b']) { const q = toCanvas(st.ref[k]); if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 26) return { kind: 'ref', k }; }
    }
    if (st.item && it && inside(toImg(p), itemCorners(it))) return { kind: 'item' };
    return { kind: 'pan' };
  }
  function inside(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      if (((poly[i][1] > p[1]) !== (poly[j][1] > p[1])) && (p[0] < (poly[j][0] - poly[i][0]) * (p[1] - poly[i][1]) / (poly[j][1] - poly[i][1]) + poly[i][0])) c = !c;
    }
    return c;
  }
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (e) => {
    if (!st.img) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pos(e));
    if (pointers.size === 2) { const [p1, p2] = [...pointers.values()]; st.drag = { kind: 'pinch', d: Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), view: { ...st.view }, mid: [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2] }; return; }
    const p = pos(e);
    st.drag = { ...hit(p), start: p, view: { ...st.view }, item: st.item ? { c: [...st.item.c], rot: st.item.rot } : null };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || !st.drag) return;
    pointers.set(e.pointerId, pos(e));
    const p = pos(e); const d = st.drag;
    if (d.kind === 'pinch' && pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      const nd = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
      zoomAt(d.mid, (nd / d.d), d.view);
    } else if (d.kind === 'ref') { st.ref[d.k] = toImg(p); }
    else if (d.kind === 'item') { const a = toImg(d.start), b = toImg(p); st.item.c = [d.item.c[0] + b[0] - a[0], d.item.c[1] + b[1] - a[1]]; }
    else if (d.kind === 'rot') { const c = toCanvas(st.item.c); st.item.rot = Math.atan2(p[0] - c[0], -(p[1] - c[1])); if (!e.shiftKey) st.item.rot = snapAngle(st.item.rot); }
    else if (d.kind === 'pan') { st.view.x = d.view.x + p[0] - d.start[0]; st.view.y = d.view.y + p[1] - d.start[1]; }
    draw();
  });
  const end = (e) => { pointers.delete(e.pointerId); if (pointers.size === 0) st.drag = null; else if (st.drag?.kind === 'pinch') st.drag = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', (e) => { if (!st.img) return; e.preventDefault(); zoomAt(pos(e), Math.exp(-e.deltaY * 0.0015), { ...st.view }); draw(); }, { passive: false });
  function zoomAt(p, f, base) {
    const minS = Math.min(stage.clientWidth / st.img.naturalWidth, stage.clientHeight / st.img.naturalHeight) * 0.5;
    const s = Math.min(Math.max(base.s * f, minS), 40);
    const ip = [(p[0] - base.x) / base.s, (p[1] - base.y) / base.s];
    st.view = { s, x: p[0] - ip[0] * s, y: p[1] - ip[1] * s };
  }
  function snapAngle(a) { const step = Math.PI / 2; const near = Math.round(a / step) * step; return Math.abs(a - near) < 0.06 ? near : a; }

  // keyboard: arrows move the item; with Alt they move the reference end B
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => {
    if (!st.img) return;
    const step = (e.shiftKey ? 20 : 2) / st.view.s;
    const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] || 0, dy = { ArrowUp: -step, ArrowDown: step }[e.key] || 0;
    if (!dx && !dy && e.key !== 'r' && e.key !== 'R') return;
    e.preventDefault();
    if (e.key === 'r' || e.key === 'R') { if (st.item) st.item.rot += (e.shiftKey ? -1 : 1) * Math.PI / 36; }
    else if (e.altKey || !st.item) { st.ref.b = [st.ref.b[0] + dx, st.ref.b[1] + dy]; }
    else st.item.c = [st.item.c[0] + dx, st.item.c[1] + dy];
    draw();
  });

  // ---------- UI ----------
  function placeItem() {
    const it = currentItem(); if (!it || !st.ref) return;
    const mid = [(st.ref.a[0] + st.ref.b[0]) / 2, (st.ref.a[1] + st.ref.b[1]) / 2];
    st.item = { c: mid, rot: 0 };
    ui(); draw();
  }

  function ui() {
    const items = api.items();
    if (!items.length) { note.textContent = 'All items are hidden. Turn one back on in the list.'; }
    const s = api.settings();
    if (!st.img) {
      steps.replaceChildren(el('span', {}, el('b', { text: '1. Take or pick a photo' }), ' that shows something of known size (a door, a sheet of paper, a bank card) where the item would go.'));
      tools.replaceChildren(
        el('button', { class: 'btn primary', type: 'button', onclick: () => camIn.click() }, 'Take a photo'),
        el('button', { class: 'btn', type: 'button', onclick: () => fileIn.click() }, 'Choose a photo'));
      note.textContent = 'Your photo stays on this device.';
      draw();
      return;
    }
    const refSel = el('select', { 'aria-label': 'What the orange line measures' }, ...REF_CHOICES.map(r => el('option', { value: r.id, selected: r.id === st.refId }, r.label)));
    const custom = el('span', { class: 'row gap', hidden: st.refId !== 'custom' },
      el('input', { inputmode: 'decimal', style: { width: '90px' }, 'aria-label': 'Length', value: st.refId === 'custom' ? String(Math.round(st.refMm / UNIT_MM[s.units === 'metric' ? 'cm' : 'in'] * 100) / 100) : '' }),
      el('select', { 'aria-label': 'Unit' }, ...['in', 'cm', 'ft', 'm', 'mm'].map(u => el('option', { value: u, selected: u === (s.units === 'metric' ? 'cm' : 'in') }, u))));
    const applyCustom = () => {
      const v = readNumber(custom.children[0].value) * UNIT_MM[custom.children[1].value];
      if (v > 0) { st.refMm = v; draw(); }
    };
    custom.children[0].oninput = applyCustom; custom.children[1].onchange = applyCustom;
    refSel.onchange = () => {
      st.refId = refSel.value; const r = REF_CHOICES.find(x => x.id === refSel.value);
      custom.hidden = r.id !== 'custom'; if (r.mm) st.refMm = r.mm; else custom.children[0].focus();
      draw();
    };
    steps.replaceChildren(el('span', {}, el('b', { text: '2. Drag the orange dots' }), ' to the two ends of something you know the size of, and pick what it is.'),
      el('span', {}, el('b', { text: '3. Place the item' }), ' and drag it where it would go. Drag the ⟳ dot to turn it; pinch or scroll to zoom.'));
    tools.replaceChildren(
      refSel, custom,
      ...(items.length > 1 ? [el('select', { 'aria-label': 'Item', onchange: (e) => { st.selectedId = e.target.value; draw(); } }, ...items.map(i => el('option', { value: i.id, selected: currentItem()?.id === i.id }, i.name)))] : []),
      el('button', { class: 'btn small primary', type: 'button', onclick: placeItem, disabled: !items.length }, st.item ? 'Re-centre item' : 'Place item'),
      st.item && currentItem()?.shape !== 'sphere' ? el('button', { class: 'btn small', type: 'button', onclick: () => { const it = currentItem(); st.orient.set(it.id, ((st.orient.get(it.id) ?? 0) + 1) % (it.shape === 'cyl' ? 2 : 6)); draw(); } }, 'Other side') : null,
      el('label', { class: 'row gap hint' }, 'See-through', el('input', { type: 'range', min: '0.1', max: '0.95', step: '0.05', value: String(st.opacity), style: { width: '90px', minHeight: '0' }, oninput: (e) => { st.opacity = Number(e.target.value); draw(); } })),
      el('span', { class: 'sep' }),
      el('button', { class: 'btn small', type: 'button', onclick: () => camIn.click() }, 'New photo'),
      el('button', { class: 'btn small', type: 'button', onclick: save }, 'Save picture'),
    );
    note.textContent = 'True for things at the same distance from the camera as your marked object. Photos taken straight on, not at an angle, work best.';
    draw();
  }

  async function save() {
    if (!st.img) return;
    const w = st.img.naturalWidth, h = st.img.naturalHeight;
    const k = Math.min(1, 4096 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const cx = c.getContext('2d');
    cx.drawImage(st.img, 0, 0, c.width, c.height);
    cx.scale(1, 1);
    const map = (p) => [p[0] * k, p[1] * k];
    drawOverlay(cx, map, false);
    c.toBlob(async (b) => { if (b) { const r = await shareOrDownload(b, 'truescale-photo.jpg', 'TrueScale'); if (r === 'downloaded') api.toast('Picture saved.'); } }, 'image/jpeg', 0.9);
  }

  const ro = new ResizeObserver(() => { if (st.img) fit(); else draw(); }); ro.observe(stage);
  ui();
  return {
    update() { ui(); },
    destroy() { ro.disconnect(); if (st.imgUrl) URL.revokeObjectURL(st.imgUrl); },
    _test: { loadFile, st },
  };
}
