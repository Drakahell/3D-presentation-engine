// Prominence loop: plasma knots flowing along the tube, softer at the tube's
// edge (seen side-on), fading at both feet. Additive, linear HDR.
precision highp float;
#include "noise"

in vec2 vUv;
in float vSeed;
in float vFacing;
out vec4 o;

uniform float uTime;
uniform float uI;
uniform vec3 uColor;

void main() {
  float s = vUv.x;
  float flow = vnoise(vec2(s * 14. - uTime * .9, vSeed)) * .7 + vnoise(vec2(s * 37. + uTime * .4, vSeed * 3.)) * .3;
  float body = pow(clamp(vFacing, 0., 1.), 1.5); // MSAA can extrapolate varyings below 0: pow would give NaN
  float feet = smoothstep(0., .08, s) * smoothstep(1., .92, s);
  float k = (.35 + 1.6 * flow * flow) * body * feet;
  o = vec4(uColor * k * 2.2 * uI, 1.);
}
