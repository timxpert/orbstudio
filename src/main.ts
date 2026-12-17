// App shell: wires settings, audio, preview renderer and export together.

import { AudioPlayer, analyseInWorker, synthDemoTrack } from './audio/player';
import { shape, sampleAt, emptySample, type ShapedFeatures } from './audio/features';
import type { RawFeatures } from './audio/analysis';
import { OrbRenderer } from './render/OrbRenderer';
import { gradientCss } from './render/gradient';
import {
  DEFAULT_SETTINGS, PRESETS, ASPECTS, RESOLUTIONS, frameSize, cloneSettings,
  type OrbSettings, type Aspect,
} from './state/settings';
import { ExportJob, ExportCancelled, probeCapabilities, type ExportResult } from './export/ExportJob';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const h = (tag: string, attrs: Record<string, any> = {}, ...kids: (Node | string)[]) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) (el as any)[k] = v;
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...kids);
  return el;
};
const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---------------------------------------------------------------- state
const settings: OrbSettings = cloneSettings(DEFAULT_SETTINGS);
let raw: RawFeatures | null = null;
let shaped: ShapedFeatures | null = null;
let fileName = '';
let bgImage: HTMLImageElement | null = null;
const player = new AudioPlayer();

// ---------------------------------------------------------------- layout
document.body.innerHTML = `
<div class="app">
  <header>
    <div class="brand"><i></i>Orb Studio</div>
    <div class="file" id="file">No audio loaded</div>
    <input type="file" id="audioIn" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg" hidden>
    <button class="btn" id="openBtn">Upload audio</button>
    <button class="btn primary" id="exportBtn">Export MP4</button>
  </header>
  <main class="stage" id="stage">
    <canvas id="view"></canvas>
    <div class="frame-label" id="frameLabel"></div>
    <div class="analysing" id="analysing">Analysing…</div>
    <div class="empty" id="empty"><span>Drop an audio file, or</span><button class="btn" id="openBtn2">Upload</button><button class="btn ghost" id="demoBtn">Try demo track</button></div>
    <div class="drop">Drop audio to load</div>
  </main>
  <div class="transport">
    <button class="play" id="play" disabled aria-label="Play">${'▶'}</button>
    <input type="range" id="scrub" min="0" max="1" step="0.001" value="0" disabled aria-label="Position">
    <div class="time" id="time">0:00 / 0:00</div>
  </div>
  <aside id="panel"></aside>
</div>
<div class="modal-bg" id="modalBg"><div class="modal" id="modal"></div></div>
<div class="toast" id="toast"></div>`;

const canvas = $<HTMLCanvasElement>('#view');
const stage = $('#stage');
const renderer = new OrbRenderer(canvas);
renderer.applySettings(settings);

function toast(msg: string) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout((t as any)._h);
  (t as any)._h = setTimeout(() => t.classList.remove('show'), 4500);
}

// ---------------------------------------------------------------- preview sizing
function layoutCanvas() {
  const r = stage.getBoundingClientRect();
  const pad = 40;
  const aw = r.width - pad * 2, ah = r.height - pad * 2;
  const a = ASPECTS[settings.aspect];
  let w = aw, hh = aw / a;
  if (hh > ah) { hh = ah; w = ah * a; }
  canvas.style.width = `${Math.round(w)}px`;
  canvas.style.height = `${Math.round(hh)}px`;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  renderer.setSize(w * dpr, hh * dpr);
  const fs = frameSize(settings.aspect, settings.resolution);
  $('#frameLabel').textContent = `${settings.aspect} · ${fs.width}×${fs.height} · ${settings.fps} fps`;
}
new ResizeObserver(layoutCanvas).observe(stage);

