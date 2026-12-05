// Data overlay of the radial-velocity scene, in stage pixels (display-referred,
// drawn over the finished frame with alpha):
//   a spectrum strip (400–700 nm) whose absorption lines shift with the star's
//   velocity along our line of sight (exaggerated), with "blue"/"red" ends;
//   above it, the velocity curve scrolling with time and a dot at "now".
precision highp float;
#include "color"

uniform vec4 uStage;     // uv of stage (0,0) and (1920,1080)
uniform vec4 uSpec;      // spectrum rect: x, y, w, h (stage px)
uniform vec4 uPlot;      // plot rect
uniform float uShift;    // line shift, fraction of the strip width (+ = red)
uniform float uShowSpec;
uniform float uShowPlot;
uniform float uClock;    // phase clock (s)
uniform float uOmega;    // orbit angular speed
uniform float uPhase;
uniform float uAmp;      // plotted velocity amplitude, fraction of the plot half height
uniform float uSpan;     // seconds shown across the plot
uniform float uAlpha;    // overall opacity

vec3 wavelength(float nm) {
  // approximate visible spectrum, display-referred
  vec3 c;
  if (nm < 440.) c = vec3(-(nm - 440.) / 60., 0., 1.);
  else if (nm < 490.) c = vec3(0., (nm - 440.) / 50., 1.);
  else if (nm < 510.) c = vec3(0., 1., -(nm - 510.) / 20.);
  else if (nm < 580.) c = vec3((nm - 510.) / 70., 1., 0.);
  else if (nm < 645.) c = vec3(1., -(nm - 645.) / 65., 0.);
  else c = vec3(1., 0., 0.);
  float f = nm < 420. ? .3 + .7 * (nm - 400.) / 20. : nm > 680. ? .3 + .7 * (700. - nm) / 20. : 1.;
  return pow(clamp(c * f, 0., 1.), vec3(.8));
}

float lineAt(float nm, float centre, float width) {
  return exp(-pow((nm - centre) / width, 2.));
}

void main() {
  vec2 st = (vUv - uStage.xy) / (uStage.zw - uStage.xy) * vec2(1920., 1080.);
  vec4 col = vec4(0.);

  // ---- spectrum strip
  vec2 sp = (st - uSpec.xy) / uSpec.zw;
  if (uShowSpec > 0. && sp.x > -.01 && sp.x < 1.01 && sp.y > -.6 && sp.y < 1.6) {
    float nm = 400. + 300. * sp.x;
    float shifted = nm - uShift * 300.;
    float absorb = 0.;
    absorb += lineAt(shifted, 431., 1.2) * .8;
    absorb += lineAt(shifted, 486., 1.6) * .95;
    absorb += lineAt(shifted, 517., 1.1) * .7;
    absorb += lineAt(shifted, 527., .8) * .5;
    absorb += lineAt(shifted, 589., 1.) * .9;
    absorb += lineAt(shifted, 590.5, .9) * .85;
    absorb += lineAt(shifted, 656., 1.8) * .95;
    absorb += lineAt(shifted, 687., 1.4) * .6;
    absorb += lineAt(shifted, 455., .7) * .35 + lineAt(shifted, 467., .6) * .3 + lineAt(shifted, 545., .6) * .3 + lineAt(shifted, 615., .7) * .3;
    vec3 c = wavelength(nm) * (1. - clamp(absorb, 0., .96));
    float inStrip = step(0., sp.y) * step(sp.y, 1.) * step(0., sp.x) * step(sp.x, 1.);
    // the rest positions of the strongest lines as faint ticks under the strip
    float tick = 0.;
    for (int i = 0; i < 4; i++) {
      float c0 = i == 0 ? 486. : i == 1 ? 589. : i == 2 ? 656. : 517.;
      float tx = (c0 - 400.) / 300.;
      tick += (1. - smoothstep(.6, 1.2, abs(sp.x - tx) * uSpec.z)) * step(1.12, sp.y) * step(sp.y, 1.35);
    }
    col.rgb = c * inStrip + vec3(.62, .68, .8) * tick;
    col.a = max(inStrip, tick * .8) * uShowSpec;
    col.a *= smoothstep(0., .05, sp.x) * smoothstep(1., .95, sp.x) * .2 + .8;
  }

  // ---- velocity plot
  vec2 pp = (st - uPlot.xy) / uPlot.zw;
  if (uShowPlot > 0. && pp.x > -.02 && pp.x < 1.06 && pp.y > -.1 && pp.y < 1.1) {
    float tNow = uClock;
    float t = tNow - uSpan * (1. - pp.x);
    float v = sin(uOmega * t + uPhase);
    float yv = .5 - .5 * uAmp * v;                      // plot y (down) of the curve
    float dpx = abs(pp.y - yv) * uPlot.w;
    // perpendicular distance in pixels (slope-aware thickness)
    float slope = .5 * uAmp * uOmega * cos(uOmega * t + uPhase) * uSpan * uPlot.w / uPlot.z;
    dpx /= sqrt(1. + slope * slope);
    float reveal = step(pp.x, 1.) * smoothstep(0., .08, pp.x);
    float curve = (1. - smoothstep(.8, 1.8, dpx)) * reveal * step(pp.x, uShowPlot);
    float glowC = exp(-dpx * .35) * .25 * reveal * step(pp.x, uShowPlot);
    // axis at zero velocity, dashed
    float axis = (1. - smoothstep(.4, 1.1, abs(pp.y - .5) * uPlot.w)) * step(.5, fract(pp.x * 60.)) * .5 * step(0., pp.x) * step(pp.x, 1.);
    // the "now" dot
    float vn = sin(uOmega * tNow + uPhase);
    vec2 nowP = vec2(1., .5 - .5 * uAmp * vn);
    float dd = length((pp - nowP) * uPlot.zw);
    float now = (1. - smoothstep(4., 5.5, dd)) * step(.999, uShowPlot);
    vec3 cc = mix(vec3(.5, .86, 1.), vec3(1., .55, .45), smoothstep(-.2, .2, vn));
    vec3 curveCol = mix(vec3(.5, .86, 1.), vec3(1., .55, .45), smoothstep(-.3, .3, v));
    vec4 add = vec4(curveCol, clamp(curve + glowC, 0., 1.));
    add = mix(add, vec4(vec3(.6, .65, .78), axis), step(add.a, axis));
    add = mix(add, vec4(cc, 1.), now);
    col = mix(col, vec4(add.rgb, 1.), add.a);
    col.a = max(col.a, add.a);
  }
  col.a *= uAlpha;
  if (col.a <= .002) discard;
  o = col;
}
