/**
 * The last steps of a conversion: choosing the palette, putting every pixel in it (flat, ordered-dithered,
 * error-diffused or Riemersma-dithered), cleaning up stray pixels, and drawing outlines along the edges between
 * color areas.
 */
import { type Lab, deltaE76, nearestByEye, oklabToRgb, rgbToLab, rgbToOklab } from './color';
import type { Progress } from './pipeline';
import { hiddenBy } from './mask';
import type { Settings } from './settings';
import { wuPalette } from './wu';

type Px = Uint8ClampedArray;
type Rgb = [number, number, number];

const toRgb = (c: number): Rgb => [c >> 16, (c >> 8) & 255, c & 255];
/** In a picture of palette indexes: background that won't be shown, which has no palette color */
const BG = 0xffff;
const byte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/** The fixed palette, or one picked from the picture (leaving out `skip`, unless that leaves nothing) */
function choosePalette(px: Px, s: Settings, skip: Uint8Array | null): Rgb[] {
  if (s.palette && s.palette.length >= 2) return s.palette.map(toRgb);
  const palette = wuPalette(px, s.colors, skip);
  return palette.length ? palette : wuPalette(px, s.colors);
}

/**
 * Finds the palette color nearest an RGB color. 'perceptual' compares how different the colors look (CIEDE2000);
 * 'rgb' compares their red, green and blue, weighted by how bright each looks. Answers are remembered for each
 * 4 × 4 × 4 block of colors (judged at its middle), far finer than the eye can tell, so a photo's many near-identical
 * colors are worked out once.
 */
function nearestFinder(palette: Rgb[], labs: Lab[], matching: Settings['matching']) {
  const cache = new Int16Array(64 * 64 * 64).fill(-1);
  const byEye = matching === 'perceptual' ? nearestByEye(labs) : null;
  return (r: number, g: number, b: number) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const known = cache[key];
    if (known >= 0) return known;
    // The block's middle
    r = (r & ~3) | 2;
    g = (g & ~3) | 2;
    b = (b & ~3) | 2;
    let best = 0;
    if (byEye) best = byEye(...rgbToLab(r, g, b));
    else {
      let bestD = Infinity;
      for (let k = 0; k < palette.length; k++) {
        const [pr, pg, pb] = palette[k];
        const d = 0.2126 * (r - pr) ** 2 + 0.7152 * (g - pg) ** 2 + 0.0722 * (b - pb) ** 2;
        if (d < bestD) [best, bestD] = [k, d];
      }
    }
    cache[key] = best;
    return best;
  };
}

type Nearest = ReturnType<typeof nearestFinder>;

/** Every pixel's nearest palette color, as an index into the palette */
function flat(px: Px, w: number, h: number, nearest: Nearest): Uint16Array {
  const idx = new Uint16Array(w * h);
  for (let i = 0; i < idx.length; i++) idx[i] = nearest(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  return idx;
}

// ---- Dithering ----
//
// Dithering works on each pixel's color in a "space": plain RGB, or Lab when matching by eye. The error a pixel
// passes on has to be measured in the same terms its color was chosen in: chosen by eye but measured in RGB, the two
// pull against each other, error piles up, and pixels jump to far-off (mostly light) colors as bright speckles.

/** Each pixel's color as 3 numbers, the palette's in the same terms, and how to pick the nearest */
interface Space {
  vals: Float32Array;
  pal: Rgb[] | Lab[];
  /** The nearest palette color to a color in this space (which, mid-dither, may be outside the usual range) */
  pick: (c0: number, c1: number, c2: number) => number;
  /** How far apart neighboring palette colors typically are (the median distance to each one's nearest other) */
  spacing: number;
  /**
   * How much a pattern nudges each channel, per unit of spacing: all three along grey in RGB (so the nudge's length
   * is the spacing); in Lab, lightness only, by 3/4 of the spacing (the spacing counts hue and chroma differences
   * too, and a full one made more pixels jump to far-off colors: twice as many on test scenes)
   */
  nudge: [number, number, number];
  /** How far error may move a pixel's color from its own (see DRIFT_CAP) */
  cap: number;
}

const medianGap = (pal: number[][]) => {
  if (pal.length < 2) return 64;
  const gaps = pal.map((p, i) =>
    Math.min(...pal.filter((_, j) => j !== i).map((q) => Math.sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2))),
  );
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
};

