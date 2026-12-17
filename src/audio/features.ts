// Turns raw dB features into shaped 0..1 envelopes (sensitivity, smoothing)
// and samples them at any time t. Everything is a pure function of
// (raw features, settings, t), so preview, scrubbing and export agree.

import { RawFeatures, SPECTRUM_BINS } from './analysis';

export interface ShapeParams {
  sensitivity: number; // 0.25..3
  smoothness: number; // 0..1
}

export interface ShapedFeatures {
  rate: number;
  frames: number;
  duration: number;
  lead: number; // seconds of look-ahead that cancels envelope attack lag
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  rms: Float32Array;
  flux: Float32Array;
  flow: Float64Array; // integrated colour-flow phase
  spectrum: Float32Array; // frames * SPECTRUM_BINS
}

export interface FeatureSample {
  low: number;
  mid: number;
  high: number;
  rms: number;
  flux: number;
  flow: number;
  spectrum: Float32Array; // SPECTRUM_BINS values 0..1
}

export const IDLE_FLOW_SPEED = 0.35;

function percentile(values: Float32Array, p: number, stride = 1): number {
  const n = Math.ceil(values.length / stride);
  const tmp = new Float32Array(n);
  for (let i = 0, j = 0; i < values.length; i += stride, j++) tmp[j] = values[i];
  tmp.sort();
  return tmp[Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))))];
}

/** Map dB to 0..1 using the track's own range, so quiet and loud files both react. */
function normalise(db: Float32Array, sens: number, curve = 1.5, minCeil = -90): Float32Array {
  const stride = Math.max(1, Math.floor(db.length / 6000));
  // minCeil stops a near-silent band being stretched to full scale.
  const ceil = Math.max(percentile(db, 0.99, stride), minCeil);
  const out = new Float32Array(db.length);
  if (ceil < -90) return out; // silent
  const floor = Math.max(percentile(db, 0.2, stride), ceil - 48);
  const range = Math.max(6, ceil - floor);
  for (let i = 0; i < db.length; i++) {
    const v = Math.min(1, Math.max(0, ((db[i] - floor) / range) * sens));
    out[i] = Math.pow(v, curve);
  }
  return out;
}

/** Attack/release envelope follower, run at the fixed feature rate. */
export function envelope(x: Float32Array, rate: number, attack: number, release: number, stride = 1, offset = 0): void {
  const dt = 1 / rate;
  const ka = 1 - Math.exp(-dt / Math.max(1e-4, attack));
  const kr = 1 - Math.exp(-dt / Math.max(1e-4, release));
  let y = x[offset];
  for (let i = offset; i < x.length; i += stride) {
    const v = x[i];
    y += (v > y ? ka : kr) * (v - y);
    x[i] = y;
  }
}

export function smoothingTimes(smoothness: number) {
  const s = Math.min(1, Math.max(0, smoothness));
  return { attack: 0.012 + 0.07 * s, release: 0.05 + 0.65 * s };
}

export function shape(raw: RawFeatures, p: ShapeParams): ShapedFeatures {
  const { attack, release } = smoothingTimes(p.smoothness);
  const rate = raw.rate;
  const st = Math.max(1, Math.floor(raw.frames / 6000));
  const loudest = Math.max(percentile(raw.low, 0.99, st), percentile(raw.mid, 0.99, st), percentile(raw.high, 0.99, st));
  const minCeil = loudest - 36; // bands more than 36 dB under the loudest stay small
  const low = normalise(raw.low, p.sensitivity, 1.5, minCeil);
  const mid = normalise(raw.mid, p.sensitivity, 1.5, minCeil);
  const high = normalise(raw.high, p.sensitivity, 1.5, minCeil);
  const rms = normalise(raw.rms, p.sensitivity, 1.2);
  envelope(low, rate, attack, release);
  envelope(mid, rate, attack, release);
  envelope(high, rate, attack * 0.7, release * 0.8);
  envelope(rms, rate, attack * 2, release * 1.5);

  // Onsets: normalise by the 98th percentile, short decay.
  const fluxRef = Math.max(1e-6, percentile(raw.flux, 0.98, Math.max(1, Math.floor(raw.frames / 6000))));
  const flux = new Float32Array(raw.frames);
  for (let i = 0; i < raw.frames; i++) {
    const v = Math.min(1, Math.max(0, (raw.flux[i] / fluxRef) * p.sensitivity - 0.35) / 0.65);
    flux[i] = v * v;
  }
  envelope(flux, rate, 0.008, 0.1 + 0.25 * p.smoothness);

  // Spectrum: per-bin normalisation so treble is as visible as bass.
  const B = SPECTRUM_BINS;
  const spectrum = new Float32Array(raw.spectrum.length);
  const col = new Float32Array(raw.frames);
  for (let b = 0; b < B; b++) {
    for (let f = 0; f < raw.frames; f++) col[f] = raw.spectrum[f * B + b];
    const n = normalise(col, p.sensitivity, 1.7, minCeil - 12);
    for (let f = 0; f < raw.frames; f++) spectrum[f * B + b] = n[f];
    envelope(spectrum, rate, attack, release * 0.8, B, b);
  }

  // Colour flow phase: integral of (base + loudness) so it never runs backwards.
  const flow = new Float64Array(raw.frames);
  let acc = 0;
  for (let i = 0; i < raw.frames; i++) {
    flow[i] = acc;
    acc += (IDLE_FLOW_SPEED + 1.1 * rms[i]) / rate;
  }

  return { rate, frames: raw.frames, duration: raw.duration, lead: attack, low, mid, high, rms, flux, flow, spectrum };
}

export function emptySample(): FeatureSample {
  return { low: 0, mid: 0, high: 0, rms: 0, flux: 0, flow: 0, spectrum: new Float32Array(SPECTRUM_BINS) };
}

/** Sample shaped features at time t (linear interpolation). Writes into `out`. */
export function sampleAt(sf: ShapedFeatures | null, t: number, out: FeatureSample): FeatureSample {
  if (!sf) {
    out.low = out.mid = out.high = out.rms = out.flux = 0;
    out.flow = t * IDLE_FLOW_SPEED;
    out.spectrum.fill(0);
    return out;
  }
  const x = Math.max(0, (t + sf.lead) * sf.rate);
  const last = sf.frames - 1;
  const i0 = Math.min(last, Math.floor(x));
  const i1 = Math.min(last, i0 + 1);
  const a = Math.min(1, x - i0);
  const lerp = (arr: ArrayLike<number>) => arr[i0] + (arr[i1] - arr[i0]) * a;
  out.low = lerp(sf.low);
  out.mid = lerp(sf.mid);
  out.high = lerp(sf.high);
  out.rms = lerp(sf.rms);
  out.flux = lerp(sf.flux);
  // flow keeps advancing at idle speed past the end of the track
  const tEnd = last / sf.rate;
  out.flow = t + sf.lead > tEnd ? sf.flow[last] + (t + sf.lead - tEnd) * IDLE_FLOW_SPEED : lerp(sf.flow);
  const B = SPECTRUM_BINS;
  for (let b = 0; b < B; b++) {
    const v0 = sf.spectrum[i0 * B + b], v1 = sf.spectrum[i1 * B + b];
    out.spectrum[b] = v0 + (v1 - v0) * a;
  }
  return out;
}
