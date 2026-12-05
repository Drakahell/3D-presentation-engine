// The light around a star, as a camera-facing quad: an inner corona hugging
// the disc (with faint streamers), a wide soft glow, and a few long, thin
// lens spikes. Additive, linear HDR.
precision highp float;
#include "noise"

in vec2 vQ;     // quad coords in star radii
out vec4 o;

uniform vec3 uColor;
uniform float uAmount;
uniform float uReach;     // how far the wide glow reaches, radii
uniform float uSpikes;
uniform float uTime;
uniform float uAngle;

void main() {
  float r = length(vQ);
  float a = atan(vQ.y, vQ.x);
  float x = max(r - 1., 0.);
  float stream = .55 + .45 * fbmRing(a, 3., uTime * .05) * (1. + .6 * sin(a * 5. + 1.3));
  float corona = exp(-x * 7.) * .9 * stream + exp(-x * 2.2) * .25;
  float wide = exp(-x / max(uReach, .01)) * .1 + .05 / (1. + x * x * 2.);
  // spikes: four thin rays (a telescope's spider), long and faint
  float ar = a + uAngle;
  float sp = 0.;
  for (int i = 0; i < 2; i++) {
    float ang = ar + float(i) * 1.5708;
    float d = abs(sin(ang)) * r;
    sp += exp(-d * 60.) * exp(-x * .35);
  }
  float k = corona + wide + sp * .22 * uSpikes;
  float edge = 1.;
  o = vec4(uColor * k * uAmount * edge, 1.);
}
