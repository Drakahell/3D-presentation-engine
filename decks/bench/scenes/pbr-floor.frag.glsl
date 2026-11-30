// Custom surface (world.mat.custom): a checker floor whose squares alternate
// matte and polished, so the studio softboxes show in half of them.
void surface(inout Surface s) {
  vec2 c = floor(s.position.xz * .5);
  float k = mod(c.x + c.y, 2.);
  s.albedo *= mix(.45, 1., k);
  s.roughness = mix(.12, .75, k);
}
