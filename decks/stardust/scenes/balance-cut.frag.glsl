// A cut face of the star (a half-disc through its axis): the inside by
// temperature — the white-hot core where fusion runs, the radiative zone, the
// boiling convective shell under the surface. vLocal.xy: position on the face, radius 1.
precision highp float;
#include "noise"
#include "../lib/heat.glsl"

in vec3 vN;
in vec3 vP;
in vec3 vLocal;
in vec2 vUv;
out vec4 o;

uniform float uTime;
uniform float uPress; // the core flares while pressure pushes back
uniform float uBright;

void main() {
  vec2 q = vLocal.xy;
  float r = length(q);
  float t = uTime;
  // temperature falls outwards; the convective shell boils in cells
  float conv = smoothstep(.68, .74, r);
  float cells = vnoise(vec3(q * 9., t * .25)) * .6 + vnoise(vec3(q * 21., -t * .3)) * .4;
  float k = mix(.62 - .42 * r, .14 + .14 * cells, conv);
  vec3 col = heat(k) * (.6 - .3 * r) * (1. + .6 * (cells - .5) * conv);
  // the core: fusion, a flickering white heart
  float core = exp(-r * r * 40.);
  col += heat(.8) * core * (1.5 + 1.5 * uPress) * (.85 + .15 * vnoise(vec3(q * 30., t * 2.)));
  // faint rings at the zone borders
  col *= 1. - .25 * exp(-pow((r - .71) / .01, 2.)) - .15 * exp(-pow((r - .25) / .008, 2.));
  o = vec4(col * uBright, 1.);
}
