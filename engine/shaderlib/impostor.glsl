// Octahedral impostors (engine/world/impostor.ts): grid of views over the
// sphere, y up. Shared by the bake (in TypeScript) and pbr.vert.
#ifndef SHADERLIB_IMPOSTOR
#define SHADERLIB_IMPOSTOR

vec2 octSign(vec2 v) {
  return vec2(v.x >= 0. ? 1. : -1., v.y >= 0. ? 1. : -1.);
}

/** Unit direction -> [-1, 1]². */
vec2 octEncode(vec3 n) {
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 p = n.xz;
  if (n.y < 0.) p = (1. - abs(p.yx)) * octSign(p);
  return p;
}

/** [-1, 1]² -> unit direction. */
vec3 octDecode(vec2 p) {
  vec3 n = vec3(p.x, 1. - abs(p.x) - abs(p.y), p.y);
  if (n.y < 0.) n.xz = (1. - abs(n.zx)) * octSign(n.xz);
  return normalize(n);
}

/** Image axes of a view looking back along d (towards the object): the bake camera's x and y. */
void impostorBasis(vec3 d, out vec3 right, out vec3 up) {
  vec3 u0 = abs(d.y) > .999 ? vec3(0., 0., 1.) : vec3(0., 1., 0.);
  right = normalize(cross(u0, d));
  up = cross(d, right);
}

#endif
