# Orb Studio

An audio-reactive gradient orb with frame-exact MP4 export. Runs entirely in the browser.

## Build
    npm install
    npm test          # audio pipeline unit tests
    npm run build     # -> dist/index.html (single file; three + mediabunny load from jsDelivr via an import map)

Open `dist/index.html` from any static server (ES modules don't load from file://).

## How it fits together
- `src/audio/analysis.ts`: offline FFT (2048-pt Blackman, 120 frames/s) in a Web Worker. Outputs low/mid/high bands, a 64-bin log spectrum, spectral flux and RMS.
- `src/audio/features.ts`: per-track normalisation, sensitivity, attack/release smoothing at a fixed rate, look-ahead to cancel smoothing lag. `sampleAt(t)` is a pure function of time.
- `src/render/`: Three.js full-screen quad + GLSL signed-distance orb. All sizes are in frame units (1 = the short side), so every resolution frames the orb the same way.
- `src/export/ExportJob.ts`: renders frame i at t = i/fps with the same renderer and feeds Mediabunny (WebCodecs H.264 + AAC). Awaiting each add() gives backpressure. The WASM AAC encoder loads only where the browser lacks one (e.g. Firefox). Falls back to real-time MediaRecorder capture where WebCodecs H.264 is missing. Re-reads the finished file to verify frame count, durations and A/V offset.

Because the preview and the export call the same `render(t, sampleAt(t))`, the export reproduces the preview.

## Tests
- `tests/audio.test.ts`: band isolation, level calibration, kick → low band, determinism, 30/60 fps parity, jitter reduction, speed.
- `tests/shader/`: compiles the production shader with raw WebGL2 in headless Chrome and renders reference frames.
- `tests/e2e/`: full app in headless Chrome with stand-ins for Three.js and Mediabunny (real WebCodecs H.264). It checks frame count, timestamps, keyframes, audio length, cancel and GPU cleanup.
