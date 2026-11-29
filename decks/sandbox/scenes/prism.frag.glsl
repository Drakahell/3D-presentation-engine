precision highp float;
#include "color"

in vec3 vView;
in float vFace;
out vec4 o;

uniform float uWarm;

void main() {
  vec3 n = normalize(cross(dFdx(vView), dFdy(vView)));
  vec3 v = normalize(-vView);
  vec3 l = normalize(vec3(.5, .8, .6));
  float dif = max(dot(n, l), 0.);
  float spec = pow(max(dot(reflect(-l, n), v), 0.), 40.);
  float rim = pow(1. - max(dot(n, v), 0.), 3.);

  vec3 cool = vec3(.16, .26, .95), warm = vec3(1., .38, .14);
  vec3 base = mix(cool, warm, uWarm) * (.75 + .5 * vFace);
  vec3 c = base * (.05 + .85 * dif) + spec * .8 + rim * mix(vec3(.5, .7, 1.), vec3(1., .75, .45), uWarm) * .6;
  o = vec4(toSrgb(c), 1.);
}
