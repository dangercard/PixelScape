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

/** Points across (and down) each pixel that coverFor looks at */
const SUB = 4;

/**
 * How much of each pixel of the crop, at W × H, shows: 0–1, from SUB × SUB points across its area. A point shows if
 * it isn't hidden background under `fill` (see hiddenBy), or is within `grow` pixels of one that isn't (the line
 * around the subject, as wide as it's drawn). For anti-aliasing the edge.
 */
export function coverFor(
  mask: BackgroundMask,
  crop: Settings['crop'],
  photoW: number,
  photoH: number,
  W: number,
  H: number,
  fill: Settings['background']['fill'],
  grow = 0,
) {
  const sw = W * SUB;
  const sh = H * SUB;
  const sx = mask.w / photoW;
  const sy = mask.h / photoH;
  const keeps = fill === 'keep' || fill === 'fade';
  const cols = new Int32Array(sw);
  for (let x = 0; x < sw; x++) cols[x] = Math.min(mask.w - 1, Math.floor((crop.x + ((x + 0.5) / sw) * crop.w) * sx));
  const shown = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const row = Math.min(mask.h - 1, Math.floor((crop.y + ((y + 0.5) / sh) * crop.h) * sy)) * mask.w;
    for (let x = 0; x < sw; x++) {
      const v = mask.data[row + cols[x]];
      if (v === 0 || (v === 1 && keeps)) shown[y * sw + x] = 1;
    }
  }
  if (grow > 0) {
    // Out to `grow` pixels, measured straight (so the line is as thick on a slant as across)
    const d2 = distance2(shown, sw, sh);
    const reach = (grow * SUB) ** 2;
    for (let p = 0; p < sw * sh; p++) if (d2[p] <= reach) shown[p] = 1;
  }
  const out = new Float32Array(W * H);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) if (shown[y * sw + x]) out[((y / SUB) | 0) * W + ((x / SUB) | 0)]++;
  for (let p = 0; p < W * H; p++) out[p] /= SUB * SUB;
  return out;
}

/** Each point's squared distance to the nearest set one (exact; Felzenszwalb and Huttenlocher's method) */
function distance2(set: Uint8Array, w: number, h: number) {
  const INF = 1e20;
  const d = new Float64Array(w * h);
  for (let p = 0; p < w * h; p++) d[p] = set[p] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const out = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const line = (len: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      out[q] = (q - v[k]) ** 2 + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    line(h);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    line(w);
    for (let x = 0; x < w; x++) d[y * w + x] = out[x];
  }
  return d;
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

/**
 * `hidden` with the subject's edge added: subject pixels (0 in `mask`) within `steps` pixels (sideways or up and
 * down) of a hidden one. extendInto then colors them from the subject further in, like the hidden background.
 */
export function withEdge(hidden: Uint8Array, mask: Uint8Array, W: number, H: number, steps: number): Uint8Array {
  const out = new Uint8Array(hidden);
  let front: number[] = [];
  for (let p = 0; p < W * H; p++) if (hidden[p]) front.push(p);
  for (let step = 0; step < steps && front.length; step++) {
    const next: number[] = [];
    for (const p of front) {
      const x = p % W;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
        if (q < 0 || q >= W * H || out[q] || mask[q]) continue;
        out[q] = 1;
        next.push(q);
      }
    }
    front = next;
  }
  return out;
}

/** Which mask pixels won't show their own colors: all background, except picked background when fading it */
export function hiddenBy(m: Uint8Array, fill: Settings['background']['fill']) {
  const out = new Uint8Array(m.length);
  const picked = fill !== 'fade';
  for (let p = 0; p < m.length; p++) if (m[p] === 2 || (m[p] === 1 && picked)) out[p] = 1;
  return out;
}
