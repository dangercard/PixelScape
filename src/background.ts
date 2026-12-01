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

/**
 * Works out the colors picking needs ahead of time (see labOf), so the first hover or click doesn't wait for them:
 * for when picking is about to start
 */
export const prepareForPicking = (an: Analysis) => void labOf(an);

function labOf(an: Analysis): { lab: Float32Array; smooth: Float32Array } {
  if (an.lab && an.smooth) return { lab: an.lab, smooth: an.smooth };
  const { w, h, px } = an;
  const n = w * h;
  const raw = new Float32Array(n * 3);
  // Each color worked out once: a photo has far fewer colors than pixels (a 3-megapixel one, about 250,000)
  const known = new Map<number, number>();
  const colors: number[] = [];
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    const key = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2];
    let k = known.get(key);
    if (k === undefined) {
      k = colors.length;
      colors.push(...rgbToLab(px[o], px[o + 1], px[o + 2]));
      known.set(key, k);
    }
    raw[p * 3] = colors[k];
    raw[p * 3 + 1] = colors[k + 1];
    raw[p * 3 + 2] = colors[k + 2];
  }
  // A 3 × 3 average, across then down: each value with the one either side of it, where there is one
  const across = new Float32Array(n * 3);
  const smooth = new Float32Array(n * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      for (let k = i; k < i + 3; k++) {
        let sum = raw[k];
        let count = 1;
        if (x > 0) {
          sum += raw[k - 3];
          count++;
        }
        if (x < w - 1) {
          sum += raw[k + 3];
          count++;
        }
        across[k] = sum / count;
      }
    }
  const row = w * 3;
  for (let y = 0; y < h; y++)
    for (let i = y * row; i < (y + 1) * row; i++) {
      let sum = across[i];
      let count = 1;
      if (y > 0) {
        sum += across[i - row];
        count++;
      }
      if (y < h - 1) {
        sum += across[i + row];
        count++;
      }
      smooth[i] = sum / count;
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

/**
 * The furthest (Lab) a pick may drift from the clicked color by following a gradual change. Three tolerances is
 * what low tolerances need (a wall's shading, wood grain), but at higher ones it reaches the subject: at 15 (the
 * default then), a pick of a pale sheet followed an out-of-focus edge into the skin beside it (about 30 away). 22
 * still takes a whole sky from one click.
 */
const MAX_DRIFT = 22;

/**
 * Edges stop a pick. Tolerance alone compares a pixel only to the clicked color, so at 15 a pick on a grey wall walked
 * on into a grey sweater's lighter parts, and on a table into a robot's grey joints. So a pixel that's only roughly
 * the clicked color (more than SURE_COLOR from it, Lab) is only picked from a neighbor that looks almost the same
 * (within EDGE_STEP, smoothed): a wall's texture and a photo's noise change by less than that from one pixel to the
 * next, an edge between things by more. A pixel nearly the clicked color is picked whatever is beside it, so wall
 * between strands of hair still is. On the examples, a click at 15 took 70–85% less of the subject, and 1–2% less of
 * the background; picks at tolerances up to SURE_COLOR are as before.
 */
const EDGE_STEP = 1.5;
const SURE_COLOR = 8;

/**
 * One seed's pick, marked 1 in `mask`: every pixel joined to it through pixels within `tolerance` of its color (Lab
 * distance), or following a gradual change. False if it picked nothing (its spot was picked already, or is
 * transparent). `queue` is working space, `w * h` long.
 */
function flood(an: Analysis, seed: Seed, tolerance: number, mask: Uint8Array, queue: Int32Array): boolean {
  const { w, h, px } = an;
  const n = w * h;
  const { lab, smooth } = labOf(an);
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
  if (!count) return false;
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
  // spread from, as long as it hasn't drifted past 3 tolerances from the clicked color, and never past MAX_DRIFT.
  // Skies change far less than that from one pixel to the next, and even blurred edges far more, so the pick follows
  // the one and stops at the other. (A step that grew with the tolerance followed blurred edges into the subject; 1
  // didn't, on test photos.)
  // Right beside the subject a pixel's smoothed color takes in some of the subject's, so there its own color
  // counts too, within 3 (else a 1-pixel ring of background is left around the subject); a pixel taken that way
  // doesn't spread the pick further, so it can't creep up a blurred edge into the subject.
  const step2 = 1;
  const edgeStep2 = 9;
  const drift2 = Math.min(tolerance * 3, MAX_DRIFT) ** 2;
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
  if (mask[start] || !near(start)) return false;
  let head = 0;
  let tail = 0;
  // Past SURE_COLOR, only across no edge (see EDGE_STEP)
  const edge2 = EDGE_STEP * EDGE_STEP;
  const sure2 = Math.min(tolerance, SURE_COLOR) ** 2;
  const smoothStep = (q: number, from: number) =>
    (smooth[q * 3] - smooth[from * 3]) ** 2 + (smooth[q * 3 + 1] - smooth[from * 3 + 1]) ** 2 + (smooth[q * 3 + 2] - smooth[from * 3 + 2]) ** 2;
  const sure = (q: number) =>
    (lab[q * 3] - L) ** 2 + (lab[q * 3 + 1] - A) ** 2 + (lab[q * 3 + 2] - B) ** 2 <= sure2 ||
    (smooth[q * 3] - L) ** 2 + (smooth[q * 3 + 1] - A) ** 2 + (smooth[q * 3 + 2] - B) ** 2 <= sure2;
  const visit = (q: number, from: number) => {
    if (mask[q]) return;
    const how = near(q) && (sure(q) || smoothStep(q, from) <= edge2) ? 2 : follows(q, from);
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
  return true;
}

/**
 * How many pixels deep the edge snap reaches into what the picks left, and from how far it takes the subject's color
 * (past the blend: a photo's edges blend over a few pixels, more where hair or fur is thin against the background)
 */
const SNAP_STEPS = 6;
const SNAP_NEAR = 3;
const SNAP_FAR = 5;

/**
 * Closes the gap a pick leaves at the subject's edge. A photo blends background and subject over a few pixels there,
 * and those in-between pixels are too far from the clicked color to be picked; so, a pixel deep at a time, each
 * pixel left beside the pick goes to the background if its color is nearer the background's beside it than the
 * subject's (the unpicked pixels a few away, past its own blend). A pixel that looks like the subject stays, so this
 * doesn't creep into it.
 */
function snapEdges(an: Analysis, mask: Uint8Array) {
  const { w, h, px } = an;
  const n = w * h;
  const { lab } = labOf(an);
  const seen = new Uint8Array(n);
  /** An unpicked, not-transparent pixel beside the pick, not looked at yet this step */
  const beside = (p: number) => !mask[p] && !seen[p] && px[p * 4 + 3] >= 128;
  // The first step looks at every pixel beside the pick; each next one only beside what the last one took
  let edge: number[] = [];
  for (let p = 0; p < n; p++) {
    if (mask[p] !== 1) continue;
    const x = p % w;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
      if (q >= 0 && q < n && beside(q)) {
        seen[q] = 1;
        edge.push(q);
      }
  }
  for (let step = 0; step < SNAP_STEPS && edge.length; step++) {
    const take: number[] = [];
    for (const p of edge) {
      const x = p % w;
      const y = (p - x) / w;
      // The picked pixels around it, and the unpicked ones SNAP_NEAR to SNAP_FAR away: every other one, enough for
      // an average and a quarter of the work
      let bL = 0, bA = 0, bB = 0, bN = 0, sL = 0, sA = 0, sB = 0, sN = 0;
      for (let dy = -SNAP_FAR; dy <= SNAP_FAR; dy += 2) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -SNAP_FAR; dx <= SNAP_FAR; dx += 2) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] === 1) {
            bL += lab[q * 3];
            bA += lab[q * 3 + 1];
            bB += lab[q * 3 + 2];
            bN++;
          } else if (!mask[q] && Math.max(Math.abs(dx), Math.abs(dy)) >= SNAP_NEAR && px[q * 4 + 3] >= 128) {
            sL += lab[q * 3];
            sA += lab[q * 3 + 1];
            sB += lab[q * 3 + 2];
            sN++;
          }
        }
      }
      // Nothing unpicked around it: a pixel the picks all but surrounded
      if (!sN) {
        take.push(p);
        continue;
      }
      if (!bN) continue;
      const [L, A, B] = [lab[p * 3], lab[p * 3 + 1], lab[p * 3 + 2]];
      const toBg = (L - bL / bN) ** 2 + (A - bA / bN) ** 2 + (B - bB / bN) ** 2;
      const toSubject = (L - sL / sN) ** 2 + (A - sA / sN) ** 2 + (B - sB / sN) ** 2;
      if (toBg < toSubject) take.push(p);
    }
    // Taken all at once, so the order they were looked at in doesn't matter; then what's beside them is next
    for (const p of take) mask[p] = 1;
    seen.fill(0);
    edge = [];
    for (const p of take) {
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
        if (q >= 0 && q < n && beside(q)) {
          seen[q] = 1;
          edge.push(q);
        }
    }
  }
}

