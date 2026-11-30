// Custom vertex hook (world.mat.custom): a twist about Y growing with height,
// in object space before the mesh transform. Static, so it is drawn into the
// shadow map once like any other shape.
void vertex(inout vec3 position, inout vec3 normal, inout vec2 uv) {
  float a = position.y * .35;
  mat2 m = mat2(cos(a), sin(a), -sin(a), cos(a));
  position.xz = m * position.xz;
  normal.xz = m * normal.xz;
}