function rgbSpace(px: Px, n: number, palette: Rgb[], nearest: Nearest): Space {
  const vals = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) {
    vals[p * 3] = px[p * 4];
    vals[p * 3 + 1] = px[p * 4 + 1];
    vals[p * 3 + 2] = px[p * 4 + 2];
  }
  // A nudge along grey moves each channel by the same amount: the spacing over √3 keeps its length the same
  const s3 = 1 / Math.sqrt(3);
  return { vals, pal: palette, pick: (r, g, b) => nearest(byte(r), byte(g), byte(b)), spacing: medianGap(palette), nudge: [s3, s3, s3], cap: Infinity };
}

/**
 * Lab, with the nearest by CIEDE2000, remembered for each 1 × 2 × 2 block of L, a, b (mid-dither colors can be any
 * value, not just one from an RGB byte)
 */
function labSpace(px: Px, n: number, labs: Lab[]): Space {
  const vals = new Float32Array(n * 3);
  for (let p = 0; p < n; p++) {
    const [L, a, b] = rgbToLab(px[p * 4], px[p * 4 + 1], px[p * 4 + 2]);
    vals[p * 3] = L;
    vals[p * 3 + 1] = a;
    vals[p * 3 + 2] = b;
  }
  const byEye = nearestByEye(labs);
  const cache = new Int16Array(101 * 128 * 128).fill(-1);
  const pick = (L: number, a: number, b: number) => {
    const li = L <= 0 ? 0 : L >= 100 ? 100 : Math.round(L);
    const ai = a <= -128 ? 0 : a >= 127 ? 127 : ((a + 128) / 2) | 0;
    const bi = b <= -128 ? 0 : b >= 127 ? 127 : ((b + 128) / 2) | 0;
    const key = (li * 128 + ai) * 128 + bi;
    if (cache[key] < 0) cache[key] = byEye(li, ai * 2 - 127, bi * 2 - 127);
    return cache[key];
  };
  const spacing = medianGap(labs);
  return { vals, pal: labs, pick, spacing, nudge: [0.75, 0, 0], cap: DRIFT_CAP * spacing };
}

/** A Bayer threshold map, n × n (n a power of 2), as offsets from -0.5 to 0.5 */
function bayer(n: number): Float32Array {
  let m = [[0]];
  while (m.length < n) {
    const size = m.length;
    const next: number[][] = Array.from({ length: size * 2 }, () => []);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const v = 4 * m[y][x];
        next[y][x] = v;
        next[y][x + size] = v + 2;
        next[y + size][x] = v + 3;
        next[y + size][x + size] = v + 1;
      }
    m = next;
  }
  return Float32Array.from(m.flat(), (v) => (v + 0.5) / (n * n) - 0.5);
}

/** Ordered dithering: each pixel is nudged by its place in a repeating pattern before taking the nearest color */
function ordered(sp: Space, w: number, h: number, n: number, strength: number, skip: Uint8Array | null) {
  const map = bayer(n);
  const spread = sp.spacing * strength;
  const [n0, n1, n2] = sp.nudge;
  const v = sp.vals;
  const idx = new Uint16Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (skip?.[p]) continue;
      const t = map[(y % n) * n + (x % n)] * spread;
      idx[p] = sp.pick(v[p * 3] + t * n0, v[p * 3 + 1] + t * n1, v[p * 3 + 2] + t * n2);
    }
  return idx;
}

/**
 * When matching by eye, how far error may move a pixel's color from its own, as a share of the palette's spacing.
 * Unchecked, error piles up until one pixel jumps to a far-off color (CIEDE2000 counts lightness differences for
 * little near black and white, so mostly a light one); capped, the pattern stays made of colors near the pixel's
 * own. Measured on test scenes, half the spacing cut glaring outliers by over 80%, and the dithered result, seen
 * blurred, stayed as close to the original or closer. Plain RGB has few outliers and does better uncapped.
 */
const DRIFT_CAP = 0.5;

/** Moves (c0, c1, c2) back to within `cap` of the pixel's own color at `p`, into `into` */
function capped(v: Float32Array, p: number, c0: number, c1: number, c2: number, cap: number, into: Float32Array) {
  const d0 = c0 - v[p * 3];
  const d1 = c1 - v[p * 3 + 1];
  const d2 = c2 - v[p * 3 + 2];
  const drift = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
  const k = drift > cap ? cap / drift : 1;
  into[0] = v[p * 3] + d0 * k;
  into[1] = v[p * 3 + 1] + d1 * k;
  into[2] = v[p * 3 + 2] + d2 * k;
}

