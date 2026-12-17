// Frame-driven MP4 export. Each frame i is rendered at t = i / fps with the
// same renderer and feature sampler the preview uses, then handed to
// Mediabunny (WebCodecs H.264 + AAC). Awaiting each add() gives backpressure,
// so no frame is ever dropped and export speed is limited only by the encoder.

import {
  Output, Mp4OutputFormat, BufferTarget, StreamTarget, CanvasSource, AudioBufferSource,
  canEncodeVideo, canEncodeAudio, Input, BlobSource, ALL_FORMATS,
} from 'mediabunny';
import { OrbRenderer } from '../render/OrbRenderer';
import { sampleAt, emptySample, type ShapedFeatures } from '../audio/features';
import { frameSize, type OrbSettings } from '../state/settings';

export type ExportStage = 'preparing' | 'rendering' | 'finalising' | 'verifying' | 'done';

export interface ExportProgress {
  stage: ExportStage;
  frame: number;
  total: number;
  fps: number; // frames encoded per second (throughput)
  eta: number; // seconds
  note?: string;
}

export interface Verification {
  container: string;
  duration: number;
  video?: { codec: string; width: number; height: number; fps: number; frames: number; duration: number };
  audio?: { codec: string; sampleRate: number; channels: number; duration: number };
  avOffsetMs?: number;
}

export interface ExportResult {
  blob: Blob | null; // null when written straight to disk
  fileName: string;
  path: 'webcodecs' | 'mediarecorder';
  savedToDisk: boolean;
  width: number;
  height: number;
  fps: number;
  seconds: number; // wall-clock export time
  verification?: Verification;
  warnings: string[];
}

export interface ExportInput {
  settings: OrbSettings;
  features: ShapedFeatures | null;
  audio: AudioBuffer | null;
  bgImage: (CanvasImageSource & { width: number; height: number }) | null;
  idleDuration: number; // used when there is no audio
  baseName: string;
  fileHandle?: any; // FileSystemFileHandle from showSaveFilePicker (Chromium), optional
  onProgress: (p: ExportProgress) => void;
}

export interface Capabilities {
  webcodecs: boolean;
  avc: boolean;
  aacNative: boolean;
  mediaRecorderMp4: boolean;
  fileSystemAccess: boolean;
}

export class ExportCancelled extends Error {
  constructor() { super('Export cancelled'); }
}

export function videoBitrate(width: number, height: number, fps: number): number {
  return Math.round(Math.min(80e6, Math.max(4e6, width * height * fps * 0.2)));
}

export async function probeCapabilities(width = 1920, height = 1080, fps = 30): Promise<Capabilities> {
  const webcodecs = typeof (globalThis as any).VideoEncoder === 'function';
  let avc = false, aacNative = false;
  if (webcodecs) {
    try { avc = await canEncodeVideo('avc', { width, height, bitrate: videoBitrate(width, height, fps) }); } catch { avc = false; }
    try { aacNative = await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 }); } catch { aacNative = false; }
  }
  const MR = (globalThis as any).MediaRecorder;
  const mediaRecorderMp4 = !!MR && ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4'].some((m) => MR.isTypeSupported?.(m));
  return { webcodecs, avc, aacNative, mediaRecorderMp4, fileSystemAccess: 'showSaveFilePicker' in globalThis };
}

let aacRegistered = false;
async function ensureAac(): Promise<void> {
  if (aacRegistered) return;
  let native = false;
  try { native = await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 }); } catch { /* */ }
  if (!native) {
    // FFmpeg-based WASM AAC-LC encoder, loaded only when the browser lacks one (e.g. Firefox).
    const mod: any = await import('@mediabunny/aac-encoder');
    mod.registerAacEncoder();
  }
  aacRegistered = true;
}

/** Yield to the event loop without setTimeout clamping (works in background tabs). */
const yieldToUi = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

async function toEncodableAudio(buf: AudioBuffer): Promise<AudioBuffer> {
  const channels = Math.min(2, buf.numberOfChannels);
  if ((buf.sampleRate === 48000 || buf.sampleRate === 44100) && buf.numberOfChannels <= 2) return buf;
  const rate = 48000;
  const ctx = new OfflineAudioContext(channels, Math.ceil(buf.duration * rate), rate);
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.connect(ctx.destination);
  s.start();
  return ctx.startRendering();
}

