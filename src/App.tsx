import { useCallback, useEffect, useMemo, useState } from 'react';
import CropView from './components/CropView';
import { type Crop, cropRect } from './crop';
import Preview from './components/Preview';
import { downloadPng } from './download';
import { LOOKS, type Look, type Settings } from './pixelate/settings';
import { useConverter } from './useConverter';
import './App.css';

const SIZES = [
  { label: 'Game scene', w: 480, h: 230 },
  { label: 'Wide', w: 320, h: 180 },
  { label: 'Wide, more detail', w: 480, h: 270 },
  { label: 'Square', w: 256, h: 256 },
  { label: 'Portrait', w: 240, h: 300 },
  { label: 'Phone', w: 180, h: 390 },
];
const MAX_SIDE = 640;
const MIN_SIDE = 16;

/** The fine-tuning, as each look starts out */
const tuning = (look: Look) => ({
  ...LOOKS[look],
  colors: 32,
  match: 0.5,
  shadows: 1,
  sky: true,
  smoothing: 3,
  despeckle: look === 'bright',
});

interface Photo {
  bitmap: ImageBitmap;
  url: string;
  name: string;
}

const App: React.FC = () => {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 480, h: 230 });
  const [custom, setCustom] = useState(false);
  const [crop, setCrop] = useState<Crop>({ cx: 0.5, cy: 0.5, zoom: 1 });
  const [look, setLook] = useState<Look>('bright');
  const [tune, setTune] = useState(() => tuning('bright'));
  const [more, setMore] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [scale, setScale] = useState(4);
  const [dragging, setDragging] = useState(false);

  const open = useCallback(async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setLoadError("That doesn't look like a picture. Try a JPG, PNG or WebP.");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      setPhoto((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { bitmap, url: URL.createObjectURL(file), name: file.name.replace(/\.[^.]+$/, '') || 'picture' };
      });
      setCrop({ cx: 0.5, cy: 0.5, zoom: 1 });
      setLoadError(null);
    } catch {
      setLoadError("That picture couldn't be opened. Try a JPG, PNG or WebP.");
    }
  }, []);

  // Pasting a picture opens it too
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) open(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open]);

  const rect = useMemo(
    () => (photo ? cropRect(crop, photo.bitmap.width, photo.bitmap.height, size.w / size.h) : null),
    [photo, crop, size],
  );
  const settings = useMemo<Settings | null>(
    () =>
      rect && {
        width: size.w,
        height: size.h,
        look,
        crop: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) },
        ...tune,
      },
    [rect, size, look, tune],
  );
  const { result, step, error } = useConverter(photo?.bitmap ?? null, settings);

  const chooseLook = (l: Look) => {
    setLook(l);
    setTune(tuning(l));
  };
  const set = <K extends keyof typeof tune>(key: K, value: (typeof tune)[K]) => setTune((t) => ({ ...t, [key]: value }));
  const side = (v: string) => Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(Number(v) || MIN_SIDE)));
  const maxScale = result ? Math.max(1, Math.floor(4096 / Math.max(result.width, result.height))) : 8;

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    open(e.dataTransfer.files[0]);
  };

  return (
    <div
      className={`app${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header className="top">
        <h1>Pixel Scenes</h1>
        <p>Turn a photo into a pixel-art scene. Everything happens in your browser: your pictures never leave your device.</p>
      </header>

      {!photo ? (
        <label className="drop">
          <input type="file" accept="image/*" onChange={(e) => open(e.target.files?.[0])} />
          <span className="drop-title">Choose a photo</span>
          <span className="drop-hint">or drop one here, or paste it</span>
          <span className="drop-tip">Wide landscapes (sky, hills, water) come out best.</span>
          {loadError && <span className="error">{loadError}</span>}
        </label>
      ) : (
        <main className="work">
          <section className="column">
            <h2>Your photo</h2>
            <CropView
              url={photo.url}
              photoW={photo.bitmap.width}
              photoH={photo.bitmap.height}
              aspect={size.w / size.h}
              crop={crop}
              onChange={setCrop}
            />
            <label className="button ghost">
              <input type="file" accept="image/*" onChange={(e) => open(e.target.files?.[0])} />
              Another photo
            </label>
            {loadError && <p className="error">{loadError}</p>}

            <h2>Size</h2>
            <div className="chips">
              {SIZES.map((s) => (
                <button
                  key={s.label}
                  className={`chip${!custom && size.w === s.w && size.h === s.h ? ' on' : ''}`}
                  onClick={() => {
                    setCustom(false);
                    setSize({ w: s.w, h: s.h });
                  }}
                >
                  {s.label} <small>{s.w}×{s.h}</small>
                </button>
              ))}
              <button className={`chip${custom ? ' on' : ''}`} onClick={() => setCustom(true)}>
                Custom
              </button>
            </div>
            {custom && (
              <div className="custom">
                <label>
                  Width
                  <input type="number" min={MIN_SIDE} max={MAX_SIDE} defaultValue={size.w} onBlur={(e) => setSize((s) => ({ ...s, w: side(e.target.value) }))} />
                </label>
                ×
                <label>
                  Height
                  <input type="number" min={MIN_SIDE} max={MAX_SIDE} defaultValue={size.h} onBlur={(e) => setSize((s) => ({ ...s, h: side(e.target.value) }))} />
                </label>
                <span className="muted">pixels, {MIN_SIDE}–{MAX_SIDE}</span>
              </div>
            )}
          </section>

          <section className="column">
            <h2>Pixel art</h2>
            <div className="result">
              {result ? (
                <Preview result={result} original={rect && { photo: photo.bitmap, crop: rect }} comparing={comparing} />
              ) : (
                <div className="result-empty">Working…</div>
              )}
              <div className="status" aria-live="polite">
                {error ? <span className="error">{error}</span> : step ? `${step}…` : result && `${result.width}×${result.height}, ${result.palette.length} colors`}
              </div>
            </div>
            <div className="actions">
              <button
                className="button ghost"
                onPointerDown={() => setComparing(true)}
                onPointerUp={() => setComparing(false)}
                onPointerLeave={() => setComparing(false)}
                onKeyDown={(e) => e.key === ' ' && setComparing(true)}
                onKeyUp={() => setComparing(false)}
                disabled={!result}
              >
                Hold to compare
              </button>
              <span className="spacer" />
              <label className="select">
                <select value={Math.min(scale, maxScale)} onChange={(e) => setScale(Number(e.target.value))}>
                  {[1, 2, 4, 8].filter((s) => s <= maxScale).map((s) => (
                    <option key={s} value={s}>
                      {s}× {result ? `(${result.width * s}×${result.height * s})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button className="button" disabled={!result} onClick={() => result && downloadPng(result, Math.min(scale, maxScale), photo.name)}>
                Download PNG
              </button>
            </div>

            <h2>Look</h2>
            <div className="chips">
              <button className={`chip${look === 'bright' ? ' on' : ''}`} onClick={() => chooseLook('bright')}>
                Bright game scene
              </button>
              <button className={`chip${look === 'faded' ? ' on' : ''}`} onClick={() => chooseLook('faded')}>
                Faded photo
              </button>
            </div>

            <Slider label="Colors" min={2} max={64} step={1} value={tune.colors} onChange={(v) => set('colors', v)} />
            {look === 'bright' && (
              <>
                <Slider label="Smoothing" hint="How much small detail is painted over" min={1} max={6} step={0.5} value={tune.smoothing} onChange={(v) => set('smoothing', v)} />
                <label className="check">
                  <input type="checkbox" checked={tune.sky} onChange={(e) => set('sky', e.target.checked)} />
                  Turn a grey sky blue
                </label>
              </>
            )}

            <button className="link" onClick={() => setMore((m) => !m)} aria-expanded={more}>
              {more ? 'Fewer settings' : 'More settings'}
            </button>
            {more && (
              <div className="more">
                <Slider label="Saturation" min={0} max={2} step={0.05} value={tune.saturation} onChange={(v) => set('saturation', v)} />
                <Slider label="Contrast" min={0.5} max={1.5} step={0.05} value={tune.contrast} onChange={(v) => set('contrast', v)} />
                <Slider label="Brightness" min={0.7} max={1.3} step={0.02} value={tune.brightness} onChange={(v) => set('brightness', v)} />
                {look === 'bright' && (
                  <>
                    <Slider label="Game colors" hint="How far the colors move toward a game-like palette" min={0} max={1} step={0.05} value={tune.match} onChange={(v) => set('match', v)} />
                    <Slider label="Shadows" hint="Lower lifts dark areas (good for caves and shade)" min={0.5} max={1.3} step={0.05} value={tune.shadows} onChange={(v) => set('shadows', v)} />
                  </>
                )}
                <label className="check">
                  <input type="checkbox" checked={tune.despeckle} onChange={(e) => set('despeckle', e.target.checked)} />
                  Clean up stray single pixels
                </label>
                <button className="link" onClick={() => setTune(tuning(look))}>
                  Reset to the look's defaults
                </button>
              </div>
            )}

            {result && (
              <div className="palette" aria-label="Palette">
                {result.palette.map((c) => (
                  <i key={c} style={{ background: `#${c.toString(16).padStart(6, '0')}` }} title={`#${c.toString(16).padStart(6, '0')}`} />
                ))}
              </div>
            )}
          </section>
        </main>
      )}

      <footer className="foot muted">No uploads, no account: the conversion runs on your device.</footer>
    </div>
  );
};

interface SliderProps {
  label: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}

const Slider: React.FC<SliderProps> = ({ label, hint, min, max, step, value, onChange }) => (
  <label className="slider" title={hint}>
    <span>{label}</span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    <output>{Number.isInteger(step) ? value : value.toFixed(2)}</output>
  </label>
);

export default App;