/** Error-diffusion kernels: [dx, dy, share] (shares need not add up to 1: Atkinson's spreads only 3/4) */
const KERNELS: Record<string, [number, number, number][]> = {
  'floyd-steinberg': [
    [1, 0, 7 / 16],
    [-1, 1, 3 / 16],
    [0, 1, 5 / 16],
    [1, 1, 1 / 16],
  ],
  atkinson: [
    [1, 0, 1 / 8],
    [2, 0, 1 / 8],
    [-1, 1, 1 / 8],
    [0, 1, 1 / 8],
    [1, 1, 1 / 8],
    [0, 2, 1 / 8],
  ],
  'sierra-lite': [
    [1, 0, 2 / 4],
    [-1, 1, 1 / 4],
    [0, 1, 1 / 4],
  ],
  stucki: (
    [
      [1, 0, 8],
      [2, 0, 4],
      [-2, 1, 2],
      [-1, 1, 4],
      [0, 1, 8],
      [1, 1, 4],
      [2, 1, 2],
      [-2, 2, 1],
      [-1, 2, 2],
      [0, 2, 4],
      [1, 2, 2],
      [2, 2, 1],
    ] as [number, number, number][]
  ).map(([dx, dy, v]) => [dx, dy, v / 42]),
};

/**
 * Error diffusion: each pixel takes its nearest color and passes what that got wrong on to the pixels not yet done
 * (`strength` of it), going back and forth along the rows so the pattern doesn't lean one way
 */
function diffuse(sp: Space, w: number, h: number, kernel: [number, number, number][], strength: number, skip: Uint8Array | null) {
  const v = sp.vals;
  const err = new Float32Array(v.length);
  const { cap } = sp;
  const c = new Float32Array(3);
  const idx = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    const dir = y % 2 ? -1 : 1;
    for (let n = 0; n < w; n++) {
      const x = dir === 1 ? n : w - 1 - n;
      const p = y * w + x;
      // Background isn't dithered, and passes nothing on
      if (skip?.[p]) continue;
      capped(v, p, v[p * 3] + err[p * 3], v[p * 3 + 1] + err[p * 3 + 1], v[p * 3 + 2] + err[p * 3 + 2], cap, c);
      const k = sp.pick(c[0], c[1], c[2]);
      idx[p] = k;
      const q = sp.pal[k];
      const e0 = (c[0] - q[0]) * strength;
      const e1 = (c[1] - q[1]) * strength;
      const e2 = (c[2] - q[2]) * strength;
      for (const [dx, dy, share] of kernel) {
        const nx = x + dx * dir;
        const ny = y + dy;
        if (nx < 0 || nx >= w || ny >= h) continue;
        const j = (ny * w + nx) * 3;
        err[j] += e0 * share;
        err[j + 1] += e1 * share;
        err[j + 2] += e2 * share;
      }
    }
  }
  return idx;
}

/** The points of a Hilbert curve filling a size × size square (size a power of 2), as x, y pairs; made once per size */
const curves = new Map<number, Uint16Array>();
function hilbert(size: number): Uint16Array {
  const known = curves.get(size);
  if (known) return known;
  const pts = new Uint16Array(size * size * 2);
  for (let d = 0; d < size * size; d++) {
    let x = 0;
    let y = 0;
    let t = d;
    for (let s = 1; s < size; s *= 2) {
      const rx = 1 & (t >> 1);
      const ry = 1 & (t ^ rx);
      if (ry === 0) {
        if (rx === 1) {
          x = s - 1 - x;
          y = s - 1 - y;
        }
        const swap = x;
        x = y;
        y = swap;
      }
      x += s * rx;
      y += s * ry;
      t >>= 2;
    }
    pts[d * 2] = x;
    pts[d * 2 + 1] = y;
  }
  curves.set(size, pts);
  return pts;
}

/**
 * Riemersma dithering: the pixels are visited along a Hilbert curve (which wanders without a direction to lean
 * toward), and each takes on the errors of the last 16 visited, the newest counting most (16 times the oldest)
 */
