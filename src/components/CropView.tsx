import { useEffect, useRef } from 'react';
import { type Crop, cropRect } from '../crop';

interface CropViewProps {
  url: string;
  photoW: number;
  photoH: number;
  aspect: number;
  crop: Crop;
  onChange: (crop: Crop) => void;
  /** The background mask over the whole photo (see BackgroundMask), drawn tinted over it */
  mask?: { w: number; h: number; data: Uint8Array } | null;
  /** While picking, a click on the photo picks background there (0–1 across and down) instead of moving the crop */
  picking?: boolean;
  onPick?: (x: number, y: number) => void;
}

/**
 * The photo with the part being converted outlined: drag it to move, the slider to zoom. Background picked so far
 * is tinted; while picking, clicks pick more. The photo is drawn at exactly its own shape, as large as fits the
 * space it's given (a size container), so the outline, the tint and clicks all line up with it.
 */
const CropView: React.FC<CropViewProps> = ({ url, photoW, photoH, aspect, crop, onChange, mask, picking, onPick }) => {
  const box = useRef<HTMLDivElement>(null);
  const tint = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = tint.current;
    if (!c || !mask) return;
    c.width = mask.w;
    c.height = mask.h;
    const img = new ImageData(mask.w, mask.h);
    for (let p = 0; p < mask.data.length; p++)
      if (mask.data[p]) img.data.set([255, 64, 200, 150], p * 4);
    c.getContext('2d')!.putImageData(img, 0, 0);
  }, [mask]);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const r = cropRect(crop, photoW, photoH, aspect);

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    // Start from where the rectangle really is (the stored center can sit past an edge)
    drag.current = { x: e.clientX, y: e.clientY, cx: (r.x + r.w / 2) / photoW, cy: (r.y + r.h / 2) / photoH };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const rect = box.current?.getBoundingClientRect();
    if (!d || !rect) return;
    const halfW = r.w / photoW / 2;
    const halfH = r.h / photoH / 2;
    onChange({
      ...crop,
      cx: Math.max(halfW, Math.min(1 - halfW, d.cx + (e.clientX - d.x) / rect.width)),
      cy: Math.max(halfH, Math.min(1 - halfH, d.cy + (e.clientY - d.y) / rect.height)),
    });
  };
  const onPointerUp = () => (drag.current = null);

  const ratio = photoW / photoH;
  return (
    <>
      <div className="pane-body crop-frame">
        <div
          className={`crop-photo${picking ? ' picking' : ''}`}
          style={{ aspectRatio: `${photoW} / ${photoH}`, width: `min(100cqw, calc(100cqh * ${ratio}))` }}
          ref={box}
          onClick={(e) => {
            if (!picking || !onPick) return;
            const rect = e.currentTarget.getBoundingClientRect();
            onPick((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
          }}
        >
          <img src={url} alt="Your photo" draggable={false} />
          {mask && <canvas ref={tint} className="crop-tint" aria-hidden="true" />}
          <div
            className="crop-rect"
            style={{
              left: `${(r.x / photoW) * 100}%`,
              top: `${(r.y / photoH) * 100}%`,
              width: `${(r.w / photoW) * 100}%`,
              height: `${(r.h / photoH) * 100}%`,
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            role="slider"
            aria-label="Crop position: drag, or use the arrow keys"
            aria-valuetext={`${Math.round(crop.cx * 100)}% across, ${Math.round(crop.cy * 100)}% down`}
            tabIndex={0}
            onKeyDown={(e) => {
              const step = 0.02;
              const moves: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                ArrowUp: [0, -step],
                ArrowDown: [0, step],
              };
              const m = moves[e.key];
              if (!m) return;
              e.preventDefault();
              onChange({ ...crop, cx: Math.max(0, Math.min(1, crop.cx + m[0])), cy: Math.max(0, Math.min(1, crop.cy + m[1])) });
            }}
          />
        </div>
      </div>
      <label className="slider pane-foot">
        <span>Zoom</span>
        <input
          type="range"
          min={1}
          max={4}
          step={0.05}
          value={crop.zoom}
          onChange={(e) => onChange({ ...crop, zoom: Number(e.target.value) })}
        />
        <output>{crop.zoom.toFixed(1)}×</output>
      </label>
    </>
  );
};

export default CropView;
