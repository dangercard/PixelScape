/**
 * What the editor's settings start from, the limits on size, and recipes: a whole set of choices at once, as the
 * landing page's examples set them.
 */
import type { Seed } from './background';
import type { Crop } from './crop';
import { type BackgroundFill, type Dither, LOOKS, type Look, type Matching, type Outline, type SubjectOutline } from './pixelate/settings';

export const MAX_SIDE = 640;
export const MIN_SIDE = 16;
/** The chunkiest pixels: at the largest size, art 20 pixels across */
export const MAX_PIXEL_SIZE = 32;

export const SIZES = [
  { label: 'Panorama', w: 480, h: 230 },
  { label: 'Wide', w: 320, h: 180 },
  { label: 'Wide, more detail', w: 480, h: 270 },
  { label: 'Square', w: 256, h: 256 },
  { label: 'Portrait', w: 240, h: 300 },
  { label: 'Phone', w: 180, h: 390 },
];

/** The photo's own size, shrunk to fit within MAX_SIDE */
export function photoSize(w: number, h: number) {
  const fit = Math.min(1, MAX_SIDE / Math.max(w, h));
  return { w: Math.max(MIN_SIDE, Math.round(w * fit)), h: Math.max(MIN_SIDE, Math.round(h * fit)) };
}

/** The pixel size actually used: as chunky as asked, but the art's shorter side stays at least MIN_SIDE / 2 */
export function maxPixelSize(size: { w: number; h: number }) {
  return Math.max(2, Math.min(MAX_PIXEL_SIZE, Math.floor(Math.min(size.w, size.h) / (MIN_SIDE / 2))));
}

/** The art's own size: the chosen size, each `pixelSize` × `pixelSize` of it one pixel */
export function artSize(size: { w: number; h: number }, pixelSize: number) {
  const p = Math.min(pixelSize, maxPixelSize(size));
  return { w: Math.max(MIN_SIDE / 2, Math.round(size.w / p)), h: Math.max(MIN_SIDE / 2, Math.round(size.h / p)) };
}

/** The fine-tuning, as each look starts out */
export const tuning = (look: Look) => ({
  ...LOOKS[look],
  colors: 32,
  match: 0.5,
  shadows: 1,
  sky: false,
  skyReach: 0.6,
  clouds: 0.5,
  smoothing: 3,
  despeckle: look === 'bright',
});
export type Tune = ReturnType<typeof tuning>;

/** Palette and line choices: kept when the look changes or is reset */
export const DEFAULT_STYLE = {
  dither: 'none' as Dither,
  ditherStrength: 1,
  matching: 'perceptual' as Matching,
  outline: 'off' as Outline,
  outlineContrast: 25,
};
export type Style = typeof DEFAULT_STYLE;

export const DEFAULT_BACKGROUND = {
  fill: 'keep' as BackgroundFill,
  color: 0x3b5dc9,
  color2: 0xf4e2b8,
  outline: 'off' as SubjectOutline,
  outlineWidth: 1,
  antiAlias: false,
  shadow: false,
  shadowDirection: 1,
  shadowDistance: 6,
  shadowSoftness: 2,
  shadowStrength: 0.5,
  backdropZoom: 1,
  backdropX: 0.5,
  backdropY: 0.5,
  tolerance: 12,
};
export type BackgroundChoice = typeof DEFAULT_BACKGROUND;

/** Choices to set together; anything left out stays at its default */
export interface Recipe {
  /** 'photo' (the photo's own shape, the default), a preset's label from SIZES, or a size of its own */
  size?: string | { w: number; h: number };
  pixelSize?: number;
  crop?: Crop;
  look?: Look;
  tune?: Partial<Tune>;
  /** 'auto' (the default), a preset palette's id, or 'custom' (with customHexes) */
  paletteId?: string;
  /** The colors for paletteId 'custom', as the editor's box takes them */
  customHexes?: string;
  style?: Partial<Style>;
  background?: Partial<BackgroundChoice>;
  /** Spots on the example's own photo that are background (see Seed); ignored on your own photo */
  seeds?: Seed[];
  /** The download's scale */
  scale?: number;
}

/** A recipe's size for a photo of `w` × `h`, and which size chip it is */
export function recipeSize(r: Recipe, w: number, h: number) {
  if (!r.size || r.size === 'photo') return { kind: 'photo', size: photoSize(w, h) };
  if (typeof r.size !== 'string') return { kind: 'custom', size: r.size };
  const preset = SIZES.find((s) => s.label === r.size);
  return preset ? { kind: preset.label, size: { w: preset.w, h: preset.h } } : { kind: 'photo', size: photoSize(w, h) };
}
