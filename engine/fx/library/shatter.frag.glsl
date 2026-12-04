// Shatter shard surface: its piece of the frame, lit as it turns, with a bright
// cut edge; fading as it nears the eye.
precision highp float;
#include "color"

uniform sampler2D tSrc;
uniform vec3 uEdge; // linear

in vec2 vUv;
in vec3 vN;
in float vK;
out vec4 o;

void main() {
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1. : -1.);
  vec3 c = toLin(texture(tSrc, vUv).rgb);
  vec3 l = normalize(vec3(.3, .5, .8));
  float lit = mix(1., .45 + .55 * max(dot(n, l), 0.), smoothstep(0., .25, vK));
  float glint = pow(max(dot(reflect(-l, n), vec3(0., 0., 1.)), 0.), 30.) * smoothstep(0., .2, vK);
  c = c * lit + uEdge * glint;
  o = vec4(toSrgb(c), 1.);
}
