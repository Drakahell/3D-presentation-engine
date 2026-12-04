// Title background: a soft diagonal gradient that brightens as the title arrives.
#include "color"
uniform vec3 uA, uB;
uniform float uK;
void main() {
  vec3 c = mix(uA, uB, smoothstep(0., 1., vUv.y * .8 + vUv.x * .2));
  c *= .7 + .3 * uK;
  o = vec4(toSrgb(c), 1.);
}
