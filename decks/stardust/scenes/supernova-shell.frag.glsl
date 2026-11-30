// One layer of the onion star: glowing plasma of the layer's colour, with a
// wedge cut out of it (facing the camera) so the inner layers show. The cut
// faces are the back sides of the shells, drawn darker. Linear HDR out.
precision highp float;
#include "noise"

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform vec3 uColor;
uniform float uBright;
uniform float uCut;    // wedge half-angle, radians (0 = closed)
uniform float uCutDir; // wedge centre angle around Y
uniform float uTime;
uniform float uSeed;

void main() {
  vec3 q = normalize(vLocal);
  float a = atan(q.z, q.x) - uCutDir;
  a = atan(sin(a), cos(a));
  // the wedge spans the upper half only, like a cake slice
  if (uCut > 0. && abs(a) < uCut && q.y > -.15) discard;
  vec3 n = normalize(vN);
  vec3 vd = normalize(cameraPosition - vP);
  float mu = dot(n, vd);
  float back = step(mu, 0.);
  float boil = .75 + .25 * vnoise(q * 9. + vec3(uSeed, 0., uTime * .2)) + .15 * vnoise(q * 23. - uTime * .1);
  float limb = .35 + .65 * pow(abs(mu), .5);
  vec3 c = uColor * boil * limb * uBright * mix(1., .55, back);
  o = vec4(c, 1.);
}