/** Each mask made gets a new id, so the converter knows when it changed */
let lastId = 0;

/**
 * The first part of a mask: 2 where the file is transparent, 1 where a seed's pick reaches (see flood), each seed in
 * turn. Whether any seed picked anything.
 */
function floods(an: Analysis, seeds: Seed[], tolerance: number, queue: Int32Array) {
  const { w, h, px } = an;
  const n = w * h;
  const mask = new Uint8Array(n);
  if (an.hasAlpha)
    for (let p = 0; p < n; p++) if (px[p * 4 + 3] < 128) mask[p] = 2;
  let picked = false;
  for (const seed of seeds) picked = flood(an, seed, tolerance, mask, queue) || picked;
  return { mask, picked };
}

/** The rest, on everything picked together: the edge snapped to the subject's (see snapEdges) and specks filled in */
function finish(an: Analysis, mask: Uint8Array, picked: boolean) {
  if (!picked) return;
  snapEdges(an, mask);
  fillSpecks(mask, an.w, an.h, Math.max(16, Math.round(an.w * an.h * 0.0005)));
}

/**
 * The mask: 2 where the file is transparent, 1 where a seed's pick reaches (see flood), its edge snapped to the
 * subject's (see snapEdges) and specks it left filled in; 0 elsewhere. Null if nothing is background.
 */
