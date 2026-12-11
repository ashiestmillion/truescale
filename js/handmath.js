// Hand pose -> where and how big to draw an item held in the palm. Pure math, testable in Node.
// MediaPipe gives two sets of 21 landmarks:
//   landmarks:       x,y normalised to the image (0..1), z relative depth
//   worldLandmarks:  x,y,z in metres, centred on the hand, axes aligned with the camera (x right, y down, z away)
// The world set assumes an average-sized hand, so we rescale it with the user's real palm length.
import { PALM_RATIO } from './refs.js';

export const PALM = [0, 5, 9, 13, 17];
const FIT = [0, 1, 5, 9, 13, 17];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const v3 = (p) => [p.x, p.y, p.z ?? 0];

export function realPalmMm(handMm) { return handMm * PALM_RATIO; }

/**
 * @param {{x:number,y:number,z?:number}[]} lm  image landmarks (normalised)
 * @param {{x:number,y:number,z:number}[]} wl  world landmarks (metres)
 * @param {{W:number,H:number,ox?:number,oy?:number,mirror?:boolean,handMm:number}} o
 *   W,H = drawn size of the video in CSS px; ox,oy = offset of the drawn video inside the container
 * @returns {null | {cx:number, cy:number, pxPerMm:number, x:number[], y:number[], z:number[], normal:number[], fitError:number, palmPx:number}}
 *   axes are in screen 3D: x right, y up, z toward the viewer.
 */
export function palmPose(lm, wl, o) {
  if (!lm || !wl || lm.length < 21 || wl.length < 21) return null;
  const { W, H, ox = 0, oy = 0, mirror = false, handMm } = o;
  const P = FIT.map(i => [lm[i].x * W, lm[i].y * H]);
  const Q = FIT.map(i => [wl[i].x, wl[i].y]);
  const pc = P.reduce((a, p) => [a[0] + p[0] / P.length, a[1] + p[1] / P.length], [0, 0]);
  const qc = Q.reduce((a, q) => [a[0] + q[0] / Q.length, a[1] + q[1] / Q.length], [0, 0]);
  let num = 0, den = 0;
  for (let k = 0; k < P.length; k++) {
    const p = [P[k][0] - pc[0], P[k][1] - pc[1]]; const q = [Q[k][0] - qc[0], Q[k][1] - qc[1]];
    num += p[0] * q[0] + p[1] * q[1]; den += q[0] * q[0] + q[1] * q[1];
  }
  if (!(den > 1e-8) || !(num > 0)) return null;
  const s = num / den;                     // px per world-metre
  let err = 0, mag = 0;
  for (let k = 0; k < P.length; k++) {
    const ex = (P[k][0] - pc[0]) - s * (Q[k][0] - qc[0]); const ey = (P[k][1] - pc[1]) - s * (Q[k][1] - qc[1]);
    err += ex * ex + ey * ey; mag += (P[k][0] - pc[0]) ** 2 + (P[k][1] - pc[1]) ** 2;
  }
  const fitError = Math.sqrt(err / Math.max(mag, 1e-9));
  const w0 = v3(wl[0]), w5 = v3(wl[5]), w9 = v3(wl[9]), w17 = v3(wl[17]);
  const worldPalmMm = len(sub(w9, w0)) * 1000;
  const pxPerMm = (s / 1000) * worldPalmMm / realPalmMm(handMm);

  // palm frame in MediaPipe axes
  const yA = norm(sub(w9, w0));                          // toward the fingers
  const xt = sub(w5, w17);                               // pinky -> index
  const xA = norm(sub(xt, scale(yA, dot(xt, yA))));
  const zA = cross(xA, yA);
  // to screen 3D (x right, y up, z toward viewer)
  const conv = (v) => [v[0], -v[1], -v[2]];
  let X = conv(xA), Y = conv(yA), Z = conv(zA);
  let cxImg = PALM.reduce((a, i) => a + lm[i].x, 0) / PALM.length * W;
  const cyImg = PALM.reduce((a, i) => a + lm[i].y, 0) / PALM.length * H;
  if (mirror) {
    const m = (v) => [-v[0], v[1], v[2]];
    X = m(X); Y = m(Y); Z = m(Z);
    cxImg = W - cxImg;
  }
  // keep a right-handed basis (a reflected box is still the same box)
  if (dot(cross(X, Y), Z) < 0) X = scale(X, -1);
  const normal = Z[2] >= 0 ? Z : scale(Z, -1);            // the side of the palm facing the camera
  const palmPx = Math.hypot((lm[9].x - lm[0].x) * W, (lm[9].y - lm[0].y) * H);
  return { cx: cxImg + ox, cy: cyImg + oy, pxPerMm, x: X, y: Y, z: Z, normal, fitError, palmPx };
}

/** Exponential smoothing of poses so the item doesn't jitter. alpha 0..1 (1 = no smoothing). */
export function smoothPose(prev, next, alpha = 0.45) {
  if (!prev) return next;
  if (!next) return prev;
  const mix = (a, b) => a + (b - a) * alpha;
  const mixV = (a, b) => [mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2])];
  // big jumps (hand swapped, re-detected) snap instead of sliding
  if (Math.hypot(next.cx - prev.cx, next.cy - prev.cy) > next.palmPx * 2.5) return next;
  // if an axis flipped sign, flip it back before mixing
  const align = (p, n) => (dot(p, n) < 0 ? scale(n, -1) : n);
  let y = norm(mixV(prev.y, align(prev.y, next.y)));
  let x = mixV(prev.x, align(prev.x, next.x));
  x = norm(sub(x, scale(y, dot(x, y))));
  const z = cross(x, y);
  const normal = z[2] >= 0 ? z : scale(z, -1);
  return {
    ...next, cx: mix(prev.cx, next.cx), cy: mix(prev.cy, next.cy),
    pxPerMm: Math.exp(mix(Math.log(prev.pxPerMm), Math.log(next.pxPerMm))), x, y, z, normal,
  };
}

/** Where an object-fit:cover video is drawn inside a container. */
export function coverRect(vw, vh, cw, ch) {
  const k = Math.max(cw / vw, ch / vh);
  const W = vw * k, H = vh * k;
  return { W, H, ox: (cw - W) / 2, oy: (ch - H) / 2 };
}

/** Pick the hand to use: the biggest palm on screen (closest to the camera). */
export function pickHand(result) {
  const lms = result?.landmarks || [];
  if (!lms.length) return -1;
  let best = -1, bestSize = 0;
  lms.forEach((lm, i) => {
    const s = Math.hypot(lm[9].x - lm[0].x, lm[9].y - lm[0].y) + Math.hypot(lm[5].x - lm[17].x, lm[5].y - lm[17].y);
    if (s > bestSize) { bestSize = s; best = i; }
  });
  return best;
}
