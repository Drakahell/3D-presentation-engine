// Nucleon shading: a glossy ball lit by the hot plasma around it (warm key
// light, dim fill), a fusion flash at uFlashPos, a bright rim. Linear HDR out.
precision highp float;

in vec3 vN;
in vec3 vP;
in vec3 vCol;
out vec4 o;

uniform vec3 cameraPosition;
uniform vec3 uFlashPos;
uniform float uFlash;
uniform float uFog;   // depth fade towards the hot haze

void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vP);
  vec3 key = normalize(vec3(-.5, .7, .6));
  float dif = max(dot(n, key), 0.);
  float fill = .5 + .5 * n.y;
  vec3 h = normalize(key + v);
  float spec = pow(max(dot(n, h), 0.), 60.);
  float rim = pow(1. - max(dot(n, v), 0.), 3.);
  vec3 lf = uFlashPos - vP;
  float d2 = dot(lf, lf);
  float flash = uFlash * max(dot(n, normalize(lf)), 0.) / (1. + d2 * 4.);
  vec3 c = vCol * (dif * 1.1 + fill * .18) + vec3(1., .8, .6) * spec * .8 + vec3(1., .55, .25) * rim * .5 + vec3(1., .9, .75) * flash * vCol * 3.;
  float depth = length(cameraPosition - vP);
  c = mix(c, vec3(.35, .12, .04), clamp((depth - 5.) * uFog, 0., .85));
  o = vec4(c, 1.);
}
