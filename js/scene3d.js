// three.js builders shared by the Compare, Hand and Room views. Units: 1 = 1 metre.
import * as THREE from 'three';
import { extents } from './items.js';
import { fmtLen } from './parse.js';

export const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

/** Default orientation: which item side points up (y).
 *  context 'table': lie flat (smallest side up) unless a height label says otherwise; screens stand.
 *  context 'hand': longest along the fingers (y), middle across the palm (x), smallest out of the palm (z). */
export function defaultOrient(item, context = 'table') {
  if (item.shape === 'cyl' || item.shape === 'sphere') return 0;          // cylinders stand on their base
  if (item.shape === 'screen') return context === 'hand' ? orientFor(item, 'hand') : 0;
  if (context === 'hand') return orientFor(item, 'hand');
  const e = extents(item);
  const hi = item.labels ? item.labels.indexOf('h') : -1;
  if (hi >= 0 && item.shape === 'box') {
    // x = the other two in their given order, y = height
    const others = [0, 1, 2].filter(i => i !== hi);
    return PERMS.findIndex(p => p[0] === others[0] && p[1] === hi && p[2] === others[1]);
  }
  const order = [0, 1, 2].sort((a, b) => e[b] - e[a]);                  // biggest first
  return PERMS.findIndex(p => p[0] === order[0] && p[1] === order[2] && p[2] === order[1]);
}
function orientFor(item, ctx) {
  const e = extents(item);
  const order = [0, 1, 2].sort((a, b) => e[b] - e[a]);
  // x = middle, y = longest, z = smallest
  return PERMS.findIndex(p => p[0] === order[1] && p[1] === order[0] && p[2] === order[2]);
}

export function orientedExtents(item, orient) {
  const e = extents(item);
  if (item.shape === 'cyl' || item.shape === 'sphere') {
    // cylinders: orient 0 = standing, 1 = lying
    if (item.shape === 'cyl' && orient % 2 === 1) return [e[1], e[0], e[0]];
    return e;
  }
  const p = PERMS[((orient % 6) + 6) % 6];
  return [e[p[0]], e[p[1]], e[p[2]]];
}

// ---------- labels ----------
export function labelTexture(lines, { bg = 'rgba(17,24,39,0.86)', fg = '#fff', size = 64 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `600 ${size}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + size;
  const h = Math.ceil(lines.length * size * 1.25 + size * 0.5);
  c.width = w; c.height = h;
  ctx.font = `600 ${size}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  ctx.fillStyle = bg;
  const r = size * 0.35;
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(0, 0, w, h, r) : ctx.rect(0, 0, w, h); ctx.fill();
  ctx.fillStyle = fg; ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, size / 2, size * 0.25 + i * size * 1.25));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return { texture: t, aspect: w / h };
}

export function makeLabel(lines, heightM, opts) {
  const { texture, aspect } = labelTexture(lines, opts);
  const mat = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
  const s = new THREE.Sprite(mat);
  s.scale.set(heightM * aspect, heightM, 1);
  s.renderOrder = 10;
  return s;
}

// ---------- item ----------
export const ITEM_COLOR = '#2563eb';

/** Build the item mesh, centred on x/z with its base on y = 0 (sizes in metres). */
export function makeItemMesh(item, orient = 0, { opacity = 0.92, color = ITEM_COLOR, edges = true, faceLabels = false, system = 'imperial' } = {}) {
  const group = new THREE.Group();
  group.name = 'item';
  const [x, y, z] = orientedExtents(item, orient).map(v => v / 1000);
  let geo;
  if (item.shape === 'sphere') geo = new THREE.SphereGeometry(x / 2, 48, 32);
  else if (item.shape === 'cyl') {
    geo = new THREE.CylinderGeometry(item.dims[0] / 2000, item.dims[0] / 2000, item.dims[1] / 1000, 48);
    if (orient % 2 === 1) geo.rotateZ(Math.PI / 2);
  } else geo = new THREE.BoxGeometry(x, y, z);
  let material;
  if (faceLabels && (item.shape === 'box' || item.shape === 'flat' || item.shape === 'screen')) {
    material = boxFaceMaterials(item, orient, [x, y, z], color, opacity, system);
  } else {
    material = new THREE.MeshStandardMaterial({ color, transparent: opacity < 1, opacity, roughness: 0.55, metalness: 0.05 });
  }
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = y / 2;
  group.add(mesh);
  if (edges && item.shape !== 'sphere') {
    const eg = new THREE.EdgesGeometry(geo, 25);
    const line = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: '#0b1220', transparent: true, opacity: 0.7 }));
    line.position.copy(mesh.position);
    group.add(line);
  }
  if (item.shape === 'screen') {
    // dark glass on the front
    const g = new THREE.PlaneGeometry(x * 0.97, y * 0.95);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#0b1220', roughness: 0.2, metalness: 0.3 }));
    m.position.set(0, y / 2, z / 2 + 0.0005);
    group.add(m);
  }
  group.userData.size = [x, y, z];
  return group;
}