function sliceAudio(buf: AudioBuffer, from: number, to: number): AudioBuffer {
  const len = Math.max(1, to - from);
  const out = new AudioBuffer({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(from, from + len), c);
  return out;
}

export async function verifyMp4(blob: Blob): Promise<Verification> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const v: Verification = { container: 'mp4', duration: await input.computeDuration() };
    const vt = await input.getPrimaryVideoTrack();
    const at = await input.getPrimaryAudioTrack();
    // Prefer the current async getters; fall back to the older (deprecated) properties.
    const get = async (t: any, fn: string, prop: string) => (typeof t[fn] === 'function' ? await t[fn]() : t[prop]);
    if (vt) {
      const stats = await vt.computePacketStats();
      v.video = {
        codec: String(await get(vt, 'getCodec', 'codec')),
        width: await get(vt, 'getDisplayWidth', 'displayWidth'),
        height: await get(vt, 'getDisplayHeight', 'displayHeight'),
        fps: stats.averagePacketRate, frames: stats.packetCount, duration: await vt.computeDuration(),
      };
    }
    if (at) {
      v.audio = {
        codec: String(await get(at, 'getCodec', 'codec')),
        sampleRate: await get(at, 'getSampleRate', 'sampleRate'),
        channels: await get(at, 'getNumberOfChannels', 'numberOfChannels'),
        duration: await at.computeDuration(),
      };
      if (vt) v.avOffsetMs = Math.round(((await vt.getFirstTimestamp()) - (await at.getFirstTimestamp())) * 1000);
    }
    return v;
  } finally {
    input.dispose?.();
  }
}

export class ExportJob {
  private cancelled = false;
  private output: any = null;
  private renderer: OrbRenderer | null = null;
  private recorder: MediaRecorder | null = null;

  constructor(private inp: ExportInput) {}

  cancel() {
    this.cancelled = true;
    try { this.recorder?.state !== 'inactive' && this.recorder?.stop(); } catch { /* */ }
  }

  private check() {
    if (this.cancelled) throw new ExportCancelled();
  }

  async run(): Promise<ExportResult> {
    const { settings } = this.inp;
    const { width, height } = frameSize(settings.aspect, settings.resolution);
    const caps = await probeCapabilities(width, height, settings.fps);
    try {
      if (caps.webcodecs && caps.avc) return await this.runWebCodecs(width, height);
      return await this.runMediaRecorder(width, height, caps);
    } finally {
      this.cleanup();
    }
  }

  private makeRenderer(width: number, height: number): OrbRenderer {
    const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
    const r = new OrbRenderer(canvas, { preserveDrawingBuffer: true });
    r.setSize(width, height);
    if (this.inp.bgImage) r.setBackgroundImage(this.inp.bgImage);
    r.applySettings(this.inp.settings);
    this.renderer = r;
    return r;
  }

  private duration() {
    return this.inp.audio ? this.inp.audio.duration : this.inp.idleDuration;
  }

  private async runWebCodecs(width: number, height: number): Promise<ExportResult> {
    const { settings, features, onProgress } = this.inp;
    const fps = settings.fps;
    const warnings: string[] = [];
    const started = performance.now();
    onProgress({ stage: 'preparing', frame: 0, total: 0, fps: 0, eta: 0 });

    const duration = this.duration();
    const total = Math.max(1, Math.ceil(duration * fps - 1e-6));
    const renderer = this.makeRenderer(width, height);

    let audio: AudioBuffer | null = null;
    if (this.inp.audio) {
      await ensureAac();
      audio = await toEncodableAudio(this.inp.audio);
    }
    this.check();

    let writable: any = null;
    let target: any;
    let format: any;
    if (this.inp.fileHandle) {
      writable = await this.inp.fileHandle.createWritable();
      target = new StreamTarget(writable, { chunked: true });
      format = new Mp4OutputFormat({ fastStart: false });
    } else {
      target = new BufferTarget();
      format = new Mp4OutputFormat({ fastStart: 'in-memory' });
    }
    const output = new Output({ format, target });
    this.output = output;

    const videoSource = new CanvasSource(renderer.canvas, {
      codec: 'avc',
      bitrate: videoBitrate(width, height, fps),
      keyFrameInterval: 2,
    });
    output.addVideoTrack(videoSource, { frameRate: fps });
    let audioSource: any = null;
    if (audio) {
      audioSource = new AudioBufferSource({ codec: 'aac', bitrate: 192000 });
      output.addAudioTrack(audioSource);
    }

    try {
      await output.start();
      const smp = emptySample();
      const sr = audio?.sampleRate ?? 48000;
      let audioPos = 0; // samples written
      const t0 = performance.now();
      for (let i = 0; i < total; i++) {
        this.check();
        const t = i / fps;
        // Interleave audio one second ahead of video to keep muxer memory low.
        if (audio && audioSource) {
          const want = Math.min(audio.length, Math.ceil((t + 1) * sr));
          if (want > audioPos) {
            await audioSource.add(sliceAudio(audio, audioPos, want));
            audioPos = want;
          }
        }
        renderer.render(t, sampleAt(features, t, smp));
        await videoSource.add(t, 1 / fps);
        if ((i & 3) === 3 || i === total - 1) {
          const el = (performance.now() - t0) / 1000;
          const rate = (i + 1) / Math.max(1e-3, el);
          onProgress({ stage: 'rendering', frame: i + 1, total, fps: rate, eta: (total - i - 1) / rate });
          await yieldToUi();
        }
      }
      if (audio && audioSource && audioPos < audio.length) await audioSource.add(sliceAudio(audio, audioPos, audio.length));
      this.check();
      onProgress({ stage: 'finalising', frame: total, total, fps: 0, eta: 0 });
      await output.finalize();
      this.output = null;
    } catch (e) {
      if (this.output) { try { await this.output.cancel(); } catch { /* */ } this.output = null; }
      if (writable) { try { await writable.abort(); } catch { /* */ } }
      throw e;
    }
    if (writable) { try { await writable.close(); } catch { /* already closed by Mediabunny */ } }

    // free the GPU context before verification
    this.renderer?.destroy();
    this.renderer = null;

    const blob: Blob | null = writable ? null : new Blob([target.buffer], { type: 'video/mp4' });
    onProgress({ stage: 'verifying', frame: total, total, fps: 0, eta: 0 });
    let verification: Verification | undefined;
    try {
      const file: Blob = blob ?? (await this.inp.fileHandle.getFile());
      verification = await verifyMp4(file);
      if (verification.video && Math.abs(verification.video.frames - total) > 0) warnings.push(`Expected ${total} frames, file has ${verification.video.frames}.`);
    } catch (e) {
      warnings.push('Could not re-read the file for verification: ' + (e as Error).message);
    }
    onProgress({ stage: 'done', frame: total, total, fps: 0, eta: 0 });
    return {
      blob, fileName: `${this.inp.baseName}.mp4`, path: 'webcodecs', savedToDisk: !!writable,
      width, height, fps, seconds: (performance.now() - started) / 1000, verification, warnings,
    };
  }

