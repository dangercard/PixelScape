/**
 * The landing page's examples: what each kind of picture is for, a before and after image of it, and the recipe
 * (the editor's choices) that makes it. Put the images in public/examples/ and name them here (e.g.
 * 'scene-before.jpg'); until then each shows a placeholder. "Try this example" opens the before image in the editor
 * with the recipe, so the after image should be made the same way; "Use my photo" applies the recipe to yours.
 */
import type { Recipe } from './defaults';

export interface Example {
  id: string;
  title: string;
  blurb: string;
  /** The photo, in public/examples/ */
  before?: string;
  /**
   * The photo "Try this example" opens, if not `before`: the full-size original, when `before` is a lighter copy for
   * the card and the recipe's picked background needs the original's exact pixels to come out the same
   */
  source?: string;
  /** The pixel art made from it, in public/examples/ (drawn with hard pixel edges) */
  after?: string;
  /** A wide photo: its card spans the row, with the text beside the images */
  wide?: boolean;
  /** What the photo shows, for screen readers */
  alt?: string;
  recipe: Recipe;
}

export const EXAMPLES: Example[] = [
  {
    id: 'scene',
    title: 'Landscapes',
    blurb: 'Modify your landscape images for artistic prints or game world backgrounds.',
    before: 'scene-before.jpg',
    after: 'scene-after.png',
    wide: true,
    alt: 'a mountain valley seen through the mouth of a cave',
    recipe: { tune: { smoothing: 1 } },
  },
  {
    id: 'profile',
    title: 'Profile pictures',
    blurb: 'Make a fun artistic profile image or swap a busy background for transparency, a plain color, a gradient, or another image.',
    before: 'profile-before.jpg',
    after: 'profile-after.png',
    alt: 'a head-and-shoulders portrait in front of a plain wall',
    // Made in the editor and copied with Copy recipe
    recipe: {
      look: 'faded',
      paletteId: 'pico8',
      style: { dither: 'bayer4', ditherStrength: 0.5 },
      // The wall, swapped for a PICO-8 sky-blue to navy gradient
      background: { fill: 'gradient', color: 0x29adff, color2: 0x1d2b53, tolerance: 5 },
      seeds: [
        { x: 0.05, y: 0.1 }, { x: 0.95, y: 0.1 }, { x: 0.05, y: 0.5 }, { x: 0.95, y: 0.5 },
        { x: 0.5, y: 0.02 }, { x: 0.7186, y: 0.2969 }, { x: 0.7262, y: 0.2449 }, { x: 0.0709, y: 0.8028 },
        { x: 0.081, y: 0.8028 }, { x: 0.1619, y: 0.7792 },
        // A speck of wall at the edge of the hair
        { x: 0.6798, y: 0.1313 }, { x: 0.6814, y: 0.1305 },
        // And one at the left edge, by the shoulder
        { x: 0.0005, y: 0.7352 },
      ],
      scale: 4,
    },
  },
  {
    id: 'sticker',
    title: 'Stickers',
    blurb: 'Cut the subject out, give it a white edge and keep the rest transparent: ready for chats and sticker packs.',
    before: 'sticker-before.jpg',
    source: 'sticker-original.jpg',
    after: 'sticker-after.png',
    alt: 'a yellow toy robot raising a blue sword',
    // Made in the editor and copied with Copy recipe
    recipe: {
      pixelSize: 1,
      crop: { cx: 0.5, cy: 0.5, zoom: 1.05 },
      look: 'faded',
      paletteId: 'pico8',
      style: { outline: 'darkest', outlineContrast: 5 },
      background: { fill: 'transparent', outline: 'white', outlineWidth: 3, tolerance: 7 },
      seeds: [
        { x: 0.93, y: 0.546 }, { x: 0.939, y: 0.95 }, { x: 0.584, y: 0.669 }, { x: 0.328, y: 0.618 },
        { x: 0.347, y: 0.605 }, { x: 0.35, y: 0.521 }, { x: 0.386, y: 0.494 }, { x: 0.383, y: 0.519 },
        { x: 0.397, y: 0.498 }, { x: 0.113, y: 0.48 }, { x: 0.171, y: 0.36 }, { x: 0.119, y: 0.135 },
        { x: 0.226, y: 0.164 }, { x: 0.182, y: 0.137 }, { x: 0.16, y: 0.038 }, { x: 0.165, y: 0.032 },
        { x: 0.042, y: 0.459 }, { x: 0.113, y: 0.477 }, { x: 0.121, y: 0.465 }, { x: 0.121, y: 0.469 },
        { x: 0.127, y: 0.469 }, { x: 0.116, y: 0.475 }, { x: 0.11, y: 0.48 }, { x: 0.124, y: 0.469 },
        { x: 0.853, y: 0.909 }, { x: 0.933, y: 0.878 }, { x: 0.911, y: 0.892 }, { x: 0.933, y: 0.952 },
        { x: 0.903, y: 0.892 }, { x: 0.823, y: 0.954 }, { x: 0.823, y: 0.958 }, { x: 0.9, y: 0.898 },
        { x: 0.702, y: 0.962 }, { x: 0.699, y: 0.962 }, { x: 0.691, y: 0.967 }, { x: 0.985, y: 0.872 },
        { x: 0.991, y: 0.876 }, { x: 0.98, y: 0.872 }, { x: 0.98, y: 0.967 }, { x: 0.881, y: 0.977 },
        { x: 0.878, y: 0.987 }, { x: 0.87, y: 0.987 }, { x: 0.991, y: 0.967 }, { x: 0.98, y: 0.876 },
        { x: 0.575, y: 0.717 }, { x: 0.581, y: 0.723 }, { x: 0.586, y: 0.678 }, { x: 0.688, y: 0.589 },
        { x: 0.685, y: 0.587 }, { x: 0.688, y: 0.587 }, { x: 0.685, y: 0.589 }, { x: 0.688, y: 0.591 },
        { x: 0.116, y: 0.48 }, { x: 0.124, y: 0.467 }, { x: 0.121, y: 0.471 }, { x: 0.127, y: 0.467 },
        { x: 0.127, y: 0.471 }, { x: 0.264, y: 0.422 }, { x: 0.259, y: 0.444 }, { x: 0.264, y: 0.426 },
        { x: 0.264, y: 0.43 }, { x: 0.553, y: 0.395 }, { x: 0.077, y: 0.515 }, { x: 0.08, y: 0.513 },
        { x: 0.083, y: 0.513 }, { x: 0.077, y: 0.513 }, { x: 0.275, y: 0.546 }, { x: 0.32, y: 0.498 },
        { x: 0.281, y: 0.541 }, { x: 0.281, y: 0.544 }, { x: 0.463, y: 0.319 }, { x: 0.463, y: 0.321 },
        { x: 0.463, y: 0.317 }, { x: 0.465, y: 0.317 }, { x: 0.402, y: 0.55 }, { x: 0.419, y: 0.502 },
        { x: 0.578, y: 0.397 }, { x: 0.584, y: 0.395 }, { x: 0.584, y: 0.391 }, { x: 0.589, y: 0.393 },
        { x: 0.586, y: 0.395 }, { x: 0.047, y: 0.593 }, { x: 0.042, y: 0.595 }, { x: 0.044, y: 0.591 },
        { x: 0.044, y: 0.595 }, { x: 0.586, y: 0.676 }, { x: 0.589, y: 0.678 }, { x: 0.754, y: 0.414 },
        { x: 0.752, y: 0.414 }, { x: 0.465, y: 0.319 }, { x: 0.463, y: 0.323 }, { x: 0.46, y: 0.317 },
        { x: 0.465, y: 0.321 }, { x: 0.471, y: 0.319 }, { x: 0.066, y: 0.001 }, { x: 0.036, y: 0.001 },
        { x: 0.039, y: 0.007 }, { x: 0.058, y: -0.001 }, { x: 0.058, y: 0.001 }, { x: 0.075, y: 0.001 },
        { x: 0.039, y: 0.003 }, { x: 0.837, y: 0.991 }, { x: 0.641, y: 0.993 }, { x: 0.518, y: 0.995 },
        { x: 0.424, y: 0.995 }, { x: 0.518, y: 0.991 }, { x: 0.87, y: 0.995 }, { x: 0.983, y: 0.967 },
        { x: 0.991, y: 0.973 }, { x: 0.867, y: 0.993 }, { x: 0.892, y: 0.991 }, { x: 0.845, y: 0.989 },
        { x: 0.873, y: 0.991 }, { x: 0.148, y: 0.025 }, { x: 0.17, y: 0.026 }, { x: 0.152, y: 0.031 },
        { x: 0.158, y: 0.033 }, { x: 0.176, y: 0.041 }, { x: 0.3855, y: 0.5146 }, { x: 0.3718, y: 0.5188 },
        { x: 0.3635, y: 0.5208 }, { x: 0.4048, y: 0.5105 }, { x: 0.4021, y: 0.5126 }, { x: 0.4076, y: 0.5126 },
        { x: 0.3278, y: 0.4981 }, { x: 0.3195, y: 0.4961 }, { x: 0.325, y: 0.4981 }, { x: 0.2645, y: 0.4279 },
        { x: 0.2645, y: 0.43 }, { x: 0.2782, y: 0.5415 }, { x: 0.281, y: 0.5435 }, { x: 0.303, y: 0.527 },
        { x: 0.281, y: 0.5456 }, { x: 0.2782, y: 0.5435 },
      ],
      scale: 4,
    },
  },
];

export const exampleImage = (file: string) => `${import.meta.env.BASE_URL}examples/${file}`;

/** An example's before image, as a file (for opening it in the editor) */
export async function exampleFile(name: string) {
  const res = await fetch(exampleImage(name));
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const blob = await res.blob();
  return new File([blob], name, { type: blob.type || 'image/jpeg' });
}
