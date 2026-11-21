# Pixel Scenes

Turns a photo into a pixel-art scene, entirely in the browser (nothing is uploaded). Pick a size (the photo's own
shape by default, presets, or custom up to 640 px a side), move and zoom the crop, choose a look and a palette
(picked from the photo, a fixed one like PICO-8, or your own hex colors) with optional dithering (patterned or
scattered, with a strength) and outlines, change the background (transparent, a solid color, a gradient, or faded),
and download a PNG at 1×–8×. A line can be drawn around the subject, dark or white (a sticker's edge), 1–4 px thick.

The landing page has three examples (landscape, profile picture, sticker), each a before and after
image and a recipe: the editor's choices that make it (`Recipe` in `src/defaults.ts`). Put the images in
`public/examples/` and name them in `src/examples.ts`; until then each shows a placeholder. "Try this example" opens
the before image in the editor with the recipe (so make the after image that way too); "Use my photo" applies the
recipe to your own photo and, if it changes the background, starts picking.
To make one, set it up in the editor (`npm run dev`) and press Copy recipe (shown only while developing). When the
recipe picks background with a tight tolerance, keep the full-size photo as the example's `source` (what "Try this
example" opens) and use a smaller copy as `before` for the card: a resized photo can pick slightly different pixels.

The method is the one vpet's backgrounds are made with (`scripts/pixelate-background.mjs` there), ported to run on
canvas pixels in a Web Worker:

- **Bright game scene**: works at twice the size; shrinks and grows back to drop leaf-level detail, blurs twice
  with an edge-keeping (bilateral) filter, turns a grey sky blue with white clouds, moves the colors toward a game
  screenshot's (Reinhard color transfer in CIE Lab), grades, shrinks, then the palette steps below. The sky only
  counts in the top part of the picture (Sky reaches).
- **Faded photo**: shrink, wash out (less saturation and contrast), then the palette steps.

Then, for both (`src/pixelate/quantize.ts`): a palette (Wu quantization, or a fixed one); each pixel to its nearest
palette color, judged by eye (CIEDE2000) or plain RGB; optional dithering, ordered (Bayer 2/4/8), error diffusion
or Riemersma, with a strength (when matching by eye it works in Lab, with the error a pixel can carry capped, so
pixels don't jump to far-off colors); a stray-pixel cleanup (not shown while dithering); and optional outlines on the darker side of edges
between areas that look different enough.

`src/pixelate/pipeline.ts` has the steps up to the palette, `quantize.ts` the rest, `color.ts` the color math; `src/pixelate/settings.ts` the settings and each look's defaults.

Background (`src/background.ts`, `src/pixelate/mask.ts`): what counts as background is worked out on the page, on a
copy of the photo at most 2048 px a side: areas already transparent in the file, plus whatever you pick by clicking
(a magic wand that also follows gradual changes like a sky's, with specks it leaves filled in). In the converter the
mask is fitted to each stage's size with hard edges; background that won't be shown takes the subject's colors first
(so smoothing and the blur don't pull it into the subject's edges), is left out of the palette, dithering and
cleanup, and is then filled. The subject's colors come out the same whatever the background becomes.

Speed: the conversion runs in a worker, which keeps what it made before the palette, so changing only the palette,
dithering or outlines redoes just those, and changing only colors skips the blur. The blur (the slowest step) is
split into bands of rows across helper workers (`blur-pool.ts`), with the same result as one pass. The automatic
palette is a typed-array Wu quantizer (`wu.ts`), and matching by eye skips palette colors whose lightness alone
rules them out.

```sh
npm install
npm run dev
npm run build
```
