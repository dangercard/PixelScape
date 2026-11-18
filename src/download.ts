import type { Result } from './useConverter';

/** Saves the pixel art as a PNG, enlarged `scale` times with every pixel kept square and sharp */
export function downloadPng(result: Result, scale: number, baseName: string) {
  const small = document.createElement('canvas');
  small.width = result.width;
  small.height = result.height;
  small.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(result.pixels), result.width, result.height), 0, 0);

  const big = document.createElement('canvas');
  big.width = result.width * scale;
  big.height = result.height * scale;
  const ctx = big.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, big.width, big.height);

  big.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${baseName}-pixel${scale > 1 ? `-${scale}x` : ''}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/png');
}
