// Whip pan composite: each side smeared by its own motion — its camera's
// (reprojected, exact for a turn at any depth) or a flat slide of its frame —
// and the cut hidden at the fastest, most smeared moment.
#include "./cine.glsl"

uniform sampler2D tA, tB, tDepthA, tDepthB;
uniform mat4 uRA, uRB;
uniform vec3 uCamA, uCamB;
uniform vec2 uOffA, uOffB;   // 2D slide (uv)
uniform vec2 uVelA, uVelB;   // 2D motion over the shutter (uv)
uniform float uMix, uGain, uPeak;
uniform int uTaps;

void main() {
  vec3 c = vec3(0.);
  if (uMix < .999) c += (1. - uMix) * moving(tA, vUv + uOffA, tDepthA, uRA, uCamA, uVelA, uGain, uTaps);
  if (uMix > .001) c += uMix * moving(tB, vUv + uOffB, tDepthB, uRB, uCamB, uVelB, uGain, uTaps);
  // the smear loses a little contrast and light at full speed
  float l = luma(c);
  c = mix(c, vec3(l), .15 * uPeak) * (1. - .08 * uPeak);
  o = vec4(toSrgb(c), 1.);
}
