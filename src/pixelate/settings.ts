/** What a conversion takes (kept apart from pipeline.ts so the page doesn't load the palette library) */

export type Look = 'bright' | 'faded';

/**
 * How colors between the palette's are drawn: 'none' takes the nearest color; 'bayer…' nudges pixels by a
 * repeating n × n pattern (ordered dithering); the rest pass each pixel's error on to its neighbors
 */
export type Dither =
  | 'none'
  | 'bayer2'
  | 'bayer4'
  | 'bayer8'
  | 'floyd-steinberg'
  | 'atkinson'
  | 'sierra-lite'
  | 'stucki'
  | 'riemersma';

export const DITHERS: { id: Dither; label: string; group?: string }[] = [
  { id: 'none', label: 'None (flat colors)' },
  { id: 'bayer2', label: 'Checker 2×2 (bold)', group: 'Patterned' },
  { id: 'bayer4', label: 'Crosshatch 4×4 (retro)', group: 'Patterned' },
  { id: 'bayer8', label: 'Fine 8×8 (smooth)', group: 'Patterned' },
  { id: 'atkinson', label: 'Atkinson (light, crisp)', group: 'Scattered' },
  { id: 'sierra-lite', label: 'Sierra Lite (fine)', group: 'Scattered' },
  { id: 'floyd-steinberg', label: 'Floyd–Steinberg (classic)', group: 'Scattered' },
  { id: 'stucki', label: 'Stucki (smooth)', group: 'Scattered' },
  { id: 'riemersma', label: 'Riemersma (organic)', group: 'Scattered' },
];


/** How "nearest palette color" is judged: by how different colors look, or by plain RGB (faster) */
export type Matching = 'perceptual' | 'rgb';

/** Lines along the edges between color areas: off, a darker shade of each color, or the palette's darkest */
export type Outline = 'off' | 'shade' | 'darkest';

/** Fixed palettes, as 0xRRGGBB */
export const PALETTES: { id: string; label: string; colors: number[] }[] = [
  { id: '1bit', label: '1-bit (black and white)', colors: [0x000000, 0xffffff] },
  { id: 'grey4', label: 'Greyscale (4)', colors: [0x000000, 0x555555, 0xaaaaaa, 0xffffff] },
  { id: 'green4', label: 'Handheld green (4)', colors: [0x0f380f, 0x306230, 0x8bac0f, 0x9bbc0f] },
  {
    id: 'pico8',
    label: 'PICO-8 (16)',
    colors: [
      0x000000, 0x1d2b53, 0x7e2553, 0x008751, 0xab5236, 0x5f574f, 0xc2c3c7, 0xfff1e8, 0xff004d, 0xffa300, 0xffec27,
      0x00e436, 0x29adff, 0x83769c, 0xff77a8, 0xffccaa,
    ],
  },
  {
    id: 'sweetie16',
    label: 'Sweetie 16',
    colors: [
      0x1a1c2c, 0x5d275d, 0xb13e53, 0xef7d57, 0xffcd75, 0xa7f070, 0x38b764, 0x257179, 0x29366f, 0x3b5dc9, 0x41a6f6,
      0x73eff7, 0xf4f4f4, 0x94b0c2, 0x566c86, 0x333c57,
    ],
  },
];

/** Every #RRGGBB (or RRGGBB) in `text`, without repeats */
export const parseHexes = (text: string) => [...new Set([...text.matchAll(/#?\b([0-9a-f]{6})\b/gi)].map((m) => parseInt(m[1], 16)))];

/**
 * What goes behind the subject: 'keep' leaves the photo as it is (only areas already transparent in the file stay
 * transparent); 'transparent', 'color' (solid) and 'gradient' (top to bottom, smooth) replace the background;
 * 'fade' keeps it but washed out and flat, so the subject stands out; 'image' puts another picture behind it (the
 * backdrop, see Background), converted with it, so the two come out as one scene
 */
export type BackgroundFill = 'keep' | 'transparent' | 'color' | 'gradient' | 'fade' | 'image';

/**
 * Which of the photo's pixels are background, on a small copy covering the whole photo (see background.ts):
 * 0 = subject, 1 = picked as background, 2 = transparent in the file. `id` changes whenever the mask does.
 */
export interface BackgroundMask {
  id: number;
  w: number;
  h: number;
  data: Uint8Array;
}

export type SubjectOutline = 'off' | 'dark' | 'white';

export interface Background {
  fill: BackgroundFill;
  /** 'color': the color; 'gradient': the top's (0xRRGGBB) */
  color: number;
  /** 'gradient': the bottom's */
  color2: number;
  /** A line around the subject, on the background side: in the palette's darkest color, or white (a sticker's edge) */
  outline: SubjectOutline;
  /** How many pixels thick */
  outlineWidth: number;
  /**
   * Anti-aliasing where the subject (or the line around it) meets hidden background: each pixel along that edge is
   * shown by how much of it the subject (or line) covers, partly see-through or blended into the background's color,
   * so curves don't come out as stair steps. The subject's edge pixels take its own colors, not the photo's blend of
   * subject and old background.
   */
  antiAlias: boolean;
  /**
   * A drop shadow of the subject (with its line) on a background that replaces the photo's: SHADOW_DIRECTIONS'
   * index, how far (pixels of the art), how soft (blur, pixels) and how dark (0–1) it is. See shadow.ts.
   */
  shadow: boolean;
  shadowDirection: number;
  shadowDistance: number;
  shadowSoftness: number;
  shadowStrength: number;
  mask: BackgroundMask | null;
  /**
   * 'image': which backdrop picture (it goes to the converter separately, once; 0 = none yet, shown as transparent).
   * It fills the art's shape, cut to fit: zoomed in `backdropZoom` times (1 = all of one side shows), centered at
   * `backdropX`, `backdropY` (0–1 across and down the picture; kept inside it).
   */
  backdropId: number;
  backdropZoom: number;
  backdropX: number;
  backdropY: number;
}

export interface Settings {
  width: number;
  height: number;
  look: Look;
  /** How many colors the automatic palette picks */
  colors: number;
  /** A fixed palette (0xRRGGBB) to use instead of picking one; null picks one from the photo */
  palette: number[] | null;
  dither: Dither;
  /** How strongly dithering mixes colors (0–1) */
  ditherStrength: number;
  matching: Matching;
  outline: Outline;
  /** How different two areas must look (CIE76 ΔE) to get a line between them; lower draws more lines */
  outlineContrast: number;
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
  /** Bright only: how far down the picture (0–1) the sky can reach */
  skyReach: number;
  /** Bright only: how much of the brightest sky stays white as clouds (0–1) */
  clouds: number;
  /** Bright only: how much detail is smoothed away (vpet uses 3) */
  smoothing: number;
  /**
   * While the backdrop's placement is being dragged: a quick version of it (without the bright look's smoothing and
   * blur, its colors worked out at the art's size), redone properly when it's let go
   */
  draft?: boolean;
  background: Background;
  /** Clean up single stray pixels after the palette (skipped while dithering, which it would undo) */
  despeckle: boolean;
}

/** Each look's grade, as vpet's script sets them */
export const LOOKS: Record<Look, Pick<Settings, 'saturation' | 'contrast' | 'brightness'>> = {
  bright: { saturation: 1.25, contrast: 1.05, brightness: 1.06 },
  faded: { saturation: 0.55, contrast: 0.85, brightness: 1.08 },
};
