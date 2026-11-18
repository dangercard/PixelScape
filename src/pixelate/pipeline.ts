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
 */
import { applyPaletteSync, buildPaletteSync, utils } from 'image-q';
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

const toLinear = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
const fInv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => toLinear(i));

type Lab = [number, number, number];

function rgbToLab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [LINEAR[r], LINEAR[g], LINEAR[b]];
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
  const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function labToRgb(L: number, a: number, b: number): Lab {
  const fy = (L + 16) / 116;
  const x = fInv(fy + a / 500) * 0.95047;
  const y = fInv(fy);
  const z = fInv(fy - b / 200) * 1.08883;
  return [
    toSrgb(x * 3.2406 - y * 1.5372 - z * 0.4986),
    toSrgb(-x * 0.9689 + y * 1.8758 + z * 0.0415),
    toSrgb(x * 0.0557 - y * 0.204 + z * 1.057),
  ];
}

/** Runs `fn` on every pixel's Lab color (with its row, 0–1 down the image) and writes back what it returns */
function mapLab(px: Px, w: number, h: number, fn: (lab: Lab, down: number) => Lab | null): Px {
  const out = new Uint8ClampedArray(px);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lab = fn(rgbToLab(px[i], px[i + 1], px[i + 2]), y / h);
      if (lab) [out[i], out[i + 1], out[i + 2]] = labToRgb(...lab);
    }
  return out;
}

/**
 * The colors of the Verdant Hills game screenshot vpet's backgrounds are matched to: the mean and spread of L, a
 * and b, which the bright look moves photos toward
 */
const REFERENCE = { mean: [52.7, -4.8, 6.3], spread: [24, 5.3, 16.6] };

/** Moves the colors' mean and spread toward the reference's, by `amount` (Reinhard's color transfer) */
function transferColors(px: Px, w: number, h: number, amount: number): Px {
  if (amount <= 0) return px;
  const n = w * h;
  const sum = [0, 0, 0];
  const sq = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    const lab = rgbToLab(px[i], px[i + 1], px[i + 2]);
    for (let k = 0; k < 3; k++) {
      sum[k] += lab[k];
      sq[k] += lab[k] * lab[k];
    }
  }
  const mean = sum.map((s) => s / n);
  const spread = sq.map((s, k) => Math.sqrt(Math.max(0, s / n - mean[k] ** 2)) || 1);
  return mapLab(
    px,
    w,
    h,
    (lab) =>
      lab.map(
        (v, k) => v + ((v - mean[k]) * (REFERENCE.spread[k] / spread[k]) + REFERENCE.mean[k] - v) * amount,
      ) as Lab,
  );
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Grey overcast sky turns blue (deeper toward the top), its brightest parts white clouds; the rest is left alone */
const blueSky = (px: Px, w: number, h: number) =>
  mapLab(px, w, h, ([L, a, b], down) => {
    // How sky-like: bright and grey
    const sky = clamp01((L - 62) / 10) * clamp01((18 - Math.hypot(a, b)) / 8);
    if (sky <= 0) return null;
    const cloud = clamp01((L - 86) / 8);
    const blue = [62 + 14 * down + (L - 75) * 0.3, -4, -32 + 18 * down];
    const white = [Math.min(100, L + 4), -1, -4];
    const target = blue.map((v, k) => v * (1 - cloud) + white[k] * cloud);
    return [L, a, b].map((v, k) => v + (target[k] - v) * sky) as Lab;
  });

/** Saturation, contrast (around the middle grey), brightness, and `shadows` as a curve on lightness */
const grade = (px: Px, w: number, h: number, s: Pick<Settings, 'saturation' | 'contrast' | 'brightness'>, shadows = 1) =>
  mapLab(px, w, h, ([L, a, b]) => {
    const curved = 100 * (Math.max(0, L) / 100) ** shadows;
    return [Math.max(0, Math.min(100, (curved - 50) * s.contrast + 50) * s.brightness), a * s.saturation, b * s.saturation];
  });

