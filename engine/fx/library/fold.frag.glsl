// Fold surface: the old frame on the front of the paper, the next scene's
// colour on the back; lit by the crease angles.
precision highp float;
#include "color"

uniform sampler2D tSrc;
uniform vec3 uBack;   // linear
uniform float uFade;
uniform float uFlip; // mirrored geometry: the front winds the other way

in vec2 vUv;
in vec3 vW;
out vec4 o;

void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  if (n.z < 0.) n = -n;
  vec3 l = normalize(vec3(-.45, .35, .85));
  float lit = .35 + .65 * max(dot(n, l), 0.);
  bool front = gl_FrontFacing != (uFlip > .5);
  vec3 c = front ? toLin(texture(tSrc, vUv).rgb) : uBack;
  c *= mix(1., lit, smoothstep(.01, .25, 1. - n.z));
  o = vec4(toSrgb(c), uFade);
}
