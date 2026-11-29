// Sandbox fill: slow palette field. Exercises #include (library + dedupe),
// an inlined texture asset and the output dither.
#include "color"
#include "hash"
#include "dither"

uniform sampler2D uPalette;

void main() {
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  float t = uTime * .06;

  float w = sin(p.x * 2.1 + t * 5.) * cos(p.y * 1.7 - t * 3.) * .5 + .5;
  float u = .5 + .5 * sin((w * .9 + length(p) * .8 - t) * 3.14159);

  vec3 c = toLin(texture(uPalette, vec2(u, .5)).rgb);
  c *= 1. - .45 * dot(p, p);

  o = vec4(dither8(toSrgb(c), gl_FragCoord.xy, uTime), 1.);
}
