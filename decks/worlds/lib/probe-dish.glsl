// Voyager's dish (probe.ts): 24 gore panels and two rings of seams, each panel
// a shade apart, slightly rougher along the seams. Lathe uv: x around, y out.
#include "hash"
float seamLine(float x, float n) {
  float f = abs(fract(x * n) - .5);
  float w = fwidth(x * n) * 1.2 + 1e-4;
  return 1. - smoothstep(w * .5, w * 1.5, .5 - f);
}
void surface(inout Surface s) {
  float gore = seamLine(vUv.x, 24.);
  float ring = seamLine(vUv.y, 3.) * step(.05, vUv.y);
  float line = max(gore, ring);
  float panel = hash12(floor(vUv * vec2(24., 3.)) + 7.);
  s.albedo *= (.96 + .06 * panel) * (1. - .12 * line);
  s.roughness = clamp(s.roughness + .12 * line + .06 * (panel - .5), 0., 1.);
}
