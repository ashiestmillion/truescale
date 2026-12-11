// In my room: augmented reality at true scale (model-viewer: WebXR on Android Chrome, Quick Look on iPhone/iPad).
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { makeItemMesh, defaultOrient, disposeTree } from '../scene3d.js';
import { el, isIOS, isAndroid, isMobile, webglOK } from '../ui.js';
import { fmtDims } from '../parse.js';
import { toParams } from '../items.js';

let mvLoaded = null;
function loadModelViewer() {
  if (!mvLoaded) mvLoaded = import(new URL('../../vendor/model-viewer/model-viewer-module.min.js', import.meta.url).href).then(() => customElements.whenDefined('model-viewer'));
  return mvLoaded;
}

async function buildGlb(items, system, layout) {
  const root = new THREE.Scene();
  let x = 0;
  const gap = 0.05;
  const parts = [];
  for (const it of items) {
    const o = layout.get(it.id) ?? defaultOrient(it, 'table');
    const g = makeItemMesh(it, o, { color: it.color, opacity: 1, edges: false, faceLabels: true, system });
    const [w] = g.userData.size;
    g.position.x = x + w / 2; x += w + gap;
    parts.push(g); root.add(g);
  }
  const total = x - gap;
  parts.forEach(p => { p.position.x -= total / 2; });
  const exporter = new GLTFExporter();
  const glb = await exporter.parseAsync(root, { binary: true, onlyVisible: true, maxTextureSize: 1024 });
  disposeTree(root);
  return new Blob([glb], { type: 'model/gltf-binary' });
}

export async function mount(host, api) {
  const box = el('div', { style: { position: 'relative' } });
  const tools = el('div', { class: 'toolbar' });
  const note = el('p', { class: 'note' });
  host.append(box, tools, note);
  let url = null, mv = null, alive = true, placement = 'floor';
  const layout = new Map();

  if (!webglOK()) { box.append(el('p', { class: 'note warnbox', text: 'This device can’t draw 3D. Try “In words” or “Actual size”.' })); return { update() {}, destroy() {} }; }

  try { await loadModelViewer(); } catch (e) {
    console.error(e);
    box.append(el('p', { class: 'note warnbox', text: navigator.onLine ? 'The AR viewer could not load in this browser.' : 'You are offline and the AR viewer has not been downloaded yet.' }));
    return { update() {}, destroy() {} };
  }
  if (!alive) return { update() {}, destroy() {} };

  mv = document.createElement('model-viewer');
  mv.setAttribute('camera-controls', '');
  mv.setAttribute('touch-action', 'pan-y');
  mv.setAttribute('shadow-intensity', '0.8');
  mv.setAttribute('exposure', '1.05');
  mv.setAttribute('environment-image', 'neutral');
  mv.setAttribute('ar', '');
  // Scene Viewer cannot open models made on the device (blob URLs), so Android uses WebXR in Chrome.
  mv.setAttribute('ar-modes', 'webxr quick-look');
  // Fixed scale keeps it true size. iOS Quick Look has a bug with fixed scale on generated models,
  // so there the user sees "100%" at the top and should not pinch.
  mv.setAttribute('ar-scale', isIOS() ? 'auto' : 'fixed');
  mv.setAttribute('ar-placement', placement);
  mv.setAttribute('alt', 'The item at real size');
  const arBtn = el('button', { slot: 'ar-button', class: 'btn primary ar-btn', type: 'button' }, 'Place it in my room');
  mv.append(arBtn);
  box.append(mv);

  mv.addEventListener('ar-status', (e) => {
    const st = e.detail?.status;
    if (st === 'failed') api.toast('AR could not start. Make sure Google Play Services for AR is installed (Android), or use Safari (iPhone).');
    if (st === 'session-started') api.toast('Move the phone slowly so it can find the floor.');
  });
  mv.addEventListener('ar-tracking', (e) => { if (e.detail?.status === 'not-tracking') api.toast('Lost track of the room. Move the phone slowly over a textured surface.'); });
  mv.addEventListener('error', () => { note.textContent = 'The 3D model could not be shown.'; });
  mv.addEventListener('load', () => { if (alive) render(); });   // AR support is only known once a model is loaded

  let buildKey = '';
  async function render() {
    const items = api.items();
    const s = api.settings();
    const sys = s.units === 'metric' ? 'metric' : 'imperial';
    if (!items.length) { note.textContent = 'All items are hidden. Turn one back on in the list.'; return; }
    const key = JSON.stringify([items.map(i => [i.id, i.dims, i.shape, i.color, layout.get(i.id)]), sys]);
    if (key !== buildKey) {
      buildKey = key;
      try {
        const blob = await buildGlb(items, sys, layout);
        if (!alive) return;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(blob);
        mv.src = url;
      } catch (e) { console.error(e); note.textContent = 'Could not build the 3D model.'; return; }
    }
    // tools
    tools.replaceChildren(
      el('button', { class: 'btn small' + (placement === 'floor' ? ' on' : ''), type: 'button', onclick: () => { placement = 'floor'; mv.setAttribute('ar-placement', 'floor'); render(); } }, 'On the floor/table'),
      el('button', { class: 'btn small' + (placement === 'wall' ? ' on' : ''), type: 'button', onclick: () => { placement = 'wall'; mv.setAttribute('ar-placement', 'wall'); render(); } }, 'On a wall'),
      ...items.filter(i => i.shape !== 'sphere').map(i => el('button', { class: 'btn small', type: 'button', onclick: () => {
        const n = i.shape === 'cyl' ? 2 : 6; layout.set(i.id, ((layout.get(i.id) ?? defaultOrient(i, 'table')) + 1) % n); render();
      } }, items.length > 1 ? `Turn ${i.name.slice(0, 12)}` : 'Turn it')),
    );
    const canAR = mv.canActivateAR;
    const names = items.map(i => `${i.name} (${fmtDims(i, sys)})`).join(', ');
    if (!isMobile()) {
      note.replaceChildren('AR needs a phone or tablet. ', el('button', { class: 'link', type: 'button', onclick: showQr }, 'Open these items on your phone'), ' — scan a code, no typing.');
    } else if (canAR === false) {
      note.textContent = isAndroid()
        ? 'This phone can’t do AR in the browser (it needs Chrome and Google Play Services for AR). You can still turn the 3D model here, or use “On a photo”.'
        : 'This device can’t do AR here. On iPhone or iPad, open TrueScale in Safari. You can still use “On a photo”.';
    } else {
      note.textContent = `Shows ${names}. Tap the button, move your phone slowly until it finds the floor, then it appears at real size.` + (isIOS() ? ' Don’t pinch: keep it at 100% (shown at the top) for true size.' : '');
    }
  }

  async function showQr() {
    const p = toParams(api.all(), { v: 'room' });
    const link = new URL('./?' + p.toString(), location.href).toString();
    const q = el('div', { class: 'qr' });
    try {
      const { default: qrcode } = await import('../qr.js');
      const qr = qrcode(0, 'M'); qr.addData(link); qr.make();
      q.append(new DOMParser().parseFromString(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }), 'image/svg+xml').documentElement);
    } catch { q.append(el('p', { text: link })); }
    api.openDialog('Open on your phone', [el('p', { text: 'Point your phone camera at this code. The same items open in “In my room”.' }), q]);
  }

  await render();
  return {
    update() { render(); },
    destroy() { alive = false; if (url) URL.revokeObjectURL(url); mv?.remove(); },
  };
}