// ---------------------------------------------------------------- render loop
const smp = emptySample();
const idleStart = performance.now();
let scrubbing = false;
function frame() {
  const t = player.buffer ? player.time : (performance.now() - idleStart) / 1000;
  renderer.render(t, sampleAt(shaped, t, smp));
  if (player.buffer && !scrubbing) {
    ($('#scrub') as HTMLInputElement).value = String(player.duration ? t / player.duration : 0);
  }
  if (player.buffer) $('#time').textContent = `${fmtTime(t)} / ${fmtTime(player.duration)}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- audio loading
let reshapeTimer = 0;
function reshape() {
  if (!raw) return;
  clearTimeout(reshapeTimer);
  reshapeTimer = window.setTimeout(() => { shaped = shape(raw!, settings); }, 60);
}

async function loadBuffer(buf: AudioBuffer, name: string) {
  player.load(buf);
  fileName = name;
  $('#file').textContent = `${name} · ${fmtTime(buf.duration)}`;
  $('#empty').style.display = 'none';
  const an = $('#analysing');
  an.classList.add('show');
  try {
    raw = await analyseInWorker(buf, (p) => (an.textContent = `Analysing… ${Math.round(p * 100)}%`));
    shaped = shape(raw, settings);
  } finally {
    an.classList.remove('show');
    an.textContent = 'Analysing…';
  }
  ($('#play') as HTMLButtonElement).disabled = false;
  ($('#scrub') as HTMLInputElement).disabled = false;
  updatePlayIcon();
}

async function loadFile(f: File) {
  try {
    if (player.ctx.state !== 'running') void player.ctx.resume();
    const buf = await player.decode(await f.arrayBuffer());
    await loadBuffer(buf, f.name.replace(/\.[^.]+$/, ''));
  } catch (e) {
    toast((e as Error).message);
  }
}

const audioIn = $<HTMLInputElement>('#audioIn');
audioIn.onchange = () => { const f = audioIn.files?.[0]; if (f) void loadFile(f); audioIn.value = ''; };
$('#openBtn').onclick = $('#openBtn2').onclick = () => audioIn.click();
$('#demoBtn').onclick = async () => {
  void player.ctx.resume();
  const b = $<HTMLButtonElement>('#demoBtn');
  b.disabled = true; b.textContent = 'Generating…';
  try { await loadBuffer(await synthDemoTrack(), 'Demo track'); } finally { b.disabled = false; b.textContent = 'Try demo track'; }
};
stage.ondragover = (e) => { e.preventDefault(); stage.classList.add('dragging'); };
stage.ondragleave = () => stage.classList.remove('dragging');
stage.ondrop = (e) => {
  e.preventDefault();
  stage.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) f.type.startsWith('image/') ? void setBgImage(f) : void loadFile(f);
};

// ---------------------------------------------------------------- transport
function updatePlayIcon() { $('#play').textContent = player.playing ? '❚❚' : '▶'; }
player.onEnded = updatePlayIcon;
$('#play').onclick = async () => { player.playing ? player.pause() : await player.play(); updatePlayIcon(); };
const scrub = $<HTMLInputElement>('#scrub');
scrub.oninput = () => { scrubbing = true; player.seek(Number(scrub.value) * player.duration); };
scrub.onchange = () => { scrubbing = false; };
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement && e.target.type !== 'range') && player.buffer && !$('#modalBg').classList.contains('show')) {
    e.preventDefault();
    $('#play').click();
  }
});

// ---------------------------------------------------------------- controls
const panel = $('#panel');
const changed = (opts: { reshape?: boolean; layout?: boolean } = {}) => {
  renderer.applySettings(settings);
  if (opts.reshape) reshape();
  if (opts.layout) layoutCanvas();
};

function section(title: string, open = true, ...kids: HTMLElement[]) {
  const d = h('details', open ? { open: '' } : {}, h('summary', {}, title), h('div', { class: 'sec' }, ...kids));
  panel.append(d);
  return d;
}
type NumKey = { [K in keyof OrbSettings]: OrbSettings[K] extends number ? K : never }[keyof OrbSettings];
const sliders: (() => void)[] = [];
function slider(label: string, key: NumKey, min: number, max: number, step: number, fmt: (v: number) => string, opts: { reshape?: boolean } = {}) {
  const b = h('b');
  const input = h('input', { type: 'range', min, max, step }) as HTMLInputElement;
  const sync = () => { input.value = String(settings[key]); b.textContent = fmt(settings[key] as number); };
  input.oninput = () => { (settings as any)[key] = Number(input.value); b.textContent = fmt(Number(input.value)); changed(opts); };
  sliders.push(sync);
  sync();
  return h('div', { class: 'row' }, h('div', { class: 'lab' }, label, b), input);
}
function seg<T extends string | number>(options: [T, string][], get: () => T, set: (v: T) => void) {
  const wrap = h('div', { class: 'seg' });
  const btns = options.map(([v, l]) => {
    const b = h('button', { type: 'button' }, l);
    b.onclick = () => { set(v); refresh(); };
    wrap.append(b);
    return [v, b] as const;
  });
  const refresh = () => btns.forEach(([v, b]) => b.classList.toggle('on', v === get()));
  sliders.push(refresh);
  refresh();
  return wrap;
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

// Colours
const presetWrap = h('div', { class: 'presets' });
const presetBtns: HTMLElement[] = [];
PRESETS.forEach((p) => {
  const sorted = [...p.stops].sort((a, b) => a.pos - b.pos);
  const b = h('button', { class: 'preset', title: p.name, style: `background: radial-gradient(circle at 35% 30%, ${sorted[Math.floor(sorted.length / 2)].color}, ${sorted[sorted.length - 1].color} 80%)` });
  if (p.look?.style === 'linear') b.setAttribute('style', `background: ${gradientCss(p.stops).replace('90deg', '180deg')}; box-shadow: inset 0 0 0 1px #0003`);
  b.onclick = () => {
    settings.stops = JSON.parse(JSON.stringify(p.stops));
    if (p.look) Object.assign(settings, p.look);
    presetBtns.forEach((x) => x.classList.toggle('on', x === b));
    renderStops();
    sliders.forEach((s) => s());
    bgColorSync();
    changed();
  };
  presetBtns.push(b);
  presetWrap.append(h('div', { class: 'pitem' }, b, h('span', {}, p.name)));
});
presetBtns[0].classList.add('on');

