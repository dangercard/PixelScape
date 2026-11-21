/**
 * Xiaolin Wu's color quantizer (Graphics Gems II, 1991) on typed arrays: picks up to `count` colors for an RGBA
 * picture by cutting the color cube, at 5 bits a channel, into boxes that each hold colors as alike as possible.
 * The same method image-q's 'wuquant' uses, without its alpha channel: a 33³ table instead of 33⁴, so it runs in a
 * few milliseconds instead of a few hundred. Then a few rounds of refining (k-means over the histogram's cells):
 * each color moves to the middle of the cells nearest it, which Wu's straight-sided boxes can't quite find.
 */

const SIDE = 33;
const at = (r: number, g: number, b: number) => (r * SIDE + g) * SIDE + b;

interface Box {
  r0: number;
  r1: number;
  g0: number;
  g1: number;
  b0: number;
  b1: number;
  vol: number;
}

type Moments = Float64Array;
const RED = 0;
const GREEN = 1;
const BLUE = 2;

/** The sum of moment `m` over a box */
const volume = (c: Box, m: Moments) =>
  m[at(c.r1, c.g1, c.b1)] -
  m[at(c.r1, c.g1, c.b0)] -
  m[at(c.r1, c.g0, c.b1)] +
  m[at(c.r1, c.g0, c.b0)] -
  m[at(c.r0, c.g1, c.b1)] +
  m[at(c.r0, c.g1, c.b0)] +
  m[at(c.r0, c.g0, c.b1)] -
  m[at(c.r0, c.g0, c.b0)];

/** The part of `volume` that doesn't depend on where a box is cut along `dir` */
function bottom(c: Box, dir: number, m: Moments) {
  if (dir === RED)
    return -m[at(c.r0, c.g1, c.b1)] + m[at(c.r0, c.g1, c.b0)] + m[at(c.r0, c.g0, c.b1)] - m[at(c.r0, c.g0, c.b0)];
  if (dir === GREEN)
    return -m[at(c.r1, c.g0, c.b1)] + m[at(c.r1, c.g0, c.b0)] + m[at(c.r0, c.g0, c.b1)] - m[at(c.r0, c.g0, c.b0)];
  return -m[at(c.r1, c.g1, c.b0)] + m[at(c.r1, c.g0, c.b0)] + m[at(c.r0, c.g1, c.b0)] - m[at(c.r0, c.g0, c.b0)];
}

/** The rest of it, for a cut at `pos` */
function top(c: Box, dir: number, pos: number, m: Moments) {
  if (dir === RED) return m[at(pos, c.g1, c.b1)] - m[at(pos, c.g1, c.b0)] - m[at(pos, c.g0, c.b1)] + m[at(pos, c.g0, c.b0)];
  if (dir === GREEN) return m[at(c.r1, pos, c.b1)] - m[at(c.r1, pos, c.b0)] - m[at(c.r0, pos, c.b1)] + m[at(c.r0, pos, c.b0)];
  return m[at(c.r1, c.g1, pos)] - m[at(c.r1, c.g0, pos)] - m[at(c.r0, c.g1, pos)] + m[at(c.r0, c.g0, pos)];
}

