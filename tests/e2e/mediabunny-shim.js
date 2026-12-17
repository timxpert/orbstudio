// Test stand-in for Mediabunny: real WebCodecs encoders, but no MP4 muxing.
// Records what the app feeds in and keeps the H.264 Annex-B stream for ffprobe.
const log = (window.__mb = { videoFrames: [], audioFrames: 0, audioChunks: 0, keyframes: 0, h264: [], events: [] });
export const ALL_FORMATS = [];
export async function canEncodeVideo(codec, o) {
  const r = await VideoEncoder.isConfigSupported({ codec: 'avc1.640034', width: o.width, height: o.height, bitrate: o.bitrate });
  return !!r.supported;
}
export async function canEncodeAudio() {
  const r = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 });
  log.events.push('aac-native:' + r.supported);
  return !!r.supported;
}
export class Mp4OutputFormat { constructor(o) { this.o = o; } }
export class BufferTarget { constructor() { this.buffer = null; } }
export class StreamTarget { constructor(w) { this.w = w; } }
export class CanvasSource {
  constructor(canvas, cfg) {
    this.canvas = canvas; this.cfg = cfg;
    this.enc = new VideoEncoder({
      output: (chunk) => { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); log.h264.push(b); if (chunk.type === 'key') log.keyframes++; },
      error: (e) => log.events.push('venc-error:' + e.message),
    });
    this.enc.configure({ codec: 'avc1.640034', width: canvas.width, height: canvas.height, bitrate: cfg.bitrate, avc: { format: 'annexb' }, framerate: 30 });
    this.lastKey = -1e9;
  }
  async add(t, d) {
    const f = new VideoFrame(this.canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(d * 1e6) });
    const key = t - this.lastKey >= (this.cfg.keyFrameInterval ?? 2) - 1e-9;
    if (key) this.lastKey = t;
    this.enc.encode(f, { keyFrame: key }); f.close();
    log.videoFrames.push(t);
    while (this.enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
  }
}
export class AudioBufferSource {
  constructor(cfg) { this.cfg = cfg; }
  async add(buf) { log.audioChunks++; log.audioFrames += buf.length; log.audioRate = buf.sampleRate; }
}
export class Output {
  constructor({ format, target }) { this.format = format; this.target = target; this.tracks = []; }
  addVideoTrack(s, meta) { this.v = s; log.trackMeta = meta; }
  addAudioTrack(s) { this.a = s; }
  async start() { log.events.push('start'); }
  async finalize() {
    await this.v.enc.flush(); this.v.enc.close();
    log.events.push('finalize');
    const total = log.h264.reduce((a, b) => a + b.length, 0);
    const out = new Uint8Array(total); let o = 0; for (const b of log.h264) { out.set(b, o); o += b.length; }
    this.target.buffer = out.buffer;
  }
  async cancel() { log.events.push('cancel'); try { this.v?.enc.close(); } catch {} }
}
export class BlobSource { constructor(b) { this.b = b; } }
export class Input {
  constructor() {}
  async computeDuration() { return log.videoFrames.length / 30; }
  async getPrimaryVideoTrack() {
    const n = log.videoFrames.length, fps = n > 1 ? (n - 1) / (log.videoFrames[n - 1] - log.videoFrames[0]) : 0;
    return { getCodec: async () => 'avc', getDisplayWidth: async () => window.__expW, getDisplayHeight: async () => window.__expH,
      computePacketStats: async () => ({ packetCount: n, averagePacketRate: fps }), computeDuration: async () => n / fps, getFirstTimestamp: async () => log.videoFrames[0] };
  }
  async getPrimaryAudioTrack() {
    if (!log.audioFrames) return null;
    return { getCodec: async () => 'aac', getSampleRate: async () => log.audioRate, getNumberOfChannels: async () => 2,
      computeDuration: async () => log.audioFrames / log.audioRate, getFirstTimestamp: async () => 0 };
  }
  dispose() {}
}
