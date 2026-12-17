// Offline audio feature extraction. Pure functions: runs in a Worker in the
// app and directly under Node in the unit tests.

export const FFT_SIZE = 2048;
export const FEATURE_RATE = 120; // feature frames per second
export const SPECTRUM_BINS = 64;
export const BANDS = {
  low: [20, 250],
  mid: [250, 4000],
  high: [4000, 16000],
} as const;
const SPEC_MIN_HZ = 30;
const SPEC_MAX_HZ = 16000;

export interface RawFeatures {
  rate: number; // frames per second
  frames: number;
  duration: number; // seconds
  low: Float32Array; // dB
  mid: Float32Array;
  high: Float32Array;
  rms: Float32Array; // dB
  flux: Float32Array; // >= 0
  spectrum: Float32Array; // frames * SPECTRUM_BINS, dB
}

/** In-place iterative radix-2 FFT. re/im length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Blackman window, the same window AnalyserNode uses. */
export function blackman(n: number): Float64Array {
  const w = new Float64Array(n);
  const a0 = 0.42, a1 = 0.5, a2 = 0.08;
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / n;
    w[i] = a0 - a1 * Math.cos(x) + a2 * Math.cos(2 * x);
  }
  return w;
}

const toDb = (x: number) => 20 * Math.log10(x + 1e-9);

/**
 * Analyse mono samples. Frame k is centred at time k / FEATURE_RATE so that
 * features(t) describes what is audible at t.
 */
export function analyse(samples: Float32Array, sampleRate: number, onProgress?: (p: number) => void): RawFeatures {
  const duration = samples.length / sampleRate;
  const frames = Math.max(1, Math.ceil(duration * FEATURE_RATE) + 1);
  const N = FFT_SIZE;
  const win = blackman(N);
  const binHz = sampleRate / N;
  const nyq = N / 2;

  const binRange = (lo: number, hi: number): [number, number] => {
    const a = Math.max(1, Math.floor(lo / binHz));
    const b = Math.min(nyq - 1, Math.max(a, Math.ceil(hi / binHz)));
    return [a, b];
  };
  const lowR = binRange(BANDS.low[0], BANDS.low[1]);
  const midR = binRange(BANDS.mid[0], BANDS.mid[1]);
  const highR = binRange(BANDS.high[0], BANDS.high[1]);

  // log-spaced spectrum bin edges
  const edges: [number, number][] = [];
  for (let s = 0; s < SPECTRUM_BINS; s++) {
    const f0 = SPEC_MIN_HZ * Math.pow(SPEC_MAX_HZ / SPEC_MIN_HZ, s / SPECTRUM_BINS);
    const f1 = SPEC_MIN_HZ * Math.pow(SPEC_MAX_HZ / SPEC_MIN_HZ, (s + 1) / SPECTRUM_BINS);
    const [a, b] = binRange(f0, f1);
    edges.push([a, Math.max(a, b - 1)]);
  }

  const out: RawFeatures = {
    rate: FEATURE_RATE,
    frames,
    duration,
    low: new Float32Array(frames),
    mid: new Float32Array(frames),
    high: new Float32Array(frames),
    rms: new Float32Array(frames),
    flux: new Float32Array(frames),
    spectrum: new Float32Array(frames * SPECTRUM_BINS),
  };

  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(nyq);
  const prevLog = new Float64Array(nyq);
  // amplitude normalisation so a full-scale sine reads ~0 dB
  const norm = 2 / (N * 0.42);

  const bandRms = (r: [number, number]) => {
    let s = 0;
    for (let k = r[0]; k <= r[1]; k++) s += mag[k] * mag[k];
    return Math.sqrt(s); // total band energy (each band is normalised later)
  };

  const rmsHalf = Math.round(sampleRate / FEATURE_RATE);
  for (let f = 0; f < frames; f++) {
    const centre = Math.round((f / FEATURE_RATE) * sampleRate);
    const start = centre - N / 2;
    for (let i = 0; i < N; i++) {
      const idx = start + i;
      const v = idx >= 0 && idx < samples.length ? samples[idx] : 0;
      re[i] = v * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let flux = 0;
    for (let k = 0; k < nyq; k++) {
      const m = Math.hypot(re[k], im[k]) * norm;
      mag[k] = m;
      const lg = Math.log10(m + 1e-6);
      const d = lg - prevLog[k];
      if (d > 0 && f > 0) flux += d;
      prevLog[k] = lg;
    }
    out.flux[f] = flux / nyq;
    out.low[f] = toDb(bandRms(lowR));
    out.mid[f] = toDb(bandRms(midR));
    out.high[f] = toDb(bandRms(highR));
    for (let s = 0; s < SPECTRUM_BINS; s++) {
      const [a, b] = edges[s];
      let m = 0;
      for (let k = a; k <= b; k++) m = Math.max(m, mag[k]);
      out.spectrum[f * SPECTRUM_BINS + s] = toDb(m);
    }
    let sq = 0, cnt = 0;
    for (let i = centre - rmsHalf; i < centre + rmsHalf; i++) {
      if (i >= 0 && i < samples.length) { sq += samples[i] * samples[i]; cnt++; }
    }
    out.rms[f] = toDb(Math.sqrt(sq / Math.max(1, cnt)));
    if (onProgress && (f & 511) === 0) onProgress(f / frames);
  }
  return out;
}

/** Down-mix an AudioBuffer-like set of channels to mono. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length;
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i];
  const g = 1 / channels.length;
  for (let i = 0; i < n; i++) out[i] *= g;
  return out;
}
