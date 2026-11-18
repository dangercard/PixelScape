/** What a conversion takes (kept apart from pipeline.ts so the page doesn't load the palette library) */

export type Look = 'bright' | 'faded';

export interface Settings {
  width: number;
  height: number;
  look: Look;
  colors: number;
  /** The crop, in the photo's pixels */
  crop: { x: number; y: number; w: number; h: number };
  saturation: number;
  contrast: number;
  brightness: number;
  /** Bright only: how far colors move toward the reference's (0–1) */
  match: number;
  /** Bright only: a curve on lightness; below 1 lifts the shadows (for dark photos) */
  shadows: number;
  /** Bright only: turn a grey sky blue */
  sky: boolean;
  /** Bright only: how much detail is smoothed away (vpet uses 3) */
  smoothing: number;
  /** Clean up single stray pixels after the palette */
  despeckle: boolean;
}

/** Each look's grade, as vpet's script sets them */
export const LOOKS: Record<Look, Pick<Settings, 'saturation' | 'contrast' | 'brightness'>> = {
  bright: { saturation: 1.25, contrast: 1.05, brightness: 1.06 },
  faded: { saturation: 0.55, contrast: 0.85, brightness: 1.08 },
};
