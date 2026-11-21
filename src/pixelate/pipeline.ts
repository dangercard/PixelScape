/**
 * Photo to pixel-art scene, in the browser. A port of vpet's scripts/pixelate-background.mjs (the method its
 * backgrounds are made with), working on RGBA pixels instead of through sharp.
 *
 * Two looks:
 * - bright: made to look like a game scene. Leaf-level detail is smoothed away into big shapes (shrunk and grown
 *   back, then an edge-keeping blur), grey overcast skies turn blue with white clouds, the colors are moved toward a
 *   reference game screenshot's, and the result is a little more saturated. Then a small palette with no dithering,
 *   and stray single pixels cleaned up.
 * - faded: a washed-out photo (less saturation and contrast) in a small palette.
 *
 * Both then go through quantize.ts: the palette, dithering, stray-pixel cleanup and outlines.
 */
import { labToBytes, rgbToLab } from './color';
import { blurTwice } from './blur-pool';
import { extendInto, hiddenBy, maskFor } from './mask';
import { quantize } from './quantize';
import type { Settings } from './settings';

type Px = Uint8ClampedArray;

// ---- Resizing, through a canvas ----

type Source = ImageBitmap | OffscreenCanvas;

function canvasOf(w: number, h: number) {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Draws `src` (or a part of it) at a new size. Big reductions go in halving steps, as one step skips pixels and
 * comes out grainy.
 */
function resize(src: Source, w: number, h: number, part?: Settings['crop']): OffscreenCanvas {
  let from = part ?? { x: 0, y: 0, w: src.width, h: src.height };
  let current: Source = src;
  while (from.w / 2 > w && from.h / 2 > h) {
    const nw = Math.round(from.w / 2);
    const nh = Math.round(from.h / 2);
    const { canvas, ctx } = canvasOf(nw, nh);
    ctx.drawImage(current, from.x, from.y, from.w, from.h, 0, 0, nw, nh);
    current = canvas;
    from = { x: 0, y: 0, w: nw, h: nh };
  }
  const { canvas, ctx } = canvasOf(w, h);
  ctx.drawImage(current, from.x, from.y, from.w, from.h, 0, 0, w, h);
  return canvas;
}

const pixelsOf = (canvas: OffscreenCanvas): Px =>
  canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data;

function canvasFrom(px: Px, w: number, h: number): OffscreenCanvas {
  const { canvas, ctx } = canvasOf(w, h);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  return canvas;
}

// ---- Colors, in CIE Lab ----

/**
 * The colors of the Verdant Hills game screenshot vpet's backgrounds are matched to: the mean and spread of L, a
 * and b, which the bright look moves photos toward
 */
const REFERENCE = { mean: [52.7, -4.8, 6.3], spread: [24, 5.3, 16.6] };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Grey overcast sky turns blue (deeper toward the top), its brightest parts white clouds; the rest is left alone.
 * Only the top `reach` of the picture (0–1) can be sky, so snow and white walls lower down stay as they are;
 * `clouds` (0–1) is how much of the brightest sky stays white. Works on `lab` in place, at `i`.
 */
function blueSky(lab: Float32Array, i: number, down: number, reach: number, clouds: number) {
  const L = lab[i];
  const a = lab[i + 1];
  const b = lab[i + 2];
  // How sky-like: bright, grey, and high enough up (fading out over the last 15% of the reach)
  const sky = clamp01((L - 62) / 10) * clamp01((18 - Math.sqrt(a * a + b * b)) / 8) * clamp01((reach - down) / 0.15);
  if (sky <= 0) return;
  const cloud = clamp01((L - (96 - 20 * clouds)) / 8);
  const tL = (62 + 14 * down + (L - 75) * 0.3) * (1 - cloud) + Math.min(100, L + 4) * cloud;
  const ta = -4 * (1 - cloud) - cloud;
  const tb = (-32 + 18 * down) * (1 - cloud) - 4 * cloud;
  lab[i] = L + (tL - L) * sky;
  lab[i + 1] = a + (ta - a) * sky;
  lab[i + 2] = b + (tb - b) * sky;
}

/**
 * Every color step after the blur, in one trip through Lab: the sky (bright look, if on), moving the colors' mean
 * and spread toward the reference's by `match` (Reinhard's color transfer), then saturation, contrast (around the
 * middle grey), brightness, and `shadows` as a curve on lightness. The mean and spread leave out `painted` pixels
 * (background given the subject's colors), so they're the photo's own, and the subject comes out the same color
 * whatever the background becomes. A faded background (1 in `mask`) is washed out.
 */
function colorSteps(px: Px, w: number, h: number, s: Settings, bright: boolean, mask: Uint8Array | null, painted: Uint8Array | null): Px {
  const n = w * h;
  const lab = new Float32Array(n * 3);
  const sky = bright && s.sky;
  const match = bright ? s.match : 0;
  const sum = [0, 0, 0];
  const sq = [0, 0, 0];
  let counted = 0;
  for (let y = 0; y < h; y++) {
    const down = y / h;
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 3;
      const [L, a, b] = rgbToLab(px[p * 4], px[p * 4 + 1], px[p * 4 + 2]);
      lab[i] = L;
      lab[i + 1] = a;
      lab[i + 2] = b;
      if (sky) blueSky(lab, i, down, s.skyReach, s.clouds);
      if (match > 0 && !painted?.[p]) {
        counted++;
        for (let k = 0; k < 3; k++) {
          sum[k] += lab[i + k];
          sq[k] += lab[i + k] * lab[i + k];
        }
      }
    }
  }
  // The transfer as v → v·scale + shift for each of L, a, b
  const scale = [1, 1, 1];
  const shift = [0, 0, 0];
  if (match > 0)
    for (let k = 0; k < 3; k++) {
      const mean = sum[k] / counted;
      const spread = Math.sqrt(Math.max(0, sq[k] / counted - mean * mean)) || 1;
      scale[k] = 1 + (REFERENCE.spread[k] / spread - 1) * match;
      shift[k] = (REFERENCE.mean[k] - mean * (REFERENCE.spread[k] / spread)) * match;
    }
  const shadows = bright ? s.shadows : 1;
  const fade = mask && s.background.fill === 'fade';
  const out = new Uint8ClampedArray(px);
  for (let p = 0; p < n; p++) {
    const i = p * 3;
    const L = lab[i] * scale[0] + shift[0];
    let a = lab[i + 1] * scale[1] + shift[1];
    let b = lab[i + 2] * scale[2] + shift[2];
    const curved = shadows === 1 ? Math.max(0, L) : 100 * (Math.max(0, L) / 100) ** shadows;
    let graded = Math.max(0, Math.min(100, (curved - 50) * s.contrast + 50) * s.brightness);
    a *= s.saturation;
    b *= s.saturation;
    if (fade && mask[p] === 1) {
      // Washed out: lighter, with less contrast and little color
      graded = 55 + graded * 0.45;
      a *= 0.3;
      b *= 0.3;
    }
    labToBytes(graded, a, b, out, p * 4);
  }
  return out;
}