const gradbar = h('div', { class: 'gradbar' });
const stopsWrap = h('div', { class: 'stops' });
function renderStops() {
  gradbar.style.background = gradientCss(settings.stops);
  stopsWrap.innerHTML = '';
  settings.stops.forEach((s, i) => {
    const col = h('input', { type: 'color', value: s.color, 'aria-label': `Stop ${i + 1} colour` }) as HTMLInputElement;
    const pos = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: s.pos, 'aria-label': `Stop ${i + 1} position` }) as HTMLInputElement;
    const lab = h('small', {}, pct(s.pos));
    const rm = h('button', { class: 'x', title: 'Remove stop' }, '×') as HTMLButtonElement;
    rm.disabled = settings.stops.length <= 2;
    col.oninput = () => { s.color = col.value; gradbar.style.background = gradientCss(settings.stops); changed(); presetBtns.forEach((x) => x.classList.remove('on')); };
    pos.oninput = () => { s.pos = Number(pos.value); lab.textContent = pct(s.pos); gradbar.style.background = gradientCss(settings.stops); changed(); };
    rm.onclick = () => { settings.stops.splice(i, 1); renderStops(); changed(); };
    stopsWrap.append(h('div', { class: 'stop' }, col, pos, lab, rm));
  });
}
renderStops();
const addStop = h('button', { class: 'btn', type: 'button' }, '+ Add colour stop') as HTMLButtonElement;
addStop.onclick = () => {
  if (settings.stops.length >= 8) return toast('Up to 8 colour stops.');
  const sorted = [...settings.stops].sort((a, b) => a.pos - b.pos);
  let gap = 0, at = 0.5;
  for (let i = 0; i < sorted.length - 1; i++) if (sorted[i + 1].pos - sorted[i].pos > gap) { gap = sorted[i + 1].pos - sorted[i].pos; at = (sorted[i].pos + sorted[i + 1].pos) / 2; }
  settings.stops.push({ color: '#ffffff', pos: Math.round(at * 100) / 100 });
  renderStops();
  changed();
};