/** Blurs within areas of like color but not across edges between them (a bilateral filter) */
function keepEdgesBlur(px: Px, w: number, h: number, radius = 4, spatial = 3, range = 22): Px {
  const out = new Uint8ClampedArray(px);
  const kernel: [number, number, number][] = [];
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++)
      kernel.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * spatial * spatial))]);
  // The color-difference weight, looked up by squared distance (0 to 3 × 255²) instead of an exp per tap
  const rangeDiv = 2 * range * range;
  const RANGE = new Float32Array(3 * 255 * 255 + 1);
  for (let d = 0; d < RANGE.length; d++) RANGE[d] = Math.exp(-d / rangeDiv);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = 0,
        g = 0,
        b = 0,
        total = 0;
      for (const [dx, dy, near] of kernel) {
        const j = (Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))) * 4;
        const diff = (px[j] - px[i]) ** 2 + (px[j + 1] - px[i + 1]) ** 2 + (px[j + 2] - px[i + 2]) ** 2;
        const weight = near * RANGE[diff];
        r += px[j] * weight;
        g += px[j + 1] * weight;
        b += px[j + 2] * weight;
        total += weight;
      }
      out[i] = r / total;
      out[i + 1] = g / total;
      out[i + 2] = b / total;
    }
  return out;
}

/** A pixel unlike all but one of its neighbors takes their most common color (clears single-pixel speckle) */
function despeckle(px: Px, w: number, h: number): Px {
  const out = new Uint8ClampedArray(px);
  const key = (i: number) => (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
  const counts = new Map<number, number>();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const self = key(i);
      counts.clear();
      let same = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const k = key(((y + dy) * w + x + dx) * 4);
          if (k === self) same++;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
      if (same > 1) continue;
      let common = self;
      let most = 0;
      for (const [k, c] of counts) if (c > most) [common, most] = [k, c];
      [out[i], out[i + 1], out[i + 2]] = [common >> 16, (common >> 8) & 255, common & 255];
    }
  return out;
}

/** Narrates what's being done, for the progress line */
export type Progress = (step: string) => void;

/** The whole conversion: the photo in, the pixel art's RGBA pixels (width × height) and its palette out */
export function pixelate(photo: ImageBitmap, s: Settings, progress: Progress = () => {}) {
  const { width, height } = s;
  let px: Px;
  if (s.look === 'faded') {
    progress('Shrinking');
    px = pixelsOf(resize(photo, width, height, s.crop));
    progress('Grading colors');
    px = grade(px, width, height, s);
  } else {
    // The bright look works at twice the size, then shrinks it
    const w = width * 2;
    const h = height * 2;
    progress('Shrinking');
    const base = resize(photo, w, h, s.crop);
    // Shrinking and growing back drops the leaf-level detail; the blur then smooths what's left into shapes
    progress('Smoothing away detail');
    const small = s.smoothing > 1 ? resize(base, Math.max(1, Math.round(w / s.smoothing)), Math.max(1, Math.round(h / s.smoothing))) : base;
    px = pixelsOf(s.smoothing > 1 ? resize(small, w, h) : base);
    px = keepEdgesBlur(keepEdgesBlur(px, w, h), w, h);
    if (s.sky) {
      progress('Painting the sky');
      px = blueSky(px, w, h);
    }
    progress('Matching colors');
    px = transferColors(px, w, h, s.match);
    px = grade(px, w, h, s, s.shadows);
    px = pixelsOf(resize(canvasFrom(px, w, h), width, height));
  }

  progress('Choosing the palette');
  const container = utils.PointContainer.fromUint8Array(px, width, height);
  const palette = buildPaletteSync([container], { colors: s.colors, paletteQuantization: 'wuquant' });
  // nearest = no dithering
  let out: Px = new Uint8ClampedArray(applyPaletteSync(container, palette, { imageQuantization: 'nearest' }).toUint8Array());
  if (s.despeckle) out = despeckle(despeckle(out, width, height), width, height);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;

  const colors = new Set<number>();
  for (let i = 0; i < out.length; i += 4) colors.add((out[i] << 16) | (out[i + 1] << 8) | out[i + 2]);
  return { pixels: out, palette: [...colors] };
}
