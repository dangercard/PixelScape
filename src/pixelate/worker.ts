/// <reference lib="webworker" />
// Runs the conversion off the page's thread, so the sliders stay responsive while it works
import { helpers } from './blur-pool';
import { forgetPhoto, pixelate } from './pipeline';
import type { Settings } from './settings';

export type Request = { id: number; photo?: ImageBitmap; backdrop?: ImageBitmap; settings: Settings };
export type Response =
  | { id: number; kind: 'progress'; step: string }
  | { id: number; kind: 'done'; pixels: Uint8ClampedArray; palette: number[]; width: number; height: number; ms: number }
  | { id: number; kind: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
// Start the blur's helpers now, so they're loaded by the first conversion
helpers();
/** The photo, sent once and kept for every conversion after */
let photo: ImageBitmap | null = null;
/** The picture to put behind the subject ('image' background), the same way */
let backdrop: ImageBitmap | null = null;

ctx.addEventListener('message', async (e: MessageEvent<Request>) => {
  const { id, settings } = e.data;
  if (e.data.photo) {
    photo?.close();
    photo = e.data.photo;
    forgetPhoto();
  }
  if (e.data.backdrop) {
    backdrop?.close();
    backdrop = e.data.backdrop;
  }
  if (!photo) {
    ctx.postMessage({ id, kind: 'error', message: 'No photo yet' } satisfies Response);
    return;
  }
  const started = performance.now();
  try {
    const { pixels, palette } = await pixelate(photo, settings, (step) => ctx.postMessage({ id, kind: 'progress', step } satisfies Response), backdrop);
    ctx.postMessage(
      {
        id,
        kind: 'done',
        pixels,
        palette,
        width: settings.width,
        height: settings.height,
        ms: performance.now() - started,
      } satisfies Response,
      [pixels.buffer],
    );
  } catch (err) {
    ctx.postMessage({ id, kind: 'error', message: (err as Error).message } satisfies Response);
  }
});
