// Sunshield membrane (a pbr hook): thin coated Kapton, never quite flat —
// broad billows and fine crinkles tilt the normal so the light breaks into
// soft sheens, as on the real layers. uTint: the coating colour of this layer.
#include "noise"
uniform vec3 uTint;
uniform float uCrinkle;
void surface(inout Surface s) {
  vec2 p = vUv;
  float e = .02;
  // broad billows (a gentle sag between the seams) and fine creases running mostly one way
  #define H(q) (fbm((q) * .7) * .9 + vnoise((q) * vec2(5., 14.)) * .12 * uCrinkle)
  float h0 = H(p);
  float hx = H(p + vec2(e, 0.));
  float hy = H(p + vec2(0., e));
  vec2 g = vec2(hx - h0, hy - h0) / e * .016;
  // the membrane lies in the xz plane: tilt the normal along x and z
  vec3 n = normalize(s.normal + vec3(g.x, 0., g.y) * sign(s.normal.y + 1e-4));
  s.normal = n;
  s.albedo = uTint;
  // creases scatter a little more
  s.roughness = clamp(s.roughness + vnoise(p * vec2(5., 14.)) * .08 * uCrinkle, 0., 1.);
}
