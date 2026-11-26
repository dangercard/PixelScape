/**
 * Reading a palette from a file, as palette sites like Lospec offer them: an image with one swatch per color (a strip
 * or grid at any scale, colors read left to right, top to bottom), or text: .hex (one hex color a line), .gpl (GIMP:
 * "R G B name" lines) or .pal (JASC: "R G B" lines after a header).
 */

/** More than this many colors and it's not a palette (likely a photo) */
export const MAX_PALETTE = 256;

export const PALETTE_FILES = 'image/png,image/gif,image/webp,image/bmp,.hex,.gpl,.pal,.txt';

/** The palette's colors, as 0xRRGGBB in their order, or throws with a message to show */
export async function readPaletteFile(file: File): Promise<number[]> {
  const colors = file.type.startsWith('image/') ? await fromImage(file) : fromText(await file.text());
  if (colors.length < 2) throw new Error('No palette found in that file: it needs at least 2 colors.');
  return colors;
}

async function fromImage(file: File): Promise<number[]> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That image couldn't be opened.");
  }
  const { width: w, height: h } = bitmap;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = ctx.getImageData(0, 0, w, h).data;
  const seen = new Set<number>();
  const colors: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue; // gaps between swatches
    const c = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (seen.has(c)) continue;
    seen.add(c);
    colors.push(c);
    if (colors.length > MAX_PALETTE)
      throw new Error(`That image has more than ${MAX_PALETTE} colors, so it looks like a photo, not a palette. Use one with a swatch per color, like Lospec's PNG downloads.`);
  }
  return colors;
}

function fromText(text: string): number[] {
  const seen = new Set<number>();
  const colors: number[] = [];
  const add = (c: number) => {
    if (seen.has(c)) return;
    seen.add(c);
    colors.push(c);
  };
  // GIMP and JASC palettes: lines that start with three 0–255 numbers (headers and "#" comments don't)
  if (/^GIMP Palette|^JASC-PAL/i.test(text.trimStart())) {
    const lines = text.split(/\r?\n/);
    // JASC's header is three lines (JASC-PAL, version, count), the count being a lone number anyway
    for (const line of lines) {
      const m = line.match(/^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(\s|$)/);
      if (m && [m[1], m[2], m[3]].every((v) => +v <= 255)) add((+m[1] << 16) | (+m[2] << 8) | +m[3]);
    }
  } else for (const m of text.matchAll(/#?\b([0-9a-f]{6})\b/gi)) add(parseInt(m[1], 16));
  if (colors.length > MAX_PALETTE) throw new Error(`That file has more than ${MAX_PALETTE} colors.`);
  return colors;
}

/** Colors as hex text for the colors box, 8 a line */
export const hexLines = (colors: number[]) =>
  colors
    .map((c, i) => `#${c.toString(16).padStart(6, '0')}${i === colors.length - 1 ? '' : (i + 1) % 8 ? ' ' : '\n'}`)
    .join('');
