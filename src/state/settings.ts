// Single serialisable settings object. Everything the renderer and exporter
// need is derived from this plus the audio feature timeline.

export interface ColorStop {
  color: string; // #rrggbb
  pos: number; // 0..1
}

export type Aspect = '16:9' | '1:1' | '4:5' | '9:16';
export type GradientStyle = 'linear' | 'fluid';
export type BackgroundMode = 'color' | 'image';

export interface OrbSettings {
  stops: ColorStop[];
  style: GradientStyle;
  angle: number; // degrees, linear style
  shading: number; // 0 flat .. 1 volumetric
  size: number; // orb radius as fraction of the frame's short side (0.1..0.45)
  glow: number; // 0..2
  intensity: number; // animation intensity 0..2
  sensitivity: number; // audio gain 0.25..3
  smoothness: number; // 0..1
  bgMode: BackgroundMode;
  bgColor: string;
  bgImageDim: number; // 0..1 darkening applied to background image
  aspect: Aspect;
  resolution: number; // short side in px: 720 | 1080 | 1440 | 2160
  fps: 30 | 60;
}

// Default look matches the reference artwork: flat white -> orange orb on warm off-white, 4:5.
const SUNRISE: ColorStop[] = [
  { color: '#ffffff', pos: 0 },
  { color: '#ffffff', pos: 0.22 },
  { color: '#fff1eb', pos: 0.38 },
  { color: '#ffdacc', pos: 0.52 },
  { color: '#ffb89f', pos: 0.7 },
  { color: '#ff8a5a', pos: 0.86 },
  { color: '#ff6a38', pos: 1 },
];

export const DEFAULT_SETTINGS: OrbSettings = {
  stops: SUNRISE,
  style: 'linear',
  angle: 8,
  shading: 0,
  size: 0.322,
  glow: 0.35,
  intensity: 1,
  sensitivity: 1,
  smoothness: 0.55,
  bgMode: 'color',
  bgColor: '#f7f6f3',
  bgImageDim: 0,
  aspect: '4:5',
  resolution: 1080,
  fps: 30,
};

export interface Preset {
  name: string;
  stops: ColorStop[];
  look?: Partial<OrbSettings>; // optional style/background that goes with the colours
}

const DARK: Partial<OrbSettings> = { style: 'fluid', shading: 1, glow: 0.9, bgColor: '#05060a' };

export const PRESETS: Preset[] = [
  { name: 'Sunrise', stops: SUNRISE, look: { style: 'linear', angle: 8, shading: 0, glow: 0.35, bgColor: '#f7f6f3' } },
  {
    name: 'Aurora',
    look: DARK,
    stops: [
      { color: '#6a5cff', pos: 0 },
      { color: '#2fb8ff', pos: 0.45 },
      { color: '#9ff3ff', pos: 0.7 },
      { color: '#ff7ad9', pos: 1 },
    ],
  },
  {
    name: 'Sky',
    look: DARK,
    stops: [
      { color: '#1f4bff', pos: 0 },
      { color: '#5aa8ff', pos: 0.4 },
      { color: '#d9efff', pos: 0.75 },
      { color: '#ffffff', pos: 1 },
    ],
  },
  {
    name: 'Nebula',
    look: DARK,
    stops: [
      { color: '#3a0ca3', pos: 0 },
      { color: '#b5179e', pos: 0.35 },
      { color: '#ff4d8d', pos: 0.65 },
      { color: '#4cc9f0', pos: 1 },
    ],
  },
  {
    name: 'Ember',
    look: DARK,
    stops: [
      { color: '#ff2e63', pos: 0 },
      { color: '#ff7a3d', pos: 0.5 },
      { color: '#ffd36e', pos: 1 },
    ],
  },
  {
    name: 'Lagoon',
    look: DARK,
    stops: [
      { color: '#00a896', pos: 0 },
      { color: '#02c39a', pos: 0.4 },
      { color: '#7cf7d4', pos: 0.7 },
      { color: '#3d5afe', pos: 1 },
    ],
  },
  {
    name: 'Mono',
    look: DARK,
    stops: [
      { color: '#3a4250', pos: 0 },
      { color: '#9aa4b2', pos: 0.5 },
      { color: '#ffffff', pos: 1 },
    ],
  },
];

export const ASPECTS: Record<Aspect, number> = { '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 };
export const RESOLUTIONS = [720, 1080, 1440, 2160];

/** Export frame size in pixels. `resolution` is the short side. Dimensions are even (H.264 needs it). */
export function frameSize(aspect: Aspect, shortSide: number): { width: number; height: number } {
  const a = ASPECTS[aspect];
  const even = (n: number) => Math.round(n / 2) * 2;
  if (a >= 1) return { width: even(shortSide * a), height: shortSide };
  return { width: shortSide, height: even(shortSide / a) };
}

export function cloneSettings(s: OrbSettings): OrbSettings {
  return JSON.parse(JSON.stringify(s));
}