  /** Fallback: real-time capture. Not frame-exact, so it is clearly labelled in the UI. */
  private async runMediaRecorder(width: number, height: number, caps: Capabilities): Promise<ExportResult> {
    const { settings, features, onProgress } = this.inp;
    const MR = (globalThis as any).MediaRecorder;
    if (!MR) throw new Error('This browser supports neither WebCodecs video encoding nor MediaRecorder. Try Chrome or Edge.');
    const fps = settings.fps;
    const warnings = ['WebCodecs H.264 encoding is not available here, so the video was captured in real time. Frames may drop on slower machines; Chrome or Edge give a frame-exact export.'];
    const started = performance.now();
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const renderer = new OrbRenderer(canvas, { preserveDrawingBuffer: true });
    this.renderer = renderer;
    renderer.setSize(width, height);
    if (this.inp.bgImage) renderer.setBackgroundImage(this.inp.bgImage);
    renderer.applySettings(settings);

    const stream: MediaStream = (canvas as any).captureStream(fps);
    const ctx = new AudioContext();
    let src: AudioBufferSourceNode | null = null;
    if (this.inp.audio) {
      const dest = ctx.createMediaStreamDestination();
      src = ctx.createBufferSource();
      src.buffer = this.inp.audio;
      src.connect(dest);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    }
    const mime = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MR.isTypeSupported(m)) || '';
    if (!mime.startsWith('video/mp4')) warnings.push('This browser cannot record MP4, so the file is WebM.');
    const rec: MediaRecorder = new MR(stream, { mimeType: mime, videoBitsPerSecond: videoBitrate(width, height, fps) });
    this.recorder = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
    const duration = this.duration();
    const total = Math.ceil(duration * fps);
    const smp = emptySample();

    await ctx.resume();
    rec.start(1000);
    const t0 = ctx.currentTime + 0.1;
    src?.start(t0);
    await new Promise<void>((resolve) => {
      const tick = () => {
        if (this.cancelled) return resolve();
        const t = Math.max(0, ctx.currentTime - t0);
        renderer.render(t, sampleAt(features, t, smp));
        const frame = Math.min(total, Math.floor(t * fps));
        onProgress({ stage: 'rendering', frame, total, fps, eta: duration - t, note: 'Real-time capture' });
        if (t >= duration) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    if (rec.state !== 'inactive') rec.stop();
    await stopped;
    try { src?.stop(); } catch { /* */ }
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();
    this.check();
    const blob = new Blob(chunks, { type: mime || 'video/webm' });
    void caps;
    onProgress({ stage: 'done', frame: total, total, fps: 0, eta: 0 });
    return {
      blob, fileName: `${this.inp.baseName}.${mime.startsWith('video/mp4') ? 'mp4' : 'webm'}`, path: 'mediarecorder',
      savedToDisk: false, width, height, fps, seconds: (performance.now() - started) / 1000, warnings,
    };
  }

  private cleanup() {
    if (this.output) { try { this.output.cancel(); } catch { /* */ } this.output = null; }
    if (this.renderer) { this.renderer.destroy(); this.renderer = null; }
    this.recorder = null;
  }
}
