// Builds a 256-entry gradient lookup from colour stops, interpolating in
// OKLab so blends stay vivid instead of turning muddy grey.

import type { ColorStop } from '../state/settings';

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055);

function rgbToOklab([r, g, b]: number[]) {
  r = toLin(r); g = toLin(g); b = toLin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function oklabToRgb([L, a, b]: number[]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export function buildGradientLUT(stops: ColorStop[], size = 256): Uint8Array {
  const sorted = [...stops].sort((a, b) => a.pos - b.pos);
  const labs = sorted.map((s) => rgbToOklab(hexToRgb(s.color)));
  const out = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1);
    let k = 0;
    while (k < sorted.length - 2 && x > sorted[k + 1].pos) k++;
    const a = sorted[k], b = sorted[Math.min(k + 1, sorted.length - 1)];
    const span = Math.max(1e-6, b.pos - a.pos);
    let t = Math.min(1, Math.max(0, (x - a.pos) / span));
    t = t * t * (3 - 2 * t); // smooth the joins
    const la = labs[k], lb = labs[Math.min(k + 1, labs.length - 1)];
    const rgb = oklabToRgb([0, 1, 2].map((j) => la[j] + (lb[j] - la[j]) * t));
    for (let j = 0; j < 3; j++) out[i * 4 + j] = Math.round(Math.min(1, Math.max(0, rgb[j])) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

export function gradientCss(stops: ColorStop[]): string {
  const sorted = [...stops].sort((a, b) => a.pos - b.pos);
  return `linear-gradient(90deg, ${sorted.map((s) => `${s.color} ${(s.pos * 100).toFixed(1)}%`).join(', ')})`;
}
