// The shock front: a thin, bright, rippled shell, brightest at its silhouette. Additive.
precision highp float;
#include "noise"

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform float uI;
uniform float uTime;

void main() {
  vec3 n = normalize(vN);
  float mu = abs(dot(n, normalize(cameraPosition - vP)));
  float edge = pow(1. - mu, 3.);
  float rip = .6 + .4 * vnoise(normalize(vLocal) * 7. + uTime * .3);
  o = vec4(vec3(.7, .85, 1.) * edge * rip * uI, 1.);
}
