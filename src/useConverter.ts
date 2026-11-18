import { useEffect, useRef, useState } from 'react';
import type { Settings } from './pixelate/settings';
import type { Request, Response } from './pixelate/worker';
import ConverterWorker from './pixelate/worker?worker';

export interface Result {
  pixels: Uint8ClampedArray;
  palette: number[];
  width: number;
  height: number;
  ms: number;
}

/**
 * Converts `photo` with `settings` in a worker, again whenever either changes. While one conversion runs, only the
 * newest settings wait for it (in-between ones are skipped), so dragging a slider doesn't queue up dozens.
 */
export function useConverter(photo: ImageBitmap | null, settings: Settings | null) {
  const send = useRef<((req: Request) => void) | null>(null);
  const busy = useRef(false);
  const waiting = useRef<Request | null>(null);
  const sentPhoto = useRef<ImageBitmap | null>(null);
  const lastId = useRef(0);
  const [result, setResult] = useState<Result | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const worker = new ConverterWorker();
    const post = (req: Request) => {
      busy.current = true;
      worker.postMessage(req);
    };
    send.current = (req) => {
      setStep('Starting');
      // A waiting new photo is kept when newer settings replace its request
      if (busy.current) waiting.current = { ...req, photo: req.photo ?? waiting.current?.photo };
      else post(req);
    };
    worker.onmessage = (e: MessageEvent<Response>) => {
      const msg = e.data;
      if (msg.kind === 'progress') {
        if (msg.id === lastId.current) setStep(msg.step);
        return;
      }
      busy.current = false;
      if (msg.kind === 'done') {
        setResult({ pixels: msg.pixels, palette: msg.palette, width: msg.width, height: msg.height, ms: msg.ms });
        setError(null);
      } else setError(msg.message);
      const req = waiting.current;
      waiting.current = null;
      if (req) post(req);
      else setStep(null);
    };
    return () => {
      worker.terminate();
      send.current = null;
      sentPhoto.current = null;
      busy.current = false;
      waiting.current = null;
    };
  }, []);

  useEffect(() => {
    if (!photo || !settings) return;
    const req: Request = { id: ++lastId.current, settings };
    if (photo !== sentPhoto.current) {
      // A new photo goes along once (copied, not transferred, so the page keeps its own)
      sentPhoto.current = photo;
      req.photo = photo;
    }
    send.current?.(req);
  }, [photo, settings]);

  return { result, step, error };
}
