/** sRGB to and from CIE Lab, and how far apart Lab colors look */

const toLinear = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
const fInv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => toLinear(i));

export type Lab = [number, number, number];

export function rgbToLab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [LINEAR[r], LINEAR[g], LINEAR[b]];
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
  const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/**
 * sRGB to OKLab (Björn Ottosson, 2020): like Lab, lightness and two color axes, laid out so that equal steps look
 * equal. Mixing in it keeps a blend's middle colors clean and even (in RGB, blue to yellow goes through grey; in Lab,
 * blues drift purple)
 */
export function rgbToOklab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [LINEAR[r], LINEAR[g], LINEAR[b]];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab back to sRGB bytes (colors outside sRGB clipped) */
export function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    linearToByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Plain distance in Lab (CIE76): cruder than CIEDE2000, and cheap */
export const deltaE76 = (p: Lab, q: Lab) => Math.sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2);

/** Linear light (0–1) to an sRGB byte, by lookup: the power curve per channel is the slow part of going back */
const SRGB_STEPS = 65535;
const SRGB_BYTE = Uint8Array.from({ length: SRGB_STEPS + 1 }, (_, i) =>
  Math.max(0, Math.min(255, Math.round(toSrgb(i / SRGB_STEPS)))),
);
const linearToByte = (v: number) => SRGB_BYTE[v <= 0 ? 0 : v >= 1 ? SRGB_STEPS : (v * SRGB_STEPS + 0.5) | 0];

/** Lab to sRGB bytes, written into `out` at `i` (labToRgb, through the lookup) */
export function labToBytes(L: number, a: number, b: number, out: Uint8ClampedArray, i: number) {
  const fy = (L + 16) / 116;
  const x = fInv(fy + a / 500) * 0.95047;
  const y = fInv(fy);
  const z = fInv(fy - b / 200) * 1.08883;
  out[i] = linearToByte(x * 3.2406 - y * 1.5372 - z * 0.4986);
  out[i + 1] = linearToByte(-x * 0.9689 + y * 1.8758 + z * 0.0415);
  out[i + 2] = linearToByte(x * 0.0557 - y * 0.204 + z * 1.057);
}

/**
 * A finder for the palette color nearest by CIEDE2000 (how different two colors look to the eye; about 1 is just
 * noticeable), made fast: the palette's chroma is worked out once, distances are compared squared, and a color is passed over as
 * soon as its lightness difference alone (a floor under the whole distance, since the rotation term can't take more
 * than the chroma and hue terms add) is no better than the best so far. Returns the index into `palette`.
 */
export function nearestByEye(palette: Lab[]) {
  const n = palette.length;
  const PL = Float64Array.from(palette, (p) => p[0]);
  const PA = Float64Array.from(palette, (p) => p[1]);
  const PB = Float64Array.from(palette, (p) => p[2]);
  const PC = Float64Array.from(palette, (p) => Math.sqrt(p[1] * p[1] + p[2] * p[2]));
  const rad = Math.PI / 180;
  const POW25_7 = 6103515625;
  return (L1: number, a1: number, b1: number) => {
    const C1raw = Math.sqrt(a1 * a1 + b1 * b1);
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < n; k++) {
      const L2 = PL[k];
      const Lbar = (L1 + L2) / 2;
      const lm = (Lbar - 50) * (Lbar - 50);
      const Sl = 1 + (0.015 * lm) / Math.sqrt(20 + lm);
      const l = (L2 - L1) / Sl;
      const l2 = l * l;
      if (l2 >= bestD) continue;
      const a2 = PA[k];
      const b2 = PB[k];
      const Cbar = (C1raw + PC[k]) / 2;
      const Cbar7 = Cbar * Cbar * Cbar * Cbar * Cbar * Cbar * Cbar;
      const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + POW25_7)));
      const a1p = (1 + G) * a1;
      const a2p = (1 + G) * a2;
      const C1 = Math.sqrt(a1p * a1p + b1 * b1);
      const C2 = Math.sqrt(a2p * a2p + b2 * b2);
      let h1 = a1p === 0 && b1 === 0 ? 0 : Math.atan2(b1, a1p) / rad;
      if (h1 < 0) h1 += 360;
      let h2 = a2p === 0 && b2 === 0 ? 0 : Math.atan2(b2, a2p) / rad;
      if (h2 < 0) h2 += 360;
      const chroma = C1 * C2 !== 0;
      let dh = chroma ? h2 - h1 : 0;
      if (dh > 180) dh -= 360;
      else if (dh < -180) dh += 360;
      const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh * rad) / 2);
      const Cpbar = (C1 + C2) / 2;
      let hbar = h1 + h2;
      if (chroma) hbar = (Math.abs(h1 - h2) > 180 ? hbar + (hbar < 360 ? 360 : -360) : hbar) / 2;
      const T =
        1 -
        0.17 * Math.cos((hbar - 30) * rad) +
        0.24 * Math.cos(2 * hbar * rad) +
        0.32 * Math.cos((3 * hbar + 6) * rad) -
        0.2 * Math.cos((4 * hbar - 63) * rad);
      const e = (hbar - 275) / 25;
      const dTheta = 30 * Math.exp(-e * e);
      const Cp7 = Cpbar * Cpbar * Cpbar * Cpbar * Cpbar * Cpbar * Cpbar;
      const Rc = 2 * Math.sqrt(Cp7 / (Cp7 + POW25_7));
      const Sc = 1 + 0.045 * Cpbar;
      const Sh = 1 + 0.015 * Cpbar * T;
      const Rt = -Math.sin(2 * dTheta * rad) * Rc;
      const c = (C2 - C1) / Sc;
      const hh = dH / Sh;
      const d = l2 + c * c + hh * hh + Rt * c * hh;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  };
}
