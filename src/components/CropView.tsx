import { useEffect, useRef, useState } from 'react';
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
  /** While picking: what a click at a spot would pick (a mask like `mask`), shown before the click */
  preview?: (x: number, y: number) => MaskLike | null;
}

type MaskLike = { w: number; h: number; data: Uint8Array };

/**
 * Draws a mask over the photo at the canvas's own (screen) resolution: `fill` over what it covers and a `line` along
 * its edge, about a CSS pixel wide, so where it stops can be seen. RGBA, 0–255.
 */
function drawMask(c: HTMLCanvasElement, m: MaskLike | null, fill: number[], line: number[], dpr: number) {
  const ctx = c.getContext('2d')!;
  const { width: cw, height: ch } = c;
  if (!m || !cw || !ch) {
    ctx.clearRect(0, 0, cw, ch);
    return;
  }
  // What the mask covers, at each screen pixel (nearest)
  const on = new Uint8Array(cw * ch);
  const col = new Int32Array(cw);
  for (let x = 0; x < cw; x++) col[x] = Math.min(m.w - 1, Math.floor(((x + 0.5) / cw) * m.w));
  for (let y = 0; y < ch; y++) {
    const row = Math.min(m.h - 1, Math.floor(((y + 0.5) / ch) * m.h)) * m.w;
    for (let x = 0; x < cw; x++) on[y * cw + x] = m.data[row + col[x]] ? 1 : 0;
  }
  const r = Math.max(1, Math.round(dpr));
  const img = ctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const p = y * cw + x;
      if (!on[p]) continue;
      // Its edge: within r of something it doesn't cover (not the photo's own edge)
      let edge = false;
      for (let d = 1; d <= r && !edge; d++)
        edge =
          (x - d >= 0 && !on[p - d]) || (x + d < cw && !on[p + d]) || (y - d >= 0 && !on[p - d * cw]) || (y + d < ch && !on[p + d * cw]);
      img.data.set(edge ? line : fill, p * 4);
    }
  ctx.putImageData(img, 0, 0);
}

/**
 * The photo with the part being converted outlined: drag it to move, the slider to zoom. Background picked so far
 * is tinted pink with its edge outlined; while picking, what a click would pick shows in blue first, and clicks pick
 * it. The photo is drawn at exactly its own shape, as large as fits the space it's given (a size container), so the
 * outline, the tint and clicks all line up with it.
 */
const CropView: React.FC<CropViewProps> = ({ url, photoW, photoH, aspect, crop, onChange, mask, picking, onPick, preview }) => {
  const box = useRef<HTMLDivElement>(null);
  const tint = useRef<HTMLCanvasElement>(null);

  const hover = useRef<HTMLCanvasElement>(null);
  // The photo's size on screen, in device pixels: what the overlays are drawn at
  const [screen, setScreen] = useState({ w: 0, h: 0, dpr: 1 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const dpr = window.devicePixelRatio || 1;
      setScreen({ w: Math.round(entry.contentRect.width * dpr), h: Math.round(entry.contentRect.height * dpr), dpr });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // What's picked: tinted, with its edge drawn
  useEffect(() => {
    const c = tint.current;
    if (!c) return;
    c.width = screen.w;
    c.height = screen.h;
    drawMask(c, mask ?? null, [255, 64, 200, 110], [255, 40, 190, 255], screen.dpr);
  }, [mask, screen]);

  // While picking, what a click where the pointer is would pick
  const shown = useRef<{ m: MaskLike; x: number; y: number } | null>(null);
  const pending = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef(0);
  const clearPreview = () => {
    pending.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    shown.current = null;
    const c = hover.current;
    if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
  };
  const showPreview = (x: number, y: number) => {
    pending.current = { x, y };
    // At most once a frame, for where the pointer is by then
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const at = pending.current;
      const c = hover.current;
      if (!at || !c || !preview) return;
      // Still inside the area shown: a click there picks much the same, so it stays (a big area is slow to redo)
      const s = shown.current;
      if (s && s.m.data[Math.min(s.m.h - 1, Math.floor(at.y * s.m.h)) * s.m.w + Math.min(s.m.w - 1, Math.floor(at.x * s.m.w))]) return;
      const m = preview(at.x, at.y);
      // The preview's memory is reused by the next one, so keep a copy
      shown.current = m ? { m: { ...m, data: m.data.slice() }, x: at.x, y: at.y } : null;
      c.width = screen.w;
      c.height = screen.h;
      drawMask(c, shown.current?.m ?? null, [0, 220, 255, 90], [0, 220, 255, 255], screen.dpr);
    });
  };
  // A new pick, tolerance or photo changes what a spot would pick
  useEffect(clearPreview, [preview, picking, mask]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /** Where an event is on the photo, 0–1 across and down */
  const spot = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  };
  const pressed = useRef(false);

  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const r = cropRect(crop, photoW, photoH, aspect);
  const place = {
    left: `${(r.x / photoW) * 100}%`,
    top: `${(r.y / photoH) * 100}%`,
    width: `${(r.w / photoW) * 100}%`,
    height: `${(r.h / photoH) * 100}%`,
  };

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
          // Picking: hovering (or, on a touch screen, pressing) shows what a click would pick; letting go picks it
          onPointerDown={(e) => {
            if (!picking) return;
            pressed.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            const { x, y } = spot(e);
            showPreview(x, y);
          }}
          onPointerMove={(e) => {
            if (!picking || (e.pointerType !== 'mouse' && !pressed.current)) return;
            const { x, y } = spot(e);
            showPreview(x, y);
          }}
          onPointerUp={(e) => {
            if (!picking || !pressed.current || !onPick) return;
            pressed.current = false;
            const { x, y } = spot(e);
            if (x < 0 || x > 1 || y < 0 || y > 1) return;
            // Inside the area shown, the pick is the one shown: from the spot it was worked out for (the preview
            // isn't redone while the pointer stays inside it, and another spot's color can pick a different area)
            const s = shown.current;
            const inside = s && s.m.data[Math.min(s.m.h - 1, Math.floor(y * s.m.h)) * s.m.w + Math.min(s.m.w - 1, Math.floor(x * s.m.w))];
            if (s && inside) onPick(s.x, s.y);
            else onPick(x, y);
          }}
          onPointerCancel={() => {
            pressed.current = false;
            clearPreview();
          }}
          onPointerLeave={(e) => {
            if (!pressed.current || e.pointerType === 'mouse') clearPreview();
          }}
        >
          <img src={url} alt="Your photo" draggable={false} />
          <canvas ref={tint} className="crop-tint" aria-hidden="true" />
          {picking && <canvas ref={hover} className="crop-tint" aria-hidden="true" />}
          <div className="crop-dim" aria-hidden="true">
            <div style={place} />
          </div>
          <div
            className="crop-rect"
            style={place}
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
