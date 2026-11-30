// Custom surface (world.mat.custom): glowing bands that run up the knot over
// time. Emission and roughness only — no discard — so the knot's static shadow
// is not re-drawn as the bands move.
uniform float uTime;
uniform vec3 uGlow;

void surface(inout Surface s) {
  float band = sin(s.position.y * 5. - uTime * 2.) * .5 + .5;
  s.emission += uGlow * pow(band, 14.);
  s.roughness = mix(.18, .55, band);
}
