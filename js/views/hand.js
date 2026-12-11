// In my hand: live camera + hand tracking; the item is drawn sitting on your palm at its real size.
import * as THREE from 'three';
import { makeItemMesh, defaultOrient, orientedExtents, disposeTree } from '../scene3d.js';
import { palmPose, smoothPose, coverRect, pickHand } from '../handmath.js';
import { el, isMobile, webglOK, shareOrDownload } from '../ui.js';
import { fmtLen, fmtDims } from '../parse.js';
import { longest, makeItem } from '../items.js';

const MODEL_URL = new URL('../../models/hand_landmarker.task', import.meta.url).href;
const WASM_BASE = new URL('../../vendor/mediapipe/wasm', import.meta.url).href;
const VISION_URL = new URL('../../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;

let landmarkerPromise = null;   // shared across mounts: the model is loaded once per page
let modelBytes = null;

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 7_800_000;
  if (!res.body?.getReader) { const b = new Uint8Array(await res.arrayBuffer()); onProgress(1); return b; }
  const reader = res.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress(Math.min(0.99, got / total)); }
  const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  onProgress(1); return out;
}

async function getLandmarker(onProgress) {
  if (landmarkerPromise) return landmarkerPromise;
  landmarkerPromise = (async () => {
    const vision = await import(/* @vite-ignore */ VISION_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_BASE);
    if (!modelBytes) modelBytes = await fetchWithProgress(MODEL_URL, onProgress);
    const opts = (delegate) => ({ baseOptions: { modelAssetBuffer: modelBytes, delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
    try { return await vision.HandLandmarker.createFromOptions(fileset, opts('GPU')); }
    catch { return await vision.HandLandmarker.createFromOptions(fileset, opts('CPU')); }
  })();
  landmarkerPromise.catch(() => { landmarkerPromise = null; });
  return landmarkerPromise;
}

const CARD = { name: 'Bank card', shape: 'box', dims: [85.6, 53.98, 0.76], unit: 'mm' };

export async function mount(host, api) {
  const wrap = el('div', { class: 'camwrap' });
  const video = el('video', { playsinline: true, muted: true, autoplay: true, 'aria-label': 'Camera picture' });
  video.muted = true; video.playsInline = true;
  const canvasHost = el('div', { style: { position: 'absolute', inset: '0' } });
  const topBar = el('div', { class: 'overlay-top' });
  const msg = el('div', { class: 'overlay-msg', hidden: true });
  const center = el('div', { class: 'center-box' });
  wrap.append(video, canvasHost, topBar, msg, center);
  const tools = el('div', { class: 'toolbar' });
  const note = el('p', { class: 'note' });
  host.append(wrap, tools, note);

  let stream = null, alive = true, running = false, facing = isMobile() ? 'environment' : 'user';
  let renderer = null, scene, cam, holder = null, holderKey = '';
  let pose = null, lastSeen = 0, raf = 0, lastVideoTime = -1;
  let selectedId = null, orient = new Map();
  let calib = null; // { k } while measuring the hand with a card
  let landmarker = null;

  const items = () => api.items();
  const current = () => {
    if (calib) return { ...makeItem(CARD), id: '__card', color: '#f59e0b' };
    const list = items();
    return list.find(i => i.id === selectedId) || list[0] || null;
  };

  function setCenter(...nodes) { center.replaceChildren(nodes.length ? el('div', { class: 'inner' }, ...nodes) : ''); center.hidden = !nodes.length; }
  function setMsg(t) { msg.textContent = t || ''; msg.hidden = !t; }

  function intro() {
    const s = api.settings();
    if (!window.isSecureContext) {
      setCenter(el('p', { text: 'The camera only works on a secure (https) page. Open TrueScale from its https address.' }));
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCenter(el('p', { text: 'This browser can’t use the camera. Try Chrome, Safari, Edge or Firefox, or use “On a photo”.' }),
        el('button', { class: 'btn', type: 'button', onclick: () => api.goto('photo') }, 'Use a photo instead'));
      return;
    }
    if (!webglOK()) { setCenter(el('p', { text: 'This device can’t draw 3D, which this view needs. Try “Actual size” or “On a photo”.' })); return; }
    setCenter(
      el('p', { style: { fontSize: '18px', fontWeight: '650' }, text: 'Hold your hand open, palm up, in front of the camera.' }),
      el('p', { text: isMobile() ? 'Hold the phone with one hand and point it at the other.' : 'Hold your hand up to the webcam.' }),
      el('p', { class: 'hint', style: { color: '#cbd5e1' }, text: `Using a hand length of ${fmtLen(s.handMm, s.units === 'metric' ? 'metric' : 'imperial')} (${s.handSource === 'average' ? 'adult average' : s.handSource}). Nothing from the camera leaves this device.` }),
      el('button', { class: 'btn primary', type: 'button', onclick: start }, 'Start camera'));
  }

  async function start() {
    const bar = el('div', { class: 'progress' }, el('i'));
    const label = el('p', { text: 'Getting the hand tracker ready…' });
    setCenter(label, bar);
    const camP = openCamera();
    try {
      landmarker = await getLandmarker((p) => { bar.firstChild.style.width = Math.round(p * 100) + '%'; });
    } catch (e) {
      console.error(e);
      stopCamera();
      setCenter(el('p', { text: navigator.onLine ? 'The hand tracker could not start on this device.' : 'You are offline, and the hand tracker (8 MB) has not been downloaded yet.' }),
        el('p', { class: 'hint', style: { color: '#cbd5e1' }, text: 'You can still use “Compare”, “Actual size” or “On a photo”.' }),
        el('button', { class: 'btn', type: 'button', onclick: start }, 'Try again'));
      return;
    }
    const ok = await camP;
    if (!ok || !alive) return;
    setCenter();
    running = true;
    setupRenderer();
    renderTools();
    loop();
  }

  async function openCamera() {
    stopCamera();
    const tries = [
      { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: true, audio: false },
    ];
    let lastErr;
    for (const c of tries) {
      try { stream = await navigator.mediaDevices.getUserMedia(c); break; } catch (e) { lastErr = e; if (e.name === 'NotAllowedError' || e.name === 'SecurityError') break; }
    }
    if (!stream) { cameraError(lastErr); return false; }
    if (!alive) { stopCamera(); return false; }
    video.srcObject = stream;
    const track = stream.getVideoTracks()[0];
    const fm = track?.getSettings?.().facingMode;
    const mirror = fm ? fm === 'user' : facing === 'user';
    video.classList.toggle('mirror', mirror);
    video.dataset.mirror = mirror ? '1' : '';
    track?.addEventListener('ended', () => { if (alive) { running = false; setCenter(el('p', { text: 'The camera stopped (another app may be using it).' }), el('button', { class: 'btn primary', type: 'button', onclick: start }, 'Start again')); } });
    try { await video.play(); } catch { /* autoplay with muted+playsinline should pass; the loop retries */ }
    return true;
  }

  function cameraError(e) {
    const n = e?.name || '';
    const text = n === 'NotAllowedError' || n === 'SecurityError'
      ? 'Camera permission was turned down. To allow it: tap the lock or “aA” icon next to the address, choose Camera → Allow, then reload. On iPhone you can also go to Settings → Safari → Camera.'
      : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'No camera was found on this device. Use “On a photo” with a picture from your files instead.'
        : n === 'NotReadableError' || n === 'AbortError' ? 'The camera is busy in another app or tab. Close that, then try again.'
          : 'The camera could not start.';
    setCenter(el('p', { text }), el('div', { class: 'row gap wrap', style: { justifyContent: 'center' } },
      el('button', { class: 'btn primary', type: 'button', onclick: start }, 'Try again'),
      el('button', { class: 'btn', type: 'button', onclick: () => api.goto('photo') }, 'Use a photo')));
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; video.srcObject = null;
  }

  function setupRenderer() {
    if (renderer) return;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    canvasHost.append(renderer.domElement);
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#ffffff', '#667085', 2.4));
    const d = new THREE.DirectionalLight('#ffffff', 1.4); d.position.set(0.3, 1, 1); scene.add(d);
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100000, 100000);
    resize();
  }

  function resize() {
    if (!renderer) return;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    renderer.setSize(w, h, false);
    cam.left = -w / 2; cam.right = w / 2; cam.top = h / 2; cam.bottom = -h / 2; cam.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(wrap);

  function buildHolder(it) {
    const o = orient.get(it.id) ?? defaultOrient(it, 'hand');
    orient.set(it.id, o);
    const key = JSON.stringify([it.id, it.dims, it.shape, o, it.color]);
    if (key === holderKey && holder) return;
    if (holder) { scene.remove(holder); disposeTree(holder); }
    holderKey = key;
    const mesh = makeItemMesh(it, o, { color: it.color || '#2563eb', opacity: calib ? 0.55 : 0.82, faceLabels: false });
    const [, y] = mesh.userData.size;
    mesh.children.forEach(c => { c.position.y -= y / 2; });   // centre on the origin
    holder = new THREE.Group(); holder.add(mesh);
    holder.userData.ext = orientedExtents(it, o).map(v => v / 1000);
    scene.add(holder);
  }

  function loop() {
    if (!alive) return;
    raf = requestAnimationFrame(loop);
    if (!running || document.hidden || !landmarker || video.readyState < 2) return;
    const it = current();
    if (!it) { setMsg('All items are hidden. Turn one on in the list.'); if (holder) holder.visible = false; renderer.render(scene, cam); return; }
    buildHolder(it);
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      let res;
      try { res = landmarker.detectForVideo(video, performance.now()); } catch (e) { console.error(e); return; }
      const idx = pickHand(res);
      if (idx >= 0) {
        const r = coverRect(video.videoWidth, video.videoHeight, wrap.clientWidth, wrap.clientHeight);
        const s = api.settings();
        const p = palmPose(res.landmarks[idx], res.worldLandmarks[idx], { ...r, mirror: !!video.dataset.mirror, handMm: s.handMm });
        if (p && p.fitError < 0.35) { pose = smoothPose(pose, p, 0.45); lastSeen = performance.now(); }
      }
    }
    const age = performance.now() - lastSeen;
    if (!pose || age > 600) {
      holder.visible = false;
      setMsg(calib ? 'Show your open hand with the card on your palm.' : 'Show your open hand, palm toward the camera.');
      pose = age > 1500 ? null : pose;
    } else {
      holder.visible = true;
      placeHolder(it, pose);
      const s = api.settings();
      if (!calib && longest(it) > s.handMm * 2.5) setMsg('This is much bigger than a hand. “In my room” or “On a photo” will show it better.');
      else if (calib) setMsg('Make the orange card outline match your real card with − and +, then tap “This matches”.');
      else setMsg('');
    }
    renderer.render(scene, cam);
  }

  function placeHolder(it, p) {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    const kpx = p.pxPerMm * 1000 * (calib ? calib.k : 1);    // px per metre
    holder.scale.setScalar(kpx);
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(...p.x), new THREE.Vector3(...p.y), new THREE.Vector3(...p.z));
    holder.quaternion.setFromRotationMatrix(basis);
    const t = holder.userData.ext[2] * kpx;                   // thickness in px
    const n = new THREE.Vector3(...p.normal);
    holder.position.set(p.cx - w / 2, h / 2 - p.cy, 0).addScaledVector(n, t / 2 * 1.02);
  }

  function renderTools() {
    const list = items();
    const it = current();
    const s = api.settings();
    const sys = s.units === 'metric' ? 'metric' : 'imperial';
    topBar.replaceChildren(
      ...(calib ? [el('span', { class: 'pill warnp', text: 'Measuring your hand' })]
        : [it ? el('span', { class: 'pill', text: `${it.name} · ${fmtDims(it, sys)}` }) : null,
          el('span', { class: 'pill' + (s.handSource === 'average' ? ' warnp' : ''), text: s.handSource === 'average' ? 'Average hand size (±10%)' : `Your hand: ${fmtLen(s.handMm, sys)}` })]).filter(Boolean));
    if (calib) {
      const pct = el('span', { class: 'hint', text: Math.round(calib.k * 100) + '%' });
      const step = (f) => { calib.k = Math.min(1.6, Math.max(0.6, calib.k * f)); pct.textContent = Math.round(calib.k * 100) + '%'; };
      tools.replaceChildren(
        el('button', { class: 'btn', type: 'button', 'aria-label': 'Smaller', onclick: () => step(1 / 1.02) }, '−'),
        pct,
        el('button', { class: 'btn', type: 'button', 'aria-label': 'Bigger', onclick: () => step(1.02) }, '+'),
        el('button', { class: 'btn primary', type: 'button', onclick: () => {
          const s2 = api.settings();
          const newHand = s2.handMm / calib.k;
          if (newHand < 120 || newHand > 260) { api.toast('That gives an unlikely hand size. Try again with the card flat on your palm.'); return; }
          s2.handMm = Math.round(newHand); s2.handSource = 'bank card'; api.saveSettings();
          calib = null; holderKey = ''; renderTools(); api.toast(`Saved. Your hand is about ${fmtLen(s2.handMm, sys)} long.`);
        } }, 'This matches'),
        el('button', { class: 'btn', type: 'button', onclick: () => { calib = null; holderKey = ''; renderTools(); } }, 'Cancel'));
      note.textContent = 'Lay any bank, ID or gift card flat on your palm, long side along your fingers. They are all the same size (85.6 × 54 mm).';
      return;
    }
    tools.replaceChildren(
      ...(list.length > 1 ? [el('select', { 'aria-label': 'Item to hold', onchange: (e) => { selectedId = e.target.value; holderKey = ''; renderTools(); } },
        ...list.map(i => el('option', { value: i.id, selected: it && i.id === it.id }, i.name)))] : []),
      it && it.shape !== 'sphere' ? el('button', { class: 'btn small', type: 'button', onclick: () => {
        const n = it.shape === 'cyl' ? 2 : 6; orient.set(it.id, ((orient.get(it.id) ?? 0) + 1) % n); holderKey = '';
      } }, 'Turn it') : null,
      el('button', { class: 'btn small', type: 'button', onclick: async () => { facing = facing === 'user' ? 'environment' : 'user'; pose = null; await openCamera(); } }, 'Switch camera'),
      el('button', { class: 'btn small', type: 'button', onclick: () => { calib = { k: 1 }; holderKey = ''; renderTools(); } }, 'Measure my hand'),
      el('span', { class: 'sep' }),
      el('button', { class: 'btn small', type: 'button', onclick: snapshot }, 'Save picture'),
    );
    note.textContent = s.handSource === 'average'
      ? 'Size is based on an average adult hand, so it can be off by about 10%. Tap “Measure my hand” with any bank card to make it exact for you.'
      : 'The item sits on your palm at its real size. Keep your hand open and flat for the best fit.';
  }

  async function snapshot() {
    if (!renderer || !video.videoWidth) return;
    const w = wrap.clientWidth, h = wrap.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    const c = document.createElement('canvas'); c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
    const r = coverRect(video.videoWidth, video.videoHeight, w, h);
    if (video.dataset.mirror) { ctx.save(); ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(video, r.ox, r.oy, r.W, r.H);
    if (video.dataset.mirror) ctx.restore();
    renderer.render(scene, cam);
    ctx.drawImage(renderer.domElement, 0, 0, w, h);
    c.toBlob(async (b) => { if (b) { const res = await shareOrDownload(b, 'truescale-hand.png', 'TrueScale'); if (res === 'downloaded') api.toast('Picture saved.'); } }, 'image/png');
  }

  const onVis = () => { if (document.hidden) { video.pause(); } else if (stream) { video.play().catch(() => {}); } };
  document.addEventListener('visibilitychange', onVis);

  intro();
  return {
    update() { holderKey = ''; if (running) renderTools(); else intro(); },
    destroy() {
      alive = false; running = false; cancelAnimationFrame(raf); ro.disconnect(); stopCamera();
      document.removeEventListener('visibilitychange', onVis);
      if (holder) disposeTree(holder);
      renderer?.dispose(); renderer?.forceContextLoss?.();
    },
  };
}

