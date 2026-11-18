import { useRef } from 'react';
import { type Crop, cropRect } from '../crop';

interface CropViewProps {
  url: string;
  photoW: number;
  photoH: number;
  aspect: number;
  crop: Crop;
  onChange: (crop: Crop) => void;
}

/** The photo with the part being converted outlined: drag it to move, the slider to zoom */
const CropView: React.FC<CropViewProps> = ({ url, photoW, photoH, aspect, crop, onChange }) => {
  const box = useRef<HTMLDivElement>(null);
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

  return (
    <div className="crop">
      <div className="crop-photo" ref={box}>
        <img src={url} alt="Your photo" draggable={false} />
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
      <label className="slider">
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
    </div>
  );
};

export default CropView;