/** `skip` (if given) marks pixels to leave out: background that won't be shown shouldn't spend the palette's colors */
export function wuPalette(px: Uint8ClampedArray, count: number, skip: Uint8Array | null = null, refine = 3): [number, number, number][] {
  const size = SIDE * SIDE * SIDE;
  const wt = new Float64Array(size);
  const mr = new Float64Array(size);
  const mg = new Float64Array(size);
  const mb = new Float64Array(size);
  const m2 = new Float64Array(size);

  // The histogram: how many pixels, and their color sums, in each 8 × 8 × 8 cell
  for (let i = 0; i < px.length; i += 4) {
    if (skip?.[i >> 2]) continue;
    const r = px[i];
    const g = px[i + 1];
    const b = px[i + 2];
    const k = at((r >> 3) + 1, (g >> 3) + 1, (b >> 3) + 1);
    wt[k]++;
    mr[k] += r;
    mg[k] += g;
    mb[k] += b;
    m2[k] += r * r + g * g + b * b;
  }

  // The occupied cells, as weights and mean colors, for refining after
  const cells: number[] = [];
  for (let k = 0; k < size; k++) if (wt[k] > 0) cells.push(wt[k], mr[k] / wt[k], mg[k] / wt[k], mb[k] / wt[k]);

  // Into cumulative moments, so any box's sums are 8 lookups
  const area = [new Float64Array(SIDE), new Float64Array(SIDE), new Float64Array(SIDE), new Float64Array(SIDE), new Float64Array(SIDE)];
  const all = [wt, mr, mg, mb, m2];
  for (let r = 1; r < SIDE; r++) {
    for (const a of area) a.fill(0);
    for (let g = 1; g < SIDE; g++) {
      const line = [0, 0, 0, 0, 0];
      for (let b = 1; b < SIDE; b++) {
        const k = at(r, g, b);
        for (let n = 0; n < 5; n++) {
          line[n] += all[n][k];
          area[n][b] += line[n];
          all[n][k] = all[n][k - SIDE * SIDE] + area[n][b];
        }
      }
    }
  }

  const variance = (c: Box) => {
    const dr = volume(c, mr);
    const dg = volume(c, mg);
    const db = volume(c, mb);
    return volume(c, m2) - (dr * dr + dg * dg + db * db) / volume(c, wt);
  };

  /** The best cut of `c` along `dir`: [how good, where] (where is -1 if it can't be cut) */
  const maximize = (c: Box, dir: number, first: number, last: number, whole: number[]) => {
    const baseR = bottom(c, dir, mr);
    const baseG = bottom(c, dir, mg);
    const baseB = bottom(c, dir, mb);
    const baseW = bottom(c, dir, wt);
    let best = 0;
    let cut = -1;
    for (let i = first; i < last; i++) {
      let hr = baseR + top(c, dir, i, mr);
      let hg = baseG + top(c, dir, i, mg);
      let hb = baseB + top(c, dir, i, mb);
      let hw = baseW + top(c, dir, i, wt);
      if (hw === 0) continue;
      let score = (hr * hr + hg * hg + hb * hb) / hw;
      hr = whole[0] - hr;
      hg = whole[1] - hg;
      hb = whole[2] - hb;
      hw = whole[3] - hw;
      if (hw === 0) continue;
      score += (hr * hr + hg * hg + hb * hb) / hw;
      if (score > best) [best, cut] = [score, i];
    }
    return [best, cut];
  };

  /** Cuts `a` in two where it helps most, the second half into `b`; false if it can't be cut */
  const cut = (a: Box, b: Box) => {
    const whole = [volume(a, mr), volume(a, mg), volume(a, mb), volume(a, wt)];
    const [maxR, cutR] = maximize(a, RED, a.r0 + 1, a.r1, whole);
    const [maxG, cutG] = maximize(a, GREEN, a.g0 + 1, a.g1, whole);
    const [maxB, cutB] = maximize(a, BLUE, a.b0 + 1, a.b1, whole);
    let dir: number;
    if (maxR >= maxG && maxR >= maxB) {
      dir = RED;
      if (cutR < 0) return false;
    } else dir = maxG >= maxR && maxG >= maxB ? GREEN : BLUE;
    b.r1 = a.r1;
    b.g1 = a.g1;
    b.b1 = a.b1;
    if (dir === RED) {
      b.r0 = a.r1 = cutR;
      b.g0 = a.g0;
      b.b0 = a.b0;
    } else if (dir === GREEN) {
      b.g0 = a.g1 = cutG;
      b.r0 = a.r0;
      b.b0 = a.b0;
    } else {
      b.b0 = a.b1 = cutB;
      b.r0 = a.r0;
      b.g0 = a.g0;
    }
    a.vol = (a.r1 - a.r0) * (a.g1 - a.g0) * (a.b1 - a.b0);
    b.vol = (b.r1 - b.r0) * (b.g1 - b.g0) * (b.b1 - b.b0);
    return true;
  };

  const boxes: Box[] = Array.from({ length: count }, () => ({ r0: 0, r1: 0, g0: 0, g1: 0, b0: 0, b1: 0, vol: 0 }));
  Object.assign(boxes[0], { r1: SIDE - 1, g1: SIDE - 1, b1: SIDE - 1 });
  const spread = new Float64Array(count);
  let made = count;
  let next = 0;
  for (let i = 1; i < count; i++) {
    if (cut(boxes[next], boxes[i])) {
      spread[next] = boxes[next].vol > 1 ? variance(boxes[next]) : 0;
      spread[i] = boxes[i].vol > 1 ? variance(boxes[i]) : 0;
    } else {
      // That box can't be cut: don't try it again
      spread[next] = 0;
      i--;
    }
    next = 0;
    let most = spread[0];
    for (let k = 1; k <= i; k++)
      if (spread[k] > most) {
        most = spread[k];
        next = k;
      }
    if (most <= 0) {
      made = i + 1;
      break;
    }
  }

  const colors: number[][] = [];
  for (let k = 0; k < made; k++) {
    const weight = volume(boxes[k], wt);
    if (weight > 0) colors.push([volume(boxes[k], mr) / weight, volume(boxes[k], mg) / weight, volume(boxes[k], mb) / weight]);
  }

  // Refining: each color to the weighted middle of the cells nearest it (a color nearest none stays put)
  const n = colors.length;
  const sums = new Float64Array(n * 4);
  for (let round = 0; round < refine; round++) {
    sums.fill(0);
    for (let c = 0; c < cells.length; c += 4) {
      const r = cells[c + 1];
      const g = cells[c + 2];
      const b = cells[c + 3];
      let best = 0;
      let bestD = Infinity;
      for (let k = 0; k < n; k++) {
        const col = colors[k];
        const d = (r - col[0]) ** 2 + (g - col[1]) ** 2 + (b - col[2]) ** 2;
        if (d < bestD) [best, bestD] = [k, d];
      }
      const w = cells[c];
      sums[best * 4] += w;
      sums[best * 4 + 1] += r * w;
      sums[best * 4 + 2] += g * w;
      sums[best * 4 + 3] += b * w;
    }
    for (let k = 0; k < n; k++) {
      const w = sums[k * 4];
      if (w > 0) colors[k] = [sums[k * 4 + 1] / w, sums[k * 4 + 2] / w, sums[k * 4 + 3] / w];
    }
  }

  // Rounded, without repeats
  const seen = new Set<number>();
  const out: [number, number, number][] = [];
  for (const [r, g, b] of colors) {
    const c: [number, number, number] = [Math.round(r), Math.round(g), Math.round(b)];
    const key = (c[0] << 16) | (c[1] << 8) | c[2];
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}
