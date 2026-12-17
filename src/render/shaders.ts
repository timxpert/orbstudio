// GLSL for the orb. Written in GLSL ES 1.0 style; Three.js upgrades it for
// WebGL2. All lengths are in "frame units": 1.0 = the frame's short side, so
// the image looks the same at every resolution.

export const VERT = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const NOISE = /* glsl */ `
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

// Simplex noise, Ashima Arts / Stefan Gustavson (MIT)
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}

float fbm(vec3 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 2; i++) { s += a * snoise(p); p = p * 1.9 + vec3(1.7, 9.2, 3.1); a *= 0.45; }
  return s;
}

float hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

export const FRAG = /* glsl */ `
precision highp float;

uniform vec2 uResolution;   // px
uniform float uTime;        // seconds
uniform float uFlow;        // integrated colour-flow phase
uniform float uSize;        // radius, frame units
uniform float uGlow;
uniform float uIntensity;
uniform float uLow, uMid, uHigh, uRms, uFlux;
uniform sampler2D uSpectrum; // 64x1, red = 0..1
uniform sampler2D uGradient; // 256x1 sRGB
uniform vec3 uBgColor;       // sRGB
uniform sampler2D uBgImage;
uniform float uBgMode;       // 0 colour, 1 image
uniform float uBgAspect;     // image width/height
uniform float uBgDim;
uniform float uStyle;        // 0 fluid swirl, 1 linear (directional) gradient
uniform float uAngle;        // linear gradient angle, radians
uniform float uShading;      // 0 flat .. 1 volumetric

${NOISE}

const float PI = 3.14159265359;

vec3 toLinear(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }
vec3 toSrgb(vec3 c){ return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
vec3 lut(float x){ return toLinear(texture2D(uGradient, vec2(clamp(x, 0.002, 0.998), 0.5)).rgb); }
float spec(float s){
  float o = 2.5 / 64.0;
  float a = 0.0;
  for (int k = -2; k <= 2; k++) a += texture2D(uSpectrum, vec2(clamp(s + float(k) * o, 0.0, 1.0), 0.5)).r * (3.0 - abs(float(k)));
  return a / 9.0;
}
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main() {
  float shortSide = min(uResolution.x, uResolution.y);
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution) / shortSide;
  float px = 1.0 / shortSide;
  float I = uIntensity;

  // ---- background
  vec3 bg = toLinear(uBgColor);
  if (uBgMode > 0.5) {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float fa = uResolution.x / uResolution.y;
    vec2 sc = fa > uBgAspect ? vec2(1.0, uBgAspect / fa) : vec2(fa / uBgAspect, 1.0);
    uv = (uv - 0.5) * sc + 0.5;
    bg = toLinear(texture2D(uBgImage, uv).rgb) * (1.0 - uBgDim);
  }

  // ---- orb boundary r(theta, t)
  float r = length(p);
  float ang = atan(p.y, p.x);
  vec2 dir = vec2(cos(ang), sin(ang));
  // circular spectrum: bass at the bottom, treble at the top, mirrored, slowly rotating
  vec2 rp = rot(uFlow * 0.08) * p;
  float s = abs(atan(rp.x, -rp.y)) / PI;
  float sp = spec(s);

  float n1 = snoise(vec3(dir * 1.25, uFlow * 0.22));
  float n2 = snoise(vec3(dir * (2.2 + 1.5 * uHigh), uTime * 0.5 + 11.0));
  float R = uSize * (1.0 + 0.008 * sin(uTime * 1.3) + I * (0.08 * uLow + 0.03 * uFlux));
  R += uSize * I * (0.03 * n1 * (0.12 + 1.1 * uMid) + 0.008 * n2 * uHigh + 0.05 * sp * (0.35 + 0.65 * uMid));
  float d = r - R;
  float aa = 1.25 * px + uSize * 0.006;
  float edge = 1.0 - smoothstep(-aa, aa, d);

  vec3 col = bg;

  // ---- glow
  vec3 glowCol = lut(0.5 + 0.42 * sin(ang + uFlow * 0.3));
  float glowAmt = uGlow * (0.35 + I * (0.55 * uLow + 0.25 * uRms + 0.2 * uFlux));
  float halo = exp(-max(d, 0.0) / (uSize * (0.22 + 0.1 * uLow * I)));
  // additive light on dark backgrounds, soft tinted haze on light ones
  float bgLuma = dot(bg, vec3(0.2126, 0.7152, 0.0722));
  float ga = glowAmt * halo * 0.55;
  vec3 onDark = col + glowCol * ga;
  vec3 onLight = mix(col, glowCol, clamp(ga * 0.8, 0.0, 1.0));
  col = mix(onDark, onLight, smoothstep(0.25, 0.7, bgLuma));

  // ---- interior (only computed near/inside the orb)
  if (d < aa * 2.0) {
    vec2 q = p / max(R, 1e-4);
    float z = sqrt(max(0.0, 1.0 - dot(q, q)));
    // volumetric look samples noise on a sphere; the flat look uses plain 2D noise
    vec3 q3 = mix(vec3(q * 0.85, 0.5), vec3(q, z), uShading);
    float warpAmt = 0.45 + I * (0.45 * uMid + 0.2 * uFlux);
    vec3 w = vec3(snoise(q3 * 0.6 + vec3(uFlow * 0.12, 0.0, 0.0)),
                  snoise(q3 * 0.6 + vec3(5.2, 1.3, uFlow * 0.1)), 0.0);
    float g = fbm(q3 * (0.55 + 0.35 * uHigh * I) + w * warpAmt + vec3(0.0, 0.0, uFlow * 0.08));
    float coord;
    if (uStyle < 0.5) {
      vec2 qr = rot(uFlow * 0.22) * q;
      coord = 0.5 + 0.42 * qr.x + 0.55 * g;
    } else {
      // directional gradient (top -> bottom at uAngle), gently warped by the fluid noise;
      // bass pushes the warm end up into the orb
      vec2 qa = rot(-uAngle) * q;
      coord = 0.5 - 0.5 * qa.y + 0.1 * g + I * (0.14 * uLow + 0.05 * uFlux) * (0.5 - 0.5 * qa.y + 0.3);
      coord += 0.03 * sin(uFlow * 0.5 + qa.x * 2.0);
    }
    vec3 base = lut(coord);
    float shade = mix(1.0, mix(0.78, 1.06, z), uShading);
    vec3 orb = base * shade * (1.0 + uShading * (0.35 * uLow * I - 0.08));
    float rim = pow(1.0 - z, 3.0) * uShading;
    orb += lut(1.0 - coord) * rim * (0.35 + 0.4 * uHigh * I);
    vec2 hp = q - vec2(-0.32, 0.36);
    orb += vec3(1.0) * exp(-dot(hp, hp) * 6.0) * 0.12 * uShading;
    col = mix(col, orb, edge);
  }

  col = min(col, vec3(1.0));

  vec3 outc = toSrgb(col);
  // blue-ish noise dither kills banding (also helps the video encoder)
  float dth = hash12(gl_FragCoord.xy + fract(uTime * 13.7) * vec2(57.0, 113.0)) - 0.5;
  outc += dth / 255.0;
  gl_FragColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
}
`;
