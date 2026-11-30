// Dust, base layer: the old frame until each spot crumbles (its grain carries
// the colour away), the new frame settling in behind the front.
#include "./dust-front.glsl"

uniform sampler2D tA, tB;
uniform float p;

void main() {
  float age = dustAge(vUv, p);
  vec3 a = texture(tA, vUv).rgb;
  vec3 b = texture(tB, vUv).rgb;
  float gone = step(0., age);
  float bIn = smoothstep(.05, .6, age);
  vec3 c = mix(a, b * bIn, gone);
  o = vec4(c, 1.);
}