function riemersma(sp: Space, w: number, h: number, strength: number, skip: Uint8Array | null) {
  const QUEUE = 16;
  const weights = Float32Array.from({ length: QUEUE }, (_, i) => 16 ** (i / (QUEUE - 1)) / 16);
  const hist = new Float32Array(QUEUE * 3);
  let size = 1;
  while (size < Math.max(w, h)) size *= 2;
  const path = hilbert(size);
  const v = sp.vals;
  const { cap } = sp;
  const c = new Float32Array(3);
  const idx = new Uint16Array(w * h);
  for (let d = 0; d < size * size; d++) {
    const x = path[d * 2];
    const y = path[d * 2 + 1];
    if (x >= w || y >= h) continue;
    const p = y * w + x;
    if (skip?.[p]) continue;
    let e0 = 0;
    let e1 = 0;
    let e2 = 0;
    for (let i = 0; i < QUEUE; i++) {
      e0 += hist[i * 3] * weights[i];
      e1 += hist[i * 3 + 1] * weights[i];
      e2 += hist[i * 3 + 2] * weights[i];
    }
    capped(v, p, v[p * 3] + e0 * strength, v[p * 3 + 1] + e1 * strength, v[p * 3 + 2] + e2 * strength, cap, c);
    const k = sp.pick(c[0], c[1], c[2]);
    idx[p] = k;
    // The oldest error drops off; this pixel's (its own color against the one it got) goes on the end
    hist.copyWithin(0, 3);
    const q = sp.pal[k];
    hist[QUEUE * 3 - 3] = v[p * 3] - q[0];
    hist[QUEUE * 3 - 2] = v[p * 3 + 1] - q[1];
    hist[QUEUE * 3 - 1] = v[p * 3 + 2] - q[2];
  }
  return idx;
}

/**
 * A pixel unlike all but one of its neighbors takes their most common color (clears single-pixel speckle). Hidden
 * background (BG) is left alone and never offered as a color, so it can't eat into the subject's edge.
 */
function despeckle(idx: Uint16Array, w: number, h: number): Uint16Array {
  const out = new Uint16Array(idx);
  const around = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  const near = new Uint16Array(8);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const self = idx[i];
      if (self === BG) continue;
      let same = 0;
      for (let k = 0; k < 8; k++) {
        near[k] = idx[i + around[k]];
        if (near[k] === self) same++;
      }
      if (same > 1) continue;
      // The most common of the 8 (the first to reach the top count, as before)
      let common = self;
      let most = 0;
      for (let k = 0; k < 8; k++) {
        if (near[k] === BG) continue;
        let count = 0;
        for (let j = 0; j < 8; j++) if (near[j] === near[k]) count++;
        if (count > most) [common, most] = [near[k], count];
      }
      out[i] = common;
    }
  return out;
}

/**
 * For each palette color, the one its outline is drawn in: 'shade' a darker palette color of about the same hue,
 * 'darkest' the palette's darkest. -1 where there's nothing darker to use.
 */
function outlineColors(labs: Lab[], mode: Settings['outline']): number[] {
  const darkest = labs.reduce((best, lab, k) => (lab[0] < labs[best][0] ? k : best), 0);
  return labs.map((lab, k) => {
    if (mode === 'darkest') return darkest === k ? -1 : darkest;
    const target: Lab = [lab[0] * 0.55, lab[1], lab[2]];
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < labs.length; j++) {
      if (labs[j][0] > lab[0] - 6) continue;
      const d = deltaE76(labs[j], target);
      if (d < bestD) [best, bestD] = [j, d];
    }
    return best;
  });
}

/**
 * Outlines: where two color areas meet and look at least `contrast` apart, the darker side's edge pixel is drawn in
 * its outline color. Edges are found on `areas` (the undithered picture), so dithering's patterns don't count.
 */
function drawOutlines(idx: Uint16Array, areas: Uint16Array, w: number, h: number, labs: Lab[], mode: Settings['outline'], contrast: number) {
  const out = new Uint16Array(idx);
  const lineOf = outlineColors(labs, mode);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const self = areas[i];
      if (self === BG || lineOf[self] < 0) continue;
      const edge = [x > 0 && i - 1, x < w - 1 && i + 1, y > 0 && i - w, y < h - 1 && i + w].some((j) => {
        if (j === false) return false;
        const other = areas[j];
        if (other === BG) return false;
        return other !== self && labs[other][0] > labs[self][0] && deltaE76(labs[self], labs[other]) >= contrast;
      });
      if (edge) out[i] = lineOf[self];
    }
  return out;
}

/**
 * A gradient background's colors, one per row of `h`, from `top` to `bottom`: mixed in OKLab, so the middle ones stay
 * clean and the change looks even all the way down, with no steps to see
 */
