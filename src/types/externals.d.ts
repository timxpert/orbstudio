// The real packages ship full types; this offline build loads them from a CDN
// through an import map, so only the members the app uses are declared here.
declare module 'three' { const x: any; export = x; }
declare module 'mediabunny' {
  export const Output: any, Mp4OutputFormat: any, BufferTarget: any, StreamTarget: any, CanvasSource: any,
    AudioBufferSource: any, Input: any, BlobSource: any, ALL_FORMATS: any;
  export function canEncodeVideo(codec: string, opts?: object): Promise<boolean>;
  export function canEncodeAudio(codec: string, opts?: object): Promise<boolean>;
}
declare module '@mediabunny/aac-encoder' { export function registerAacEncoder(): void; }
declare module '*.worker-bundle.js' { const src: string; export default src; }
