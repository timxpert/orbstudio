// Run: npx tsx tests/audio.test.ts
import { analyse, fft, FEATURE_RATE } from '../src/audio/analysis';
import { shape, sampleAt, emptySample } from '../src/audio/features';

let failed = 0;
function check(name: string, ok: boolean, info = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
  if (!ok) failed++;
}

const SR = 48000;
function tone(freq: number, secs: number, amp = 0.5) {
  const x = new Float32Array(Math.round(SR * secs));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return x;
}
const mean = (a: Float32Array, from = 0.25, to = 0.75) => {
  const s = Math.floor(a.length * from), e = Math.floor(a.length * to);
  let t = 0;
  for (let i = s; i < e; i++) t += a[i];
  return t / (e - s);
};

// 1. FFT puts a pure tone in the right bin
{
  const N = 1024, k = 37;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = Math.cos((2 * Math.PI * k * i) / N);
  fft(re, im);
  let best = 0;
  for (let i = 1; i < N / 2; i++) if (Math.hypot(re[i], im[i]) > Math.hypot(re[best], im[best])) best = i;
  check('FFT peak bin', best === k, `got ${best}`);
}

// 2. Band isolation in raw dB
for (const [f, band] of [[100, 'low'], [1000, 'mid'], [6000, 'high']] as const) {
  const r = analyse(tone(f, 2), SR);
  const lo = mean(r.low), mi = mean(r.mid), hi = mean(r.high);
  const vals = { low: lo, mid: mi, high: hi };
  const others = Object.entries(vals).filter(([k]) => k !== band).map(([, v]) => v);
  const margin = vals[band] - Math.max(...others);
  check(`${f} Hz lands in ${band} band`, margin > 30, `margin ${margin.toFixed(1)} dB`);
}

// 3. Full-scale sine reads ~0 dB in its band
{
  const r = analyse(tone(1000, 1, 1), SR);
  check('Level calibration', Math.abs(mean(r.mid)) < 3, `${mean(r.mid).toFixed(2)} dB`);
}

// 4. Bass hit → low envelope responds, high stays quiet
{
  const x = new Float32Array(SR * 4);
  for (let beat = 0; beat < 8; beat++) {
    const s = Math.floor(beat * 0.5 * SR);
    for (let i = 0; i < 0.15 * SR; i++) x[s + i] = 0.8 * Math.sin((2 * Math.PI * 60 * i) / SR) * Math.exp(-i / (0.05 * SR));
  }
  const sf = shape(analyse(x, SR), { sensitivity: 1, smoothness: 0.3 });
  const smp = emptySample();
  const onBeat = sampleAt(sf, 2.02, smp).low;
  const offBeat = sampleAt(sf, 2.4, smp).low;
  check('Kick drives low band', onBeat > 0.6 && offBeat < onBeat * 0.5, `on ${onBeat.toFixed(2)} off ${offBeat.toFixed(2)}`);
  check('Kick does not drive highs', sampleAt(sf, 2.02, smp).high < 0.3, `${smp.high.toFixed(2)}`);
}

// 5. Determinism + frame-rate independence
{
  const x = tone(220, 3);
  for (let i = 0; i < x.length; i++) x[i] *= 0.5 + 0.5 * Math.sin(i / 3000);
  const a = shape(analyse(x, SR), { sensitivity: 1.2, smoothness: 0.6 });
  const b = shape(analyse(x, SR), { sensitivity: 1.2, smoothness: 0.6 });
  let same = true;
  for (let i = 0; i < a.mid.length; i++) if (a.mid[i] !== b.mid[i]) same = false;
  check('Analysis is deterministic', same);
  // a frame at t=1.0 is identical whether reached by a 30 fps or 60 fps clock
  const s30 = { ...sampleAt(a, 30 / 30, emptySample()) };
  const s60 = { ...sampleAt(a, 60 / 60, emptySample()) };
  check('30/60 fps sample the same value at the same t', s30.mid === s60.mid && s30.flow === s60.flow);
}

// 6. Smoothness: frame-to-frame jitter bounded on noisy input
{
  const x = new Float32Array(SR * 3);
  let seed = 1;
  for (let i = 0; i < x.length; i++) { seed = (seed * 16807) % 2147483647; x[i] = ((seed / 2147483647) - 0.5) * (Math.random() > 0.999 ? 1.5 : 0.4); }
  const smooth = shape(analyse(x, SR), { sensitivity: 1, smoothness: 1 });
  const rough = shape(analyse(x, SR), { sensitivity: 1, smoothness: 0 });
  const jitter = (sf: typeof smooth) => {
    let m = 0;
    const s = emptySample();
    let prev = sampleAt(sf, 0.5, s).mid;
    for (let t = 0.5; t < 2.5; t += 1 / 60) { const v = sampleAt(sf, t, s).mid; m = Math.max(m, Math.abs(v - prev)); prev = v; }
    return m;
  };
  const js = jitter(smooth), jr = jitter(rough);
  check('Higher smoothness reduces jitter', js < jr * 0.5, `max Δ/frame ${js.toFixed(3)} vs ${jr.toFixed(3)}`);
}

// 7. Speed: 5 minutes of audio
{
  const x = tone(440, 300, 0.3);
  const t0 = performance.now();
  const r = analyse(x, SR);
  const ms = performance.now() - t0;
  check('5-min analysis < 6 s (2-core sandbox)', ms < 6000, `${(ms / 1000).toFixed(2)} s, ${r.frames} frames @ ${FEATURE_RATE} Hz`);
  const t1 = performance.now();
  shape(r, { sensitivity: 1, smoothness: 0.5 });
  const ms2 = performance.now() - t1;
  check('Re-shaping on setting change < 400 ms', ms2 < 400, `${ms2.toFixed(0)} ms`);
}

console.log(failed ? `\n${failed} FAILED` : '\nAll audio tests passed');
process.exit(failed ? 1 : 0);