section('Colour', true,
  presetWrap,
  h('div', { class: 'row' }, h('div', { class: 'lab' }, 'Gradient'), gradbar),
  stopsWrap, addStop,
  h('div', { class: 'row' }, h('div', { class: 'lab' }, 'Style'),
    seg<'linear' | 'fluid'>([['linear', 'Flat gradient'], ['fluid', 'Fluid swirl']], () => settings.style, (v) => { settings.style = v; changed(); })),
  slider('Gradient angle', 'angle', -90, 90, 1, (v) => `${v}°`),
  slider('Depth shading', 'shading', 0, 1, 0.01, pct),
);

section('Orb', true,
  slider('Size', 'size', 0.1, 0.45, 0.002, (v) => `${Math.round(v * 200)}%`),
  slider('Glow', 'glow', 0, 2, 0.01, pct),
  slider('Animation intensity', 'intensity', 0, 2, 0.01, pct),
);

section('Audio response', true,
  slider('Sensitivity', 'sensitivity', 0.25, 3, 0.01, (v) => `${v.toFixed(2)}×`, { reshape: true }),
  slider('Smoothness', 'smoothness', 0, 1, 0.01, pct, { reshape: true }),
);

// Background
const bgColor = h('input', { type: 'color', value: settings.bgColor, 'aria-label': 'Background colour' }) as HTMLInputElement;
const bgCode = h('code', {}, settings.bgColor);
const bgColorSync = () => { bgColor.value = settings.bgColor; bgCode.textContent = settings.bgColor; };
bgColor.oninput = () => { settings.bgColor = bgColor.value; bgCode.textContent = bgColor.value; changed(); };
const imgIn = h('input', { type: 'file', accept: 'image/*', hidden: '' }) as HTMLInputElement;
const imgBtn = h('button', { class: 'btn', type: 'button' }, 'Choose image') as HTMLButtonElement;
const imgClear = h('button', { class: 'btn ghost', type: 'button' }, 'Remove') as HTMLButtonElement;
imgClear.style.display = 'none';
imgBtn.onclick = () => imgIn.click();
imgIn.onchange = () => { const f = imgIn.files?.[0]; if (f) void setBgImage(f); imgIn.value = ''; };
imgClear.onclick = () => {
  bgImage = null;
  renderer.setBackgroundImage(null);
  settings.bgMode = 'color';
  imgClear.style.display = 'none';
  imgBtn.textContent = 'Choose image';
  changed();
};
async function setBgImage(f: File) {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    bgImage = img;
    renderer.setBackgroundImage(img);
    settings.bgMode = 'image';
    imgClear.style.display = '';
    imgBtn.textContent = 'Replace image';
    changed();
  } catch {
    toast('That image could not be opened.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
section('Background', false,
  h('div', { class: 'colorrow' }, bgColor, 'Colour', bgCode),
  h('div', { class: 'row' }, h('div', { class: 'lab' }, 'Image (cover fit)'), h('div', { style: 'display:flex;gap:8px' }, imgBtn, imgClear, imgIn)),
  slider('Image dim', 'bgImageDim', 0, 0.9, 0.01, pct),
);

// Output
const resSel = h('select', { 'aria-label': 'Export resolution' }) as HTMLSelectElement;
const fillRes = () => {
  resSel.innerHTML = '';
  for (const r of RESOLUTIONS) {
    const fs = frameSize(settings.aspect, r);
    const o = h('option', { value: r }, `${r === 2160 ? '4K' : r + 'p'} · ${fs.width}×${fs.height}`) as HTMLOptionElement;
    if (r === settings.resolution) o.selected = true;
    resSel.append(o);
  }
};
fillRes();
resSel.onchange = () => { settings.resolution = Number(resSel.value); layoutCanvas(); };
section('Output', true,
  h('div', { class: 'row' }, h('div', { class: 'lab' }, 'Aspect ratio'),
    seg<Aspect>([['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5'], ['9:16', '9:16']], () => settings.aspect, (v) => { settings.aspect = v; fillRes(); layoutCanvas(); })),
  h('div', { class: 'row' }, h('div', { class: 'lab' }, 'Resolution'), resSel),
  h('div', { class: 'row' }, h('div', { class: 'lab' }, 'Frame rate'),
    seg<30 | 60>([[30, '30 fps'], [60, '60 fps']], () => settings.fps, (v) => { settings.fps = v; layoutCanvas(); })),
);
layoutCanvas();

// ---------------------------------------------------------------- export
const modalBg = $('#modalBg'), modal = $('#modal');
let job: ExportJob | null = null;
let downloadUrl: string | null = null;
function closeModal() {
  if (job) return;
  modalBg.classList.remove('show');
  if (downloadUrl) { URL.revokeObjectURL(downloadUrl); downloadUrl = null; }
}
modalBg.onclick = (e) => { if (e.target === modalBg) closeModal(); };

$('#exportBtn').onclick = async () => {
  const fs = frameSize(settings.aspect, settings.resolution);
  const duration = player.buffer ? player.duration : 10;
  const caps = await probeCapabilities(fs.width, fs.height, settings.fps);
  const exact = caps.webcodecs && caps.avc;
  const frames = Math.ceil(duration * settings.fps);
  modal.innerHTML = '';
  const toDisk = h('input', { type: 'checkbox', id: 'toDisk' }) as HTMLInputElement;
  const estMB = (fs.width * fs.height * settings.fps * 0.2 * duration) / 8 / 1e6;
  if (estMB > 500) toDisk.checked = true;
  modal.append(
    h('h3', {}, 'Export video'),
    h('div', { class: 'kv' },
      'Format', h('b', {}, exact ? 'MP4 · H.264 + AAC' : caps.mediaRecorderMp4 ? 'MP4 (real-time capture)' : 'WebM (real-time capture)'),
      'Frame', h('b', {}, `${fs.width}×${fs.height} · ${settings.fps} fps`),
      'Length', h('b', {}, `${fmtTime(duration)} · ${frames.toLocaleString()} frames${player.buffer ? '' : ' (no audio: 10 s idle loop)'}`),
      'Estimated size', h('b', {}, `~${Math.max(1, Math.round(estMB))} MB`),
    ),
    ...(exact ? [] : [h('div', { class: 'warn' }, 'This browser cannot encode H.264 with WebCodecs, so the export will play in real time while it records. For a frame-exact MP4, use Chrome or Edge.')]),
    ...(caps.fileSystemAccess && exact && window.top === window ? [h('label', { class: 'check' }, toDisk, 'Write straight to disk (recommended for long or 4K exports)')] : []),
    h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: closeModal }, 'Close'),
      h('button', { class: 'btn primary', id: 'startExport', onclick: () => startExport(toDisk.checked && caps.fileSystemAccess && exact && window.top === window) }, 'Start export'),
    ),
  );
  modalBg.classList.add('show');
};