/** Narrates what's being done, for the progress line */
export type Progress = (step: string) => void;

/**
 * What the last conversion made before the palette, so the next one can skip what hasn't changed: `base` is the
 * photo's crop at the working size (for the bright look smoothed and blurred, the slow part), `colored` that with
 * the color steps done, at the final size. Changing only the palette, dithering or outlines reuses both; changing
 * only colors reuses `base`.
 */
/** Each stage's background mask goes with it (at that stage's size): see mask.ts */
const memo: {
  base?: { key: string; px: Px; mask: Uint8Array | null; painted: Uint8Array | null };
  colored?: { key: string; px: Px; mask: Uint8Array | null };
} = {};

/** A new photo: nothing made from the last one can be reused */
export function forgetPhoto() {
  memo.base = memo.colored = undefined;
}

/** The whole conversion: the photo in, the pixel art's RGBA pixels (width × height) and its palette out */
export async function pixelate(photo: ImageBitmap, s: Settings, progress: Progress = () => {}) {
  const { width, height } = s;
  const bright = s.look === 'bright';
  // The bright look works at twice the size, then shrinks it
  const w = bright ? width * 2 : width;
  const h = bright ? height * 2 : height;

  const bg = s.background;
  // What the background changes before the palette: which pixels it covers, and whether it's faded or hidden
  const maskKey = bg.mask && [bg.mask.id, bg.fill === 'fade'];
  const baseKey = JSON.stringify([s.look, width, height, s.crop, bright && s.smoothing, maskKey]);
  if (memo.base?.key !== baseKey) {
    progress('Shrinking');
    let px: Px;
    let painted: Uint8Array | null = null;
    const mask = bg.mask && maskFor(bg.mask, s.crop, photo.width, photo.height, w, h);
    if (!bright) {
      const hidden = bg.mask && hiddenBy(maskFor(bg.mask, s.crop, photo.width, photo.height, w * 2, h * 2), bg.fill);
      if (hidden?.includes(1)) {
        // Shrunk straight to size, the subject's edge pixels would blend in the old background's colors: at twice
        // the size, the background takes the subject's colors first, then the shrink blends only those
        const big = pixelsOf(resize(photo, w * 2, h * 2, s.crop));
        extendInto(big, hidden, w * 2, h * 2, 4);
        px = pixelsOf(resize(canvasFrom(big, w * 2, h * 2), w, h));
      } else px = pixelsOf(resize(photo, w, h, s.crop));
    } else {
      let base = resize(photo, w, h, s.crop);
      // Background that won't be shown takes the subject's colors first, as far as smoothing and the blur reach,
      // so they don't pull its colors into the subject's edges
      const hidden = mask && hiddenBy(mask, bg.fill);
      if (hidden?.includes(1)) {
        const filled = pixelsOf(base);
        painted = extendInto(filled, hidden, w, h, Math.ceil(s.smoothing * 2) + 10);
        base = canvasFrom(filled, w, h);
      }
      // Shrinking and growing back drops the leaf-level detail; the blur then smooths what's left into shapes
      progress('Smoothing away detail');
      const small = s.smoothing > 1 ? resize(base, Math.max(1, Math.round(w / s.smoothing)), Math.max(1, Math.round(h / s.smoothing))) : base;
      px = pixelsOf(s.smoothing > 1 ? resize(small, w, h) : base);
      px = await blurTwice(px, w, h);
    }
    memo.base = { key: baseKey, px, mask, painted };
    memo.colored = undefined;
  }

  const colorKey = JSON.stringify([
    baseKey,
    s.saturation,
    s.contrast,
    s.brightness,
    bright && [s.sky, s.skyReach, s.clouds, s.match, s.shadows],
  ]);
  if (memo.colored?.key !== colorKey) {
    progress(bright && s.sky ? 'Painting the sky and colors' : 'Grading colors');
    let px = colorSteps(memo.base.px, w, h, s, bright, memo.base.mask, memo.base.painted);
    if (bright) px = pixelsOf(resize(canvasFrom(px, w, h), width, height));
    const mask = bright ? bg.mask && maskFor(bg.mask, s.crop, photo.width, photo.height, width, height) : memo.base.mask;
    memo.colored = { key: colorKey, px, mask };
  }

  return quantize(memo.colored.px, width, height, s, progress, memo.colored.mask);
}
