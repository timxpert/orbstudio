// Web Worker entry: decoded PCM in, raw feature timeline out.
import { analyse, mixToMono } from './analysis';

self.onmessage = (e: MessageEvent<{ channels: Float32Array[]; sampleRate: number }>) => {
  const { channels, sampleRate } = e.data;
  const mono = mixToMono(channels);
  const r = analyse(mono, sampleRate, (p) => (self as any).postMessage({ type: 'progress', p }));
  (self as any).postMessage({ type: 'done', features: r }, [
    r.low.buffer, r.mid.buffer, r.high.buffer, r.rms.buffer, r.flux.buffer, r.spectrum.buffer,
  ]);
};
