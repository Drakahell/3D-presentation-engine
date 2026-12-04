// Dissolve: the old frame burns away along a noise field; the edge glows like
// embers, brighter where the scene itself was bright ('hdr' handoff: real
// scene light; else estimated). A 'mask' makes the scene's main object burn
// last. B shows through the burnt areas.
#include "./common.glsl"
#include "noise"

uniform sampler2D tA, tB, tMask, tHdr;
uniform float p;
uniform float uHasMask, uHasHdr, uExposure;
uniform float uScale, uSeed, uEdge;
uniform vec3 uGlow; // linear ember colour

void main() {
  float asp = uRes.x / uRes.y;
  vec2 q = vUv * vec2(asp, 1.) * uScale;
  float f = fbm(vec3(q, uSeed)) * .8 + vnoise(q * 9. + uSeed) * .2;
  if (uHasMask > .5) f = mix(f, f * .5 + .55, texture(tMask, vUv).r);
  vec3 la = sceneLinear(tA, tHdr, uHasHdr, uExposure, vUv);
  // bright light burns through first
  f -= .12 * clamp(log2(1. + luma(la)) * .5, 0., 1.);
  float T = mix(-.15, 1.15, p);
  float d = f - T; // > 0: still A
  float showA = smoothstep(-.004, .004, d);
  vec3 a = toLin(texture(tA, vUv).rgb) * mix(.25, 1., smoothstep(0., uEdge, d));
  vec3 b = toLin(texture(tB, vUv).rgb);
  vec3 c = mix(b, a, showA);
  float band = exp(-abs(d + uEdge * .25) / (uEdge * .3));
  float live = smoothstep(0., .05, p) * smoothstep(1., .95, p);
  c += (uGlow * (.6 + 1.4 * band) + flare(la, 6.) * 2.) * band * live;
  o = vec4(toSrgb(c), 1.);
}
