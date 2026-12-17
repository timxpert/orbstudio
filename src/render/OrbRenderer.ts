// Three.js wrapper around the orb shader. render(t, features) is a pure
// function of its inputs: preview and export share this class.

import * as THREE from 'three';
import { FRAG, VERT } from './shaders';
import { buildGradientLUT, hexToRgb } from './gradient';
import type { OrbSettings } from '../state/settings';
import type { FeatureSample } from '../audio/features';
import { SPECTRUM_BINS } from '../audio/analysis';

export interface RendererOptions {
  preserveDrawingBuffer?: boolean;
}

export class OrbRenderer {
  readonly renderer: any;
  private scene: any;
  private camera: any;
  private material: any;
  private mesh: any;
  private specData = new Uint8Array(SPECTRUM_BINS * 4);
  private specTex: any;
  private gradTex: any;
  private bgTex: any = null;
  private blankTex: any;
  private lastStopsKey = '';
  width = 0;
  height = 0;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, opts: RendererOptions = {}) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // the shader does its own analytic anti-aliasing
      alpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const mkTex = (data: Uint8Array, w: number) => {
      const t = new THREE.DataTexture(data, w, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    };
    this.specTex = mkTex(this.specData, SPECTRUM_BINS);
    this.gradTex = mkTex(new Uint8Array(256 * 4), 256);
    this.blankTex = mkTex(new Uint8Array([0, 0, 0, 255]), 1);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uFlow: { value: 0 },
        uSize: { value: 0.26 },
        uGlow: { value: 1 },
        uIntensity: { value: 1 },
        uLow: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uRms: { value: 0 }, uFlux: { value: 0 },
        uSpectrum: { value: this.specTex },
        uGradient: { value: this.gradTex },
        uBgColor: { value: new THREE.Vector3(0, 0, 0) },
        uBgImage: { value: this.blankTex },
        uBgMode: { value: 0 },
        uBgAspect: { value: 1 },
        uBgDim: { value: 0 },
        uStyle: { value: 1 },
        uAngle: { value: 0 },
        uShading: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  setSize(width: number, height: number) {
    width = Math.max(2, Math.round(width));
    height = Math.max(2, Math.round(height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    this.material.uniforms.uResolution.value.set(width, height);
  }

  /** Background image source; pass null to clear. Image is copied, so the caller may release it. */
  setBackgroundImage(img: CanvasImageSource & { width: number; height: number } | null) {
    if (this.bgTex) { this.bgTex.dispose(); this.bgTex = null; }
    const u = this.material.uniforms;
    if (!img) { u.uBgImage.value = this.blankTex; return; }
    const max = 2560;
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1);
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    (c.getContext('2d') as CanvasRenderingContext2D).drawImage(img, 0, 0, c.width, c.height);
    this.bgTex = new THREE.CanvasTexture(c);
    this.bgTex.minFilter = THREE.LinearFilter;
    this.bgTex.generateMipmaps = false;
    u.uBgImage.value = this.bgTex;
    u.uBgAspect.value = c.width / c.height;
  }

  applySettings(s: OrbSettings) {
    const u = this.material.uniforms;
    u.uSize.value = s.size;
    u.uGlow.value = s.glow;
    u.uIntensity.value = s.intensity;
    const [r, g, b] = hexToRgb(s.bgColor);
    u.uBgColor.value.set(r, g, b);
    u.uBgMode.value = s.bgMode === 'image' && this.bgTex ? 1 : 0;
    u.uBgDim.value = s.bgImageDim;
    u.uStyle.value = s.style === 'fluid' ? 0 : 1;
    u.uAngle.value = (s.angle * Math.PI) / 180;
    u.uShading.value = s.shading;
    const key = JSON.stringify(s.stops);
    if (key !== this.lastStopsKey) {
      this.lastStopsKey = key;
      this.gradTex.image.data.set(buildGradientLUT(s.stops));
      this.gradTex.needsUpdate = true;
    }
  }

  render(t: number, f: FeatureSample) {
    const u = this.material.uniforms;
    u.uTime.value = t;
    u.uFlow.value = f.flow;
    u.uLow.value = f.low;
    u.uMid.value = f.mid;
    u.uHigh.value = f.high;
    u.uRms.value = f.rms;
    u.uFlux.value = f.flux;
    for (let i = 0; i < SPECTRUM_BINS; i++) {
      const v = Math.round(Math.min(1, Math.max(0, f.spectrum[i])) * 255);
      this.specData[i * 4] = this.specData[i * 4 + 1] = this.specData[i * 4 + 2] = v;
      this.specData[i * 4 + 3] = 255;
    }
    this.specTex.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.specTex.dispose();
    this.gradTex.dispose();
    this.blankTex.dispose();
    this.bgTex?.dispose();
    this.renderer.dispose();
  }

  /** Frees the GPU context immediately (used by the export renderer). */
  destroy() {
    this.dispose();
    try { this.renderer.forceContextLoss(); } catch { /* ignore */ }
  }
}
