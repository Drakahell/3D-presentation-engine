// Veil: a soft, noise-torn front sweeps across; a warm seam rides on the edge.
#include "noise"

uniform sampler2D tA, tB;
uniform float p;
uniform vec2 uDir;

void main() {
  vec2 q = (vUv - .5) * vec2(uRes.x / uRes.y, 1.);
  vec2 dir = normalize(uDir);
  float n = fbm(q * 2.6 + dir * p * 1.5) - .5;
  float edge = dot(q, dir) + n * .45;
  float span = .5 * (abs(dir.x) * uRes.x / uRes.y + abs(dir.y)) + .3;
  float front = mix(-span, span, p);

  float w = .012 + .05 * abs(n);
  float keepA = smoothstep(front - w, front + w, edge);
  vec3 a = texture(tA, vUv).rgb;
  vec3 b = texture(tB, vUv + dir * .015 * (1. - p) * (1. - keepA)).rgb;
  vec3 c = mix(b, a, keepA);

  float seam = exp(-abs(edge - front) * 55.) * sin(3.1415926 * p);
  c += vec3(1., .72, .45) * seam * .9;
  o = vec4(c, 1.);
}
