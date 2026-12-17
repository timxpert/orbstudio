// Decoding, playback and the preview clock. Analysis runs in a Worker.

import workerSrc from '../../build/analysis.worker-bundle.js';
import type { RawFeatures } from './analysis';

export async function analyseInWorker(buffer: AudioBuffer, onProgress: (p: number) => void): Promise<RawFeatures> {
  const url = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
  const worker = new Worker(url);
  try {
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice());
    return await new Promise<RawFeatures>((resolve, reject) => {
      worker.onmessage = (e) => {
        if (e.data.type === 'progress') onProgress(e.data.p);
        else if (e.data.type === 'done') resolve(e.data.features);
      };
      worker.onerror = (e) => reject(new Error(e.message || 'Analysis worker failed'));
      worker.postMessage({ channels, sampleRate: buffer.sampleRate }, channels.map((c) => c.buffer));
    });
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

export class AudioPlayer {
  readonly ctx: AudioContext;
  buffer: AudioBuffer | null = null;
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode;
  private startCtxTime = 0; // ctx time at which offset 0 would have played
  private pausedAt = 0;
  playing = false;
  onEnded: (() => void) | null = null;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
  }

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    try {
      return await this.ctx.decodeAudioData(data);
    } catch {
      throw new Error('This browser could not decode that file. Try MP3, WAV, M4A/AAC or FLAC.');
    }
  }

  load(buffer: AudioBuffer) {
    this.stop();
    this.buffer = buffer;
    this.pausedAt = 0;
  }

  get duration() {
    return this.buffer?.duration ?? 0;
  }

  /** Time of the sound currently reaching the speakers (latency-compensated). */
  get time(): number {
    if (!this.playing) return this.pausedAt;
    const latency = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    return Math.min(this.duration, Math.max(0, this.ctx.currentTime - this.startCtxTime - latency));
  }

  async play() {
    if (!this.buffer || this.playing) return;
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.pausedAt >= this.duration - 0.01) this.pausedAt = 0;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gain);
    const offset = this.pausedAt;
    src.start(0, offset);
    this.startCtxTime = this.ctx.currentTime - offset;
    src.onended = () => {
      if (this.src !== src) return;
      this.playing = false;
      this.pausedAt = this.duration;
      this.src = null;
      this.onEnded?.();
    };
    this.src = src;
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.pausedAt = this.time;
    this.stop();
  }

  seek(t: number) {
    const was = this.playing;
    this.stop();
    this.pausedAt = Math.min(Math.max(0, t), this.duration);
    if (was) void this.play();
  }

  private stop() {
    if (this.src) {
      const s = this.src;
      this.src = null;
      try { s.stop(); } catch { /* already stopped */ }
      s.disconnect();
    }
    this.playing = false;
  }
}

/** A built-in 24 s demo track (kick, hats, pad, vocal-like formant) so the app works without a file. */
export async function synthDemoTrack(sampleRate = 48000): Promise<AudioBuffer> {
  const dur = 24;
  const ctx = new OfflineAudioContext(2, dur * sampleRate, sampleRate);
  const master = ctx.createGain();
  master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  const bpm = 112, beat = 60 / bpm;

  // noise buffer for hats
  const nb = ctx.createBuffer(1, sampleRate, sampleRate);
  const nd = nb.getChannelData(0);
  let seed = 7;
  for (let i = 0; i < nd.length; i++) { seed = (seed * 16807) % 2147483647; nd[i] = seed / 1073741823.5 - 1; }

  for (let t = 4 * beat; t < dur - 2 * beat; t += beat) {
    // kick
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + 0.4);
    // off-beat hat
    if (t > 8 * beat) {
      const h = ctx.createBufferSource();
      h.buffer = nb;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 7000;
      const hg = ctx.createGain();
      const ht = t + beat / 2;
      hg.gain.setValueAtTime(0.0001, ht);
      hg.gain.exponentialRampToValueAtTime(0.25, ht + 0.002);
      hg.gain.exponentialRampToValueAtTime(0.0001, ht + 0.08);
      h.connect(hp).connect(hg).connect(master);
      h.start(ht, (t * 0.37) % 0.5, 0.1);
    }
  }
  // pad chords
  const chords = [[220, 261.6, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 329.6]];
  const bar = beat * 4;
  for (let i = 0; i * bar < dur; i++) {
    const t = i * bar;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1400; lp.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.6);
    g.gain.linearRampToValueAtTime(0.0001, t + bar + 0.3);
    lp.connect(g).connect(master);
    for (const f of chords[i % 4]) for (const d of [-6, 6]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d;
      o.connect(lp); o.start(t); o.stop(t + bar + 0.4);
    }
  }
  // vocal-ish phrases: buzzy source through a moving band-pass
  for (let p = 0; p < 4; p++) {
    const t = 2 + p * 5.5, len = 2.6;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(180 + p * 20, t);
    o.frequency.linearRampToValueAtTime(240 + p * 15, t + len * 0.5);
    o.frequency.linearRampToValueAtTime(170, t + len);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 5;
    bp.frequency.setValueAtTime(700, t);
    for (let k = 1; k <= 6; k++) bp.frequency.linearRampToValueAtTime(k % 2 ? 1800 : 600, t + (k * len) / 6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.15);
    g.gain.setValueAtTime(0.5, t + len - 0.3);
    g.gain.linearRampToValueAtTime(0.0001, t + len);
    o.connect(bp).connect(g).connect(master);
    o.start(t); o.stop(t + len + 0.05);
  }
  return ctx.startRendering();
}
