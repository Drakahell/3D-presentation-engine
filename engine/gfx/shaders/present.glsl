// Final output to the canvas. Input is display-referred (sRGB-encoded) colour
// in a half-float target; here it is faded to black if asked and dithered to 8 bit.
#include "dither"

uniform sampler2D tSrc;
uniform float uBlack;

void main() {
  vec3 c = clamp(texture(tSrc, vUv).rgb * (1. - uBlack), 0., 1.);
  vec3 d = dither8(c, gl_FragCoord.xy, uTime);
  // Keep pure white and pure black exact.
  if (all(greaterThan(c, vec3(.9985)))) d = vec3(1.);
  if (all(lessThan(c, vec3(.0015)))) d = vec3(0.);
  o = vec4(d, 1.);
}
