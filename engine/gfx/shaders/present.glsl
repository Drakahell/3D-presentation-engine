// Final output to the canvas. Input is display-referred (sRGB-encoded) colour
// in a half-float target at the render size; here it is upsampled to the canvas
// (bilinear + a light unsharp mask when the render scale is below 1), faded to
// black if asked and dithered to 8 bit.
#include "dither"

uniform sampler2D tSrc;
uniform float uBlack;
uniform float uSharpen; // 0 = off

void main() {
  vec3 c = texture(tSrc, vUv).rgb;
  if (uSharpen > 0.) {
    vec2 t = 1. / vec2(textureSize(tSrc, 0));
    vec3 n = texture(tSrc, vUv + vec2(t.x, 0.)).rgb + texture(tSrc, vUv - vec2(t.x, 0.)).rgb +
             texture(tSrc, vUv + vec2(0., t.y)).rgb + texture(tSrc, vUv - vec2(0., t.y)).rgb;
    vec3 d = c - n * .25;
    // Limit the boost so edges do not ring.
    c += clamp(d * uSharpen, -.06, .06);
  }
  c = clamp(c * (1. - uBlack), 0., 1.);
  vec3 d = dither8(c, gl_FragCoord.xy, uTime);
  // Keep pure white and pure black exact.
  if (all(greaterThan(c, vec3(.9985)))) d = vec3(1.);
  if (all(lessThan(c, vec3(.0015)))) d = vec3(0.);
  o = vec4(d, 1.);
}
