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

// area of overlap of two circles (radii 1 and k, centres d apart), in units of PI (star area = 1)
float overlap(float d, float k) {
  if (d >= 1. + k) return 0.;
  if (d <= 1. - k) return k * k;
  float a = acos(clamp((d * d + 1. - k * k) / (2. * d), -1., 1.));
  float b = acos(clamp((d * d + k * k - 1.) / (2. * d * k), -1., 1.));
  float s = .5 * sqrt(max(0., (-d + 1. + k) * (d + 1. - k) * (d - 1. + k) * (d + 1. + k)));
  return (a + k * k * b - s) / PI;
}

float limb(float r) {
  float mu = sqrt(max(0., 1. - r * r));
  return 1. - .5 * (1. - mu) - .15 * (1. - mu) * (1. - mu);
}

float flux(float phi) {
  float x = uR * sin(phi);
  float d = sqrt(x * x + uB * uB);
  if (cos(phi) < 0.) return 1.;
  // the blocked light: area times the local surface brightness (normalised to the mean)
  // brightness under the planet's covered part (its centre is off the limb during ingress)
  return 1. - overlap(d, uK) * limb(clamp(d - uK * .5 * smoothstep(1. - uK, 1. + uK, d), 0., 1.)) / .8;
}

void main() {
  vec2 st = (vUv - uStage.xy) / (uStage.zw - uStage.xy) * vec2(1920., 1080.);
  vec2 pp = (st - uPlot.xy) / uPlot.zw;
  if (uShow <= 0. || pp.x < -.03 || pp.x > 1.03 || pp.y < -.25 || pp.y > 1.25) discard;
  float phi = mix(uPhiA, uPhiB, pp.x);
  float f = flux(phi);
  float dip0 = 1. - uK * uK * limb(uB) / .8;    // deepest point (for scaling)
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