function gradientRows(top: Rgb, bottom: Rgb, h: number): Rgb[] {
  const [t, b] = [rgbToOklab(...top), rgbToOklab(...bottom)];
  return Array.from({ length: h }, (_, y) => {
    const f = h > 1 ? y / (h - 1) : 0;
    return oklabToRgb(t[0] + (b[0] - t[0]) * f, t[1] + (b[1] - t[1]) * f, t[2] + (b[2] - t[2]) * f);
  });
}

/** Background pixels (`mask` non-zero) at most `width` steps from the subject, grown a step at a time */
function subjectRing(mask: Uint8Array, w: number, h: number, width: number) {
  const ring = new Uint8Array(w * h);
  // Each step adds the background pixels next to the subject or to the last step's ring
  let reached = Uint8Array.from(mask, (v) => (v ? 0 : 1));
  for (let step = 0; step < Math.max(1, width); step++) {
    const next = reached.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (reached[p]) continue;
        if ((x > 0 && reached[p - 1]) || (x < w - 1 && reached[p + 1]) || (y > 0 && reached[p - w]) || (y < h - 1 && reached[p + w])) {
          next[p] = 1;
          ring[p] = 1;
        }
      }
    reached = next;
  }
  return ring;
}

/** Whether pixel `i` is next to (all 8 around) one on the other side of `outside` */
function onEdge(outside: Uint8Array, i: number, x: number, y: number, w: number, h: number) {
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h && outside[ny * w + nx] !== outside[i]) return true;
    }
  return false;
}

/**
 * The picture's RGBA pixels (width × height) in a palette: out come the final pixels and the colors used. `mask` is
 * the background mask at this size (see mask.ts): background that won't be shown is left out of the palette, the
 * dithering and the cleanup, then filled (transparent, a color or a gradient); a faded background is drawn flat.
 * `cover`, when anti-aliasing, is how much of each pixel the subject (with its line) covers (see coverFor): along the
 * edge between what's drawn and hidden background, on both sides, a pixel is the subject's (or line's) color that
 * much over the fill, or that opaque over transparency.
 * `behind`, for an 'image' background, is the backdrop's pixels: they take the hidden background's place and are
 * treated like the subject's (in the palette, dithering, cleanup and outlines), so the two come out as one scene.
 * `shadow` is the subject's drop shadow (see shadow.ts), 0–1 at each pixel: the background is that much darker there
 * (a backdrop before the palette, so the shadow is in the palette's colors; a color or gradient after; over
 * transparency, the palette's darkest color that opaque).
 */
