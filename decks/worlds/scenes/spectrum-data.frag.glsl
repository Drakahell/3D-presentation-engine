// The transmission spectrum, in stage pixels (display-referred, alpha-blended).
// Above: transit depth against wavelength — a model curve with the bumps of
// methane and carbon dioxide (where the gas absorbs, the planet looks bigger)
// and measured points with error bars, drawn left to right as uReveal grows.
// Below: the same range as a strip of (false) colour with dark absorption
// bands where the bumps are. Wavelengths 0.8–5.2 µm.
precision highp float;

uniform vec4 uStage;     // uv of stage (0,0) and (1920,1080)
uniform vec4 uPlot;      // x, y, w, h (stage px)
uniform vec4 uStrip;
uniform float uReveal;   // 0..1 of the plot drawn
uniform float uLines;    // absorption bands in the strip 0..1
uniform float uShow;
uniform float uFocusCO2; // highlight of the CO2 band 0..1
uniform float uFocusCH4;

const float L0 = .8;
const float L1 = 5.2;
const int NP = 46;

float bump(float l, float c, float w, float a) { float x = (l - c) / w; return a * exp(-x * x); }
float ch4(float l) {
  return bump(l, 1.15, .05, .35) + bump(l, 1.38, .07, .45) + bump(l, 1.68, .08, .65) + bump(l, 2.3, .11, .75) + bump(l, 3.32, .17, 1.);
}
float co2(float l) { return bump(l, 4.3, .13, .78) + bump(l, 2.75, .05, .18); }
// transit depth above the baseline, 0..~1.1
float model(float l) { return .1 * smoothstep(1.4, .8, l) + ch4(l) + co2(l); }

float hash(float n) { return fract(sin(n * 91.345) * 47453.21); }

vec3 strip(float l) {
  // false colour: the infrared stretched over the visible palette, red → violet
  float t = clamp((l - L0) / (L1 - L0), 0., 1.);
  vec3 a = vec3(1., .3, .22), b = vec3(1., .72, .3), c = vec3(.55, .92, .55), d = vec3(.35, .8, 1.), e = vec3(.58, .45, 1.);
  vec3 col = t < .25 ? mix(a, b, t / .25) : t < .5 ? mix(b, c, (t - .25) / .25) : t < .75 ? mix(c, d, (t - .5) / .25) : mix(d, e, (t - .75) / .25);
  return col;
}

void main() {
  vec2 st = (vUv - uStage.xy) / (uStage.zw - uStage.xy) * vec2(1920., 1080.);
  if (uShow <= 0.) discard;
  vec4 col = vec4(0.);

  // ---- the strip
  vec2 sp = (st - uStrip.xy) / uStrip.zw;
  if (sp.x >= 0. && sp.x <= 1. && sp.y >= 0. && sp.y <= 1.) {
    float l = mix(L0, L1, sp.x);
    float absorb = clamp((ch4(l) + co2(l)) * .95, 0., .92) * uLines;
    vec3 c = strip(l) * (1. - absorb);
    // soft top/bottom edges
    float e = smoothstep(0., .12, sp.y) * smoothstep(1., .88, sp.y);
    col = vec4(c, .92 * e);
  }

  // ---- the plot
  vec2 pp = (st - uPlot.xy) / uPlot.zw;
  if (pp.x > -.02 && pp.x < 1.02 && pp.y > -.1 && pp.y < 1.1) {
    float l = mix(L0, L1, pp.x);
    float drawn = step(pp.x, uReveal);
    // y of a depth value: 0 at the bottom (baseline) .. 1.1 near the top
    float yv = .88 - model(l) * .72;
    float e = (L1 - L0) / uPlot.z;
    float slope = (model(l + e) - model(l)) * .72 * uPlot.w;
    float dpx = abs(pp.y - yv) * uPlot.w / sqrt(1. + slope * slope);
    float line = (1. - smoothstep(.6, 1.6, dpx)) * drawn;
    float glow = exp(-dpx * .35) * .18 * drawn;
    // highlight bands under the curve
    float fill = step(yv, pp.y) * step(pp.y, .88) * drawn;
    vec3 hc = vec3(0.);
    float ha = 0.;
    float fco2 = co2(l) / .78 * uFocusCO2;
    float fch4 = ch4(l) * uFocusCH4;
    ha = clamp(fco2 + fch4, 0., 1.) * .22 * fill;
    hc = mix(vec3(1., .78, .45), vec3(.5, .9, 1.), clamp(fch4 / max(fco2 + fch4, 1e-3), 0., 1.));
    // baseline and axis
    float base = (1. - smoothstep(.3, 1., abs(pp.y - .88) * uPlot.w)) * .3;
    float axis = (1. - smoothstep(.3, 1., abs(pp.x) * uPlot.z)) * step(0., pp.y) * step(pp.y, .9) * .3;
    // ticks at whole microns
    float tick = 0.;
    for (int k = 1; k <= 5; k++) {
      float x = (float(k) - L0) / (L1 - L0);
      tick += (1. - smoothstep(.3, 1., abs(pp.x - x) * uPlot.z)) * step(.88, pp.y) * step(pp.y, .88 + 8. / uPlot.w);
    }
    // measured points with error bars
    float pts = 0.;
    float bars = 0.;
    for (int k = 0; k < NP; k++) {
      float fk = float(k);
      float lk = L0 + .1 + (L1 - L0 - .2) * (fk + .5 * hash(fk + 3.)) / float(NP);
      float xk = (lk - L0) / (L1 - L0);
      if (xk > uReveal) continue;
      float err = .05 + .07 * hash(fk + 11.);
      float vk = model(lk) + (hash(fk) - .5) * 1.6 * err;
      float yk = .88 - vk * .72;
      vec2 dp = (pp - vec2(xk, yk)) * uPlot.zw;
      float appear = clamp((uReveal - xk) * 40., 0., 1.);
      pts += (1. - smoothstep(2.6, 3.8, length(dp))) * appear;
      float eh = err * .72 * uPlot.w;
      bars += (1. - smoothstep(.4, 1., abs(dp.x))) * step(abs(dp.y), eh) * .55 * appear;
      bars += (1. - smoothstep(.4, 1., abs(abs(dp.y) - eh))) * step(abs(dp.x), 3.) * .55 * appear;
    }
    vec4 p = vec4(0.);
    p = mix(p, vec4(hc, 1.), ha);
    p.a = max(p.a, ha);
    vec3 lc = vec3(.5, .86, 1.);
    float la = clamp(line + glow, 0., 1.) * .85;
    p.rgb = mix(p.rgb, lc, la);
    p.a = max(p.a, la);
    float g = clamp(base + axis + tick * .5, 0., 1.);
    p.rgb = mix(p.rgb, vec3(.62, .68, .8), g * (1. - p.a));
    p.a = max(p.a, g);
    float pa = clamp(max(pts, bars), 0., 1.);
    p.rgb = mix(p.rgb, vec3(1., .9, .72), pa);
    p.a = max(p.a, pa);
    col = mix(col, p, p.a);
    col.a = max(col.a, p.a);
  }
  col.a *= uShow;
  if (col.a < .003) discard;
  o = col;
}
