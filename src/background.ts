/**
 * Working out which of the photo's pixels are background, on the page (so the photo shows it as you pick). The
 * photo is looked at on a copy at most ANALYSIS_SIDE pixels a side: areas already transparent in the file count as
 * background, and clicking a spot adds every pixel joined to it, through pixels of about the same color (a magic
 * wand that also follows gradual changes, like a sky's). The mask goes to the converter with the settings (see BackgroundMask).
 */
import { rgbToLab } from './pixelate/color';
import type { BackgroundMask } from './pixelate/settings';

const ANALYSIS_SIDE = 2048;

export interface Analysis {
  w: number;
  h: number;
  px: Uint8ClampedArray;
  /** Whether any part of the file is transparent */
  hasAlpha: boolean;
  /** Each pixel's Lab color, worked out the first time something is picked */
  lab?: Float32Array;
  /** The same, lightly smoothed */
  smooth?: Float32Array;
}

/** A spot clicked on the photo, 0–1 across and down */
export interface Seed {
  x: number;
  y: number;
}

export function analyse(bitmap: ImageBitmap): Analysis {
  const scale = Math.min(1, ANALYSIS_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  let hasAlpha = false;
  for (let i = 3; i < px.length; i += 4)
    if (px[i] < 128) {
      hasAlpha = true;
      break;
    }
  return { w, h, px, hasAlpha };
}

function labOf(an: Analysis): { lab: Float32Array; smooth: Float32Array } {
  if (an.lab && an.smooth) return { lab: an.lab, smooth: an.smooth };
  const { w, h } = an;
  const n = w * h;
  const raw = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) {
    const [L, a, b] = rgbToLab(an.px[p * 4], an.px[p * 4 + 1], an.px[p * 4 + 2]);
    raw[p * 3] = L;
    raw[p * 3 + 1] = a;
    raw[p * 3 + 2] = b;
  }
  // A 3 × 3 average, across then down
  const across = new Float32Array(n * 3);
  const smooth = new Float32Array(n * 3);
  for (const [from, to, step, size] of [[raw, across, 3, w], [across, smooth, w * 3, h]] as const)
    for (let p = 0; p < n; p++) {
      const at = step === 3 ? p % w : Math.floor(p / w);
      for (let k = 0; k < 3; k++) {
        const i = p * 3 + k;
        let sum = from[i];
        let count = 1;
        if (at > 0) {
          sum += from[i - step];
          count++;
        }
        if (at < size - 1) {
          sum += from[i + step];
          count++;
        }
        to[i] = sum / count;
      }
    }
  an.lab = raw;
  an.smooth = smooth;
  return { lab: raw, smooth };
}

/**
 * Bits of not-background smaller than `minArea` pixels, wholly surrounded by background, become background: specks
 * a pick left behind (noise just past the tolerance), not part of the subject
 */
function fillSpecks(mask: Uint8Array, w: number, h: number, minArea: number) {
  const n = w * h;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (mask[start] || seen[start]) continue;
    let head = 0;
    let tail = 0;
    seen[start] = 1;
    queue[tail++] = start;
    let touchesEdge = false;
    while (head < tail) {
      const q = queue[head++];
      const x = q % w;
      if (x === 0 || x === w - 1 || q < w || q >= n - w) touchesEdge = true;
      for (const r of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q >= w ? q - w : -1, q < n - w ? q + w : -1])
        if (r >= 0 && !mask[r] && !seen[r]) {
          seen[r] = 1;
          queue[tail++] = r;
        }
    }
    // The flood's queue holds the bit's pixels
    if (tail < minArea && !touchesEdge) for (let i = 0; i < tail; i++) mask[queue[i]] = 1;
  }
}

/** Each mask made gets a new id, so the converter knows when it changed */
let lastId = 0;

/**
 * The mask: 2 where the file is transparent, 1 where a seed's flood reaches (every pixel joined to the seed through
 * pixels within `tolerance` of the seed's color, as Lab distance), 0 elsewhere. Null if nothing is background.
 */