function boxFaceMaterials(item, orient, [x, y, z], color, opacity, system) {
  const mk = (w, h) => {
    const lines = [`${fmtLen(w * 1000, system === 'metric' ? 'metric' : 'imperial')}`];
    const c = document.createElement('canvas');
    const px = 512; const ar = w / h;
    c.width = ar >= 1 ? px : Math.max(64, Math.round(px * ar)); c.height = ar >= 1 ? Math.max(64, Math.round(px / ar)) : px;
    const ctx = c.getContext('2d');
    ctx.fillStyle = color; ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(2, c.width / 100);
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, c.width - ctx.lineWidth, c.height - ctx.lineWidth);
    const fs = Math.min(c.width / 7, c.height / 3.2);
    if (fs >= 14) {
      ctx.fillStyle = '#fff'; ctx.font = `600 ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(lines[0], c.width / 2, c.height - fs * 0.3);
      ctx.save(); ctx.translate(fs * 0.3, c.height / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'top';
      ctx.fillText(fmtLen(h * 1000, system === 'metric' ? 'metric' : 'imperial'), 0, 0); ctx.restore();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, transparent: opacity < 1, opacity, roughness: 0.6 });
  };
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  return [mk(z, y), mk(z, y), mk(x, z), mk(x, z), mk(x, y), mk(x, y)];
}

// ---------- references ----------
function std(color, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...extra }); }

function roundedBox(w, h, d, r, color) {
  const shape = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  r = Math.min(r, w / 2, h / 2);
  shape.moveTo(x + r, y); shape.lineTo(x + w - r, y); shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r); shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h); shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -d / 2);
  return new THREE.Mesh(g, std(color));
}

function capsule(r, len, color) {
  const g = new THREE.CapsuleGeometry(r, Math.max(0.0001, len), 6, 16);
  return new THREE.Mesh(g, std(color));
}

/** A simple open right hand lying palm-down, wrist at z=+len/2, fingers toward -z. Hand length = handMm. */
export function makeHand(handMm, color = '#e0b48f') {
  const L = handMm / 1000;
  const g = new THREE.Group();
  const palmLen = L * 0.49, palmW = L * 0.47, th = L * 0.13;
  const palm = roundedBox(palmW, palmLen, th, palmW * 0.22, color);
  palm.rotation.x = -Math.PI / 2;
  palm.position.set(0, th / 2, palmLen / 2);
  g.add(palm);
  // fingers: [x offset, length share, radius share], pinky to index
  [[0.36, 0.37, 0.046], [0.12, 0.45, 0.052], [-0.12, 0.51, 0.054], [-0.35, 0.47, 0.052]].forEach(([fx, fl, fr]) => {
    const len = L * fl, r = L * fr;
    const f = capsule(r, len - 2 * r, color);
    f.rotation.x = Math.PI / 2;
    f.position.set(fx * palmW * 0.95, th * 0.55, -len / 2 + r * 0.6);
    g.add(f);
  });
  // thumb
  const tl = L * 0.33, tr = L * 0.06;
  const t = capsule(tr, tl - 2 * tr, color);
  t.rotation.set(Math.PI / 2, 0, -0.9);
  t.position.set(-palmW * 0.62, th * 0.5, palmLen * 0.55);
  g.add(t);
  // wrist (z = palmLen) to middle fingertip (z ≈ -0.51 L) is the hand length L; centre it
  const box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  g.children.forEach(ch => { ch.position.x -= c.x; ch.position.z -= c.z; });
  return g;
}

export function makePerson(heightMm, color = '#64748b') {
  const H = heightMm / 1000;
  const g = new THREE.Group();
  const head = new THREE.Mesh(new THREE.SphereGeometry(H * 0.065, 24, 16), std(color));
  head.position.y = H - H * 0.065;
  const body = capsule(H * 0.11, H * 0.3, color); body.position.y = H * 0.62; body.scale.z = 0.6;
  const legL = capsule(H * 0.05, H * 0.4, color); legL.position.set(-H * 0.055, H * 0.25, 0);
  const legR = legL.clone(); legR.position.x = H * 0.055;
  const armL = capsule(H * 0.035, H * 0.32, color); armL.position.set(-H * 0.15, H * 0.6, 0);
  const armR = armL.clone(); armR.position.x = H * 0.15;
  g.add(head, body, legL, legR, armL, armR);
  return g;
}

export function makeCar([L, W, H], color = '#0f766e') {
  const l = L / 1000, w = W / 1000, h = H / 1000;
  const g = new THREE.Group();
  const wheelR = h * 0.22;
  const body = roundedBox(l, h * 0.42, w, h * 0.12, color);
  body.rotation.y = 0; body.position.y = wheelR + h * 0.17;
  const cabin = roundedBox(l * 0.52, h * 0.42, w * 0.86, h * 0.15, '#cbd5e1');
  cabin.position.set(-l * 0.04, wheelR + h * 0.53, 0);
  g.add(body, cabin);
  const wg = new THREE.CylinderGeometry(wheelR, wheelR, w * 0.12, 24); wg.rotateX(Math.PI / 2);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wm = new THREE.Mesh(wg, std('#111827'));
    wm.position.set(sx * l * 0.32, wheelR, sz * (w / 2 - w * 0.06));
    g.add(wm);
  }
  return g;
}

export function makeDoor([W, H, D], color = '#92400e') {
  const g = new THREE.Group();
  const w = W / 1000, h = H / 1000, d = D / 1000;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), std(color));
  slab.position.y = h / 2;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), std('#d4d4d8', { metalness: 0.8, roughness: 0.3 }));
  knob.position.set(w / 2 - 0.07, 0.91, d / 2 + 0.02);
  g.add(slab, knob);
  return g;
}

export function makeRef(ref, handMm) {
  let obj;
  switch (ref.shape) {
    case 'hand': obj = makeHand(handMm || ref.dims[0], ref.color); break;
    case 'person': obj = makePerson(ref.dims[0], ref.color); break;
    case 'car': obj = makeCar(ref.dims, ref.color); break;
    case 'door': obj = makeDoor(ref.dims, ref.color); break;
    case 'phone': {
      const [w, h, d] = ref.dims.map(v => v / 1000);
      obj = new THREE.Group();
      const b = roundedBox(w, h, d, w * 0.14, ref.color); b.rotation.x = -Math.PI / 2; b.position.y = d / 2;
      const scr = roundedBox(w * 0.92, h * 0.95, d * 0.1, w * 0.12, '#1e293b'); scr.rotation.x = -Math.PI / 2; scr.position.y = d + d * 0.05;
      obj.add(b, scr);
      break;
    }
    case 'cyl': {
      const [dia, h] = ref.dims.map(v => v / 1000);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(dia / 2, dia / 2, h, 40), std(ref.color, { metalness: ref.id === 'can' ? 0.4 : 0.2 }));
      m.position.y = h / 2;
      obj = new THREE.Group(); obj.add(m);
      break;
    }
    case 'sphere': {
      const r = ref.dims[0] / 2000;
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), std(ref.color));
      m.position.y = r; obj = new THREE.Group(); obj.add(m);
      break;
    }
    default: {
      // flat things (card, bill, paper, laptop) lie on the ground
      const [a, b, c] = ref.dims.map(v => v / 1000);
      const t = Math.max(c, 0.0004);
      const m = new THREE.Mesh(new THREE.BoxGeometry(a, t, b), std(ref.color));
      m.position.y = t / 2; obj = new THREE.Group(); obj.add(m);
      if (ref.id === 'carryon') { m.geometry = new THREE.BoxGeometry(a, c, b); m.position.y = c / 2; }
    }
  }
  obj.name = 'ref:' + ref.id;
  return obj;
}

export function disposeTree(obj) {
  obj.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const m = o.material;
    if (m) (Array.isArray(m) ? m : [m]).forEach(mm => { if (mm.map) mm.map.dispose(); mm.dispose(); });
  });
}
