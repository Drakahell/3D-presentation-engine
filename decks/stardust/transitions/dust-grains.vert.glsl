// Dust grains: one per cell of a grid over the old frame. A grain takes its
// pixel's colour, leaves when the front reaches it and drifts on a swirling
// flow, rising a little, growing and fading.
precision highp float;
#include "./dust-front.glsl"

in vec3 position; // unused
in vec2 aUv;      // cell centre
in float aRnd;

uniform sampler2D tA;
uniform float p;
uniform float uCell;  // cell size in pixels
uniform vec3 uPal[2];

out vec4 vCol;

vec2 flow(vec2 q) {
  return vec2(sin(q.y * 5.1 + q.x * 1.7), cos(q.x * 4.3 - q.y * 2.2)) + vec2(sin(q.y * 11.3), cos(q.x * 9.7)) * .4;
}

void main() {
  float age = dustAge(aUv, p);
  if (age <= 0. || age > 1.) {
    gl_Position = vec4(2., 2., 2., 1.); // off screen
    gl_PointSize = 0.;
    vCol = vec4(0.);
    return;
  }
  vec2 asp = vec2(uAspect, 1.);
  vec2 q = aUv * asp;
  vec2 drift = normalize(uDir) * age * (.18 + .22 * aRnd) + flow(q * 2. + age * .6) * age * age * .05 + vec2(0., age * age * .06);
  vec2 uv = aUv + drift / asp;
  vec3 col = texture(tA, aUv).rgb;
  // freshly broken grains glint in the palette colours
  col += mix(uPal[0], uPal[1], aRnd) * exp(-age * 12.) * .12;
  float a = 1. - smoothstep(.2, 1., age);
  vCol = vec4(col, a);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
  gl_PointSize = uCell * (1.15 + age * (1. + aRnd));
}
