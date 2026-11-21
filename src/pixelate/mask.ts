/**
 * The background mask (see BackgroundMask) at the size being worked on: which pixels of the crop are background,
 * with hard edges, and the subject's colors carried out into the background so blurring doesn't pull the old
 * background's colors into the subject's edges.
 */
import type { BackgroundMask, Settings } from './settings';

/**
 * The mask over the crop, at W × H: each pixel looks at 3 × 3 points across its area and is background if most of
 * them are (2 if most of those are transparent in the file, else 1). Hard edges: nothing is half background.
 */
export function maskFor(mask: BackgroundMask, crop: Settings['crop'], photoW: number, photoH: number, W: number, H: number) {
  const out = new Uint8Array(W * H);
  const sx = mask.w / photoW;
  const sy = mask.h / photoH;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let bg = 0;
      let clear = 0;
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < 3; i++) {
          const mx = Math.min(mask.w - 1, Math.floor((crop.x + ((x + (i + 0.5) / 3) / W) * crop.w) * sx));
          const my = Math.min(mask.h - 1, Math.floor((crop.y + ((y + (j + 0.5) / 3) / H) * crop.h) * sy));
          const v = mask.data[my * mask.w + mx];
          if (v) bg++;
          if (v === 2) clear++;
        }
      if (bg >= 5) out[y * W + x] = clear * 2 > bg ? 2 : 1;
    }
  return clean(out, W, H);
}

/** Single pixels unlike all 4 of their neighbors (a speck of background in the subject, or the other way) follow them */
function clean(m: Uint8Array, W: number, H: number) {
  const out = new Uint8Array(m);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      const self = m[p] > 0;
      const l = m[p - 1] > 0;
      if (self !== l && l === m[p + 1] > 0 && l === m[p - W] > 0 && l === m[p + W] > 0) out[p] = l ? m[p - 1] || m[p + 1] : 0;
    }
  return out;
}

/**
 * Colors the `hidden` pixels (background that won't be shown as it is) from the subject: each pass, every hidden
 * pixel next to a colored one takes the average of its colored neighbors. `passes` should cover how far the blur
 * reaches, so the subject's edges only ever blend with their own colors. Returns which pixels it painted (1).
 */
export function extendInto(px: Uint8ClampedArray, hidden: Uint8Array, W: number, H: number, passes: number): Uint8Array {
  const known = Uint8Array.from(hidden, (v) => (v ? 0 : 1));
  const front: number[] = [];
  for (let pass = 0; pass < passes; pass++) {
    front.length = 0;
    for (let p = 0; p < W * H; p++) {
      if (known[p]) continue;
      const x = p % W;
      if ((x > 0 && known[p - 1]) || (x < W - 1 && known[p + 1]) || (p >= W && known[p - W]) || (p < W * H - W && known[p + W])) front.push(p);
    }
    if (!front.length) break;
    for (const p of front) {
      const x = p % W;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
        if (q < 0 || q >= W * H || !known[q]) continue;
        r += px[q * 4];
        g += px[q * 4 + 1];
        b += px[q * 4 + 2];
        n++;
      }
      px[p * 4] = r / n;
      px[p * 4 + 1] = g / n;
      px[p * 4 + 2] = b / n;
    }
    for (const p of front) known[p] = 2;
  }
  return Uint8Array.from(known, (v) => (v === 2 ? 1 : 0));
}

/** Which mask pixels won't show their own colors: all background, except picked background when fading it */
export const hiddenBy = (m: Uint8Array, fill: Settings['background']['fill']) =>
  Uint8Array.from(m, (v) => (v === 2 || (v === 1 && fill !== 'fade') ? 1 : 0));