async function startExport(toDisk: boolean) {
  const base = (fileName || 'orb').replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'orb';
  const fs = frameSize(settings.aspect, settings.resolution);
  const baseName = `${base} orb ${fs.width}x${fs.height} ${settings.fps}fps`;
  let fileHandle: any;
  if (toDisk) {
    try {
      fileHandle = await (window as any).showSaveFilePicker({ suggestedName: `${baseName}.mp4`, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return; // user cancelled the picker
      fileHandle = undefined; // picker unavailable here: fall back to memory
    }
  }
  const wasPlaying = player.playing;
  player.pause();
  updatePlayIcon();

  modal.innerHTML = '';
  const bar = h('div', { class: 'bar' }, h('div'));
  const stageLab = h('span', {}, 'Preparing…');
  const meta = h('span', {}, '');
  const cancelBtn = h('button', { class: 'btn' }, 'Cancel') as HTMLButtonElement;
  modal.append(h('h3', {}, 'Exporting'), bar, h('div', { class: 'prog-meta' }, stageLab, meta), h('div', { class: 'actions' }, cancelBtn));

  job = new ExportJob({
    settings: cloneSettings(settings),
    features: shaped,
    audio: player.buffer,
    bgImage: settings.bgMode === 'image' ? bgImage : null,
    idleDuration: 10,
    baseName,
    fileHandle,
    onProgress: (p) => {
      const pctDone = p.total ? p.frame / p.total : 0;
      (bar.firstChild as HTMLElement).style.width = `${(pctDone * 100).toFixed(1)}%`;
      const labels: Record<string, string> = { preparing: 'Preparing…', rendering: p.note ?? 'Rendering frames', finalising: 'Finalising file…', verifying: 'Verifying file…', done: 'Done' };
      stageLab.textContent = labels[p.stage];
      meta.textContent = p.stage === 'rendering' ? `${p.frame.toLocaleString()} / ${p.total.toLocaleString()} · ${p.fps.toFixed(1)} fps · ${fmtTime(Math.max(0, p.eta))} left` : '';
    },
  });
  cancelBtn.onclick = () => { job?.cancel(); cancelBtn.disabled = true; cancelBtn.textContent = 'Cancelling…'; };

  let result: ExportResult | null = null;
  let error: unknown = null;
  try { result = await job.run(); } catch (e) { error = e; }
  job = null;
  showResult(result, error);
  if (wasPlaying) { await player.play(); updatePlayIcon(); }
}

function showResult(r: ExportResult | null, err: unknown) {
  modal.innerHTML = '';
  if (!r) {
    const cancelled = err instanceof ExportCancelled;
    modal.append(
      h('h3', {}, cancelled ? 'Export cancelled' : 'Export failed'),
      h('div', { class: 'note' }, cancelled ? 'All encoder and GPU resources were released.' : String((err as Error)?.message ?? err)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: closeModal }, 'Close')),
    );
    if (!cancelled) console.error(err);
    return;
  }
  const v = r.verification;
  const kv = h('div', { class: 'kv' },
    'File', h('b', {}, r.fileName),
    'Frame', h('b', {}, `${r.width}×${r.height} · ${r.fps} fps`),
    'Export time', h('b', {}, `${r.seconds.toFixed(1)} s`),
  );
  if (r.blob) kv.append('Size', h('b', {}, `${(r.blob.size / 1e6).toFixed(1)} MB`));
  if (v?.video) kv.append('Video track', h('b', {}, `${v.video.codec} · ${v.video.frames} frames · ${v.video.duration.toFixed(3)} s`));
  if (v?.audio) kv.append('Audio track', h('b', {}, `${v.audio.codec} · ${v.audio.sampleRate / 1000} kHz · ${v.audio.duration.toFixed(3)} s`));
  if (v?.avOffsetMs !== undefined) kv.append('A/V start offset', h('b', { class: Math.abs(v.avOffsetMs) <= 1 ? 'ok' : '' }, `${v.avOffsetMs} ms`));
  const actions = h('div', { class: 'actions' }, h('button', { class: 'btn ghost', onclick: closeModal }, 'Close'));
  if (r.blob) {
    const blob = r.blob;
    const dl = h('button', { class: 'btn primary' }, 'Download') as HTMLButtonElement;
    dl.onclick = () => void saveFile(blob, r.fileName, dl);
    actions.append(dl);
  }
  modal.append(
    h('h3', {}, r.savedToDisk ? 'Saved to disk' : 'Export ready'),
    kv,
    ...r.warnings.map((w) => h('div', { class: 'warn' }, w)),
    actions,
  );
}

// Inside a claude.ai artifact, downloads go through the platform capability;
// served on its own, a normal <a download> link is used.
const claudeRt = (window as any).claude;
const downloadsCap: Promise<any> = claudeRt?.use ? claudeRt.use('downloads').catch(() => null) : Promise.resolve(null);
async function saveFile(blob: Blob, name: string, btn: HTMLButtonElement) {
  const cap = await downloadsCap;
  if (cap) {
    btn.disabled = true;
    try {
      await cap.save({ filename: name, data: blob });
      btn.textContent = 'Saved';
    } catch (e: any) {
      btn.disabled = false;
      if (e?.code !== 'declined') toast(e?.code === 'host_unavailable' ? 'This app cannot save files. Open the page in a browser to download.' : `Download failed: ${e?.message ?? e?.code ?? e}`);
    }
    return;
  }
  if (!downloadUrl) downloadUrl = URL.createObjectURL(blob);
  const a = h('a', { href: downloadUrl, download: name }) as HTMLAnchorElement;
  document.body.append(a);
  a.click();
  a.remove();
}

// debug/testing hook
(window as any).__orb = { settings, player, get shaped() { return shaped; } };