export function backgroundMask(an: Analysis, seeds: Seed[], tolerance: number): BackgroundMask | null {
  const { w, h, px } = an;
  const n = w * h;
  const mask = new Uint8Array(n);
  let any = false;
  if (an.hasAlpha)
    for (let p = 0; p < n; p++)
      if (px[p * 4 + 3] < 128) {
        mask[p] = 2;
        any = true;
      }
  if (seeds.length) {
    const { lab, smooth } = labOf(an);
    const queue = new Int32Array(n);
    for (const seed of seeds) {
      const sx = Math.min(w - 1, Math.max(0, Math.floor(seed.x * w)));
      const sy = Math.min(h - 1, Math.max(0, Math.floor(seed.y * h)));
      // The seed's color: the average of the 5 × 5 around it (a single pixel can be noise)
      let L = 0;
      let A = 0;
      let B = 0;
      let count = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const x = sx + dx;
          const y = sy + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const q = y * w + x;
          if (px[q * 4 + 3] < 128) continue;
          L += lab[q * 3];
          A += lab[q * 3 + 1];
          B += lab[q * 3 + 2];
          count++;
        }
      if (!count) continue;
      L /= count;
      A /= count;
      B /= count;
      const tol2 = tolerance * tolerance;
      // Near enough: its own color or its smoothed one (smoothed, photo noise doesn't break up the pick; its own, the
      // pixels right at the subject's edge, whose smoothed colors take in some of the subject's, still count)
      const near = (q: number) =>
        px[q * 4 + 3] >= 128 &&
        ((lab[q * 3] - L) ** 2 + (lab[q * 3 + 1] - A) ** 2 + (lab[q * 3 + 2] - B) ** 2 <= tol2 ||
          (smooth[q * 3] - L) ** 2 + (smooth[q * 3 + 1] - A) ** 2 + (smooth[q * 3 + 2] - B) ** 2 <= tol2);
      // Or following a gradient (a sky going from deep to pale): a pixel within 1 (Lab, smoothed) of the one the pick
      // spread from, as long as it hasn't drifted past 3 tolerances from the clicked color. Skies change far less than
      // that from one pixel to the next, and even blurred edges far more, so the pick follows the one and stops at the
      // other. (A step that grew with the tolerance followed blurred edges into the subject; 1 didn't, on test photos.)
      // Right beside the subject a pixel's smoothed color takes in some of the subject's, so there its own color
      // counts too, within 3 (else a 1-pixel ring of background is left around the subject); a pixel taken that way
      // doesn't spread the pick further, so it can't creep up a blurred edge into the subject.
      const step2 = 1;
      const edgeStep2 = 9;
      const drift2 = (tolerance * 3) ** 2;
      /** 2: follows, and spreads on; 1: an edge pixel, taken but not spread from; 0: no */
      const follows = (q: number, from: number) => {
        if (px[q * 4 + 3] < 128) return 0;
        if ((smooth[q * 3] - L) ** 2 + (smooth[q * 3 + 1] - A) ** 2 + (smooth[q * 3 + 2] - B) ** 2 > drift2) return 0;
        const f0 = smooth[from * 3];
        const f1 = smooth[from * 3 + 1];
        const f2 = smooth[from * 3 + 2];
        if ((smooth[q * 3] - f0) ** 2 + (smooth[q * 3 + 1] - f1) ** 2 + (smooth[q * 3 + 2] - f2) ** 2 <= step2) return 2;
        return (lab[q * 3] - f0) ** 2 + (lab[q * 3 + 1] - f1) ** 2 + (lab[q * 3 + 2] - f2) ** 2 <= edgeStep2 ? 1 : 0;
      };
      const start = sy * w + sx;
      if (mask[start] || !near(start)) continue;
      let head = 0;
      let tail = 0;
      const visit = (q: number, from: number) => {
        if (mask[q]) return;
        const how = near(q) ? 2 : follows(q, from);
        if (!how) return;
        mask[q] = 1;
        if (how === 2) queue[tail++] = q;
      };
      mask[start] = 1;
      queue[tail++] = start;
      while (head < tail) {
        const q = queue[head++];
        const x = q % w;
        if (x > 0) visit(q - 1, q);
        if (x < w - 1) visit(q + 1, q);
        if (q >= w) visit(q - w, q);
        if (q < n - w) visit(q + w, q);
      }
      any = true;
    }
    if (any) fillSpecks(mask, w, h, Math.max(16, Math.round(n * 0.0005)));
  }
  return any ? { id: ++lastId, w, h, data: mask } : null;
}