export function quantize(
  px: Px,
  w: number,
  h: number,
  s: Settings,
  progress: Progress,
  mask: Uint8Array | null = null,
  cover: Float32Array | null = null,
  behind: Px | null = null,
  shadow: Float32Array | null = null,
) {
  const bg = s.background;
  const hidden = mask && hiddenBy(mask, bg.fill);
  // The subject's outline: background pixels within `outlineWidth` steps of the subject (sideways or up and down)
  const ring = bg.outline !== 'off' && mask ? subjectRing(mask, w, h, bg.outlineWidth) : null;
  // Hidden background the line doesn't cover: where the background shows
  let outside: Uint8Array | null = null;
  if (hidden) {
    outside = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (hidden[i] && !ring?.[i]) outside[i] = 1;
  }
  /** A color with the shadow at pixel i on it */
  const shade = (c: ArrayLike<number>, at: number, i: number): Rgb => {
    const k = shadow ? 1 - shadow[i] : 1;
    return [c[at] * k, c[at + 1] * k, c[at + 2] * k];
  };
  // With a backdrop, nothing is left out: the picture is the subject with the backdrop (shadow and all) where the
  // background was
  let scene = px;
  if (behind && hidden) {
    scene = new Uint8ClampedArray(px);
    for (let i = 0; i < w * h; i++) {
      if (!hidden[i]) continue;
      const k = shadow ? 1 - shadow[i] : 1;
      const o = i * 4;
      scene[o] = behind[o] * k;
      scene[o + 1] = behind[o + 1] * k;
      scene[o + 2] = behind[o + 2] * k;
    }
  }
  const left = behind ? null : hidden;
  progress('Choosing the palette');
  const palette = choosePalette(scene, s, left);
  const labs = palette.map((c) => rgbToLab(...c));
  const nearest = nearestFinder(palette, labs, s.matching);

  progress('Matching colors to the palette');
  // The undithered picture: the result when not dithering, and where outlines are found either way
  let areas = flat(scene, w, h, nearest);
  if (left) for (let p = 0; p < areas.length; p++) if (left[p]) areas[p] = BG;
  if (s.despeckle) areas = despeckle(despeckle(areas, w, h), w, h);

  let idx = areas;
  if (s.dither !== 'none') {
    progress('Dithering');
    const strength = s.ditherStrength;
    // All background stays flat: hidden, or faded (a pattern would only draw the eye to it); a backdrop is dithered
    const skip = mask && !behind ? Uint8Array.from(mask, (v) => (v ? 1 : 0)) : null;
    const sp = s.matching === 'perceptual' ? labSpace(scene, w * h, labs) : rgbSpace(scene, w * h, palette, nearest);
    if (s.dither === 'riemersma') idx = riemersma(sp, w, h, strength, skip);
    else if (s.dither.startsWith('bayer')) idx = ordered(sp, w, h, Number(s.dither.slice(5)), strength, skip);
    else idx = diffuse(sp, w, h, KERNELS[s.dither], strength, skip);
    if (skip) for (let p = 0; p < idx.length; p++) if (skip[p]) idx[p] = areas[p];
  }

  if (s.outline !== 'off') {
    progress('Drawing outlines');
    idx = drawOutlines(idx, areas, w, h, labs, s.outline, s.outlineContrast);
  }

  const darkest = labs.reduce((best, lab, k) => (lab[0] < labs[best][0] ? k : best), 0);
  const ringColor: Rgb = bg.outline === 'white' ? [255, 255, 255] : palette[darkest];

  const fill = bg.fill === 'color' || bg.fill === 'gradient' || (bg.fill === 'image' && behind) ? bg.fill : null;
  const top = toRgb(bg.color);
  const bottom = toRgb(bg.color2);
  const gradient = fill === 'gradient' ? gradientRows(top, bottom, h) : null;

  const out = new Uint8ClampedArray(w * h * 4);
  const used = new Set<number>();
  const count = (c: Rgb) => used.add((c[0] << 16) | (c[1] << 8) | c[2]);
  // A gradient's in-between colors (one a row) aren't counted as colors used, only its two ends; nor are the
  // in-between colors of a shadow on a color or gradient, or of an anti-aliased edge
  let fillShown = false;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const isOut = outside?.[i] === 1;
      // In front: the line, or the subject (all of the pixel, or, anti-aliasing its edge, the part it covers)
      let front: Rgb | null = ring?.[i] ? ringColor : isOut ? null : palette[idx[i]];
      let part = front ? 1 : 0;
      if (cover && outside && cover[i] > 0 && cover[i] < 1 && onEdge(outside, i, x, y, w, h)) {
        part = cover[i];
        // For background, the line's color, or the subject's carried into it
        if (!front) front = ring ? ringColor : palette[nearest(px[o], px[o + 1], px[o + 2])];
      }
      if (part === 1) {
        out.set(front!, o);
        out[o + 3] = 255;
        count(front!);
        continue;
      }
      // Behind: the background, with the shadow on it
      let back: Rgb | null = null;
      let backAlpha = 1;
      if (behind) {
        // The backdrop's own pixels are already shaded and in the palette; under the subject's edge, worked out here
        back = isOut ? palette[idx[i]] : palette[nearest(...shade(behind, o, i))];
        if (isOut && !part) count(back);
      } else if (fill) {
        const base = gradient ? gradient[y] : top;
        back = shadow ? shade(base, 0, i) : base;
        fillShown = true;
      } else if (shadow && shadow[i] > 0) {
        back = palette[darkest];
        backAlpha = shadow[i];
      } else backAlpha = 0;
      // The two together (`front` over `back`)
      const alpha = part + backAlpha * (1 - part);
      if (alpha <= 0) continue; // Transparent: all zeros
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(((front?.[k] ?? 0) * part + (back?.[k] ?? 0) * backAlpha * (1 - part)) / alpha);
      out[o + 3] = Math.round(255 * alpha);
      if (front && part > 0 && !fill && !behind) count(front);
      if (back && !fill && !behind) count(back);
    }
  }
  if (fillShown) for (const c of fill === 'gradient' ? [top, bottom] : [top]) count(c);
  return { pixels: out, palette: [...used] };
}
