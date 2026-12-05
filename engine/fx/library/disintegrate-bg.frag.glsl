// Disintegrate background: A where it has not come apart yet, B where it has
// come together, the void in between (a dark tint with a glow at the edges).
#include "color"
#include "./disintegrate-front.glsl"

uniform sampler2D tA, tB;
uniform float p;
uniform vec3 uVoid;   // linear
uniform vec3 uGlow;   // linear

void main() {
  float t0 = departA(vUv);
  float t1 = arriveB(vUv);
  vec3 a = toLin(texture(tA, vUv).rgb);
  vec3 b = toLin(texture(tB, vUv).rgb);
  vec3 c = p < t0 ? a : p > t1 ? b : uVoid;
  // a thin hot rim on both fronts
  float e = exp(-abs(p - t0) * 90.) + exp(-abs(p - t1) * 90.) * .6;
  c += uGlow * e * .6;
  o = vec4(toSrgb(c), 1.);
}