export function backgroundMask(an: Analysis, seeds: Seed[], tolerance: number): BackgroundMask | null {
  const queue = new Int32Array(an.w * an.h);
  const { mask, picked } = floods(an, seeds, tolerance, queue);
  finish(an, mask, picked);
  return mask.some((v) => v) ? { id: ++lastId, w: an.w, h: an.h, data: mask } : null;
}

/**
 * The picks so far, before finish, for pickPreview: kept while the pointer moves (only a new pick, tolerance or
 * photo changes them), so a preview floods just the one new seed
 */
let previewBase: { an: Analysis; key: string; mask: Uint8Array; queue: Int32Array } | null = null;

/**
 * What clicking at `seed` would add to the background, for showing before the click: worked out exactly as the mask
 * will be once it's picked (backgroundMask with it added to `seeds`: its edge snapped and specks filled together with
 * the picks so far), less what `current` (the mask now) has. A mask the size of the analysis copy, 1 where it would
 * pick; null if it would pick nothing.
 */
export function pickPreview(an: Analysis, seeds: Seed[], seed: Seed, tolerance: number, current: BackgroundMask | null): { w: number; h: number; data: Uint8Array } | null {
  const key = JSON.stringify([seeds, tolerance]);
  if (previewBase?.an !== an || previewBase.key !== key) {
    const queue = new Int32Array(an.w * an.h);
    previewBase = { an, key, mask: floods(an, seeds, tolerance, queue).mask, queue };
  }
  const mask = previewBase.mask.slice();
  if (!flood(an, seed, tolerance, mask, previewBase.queue)) return null;
  finish(an, mask, true);
  let any = false;
  for (let p = 0; p < mask.length; p++) {
    const add = mask[p] === 1 && !current?.data[p];
    mask[p] = add ? 1 : 0;
    any ||= add;
  }
  return any ? { w: an.w, h: an.h, data: mask } : null;
}
