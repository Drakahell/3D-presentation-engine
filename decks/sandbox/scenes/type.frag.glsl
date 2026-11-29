// Background for the text scene: a cool vertical gradient plus contour lines
// traced from the distance field of a giant word (block.drawField).
#include "color"
#include "hash"

uniform sampler2D tField;
uniform float uLines;
uniform float uExit;

void main() {
  vec3 top = vec3(.018, .02, .032), bottom = vec3(.035, .03, .05);
  vec3 c = mix(bottom, top, vUv.y);

  float f = texture(tField, vUv).r;       // 0.5 = edge, > 0.5 inside
  float d = (f - .5) * 2.;                // -1 .. 1 across the field's range
  float band = smoothstep(-1., -.2, d);   // fade at the far edge of the range
  float iso = abs(fract(d * 7. - uTime * .25) - .5);
  float w = fwidth(d * 7.);
  float line = (1. - smoothstep(0., w * 1.2, iso - .02)) * band * step(d, .02);
  float body = smoothstep(.0, .06, d);

  vec3 lineCol = toLin(vec3(.43, .55, 1.));
  c += lineCol * line * .22 * uLines;
  c += vec3(.02, .022, .04) * body * uLines;

  c *= 1. - uExit * .6;
  o = vec4(toSrgb(c), 1.);
}
