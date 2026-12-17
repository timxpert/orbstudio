// Raw WebGL2 harness: compiles the production shader without Three.js and
// renders a few frames so the look can be checked headlessly.
import { FRAG, VERT } from '../../src/render/shaders';
import { buildGradientLUT } from '../../src/render/gradient';
import { DEFAULT_SETTINGS, PRESETS } from '../../src/state/settings';

(window as any).renderFrame = (w: number, h: number, st: any) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const gl = c.getContext('webgl2', { preserveDrawingBuffer: true })!;
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'compile'); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec3 position;\n' + VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.bindAttribLocation(prog, 0, 'position');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
  gl.useProgram(prog);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,0, 3,-1,0, -1,3,0]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const tex = (unit: number, data: Uint8Array, tw: number, name: string) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(prog, name), unit);
  };
  const spec = new Uint8Array(64 * 4);
  for (let i = 0; i < 64; i++) { const v = Math.round(255 * (st.spec ?? 0) * (0.5 + 0.5 * Math.sin(i * 0.7))); spec.set([v, v, v, 255], i * 4); }
  const preset = PRESETS.find((p) => p.name === st.preset) ?? PRESETS[0];
  tex(0, spec, 64, 'uSpectrum'); tex(1, buildGradientLUT(preset.stops), 256, 'uGradient'); tex(2, new Uint8Array([0,0,0,255]), 1, 'uBgImage');
  const U = (n: string) => gl.getUniformLocation(prog, n);
  gl.uniform2f(U('uResolution'), w, h);
  gl.uniform1f(U('uTime'), st.t ?? 3); gl.uniform1f(U('uFlow'), st.flow ?? 1.5);
  gl.uniform1f(U('uSize'), st.size ?? DEFAULT_SETTINGS.size); gl.uniform1f(U('uGlow'), st.glow ?? DEFAULT_SETTINGS.glow);
  gl.uniform1f(U('uIntensity'), st.intensity ?? 1);
  for (const k of ['Low', 'Mid', 'High', 'Rms', 'Flux']) gl.uniform1f(U('u' + k), st[k.toLowerCase()] ?? 0);
  const bgc = st.bg ?? [0.02,0.024,0.04]; gl.uniform3f(U('uBgColor'), bgc[0], bgc[1], bgc[2]); gl.uniform1f(U('uStyle'), st.style ?? 1); gl.uniform1f(U('uAngle'), (st.angle ?? 8) * Math.PI/180); gl.uniform1f(U('uShading'), st.shading ?? 0); gl.uniform1f(U('uBgMode'), 0); gl.uniform1f(U('uBgAspect'), 1); gl.uniform1f(U('uBgDim'), 0);
  gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3);
  return c.toDataURL('image/png');
};
