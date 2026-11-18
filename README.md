# Pixel Scenes

Turns a photo into a pixel-art scene, entirely in the browser (nothing is uploaded). Pick a size (presets or
custom up to 640 px a side), move and zoom the crop, choose a look, and download a PNG at 1×–8×.

The method is the one vpet's backgrounds are made with (`scripts/pixelate-background.mjs` there), ported to run on
canvas pixels in a Web Worker:

- **Bright game scene**: works at twice the size; shrinks and grows back to drop leaf-level detail, blurs twice
  with an edge-keeping (bilateral) filter, turns a grey sky blue with white clouds, moves the colors toward a game
  screenshot's (Reinhard color transfer in CIE Lab), grades, shrinks, then a small palette (Wu quantization, no
  dithering) and a stray-pixel cleanup.
- **Faded photo**: shrink, wash out (less saturation and contrast), small palette.

`src/pixelate/pipeline.ts` has the steps; `src/pixelate/settings.ts` the settings and each look's defaults.

```sh
npm install
npm run dev
npm run build
```
