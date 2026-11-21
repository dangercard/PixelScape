/**
 * The blur, twice, split across helper workers: the slowest step of the bright look, and each output row depends
 * only on the rows within two blur radii of it. So the picture is cut into bands of rows, each sent with that many
 * extra rows above and below (cut at the picture's edges), blurred twice on its own core, and the band's own rows
 * kept. Pixels near a band's cut see the same neighbors they would in the whole picture, so the result is the same
 * as blurring it all in one go. Where helpers can't be made (a browser without workers inside workers), it does that.
 */
import { keepEdgesBlur } from './blur';

type Px = Uint8ClampedArray;

/** The blur's radius, and so how many rows each pass reaches */
const RADIUS = 4;
const HALO = 2 * RADIUS;

let pool: Worker[] | null = null;

/** The helpers, made the first time they're wanted (or ahead of time, so their code is loaded before it's needed) */
export function helpers(): Worker[] {
  if (pool) return pool;
  const cores = Math.min(8, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 1);
  pool = [];
  if (cores > 1 && typeof Worker !== 'undefined')
    try {
      for (let i = 0; i < cores; i++) pool.push(new Worker(new URL('./blur-worker.ts', import.meta.url), { type: 'module' }));
    } catch {
      for (const worker of pool) worker.terminate();
      pool = [];
    }
  return pool;
}

const run = (worker: Worker, band: Px, w: number, h: number) =>
  new Promise<Px>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<Px>) => resolve(e.data);
    worker.onerror = (e) => reject(new Error(e.message || 'A blur helper failed'));
    worker.postMessage({ px: band, w, h }, [band.buffer]);
  });

export async function blurTwice(px: Px, w: number, h: number): Promise<Px> {
  const workers = helpers();
  // Bands much thinner than the halo spend more time on the halo than on their own rows
  const bands = Math.min(workers.length, Math.floor(h / (HALO * 2)));
  if (bands < 2) return keepEdgesBlur(keepEdgesBlur(px, w, h), w, h);

  const out = new Uint8ClampedArray(px.length);
  const rowBytes = w * 4;
  try {
    await Promise.all(
      Array.from({ length: bands }, async (_, b) => {
        const y0 = Math.round((h * b) / bands);
        const y1 = Math.round((h * (b + 1)) / bands);
        const from = Math.max(0, y0 - HALO);
        const to = Math.min(h, y1 + HALO);
        const band = px.slice(from * rowBytes, to * rowBytes);
        const done = await run(workers[b], band, w, to - from);
        out.set(done.subarray((y0 - from) * rowBytes, (y1 - from) * rowBytes), y0 * rowBytes);
      }),
    );
  } catch {
    // A helper failed (blocked, or out of memory): don't use them again, and blur here instead
    for (const worker of workers) worker.terminate();
    pool = [];
    return keepEdgesBlur(keepEdgesBlur(px, w, h), w, h);
  }
  return out;
}
