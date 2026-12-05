// Gold multi-layer insulation (probe.ts): crinkled foil — the normal wanders in
// soft creases, roughness and tint vary from crease to crease.
#include "noise"
void surface(inout Surface s) {
  vec3 q = vec3(vUv * vec2(46., 14.), 0.);
  vec3 c = vec3(vnoise(q), vnoise(q + 17.3), vnoise(q * 2.3 + 5.1)) - .5;
  vec3 c2 = vec3(vnoise(q * 3.7 + 2.), vnoise(q * 3.7 + 9.), vnoise(q * 3.7 + 4.)) - .5;
  s.normal = normalize(s.normal + c * .55 + c2 * .25);
  s.roughness = clamp(s.roughness + c.z * .3, .12, 1.);
  s.albedo *= .85 + .3 * vnoise(q * .5 + 3.);
}
