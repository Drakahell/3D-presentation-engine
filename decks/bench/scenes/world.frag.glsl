precision highp float;
#include "instance-fade"

in vec3 vN;
in vec3 vW;
flat in uint vRef;
uniform vec3 uColor;
uniform vec3 uLight;
uniform vec3 uCam;
uniform float uFog;
out vec4 o;

void main() {
  instanceFade(vRef);
#ifdef INSTANCE_POINTS
  vec2 pc = gl_PointCoord * 2. - 1.;
  if (dot(pc, pc) > 1.) discard;
  // a dot this small is one or two pixels: the mean brightness of a lit sphere
  vec3 c = uColor * (.08 + .5 * 1.2);
#else
  vec3 n = normalize(vN);
  float d = max(dot(n, uLight), 0.);
  vec3 v = normalize(uCam - vW);
  float spec = pow(max(dot(reflect(-uLight, n), v), 0.), 32.) * .5;
  vec3 c = uColor * (.08 + d * 1.2) + spec;
#endif
  float fog = 1. - exp(-uFog * length(uCam - vW));
  o = vec4(mix(c, vec3(.004, .006, .012), fog), 1.);
}
