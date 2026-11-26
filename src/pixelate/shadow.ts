/**
 * The subject's drop shadow: its shape (with the line around it, if there is one), moved, softened and made as dark
 * as asked, at the art's size. quantize darkens the background by it.
 */
import type { Settings } from './settings';

/** Shadow directions, clockwise from right: what the editor offers, as steps across and down */
export const SHADOW_DIRECTIONS: { label: string; x: number; y: number }[] = [
  { label: 'Right', x: 1, y: 0 },
  { label: 'Down and right', x: 1, y: 1 },
  { label: 'Down', x: 0, y: 1 },
  { label: 'Down and left', x: -1, y: 1 },
  { label: 'Left', x: -1, y: 0 },
  { label: 'Up and left', x: -1, y: -1 },
  { label: 'Up', x: 0, y: -1 },
  { label: 'Up and right', x: 1, y: -1 },
];

/** Whether the background `fill` is one a shadow falls on (one that replaces the photo's background) */
export const takesShadow = (fill: Settings['background']['fill']) => fill !== 'keep' && fill !== 'fade';

/**
 * How dark the shadow is at each pixel, 0–1 (`strength` at most): `shape` (how much of each pixel the subject covers,
 * see coverFor) moved `distance` pixels in `direction`, blurred `softness` pixels. Past the art's edges the shape
 * carries on as it is at the edge, so a subject cut off by the frame still casts a shadow along it.
 */
export function shadowOf(shape: Float32Array, w: number, h: number, bg: Settings['background']): Float32Array {
  const dir = SHADOW_DIRECTIONS[bg.shadowDirection] ?? SHADOW_DIRECTIONS[1];
  // Diagonals as far as straight ones
  const len = Math.hypot(dir.x, dir.y);
  const dx = Math.round((dir.x / len) * bg.shadowDistance);
  const dy = Math.round((dir.y / len) * bg.shadowDistance);
  let out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(h - 1, Math.max(0, y - dy));
    for (let x = 0; x < w; x++) out[y * w + x] = shape[sy * w + Math.min(w - 1, Math.max(0, x - dx))];
  }
  if (bg.shadowSoftness > 0) out = blur(out, w, h, bg.shadowSoftness);
  for (let p = 0; p < w * h; p++) out[p] *= bg.shadowStrength;
  return out;
}

/** A Gaussian blur of a w × h field, `sigma` pixels, the edges carried on outward */
function blur(f: Float32Array, w: number, h: number, sigma: number) {
  const r = Math.ceil(sigma * 2.5);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b);
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) v += k[i + r] * f[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = v;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) v += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = v;
    }
  return out;
}
