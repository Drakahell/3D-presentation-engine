// The light curve of the transit scene, in stage pixels (display-referred,
// alpha-blended over the frame). Brightness of the star while a planet of
// radius uK (star radii) crosses it on a chord with impact parameter uB, with
// quadratic limb darkening, computed per pixel column from the orbit phase —
// the same geometry the 3D view shows. Drawn up to the current phase.
precision highp float;

uniform vec4 uStage;     // uv of stage (0,0) and (1920,1080)
uniform vec4 uPlot;      // x, y, w, h (stage px)
uniform float uR;        // orbit radius, star radii
uniform float uK;        // planet radius, star radii
uniform float uB;        // impact parameter, star radii
uniform float uPhiA;     // phase range shown (radians, 0 = mid-transit)
uniform float uPhiB;
uniform float uPhi;      // current phase
uniform float uDepth;    // plotted depth: the dip of 1 maps to this share of the plot height
uniform float uShow;

const float PI = 3.14159265;

float limb(float r) {
  float mu = sqrt(max(0., 1. - r * r));
  return 1. - .5 * (1. - mu) - .15 * (1. - mu) * (1. - mu);
}
// the star's total light with this limb darkening, in units of PI (1 - u1/3 - u2/6)
const float NORM = 1. - .5 / 3. - .15 / 6.;

// light blocked by the planet (centre d from the star's, radius uK), in units of PI.
// The planet's disc is cut into horizontal strips; on each, the part inside the
// star is integrated with midpoint samples whose ends move continuously with d,
// so the curve is smooth through every contact (no jumps, no steps).
float blocked(float d) {
  if (d >= 1. + uK) return 0.;
  const int NS = 18;
  const int NX = 8;
  float sum = 0.;
  float h = 2. * uK / float(NS);
  for (int i = 0; i < NS; i++) {
    float y = -uK + (float(i) + .5) * h;
    float w = sqrt(max(0., uK * uK - y * y));       // planet half-chord
    float sw = sqrt(max(0., 1. - y * y));           // star half-chord
    float x0 = max(d - w, -sw);
    float x1 = min(d + w, sw);
    if (x1 <= x0) continue;
    float dx = (x1 - x0) / float(NX);
    for (int j = 0; j < NX; j++) {
      float x = x0 + (float(j) + .5) * dx;
      sum += limb(sqrt(min(1., x * x + y * y))) * dx;
    }
  }
  return sum * h / PI;
}

float flux(float phi) {
  if (cos(phi) < 0.) return 1.;
  float x = uR * sin(phi);
  return 1. - blocked(sqrt(x * x + uB * uB)) / NORM;
}

void main() {
  vec2 st = (vUv - uStage.xy) / (uStage.zw - uStage.xy) * vec2(1920., 1080.);
  vec2 pp = (st - uPlot.xy) / uPlot.zw;
  if (uShow <= 0. || pp.x < -.03 || pp.x > 1.03 || pp.y < -.25 || pp.y > 1.25) discard;
  float phi = mix(uPhiA, uPhiB, pp.x);
  float f = flux(phi);
  float dip0 = 1. - blocked(uB) / NORM;    // deepest point (for scaling)
  float y = (1. - f) / max(1e-4, 1. - dip0) * uDepth;   // 0 at the top line, uDepth at the bottom of the dip
  float yv = .12 + y * .8;
  // slope-aware distance
  float e = (uPhiB - uPhiA) / uPlot.z;
  float f2 = flux(phi + e);
  float slope = ((1. - f2) - (1. - f)) / max(1e-4, 1. - dip0) * uDepth * .8 * uPlot.w;
  float dpx = abs(pp.y - yv) * uPlot.w / sqrt(1. + slope * slope);
  float drawn = step(phi, uPhi);
  float line = (1. - smoothstep(.7, 1.7, dpx)) * drawn;
  float glow = exp(-dpx * .3) * .22 * drawn;
  // baseline (dashed) and the "now" marker
  float base = (1. - smoothstep(.4, 1.1, abs(pp.y - .12) * uPlot.w)) * step(.5, fract(pp.x * 70.)) * .35 * (1. - drawn);
  float xNow = (uPhi - uPhiA) / (uPhiB - uPhiA);
  float fn = flux(uPhi);
  float yNow = .12 + (1. - fn) / max(1e-4, 1. - dip0) * uDepth * .8;
  float dn = length((pp - vec2(xNow, yNow)) * uPlot.zw);
  float now = (1. - smoothstep(4., 5.5, dn)) * step(0., xNow) * step(xNow, 1.);
  float vline = (1. - smoothstep(.4, 1., abs(pp.x - xNow) * uPlot.z)) * step(0., pp.y) * step(pp.y, 1.) * .18 * step(0., xNow) * step(xNow, 1.);
  vec3 c = vec3(1., .84, .58);
  float a = clamp(line + glow, 0., 1.);
  vec4 col = vec4(c, a);
  col = mix(col, vec4(.6, .66, .8, 1.), base * (1. - a));
  col.a = max(col.a, base);
  col = mix(col, vec4(1., .92, .75, 1.), max(now, vline * (1. - a)));
  col.a = max(col.a, max(now, vline));
  col.a *= uShow;
  if (col.a < .003) discard;
  o = col;
}
