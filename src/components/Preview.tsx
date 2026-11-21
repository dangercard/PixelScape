import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Result } from '../useConverter';

interface PreviewProps {
  result: Result;
  /** Shown instead while comparing: the photo's crop */
  original: { photo: ImageBitmap; crop: { x: number; y: number; w: number; h: number } } | null;
  comparing: boolean;
}

/** The frame's padding, on each side */
const PAD = 12;

/**
 * The pixel art, as large as fits its frame. The frame's size comes from the space it's given, never from the art,
 * so changing the art's size (or pixel size) doesn't move anything around it. The art is enlarged by a whole number
 * where that fills most of the frame (so every pixel is the same size), else exactly to fit. While comparing, the
 * photo's crop is drawn in its place at the same size.
 */
const Preview: React.FC<PreviewProps> = ({ result, original, comparing }) => {
  const frame = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const photo = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = frame.current!;
    const measure = () => setRoom({ w: Math.max(0, el.clientWidth - 2 * PAD), h: Math.max(0, el.clientHeight - 2 * PAD) });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const fit = Math.min(room.w / result.width, room.h / result.height);
  const whole = Math.floor(fit);
  // A whole number unless that would leave more than 15% of the frame empty
  const scale = whole >= 1 && whole / fit >= 0.85 ? whole : fit;
  const shownW = Math.max(1, Math.round(result.width * scale));
  const shownH = Math.max(1, Math.round(result.height * scale));

  useEffect(() => {
    const c = art.current!;
    c.width = result.width;
    c.height = result.height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(result.pixels), result.width, result.height), 0, 0);
  }, [result]);

  useEffect(() => {
    if (!comparing || !original || !photo.current) return;
    const c = photo.current;
    const ratio = window.devicePixelRatio || 1;
    c.width = Math.round(shownW * ratio);
    c.height = Math.round(shownH * ratio);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const { x, y, w, h } = original.crop;
    ctx.drawImage(original.photo, x, y, w, h, 0, 0, c.width, c.height);
  }, [comparing, original, shownW, shownH]);

  return (
    <div className="result pane-body" ref={frame} style={{ padding: PAD }}>
      <div className="preview-stage" style={{ width: shownW, height: shownH }}>
        <canvas ref={art} className="preview-art" style={{ width: shownW, height: shownH }} />
        {comparing && original && <canvas ref={photo} className="preview-photo" style={{ width: shownW, height: shownH }} />}
      </div>
    </div>
  );
};

export default Preview;
