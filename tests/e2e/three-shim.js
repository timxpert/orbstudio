// Minimal raw-WebGL stand-in for the slice of Three.js the app uses (test only).
export const RGBAFormat = 1, UnsignedByteType = 2, LinearFilter = 3, ClampToEdgeWrapping = 4;
export class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
export class Vector3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; } }
export class Texture { constructor() { this.needsUpdate = false; this.version = 0; } dispose() { this.disposed = true; } }
export class DataTexture extends Texture { constructor(data, w, h) { super(); this.image = { data, width: w, height: h }; } }
export class CanvasTexture extends Texture { constructor(c) { super(); this.image = c; this.isCanvas = true; } }
export class Scene { add(m) { this.mesh = m; } }
export class OrthographicCamera {}
export class PlaneGeometry { dispose() {} }
export class ShaderMaterial { constructor(o) { Object.assign(this, o); } dispose() {} }
export class Mesh { constructor(g, m) { this.geometry = g; this.material = m; } }
window.__glContexts = 0;
export class WebGLRenderer {
  constructor({ canvas, preserveDrawingBuffer }) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer, antialias: false, depth: false });
    if (!gl) throw new Error('no webgl2');
    window.__glContexts++;
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,0, 3,-1,0, -1,3,0]), gl.STATIC_DRAW);
    this.tex = new Map();
  }
  setPixelRatio() {}
  setSize(w, h) { this.canvas.width = w; this.canvas.height = h; }
  program(mat) {
    if (this.prog) return this.prog;
    const gl = this.gl;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec3 position;\n' + mat.vertexShader));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, mat.fragmentShader));
    gl.bindAttribLocation(p, 0, 'position'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return (this.prog = p);
  }
  upload(t) {
    const gl = this.gl;
    let g = this.tex.get(t);
    if (!g) { g = gl.createTexture(); this.tex.set(t, g); t.needsUpdate = true; }
    gl.bindTexture(gl.TEXTURE_2D, g);
    if (t.needsUpdate) {
      if (t.isCanvas) { gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, t.image); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); }
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t.image.width, t.image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, t.image.data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t.needsUpdate = false;
    }
  }
  render(scene) {
    const gl = this.gl, mat = scene.mesh.material, p = this.program(mat);
    gl.useProgram(p);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    let unit = 0;
    for (const [name, u] of Object.entries(mat.uniforms)) {
      const loc = gl.getUniformLocation(p, name); if (!loc) continue;
      const v = u.value;
      if (v instanceof Texture) { gl.activeTexture(gl.TEXTURE0 + unit); this.upload(v); gl.uniform1i(loc, unit++); }
      else if (v instanceof Vector3) gl.uniform3f(loc, v.x, v.y, v.z);
      else if (v instanceof Vector2) gl.uniform2f(loc, v.x, v.y);
      else gl.uniform1f(loc, v);
    }
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    window.__renders = (window.__renders || 0) + 1;
  }
  dispose() { this.disposed = true; }
  forceContextLoss() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); window.__glContexts--; }
}
