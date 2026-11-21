/** The bright look's edge-keeping blur, on its own so the helper workers that run it in bands load only this */

type Px = Uint8ClampedArray;

/**
 * Blurs within areas of like color but not across edges between them (a bilateral filter). The hot loop: taps are
 * flat arrays of offsets and weights, the color-difference weight is a lookup cut off where it's under 1/10,000
 * (beyond that a tap counts for nothing), and only pixels near the border pay for clamping.
 */
export function keepEdgesBlur(px: Px, w: number, h: number, radius = 4, spatial = 3, range = 22): Px {
  const out = new Uint8ClampedArray(px);
  const taps = (2 * radius + 1) ** 2;
  const dxs = new Int32Array(taps);
  const dys = new Int32Array(taps);
  const offsets = new Int32Array(taps);
  const near = new Float32Array(taps);
  let t = 0;
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++, t++) {
      dxs[t] = dx;
      dys[t] = dy;
      offsets[t] = (dy * w + dx) * 4;
      near[t] = Math.exp(-(dx * dx + dy * dy) / (2 * spatial * spatial));
    }
  // The color-difference weight by squared distance, up to where it falls under 1/10,000
  const rangeDiv = 2 * range * range;
  const cutoff = Math.min(3 * 255 * 255, Math.ceil(rangeDiv * Math.log(10000)));
  const RANGE = new Float32Array(cutoff + 1);
  for (let d = 0; d <= cutoff; d++) RANGE[d] = Math.exp(-d / rangeDiv);

  for (let y = 0; y < h; y++) {
    const inner = y >= radius && y < h - radius;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r0 = px[i];
      const g0 = px[i + 1];
      const b0 = px[i + 2];
      let r = 0;
      let g = 0;
      let b = 0;
      let total = 0;
      const fast = inner && x >= radius && x < w - radius;
      for (let k = 0; k < taps; k++) {
        const j = fast
          ? i + offsets[k]
          : ((Math.min(h - 1, Math.max(0, y + dys[k])) * w + Math.min(w - 1, Math.max(0, x + dxs[k]))) << 2);
        const pr = px[j];
        const pg = px[j + 1];
        const pb = px[j + 2];
        const diff = (pr - r0) * (pr - r0) + (pg - g0) * (pg - g0) + (pb - b0) * (pb - b0);
        if (diff > cutoff) continue;
        const weight = near[k] * RANGE[diff];
        r += pr * weight;
        g += pg * weight;
        b += pb * weight;
        total += weight;
      }
      out[i] = r / total;
      out[i + 1] = g / total;
      out[i + 2] = b / total;
    }
  }
  return out;
}
