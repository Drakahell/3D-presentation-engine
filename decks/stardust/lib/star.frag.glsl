// A star's surface: churning granulation (3D noise on the sphere), the
// photograph's large-scale pattern when a texture is given, sunspots, limb
// darkening, colour by temperature. Linear HDR out.
precision highp float;
#include "noise"
#include "color"
#include "./heat.glsl"

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform vec3 cameraPosition;
uniform sampler2D uTex;
uniform float uUseTex;
uniform float uTime;
uniform float uCells;  // granules per radius
uniform float uBright;
uniform float uSpots;
uniform float uTemp;   // 0 red .. 1 blue-white
uniform float uBoil;   // contrast of the cells (giants are coarser, darker between cells)

void main() {
  vec3 n = normalize(vN);
  vec3 vd = normalize(cameraPosition - vP);
  float mu = clamp(dot(n, vd), 0., 1.);
  vec3 q = normalize(vLocal);
  float t = uTime;
  // granulation: bright cell centres, dark lanes; two scales drifting differently
  float g1 = vnoise(q * uCells + vec3(0., t * .12, t * .2));
  float g2 = vnoise(q * uCells * 2.3 - vec3(t * .15, 0., t * .1));
  float lanes = 1. - abs(g1 * 2. - 1.);
  float gran = mix(.75, .3, uBoil) + (.25 + .5 * uBoil) * lanes + .15 * g2;
  float tex = uUseTex > .5 ? luma(texture(uTex, vUv).rgb) : .55;
  float spots = smoothstep(.72, .78, fbm(q * 3.1 + 5.)) * uSpots;
  float faculae = smoothstep(.62, .7, fbm(q * 3.1 + 5.)) * (1. - spots) * uSpots * .4;
  float limb = .22 + .78 * pow(mu, .55);
  float k = uTemp - .2 * (1. - mu) + .12 * (gran - .6) + .15 * (tex - .5);
  vec3 col = heat(k) * gran * (.7 + .5 * tex) * limb * uBright;
  col *= 1. - .85 * spots;
  col += heat(uTemp + .1) * faculae * (1. - mu) * uBright * .6;
  o = vec4(col, 1.);
}
