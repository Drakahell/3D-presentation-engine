// fx.prepare: copy, optionally into linear light.
#include "color"

uniform sampler2D tSrc;
uniform float uLinear;

void main() {
  vec4 c = texture(tSrc, vUv);
  o = vec4(uLinear > .5 ? toLin(c.rgb) : c.rgb, c.a);
}
