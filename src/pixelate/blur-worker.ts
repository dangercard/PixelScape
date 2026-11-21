/// <reference lib="webworker" />
// A helper for the conversion worker: blurs one band of rows (see blur-pool.ts)
import { keepEdgesBlur } from './blur';

export type BandRequest = { px: Uint8ClampedArray; w: number; h: number };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
ctx.addEventListener('message', (e: MessageEvent<BandRequest>) => {
  const { px, w, h } = e.data;
  const out = keepEdgesBlur(keepEdgesBlur(px, w, h), w, h);
  ctx.postMessage(out, [out.buffer]);
});
