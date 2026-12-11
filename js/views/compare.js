// Compare view: the items in 3D next to everyday things of known size.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { REFS, refById, autoRefs } from '../refs.js';
import { makeItemMesh, makeRef, defaultOrient, orientedExtents, disposeTree } from '../scene3d.js';
import { el, webglOK, shareOrDownload } from '../ui.js';
import { fmtLen, fmtDims } from '../parse.js';
import { longest } from '../items.js';

export async function mount(host, api) {
  if (!webglOK()) {
    host.append(el('p', { class: 'note warnbox', text: 'This device can’t draw 3D. Try “In words”, “Actual size” or “On a photo”.' }));
    return { update() {}, destroy() {} };
  }
  const stage = el('div', { class: 'stage', role: 'img', 'aria-label': '3D comparison' });
  const labelBox = el('div', { class: 'labels3d', 'aria-hidden': 'true' });
  let labels = [];
  const refBar = el('div', { class: 'toolbar', role: 'group', 'aria-label': 'Things to compare with' });
  const tools = el('div', { class: 'toolbar' });
  const note = el('p', { class: 'note' });
  host.append(stage, refBar, tools, note);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    host.replaceChildren(el('p', { class: 'note warnbox', text: 'This device can’t draw 3D right now. Try “In words” or “Actual size”.' }));
    return { update() {}, destroy() {} };
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.append(renderer.domElement, labelBox);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.495; controls.screenSpacePanning = true;
  scene.add(new THREE.HemisphereLight('#ffffff', '#8a94a6', 2.2));
  const sun = new THREE.DirectionalLight('#ffffff', 1.6); sun.position.set(3, 6, 4); scene.add(sun);
  const content = new THREE.Group(); scene.add(content);

  const orient = new Map();
  let chosenRefs = null;     // null = automatic
  let showLabels = true;
  let lastKey = '';

  function currentRefs(items) {
    if (chosenRefs) return chosenRefs;
    const big = Math.max(...items.map(longest));
    return autoRefs(big);
  }

  function renderRefBar(items) {
    const active = new Set(currentRefs(items));
    const big = Math.max(...items.map(longest));
    const sensible = REFS.filter(r => big >= r.min && big <= r.max);
    refBar.replaceChildren(el('span', { class: 'hint', text: 'Next to:' }), ...sensible.map(r => el('button', {
      class: 'btn small' + (active.has(r.id) ? ' on' : ''), type: 'button', 'aria-pressed': String(active.has(r.id)),
      onclick: () => {
        const cur = new Set(currentRefs(items));
        cur.has(r.id) ? cur.delete(r.id) : cur.add(r.id);
        chosenRefs = [...cur]; build(true);
      },
    }, r.name)));
  }

  function build(force = false) {
    const items = api.items();
    const s = api.settings();
    const sys = s.units === 'metric' ? 'metric' : 'imperial';
    const key = JSON.stringify([items.map(i => [i.id, i.dims, i.shape, orient.get(i.id)]), chosenRefs, s.handMm, sys, showLabels]);
    if (!force && key === lastKey) return;
    lastKey = key;
    disposeTree(content); content.clear();
    if (!items.length) { note.textContent = 'All items are hidden. Turn one back on in the list.'; refBar.replaceChildren(); tools.replaceChildren(); draw(); return; }
    const refs = currentRefs(items).map(refById).filter(Boolean);
    const big = Math.max(...items.map(longest)) / 1000;
    const gap = Math.max(0.01, big * 0.18);
    let x = 0;
    const placed = [];
    const add = (obj, w, label) => {
      obj.position.x = x + w / 2;
      content.add(obj); placed.push({ obj, w, label });
      x += w + gap;
    };
    for (const it of items) {
      if (!orient.has(it.id)) orient.set(it.id, defaultOrient(it, 'table'));
      const o = orient.get(it.id);
      const m = makeItemMesh(it, o, { color: it.color, opacity: 0.9 });
      const [w] = orientedExtents(it, o).map(v => v / 1000);
      add(m, w, [it.name, fmtDims(it, sys)]);
    }
    for (const r of refs) {
      const obj = makeRef(r, s.handMm);
      const b = new THREE.Box3().setFromObject(obj);
      const w = b.max.x - b.min.x;
      // centre the reference on its own footprint
      const cx = (b.max.x + b.min.x) / 2; obj.children.forEach(c => { c.position.x -= cx; });
      const cz = (b.max.z + b.min.z) / 2; obj.children.forEach(c => { c.position.z -= cz; });
      add(obj, w, [r.id === 'hand' ? `Hand ${fmtLen(s.handMm, sys)}` : r.name]);
    }
    // centre everything
    const total = x - gap;
    content.position.x = -total / 2;
    // labels above each thing (HTML, so they stay sharp and readable at any zoom)
    labelBox.replaceChildren(); labels = [];
    if (showLabels) {
      content.updateMatrixWorld(true);
      for (const p of placed) {
        const b = new THREE.Box3().setFromObject(p.obj);
        const anchor = new THREE.Vector3((b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2);
        const div = el('div', { class: 'lbl3d' }, el('b', { text: p.label[0] }), p.label[1] ? el('span', { text: p.label[1] }) : null);
        labelBox.append(div); labels.push({ div, anchor });
      }
    }
    // ground grid sized to the scene, 1 cell = a round unit
    const span = Math.max(total, big) * 1.6;
    const cell = niceCell(span, sys);
    const n = Math.min(200, Math.ceil(span / cell));
    const grid = new THREE.GridHelper(n * cell, n, '#94a3b8', '#cbd5e1');
    grid.material.transparent = true; grid.material.opacity = 0.55;
    grid.position.y = -0.0002; grid.position.x = total / 2; grid.userData.noFrame = true;
    content.add(grid);
    note.textContent = `Grid squares are ${fmtLen(cell * 1000, sys)}. Drag to turn, pinch or scroll to zoom.`;
    renderRefBar(items);
    renderTools(items);
    frame();
  }

  function niceCell(span, sys) {
    const steps = sys === 'metric' ? [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10, 50, 100] : [0.00254, 0.0254, 0.0762, 0.1524, 0.3048, 0.9144, 3.048, 15.24, 30.48, 152.4];
    return steps.find(s => span / s <= 30) || steps[steps.length - 1];
  }

  function renderTools(items) {
    tools.replaceChildren(
      ...items.map(it => el('button', { class: 'btn small', type: 'button', title: 'Turn ' + it.name, onclick: () => { orient.set(it.id, ((orient.get(it.id) ?? 0) + 1) % (it.shape === 'cyl' ? 2 : it.shape === 'sphere' ? 1 : 6)); build(true); } },
        el('span', { class: 'sw', style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', background: it.color } }), items.length > 1 ? 'Turn ' + shortName(it.name) : 'Turn it')).filter((_, i) => items[i].shape !== 'sphere'),
      el('button', { class: 'btn small', type: 'button', onclick: frame }, 'Reset view'),
      el('button', { class: 'btn small' + (showLabels ? ' on' : ''), type: 'button', 'aria-pressed': String(showLabels), onclick: () => { showLabels = !showLabels; build(true); } }, 'Labels'),
      el('span', { class: 'sep' }),
      el('button', { class: 'btn small', type: 'button', onclick: snapshot }, 'Save picture'),
    );
  }
  function shortName(n) { return n.length > 14 ? n.slice(0, 13) + '…' : n; }

  function frame() {
    content.updateMatrixWorld(true);
    const b = new THREE.Box3();
    for (const ch of content.children) if (!ch.userData.noFrame) b.expandByObject(ch);
    if (b.isEmpty()) return;
    const size = b.getSize(new THREE.Vector3()); const c = b.getCenter(new THREE.Vector3());
    const vt = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const ht = vt * camera.aspect;
    // distance that fits the width, and the height (plus room for labels), seen from slightly above
    const dist = Math.max((size.x / 2) / ht * 1.2, (size.y * 1.25 + size.z * 0.5) / 2 / vt * 1.12, (size.z / 2) / ht, 0.02) + size.z / 2;
    camera.position.set(c.x + dist * 0.18, c.y + dist * 0.45, c.z + dist * 0.88);
    camera.near = dist / 500; camera.far = dist * 50; camera.updateProjectionMatrix();
    controls.target.copy(c); controls.minDistance = dist * 0.05; controls.maxDistance = dist * 6;
    controls.update();
  }

  async function snapshot() {
    draw();
    const src = renderer.domElement;
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const g = c.getContext('2d');
    const bg = getComputedStyle(document.body).backgroundColor;
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0);
    const k = src.width / stage.clientWidth;
    g.font = `600 ${13 * k}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom';
    for (const l of labels) {
      if (l.div.style.display === 'none') continue;
      tmp.copy(l.anchor).project(camera);
      const x = (tmp.x + 1) / 2 * c.width, y = (l.y ?? ((1 - tmp.y) / 2 * stage.clientHeight - 6)) * k;
      const lines = [...l.div.children].map(n => n.textContent);
      const wMax = Math.max(...lines.map(t => g.measureText(t).width)) + 12 * k;
      const hh = lines.length * 16 * k + 6 * k;
      g.fillStyle = 'rgba(15,23,42,.85)'; g.fillRect(x - wMax / 2, y - hh, wMax, hh);
      g.fillStyle = '#fff'; lines.forEach((t, i) => g.fillText(t, x, y - hh + (i + 1) * 16 * k));
    }
    c.toBlob(async (blob) => {
      if (!blob) return api.toast('Could not make the picture.');
      const r = await shareOrDownload(blob, 'truescale-compare.png', 'TrueScale comparison');
      if (r === 'downloaded') api.toast('Picture saved.');
    }, 'image/png');
  }

  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(() => { resize(); frame(); });
  ro.observe(stage);

  let raf = 0, alive = true;
  const tmp = new THREE.Vector3();
  function placeLabels() {
    const w = stage.clientWidth, h = stage.clientHeight;
    const boxes = [];
    for (const l of labels) {
      tmp.copy(l.anchor).project(camera);
      const vis = tmp.z < 1 && tmp.x > -1.2 && tmp.x < 1.2 && tmp.y > -1.2 && tmp.y < 1.2;
      l.div.style.display = vis ? '' : 'none';
      if (!vis) continue;
      if (!l.size) l.size = [l.div.offsetWidth, l.div.offsetHeight];
      const x = (tmp.x + 1) / 2 * w; let y = (1 - tmp.y) / 2 * h - 6;
      // lift a label above any earlier label it would cover
      for (let tries = 0; tries < 8; tries++) {
        const r = [x - l.size[0] / 2, y - l.size[1], x + l.size[0] / 2, y];
        const hit = boxes.find(o => r[0] < o[2] + 2 && r[2] > o[0] - 2 && r[1] < o[3] + 2 && r[3] > o[1] - 2);
        if (!hit) break;
        y = hit[1] - 4;
      }
      boxes.push([x - l.size[0] / 2, y - l.size[1], x + l.size[0] / 2, y]);
      l.y = y;
      l.div.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    }
  }
  function draw() { renderer.render(scene, camera); placeLabels(); }
  function loop() { if (!alive) return; controls.update(); draw(); raf = requestAnimationFrame(loop); }
  resize(); build(true); loop();
  const onLost = (e) => { e.preventDefault(); note.textContent = 'The 3D view was paused by the device. Switch tabs and back to restart it.'; };
  renderer.domElement.addEventListener('webglcontextlost', onLost);

  return {
    update() { build(); },
    destroy() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      disposeTree(scene); renderer.dispose(); renderer.forceContextLoss?.();
    },
  };
}
