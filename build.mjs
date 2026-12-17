// Builds a single self-contained index.html. three, mediabunny and the AAC
// encoder load from jsDelivr through an import map (pinned versions).
import { build } from 'esbuild';
import fs from 'fs';

const VERSIONS = { three: '0.170.0', mediabunny: process.env.MB_VERSION || '1.66.8', aac: process.env.AAC_VERSION || '1.66.8' };
const IMPORT_MAP = {
  imports: {
    three: `https://cdn.jsdelivr.net/npm/three@${VERSIONS.three}/build/three.module.js`,
    mediabunny: `https://cdn.jsdelivr.net/npm/mediabunny@${VERSIONS.mediabunny}/dist/bundles/mediabunny.min.mjs`,
    '@mediabunny/aac-encoder': `https://cdn.jsdelivr.net/npm/@mediabunny/aac-encoder@${VERSIONS.aac}/dist/bundles/mediabunny-aac-encoder.mjs`,
  },
};

fs.mkdirSync('build', { recursive: true });
fs.mkdirSync('dist', { recursive: true });
await build({ entryPoints: ['src/audio/analysis.worker.ts'], bundle: true, format: 'iife', minify: true, outfile: 'build/analysis.worker-bundle.js', logLevel: 'warning' });
await build({
  entryPoints: ['src/main.ts'], bundle: true, format: 'esm', minify: true, target: 'es2022',
  external: ['three', 'mediabunny', '@mediabunny/aac-encoder'],
  loader: { '.worker-bundle.js': 'text' },
  outfile: 'build/app.js', logLevel: 'warning',
});
const css = fs.readFileSync('src/ui/styles.css', 'utf8');
const js = fs.readFileSync('build/app.js', 'utf8').replace(/<\/script/gi, '<\\/script');
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orb Studio</title>
<meta name="claude:search" content="A browser studio that turns an uploaded audio track into an animated, audio-reactive gradient orb and exports it as an MP4 video. Upload music or a voice recording, tune the colours, size, glow and motion, then render a frame-exact video. Similar to the glowing orb of AI voice assistants; an audio visualiser.">
<script type="importmap">${JSON.stringify(IMPORT_MAP)}</script>
<style>${css}</style>
</head>
<body>
<script type="module">${js}</script>
</body>
</html>`;
fs.writeFileSync('dist/index.html', html);
console.log('dist/index.html', (html.length / 1024).toFixed(1) + ' KB');
