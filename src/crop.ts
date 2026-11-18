export interface Crop {
  /** Center, 0–1 across and down the photo */
  cx: number;
  cy: number;
  /** 1 = as much of the photo as fits the shape; higher zooms in */
  zoom: number;
}

/** The part of the photo a crop takes, in the photo's pixels, at the output's shape */
export function cropRect(crop: Crop, photoW: number, photoH: number, aspect: number) {
  const fullW = Math.min(photoW, photoH * aspect);
  const w = fullW / crop.zoom;
  const h = w / aspect;
  const x = Math.max(0, Math.min(photoW - w, crop.cx * photoW - w / 2));
  const y = Math.max(0, Math.min(photoH - h, crop.cy * photoH - h / 2));
  return { x, y, w, h };
}
