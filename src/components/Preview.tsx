import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Result } from '../useConverter';

interface PreviewProps {
  result: Result;
  /** Shown instead while comparing: the photo's crop */
  original: { photo: ImageBitmap; crop: { x: number; y: number; w: number; h: number } } | null;
  comparing: boolean;
}

/**
 * The pixel art, enlarged by a whole number where it fits (so every pixel is the same size) and crisp. While
 * comparing, the photo's crop is drawn in its place at the same size.
 */
const Preview: React.FC<PreviewProps> = ({ result, original, comparing }) => {
  const frame = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const photo = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState(0);

  useLayoutEffect(() => {
    const el = frame.current!;
    const observer = new ResizeObserver(() => setRoom(el.clientWidth));
    observer.observe(el);
    setRoom(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  // As wide as there's room for, and no taller than most of the window (for tall sizes like Phone)
  const fit = Math.min(room / result.width, (window.innerHeight * 0.7) / result.height);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  const shownW = Math.round(result.width * scale);
  const shownH = Math.round(result.height * scale);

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
    <div className="preview" ref={frame}>
      <div className="preview-stage" style={{ width: shownW, height: shownH }}>
        <canvas ref={art} className="preview-art" style={{ width: shownW, height: shownH }} />
        {comparing && original && <canvas ref={photo} className="preview-photo" style={{ width: shownW, height: shownH }} />}
      </div>
    </div>
  );
};

export default Preview;
