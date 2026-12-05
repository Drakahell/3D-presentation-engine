// Match background: each side through its framing (flat sides zoom onto their
// subject; world sides are already framed by their steered cameras), A giving
// way to B under the splats.
#include "color"

uniform sampler2D tA, tB;
uniform vec3 uXfA, uXfB;  // display -> uv: c + (uv - .5) / s
uniform float uMix;

vec3 look(sampler2D t, vec3 xf) {
  vec2 uv = xf.xy + (vUv - .5) / xf.z;
  vec2 e = abs(uv - .5);
  float inside = 1. - smoothstep(.5, .52, max(e.x, e.y));
  return toLin(texture(t, clamp(uv, 0., 1.)).rgb) * mix(.2, 1., inside);
}

void main() {
  vec3 c = mix(look(tA, uXfA), look(tB, uXfB), uMix);
  o = vec4(toSrgb(c), 1.);
}
