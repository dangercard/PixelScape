/**
 * Opening a photo: decoded the right way up and, if it's very large, brought down to MAX_PHOTO_SIDE. The art is at
 * most 640 pixels a side and the zoom goes to 4×, so nothing past that size is ever seen; but a phone's 48-megapixel
 * photo is ~190 MB decoded, held twice (here and in the converter), which can be more than a phone will give a page.
 */

/** The largest side a photo is worked on at (a canvas this size is within every browser's limits, Safari's too) */
export const MAX_PHOTO_SIDE = 4096;

/** A picture file's name, for files that come without a type */
export const IMAGE_NAME = /\.(jpe?g|png|webp|gif|avif|bmp|hei[cf])$/i;

/** HEIC and HEIF, the iPhone's usual format: only Safari can open them */
export const HEIC = /^image\/hei[cf]/i;

/** The photo, and a URL to show it by (the file's own, or a smaller copy's if it was brought down) */
export async function loadPhoto(file: File): Promise<{ bitmap: ImageBitmap; url: string }> {
  const full = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = MAX_PHOTO_SIDE / Math.max(full.width, full.height);
  if (scale >= 1) return { bitmap: full, url: URL.createObjectURL(file) };
  try {
    const bitmap = await createImageBitmap(full, {
      resizeWidth: Math.max(1, Math.round(full.width * scale)),
      resizeHeight: Math.max(1, Math.round(full.height * scale)),
      resizeQuality: 'high',
    });
    // Shown from the smaller copy too, or the page would decode the whole file again to show it
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    return { bitmap, url: URL.createObjectURL(blob) };
  } finally {
    full.close();
  }
}
