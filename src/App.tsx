import { useCallback, useEffect, useMemo, useState } from 'react';
import { type Analysis, analyse, backgroundMask, pickPreview, prepareForPicking, type Seed } from './background';
import CropView from './components/CropView';
import { type Crop, cropRect } from './crop';
import Preview from './components/Preview';
import { downloadPng } from './download';
import { HEIC, IMAGE_NAME, loadPhoto } from './photo';
import { hexLines, PALETTE_FILES, readPaletteFile } from './paletteFile';
import { SHADOW_DIRECTIONS, takesShadow } from './pixelate/shadow';
import {
  DITHERS,
  type BackgroundFill,
  type Dither,
  type Look,
  type Matching,
  type Outline,
  PALETTES,
  parseHexes,
  type Settings,
  type SubjectOutline,
} from './pixelate/settings';
import Landing from './components/Landing';
import {
  DEFAULT_BACKGROUND,
  DEFAULT_STYLE,
  MAX_SIDE,
  MIN_SIDE,
  artSize,
  maxPixelSize as maxPixelSizeFor,
  photoSize,
  type Recipe,
  recipeSize,
  SIZES,
  tuning,
} from './defaults';
import { useConverter } from './useConverter';
import './App.css';

interface Photo {
  bitmap: ImageBitmap;
  url: string;
  name: string;
  /** A small copy, for picking background (see background.ts) */
  analysis: Analysis;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const fromHex = (v: string) => parseInt(v.slice(1), 16);

const App: React.FC = () => {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 480, h: 230 });
  /** Which size chip is on: 'photo', a preset's label, or 'custom' */
  const [sizeKind, setSizeKind] = useState('photo');
  /** How many of the size's pixels each art pixel covers: higher is chunkier */
  const [pickedPixelSize, setPixelSize] = useState(1);
  /** As chunky as the size allows */
  const maxPixelSize = maxPixelSizeFor(size);
  const pixelSize = Math.min(pickedPixelSize, maxPixelSize);
  const art = artSize(size, pixelSize);
  const [crop, setCrop] = useState<Crop>({ cx: 0.5, cy: 0.5, zoom: 1 });
  const [look, setLook] = useState<Look>('bright');
  const [tune, setTune] = useState(() => tuning('bright'));
  /** 'auto', a preset palette's id, or 'custom' */
  const [paletteId, setPaletteId] = useState('auto');
  const [customHexes, setCustomHexes] = useState('#1a1c2c #5d275d #b13e53 #ef7d57 #ffcd75 #a7f070 #38b764 #257179');
  /** Why the last palette file couldn't be used, or a note on the one that was */
  const [paletteNote, setPaletteNote] = useState<{ text: string; error: boolean } | null>(null);
  const loadPalette = async (file: File) => {
    try {
      const colors = await readPaletteFile(file);
      setCustomHexes(hexLines(colors));
      setPaletteNote({ text: `Loaded ${colors.length} colors from ${file.name}`, error: false });
    } catch (e) {
      setPaletteNote({ text: e instanceof Error ? e.message : String(e), error: true });
    }
  };
  /** Palette and line choices: kept when the look changes or is reset */
  const [style, setStyle] = useState(DEFAULT_STYLE);
  const restyle = <K extends keyof typeof style>(key: K, value: (typeof style)[K]) => setStyle((st) => ({ ...st, [key]: value }));
  const { dither } = style;
  const [more, setMore] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [scale, setScale] = useState(4);
  const [bgFill, setBgFill] = useState<BackgroundFill>(DEFAULT_BACKGROUND.fill);
  const [bgColor, setBgColor] = useState(DEFAULT_BACKGROUND.color);
  const [bgColor2, setBgColor2] = useState(DEFAULT_BACKGROUND.color2);
  const [bgOutline, setBgOutline] = useState<SubjectOutline>(DEFAULT_BACKGROUND.outline);
  const [bgOutlineWidth, setBgOutlineWidth] = useState(DEFAULT_BACKGROUND.outlineWidth);
  const [antiAlias, setAntiAlias] = useState(DEFAULT_BACKGROUND.antiAlias);
  const shadowChoices = (bg: typeof DEFAULT_BACKGROUND) => ({
    shadow: bg.shadow,
    shadowDirection: bg.shadowDirection,
    shadowDistance: bg.shadowDistance,
    shadowSoftness: bg.shadowSoftness,
    shadowStrength: bg.shadowStrength,
  });
  /** The drop shadow's choices (see Background) */
  const [shadow, setShadow] = useState(() => shadowChoices(DEFAULT_BACKGROUND));
  const setShadowPart = <K extends keyof typeof shadow>(key: K, value: (typeof shadow)[K]) => setShadow((old) => ({ ...old, [key]: value }));
  /** The picture behind the subject, for an 'image' background */
  const [backdrop, setBackdrop] = useState<{ id: number; bitmap: ImageBitmap; name: string } | null>(null);
  const [backdropError, setBackdropError] = useState<string | null>(null);
  const centered = { backdropZoom: DEFAULT_BACKGROUND.backdropZoom, backdropX: DEFAULT_BACKGROUND.backdropX, backdropY: DEFAULT_BACKGROUND.backdropY };
  /** Where the picture behind sits: how far zoomed in, and the point of it at the middle (see Background) */
  const [placement, setPlacement] = useState(centered);
  /** While a placement slider is held, the picture is shown as a quick draft (see Settings) */
  const [placing, setPlacing] = useState(false);
  const openBackdrop = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { bitmap, url } = await loadPhoto(file);
      URL.revokeObjectURL(url);
      // The converter frees the one it had when this one reaches it; the page's old one is left to the browser to free
      // (closing it here could break a request still waiting to send it)
      setBackdrop((old) => ({ id: (old?.id ?? 0) + 1, bitmap, name: file.name }));
      // A new picture starts whole and centered
      setPlacement(centered);
      setBackdropError(null);
    } catch {
      setBackdropError(
        HEIC.test(file.type) || /\.hei[cf]$/i.test(file.name)
          ? "This browser can't open HEIC photos. Try it in Safari, or save the picture as a JPG first."
          : "That picture couldn't be opened. Try a JPG, PNG or WebP.",
      );
    }
  };
  const [seeds, setSeeds] = useState<Seed[]>([]);
  const [tolerance, setTolerance] = useState(DEFAULT_BACKGROUND.tolerance);
  const [picking, setPicking] = useState(false);
  const [dragging, setDragging] = useState(false);

  /** Every choice set from a recipe, for a photo of `w` × `h` (`example`: the example's own photo, see open) */
  const applyRecipe = useCallback((recipe: Recipe, w: number, h: number, example: boolean) => {
    const { kind, size: s } = recipeSize(recipe, w, h);
    setSizeKind(kind);
    setSize(s);
    setPixelSize(recipe.pixelSize ?? 1);
    setCrop(recipe.crop ?? { cx: 0.5, cy: 0.5, zoom: 1 });
    const l = recipe.look ?? 'bright';
    setLook(l);
    setTune({ ...tuning(l), ...recipe.tune });
    setPaletteId(recipe.paletteId ?? 'auto');
    if (recipe.customHexes) setCustomHexes(recipe.customHexes);
    setStyle({ ...DEFAULT_STYLE, ...recipe.style });
    const bg = { ...DEFAULT_BACKGROUND, ...recipe.background };
    setBgFill(bg.fill);
    setBgColor(bg.color);
    setBgColor2(bg.color2);
    setBgOutline(bg.outline);
    setBgOutlineWidth(bg.outlineWidth);
    setAntiAlias(bg.antiAlias);
    setShadow(shadowChoices(bg));
    setPlacement({ backdropZoom: bg.backdropZoom, backdropX: bg.backdropX, backdropY: bg.backdropY });
    setTolerance(bg.tolerance);
    // Background picked on another photo means nothing on this one
    const picked = example ? (recipe.seeds ?? []) : [];
    setSeeds(picked);
    // A recipe that changes the background, on a photo whose background isn't known yet: start picking it
    setPicking(bg.fill !== 'keep' && !picked.length);
    if (recipe.scale) setScale(recipe.scale);
  }, []);

  /**
   * Opens a picture. A new photo starts at its own size with nothing picked as background, keeping the other
   * choices; with a recipe (from an example card) every choice is set from it instead. `example` means the photo is
   * the example's own, so the recipe's picked spots apply.
   */
  const open = useCallback(async (file: File | undefined, recipe?: Recipe, example = false) => {
    if (!file) return;
    // Some systems give a file no type (HEIC, often): its name says what it is
    if (!file.type.startsWith('image/') && !IMAGE_NAME.test(file.name)) {
      setLoadError("That doesn't look like a picture. Try a JPG, PNG or WebP.");
      return;
    }
    try {
      const { bitmap, url } = await loadPhoto(file);
      // Made here, not in the state update: React may run an update twice, and these are costly or must be freed
      const next = { bitmap, url, name: file.name.replace(/\.[^.]+$/, '') || 'picture', analysis: analyse(bitmap) };
      setPhoto((old) => {
        if (old && old.url !== next.url) URL.revokeObjectURL(old.url);
        return next;
      });
      if (recipe) applyRecipe(recipe, bitmap.width, bitmap.height, example);
      else {
        // Background picked on the last photo means nothing on this one
        setSeeds([]);
        setPicking(false);
        setCrop({ cx: 0.5, cy: 0.5, zoom: 1 });
        // A new photo starts at its own size
        setSizeKind('photo');
        setSize(photoSize(bitmap.width, bitmap.height));
      }
      setLoadError(null);
    } catch {
      setLoadError(
        HEIC.test(file.type) || /\.hei[cf]$/i.test(file.name)
          ? "This browser can't open HEIC photos (the iPhone's usual format). Try it in Safari, or save the photo as a JPG first."
          : "That picture couldn't be opened. Try a JPG, PNG or WebP.",
      );
    }
  }, [applyRecipe]);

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
  const customColors = useMemo(() => parseHexes(customHexes), [customHexes]);
  const palette = useMemo(
    () =>
      paletteId === 'custom'
        ? customColors.length >= 2
          ? customColors
          : null
        : (PALETTES.find((p) => p.id === paletteId)?.colors ?? null),
    [paletteId, customColors],
  );
  // Picked spots only count when the background is being changed; areas transparent in the file always do
  const usePicks = bgFill !== 'keep';
  // Background is about to be picked: work out what picking needs while the page is idle, not on the first hover
  useEffect(() => {
    if (!photo || !usePicks || photo.analysis.lab) return;
    const an = photo.analysis;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => prepareForPicking(an));
    return () => cancel(id);
  }, [photo, usePicks]);
  const bgMask = useMemo(
    () => (photo ? backgroundMask(photo.analysis, usePicks ? seeds : [], tolerance) : null),
    [photo, seeds, tolerance, usePicks],
  );
  /** While picking: what a click at a spot would pick (see CropView); nothing on a spot that's picked already */
  const previewPick = useMemo(() => {
    if (!photo || !usePicks || !picking) return undefined;
    return (x: number, y: number) => {
      const m = bgMask;
      if (m && m.data[Math.min(m.h - 1, Math.floor(y * m.h)) * m.w + Math.min(m.w - 1, Math.floor(x * m.w))]) return null;
      // Worked out as the pick will be, with everything picked so far (see pickPreview)
      return pickPreview(photo.analysis, seeds, { x, y }, tolerance, m);
    };
  }, [photo, usePicks, picking, tolerance, bgMask, seeds]);
  const background = useMemo(
    () => ({ fill: bgFill, color: bgColor, color2: bgColor2, outline: bgOutline, outlineWidth: bgOutlineWidth, antiAlias, ...shadow, ...placement, mask: bgMask, backdropId: backdrop?.id ?? 0 }),
    [bgFill, bgColor, bgColor2, bgOutline, bgOutlineWidth, antiAlias, shadow, placement, bgMask, backdrop],
  );
  const settings = useMemo<Settings | null>(
    () =>
      rect && {
        width: art.w,
        height: art.h,
        look,
        crop: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) },
        ...tune,
        palette,
        ...style,
        background,
        draft: placing,
      },
    [rect, art.w, art.h, look, tune, palette, style, background, placing],
  );
  const { result, step, error } = useConverter(photo?.bitmap ?? null, settings, bgFill === 'image' ? (backdrop?.bitmap ?? null) : null);

  const chooseLook = (l: Look) => {
    setLook(l);
    setTune(tuning(l));
  };
  const set = <K extends keyof typeof tune>(key: K, value: (typeof tune)[K]) => setTune((t) => ({ ...t, [key]: value }));
  const side = (v: string) => Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(Number(v) || MIN_SIDE)));
  const maxScale = result ? Math.max(1, Math.floor(4096 / Math.max(result.width, result.height))) : 8;

  /** While developing: the current choices as a recipe for src/examples.ts, copied (see Recipe) */
  const [copied, setCopied] = useState(false);
  const copyRecipe = async () => {
    // 4 places: rounded further, a click near the subject's edge can move onto it (the background is picked on a
    // copy up to 2048 pixels a side, where 0.001 is 2 pixels) and its pick spill into the subject
    const round = (v: number) => Math.round(v * 10000) / 10000;
    const recipe: Recipe = {
      size: sizeKind === 'custom' ? size : sizeKind,
      pixelSize,
      crop: { cx: round(crop.cx), cy: round(crop.cy), zoom: round(crop.zoom) },
      look,
      tune,
      paletteId,
      ...(paletteId === 'custom' && { customHexes }),
      style,
      background: { fill: bgFill, color: bgColor, color2: bgColor2, outline: bgOutline, outlineWidth: bgOutlineWidth, antiAlias, ...shadow, ...placement, tolerance },
      seeds: seeds.map((p) => ({ x: round(p.x), y: round(p.y) })),
      scale,
    };
    // As TypeScript, colors in hex
    const text = JSON.stringify(recipe, (key, v) => (/^color2?$/.test(key) ? `0x${v.toString(16).padStart(6, '0')}` : v), 2)
      .replace(/"(0x[0-9a-f]{6})"/g, '$1')
      .replace(/"([a-zA-Z]\w*)":/g, '$1:')
      .replace(/"/g, "'")
      // Small objects (a crop, a picked spot) on one line
      .replace(/\{\n\s+([^{}\n]+(?:\n\s+[^{}\n]+){0,2})\n\s*\}/g, (_, inner: string) => `{ ${inner.replace(/,?\n\s+/g, ', ')} }`);
    console.log(`recipe: ${text},`);
    try {
      await navigator.clipboard.writeText(`recipe: ${text},`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Not allowed (e.g. the page isn't focused): it's in the console
    }
  };

  // Photo and result stacked or side by side, whichever shows the art larger: stacked when the art is wider than
  // the stage is (roughly the window, less the controls column and the header)
  const [windowSize, setWindowSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setWindowSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const stageW = Math.min(windowSize.w, 1440) - 32 - 24 - 380;
  const stageH = windowSize.h - 80;
  const stacked = size.w / size.h >= stageW / stageH;

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    open(e.dataTransfer.files[0]);
  };

  return (
    <div
      className={`app${photo ? ' editing' : ''}${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header className={`top${photo ? ' compact' : ''}`}>
        <h1>Pixelscape</h1>
        {photo && <span className="top-note muted">No uploads, no account, no BS.</span>}
      </header>

      {!photo ? (
        <Landing onOpen={open} error={loadError} />
      ) : (
        <main className={`work ${stacked ? 'stacked' : 'side'}`}>
          {/* The photo and the result, kept in view while the controls scroll */}
          <div className="stage">
            <section className="pane" aria-label="Your photo">
              <div className="pane-head">
                <h2>Your photo</h2>
                <label className="button ghost small">
                  <input type="file" accept="image/*" onChange={(e) => open(e.target.files?.[0])} />
                  Another photo
                </label>
              </div>
              <CropView
                url={photo.url}
                photoW={photo.bitmap.width}
                photoH={photo.bitmap.height}
                aspect={size.w / size.h}
                crop={crop}
                onChange={setCrop}
                mask={usePicks ? bgMask : null}
                picking={picking && usePicks}
                onPick={(x, y) => setSeeds((list) => [...list, { x, y }])}
                preview={previewPick}
              />
            </section>
            <section className="pane" aria-label="Result">
              <div className="pane-head">
                <h2>Result</h2>
                <div className="status" aria-live="polite">
                  {error ? <span className="error">{error}</span> : step ? `${step}…` : result && `${result.width}×${result.height}, ${result.palette.length} colors`}
                </div>
              </div>
              {result ? (
                <Preview result={result} original={rect && { photo: photo.bitmap, crop: rect }} comparing={comparing} />
              ) : (
                <div className="result pane-body">
                  <div className="result-empty">Working…</div>
                </div>
              )}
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
                {import.meta.env.DEV && (
                  <button className="button ghost" onClick={copyRecipe} title="Copy these settings as a recipe for src/examples.ts (only while developing)">
                    {copied ? 'Copied' : 'Copy recipe'}
                  </button>
                )}
                <button className="button" disabled={!result} onClick={() => result && downloadPng(result, Math.min(scale, maxScale), photo.name)}>
                  Download PNG
                </button>
              </div>
            </section>
          </div>

          {/* In two groups: on a narrow screen the background's go right under the photo (it's picked there), the
              rest under the result */}
          <aside className="controls">
            <div className="controls-group background">
              {loadError && <p className="error">{loadError}</p>}
              <h2>Background</h2>
              <label className="field">
                <span>Behind the subject</span>
                <span className="select">
                  <select value={bgFill} onChange={(e) => setBgFill(e.target.value as BackgroundFill)}>
                    <option value="keep">Keep the photo's</option>
                    <option value="transparent">Transparent</option>
                    <option value="color">Solid color</option>
                    <option value="gradient">Gradient</option>
                    <option value="fade">Faded (keeps it, washed out)</option>
                    <option value="image">Another picture…</option>
                  </select>
                </span>
              </label>
              {usePicks && (
                <>
                  <div className="bg-tools">
                    <button className={`button ghost${picking ? ' on' : ''}`} aria-pressed={picking} onClick={() => setPicking((on) => !on)}>
                      {picking ? 'Done picking' : 'Pick background'}
                    </button>
                    <button className="button ghost" disabled={!seeds.length} onClick={() => setSeeds((list) => list.slice(0, -1))}>
                      Undo
                    </button>
                    <button className="button ghost" disabled={!seeds.length} onClick={() => setSeeds([])}>
                      Clear
                    </button>
                  </div>
                  <p className="note hint muted">
                    {picking
                      ? 'Point at (or press on) the background in your photo: what you\'d pick shows in blue. Click (or let go) to pick it.'
                      : bgMask
                        ? 'What\'s picked is tinted pink on your photo, with its edge outlined. Pick more to add to it.'
                        : 'Nothing is background yet: press Pick background, then click it in your photo.'}
                  </p>
                  <Slider
                    label="Tolerance"
                    hint="How different a color can be from the spot you clicked and still count as background"
                    min={2}
                    max={40}
                    step={1}
                    value={tolerance}
                    onChange={setTolerance}
                  />
                  {bgFill === 'color' && (
                    <div className="colors">
                      <label>
                        Color
                        <input type="color" value={hex(bgColor)} onChange={(e) => setBgColor(fromHex(e.target.value))} />
                      </label>
                      {result && (
                        <span className="swatches" aria-label="Or one from the palette">
                          {result.palette.map((c) => (
                            <button key={c} style={{ background: hex(c) }} title={hex(c)} aria-label={`Use ${hex(c)}`} onClick={() => setBgColor(c)} />
                          ))}
                        </span>
                      )}
                    </div>
                  )}
                  {bgFill === 'image' && (
                    <div className="palette-file">
                      <label className="button ghost small">
                        {backdrop ? 'Change picture…' : 'Choose a picture…'}
                        <input
                          type="file"
                          accept="image/*"
                          hidden
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void openBackdrop(f);
                          }}
                        />
                      </label>
                      <span className={backdropError ? 'error' : 'muted'}>
                        {backdropError ?? (backdrop ? backdrop.name : 'Until you choose one, the background is transparent')}
                      </span>
                    </div>
                  )}
                  {bgFill === 'image' && backdrop && (
                    <div className="sub">
                      <Slider
                        label="Picture zoom"
                        onHold={setPlacing}
                        min={1}
                        max={4}
                        step={0.05}
                        value={placement.backdropZoom}
                        format={(v) => `${v.toFixed(1)}×`}
                        onChange={(v) => setPlacement((p) => ({ ...p, backdropZoom: v }))}
                      />
                      <Slider
                        label="Left to right"
                        onHold={setPlacing}
                        hint="Which part of the picture is in the middle, across"
                        min={0}
                        max={1}
                        step={0.01}
                        value={placement.backdropX}
                        format={percent}
                        onChange={(v) => setPlacement((p) => ({ ...p, backdropX: v }))}
                      />
                      <Slider
                        label="Top to bottom"
                        onHold={setPlacing}
                        hint="Which part of the picture is in the middle, down"
                        min={0}
                        max={1}
                        step={0.01}
                        value={placement.backdropY}
                        format={percent}
                        onChange={(v) => setPlacement((p) => ({ ...p, backdropY: v }))}
                      />
                      <button className="link" disabled={placement.backdropZoom === 1 && placement.backdropX === 0.5 && placement.backdropY === 0.5} onClick={() => setPlacement(centered)}>
                        Center it again
                      </button>
                    </div>
                  )}
                  {bgFill === 'gradient' && (
                    <div className="colors">
                      <label>
                        Top
                        <input type="color" value={hex(bgColor)} onChange={(e) => setBgColor(fromHex(e.target.value))} />
                      </label>
                      <label>
                        Bottom
                        <input type="color" value={hex(bgColor2)} onChange={(e) => setBgColor2(fromHex(e.target.value))} />
                      </label>
                    </div>
                  )}
                </>
              )}
              {!usePicks && photo.analysis.hasAlpha && <p className="note hint muted">The transparent parts of your picture stay transparent.</p>}
              {(usePicks || photo.analysis.hasAlpha) && (
                <>
                  {/* The edge: the line around it, and anti-aliasing, side by side */}
                  <div className="field-row">
                    <label className="field">
                      <span>Line around the subject</span>
                      <span className="select">
                        <select value={bgOutline} onChange={(e) => setBgOutline(e.target.value as SubjectOutline)}>
                          <option value="off">None</option>
                          <option value="dark">Dark</option>
                          <option value="white">White (sticker edge)</option>
                        </select>
                      </span>
                    </label>
                    {((bgFill !== 'keep' && bgFill !== 'fade') || photo.analysis.hasAlpha) && (
                      <label className="check" title="Pixels along the subject's edge (or its line's) are partly see-through, or blended into the background color, by how much of them it covers, so curves don't look stair-stepped">
                        <input type="checkbox" checked={antiAlias} onChange={(e) => setAntiAlias(e.target.checked)} />
                        Anti-aliasing
                      </label>
                    )}
                  </div>
                  {bgOutline !== 'off' && (
                    <Slider label="Line thickness" min={1} max={4} step={1} value={bgOutlineWidth} onChange={setBgOutlineWidth} />
                  )}
                  {takesShadow(bgFill) && (
                    <label className="check" title="A shadow of the subject (and its line) on the background">
                      <input type="checkbox" checked={shadow.shadow} onChange={(e) => setShadowPart('shadow', e.target.checked)} />
                      Drop shadow
                    </label>
                  )}
                  {takesShadow(bgFill) && shadow.shadow && (
                    <div className="sub">
                      <label className="field">
                        <span>Direction</span>
                        <span className="select">
                          <select value={shadow.shadowDirection} onChange={(e) => setShadowPart('shadowDirection', Number(e.target.value))}>
                            {SHADOW_DIRECTIONS.map((d, k) => (
                              <option key={d.label} value={k}>
                                {d.label}
                              </option>
                            ))}
                          </select>
                        </span>
                      </label>
                      <Slider label="Distance" hint="How far the shadow falls, in pixels of the art" min={1} max={24} step={1} value={shadow.shadowDistance} onChange={(v) => setShadowPart('shadowDistance', v)} />
                      <Slider label="Softness" hint="How blurred its edge is, in pixels" min={0} max={8} step={0.5} value={shadow.shadowSoftness} onChange={(v) => setShadowPart('shadowSoftness', v)} />
                      <Slider label="Darkness" min={0.1} max={0.9} step={0.05} value={shadow.shadowStrength} format={percent} onChange={(v) => setShadowPart('shadowStrength', v)} />
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="controls-group rest">
              <h2>Size</h2>
              <div className="chips">
                {(() => {
                  const own = photoSize(photo.bitmap.width, photo.bitmap.height);
                  return (
                    <button
                      className={`chip${sizeKind === 'photo' ? ' on' : ''}`}
                      onClick={() => {
                        setSizeKind('photo');
                        setSize(own);
                      }}
                    >
                      Photo <small>{own.w}×{own.h}</small>
                    </button>
                  );
                })()}
                {SIZES.map((s) => (
                  <button
                    key={s.label}
                    className={`chip${sizeKind === s.label ? ' on' : ''}`}
                    onClick={() => {
                      setSizeKind(s.label);
                      setSize({ w: s.w, h: s.h });
                    }}
                  >
                    {s.label} <small>{s.w}×{s.h}</small>
                  </button>
                ))}
                <button className={`chip${sizeKind === 'custom' ? ' on' : ''}`} onClick={() => setSizeKind('custom')}>
                  Custom
                </button>
              </div>
              {sizeKind === 'custom' && (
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
              <Slider
                label="Pixel size"
                hint="Higher makes each pixel bigger and the art blockier"
                min={1}
                max={maxPixelSize}
                step={1}
                value={pixelSize}
                onChange={setPixelSize}
              />
              <p className="note muted">
                {pixelSize > 1 ? `Art is ${art.w}×${art.h}; each pixel covers ${pixelSize}×${pixelSize} of the size above.` : `Art is ${art.w}×${art.h}.`}
              </p>

              <h2>Look</h2>
              <div className="chips">
                <button className={`chip${look === 'bright' ? ' on' : ''}`} onClick={() => chooseLook('bright')}>
                  Vibrant
                </button>
                <button className={`chip${look === 'faded' ? ' on' : ''}`} onClick={() => chooseLook('faded')}>
                  Faded
                </button>
              </div>

              {look === 'bright' && (
                <>
                  <Slider label="Smoothing" hint="How much small detail is painted over" min={1} max={6} step={0.5} value={tune.smoothing} onChange={(v) => set('smoothing', v)} />
                  <label className="check">
                    <input type="checkbox" checked={tune.sky} onChange={(e) => set('sky', e.target.checked)} />
                    Make sky blue
                  </label>
                  {tune.sky && (
                    <div className="sub">
                      <Slider
                        label="Sky reaches"
                        hint="How far down the picture can be sky; lower keeps snow and white walls from turning blue"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={tune.skyReach}
                        format={percent}
                        onChange={(v) => set('skyReach', v)}
                      />
                      <Slider label="Clouds" hint="How much of the brightest sky stays white" min={0} max={1} step={0.05} value={tune.clouds} format={percent} onChange={(v) => set('clouds', v)} />
                    </div>
                  )}
                </>
              )}

              <h2>Palette</h2>
              <div className="fields">
                <label className="field">
                  <span>Colors from</span>
                  <span className="select">
                    <select value={paletteId} onChange={(e) => setPaletteId(e.target.value)}>
                      <option value="auto">The photo (automatic)</option>
                      <optgroup label="Fixed palettes">
                        {PALETTES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </optgroup>
                      <option value="custom">My own colors…</option>
                    </select>
                  </span>
                </label>
                <label className="field">
                  <span>Dithering</span>
                  <span className="select">
                    <select value={dither} onChange={(e) => restyle('dither', e.target.value as Dither)}>
                      {DITHERS.filter((d) => !d.group).map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                      {['Patterned', 'Scattered'].map((group) => (
                        <optgroup key={group} label={group}>
                          {DITHERS.filter((d) => d.group === group).map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </span>
                </label>
                <label className="field" title="How the nearest palette color is chosen for each pixel">
                  <span>Color matching</span>
                  <span className="select">
                    <select value={style.matching} onChange={(e) => restyle('matching', e.target.value as Matching)}>
                      <option value="perceptual">By eye (best)</option>
                      <option value="rgb">Plain RGB (faster)</option>
                    </select>
                  </span>
                </label>
                <label className="field" title="Dark lines along the edges between color areas">
                  <span>Outlines</span>
                  <span className="select">
                    <select value={style.outline} onChange={(e) => restyle('outline', e.target.value as Outline)}>
                      <option value="off">Off</option>
                      <option value="shade">Darker shade of each color</option>
                      <option value="darkest">Darkest palette color</option>
                    </select>
                  </span>
                </label>
              </div>
              {dither !== 'none' && (
                <Slider
                  label="Dither strength"
                  hint="Lower mixes colors more gently"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={style.ditherStrength}
                  format={percent}
                  onChange={(v) => restyle('ditherStrength', v)}
                />
              )}
              {style.outline !== 'off' && (
                <Slider
                  label="Outline edges"
                  hint="How different two areas must look to get a line between them; lower draws more lines"
                  min={5}
                  max={60}
                  step={1}
                  value={style.outlineContrast}
                  onChange={(v) => restyle('outlineContrast', v)}
                />
              )}
              {paletteId === 'auto' && (
                <Slider label="Colors" min={2} max={64} step={1} value={tune.colors} onChange={(v) => set('colors', v)} />
              )}
              {paletteId === 'custom' && (
                <div className="hexes">
                  <label htmlFor="custom-hexes">
                    Hex colors, separated by spaces, commas or lines{' '}
                    <span className={customColors.length < 2 ? 'error' : 'muted'}>
                      ({customColors.length < 2 ? 'need at least 2; using automatic until then' : `${customColors.length} colors`})
                    </span>
                  </label>
                  <textarea
                    id="custom-hexes"
                    rows={3}
                    spellCheck={false}
                    value={customHexes}
                    onChange={(e) => {
                      setCustomHexes(e.target.value);
                      setPaletteNote(null);
                    }}
                  />
                  <div className="palette-file">
                    <label className="button ghost small">
                      Load palette file…
                      <input
                        type="file"
                        accept={PALETTE_FILES}
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void loadPalette(f);
                        }}
                      />
                    </label>
                    <span className={paletteNote?.error ? 'error' : undefined}>
                      {paletteNote?.text ?? 'An image with a swatch per color (like Lospec\'s PNG downloads), or a .hex, .gpl or .pal file'}
                    </span>
                  </div>
                </div>
              )}

              <button className="link disclosure" onClick={() => setMore((m) => !m)} aria-expanded={more}>
                {more ? 'Fewer settings' : 'More settings'}
                <svg className="chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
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
                    <input type="checkbox" checked={tune.despeckle && dither === 'none'} disabled={dither !== 'none'} onChange={(e) => set('despeckle', e.target.checked)} />
                    Clean up stray single pixels
                    {dither !== 'none' && <span className="muted">(off while dithering)</span>}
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
            </div>
          </aside>
        </main>
      )}

    </div>
  );
};

const percent = (v: number) => `${Math.round(v * 100)}%`;

interface SliderProps {
  label: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  /** How the value is shown; numbers by default */
  format?: (v: number) => string;
  /** Told when the slider is pressed (true) and let go (false, wherever the pointer is by then) */
  onHold?: (held: boolean) => void;
}

const Slider: React.FC<SliderProps> = ({ label, hint, min, max, step, value, onChange, format, onHold }) => (
  <label className="slider" title={hint}>
    <span>{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerDown={
        onHold &&
        (() => {
          onHold(true);
          const done = () => {
            onHold(false);
            window.removeEventListener('pointerup', done);
            window.removeEventListener('pointercancel', done);
          };
          window.addEventListener('pointerup', done);
          window.addEventListener('pointercancel', done);
        })
      }
    />
    <output>{format ? format(value) : Number.isInteger(step) ? value : value.toFixed(2)}</output>
  </label>
);

export default App;
